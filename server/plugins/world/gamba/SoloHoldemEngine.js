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
const MC_SAMPLES_FLOP = 32;
const MC_SAMPLES_TURN = 36;
const MC_SAMPLES_RIVER = 34;

const BOT_PROFILES = Object.freeze([
  Object.freeze({
    id: "vance",
    name: "Vance (TAG)",
    style: "TAG",
    vpipTightness: 0.02,
    aggression: 1.05,
    bluffFreq: 0.12,
    callMargin: 0.02,
  }),
  Object.freeze({
    id: "kira",
    name: "Kira (LAG)",
    style: "LAG",
    vpipTightness: -0.04,
    aggression: 1.15,
    bluffFreq: 0.17,
    callMargin: 0.005,
  }),
  Object.freeze({
    id: "gideon",
    name: "Gideon (Solid)",
    style: "Solid",
    vpipTightness: 0.01,
    aggression: 0.98,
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

const _RANK_COUNTS = new Int32Array(15);
const _SUIT_COUNTS = new Int32Array(4);
const _SUIT_MASKS = new Int32Array(4);

function _topStraight(mask) {
  const m = (mask & (1 << 14)) ? (mask | (1 << 1)) : mask;
  for (let top = 14; top >= 5; top--) {
    const need = 0x1f << (top - 4);
    if ((m & need) === need) return top;
  }
  return 0;
}

function fastEvalCards(cards, len) {
  _RANK_COUNTS.fill(0);
  _SUIT_COUNTS.fill(0);
  _SUIT_MASKS.fill(0);
  let rankMask = 0;
  for (let i = 0; i < len; i++) {
    const code = cards[i];
    const r = code >> 2;
    const s = code & 3;
    _RANK_COUNTS[r]++;
    _SUIT_COUNTS[s]++;
    const bit = 1 << r;
    rankMask |= bit;
    _SUIT_MASKS[s] |= bit;
  }
  let flushSuit = -1;
  for (let s = 0; s < 4; s++) { if (_SUIT_COUNTS[s] >= 5) { flushSuit = s; break; } }
  if (flushSuit >= 0) {
    const sfTop = _topStraight(_SUIT_MASKS[flushSuit]);
    if (sfTop > 0) return (8 << 20) | (sfTop << 16);
  }
  let quad = 0, trip1 = 0, trip2 = 0, pair1 = 0, pair2 = 0;
  for (let r = 14; r >= 2; r--) {
    const c = _RANK_COUNTS[r];
    if (c === 4) quad = r;
    else if (c === 3) { if (!trip1) trip1 = r; else if (!trip2) trip2 = r; }
    else if (c === 2) { if (!pair1) pair1 = r; else if (!pair2) pair2 = r; }
  }
  if (quad) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) if (r !== quad && _RANK_COUNTS[r] > 0) { kicker = r; break; }
    return (7 << 20) | (quad << 16) | (kicker << 12);
  }
  if (trip1 && (trip2 || pair1)) {
    const fhPair = trip2 > pair1 ? trip2 : pair1;
    return (6 << 20) | (trip1 << 16) | (fhPair << 12);
  }
  if (flushSuit >= 0) {
    const fm = _SUIT_MASKS[flushSuit];
    let score = 5 << 20, shift = 16;
    for (let r = 14; r >= 2 && shift >= 0; r--) {
      if (fm & (1 << r)) { score |= (r << shift); shift -= 4; }
    }
    return score;
  }
  const stTop = _topStraight(rankMask);
  if (stTop > 0) return (4 << 20) | (stTop << 16);
  if (trip1) {
    let score = (3 << 20) | (trip1 << 16), shift = 12;
    for (let r = 14; r >= 2 && shift >= 8; r--) {
      if (r !== trip1 && _RANK_COUNTS[r] > 0) { score |= (r << shift); shift -= 4; }
    }
    return score;
  }
  if (pair1 && pair2) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) if (r !== pair1 && r !== pair2 && _RANK_COUNTS[r] > 0) { kicker = r; break; }
    return (2 << 20) | (pair1 << 16) | (pair2 << 12) | (kicker << 8);
  }
  if (pair1) {
    let score = (1 << 20) | (pair1 << 16), shift = 12;
    for (let r = 14; r >= 2 && shift >= 4; r--) {
      if (r !== pair1 && _RANK_COUNTS[r] > 0) { score |= (r << shift); shift -= 4; }
    }
    return score;
  }
  let score = 0, shift = 16;
  for (let r = 14; r >= 2 && shift >= 0; r--) {
    if (_RANK_COUNTS[r] > 0) { score |= (r << shift); shift -= 4; }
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

// Precompute exact 169-hand preflop percentile table in (0, 1) using Chen-calibrated power.
// Example: 0.90 = top 10% of all 1326 starting combos, 0.70 = top 30%, 0.50 = median.
const PREFLOP_PCT_TABLE = (() => {
  const table = new Float64Array(13 * 13 * 2);
  const chenVal = (r) => (r === 14 ? 10 : r === 13 ? 8 : r === 12 ? 7 : r === 11 ? 6 : r / 2);
  const hands = [];
  for (let hi = 2; hi <= 14; hi++) {
    for (let lo = 2; lo <= hi; lo++) {
      for (const suited of (hi === lo ? [0] : [0, 1])) {
        let s;
        if (hi === lo) {
          s = Math.max(5.5, chenVal(hi) * 2 + 0.4);
        } else {
          s = chenVal(hi) + chenVal(lo) * 0.12;
          if (suited) s += 2.1;
          const gap = hi - lo - 1;
          if (gap === 0) s += 0.6;
          else if (gap === 1) s -= 0.9;
          else if (gap === 2) s -= 2.0;
          else if (gap === 3) s -= 3.8;
          else s -= 4.9;
          if (gap <= 1 && hi <= 11) s += 0.7;
          if (hi >= 12 && lo >= 10) s += 0.7;
          if (hi === 14 && suited) s += 0.5;
        }
        const combos = hi === lo ? 6 : (suited ? 4 : 12);
        hands.push({ hi, lo, suited, s, combos });
      }
    }
  }
  hands.sort((a, b) => a.s - b.s || a.hi - b.hi || a.lo - b.lo || a.suited - b.suited);
  let cum = 0;
  for (const h of hands) {
    const mid = (cum + h.combos * 0.5) / 1326;
    const idx = ((h.hi - 2) * 13 + (h.lo - 2)) * 2 + h.suited;
    table[idx] = mid;
    cum += h.combos;
  }
  return table;
})();

function preflopStrengthByCodes(c0, c1) {
  const r0 = c0 >> 2, r1 = c1 >> 2;
  const hi = r0 >= r1 ? r0 : r1;
  const lo = r0 >= r1 ? r1 : r0;
  const suited = (hi !== lo && (c0 & 3) === (c1 & 3)) ? 1 : 0;
  return PREFLOP_PCT_TABLE[((hi - 2) * 13 + (lo - 2)) * 2 + suited];
}

function preflopStrength(c1, c2) {
  const r1 = Poker.RANK_VALUE[c1.rank];
  const r2 = Poker.RANK_VALUE[c2.rank];
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  const suited = (hi !== lo && c1.suit === c2.suit) ? 1 : 0;
  return PREFLOP_PCT_TABLE[((hi - 2) * 13 + (lo - 2)) * 2 + suited];
}

const _BOT7 = new Int32Array(7);
const _OPP7 = new Int32Array(7);
const _CAND = new Int32Array(7);

// Range-aware postflop Monte Carlo equity using ONLY bot's own hole cards, public community board,
// and public-info rangeLevel (>= 1.0). Never reads hidden cards or the deck.
// When rangeLevel > 1, each opponent's hand is chosen as the best of k random unseen hands on the
// current board (order-statistic range narrowing: k=2 ~ top 50%, k=3 ~ top 33%, k=4 ~ top 25%).
function estimatePostflopEquity(holeCards, community, activeOpponents, rangeLevel = 1.0) {
  const h0 = encodeCard(holeCards[0]);
  const h1 = encodeCard(holeCards[1]);
  const boardLen = community.length;
  const boardCodes = new Int32Array(boardLen);
  for (let i = 0; i < boardLen; i++) boardCodes[i] = encodeCard(community[i]);

  const pool = new Int32Array(52);
  let poolLen = 0;
  for (let i = 0; i < 52; i++) {
    const c = FULL_DECK_52[i];
    if (c === h0 || c === h1) continue;
    let onBoard = false;
    for (let b = 0; b < boardLen; b++) { if (boardCodes[b] === c) { onBoard = true; break; } }
    if (!onBoard) pool[poolLen++] = c;
  }

  const oppCount = Math.max(1, Math.min(3, activeOpponents));
  const boardNeed = 5 - boardLen;
  const samples = boardNeed === 2 ? MC_SAMPLES_FLOP : (boardNeed === 1 ? MC_SAMPLES_TURN : MC_SAMPLES_RIVER);
  const clampedRange = Math.max(1.0, Math.min(4.5, Number(rangeLevel) || 1.0));
  const kBase = Math.floor(clampedRange);
  const kFrac = clampedRange - kBase;
  const curLen = 2 + boardLen;

  _BOT7[0] = h0; _BOT7[1] = h1;
  for (let i = 0; i < boardLen; i++) {
    _BOT7[2 + i] = boardCodes[i];
    _OPP7[2 + i] = boardCodes[i];
    _CAND[2 + i] = boardCodes[i];
  }

  let wins = 0;
  for (let s = 0; s < samples; s++) {
    const k = Math.min(4, kBase + (((s * 7) % 10) < Math.round(kFrac * 10) ? 1 : 0));
    const drawNeed = Math.min(poolLen, boardNeed + oppCount * k * 2);
    for (let d = 0; d < drawNeed; d++) {
      const j = d + randInt(poolLen - d);
      const tmp = pool[d]; pool[d] = pool[j]; pool[j] = tmp;
    }
    for (let b = 0; b < boardNeed; b++) {
      const bc = pool[b];
      _BOT7[2 + boardLen + b] = bc;
      _OPP7[2 + boardLen + b] = bc;
    }
    const botScore = fastEvalCards(_BOT7, 7);
    let bestOpp = -1;
    let idx = boardNeed;
    for (let o = 0; o < oppCount; o++) {
      let chosen0 = pool[idx];
      let chosen1 = pool[idx + 1];
      if (k > 1 && idx + k * 2 <= drawNeed) {
        let bestCandScore = -1;
        for (let c = 0; c < k; c++) {
          const a = pool[idx + c * 2];
          const b = pool[idx + c * 2 + 1];
          _CAND[0] = a;
          _CAND[1] = b;
          const sc = fastEvalCards(_CAND, curLen) + Math.floor(preflopStrengthByCodes(a, b) * 12);
          if (sc > bestCandScore) {
            bestCandScore = sc;
            chosen0 = a;
            chosen1 = b;
          }
        }
        idx += k * 2;
      } else {
        idx += 2;
      }
      _OPP7[0] = chosen0;
      _OPP7[1] = chosen1;
      const sc = fastEvalCards(_OPP7, 7);
      if (sc > bestOpp) bestOpp = sc;
    }
    if (botScore > bestOpp) wins += 1;
    else if (botScore === bestOpp) wins += 0.5;
  }
  return wins / samples;
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function decideBotAction(view) {
  const {
    holeCards, community, pot, currentBet, streetBet, minRaise,
    stack, bigBlind, phase, activeOpponents, inPosition, raisesThisStreet, profile,
    tableSize = activeOpponents + 1,
    isSb = false, isBb = false,
    humanInPot = true,
    humanHands = 0, humanVpipHands = 0, humanPreflopRaiseHands = 0,
    humanFlops = 0, humanPostBetFlops = 0, humanShoveHands = 0,
    humanFacedPostBet = 0, humanFoldedToPostBet = 0,
    preflopRaises = 0, postflopAggroStreets = 0,
    facingAllIn = false,
  } = view;

  const toCall = Math.max(0, currentBet - streetBet);
  const canCheck = toCall === 0;
  const effPot = Math.max(pot, bigBlind);
  const roll = randFloat();
  const bb = Math.max(1, bigBlind);
  const callAmt = Math.min(toCall, stack);
  const isShove = callAmt > 0 && Boolean(facingAllIn);
  const potOdds = callAmt / (effPot + callAmt);
  const isHU = tableSize <= 2;

  // Bayesian-shrunk public reads on human tendencies (neutral prior for first ~12 hands).
  const estVpip = (humanVpipHands + 0.36 * 12) / (humanHands + 12);
  const estPfr = (humanPreflopRaiseHands + 0.18 * 12) / (humanHands + 12);
  const estPostBet = (humanPostBetFlops + 0.45 * 10) / (humanFlops + 10);
  const estShove = (humanShoveHands + 0.05 * 12) / (humanHands + 12);
  const estFoldPost = (humanFoldedToPostBet + 0.45 * 10) / (humanFacedPostBet + 10);

  const isTightHuman = humanInPot && estVpip < 0.31 && estPfr < 0.24;
  const isCallingStation = humanInPot && estVpip > 0.72 && estFoldPost < 0.26;
  const isManiac = humanInPot && (estPfr > 0.55 || (estVpip > 0.65 && estPostBet > 0.72));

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

  // ---------------- PREFLOP ----------------
  if (phase === "preflop" || !community || community.length === 0) {
    const str = preflopStrength(holeCards[0], holeCards[1]);
    const raiseBb = currentBet / bb;

    // Case 1: Big blind checked to (unopened or limped pot)
    if (canCheck) {
      const isoFloor = clamp((isHU ? 0.68 : 0.79) + profile.vpipTightness - (isTightHuman ? 0.04 : 0), 0.55, 0.90);
      if (str >= isoFloor) {
        const r = buildRaiseTo(Math.max(bb * 2, effPot * 0.9));
        if (r) return r;
      }
      if (isTightHuman && activeOpponents === 1 && str >= 0.52 && roll < 0.20 * profile.aggression) {
        const r = buildRaiseTo(bb * 2);
        if (r) return r;
      }
      return { action: "check" };
    }

    // Case 2: Unopened pot (facing only the 1BB blind)
    if (raisesThisStreet === 0 && currentBet <= bb) {
      let openFloor;
      if (isHU) openFloor = 0.45;
      else if (tableSize === 3) openFloor = inPosition ? 0.64 : 0.68;
      else openFloor = inPosition ? 0.66 : (isSb ? 0.70 : 0.74);

      openFloor += profile.vpipTightness;
      // Steal wider when human is tight/folding blinds often; tighten slightly vs calling stations
      if (isTightHuman) openFloor -= (isHU ? 0.12 : 0.07);
      if (isCallingStation) openFloor += 0.04;
      openFloor = clamp(openFloor, 0.28, 0.85);

      if (str >= openFloor) {
        const openAdd = isHU ? bb * 1.5 : bb * 2.0; // raise to 2.5x HU, 3x multiway
        const r = buildRaiseTo(openAdd);
        if (r) return r;
        return { action: "call" };
      }
      // Occasional SB complete with playable hands
      if (isSb && toCall <= bb * 0.55 && str >= openFloor - 0.12 && !isManiac) {
        return { action: "call" };
      }
      return { action: "fold" };
    }

    // Case 3: Facing an actual all-in shove preflop
    if (isShove) {
      if (callAmt <= effPot * 0.45) {
        return str >= Math.max(0.32, potOdds) ? (callAmt >= stack ? { action: "allin" } : { action: "call" }) : { action: "fold" };
      }
      if (estShove >= 0.30) {
        // Frequent shover: defend top ~35-42% (crushes random shoves)
        const need = clamp(0.56 + (activeOpponents - 1) * 0.05, 0.52, 0.74);
        return str >= need ? (callAmt >= stack ? { action: "allin" } : { action: "call" }) : { action: "fold" };
      }
      // Rare / selective shove: tight calling range scaled by shove size in BB and shove frequency
      const shoveBb = callAmt / bb;
      const rarePenalty = estShove < 0.14 ? 0.035 : 0;
      const baseNeed = shoveBb <= 15 ? 0.80 : (shoveBb <= 30 ? 0.88 : (shoveBb <= 60 ? 0.93 : 0.955));
      const need = Math.min(0.985, baseNeed + rarePenalty);
      return str >= need ? (callAmt >= stack ? { action: "allin" } : { action: "call" }) : { action: "fold" };
    }

    // Case 4: Facing a preflop raise (2-bet, 3-bet, 4-bet)
    let callFloor;
    if (raiseBb <= 3.5) callFloor = isHU ? 0.46 : (tableSize === 3 ? 0.72 : 0.76);
    else if (raiseBb <= 6) callFloor = isHU ? 0.58 : 0.80;
    else if (raiseBb <= 12) callFloor = isHU ? 0.72 : 0.87;
    else callFloor = 0.92;

    if (isBb && raisesThisStreet === 1 && raiseBb <= 4) callFloor -= (isHU ? 0.08 : 0.06);
    if (inPosition && raisesThisStreet === 1 && raiseBb <= 4) callFloor -= 0.03;
    if (raisesThisStreet >= 2) callFloor += 0.08;
    if (raisesThisStreet >= 3) callFloor += 0.05;
    callFloor += profile.vpipTightness;

    // Adapt to public human PFR
    if (humanInPot) {
      if (estPfr > 0.32) callFloor -= clamp((estPfr - 0.32) * 0.32, 0, 0.16);
      else if (estPfr < 0.17) callFloor += 0.05;
    }
    callFloor = clamp(callFloor, 0.34, 0.96);

    // 3-bet / 4-bet value + occasional light 3-bet
    const value3Bet = clamp((isHU ? 0.86 : 0.91) + (raisesThisStreet >= 2 ? 0.05 : 0) - (estPfr > 0.40 ? 0.06 : 0), 0.78, 0.97);
    if (str >= value3Bet && raisesThisStreet < 3 && stack > callAmt + Currency.MIN_BET) {
      const r = buildRaiseTo(Math.max(bb * 2.5, currentBet * 2.2));
      if (r) return r;
    }
    if (raisesThisStreet === 1 && str >= callFloor + 0.06 && roll < (estPfr > 0.40 ? 0.24 : 0.08) * profile.aggression && stack > callAmt + Currency.MIN_BET) {
      const r = buildRaiseTo(Math.max(bb * 2.5, currentBet * 2.2));
      if (r) return r;
    }

    if (str >= callFloor) return { action: "call" };
    return { action: "fold" };
  }

  // ---------------- POSTFLOP ----------------
  // Compute public-info range tightness for opponents still in the pot.
  // Higher rangeLevel => opponents are modeled with stronger hands in Monte Carlo.
  let rangeLevel = 1.25;
  if (preflopRaises >= 1) {
    const pfrCredit = isManiac ? 0.10 : (isTightHuman ? 0.75 : 0.45);
    rangeLevel += pfrCredit;
  }
  if (isTightHuman) rangeLevel += 0.45;
  if (isCallingStation) rangeLevel -= 0.15;

  if (!canCheck) {
    // Facing a bet or raise postflop: narrow bettor's range based on public aggression & street count
    const betAggroDiscount = clamp((estPostBet - 0.55) * 1.45, 0, 0.80);
    const streetCredit = Math.max(1, postflopAggroStreets) * 0.65 * (1 - betAggroDiscount);
    rangeLevel += streetCredit;
    if (raisesThisStreet >= 1) rangeLevel += 0.70 * (1 - betAggroDiscount * 0.7);
    if (callAmt >= effPot * 0.85 && !isManiac) rangeLevel += 0.35;
    if (isManiac) rangeLevel = Math.min(rangeLevel, 1.35);
  } else {
    // Checked to us: opponents who reached later streets with money in the pot have non-trivial ranges
    if (postflopAggroStreets >= 1 && !isCallingStation) rangeLevel += 0.35;
    if (phase === "river" && effPot >= bb * 12 && !isCallingStation) rangeLevel += 0.30;
  }
  rangeLevel = clamp(rangeLevel, 1.0, 4.2);

  const equity = estimatePostflopEquity(holeCards, community, activeOpponents, rangeLevel);

  // Checked to us: value bet, thin value, or controlled bluff
  if (canCheck) {
    if (equity >= 0.70) {
      if (phase === "flop" && activeOpponents === 1 && !isCallingStation && roll < 0.12) return { action: "check" };
      const frac = isCallingStation ? (0.70 + randFloat() * 0.25) : (0.55 + randFloat() * 0.20);
      const r = buildRaiseTo(Math.max(bb, effPot * frac * profile.aggression));
      if (r) return r;
      return { action: "check" };
    }
    const thinFloor = isCallingStation ? 0.56 : (activeOpponents === 1 ? 0.58 : 0.64);
    if (equity >= thinFloor) {
      if (roll < (isCallingStation ? 0.85 : 0.68) * profile.aggression) {
        const frac = isCallingStation ? 0.65 : 0.50;
        const r = buildRaiseTo(Math.max(bb, effPot * frac));
        if (r) return r;
      }
      return { action: "check" };
    }
    // Controlled bluffs / c-bets: never bluff calling stations, bluff more vs folds-a-lot
    if (!isCallingStation && activeOpponents === 1) {
      const foldMult = clamp(estFoldPost / 0.45, 0.35, 1.5);
      const streetMult = phase === "flop" ? 1.0 : (phase === "turn" ? 0.55 : 0.45);
      const bluffChance = profile.bluffFreq * foldMult * streetMult * (inPosition ? 1.2 : 0.8);
      if (roll < bluffChance && (equity >= 0.18 || phase === "flop")) {
        const r = buildRaiseTo(Math.max(bb, effPot * 0.55));
        if (r) return r;
      }
    }
    return { action: "check" };
  }

  // Facing an actual all-in postflop
  if (isShove) {
    if (callAmt <= effPot * 0.40) {
      return equity >= potOdds + 0.02 ? (callAmt >= stack ? { action: "allin" } : { action: "call" }) : { action: "fold" };
    }
    const bigShoveExtra = (callAmt >= bb * 40 && estShove < 0.15) ? 0.08 : 0;
    const need = estShove >= 0.30
      ? Math.max(0.42, potOdds + 0.02)
      : Math.max(0.54 + bigShoveExtra, potOdds + 0.06 + bigShoveExtra * 0.5);
    if (equity >= need) return callAmt >= stack ? { action: "allin" } : { action: "call" };
    return { action: "fold" };
  }

  // Facing a postflop bet or raise: raise only with truly strong range-adjusted equity
  const raiseFloor = (phase === "river" || isTightHuman) ? 0.84 : 0.80;
  if (equity >= raiseFloor && raisesThisStreet < 2 && stack > callAmt + Currency.MIN_BET) {
    if (roll < 0.78) {
      const r = buildRaiseTo(Math.max(toCall * 1.4, effPot * 0.75));
      if (r) return r;
    }
    return { action: "call" };
  }

  // Call threshold based on pot odds + discipline
  let reqEq = potOdds + profile.callMargin + 0.02;
  if (raisesThisStreet >= 1) reqEq += 0.06;
  if (callAmt >= bb * 20 && !isManiac) reqEq += 0.04;
  if (isManiac) reqEq -= 0.04;
  else if (estPostBet >= 0.65) reqEq -= 0.03;

  if (equity >= reqEq) {
    return { action: "call" };
  }

  // Rare semi-bluff raise on flop/turn when opponent folds often
  if (
    phase !== "river" && raisesThisStreet === 0 && activeOpponents === 1 &&
    !isCallingStation && estFoldPost >= 0.48 && equity >= 0.30 &&
    stack >= effPot * 2.5 && roll < profile.bluffFreq * 0.22
  ) {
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
    humanHands: 0, humanVpipHands: 0, humanVpipThisHand: false,
    humanPreflopRaiseHands: 0, humanRaisedPreflopThisHand: false,
    humanFlops: 0, humanPostBetFlops: 0, humanPostBetThisHand: false,
    humanShoveHands: 0, humanShovedThisHand: false,
    humanFacedPostBet: 0, humanFoldedToPostBet: 0,
    preflopRaises: 0, postflopAggroStreets: 0, postflopBetThisStreet: false,
    handStartSeated: 1 + count,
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
  t.currentBet = 0; t.minRaise = BIG_BLIND; t.raisesThisStreet = 0; t.postflopBetThisStreet = false;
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

function notePublicBetOrRaise(t, seatIdx) {
  if (t.phase === "preflop") {
    t.preflopRaises++;
  } else if (!t.postflopBetThisStreet) {
    t.postflopBetThisStreet = true;
    t.postflopAggroStreets++;
  }
  if (seatIdx === 0) {
    const human = t.seats[0];
    if (human && (human.allIn || human.stack === 0) && !t.humanShovedThisHand) {
      t.humanShovedThisHand = true;
      t.humanShoveHands++;
    }
    if (t.phase === "preflop") {
      if (!t.humanVpipThisHand) { t.humanVpipThisHand = true; t.humanVpipHands++; }
      if (!t.humanRaisedPreflopThisHand) { t.humanRaisedPreflopThisHand = true; t.humanPreflopRaiseHands++; }
    } else if (!t.humanPostBetThisHand) {
      t.humanPostBetThisHand = true;
      t.humanPostBetFlops++;
    }
  }
}

function applySeatAction(t, seatIdx, action, rawAmount = 0) {
  const s = t.seats[seatIdx];
  const act = String(action || "").toLowerCase();
  const toCall = Math.max(0, t.currentBet - s.streetBet);
  if (act === "fold") {
    if (seatIdx === 0 && t.phase !== "preflop" && toCall > 0) {
      t.humanFacedPostBet++;
      t.humanFoldedToPostBet++;
    }
    s.folded = true; s.actedThisStreet = true; s.lastAction = "Fold"; t.message = s.name + " folded.";
    if (seatIdx === 0) recordSoloSettlement(t, new Map());
  } else if (act === "check") {
    if (toCall > 0) return { ok: false, error: "Cannot check — you must call " + Currency.fmtGp(toCall) + " GP, raise, or fold." };
    s.actedThisStreet = true; s.lastAction = "Check"; t.message = s.name + " checked.";
  } else if (act === "call") {
    const pay = Math.min(toCall, s.stack);
    if (pay > Currency.MAX_BET) return { ok: false, error: "Maximum bet is " + Currency.MAX_BET.toLocaleString("en-US") + " GP (1B) per action." };
    if (seatIdx === 0 && pay > 0) {
      if (t.phase === "preflop" && !t.humanVpipThisHand) { t.humanVpipThisHand = true; t.humanVpipHands++; }
      if (t.phase !== "preflop") t.humanFacedPostBet++;
    }
    s.stack -= pay; s.streetBet += pay; s.totalContributed += pay; t.pot += pay;
    if (s.stack === 0) s.allIn = true;
    s.actedThisStreet = true;
    s.lastAction = pay === 0 ? "Check" : (s.allIn ? "All-In (" + Currency.fmtGp(pay) + ")" : "Call " + Currency.fmtGp(pay));
    t.message = s.name + " " + s.lastAction + ".";
  } else if (act === "allin") {
    const pay = Math.min(s.stack, Currency.MAX_BET);
    if (pay <= 0) return { ok: false, error: "You have no chips left." };
    const prevBet = t.currentBet;
    if (seatIdx === 0 && t.phase !== "preflop" && toCall > 0) t.humanFacedPostBet++;
    s.stack -= pay; s.streetBet += pay; s.totalContributed += pay; t.pot += pay;
    if (s.stack === 0) s.allIn = true;
    s.actedThisStreet = true;
    if (s.streetBet > prevBet) {
      const raiseSize = s.streetBet - prevBet;
      if (raiseSize >= t.minRaise) t.minRaise = raiseSize;
      t.currentBet = s.streetBet; t.raisesThisStreet++;
      notePublicBetOrRaise(t, seatIdx);
      for (const other of t.seats) { if (other && other !== s && other.inHand && !other.folded && !other.allIn) other.actedThisStreet = false; }
    } else if (seatIdx === 0 && t.phase === "preflop" && !t.humanVpipThisHand) {
      t.humanVpipThisHand = true; t.humanVpipHands++;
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
    if (seatIdx === 0 && t.phase !== "preflop" && toCall > 0) t.humanFacedPostBet++;
    const raiseDelta = target - t.currentBet;
    if (raiseDelta >= t.minRaise) t.minRaise = raiseDelta;
    s.stack -= needed; s.streetBet = target; s.totalContributed += needed; t.pot += needed; t.currentBet = target; t.raisesThisStreet++;
    if (s.stack === 0) s.allIn = true;
    s.actedThisStreet = true;
    notePublicBetOrRaise(t, seatIdx);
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
  const human = t.seats[0];
  const view = {
    holeCards: s.holeCards, community: t.community, pot: t.pot, currentBet: t.currentBet,
    streetBet: s.streetBet, minRaise: t.minRaise, stack: s.stack, bigBlind: BIG_BLIND,
    phase: t.phase, activeOpponents, inPosition, raisesThisStreet: t.raisesThisStreet, profile: s.profile,
    tableSize: t.handStartSeated || t.seats.length,
    isSb: seatIdx === t.sbSeat,
    isBb: seatIdx === t.bbSeat,
    humanInPot: Boolean(human && human.inHand && !human.folded),
    humanHands: t.humanHands,
    humanVpipHands: t.humanVpipHands,
    humanPreflopRaiseHands: t.humanPreflopRaiseHands,
    humanFlops: t.humanFlops,
    humanPostBetFlops: t.humanPostBetFlops,
    humanShoveHands: t.humanShoveHands,
    humanFacedPostBet: t.humanFacedPostBet,
    humanFoldedToPostBet: t.humanFoldedToPostBet,
    preflopRaises: t.preflopRaises,
    postflopAggroStreets: t.postflopAggroStreets,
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
  t.humanVpipThisHand = false;
  t.humanRaisedPreflopThisHand = false;
  t.humanPostBetThisHand = false;
  t.humanShovedThisHand = false;
  t.preflopRaises = 0;
  t.postflopAggroStreets = 0;
  t.postflopBetThisStreet = false;
  t.winners = []; t.community = []; t.pot = 0; t.lastPotWon = 0;
  t.currentBet = 0; t.minRaise = BIG_BLIND; t.raisesThisStreet = 0; t.endedByFold = false;
  t.deck = Array.isArray(injectedDeck) ? [...injectedDeck] : Poker.createShuffledDeck();
  for (const s of t.seats) {
    if (!s) continue;
    s.inHand = s.stack >= SMALL_BLIND; s.folded = !s.inHand; s.allIn = false;
    s.actedThisStreet = false; s.streetBet = 0; s.totalContributed = 0; s.holeCards = []; s.lastAction = "";
  }
  const eligible = t.seats.map((s, i) => (s && s.inHand ? i : -1)).filter((i) => i >= 0);
  t.handStartSeated = eligible.length;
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
