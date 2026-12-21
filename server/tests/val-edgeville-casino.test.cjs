// Run after build: node --test tests/val-edgeville-casino.test.cjs
// Val (MAR-160): Edgeville Casino — cleared house west of Edgeville bank with Blackjack & Roulette tables,
// custom plugin_message interfaces, 500k–1B bet limits, and Platinum-token overflow-safe payouts.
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

const Casino = require("../plugins/world/ValEdgevilleCasino.plugin.js");
const T = Casino._test;

const ROOT = path.resolve(__dirname, "..");
const DEFINITIONS = path.join(ROOT, "data", "definitions");
const worldJson = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "world.json"), "utf8"));
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

let core;

function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) =>
    key === T.SWITCH ? value : readConfig(key, fallback),
  );
}

function makeMockPlayer({ name = "valcasino", coins = 0, platinum = 0, freeSlots = 20, x = 3079, y = 3492, z = 0 } = {}) {
  const items = new Map();
  if (coins > 0) items.set(T.COINS, coins);
  if (platinum > 0) items.set(T.PLATINUM_TOKEN, platinum);
  const packets = [];
  const messages = [];

  const inv = {
    getAmount: (id) => items.get(id) || 0,
    getFreeSlots: () => freeSlots,
    // Real ItemContainer.add(item: Item) takes an Item object, so (id, amount) must never be passed to it.
    add: (item) => {
      assert.ok(item && typeof item === "object" && typeof item.getId === "function",
        "Inventory.add expects an Item object; use adds(id, amount)");
      const id = item.getId();
      const next = (items.get(id) || 0) + item.getAmount();
      assert.ok(next <= T.MAX_STACK, "32-bit stack overflow on item " + id + ": " + next);
      items.set(id, next);
    },
    adds: (id, amt) => {
      const next = (items.get(id) || 0) + amt;
      assert.ok(next <= T.MAX_STACK, "32-bit stack overflow on item " + id + ": " + next);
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

  return {
    getUsername: () => name,
    getName: () => name,
    getInventory: () => inv,
    getLocation: () => new Location(x, y, z),
    sendMessage: (m) => messages.push(String(m)),
    _onCasinoPacket: (p) => packets.push(p),
    _packets: packets,
    _messages: messages,
    _items: items,
  };
}

// Helper to build a deck where pop() returns cards in the exact order listed
function deckOf(...cards) {
  return [...cards].reverse();
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  await ObjectDefinition.init();
  RegionManager.init();
  core = PluginManager.getCoreApi();
  ObjectDefinition.totalObjects = core.CacheDefinitions.getCounts().objects;
  for (let x = 3072; x <= 3096; x += 8) {
    for (let y = 3480; y <= 3504; y += 8) {
      RegionManager.loadMapFiles(x, y);
    }
  }
  new ObjectSpawnDefinitionLoader().load();
  PluginManager.loadFromDirectory(path.join(ROOT, "plugins"));
  ObjectDefinition.invalidateCache?.();
});

beforeEach(() => {
  T.clearSessions();
  T.setRng(null);
});

test("switch Val:edgevilleCasino is unset in world.json, OFF under node --test, ON live, and explicit config wins", (t) => {
  assert.equal(Object.prototype.hasOwnProperty.call(worldJson.pluginConfig || {}, T.SWITCH), false);
  assert.equal(T.isEnabled(), false, "default OFF under node --test");

  mockSwitch(t, true);
  assert.equal(T.isEnabled(), true, "explicit true enables switch");

  mockSwitch(t, false);
  assert.equal(T.isEnabled(), false, "explicit false disables switch");

  // Simulate live server outside node --test
  const savedCtx = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    mockSwitch(t, undefined);
    assert.equal(T.isEnabled(), true, "ON live outside node --test when unset");
  } finally {
    if (savedCtx !== undefined) process.env.NODE_TEST_CONTEXT = savedCtx;
  }
});

test("custom-definitions.json defines Blackjack Table (65002) and Roulette Table (65003)", () => {
  const defs = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "custom-definitions.json"), "utf8"));
  const bj = defs.rows.find((r) => r.kind === "loc" && r.id === T.BLACKJACK_TABLE_ID);
  const rl = defs.rows.find((r) => r.kind === "loc" && r.id === T.ROULETTE_TABLE_ID);

  assert.ok(bj, "loc 65002 Blackjack Table row exists");
  assert.equal(bj.fields.name, "Blackjack Table");
  assert.deepEqual(bj.fields.actions.slice(0, 2), ["Play-Blackjack", "Rules"]);

  assert.ok(rl, "loc 65003 Roulette Table row exists");
  assert.equal(rl.fields.name, "Roulette Table");
  assert.deepEqual(rl.fields.actions.slice(0, 2), ["Play-Roulette", "Rules"]);
});

test("clears interior of house west of Edgeville bank, vetoes Doris, preserves door/walls, and spawns both casino tables", (t) => {
  mockSwitch(t, true);

  // Veto Doris (4808) inside the house, allow NPCs outside
  assert.equal(T.canSpawnNpc({ id: T.DORIS_NPC_ID, location: new Location(3079, 3492, 0) }), false);
  assert.equal(T.canSpawnNpc({ id: 1613, location: new Location(3096, 3489, 0) }), true);

  const result = T.clearHouseAndSpawnTables(core);
  assert.equal(result.spawned, true);
  assert.ok(result.clearedObjects > 0, "cleared existing interior objects from Doris's house");

  // Verify door at (3079, 3497) is intact
  const doorObjs = MapObjects.getObjectsAt(new Location(3079, 3497, 0), null) || [];
  assert.ok(doorObjs.some((o) => o.getId() === 1535), "front door (1535) remains intact");

  // Verify no interior furniture (type >= 4) remains except our 2 tables
  for (let x = T.HOUSE_INTERIOR.minX; x <= T.HOUSE_INTERIOR.maxX; x++) {
    for (let y = T.HOUSE_INTERIOR.minY; y <= T.HOUSE_INTERIOR.maxY; y++) {
      const objs = MapObjects.getObjectsAt(new Location(x, y, 0), null) || [];
      for (const o of objs) {
        if (o.getType() < 4) continue;
        assert.ok(
          o.getId() === T.BLACKJACK_TABLE_ID || o.getId() === T.ROULETTE_TABLE_ID,
          `Unexpected interior object ${o.getId()} left at (${x},${y})`,
        );
      }
    }
  }

  // Verify both tables spawned at their exact coordinates
  const bjAt = MapObjects.getObjectsAt(new Location(3078, 3492, 0), null) || [];
  const rlAt = MapObjects.getObjectsAt(new Location(3080, 3492, 0), null) || [];
  assert.ok(bjAt.some((o) => o.getId() === T.BLACKJACK_TABLE_ID), "Blackjack Table (65002) spawned at (3078, 3492, 0)");
  assert.ok(rlAt.some((o) => o.getId() === T.ROULETTE_TABLE_ID), "Roulette Table (65003) spawned at (3080, 3492, 0)");
});

test("enforces 500k min bet, 1B max bet, insufficient funds, and Platinum token spending", () => {
  const poor = makeMockPlayer({ coins: 400_000 });
  assert.equal(T.blackjackDeal(poor, 499_999).ok, false, "rejects below 500k min bet");
  assert.equal(T.blackjackDeal(poor, 1_000_000_001).ok, false, "rejects above 1B max bet");
  assert.equal(T.blackjackDeal(poor, 0).ok, false, "rejects zero bet");
  assert.equal(T.blackjackDeal(poor, -500_000).ok, false, "rejects negative bet");
  assert.equal(T.blackjackDeal(poor, 500_000).ok, false, "rejects insufficient funds");

  // Spend using Platinum tokens when coins alone aren't enough
  const platPlayer = makeMockPlayer({ coins: 200_000, platinum: 1_000 }); // 1.2M total
  const spend = T.deductBet(platPlayer, 500_000);
  assert.equal(spend.ok, true);
  assert.equal(T.getBalance(platPlayer).coins, 0);
  assert.equal(T.getBalance(platPlayer).platinum, 700);
  assert.equal(T.getBalance(platPlayer).totalGp, 700_000);
});

test("Blackjack: Natural Blackjack 3:2, Soft Ace 11->1, Hit, Stand, Bust, Push, Double Down, and anti-dupe guards", () => {
  // 1. Natural Blackjack pays 3:2 (1M bet -> 2.5M return -> +1.5M net)
  const p1 = makeMockPlayer({ name: "bj1", coins: 5_000_000 });
  const bjDeck = deckOf(
    { rank: "A", suit: "S" }, { rank: "K", suit: "H" }, // player 21
    { rank: "9", suit: "D" }, { rank: "8", suit: "C" }, // dealer 17
  );
  const res1 = T.blackjackDeal(p1, 1_000_000, bjDeck);
  assert.equal(res1.ok, true);
  assert.equal(res1.session.outcome, "blackjack");
  assert.equal(res1.session.payout, 2_500_000);
  assert.equal(T.getBalance(p1).totalGp, 6_500_000);

  // 2. Soft Ace 11 -> 1 on Hit, then Stand & Win (dealer busts)
  const p2 = makeMockPlayer({ name: "bj2", coins: 5_000_000 });
  const softDeck = deckOf(
    { rank: "A", suit: "S" }, { rank: "6", suit: "H" }, // player soft 17
    { rank: "10", suit: "D" }, { rank: "6", suit: "C" }, // dealer 16
    { rank: "8", suit: "S" }, // player hits -> 15 (Ace converts 11 -> 1, not bust!)
    { rank: "4", suit: "H" }, // player hits -> 19
    { rank: "9", suit: "C" }, // dealer draws on 16 -> 25 bust!
  );
  const d2 = T.blackjackDeal(p2, 1_000_000, softDeck);
  assert.equal(d2.ok, true);
  assert.equal(d2.session.phase, "player_turn");

  // Anti-dupe: cannot deal again while hand is active
  assert.equal(T.blackjackDeal(p2, 1_000_000).ok, false, "rejects duplicate deal while player_turn active");

  const h1 = T.blackjackHit(p2);
  assert.equal(h1.ok, true);
  assert.equal(T.scoreHand(h1.session.playerHand).total, 15);
  assert.equal(h1.session.phase, "player_turn");

  // Cannot double down after hitting (3 cards)
  assert.equal(T.blackjackDouble(p2).ok, false, "rejects double down after initial 2 cards");

  const h2 = T.blackjackHit(p2);
  assert.equal(T.scoreHand(h2.session.playerHand).total, 19);

  const st = T.blackjackStand(p2);
  assert.equal(st.ok, true);
  assert.equal(st.session.outcome, "win");
  assert.equal(st.session.payout, 2_000_000);
  assert.equal(T.getBalance(p2).totalGp, 6_000_000);

  // State guard: cannot hit or stand after settled
  assert.equal(T.blackjackHit(p2).ok, false);
  assert.equal(T.blackjackStand(p2).ok, false);

  // 3. Double Down wins 2x doubled wager
  const p3 = makeMockPlayer({ name: "bj3", coins: 5_000_000 });
  const dblDeck = deckOf(
    { rank: "5", suit: "S" }, { rank: "6", suit: "H" }, // player 11
    { rank: "10", suit: "D" }, { rank: "7", suit: "C" }, // dealer 17 (stands)
    { rank: "K", suit: "S" }, // player doubles -> 21!
  );
  T.blackjackDeal(p3, 1_000_000, dblDeck);
  const dbl = T.blackjackDouble(p3);
  assert.equal(dbl.ok, true);
  assert.equal(dbl.session.bet, 2_000_000);
  assert.equal(dbl.session.outcome, "win");
  assert.equal(dbl.session.payout, 4_000_000);
  assert.equal(T.getBalance(p3).totalGp, 7_000_000);

  // 4. Push returns exact bet
  const p4 = makeMockPlayer({ name: "bj4", coins: 5_000_000 });
  const pushDeck = deckOf(
    { rank: "10", suit: "S" }, { rank: "8", suit: "H" }, // player 18
    { rank: "10", suit: "D" }, { rank: "8", suit: "C" }, // dealer 18
  );
  T.blackjackDeal(p4, 1_000_000, pushDeck);
  const ps = T.blackjackStand(p4);
  assert.equal(ps.session.outcome, "push");
  assert.equal(ps.session.payout, 1_000_000);
  assert.equal(T.getBalance(p4).totalGp, 5_000_000);

  // 5. Bust loses wager
  const p5 = makeMockPlayer({ name: "bj5", coins: 5_000_000 });
  const bustDeck = deckOf(
    { rank: "10", suit: "S" }, { rank: "6", suit: "H" }, // player 16
    { rank: "9", suit: "D" }, { rank: "8", suit: "C" }, // dealer 17
    { rank: "9", suit: "S" }, // player hits -> 25 bust
  );
  T.blackjackDeal(p5, 1_000_000, bustDeck);
  const bs = T.blackjackHit(p5);
  assert.equal(bs.session.outcome, "bust");
  assert.equal(bs.session.payout, 0);
  assert.equal(T.getBalance(p5).totalGp, 4_000_000);

  // 6. Logout mid-hand auto-settles cleanly
  const p6 = makeMockPlayer({ name: "bj6", coins: 5_000_000 });
  const dcDeck = deckOf(
    { rank: "10", suit: "S" }, { rank: "10", suit: "H" }, // player 20
    { rank: "10", suit: "D" }, { rank: "8", suit: "C" }, // dealer 18
  );
  T.blackjackDeal(p6, 1_000_000, dcDeck);
  T.onPlayerLogout({ player: p6 });
  assert.equal(T.getBalance(p6).totalGp, 6_000_000, "disconnect auto-stood and paid winning hand");
});

test("Roulette: Red/Black, Even/Odd, High/Low, Dozens, Green 0, Straight-Up 35:1, and 36B Platinum-token overflow payout", () => {
  const p = makeMockPlayer({ name: "rl1", coins: 1_000_000_000, platinum: 1_000_000 }); // 2B gp

  // Red (1:1 -> 2x) on 1 (Red)
  const rRed = T.rouletteSpin(p, 1_000_000, "red", null, 1);
  assert.equal(rRed.ok, true);
  assert.equal(rRed.spin.won, true);
  assert.equal(rRed.spin.payout, 2_000_000);

  // Black (1:1 -> 2x) on 2 (Black)
  const rBlack = T.rouletteSpin(p, 1_000_000, "black", null, 2);
  assert.equal(rBlack.spin.won, true);
  assert.equal(rBlack.spin.payout, 2_000_000);

  // Even loses on 0
  const rEven0 = T.rouletteSpin(p, 1_000_000, "even", null, 0);
  assert.equal(rEven0.spin.won, false);
  assert.equal(rEven0.spin.payout, 0);

  // Odd wins on 17
  const rOdd = T.rouletteSpin(p, 1_000_000, "odd", null, 17);
  assert.equal(rOdd.spin.won, true);

  // Low (1-18) & High (19-36)
  assert.equal(T.rouletteSpin(p, 500_000, "low", null, 18).spin.won, true);
  assert.equal(T.rouletteSpin(p, 500_000, "high", null, 19).spin.won, true);

  // Dozens (2:1 -> 3x)
  const rDoz2 = T.rouletteSpin(p, 1_000_000, "dozen2", null, 24);
  assert.equal(rDoz2.spin.won, true);
  assert.equal(rDoz2.spin.payout, 3_000_000);

  // Green 0 (35:1 -> 36x)
  const rGreen = T.rouletteSpin(p, 1_000_000, "green", null, 0);
  assert.equal(rGreen.spin.won, true);
  assert.equal(rGreen.spin.payout, 36_000_000);

  // Overflow test: 1B GP on Straight-Up #17 -> 36,000,000,000 GP (36B!) paid safely in Platinum tokens (13204)
  const whale = makeMockPlayer({ name: "whale", coins: 1_500_000_000, platinum: 0 });
  const rHuge = T.rouletteSpin(whale, 1_000_000_000, "straight", 17, 17);
  assert.equal(rHuge.ok, true);
  assert.equal(rHuge.spin.won, true);
  assert.equal(rHuge.spin.payout, 36_000_000_000);
  assert.equal(rHuge.spin.platinumPaid, 36_000_000);
  assert.equal(T.getBalance(whale).coins, 500_000_000);
  assert.equal(T.getBalance(whale).platinum, 36_000_000);
  assert.equal(T.getBalance(whale).totalGp, 36_500_000_000);
});

test("plugin_message channel val-casino opens UI and handles actions end-to-end", (t) => {
  mockSwitch(t, true);
  const p = makeMockPlayer({ name: "pmtest", coins: 10_000_000 });

  assert.equal(T.openBlackjack(p), true);
  assert.equal(p._packets[0].type, "open");
  assert.equal(p._packets[0].game, "blackjack");

  T.setRng(() => 0); // deterministic spin -> 0 (Green)
  const ev = { player: p, channel: T.CHANNEL, data: { action: "rl_spin", bet: 500_000, betType: "green" }, handled: false };
  T.onPluginMessage(ev);
  assert.equal(ev.handled, true);
  const last = p._packets[p._packets.length - 1];
  assert.equal(last.type, "state");
  assert.equal(last.game, "roulette");
  assert.equal(last.state.lastSpin.won, true);
  assert.equal(last.state.lastSpin.payout, 18_000_000);
});

test("payouts land in a real Inventory (ItemContainer.adds), including Platinum-token change and overflow", () => {
  const { Inventory } = require("../dist/game/model/container/impl/Inventory");
  const { Player } = require("../dist/game/entity/impl/player/Player");
  const realPlayer = (coins, platinum = 0) => {
    const p = new Player(null);
    p.setUsername("casinoreal" + Math.floor(Math.random() * 1e6));
    const sender = new Proxy({}, { get: () => () => sender });
    p.getPacketSender = () => sender;
    p.sendMessage = () => {};
    assert.ok(p.getInventory() instanceof Inventory);
    if (coins > 0) p.getInventory().adds(T.COINS, coins);
    if (platinum > 0) p.getInventory().adds(T.PLATINUM_TOKEN, platinum);
    return p;
  };
  const worth = (p) => p.getInventory().getAmount(T.COINS) + p.getInventory().getAmount(T.PLATINUM_TOKEN) * 1000;

  let p = realPlayer(1000);
  const paid = T.payoutGp(p, 2500000);
  assert.equal(p.getInventory().getAmount(T.COINS), 2501000, "coins paid into real inventory");
  assert.equal(paid.coinsAdded, 2500000);

  p = realPlayer(2000000000);
  T.payoutGp(p, 1000000000);
  assert.equal(worth(p), 3000000000, "overflow payout credited");
  assert.ok(p.getInventory().getAmount(T.PLATINUM_TOKEN) > 0, "paid in platinum");

  const take = T.takeBet ?? T.deductBet ?? T.chargeBet;
  if (typeof take === "function") {
    p = realPlayer(0, 1000); // 1,000,000 gp in tokens
    const res = take(p, 500500, 1001000); // 501 tokens (501,000 gp) taken, 500 coins change
    assert.notEqual(res && res.ok, false, JSON.stringify(res));
    assert.equal(res.changeCoins, 500);
    assert.equal(worth(p), 499500, "500,500 taken from platinum, change returned");
    assert.equal(p.getInventory().getAmount(T.COINS), 500, "coin change added to real inventory");
    assert.equal(p.getInventory().getAmount(T.PLATINUM_TOKEN), 499);
  }
});
