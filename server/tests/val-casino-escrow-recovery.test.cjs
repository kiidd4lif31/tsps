"use strict";
// Run after build: node --test tests/val-casino-escrow-recovery.test.cjs
// Val: crash-safe casino escrow journal + Hold'em 500K-1B bet/raise limits.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, before, beforeEach, after } = require("node:test");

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "val-escrow-"));
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

function mockSwitch(t, on) {
  t.mock.method(PluginManager, "getPluginConfig", (k, fb) =>
    k === G.SWITCH || k === C.SWITCH ? on : readConfig(k, fb));
}

function mk({ name, coins = 0, x = 3367, y = 3265, freeSlots = 20, bankFreeSlots = 100, hasBank = true } = {}) {
  const items = new Map();
  if (coins > 0) items.set(Currency.COINS, coins);
  const bankItems = new Map();
  const attrs = new Map();
  const inv = {
    getAmount: (id) => items.get(id) || 0,
    getFreeSlots: () => freeSlots,
    adds: (id, amt) => items.set(id, (items.get(id) || 0) + amt),
    delete: (id, amt) => { const n = (items.get(id) || 0) - amt; if (n <= 0) items.delete(id); else items.set(id, n); },
  };
  const bank = {
    getAmount: (id) => bankItems.get(id) || 0,
    contains: (id) => (bankItems.get(id) || 0) > 0,
    getFreeSlots: () => bankFreeSlots,
    adds: (id, amt) => bankItems.set(id, (bankItems.get(id) || 0) + amt),
  };
  return {
    getUsername: () => name, getName: () => name,
    getInventory: () => inv,
    getBank: hasBank ? () => bank : undefined,
    getBanks: hasBank ? () => [bank] : undefined,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getLocation: () => ({ getX: () => x, getY: () => y, getZ: () => 0, x, y, z: 0 }),
    sendMessage: () => {},
    getPacketSender: () => ({ sendPlayerOption: () => {} }),
    _onGambaPacket: () => {}, _onCasinoPacket: () => {},
    _items: items, _bankItems: bankItems, _attrs: attrs,
  };
}

const bankGp = (p) => (p._bankItems.get(Currency.COINS) || 0) + (p._bankItems.get(Currency.PLATINUM_TOKEN) || 0) * 1000;
const deckOf = (...cards) => [...cards].reverse();
const c = (r, s) => ({ rank: r, suit: s });

function clearJournalFiles() {
  for (const f of fs.readdirSync(TMP)) fs.unlinkSync(path.join(TMP, f));
}

before(() => { PluginManager.getCoreApi?.(); });

beforeEach(() => {
  clearJournalFiles();
  Ledger.configure({ dir: TMP, force: true });
  Poker.resetAllPoker();
  DF.resetAllDiceAndFlowers();
  C.clearSessions();
  Currency.clearPendingFallback();
});

after(() => {
  Ledger.configure({ dir: null, force: false });
  fs.rmSync(TMP, { recursive: true, force: true });
});

test("escrow journal is OFF under node --test unless a test enables it with a temp directory", () => {
  Ledger.configure({ dir: TMP, force: false });
  assert.equal(Ledger.isEnabled(), false);
  Poker.holdemJoin(mk({ name: "offp", coins: 5_000_000 }), 5_000_000);
  Ledger.sync();
  assert.equal(fs.existsSync(path.join(TMP, Ledger.FILE_NAME)), false, "no journal written while disabled");
  Ledger.configure({ dir: TMP, force: true });
});

test("Hold'em hard kill: stacks + pot contributions journaled atomically, startup refunds exactly once, second startup pays nothing", () => {
  const a = mk({ name: "ha", coins: 10_000_000 });
  const b = mk({ name: "hb", coins: 10_000_000 });
  assert.equal(Poker.holdemJoin(a, 5_000_000).ok, true);
  assert.equal(Poker.holdemJoin(b, 5_000_000).ok, true);
  assert.equal(Poker.holdemStartHand(deckOf(c("A","S"), c("K","S"), c("A","H"), c("K","H"), c("2","D"), c("7","C"), c("9","S"), c("J","D"), c("3","C"))).ok, true);
  assert.equal(Poker.holdemAction(a, "raise", 3_000_000).ok, true); // SB raises to 3M
  Ledger.sync();

  const j = Ledger.readJournal();
  const held = Object.values(j.active).filter((e) => e.game === "holdem");
  assert.equal(held.reduce((s, e) => s + e.amount, 0), 10_000_000, "all 10M escrowed (stacks + contributions)");
  assert.equal(fs.readdirSync(TMP).filter((f) => f.endsWith(".tmp")).length, 0, "no temp file left behind");

  // Hard kill: in-memory tables vanish without the shutdown hook; journal stays on disk.
  Poker.resetAllPoker();
  Ledger.discardMemory();
  const r1 = Ledger.recoverOnStartup();
  assert.equal(r1.converted, 2);
  let j2 = Ledger.readJournal();
  assert.deepEqual(j2.active, {});
  assert.equal(Object.values(j2.owed).reduce((s, e) => s + e.amount, 0), 10_000_000);

  // Players log in -> refunded to bank once.
  Ledger.deliverTo(a);
  Ledger.deliverTo(b);
  assert.equal(bankGp(a), 5_000_000);
  assert.equal(bankGp(b), 5_000_000);

  // Second startup + re-login pays nothing.
  Ledger.discardMemory();
  Ledger.recoverOnStartup();
  Ledger.deliverTo(a);
  Ledger.deliverTo(b);
  assert.equal(bankGp(a), 5_000_000);
  assert.equal(bankGp(b), 5_000_000);
  assert.deepEqual(Ledger.readJournal().owed, {});
});

test("crash during recovery cannot dupe: owed already marked applied is never paid again", () => {
  const a = mk({ name: "crashrec", coins: 5_000_000 });
  Poker.holdemJoin(a, 5_000_000);
  Ledger.sync();
  Poker.resetAllPoker();
  Ledger.discardMemory();
  Ledger.recoverOnStartup();
  // Simulate: mark written, credit happened, but player receipt lost? Receipt saved with credit -> present.
  Ledger.deliverTo(a);
  assert.equal(bankGp(a), 5_000_000);
  // Simulate crash right after marking: put the record back into owed with the receipt already on the player.
  const j = Ledger.readJournal();
  const [id, rec] = Object.entries(j.applied)[0];
  j.owed[id] = { player: rec.player, amount: rec.amount, games: ["holdem"] };
  fs.writeFileSync(path.join(TMP, Ledger.FILE_NAME), JSON.stringify(j));
  Ledger.discardMemory();
  Ledger.recoverOnStartup();
  Ledger.deliverTo(a);
  assert.equal(bankGp(a), 5_000_000, "receipt prevents a second credit");
});

test("Blackjack split + double escrow survives hard kill; full bank and offline fallback go to ::casino claim; normal settlement leaves no residue", (t) => {
  mockSwitch(t, true);
  const p = mk({ name: "bjrec", coins: 10_000_000, bankFreeSlots: 0 });
  C.setInjectedDeck(deckOf(c("8","S"), c("10","D"), c("8","H"), c("7","C"), c("2","S"), c("3","H"), c("4","C")));
  assert.equal(C.tableDeal(p, 1_000_000, false).ok, true);
  Ledger.sync();
  assert.equal(Object.values(Ledger.readJournal().active).find((e) => e.game === "blackjack").amount, 1_000_000);
  assert.equal(C.tableSplit(p).ok, true);
  assert.equal(C.tableDouble(p).ok, true); // hand 1 doubled -> 2M, hand 2 -> 1M
  Ledger.sync();
  const bj = Object.values(Ledger.readJournal().active).find((e) => e.game === "blackjack");
  assert.equal(bj.amount, 3_000_000, "split + double bets held");

  C.clearSessions(); // hard kill
  Ledger.discardMemory();
  Ledger.recoverOnStartup();
  // Bank full -> pending claim fallback
  Ledger.deliverTo(p);
  assert.equal(bankGp(p), 0);
  assert.equal(Currency.getPendingGp(p), 3_000_000);
  Ledger.deliverTo(p);
  assert.equal(Currency.getPendingGp(p), 3_000_000, "second delivery pays nothing");
  G.onCasinoCommand({ player: p, parts: ["casino", "claim"] });
  assert.equal(Currency.getPendingGp(p), 0, "::casino claim pays the fallback");

  // Offline fallback: owed stays in the journal until the player logs in, then goes to the bank.
  const off = mk({ name: "bjoff", coins: 10_000_000 });
  C.clearSessions();
  C.setInjectedDeck(deckOf(c("10","S"), c("9","D"), c("9","H"), c("7","C")));
  assert.equal(C.tableDeal(off, 2_000_000, false).ok, true);
  Ledger.sync();
  C.clearSessions();
  Ledger.discardMemory();
  Ledger.recoverOnStartup();
  const owedOff = Object.values(Ledger.readJournal().owed).filter((e) => e.player === "bjoff");
  assert.equal(owedOff.length, 1, "offline player refund waits in journal");
  assert.equal(owedOff[0].amount, 2_000_000);
  Ledger.deliverTo(off); // login
  assert.equal(bankGp(off), 2_000_000);

  // Offline at startup: stays owed until login.
  Ledger.discardMemory();

  // Normal settlement leaves no residue.
  C.clearSessions();
  const q = mk({ name: "bjnormal", coins: 10_000_000 });
  C.setInjectedDeck(deckOf(c("10","S"), c("10","D"), c("9","H"), c("7","C")));
  assert.equal(C.tableDeal(q, 1_000_000, false).ok, true);
  Ledger.sync();
  assert.ok(Object.values(Ledger.readJournal().active).some((e) => e.player === "bjnormal"));
  assert.equal(C.tableStand(q).ok, true);
  Ledger.sync();
  assert.equal(Object.values(Ledger.readJournal().active).some((e) => e.player === "bjnormal"), false, "settled hand cleared");
});

test("PvP challenge escrow: hard kill mid-resolution refunds both stakes once; normal resolution leaves no residue", () => {
  const a = mk({ name: "ca", coins: 5_000_000 });
  const b = mk({ name: "cb", coins: 5_000_000 });
  const ch = DF.createChallenge(a, b, { game: "dice", bet: 1_000_000 });
  assert.equal(ch.ok, true);
  // Force a crash between escrow and payout by making the payout throw once.
  const orig = Currency.payoutGpSafe;
  let armed = true;
  Currency.payoutGpSafe = function (...args) {
    if (armed && Ledger.readJournal() && Object.keys(Ledger.readJournal().active).length > 0) { armed = false; throw new Error("simulated kill"); }
    return orig.apply(this, args);
  };
  try {
    assert.throws(() => DF.acceptChallenge(b, ch.challenge.id, {}));
  } finally {
    Currency.payoutGpSafe = orig;
  }
  const active = Object.values(Ledger.readJournal().active).filter((e) => e.game === "pvp_dice");
  assert.equal(active.length, 2, "both stakes journaled");

  DF.resetAllDiceAndFlowers();
  Ledger.discardMemory();
  Ledger.recoverOnStartup();
  Ledger.deliverTo(a);
  Ledger.deliverTo(b);
  assert.equal(bankGp(a), 1_000_000);
  assert.equal(bankGp(b), 1_000_000);
  Ledger.discardMemory();
  Ledger.recoverOnStartup();
  Ledger.deliverTo(a);
  Ledger.deliverTo(b);
  assert.equal(bankGp(a) + bankGp(b), 2_000_000, "second startup pays nothing");

  // Normal resolution
  const ch2 = DF.createChallenge(a, b, { game: "dice", bet: 1_000_000 });
  assert.equal(DF.acceptChallenge(b, ch2.challenge.id, {}).resolved, true);
  assert.equal(Object.values(Ledger.readJournal().active).filter((e) => String(e.game).startsWith("pvp")).length, 0);
});

test("Hold'em limits: below-min raise rejected, above-max raise rejected, short-stack all-in allowed; buy-in unchanged", () => {
  const a = mk({ name: "la", coins: 10_000_000 });
  const b = mk({ name: "lb", coins: 10_000_000 });
  assert.equal(Poker.holdemJoin(a, 499_999).ok, false, "buy-in min stays 500K");
  assert.equal(Poker.holdemJoin(a, 5_000_000).ok, true);
  assert.equal(Poker.holdemJoin(b, 5_000_000).ok, true);
  Poker.holdemStartHand(deckOf(c("A","S"), c("K","S"), c("A","H"), c("K","H"), c("2","D"), c("7","C"), c("9","S"), c("J","D"), c("3","C")));
  const t = Poker.getHoldemTable();
  const actor = t.seats[t.activeSeat];
  const before = actor.stack;
  const low = Poker.holdemAction(actor.player, "raise", t.currentBet + 100_000);
  assert.equal(low.ok, false, "raise putting in < 500K rejected");
  assert.equal(actor.stack, before, "rejected raise changes nothing");
  const high = Poker.holdemAction(actor.player, "raise", actor.streetBet + 1_000_000_001);
  assert.equal(high.ok, false, "raise putting in > 1B rejected");
  assert.equal(actor.stack, before);

  // Short stack all-in under 500K allowed.
  Poker.resetAllPoker();
  const s1 = mk({ name: "shorty", coins: 10_000_000 });
  const s2 = mk({ name: "bigstack", coins: 10_000_000 });
  Poker.holdemJoin(s1, 5_000_000);
  Poker.holdemJoin(s2, 5_000_000);
  Poker.holdemStartHand();
  const tt = Poker.getHoldemTable();
  const short = tt.seats.find((s) => s && s.key === "shorty");
  short.stack = 300_000 + short.streetBet * 0; // shrink stack below 500K
  short.stack = 300_000;
  // play until it's shorty's turn or hand ends
  let guard = 0;
  while (tt.phase !== "showdown" && tt.phase !== "waiting" && tt.seats[tt.activeSeat] !== short && guard++ < 10) {
    Poker.holdemAction(tt.seats[tt.activeSeat].player, "call");
  }
  if (tt.seats[tt.activeSeat] === short) {
    const res = Poker.holdemAction(short.player, "allin");
    assert.equal(res.ok, true, "short-stack all-in under 500K allowed: " + res.error);
    assert.equal(short.allIn, true);
  } else {
    assert.fail("shorty never got to act");
  }
});
