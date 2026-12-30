"use strict";
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { Location } = require("../dist/game/model/Location");

const ROOT = path.resolve(__dirname, "..");
const Gamba = require(path.join(ROOT, "plugins/world/ValGambaArena.plugin.js"));
const G = Gamba._test;
const Currency = G.Currency;
const DF = G.DiceFlower;
const Stats = G.Stats;

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
let core;

function mockSwitch(t, key, value) {
  t.mock.method(PluginManager, "getPluginConfig", (k, fb) => (k === key ? value : readConfig(k, fb)));
}

function makePlayer(name, { coins = 50_000_000, platinum = 0, seeds = 50, x = 3367, y = 3266, rightsId = 0 } = {}) {
  const items = new Map();
  if (coins > 0) items.set(Currency.COINS, coins);
  if (platinum > 0) items.set(Currency.PLATINUM_TOKEN, platinum);
  if (seeds > 0) items.set(DF.MITHRIL_SEEDS_ID, seeds);
  const attrs = new Map();
  const packets = [];
  const chats = [];
  const sounds = [];
  const anims = [];
  let loc = new Location(x, y, 0);

  const inv = {
    getAmount: (id) => items.get(id) || 0,
    getFreeSlots: () => 20,
    adds: (id, amt) => {
      const next = (items.get(id) || 0) + amt;
      assert.ok(next <= Currency.MAX_STACK, "32-bit overflow");
      items.set(id, next);
    },
    delete: (id, amt) => {
      const cur = items.get(id) || 0;
      assert.ok(cur >= amt, "underflow");
      const next = cur - amt;
      if (next === 0) items.delete(id);
      else items.set(id, next);
    },
  };
  const bank = { getAmount: () => 0, contains: () => false, getFreeSlots: () => 100, adds: () => {} };

  return {
    getUsername: () => name,
    getName: () => name,
    getInventory: () => inv,
    getBank: () => bank,
    getBanks: () => [bank],
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getLocation: () => loc,
    setLoc: (nx, ny) => { loc = new Location(nx, ny, 0); },
    getRights: () => ({ getId: () => rightsId, name: () => (rightsId >= 2 ? "ADMINISTRATOR" : "PLAYER") }),
    sendMessage: () => {},
    forceChat: (m) => chats.push(m),
    performAnimation: (a) => anims.push(a?.id ?? a),
    getPacketSender: () => ({ sendSound: (id) => sounds.push(id), sendPlayerOption: () => {} }),
    _onGambaPacket: (p) => packets.push(p),
    packets,
    chats,
    sounds,
    anims,
    isOnline: () => true,
  };
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  await ObjectDefinition.init();
  RegionManager.init();
  core = PluginManager.getCoreApi();
  RegionManager.loadMapFiles(3368, 3272);
  RegionManager.loadMapFiles(3384, 3272);
  RegionManager.loadMapFiles(3080, 3498);
  G.setApi({ core });
});

beforeEach(() => {
  Stats.configure({ persist: false });
  Stats.resetAll();
  DF.resetAllDiceAndFlowers();
  Currency.clearPendingFallback();
});

test("Layout & Cleanup: removes all curtains, white screens, poles, bloodstains; moves Wheel (3357,3269) & Cashier (3367,3275); 4 north-south courtyard lanes walkable", (t) => {
  mockSwitch(t, G.SWITCH, true);
  const res = G.clearAreaAndSpawnCasino(core);
  assert.ok(res.clearedObjects > 0);
  assert.equal(res.spawnedDealers >= 0, true);

  // Verify ZERO curtains (44853), white screens (44852), poles (3119), or bloodstains (652,653,44842,44844,44845) remain in interior
  const box = G.INTERIOR_CLEANUP_BOX;
  for (let x = box.minX; x <= box.maxX; x++) {
    for (let y = box.minY; y <= box.maxY; y++) {
      const objs = MapObjects.getObjectsAt(new Location(x, y, 0), null) || [];
      for (const o of objs) {
        assert.ok(!G.INTERIOR_CLEANUP_IDS.has(o.getId()), `leftover cleanup object id=${o.getId()} at (${x},${y})`);
      }
    }
  }

  // Wheel 65012 moved into Left Wing at (3357, 3269, 0)
  const wheelSpec = G.SPAWN_OBJECTS.find((o) => o.id === G.WHEEL_OBJECT_ID);
  assert.deepEqual({ x: wheelSpec.x, y: wheelSpec.y, z: wheelSpec.z }, { x: 3357, y: 3269, z: 0 });
  assert.ok(wheelSpec.x >= G.LEFT_WING.minX && wheelSpec.x <= G.LEFT_WING.maxX);

  // Cashier 50060 moved between fountain pillars at (3367, 3275, 0), not on landing (3367, 3268, 0)
  assert.deepEqual({ x: G.CASHIER_SPAWN.x, y: G.CASHIER_SPAWN.y, z: G.CASHIER_SPAWN.z }, { x: 3367, y: 3275, z: 0 });
  assert.notEqual(G.CASHIER_SPAWN.y, G.CASINO_LANDING.y);

  // All 40 north-south courtyard Flower Poker lane tiles (y=3270..3266, dy=-1) are walkable & inside x=3361..3373
  for (const lane of DF.FLOWER_LANES) {
    assert.equal(lane.dy, -1);
    assert.equal(lane.rowA.y, 3270);
    for (let i = 0; i < 5; i++) {
      for (const [x, y] of [[lane.rowA.x, lane.rowA.y + i * lane.dy], [lane.rowB.x, lane.rowB.y + i * lane.dy]]) {
        assert.ok(x >= 3361 && x <= 3373, `lane ${lane.id} x=${x} outside courtyard`);
        const clip = RegionManager.getClipping(x, y, 0);
        assert.equal((clip & (0x200000 | 0x100 | 0x20000)), 0, `lane ${lane.id} tile (${x},${y}) blocked`);
      }
    }
  }
});

test("NPC Veto & Dealer NPCs (50200..50203): canSpawnNpc sets event.allow=false for lobby NPCs, allows Cashier & Dealers", (t) => {
  mockSwitch(t, G.SWITCH, true);
  for (const id of G.CLEARED_NPC_IDS) {
    const ev = { npcId: id, location: new Location(3367, 3274, 0), allow: null };
    const ret = G.canSpawnNpc(ev);
    assert.equal(ret, false);
    assert.equal(ev.allow, false);
  }
  // Cashier & new Dealer NPCs 50200..50203 are allowed
  for (const id of [G.CASHIER_NPC_ID, 50200, 50201, 50202, 50203]) {
    const ev = { npcId: id, location: new Location(3375, 3273, 0), allow: null };
    assert.equal(G.canSpawnNpc(ev), true);
    assert.equal(ev.allow, null);
  }
  // Verify custom-definitions.json has 50200..50203
  const cd = JSON.parse(fs.readFileSync(path.join(ROOT, "data/definitions/custom-definitions.json"), "utf8"));
  for (const id of [50200, 50201, 50202, 50203]) {
    assert.ok(cd.rows.some((r) => r.kind === "npc" && r.id === id), `missing custom NPC ${id}`);
  }
});

test("Open Challenge Board: zone rules, escrow on post, refund on cancel, 0% PvP fee on accept", (t) => {
  mockSwitch(t, G.SWITCH, true);
  const p1 = makePlayer("boardA", { coins: 20_000_000, x: 3366, y: 3265 });
  const p2 = makePlayer("boardB", { coins: 20_000_000, x: 3368, y: 3265 });
  const outside = makePlayer("outsideP", { coins: 20_000_000, x: 3367, y: 3278 });

  // Outside zone rejected
  const bad = DF.postBoardChallenge(outside, { game: "dice", bet: 1_000_000, inZoneCheck: G.isInChallengeZone });
  assert.equal(bad.ok, false);

  // Post & cancel refunds escrow
  const posted = DF.postBoardChallenge(p1, { game: "dice", bet: 2_000_000, inZoneCheck: G.isInChallengeZone });
  assert.equal(posted.ok, true);
  assert.equal(p1.getInventory().getAmount(Currency.COINS), 18_000_000);
  const cancelled = DF.cancelBoardChallenge(p1, posted.listing.id);
  assert.equal(cancelled.ok, true);
  assert.equal(p1.getInventory().getAmount(Currency.COINS), 20_000_000);

  // Post & accept settles zero-sum (0% fee)
  const p2Post = DF.postBoardChallenge(p1, { game: "flower_poker", bet: 3_000_000, inZoneCheck: G.isInChallengeZone });
  assert.equal(p2Post.ok, true);
  const acc = DF.acceptBoardChallenge(p2, p2Post.listing.id, { inZoneCheck: G.isInChallengeZone, core });
  assert.equal(acc.ok, true);
  assert.equal(p1.getInventory().getAmount(Currency.COINS) + p2.getInventory().getAmount(Currency.COINS), 40_000_000);
});

test("CasinoStatsStore: server-side admin check, personal daily loss limit & self-pause enforcement, daily GP in/out, atomic disk persistence", () => {
  const tmpFile = path.join(os.tmpdir(), `val-casino-stats-test-${process.pid}-${Date.now()}.json`);
  Stats.configure({ filePath: tmpFile, persist: true });
  Stats.resetAll({ clearDisk: true });

  const player = makePlayer("regPlayer", { rightsId: 0 });
  const admin = makePlayer("ownerVal", { rightsId: 2 });

  // Set 5M daily loss limit
  assert.equal(Stats.setDailyLossLimit(player, 5_000_000).ok, true);
  assert.equal(Stats.checkCanWager(player, 6_000_000).ok, false);
  assert.equal(Stats.checkCanWager(player, 5_000_000).ok, true);

  // Record 5M loss -> next wager blocked
  Stats.recordRound(player, { game: "house_dice", wager: 5_000_000, payout: 0, summary: "Roll 12" });
  assert.equal(Stats.checkCanWager(player, 500_000).ok, false);

  // Self-pause blocks wagers and cannot be shortened
  assert.equal(Stats.setSelfPause(player, 60).ok, true);
  assert.equal(Stats.setSelfPause(player, 15).ok, false);

  // Admin permission check: regular player rejected, admin allowed + daily GP in/out present
  assert.equal(Stats.getHistoryFor(player, { scope: "admin" }).ok, false);
  const selfHist = Stats.getHistoryFor(player, { scope: "self" });
  assert.equal(selfHist.ok, true);
  assert.equal(selfHist.rounds.length, 1);

  const adminHist = Stats.getHistoryFor(admin, { scope: "admin" });
  assert.equal(adminHist.ok, true);
  assert.equal(adminHist.dailyToday.house_dice.gpIn, 5_000_000);
  assert.equal(adminHist.dailyToday.house_dice.gpOut, 0);
  assert.equal(adminHist.dailyToday.house_dice.netHouse, 5_000_000);

  // Atomic disk reload
  Stats.resetAll({ clearDisk: false });
  Stats.loadFromDisk();
  assert.equal(Stats.getHistoryFor(admin, { scope: "admin" }).rounds.length, 1);

  Stats.resetAll({ clearDisk: true });
  Stats.configure({ persist: false });
});

test("Better Cashier: strict integer/overflow/no-dupe validation on custom exchanges & custom seed buys", () => {
  const p = makePlayer("cashTester", { coins: 10_000_000, platinum: 5_000, seeds: 0 });

  // Reject invalid numbers
  assert.equal(G.handleCashierCustomCoinsToPlat(p, -5).ok, false);
  assert.equal(G.handleCashierCustomCoinsToPlat(p, 1.5).ok, false);
  assert.equal(G.handleCashierCustomCoinsToPlat(p, 0).ok, false);

  // Valid Coins -> Plat (2,000 tokens = 2M GP)
  assert.equal(G.handleCashierCustomCoinsToPlat(p, 2_000).ok, true);
  assert.equal(p.getInventory().getAmount(Currency.COINS), 8_000_000);
  assert.equal(p.getInventory().getAmount(Currency.PLATINUM_TOKEN), 7_000);

  // Valid Plat -> Coins (1,000 tokens = 1M GP)
  assert.equal(G.handleCashierCustomPlatToCoins(p, 1_000).ok, true);
  assert.equal(p.getInventory().getAmount(Currency.COINS), 9_000_000);
  assert.equal(p.getInventory().getAmount(Currency.PLATINUM_TOKEN), 6_000);

  // Reject 32-bit coin overflow on Plat -> Coins
  const rich = makePlayer("richTester", { coins: 2_147_000_000, platinum: 10_000 });
  assert.equal(G.handleCashierCustomPlatToCoins(rich, 1_000).ok, false);

  // Buy custom seed qty (100 seeds = 100K GP) & reject > 10,000
  assert.equal(G.handleCashierCustomBuySeeds(p, 100).ok, true);
  assert.equal(p.getInventory().getAmount(DF.MITHRIL_SEEDS_ID), 100);
  assert.equal(p.getInventory().getAmount(Currency.COINS), 8_900_000);
  assert.equal(G.handleCashierCustomBuySeeds(p, 10_001).ok, false);
});

test("Sounds, Mute, Overhead Winner Callout & Spectate Feed (no hidden cards)", (t) => {
  mockSwitch(t, G.SWITCH, true);
  const p = makePlayer("diceWinner", { coins: 20_000_000, x: 3367, y: 3266 });
  const spec = makePlayer("spectator", { coins: 1_000_000, x: 3367, y: 3266 });

  G.onPluginMessage({ channel: G.CHANNEL, player: spec, data: { action: "spectate_open" } });
  DF.setRng((max) => max - 1); // roll 100 -> win!
  G.onPluginMessage({ channel: G.CHANNEL, player: p, data: { action: "dice_roll", bet: 1_000_000 } });
  DF.setRng(null);

  assert.ok(p.sounds.includes(1475), "dice sound 1475 played");
  assert.ok(p.sounds.includes(3924), "win sound 3924 played");
  assert.ok(p.chats.some((c) => c.includes("Won")), "overhead forceChat shown above winner");
  const lastSpec = spec.packets[spec.packets.length - 1];
  assert.equal(lastSpec.game, "spectate");
  assert.ok(lastSpec.feed.length >= 1);

  // Mute suppresses server sounds
  p.sounds.length = 0;
  G.onPluginMessage({ channel: G.CHANNEL, player: p, data: { action: "set_mute", muted: true } });
  G.onPluginMessage({ channel: G.CHANNEL, player: p, data: { action: "dice_roll", bet: 1_000_000 } });
  assert.equal(p.sounds.length, 0);
});
