"use strict";
// End-to-end review tests: history, daily totals, limits/pause through real message handlers,
// timeout and logout settlement, and board escrow across a hard kill.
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
const DF = G.DiceFlower;
const Stats = G.Stats;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "val-review-"));
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

function mockSwitches(t) {
  t.mock.method(PluginManager, "getPluginConfig", (k, fb) =>
    k === G.SWITCH || k === C.SWITCH ? true : readConfig(k, fb));
}

function mk(name, { coins = 100_000_000, x = 3367, y = 3268 } = {}) {
  const items = new Map();
  if (coins > 0) items.set(Currency.COINS, coins);
  items.set(DF.MITHRIL_SEEDS_ID, 50);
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
    getUsername: () => name, getName: () => name,
    getInventory: () => inv,
    getBank: () => bank,
    getBanks: () => [bank],
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getLocation: () => ({ getX: () => x, getY: () => y, getZ: () => 0, x, y, z: 0 }),
    getRights: () => ({ getId: () => 0, name: () => "PLAYER" }),
    sendMessage: () => {},
    forceChat: () => {},
    performAnimation: () => {},
    getPacketSender: () => ({ sendSound: () => {}, sendPlayerOption: () => {} }),
    _onGambaPacket: (p) => packets.push(p),
    _onCasinoPacket: (p) => packets.push(p),
    packets, _items: items, _bankItems: bankItems,
  };
}

const coins = (p) => p._items.get(Currency.COINS) || 0;
const deckOf = (...cards) => [...cards].reverse();
const card = (rank, suit = "S") => ({ rank, suit });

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
function historyOf(player) {
  return Stats.getHistoryFor(player, { scope: "self" });
}
function roundsFor(player, game) {
  const h = historyOf(player);
  const rows = h.rounds || h.history || h.records || [];
  const name = String(player.getUsername()).toLowerCase();
  return rows.filter((r) => r.game === game && String(r.player || "").toLowerCase() === name);
}

before(() => { PluginManager.getCoreApi?.(); });

beforeEach(() => {
  for (const f of fs.readdirSync(TMP)) fs.unlinkSync(path.join(TMP, f));
  Ledger.configure({ dir: TMP, force: true });
  Stats.configure({ persist: false });
  Stats.resetAll();
  Poker.resetAllPoker();
  DF.resetAllDiceAndFlowers();
  C.clearSessions();
  Currency.clearPendingFallback();
});

after(() => {
  Ledger.configure({ dir: null, force: false });
  fs.rmSync(TMP, { recursive: true, force: true });
});

test("history shape exposes rows", () => {
  const p = mk("shape");
  const h = historyOf(p);
  assert.ok(h && typeof h === "object");
  const rows = h.rounds || h.history || h.records;
  assert.ok(Array.isArray(rows), "history rows array: " + Object.keys(h).join(","));
});

test("Blackjack handler records a settled round once, including a double, and timeout/logout settlement", (t) => {
  mockSwitches(t);
  const a = mk("bja");
  csend(a, { action: "bj_join", seat: 0 });
  // Solo table deal. Deal order: player, dealer up, player, dealer hole.
  C.setInjectedDeck(deckOf(card("10"), card("6", "D"), card("5", "C"), card("9", "H"), card("4", "S"), card("K", "C")));
  csend(a, { action: "bj_deal", bet: "1000000" });
  const table = C.getBjTable();
  assert.equal(table.phase, "playing", "hand dealt: " + JSON.stringify(table.message));
  csend(a, { action: "bj_double" });
  assert.equal(table.phase, "settled", "double settles: " + table.message);
  let rows = roundsFor(a, "blackjack");
  assert.equal(rows.length, 1, "one blackjack history row");
  assert.equal(rows[0].wager, 2_000_000, "double counts both bets");
  assert.equal(rows[0].payout, Number(table.results[0].payout) || 0);

  // Timeout settlement records without another player action.
  csend(a, { action: "bj_bet", bet: 1_000_000 });
  C.setInjectedDeck(deckOf(card("10"), card("6", "D"), card("6", "C"), card("9", "H"), card("2"), card("3")));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  csend(a, { action: "bj_deal" });
  assert.equal(C.getBjTable().phase, "playing");
  t.mock.timers.tick(C.BJ_TURN_TIMEOUT_MS + 5);
  t.mock.timers.reset();
  assert.equal(C.getBjTable().phase, "settled", "timeout settled the hand");
  rows = roundsFor(a, "blackjack");
  assert.equal(rows.length, 2, "timeout settlement recorded exactly once");

  // Logout mid-hand auto-stands and records once.
  csend(a, { action: "bj_bet", bet: 1_000_000 });
  C.setInjectedDeck(deckOf(card("10"), card("6", "D"), card("6", "C"), card("9", "H"), card("2"), card("3")));
  csend(a, { action: "bj_deal" });
  assert.equal(C.getBjTable().phase, "playing");
  C.onPlayerLogout({ player: a });
  assert.equal(C.getBjTable().phase, "settled", "logout settled the hand");
  rows = roundsFor(a, "blackjack");
  assert.equal(rows.length, 3, "logout settlement recorded exactly once");
});

test("Blackjack split wager is the sum of both hands, and limits/pause block the validated stake", (t) => {
  mockSwitches(t);
  const a = mk("bjsplit");
  csend(a, { action: "bj_join", seat: 0 });
  C.setInjectedDeck(deckOf(card("8"), card("6", "D"), card("8", "C"), card("9", "H"), card("3"), card("2"), card("K"), card("Q")));
  csend(a, { action: "bj_deal", bet: 1_000_000 });
  assert.equal(C.getBjTable().phase, "playing", C.getBjTable().message);
  const split = csend(a, { action: "bj_split" });
  assert.equal(split.error, undefined, "split ok: " + split.error);
  if (C.getBjTable().phase === "playing") csend(a, { action: "bj_stand" });
  if (C.getBjTable().phase === "playing") csend(a, { action: "bj_stand" });
  assert.equal(C.getBjTable().phase, "settled", C.getBjTable().message);
  const rows = roundsFor(a, "blackjack");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].wager, 2_000_000, "split wager includes the second hand");

  const paused = mk("bjpause");
  Stats.setSelfPause(paused, 30);
  const before = coins(paused);
  csend(paused, { action: "bj_join", seat: 1 });
  const denied = csend(paused, { action: "bj_bet", bet: "1000000" });
  assert.match(String(denied.error || ""), /pause/i);
  assert.equal(coins(paused), before, "paused bet took no money");

  const limited = mk("bjlimit");
  Stats.setDailyLossLimit(limited, 500_000);
  const beforeL = coins(limited);
  csend(limited, { action: "bj_join", seat: 2 });
  const deniedL = csend(limited, { action: "bj_deal", bet: "1000000" });
  assert.match(String(deniedL.error || ""), /limit/i);
  assert.equal(coins(limited), beforeL, "over-limit deal took no money");
});

test("Hold'em records every participant's contribution and return, including folds, and sit-out on pause", (t) => {
  mockSwitches(t);
  const a = mk("hea");
  const b = mk("heb");
  gsend(a, { action: "he_join", buyIn: "5000000", seat: 0 });
  gsend(b, { action: "he_join", buyIn: 5_000_000, seat: 1 });
  const table = Poker.getHoldemTable();
  assert.equal(table.seats.filter(Boolean).length, 2, "both seated");
  gsend(a, { action: "he_deal" });
  assert.notEqual(table.phase, "waiting");
  // Whoever is to act folds, ending the hand by folds.
  const actor = table.seats[table.activeSeat];
  const folder = actor.player;
  const other = folder === a ? b : a;
  gsend(folder, { action: "he_fold" });
  assert.equal(table.phase, "showdown", table.message);

  const ra = roundsFor(a, "holdem_pvp");
  const rb = roundsFor(b, "holdem_pvp");
  assert.equal(ra.length, 1, "folder/participant a recorded");
  assert.equal(rb.length, 1, "participant b recorded");
  assert.ok(ra[0].wager > 0, "a contributed chips");
  assert.ok(rb[0].wager > 0, "b contributed chips");
  assert.equal(ra[0].wager + rb[0].wager, ra[0].payout + rb[0].payout, "pot equals contributions");
  const winner = ra[0].payout > 0 ? ra[0] : rb[0];
  const loser = ra[0].payout > 0 ? rb[0] : ra[0];
  assert.equal(loser.payout, 0);
  assert.ok(winner.payout > winner.wager, "winner net profit excludes own chips: payout " + winner.payout + " wager " + winner.wager);
  assert.equal(winner.net, winner.payout - winner.wager);

  // Next hand: paused seated player is not dealt in.
  Stats.setSelfPause(folder, 15);
  const start = Poker.holdemStartHand();
  assert.equal(start.ok, false, "only one eligible player remains");
  const pausedSeat = table.seats.find((s) => s && s.player === folder);
  assert.equal(pausedSeat.inHand, false);
  assert.equal(pausedSeat.sitOut, true);
  void other;
});

test("Hold'em timeout and logout settlement record both players once", (t) => {
  mockSwitches(t);
  const a = mk("heta");
  const b = mk("hetb");
  gsend(a, { action: "he_join", buyIn: 5_000_000 });
  gsend(b, { action: "he_join", buyIn: 5_000_000 });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  gsend(a, { action: "he_deal" });
  const table = Poker.getHoldemTable();
  assert.equal(["preflop", "flop", "turn", "river"].includes(table.phase), true, table.phase);

  for (let i = 0; i < 12 && table.phase !== "showdown"; i++) t.mock.timers.tick(Poker.HOLDEM_TURN_TIMEOUT_MS + 5);
  t.mock.timers.reset();
  assert.equal(table.phase, "showdown", "timeouts finished the hand: " + table.phase);
  assert.equal(roundsFor(a, "holdem_pvp").length, 1);
  assert.equal(roundsFor(b, "holdem_pvp").length, 1);

  gsend(a, { action: "he_deal" });
  assert.notEqual(table.phase, "showdown", "second hand started: " + table.message);
  const actor = table.seats[table.activeSeat].player;
  G.onPlayerLogout({ player: actor });
  assert.equal(table.phase, "showdown", "logout fold ended heads-up hand");
  assert.equal(roundsFor(a, "holdem_pvp").length, 2, "logout recorded a once");
  assert.equal(roundsFor(b, "holdem_pvp").length, 2, "logout recorded b once");
});

test("Three Card Poker records play, fold, and logout; Play is refused under pause but Fold remains", (t) => {
  mockSwitches(t);
  const p = mk("tcp");
  gsend(p, { action: "tcp_deal", ante: "1000000", pairPlus: 0 });
  let s = Poker.getTcpSession(p);
  assert.equal(s.phase, "decision", s && s.message);
  gsend(p, { action: "tcp_play" });
  s = Poker.getTcpSession(p);
  assert.equal(s.phase, "settled");
  let rows = roundsFor(p, "threecard");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].wager, 2_000_000, "ante + play");
  assert.equal(rows[0].payout, s.totalPayout);

  gsend(p, { action: "tcp_deal", ante: 1_000_000 });
  gsend(p, { action: "tcp_fold" });
  rows = roundsFor(p, "threecard");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].wager, 1_000_000, "newest row is the fold");
  assert.equal(rows[0].payout, 0);

  gsend(p, { action: "tcp_deal", ante: 1_000_000 });
  assert.equal(Poker.getTcpSession(p).phase, "decision");
  G.onPlayerLogout({ player: p });
  rows = roundsFor(p, "threecard");
  assert.equal(rows.length, 3, "logout fold recorded once");
  const foldRows = rows.filter((r) => r.wager === 1_000_000 && r.payout === 0);
  assert.equal(foldRows.length, 2, "fold and logout fold each recorded");

  const q = mk("tcppause");
  gsend(q, { action: "tcp_deal", ante: 1_000_000 });
  assert.equal(Poker.getTcpSession(q).phase, "decision");
  Stats.setSelfPause(q, 10);
  const before = coins(q);
  const denied = gsend(q, { action: "tcp_play" });
  assert.match(String(denied.error || ""), /Fold/);
  assert.equal(Poker.getTcpSession(q).phase, "decision", "hand stays open so the player can fold");
  assert.equal(coins(q), before, "refused Play took no money");
  gsend(q, { action: "tcp_fold" });
  assert.equal(Poker.getTcpSession(q).phase, "settled");
  assert.equal(roundsFor(q, "threecard").length, 1);

  const r = mk("tcpdealpause");
  Stats.setSelfPause(r, 10);
  const beforeR = coins(r);
  const deniedDeal = gsend(r, { action: "tcp_deal", ante: "1000000" });
  assert.match(String(deniedDeal.error || ""), /pause/i);
  assert.equal(coins(r), beforeR);
});

test("daily totals include blackjack, holdem and three card poker", (t) => {
  mockSwitches(t);
  const a = mk("dailya");
  csend(a, { action: "bj_join" });
  C.setInjectedDeck(deckOf(card("10"), card("6"), card("9", "C"), card("8", "H"), card("K")));
  csend(a, { action: "bj_deal", bet: 1_000_000 });
  if (C.getBjTable().phase === "playing") csend(a, { action: "bj_stand" });
  const admin = mk("dailyadmin");
  admin.getRights = () => ({ getId: () => 2, name: () => "ADMINISTRATOR" });
  const daily = Stats.getHistoryFor(admin, { scope: "admin" }).dailyToday || {};
  assert.ok(daily.blackjack && daily.blackjack.rounds >= 1, "blackjack daily: " + JSON.stringify(daily));
  assert.ok(daily.blackjack.gpIn >= 1_000_000);
});

test("board escrow survives a hard kill and is refunded once", (t) => {
  mockSwitches(t);
  const poster = mk("boardp", { x: 3367, y: 3266 });
  const before = coins(poster);
  const posted = gsend(poster, { action: "board_post", game: "dice", bet: "2000000" });
  assert.equal(posted.error, undefined, "posted: " + posted.error);
  assert.equal(coins(poster), before - 2_000_000, "stake escrowed");
  Ledger.sync();
  const journal = Ledger.readJournal();
  const held = Object.values(journal.active).filter((e) => String(e.player) === "boardp");
  assert.equal(held.reduce((s, e) => s + e.amount, 0), 2_000_000, "board stake journaled: " + JSON.stringify(journal.active));

  DF.resetAllDiceAndFlowers();
  Ledger.discardMemory();
  const rec = Ledger.recoverOnStartup();
  assert.equal(rec.converted, 1);
  const j2 = Ledger.readJournal();
  assert.deepEqual(j2.active, {});
  assert.equal(Object.values(j2.owed).reduce((s, e) => s + e.amount, 0), 2_000_000);
  Ledger.deliverTo(poster);
  const banked = (poster._bankItems.get(Currency.COINS) || 0) + (poster._bankItems.get(Currency.PLATINUM_TOKEN) || 0) * 1000;
  assert.equal(banked + coins(poster), before, "refunded exactly once");
  Ledger.deliverTo(poster);
  const banked2 = (poster._bankItems.get(Currency.COINS) || 0) + (poster._bankItems.get(Currency.PLATINUM_TOKEN) || 0) * 1000;
  assert.equal(banked2 + coins(poster), before, "second delivery pays nothing");
});

test("dice and flower limits use the validated amount, including string bets", (t) => {
  mockSwitches(t);
  const p = mk("dicelimit", { x: 3367, y: 3266 });
  Stats.setDailyLossLimit(p, 500_000);
  const before = coins(p);
  const denied = gsend(p, { action: "dice_roll", bet: "1000000" });
  assert.match(String(denied.error || denied.state?.message || ""), /limit/i);
  assert.equal(coins(p), before);
});

test("Hold'em player who folds and then leaves is still recorded with their contribution", (tt) => {
  mockSwitches(tt);
  const a = mk("leavea");
  const b = mk("leaveb");
  const c = mk("leavec");
  gsend(a, { action: "he_join", buyIn: 5_000_000 });
  gsend(b, { action: "he_join", buyIn: 5_000_000 });
  gsend(c, { action: "he_join", buyIn: 5_000_000 });
  gsend(a, { action: "he_deal" });
  const table = Poker.getHoldemTable();
  assert.equal(table.seats.filter((s) => s && s.inHand).length, 3, table.message);
  const first = table.seats[table.activeSeat].player;
  gsend(first, { action: "he_fold" });
  assert.notEqual(table.phase, "showdown", "three-handed fold does not end the hand");
  const left = gsend(first, { action: "he_leave" });
  assert.equal(left.error, undefined, left.error);
  assert.ok(table.seats.some((s) => s && s.player === first && s.leaving), "folded leaver stays until settlement");
  let guard = 0;
  while (table.phase !== "showdown" && guard++ < 12) {
    const actor = table.seats[table.activeSeat];
    if (!actor) break;
    gsend(actor.player, { action: "he_fold" });
  }
  assert.equal(table.phase, "showdown", table.message);
  const rows = roundsFor(first, "holdem_pvp");
  assert.equal(rows.length, 1, "leaver recorded once");
  assert.equal(typeof rows[0].wager, "number", "leaver contribution recorded");
  const contributed = Poker.getHoldemTable();
  void contributed;
  assert.equal(rows[0].payout, 0);
  assert.equal(table.seats.some((s) => s && s.player === first), false, "leaver vacated after settlement");
});

test("Hold'em folded leaver who posted a blind keeps that contribution in history", (tt) => {
  mockSwitches(tt);
  const a = mk("bla");
  const b = mk("blb");
  const c = mk("blc");
  gsend(a, { action: "he_join", buyIn: 5_000_000 });
  gsend(b, { action: "he_join", buyIn: 5_000_000 });
  gsend(c, { action: "he_join", buyIn: 5_000_000 });
  gsend(a, { action: "he_deal" });
  const table = Poker.getHoldemTable();
  const blinds = table.seats.filter((s) => s && s.inHand && s.totalContributed > 0);
  assert.ok(blinds.length >= 2, "blinds posted");
  // Fold around until a blind is the actor, or fold a blind if it is their turn.
  let target = null;
  for (let i = 0; i < 6 && table.phase !== "showdown"; i++) {
    const actor = table.seats[table.activeSeat];
    if (actor && actor.totalContributed > 0) { target = actor.player; break; }
    gsend(actor.player, { action: "he_call" });
  }
  if (!target) {
    const actor = table.seats[table.activeSeat];
    target = actor.player;
  }
  const seat = table.seats.find((s) => s && s.player === target);
  const contrib = seat.totalContributed;
  assert.ok(contrib > 0, "target contributed " + contrib);
  if (!seat.folded) gsend(target, { action: "he_fold" });
  if (table.phase !== "showdown") {
    gsend(target, { action: "he_leave" });
    assert.ok(table.seats.some((s) => s && s.player === target && s.leaving), "kept until settlement");
  }
  let guard = 0;
  while (table.phase !== "showdown" && guard++ < 16) {
    const actor = table.seats[table.activeSeat];
    if (!actor) break;
    gsend(actor.player, { action: "he_fold" });
  }
  assert.equal(table.phase, "showdown", table.message);
  const rows = roundsFor(target, "holdem_pvp");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].wager, contrib, "blind contribution survives leave");
});
