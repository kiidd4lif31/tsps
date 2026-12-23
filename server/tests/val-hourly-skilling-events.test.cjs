"use strict";

// Run after build: node --test tests/val-hourly-skilling-events.test.cjs
// Val (MAR-165): Hourly Skilling Events - Shooting Stars and Evil Trees at :30 America/New_York.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Location } = require("../dist/game/model/Location");
const { Wilderness } = require("../dist/game/content/wilderness/Wilderness");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");

const SE = require("../plugins/world/ValHourlySkillingEvents.plugin.js");
const T = SE._test;

const ROOT = path.resolve(__dirname, "..");
const WORLD_JSON = path.join(ROOT, "data", "definitions", "world.json");
const PLUGIN_FILE = path.join(ROOT, "plugins", "world", "ValHourlySkillingEvents.plugin.js");

let core;
function skillName(s) {
  for (const n of ["Mining", "Woodcutting", "Firemaking"]) if (core?.Skill?.[n.toUpperCase()] === s) return n;
  return String(s);
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  await RegionManager.init();
  ObjectDefinition.init();
  PluginManager.loadFromDirectory(path.join(ROOT, "plugins"));
  core = PluginManager.getCoreApi();
});

function mockSwitch(t, value) {
  const read = PluginManager.getPluginConfig.bind(PluginManager);
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === T.SWITCH ? value : read(key, fallback)));
}

// ---- Harness -------------------------------------------------------------------------------------

function makeContainer(capacity) {
  const items = new Map();
  return {
    items,
    getAmount: (id) => items.get(Number(id)) || 0,
    getFreeSlots() { return Math.max(0, capacity - items.size); },
    addItem(item) {
      const id = item.getId(), amount = item.getAmount();
      if (!items.has(id) && this.getFreeSlots() <= 0) return false;
      items.set(id, (items.get(id) || 0) + amount);
      return true;
    },
    add(item) { return this.addItem(item); },
    deleteNumber(id, amount) {
      const have = items.get(Number(id)) || 0;
      const left = have - amount;
      if (left > 0) items.set(Number(id), left); else items.delete(Number(id));
    },
    refreshItems() {},
  };
}

let broadcasts;
const players = new Map();

function makePlayer(name, { rights = 0, full = false, mining = 70, woodcutting = 70, firemaking = 70, x = 3218, y = 3244, pickaxe = true, axe = true } = {}) {
  const messages = [];
  const inv = makeContainer(full ? 0 : 28);
  const bank = makeContainer(1000);
  const xp = {};
  const p = {
    name, messages, inv, bank, registered: true, rights, xp, pickaxe, axe, anims: [],
    loc: new Location(x, y, 0),
    getUsername: () => name,
    sendMessage: (m) => { messages.push(String(m)); if (broadcasts && p.broadcastSink) broadcasts.push(String(m)); },
    getInventory: () => inv,
    getBank: () => bank,
    isRegistered: () => p.registered,
    getRights: () => ({ getId: () => rights }),
    getLocation: () => p.loc,
    performAnimation: (a) => p.anims.push(a),
    getSkillManager: () => ({
      getCurrentLevel: (s) => ({ Mining: mining, Woodcutting: woodcutting, Firemaking: firemaking }[skillName(s)] ?? 1),
      addExperiences: (s, amount) => { xp[skillName(s)] = (xp[skillName(s)] || 0) + amount; },
    }),
  };
  players.set(name.toLowerCase(), p);
  return p;
}

const placed = [];
const teleports = [];
const confirms = [];

function setup(t, { enabled = true } = {}) {
  T.reset();
  placed.length = 0; teleports.length = 0; confirms.length = 0;
  players.clear();
  broadcasts = [];
  if (enabled !== undefined) mockSwitch(t, enabled);
  const fakeCore = { ...core };
  fakeCore.World = {
    getPlayers: () => [...players.values()].filter((p) => p.registered).map((p) => { p.broadcastSink = true; return p; }),
    getPlayerByName: (n) => players.get(String(n).toLowerCase()) ?? null,
  };
  fakeCore.TeleportHandler = {
    confirm: (player, dest, go) => { confirms.push({ player, dest }); go(); },
    teleport: (player, dest) => { teleports.push({ player, dest }); },
  };
  T.setApi({ core: fakeCore });
  T.setHooks({
    placeObject: (id, spot) => { const o = { id, spot, removed: false }; placed.push(o); return o; },
    removeObject: (o) => { o.removed = true; },
    bestPickaxe: (p) => (p.pickaxe ? { animation: 625, attemptIntervalTicks: 8 } : null),
    bestAxe: (p) => (p.axe ? { animationId: 879 } : null),
  });
  T.setRng(() => 0.1); // always succeeds, never rolls optional loot
  t.after(() => { T.reset(); T.setApi(null); T.setHooks(null); T.setClock(null); T.setRng(null); });
}

function click(player, option, clickType = 1) {
  const ev = T.getActive();
  const id = ev.type === "star" ? T.STAR_LOCS[ev.size] : T.EVIL_TREE_ID;
  const event = { player, objectId: id, clickType, option, location: { x: ev.spot.x, y: ev.spot.y, z: 0 }, handled: false };
  T.objectInteraction(event);
  return event;
}

function runSession(times) {
  for (let i = 0; i < times * 4; i++) T.processSessions();
}

const ET = (s) => Date.parse(s);

// ---- Tests ---------------------------------------------------------------------------------------

test("switch is unset in world.json, OFF under node --test, ON live when unset, explicit boolean wins", (t) => {
  const world = JSON.parse(fs.readFileSync(WORLD_JSON, "utf8"));
  assert.equal(T.SWITCH in (world.pluginConfig ?? {}), false);
  assert.equal(T.SWITCH, "Val:hourlySkillingEvents");
  const read = PluginManager.getPluginConfig.bind(PluginManager);
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === T.SWITCH ? undefined : read(key, fallback)));
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(T.isEnabled(), false, "OFF under node --test");
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(T.isEnabled(), true, "ON live outside node --test"); } finally { process.env.NODE_TEST_CONTEXT = saved; }
  mockSwitch(t, true);
  assert.equal(T.isEnabled(), true);
  mockSwitch(t, false);
  assert.equal(T.isEnabled(), false);
});

test(":30 ET schedule, even/odd alternation, once per hour, max 1 active, disabled never spawns", (t) => {
  setup(t);
  makePlayer("Watcher");
  T.setClock(ET("2026-12-23T06:29:30-05:00"));
  assert.equal(T.checkSchedule(), false, "not before :30");
  T.setClock(ET("2026-12-23T06:30:05-05:00"));
  assert.equal(T.checkSchedule(), true);
  assert.equal(T.getActive().type, "star", "even ET hour -> Shooting Star");
  assert.equal(T.checkSchedule(), false, "at most once per hour");
  assert.equal(broadcasts.some((m) => /Shooting Star/.test(m) && /::star/.test(m) && /Lumbridge|Varrock|Falador/.test(m)), true, "spawn broadcast names event, place, command");
  T.despawnEvent("admin");
  assert.equal(T.checkSchedule(), false, "still once per hour after despawn");

  T.setClock(ET("2026-12-23T07:30:00-05:00"));
  assert.equal(T.checkSchedule(), true);
  assert.equal(T.getActive().type, "tree", "odd ET hour -> Evil Tree");
  T.setClock(ET("2026-12-23T08:30:00-05:00"));
  assert.equal(T.checkSchedule(), false, "an active event blocks a new one");
  assert.equal(T.getActive().type, "tree");
  T.despawnEvent("admin");

  // Admin-spawned event still up at :30: no second event.
  T.spawnEvent("star");
  T.setClock(ET("2026-12-23T09:30:00-05:00"));
  assert.equal(T.checkSchedule(), false);
  assert.equal(T.getActive().type, "star");
  T.despawnEvent("admin");

  T.setClock(ET("2026-12-23T09:31:00-05:00"));
  assert.equal(T.checkSchedule(), false, "only at minute 30");

  mockSwitch(t, false);
  T.setClock(ET("2026-12-23T10:30:00-05:00"));
  T.tick();
  assert.equal(T.getActive(), null, "disabled: no scheduled spawn");
  assert.equal(T.spawnEvent("star").ok, false);
});

test("next-event countdown points at the next :30 and its type", () => {
  const a = T.nextScheduled(ET("2026-12-23T06:10:00-05:00"));
  assert.equal(a.at, ET("2026-12-23T06:30:00-05:00"));
  assert.equal(a.type, "star");
  const b = T.nextScheduled(ET("2026-12-23T06:45:00-05:00"));
  assert.equal(b.at, ET("2026-12-23T07:30:00-05:00"));
  assert.equal(b.type, "tree");
  const c = T.nextScheduled(ET("2026-12-23T06:30:00-05:00"));
  assert.equal(c.at, ET("2026-12-23T07:30:00-05:00"));
});

test("25 minute despawn with a 5 minute warning and despawn broadcast", (t) => {
  setup(t);
  makePlayer("Watcher");
  const start = ET("2026-12-23T06:30:00-05:00");
  T.setClock(start);
  T.tick();
  const ev = T.getActive();
  assert.ok(ev);
  const obj = ev.object;
  T.setClock(start + 19 * 60 * 1000);
  T.tick();
  assert.equal(broadcasts.some((m) => /leaves in 5 minutes/.test(m)), false);
  T.setClock(start + 20 * 60 * 1000);
  T.tick();
  assert.equal(broadcasts.filter((m) => /leaves in 5 minutes/.test(m)).length, 1);
  T.tick();
  assert.equal(broadcasts.filter((m) => /leaves in 5 minutes/.test(m)).length, 1, "warning once");
  T.setClock(start + 25 * 60 * 1000);
  T.tick();
  assert.equal(T.getActive(), null);
  assert.equal(obj.removed, true, "object removed");
  assert.equal(broadcasts.some((m) => /crumbled away/.test(m)), true);
  assert.ok(players.size > 0);
});

test("shutdown removes the event object and stops the clock", (t) => {
  setup(t);
  T.spawnEvent("tree");
  const obj = T.getActive().object;
  const p = makePlayer("Chopper", { x: 2749, y: 3475 });
  click(p, "Chop");
  assert.equal(T.getSessions().size, 1);
  T.onShutdown();
  assert.equal(T.getActive(), null);
  assert.equal(obj.removed, true);
  assert.equal(T.getSessions().size, 0);
  assert.equal(T.getTickTask(), null);
});

test("Shooting Star: real Crashed Star locs step down size 6 -> 1, Mining XP + Stardust, tier bonus, depletion payout with bank overflow", (t) => {
  setup(t);
  T.spawnEvent("star");
  const ev = T.getActive();
  assert.equal(ev.size, 6);
  assert.equal(placed[0].id, 41224);
  const miner = makePlayer("Miner", { mining: 70 });
  const fullMiner = makePlayer("FullMiner", { mining: 1, full: true });
  const dabbler = makePlayer("Dabbler", { mining: 30 });
  assert.equal(click(miner, "Mine").handled, true);

  // Mine size 6 out (30).
  for (let i = 0; i < T.STAR_TIER_HP[6]; i++) T.mineSuccess(miner, ev);
  assert.equal(T.getActive(), ev);
  assert.equal(ev.size, 5);
  assert.equal(placed[placed.length - 1].id, 41225);
  assert.ok(miner.xp.Mining > 0, "Mining XP");
  assert.ok(miner.inv.getAmount(T.STARDUST) > 0, "Stardust");
  assert.ok(miner.inv.getAmount(995) >= 5000 + 6000, "tier-down coin bonus");

  // Low level (Mining 1) can mine every size.
  for (let i = 0; i < T.STAR_THRESHOLD; i++) T.mineSuccess(fullMiner, ev);
  for (let i = 0; i < 2; i++) T.mineSuccess(dabbler, ev);
  let guard = 0;
  while (T.getActive() && guard++ < 1000) T.mineSuccess(miner, ev);
  assert.equal(T.getActive(), null, "depleted");
  const locs = placed.map((o) => o.id);
  for (const id of [41224, 41225, 41226, 41227, 41228, 41229]) assert.ok(locs.includes(id), "tier loc " + id);
  assert.equal(placed.every((o) => o.removed), true, "all star objects removed");
  assert.ok(miner.inv.getAmount(995) >= 75000, "depletion coins");
  assert.equal(fullMiner.inv.getAmount(995) >= 75000, false);
  assert.ok(fullMiner.bank.getAmount(995) >= 75000, "full inventory -> bank");
  assert.ok(fullMiner.messages.some((m) => /sent to your bank/.test(m)));
  assert.ok(fullMiner.xp.Mining > 0, "level 1 miner gains XP");
  assert.equal(dabbler.bank.getAmount(995) + dabbler.inv.getAmount(995) >= 75000, false, "below threshold: no depletion payout");
  assert.equal(broadcasts.some((m) => /mined out/.test(m)), true);
});

test("Shooting Star mining session needs a pickaxe and runs on ticks", (t) => {
  setup(t);
  T.spawnEvent("star");
  const noPick = makePlayer("NoPick", { pickaxe: false, x: T.getActive().spot.x, y: T.getActive().spot.y - 1 });
  click(noPick, "Mine");
  assert.equal(T.getSessions().size, 0);
  assert.ok(noPick.messages.some((m) => /pickaxe/.test(m)));
  const sp = T.getActive().spot;
  const miner = makePlayer("Miner", { x: sp.x, y: sp.y - 1 });
  click(miner, "Mine");
  assert.equal(T.getSessions().size, 1);
  runSession(3);
  const c = T.getActive().contrib.get("miner");
  assert.ok(c && c.actions >= 2, "session mines over ticks");
  // Prospect reports the layer.
  click(miner, "Prospect", 2);
  assert.ok(miner.messages.some((m) => /size 6 crashed star/.test(m)));
  // Walking away stops mining.
  miner.loc = new Location(3000, 3000, 0);
  T.processSessions();
  assert.equal(T.getSessions().size, 0);
});

test("clicks on the natural Shooting Stars' objects elsewhere are left alone", (t) => {
  setup(t);
  T.spawnEvent("star");
  const event = { player: makePlayer("X"), objectId: 41224, clickType: 1, option: "Mine", location: { x: 3094, y: 3235, z: 0 }, handled: false };
  T.objectInteraction(event);
  assert.equal(event.handled, false);
});

test("Evil Tree: custom loc from real Dead tree, chop (WC XP, kindling) and feed (FM XP), HP drops, completion payout with bank overflow", (t) => {
  setup(t);
  const def = ObjectDefinition.forId(T.EVIL_TREE_ID);
  assert.equal(def?.name, "Evil Tree");
  assert.deepEqual(def.getInteractions().slice(0, 3), ["Chop", "Feed", "Inspect"]);
  assert.equal(def.getSizeX(), 2);
  assert.equal(def.getSizeY(), 2);
  assert.equal(ObjectDefinition.forId(T.EVIL_TREE_BASE_ID).name, "Dead tree");

  T.spawnEvent("tree");
  const ev = T.getActive();
  assert.equal(placed[0].id, T.EVIL_TREE_ID);
  const chopper = makePlayer("Chopper", { x: ev.spot.x, y: ev.spot.y - 1 });
  const feeder = makePlayer("Feeder", { x: ev.spot.x, y: ev.spot.y - 1, full: true });
  const dabbler = makePlayer("Dabbler", { x: ev.spot.x, y: ev.spot.y - 1 });

  click(chopper, "Chop");
  runSession(4);
  assert.ok(chopper.xp.Woodcutting > 0, "Woodcutting XP");
  assert.ok(ev.hp < T.TREE_HP, "HP drops");

  chopper.inv.addItem(new core.Item(T.KINDLING, 5));
  const before = ev.hp;
  const kindlingBefore = chopper.inv.getAmount(T.KINDLING);
  T.feedSuccess(chopper, ev);
  assert.equal(ev.hp, before - 2, "feeding takes 2 HP");
  assert.ok(chopper.xp.Firemaking > 0, "Firemaking XP");
  assert.equal(chopper.inv.getAmount(T.KINDLING), kindlingBefore - 1);

  // Item on tree: kindling feeds.
  const use = { player: chopper, objectId: T.EVIL_TREE_ID, itemId: T.KINDLING, location: { x: ev.spot.x, y: ev.spot.y, z: 0 }, handled: false };
  T.itemOnObject(use);
  assert.equal(use.handled, true);

  for (let i = 0; i < T.TREE_THRESHOLD; i++) T.chopSuccess(feeder, ev);
  for (let i = 0; i < 3; i++) T.chopSuccess(dabbler, ev);
  let guard = 0;
  while (T.getActive() && guard++ < 1000) T.chopSuccess(chopper, ev);
  assert.equal(T.getActive(), null);
  assert.equal(placed.every((o) => o.removed), true);
  assert.ok(chopper.inv.getAmount(995) >= 75000);
  assert.ok(chopper.inv.getAmount(1520) > 0, "noted willow logs");
  assert.ok(feeder.bank.getAmount(995) >= 75000, "full inventory -> bank");
  assert.ok(feeder.messages.some((m) => /sent to your bank/.test(m)));
  assert.equal(dabbler.inv.getAmount(995) >= 75000, false, "below threshold");
  assert.equal(broadcasts.some((m) => /felled/.test(m)), true);
});

test("offline helper gets the completion reward on login", (t) => {
  setup(t);
  T.spawnEvent("tree");
  const ev = T.getActive();
  const helper = makePlayer("Helper", { x: ev.spot.x, y: ev.spot.y - 1 });
  for (let i = 0; i < T.TREE_THRESHOLD; i++) T.chopSuccess(helper, ev);
  helper.registered = false;
  let guard = 0;
  while (T.getActive() && guard++ < 1000) T.chopSuccess(helper, ev);
  assert.equal(helper.inv.getAmount(995), 0);
  helper.registered = true;
  T.login({ player: helper });
  assert.ok(helper.inv.getAmount(995) >= 75000);
});

test("commands: ::star / ::tree teleport or status, ::skillingevent status/tp, admin spawn/despawn, rights", (t) => {
  setup(t);
  const player = makePlayer("Player");
  const admin = makePlayer("Admin", { rights: 2 });

  let ev = { base: "star", player, parts: ["star"], handled: false };
  T.onCommand(ev);
  assert.equal(ev.handled, true);
  assert.equal(teleports.length, 0);
  assert.ok(player.messages.some((m) => /No skilling event is active/.test(m)));

  T.skillingEventCommand({ player: admin, parts: ["skillingevent", "spawn", "star"] });
  assert.equal(T.getActive().type, "star");
  const spot = T.getActive().spot;
  player.messages.length = 0;
  T.onCommand({ base: "star", player, parts: ["star"], handled: false });
  assert.equal(teleports.length, 1, "::star teleports to the active star");
  assert.equal(confirms.length, 1, "through TeleportHandler.confirm");
  assert.equal(teleports[0].dest.getX(), spot.x);
  assert.equal(teleports[0].dest.getY(), spot.y - 1);

  player.messages.length = 0;
  T.typeCommand("tree", { player, parts: ["tree"] });
  assert.equal(teleports.length, 1, "::tree does not teleport to a star");
  assert.ok(player.messages.some((m) => /No Evil Tree is active/.test(m)));

  T.skillingEventCommand({ player, parts: ["skillingevent", "tp"] });
  assert.equal(teleports.length, 2);
  player.messages.length = 0;
  T.skillingEventCommand({ player, parts: ["skillingevent"] });
  assert.equal(teleports.length, 2);
  assert.ok(player.messages.some((m) => /Shooting Star is active/.test(m)));

  player.messages.length = 0;
  T.typeCommand("tree", { player, parts: ["tree", "spawn"] });
  assert.ok(player.messages.some((m) => /do not have the rights/.test(m)));
  T.typeCommand("star", { player: admin, parts: ["star", "despawn"] });
  assert.equal(T.getActive(), null);
  T.typeCommand("tree", { player: admin, parts: ["tree", "spawn"] });
  assert.equal(T.getActive().type, "tree");
  T.onCommand({ base: "star", player, parts: ["star"], handled: false });
  assert.equal(teleports.length, 2, "::star while a tree is up shows status");
  T.skillingEventCommand({ player: admin, parts: ["skillingevent", "despawn"] });
  assert.equal(T.getActive(), null);

  // Switch off: ::star is left to the natural Shooting Stars command.
  mockSwitch(t, false);
  const off = { base: "star", player, parts: ["star"], handled: false };
  T.onCommand(off);
  assert.equal(off.handled, false);
});

test("::stardust shows balance and redeems Stardust (inventory then bank)", (t) => {
  setup(t);
  const p = makePlayer("Dusty");
  p.inv.addItem(new core.Item(T.STARDUST, 45));
  p.bank.addItem(new core.Item(T.STARDUST, 20));
  T.stardustCommand({ player: p, parts: ["stardust"] });
  assert.ok(p.messages.some((m) => /45 stardust/.test(m)));
  T.stardustCommand({ player: p, parts: ["stardust", "buy", "gems"] });
  assert.equal(p.inv.getAmount(25537), 1);
  assert.equal(p.inv.getAmount(T.STARDUST), 5);
  T.stardustCommand({ player: p, parts: ["stardust", "buy", "clay"] });
  assert.equal(p.inv.getAmount(25533), 1);
  assert.equal(p.inv.getAmount(T.STARDUST), 0);
  assert.equal(p.bank.getAmount(T.STARDUST), 5, "rest paid from bank");
  T.stardustCommand({ player: p, parts: ["stardust", "buy", "coins"] });
  assert.equal(p.inv.getAmount(995), 0, "not enough");
});

test("spawn spots are walkable, unobstructed, dry, safe and away from the Edgeville hub", () => {
  const spawns = [...require("../data/definitions/npc-spawns.json"), ...require("../data/definitions/npc-spawns-custom.json")];
  for (const spot of [...T.STAR_SPOTS, ...T.TREE_SPOTS]) {
    assert.equal(spot.z, 0);
    RegionManager.loadMapFiles(spot.x, spot.y);
    for (let dx = -2; dx <= 3; dx++) {
      for (let dy = -2; dy <= 3; dy++) {
        const x = spot.x + dx, y = spot.y + dy;
        assert.equal(RegionManager.getClipping(x, y, 0, null), 0, spot.key + " tile " + x + "," + y + " open");
        assert.equal(RegionManager.isWater(new Location(x, y, 0)), false, spot.key + " tile " + x + "," + y + " dry");
        for (const o of MapObjects.getObjectsAt(new Location(x, y, 0), null)) {
          const l = o.getLocation();
          if (l.getX() !== x || l.getY() !== y) continue;
          assert.ok(o.getType() === 22 || (o.getType() === 10 && ObjectDefinition.forId(o.getId()).clipType === 0), spot.key + " no scenery object on " + x + "," + y + " (" + o.getId() + ")");
        }
      }
    }
    assert.equal(Wilderness.levelAt(spot.x, spot.y), 0, spot.key + " outside the Wilderness");
    const inHub = spot.x >= 3070 && spot.x <= 3110 && spot.y >= 3465 && spot.y <= 3515;
    assert.equal(inHub, false, spot.key + " away from the Edgeville hub");
    const near = spawns.filter((s) => s.level === 0 && Math.abs(s.x - spot.x) <= 3 && Math.abs(s.y - spot.y) <= 3);
    assert.equal(near.length, 0, spot.key + " no NPC spawns beside it");
    // Landing tile south of the footprint is open.
    assert.equal(RegionManager.getClipping(spot.x, spot.y - 1, 0, null), 0);
  }
});

test("IDs: real Crashed Star locs and Stardust; custom Evil Tree 65005 is free elsewhere; no timers", () => {
  for (const [size, id] of Object.entries(T.STAR_LOCS)) {
    assert.equal(ObjectDefinition.forId(id).name, "Crashed Star", "size " + size);
  }
  assert.equal(ItemDefinition.forId(T.STARDUST).getName?.() ?? ItemDefinition.forId(T.STARDUST).name, "Stardust");
  assert.equal(T.EVIL_TREE_ID, 65005);
  const custom = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "definitions", "custom-definitions.json"), "utf8"));
  assert.equal(custom.rows.some((r) => r.kind === "loc" && r.id === 65005), false);
  const text = fs.readFileSync(PLUGIN_FILE, "utf8");
  assert.match(text, /TeleportHandler\.confirm\(/);
  assert.doesNotMatch(text, /setInterval\(|setTimeout\(/);
});
