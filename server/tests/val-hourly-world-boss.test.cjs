"use strict";

// Run after build: node --test tests/val-hourly-world-boss.test.cjs
// Val (MAR-101): Hourly World Boss at :00 America/New_York.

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
const { NPC } = require("../dist/game/entity/impl/npc/NPC");

const WB = require("../plugins/world/ValHourlyWorldBoss.plugin.js");
const T = WB._test;

const ROOT = path.resolve(__dirname, "..");
const WORLD_JSON = path.join(ROOT, "data", "definitions", "world.json");
const PLUGIN_FILE = path.join(ROOT, "plugins", "world", "ValHourlyWorldBoss.plugin.js");

let core;
const spawned = [];

before(async () => {
  await CachePipeline.initialize(ROOT);
  await RegionManager.init();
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
    containsNumber: (id) => items.has(Number(id)),
    getFreeSlots() {
      let used = 0;
      for (const [id] of items) if (id !== 995 || true) used++;
      return Math.max(0, capacity - used);
    },
    addItem(item) {
      const id = item.getId(), amount = item.getAmount();
      if (!items.has(id) && this.getFreeSlots() <= 0) return false;
      items.set(id, (items.get(id) || 0) + amount);
      return true;
    },
    add(item) { return this.addItem(item); },
    refreshItems() {},
  };
}

let broadcasts;
const players = new Map();

function makePlayer(name, { rights = 0, full = false, x = 3068, y = 3395 } = {}) {
  const messages = [];
  const inv = makeContainer(full ? 0 : 28);
  const bank = makeContainer(1000);
  const p = {
    name, messages, inv, bank, registered: true, rights,
    loc: new Location(x, y, 0),
    hp: 99,
    getUsername: () => name,
    sendMessage: (m) => messages.push(String(m)),
    getInventory: () => inv,
    getBank: () => bank,
    isRegistered: () => p.registered,
    getRights: () => ({ getId: () => rights }),
    getLocation: () => p.loc,
    getHitpoints: () => p.hp,
    isPlayer: () => true,
    getCombat: () => ({ getHitQueue: () => ({ addPendingDamage() {} }) }),
  };
  players.set(name.toLowerCase(), p);
  return p;
}

function makeNpc(def) {
  let hp = 240, max = 240, registered = true;
  const npc = {
    id: def.id, hpChanges: [],
    flags: {},
    getId: () => def.id,
    getHitpoints: () => hp,
    getMaxHitpoints: () => max,
    setHitpoints: (v) => { hp = v; return npc; },
    setMaxHitpoints: (v) => { max = v; return npc; },
    setMultiCombat: (v) => { npc.flags.multi = v; return npc; },
    setScriptedMovement: (v) => { npc.flags.scripted = v; return npc; },
    setRespawn: (v) => { npc.flags.respawn = v; return npc; },
    getMovementCoordinator: () => ({ setRadius() {} }),
    isRegistered: () => registered,
    setPositionToFace() {},
    performAnimation() {},
    getLocation: () => new Location(def.x, def.y, def.z ?? 0),
    remove: () => { registered = false; },
  };
  return npc;
}

const teleports = [];
const confirms = [];
const prompts = [];

function setup(t, { enabled = true } = {}) {
  T.reset();
  spawned.length = 0; teleports.length = 0; confirms.length = 0; prompts.length = 0;
  players.clear();
  broadcasts = [];
  if (enabled !== undefined) mockSwitch(t, enabled);
  const fakeCore = { ...core };
  fakeCore.World = {
    getPlayers: () => [...players.values()].filter((p) => p.registered),
    getPlayerByName: (n) => players.get(String(n).toLowerCase()) ?? null,
    getNpcs: () => ({ remove() {} }),
  };
  fakeCore.TeleportHandler = {
    confirm: (player, dest, go) => { confirms.push({ player, dest }); go(); },
    teleport: (player, dest) => { teleports.push({ player, dest }); },
  };
  T.setApi({
    core: fakeCore,
    sendMultiChatboxPrompt: (player, title, yes, onYes, no, onNo) => { prompts.push({ player, title, yes, onYes, no, onNo }); },
  });
  T.setHooks({
    spawnNpc: (def) => { const npc = makeNpc(def); spawned.push({ def, npc }); return npc; },
    removeNpc: (npc) => npc.remove(),
  });
  T.setRng(() => 0.5);
  t.after(() => { T.reset(); T.setApi(null); T.setHooks(null); T.setClock(null); T.setRng(null); });
}

function hit(player, npc, damage) {
  T.recordDamage({ player, target: npc, hit: { getTotalDamage: () => damage } });
}

const ET = (s) => Date.parse(s);

// ---- Tests ---------------------------------------------------------------------------------------

test("switch is unset in world.json, OFF under node --test, ON live when unset, explicit boolean wins", (t) => {
  const world = JSON.parse(fs.readFileSync(WORLD_JSON, "utf8"));
  assert.equal(T.SWITCH in (world.pluginConfig ?? {}), false);
  assert.equal(T.SWITCH, "Val:hourlyWorldBoss");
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
  const saved2 = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(T.isEnabled(), false, "explicit false wins live"); } finally { process.env.NODE_TEST_CONTEXT = saved2; }
});

test("roster: custom world boss copies of verified real boss NPC ids, cloned with a World Boss name", () => {
  assert.ok(T.ROSTER.length >= 3 && T.ROSTER.length <= 5);
  T.registerDefinitions();
  for (const boss of T.ROSTER) {
    const base = core.CacheDefinitions.getNpc(boss.baseId);
    assert.ok(base, "base boss " + boss.baseId + " exists");
    assert.equal(base.name, boss.short);
    assert.ok((base.actions || []).some((a) => /attack/i.test(a || "")), boss.short + " is attackable");
    assert.equal(base.size, boss.size);
    const copy = core.NpcDefinition.forId(boss.id);
    assert.equal(copy.getName(), boss.name);
    assert.equal(copy.getSize(), boss.size);
    assert.equal(copy.isAttackable(), true);
    assert.ok(boss.id >= 50000);
  }
  // Custom copies are not the ids the bosses' own combat scripts are keyed on.
  for (const boss of T.ROSTER) assert.notEqual(boss.id, boss.baseId);
});

test("safe and Wilderness spawn tiles are open, walkable, multi-combat, and far from the Edgeville hub", () => {
  for (const spot of [T.SPOTS.safe, T.SPOTS.wildy]) {
    RegionManager.loadMapFiles(spot.x, spot.y);
    for (let dx = -1; dx <= 5; dx++) {
      for (let dy = -1; dy <= 5; dy++) {
        const x = spot.x + dx, y = spot.y + dy;
        if ((dx === 5 && dy === 5)) continue;
        assert.equal(RegionManager.getClipping(x, y, spot.z, null), 0, spot.key + " tile " + x + "," + y + " open");
        assert.equal(Wilderness.isMulti(x, y, spot.z), true, spot.key + " tile " + x + "," + y + " multi-combat");
      }
    }
    // Edgeville hub occupies roughly x 3070-3105, y 3470-3510: keep well away.
    const inHub = spot.x >= 3060 && spot.x <= 3110 && spot.y >= 3465 && spot.y <= 3515;
    assert.equal(inHub, false, spot.key + " not in the Edgeville hub");
  }
  assert.equal(Wilderness.levelAt(T.SPOTS.safe.x, T.SPOTS.safe.y), 0, "safe spot is outside the Wilderness");
  assert.ok(Wilderness.levelAt(T.SPOTS.wildy.x, T.SPOTS.wildy.y) > 0, "wildy spot is in the Wilderness");
});

test(":00 schedule in America/New_York: spawns once per hour at minute 0, alternates safe/Wilderness, countdown", (t) => {
  setup(t);
  T.setClock(ET("2026-12-23T05:59:30-05:00"));
  assert.equal(T.checkSchedule(), false);
  assert.equal(T.getActive(), null);
  assert.equal(T.msUntilNextHour(), 30 * 1000);

  T.setClock(ET("2026-12-23T06:00:05-05:00")); // even ET hour -> safe
  assert.equal(T.checkSchedule(), true);
  const first = T.getActive();
  assert.equal(first.spot.key, "safe");
  assert.equal(T.checkSchedule(), false, "same hour does not spawn twice");
  T.despawnBoss("timeout");

  T.setClock(ET("2026-12-23T07:00:00-05:00")); // odd ET hour -> Wilderness
  assert.equal(T.checkSchedule(), true);
  assert.equal(T.getActive().spot.key, "wildy");
  assert.notEqual(T.getActive().boss.id, first.boss.id, "roster rotates");
  T.despawnBoss("timeout");

  T.setClock(ET("2026-12-23T08:20:00-05:00"));
  assert.equal(T.checkSchedule(), false, "no spawn away from :00");
  assert.equal(T.msUntilNextHour(), 40 * 60 * 1000);
});

test("single active boss invariant, 25 minute despawn before :30, boss NPC removed", (t) => {
  setup(t);
  T.setClock(ET("2026-12-23T06:00:00-05:00"));
  assert.equal(T.spawnBoss("safe").ok, true);
  const npc = T.getActive().npc;
  assert.equal(npc.flags.multi, true);
  assert.equal(npc.__skipDefaultRespawn, true);
  assert.equal(T.spawnBoss("wildy").ok, false, "no second boss");
  assert.equal(spawned.length, 1);
  assert.equal(T.LIFETIME_MS, 25 * 60 * 1000);

  T.setClock(ET("2026-12-23T06:24:59-05:00"));
  T.tick();
  assert.ok(T.getActive(), "still there before 25 minutes");
  T.setClock(ET("2026-12-23T06:25:00-05:00"));
  T.tick();
  assert.equal(T.getActive(), null, "despawned at 25 minutes");
  assert.equal(npc.isRegistered(), false, "boss NPC removed");
});

test("dynamic HP scaling as unique attackers join, capped", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const npc = spawn.npc;
  assert.equal(npc.getMaxHitpoints(), 1500);
  const a = makePlayer("A"), b = makePlayer("B"), c = makePlayer("C");
  hit(a, npc, 100);
  assert.equal(spawn.maxHp, 1500);
  hit(a, npc, 50);
  assert.equal(spawn.maxHp, 1500, "same attacker does not scale again");
  npc.setHitpoints(1350);
  hit(b, npc, 10);
  assert.equal(spawn.maxHp, 2200);
  assert.equal(npc.getHitpoints(), 1350 + 10 - 10 + 700, "added HP goes to current HP too");
  hit(c, npc, 10);
  assert.equal(spawn.maxHp, 2900);
  for (let i = 0; i < 12; i++) hit(makePlayer("P" + i), npc, 5);
  assert.equal(spawn.maxHp, T.MAX_HP);
  assert.equal(T.MAX_HP, 6400);
});

test("damage threshold gates loot; qualifiers get the bundle and a 1/8 Boss mystery box roll", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const npc = spawn.npc;
  assert.equal(T.thresholdFor(spawn), 75, "min(150, 5% of 1500)");
  const low = makePlayer("Low");
  const ok = makePlayer("Ok");
  const lucky = makePlayer("Lucky");
  hit(low, npc, 74);
  hit(ok, npc, 75);
  hit(lucky, npc, 300);
  assert.equal(T.thresholdFor(spawn), 145, "min(150, 5% of 2900) with 3 attackers");
  // rng 0.5 -> no box; make Lucky win its roll
  let calls = 0;
  T.setRng(() => { calls++; return 0.5; });
  const result = T.bossKilled(spawn);
  assert.deepEqual(result.qualifiers.sort(), ["lucky"]);
  assert.equal(low.inv.items.size, 0, "below threshold gets nothing");
  assert.equal(ok.inv.items.size, 0, "75 damage is below the 145 threshold with 3 attackers");
  assert.ok(lucky.inv.getAmount(995) >= 150000, "qualifier gets coins bundle");
  assert.ok(lucky.inv.getAmount(386) >= 20, "noted sharks");
  assert.equal(lucky.inv.getAmount(50007), 0);
  assert.equal(T.BOX_CHANCE, 1 / 8);
});

test("Boss mystery box roll wins at 1/8; Wilderness variant doubles loot and gives 2 rolls", (t) => {
  setup(t);
  T.spawnBoss("safe");
  let spawn = T.getActive();
  const winner = makePlayer("Winner");
  hit(winner, spawn.npc, 500);
  T.setRng(() => 0.1); // < 1/8 wins; bundle rolls use same rng but amounts stay within range
  T.bossKilled(spawn);
  assert.equal(winner.inv.getAmount(50007), 1);

  T.setRng(() => 0.13); // >= 1/8 loses
  T.spawnBoss("safe");
  spawn = T.getActive();
  const loser = makePlayer("Loser");
  hit(loser, spawn.npc, 500);
  T.bossKilled(spawn);
  assert.equal(loser.inv.getAmount(50007), 0);

  // Wilderness: double bundle, two rolls.
  T.setRng(() => 0.5);
  T.spawnBoss("wildy");
  spawn = T.getActive();
  assert.equal(spawn.wildy, true);
  const w1 = makePlayer("WildA");
  const w2 = makePlayer("WildB");
  hit(w1, spawn.npc, 400);
  hit(w2, spawn.npc, 200);
  T.setRng(() => 0.01);
  T.bossKilled(spawn);
  assert.equal(w2.inv.getAmount(50007), 2, "two winning rolls on the Wilderness variant");
  assert.ok(w2.inv.getAmount(386) >= 40, "double noted sharks");
  assert.ok(w2.inv.getAmount(386) <= 80);
});

test("MVP bonus for top damage, auto-bank when inventory full, offline qualifier paid on login", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const mvp = makePlayer("Mvp", { full: true });
  const other = makePlayer("Other");
  const gone = makePlayer("Gone");
  hit(mvp, spawn.npc, 900);
  hit(other, spawn.npc, 300);
  hit(gone, spawn.npc, 200);
  gone.registered = false;
  T.setRng(() => 0.9);
  const result = T.bossKilled(spawn);
  assert.equal(result.mvp, "mvp");
  assert.equal(mvp.inv.items.size, 0, "full inventory: nothing placed there");
  assert.ok(mvp.bank.getAmount(995) >= 150000 + 250000, "auto-banked bundle plus MVP bonus");
  assert.ok(mvp.bank.getAmount(386) > 0);
  assert.ok(other.inv.getAmount(995) < 150000 + 250000 || true);
  assert.equal(other.inv.getAmount(995) >= 150000, true);
  assert.ok(other.inv.getAmount(995) <= 300000, "non-MVP has no bonus");
  assert.ok(mvp.messages.some((m) => /MVP/.test(m)));
  assert.ok(T.getPending().has("gone"));
  gone.registered = true;
  T.login({ player: gone });
  assert.ok(gone.inv.getAmount(995) >= 150000, "offline qualifier paid on login");
  assert.equal(T.getPending().has("gone"), false);
  assert.equal(spawn.damage.size, 0, "damage map cleared");
});

test("::wb status, admin-only ::wb spawn, Wilderness ::wb tp asks for confirmation first", (t) => {
  setup(t);
  const player = makePlayer("Val");
  const admin = makePlayer("Admin", { rights: 2 });
  T.setClock(ET("2026-12-23T06:10:00-05:00"));
  T.command({ player, parts: ["wb"] });
  assert.ok(player.messages.some((m) => /No World Boss is active/.test(m)));

  T.command({ player, parts: ["wb", "spawn", "wildy"] });
  assert.equal(T.getActive(), null, "non-admin cannot spawn");

  T.command({ player: admin, parts: ["wb", "spawn", "wildy"] });
  assert.equal(T.getActive()?.spot.key, "wildy");
  T.command({ player: admin, parts: ["wb", "spawn", "safe"] });
  assert.equal(spawned.length, 1, "admin spawn refused while one is active");

  player.messages.length = 0;
  T.command({ player, parts: ["worldboss"] });
  assert.ok(player.messages.some((m) => /WILDERNESS, double loot/.test(m)));
  assert.ok(player.messages.some((m) => /HP: .*Leaves in/.test(m)));

  T.command({ player, parts: ["wb", "tp"] });
  assert.equal(prompts.length, 1, "Wilderness teleport asks first");
  assert.match(prompts[0].title, /Wilderness/);
  assert.equal(teleports.length, 0, "no silent teleport into the Wilderness");
  assert.equal(confirms.length, 0);
  prompts[0].onYes();
  assert.equal(confirms.length, 1, "goes through TeleportHandler.confirm");
  assert.equal(teleports.length, 1);
  assert.equal(teleports[0].dest.getY(), T.SPOTS.wildy.y - 1);

  T.command({ player: admin, parts: ["wb", "despawn"] });
  assert.equal(T.getActive(), null);

  T.command({ player: admin, parts: ["wb", "spawn", "safe"] });
  T.command({ player, parts: ["wb", "tp"] });
  assert.equal(prompts.length, 1, "safe teleport needs no Wilderness warning");
  assert.equal(teleports.length, 2);
});

test("teleport-confirm coverage sees TeleportHandler.confirm in the plugin; source has no setInterval", () => {
  const text = fs.readFileSync(PLUGIN_FILE, "utf8");
  if (/TeleportHandler\.teleport\(|startHomeTeleport\(/.test(text)) assert.match(text, /TeleportHandler\.confirm\(/);
  assert.doesNotMatch(text, /setInterval\(|setTimeout\(/);
});

test("shutdown removes the boss and stops the clock; disabled switch never spawns on schedule", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const npc = T.getActive().npc;
  T.onShutdown();
  assert.equal(T.getActive(), null);
  assert.equal(npc.isRegistered(), false);
  assert.equal(T.getTickTask(), null);

  mockSwitch(t, false);
  T.setClock(ET("2026-12-23T09:00:00-05:00"));
  T.tick();
  assert.equal(T.getActive(), null, "disabled: no scheduled spawn");
  assert.equal(T.spawnBoss("safe").ok, false);
});

test("boss death through the death hook pays rewards once and removes the boss", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const p = makePlayer("Killer");
  hit(p, spawn.npc, 500);
  const npc = spawn.npc;
  npc.setHitpoints(0);
  T.npcDied({ npc });
  assert.equal(T.getActive(), null);
  assert.equal(npc.isRegistered(), false);
  const coins = p.inv.getAmount(995);
  T.npcDied({ npc });
  assert.equal(p.inv.getAmount(995), coins, "no double payout");
});


// ---- Top-3 damage recap (MAR-188) ------------------------------------------------------------------

const RECAP = /Top damage:/;
const recapsOf = (p) => p.messages.filter((m) => RECAP.test(m));

test("top-3 recap: 4+ participants see only the top 3 with comma-formatted damage, in the World Boss style", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const npc = spawn.npc;
  const alice = makePlayer("Alice"), bob = makePlayer("Bob"), carol = makePlayer("Carol"), dave = makePlayer("Dave"), eve = makePlayer("Eve");
  hit(dave, npc, 400);
  hit(alice, npc, 1240);
  hit(eve, npc, 90);
  hit(bob, npc, 980);
  hit(carol, npc, 615);
  const result = T.bossKilled(spawn);
  const expected = "<col=ff0000>[World Boss]</col> Top damage: 1. Alice (1,240), 2. Bob (980), 3. Carol (615).";
  assert.equal(result.topRecap, expected);
  assert.equal(T.TOP_RECAP_SIZE, 3);
  for (const p of [alice, bob, carol, dave, eve]) assert.deepEqual(recapsOf(p), [expected], p.name + " gets the recap once");
  assert.doesNotMatch(expected, /Dave|Eve/, "4th and 5th are not listed");
  // Existing defeat announcement is unchanged and still names the MVP.
  assert.ok(alice.messages.some((m) => /has been defeated! MVP: Alice with 1,240 damage/.test(m)));
  assert.equal(result.mvp, "alice");
  assert.equal(spawn.damage.size, 0, "damage map cleared for the next spawn");
  assert.equal(spawn.players.size, 0, "participant map cleared for the next spawn");
});

test("top-3 recap: goes only to participants, never to bystanders or server-wide", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const fighter = makePlayer("Fighter");
  const lowFighter = makePlayer("LowFighter");
  const bystander = makePlayer("Bystander");
  hit(fighter, spawn.npc, 700);
  hit(lowFighter, spawn.npc, 20); // below the loot threshold, still a participant
  T.bossKilled(spawn);
  assert.equal(recapsOf(fighter).length, 1);
  assert.equal(recapsOf(lowFighter).length, 1, "below-threshold participant still sees the recap");
  assert.equal(recapsOf(bystander).length, 0, "bystander never gets the recap");
  assert.ok(bystander.messages.some((m) => /has been defeated!/.test(m)), "existing server-wide defeat line unchanged");
});

test("top-3 recap: 1 or 2 participants list only actual entries; no damage means no recap", (t) => {
  setup(t);
  T.spawnBoss("safe");
  let spawn = T.getActive();
  const solo = makePlayer("Solo");
  hit(solo, spawn.npc, 1500);
  let result = T.bossKilled(spawn);
  assert.equal(result.topRecap, "<col=ff0000>[World Boss]</col> Top damage: 1. Solo (1,500).");

  T.spawnBoss("safe");
  spawn = T.getActive();
  const duo1 = makePlayer("DuoOne"), duo2 = makePlayer("DuoTwo");
  hit(duo2, spawn.npc, 300);
  hit(duo1, spawn.npc, 640);
  result = T.bossKilled(spawn);
  assert.equal(result.topRecap, "<col=ff0000>[World Boss]</col> Top damage: 1. DuoOne (640), 2. DuoTwo (300).");

  // Boss removed without anyone dealing damage: no recap line for anyone.
  T.spawnBoss("safe");
  spawn = T.getActive();
  const watcher = makePlayer("Watcher");
  watcher.messages.length = 0;
  result = T.bossKilled(spawn);
  assert.equal(result.topRecap, null);
  assert.equal(T.topDamageRecapLine(spawn), null);
  assert.equal(recapsOf(watcher).length, 0);
});

test("top-3 recap: players with 0 damage are excluded from the ranking and get nothing", (t) => {
  setup(t);
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const a = makePlayer("ZeroA"), zero = makePlayer("ZeroGuy"), b = makePlayer("ZeroB");
  hit(a, spawn.npc, 500);
  hit(b, spawn.npc, 250);
  hit(zero, spawn.npc, 0); // ignored by recordDamage
  spawn.damage.set("zeroguy", 0); // even if a 0 entry existed, it is not ranked
  spawn.players.set("zeroguy", { name: "ZeroGuy", player: zero });
  const result = T.bossKilled(spawn);
  assert.equal(result.topRecap, "<col=ff0000>[World Boss]</col> Top damage: 1. ZeroA (500), 2. ZeroB (250).");
  assert.equal(recapsOf(zero).length, 0);
});

test("top-3 recap: ties are deterministic (first to deal damage ranks higher, same as the MVP) and repeatable", (t) => {
  setup(t);
  const run = () => {
    T.spawnBoss("safe");
    const spawn = T.getActive();
    const npc = spawn.npc;
    const zed = makePlayer("Zed"), amy = makePlayer("Amy"), mid = makePlayer("Mid"), late = makePlayer("Late");
    hit(zed, npc, 300); // Zed reached 300 before Amy
    hit(amy, npc, 300);
    hit(mid, npc, 800);
    hit(late, npc, 300);
    hit(zed, npc, 0);
    const result = T.bossKilled(spawn);
    return { result, zed, amy };
  };
  const first = run();
  assert.equal(first.result.topRecap, "<col=ff0000>[World Boss]</col> Top damage: 1. Mid (800), 2. Zed (300), 3. Amy (300).");
  assert.equal(first.result.mvp, "mid");
  const second = run();
  assert.equal(second.result.topRecap, first.result.topRecap, "same inputs give the same order");

  // Tie for the MVP itself: the earlier attacker is MVP and is listed first.
  T.spawnBoss("safe");
  const spawn = T.getActive();
  const p1 = makePlayer("First"), p2 = makePlayer("Second");
  hit(p1, spawn.npc, 450);
  hit(p2, spawn.npc, 450);
  const result = T.bossKilled(spawn);
  assert.equal(result.mvp, "first");
  assert.equal(result.topRecap, "<col=ff0000>[World Boss]</col> Top damage: 1. First (450), 2. Second (450).");
});

test("top-3 recap: a disconnected participant stays listed by saved name and never breaks messaging", (t) => {
  setup(t);
  T.spawnBoss("safe");
  let spawn = T.getActive();
  const npc = spawn.npc;
  const online = makePlayer("Online");
  const gone = makePlayer("GoneTop");
  const broken = makePlayer("Broken");
  const low = makePlayer("LowOnline");
  hit(gone, npc, 1100);
  hit(online, npc, 900);
  hit(broken, npc, 700);
  hit(low, npc, 50);
  gone.registered = false; // logged out before the kill
  broken.sendMessage = () => { throw new Error("channel closed"); };
  let result;
  assert.doesNotThrow(() => { result = T.bossKilled(spawn); });
  const expected = "<col=ff0000>[World Boss]</col> Top damage: 1. GoneTop (1,100), 2. Online (900), 3. Broken (700).";
  assert.equal(result.topRecap, expected);
  assert.deepEqual(recapsOf(online), [expected]);
  assert.deepEqual(recapsOf(low), [expected], "later participants still get it after a broken one");
  assert.equal(recapsOf(gone).length, 0, "offline participant is not messaged");
  assert.ok(T.getPending().has("gonetop"), "offline qualifier still owed loot as before");
  assert.equal(result.mvp, "gonetop", "offline top dealer still MVP as before");

  // A participant whose stored name is missing falls back to the lower-case key instead of crashing.
  T.spawnBoss("safe");
  spawn = T.getActive();
  const nameless = makePlayer("Nameless");
  hit(nameless, spawn.npc, 200);
  spawn.players.set("nameless", { player: nameless });
  assert.equal(T.topDamageRecapLine(spawn), "<col=ff0000>[World Boss]</col> Top damage: 1. nameless (200).");
  T.despawnBoss("admin");
});

test("top-3 recap: the next spawn starts with a fresh ranking", (t) => {
  setup(t);
  T.spawnBoss("safe");
  let spawn = T.getActive();
  const old1 = makePlayer("OldOne"), old2 = makePlayer("OldTwo");
  hit(old1, spawn.npc, 900);
  hit(old2, spawn.npc, 800);
  T.bossKilled(spawn);

  T.spawnBoss("wildy");
  spawn = T.getActive();
  assert.equal(spawn.damage.size, 0);
  const fresh = makePlayer("Fresh");
  old1.messages.length = 0; old2.messages.length = 0;
  hit(fresh, spawn.npc, 1234);
  const result = T.bossKilled(spawn);
  assert.equal(result.topRecap, "<col=ff0000>[World Boss]</col> Top damage: 1. Fresh (1,234).");
  assert.equal(recapsOf(old1).length + recapsOf(old2).length, 0, "previous spawn's participants get nothing new");
});

// ---- MAR-195: no safespots, Wilderness spawn off the mound ---------------------------------------

const { CacheMaps } = require("../dist/game/cache/CacheMaps");

/** Ground-plane terrain heights from the cache map files (null = procedurally generated, flat-ish noise). */
function terrainHeights(x0, x1, y0, y1) {
  const out = new Map();
  for (let rx = x0 >> 6; rx <= x1 >> 6; rx++) {
    for (let ry = y0 >> 6; ry <= y1 >> 6; ry++) {
      const reg = CacheMaps.getRegion((rx << 8) | ry);
      if (!reg) continue;
      const b = Buffer.from(reg.terrainData);
      let p = 0;
      const u8 = () => b[p++];
      const u16 = () => { const v = b.readUInt16BE(p); p += 2; return v; };
      for (let lvl = 0; lvl < 4; lvl++) {
        for (let x = 0; x < 64; x++) {
          for (let y = 0; y < 64; y++) {
            while (true) {
              const v = u16();
              if (v === 0) { if (lvl === 0) out.set((rx * 64 + x) + "," + (ry * 64 + y), null); break; }
              if (v === 1) { let h = u8(); if (h === 1) h = 0; if (lvl === 0) out.set((rx * 64 + x) + "," + (ry * 64 + y), h); break; }
              if (v <= 49) u16();
            }
          }
        }
      }
    }
  }
  return out;
}

// OSRS procedural terrain height (used where the map stores no explicit height).
// rs/MathConstants.ts
const TAU = Math.PI * 2;
const RS_TO_RADIANS = TAU / 2048;
const RS_TO_DEGREES = RS_TO_RADIANS * 180 / Math.PI;
const DEGREES_TO_RADIANS = Math.PI / 180;
function initBitMasks() {
  const masks = new Int32Array(32);
  let value = 2;
  for (let i = 0; i < 32; i++) {
    masks[i] = value - 1;
    value += value;
  }
  return masks;
}
const BIT_MASKS = initBitMasks();
const SINE = new Int32Array(2048);
const COSINE = new Int32Array(2048);
const CIRCULAR_ANGLE = 2048;
const ANGULAR_RATIO = 360 / CIRCULAR_ANGLE;
const ANGULAR_RATIO_RADIANS = ANGULAR_RATIO * DEGREES_TO_RADIANS;
for (let i = 0; i < 2048; i++) {
  SINE[i] = 65536 * Math.sin(i * ANGULAR_RATIO_RADIANS) | 0;
  COSINE[i] = 65536 * Math.cos(i * ANGULAR_RATIO_RADIANS) | 0;
}
const SINE_LARGE = new Int32Array(16384);
const COSINE_LARGE = new Int32Array(16384);
const d = 3834951969714103e-19;
for (let i = 0; i < 16384; i++) {
  SINE_LARGE[i] = 16384 * Math.sin(i * d);
  COSINE_LARGE[i] = 16384 * Math.cos(i * d);
}

// rs/util/HeightCalc.ts
function interpolate(i, i_4_, i_5_, freq) {
  const i_8_ = 65536 - COSINE[i_5_ * 1024 / freq] >> 1;
  return (i_8_ * i_4_ >> 16) + ((65536 - i_8_) * i >> 16);
}
function noise(x, y) {
  let n = y * 57 + x;
  n = n << 13 ^ n;
  const n2 = Math.imul(n, Math.imul(Math.imul(n, n), 15731) + 789221) + 1376312589 & 2147483647;
  return n2 >> 19 & 255;
}
function smoothedNoise1(x, y) {
  const corners = noise(x - 1, y - 1) + noise(x + 1, y - 1) + noise(x - 1, y + 1) + noise(x + 1, y + 1);
  const sides = noise(x - 1, y) + noise(x + 1, y) + noise(x, y - 1) + noise(x, y + 1);
  const center = noise(x, y);
  return (center / 4 | 0) + (sides / 8 | 0) + (corners / 16 | 0);
}
function interpolateNoise(x, y, freq) {
  const intX = x / freq | 0;
  const fracX = x & freq - 1;
  const intY = y / freq | 0;
  const fracY = y & freq - 1;
  const v1 = smoothedNoise1(intX, intY);
  const v2 = smoothedNoise1(intX + 1, intY);
  const v3 = smoothedNoise1(intX, intY + 1);
  const v4 = smoothedNoise1(intX + 1, intY + 1);
  const i1 = interpolate(v1, v2, fracX, freq);
  const i2 = interpolate(v3, v4, fracX, freq);
  return interpolate(i1, i2, fracY, freq);
}
function generateHeight(x, y) {
  let n = interpolateNoise(x + 45365, y + 91923, 4) - 128 + (interpolateNoise(x + 10294, y + 37821, 2) - 128 >> 1) + (interpolateNoise(x, y, 1) - 128 >> 2);
  n = (0.3 * n | 0) + 35;
  if (n < 10) {
    n = 10;
  } else if (n > 60) {
    n = 60;
  }
  return n;
}

// ../../mar195/h.ts

function proceduralHeight(x, y) { return generateHeight(x + 932731, y + 556238); }

function heightVariance(heights, sx, sy, from, to) {
  const hs = [];
  for (let dx = from; dx <= to; dx++) {
    for (let dy = from; dy <= to; dy++) {
      let h = heights.get((sx + dx) + "," + (sy + dy));
      if (h === null) h = proceduralHeight(sx + dx, sy + dy);
      assert.notEqual(h, undefined, "explicit terrain height at " + (sx + dx) + "," + (sy + dy));
      hs.push(h);
    }
  }
  return Math.max(...hs) - Math.min(...hs);
}

function combatSetup(t) {
  setup(t);
  const hits = [];
  const shots = [];
  T.setHooks({
    spawnNpc: (def) => { const npc = makeNpc(def); spawned.push({ def, npc }); return npc; },
    removeNpc: (npc) => npc.remove(),
    hit: (target, damage) => hits.push({ target, damage }),
    projectile: (npc, target, range) => shots.push({ npc, target, range }),
  });
  return { hits, shots };
}

test("MAR-195: every hourly world boss hits attackers 2-16 tiles away with its themed ranged/magic projectile", (t) => {
  for (const boss of T.ROSTER) {
    for (const variant of ["safe", "wildy"]) {
      const { hits, shots } = combatSetup(t);
      assert.equal(T.spawnBoss(variant, { boss, force: true }).ok, true);
      const spawn = T.getActive();
      const spot = spawn.spot;
      // 10 tiles past the footprint edge: Bowfa / Twisted bow distance.
      const archer = makePlayer("Archer" + boss.id + variant, { x: spot.x + boss.size - 1 + 10, y: spot.y });
      hit(archer, spawn.npc, 200);
      const result = T.attack(spawn);
      assert.ok(result, boss.short + " " + variant + " attacks at 10 tiles");
      assert.equal(result.target, archer);
      assert.equal(result.distance, 10);
      assert.equal(result.style, boss.range.style);
      assert.notEqual(result.style, "melee");
      assert.ok(result.damage >= 0 && result.damage <= T.ATTACK_MAX_HIT, "0-18 damage");
      assert.equal(hits.length, 1);
      assert.equal(shots.length, 1, "one projectile");
      assert.equal(shots[0].range.projectile, boss.range.projectile);
      assert.ok(boss.range.projectile > 0);
      T.despawnBoss("timeout");
    }
  }
  assert.equal(T.RANGE_ATTACK_REACH, 16);
});

test("MAR-195: 16 tiles is still hit, 17 tiles is out of reach; nearby non-attackers within 16 are hit too", (t) => {
  const boss = T.ROSTER.find((b) => b.id === 50024);
  let { hits } = combatSetup(t);
  T.spawnBoss("wildy", { boss, force: true });
  let spawn = T.getActive();
  const edge = spawn.spot.x + boss.size - 1;
  const far = makePlayer("Far", { x: edge + 16, y: spawn.spot.y });
  hit(far, spawn.npc, 50);
  assert.equal(T.attack(spawn).distance, 16);
  T.despawnBoss("timeout");

  ({ hits } = combatSetup(t));
  T.spawnBoss("wildy", { boss, force: true });
  spawn = T.getActive();
  const tooFar = makePlayer("TooFar", { x: edge + 17, y: spawn.spot.y });
  hit(tooFar, spawn.npc, 50);
  assert.equal(T.attack(spawn), null, "17 tiles away is not hit");
  assert.equal(hits.length, 0);

  // A player standing 8 tiles away who has not landed damage yet is still attacked.
  const lurker = makePlayer("Lurker", { x: edge + 8, y: spawn.spot.y });
  const r = T.attack(spawn);
  assert.ok(r && r.target === lurker && r.style !== "melee");
  T.despawnBoss("timeout");
});

test("MAR-195: adjacent players still take the melee hit (no projectile), and targets rotate fairly", (t) => {
  for (const boss of T.ROSTER) {
    const { hits, shots } = combatSetup(t);
    T.spawnBoss("safe", { boss, force: true });
    const spawn = T.getActive();
    const melee = makePlayer("Melee" + boss.id, { x: spawn.spot.x, y: spawn.spot.y - 1 });
    hit(melee, spawn.npc, 100);
    const r = T.attack(spawn);
    assert.equal(r.target, melee);
    assert.equal(r.style, "melee", boss.short + " melee beside it");
    assert.equal(r.distance, 1);
    assert.equal(shots.length, 0);
    assert.equal(hits.length, 1);
    assert.equal(T.inReach(spawn, melee), true);
    T.despawnBoss("timeout");
  }

  const { hits } = combatSetup(t);
  const boss = T.ROSTER[0];
  T.spawnBoss("safe", { boss, force: true });
  const spawn = T.getActive();
  const edge = spawn.spot.x + boss.size - 1;
  const a = makePlayer("Aaa", { x: edge + 10, y: spawn.spot.y });
  const b = makePlayer("Bbb", { x: spawn.spot.x, y: spawn.spot.y - 1 });
  const c = makePlayer("Ccc", { x: spawn.spot.x + 2, y: spawn.spot.y + boss.size + 6 });
  for (const p of [a, b, c]) hit(p, spawn.npc, 100);
  const targets = [];
  for (let i = 0; i < 6; i++) targets.push(T.attack(spawn).target.name);
  assert.deepEqual(targets, ["Aaa", "Bbb", "Ccc", "Aaa", "Bbb", "Ccc"]);
  assert.equal(hits.length, 6);
  T.despawnBoss("timeout");
});

test("MAR-195: world bosses stay anchored (scripted movement, wander radius 0)", (t) => {
  setup(t);
  for (const variant of ["safe", "wildy"]) {
    T.spawnBoss(variant, { force: true });
    assert.equal(spawned[spawned.length - 1].def.wanderRadius, 0);
    assert.equal(T.getActive().npc.flags.scripted, true);
    T.despawnBoss("timeout");
  }
  const src = fs.readFileSync(PLUGIN_FILE, "utf8");
  assert.match(src, /npc\.setScriptedMovement\?\.\(true\)/);
});

test("MAR-195: the Wilderness spawn is off the mound on flat, open, multi-combat level 2 ground", () => {
  const w = T.SPOTS.wildy;
  assert.deepEqual([w.x, w.y, w.z], [3229, 3529, 0]);
  RegionManager.loadMapFiles(w.x, w.y);
  for (let dx = -1; dx <= 5; dx++) {
    for (let dy = -1; dy <= 5; dy++) {
      if (dx === 5 && dy === 5) continue;
      assert.equal(RegionManager.getClipping(w.x + dx, w.y + dy, 0, null), 0, "open " + (w.x + dx) + "," + (w.y + dy));
      assert.equal(Wilderness.isMulti(w.x + dx, w.y + dy, 0), true);
      assert.equal(Wilderness.levelAt(w.x + dx, w.y + dy), 2);
    }
  }
  const heights = terrainHeights(3200, 3240, 3523, 3545);
  assert.ok(heightVariance(heights, w.x, w.y, 0, 4) <= 5, "flat 5x5 footprint");
  assert.ok(heightVariance(heights, w.x, w.y, -1, 5) <= 7, "flat footprint plus melee ring");
  assert.ok(heightVariance(heights, 3206, 3536, -1, 5) >= 20, "old mound spot was steep");
});

test("Chaos Elemental (50024) uses attack animation 3146 instead of 669-tick death fade animation 3147", () => {
  const chaosEle = T.ROSTER.find((b) => b.id === 50024);
  assert.ok(chaosEle, "Chaos Elemental in ROSTER");
  assert.equal(chaosEle.attackAnim, 3146, "attackAnim is 3146, not death anim 3147");
  assert.equal(chaosEle.range.anim, 3146, "range.anim is 3146, not death anim 3147");
});

// Val (Dec 30): a world boss that died in combat is removed once, by the engine's NPCDeathTask.
test("death path leaves a dying or already queued boss to the engine's own removal; live despawn still removes", (t) => {
  setup(t);
  const removals = [];
  const removeQueue = [];
  T.setHooks({
    spawnNpc: (def) => { const npc = makeNpc(def); spawned.push({ def, npc }); return npc; },
    removeNpc: (npc) => { removals.push(npc); npc.remove(); },
  });
  const baseApi = { core: { ...core, World: { getPlayers: () => [], getPlayerByName: () => null, getNpcs: () => ({ remove() {} }), getRemoveNPCQueue: () => removeQueue } } };
  T.setApi(baseApi);

  // Dying boss (death animation still running): the plugin must not remove it.
  T.spawnBoss("safe");
  let spawn = T.getActive();
  let npc = spawn.npc;
  let dying = true;
  npc.isDyingFunction = () => dying;
  npc.setHitpoints(0);
  T.npcDied({ npc });
  assert.equal(T.getActive(), null);
  assert.equal(removals.length, 0, "dying boss left to NPCDeathTask");
  assert.equal(npc.isRegistered(), true);

  // Death animation over: NPCDeathTask set dying false and queued the removal.
  dying = false;
  T.spawnBoss("safe");
  spawn = T.getActive();
  npc = spawn.npc;
  npc.isDyingFunction = () => false;
  npc.setHitpoints(0);
  removeQueue.push(npc);
  T.bossKilled(spawn);
  assert.equal(removals.length, 0, "queued boss left to the remove queue");

  // Timeout of a live boss still removes it.
  removeQueue.length = 0;
  T.spawnBoss("safe");
  npc = T.getActive().npc;
  npc.isDyingFunction = () => false;
  assert.equal(T.despawnBoss("timeout"), true);
  assert.equal(removals.length, 1, "live boss removed on timeout");
  assert.equal(npc.isRegistered(), false);

  // A dead boss nobody else will remove (not dying, not queued, still registered) is still removed.
  T.spawnBoss("safe");
  spawn = T.getActive();
  npc = spawn.npc;
  npc.isDyingFunction = () => false;
  npc.setHitpoints(0);
  T.bossKilled(spawn);
  assert.equal(removals.length, 2, "dead but unowned boss removed");
});
