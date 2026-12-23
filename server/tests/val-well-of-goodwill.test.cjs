// Val: Well of Goodwill in Edgeville (MAR-121 / MAR-155). 25,000,000 GP fill, 2 hours of +25% XP and +10% Boss & Raid drop rate.
// Run: node --test tests/val-well-of-goodwill.test.cjs
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { Location } = require("../dist/game/model/Location");
const { ObjectSpawnDefinitionLoader } = require("../dist/game/definition/loader/impl/ObjectSpawnDefinitionLoader");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");

const Well = require("../plugins/world/ValWellOfGoodwill.plugin.js");
const Layout = require("../plugins/world/ValEdgevilleLayout.plugin.js");
const GemStall = require("../plugins/world/ValEdgevilleDuplicateGemStall.plugin.js");
const W = Well._test;
const core = PluginManager.getCoreApi();

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const world = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "world.json"), "utf8")).pluginConfig ?? {};
const COINS = 995;
const HOUR = 60 * 60 * 1000;
const T0 = Date.parse("2026-12-18T12:00:00Z");
// MAR-166: the Well of Goodwill replaces the regular Edgeville well (884) at (3084, 3502); it used to stand at (3094, 3502).
const WELL = [3084, 3502];
const footprint = [[3084, 3502], [3085, 3502], [3084, 3503], [3085, 3503]];
const OLD_FOOTPRINT = [[3094, 3502], [3095, 3502], [3094, 3503], [3095, 3503]];
const objsAt = (x, y) => [...(MapObjects.getObjectsAt(new Location(x, y, 0), null) || [])].filter((o) => o.getLocation().getX() === x && o.getLocation().getY() === y);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "val-well-"));
let stateFile = path.join(tmpDir, "well.json");

// --- plugin api harness ---
const online = [];
const hooks = { xp: [], login: [], startup: [], commands: new Map(), objects: new Map() };
const listeners = new Map();
const noop = () => undefined;
const api = new Proxy({
  core: new Proxy({
    ...core,
    World: new Proxy(core.World, { get: (t, k) => (k === "getPlayers" ? () => online : t[k]) }),
  }, { get: (t, k) => t[k] }),
  onCustomEvent: (name, fn) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
  onCanGainExperience: (fn) => hooks.xp.push(fn),
  onPlayerLogin: (fn) => hooks.login.push(fn),
  onServerStartup: (fn) => hooks.startup.push(fn),
  registerCommand: (name, fn) => hooks.commands.set(name, fn),
  onObjectInteraction: (name, actions) => hooks.objects.set(name, actions),
}, { get: (t, k) => (k in t ? t[k] : noop) });

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
const on = new Set();
function mockSwitches(t) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (on.has(key) ? true : readConfig(key, fallback)));
}

function player(name, coins = 0) {
  const messages = [];
  let held = coins;
  return {
    messages,
    coins: () => held,
    getUsername: () => name,
    sendMessage: (m) => messages.push(String(m)),
    getInventory: () => ({
      getAmount: (id) => (id === COINS ? held : 0),
      delete: (id, amount) => { if (id === COINS) held -= amount; },
    }),
  };
}

function cmd(p, ...parts) {
  hooks.commands.get("well")({ player: p, parts: ["well", ...parts] });
  return p.messages;
}
function broadcastTexts() {
  return online.flatMap((p) => p.messages);
}
function resetWell() {
  stateFile = path.join(tmpDir, "well-" + Math.random().toString(36).slice(2) + ".json");
  W.setStateFile(stateFile);
  W.loadState();
  W.setClock(T0);
  for (const p of online) p.messages.length = 0;
}

function xpMultiplier() {
  const event = { player: {}, skill: null, experience: 100, allow: null, multiplier: 1 };
  for (const fn of hooks.xp) fn(event);
  return event.multiplier;
}
function npcRules(npcId) {
  const rules = [];
  for (const fn of listeners.get("npc-drops:chance") ?? []) fn({ player: {}, npcId, source: "npc", rules });
  return rules;
}
function sourceRules(source) {
  const rules = [];
  for (const fn of listeners.get("drops:chance") ?? []) fn({ player: {}, source, rules });
  return rules;
}

const wellsAt = () => (MapObjects.getObjectsAt(new Location(WELL[0], WELL[1], 0), null) || []).filter((o) => o.getId() === W.WELL_ID);

before(async () => {
  await CachePipeline.initialize(path.join(__dirname, ".."));
  Document.apply(core, path.join(__dirname, ".."));
  RegionManager.init();
  ObjectDefinition.totalObjects = core.CacheDefinitions.getCounts().objects;
  for (let x = 3072; x <= 3112; x += 8) for (let y = 3472; y <= 3512; y += 8) RegionManager.loadMapFiles(x, y);
  new ObjectSpawnDefinitionLoader().load();
  Well.register(api);
  online.push(player("Reader A"), player("Reader B"));
});

after(() => {
  W.setClock(null);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("the switch is unset in world.json and off under node --test unless set explicitly", (t) => {
  assert.equal(W.SWITCH, "Val:wellOfGoodwill");
  assert.equal(W.SWITCH in world, false, "switch unset in world.json");
  assert.equal(W.isEnabled(), false, "off under node --test");
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === W.SWITCH ? true : readConfig(key, fallback)));
  assert.equal(W.isEnabled(), true, "explicit true wins");
  assert.equal(Well.config[W.SWITCH].type, "boolean");
});

test("switch off: no Well spawns, ::well says disabled, donations and boosts do nothing", () => {
  resetWell();
  assert.equal(W.spawnWell(core), false);
  assert.deepEqual(wellsAt(), []);
  const p = player("Off", 5_000_000);
  assert.match(cmd(p, "donate", "1m")[0], /disabled/);
  assert.equal(p.coins(), 5_000_000);
  assert.equal(W.getState().pool, 0);
  assert.equal(xpMultiplier(), 1);
});

test("the Well of Goodwill spawns in Edgeville on open ground without overlapping anything or blocking walkways", (t) => {
  mockSwitches(t);
  on.add("Val:edgevilleLayout");
  on.add("Val:edgevilleDuplicateGemStall");
  Layout._test.applyLayout(core);
  GemStall._test.spawnDuplicate(core);

  const def = ObjectDefinition.forId(W.WELL_ID);
  assert.equal(def.getName(), "Well of Goodwill");
  assert.deepEqual(def.getActions().filter(Boolean), ["Inspect", "Donate"]);
  assert.deepEqual([def.getSizeX(), def.getSizeY()], [2, 2]);

  // Before the Well spawns, the regular well (884) stands on (3084, 3502) and blocks its 2x2 footprint.
  assert.ok(objsAt(3084, 3502).some((o) => o.getId() === 884), "regular well 884 at (3084, 3502) before spawn");
  for (const [x, y] of footprint) {
    assert.equal(RegionManager.blocked(new Location(x, y, 0), null), true, "regular well blocks " + x + "," + y);
  }

  on.add(W.SWITCH);
  for (const fn of hooks.startup) fn();
  W.spawnWell(core); // a second startup does not stack another copy
  const wells = wellsAt();
  assert.equal(wells.length, 1);
  assert.equal(wells[0].getType(), 10);
  // MAR-166: the regular well is gone, and nothing is left on the Well's old spot north of the bank.
  for (const [x, y] of footprint) assert.ok(!objsAt(x, y).some((o) => o.getId() === 884), "regular well removed " + x + "," + y);
  for (const [x, y] of OLD_FOOTPRINT) {
    assert.ok(!objsAt(x, y).some((o) => o.getId() === W.WELL_ID), "no Well of Goodwill left at " + x + "," + y);
    assert.equal(RegionManager.blocked(new Location(x, y, 0), null), false, "old Well spot open " + x + "," + y);
  }
  for (const [x, y] of footprint) assert.ok(RegionManager.blocked(new Location(x, y, 0), null), "well blocks " + x + "," + y);

  // Walkways stay open on every side of the Well.
  for (const y of [3502, 3503]) {
    assert.equal(RegionManager.blocked(new Location(3083, y, 0), null), false, "west 3083," + y);
    assert.equal(RegionManager.blocked(new Location(3086, y, 0), null), false, "east 3086," + y);
  }
  for (const x of [3084, 3085]) {
    assert.equal(RegionManager.blocked(new Location(x, 3501, 0), null), false, "south " + x + ",3501");
    assert.equal(RegionManager.blocked(new Location(x, 3504, 0), null), false, "north " + x + ",3504");
  }
  // Not on teleport landings (3089,3502 spawn; 3087,3496 glory) and clear of the shop row.
  for (const [x, y] of [[3089, 3502], [3087, 3496]]) assert.ok(!footprint.some(([a, b]) => a === x && b === y));

  // No NPC spawn on the footprint (including the moved Emblem Trader at 3096,3503 and shop row at y=3506).
  const tiles = new Set(footprint.map(String));
  for (const file of ["npc-spawns.json", "npc-spawns-custom.json"]) {
    const raw = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
    const list = Array.isArray(raw) ? raw : raw.spawns || [];
    for (const npc of list) {
      const p = npc.position || npc;
      assert.ok(!tiles.has(String([p.x, p.y])), file + " NPC " + npc.id + " on the Well");
    }
  }
  assert.ok(!tiles.has(String([3096, 3503])));
  on.delete("Val:edgevilleLayout");
  on.delete("Val:edgevilleDuplicateGemStall");
});

test("::well shows progress, and amount parsing accepts k/m shorthand", (t) => {
  mockSwitches(t);
  on.add(W.SWITCH);
  resetWell();
  const p = player("Viewer");
  const lines = cmd(p);
  assert.match(lines[0], /0 \/ 25,000,000 GP/);
  assert.match(lines.join(" "), /::well donate/);
  assert.equal(W.parseAmount("2.5m"), 2_500_000);
  assert.equal(W.parseAmount("500k"), 500_000);
  assert.equal(W.parseAmount("2500000"), 2_500_000);
  assert.equal(W.parseAmount("2,500,000"), 2_500_000);
  assert.equal(W.parseAmount("abc"), null);
  assert.equal(W.parseAmount("-5"), null);
  on.delete(W.SWITCH);
});

test("donations: inventory coins only, minimum 100k, shorthand, and clear errors", (t) => {
  mockSwitches(t);
  on.add(W.SWITCH);
  resetWell();
  const poor = player("Poor", 50_000);
  cmd(poor, "donate", "500k");
  assert.match(poor.messages.at(-1), /don't have 500,000 coins/);
  assert.equal(poor.coins(), 50_000);

  const small = player("Small", 5_000_000);
  cmd(small, "donate", "50k");
  assert.match(small.messages.at(-1), /minimum Well of Goodwill donation is 100,000 GP/);
  assert.equal(small.coins(), 5_000_000);

  const bad = player("Bad", 5_000_000);
  cmd(bad, "donate", "lots");
  assert.match(bad.messages.at(-1), /Usage: ::well donate/);
  cmd(bad, "donate");
  assert.match(bad.messages.at(-1), /Usage: ::well donate/);

  const a = player("Alice", 3_000_000);
  cmd(a, "donate", "500k");
  assert.equal(a.coins(), 2_500_000);
  assert.equal(W.getState().pool, 500_000);
  assert.ok(broadcastTexts().some((m) => /Alice donated 500,000 GP\. Progress: 500,000 \/ 25,000,000 GP/.test(m)));
  on.delete(W.SWITCH);
});

test("4 players donating 6.25m each fill the Well to 25M and start the 2-hour boost", (t) => {
  mockSwitches(t);
  on.add(W.SWITCH);
  resetWell();
  assert.equal(W.boostActive(), false);
  assert.equal(xpMultiplier(), 1);
  const names = ["P1", "P2", "P3", "P4"];
  const players = names.map((n) => player(n, 6_250_000));
  for (const p of players.slice(0, 3)) {
    cmd(p, "donate", "6.25m");
    assert.equal(p.coins(), 0);
    assert.equal(W.boostActive(), false);
  }
  assert.equal(W.getState().pool, 18_750_000);
  const status = cmd(player("Viewer"));
  assert.match(status[0], /18,750,000 \/ 25,000,000 GP/);

  cmd(players[3], "donate", "6.25m");
  assert.equal(players[3].coins(), 0);
  assert.equal(W.getState().pool, 0);
  assert.equal(W.getState().boostUntil, T0 + 2 * HOUR);
  assert.equal(W.boostActive(), true);
  assert.ok(broadcastTexts().some((m) => /The Well of Goodwill is full!/.test(m) && /\+25% XP and \+10% Boss & Raid drop rate/.test(m)));

  // +25% XP, stacking multiplicatively with another hook's multiplier.
  assert.equal(xpMultiplier(), 1.25);
  const stacked = { player: {}, multiplier: 2 };
  for (const fn of hooks.xp) fn(stacked);
  assert.equal(stacked.multiplier, 2.5);

  // +10% boss rare rows and boss/raid uniques; ordinary NPCs and other sources untouched.
  const boss = npcRules(2042); // Zulrah
  assert.equal(boss.length, 1);
  assert.equal(boss[0].multiplier, 1.1);
  assert.equal(boss[0].rarerThan, 0.1);
  assert.deepEqual(npcRules(1), [], "non-boss NPC");
  assert.equal(sourceRules("Tombs of Amascut").length, 1);
  assert.equal(sourceRules("Theatre of Blood")[0].multiplier, 1.1);
  assert.deepEqual(sourceRules("Wintertodt"), []);

  const active = cmd(player("Viewer"));
  assert.match(active.join(" "), /ACTIVE.*2h 0m left/);

  // Donations while active count toward the next fill; filling again adds 2 hours.
  const rich = player("Rich", 35_000_000);
  cmd(rich, "donate", "4m");
  assert.equal(W.getState().pool, 4_000_000);
  assert.equal(W.getState().boostUntil, T0 + 2 * HOUR);
  cmd(rich, "donate", "all");
  assert.equal(rich.coins(), 10_000_000, "'all' only takes what the Well still needs (21m)");
  assert.equal(W.getState().pool, 0);
  assert.equal(W.getState().boostUntil, T0 + 4 * HOUR);

  // Expiry after 4 hours.
  W.setClock(T0 + 4 * HOUR - 1);
  assert.equal(W.boostActive(), true);
  W.setClock(T0 + 4 * HOUR);
  assert.equal(W.boostActive(), false);
  assert.equal(xpMultiplier(), 1);
  assert.deepEqual(npcRules(2042), []);
  assert.deepEqual(sourceRules("Tombs of Amascut"), []);
  on.delete(W.SWITCH);
});

test("a donation above what is left only takes the remainder; the last bit under 100k can be donated", (t) => {
  mockSwitches(t);
  on.add(W.SWITCH);
  resetWell();
  const p = player("Top", 35_000_000);
  cmd(p, "donate", "24.95m");
  assert.equal(W.getState().pool, 24_950_000);
  cmd(p, "donate", "50k");
  assert.equal(W.getState().pool, 0, "remaining 50k accepted below the usual minimum");
  assert.equal(p.coins(), 10_000_000);
  assert.equal(W.boostActive(), true);

  resetWell();
  const q = player("Over", 35_000_000);
  cmd(q, "donate", "30m");
  assert.equal(q.coins(), 10_000_000, "only 25m taken");
  assert.equal(W.boostActive(), true);
  on.delete(W.SWITCH);
});

test("pool and boost expiry persist across a reload", (t) => {
  mockSwitches(t);
  on.add(W.SWITCH);
  resetWell();
  const p = player("Saver", 5_000_000);
  cmd(p, "donate", "3m");
  const saved = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.equal(saved.pool, 3_000_000);

  W.setStateFile(stateFile); // simulates a restart: state is re-read from disk
  assert.deepEqual(W.getState(), { pool: 3_000_000, boostUntil: 0 });

  cmd(p, "donate", "2m");
  cmd(player("Saver2", 20_000_000), "donate", "20m");
  assert.equal(W.getState().boostUntil, T0 + 2 * HOUR);
  W.setStateFile(stateFile);
  assert.deepEqual(W.getState(), { pool: 0, boostUntil: T0 + 2 * HOUR });
  W.setClock(T0 + HOUR);
  assert.equal(W.boostActive(), true, "boost still running after reload");
  assert.equal(xpMultiplier(), 1.25);
  on.delete(W.SWITCH);
});

test("Inspect on the Well shows the status", (t) => {
  mockSwitches(t);
  on.add(W.SWITCH);
  resetWell();
  const well = wellsAt()[0];
  assert.ok(well, "spawned earlier");
  const p = player("Clicker");
  const actions = hooks.objects.get("Well of Goodwill");
  assert.equal(actions.Inspect({ player: p, object: well, objectId: W.WELL_ID }), true);
  assert.match(p.messages[0], /Well of Goodwill/);
  const other = { getId: () => 3485, getLocation: () => new Location(3200, 3200, 0) };
  assert.equal(actions.Inspect({ player: player("X"), object: other, objectId: 3485 }), false);
  on.delete(W.SWITCH);
});
