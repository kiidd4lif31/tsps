"use strict";

/**
 * Val: Private per-player Texas Hold'em vs Computer (Solo Hold'em) engine.
 * - Each human player gets their own private table keyed by playerKey; never blocks or mixes with PvP.
 * - Computer opponents decide using ONLY their own 2 hole cards + public board/betting state (zero peeking).
 * - House game: recorded under game="holdem_solo" with isPvp=false.
 * - Escrow & crash recovery: ONLY the human player's chips are journaled in EscrowLedger.
 * - Daily net win cap (1B GP/day) protects the economy from GP farming while never trapping chips mid-hand.
 */

const crypto = require("crypto");
const Currency = require("./CasinoCurrency");
const EscrowLedger = require("./EscrowLedger");
const Stats = require("./CasinoStatsStore");
const Poker = require("./PokerEngine");

const SMALL_BLIND = Poker.SMALL_BLIND;
const BIG_BLIND = Poker.BIG_BLIND;
const TURN_TIMEOUT_MS = Poker.HOLDEM_TURN_TIMEOUT_MS;
const DEFAULT_BOT_DELAY_MS = 850;
const MIN_BOTS = 1;
const MAX_BOTS = 3;
const DEFAULT_BOTS = 2;
const SOLO_DAILY_WIN_CAP_GP = 1_000_000_000; // 1B GP/day net profit safety net, resets on the casino's ET day
const MC_SAMPLES_FLOP = 44;
const MC_SAMPLES_TURN = 48;
const MC_SAMPLES_RIVER = 44;

const BOT_PROFILES = Object.freeze([
  Object.freeze({
    id: "vance",
    name: "Vance (TAG)",
    style: "TAG",
    vpipTightness: 0.03,
    aggression: 1.05,
    bluffFreq: 0.12,
    callMargin: 0.015,
  }),
  Object.freeze({
    id: "kira",
    name: "Kira (LAG)",
    style: "LAG",
    vpipTightness: -0.04,
    aggression: 1.2,
    bluffFreq: 0.2,
    callMargin: 0.0,
  }),
  Object.freeze({
    id: "gideon",
    name: "Gideon (Solid)",
    style: "Solid",
    vpipTightness: 0.01,
    aggression: 0.95,
    bluffFreq: 0.09,
    callMargin: 0.02,
  }),
]);

const SUIT_INDEX = Object.freeze({ S: 0, H: 1, D: 2, C: 3 });
const FULL_DECK_52 = (() => {
  const arr = [];
  for (let s = 0; s < 4; s++) {
    for (let r = 2; r <= 14; r++) arr.push((r << 2) | s);
  }
  return Object.freeze(arr);
})();

function encodeCard(c) {
  return (Poker.RANK_VALUE[c.rank] << 2) | SUIT_INDEX[c.suit];
}

function fastEvalCards(cards, len) {
  const rankCounts = new Int32Array(15);
  const suitCounts = new Int32Array(4);
  const suitMasks = new Int32Array(4);
  let rankMask = 0;
  for (let i = 0; i < len; i++) {
    const code = cards[i];
    const r = code >> 2;
    const s = code & 3;
    rankCounts[r]++;
    suitCounts[s]++;
    const bit = 1 << r;
    rankMask |= bit;
    suitMasks[s] |= bit;
  }
  const topStraight = (mask) => {
    const m = (mask & (1 << 14)) ? (mask | (1 << 1)) : mask;
    for (let top = 14; top >= 5; top--) {
      const need = 0x1f << (top - 4);
      if ((m & need) === need) return top;
    }
    return 0;
  };
  let flushSuit = -1;
  for (let s = 0; s < 4; s++) { if (suitCounts[s] >= 5) { flushSuit = s; break; } }
  if (flushSuit >= 0) {
    const sfTop = topStraight(suitMasks[flushSuit]);
    if (sfTop > 0) return (8 << 20) | (sfTop << 16);
  }
  let quad = 0, trip1 = 0, trip2 = 0, pair1 = 0, pair2 = 0;
  for (let r = 14; r >= 2; r--) {
    const c = rankCounts[r];
    if (c === 4) quad = r;
    else if (c === 3) { if (!trip1) trip1 = r; else if (!trip2) trip2 = r; }
    else if (c === 2) { if (!pair1) pair1 = r; else if (!pair2) pair2 = r; }
  }
  if (quad) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) if (r !== quad && rankCounts[r] > 0) { kicker = r; break; }
    return (7 << 20) | (quad << 16) | (kicker << 12);
  }
  if (trip1 && (trip2 || pair1)) {
    const fhPair = trip2 > pair1 ? trip2 : pair1;
    return (6 << 20) | (trip1 << 16) | (fhPair << 12);
  }
  if (flushSuit >= 0) {
    const fm = suitMasks[flushSuit];
    let score = 5 << 20, shift = 16;
    for (let r = 14; r >= 2 && shift >= 0; r--) {
      if (fm & (1 << r)) { score |= (r << shift); shift -= 4; }
    }
    return score;
  }
  const stTop = topStraight(rankMask);
  if (stTop > 0) return (4 << 20) | (stTop << 16);
  if (trip1) {
    let score = (3 << 20) | (trip1 << 16), shift = 12;
    for (let r = 14; r >= 2 && shift >= 8; r--) {
      if (r !== trip1 && rankCounts[r] > 0) { score |= (r << shift); shift -= 4; }
    }
    return score;
  }
  if (pair1 && pair2) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) if (r !== pair1 && r !== pair2 && rankCounts[r] > 0) { kicker = r; break; }
    return (2 << 20) | (pair1 << 16) | (pair2 << 12) | (kicker << 8);
  }
  if (pair1) {
    let score = (1 << 20) | (pair1 << 16), shift = 12;
    for (let r = 14; r >= 2 && shift >= 4; r--) {
      if (r !== pair1 && rankCounts[r] > 0) { score |= (r << shift); shift -= 4; }
    }
    return score;
  }
  let score = 0, shift = 16;
  for (let r = 14; r >= 2 && shift >= 0; r--) {
    if (rankCounts[r] > 0) { score |= (r << shift); shift -= 4; }
  }
  return score;
}

let customRng = null;
function setRng(fn) { customRng = typeof fn === "function" ? fn : null; }
function randFloat() {
  if (customRng) return customRng();
  return crypto.randomInt(0, 1_000_000) / 1_000_000;
}
function randInt(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  if (customRng) return Math.floor(customRng() * maxExclusive) % maxExclusive;
  return crypto.randomInt(0, maxExclusive);
}

let botDelayMs = DEFAULT_BOT_DELAY_MS;
function setBotDelayMs(ms) { botDelayMs = Math.max(0, Math.floor(Number(ms) || 0)); }

let soloBroadcastHook = null;
function setSoloBroadcastHook(fn) { soloBroadcastHook = typeof fn === "function" ? fn : null; }

const settlementListeners = [];
function onSettlement(fn) { if (typeof fn === "function") settlementListeners.push(fn); }
function emitSettlement(evt) {
  for (const fn of settlementListeners) {
    try { fn(evt); } catch { /* listener must not break settlement */ }
  }
}

function preflopStrength(c1, c2) {
  const r1 = Poker.RANK_VALUE[c1.rank];
  const r2 = Poker.RANK_VALUE[c2.rank];
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  const suited = c1.suit === c2.suit;
  if (hi === lo) return Math.min(0.98, 0.50 + ((hi - 2) / 12) * 0.48);
  const gap = hi - lo - 1;
  let score = 0.18 + ((hi - 2) / 12) * 0.40 + ((lo - 2) / 12) * 0.20;
  if (suited) score += 0.065;
  if (gap === 0) score += 0.055;
  else if (gap === 1) score += 0.03;
  else if (gap === 2) score += 0.01;
  else if (gap >= 4) score -= 0.035;
  if (hi >= 12 && lo >= 10) score += 0.04;
  if (hi === 14 && suited) score += 0.03;
  return Math.max(0.16, Math.min(0.91, score));
}

function estimatePostflopEquity(holeCards, community, activeOpponents) {
  const known = new Set();
  const h0 = encodeCard(holeCards[0]);
  const h1 = encodeCard(holeCards[1]);
  known.add(h0);
  known.add(h1);
  const boardCodes = [];
  for (const c of community) {
    const code = encodeCard(c);
    known.add(code);
    boardCodes.push(code);
  }
  const unseen = [];
  for (let i = 0; i < 52; i++) {
    if (!known.has(FULL_DECK_52[i])) unseen.push(FULL_DECK_52[i]);
  }
  const oppCount = Math.max(1, Math.min(3, activeOpponents));
  const boardNeed = 5 - boardCodes.length;
  const samples = boardNeed === 2 ? MC_SAMPLES_FLOP : (boardNeed === 1 ? MC_SAMPLES_TURN : MC_SAMPLES_RIVER);
  const bot7 = new Int32Array(7);
  const opp7 = new Int32Array(7);
  bot7[0] = h0; bot7[1] = h1;
  for (let i = 0; i < boardCodes.length; i++) { bot7[2 + i] = boardCodes[i]; opp7[2 + i] = boardCodes[i]; }
  const pool = unseen.slice();
  const poolLen = pool.length;
  const drawNeed = boardNeed + oppCount * 2;
  let wins = 0;
  for (let s = 0; s < samples; s++) {
    for (let k = 0; k < drawNeed; k++) {
      const j = k + randInt(poolLen - k);
      const tmp = pool[k]; pool[k] = pool[j]; pool[j] = tmp;
    }
    for (let b = 0; b < boardNeed; b++) {
      const bc = pool[b];
      bot7[2 + boardCodes.length + b] = bc;
      opp7[2 + boardCodes.length + b] = bc;
    }
    const botScore = fastEvalCards(bot7, 7);
    let bestOpp = -1;
    let idx = boardNeed;
    for (let o = 0; o < oppCount; o++) {
      opp7[0] = pool[idx++];
      opp7[1] = pool[idx++];
      const sc = fastEvalCards(opp7, 7);
      if (sc > bestOpp) bestOpp = sc;
    }
    if (botScore > bestOpp) wins += 1;
    else if (botScore === bestOpp) wins += 0.5;
  }
  return wins / samples;
}

function decideBotAction(view) {
  const {
    holeCards, community, pot, currentBet, streetBet, minRaise,
    stack, bigBlind, phase, activeOpponents, inPosition, raisesThisStreet, profile,
    humanRaiseRate = 0, humanCbetRate = 0, humanShoveRate = 0, facingAllIn = false,
  } = view;
  const toCall = Math.max(0, currentBet - streetBet);
  const canCheck = toCall === 0;
  const effPot = Math.max(pot, bigBlind);
  const roll = randFloat();
  const bb = Math.max(1, bigBlind);

  let equity;
  if (phase === "preflop" || !community || community.length === 0) {
    const raw = preflopStrength(holeCards[0], holeCards[1]);
    const multiAdj = Math.max(0, activeOpponents - 1) * 0.035;
    const posBonus = inPosition ? 0.025 : 0;
    equity = Math.max(0.10, Math.min(0.96, raw - multiAdj + posBonus - profile.vpipTightness));
  } else {
    equity = estimatePostflopEquity(holeCards, community, activeOpponents);
  }

  const buildRaiseTo = (desiredAdd) => {
    const minValidTo = Math.max(currentBet + minRaise, streetBet + Currency.MIN_BET);
    let targetTo = Math.max(minValidTo, currentBet + Math.floor(desiredAdd / 500_000) * 500_000);
    let putIn = targetTo - streetBet;
    if (putIn >= stack) {
      if (stack <= Currency.MAX_BET) return { action: "allin" };
      putIn = Currency.MAX_BET;
      targetTo = streetBet + putIn;
    }
    if (putIn > Currency.MAX_BET) { putIn = Currency.MAX_BET; targetTo = streetBet + putIn; }
    if (putIn < Currency.MIN_BET) {
      if (stack <= Currency.MAX_BET) return { action: "allin" };
      return null;
    }
    if (targetTo <= currentBet) return null;
    return { action: "raise", amount: targetTo };
  };

  // A shove is an actual all-in by the bettor, not merely a large bet.
  // A 1.5x-pot bet that leaves chips behind is defended by pot odds.
  const callAmt = Math.min(toCall, stack);
  const isShove = callAmt > 0 && Boolean(facingAllIn);

  // Public read of how often the human raises. Frequent raisers get defended wider.
  const aggro = Math.max(0, Math.min(1, (Number(humanRaiseRate) || 0)));
  const cbetAggro = Math.max(0, Math.min(1, (Number(humanCbetRate) || 0)));

  if (canCheck) {
    if (phase === "preflop") {
      if (equity >= 0.70) { const r = buildRaiseTo(bb * 2); if (r) return r; }
      return { action: "check" };
    }
    if (equity >= 0.72) {
      if (phase === "flop" && roll < 0.12) return { action: "check" };
      const frac = 0.55 + randFloat() * 0.25;
      const r = buildRaiseTo(Math.max(bb, effPot * frac * profile.aggression));
      if (r) return r;
      return { action: "check" };
    }
    if (equity >= 0.56) {
      if (roll < 0.62 * profile.aggression) {
        const r = buildRaiseTo(Math.max(bb, effPot * 0.5));
        if (r) return r;
      }
      return { action: "check" };
    }
    if (equity >= 0.34 && inPosition && roll < profile.bluffFreq) {
      const r = buildRaiseTo(Math.max(bb, effPot * 0.5));
      if (r) return r;
    }
    return { action: "check" };
  }

  const potOdds = callAmt / (effPot + callAmt);
  const raiseBb = currentBet / bb;

  if (phase === "preflop") {
    if (isShove) {
      // Call a real shove with hands that beat a typical shoving range, tighter if the shove is huge.
      // Short stacks: a shove is common, so defend by pot odds instead of overfolding.
      const shoveFreq = Math.max(0, Math.min(1, Number(humanShoveRate) || 0));
      // A small all-in into an already big pot is a cheap call, even if shoves are rare.
      // Rare large shoves are treated as strong. Frequent shoves are defended wider.
      let shoveThreshold;
      if (callAmt <= effPot * 0.45) shoveThreshold = Math.max(0.28, potOdds + 0.02);
      else if (shoveFreq >= 0.35) shoveThreshold = Math.max(0.48, potOdds + 0.02);
      else shoveThreshold = Math.max(0.76, potOdds + 0.12);
      if (equity >= shoveThreshold) return callAmt >= stack ? { action: "allin" } : { action: "call" };
      return { action: "fold" };
    }

    // Small / medium raises: defend by size and by how often the human raises.
    let floor;
    if (raiseBb <= 3.5) floor = 0.40;
    else if (raiseBb <= 6) floor = 0.46;
    else if (raiseBb <= 10) floor = 0.52;
    else floor = 0.58;
    floor -= aggro * 0.08;
    if (raisesThisStreet >= 2) floor += 0.04;
    floor = Math.max(0.34, floor);

    // 3-bet value, and 3-bet more often against a frequent raiser.
    if (equity >= 0.80 && raisesThisStreet < 3 && stack > callAmt + Currency.MIN_BET) {
      const r = buildRaiseTo(Math.max(bb * 2.5, toCall * 2.4));
      if (r) return r;
    }
    if (equity >= 0.66 && raisesThisStreet <= 1 && roll < (0.35 + aggro * 0.35) * profile.aggression && stack > callAmt + Currency.MIN_BET) {
      const r = buildRaiseTo(Math.max(bb * 2.5, currentBet * 2.6));
      if (r) return r;
    }
    if (equity >= floor) return { action: "call" };
    // Defend blinds a bit wider in position isn't relevant preflop; fold the rest.
    return { action: "fold" };
  }

  // Postflop facing a bet.
  if (isShove) {
    const shoveFreq = Math.max(0, Math.min(1, Number(humanShoveRate) || 0));
    let need;
    if (callAmt <= effPot * 0.45) need = Math.max(0.22, potOdds + 0.01);
    else if (shoveFreq >= 0.35) need = Math.max(0.46, potOdds + 0.02);
    else need = Math.max(0.70, potOdds + 0.10);
    if (equity >= need) return callAmt >= stack ? { action: "allin" } : { action: "call" };
    return { action: "fold" };
  }

  if (equity >= 0.78 && raisesThisStreet < 2 && stack > callAmt + Currency.MIN_BET) {
    if (roll < 0.75) {
      const r = buildRaiseTo(Math.max(toCall * 1.5, effPot * 0.7));
      if (r) return r;
    }
    return { action: "call" };
  }

  // Against frequent continuation bets, continue with more medium-strength hands.
  // A player who keeps betting big with any hand is defended near pot odds,
  // because equity here is already estimated against a random range.
  const pressure = Math.max(cbetAggro, aggro);
  let defendSlack = pressure * 0.08 + (toCall <= effPot * 0.7 ? 0.04 : 0);
  if (pressure >= 0.55) defendSlack += 0.06;
  if (pressure >= 0.75) defendSlack += 0.06;
  if (equity >= potOdds + profile.callMargin + 0.02 - defendSlack) {
    if (equity >= 0.68 && raisesThisStreet === 0 && roll < 0.28 * profile.aggression) {
      const r = buildRaiseTo(Math.max(toCall * 1.2, effPot * 0.6));
      if (r) return r;
    }
    return { action: "call" };
  }

  if (phase !== "river" && toCall <= effPot * 0.4 && equity >= potOdds - 0.04) {
    return { action: "call" };
  }
  if (phase !== "river" && raisesThisStreet === 0 && stack >= effPot * 2 && roll < profile.bluffFreq * 0.3) {
    const r = buildRaiseTo(Math.max(bb, effPot * 0.65));
    if (r) return r;
  }
  return { action: "fold" };
}

const soloTables = new Map();

function displayName(player) {
  return String(player?.getUsername?.() ?? player?.getName?.() ?? "Player");
}

function createSoloTable(player, buyIn, botCount) {
  const key = Currency.playerKey(player);
  const count = Math.max(MIN_BOTS, Math.min(MAX_BOTS, Math.floor(Number(botCount) || DEFAULT_BOTS)));
  const botStack = Math.min(Currency.MAX_BET, Math.max(BIG_BLIND * 2, buyIn));
  const seats = Array(1 + count).fill(null);
  seats[0] = {
    key, player, name: displayName(player), isBot: false, profile: null,
    stack: buyIn, inHand: false, folded: false, allIn: false,
    actedThisStreet: false, streetBet: 0, totalContributed: 0, holeCards: [], lastAction: "Seated",
  };
  for (let i = 0; i < count; i++) {
    const prof = BOT_PROFILES[i % BOT_PROFILES.length];
    seats[i + 1] = {
      key: "bot:" + prof.id + ":" + (i + 1), player: null, name: prof.name, isBot: true, profile: prof,
      stack: botStack, inHand: false, folded: false, allIn: false,
      actedThisStreet: false, streetBet: 0, totalContributed: 0, holeCards: [], lastAction: "Ready",
    };
  }
  return {
    ownerKey: key, ownerPlayer: player, buyIn, botCount: count,
    phase: "waiting", handNumber: 0, seats,
    dealerSeat: -1, sbSeat: -1, bbSeat: -1, activeSeat: -1,
    community: [], deck: [], pot: 0, lastPotWon: 0, currentBet: 0, minRaise: BIG_BLIND,
    raisesThisStreet: 0, endedByFold: false, winners: [], statsRecordedHand: 0,
    humanHands: 0, humanPreflopRaiseHands: 0, humanRaisedPreflopThisHand: false,
    humanFlops: 0, humanCbetFlops: 0, humanCbetThisHand: false, humanWasPreflopAggressor: false,
    humanShoveHands: 0, humanShovedThisHand: false,
    message: "Private Solo Hold'em table ready (" + count + " computer opponent" + (count > 1 ? "s" : "") + "). Click Deal Hand!",
    turnTimer: null, turnEndsAt: 0, botTimer: null,
  };
}

function getSoloTable(player) {
  const key = Currency.playerKey(player);
  const t = soloTables.get(key) || null;
  if (t && player) { t.ownerPlayer = player; if (t.seats[0]) t.seats[0].player = player; }
  return t;
}

function clearSoloTimers(t) {
  if (!t) return;
  if (t.turnTimer) { clearTimeout(t.turnTimer); t.turnTimer = null; }
  if (t.botTimer) { clearTimeout(t.botTimer); t.botTimer = null; }
  t.turnEndsAt = 0;
}

function nextSeat(t, fromIdx, predicate = () => true) {
  const n = t.seats.length;
  for (let step = 1; step <= n; step++) {
    const i = (fromIdx + step + n) % n;
    if (t.seats[i] && predicate(t.seats[i], i)) return i;
  }
  return -1;
}

function countCanAct(t) {
  return t.seats.filter((s) => s && s.inHand && !s.folded && !s.allIn).length;
}

function allMatchedBet(t) {
  return t.seats.every((s) => !s || !s.inHand || s.folded || s.allIn || (s.actedThisStreet && s.streetBet === t.currentBet));
}

function postBlind(t, seatIdx, amount, label) {
  const s = t.seats[seatIdx];
  const posted = Math.min(s.stack, amount);
  s.stack -= posted; s.streetBet += posted; s.totalContributed += posted; t.pot += posted;
  if (s.stack === 0) s.allIn = true;
  s.lastAction = label + " " + Currency.fmtGp(posted);
  return posted;
}

function checkHoldemBetSize(amount, stackBefore, { isCall = false } = {}) {
  if (amount > Currency.MAX_BET) {
    return { ok: false, error: "Maximum bet is " + Currency.MAX_BET.toLocaleString("en-US") + " GP (1B) per bet or raise." };
  }
  if (!isCall && amount < Currency.MIN_BET && !(amount === stackBefore && stackBefore < Currency.MIN_BET)) {
    return { ok: false, error: "Minimum bet/raise is " + Currency.MIN_BET.toLocaleString("en-US") + " GP (500K). Use All-In if your stack is under 500K." };
  }
  return { ok: true };
}

function recordSoloSettlement(t, wonBySeat) {
  if (!t || t.statsRecordedHand === t.handNumber) return;
  t.statsRecordedHand = t.handNumber;
  const human = t.seats[0];
  if (!human || !human.inHand) return;
  const wager = Number(human.totalContributed) || 0;
  const payout = Number(wonBySeat.get(0)) || 0;
  Stats.recordRound(human.player, {
    game: "holdem_solo",
    wager,
    payout,
    summary: "Solo Hold'em hand #" + t.handNumber + ": contributed " + Currency.fmtGp(wager) + " GP, returned " + Currency.fmtGp(payout) + " GP",
    isPvp: false,
  });
  emitSettlement({ game: "holdem_solo", player: human.player, name: human.name, wager, payout });
}

function checkSingleSurvivor(t) {
  const alive = t.seats.map((s, i) => (s && s.inHand && !s.folded ? i : -1)).filter((i) => i >= 0);
  if (alive.length === 1) {
    clearSoloTimers(t);
    const winIdx = alive[0];
    const winner = t.seats[winIdx];
    const won = t.pot;
    winner.stack += won;
    t.lastPotWon = won;
    t.pot = 0;
    t.activeSeat = -1;
    t.phase = "showdown";
    t.endedByFold = true;
    t.winners = [{ seat: winIdx, name: winner.name, amount: won, handName: "Opponents folded", winningCards: [] }];
    t.message = winner.name + " wins " + Currency.fmtGp(won) + " GP (everyone else folded).";
    recordSoloSettlement(t, new Map([[winIdx, won]]));
    EscrowLedger.sync();
    return true;
  }
  return false;
}

function resolveShowdown(t) {
  clearSoloTimers(t);
  t.activeSeat = -1;
  t.phase = "showdown";
  t.endedByFold = false;
  const participants = [];
  const evals = new Map();
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (!s || !s.inHand) continue;
    participants.push({ seatIndex: i, contributed: s.totalContributed, folded: s.folded });
    if (!s.folded) evals.set(i, Poker.evaluateHoldemHand([...s.holeCards, ...t.community]));
  }
  const pots = Poker.computeSidePots(participants);
  const wonBySeat = new Map();
  const n = t.seats.length;
  for (const pot of pots) {
    // Empty eligible list is handled below: dead chips go to the best live hand.
    let bestScore = -1, potWinners = [];
    for (const seatIdx of pot.eligibleSeats) {
      const ev = evals.get(seatIdx);
      if (!ev) continue;
      if (ev.score > bestScore) { bestScore = ev.score; potWinners = [seatIdx]; }
      else if (ev.score === bestScore) potWinners.push(seatIdx);
    }
    if (potWinners.length === 0) {
      // Everyone who reached this contribution level folded. Award the dead chips
      // to the best remaining non-folded hand instead of dropping them.
      let best = -1;
      for (const [seatIdx, ev] of evals.entries()) {
        if (ev.score > best) { best = ev.score; potWinners = [seatIdx]; }
        else if (ev.score === best) potWinners.push(seatIdx);
      }
      if (potWinners.length === 0) continue;
    }
    potWinners.sort((a, b) => ((a - t.dealerSeat - 1 + n) % n) - ((b - t.dealerSeat - 1 + n) % n));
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
      const winningCards = ev && Array.isArray(ev.bestFive) ? ev.bestFive.map((c) => ({ rank: c.rank, suit: c.suit })) : [];
      winners.push({ seat: seatIdx, name: s.name, amount, handName: ev ? ev.name : "", winningCards });
    }
  }
  t.lastPotWon = totalAwarded;
  t.pot = 0;
  t.winners = winners;
  t.message = winners.length > 0
    ? winners.map((w) => w.name + " wins " + Currency.fmtGp(w.amount) + " GP (" + w.handName + ")").join(" · ")
    : "Hand complete.";
  recordSoloSettlement(t, wonBySeat);
  EscrowLedger.sync();
}

function runOutToShowdown(t) {
  clearSoloTimers(t);
  while (t.community.length < 5) t.community.push(t.deck.pop());
  resolveShowdown(t);
}

function advanceStreet(t) {
  clearSoloTimers(t);
  for (const s of t.seats) { if (!s) continue; s.streetBet = 0; s.actedThisStreet = false; }
  t.currentBet = 0; t.minRaise = BIG_BLIND; t.raisesThisStreet = 0;
  if (t.phase === "preflop") { t.phase = "flop"; t.community.push(t.deck.pop(), t.deck.pop(), t.deck.pop()); if (t.seats[0] && t.seats[0].inHand) t.humanFlops++; }
  else if (t.phase === "flop") { t.phase = "turn"; t.community.push(t.deck.pop()); }
  else if (t.phase === "turn") { t.phase = "river"; t.community.push(t.deck.pop()); }
  else { resolveShowdown(t); return; }
  if (countCanAct(t) <= 1) { runOutToShowdown(t); return; }
  const first = nextSeat(t, t.dealerSeat, (s) => s.inHand && !s.folded && !s.allIn);
  if (first < 0) { runOutToShowdown(t); return; }
  t.activeSeat = first;
  t.message = t.phase.toUpperCase() + " dealt. " + t.seats[first].name + "'s turn.";
  scheduleNextTurn(t, first);
}

function noteHumanAggression(t) {
  const human = t.seats[0];
  if (human && (human.allIn || human.stack === 0) && !t.humanShovedThisHand) {
    t.humanShovedThisHand = true;
    t.humanShoveHands++;
  }
  if (t.phase === "preflop" && !t.humanRaisedPreflopThisHand) {
    t.humanRaisedPreflopThisHand = true;
    t.humanPreflopRaiseHands++;
    t.humanWasPreflopAggressor = true;
  } else if (t.phase === "flop" && t.humanWasPreflopAggressor && !t.humanCbetThisHand) {
    t.humanCbetThisHand = true;
    t.humanCbetFlops++;
  }
}

function applySeatAction(t, seatIdx, action, rawAmount = 0) {
  const s = t.seats[seatIdx];
  const act = String(action || "").toLowerCase();
  const toCall = Math.max(0, t.currentBet - s.streetBet);
  if (act === "fold") {
    s.folded = true; s.actedThisStreet = true; s.lastAction = "Fold"; t.message = s.name + " folded.";
    if (seatIdx === 0) recordSoloSettlement(t, new Map());
  } else if (act === "check") {
    if (toCall > 0) return { ok: false, error: "Cannot check — you must call " + Currency.fmtGp(toCall) + " GP, raise, or fold." };
    s.actedThisStreet = true; s.lastAction = "Check"; t.message = s.name + " checked.";
  } else if (act === "call") {
    const pay = Math.min(toCall, s.stack);
    if (pay > Currency.MAX_BET) return { ok: false, error: "Maximum bet is " + Currency.MAX_BET.toLocaleString("en-US") + " GP (1B) per action." };
    s.stack -= pay; s.streetBet += pay; s.totalContributed += pay; t.pot += pay;
    if (s.stack === 0) s.allIn = true;
    s.actedThisStreet = true;
    s.lastAction = pay === 0 ? "Check" : (s.allIn ? "All-In (" + Currency.fmtGp(pay) + ")" : "Call " + Currency.fmtGp(pay));
    t.message = s.name + " " + s.lastAction + ".";
  } else if (act === "allin") {
    const pay = Math.min(s.stack, Currency.MAX_BET);
    if (pay <= 0) return { ok: false, error: "You have no chips left." };
    const prevBet = t.currentBet;
    s.stack -= pay; s.streetBet += pay; s.totalContributed += pay; t.pot += pay;
    if (s.stack === 0) s.allIn = true;
    s.actedThisStreet = true;
    if (s.streetBet > prevBet) {
      const raiseSize = s.streetBet - prevBet;
      if (raiseSize >= t.minRaise) t.minRaise = raiseSize;
      t.currentBet = s.streetBet; t.raisesThisStreet++;
      if (seatIdx === 0) noteHumanAggression(t);
      for (const other of t.seats) { if (other && other !== s && other.inHand && !other.folded && !other.allIn) other.actedThisStreet = false; }
    }
    s.lastAction = s.allIn ? "All-In (" + Currency.fmtGp(pay) + ")" : "Bet " + Currency.fmtGp(pay);
    t.message = s.name + " went " + s.lastAction + "!";
  } else if (act === "raise" || act === "bet") {
    const target = Math.floor(Number(rawAmount));
    if (!Number.isSafeInteger(target) || target <= t.currentBet) {
      return { ok: false, error: "Raise total must exceed current bet (" + Currency.fmtGp(t.currentBet) + " GP)." };
    }
    const minTarget = t.currentBet + t.minRaise;
    const needed = target - s.streetBet;
    if (needed > s.stack) return { ok: false, error: "Insufficient chips in your stack for that raise." };
    const sizeCheck = checkHoldemBetSize(needed, s.stack);
    if (!sizeCheck.ok) return sizeCheck;
    if (target < minTarget && needed < s.stack) {
      return { ok: false, error: "Minimum raise is to " + Currency.fmtGp(minTarget) + " GP." };
    }
    const raiseDelta = target - t.currentBet;
    if (raiseDelta >= t.minRaise) t.minRaise = raiseDelta;
    s.stack -= needed; s.streetBet = target; s.totalContributed += needed; t.pot += needed; t.currentBet = target; t.raisesThisStreet++;
    if (s.stack === 0) s.allIn = true;
    s.actedThisStreet = true;
    if (seatIdx === 0) noteHumanAggression(t);
    for (const other of t.seats) { if (other && other !== s && other.inHand && !other.folded && !other.allIn) other.actedThisStreet = false; }
    s.lastAction = "Raise to " + Currency.fmtGp(target);
    t.message = s.name + " raised to " + Currency.fmtGp(target) + " GP.";
  } else {
    return { ok: false, error: "Unknown Hold'em action." };
  }
  return { ok: true };
}

function executeSingleBotTurn(t, seatIdx) {
  const s = t.seats[seatIdx];
  if (!s || !s.isBot || t.activeSeat !== seatIdx || t.phase === "waiting" || t.phase === "showdown") return;
  const activeOpponents = t.seats.filter((o, i) => o && i !== seatIdx && o.inHand && !o.folded).length;
  const distFromDealer = (seatIdx - t.dealerSeat + t.seats.length) % t.seats.length;
  const inPosition = distFromDealer === 0 || distFromDealer >= t.seats.length - 1;
  const view = {
    holeCards: s.holeCards, community: t.community, pot: t.pot, currentBet: t.currentBet,
    streetBet: s.streetBet, minRaise: t.minRaise, stack: s.stack, bigBlind: BIG_BLIND,
    phase: t.phase, activeOpponents, inPosition, raisesThisStreet: t.raisesThisStreet, profile: s.profile,
    humanRaiseRate: t.humanHands > 0 ? t.humanPreflopRaiseHands / t.humanHands : 0,
    humanCbetRate: t.humanFlops > 0 ? t.humanCbetFlops / t.humanFlops : 0,
    humanShoveRate: t.humanHands > 0 ? t.humanShoveHands / t.humanHands : 0,
    facingAllIn: t.seats.some((o, i) => o && i !== seatIdx && o.inHand && !o.folded && o.allIn && o.streetBet === t.currentBet && t.currentBet > 0),
  };
  const decision = decideBotAction(view);
  let res = applySeatAction(t, seatIdx, decision.action, decision.amount || 0);
  if (!res.ok) {
    const toCall = Math.max(0, t.currentBet - s.streetBet);
    res = applySeatAction(t, seatIdx, toCall === 0 ? "check" : "call", 0);
    if (!res.ok) applySeatAction(t, seatIdx, "fold", 0);
  }
}

function advanceSoloTurn(t) {
  if (checkSingleSurvivor(t)) return;
  if (allMatchedBet(t)) { advanceStreet(t); return; }
  const next = nextSeat(t, t.activeSeat, (s) => s.inHand && !s.folded && !s.allIn);
  if (next < 0) { runOutToShowdown(t); return; }
  t.activeSeat = next;
  t.message = t.seats[next].name + "'s turn.";
  scheduleNextTurn(t, next);
}

function armHumanTimer(t, seatIdx) {
  clearSoloTimers(t);
  t.turnEndsAt = Date.now() + TURN_TIMEOUT_MS;
  const handNo = t.handNumber;
  t.turnTimer = setTimeout(() => {
    t.turnTimer = null;
    if (t.handNumber !== handNo || t.activeSeat !== seatIdx || t.phase === "waiting" || t.phase === "showdown") return;
    const s = t.seats[seatIdx];
    if (!s || s.isBot) return;
    const toCall = Math.max(0, t.currentBet - s.streetBet);
    if (toCall === 0) { s.actedThisStreet = true; s.lastAction = "Auto-Check"; }
    else { s.folded = true; s.actedThisStreet = true; s.lastAction = "Auto-Fold"; recordSoloSettlement(t, new Map()); }
    advanceSoloTurn(t);
    if (soloBroadcastHook) soloBroadcastHook(t.ownerKey);
  }, TURN_TIMEOUT_MS);
  if (typeof t.turnTimer.unref === "function") t.turnTimer.unref();
}

function scheduleNextTurn(t, seatIdx) {
  clearSoloTimers(t);
  const s = t.seats[seatIdx];
  if (!s) return;
  if (!s.isBot) { armHumanTimer(t, seatIdx); return; }
  if (botDelayMs <= 0) {
    let guard = 0;
    while (t.phase !== "waiting" && t.phase !== "showdown" && t.activeSeat >= 0 && t.seats[t.activeSeat]?.isBot && guard++ < 40) {
      executeSingleBotTurn(t, t.activeSeat);
      if (checkSingleSurvivor(t)) break;
      if (allMatchedBet(t)) { advanceStreet(t); break; }
      const next = nextSeat(t, t.activeSeat, (seat) => seat.inHand && !seat.folded && !seat.allIn);
      if (next < 0) { runOutToShowdown(t); break; }
      t.activeSeat = next;
      if (!t.seats[next].isBot) { t.message = t.seats[next].name + "'s turn."; armHumanTimer(t, next); break; }
    }
    return;
  }
  const handNo = t.handNumber;
  const jitter = Math.floor((randFloat() - 0.3) * 350);
  const delay = Math.max(250, botDelayMs + jitter);
  t.botTimer = setTimeout(() => {
    t.botTimer = null;
    if (t.handNumber !== handNo || t.activeSeat !== seatIdx || t.phase === "waiting" || t.phase === "showdown") return;
    executeSingleBotTurn(t, seatIdx);
    advanceSoloTurn(t);
    if (soloBroadcastHook) soloBroadcastHook(t.ownerKey);
  }, delay);
  if (typeof t.botTimer.unref === "function") t.botTimer.unref();
}

function soloJoin(player, rawBuyIn, rawBotCount = DEFAULT_BOTS) {
  const key = Currency.playerKey(player);
  if (soloTables.has(key)) return { ok: false, error: "You are already seated at your Solo Hold'em table." };
  const buyCheck = Currency.validateBet(rawBuyIn);
  if (!buyCheck.ok) return { ok: false, error: "Buy-in: " + buyCheck.error };
  const capCheck = Stats.checkSoloHoldemWinCap(player, SOLO_DAILY_WIN_CAP_GP);
  if (!capCheck.ok) return capCheck;
  const limitCheck = Stats.checkCanWager(player, buyCheck.bet);
  if (!limitCheck.ok) return limitCheck;
  const spend = Currency.deductBet(player, buyCheck.bet);
  if (!spend.ok) return spend;
  const t = createSoloTable(player, buyCheck.bet, rawBotCount);
  soloTables.set(key, t);
  EscrowLedger.sync();
  return { ok: true, table: t };
}

function soloStartHand(player, injectedDeck = null) {
  const t = getSoloTable(player);
  if (!t) return { ok: false, error: "Buy in to your Solo Hold'em table first." };
  if (t.phase !== "waiting" && t.phase !== "showdown") return { ok: false, error: "A hand is already in progress." };
  const capCheck = Stats.checkSoloHoldemWinCap(player, SOLO_DAILY_WIN_CAP_GP);
  if (!capCheck.ok) return capCheck;
  const limitCheck = Stats.checkCanWager(player, BIG_BLIND);
  if (!limitCheck.ok) return limitCheck;
  const human = t.seats[0];
  if (!human || human.stack < SMALL_BLIND) {
    return { ok: false, error: "You are out of chips! Cash out & Leave, then buy in again to keep playing." };
  }
  const rebuyAmt = Math.min(Currency.MAX_BET, Math.max(BIG_BLIND * 2, t.buyIn));
  for (let i = 1; i < t.seats.length; i++) {
    const b = t.seats[i];
    if (b && b.stack < BIG_BLIND) b.stack = rebuyAmt;
  }
  clearSoloTimers(t);
  t.handNumber++;
  t.humanHands++;
  t.humanRaisedPreflopThisHand = false;
  t.humanCbetThisHand = false;
  t.humanWasPreflopAggressor = false;
  t.humanShovedThisHand = false;
  t.winners = []; t.community = []; t.pot = 0; t.lastPotWon = 0;
  t.currentBet = 0; t.minRaise = BIG_BLIND; t.raisesThisStreet = 0; t.endedByFold = false;
  t.deck = Array.isArray(injectedDeck) ? [...injectedDeck] : Poker.createShuffledDeck();
  for (const s of t.seats) {
    if (!s) continue;
    s.inHand = s.stack >= SMALL_BLIND; s.folded = !s.inHand; s.allIn = false;
    s.actedThisStreet = false; s.streetBet = 0; s.totalContributed = 0; s.holeCards = []; s.lastAction = "";
  }
  const eligible = t.seats.map((s, i) => (s && s.inHand ? i : -1)).filter((i) => i >= 0);
  if (eligible.length < 2) { t.phase = "waiting"; return { ok: false, error: "Unable to start hand." }; }
  t.dealerSeat = nextSeat(t, t.dealerSeat, (s) => s.inHand);
  for (let r = 0; r < 2; r++) { for (const i of eligible) t.seats[i].holeCards.push(t.deck.pop()); }
  if (eligible.length === 2) { t.sbSeat = t.dealerSeat; t.bbSeat = nextSeat(t, t.sbSeat, (s) => s.inHand); }
  else { t.sbSeat = nextSeat(t, t.dealerSeat, (s) => s.inHand); t.bbSeat = nextSeat(t, t.sbSeat, (s) => s.inHand); }
  const sbPosted = postBlind(t, t.sbSeat, SMALL_BLIND, "SB");
  const bbPosted = postBlind(t, t.bbSeat, BIG_BLIND, "BB");
  t.currentBet = Math.max(sbPosted, bbPosted);
  t.phase = "preflop";
  const firstToAct = nextSeat(t, t.bbSeat, (s) => s.inHand && !s.folded && !s.allIn);
  if (firstToAct < 0 || (countCanAct(t) <= 1 && allMatchedBet(t))) { runOutToShowdown(t); return { ok: true }; }
  t.activeSeat = firstToAct;
  t.message = "Hand #" + t.handNumber + " dealt. " + t.seats[firstToAct].name + "'s turn.";
  EscrowLedger.sync();
  scheduleNextTurn(t, firstToAct);
  return { ok: true };
}

function soloAction(player, action, rawAmount = 0) {
  const t = getSoloTable(player);
  if (!t) return { ok: false, error: "You are not seated at a Solo Hold'em table." };
  if (t.phase === "waiting" || t.phase === "showdown") return { ok: false, error: "No active hand in progress." };
  if (t.activeSeat !== 0) return { ok: false, error: "Wait for the computer opponent to act." };
  clearSoloTimers(t);
  const res = applySeatAction(t, 0, action, rawAmount);
  if (!res.ok) { armHumanTimer(t, 0); return res; }
  advanceSoloTurn(t);
  EscrowLedger.sync();
  return { ok: true };
}

function soloLeave(player, { isLogout = false } = {}) {
  const key = Currency.playerKey(player);
  const t = soloTables.get(key);
  if (!t) return { ok: false, error: "You are not seated at a Solo Hold'em table." };
  clearSoloTimers(t);
  const human = t.seats[0];
  const activeHand = t.phase !== "waiting" && t.phase !== "showdown";
  const refund = human ? human.stack : 0;
  if (human) {
    human.stack = 0;
    if (activeHand && human.inHand) {
      if (!human.folded) {
        human.folded = true; human.actedThisStreet = true;
        human.lastAction = isLogout ? "Disconnected (Fold)" : "Left (Fold)";
      }
      recordSoloSettlement(t, new Map());
    }
  }
  soloTables.delete(key);
  if (refund > 0) Currency.payoutGpSafe(player, refund);
  EscrowLedger.sync();
  return { ok: true, refunded: refund };
}

function soloLogout(player) { return soloLeave(player, { isLogout: true }); }

function serializeSoloHoldemFor(player) {
  const t = getSoloTable(player);
  const winCap = Stats.checkSoloHoldemWinCap(player, SOLO_DAILY_WIN_CAP_GP);
  if (!t) {
    return {
      mode: "solo", phase: "waiting", handNumber: 0, pot: 0, lastPotWon: 0, currentBet: 0,
      minRaise: BIG_BLIND, smallBlind: SMALL_BLIND, bigBlind: BIG_BLIND,
      dealerSeat: -1, sbSeat: -1, bbSeat: -1, activeSeat: -1, turnEndsAt: 0, turnMsLeft: 0,
      community: [], seats: [], winners: [], botCount: DEFAULT_BOTS,
      dailyWinCapGp: SOLO_DAILY_WIN_CAP_GP, dailyProfitGp: winCap.profitToday,
      message: "Choose 1–3 computer opponents and buy in (500K – 1B GP) to play private Solo Hold'em!",
      you: { seated: false, seat: -1, myTurn: false, canJoin: winCap.ok, canDeal: false, canCheck: false, canCall: false, canRaise: false, toCall: 0 },
    };
  }
  const revealBots = t.phase === "showdown" && !t.endedByFold;
  const human = t.seats[0];
  const myTurn = t.activeSeat === 0 && t.phase !== "waiting" && t.phase !== "showdown";
  const toCall = human ? Math.max(0, t.currentBet - human.streetBet) : 0;
  return {
    mode: "solo", phase: t.phase, handNumber: t.handNumber, pot: t.pot, lastPotWon: t.lastPotWon || 0,
    currentBet: t.currentBet, minRaise: t.minRaise, smallBlind: SMALL_BLIND, bigBlind: BIG_BLIND,
    dealerSeat: t.dealerSeat, sbSeat: t.sbSeat, bbSeat: t.bbSeat, activeSeat: t.activeSeat, turnEndsAt: t.turnEndsAt, turnMsLeft: t.turnEndsAt > Date.now() ? t.turnEndsAt - Date.now() : 0,
    community: t.community, botCount: t.botCount,
    dailyWinCapGp: SOLO_DAILY_WIN_CAP_GP, dailyProfitGp: winCap.profitToday,
    seats: t.seats.map((s, i) => {
      if (!s) return { index: i, seat: i, occupied: false };
      const showCards = !s.isBot || (revealBots && s.inHand && !s.folded);
      return {
        index: i, seat: i, occupied: true, isBot: Boolean(s.isBot), style: s.profile ? s.profile.style : null,
        name: s.name, stack: s.stack, inHand: s.inHand, folded: s.folded, allIn: s.allIn,
        streetBet: s.streetBet, lastAction: s.lastAction,
        isDealer: i === t.dealerSeat, isSb: i === t.sbSeat, isBb: i === t.bbSeat, active: i === t.activeSeat, isActive: i === t.activeSeat, isYou: !s.isBot,
        holeCards: s.holeCards.length > 0 ? (showCards ? s.holeCards : [{ rank: "?", suit: "?" }, { rank: "?", suit: "?" }]) : [],
      };
    }),
    winners: t.winners, message: t.message,
    you: {
      seated: true, seat: 0, myTurn, canJoin: false,
      canDeal: (t.phase === "waiting" || t.phase === "showdown") && human.stack >= SMALL_BLIND && winCap.ok,
      canCheck: myTurn && toCall === 0, canCall: myTurn && toCall > 0, canRaise: myTurn && human.stack > toCall, toCall,
    },
  };
}

function soloHoldemEscrowSnapshot() {
  const rows = [];
  for (const t of soloTables.values()) {
    const human = t.seats[0];
    if (!human || human.isBot) continue;
    const handLive = t.phase !== "waiting" && t.phase !== "showdown";
    const amount = human.stack + (handLive && human.inHand ? human.totalContributed : 0);
    if (amount > 0) rows.push({ game: "holdem_solo", player: human.key, amount });
  }
  return rows;
}
EscrowLedger.registerProvider("holdem_solo", soloHoldemEscrowSnapshot);

function refundAllSoloHoldemEscrow() {
  let refunded = 0;
  for (const [key, t] of soloTables.entries()) {
    clearSoloTimers(t);
    const human = t.seats[0];
    if (human && !human.isBot) {
      const handLive = t.phase !== "waiting" && t.phase !== "showdown";
      const ret = human.stack + (handLive && human.inHand ? human.totalContributed : 0);
      human.stack = 0; human.totalContributed = 0;
      if (ret > 0) { Currency.payoutGpSafe(human.player, ret); refunded++; }
    }
    soloTables.delete(key);
  }
  EscrowLedger.sync();
  return refunded;
}

function resetAllSoloHoldem() {
  for (const t of soloTables.values()) clearSoloTimers(t);
  soloTables.clear();
  customRng = null;
}

module.exports = {
  SMALL_BLIND, BIG_BLIND, TURN_TIMEOUT_MS, DEFAULT_BOT_DELAY_MS,
  MIN_BOTS, MAX_BOTS, DEFAULT_BOTS, SOLO_DAILY_WIN_CAP_GP, BOT_PROFILES,
  setRng, setBotDelayMs, setSoloBroadcastHook, onSettlement,
  preflopStrength, estimatePostflopEquity, decideBotAction,
  getSoloTable, soloJoin, soloStartHand, soloAction, soloLeave, soloLogout,
  serializeSoloHoldemFor, soloHoldemEscrowSnapshot, refundAllSoloHoldemEscrow, resetAllSoloHoldem,
};
