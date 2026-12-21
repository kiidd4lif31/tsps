// Run after `yarn build`: node --test tests/val-cannon-qol.test.cjs
// Val: dwarf multicannon holds 75 cannonballs and refills itself from the owner's inventory while firing
// (ValCannonQol, "Val:cannonQol").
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

const Cannon = require("../plugins/items/dwarfcannon/Common.DwarfCannon");
const Setup = require("../plugins/items/dwarfcannon/Setup.DwarfCannon");
const Ammo = require("../plugins/items/dwarfcannon/Ammo.DwarfCannon");
const Firing = require("../plugins/items/dwarfcannon/Firing.DwarfCannon");
const Qol = require("../plugins/items/ValCannonQol.plugin");
const T = Qol._test;
const SWITCH = "Val:cannonQol";

const readConfig = PM.getPluginConfig.bind(PM);
function setSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => (key === SWITCH ? value : readConfig(key, fallback)));
}

let core;
let Items;
let CENTRE;
const npcs = [];

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PM.getCoreApi();
  Items = core.ItemIdentifiers;
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(3260, 3260);
  CENTRE = new core.Location(3260, 3260, 0);
  Cannon.init({ core, emitCustomEvent: () => {} });
  Qol.register(PM.createApi("ValCannonQolTest"));
});

afterEach(() => {
  for (const cannon of [...Cannon.cannons.values()]) Cannon.forget(cannon);
  for (const npc of npcs.splice(0)) World.getNpcs().remove(npc);
});

function gunner({ steel = 0, granite = 0 } = {}) {
  const p = new Player(null);
  p.setUsername(`qolgunner${Math.random()}`);
  p.setLocation(CENTRE.clone());
  const messages = [];
  const sender = new Proxy({}, {
    get: (target, key) => {
      if (key === "sendMessage" || key === "sendTypedMessage") return (...args) => (messages.push(args[args.length - 1]), sender);
      if (key === "getVarbit") return () => 0;
      return () => sender;
    },
  });
  p.getPacketSender = () => sender;
  p.sendMessage = (text) => messages.push(text);
  p.performAnimation = () => {};
  p.isRegistered = () => true;
  for (const part of Cannon.KINDS.plain.parts) p.getInventory().add(new core.Item(part, 1), false);
  if (steel) p.getInventory().add(new core.Item(Items.STEEL_CANNONBALL, steel), false);
  if (granite) p.getInventory().add(new core.Item(Items.GRANITE_CANNONBALL, granite), false);
  return Object.assign(p, { messages });
}

function runTicks(count) {
  for (let i = 0; i < count; i++) {
    World.processCycle = (World.processCycle + 1) & 0x7fffffff;
    core.TaskManager.process();
    HitQueue.processAll(World.processCycle);
  }
}

function built(p) {
  Setup.setUp({ player: p, itemId: Items.CANNON_BASE });
  runTicks(11);
  return Cannon.cannonOf(p);
}

function bats() {
  for (const [x, y] of [[3260, 3262], [3262, 3260], [3260, 3258], [3258, 3260]]) {
    const npc = new core.NPC(core.NpcIdentifiers.GIANT_BAT, new core.Location(x, y, 0));
    npc.setHitpoints(1_000_000);
    World.getNpcs().add(npc, true);
    npcs.push(npc);
  }
}

/** Counts shots by the cannon's fire sound. */
function countShots() {
  const areaSound = Cannon.areaSound;
  const counter = { shots: 0 };
  Cannon.areaSound = (at, id) => { if (id === require("../plugins/items/dwarfcannon/Data.DwarfCannon").SOUND.FIRE) counter.shots++; };
  counter.restore = () => { Cannon.areaSound = areaSound; };
  return counter;
}

const inv = (p, id) => p.getInventory().getAmount(id);
const total = (p, cannon) => inv(p, Items.STEEL_CANNONBALL) + inv(p, Items.GRANITE_CANNONBALL) + Cannon.balls(cannon);

test("the switch is declared, unset in world.json, OFF under node --test, ON live; the hooks are installed", () => {
  assert.ok(Qol.config[SWITCH]);
  assert.equal(Cannon.capacity, T.capacity);
  assert.equal(Cannon.afterShot, T.afterShot);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined);
  assert.equal(T.isEnabled(), false);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const script = "process.stdout.write(String(require(" + JSON.stringify(path.join(__dirname, "..", "plugins", "items", "ValCannonQol.plugin.js")) + ")._test.isEnabled()));";
  const run = spawnSync(process.execPath, ["-e", script], { env, encoding: "utf8" });
  assert.equal(run.stdout, "true", run.stderr);
});

test("switch off (node --test default): setup loads 30, Fire tops up to 30, capacity unchanged", () => {
  const p = gunner({ steel: 500 });
  const cannon = built(p);
  assert.equal(Cannon.capacity(p), 30);
  assert.equal(cannon.steel, 30);
  cannon.steel = 5;
  Ammo.fire({ player: p, object: cannon.object });
  assert.equal(cannon.steel, 30, "Fire fills to 30");
  cannon.steel = 0;
  assert.equal(T.afterShot(cannon), 0, "no auto-refill while off");
  assert.equal(Cannon.balls(cannon), 0);
});

test("switch on: setup, Fire and Load X fill up to 75; explicit false keeps 30", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 500 });
  const cannon = built(p);

  assert.equal(cannon.steel, 75, "setup auto-load");
  assert.equal(inv(p, Items.STEEL_CANNONBALL), 425);
  cannon.steel = 10;
  Ammo.fire({ player: p, object: cannon.object });
  assert.equal(cannon.steel, 75, "Fire tops up to 75");
  cannon.steel = 0;
  Ammo.setLoadX(p, 999);
  assert.equal(p.getAttribute(Cannon.LOAD_X_ATTRIBUTE), 75);
  Ammo.loadX({ player: p, object: cannon.object });
  assert.equal(cannon.steel, 75, "Load X");
  assert.equal(total(p, cannon), 500 - 65 - 75, "no balls created or lost (apart from the ones the test removed)");
  setSwitch(t, false);
  assert.equal(Cannon.capacity(p), 30);
});

test("switch on: firing refills from the inventory after every shot, stays at 75 and never stops", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 500 });
  const cannon = built(p);
  bats();
  Ammo.fire({ player: p, object: cannon.object });
  const shots = countShots();
  runTicks(400);
  shots.restore();
  assert.ok(shots.shots > 100, "fired many shots: " + shots.shots);
  assert.equal(total(p, cannon) + shots.shots, 500, "every shot deducted exactly one ball");
  assert.equal(inv(p, Items.STEEL_CANNONBALL), 425 - shots.shots, "inventory lost exactly the shots fired");
  assert.equal(cannon.firing, true, "still firing");
  assert.equal(Cannon.balls(cannon), 75, "kept full");
  assert.ok(inv(p, Items.STEEL_CANNONBALL) < 425 - 30, "more than 30 shots came from the inventory");
  assert.equal(p.messages.filter((m) => m.includes("You load the cannon")).length, 1, "only the setup load message; refills are silent");
  assert.ok(!p.messages.includes(Firing.OUT_OF_AMMO));
});

test("switch on: fewer than 75 balls in all, then none: loads what is left, runs out normally once", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 40 });
  const cannon = built(p);
  assert.equal(cannon.steel, 40, "setup loads the 40 available");
  bats();
  Ammo.fire({ player: p, object: cannon.object });
  runTicks(600);
  assert.equal(Cannon.balls(cannon), 0);
  assert.equal(inv(p, Items.STEEL_CANNONBALL), 0);
  assert.equal(cannon.firing, false, "stopped when truly empty");
  assert.equal(p.messages.filter((m) => m === Firing.OUT_OF_AMMO).length, 1, "one out-of-ammo message");
});

test("switch on: granite rules kept - granite refills first, steel only once no granite is loaded", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 200, granite: 50 });
  const cannon = built(p);
  assert.equal(cannon.granite, 50);
  assert.equal(cannon.steel, 0);
  bats();
  Ammo.fire({ player: p, object: cannon.object });
  assert.equal(cannon.granite, 50, "Fire adds no steel while granite is in");
  const shots = countShots();
  runTicks(300);
  shots.restore();
  assert.equal(total(p, cannon) + shots.shots, 250, "every shot deducted exactly one ball");
  assert.equal(cannon.granite, 0, "granite used up");
  assert.equal(inv(p, Items.GRANITE_CANNONBALL), 0);
  assert.equal(Cannon.balls(cannon), 75, "then steel refilled to 75");
  assert.equal(cannon.firing, true);
});

test("switch on: no refill for a logged-out owner, a stopped, broken or removed cannon", (t) => {
  setSwitch(t, true);
  const p = gunner({ steel: 500 });
  const cannon = built(p);
  cannon.steel = 0;
  cannon.firing = false;
  assert.equal(T.afterShot(cannon), 0);
  cannon.firing = true;
  cannon.broken = true;
  assert.equal(T.afterShot(cannon), 0);
  cannon.broken = false;
  p.isRegistered = () => false;
  assert.equal(T.afterShot(cannon), 0);
  p.isRegistered = () => true;
  assert.equal(inv(p, Items.STEEL_CANNONBALL), 425);
  assert.equal(T.afterShot(cannon), 75, "owner online, firing: refills");
  assert.equal(inv(p, Items.STEEL_CANNONBALL), 350);
});
