"use strict";

const crypto = require("crypto");
const Currency = require("./CasinoCurrency");
const EscrowLedger = require("./EscrowLedger");
const Stats = require("./CasinoStatsStore");

// Settlement listeners (history / celebrations). Called from the settlement code itself so
// timeouts, logout and leave settle exactly once, not only when a message handler notices.
const settlementListeners = [];
function onSettlement(fn) {
  if (typeof fn === "function") settlementListeners.push(fn);
}
function emitSettlement(evt) {
  for (const fn of settlementListeners) {
    try { fn(evt); } catch { /* listener must not break settlement */ }
  }
}

const SUITS = Object.freeze(["S", "H", "D", "C"]);
const RANKS = Object.freeze(["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"]);
const RANK_VALUE = Object.freeze({
  "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
  "10": 10, "J": 11, "Q": 12, "K": 13, "A": 14,
});

const HAND_NAMES = Object.freeze([
  "High Card",
  "One Pair",
  "Two Pair",
  "Three of a Kind",
  "Straight",
  "Flush",
  "Full House",
  "Four of a Kind",
  "Straight Flush",
  "Royal Flush",
]);

const TCP_HAND_NAMES = Object.freeze([
  "High Card",
  "Pair",
  "Flush",
  "Straight",
  "Three of a Kind",
  "Straight Flush",
]);

// Standard Three Card Poker paytables (profit multipliers, so 1:1 returns 2x bet)
const TCP_PAIR_PLUS_MULT = Object.freeze({
  1: 1,  // Pair: 1:1
  2: 3,  // Flush: 3:1
  3: 6,  // Straight: 6:1
  4: 30, // Three of a Kind: 30:1
  5: 40, // Straight Flush: 40:1
});

const TCP_ANTE_BONUS_MULT = Object.freeze({
  3: 1, // Straight: 1:1
  4: 4, // Three of a Kind: 4:1
  5: 5, // Straight Flush: 5:1
});

const HOLDEM_SEATS = 6;
const SMALL_BLIND = 500_000;   // 500K GP
const BIG_BLIND = 1_000_000;   // 1M GP
const HOLDEM_TURN_TIMEOUT_MS = 30_000;

let customRng = null;

function setRng(fn) {
  customRng = typeof fn === "function" ? fn : null;
}

function randInt(maxExclusive) {
  if (typeof customRng === "function") return customRng(maxExclusive);
  return crypto.randomInt(maxExclusive);
}

function createShuffledDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ rank, suit });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

// ---- 5-to-7 Card Texas Hold'em Hand Evaluator ----

function scoreTuple(category, tiebreakers) {
  // Base-15 packing: fits comfortably inside Number.MAX_SAFE_INTEGER (15^6 < 1.2e7)
  let s = category;
  for (let i = 0; i < 5; i++) {
    s = s * 15 + (tiebreakers[i] || 0);
  }
  return s;
}

function evaluateFiveCardHand(cards) {
  const vals = cards.map((c) => RANK_VALUE[c.rank]).sort((a, b) => b - a);
  const suits = cards.map((c) => c.suit);
  const isFlush = suits.every((s) => s === suits[0]);

  // Check straight (including A-2-3-4-5 wheel)
  const uniqueVals = [...new Set(vals)];
  let isStraight = false;
  let straightHigh = 0;
  if (uniqueVals.length === 5) {
    if (uniqueVals[0] - uniqueVals[4] === 4) {
      isStraight = true;
      straightHigh = uniqueVals[0];
    } else if (
      uniqueVals[0] === 14 &&
      uniqueVals[1] === 5 &&
      uniqueVals[2] === 4 &&
      uniqueVals[3] === 3 &&
      uniqueVals[4] === 2
    ) {
      isStraight = true;
      straightHigh = 5;
    }
  }

  // Group counts
  const counts = new Map();
  for (const v of vals) counts.set(v, (counts.get(v) || 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));

  let category = 0;
  let tiebreakers = vals;

  if (isStraight && isFlush) {
    category = straightHigh === 14 ? 9 : 8;
    tiebreakers = [straightHigh];
  } else if (groups[0][1] === 4) {
    category = 7;
    tiebreakers = [groups[0][0], groups[1][0]];
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    tiebreakers = [groups[0][0], groups[1][0]];
  } else if (isFlush) {
    category = 5;
    tiebreakers = vals;
  } else if (isStraight) {
    category = 4;
    tiebreakers = [straightHigh];
  } else if (groups[0][1] === 3) {
    category = 3;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = 2;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
  } else if (groups[0][1] === 2) {
    category = 1;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0], groups[3][0]];
  } else {
    category = 0;
    tiebreakers = vals;
  }

  return {
    category,
    name: HAND_NAMES[category],
    tiebreakers,
    score: scoreTuple(category, tiebreakers),
    bestFive: cards,
  };
}

function evaluateHoldemHand(cards) {
  if (!Array.isArray(cards) || cards.length < 5) {
    throw new Error("evaluateHoldemHand requires at least 5 cards");
  }
  if (cards.length === 5) return evaluateFiveCardHand(cards);

  let best = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const ev = evaluateFiveCardHand([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || ev.score > best.score) best = ev;
          }
        }
      }
    }
  }
  return best;
}

function compareEvaluatedHands(a, b) {
  return a.score - b.score;
}

// ---- Three Card Poker Evaluator & Engine ----

function evaluateThreeCardHand(cards) {
  if (!Array.isArray(cards) || cards.length !== 3) {
    throw new Error("evaluateThreeCardHand requires exactly 3 cards");
  }
  const vals = cards.map((c) => RANK_VALUE[c.rank]).sort((a, b) => b - a);
  const isFlush = cards[0].suit === cards[1].suit && cards[1].suit === cards[2].suit;

  const isTrips = vals[0] === vals[1] && vals[1] === vals[2];
  let isStraight = false;
  let straightHigh = 0;
  if (vals[0] - vals[1] === 1 && vals[1] - vals[2] === 1) {
    isStraight = true;
    straightHigh = vals[0];
  } else if (vals[0] === 14 && vals[1] === 3 && vals[2] === 2) {
    isStraight = true;
    straightHigh = 3; // A-2-3 wheel in Three Card Poker
  }

  let category = 0;
  let tiebreakers = vals;
  if (isStraight && isFlush) {
    category = 5;
    tiebreakers = [straightHigh];
  } else if (isTrips) {
    category = 4;
    tiebreakers = [vals[0]];
  } else if (isStraight) {
    category = 3;
    tiebreakers = [straightHigh];
  } else if (isFlush) {
    category = 2;
    tiebreakers = vals;
  } else if (vals[0] === vals[1] || vals[1] === vals[2]) {
    category = 1;
    const pairVal = vals[1];
    const kicker = vals[0] === pairVal ? vals[2] : vals[0];
    tiebreakers = [pairVal, kicker];
  } else {
    category = 0;
    tiebreakers = vals;
  }

  const qualifies = category >= 1 || vals[0] >= 12; // Queen-high or better

  return {
    category,
    name: TCP_HAND_NAMES[category],
    tiebreakers,
    score: scoreTuple(category, tiebreakers),
    qualifies,
  };
}

const tcpSessions = new Map(); // playerKey -> session

function serializeTcpSession(session) {
  if (!session) {
    return {
      phase: "idle",
      ante: 0,
      pairPlus: 0,
      playBet: 0,
      playerHand: [],
      dealerHand: [],
      playerEval: null,
      dealerEval: null,
      outcome: null,
      totalPayout: 0,
      antePayout: 0,
      playPayout: 0,
      anteBonusPayout: 0,
      pairPlusPayout: 0,
      winningSide: null,
      winningCards: [],
      message: "Place Ante (500K – 1B GP) and optional Pair Plus, then click Deal.",
    };
  }
  const hideDealer = session.phase === "decision";
  let winningSide = null;
  let winningCards = [];
  if (!hideDealer && session.phase === "settled") {
    if (session.outcome === "win" || session.outcome === "dealer_no_qualify") {
      winningSide = "player";
      winningCards = (session.playerHand || []).map((c) => ({ rank: c.rank, suit: c.suit }));
    } else if (session.outcome === "lose") {
      winningSide = "dealer";
      winningCards = (session.dealerHand || []).map((c) => ({ rank: c.rank, suit: c.suit }));
    } else if (session.outcome === "push") {
      winningSide = "push";
    } else if (session.outcome === "fold") {
      winningSide = "dealer";
    }
  }
  return {
    phase: session.phase,
    ante: session.ante,
    pairPlus: session.pairPlus,
    playBet: session.playBet,
    playerHand: session.playerHand,
    dealerHand: hideDealer ? [{ rank: "?", suit: "?" }, { rank: "?", suit: "?" }, { rank: "?", suit: "?" }] : session.dealerHand,
    playerEval: session.playerEval ? { category: session.playerEval.category, name: session.playerEval.name, qualifies: session.playerEval.qualifies } : null,
    dealerEval: (!hideDealer && session.dealerEval) ? { category: session.dealerEval.category, name: session.dealerEval.name, qualifies: session.dealerEval.qualifies } : null,
    outcome: session.outcome,
    totalPayout: session.totalPayout,
    antePayout: session.antePayout,
    playPayout: session.playPayout,
    anteBonusPayout: session.anteBonusPayout,
    pairPlusPayout: session.pairPlusPayout,
    winningSide,
    winningCards,
    message: session.message,
  };
}

function tcpDeal(player, rawAnte, rawPairPlus = 0, injectedDeck = null) {
  const key = Currency.playerKey(player);
  const existing = tcpSessions.get(key);
  if (existing && existing.phase === "decision") {
    return { ok: false, error: "Finish your current Three Card Poker hand (Play or Fold) first." };
  }

  const anteCheck = Currency.validateBet(rawAnte);
  if (!anteCheck.ok) return anteCheck;

  let pairPlus = 0;
  if (rawPairPlus !== null && rawPairPlus !== undefined && Number(rawPairPlus) !== 0) {
    const ppCheck = Currency.validateBet(rawPairPlus);
    if (!ppCheck.ok) return { ok: false, error: "Pair Plus: " + ppCheck.error };
    pairPlus = ppCheck.bet;
  }

  const totalCost = anteCheck.bet + pairPlus;
  const limit = Stats.checkCanWager(player, totalCost);
  if (!limit.ok) return limit;
  const spend = Currency.deductBet(player, totalCost);
  if (!spend.ok) return spend;

  const deck = Array.isArray(injectedDeck) ? [...injectedDeck] : createShuffledDeck();
  const playerHand = [deck.pop(), deck.pop(), deck.pop()];
  const dealerHand = [deck.pop(), deck.pop(), deck.pop()];
  const playerEval = evaluateThreeCardHand(playerHand);
  const dealerEval = evaluateThreeCardHand(dealerHand);

  const session = {
    phase: "decision",
    ante: anteCheck.bet,
    pairPlus,
    playBet: 0,
    playerHand,
    dealerHand,
    playerEval,
    dealerEval,
    outcome: null,
    totalPayout: 0,
    antePayout: 0,
    playPayout: 0,
    anteBonusPayout: 0,
    pairPlusPayout: 0,
    message: `You hold ${playerEval.name}. Play (${Currency.fmtGp(anteCheck.bet)} GP) or Fold?`,
  };
  tcpSessions.set(key, session);
  return { ok: true, state: serializeTcpSession(session) };
}

function tcpPlay(player) {
  const key = Currency.playerKey(player);
  const s = tcpSessions.get(key);
  if (!s || s.phase !== "decision") {
    return { ok: false, error: "No active Three Card Poker hand." };
  }

  // Play policy: if the player paused or the Play bet would pass their daily loss limit,
  // refuse Play and leave the hand in "decision" so they can Fold. Never auto-fold them.
  const playLimit = Stats.checkCanWager(player, s.ante);
  if (!playLimit.ok) {
    return { ok: false, error: playLimit.error + " You can still Fold this hand." };
  }
  const spend = Currency.deductBet(player, s.ante);
  if (!spend.ok) return spend;
  s.playBet = s.ante;

  let antePayout = 0;
  let playPayout = 0;
  let anteBonusPayout = 0;
  let pairPlusPayout = 0;
  let outcome = "lose";
  const parts = [];

  // 1. Ante & Play vs Dealer
  if (!s.dealerEval.qualifies) {
    antePayout = s.ante * 2; // Ante pays 1:1
    playPayout = s.playBet;  // Play pushes
    outcome = "dealer_no_qualify";
    parts.push(`Dealer does not qualify (${s.dealerEval.name}) — Ante pays 1:1, Play pushes.`);
  } else {
    const cmp = compareEvaluatedHands(s.playerEval, s.dealerEval);
    if (cmp > 0) {
      antePayout = s.ante * 2;
      playPayout = s.playBet * 2;
      outcome = "win";
      parts.push(`You win! ${s.playerEval.name} beats Dealer's ${s.dealerEval.name}.`);
    } else if (cmp === 0) {
      antePayout = s.ante;
      playPayout = s.playBet;
      outcome = "push";
      parts.push(`Push (${s.playerEval.name}). Ante & Play returned.`);
    } else {
      outcome = "lose";
      parts.push(`Dealer wins with ${s.dealerEval.name} vs your ${s.playerEval.name}.`);
    }
  }

  // 2. Ante Bonus (always paid on Play regardless of dealer)
  const abMult = TCP_ANTE_BONUS_MULT[s.playerEval.category] || 0;
  if (abMult > 0) {
    anteBonusPayout = s.ante * abMult;
    parts.push(`Ante Bonus (${abMult}:1): +${Currency.fmtGp(anteBonusPayout)} GP!`);
  }

  // 3. Pair Plus
  if (s.pairPlus > 0) {
    const ppMult = TCP_PAIR_PLUS_MULT[s.playerEval.category] || 0;
    if (ppMult > 0) {
      pairPlusPayout = s.pairPlus * (ppMult + 1);
      parts.push(`Pair Plus (${ppMult}:1): ${Currency.fmtGp(pairPlusPayout)} GP!`);
    }
  }

  const totalPayout = antePayout + playPayout + anteBonusPayout + pairPlusPayout;
  if (totalPayout > 0) {
    Currency.payoutGpSafe(player, totalPayout);
  }

  s.phase = "settled";
  s.outcome = outcome;
  s.antePayout = antePayout;
  s.playPayout = playPayout;
  s.anteBonusPayout = anteBonusPayout;
  s.pairPlusPayout = pairPlusPayout;
  s.totalPayout = totalPayout;
  s.message = parts.join(" ") + (totalPayout > 0 ? ` Total paid: ${Currency.fmtGp(totalPayout)} GP.` : "");
  recordTcpSettlement(player, s);

  return { ok: true, state: serializeTcpSession(s) };
}

function tcpFold(player) {
  const key = Currency.playerKey(player);
  const s = tcpSessions.get(key);
  if (!s || s.phase !== "decision") {
    return { ok: false, error: "No active Three Card Poker hand." };
  }
  s.phase = "settled";
  s.outcome = "fold";
  s.totalPayout = 0;
  s.message = `Folded. Forfeited ${Currency.fmtGp(s.ante + s.pairPlus)} GP.`;
  recordTcpSettlement(player, s);
  return { ok: true, state: serializeTcpSession(s) };
}

function tcpLogout(player) {
  const key = Currency.playerKey(player);
  const s = tcpSessions.get(key);
  if (s && s.phase === "decision") {
    s.phase = "settled";
    s.outcome = "fold";
    s.totalPayout = 0;
    recordTcpSettlement(player, s);
  }
  tcpSessions.delete(key);
}

function recordTcpSettlement(player, s) {
  if (!s || s.phase !== "settled" || s.statsRecorded) return;
  s.statsRecorded = true;
  const wager = (Number(s.ante) || 0) + (Number(s.pairPlus) || 0) + (Number(s.playBet) || 0);
  const payout = Number(s.totalPayout) || 0;
  Stats.recordRound(player, {
    game: "threecard",
    wager,
    payout,
    summary: s.message || "",
  });
  emitSettlement({ game: "threecard", player, wager, payout, summary: s.message || "" });
}

// ---- Side Pot Calculator ----

/**
 * Computes main + side pots from seat total contributions.
 * participants: [{ seatIndex, contributed, folded }]
 * Returns [{ amount, eligibleSeats: number[] }]
 */
function computeSidePots(participants) {
  const positive = participants.filter((p) => p.contributed > 0);
  if (positive.length === 0) return [];
  const levels = [...new Set(positive.map((p) => p.contributed))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const level of levels) {
    const delta = level - prev;
    if (delta <= 0) continue;
    let potAmt = 0;
    const eligible = [];
    for (const p of positive) {
      if (p.contributed >= level) {
        potAmt += delta;
        if (!p.folded) eligible.push(p.seatIndex);
      }
    }
    if (potAmt > 0) {
      if (pots.length > 0 && sameSet(pots[pots.length - 1].eligibleSeats, eligible)) {
        pots[pots.length - 1].amount += potAmt;
      } else {
        pots.push({ amount: potAmt, eligibleSeats: eligible });
      }
    }
    prev = level;
  }
  return pots;
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---- Multiplayer Texas Hold'em PvP Table ----

function displayName(player) {
  return String(player?.getUsername?.() ?? player?.getName?.() ?? "Player");
}

function newHoldemTable() {
  return {
    phase: "waiting", // "waiting" | "preflop" | "flop" | "turn" | "river" | "showdown"
    handNumber: 0,
    seats: Array(HOLDEM_SEATS).fill(null),
    viewers: new Map(), // playerKey -> { player, key, name }
    dealerSeat: -1,
    sbSeat: -1,
    bbSeat: -1,
    activeSeat: -1,
    community: [],
    deck: [],
    pot: 0,
    lastPotWon: 0,
    currentBet: 0,
    minRaise: BIG_BLIND,
    message: "Take a seat and buy in (500K – 1B GP). 2+ players to start Hold'em!",
    winners: [],
    departed: [],
    statsRecordedHand: 0,
    turnTimer: null,
    turnEndsAt: 0,
  };
}

let holdemTable = null;
let holdemInjectedDeck = null;
let holdemBroadcastHook = null;

function getHoldemTable() {
  if (!holdemTable) holdemTable = newHoldemTable();
  return holdemTable;
}

function clearHoldemTimer(t) {
  if (t.turnTimer) {
    clearTimeout(t.turnTimer);
    t.turnTimer = null;
  }
  t.turnEndsAt = 0;
}

function setHoldemBroadcastHook(fn) {
  holdemBroadcastHook = typeof fn === "function" ? fn : null;
}

function setHoldemInjectedDeck(deck) {
  holdemInjectedDeck = Array.isArray(deck) ? [...deck] : null;
}

function holdemSeatIndex(t, key) {
  return t.seats.findIndex((s) => s && s.key === key);
}

function holdemAddViewer(player) {
  const t = getHoldemTable();
  const key = Currency.playerKey(player);
  t.viewers.set(key, { player, key, name: displayName(player) });
  const idx = holdemSeatIndex(t, key);
  if (idx >= 0) t.seats[idx].player = player;
  return t;
}

function holdemJoin(player, rawBuyIn, rawSeat = null) {
  const t = holdemAddViewer(player);
  const key = Currency.playerKey(player);
  if (holdemSeatIndex(t, key) >= 0) {
    return { ok: false, error: "You are already seated at the Poker Table." };
  }
  const buyCheck = Currency.validateBet(rawBuyIn);
  if (!buyCheck.ok) return { ok: false, error: "Buy-in: " + buyCheck.error };
  const buyLimit = Stats.checkCanWager(player, buyCheck.bet);
  if (!buyLimit.ok) return buyLimit;

  let idx = -1;
  if (rawSeat !== null && rawSeat !== undefined && rawSeat !== "") {
    idx = Math.floor(Number(rawSeat));
    if (!Number.isInteger(idx) || idx < 0 || idx >= HOLDEM_SEATS) return { ok: false, error: "Invalid seat." };
    if (t.seats[idx]) return { ok: false, error: "That seat is taken." };
  } else {
    idx = t.seats.findIndex((s) => !s);
    if (idx < 0) return { ok: false, error: "All 6 seats are taken." };
  }

  const spend = Currency.deductBet(player, buyCheck.bet);
  if (!spend.ok) return spend;

  t.seats[idx] = {
    key,
    player,
    name: displayName(player),
    stack: buyCheck.bet,
    inHand: false,
    folded: false,
    allIn: false,
    actedThisStreet: false,
    streetBet: 0,
    totalContributed: 0,
    holeCards: [],
    lastAction: "Seated",
    leaving: false,
  };
  t.message = `${displayName(player)} joined seat ${idx + 1} with ${Currency.fmtGp(buyCheck.bet)} GP.`;
  return { ok: true, seat: idx };
}

function holdemLeave(player, { isLogout = false } = {}) {
  const t = getHoldemTable();
  const key = Currency.playerKey(player);
  const idx = holdemSeatIndex(t, key);
  if (isLogout) t.viewers.delete(key);
  if (idx < 0) return { ok: false, error: "You are not seated." };
  const s = t.seats[idx];

  const activeHand = t.phase !== "waiting" && t.phase !== "showdown";
  if (activeHand && s.inHand && s.folded) {
    // Folded but still in the hand: keep the seat (and its contribution) until settlement so
    // the hand is recorded, then vacate. Refund the uncommitted stack now.
    const refund = s.stack;
    s.stack = 0;
    s.leaving = true;
    s.lastAction = isLogout ? "Disconnected" : "Left";
    if (refund > 0) Currency.payoutGpSafe(s.player, refund);
    return { ok: true, refunded: refund };
  }
  if (activeHand && s.inHand && !s.folded) {
    // Auto-fold and refund remaining uncommitted stack immediately
    const refund = s.stack;
    s.stack = 0;
    s.folded = true;
    s.actedThisStreet = true;
    s.leaving = true;
    s.lastAction = isLogout ? "Disconnected (Fold)" : "Left (Fold)";
    if (refund > 0) Currency.payoutGpSafe(s.player, refund);

    if (t.activeSeat === idx) {
      advanceHoldemTurn(t);
    } else {
      checkSingleSurvivor(t);
    }
    return { ok: true, refunded: refund };
  }

  // Not active in hand (or already folded): refund remaining stack and vacate seat immediately
  const refund = s.stack;
  s.stack = 0;
  t.seats[idx] = null;
  if (refund > 0) Currency.payoutGpSafe(s.player, refund);
  t.message = `${s.name} left seat ${idx + 1}${refund > 0 ? ` (${Currency.fmtGp(refund)} GP cashed out)` : ""}.`;
  return { ok: true, refunded: refund };
}

function nextOccupiedSeat(t, fromIdx, predicate = () => true) {
  for (let step = 1; step <= HOLDEM_SEATS; step++) {
    const i = (fromIdx + step + HOLDEM_SEATS) % HOLDEM_SEATS;
    if (t.seats[i] && predicate(t.seats[i], i)) return i;
  }
  return -1;
}

function postBlind(t, seatIdx, amount, label) {
  const s = t.seats[seatIdx];
  const posted = Math.min(s.stack, amount);
  s.stack -= posted;
  s.streetBet += posted;
  s.totalContributed += posted;
  t.pot += posted;
  if (s.stack === 0) s.allIn = true;
  s.lastAction = `${label} ${Currency.fmtGp(posted)}`;
  return posted;
}

function holdemStartHand(injectedDeck = null) {
  const t = getHoldemTable();
  if (t.phase !== "waiting" && t.phase !== "showdown") {
    return { ok: false, error: "A hand is already in progress." };
  }

  // Evict any leaving/busted seats first
  for (let i = 0; i < HOLDEM_SEATS; i++) {
    const s = t.seats[i];
    if (!s) continue;
    if (s.leaving || s.stack <= 0) {
      if (s.stack > 0) Currency.payoutGpSafe(s.player, s.stack);
      t.seats[i] = null;
    }
  }

  // Seated players who paused or are at/over their daily loss limit sit out the next hand.
  // They stay seated and can cash out; they are not dealt in and post no blinds.
  for (const s of t.seats) {
    if (!s || s.leaving) continue;
    const gate = Stats.checkCanWager(s.player, BIG_BLIND);
    s.sitOut = !gate.ok;
    if (s.sitOut) {
      s.inHand = false;
      s.lastAction = "Sitting out (paused or daily loss limit)";
    }
  }

  const eligible = t.seats
    .map((s, i) => (s && !s.sitOut && s.stack >= SMALL_BLIND ? i : -1))
    .filter((i) => i >= 0);

  if (eligible.length < 2) {
    t.phase = "waiting";
    return { ok: false, error: "At least 2 seated players with chips are required to deal Hold'em." };
  }

  t.handNumber++;
  t.departed = [];
  t.winners = [];
  t.community = [];
  t.pot = 0;
  t.lastPotWon = 0;
  t.currentBet = 0;
  t.minRaise = BIG_BLIND;
  const deck = Array.isArray(injectedDeck)
    ? [...injectedDeck]
    : (Array.isArray(holdemInjectedDeck) ? [...holdemInjectedDeck] : createShuffledDeck());
  holdemInjectedDeck = null;
  t.deck = deck;

  for (const s of t.seats) {
    if (!s) continue;
    s.inHand = !s.sitOut && s.stack >= SMALL_BLIND;
    s.folded = !s.inHand;
    s.allIn = false;
    s.actedThisStreet = false;
    s.streetBet = 0;
    s.totalContributed = 0;
    s.holeCards = [];
    s.lastAction = s.sitOut ? "Sitting out (paused or daily loss limit)" : "";
  }

  // Rotate dealer button among players actually dealt in
  t.dealerSeat = nextOccupiedSeat(t, t.dealerSeat, (s) => s.inHand);

  // Deal 2 hole cards to each active seat
  for (let r = 0; r < 2; r++) {
    for (const i of eligible) {
      t.seats[i].holeCards.push(t.deck.pop());
    }
  }

  // Post blinds (heads-up: dealer is SB, other is BB)
  if (eligible.length === 2) {
    t.sbSeat = t.dealerSeat;
    t.bbSeat = nextOccupiedSeat(t, t.sbSeat, (s) => s.inHand);
  } else {
    t.sbSeat = nextOccupiedSeat(t, t.dealerSeat, (s) => s.inHand);
    t.bbSeat = nextOccupiedSeat(t, t.sbSeat, (s) => s.inHand);
  }

  const sbPosted = postBlind(t, t.sbSeat, SMALL_BLIND, "SB");
  const bbPosted = postBlind(t, t.bbSeat, BIG_BLIND, "BB");
  t.currentBet = Math.max(sbPosted, bbPosted);
  t.phase = "preflop";

  // First to act preflop is left of BB (in heads-up, that's SB/dealer)
  const firstToAct = nextOccupiedSeat(t, t.bbSeat, (s) => s.inHand && !s.folded && !s.allIn);
  if (firstToAct < 0 || countCanAct(t) <= 1 && allMatchedBet(t)) {
    runOutToShowdown(t);
    return { ok: true };
  }

  t.activeSeat = firstToAct;
  t.message = `Hand #${t.handNumber} dealt. ${t.seats[firstToAct].name}'s turn.`;
  armHoldemTimer(t, firstToAct);
  return { ok: true };
}

function countInHandNotFolded(t) {
  return t.seats.filter((s) => s && s.inHand && !s.folded).length;
}

function countCanAct(t) {
  return t.seats.filter((s) => s && s.inHand && !s.folded && !s.allIn).length;
}

function allMatchedBet(t) {
  return t.seats.every((s) => !s || !s.inHand || s.folded || s.allIn || (s.actedThisStreet && s.streetBet === t.currentBet));
}


function recordHoldemSettlement(t, wonBySeat) {
  if (!t || t.statsRecordedHand === t.handNumber) return;
  t.statsRecordedHand = t.handNumber;
  const rows = [];
  for (let i = 0; i < HOLDEM_SEATS; i++) {
    const s = t.seats[i];
    if (!s || !s.inHand) continue;
    rows.push({
      player: s.player,
      name: s.name,
      wager: Number(s.totalContributed) || 0,
      payout: Number(wonBySeat.get(i)) || 0,
    });
  }
  for (const d of t.departed || []) {
    rows.push({ player: d.player, name: d.name, wager: Number(d.totalContributed) || 0, payout: 0 });
  }
  for (const r of rows) {
    const who = r.player || { getUsername: () => r.name };
    Stats.recordRound(who, {
      game: "holdem_pvp",
      wager: r.wager,
      payout: r.payout,
      summary: `Hold'em hand #${t.handNumber}: contributed ${Currency.fmtGp(r.wager)} GP, returned ${Currency.fmtGp(r.payout)} GP`,
      isPvp: true,
    });
    emitSettlement({ game: "holdem", player: r.player, name: r.name, wager: r.wager, payout: r.payout, handName: "" });
  }
}

function checkSingleSurvivor(t) {
  const alive = t.seats.map((s, i) => (s && s.inHand && !s.folded ? i : -1)).filter((i) => i >= 0);
  if (alive.length === 1) {
    clearHoldemTimer(t);
    const winIdx = alive[0];
    const winner = t.seats[winIdx];
    const won = t.pot;
    winner.stack += won;
    t.lastPotWon = won;
    t.pot = 0;
    t.activeSeat = -1;
    t.phase = "showdown";
    t.winners = [{ seat: winIdx, name: winner.name, amount: won, handName: "Opponents folded", winningCards: [] }];
    t.message = `${winner.name} wins ${Currency.fmtGp(won)} GP (everyone else folded).`;
    recordHoldemSettlement(t, new Map([[winIdx, won]]));
    cleanupLeavingSeats(t);
    return true;
  }
  return false;
}

function cleanupLeavingSeats(t) {
  for (let i = 0; i < HOLDEM_SEATS; i++) {
    const s = t.seats[i];
    if (s && s.leaving) {
      if (s.stack > 0) Currency.payoutGpSafe(s.player, s.stack);
      t.seats[i] = null;
    }
  }
}

function runOutToShowdown(t) {
  clearHoldemTimer(t);
  while (t.community.length < 5) {
    t.community.push(t.deck.pop());
  }
  resolveShowdown(t);
}

function advanceStreet(t) {
  clearHoldemTimer(t);
  for (const s of t.seats) {
    if (!s) continue;
    s.streetBet = 0;
    s.actedThisStreet = false;
  }
  t.currentBet = 0;
  t.minRaise = BIG_BLIND;

  if (t.phase === "preflop") {
    t.phase = "flop";
    t.community.push(t.deck.pop(), t.deck.pop(), t.deck.pop());
  } else if (t.phase === "flop") {
    t.phase = "turn";
    t.community.push(t.deck.pop());
  } else if (t.phase === "turn") {
    t.phase = "river";
    t.community.push(t.deck.pop());
  } else {
    resolveShowdown(t);
    return;
  }

  if (countCanAct(t) <= 1) {
    runOutToShowdown(t);
    return;
  }

  const first = nextOccupiedSeat(t, t.dealerSeat, (s) => s.inHand && !s.folded && !s.allIn);
  if (first < 0) {
    runOutToShowdown(t);
    return;
  }
  t.activeSeat = first;
  t.message = `${t.phase.toUpperCase()} dealt. ${t.seats[first].name}'s turn.`;
  armHoldemTimer(t, first);
}

function resolveShowdown(t) {
  clearHoldemTimer(t);
  t.activeSeat = -1;
  t.phase = "showdown";

  const participants = [];
  const evals = new Map();
  for (let i = 0; i < HOLDEM_SEATS; i++) {
    const s = t.seats[i];
    if (!s || !s.inHand) continue;
    participants.push({ seatIndex: i, contributed: s.totalContributed, folded: s.folded });
    if (!s.folded) {
      evals.set(i, evaluateHoldemHand([...s.holeCards, ...t.community]));
    }
  }

  const pots = computeSidePots(participants);
  const wonBySeat = new Map();

  for (const pot of pots) {
    // Empty eligible list is handled below: dead chips go to the best live hand.
    let bestScore = -1;
    let potWinners = [];
    for (const seatIdx of pot.eligibleSeats) {
      const ev = evals.get(seatIdx);
      if (!ev) continue;
      if (ev.score > bestScore) {
        bestScore = ev.score;
        potWinners = [seatIdx];
      } else if (ev.score === bestScore) {
        potWinners.push(seatIdx);
      }
    }
    if (potWinners.length === 0) {
      // Dead side pot: every player who reached this level folded. Give it to the best hand still in.
      let best = -1;
      for (const [seatIdx, ev] of evals.entries()) {
        if (ev.score > best) { best = ev.score; potWinners = [seatIdx]; }
        else if (ev.score === best) potWinners.push(seatIdx);
      }
      if (potWinners.length === 0) continue;
    }

    // Order winners clockwise from left of dealer for odd-chip distribution
    potWinners.sort((a, b) => {
      const da = (a - t.dealerSeat - 1 + HOLDEM_SEATS) % HOLDEM_SEATS;
      const db = (b - t.dealerSeat - 1 + HOLDEM_SEATS) % HOLDEM_SEATS;
      return da - db;
    });

    const share = Math.floor(pot.amount / potWinners.length);
    let rem = pot.amount - share * potWinners.length;
    for (const wIdx of potWinners) {
      const add = share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
      wonBySeat.set(wIdx, (wonBySeat.get(wIdx) || 0) + add);
    }
  }

  const winners = [];
  let totalAwarded = 0;
  for (const [seatIdx, amount] of wonBySeat.entries()) {
    const s = t.seats[seatIdx];
    if (s) {
      s.stack += amount;
      totalAwarded += amount;
      const ev = evals.get(seatIdx);
      const winningCards = ev && Array.isArray(ev.bestFive)
        ? ev.bestFive.map((c) => ({ rank: c.rank, suit: c.suit }))
        : [];
      winners.push({ seat: seatIdx, name: s.name, amount, handName: ev ? ev.name : "", winningCards });
    }
  }
  t.lastPotWon = totalAwarded;
  t.pot = 0;
  t.winners = winners;
  t.message = winners.length > 0
    ? winners.map((w) => `${w.name} wins ${Currency.fmtGp(w.amount)} GP (${w.handName})`).join(" · ")
    : "Hand complete.";
  recordHoldemSettlement(t, wonBySeat);
  cleanupLeavingSeats(t);
}

function advanceHoldemTurn(t) {
  if (checkSingleSurvivor(t)) return;
  if (allMatchedBet(t)) {
    advanceStreet(t);
    return;
  }
  const next = nextOccupiedSeat(t, t.activeSeat, (s) => s.inHand && !s.folded && !s.allIn);
  if (next < 0) {
    runOutToShowdown(t);
    return;
  }
  t.activeSeat = next;
  t.message = `${t.seats[next].name}'s turn.`;
  armHoldemTimer(t, next);
}

function armHoldemTimer(t, seatIdx) {
  clearHoldemTimer(t);
  t.turnEndsAt = Date.now() + HOLDEM_TURN_TIMEOUT_MS;
  const handNo = t.handNumber;
  t.turnTimer = setTimeout(() => {
    t.turnTimer = null;
    if (t.handNumber !== handNo || t.activeSeat !== seatIdx) return;
    const s = t.seats[seatIdx];
    if (!s) return;
    const toCall = Math.max(0, t.currentBet - s.streetBet);
    if (toCall === 0) {
      s.actedThisStreet = true;
      s.lastAction = "Auto-Check";
    } else {
      s.folded = true;
      s.actedThisStreet = true;
      s.lastAction = "Auto-Fold";
    }
    advanceHoldemTurn(t);
    if (holdemBroadcastHook) holdemBroadcastHook();
  }, HOLDEM_TURN_TIMEOUT_MS);
  if (typeof t.turnTimer.unref === "function") t.turnTimer.unref();
}

/**
 * Val: every Hold'em bet/raise must put in 500K..1B GP on that action.
 * "Amount" = chips put in by this action (for a raise, raise-to minus what you already have in
 * this street). Exception: an all-in for less than 500K is allowed only when the player's whole
 * remaining stack is under 500K. Calls are exempt from the minimum (they only match a bet).
 */
function checkHoldemBetSize(amount, stackBefore, { isCall = false } = {}) {
  if (amount > Currency.MAX_BET) {
    return { ok: false, error: "Maximum bet is " + Currency.MAX_BET.toLocaleString("en-US") + " GP (1B) per bet or raise." };
  }
  if (!isCall && amount < Currency.MIN_BET && !(amount === stackBefore && stackBefore < Currency.MIN_BET)) {
    return { ok: false, error: "Minimum bet or raise is " + Currency.MIN_BET.toLocaleString("en-US") + " GP (500K), unless you are all-in with less than 500K left." };
  }
  return { ok: true };
}

function holdemAction(player, action, rawAmount = 0) {
  const t = getHoldemTable();
  if (t.phase === "waiting" || t.phase === "showdown") {
    return { ok: false, error: "No active Hold'em hand." };
  }
  const key = Currency.playerKey(player);
  const idx = holdemSeatIndex(t, key);
  if (idx < 0 || t.activeSeat !== idx) {
    return { ok: false, error: "It is not your turn." };
  }
  const s = t.seats[idx];
  const toCall = Math.max(0, t.currentBet - s.streetBet);

  if (action === "fold") {
    s.folded = true;
    s.actedThisStreet = true;
    s.lastAction = "Fold";
    advanceHoldemTurn(t);
    return { ok: true };
  }

  if (action === "check") {
    if (toCall > 0) return { ok: false, error: `Cannot check — ${Currency.fmtGp(toCall)} GP to call.` };
    s.actedThisStreet = true;
    s.lastAction = "Check";
    advanceHoldemTurn(t);
    return { ok: true };
  }

  if (action === "call") {
    const pay = Math.min(s.stack, toCall);
    const callLimit = checkHoldemBetSize(pay, s.stack, { isCall: true });
    if (!callLimit.ok) return callLimit;
    s.stack -= pay;
    s.streetBet += pay;
    s.totalContributed += pay;
    t.pot += pay;
    if (s.stack === 0) s.allIn = true;
    s.actedThisStreet = true;
    s.lastAction = pay === 0 ? "Check" : (s.allIn ? `All-In (${Currency.fmtGp(pay)})` : `Call ${Currency.fmtGp(pay)}`);
    advanceHoldemTurn(t);
    return { ok: true };
  }

  if (action === "allin") {
    const pay = s.stack;
    if (pay <= 0) return { ok: false, error: "No chips left." };
    // An all-in that merely calls (does not raise) is treated like a call.
    const allInLimit = checkHoldemBetSize(pay, s.stack, { isCall: s.streetBet + pay <= t.currentBet });
    if (!allInLimit.ok) return allInLimit;
    s.stack = 0;
    s.streetBet += pay;
    s.totalContributed += pay;
    t.pot += pay;
    s.allIn = true;
    s.actedThisStreet = true;
    if (s.streetBet > t.currentBet) {
      const raiseDelta = s.streetBet - t.currentBet;
      if (raiseDelta >= t.minRaise) t.minRaise = raiseDelta;
      t.currentBet = s.streetBet;
      // Re-open action for other active seats
      for (const other of t.seats) {
        if (other && other !== s && other.inHand && !other.folded && !other.allIn) {
          other.actedThisStreet = false;
        }
      }
    }
    s.lastAction = `All-In (${Currency.fmtGp(pay)})`;
    advanceHoldemTurn(t);
    return { ok: true };
  }

  if (action === "raise") {
    const raiseTo = Math.floor(Number(rawAmount));
    if (!Number.isSafeInteger(raiseTo) || raiseTo <= t.currentBet) {
      return { ok: false, error: `Raise must be above current bet (${Currency.fmtGp(t.currentBet)} GP).` };
    }
    const needed = raiseTo - s.streetBet;
    if (needed > s.stack) {
      return { ok: false, error: `Not enough chips in your stack (${Currency.fmtGp(s.stack)} GP).` };
    }
    const raiseDelta = raiseTo - t.currentBet;
    const isAllIn = needed === s.stack;
    const raiseLimit = checkHoldemBetSize(needed, s.stack);
    if (!raiseLimit.ok) return raiseLimit;
    if (!isAllIn && raiseDelta < t.minRaise) {
      return { ok: false, error: `Minimum raise is ${Currency.fmtGp(t.currentBet + t.minRaise)} GP.` };
    }
    s.stack -= needed;
    s.streetBet = raiseTo;
    s.totalContributed += needed;
    t.pot += needed;
    if (isAllIn) s.allIn = true;
    if (raiseDelta >= t.minRaise) t.minRaise = raiseDelta;
    t.currentBet = raiseTo;
    s.actedThisStreet = true;
    for (const other of t.seats) {
      if (other && other !== s && other.inHand && !other.folded && !other.allIn) {
        other.actedThisStreet = false;
      }
    }
    s.lastAction = isAllIn ? `All-In (${Currency.fmtGp(raiseTo)})` : `Raise to ${Currency.fmtGp(raiseTo)}`;
    advanceHoldemTurn(t);
    return { ok: true };
  }

  return { ok: false, error: "Unknown Hold'em action." };
}

function serializeHoldemFor(player) {
  const t = getHoldemTable();
  const key = Currency.playerKey(player);
  const myIdx = holdemSeatIndex(t, key);
  const me = myIdx >= 0 ? t.seats[myIdx] : null;
  const activeHand = t.phase !== "waiting" && t.phase !== "showdown";
  const myTurn = activeHand && myIdx >= 0 && t.activeSeat === myIdx;
  const toCall = me && activeHand ? Math.max(0, t.currentBet - me.streetBet) : 0;
  const revealAll = t.phase === "showdown";

  const seats = t.seats.map((s, i) => {
    if (!s) return { index: i, occupied: false };
    const showCards = s.key === key || (revealAll && s.inHand && !s.folded);
    return {
      index: i,
      occupied: true,
      name: s.name,
      isYou: s.key === key,
      stack: s.stack,
      inHand: s.inHand,
      folded: s.folded,
      allIn: s.allIn,
      streetBet: s.streetBet,
      lastAction: s.lastAction,
      isDealer: t.dealerSeat === i,
      isSb: t.sbSeat === i,
      isBb: t.bbSeat === i,
      active: activeHand && t.activeSeat === i,
      holeCards: showCards ? s.holeCards : (s.holeCards.length ? [{ rank: "?", suit: "?" }, { rank: "?", suit: "?" }] : []),
    };
  });

  const seatedCount = t.seats.filter(Boolean).length;
  const readyCount = t.seats.filter((s) => s && s.stack >= SMALL_BLIND).length;

  return {
    phase: t.phase,
    handNumber: t.handNumber,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    pot: t.pot,
    lastPotWon: t.lastPotWon || 0,
    currentBet: t.currentBet,
    minRaiseTo: t.currentBet + t.minRaise,
    community: t.community,
    seats,
    winners: t.winners,
    message: t.message,
    turnEndsAt: t.turnEndsAt,
    turnMsLeft: t.turnEndsAt ? Math.max(0, t.turnEndsAt - Date.now()) : 0,
    you: {
      seated: myIdx >= 0,
      seat: myIdx,
      stack: me ? me.stack : 0,
      myTurn,
      toCall,
      canJoin: myIdx < 0 && seatedCount < HOLDEM_SEATS,
      canLeave: myIdx >= 0,
      canDeal: myIdx >= 0 && !activeHand && readyCount >= 2,
      canCheck: myTurn && toCall === 0,
      canCall: myTurn && toCall > 0,
      canRaise: myTurn && me && me.stack > toCall,
    },
  };
}

function refundAllHoldemEscrow() {
  const t = getHoldemTable();
  clearHoldemTimer(t);
  let refundedTotal = 0;
  for (let i = 0; i < HOLDEM_SEATS; i++) {
    const s = t.seats[i];
    if (!s) continue;
    const ret = s.stack + (t.phase !== "waiting" && t.phase !== "showdown" ? s.totalContributed : 0);
    s.stack = 0;
    s.totalContributed = 0;
    if (ret > 0) {
      Currency.payoutGpSafe(s.player, ret);
      refundedTotal += ret;
    }
    t.seats[i] = null;
  }
  t.pot = 0;
  t.phase = "waiting";
  return refundedTotal;
}

function resetAllPoker() {
  if (holdemTable) clearHoldemTimer(holdemTable);
  holdemTable = newHoldemTable();
  holdemInjectedDeck = null;
  tcpSessions.clear();
}

module.exports = {
  SUITS,
  RANKS,
  RANK_VALUE,
  HAND_NAMES,
  TCP_HAND_NAMES,
  TCP_PAIR_PLUS_MULT,
  TCP_ANTE_BONUS_MULT,
  HOLDEM_SEATS,
  SMALL_BLIND,
  BIG_BLIND,
  HOLDEM_TURN_TIMEOUT_MS,
  setRng,
  createShuffledDeck,
  evaluateFiveCardHand,
  evaluateHoldemHand,
  compareEvaluatedHands,
  evaluateThreeCardHand,
  computeSidePots,
  // Three Card Poker
  tcpDeal,
  tcpPlay,
  tcpFold,
  tcpLogout,
  serializeTcpSession,
  getTcpSession: (player) => tcpSessions.get(Currency.playerKey(player)) || null,
  // Texas Hold'em
  getHoldemTable,
  holdemAddViewer,
  holdemJoin,
  holdemLeave,
  holdemStartHand,
  holdemAction,
  serializeHoldemFor,
  setHoldemBroadcastHook,
  setHoldemInjectedDeck,
  refundAllHoldemEscrow,
  resetAllPoker,
  onSettlement,
};

// ---- Crash-recovery escrow snapshots (EscrowLedger) ----
function holdemEscrowSnapshot() {
  const rows = [];
  const t = holdemTable;
  if (!t) return rows;
  const handLive = t.phase !== "waiting" && t.phase !== "showdown";
  for (const s of t.seats) {
    if (!s) continue;
    const amount = s.stack + (handLive && s.inHand ? s.totalContributed : 0);
    if (amount > 0) rows.push({ game: "holdem", player: s.key, amount });
  }
  return rows;
}
function tcpEscrowSnapshot() {
  const rows = [];
  for (const [key, s] of tcpSessions.entries()) {
    if (!s || s.phase !== "decision") continue;
    const amount = s.ante + s.pairPlus + (s.playBet || 0);
    if (amount > 0) rows.push({ game: "threecard", player: key, amount });
  }
  return rows;
}
EscrowLedger.registerProvider("holdem", holdemEscrowSnapshot);
EscrowLedger.registerProvider("threecard", tcpEscrowSnapshot);
