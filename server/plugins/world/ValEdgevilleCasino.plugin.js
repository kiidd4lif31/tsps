/**
 * Val (MAR-160): Edgeville Casino — Blackjack & Roulette tables in the house immediately west of Edgeville bank.
 *
 * Switch "Val:edgevilleCasino": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 *
 * When enabled:
 * - Clears all interior furniture/clutter (type >= 4) and NPCs (including Doris, 4808) inside the house
 *   immediately west of Edgeville bank: x=3077..3081, y=3489..3496, z=0, leaving exterior walls (type 0..3)
 *   and the front door at (3079, 3497) intact.
 * - Spawns two custom casino tables inside the cleared house:
 *     * Blackjack Table (custom loc 65002, baseId 39896) at (3078, 3492, 0)
 *     * Roulette Table  (custom loc 65003, baseId 39892) at (3080, 3492, 0)
 * - Clicking either table opens its dedicated client UI via plugin_message channel "val-casino".
 * - Bet limits strictly enforced server-side: 500,000 gp min, 1,000,000,000 gp max.
 * - Accepts Coins (995) and Platinum tokens (13204, 1,000 gp each) and pays large wins safely in
 *   Platinum tokens so payouts never overflow 32-bit signed int (2,147,483,647).
 */

const crypto = require("crypto");

const SWITCH = "Val:edgevilleCasino";
const CHANNEL = "val-casino";

const COINS = 995;
const PLATINUM_TOKEN = 13204;
const GP_PER_TOKEN = 1000;
const MAX_STACK = 2_147_483_647;

const MIN_BET = 500_000;
const MAX_BET = 1_000_000_000;

const HOUSE_INTERIOR = Object.freeze({ minX: 3077, maxX: 3081, minY: 3489, maxY: 3496, z: 0 });
const HOUSE_DOOR = Object.freeze({ x: 3079, y: 3497, z: 0 });
const HOUSE_CENTER = Object.freeze({ x: 3079, y: 3492, z: 0 });
const DORIS_NPC_ID = 4808;

const BLACKJACK_TABLE_ID = 65002;
const BLACKJACK_TABLE_NAME = "Blackjack Table";
const BLACKJACK_TABLE = Object.freeze({ x: 3078, y: 3492, z: 0, type: 10, face: 0 });

const ROULETTE_TABLE_ID = 65003;
const ROULETTE_TABLE_NAME = "Roulette Table";
const ROULETTE_TABLE = Object.freeze({ x: 3080, y: 3492, z: 0, type: 10, face: 0 });

const SUITS = Object.freeze(["S", "H", "D", "C"]);
const RANKS = Object.freeze(["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"]);

const RED_NUMBERS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18,
  19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

const ROULETTE_BET_TYPES = new Set([
  "red", "black", "even", "odd", "low", "high",
  "dozen1", "dozen2", "dozen3", "green", "straight",
]);

let api = null;
let customRng = null; // optional (maxExclusive) => int in [0, maxExclusive - 1] for deterministic tests
const blackjackSessions = new Map(); // playerKey -> session
const rouletteHistory = new Map();   // playerKey -> recent spins[]

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
    } catch {
      return null;
    }
  }
}

function getEncodePluginMessage() {
  if (api?.core?.encodePluginMessage) return api.core.encodePluginMessage;
  try {
    return require("../../dist/net/protocol/ClientProtocol").encodePluginMessage;
  } catch {
    try {
      return require("../../src/main/typescript/elvarg/net/protocol/ClientProtocol").encodePluginMessage;
    } catch {
      return null;
    }
  }
}

function isEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function randInt(maxExclusive) {
  if (typeof customRng === "function") return customRng(maxExclusive);
  return crypto.randomInt(maxExclusive);
}

function fmtGp(n) {
  const v = Math.floor(Number(n) || 0);
  if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(v % 1_000_000_000 === 0 ? 0 : 2) + "B";
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 2) + "M";
  if (v >= 1_000) return (v / 1_000).toFixed(v % 1_000 === 0 ? 0 : 1) + "K";
  return v.toLocaleString("en-US");
}

function playerKey(player) {
  const name = player?.getUsername?.() ?? player?.getName?.();
  if (name) return String(name).toLowerCase();
  return player;
}

function sendCasinoPacket(player, payload) {
  const encode = getEncodePluginMessage();
  const session = player?.getSession?.();
  if (encode && session?.sendClientPacket) {
    session.sendClientPacket(encode(CHANNEL, payload));
    return true;
  }
  if (typeof player?._onCasinoPacket === "function") {
    player._onCasinoPacket(payload);
    return true;
  }
  return false;
}

// --- House clearing & table spawning ---
function isInsideHouse(x, y, z) {
  return z === HOUSE_INTERIOR.z
    && x >= HOUSE_INTERIOR.minX && x <= HOUSE_INTERIOR.maxX
    && y >= HOUSE_INTERIOR.minY && y <= HOUSE_INTERIOR.maxY;
}

function isNearCasino(player) {
  const loc = player?.getLocation?.();
  if (!loc) return true;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z;
  if (z !== HOUSE_CENTER.z) return false;
  return Math.max(Math.abs(x - HOUSE_CENTER.x), Math.abs(y - HOUSE_CENTER.y)) <= 12;
}

function canSpawnNpc(event) {
  if (!isEnabled()) return true;
  const npc = event?.npc ?? event;
  const id = typeof npc?.getId === "function" ? npc.getId() : npc?.id;
  const pos = npc?.getSpawnPosition?.() ?? npc?.getLocation?.() ?? event?.location;
  if (!pos) return true;
  const x = typeof pos.getX === "function" ? pos.getX() : pos.x;
  const y = typeof pos.getY === "function" ? pos.getY() : pos.y;
  const z = typeof pos.getZ === "function" ? pos.getZ() : pos.z;
  if (id === DORIS_NPC_ID && isInsideHouse(x, y, z)) return false;
  if (isInsideHouse(x, y, z)) return false;
  return true;
}

function clearHouseAndSpawnTables(core) {
  if (!isEnabled() || !core) return { clearedObjects: 0, clearedNpcs: 0, spawned: false };
  const { GameObject, Location, ObjectManager, RegionManager, MapObjects, World } = core;

  if (RegionManager?.loadMapFiles) {
    RegionManager.loadMapFiles(HOUSE_CENTER.x, HOUSE_CENTER.y);
  }

  let clearedObjects = 0;
  if (MapObjects && ObjectManager && Location) {
    for (let x = HOUSE_INTERIOR.minX; x <= HOUSE_INTERIOR.maxX; x++) {
      for (let y = HOUSE_INTERIOR.minY; y <= HOUSE_INTERIOR.maxY; y++) {
        const list = [...(MapObjects.getObjectsAt(new Location(x, y, HOUSE_INTERIOR.z), null) || [])];
        for (const obj of list) {
          if (!obj) continue;
          const id = typeof obj.getId === "function" ? obj.getId() : obj.id;
          const type = typeof obj.getType === "function" ? obj.getType() : obj.type;
          // Preserve exterior walls (types 0..3) and our own tables
          if (type < 4) continue;
          if (id === BLACKJACK_TABLE_ID || id === ROULETTE_TABLE_ID) continue;
          ObjectManager.deregister(obj, true);
          clearedObjects++;
        }
      }
    }
  }

  let clearedNpcs = 0;
  const npcs = World?.getNpcs?.();
  if (npcs) {
    for (const npc of Array.from(npcs)) {
      if (!npc) continue;
      const pos = npc.getSpawnPosition?.() ?? npc.getLocation?.();
      if (!pos) continue;
      const x = typeof pos.getX === "function" ? pos.getX() : pos.x;
      const y = typeof pos.getY === "function" ? pos.getY() : pos.y;
      const z = typeof pos.getZ === "function" ? pos.getZ() : pos.z;
      if (isInsideHouse(x, y, z)) {
        npcs.remove(npc);
        clearedNpcs++;
      }
    }
  }

  let spawned = false;
  if (GameObject && Location && ObjectManager) {
    const bjLoc = new Location(BLACKJACK_TABLE.x, BLACKJACK_TABLE.y, BLACKJACK_TABLE.z);
    const rlLoc = new Location(ROULETTE_TABLE.x, ROULETTE_TABLE.y, ROULETTE_TABLE.z);
    const hasBj = (MapObjects?.getObjectsAt?.(bjLoc, null) || []).some((o) => o.getId() === BLACKJACK_TABLE_ID);
    const hasRl = (MapObjects?.getObjectsAt?.(rlLoc, null) || []).some((o) => o.getId() === ROULETTE_TABLE_ID);
    if (!hasBj) {
      ObjectManager.register(new GameObject(BLACKJACK_TABLE_ID, bjLoc, BLACKJACK_TABLE.type, BLACKJACK_TABLE.face, null), true);
    }
    if (!hasRl) {
      ObjectManager.register(new GameObject(ROULETTE_TABLE_ID, rlLoc, ROULETTE_TABLE.type, ROULETTE_TABLE.face, null), true);
    }
    spawned = true;
  }

  return { clearedObjects, clearedNpcs, spawned };
}

// --- Currency & overflow-safe payout helpers ---
function getBalance(player) {
  const inv = player?.getInventory?.();
  if (!inv) return { coins: 0, platinum: 0, totalGp: 0 };
  const coins = Math.max(0, Math.floor(Number(inv.getAmount?.(COINS)) || 0));
  const platinum = Math.max(0, Math.floor(Number(inv.getAmount?.(PLATINUM_TOKEN)) || 0));
  return { coins, platinum, totalGp: coins + platinum * GP_PER_TOKEN };
}

function validateBet(rawBet) {
  const bet = Math.floor(Number(rawBet));
  if (!Number.isSafeInteger(bet) || bet !== Number(rawBet) || bet <= 0) {
    return { ok: false, error: "Invalid bet amount." };
  }
  if (bet < MIN_BET) {
    return { ok: false, error: `Minimum bet is ${MIN_BET.toLocaleString("en-US")} GP (500K).` };
  }
  if (bet > MAX_BET) {
    return { ok: false, error: `Maximum bet is ${MAX_BET.toLocaleString("en-US")} GP (1B).` };
  }
  return { ok: true, bet };
}

function getFreeSlots(inv) {
  if (typeof inv?.getFreeSlots === "function") return inv.getFreeSlots();
  return 28;
}

function canFitCurrency(inv, needsCoins, needsPlatinum) {
  let slotsNeeded = 0;
  if (needsCoins && (Number(inv.getAmount?.(COINS)) || 0) <= 0) slotsNeeded++;
  if (needsPlatinum && (Number(inv.getAmount?.(PLATINUM_TOKEN)) || 0) <= 0) slotsNeeded++;
  return getFreeSlots(inv) >= slotsNeeded;
}

function deductBet(player, amount, maxPotentialPayout = amount * 2) {
  const inv = player?.getInventory?.();
  if (!inv) return { ok: false, error: "Inventory unavailable." };
  const bal = getBalance(player);
  if (bal.totalGp < amount) {
    return { ok: false, error: `Insufficient funds. You need ${amount.toLocaleString("en-US")} GP (you have ${bal.totalGp.toLocaleString("en-US")} GP).` };
  }

  const coinsToTake = Math.min(bal.coins, amount);
  const remaining = amount - coinsToTake;
  const tokensToTake = remaining > 0 ? Math.ceil(remaining / GP_PER_TOKEN) : 0;
  const changeCoins = tokensToTake * GP_PER_TOKEN - remaining;

  if (tokensToTake > bal.platinum) {
    return { ok: false, error: "Insufficient funds." };
  }

  // Ensure inventory has room for any coin change OR platinum token payout on huge wins
  const postCoins = bal.coins - coinsToTake + changeCoins;
  const postPlat = bal.platinum - tokensToTake;
  const freeAfterSpend = getFreeSlots(inv)
    + (coinsToTake > 0 && bal.coins - coinsToTake === 0 ? 1 : 0)
    + (tokensToTake > 0 && postPlat === 0 ? 1 : 0);

  const needsCoinChangeSlot = changeCoins > 0 && bal.coins - coinsToTake === 0;
  const mayNeedPlatPayout = postCoins + maxPotentialPayout > MAX_STACK;
  let slotsNeeded = 0;
  if (needsCoinChangeSlot) slotsNeeded++;
  if (mayNeedPlatPayout && postPlat === 0) slotsNeeded++;
  if (freeAfterSpend < slotsNeeded) {
    return { ok: false, error: "You need at least one free inventory space for Platinum tokens." };
  }

  if (coinsToTake > 0) inv.delete(COINS, coinsToTake);
  if (tokensToTake > 0) inv.delete(PLATINUM_TOKEN, tokensToTake);
  if (changeCoins > 0) addItem(inv, COINS, changeCoins);

  return { ok: true, coinsTaken: coinsToTake, tokensTaken: tokensToTake, changeCoins };
}

/** ItemContainer.add(item: Item) takes an Item object; adds(id, amount) is the (id, amount) form and refreshes. */
function addItem(inv, id, amount) {
  if (!inv || !(amount > 0)) return;
  inv.adds(id, amount);
}

function payoutGp(player, amount) {
  const gp = Math.floor(Number(amount) || 0);
  if (gp <= 0) return { coinsAdded: 0, platinumAdded: 0, totalGp: 0 };
  const inv = player?.getInventory?.();
  if (!inv) return { coinsAdded: 0, platinumAdded: 0, totalGp: 0 };

  const curCoins = Math.max(0, Math.floor(Number(inv.getAmount?.(COINS)) || 0));
  const curPlat = Math.max(0, Math.floor(Number(inv.getAmount?.(PLATINUM_TOKEN)) || 0));

  // If the full payout fits safely into Coins without exceeding 32-bit int max:
  if (curCoins + gp <= MAX_STACK && canFitCurrency(inv, true, false)) {
    addItem(inv, COINS, gp);
    return { coinsAdded: gp, platinumAdded: 0, totalGp: gp };
  }

  // Otherwise pay large/overflow payouts in Platinum tokens (1,000 gp each) + remainder coins
  let tokens = Math.floor(gp / GP_PER_TOKEN);
  let remCoins = gp - tokens * GP_PER_TOKEN;

  // Guard against Platinum token stack overflow (trillions)
  const maxAddableTokens = Math.max(0, MAX_STACK - curPlat);
  if (tokens > maxAddableTokens) {
    tokens = maxAddableTokens;
  }

  if (curCoins + remCoins > MAX_STACK) {
    // Convert existing coins excess into tokens if needed
    const excessTokens = Math.ceil((curCoins + remCoins - MAX_STACK) / GP_PER_TOKEN);
    if (curCoins >= excessTokens * GP_PER_TOKEN && tokens + excessTokens <= maxAddableTokens) {
      inv.delete(COINS, excessTokens * GP_PER_TOKEN);
      tokens += excessTokens;
    } else {
      remCoins = Math.max(0, MAX_STACK - curCoins);
    }
  }

  if (tokens > 0) addItem(inv, PLATINUM_TOKEN, tokens);
  if (remCoins > 0) addItem(inv, COINS, remCoins);

  return { coinsAdded: remCoins, platinumAdded: tokens, totalGp: tokens * GP_PER_TOKEN + remCoins };
}

// --- Blackjack Engine ---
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

function cardValue(rank) {
  if (rank === "A") return 11;
  if (rank === "K" || rank === "Q" || rank === "J") return 10;
  return Number(rank);
}

function scoreHand(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    total += cardValue(card.rank);
    if (card.rank === "A") aces++;
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  const soft = aces > 0;
  const isBlackjack = cards.length === 2 && total === 21;
  return { total, soft, isBlackjack };
}

function serializeBlackjackSession(session) {
  if (!session) {
    return {
      phase: "idle",
      bet: 0,
      playerHand: [],
      dealerHand: [],
      playerScore: { total: 0, soft: false, isBlackjack: false },
      dealerScore: { total: 0, soft: false, isBlackjack: false },
      canDouble: false,
      outcome: null,
      payout: 0,
      platinumPaid: 0,
      message: "Place your bet (500K – 1B GP) and click Deal.",
    };
  }
  const hideHole = session.phase === "player_turn";
  const visibleDealer = hideHole ? [session.dealerHand[0], { rank: "?", suit: "?" }] : session.dealerHand;
  const dealerScore = hideHole ? scoreHand([session.dealerHand[0]]) : scoreHand(session.dealerHand);
  const playerScore = scoreHand(session.playerHand);
  return {
    phase: session.phase,
    bet: session.bet,
    doubled: !!session.doubled,
    playerHand: session.playerHand,
    dealerHand: visibleDealer,
    playerScore,
    dealerScore,
    canDouble: session.phase === "player_turn" && session.playerHand.length === 2 && !session.doubled,
    outcome: session.outcome ?? null,
    payout: session.payout ?? 0,
    platinumPaid: session.platinumPaid ?? 0,
    message: session.message ?? "",
  };
}

function settleDealerAndFinish(player, session) {
  // Dealer draws to 17, stands on all 17s
  while (scoreHand(session.dealerHand).total < 17) {
    session.dealerHand.push(session.deck.pop());
  }
  const pScore = scoreHand(session.playerHand);
  const dScore = scoreHand(session.dealerHand);
  session.phase = "settled";

  if (dScore.total > 21 || pScore.total > dScore.total) {
    const winReturn = session.bet * 2;
    const paid = payoutGp(player, winReturn);
    session.outcome = "win";
    session.payout = paid.totalGp;
    session.platinumPaid = paid.platinumAdded;
    session.message = dScore.total > 21
      ? `Dealer busts (${dScore.total})! You win ${fmtGp(paid.totalGp)} GP!`
      : `You win (${pScore.total} vs ${dScore.total})! Paid ${fmtGp(paid.totalGp)} GP.`;
  } else if (pScore.total === dScore.total) {
    const paid = payoutGp(player, session.bet);
    session.outcome = "push";
    session.payout = paid.totalGp;
    session.platinumPaid = paid.platinumAdded;
    session.message = `Push (${pScore.total} vs ${dScore.total}). Your ${fmtGp(session.bet)} GP bet was returned.`;
  } else {
    session.outcome = "lose";
    session.payout = 0;
    session.platinumPaid = 0;
    session.message = `Dealer wins (${dScore.total} vs ${pScore.total}).`;
  }
  return session;
}

function blackjackDeal(player, rawBet, injectedDeck = null) {
  const key = playerKey(player);
  const existing = blackjackSessions.get(key);
  if (existing && existing.phase === "player_turn") {
    return { ok: false, error: "Finish your current Blackjack hand before dealing a new one." };
  }

  const check = validateBet(rawBet);
  if (!check.ok) return check;

  const maxPayout = Math.floor(check.bet * 2.5);
  const spend = deductBet(player, check.bet, maxPayout);
  if (!spend.ok) return spend;

  const deck = Array.isArray(injectedDeck) ? [...injectedDeck] : createShuffledDeck();
  const playerHand = [deck.pop(), deck.pop()];
  const dealerHand = [deck.pop(), deck.pop()];

  const session = {
    phase: "player_turn",
    bet: check.bet,
    doubled: false,
    deck,
    playerHand,
    dealerHand,
    outcome: null,
    payout: 0,
    platinumPaid: 0,
    message: "Your turn — Hit, Stand, or Double Down.",
  };

  const pScore = scoreHand(playerHand);
  const dScore = scoreHand(dealerHand);

  if (pScore.isBlackjack) {
    session.phase = "settled";
    if (dScore.isBlackjack) {
      const paid = payoutGp(player, session.bet);
      session.outcome = "push";
      session.payout = paid.totalGp;
      session.platinumPaid = paid.platinumAdded;
      session.message = `Both have Blackjack! Push — ${fmtGp(session.bet)} GP returned.`;
    } else {
      const bjReturn = Math.floor(session.bet * 2.5);
      const paid = payoutGp(player, bjReturn);
      session.outcome = "blackjack";
      session.payout = paid.totalGp;
      session.platinumPaid = paid.platinumAdded;
      session.message = `BLACKJACK! Paid 3:2 — ${fmtGp(paid.totalGp)} GP!`;
    }
  } else if (dScore.isBlackjack) {
    session.phase = "settled";
    session.outcome = "lose";
    session.payout = 0;
    session.platinumPaid = 0;
    session.message = "Dealer has Blackjack!";
  }

  blackjackSessions.set(key, session);
  return { ok: true, session };
}

function blackjackHit(player) {
  const key = playerKey(player);
  const session = blackjackSessions.get(key);
  if (!session || session.phase !== "player_turn") {
    return { ok: false, error: "No active Blackjack hand to hit." };
  }
  session.playerHand.push(session.deck.pop());
  const pScore = scoreHand(session.playerHand);
  if (pScore.total > 21) {
    session.phase = "settled";
    session.outcome = "bust";
    session.payout = 0;
    session.platinumPaid = 0;
    session.message = `Bust (${pScore.total})! You lose ${fmtGp(session.bet)} GP.`;
  } else if (pScore.total === 21) {
    settleDealerAndFinish(player, session);
  } else {
    session.message = `Total: ${pScore.total}${pScore.soft ? " (soft)" : ""}. Hit or Stand.`;
  }
  return { ok: true, session };
}

function blackjackStand(player) {
  const key = playerKey(player);
  const session = blackjackSessions.get(key);
  if (!session || session.phase !== "player_turn") {
    return { ok: false, error: "No active Blackjack hand to stand." };
  }
  settleDealerAndFinish(player, session);
  return { ok: true, session };
}

function blackjackDouble(player) {
  const key = playerKey(player);
  const session = blackjackSessions.get(key);
  if (!session || session.phase !== "player_turn") {
    return { ok: false, error: "No active Blackjack hand to double down." };
  }
  if (session.playerHand.length !== 2 || session.doubled) {
    return { ok: false, error: "You can only Double Down on your initial 2-card hand." };
  }
  const extraBet = session.bet;
  const spend = deductBet(player, extraBet, session.bet * 4);
  if (!spend.ok) return spend;

  session.bet += extraBet;
  session.doubled = true;
  session.playerHand.push(session.deck.pop());
  const pScore = scoreHand(session.playerHand);
  if (pScore.total > 21) {
    session.phase = "settled";
    session.outcome = "bust";
    session.payout = 0;
    session.platinumPaid = 0;
    session.message = `Doubled down and busted (${pScore.total})! Lost ${fmtGp(session.bet)} GP.`;
  } else {
    settleDealerAndFinish(player, session);
  }
  return { ok: true, session };
}

// --- Roulette Engine (European 0-36) ---
function rouletteColor(num) {
  if (num === 0) return "green";
  return RED_NUMBERS.has(num) ? "red" : "black";
}

function evaluateRouletteBet(betType, number, spinResult) {
  const color = rouletteColor(spinResult);
  switch (betType) {
    case "red":     return { won: color === "red", multiplier: 2, label: "Red" };
    case "black":   return { won: color === "black", multiplier: 2, label: "Black" };
    case "even":    return { won: spinResult !== 0 && spinResult % 2 === 0, multiplier: 2, label: "Even" };
    case "odd":     return { won: spinResult !== 0 && spinResult % 2 === 1, multiplier: 2, label: "Odd" };
    case "low":     return { won: spinResult >= 1 && spinResult <= 18, multiplier: 2, label: "1–18" };
    case "high":    return { won: spinResult >= 19 && spinResult <= 36, multiplier: 2, label: "19–36" };
    case "dozen1":  return { won: spinResult >= 1 && spinResult <= 12, multiplier: 3, label: "1st 12" };
    case "dozen2":  return { won: spinResult >= 13 && spinResult <= 24, multiplier: 3, label: "2nd 12" };
    case "dozen3":  return { won: spinResult >= 25 && spinResult <= 36, multiplier: 3, label: "3rd 12" };
    case "green":   return { won: spinResult === 0, multiplier: 36, label: "Green 0" };
    case "straight":return { won: spinResult === number, multiplier: 36, label: `Straight ${number}` };
    default:        return { won: false, multiplier: 0, label: String(betType) };
  }
}

function rouletteSpin(player, rawBet, rawBetType, rawNumber = null, forcedResult = null) {
  const check = validateBet(rawBet);
  if (!check.ok) return check;

  const betType = String(rawBetType ?? "").toLowerCase();
  if (!ROULETTE_BET_TYPES.has(betType)) {
    return { ok: false, error: "Invalid roulette bet type." };
  }

  let straightNumber = null;
  if (betType === "straight") {
    straightNumber = Math.floor(Number(rawNumber));
    if (!Number.isInteger(straightNumber) || straightNumber !== Number(rawNumber) || straightNumber < 0 || straightNumber > 36) {
      return { ok: false, error: "Straight-up number must be between 0 and 36." };
    }
  }

  const maxMult = (betType === "green" || betType === "straight") ? 36 : (betType.startsWith("dozen") ? 3 : 2);
  const spend = deductBet(player, check.bet, check.bet * maxMult);
  if (!spend.ok) return spend;

  const result = forcedResult !== null && forcedResult !== undefined ? forcedResult : randInt(37);
  const color = rouletteColor(result);
  const evalResult = evaluateRouletteBet(betType, straightNumber, result);

  let payout = 0;
  let platinumPaid = 0;
  if (evalResult.won) {
    const gross = check.bet * evalResult.multiplier;
    const paid = payoutGp(player, gross);
    payout = paid.totalGp;
    platinumPaid = paid.platinumAdded;
  }

  const key = playerKey(player);
  const hist = rouletteHistory.get(key) || [];
  hist.unshift({ number: result, color });
  if (hist.length > 15) hist.length = 15;
  rouletteHistory.set(key, hist);

  const platNote = platinumPaid > 0 ? ` (paid in ${platinumPaid.toLocaleString("en-US")} Platinum tokens)` : "";
  const message = evalResult.won
    ? `Wheel landed on ${result} (${color.toUpperCase()})! ${evalResult.label} wins ${fmtGp(payout)} GP${platNote}!`
    : `Wheel landed on ${result} (${color.toUpperCase()}). Better luck next spin!`;

  return {
    ok: true,
    spin: {
      result,
      color,
      bet: check.bet,
      betType,
      betNumber: straightNumber,
      betLabel: evalResult.label,
      won: evalResult.won,
      multiplier: evalResult.won ? evalResult.multiplier : 0,
      payout,
      platinumPaid,
      message,
      history: hist,
    },
  };
}

// --- Table Interactions & Plugin Message Handler ---
function openBlackjack(player) {
  if (!isEnabled() || !player) return false;
  const session = blackjackSessions.get(playerKey(player)) || null;
  sendCasinoPacket(player, {
    type: "open",
    game: "blackjack",
    minBet: MIN_BET,
    maxBet: MAX_BET,
    balance: getBalance(player),
    state: serializeBlackjackSession(session),
  });
  return true;
}

function openRoulette(player) {
  if (!isEnabled() || !player) return false;
  const hist = rouletteHistory.get(playerKey(player)) || [];
  sendCasinoPacket(player, {
    type: "open",
    game: "roulette",
    minBet: MIN_BET,
    maxBet: MAX_BET,
    balance: getBalance(player),
    state: {
      lastSpin: null,
      history: hist,
      message: "Choose a bet (500K – 1B GP) and spin the European wheel (0–36).",
    },
  });
  return true;
}

function onBlackjackTableClick(event) {
  if (!isEnabled()) return false;
  return openBlackjack(event?.player);
}

function onRouletteTableClick(event) {
  if (!isEnabled()) return false;
  return openRoulette(event?.player);
}

function onBlackjackRules(event) {
  if (!isEnabled() || !event?.player?.sendMessage) return false;
  event.player.sendMessage("<col=8b5a2b>[Edgeville Casino — Blackjack]</col> Min bet: 500K GP | Max bet: 1B GP. Beats dealer to 21; Dealer stands on all 17s; Blackjack pays 3:2; Double Down allowed on initial 2 cards. Accepts Coins & Platinum tokens.");
  return true;
}

function onRouletteRules(event) {
  if (!isEnabled() || !event?.player?.sendMessage) return false;
  event.player.sendMessage("<col=8b5a2b>[Edgeville Casino — Roulette]</col> Min bet: 500K GP | Max bet: 1B GP. European wheel (0–36): Red/Black, Even/Odd, 1–18/19–36 pay 1:1; Dozens pay 2:1; Green 0 & Straight-Up pay 35:1. Large wins paid in Platinum tokens.");
  return true;
}

function onPluginMessage(event) {
  if (!event || event.channel !== CHANNEL) return;
  event.handled = true;
  const player = event.player;
  if (!player) return;

  if (!isEnabled()) {
    sendCasinoPacket(player, { type: "close", error: "Edgeville Casino is currently disabled." });
    return;
  }

  const data = event.data || {};
  const action = String(data.action ?? "");

  if (action === "close") {
    sendCasinoPacket(player, { type: "close" });
    return;
  }

  if (!isNearCasino(player)) {
    sendCasinoPacket(player, { type: "close", error: "You walked too far from the Edgeville Casino tables." });
    return;
  }

  if (action === "bj_deal" || action === "bj_hit" || action === "bj_stand" || action === "bj_double") {
    let res;
    if (action === "bj_deal") res = blackjackDeal(player, data.bet);
    else if (action === "bj_hit") res = blackjackHit(player);
    else if (action === "bj_stand") res = blackjackStand(player);
    else res = blackjackDouble(player);

    const session = blackjackSessions.get(playerKey(player)) || null;
    sendCasinoPacket(player, {
      type: "state",
      game: "blackjack",
      balance: getBalance(player),
      state: serializeBlackjackSession(session),
      ...(res.ok ? {} : { error: res.error }),
    });
    return;
  }

  if (action === "rl_spin") {
    const res = rouletteSpin(player, data.bet, data.betType, data.number);
    const hist = rouletteHistory.get(playerKey(player)) || [];
    sendCasinoPacket(player, {
      type: "state",
      game: "roulette",
      balance: getBalance(player),
      state: res.ok
        ? { lastSpin: res.spin, history: hist, message: res.spin.message }
        : { lastSpin: null, history: hist, message: res.error },
      ...(res.ok ? {} : { error: res.error }),
    });
    return;
  }
}

function onPlayerLogout(event) {
  const player = event?.player ?? event;
  if (!player) return;
  const key = playerKey(player);
  const session = blackjackSessions.get(key);
  if (session && session.phase === "player_turn") {
    // Auto-stand on disconnect so player funds are cleanly settled without duping or trapping state
    settleDealerAndFinish(player, session);
  }
  blackjackSessions.delete(key);
  rouletteHistory.delete(key);
}

function onStartup() {
  clearHouseAndSpawnTables(api?.core);
}

module.exports = {
  name: "ValEdgevilleCasino",
  description: "Clears the house immediately west of Edgeville bank and adds functional Blackjack & Roulette tables with custom interfaces (500K–1B GP).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Edgeville Casino (Blackjack & Roulette)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Clears Doris's house immediately west of Edgeville bank and spawns Blackjack (65002) and Roulette (65003) tables with custom UIs (500K min, 1B max).",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onServerStartup(onStartup);
    pluginApi.onCanSpawnNpc(canSpawnNpc);
    pluginApi.onPlayerLogout(onPlayerLogout);
    pluginApi.onCustomEvent("network:plugin-message", onPluginMessage);
    pluginApi.onObjectInteraction(BLACKJACK_TABLE_NAME, {
      "Play-Blackjack": onBlackjackTableClick,
      Rules: onBlackjackRules,
    });
    pluginApi.onObjectInteraction(ROULETTE_TABLE_NAME, {
      "Play-Roulette": onRouletteTableClick,
      Rules: onRouletteRules,
    });
  },
  _test: {
    SWITCH,
    CHANNEL,
    COINS,
    PLATINUM_TOKEN,
    GP_PER_TOKEN,
    MAX_STACK,
    MIN_BET,
    MAX_BET,
    HOUSE_INTERIOR,
    HOUSE_DOOR,
    HOUSE_CENTER,
    DORIS_NPC_ID,
    BLACKJACK_TABLE_ID,
    BLACKJACK_TABLE_NAME,
    BLACKJACK_TABLE,
    ROULETTE_TABLE_ID,
    ROULETTE_TABLE_NAME,
    ROULETTE_TABLE,
    RED_NUMBERS,
    isEnabled,
    isInsideHouse,
    canSpawnNpc,
    clearHouseAndSpawnTables,
    getBalance,
    validateBet,
    deductBet,
    payoutGp,
    scoreHand,
    blackjackDeal,
    blackjackHit,
    blackjackStand,
    blackjackDouble,
    serializeBlackjackSession,
    rouletteColor,
    evaluateRouletteBet,
    rouletteSpin,
    openBlackjack,
    openRoulette,
    onPluginMessage,
    onPlayerLogout,
    setApi: (v) => { api = v; },
    setRng: (fn) => { customRng = fn; },
    clearSessions: () => { blackjackSessions.clear(); rouletteHistory.clear(); },
  },
};
