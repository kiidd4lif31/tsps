// node --test tests/val-cannon-restart-recovery.test.cjs
// Val: placed dwarf multicannons (parts + loaded cannonballs) are returned to their owners on a server restart
// (ValCannonRestartRecovery, "Val:cannonRestartRecovery").
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, afterEach } = require("node:test");
const { spawnSync } = require("node:child_process");
process.env.DISABLE_PLAYER_BOTS = "1";

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { World } = require("../dist/game/World");
const { HitQueue } = require("../dist/game/content/combat/hit/HitQueue");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");

const Cannon = require("../plugins/items/dwarfcannon/Common.DwarfCannon");
const Data = require("../plugins/items/dwarfcannon/Data.DwarfCannon");
const Setup = require("../plugins/items/dwarfcannon/Setup.DwarfCannon");
const Decay = require("../plugins/items/dwarfcannon/Decay.DwarfCannon");
const Nulodion = require("../plugins/items/dwarfcannon/Nulodion.DwarfCannon");
const Recovery = require("../plugins/world/ValCannonRestartRecovery.plugin");
const T = Recovery._test;
const SWITCH = "Val:cannonRestartRecovery";

const readConfig = PM.getPluginConfig.bind(PM);
function setSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => (key === SWITCH ? value : readConfig(key, fallback)));
}

let core;
let Items;
let CENTRE;
const hooks = { shutdown: [], login: [], persisted: new Map() };

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PM.getCoreApi();
  Items = core.ItemIdentifiers;
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(3260, 3260);
  CENTRE = new core.Location(3260, 3260, 0);
  Cannon.init({ core, emitCustomEvent: () => {} });
  Recovery.register({
    core,
    persistAttribute: (key, value) => hooks.persisted.set(key, value),
    onServerShutdown: (fn) => hooks.shutdown.push(fn),
    onPlayerLogin: (fn) => hooks.login.push(fn),
  });
});

const added = [];
afterEach(() => {
  for (const cannon of [...Cannon.cannons.values()]) Cannon.forget(cannon);
  for (const p of added.splice(0)) World.getPlayers().remove(p);
});

let next = 9800;
function gunner({ parts = Cannon.KINDS.plain.parts, steel = 0, granite = 0 } = {}) {
  const p = new Player(null);
  p.setUsername("recoverygunner" + next);
  p.setIndex(next++);
  p.setLocation(CENTRE.clone());
  const messages = [];
  const sender = new Proxy({}, {
    get: (target, key) => {
      if (key === "sendMessage" || key === "sendTypedMessage") return (...args) => (messages.push(args[args.length - 1]), sender);
      return () => sender;
    },
  });
  p.getPacketSender = () => sender;
  p.sendMessage = (text) => messages.push(text);
  p.isRegistered = () => true;
  for (const part of parts) p.getInventory().add(new core.Item(part, 1), false);
  if (steel) p.getInventory().add(new core.Item(Items.STEEL_CANNONBALL, steel), false);
  if (granite) p.getInventory().add(new core.Item(Items.GRANITE_CANNONBALL, granite), false);
  World.getPlayers().add(p, true);
  added.push(p);
  return Object.assign(p, { messages });
}

function runTicks(count) {
  for (let i = 0; i < count; i++) {
    World.processCycle = (World.processCycle + 1) & 0x7fffffff;
    core.TaskManager.process();
    HitQueue.processAll(World.processCycle);
  }
}

function built(p, base = Items.CANNON_BASE) {
  Setup.setUp({ player: p, itemId: base });
  runTicks(11);
  return Cannon.cannonOf(p);
}

const shutdown = () => hooks.shutdown.forEach((fn) => fn({ timestamp: Date.now() }));
const login = (player) => {
  Decay.reattach({ player });
  hooks.login.forEach((fn) => fn({ player }));
};
const inv = (p, id) => p.getInventory().getAmount(id);
const bankAmount = (p, id) => {
  let total = 0;
  for (let tab = 0; tab < core.Bank.TOTAL_BANK_TABS; tab++) {
    if (tab === core.Bank.BANK_SEARCH_TAB_INDEX) continue;
    total += p.getBank(tab)?.getAmount(id) ?? 0;
  }
  return total;
};
function locAt(location) {
  return (MapObjects.mapObjects.get(MapObjects.getHash(location.getX(), location.getY(), location.getZ())) ?? []).map((o) => o.getId());
}
function fillInventory(p) {
  for (let slot = 0; slot < 28; slot++) if (!p.getInventory().get(slot) || p.getInventory().get(slot).getId() <= 0) p.getInventory().setItem(slot, new core.Item(Items.LOBSTER ?? 379, 1));
  p.getInventory().refreshItems();
}
function fillBank(p) {
  for (let tab = 0; tab < core.Bank.TOTAL_BANK_TABS; tab++) {
    if (tab === core.Bank.BANK_SEARCH_TAB_INDEX) continue;
    const bank = p.getBank(tab);
    for (let slot = 0; slot < bank.capacity(); slot++) bank.setItem(slot, new core.Item(1000 + slot + tab * 400, 1));
  }
}
const nulodionLost = (p) => Nulodion.lostCannon(p) != null;
const cleared = (p) => {
  assert.ok(p.getAttribute(Cannon.STATE_ATTRIBUTE) == null, "saved state cleared");
  assert.ok(p.getAttribute(Cannon.LOST_ATTRIBUTE) == null, "not lost");
  assert.ok(p.getAttribute(Cannon.RECOVERED_AMMO_ATTRIBUTE) == null, "no recovered ammo waiting");
  assert.equal(nulodionLost(p), false, "Nulodion has nothing");
};

test("the switch is declared, unset in world.json, OFF under node --test, ON live; the notice is persisted", () => {
  assert.ok(Recovery.config[SWITCH]);
  assert.ok(hooks.persisted.has(T.NOTICE_ATTRIBUTE));
  assert.equal(typeof Cannon.restartRecovery, "function");
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined);
  assert.equal(T.isEnabled(), false);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const script = "process.stdout.write(String(require(" + JSON.stringify(path.join(__dirname, "..", "plugins", "world", "ValCannonRestartRecovery.plugin.js")) + ")._test.isEnabled()));";
  const run = spawnSync(process.execPath, ["-e", script], { env, encoding: "utf8" });
  assert.equal(run.stdout, "true", run.stderr);
});

test("switch off (node --test default): shutdown leaves the cannon, and a restart login loses it to Nulodion as before", () => {
  const p = gunner({ steel: 100 });
  const cannon = built(p);
  assert.ok(cannon);
  shutdown();
  assert.equal(Cannon.cannonOf(p), cannon, "still placed");
  Cannon.forget(cannon); // the world goes away with the process
  login(p);
  assert.equal(nulodionLost(p), true);
  assert.ok(p.messages.includes(Decay.LOST));
});

test("clean shutdown: parts and loaded steel balls go back to the inventory; the notice fires once on the next login", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 100 });
  const cannon = built(p);
  const sw = cannon.sw.clone();
  const loaded = cannon.steel;
  assert.ok(loaded > 0);
  shutdown();
  assert.equal(Cannon.cannonOf(p), null);
  assert.equal(locAt(sw).includes(core.ObjectIdentifiers.DWARF_MULTICANNON), false, "removed from the world");
  for (const part of Cannon.KINDS.plain.parts) assert.equal(inv(p, part), 1);
  assert.equal(inv(p, Items.STEEL_CANNONBALL), 100 - loaded + loaded);
  cleared(p);
  assert.deepEqual(p.getAttribute(T.NOTICE_ATTRIBUTE), { where: "inventory", steel: loaded, granite: 0 });
  p.messages.length = 0;
  login(p);
  const notice = `Your dwarf multicannon (and ${loaded} cannonballs) was safely returned to your inventory during the server restart.`;
  assert.deepEqual(p.messages.filter((m) => /restart/.test(m)), [notice]);
  assert.equal(p.getAttribute(T.NOTICE_ATTRIBUTE), null);
  p.messages.length = 0;
  login(p);
  assert.deepEqual(p.messages.filter((m) => /restart/.test(m)), [], "only once");
  cleared(p);
  for (const part of Cannon.KINDS.plain.parts) assert.equal(inv(p, part), 1, "no duplicate parts");
});

test("clean shutdown: full inventory falls back to the bank (granite balls)", (t) => {
  setSwitch(t, true);
  const p = gunner({ granite: 50 });
  const cannon = built(p);
  const granite = cannon.granite;
  assert.ok(granite > 0);
  fillInventory(p);
  assert.equal(p.getInventory().getFreeSlots(), 0);
  shutdown();
  assert.equal(Cannon.cannonOf(p), null);
  for (const part of Cannon.KINDS.plain.parts) {
    assert.equal(inv(p, part), 0);
    assert.equal(bankAmount(p, part), 1);
  }
  assert.equal(bankAmount(p, Items.GRANITE_CANNONBALL), granite);
  cleared(p);
  assert.equal(p.getAttribute(T.NOTICE_ATTRIBUTE).where, "bank");
  login(p);
  assert.ok(p.messages.some((m) => m === `Your dwarf multicannon (and ${granite} cannonballs) was safely returned to your bank during the server restart.`));
});

test("clean shutdown: inventory and bank both full keeps the old Nulodion behaviour (nothing lost, nothing duplicated)", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 100 });
  const cannon = built(p);
  fillInventory(p);
  fillBank(p);
  shutdown();
  assert.equal(Cannon.cannonOf(p), cannon, "left in place");
  Cannon.forget(cannon);
  login(p);
  assert.equal(nulodionLost(p), true);
});

test("clean shutdown: an offline owner's cannon is recovered on their next login", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 100 });
  const cannon = built(p);
  const saved = JSON.parse(JSON.stringify(p.getAttribute(Cannon.STATE_ATTRIBUTE)));
  Decay.detach({ player: p });
  World.getPlayers().remove(p);
  shutdown();
  assert.equal(Cannon.cannonOf(p), cannon, "offline owner: untouched at shutdown");
  // Restart: the world is empty, the owner logs back in with their saved state.
  Cannon.forget(cannon);
  p.setAttribute(Cannon.STATE_ATTRIBUTE, saved);
  World.getPlayers().add(p, true);
  login(p);
  for (const part of Cannon.KINDS.plain.parts) assert.equal(inv(p, part), 1);
  assert.equal(inv(p, Items.STEEL_CANNONBALL), 100);
  cleared(p);
  assert.ok(p.messages.some((m) => /safely returned to your inventory during the server restart/.test(m)));
  assert.equal(p.messages.includes(Decay.LOST), false);
});

test("crash: login with a saved ornate cannon at stage 2 returns exactly its base and stand", (t) => {
  setSwitch(t, true);
  const p = gunner({ parts: [] });
  p.setAttribute(Cannon.STATE_ATTRIBUTE, { kind: "ornament", x: 3259, y: 3259, z: 0, stage: 2, steel: 0, granite: 0 });
  login(p);
  const [base, stand, barrels, furnace] = Cannon.KINDS.ornament.parts;
  assert.equal(inv(p, base), 1);
  assert.equal(inv(p, stand), 1);
  assert.equal(inv(p, barrels), 0);
  assert.equal(inv(p, furnace), 0);
  cleared(p);
  assert.ok(p.messages.includes("Your dwarf multicannon was safely returned to your inventory during the server restart."));
  // Zero duplication: Nulodion hands out nothing afterwards.
  Nulodion.giveCannon({ npcId: core.NpcIdentifiers.NULODION, player: p, kind: "message", text: Nulodion.GIVES_CANNON });
  assert.equal(inv(p, base), 1);
  assert.equal(inv(p, stand), 1);
});

test("crash: login recovery with a full inventory and loaded steel + granite balls goes to the bank", (t) => {
  setSwitch(t, true);
  const p = gunner({ parts: [] });
  fillInventory(p);
  p.setAttribute(Cannon.STATE_ATTRIBUTE, { kind: "plain", x: 3259, y: 3259, z: 0, stage: 4, steel: 12, granite: 3 });
  login(p);
  for (const part of Cannon.KINDS.plain.parts) assert.equal(bankAmount(p, part), 1);
  assert.equal(bankAmount(p, Items.STEEL_CANNONBALL), 12);
  assert.equal(bankAmount(p, Items.GRANITE_CANNONBALL), 3);
  cleared(p);
  assert.ok(p.messages.includes("Your dwarf multicannon (and 15 cannonballs) was safely returned to your bank during the server restart."));
});

test("crash: login recovery with no room anywhere still loses it to Nulodion", (t) => {
  setSwitch(t, true);
  const p = gunner({ parts: [] });
  fillInventory(p);
  fillBank(p);
  p.setAttribute(Cannon.STATE_ATTRIBUTE, { kind: "plain", x: 3259, y: 3259, z: 0, stage: 4, steel: 12, granite: 0 });
  login(p);
  assert.deepEqual(p.getAttribute(Cannon.LOST_ATTRIBUTE), { kind: "plain", stage: 4, steel: 12, granite: 0 });
});

test("a cannon still standing in the world is re-attached on login, not returned", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 100 });
  const cannon = built(p);
  Decay.detach({ player: p });
  login(p);
  assert.equal(Cannon.cannonOf(p), cannon);
  assert.equal(cannon.player, p);
  for (const part of Cannon.KINDS.plain.parts) assert.equal(inv(p, part), 0);
});

test("natural decay while the server runs still goes to Nulodion", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 100 });
  const cannon = built(p);
  cannon.age = Data.LOSE_TICKS - 1;
  runTicks(1);
  assert.equal(Cannon.cannonOf(p), null);
  assert.equal(nulodionLost(p), true);
  for (const part of Cannon.KINDS.plain.parts) assert.equal(inv(p, part), 0);
});
