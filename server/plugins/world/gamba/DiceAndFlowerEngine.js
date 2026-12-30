"use strict";

const crypto = require("crypto");
const Currency = require("./CasinoCurrency");
const EscrowLedger = require("./EscrowLedger");

const MITHRIL_SEEDS_ID = 299;
const SEEDS_PER_GAME = 5;
const FLOWER_DESPAWN_MS = 12_000;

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

function despawnAllFlowers() {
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
function playHouseFlowerPoker(player, rawBet, { core = null, despawnMs = FLOWER_DESPAWN_MS } = {}) {
  const check = Currency.validateBet(rawBet);
  if (!check.ok) return check;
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

  do {
    playerEval = evaluateFlowerHand(plantFiveFlowers());
    houseEval = evaluateFlowerHand(plantFiveFlowers());
    if (playerEval.rank === houseEval.rank) replants++;
  } while (playerEval.rank === houseEval.rank && replants < maxReplants);

  // Spawn temporary visual flowers on the ground if core is present
  const loc = player?.getLocation?.();
  const px = typeof loc?.getX === "function" ? loc.getX() : (loc?.x ?? 3365);
  const py = typeof loc?.getY === "function" ? loc.getY() : (loc?.y ?? 3263);
  const pz = typeof loc?.getZ === "function" ? loc.getZ() : (loc?.z ?? 0);
  const spawnedA = spawnTemporaryFlowers(core, px, py, pz, playerEval.flowers, 1, 0, despawnMs);
  const spawnedB = spawnTemporaryFlowers(core, px, py - 1, pz, houseEval.flowers, 1, 0, despawnMs);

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

  const replantNote = replants > 0 ? ` (${replants} tie replant${replants > 1 ? "s" : ""})` : "";
  const message = outcome === "win"
    ? `You win${replantNote}! ${playerEval.name} beats House's ${houseEval.name}. Paid ${Currency.fmtGp(payout)} GP!`
    : outcome === "push"
      ? `Repeated ties${replantNote} — ${Currency.fmtGp(payout)} GP refunded.`
      : `House wins${replantNote} with ${houseEval.name} vs your ${playerEval.name}.`;

  releaseHouseEscrow(escrowKey);

  return {
    ok: true,
    result: {
      bet: check.bet,
      outcome,
      payout,
      replants,
      playerHand: playerEval,
      houseHand: houseEval,
      spawnedCount: spawnedA.length + spawnedB.length,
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

function acceptChallenge(player, challengeId, { inZoneCheck, core = null, despawnMs = FLOWER_DESPAWN_MS } = {}) {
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
    do {
      handA = evaluateFlowerHand(plantFiveFlowers());
      handB = evaluateFlowerHand(plantFiveFlowers());
      if (handA.rank === handB.rank) replants++;
    } while (handA.rank === handB.rank && replants < maxReplants);

    const locA = ch.challenger?.getLocation?.();
    const locB = ch.target?.getLocation?.();
    const ax = typeof locA?.getX === "function" ? locA.getX() : (locA?.x ?? 3364);
    const ay = typeof locA?.getY === "function" ? locA.getY() : (locA?.y ?? 3263);
    const az = typeof locA?.getZ === "function" ? locA.getZ() : (locA?.z ?? 0);
    const bx = typeof locB?.getX === "function" ? locB.getX() : (locB?.x ?? 3364);
    const by = typeof locB?.getY === "function" ? locB.getY() : (locB?.y ?? 3262);
    const bz = typeof locB?.getZ === "function" ? locB.getZ() : (locB?.z ?? 0);
    spawnTemporaryFlowers(core, ax, ay, az, handA.flowers, 1, 0, despawnMs);
    spawnTemporaryFlowers(core, bx, by, bz, handB.flowers, 1, 0, despawnMs);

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
        message: `${ch.challengerName} (${handA.name}) beats ${ch.targetName} (${handB.name})${replants ? ` after ${replants} replant${replants > 1 ? "s" : ""}` : ""} — wins ${Currency.fmtGp(pot)} GP!`,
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
        message: `${ch.targetName} (${handB.name}) beats ${ch.challengerName} (${handA.name})${replants ? ` after ${replants} replant${replants > 1 ? "s" : ""}` : ""} — wins ${Currency.fmtGp(pot)} GP!`,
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
        message: `Repeated ties — both players refunded ${Currency.fmtGp(ch.bet)} GP.`,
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

function resetAllDiceAndFlowers() {
  diceHistory.clear();
  activeChallenges.clear();
  challengeEscrow.clear();
  houseEscrow.clear();
  despawnAllFlowers();
  nextChallengeId = 1;
}

module.exports = {
  MITHRIL_SEEDS_ID,
  SEEDS_PER_GAME,
  FLOWER_DESPAWN_MS,
  FLOWER_TABLE,
  FLOWER_TOTAL_WEIGHT,
  FLOWER_HAND_NAMES,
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
    rows.push({ key: "challenge:" + id + ":b", game: e.game, player: e.b, amount: e.bet });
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
