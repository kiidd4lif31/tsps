"use strict";

const crypto = require("crypto");
const Currency = require("./CasinoCurrency");
const EscrowLedger = require("./EscrowLedger");
const Stats = require("./CasinoStatsStore");

const MITHRIL_SEEDS_ID = 299;
const SEEDS_PER_GAME = 5;
const FLOWER_DESPAWN_MS = 12_000;
const PLANT_ANIMATION_ID = 827;
const FLOWER_REVEAL_STEP_MS = 450;
const FLOWER_REPLANT_PAUSE_MS = 650;
const MAX_CLIENT_FLOWER_ROUNDS = 4;

// 4 dedicated Flower Poker lanes along the west & east sides of Emir's Arena front courtyard.
// All tiles verified walkable in the rev-243 cache inside CHALLENGE_ZONE (x=3353..3386, y=3256..3270),
// keeping the entrance (x=3364..3370), center walkway, and Wheel of Fortune (3367, 3265) clear.
const FLOWER_LANES = Object.freeze([
  Object.freeze({ id: 1, name: "Courtyard West Outer", rowA: Object.freeze({ x: 3362, y: 3270 }), rowB: Object.freeze({ x: 3363, y: 3270 }), z: 0, dx: 0, dy: -1 }),
  Object.freeze({ id: 2, name: "Courtyard West Inner", rowA: Object.freeze({ x: 3364, y: 3270 }), rowB: Object.freeze({ x: 3365, y: 3270 }), z: 0, dx: 0, dy: -1 }),
  Object.freeze({ id: 3, name: "Courtyard East Inner", rowA: Object.freeze({ x: 3369, y: 3270 }), rowB: Object.freeze({ x: 3370, y: 3270 }), z: 0, dx: 0, dy: -1 }),
  Object.freeze({ id: 4, name: "Courtyard East Outer", rowA: Object.freeze({ x: 3371, y: 3270 }), rowB: Object.freeze({ x: 3372, y: 3270 }), z: 0, dx: 0, dy: -1 }),
]);

// Exact rev-243 flower weights and ground objects matching server/plugins/items/MithrilSeeds.plugin.js
const FLOWER_TABLE = Object.freeze([
  { id: "MIXED_FLOWERS",    label: "Mixed (Rainbow)", color: "#e879f9", objName: "FLOWERS_12", weight: 150, rare: false },
  { id: "RED_FLOWERS",      label: "Red",             color: "#ef4444", objName: "FLOWERS_7",  weight: 150, rare: false },
  { id: "YELLOW_FLOWERS",   label: "Yellow",          color: "#eab308", objName: "FLOWERS_9",  weight: 150, rare: false },
  { id: "BLUE_FLOWERS",     label: "Blue",            color: "#3b82f6", objName: "FLOWERS_8",  weight: 150, rare: false },
  { id: "ORANGE_FLOWERS",   label: "Orange",          color: "#f97316", objName: "FLOWERS_11", weight: 150, rare: false },
  { id: "PURPLE_FLOWERS",   label: "Purple",          color: "#a855f7", objName: "FLOWERS_10", weight: 148, rare: false },
  { id: "ASSORTED_FLOWERS", label: "Assorted",        color: "#f472b6", objName: "FLOWERS_6",  weight: 100, rare: false },
  { id: "BLACK_FLOWERS",    label: "Black",           color: "#1f2937", objName: "FLOWERS_14", weight: 2,   rare: true  },
  { id: "WHITE_FLOWERS",    label: "White",           color: "#f8fafc", objName: "FLOWERS_13", weight: 1,   rare: true  },
]);
const FLOWER_TOTAL_WEIGHT = FLOWER_TABLE.reduce((sum, f) => sum + f.weight, 0); // 1001

const FLOWER_HAND_NAMES = Object.freeze([
  "Bust",
  "One Pair",
  "Two Pair",
  "Three of a Kind",
  "Full House",
  "Four of a Kind",
  "Five of a Kind",
  "Black/White Auto-Win",
]);

let customRng = null;
const diceHistory = new Map(); // playerKey -> recent rolls
const activeChallenges = new Map(); // challengeId -> challenge
const activeFlowerObjects = new Set(); // { obj, core, timer }
const occupiedLanes = new Map(); // laneId -> { lane, records: Set, timers: Set, revealComplete: boolean, startedAt: number }
let nextChallengeId = 1;

function setRng(fn) {
  customRng = typeof fn === "function" ? fn : null;
}

function randInt(maxExclusive) {
  if (typeof customRng === "function") return customRng(maxExclusive);
  return crypto.randomInt(maxExclusive);
}

function rollD100() {
  return randInt(100) + 1; // 1..100 inclusive
}

// ---- House Dice (55x2) ----

function playHouseDice(player, rawBet) {
  const check = Currency.validateBet(rawBet);
  if (!check.ok) return check;
  const limit = Stats.checkCanWager(player, check.bet);
  if (!limit.ok) return limit;
  const spend = Currency.deductBet(player, check.bet);
  if (!spend.ok) return spend;
  const escrowKey = holdHouseEscrow(player, "house_dice", check.bet);

  const roll = rollD100();
  const win = roll >= 55;
  const payout = win ? check.bet * 2 : 0;
  let paid = { coinsAdded: 0, platinumAdded: 0, bankedGp: 0, pendingGp: 0, totalGp: 0, destination: "none" };
  if (payout > 0) {
    paid = Currency.payoutGpSafe(player, payout);
  }

  const key = Currency.playerKey(player);
  const hist = diceHistory.get(key) || [];
  const entry = {
    roll,
    target: 55,
    win,
    bet: check.bet,
    payout: paid.totalGp,
    message: win
      ? `Rolled ${roll} (55+ wins)! You won ${Currency.fmtGp(payout)} GP!`
      : `Rolled ${roll} (needed 55+). Lost ${Currency.fmtGp(check.bet)} GP.`,
  };
  hist.unshift(entry);
  if (hist.length > 15) hist.length = 15;
  diceHistory.set(key, hist);
  releaseHouseEscrow(escrowKey);

  return { ok: true, result: entry, history: hist };
}

function getDiceHistory(player) {
  return diceHistory.get(Currency.playerKey(player)) || [];
}

// ---- Flower Poker Evaluator & Ground Spawning ----

function pickRandomFlower() {
  let r = randInt(FLOWER_TOTAL_WEIGHT);
  for (const f of FLOWER_TABLE) {
    if (r < f.weight) return f;
    r -= f.weight;
  }
  return FLOWER_TABLE[0];
}

function plantFiveFlowers() {
  const flowers = [];
  for (let i = 0; i < 5; i++) flowers.push(pickRandomFlower());
  return flowers;
}

/**
 * Evaluates a 5-flower hand using standard RSPS Flower Poker ranks:
 * 7 = Black/White Auto-Win (contains BLACK_FLOWERS or WHITE_FLOWERS)
 * 6 = Five of a Kind
 * 5 = Four of a Kind
 * 4 = Full House
 * 3 = Three of a Kind
 * 2 = Two Pair
 * 1 = One Pair
 * 0 = Bust (all 5 different regular colors)
 */
function evaluateFlowerHand(flowers) {
  if (!Array.isArray(flowers) || flowers.length !== 5) {
    throw new Error("evaluateFlowerHand requires exactly 5 flowers");
  }
  const hasRare = flowers.some((f) => f.id === "BLACK_FLOWERS" || f.id === "WHITE_FLOWERS" || f.rare);
  if (hasRare) {
    return { rank: 7, name: FLOWER_HAND_NAMES[7], flowers };
  }

  const counts = new Map();
  for (const f of flowers) {
    const id = typeof f === "string" ? f : f.id;
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  const sorted = [...counts.values()].sort((a, b) => b - a);

  let rank = 0;
  if (sorted[0] === 5) rank = 6;
  else if (sorted[0] === 4) rank = 5;
  else if (sorted[0] === 3 && sorted[1] === 2) rank = 4;
  else if (sorted[0] === 3) rank = 3;
  else if (sorted[0] === 2 && sorted[1] === 2) rank = 2;
  else if (sorted[0] === 2) rank = 1;
  else rank = 0;

  return { rank, name: FLOWER_HAND_NAMES[rank], flowers };
}

function spawnTemporaryFlowers(core, originX, originY, z, flowers, dx = 1, dy = 0, despawnMs = FLOWER_DESPAWN_MS) {
  if (!core?.GameObject || !core?.ObjectManager || !core?.Location || !core?.ObjectIdentifiers) {
    return [];
  }
  const spawned = [];
  for (let i = 0; i < flowers.length; i++) {
    const f = flowers[i];
    const objId = core.ObjectIdentifiers[f.objName];
    if (!objId) continue;
    const loc = new core.Location(originX + dx * i, originY + dy * i, z);
    const obj = new core.GameObject(objId, loc, 10, 0, null);
    try {
      core.ObjectManager.register(obj, true);
      const record = { obj, core, timer: null };
      record.timer = setTimeout(() => {
        despawnFlowerRecord(record);
      }, despawnMs);
      if (typeof record.timer.unref === "function") record.timer.unref();
      activeFlowerObjects.add(record);
      spawned.push(record);
    } catch {
      // ignore spawn failures on mock environments
    }
  }
  return spawned;
}

function despawnFlowerRecord(record) {
  if (!record || !activeFlowerObjects.has(record)) return;
  activeFlowerObjects.delete(record);
  if (record.timer) {
    clearTimeout(record.timer);
    record.timer = null;
  }
  try {
    record.core?.ObjectManager?.deregister?.(record.obj, true);
  } catch {
    // ignore
  }
}

function capFlowerRounds(allRounds, maxRounds = MAX_CLIENT_FLOWER_ROUNDS) {
  if (!Array.isArray(allRounds) || allRounds.length <= maxRounds) {
    return { rounds: Array.isArray(allRounds) ? [...allRounds] : [], truncated: false };
  }
  const keepTies = Math.max(0, maxRounds - 1);
  return {
    rounds: [...allRounds.slice(0, keepTies), allRounds[allRounds.length - 1]],
    truncated: true,
  };
}

function playPlantAnimation(core, player) {
  if (!player || typeof player.performAnimation !== "function") return false;
  try {
    const AnimCtor = core?.Animation;
    const anim = typeof AnimCtor === "function" ? new AnimCtor(PLANT_ANIMATION_ID) : { id: PLANT_ANIMATION_ID };
    player.performAnimation(anim);
    return true;
  } catch {
    return false;
  }
}

function releaseFlowerLane(laneId) {
  const st = occupiedLanes.get(laneId);
  if (!st) return;
  occupiedLanes.delete(laneId);
  for (const t of st.timers) clearTimeout(t);
  st.timers.clear();
  for (const rec of [...st.records]) despawnFlowerRecord(rec);
  st.records.clear();
}

function acquireFlowerLane() {
  for (const lane of FLOWER_LANES) {
    if (!occupiedLanes.has(lane.id)) {
      const state = { lane, records: new Set(), timers: new Set(), revealComplete: false, startedAt: Date.now() };
      occupiedLanes.set(lane.id, state);
      return state;
    }
  }
  // All 4 lanes occupied: preempt the oldest lane whose reveal has already finished (waiting on despawn)
  let oldestFinished = null;
  for (const st of occupiedLanes.values()) {
    if (st.revealComplete && (!oldestFinished || st.startedAt < oldestFinished.startedAt)) {
      oldestFinished = st;
    }
  }
  if (oldestFinished) {
    const lane = oldestFinished.lane;
    releaseFlowerLane(lane.id);
    const state = { lane, records: new Set(), timers: new Set(), revealComplete: false, startedAt: Date.now() };
    occupiedLanes.set(lane.id, state);
    return state;
  }
  return null;
}

function getOccupiedLaneCount() {
  return occupiedLanes.size;
}

function spawnSingleLaneFlower(core, x, y, z, flower, laneState) {
  if (!core?.GameObject || !core?.ObjectManager || !core?.Location || !core?.ObjectIdentifiers || !flower) {
    return null;
  }
  const objId = core.ObjectIdentifiers[flower.objName];
  if (!objId) return null;
  const loc = new core.Location(x, y, z);
  const obj = new core.GameObject(objId, loc, 10, 0, null);
  try {
    core.ObjectManager.register(obj, true);
    const record = { obj, core, timer: null };
    activeFlowerObjects.add(record);
    if (laneState) laneState.records.add(record);
    return record;
  } catch {
    return null;
  }
}

function scheduleLaneFlowerReveal({
  core,
  laneState,
  rounds,
  playerA = null,
  playerB = null,
  despawnMs = FLOWER_DESPAWN_MS,
  revealStepMs = FLOWER_REVEAL_STEP_MS,
  replantPauseMs = FLOWER_REPLANT_PAUSE_MS,
}) {
  if (!laneState || !Array.isArray(rounds) || rounds.length === 0) return 0;
  const lane = laneState.lane;
  const addTimer = (fn, ms) => {
    const t = setTimeout(() => {
      laneState.timers.delete(t);
      if (occupiedLanes.get(lane.id) !== laneState) return;
      fn();
    }, ms);
    if (typeof t.unref === "function") t.unref();
    laneState.timers.add(t);
    return t;
  };

  const clearLaneFlowersOnly = () => {
    for (const rec of [...laneState.records]) despawnFlowerRecord(rec);
    laneState.records.clear();
  };

  const plantStep = (round, i) => {
    playPlantAnimation(core, playerA);
    if (playerB) playPlantAnimation(core, playerB);
    const fA = round.handA?.flowers?.[i];
    const fB = round.handB?.flowers?.[i];
    let count = 0;
    if (fA && spawnSingleLaneFlower(core, lane.rowA.x + lane.dx * i, lane.rowA.y + lane.dy * i, lane.z, fA, laneState)) count++;
    if (fB && spawnSingleLaneFlower(core, lane.rowB.x + lane.dx * i, lane.rowB.y + lane.dy * i, lane.z, fB, laneState)) count++;
    return count;
  };

  const stepMs = Number.isFinite(revealStepMs) ? Math.max(0, revealStepMs) : FLOWER_REVEAL_STEP_MS;
  const pauseMs = Number.isFinite(replantPauseMs) ? Math.max(0, replantPauseMs) : FLOWER_REPLANT_PAUSE_MS;

  if (stepMs === 0) {
    const finalRound = rounds[rounds.length - 1];
    let spawned = 0;
    for (let i = 0; i < 5; i++) spawned += plantStep(finalRound, i);
    laneState.revealComplete = true;
    addTimer(() => releaseFlowerLane(lane.id), despawnMs);
    return spawned;
  }

  let delay = 0;
  let immediateCount = 0;
  rounds.forEach((round, rIdx) => {
    if (rIdx > 0) {
      delay += pauseMs;
      const clearAt = delay;
      addTimer(() => clearLaneFlowersOnly(), clearAt);
    }
    for (let i = 0; i < 5; i++) {
      if (rIdx === 0 && i === 0) {
        immediateCount += plantStep(round, 0);
      } else {
        delay += stepMs;
        const at = delay;
        addTimer(() => plantStep(round, i), at);
      }
    }
  });

  const completeAt = delay + stepMs;
  addTimer(() => {
    laneState.revealComplete = true;
  }, completeAt);
  addTimer(() => {
    releaseFlowerLane(lane.id);
  }, completeAt + despawnMs);

  return immediateCount;
}

function despawnAllFlowers() {
  for (const laneId of [...occupiedLanes.keys()]) {
    releaseFlowerLane(laneId);
  }
  for (const rec of [...activeFlowerObjects]) {
    despawnFlowerRecord(rec);
  }
}

function hasMithrilSeeds(player, count = SEEDS_PER_GAME) {
  const inv = player?.getInventory?.();
  if (!inv) return false;
  return (Number(inv.getAmount?.(MITHRIL_SEEDS_ID)) || 0) >= count;
}

function consumeMithrilSeeds(player, count = SEEDS_PER_GAME) {
  const inv = player?.getInventory?.();
  if (!inv || !hasMithrilSeeds(player, count)) return false;
  inv.delete(MITHRIL_SEEDS_ID, count);
  return true;
}

/**
 * Plays Flower Poker vs the House:
 * - Requires 5 Mithril seeds (item 299) in inventory.
 * - Bet 500K - 1B GP.
 * - Ties automatically replant (house does NOT win ties; no extra seeds charged on replant).
 * - Spawns real temporary ground flowers that despawn automatically.
 */
function playHouseFlowerPoker(player, rawBet, {
  core = null,
  despawnMs = FLOWER_DESPAWN_MS,
  revealStepMs = FLOWER_REVEAL_STEP_MS,
  replantPauseMs = FLOWER_REPLANT_PAUSE_MS,
} = {}) {
  const check = Currency.validateBet(rawBet);
  if (!check.ok) return check;
  const limit = Stats.checkCanWager(player, check.bet);
  if (!limit.ok) return limit;
  if (!hasMithrilSeeds(player, SEEDS_PER_GAME)) {
    return { ok: false, error: `You need at least ${SEEDS_PER_GAME} Mithril seeds (item 299) to play Flower Poker. Buy them from the Casino Cashier!` };
  }
  const spend = Currency.deductBet(player, check.bet);
  if (!spend.ok) return spend;
  consumeMithrilSeeds(player, SEEDS_PER_GAME);
  const escrowKey = holdHouseEscrow(player, "house_flower", check.bet);

  let playerEval;
  let houseEval;
  let replants = 0;
  const maxReplants = 20;
  const allRounds = [];

  do {
    playerEval = evaluateFlowerHand(plantFiveFlowers());
    houseEval = evaluateFlowerHand(plantFiveFlowers());
    const isTie = playerEval.rank === houseEval.rank;
    allRounds.push({ roundIndex: allRounds.length, handA: playerEval, handB: houseEval, isTie });
    if (isTie) replants++;
  } while (playerEval.rank === houseEval.rank && replants < maxReplants);

  const { rounds: clientRounds, truncated: roundsTruncated } = capFlowerRounds(allRounds);

  // Settle payout immediately on server (animations are cosmetic only)
  let outcome;
  let payout = 0;
  if (playerEval.rank > houseEval.rank) {
    outcome = "win";
    payout = check.bet * 2;
    Currency.payoutGpSafe(player, payout);
  } else if (playerEval.rank === houseEval.rank) {
    outcome = "push";
    payout = check.bet;
    Currency.payoutGpSafe(player, payout);
  } else {
    outcome = "lose";
    payout = 0;
  }

  releaseHouseEscrow(escrowKey);

  // Cosmetic dedicated lane + staged world planting animation (never blocks or alters settlement)
  const laneState = acquireFlowerLane();
  const laneBusy = !laneState;
  let spawnedCount = 0;
  if (laneState) {
    spawnedCount = scheduleLaneFlowerReveal({
      core,
      laneState,
      rounds: clientRounds,
      playerA: player,
      playerB: null,
      despawnMs,
      revealStepMs,
      replantPauseMs,
    });
  } else {
    playPlantAnimation(core, player);
  }

  const replantNote = replants > 0 ? ` (${replants} tie replant${replants > 1 ? "s" : ""})` : "";
  const laneNote = laneBusy ? " (All 4 courtyard lanes busy — showing in modal)" : "";
  const message = outcome === "win"
    ? `You win${replantNote}! ${playerEval.name} beats House's ${houseEval.name}. Paid ${Currency.fmtGp(payout)} GP!${laneNote}`
    : outcome === "push"
      ? `Repeated ties${replantNote} — ${Currency.fmtGp(payout)} GP refunded.${laneNote}`
      : `House wins${replantNote} with ${houseEval.name} vs your ${playerEval.name}.${laneNote}`;

  return {
    ok: true,
    result: {
      bet: check.bet,
      outcome,
      payout,
      replants,
      rounds: clientRounds.map((r) => ({
        roundIndex: r.roundIndex,
        playerHand: r.handA,
        houseHand: r.handB,
        isTie: r.isTie,
      })),
      roundsTruncated,
      lane: laneState ? laneState.lane : null,
      laneBusy,
      plantAnimationId: PLANT_ANIMATION_ID,
      playerHand: playerEval,
      houseHand: houseEval,
      spawnedCount,
      message,
    },
  };
}

// ---- Arena-Only PvP Challenge System (Dice & Flower Poker) ----

function displayName(player) {
  return String(player?.getUsername?.() ?? player?.getName?.() ?? "Player");
}

function createChallenge(challenger, target, { game = "dice", bet = Currency.MIN_BET, inZoneCheck } = {}) {
  if (!challenger || !target || challenger === target) {
    return { ok: false, error: "Invalid challenge target." };
  }
  if (typeof inZoneCheck === "function") {
    if (!inZoneCheck(challenger)) {
      return { ok: false, error: "You must be inside the Casino Challenge Zone to challenge another player." };
    }
    if (!inZoneCheck(target)) {
      return { ok: false, error: `${displayName(target)} must be inside the Casino Challenge Zone to be challenged.` };
    }
  }
  if (game !== "dice" && game !== "flower_poker") {
    return { ok: false, error: "Choose either Dice or Flower Poker." };
  }
  const betCheck = Currency.validateBet(bet);
  if (!betCheck.ok) return betCheck;
  const limitA = Stats.checkCanWager(challenger, betCheck.bet);
  if (!limitA.ok) return limitA;
  const limitB = Stats.checkCanWager(target, betCheck.bet);
  if (!limitB.ok) return { ok: false, error: `${displayName(target)} cannot accept a wager right now (paused or daily loss limit).` };

  const balA = Currency.getBalance(challenger);
  if (balA.totalGp < betCheck.bet) {
    return { ok: false, error: `Insufficient funds for a ${Currency.fmtGp(betCheck.bet)} GP challenge.` };
  }
  if (game === "flower_poker" && !hasMithrilSeeds(challenger, SEEDS_PER_GAME)) {
    return { ok: false, error: `You need ${SEEDS_PER_GAME} Mithril seeds (item 299) for Flower Poker.` };
  }

  // Cancel any existing pending challenge from the same challenger
  cancelChallengesFor(challenger, "Replaced by a new challenge.");

  const id = nextChallengeId++;
  const challenge = {
    id,
    game,
    bet: betCheck.bet,
    challenger,
    challengerKey: Currency.playerKey(challenger),
    challengerName: displayName(challenger),
    target,
    targetKey: Currency.playerKey(target),
    targetName: displayName(target),
    challengerAccepted: true, // challenger created & confirmed it
    targetAccepted: false,
    status: "pending", // "pending" | "resolved" | "cancelled"
    createdAt: Date.now(),
    result: null,
  };
  activeChallenges.set(id, challenge);
  return { ok: true, challenge };
}

function acceptChallenge(player, challengeId, {
  inZoneCheck,
  core = null,
  despawnMs = FLOWER_DESPAWN_MS,
  revealStepMs = FLOWER_REVEAL_STEP_MS,
  replantPauseMs = FLOWER_REPLANT_PAUSE_MS,
} = {}) {
  const ch = activeChallenges.get(Number(challengeId));
  if (!ch || ch.status !== "pending") {
    return { ok: false, error: "That challenge is no longer active." };
  }
  const key = Currency.playerKey(player);
  if (key !== ch.challengerKey && key !== ch.targetKey) {
    return { ok: false, error: "You are not part of this challenge." };
  }

  // Enforce server-side Challenge Zone for BOTH players on accept
  if (typeof inZoneCheck === "function") {
    if (!inZoneCheck(ch.challenger) || !inZoneCheck(ch.target)) {
      ch.status = "cancelled";
      activeChallenges.delete(ch.id);
      return { ok: false, error: "Challenge cancelled — both players must stay inside the Casino Challenge Zone." };
    }
  }

  if (key === ch.challengerKey) ch.challengerAccepted = true;
  if (key === ch.targetKey) ch.targetAccepted = true;

  if (!ch.challengerAccepted || !ch.targetAccepted) {
    return { ok: true, waiting: true, challenge: ch };
  }

  // Both accepted! Verify seeds (if Flower Poker) & atomically escrow both bets
  if (ch.game === "flower_poker") {
    if (!hasMithrilSeeds(ch.challenger, SEEDS_PER_GAME)) {
      ch.status = "cancelled";
      activeChallenges.delete(ch.id);
      return { ok: false, error: `${ch.challengerName} does not have ${SEEDS_PER_GAME} Mithril seeds.` };
    }
    if (!hasMithrilSeeds(ch.target, SEEDS_PER_GAME)) {
      ch.status = "cancelled";
      activeChallenges.delete(ch.id);
      return { ok: false, error: `${ch.targetName} does not have ${SEEDS_PER_GAME} Mithril seeds.` };
    }
  }

  const limA = Stats.checkCanWager(ch.challenger, ch.bet);
  const limB = Stats.checkCanWager(ch.target, ch.bet);
  if (!limA.ok || !limB.ok) {
    ch.status = "cancelled";
    activeChallenges.delete(ch.id);
    return { ok: false, error: "Challenge cancelled — a player is paused or at their daily loss limit." };
  }

  const spendA = Currency.deductBet(ch.challenger, ch.bet);
  if (!spendA.ok) {
    ch.status = "cancelled";
    activeChallenges.delete(ch.id);
    return { ok: false, error: `${ch.challengerName}: ${spendA.error}` };
  }

  const spendB = Currency.deductBet(ch.target, ch.bet);
  if (!spendB.ok) {
    // Refund A immediately so zero funds are lost or trapped
    Currency.payoutGpSafe(ch.challenger, ch.bet);
    ch.status = "cancelled";
    activeChallenges.delete(ch.id);
    return { ok: false, error: `${ch.targetName}: ${spendB.error}` };
  }

  challengeEscrow.set(ch.id, {
    game: ch.game === "dice" ? "pvp_dice" : "pvp_flower",
    a: ch.challengerKey,
    b: ch.targetKey,
    bet: ch.bet,
  });
  EscrowLedger.sync();

  const pot = ch.bet * 2;
  let result;

  if (ch.game === "dice") {
    let rollA;
    let rollB;
    let rerolls = 0;
    const maxRerolls = 20;
    do {
      rollA = rollD100();
      rollB = rollD100();
      if (rollA === rollB) rerolls++;
    } while (rollA === rollB && rerolls < maxRerolls);

    if (rollA > rollB) {
      Currency.payoutGpSafe(ch.challenger, pot);
      result = {
        game: "dice",
        bet: ch.bet,
        pot,
        winnerKey: ch.challengerKey,
        winnerName: ch.challengerName,
        rollA,
        rollB,
        rerolls,
        message: `${ch.challengerName} rolled ${rollA} vs ${ch.targetName}'s ${rollB}${rerolls ? ` (${rerolls} tie re-roll${rerolls > 1 ? "s" : ""})` : ""} — ${ch.challengerName} wins ${Currency.fmtGp(pot)} GP!`,
      };
    } else if (rollB > rollA) {
      Currency.payoutGpSafe(ch.target, pot);
      result = {
        game: "dice",
        bet: ch.bet,
        pot,
        winnerKey: ch.targetKey,
        winnerName: ch.targetName,
        rollA,
        rollB,
        rerolls,
        message: `${ch.targetName} rolled ${rollB} vs ${ch.challengerName}'s ${rollA}${rerolls ? ` (${rerolls} tie re-roll${rerolls > 1 ? "s" : ""})` : ""} — ${ch.targetName} wins ${Currency.fmtGp(pot)} GP!`,
      };
    } else {
      Currency.payoutGpSafe(ch.challenger, ch.bet);
      Currency.payoutGpSafe(ch.target, ch.bet);
      result = {
        game: "dice",
        bet: ch.bet,
        pot,
        winnerKey: null,
        winnerName: "Tie (Refunded)",
        rollA,
        rollB,
        rerolls,
        message: `Repeated ties — both players refunded ${Currency.fmtGp(ch.bet)} GP.`,
      };
    }
  } else {
    // PvP Flower Poker
    consumeMithrilSeeds(ch.challenger, SEEDS_PER_GAME);
    consumeMithrilSeeds(ch.target, SEEDS_PER_GAME);

    let handA;
    let handB;
    let replants = 0;
    const maxReplants = 20;
    const allRounds = [];
    do {
      handA = evaluateFlowerHand(plantFiveFlowers());
      handB = evaluateFlowerHand(plantFiveFlowers());
      const isTie = handA.rank === handB.rank;
      allRounds.push({ roundIndex: allRounds.length, handA, handB, isTie });
      if (isTie) replants++;
    } while (handA.rank === handB.rank && replants < maxReplants);

    const { rounds: clientRounds, truncated: roundsTruncated } = capFlowerRounds(allRounds);

    // Settle payout immediately on server (cosmetic lane reveal cannot alter outcome)
    const laneState = acquireFlowerLane();
    const laneBusy = !laneState;
    if (laneState) {
      scheduleLaneFlowerReveal({
        core,
        laneState,
        rounds: clientRounds,
        playerA: ch.challenger,
        playerB: ch.target,
        despawnMs,
        revealStepMs,
        replantPauseMs,
      });
    } else {
      playPlantAnimation(core, ch.challenger);
      playPlantAnimation(core, ch.target);
    }

    const commonMeta = {
      rounds: clientRounds,
      roundsTruncated,
      lane: laneState ? laneState.lane : null,
      laneBusy,
      plantAnimationId: PLANT_ANIMATION_ID,
    };
    const laneNote = laneBusy ? " (All 4 courtyard lanes busy — showing in modal)" : "";

    if (handA.rank > handB.rank) {
      Currency.payoutGpSafe(ch.challenger, pot);
      result = {
        game: "flower_poker",
        bet: ch.bet,
        pot,
        winnerKey: ch.challengerKey,
        winnerName: ch.challengerName,
        handA,
        handB,
        replants,
        ...commonMeta,
        message: `${ch.challengerName} (${handA.name}) beats ${ch.targetName} (${handB.name})${replants ? ` after ${replants} replant${replants > 1 ? "s" : ""}` : ""} — wins ${Currency.fmtGp(pot)} GP!${laneNote}`,
      };
    } else if (handB.rank > handA.rank) {
      Currency.payoutGpSafe(ch.target, pot);
      result = {
        game: "flower_poker",
        bet: ch.bet,
        pot,
        winnerKey: ch.targetKey,
        winnerName: ch.targetName,
        handA,
        handB,
        replants,
        ...commonMeta,
        message: `${ch.targetName} (${handB.name}) beats ${ch.challengerName} (${handA.name})${replants ? ` after ${replants} replant${replants > 1 ? "s" : ""}` : ""} — wins ${Currency.fmtGp(pot)} GP!${laneNote}`,
      };
    } else {
      Currency.payoutGpSafe(ch.challenger, ch.bet);
      Currency.payoutGpSafe(ch.target, ch.bet);
      result = {
        game: "flower_poker",
        bet: ch.bet,
        pot,
        winnerKey: null,
        winnerName: "Tie (Refunded)",
        handA,
        handB,
        replants,
        ...commonMeta,
        message: `Repeated ties — both players refunded ${Currency.fmtGp(ch.bet)} GP.${laneNote}`,
      };
    }
  }

  challengeEscrow.delete(ch.id);
  EscrowLedger.sync();
  ch.status = "resolved";
  ch.result = result;
  activeChallenges.delete(ch.id);
  return { ok: true, resolved: true, challenge: ch, result };
}

function declineChallenge(player, challengeId) {
  const ch = activeChallenges.get(Number(challengeId));
  if (!ch || ch.status !== "pending") return { ok: false, error: "No pending challenge." };
  const key = Currency.playerKey(player);
  if (key !== ch.challengerKey && key !== ch.targetKey) return { ok: false, error: "Not part of this challenge." };
  ch.status = "cancelled";
  activeChallenges.delete(ch.id);
  return { ok: true, challenge: ch };
}

function cancelChallengesFor(player, reason = "Player left the Challenge Zone.") {
  const key = Currency.playerKey(player);
  const cancelled = [];
  for (const [id, ch] of [...activeChallenges.entries()]) {
    if (ch.challengerKey === key || ch.targetKey === key) {
      ch.status = "cancelled";
      activeChallenges.delete(id);
      cancelled.push({ challenge: ch, reason });
    }
  }
  return cancelled;
}

function serializeChallenge(ch) {
  if (!ch) return null;
  return {
    id: ch.id,
    game: ch.game,
    bet: ch.bet,
    challengerName: ch.challengerName,
    targetName: ch.targetName,
    challengerAccepted: ch.challengerAccepted,
    targetAccepted: ch.targetAccepted,
    status: ch.status,
    result: ch.result,
  };
}

// ---- Open Challenge Board (Dice & Flower Poker, zone-gated & server-escrowed) ----

const BOARD_MAX_LISTINGS = 20;
const BOARD_EXPIRY_MS = 180_000; // 3 minutes
const openBoardListings = new Map(); // id -> { id, game, bet, poster, posterKey, posterName, createdAt, expiresAt }
let nextBoardId = 1;

function serializeBoardListing(item) {
  return {
    id: item.id,
    game: item.game,
    bet: item.bet,
    posterName: item.posterName,
    createdAt: item.createdAt,
    expiresAt: item.expiresAt,
  };
}

function purgeExpiredBoardListings(nowMs = Date.now()) {
  const expired = [];
  for (const [id, item] of openBoardListings.entries()) {
    if (item.expiresAt <= nowMs) {
      openBoardListings.delete(id);
      challengeEscrow.delete(`board:${id}`);
      Currency.payoutGpSafe(item.poster, item.bet);
      expired.push(item);
    }
  }
  if (expired.length > 0) EscrowLedger.sync();
  return expired;
}

function listBoardChallenges(nowMs = Date.now()) {
  purgeExpiredBoardListings(nowMs);
  return Array.from(openBoardListings.values()).map(serializeBoardListing);
}

function postBoardChallenge(poster, { game, bet, inZoneCheck } = {}) {
  purgeExpiredBoardListings();
  if (!poster) return { ok: false, error: "Invalid player." };
  if (game !== "dice" && game !== "flower_poker") {
    return { ok: false, error: "Board game must be Dice or Flower Poker." };
  }
  if (typeof inZoneCheck === "function" && !inZoneCheck(poster)) {
    return { ok: false, error: "You must be inside the Casino Challenge Zone to post an open challenge." };
  }
  const check = Currency.validateBet(bet);
  if (!check.ok) return check;
  const limit = Stats.checkCanWager(poster, check.bet);
  if (!limit.ok) return limit;

  const posterKey = Currency.playerKey(poster);
  for (const existing of openBoardListings.values()) {
    if (existing.posterKey === posterKey) {
      return { ok: false, error: "You already have an open challenge on the board. Cancel it first." };
    }
  }
  if (openBoardListings.size >= BOARD_MAX_LISTINGS) {
    return { ok: false, error: "The challenge board is full (max 20 open listings)." };
  }
  if (game === "flower_poker" && !hasMithrilSeeds(poster, SEEDS_PER_GAME)) {
    return { ok: false, error: `You need ${SEEDS_PER_GAME} Mithril seeds to post a Flower Poker challenge.` };
  }

  // Escrow poster's bet immediately so they cannot spend/drop it before someone accepts
  const spend = Currency.deductBet(poster, check.bet);
  if (!spend.ok) return spend;

  const id = nextBoardId++;
  const now = Date.now();
  const item = {
    id,
    game,
    bet: check.bet,
    poster,
    posterKey,
    posterName: String(poster.getUsername?.() ?? poster.getName?.() ?? "Player"),
    createdAt: now,
    expiresAt: now + BOARD_EXPIRY_MS,
  };
  openBoardListings.set(id, item);
  challengeEscrow.set(`board:${id}`, {
    game: game === "dice" ? "board_dice" : "board_flower",
    a: posterKey,
    b: "",
    bet: check.bet,
  });
  EscrowLedger.sync();

  return { ok: true, listing: serializeBoardListing(item) };
}

function cancelBoardChallenge(player, rawId, reason = "Cancelled.") {
  const id = Number(rawId);
  const item = openBoardListings.get(id);
  if (!item) return { ok: false, error: "Open challenge not found or already taken." };
  const key = Currency.playerKey(player);
  if (item.posterKey !== key) return { ok: false, error: "You can only cancel your own listing." };

  openBoardListings.delete(id);
  challengeEscrow.delete(`board:${id}`);
  Currency.payoutGpSafe(item.poster, item.bet);
  EscrowLedger.sync();
  return { ok: true, listing: serializeBoardListing(item), reason };
}

function cancelBoardChallengesFor(player, reason = "Left zone.") {
  const key = Currency.playerKey(player);
  const removed = [];
  for (const [id, item] of openBoardListings.entries()) {
    if (item.posterKey === key) {
      openBoardListings.delete(id);
      challengeEscrow.delete(`board:${id}`);
      Currency.payoutGpSafe(item.poster, item.bet);
      removed.push({ listing: serializeBoardListing(item), reason });
    }
  }
  if (removed.length > 0) EscrowLedger.sync();
  return removed;
}

function acceptBoardChallenge(acceptor, rawId, {
  inZoneCheck,
  core = null,
  despawnMs = FLOWER_DESPAWN_MS,
  revealStepMs = FLOWER_REVEAL_STEP_MS,
  replantPauseMs = FLOWER_REPLANT_PAUSE_MS,
} = {}) {
  purgeExpiredBoardListings();
  const id = Number(rawId);
  const item = openBoardListings.get(id);
  if (!item) return { ok: false, error: "Open challenge not found or expired." };

  const acceptorKey = Currency.playerKey(acceptor);
  if (acceptorKey === item.posterKey) {
    return { ok: false, error: "You cannot accept your own open challenge." };
  }
  if (typeof inZoneCheck === "function") {
    if (!inZoneCheck(acceptor)) {
      return { ok: false, error: "You must be inside the Casino Challenge Zone to accept." };
    }
    if (!inZoneCheck(item.poster)) {
      openBoardListings.delete(id);
      challengeEscrow.delete(`board:${id}`);
      Currency.payoutGpSafe(item.poster, item.bet);
      EscrowLedger.sync();
      return { ok: false, error: `${item.posterName} left the Challenge Zone; listing refunded.` };
    }
  }

  if (item.game === "flower_poker") {
    if (!hasMithrilSeeds(item.poster, SEEDS_PER_GAME)) {
      openBoardListings.delete(id);
      challengeEscrow.delete(`board:${id}`);
      Currency.payoutGpSafe(item.poster, item.bet);
      EscrowLedger.sync();
      return { ok: false, error: `${item.posterName} no longer has ${SEEDS_PER_GAME} Mithril seeds; listing refunded.` };
    }
    if (!hasMithrilSeeds(acceptor, SEEDS_PER_GAME)) {
      return { ok: false, error: `You need ${SEEDS_PER_GAME} Mithril seeds to accept a Flower Poker challenge.` };
    }
  }

  const limAcc = Stats.checkCanWager(acceptor, item.bet);
  if (!limAcc.ok) return limAcc;

  const spendB = Currency.deductBet(acceptor, item.bet);
  if (!spendB.ok) return spendB;

  // Claim listing atomically (poster's bet is already escrowed)
  openBoardListings.delete(id);
  challengeEscrow.delete(`board:${id}`);

  const chId = nextChallengeId++;
  const acceptorName = String(acceptor.getUsername?.() ?? acceptor.getName?.() ?? "Player");
  const ch = {
    id: chId,
    game: item.game,
    bet: item.bet,
    challenger: item.poster,
    challengerKey: item.posterKey,
    challengerName: item.posterName,
    target: acceptor,
    targetKey: acceptorKey,
    targetName: acceptorName,
    createdAt: Date.now(),
    status: "settled",
    result: null,
  };

  const pot = item.bet * 2; // 0% PvP fee
  let result;

  if (item.game === "dice") {
    let rollA;
    let rollB;
    let rerolls = 0;
    const maxRerolls = 20;
    do {
      rollA = rollD100();
      rollB = rollD100();
      if (rollA === rollB) rerolls++;
    } while (rollA === rollB && rerolls < maxRerolls);
    const winner = rollA >= rollB ? ch.challenger : ch.target;
    const winnerKey = Currency.playerKey(winner);
    const winnerName = winner === ch.challenger ? ch.challengerName : ch.targetName;
    Currency.payoutGpSafe(winner, pot);
    result = {
      game: "dice",
      bet: item.bet,
      pot,
      winnerKey,
      winnerName,
      rollA,
      rollB,
      rerolls,
      message: `${ch.challengerName} rolled ${rollA} vs ${ch.targetName}'s ${rollB}${rerolls ? ` (${rerolls} tie reroll${rerolls > 1 ? "s" : ""})` : ""} — ${winnerName} wins ${Currency.fmtGp(pot)} GP!`,
    };
  } else {
    consumeMithrilSeeds(ch.challenger, SEEDS_PER_GAME);
    consumeMithrilSeeds(ch.target, SEEDS_PER_GAME);
    let handA;
    let handB;
    let replants = 0;
    const maxReplants = 12;
    const allRounds = [];
    do {
      handA = evaluateFlowerHand(plantFiveFlowers());
      handB = evaluateFlowerHand(plantFiveFlowers());
      const tie = handA.rank === handB.rank;
      allRounds.push({ round: allRounds.length + 1, challengerHand: handA, targetHand: handB, tie });
      if (tie) replants++;
    } while (handA.rank === handB.rank && replants < maxReplants);

    const { rounds: clientRounds, truncated: roundsTruncated } = capFlowerRounds(allRounds);
    const winner = handA.rank >= handB.rank ? ch.challenger : ch.target;
    const winnerKey = Currency.playerKey(winner);
    const winnerName = winner === ch.challenger ? ch.challengerName : ch.targetName;
    Currency.payoutGpSafe(winner, pot);

    const laneState = acquireFlowerLane();
    const laneBusy = !laneState;
    if (laneState) {
      scheduleLaneFlowerReveal({
        core,
        laneState,
        rounds: clientRounds,
        playerA: ch.challenger,
        playerB: ch.target,
        despawnMs,
        revealStepMs,
        replantPauseMs,
      });
    } else {
      playPlantAnimation(core, ch.challenger);
      playPlantAnimation(core, ch.target);
    }

    result = {
      game: "flower_poker",
      bet: item.bet,
      pot,
      winnerKey,
      winnerName,
      challengerHand: handA,
      targetHand: handB,
      replants,
      rounds: clientRounds,
      roundsTruncated,
      lane: laneState ? { id: laneState.lane.id, label: laneState.lane.name } : null,
      laneBusy,
      plantAnimationId: PLANT_ANIMATION_ID,
      message: `${ch.challengerName} (${handA.name}) vs ${ch.targetName} (${handB.name})${replants ? ` (${replants} replant${replants > 1 ? "s" : ""})` : ""} — ${winnerName} wins ${Currency.fmtGp(pot)} GP!`,
    };
  }

  ch.result = result;
  EscrowLedger.sync();
  return { ok: true, challenge: ch };
}

function refundAllBoardEscrow() {
  let refunded = 0;
  for (const [id, item] of openBoardListings.entries()) {
    openBoardListings.delete(id);
    challengeEscrow.delete(`board:${id}`);
    Currency.payoutGpSafe(item.poster, item.bet);
    refunded++;
  }
  if (refunded > 0) EscrowLedger.sync();
  return refunded;
}

function resetAllDiceAndFlowers() {
  diceHistory.clear();
  activeChallenges.clear();
  openBoardListings.clear();
  challengeEscrow.clear();
  houseEscrow.clear();
  despawnAllFlowers();
  nextChallengeId = 1;
}

module.exports = {
  MITHRIL_SEEDS_ID,
  SEEDS_PER_GAME,
  FLOWER_DESPAWN_MS,
  PLANT_ANIMATION_ID,
  FLOWER_REVEAL_STEP_MS,
  FLOWER_REPLANT_PAUSE_MS,
  MAX_CLIENT_FLOWER_ROUNDS,
  FLOWER_LANES,
  FLOWER_TABLE,
  FLOWER_TOTAL_WEIGHT,
  FLOWER_HAND_NAMES,
  capFlowerRounds,
  acquireFlowerLane,
  releaseFlowerLane,
  getOccupiedLaneCount,
  setRng,
  rollD100,
  playHouseDice,
  getDiceHistory,
  pickRandomFlower,
  plantFiveFlowers,
  evaluateFlowerHand,
  spawnTemporaryFlowers,
  despawnAllFlowers,
  hasMithrilSeeds,
  consumeMithrilSeeds,
  playHouseFlowerPoker,
  createChallenge,
  acceptChallenge,
  declineChallenge,
  cancelChallengesFor,
  serializeChallenge,
  getActiveChallenges: () => activeChallenges,
  getActiveFlowerCount: () => activeFlowerObjects.size,
  BOARD_MAX_LISTINGS,
  listBoardChallenges,
  postBoardChallenge,
  cancelBoardChallenge,
  cancelBoardChallengesFor,
  acceptBoardChallenge,
  refundAllBoardEscrow,
  resetAllDiceAndFlowers,
};

// ---- Crash-recovery escrow (EscrowLedger) ----
// PvP challenges resolve synchronously, so their escrow is journaled explicitly between the
// deductions and the payouts. House dice / house flower poker also settle synchronously.
const challengeEscrow = new Map(); // challengeId -> { game, a, b, bet }
const houseEscrow = new Map(); // key -> { game, player, amount }

function challengeEscrowSnapshot() {
  const rows = [];
  for (const [id, e] of challengeEscrow.entries()) {
    rows.push({ key: "challenge:" + id + ":a", game: e.game, player: e.a, amount: e.bet });
    if (e.b) rows.push({ key: "challenge:" + id + ":b", game: e.game, player: e.b, amount: e.bet });
  }
  return rows;
}
function houseEscrowSnapshot() {
  return [...houseEscrow.entries()].map(([k, e]) => ({ key: k, game: e.game, player: e.player, amount: e.amount }));
}
EscrowLedger.registerProvider("challenge", challengeEscrowSnapshot);
EscrowLedger.registerProvider("house", houseEscrowSnapshot);

function holdHouseEscrow(player, game, amount) {
  const key = "house:" + game + ":" + Currency.playerKey(player);
  houseEscrow.set(key, { game, player: String(Currency.playerKey(player)).toLowerCase(), amount });
  EscrowLedger.sync();
  return key;
}
function releaseHouseEscrow(key) {
  houseEscrow.delete(key);
  EscrowLedger.sync();
}
