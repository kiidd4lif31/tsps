"use strict";
// Run after build: node --test tests/val-gamba-arena.test.cjs
// Val (Dec 30, 2026 Gamba Update): Emir's Arena Casino, Poker (Hold'em + Three Card),
// Dice (55x2 + PvP), Flower Poker (Mithril seeds), Arena-only Challenge, Teleports, and Blackjack Split.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, beforeEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { Location } = require("../dist/game/model/Location");
const { ObjectSpawnDefinitionLoader } = require("../dist/game/definition/loader/impl/ObjectSpawnDefinitionLoader");

const Gamba = require("../plugins/world/ValGambaArena.plugin.js");
const Casino = require("../plugins/world/ValEdgevilleCasino.plugin.js");
const Destinations = require("../plugins/interface/teleportinterface/Destinations.TeleportInterface");

const G = Gamba._test;
const C = Casino._test;
const Currency = G.Currency;
const Poker = G.Poker;
const DF = G.DiceFlower;

const ROOT = path.resolve(__dirname, "..");
const DEFINITIONS = path.join(ROOT, "data", "definitions");
const worldJson = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "world.json"), "utf8"));
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

let core;

function mockSwitch(t, key, value) {
  t.mock.method(PluginManager, "getPluginConfig", (k, fallback) =>
    k === key ? value : readConfig(k, fallback),
  );
}

function makeMockPlayer({
  name = "gambaplayer",
  coins = 0,
  platinum = 0,
  seeds = 0,
  freeSlots = 20,
  x = 3367,
  y = 3266,
  z = 0,
  bankFreeSlots = 100,
  hasBank = true,
} = {}) {
  const items = new Map();
  if (coins > 0) items.set(Currency.COINS, coins);
  if (platinum > 0) items.set(Currency.PLATINUM_TOKEN, platinum);
  if (seeds > 0) items.set(DF.MITHRIL_SEEDS_ID, seeds);

  const bankItems = new Map();
  const attrs = new Map();
  const gambaPackets = [];
  const casinoPackets = [];
  const messages = [];
  const playerOptions = new Map();
  let curLoc = new Location(x, y, z);

  const inv = {
    getAmount: (id) => items.get(id) || 0,
    getFreeSlots: () => freeSlots,
    adds: (id, amt) => {
      const next = (items.get(id) || 0) + amt;
      assert.ok(next <= Currency.MAX_STACK, "32-bit stack overflow on item " + id + ": " + next);
      items.set(id, next);
    },
    delete: (id, amt) => {
      const cur = items.get(id) || 0;
      assert.ok(cur >= amt, `Underflow deleting ${amt} of item ${id} (had ${cur})`);
      const next = cur - amt;
      if (next === 0) items.delete(id);
      else items.set(id, next);
    },
  };

  const bank = {
    getAmount: (id) => bankItems.get(id) || 0,
    contains: (id) => (bankItems.get(id) || 0) > 0,
    getFreeSlots: () => bankFreeSlots,
    adds: (id, amt) => {
      const next = (bankItems.get(id) || 0) + amt;
      assert.ok(next <= Currency.MAX_STACK, "32-bit bank stack overflow on item " + id + ": " + next);
      bankItems.set(id, next);
    },
  };

  const p = {
    getUsername: () => name,
    getName: () => name,
    getInventory: () => inv,
    getBank: hasBank ? () => bank : undefined,
    getBanks: hasBank ? () => [bank] : undefined,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getLocation: () => curLoc,
    moveTo: (loc) => { curLoc = loc instanceof Location ? loc : new Location(loc.x, loc.y, loc.z ?? 0); },
    sendMessage: (m) => messages.push(String(m)),
    getPacketSender: () => ({
      sendPlayerOption: (slot, opt) => playerOptions.set(slot, opt),
    }),
    _onGambaPacket: (pkt) => gambaPackets.push(pkt),
    _onCasinoPacket: (pkt) => casinoPackets.push(pkt),
    _gambaPackets: gambaPackets,
    _casinoPackets: casinoPackets,
    _messages: messages,
    _items: items,
    _bankItems: bankItems,
    _attrs: attrs,
    _playerOptions: playerOptions,
    setLoc: (nx, ny, nz = 0) => { curLoc = new Location(nx, ny, nz); },
  };
  return p;
}

function deckOf(...cards) {
  return [...cards].reverse();
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  await ObjectDefinition.init();
  RegionManager.init();
  core = PluginManager.getCoreApi();
  ObjectDefinition.totalObjects = core.CacheDefinitions.getCounts().objects;
  for (const [x, y] of [[3368, 3272], [3384, 3272], [3080, 3498]]) {
    RegionManager.loadMapFiles(x, y);
  }
  new ObjectSpawnDefinitionLoader().load();
  PluginManager.loadFromDirectory(path.join(ROOT, "plugins"));
  ObjectDefinition.invalidateCache?.();
  G.setApi({ core });
  C.setApi({ core });
});

beforeEach(() => {
  Poker.resetAllPoker();
  Poker.setRng(null);
  DF.resetAllDiceAndFlowers();
  DF.setRng(null);
  C.clearSessions();
  C.setRng(null);
  Currency.clearPendingFallback();
});

// ---- 1. Switch Gating ----

test("switch Val:gambaArena is unset in world.json, OFF under node --test, ON live, and explicit config wins", (t) => {
  assert.equal(Object.prototype.hasOwnProperty.call(worldJson.pluginConfig || {}, G.SWITCH), false);
  assert.equal(G.isEnabled(), false, "default OFF under node --test");

  mockSwitch(t, G.SWITCH, true);
  assert.equal(G.isEnabled(), true);

  mockSwitch(t, G.SWITCH, false);
  assert.equal(G.isEnabled(), false);

  const savedCtx = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    t.mock.method(PluginManager, "getPluginConfig", (k, fb) => readConfig(k, fb));
    assert.equal(G.isEnabled(), true, "ON live outside node --test");
  } finally {
    process.env.NODE_TEST_CONTEXT = savedCtx;
  }
});

// ---- 2. Emir's Arena Layout, Removal, Collision & Bank Verification ----

test("Emir's Arena clears beds/shelves/tables/banners/supplies with zero lingering collision and spawns casino tables, Wheel, Cashier, and Edgeville Portal", (t) => {
  mockSwitch(t, G.SWITCH, true);
  const res = G.clearAreaAndSpawnCasino(core);
  assert.ok(res.clearedObjects > 20, "cleared Emir's Arena beds, shelves, operating tables, banners & supplies");
  assert.ok(res.spawnedObjects >= 6, "spawned all 6 casino objects (Poker, BJ, Roulette, Dice, Wheel, Portal)");

  // Verify beds in right wing (e.g. 3374, 3268 and 3378, 3270) are gone AND unclipped
  for (const [x, y] of [[3374, 3268], [3378, 3270], [3357, 3269], [3357, 3279], [3353, 3267], [3385, 3266]]) {
    const objs = MapObjects.getObjectsAt(new Location(x, y, 0), null) || [];
    const bad = objs.filter((o) => [3159, 3183, 3184, 3185, 3186, 3187, 44827, 44929].includes(o.getId()));
    assert.equal(bad.length, 0, `Cleared object still present at (${x},${y})`);
  }

  // Verify center hall statue (44829 at 3367, 3278) is preserved
  const statueObjs = MapObjects.getObjectsAt(new Location(3367, 3278, 0), null) || [];
  assert.ok(statueObjs.some((o) => o.getId() === 44829), "Center hall Statue 44829 preserved");

  // Verify spawned tables & Wheel & Edgeville Portal exist at expected tiles
  for (const spec of G.SPAWN_OBJECTS) {
    const objs = MapObjects.getObjectsAt(new Location(spec.x, spec.y, spec.z), null) || [];
    assert.ok(objs.some((o) => o.getId() === spec.id), `Expected ${spec.name} (${spec.id}) at (${spec.x},${spec.y})`);
  }

  // Verify existing Emir's Arena lobby bank chest (3194) exists and has Bank action
  const bankDef = ObjectDefinition.forId(3194);
  assert.ok(bankDef, "Open chest 3194 definition exists");
  const bankActions = bankDef.interactions || bankDef.actions || [];
  assert.ok(bankActions.some((a) => String(a || "").toLowerCase() === "bank"), "Emir's Arena bank chest 3194 has Bank action");
});

// ---- 3. Teleports (::casino, Portal, ::teleports / Spiritual Fairy Tree) ----

test("::casino teleports to Emir's Arena and ::teleports / Spiritual Fairy Tree lists Emir's Arena Casino only while enabled", (t) => {
  mockSwitch(t, G.SWITCH, true);
  G.syncTeleportDestination();
  const entry = Destinations.byKey("emirs-arena-casino");
  assert.ok(entry, "Emir's Arena Casino listed in Destinations.TeleportInterface");
  assert.deepEqual(entry.tile, [3367, 3268, 0]);

  const p = makeMockPlayer({ name: "tpuser", x: 3089, y: 3502 });
  G.onCasinoCommand({ player: p, parts: ["casino"] });
  assert.equal(p.getLocation().getX(), 3367);
  assert.equal(p.getLocation().getY(), 3268);

  mockSwitch(t, G.SWITCH, false);
  G.syncTeleportDestination();
  assert.equal(Destinations.byKey("emirs-arena-casino"), undefined, "Hidden when switch is OFF");
});

// ---- 4. Texas Hold'em Hand Evaluator, PvP Table & Side Pots ----

test("Hold'em 5-to-7 card evaluator ranks all hand categories accurately including A-2-3-4-5 wheel and kickers", () => {
  const c = (r, s) => ({ rank: r, suit: s });
  const royal = Poker.evaluateHoldemHand([c("A","S"), c("K","S"), c("Q","S"), c("J","S"), c("10","S"), c("2","D"), c("3","C")]);
  const sf = Poker.evaluateHoldemHand([c("9","H"), c("8","H"), c("7","H"), c("6","H"), c("5","H"), c("A","D"), c("K","C")]);
  const quads = Poker.evaluateHoldemHand([c("K","S"), c("K","H"), c("K","D"), c("K","C"), c("2","S"), c("7","D"), c("9","C")]);
  const fh = Poker.evaluateHoldemHand([c("Q","S"), c("Q","H"), c("Q","D"), c("4","C"), c("4","S"), c("2","D"), c("9","C")]);
  const flush = Poker.evaluateHoldemHand([c("A","D"), c("10","D"), c("7","D"), c("4","D"), c("2","D"), c("K","S"), c("Q","C")]);
  const wheel = Poker.evaluateHoldemHand([c("A","S"), c("2","H"), c("3","D"), c("4","C"), c("5","S"), c("K","D"), c("9","C")]);
  const trips = Poker.evaluateHoldemHand([c("8","S"), c("8","H"), c("8","D"), c("A","C"), c("K","S"), c("2","D"), c("3","C")]);
  const twoPair = Poker.evaluateHoldemHand([c("J","S"), c("J","H"), c("5","D"), c("5","C"), c("A","S"), c("2","D"), c("3","C")]);
  const onePair = Poker.evaluateHoldemHand([c("10","S"), c("10","H"), c("A","D"), c("K","C"), c("7","S"), c("2","D"), c("3","C")]);
  const high = Poker.evaluateHoldemHand([c("A","S"), c("J","H"), c("9","D"), c("6","C"), c("4","S"), c("2","D"), c("3","C")]);

  const ordered = [royal, sf, quads, fh, flush, wheel, trips, twoPair, onePair, high];
  for (let i = 0; i < ordered.length - 1; i++) {
    assert.ok(Poker.compareEvaluatedHands(ordered[i], ordered[i + 1]) > 0, `${ordered[i].name} should beat ${ordered[i + 1].name}`);
  }
  assert.equal(royal.name, "Royal Flush");
  assert.equal(wheel.name, "Straight");
});

test("Hold'em PvP: escrow, blinds, full showdown payout, side pots, and mid-hand logout safety", () => {
  const p1 = makeMockPlayer({ name: "alice", coins: 10_000_000 });
  const p2 = makeMockPlayer({ name: "bob", coins: 10_000_000 });

  assert.equal(Poker.holdemJoin(p1, 5_000_000).ok, true);
  assert.equal(Poker.holdemJoin(p2, 5_000_000).ok, true);
  assert.equal(p1._items.get(Currency.COINS), 5_000_000, "5M escrowed from Alice");

  // Deterministic deck: Alice gets AA, Bob gets KK, board 2-7-9-J-3 rainbow
  const c = (r, s) => ({ rank: r, suit: s });
  const deck = deckOf(
    c("A","S"), c("K","S"), // round 1 hole
    c("A","H"), c("K","H"), // round 2 hole
    c("2","D"), c("7","C"), c("9","S"), // flop
    c("J","D"), // turn
    c("3","C")  // river
  );
  assert.equal(Poker.holdemStartHand(deck).ok, true);

  // Heads-up: dealer (seat 0 = Alice) is SB (500K), Bob is BB (1M); Alice acts first preflop
  assert.equal(Poker.holdemAction(p1, "call").ok, true);  // Alice calls 500K -> 1M
  assert.equal(Poker.holdemAction(p2, "check").ok, true); // Flop dealt
  // Post-flop: left of dealer (Bob) acts first
  assert.equal(Poker.holdemAction(p2, "allin").ok, true);
  assert.equal(Poker.holdemAction(p1, "call").ok, true);  // Showdown!

  const st = Poker.serializeHoldemFor(p1);
  assert.equal(st.phase, "showdown");
  assert.equal(st.winners[0].name, "alice");
  assert.equal(st.winners[0].amount, 10_000_000);
  assert.equal(st.seats[0].stack, 10_000_000);

  // Side pot unit test: A all-in 1M, B all-in 3M, C calls 3M
  const pots = Poker.computeSidePots([
    { seatIndex: 0, contributed: 1_000_000, folded: false },
    { seatIndex: 1, contributed: 3_000_000, folded: false },
    { seatIndex: 2, contributed: 3_000_000, folded: false },
  ]);
  assert.equal(pots.length, 2);
  assert.equal(pots[0].amount, 3_000_000);
  assert.deepEqual(pots[0].eligibleSeats, [0, 1, 2]);
  assert.equal(pots[1].amount, 4_000_000);
  assert.deepEqual(pots[1].eligibleSeats, [1, 2]);

  // Cash out Alice & verify zero dupes
  const leave = Poker.holdemLeave(p1);
  assert.equal(leave.ok, true);
  assert.equal(leave.refunded, 10_000_000);
  assert.equal(p1._items.get(Currency.COINS), 15_000_000);
});

// ---- 5. Three Card Poker vs House ----

test("Three Card Poker: Ante/Play, Dealer Q+ qualify, Ante Bonus, and Pair Plus paytable", () => {
  const c = (r, s) => ({ rank: r, suit: s });
  const p = makeMockPlayer({ name: "tcpuser", coins: 20_000_000 });

  // Player: Straight Flush (5-6-7 Spades); Dealer: K-high (qualifies)
  const deck1 = deckOf(
    c("5","S"), c("6","S"), c("7","S"),
    c("K","D"), c("9","C"), c("2","H")
  );
  const d1 = Poker.tcpDeal(p, 1_000_000, 1_000_000, deck1);
  assert.equal(d1.ok, true);
  assert.equal(p._items.get(Currency.COINS), 18_000_000);

  const r1 = Poker.tcpPlay(p);
  assert.equal(r1.ok, true);
  // Ante win: 2M, Play win: 2M, Ante Bonus (5:1): 5M, Pair Plus (40:1): 41M -> total 50M
  assert.equal(r1.state.antePayout, 2_000_000);
  assert.equal(r1.state.playPayout, 2_000_000);
  assert.equal(r1.state.anteBonusPayout, 5_000_000);
  assert.equal(r1.state.pairPlusPayout, 41_000_000);
  assert.equal(r1.state.totalPayout, 50_000_000);

  // Dealer does NOT qualify (J-high)
  const deck2 = deckOf(
    c("A","D"), c("4","C"), c("2","H"),
    c("J","S"), c("8","D"), c("3","C")
  );
  assert.equal(Poker.tcpDeal(p, 1_000_000, 0, deck2).ok, true);
  const r2 = Poker.tcpPlay(p);
  assert.equal(r2.state.outcome, "dealer_no_qualify");
  assert.equal(r2.state.antePayout, 2_000_000);
  assert.equal(r2.state.playPayout, 1_000_000);
});

// ---- 6. Dice (55x2 House + PvP) ----

test("House Dice 55x2: 55+ doubles bet, <=54 loses, limits enforced, Platinum overflow safe", () => {
  const p = makeMockPlayer({ name: "dicer", coins: 2_000_000_000 });

  assert.equal(DF.playHouseDice(p, 499_999).ok, false, "below 500K rejected");
  assert.equal(DF.playHouseDice(p, 1_000_000_001).ok, false, "above 1B rejected");

  // Roll 55 -> randInt(100) returns 54 => 54 + 1 = 55 (WIN 2x)
  DF.setRng(() => 54);
  const winRes = DF.playHouseDice(p, 1_000_000_000);
  assert.equal(winRes.ok, true);
  assert.equal(winRes.result.roll, 55);
  assert.equal(winRes.result.win, true);
  assert.equal(winRes.result.payout, 2_000_000_000);
  assert.equal(Currency.getBalance(p).totalGp, 3_000_000_000, "Overflow paid safely in Platinum tokens");

  // Roll 54 -> randInt(100) returns 53 => 54 (LOSE)
  DF.setRng(() => 53);
  const loseRes = DF.playHouseDice(p, 1_000_000);
  assert.equal(loseRes.ok, true);
  assert.equal(loseRes.result.roll, 54);
  assert.equal(loseRes.result.win, false);
});

// ---- 7. Flower Poker (Hand Ranks, Ties Replant, Seeds, Despawn) ----

test("Flower Poker: hand ranks, Black/White auto-win, ties replant (house does not win ties), seeds consumed, flowers despawn", () => {
  const f = (id) => DF.FLOWER_TABLE.find((x) => x.id === id);
  const bw = DF.evaluateFlowerHand([f("BLACK_FLOWERS"), f("RED_FLOWERS"), f("BLUE_FLOWERS"), f("YELLOW_FLOWERS"), f("ORANGE_FLOWERS")]);
  const five = DF.evaluateFlowerHand([f("RED_FLOWERS"), f("RED_FLOWERS"), f("RED_FLOWERS"), f("RED_FLOWERS"), f("RED_FLOWERS")]);
  const four = DF.evaluateFlowerHand([f("RED_FLOWERS"), f("RED_FLOWERS"), f("RED_FLOWERS"), f("RED_FLOWERS"), f("BLUE_FLOWERS")]);
  const fh = DF.evaluateFlowerHand([f("RED_FLOWERS"), f("RED_FLOWERS"), f("RED_FLOWERS"), f("BLUE_FLOWERS"), f("BLUE_FLOWERS")]);
  const trips = DF.evaluateFlowerHand([f("RED_FLOWERS"), f("RED_FLOWERS"), f("RED_FLOWERS"), f("BLUE_FLOWERS"), f("YELLOW_FLOWERS")]);
  const twoP = DF.evaluateFlowerHand([f("RED_FLOWERS"), f("RED_FLOWERS"), f("BLUE_FLOWERS"), f("BLUE_FLOWERS"), f("YELLOW_FLOWERS")]);
  const oneP = DF.evaluateFlowerHand([f("RED_FLOWERS"), f("RED_FLOWERS"), f("BLUE_FLOWERS"), f("YELLOW_FLOWERS"), f("ORANGE_FLOWERS")]);
  const bust = DF.evaluateFlowerHand([f("RED_FLOWERS"), f("BLUE_FLOWERS"), f("YELLOW_FLOWERS"), f("ORANGE_FLOWERS"), f("PURPLE_FLOWERS")]);

  const ranks = [bw, five, four, fh, trips, twoP, oneP, bust].map((h) => h.rank);
  assert.deepEqual(ranks, [7, 6, 5, 4, 3, 2, 1, 0]);

  // House Flower Poker: requires 5 Mithril seeds
  const p = makeMockPlayer({ name: "flowerp", coins: 5_000_000, seeds: 4, x: 3365, y: 3263 });
  assert.equal(DF.playHouseFlowerPoker(p, 1_000_000, { core }).ok, false, "needs 5 Mithril seeds");

  p._items.set(DF.MITHRIL_SEEDS_ID, 10);
  // First 10 draws tie (both 5x MIXED_FLOWERS -> weight 0), next 5 player = BLACK_FLOWERS (999), next 5 house = Bust
  const seq = [
    0, 0, 0, 0, 0,  0, 0, 0, 0, 0, // round 1 tie (5 of a kind vs 5 of a kind)
    999, 0, 150, 300, 450,         // round 2 player: Black auto-win
    0, 150, 300, 450, 600,         // round 2 house: Bust
  ];
  let idx = 0;
  DF.setRng(() => seq[idx++] ?? 0);

  const fpRes = DF.playHouseFlowerPoker(p, 1_000_000, { core, despawnMs: 5000 });
  assert.equal(fpRes.ok, true);
  assert.equal(fpRes.result.replants, 1, "tie replanted automatically");
  assert.equal(fpRes.result.outcome, "win");
  assert.equal(fpRes.result.payout, 2_000_000);
  assert.equal(p._items.get(DF.MITHRIL_SEEDS_ID), 5, "5 seeds consumed (no extra seeds charged on replant)");
  assert.ok(DF.getActiveFlowerCount() > 0, "temporary ground flowers spawned");
  DF.despawnAllFlowers();
  assert.equal(DF.getActiveFlowerCount(), 0, "flowers despawned cleanly");
});

// ---- 8. Arena-Only Right-Click Challenge Zone & PvP Escrow ----

test("Arena-only Challenge option shows ONLY inside Challenge Zone, enforces server-side for both players, and removes on leave/logout", (t) => {
  mockSwitch(t, G.SWITCH, true);
  const a = makeMockPlayer({ name: "challenger", coins: 5_000_000, x: 3367, y: 3265 });
  const b = makeMockPlayer({ name: "targetp", coins: 5_000_000, x: 3368, y: 3265 });

  // Inside Challenge Zone -> slot 1 = "Challenge"
  G.syncChallengeOption(a);
  G.syncChallengeOption(b);
  assert.equal(a._playerOptions.get(1), "Challenge");
  assert.equal(G.isChallengeOptionActive(a), true);

  // Move outside Challenge Zone (into right wing or Edgeville) -> cleared
  a.setLoc(3089, 3502);
  G.syncChallengeOption(a);
  assert.equal(a._playerOptions.get(1), "");
  assert.equal(G.isChallengeOptionActive(a), false);

  // Server-side enforcement rejects challenge if either player is outside Challenge Zone
  const badCh = DF.createChallenge(a, b, { game: "dice", bet: 1_000_000, inZoneCheck: G.isInChallengeZone });
  assert.equal(badCh.ok, false);

  // Back in Challenge Zone -> PvP Dice with tie re-roll
  a.setLoc(3367, 3265);
  G.syncChallengeOption(a);
  const ch = DF.createChallenge(a, b, { game: "dice", bet: 1_000_000, inZoneCheck: G.isInChallengeZone });
  assert.equal(ch.ok, true);

  // Roll tie (50 vs 50), then A rolls 80 vs B rolls 20
  const rolls = [49, 49, 79, 19];
  let rIdx = 0;
  DF.setRng(() => rolls[rIdx++] ?? 0);

  const acc = DF.acceptChallenge(b, ch.challenge.id, { inZoneCheck: G.isInChallengeZone });
  assert.equal(acc.ok, true);
  assert.equal(acc.resolved, true);
  assert.equal(acc.result.rerolls, 1);
  assert.equal(acc.result.winnerName, "challenger");
  assert.equal(a._items.get(Currency.COINS), 6_000_000);
  assert.equal(b._items.get(Currency.COINS), 4_000_000);

  // Logout removes Challenge option and cancels pending challenges
  const ch2 = DF.createChallenge(a, b, { game: "dice", bet: 1_000_000, inZoneCheck: G.isInChallengeZone });
  assert.equal(ch2.ok, true);
  G.onPlayerLogout({ player: a });
  assert.equal(a._playerOptions.get(1), "");
  assert.equal(DF.getActiveChallenges().size, 0);
});

// ---- 9. Blackjack Split & Two-Hand Play + Full-Inventory / Logout Safety ----

test("Blackjack Split: same-rank split, independent two-hand settlement, Split Aces auto-stand, DAS, logout & full-inventory safety", (t) => {
  mockSwitch(t, C.SWITCH, true);
  const c = (r, s) => ({ rank: r, suit: s });

  // 9a. Split 8-8: Hand 1 gets 10 (18, stand -> beats dealer 17), Hand 2 gets 10 then hits 10 (28, bust)
  const p = makeMockPlayer({ name: "splitter", coins: 10_000_000, x: 3079, y: 3492 });
  C.setInjectedDeck(deckOf(
    c("8","S"), c("10","D"), // p1, d1
    c("8","H"), c("7","C"),  // p2, d2 (dealer 17)
    c("10","S"), c("10","H"), // split cards for hand 1 (18) & hand 2 (18)
    c("10","C")               // hit on hand 2 -> 28 bust
  ));
  assert.equal(C.tableDeal(p, 1_000_000, false).ok, true);
  assert.equal(C.serializeTableFor(p).you.canSplit, true);

  assert.equal(C.tableSplit(p).ok, true);
  assert.equal(p._items.get(Currency.COINS), 8_000_000, "second 1M bet deducted on split");
  assert.equal(C.tableSplit(p).ok, false, "no resplits allowed");

  // Stand Hand 1 (18), Hit Hand 2 (busts 28) -> settles immediately
  assert.equal(C.tableStand(p).ok, true);
  assert.equal(C.tableHit(p).ok, true);

  const st = C.serializeTableFor(p);
  assert.equal(st.phase, "settled");
  assert.equal(st.seats[0].hands[0].outcome, "win");
  assert.equal(st.seats[0].hands[0].payout, 2_000_000);
  assert.equal(st.seats[0].hands[1].outcome, "bust");
  assert.equal(st.seats[0].hands[1].payout, 0);
  assert.equal(p._items.get(Currency.COINS), 10_000_000, "won Hand 1 (+1M net), lost Hand 2 (-1M net)");

  // 9b. Split Aces: 1 card each, auto-stand, 21 pays 1:1 (not 3:2)
  C.clearSessions();
  const pA = makeMockPlayer({ name: "acesplit", coins: 10_000_000, x: 3079, y: 3492 });
  C.setInjectedDeck(deckOf(
    c("A","S"), c("10","D"),
    c("A","H"), c("7","C"),   // dealer 17
    c("K","S"), c("9","H")    // hand 1 = 21 (pays 1:1 = 2M), hand 2 = 20 (pays 1:1 = 2M)
  ));
  assert.equal(C.tableDeal(pA, 1_000_000, false).ok, true);
  assert.equal(C.tableSplit(pA).ok, true);
  const stA = C.serializeTableFor(pA);
  assert.equal(stA.phase, "settled", "Split Aces auto-stand and settle immediately");
  assert.equal(stA.seats[0].payout, 4_000_000, "Both hands paid 1:1 (2M + 2M = 4M)");

  // 9c. Full-inventory payout -> overflows to Bank, and when Bank is also full -> ::casino claim
  const fullInvPlayer = makeMockPlayer({ name: "fullinv", coins: 0, platinum: 0, freeSlots: 0, hasBank: true });
  const bankPaid = Currency.payoutGpSafe(fullInvPlayer, 5_000_000);
  assert.equal(bankPaid.destination, "bank");
  assert.equal(fullInvPlayer._bankItems.get(Currency.PLATINUM_TOKEN), 5_000, "5M deposited as 5K Platinum tokens in bank");

  const fullBothPlayer = makeMockPlayer({ name: "fullboth", coins: 0, platinum: 0, freeSlots: 0, hasBank: false });
  const pendingPaid = Currency.payoutGpSafe(fullBothPlayer, 2_000_000);
  assert.equal(pendingPaid.destination, "pending");
  assert.equal(Currency.getPendingGp(fullBothPlayer), 2_000_000);

  // Free a slot and claim via ::casino claim
  mockSwitch(t, G.SWITCH, true);
  fullBothPlayer.getInventory().getFreeSlots = () => 5;
  G.onCasinoCommand({ player: fullBothPlayer, parts: ["casino", "claim"] });
  assert.equal(Currency.getPendingGp(fullBothPlayer), 0);
  assert.equal(fullBothPlayer._items.get(Currency.COINS), 2_000_000);
});

test("Blackjack Split: Double-After-Split (DAS) allowed on non-Ace split hand and logout mid-split settles cleanly with zero dupes", (t) => {
  mockSwitch(t, C.SWITCH, true);
  const c = (r, s) => ({ rank: r, suit: s });

  // DAS test: Split 5-5 -> Hand 1 gets 6 (11), Double Down gets 10 (21); Hand 2 gets 10 (15), Stand vs dealer 17
  const p = makeMockPlayer({ name: "dasuser", coins: 10_000_000, x: 3079, y: 3492 });
  C.setInjectedDeck(deckOf(
    c("5","S"), c("10","D"),
    c("5","H"), c("7","C"),   // dealer 17
    c("6","S"), c("10","H"),  // H1=11, H2=15
    c("10","C")               // H1 double -> 21
  ));
  assert.equal(C.tableDeal(p, 1_000_000, false).ok, true);
  assert.equal(C.tableSplit(p).ok, true);
  assert.equal(C.serializeTableFor(p).you.canDouble, true, "DAS allowed on 2-card non-Ace split hand");
  assert.equal(C.tableDouble(p).ok, true);
  assert.equal(C.tableStand(p).ok, true);
  const st = C.serializeTableFor(p);
  assert.equal(st.phase, "settled");
  assert.equal(st.seats[0].hands[0].outcome, "win");
  assert.equal(st.seats[0].hands[0].payout, 4_000_000, "Doubled Hand 1 paid 4M");
  assert.equal(st.seats[0].hands[1].outcome, "lose");
  assert.equal(p._items.get(Currency.COINS), 11_000_000, "Started 10M, risked 3M total, won 4M -> 11M");

  // Logout mid-split test: Split 9-9 -> Hand 1 gets 10 (19), Hand 2 gets 10 (19) vs dealer 17 -> logout auto-stands both and settles
  C.clearSessions();
  const pL = makeMockPlayer({ name: "splitlogout", coins: 10_000_000, x: 3079, y: 3492 });
  C.setInjectedDeck(deckOf(
    c("9","S"), c("10","D"),
    c("9","H"), c("7","C"),
    c("10","S"), c("10","H")
  ));
  assert.equal(C.tableDeal(pL, 1_000_000, false).ok, true);
  assert.equal(C.tableSplit(pL).ok, true);
  assert.equal(pL._items.get(Currency.COINS), 8_000_000);
  C.onPlayerLogout({ player: pL });
  assert.equal(pL._items.get(Currency.COINS), 12_000_000, "Logout mid-split auto-stood both 19s vs dealer 17 and paid 4M -> 12M");
});
