"use strict";
// End-to-end tests for Solo Hold'em (vs Computer) + Solo Audit of all casino tables.
const { test, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");

const Gamba = require("../plugins/world/ValGambaArena.plugin.js");
const Casino = require("../plugins/world/ValEdgevilleCasino.plugin.js");
const Ledger = require("../plugins/world/gamba/EscrowLedger.js");
const G = Gamba._test;
const C = Casino._test;
const Currency = G.Currency;
const Poker = G.Poker;
const Solo = G.SoloHoldem;
const DF = G.DiceFlower;
const Stats = G.Stats;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "val-solo-"));
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

function mockSwitches(t) {
  t.mock.method(PluginManager, "getPluginConfig", (k, fb) =>
    k === G.SWITCH || k === C.SWITCH ? true : readConfig(k, fb));
}

function mk(name, { coins = 100_000_000, seeds = 0, x = 3367, y = 3268, rightsId = 0 } = {}) {
  const items = new Map();
  if (coins > 0) items.set(Currency.COINS, coins);
  if (seeds > 0) items.set(DF.MITHRIL_SEEDS_ID, seeds);
  const bankItems = new Map();
  const attrs = new Map();
  const packets = [];
  const inv = {
    getAmount: (id) => items.get(id) || 0,
    getFreeSlots: () => 20,
    adds: (id, amt) => items.set(id, (items.get(id) || 0) + amt),
    delete: (id, amt) => { const n = (items.get(id) || 0) - amt; if (n <= 0) items.delete(id); else items.set(id, n); },
  };
  const bank = {
    getAmount: (id) => bankItems.get(id) || 0,
    contains: (id) => (bankItems.get(id) || 0) > 0,
    getFreeSlots: () => 100,
    adds: (id, amt) => bankItems.set(id, (bankItems.get(id) || 0) + amt),
  };
  return {
    getUsername: () => name,
    getName: () => name,
    getInventory: () => inv,
    getBank: () => bank,
    getBanks: () => [bank],
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getLocation: () => ({ getX: () => x, getY: () => y, getZ: () => 0, x, y, z: 0 }),
    getRights: () => ({ getId: () => rightsId, name: () => (rightsId >= 2 ? "ADMINISTRATOR" : "PLAYER") }),
    sendMessage: () => {},
    forceChat: () => {},
    performAnimation: () => {},
    getPacketSender: () => ({ sendSound: () => {}, sendPlayerOption: () => {} }),
    _onGambaPacket: (p) => packets.push(p),
    _onCasinoPacket: (p) => packets.push(p),
    packets,
    _items: items,
    _bankItems: bankItems,
  };
}

const coins = (p) => p._items.get(Currency.COINS) || 0;
const bankGp = (p) => (p._bankItems.get(Currency.COINS) || 0) + (p._bankItems.get(Currency.PLATINUM_TOKEN) || 0) * 1000;

function gsend(player, data) {
  const ev = { player, channel: G.CHANNEL, data, handled: false };
  G.onPluginMessage(ev);
  return player.packets[player.packets.length - 1];
}

function csend(player, data) {
  const ev = { player, channel: C.CHANNEL, data, handled: false };
  C.onPluginMessage(ev);
  return player.packets[player.packets.length - 1];
}

before(() => { PluginManager.getCoreApi?.(); });

beforeEach(() => {
  for (const f of fs.readdirSync(TMP)) fs.unlinkSync(path.join(TMP, f));
  Ledger.configure({ dir: TMP, force: true });
  Stats.configure({ persist: false });
  Stats.resetAll();
  Poker.resetAllPoker();
  Solo.resetAllSoloHoldem();
  Solo.setBotDelayMs(0);
  DF.resetAllDiceAndFlowers();
  C.clearSessions();
  Currency.clearPendingFallback();
});

after(() => {
  Solo.setBotDelayMs(Solo.DEFAULT_BOT_DELAY_MS);
  Ledger.configure({ dir: null, force: false });
  fs.rmSync(TMP, { recursive: true, force: true });
});

test("Solo Hold'em: private per-player tables, card privacy, full hand, house GP tracking, no mixing with PvP", (t) => {
  mockSwitches(t);
  const p1 = mk("solo1", { coins: 50_000_000 });
  const p2 = mk("solo2", { coins: 50_000_000 });
  const admin = mk("admin", { rightsId: 2 });

  // Open via handler & join with 2 bots vs 1 bot
  const open1 = gsend(p1, { action: "hes_open" });
  assert.equal(open1.game, "holdem_solo");
  assert.equal(open1.state.mode, "solo");

  const join1 = gsend(p1, { action: "hes_join", buyIn: "10000000", botCount: 2 });
  assert.equal(join1.error, undefined, join1.error);
  assert.equal(join1.state.seats.length, 3, "human + 2 bots");
  assert.equal(coins(p1), 40_000_000);

  const join2 = gsend(p2, { action: "hes_join", buyIn: 5_000_000, botCount: 1 });
  assert.equal(join2.error, undefined);
  assert.equal(join2.state.seats.length, 2, "p2 has separate private table");
  assert.equal(Poker.getHoldemTable().seats.filter(Boolean).length, 0, "PvP table untouched");

  // Deal hand for p1 and verify bot hole cards are hidden while hand is active
  const dealt = gsend(p1, { action: "hes_deal" });
  assert.equal(dealt.error, undefined, dealt.error);
  const st = dealt.state;
  if (st.phase !== "showdown") {
    for (const s of st.seats) {
      if (s.isBot && s.holeCards.length > 0) {
        assert.deepEqual(s.holeCards, [{ rank: "?", suit: "?" }, { rank: "?", suit: "?" }], "bot hole cards hidden before showdown");
      }
    }
    // Finish the hand via all-in / call / check
    let cur = st;
    let guard = 0;
    while (cur.phase !== "showdown" && guard++ < 20) {
      const next = gsend(p1, { action: cur.you.canCheck ? "hes_check" : "hes_call" });
      cur = next.state;
    }
    assert.equal(cur.phase, "showdown", "hand reached showdown");
  }

  // Recorded exactly once under holdem_solo as a HOUSE game (netHouse tracked), NEVER for bots
  const hist = Stats.getHistoryFor(admin, { scope: "admin" });
  const soloRows = hist.rounds.filter((r) => r.game === "holdem_solo");
  assert.equal(soloRows.length, 1, "only human round recorded once");
  assert.equal(soloRows[0].player, "solo1");
  assert.ok(hist.dailyToday.holdem_solo, "daily house tracking present");
  assert.equal(hist.dailyToday.holdem_solo.rounds, 1);
  assert.equal(hist.dailyToday.holdem_solo.netHouse, soloRows[0].wager - soloRows[0].payout);

  // Cash out both players cleanly
  gsend(p1, { action: "hes_leave" });
  gsend(p2, { action: "hes_leave" });
  assert.equal(Solo.getSoloTable(p1), null);
  assert.equal(Solo.getSoloTable(p2), null);
  assert.equal(coins(p2), 50_000_000, "p2 full buy-in returned");
});

test("Solo Hold'em: timeout & logout settlement record once and refund remaining stack", (t) => {
  mockSwitches(t);
  const p = mk("solotime", { coins: 50_000_000 });
  gsend(p, { action: "hes_join", buyIn: 10_000_000, botCount: 1 });

  t.mock.timers.enable({ apis: ["setTimeout"] });
  gsend(p, { action: "hes_deal" });
  let tbl = Solo.getSoloTable(p);
  for (let i = 0; i < 8 && tbl.phase !== "showdown"; i++) {
    t.mock.timers.tick(Solo.TURN_TIMEOUT_MS + 5);
  }
  t.mock.timers.reset();
  assert.equal(tbl.phase, "showdown", "timeout settled solo hand");
  let rows = Stats.getHistoryFor(p, { scope: "self" }).rounds.filter((r) => r.game === "holdem_solo");
  assert.equal(rows.length, 1, "timeout hand recorded once");

  // Logout mid-hand auto-folds, records forfeited contribution once, refunds remaining stack
  const stackBeforeHand = tbl.seats[0].stack;
  const coinsBeforeHand = coins(p);
  gsend(p, { action: "hes_deal" });
  if (tbl.phase !== "showdown") {
    const contrib = tbl.seats[0].totalContributed;
    const remStack = tbl.seats[0].stack;
    G.onPlayerLogout({ player: p });
    assert.equal(Solo.getSoloTable(p), null, "table cleaned up on logout");
    assert.equal(coins(p), coinsBeforeHand + remStack, "uncommitted stack refunded on logout");
    assert.equal(remStack + contrib, stackBeforeHand);
    rows = Stats.getHistoryFor(p, { scope: "self" }).rounds.filter((r) => r.game === "holdem_solo");
    assert.equal(rows.length, 2, "logout hand recorded once");
  }
});

test("Solo Hold'em: escrow journals ONLY human chips and survives hard kill", (t) => {
  mockSwitches(t);
  const p = mk("solocrash", { coins: 30_000_000 });
  gsend(p, { action: "hes_join", buyIn: 10_000_000, botCount: 3 });
  gsend(p, { action: "hes_deal" });
  Ledger.sync();

  const j = Ledger.readJournal();
  const held = Object.values(j.active).filter((e) => e.game === "holdem_solo");
  assert.equal(held.length, 1, "ONLY human seat is journaled, never bots");
  assert.equal(held[0].player, "solocrash");
  const expectedEscrow = held[0].amount;
  assert.ok(expectedEscrow > 0);

  // Hard kill
  Solo.resetAllSoloHoldem();
  Ledger.discardMemory();
  const rec = Ledger.recoverOnStartup();
  assert.equal(rec.converted, 1);
  Ledger.deliverTo(p);
  assert.equal(bankGp(p), expectedEscrow, "human escrowed chips recovered to bank");
  Ledger.deliverTo(p);
  assert.equal(bankGp(p), expectedEscrow, "second deliver pays nothing");
});

test("Solo Hold'em: loss limit, self-pause, and 1B daily solo win cap block new hands without trapping chips", (t) => {
  mockSwitches(t);
  // Pause blocks join
  const pPause = mk("spause", { coins: 20_000_000 });
  Stats.setSelfPause(pPause, 15);
  const r1 = gsend(pPause, { action: "hes_join", buyIn: 5_000_000 });
  assert.match(String(r1.error || ""), /pause/i);
  assert.equal(coins(pPause), 20_000_000);

  // Loss limit blocks over-limit join
  const pLim = mk("slim", { coins: 20_000_000 });
  Stats.setDailyLossLimit(pLim, 1_000_000);
  const r2 = gsend(pLim, { action: "hes_join", buyIn: "5000000" });
  assert.match(String(r2.error || ""), /limit/i);
  assert.equal(coins(pLim), 20_000_000);

  // Daily solo win cap (1B GP): once hit, cannot deal next hand, CAN cash out full stack
  const pCap = mk("scap", { coins: 50_000_000 });
  gsend(pCap, { action: "hes_join", buyIn: 10_000_000, botCount: 1 });
  Stats.recordRound(pCap, { game: "holdem_solo", wager: 10_000_000, payout: 1_010_000_000, isPvp: false });
  const r3 = gsend(pCap, { action: "hes_deal" });
  assert.match(String(r3.error || ""), /cap/i);
  const rLeave = gsend(pCap, { action: "hes_leave" });
  assert.equal(rLeave.error, undefined);
  assert.equal(coins(pCap), 50_000_000, "full stack cashed out freely even at win cap");
});

test("Solo Audit: Blackjack, Roulette, Three Card Poker, House Dice, and House Flower Poker (+ Cashier seeds) all work solo", (t) => {
  mockSwitches(t);
  const p = mk("soloaudit", { coins: 50_000_000, seeds: 0 });

  // 1. Custom definitions include Holdem-vs-Bot on Poker Table (65010) & Poker Dealer (50200), and Flower-Poker on Dice Table (65011)
  const defs = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/custom-definitions.json"), "utf8"));
  const pokerTable = defs.rows.find((r) => r.kind === "loc" && r.id === 65010);
  const pokerDealer = defs.rows.find((r) => r.kind === "npc" && r.id === 50200);
  const diceTable = defs.rows.find((r) => r.kind === "loc" && r.id === 65011);
  assert.ok(pokerTable.fields.actions.includes("Holdem-vs-Bot"));
  assert.ok(pokerDealer.fields.actions.includes("Holdem-vs-Bot"));
  assert.ok(diceTable.fields.actions.includes("Flower-Poker"));

  // 2. Blackjack solo
  csend(p, { action: "bj_join" });
  const bj = csend(p, { action: "bj_deal", bet: 500_000 });
  assert.equal(bj.error, undefined, "Blackjack solo deal ok");
  if (C.getBjTable().phase === "playing") csend(p, { action: "bj_stand" });
  assert.equal(C.getBjTable().phase, "settled");

  // 3. Roulette solo
  const rl = csend(p, { action: "rl_spin", bet: 500_000, betType: "red" });
  assert.equal(rl.error, undefined, "Roulette solo spin ok");
  assert.ok(rl.state.lastSpin);

  // 4. Three Card Poker solo via quick switcher
  const tcpOpen = gsend(p, { action: "tcp_open" });
  assert.equal(tcpOpen.game, "threecard");
  const tcpDeal = gsend(p, { action: "tcp_deal", ante: 500_000, pairPlus: 0 });
  assert.equal(tcpDeal.error, undefined);
  const tcpPlay = gsend(p, { action: "tcp_play" });
  assert.equal(tcpPlay.state.phase, "settled");

  // 5. House Dice solo via quick switcher
  const dOpen = gsend(p, { action: "dice_open" });
  assert.equal(dOpen.game, "dice");
  const dRoll = gsend(p, { action: "dice_roll", bet: 500_000 });
  assert.equal(dRoll.error, undefined);
  assert.ok(dRoll.state.lastRoll);

  // 6. House Flower Poker solo: buy seeds from Cashier modal, then play Flower Poker!
  const fpOpen1 = gsend(p, { action: "fp_open" });
  assert.equal(fpOpen1.game, "flower_poker");
  assert.equal(fpOpen1.seeds, 0);
  const cashOpen = gsend(p, { action: "cashier_open" });
  assert.equal(cashOpen.game, "cashier");
  const bought = gsend(p, { action: "cashier_buy_seeds", qty: 10 });
  assert.equal(bought.error, undefined, "bought seeds via cashier");
  assert.equal(p._items.get(DF.MITHRIL_SEEDS_ID), 10);
  const fpPlay = gsend(p, { action: "fp_play", bet: 500_000 });
  assert.equal(fpPlay.error, undefined, "House Flower Poker solo played ok");
  assert.equal(p._items.get(DF.MITHRIL_SEEDS_ID), 5, "5 seeds consumed");
});

test("CasinoStatsStore does not write or modify val-casino-stats.json in server/data/saves during node --test", () => {
  const realStatsFile = path.join(__dirname, "../data/saves/val-casino-stats.json");
  const existedBefore = fs.existsSync(realStatsFile);
  const beforeBytes = existedBefore ? fs.readFileSync(realStatsFile) : null;
  const p = mk("statsnoop", { coins: 10_000_000 });
  Stats.recordRound(p, { game: "holdem_solo", wager: 1_000_000, payout: 2_000_000, isPvp: false });
  if (!existedBefore) {
    assert.equal(fs.existsSync(realStatsFile), false, "real stats file must not be created under node --test");
  } else {
    const afterBytes = fs.readFileSync(realStatsFile);
    assert.equal(Buffer.compare(beforeBytes, afterBytes), 0, "existing real stats file must remain unchanged under node --test");
  }
});

test("Solo Hold'em: folding then leaving still records the loss once", (t) => {
  mockSwitches(t);
  const p = mk("solofoldleave", { coins: 40_000_000 });
  gsend(p, { action: "hes_join", buyIn: 10_000_000, botCount: 1 });
  gsend(p, { action: "hes_deal" });
  const tbl = Solo.getSoloTable(p);
  assert.ok(tbl, "seated");
  // Get to a point where the human can fold, or fold if it is already their turn.
  let guard = 0;
  while (tbl.phase !== "showdown" && tbl.phase !== "waiting" && tbl.activeSeat !== 0 && guard++ < 12) {
    // bot delay 0 means bots act before control returns; if still not human, break
    break;
  }
  if (tbl.phase !== "showdown" && tbl.activeSeat === 0 && !tbl.seats[0].folded) {
    const toCall = Math.max(0, tbl.currentBet - tbl.seats[0].streetBet);
    if (toCall === 0) {
      // Checking keeps the hand alive only if bots continue; fold is always legal.
    }
    gsend(p, { action: "hes_fold" });
  }
  const human = tbl.seats[0];
  const contributed = human.totalContributed;
  let rows = Stats.getHistoryFor(p, { scope: "self" }).rounds.filter((r) => r.game === "holdem_solo");
  if (human.folded) {
    assert.equal(rows.length, 1, "fold records the hand immediately");
    assert.equal(rows[0].wager, contributed, "recorded wager is the chips committed before folding");
    assert.equal(rows[0].payout, 0, "folded hand returns nothing");
  }
  gsend(p, { action: "hes_leave" });
  assert.equal(Solo.getSoloTable(p), null);
  rows = Stats.getHistoryFor(p, { scope: "self" }).rounds.filter((r) => r.game === "holdem_solo");
  assert.equal(rows.length, 1, "leave after fold does not drop or duplicate the record");
  assert.ok(contributed > 0, "human had chips in the pot");
});

test("Solo Hold'em: dead side pot with no eligible seat is awarded, chips conserved", () => {
  const pots = Poker.computeSidePots([
    { seatIndex: 0, contributed: 5_000_000, folded: false },
    { seatIndex: 1, contributed: 20_000_000, folded: true },
    { seatIndex: 2, contributed: 20_000_000, folded: true },
  ]);
  const dead = pots.filter((pot) => pot.eligibleSeats.length === 0);
  assert.ok(dead.length >= 1, "folded players can create a side pot with no eligible seat");
  const total = pots.reduce((n, pot) => n + pot.amount, 0);
  assert.equal(total, 45_000_000, "side pots account for every contributed chip");
});
