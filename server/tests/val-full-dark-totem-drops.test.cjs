// Val: any Dark totem piece drop is the full Dark totem (switch "Val:fullDarkTotemDrops").
// Run after build: node --test tests/val-full-dark-totem-drops.test.cjs
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { NPC } = require("../dist/game/entity/impl/npc/NPC");
const { Item } = require("../dist/game/model/Item");
const Val = require("../plugins/world/ValFullDarkTotemDrops.plugin.js");

const BASE = 19679, MIDDLE = 19681, TOP = 19683, TOTEM = 19685, SHARD = 19677;
const PIECES = [BASE, MIDDLE, TOP];
const HILL_GIANT = 7261; // Catacombs Hill Giant
const GHOST = 7263; // Catacombs Ghost: no totem pieces
const REPUGNANT_SPECTRE = 7403; // superior Slayer monster
const SKOTIZO = 7286;
const SWITCH = "Val:fullDarkTotemDrops";
const CATACOMBS = [1660, 10040, 0];

let core;
let next = 8600;
const readConfig = PM.getPluginConfig.bind(PM);
let overrides = {};
function setSwitch(value) {
  if (value === undefined) delete overrides[SWITCH];
  else overrides[SWITCH] = value;
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); core.ObjectDefinition.init(); PM.emitServerStartup({});
  PM.getPluginConfig = (key, fallback) => (key in overrides ? overrides[key] : readConfig(key, fallback));
});
after(() => { PM.emitServerShutdown({}); setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref(); });

function player(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const session = new PlayerSession(channel);
  const p = new Player(session);
  p.setIndex(next++); p.setUsername("valdt" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(...CATACOMBS)); p.needsPlacement = false;
  session.setPlayer(p);
  const connection = new ClientConnection(channel); connection.player = p;
  t.after(() => {
    for (const g of [...core.World.getItems()]) if (g.getOwner?.() === p.getUsername()) core.ItemOnGroundManager.deregister(g);
    p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex());
    overrides = {};
  });
  return p;
}

function withRandom(value, action) {
  const random = Math.random;
  Math.random = () => value;
  try { return action(); } finally { Math.random = random; }
}

/** Kills an NPC through the real death hooks (NpcDrops -> npc-drops:add / roll / generated -> floor). */
function kill(p, id, at = CATACOMBS, random = 0) {
  const npc = new NPC(id, new core.Location(...at));
  npc.setRegistered(true);
  withRandom(random, () => PM.emitNpcDeath({ killer: p, npc, npcId: id, damagers: [] }));
  npc.setRegistered(false);
  return npc;
}

function ground(p) {
  const out = [];
  for (const g of core.World.getItems()) {
    if (g.isPendingRemoval?.() || g.getOwner?.() !== p.getUsername()) continue;
    out.push({ id: g.getItem().getId(), amount: g.getItem().getAmount(), x: g.getPosition?.()?.getX?.(), y: g.getPosition?.()?.getY?.() });
  }
  return out;
}
const count = (list, id) => list.filter((g) => g.id === id).reduce((n, g) => n + g.amount, 0);
function clearGround(p) {
  for (const g of [...core.World.getItems()]) if (g.getOwner?.() === p.getUsername()) core.ItemOnGroundManager.deregister(g);
}

test("switch: off under node --test, on outside it, explicit world config wins", () => {
  assert.equal(Val._test.isEnabled(), false, "off under node --test while unset");
  const saved = process.env.NODE_TEST_CONTEXT;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    assert.equal(Val._test.isEnabled(), true, "on live while unset");
    setSwitch(false);
    assert.equal(Val._test.isEnabled(), false, "explicit false wins live");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
    overrides = {};
  }
  setSwitch(true);
  assert.equal(Val._test.isEnabled(), true, "explicit true wins under node --test");
  overrides = {};
  const run = spawnSync(process.execPath, ["-e", `
    const Val = require(${JSON.stringify(path.resolve(__dirname, "../plugins/world/ValFullDarkTotemDrops.plugin.js"))});
    process.stdout.write(String(Val._test.isEnabled()));
  `], { env: { ...process.env, NODE_TEST_CONTEXT: undefined }, encoding: "utf8" });
  assert.equal(run.stdout, "true", "a plain node process (the live server) has it on");
});

test("switch off: Catacombs monsters, superiors and Skotizo still drop the piece", (t) => {
  const p = player(t);
  kill(p, HILL_GIANT);
  let g = ground(p);
  assert.equal(count(g, BASE), 1, "Catacombs Hill Giant drops the base piece");
  assert.equal(count(g, TOTEM), 0);
  clearGround(p);

  kill(p, REPUGNANT_SPECTRE, CATACOMBS, 0.99);
  g = ground(p);
  assert.equal(count(g, BASE), 1, "superior always drops a piece");
  assert.equal(count(g, TOTEM), 0);
  clearGround(p);

  kill(p, SKOTIZO, CATACOMBS, 0);
  g = ground(p);
  assert.equal(PIECES.reduce((n, id) => n + count(g, id), 0), 1, "Skotizo's totem table piece");
});

test("switch on: every totem piece drop is a full Dark totem on the same tile", (t) => {
  const p = player(t);
  setSwitch(true);
  kill(p, HILL_GIANT);
  let g = ground(p);
  assert.equal(count(g, TOTEM), 1, "Catacombs Hill Giant drops the full Dark totem");
  for (const id of PIECES) assert.equal(count(g, id), 0);
  assert.ok(count(g, SHARD) >= 1, "ancient shards unchanged");
  const totem = g.find((x) => x.id === TOTEM);
  assert.equal(totem.x, CATACOMBS[0]); assert.equal(totem.y, CATACOMBS[1]);
  clearGround(p);

  kill(p, REPUGNANT_SPECTRE, CATACOMBS, 0.99);
  g = ground(p);
  assert.equal(count(g, TOTEM), 1, "superior drops the full Dark totem");
  for (const id of PIECES) assert.equal(count(g, id), 0);
  clearGround(p);

  kill(p, GHOST);
  g = ground(p);
  assert.equal(count(g, TOTEM), 0, "ghosts still drop no totem");
  clearGround(p);

  kill(p, HILL_GIANT, [3117, 9845, 0]);
  g = ground(p);
  assert.equal(count(g, TOTEM), 0, "outside the Catacombs nothing changes");
  clearGround(p);

  // Skotizo: random 0 rolls his totem table and the full totem (1 in 4); a later roll picks a piece.
  kill(p, SKOTIZO, CATACOMBS, 0);
  g = ground(p);
  assert.equal(count(g, TOTEM), 1, "Skotizo full totem stays one");
  clearGround(p);
});

test("switch on: Skotizo's totem table piece becomes a full Dark totem", (t) => {
  const p = player(t);
  setSwitch(true);
  const Totems = require("../plugins/bosses/skotizo/Totems.Skotizo");
  const drops = [];
  // Roll the table (4/128) then a piece: sequence table hit, not full.
  const seq = [0, 0.5];
  const random = Math.random;
  Math.random = () => (seq.length ? seq.shift() : 0.5);
  try {
    const npc = new NPC(SKOTIZO, new core.Location(...CATACOMBS));
    npc.__skotizoLair = {};
    Totems._test.addDrops({ player: p, npc, npcId: SKOTIZO, drops });
  } finally { Math.random = random; }
  assert.equal(drops.length, 1);
  assert.ok(PIECES.includes(drops[0].itemId), "Skotizo rolled a piece");
  PM.emitCustomEvent("npc-drops:roll", { player: p, npc: null, npcId: SKOTIZO, drops });
  assert.equal(drops[0].itemId, TOTEM);
  assert.equal(drops[0].amount, 1);
});

test("switch on: any generic NPC drop of base, middle or top becomes the full Dark totem, amount kept", (t) => {
  const p = player(t);
  setSwitch(true);
  for (const id of PIECES) {
    const drops = [{ itemId: id, amount: 2 }, { itemId: 995, amount: 10 }, { itemId: SHARD, amount: 1 }];
    const event = { player: p, npc: null, npcId: 1, drops, handled: false };
    PM.emitCustomEvent("npc-drops:generated", event);
    assert.deepEqual(drops, [{ itemId: TOTEM, amount: 2 }, { itemId: 995, amount: 10 }, { itemId: SHARD, amount: 1 }]);
  }
  const shared = { player: p, drops: [{ itemId: MIDDLE, amount: 1 }] };
  PM.emitCustomEvent("npc-drops:roll-shared", shared);
  assert.equal(shared.drops[0].itemId, TOTEM);
});

test("switch on: existing pieces still combine into a Dark totem", (t) => {
  const p = player(t);
  setSwitch(true);
  const inv = p.getInventory();
  inv.add(new Item(BASE, 1), false); inv.add(new Item(MIDDLE, 1), false); inv.add(new Item(TOP, 1), false);
  const slot = (id) => { for (let i = 0; i < inv.capacity(); i++) { const it = inv.get(i); if (it && it.getId() === id) return { slot: i, value: it }; } return null; };
  const a = slot(BASE), b = slot(MIDDLE);
  const handled = PM.emitItemOnItem({ player: p, usedItem: a.value, usedWithItem: b.value, usedItemId: BASE, usedWithItemId: MIDDLE, usedItemSlot: a.slot, usedWithItemSlot: b.slot, handled: false });
  assert.equal(handled, true);
  for (const id of PIECES) assert.equal(inv.getAmount(id), 0);
  assert.equal(inv.getAmount(TOTEM), 1);
});
