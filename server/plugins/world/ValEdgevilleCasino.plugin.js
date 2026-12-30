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
const CasinoCurrency = require("./gamba/CasinoCurrency");
const EscrowLedger = require("./gamba/EscrowLedger");
const Stats = require("./gamba/CasinoStatsStore");
const SOUND_COINS_WIN = 3924;
const SOUND_BIG_WIN = 2396;
const ANIM_CHEER = 862;
const BIG_WIN_GP_THRESHOLD = 25_000_000;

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

function celebrateCasinoWin(player, netProfitGp, wagerGp) {
  if (!player || netProfitGp <= 0) return;
  const isBig = netProfitGp >= BIG_WIN_GP_THRESHOLD || (wagerGp > 0 && (netProfitGp + wagerGp) >= wagerGp * 5);
  if (!Stats.isMuted(player)) {
    try { player.getPacketSender?.()?.sendSound?.(isBig ? SOUND_BIG_WIN : SOUND_COINS_WIN, 1, 0); } catch { /* mock */ }
  }
  if (isBig && typeof player.performAnimation === "function") {
    try {
      const AnimCtor = api?.core?.Animation;
      player.performAnimation(typeof AnimCtor === "function" ? new AnimCtor(ANIM_CHEER) : { id: ANIM_CHEER });
    } catch { /* mock */ }
  }
}

function sendCasinoPacket(player, payload) {
  const encode = getEncodePluginMessage();
  const session = player?.getSession?.();
  const enriched = payload && payload.type !== "close" && !payload.profile
    ? { ...payload, profile: Stats.getPlayerProfile(player) }
    : payload;
  if (encode && session?.sendClientPacket) {
    session.sendClientPacket(encode(CHANNEL, enriched));
    return true;
  }
  if (typeof player?._onCasinoPacket === "function") {
    player._onCasinoPacket(enriched);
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

function isGambaArenaEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig("Val:gambaArena", undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function isPracticeRingEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig("Val:edgevillePracticeRing", undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function isNearCasino(player) {
  const loc = player?.getLocation?.();
  if (!loc) return true;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z;
  if (z !== HOUSE_CENTER.z) return false;
  if (!isPracticeRingEnabled() && Math.max(Math.abs(x - HOUSE_CENTER.x), Math.abs(y - HOUSE_CENTER.y)) <= 12) return true;
  if (isGambaArenaEnabled() && x >= 3350 && x <= 3390 && y >= 3255 && y <= 3288) return true;
  return false;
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
  if (!isEnabled() || isPracticeRingEnabled() || !core) return { clearedObjects: 0, clearedNpcs: 0, spawned: false };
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
  const res = CasinoCurrency.payoutGpSafe(player, amount);
  return {
    coinsAdded: res.coinsAdded,
    platinumAdded: res.platinumAdded,
    bankedGp: res.bankedGp,
    pendingGp: res.pendingGp,
    destination: res.destination,
    totalGp: res.totalGp,
  };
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

function recordSoloBlackjack(player, session) {
  if (!session || session.phase !== "settled" || session.statsRecorded) return;
  session.statsRecorded = true;
  const wager = Number(session.bet) || 0;
  const payout = Number(session.payout) || 0;
  Stats.recordRound(player, {
    game: "blackjack",
    wager,
    payout,
    summary: "Blackjack: " + (session.outcome || "settled"),
  });
  if (payout > wager) celebrateCasinoWin(player, payout - wager, wager);
}

function blackjackDeal(player, rawBet, injectedDeck = null) {
  const key = playerKey(player);
  const existing = blackjackSessions.get(key);
  if (existing && existing.phase === "player_turn") {
    return { ok: false, error: "Finish your current Blackjack hand before dealing a new one." };
  }

  const check = validateBet(rawBet);
  if (!check.ok) return check;
  const limit = Stats.checkCanWager(player, check.bet);
  if (!limit.ok) return limit;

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
  recordSoloBlackjack(player, session);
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
    recordSoloBlackjack(player, session);
  } else if (pScore.total === 21) {
    settleDealerAndFinish(player, session);
    recordSoloBlackjack(player, session);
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
  recordSoloBlackjack(player, session);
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
  const dblLimit = Stats.checkCanWager(player, extraBet);
  if (!dblLimit.ok) return dblLimit;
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
    recordSoloBlackjack(player, session);
  } else {
    settleDealerAndFinish(player, session);
    recordSoloBlackjack(player, session);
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
  const rlLimit = Stats.checkCanWager(player, check.bet);
  if (!rlLimit.ok) return rlLimit;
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

  const singleSpin = {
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
  };
  recordRouletteSpin(player, singleSpin);
  return { ok: true, spin: singleSpin };
}

function recordRouletteSpin(player, spin) {
  if (!spin) return;
  const wager = Number(spin.totalBet ?? spin.bet) || 0;
  const payout = Number(spin.payout) || 0;
  Stats.recordRound(player, {
    game: "roulette",
    wager,
    payout,
    summary: `Roulette #${spin.result} (${spin.color})`,
  });
  if (payout > wager) celebrateCasinoWin(player, payout - wager, wager);
}


// ===================== MAR-162: Multi-bet Roulette =====================
const MAX_ROULETTE_BETS_PER_SPIN = 50;

function rouletteMaxMult(betType) {
  return (betType === "green" || betType === "straight") ? 36 : (String(betType).startsWith("dozen") ? 3 : 2);
}

function validateRouletteSpot(raw) {
  const betType = String(raw?.betType ?? "").toLowerCase();
  if (!ROULETTE_BET_TYPES.has(betType)) return { ok: false, error: "Invalid roulette bet type." };
  let number = null;
  if (betType === "straight") {
    number = Math.floor(Number(raw?.number));
    if (!Number.isInteger(number) || number !== Number(raw?.number) || number < 0 || number > 36) {
      return { ok: false, error: "Straight-up number must be between 0 and 36." };
    }
  }
  return { ok: true, betType, number };
}

/** Multi-bet spin: bets = [{ betType, number, amount }, ...]. Single-bet legacy calls are normalized into this. */
function rouletteSpinMulti(player, rawBets, forcedResult = null) {
  if (!Array.isArray(rawBets) || rawBets.length === 0) {
    return { ok: false, error: "Place at least one Roulette bet before spinning." };
  }
  if (rawBets.length > MAX_ROULETTE_BETS_PER_SPIN) {
    return { ok: false, error: "Too many Roulette bets on one spin." };
  }
  const merged = new Map();
  for (const raw of rawBets) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Invalid Roulette bet." };
    const amount = typeof raw.amount === "string" && raw.amount.trim() !== "" ? Number(raw.amount) : raw.amount;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
      return { ok: false, error: "Every Roulette bet must be a positive whole number of GP." };
    }
    const spot = validateRouletteSpot(raw);
    if (!spot.ok) return spot;
    const key = spot.betType + ":" + (spot.number ?? "");
    const prev = merged.get(key);
    if (prev) prev.amount += amount;
    else merged.set(key, { betType: spot.betType, number: spot.number, amount });
  }
  const bets = [...merged.values()];
  const totalBet = bets.reduce((s, b) => s + b.amount, 0);
  if (!Number.isSafeInteger(totalBet)) return { ok: false, error: "Invalid total Roulette wager." };
  if (totalBet < MIN_BET) {
    return { ok: false, error: "Total wager must be at least " + MIN_BET.toLocaleString("en-US") + " GP (500K)." };
  }
  if (totalBet > MAX_BET) {
    return { ok: false, error: "Total wager cannot exceed " + MAX_BET.toLocaleString("en-US") + " GP (1B)." };
  }

  const maxPotential = bets.reduce((s, b) => s + b.amount * rouletteMaxMult(b.betType), 0);
  const rlLimit = Stats.checkCanWager(player, totalBet);
  if (!rlLimit.ok) return rlLimit;
  const spend = deductBet(player, totalBet, maxPotential);
  if (!spend.ok) return spend;

  const result = forcedResult !== null && forcedResult !== undefined ? forcedResult : randInt(37);
  const color = rouletteColor(result);

  let grossTotal = 0;
  const breakdown = bets.map((b) => {
    const ev = evaluateRouletteBet(b.betType, b.number, result);
    const ret = ev.won ? b.amount * ev.multiplier : 0;
    grossTotal += ret;
    return {
      betType: b.betType,
      number: b.number,
      amount: b.amount,
      label: ev.label,
      won: ev.won,
      multiplier: ev.won ? ev.multiplier : 0,
      returned: ret,
    };
  });

  let payout = 0;
  let platinumPaid = 0;
  if (grossTotal > 0) {
    const paid = payoutGp(player, grossTotal);
    payout = paid.totalGp;
    platinumPaid = paid.platinumAdded;
  }

  const key = playerKey(player);
  const hist = rouletteHistory.get(key) || [];
  hist.unshift({ number: result, color });
  if (hist.length > 15) hist.length = 15;
  rouletteHistory.set(key, hist);

  const winners = breakdown.filter((b) => b.won);
  const platNote = platinumPaid > 0 ? " (paid in " + platinumPaid.toLocaleString("en-US") + " Platinum tokens)" : "";
  const net = payout - totalBet;
  let message;
  if (winners.length > 0) {
    message = "Wheel landed on " + result + " (" + color.toUpperCase() + ")! Winning bets: "
      + winners.map((b) => b.label + " (" + fmtGp(b.amount) + ")").join(", ")
      + ". Returned " + fmtGp(payout) + " GP" + platNote
      + (net >= 0 ? " — profit " + fmtGp(net) + " GP." : " — net " + fmtGp(net) + " GP.");
  } else {
    message = "Wheel landed on " + result + " (" + color.toUpperCase() + "). No winning bets this spin.";
  }

  const first = breakdown[0];
  const multiSpin = {
      result,
      color,
      // legacy single-bet fields (first spot)
      bet: bets.length === 1 ? first.amount : totalBet,
      betType: first.betType,
      betNumber: first.number,
      betLabel: bets.length === 1 ? first.label : breakdown.map((b) => b.label).join(", "),
      won: winners.length > 0,
      multiplier: bets.length === 1 ? first.multiplier : 0,
      payout,
      platinumPaid,
      message,
      history: hist,
      // multi-bet fields
      bets: breakdown,
      totalBet,
      totalPayout: payout,
      net,
      winningBets: winners,
  };
  recordRouletteSpin(player, multiSpin);
  return { ok: true, spin: multiSpin };
}

// ===================== MAR-162: Shared multiplayer Blackjack table =====================
const BJ_SEATS = 4;
const BJ_TURN_TIMEOUT_MS = 30_000;

let bjTable = null;
let bjInjectedDeck = null; // deterministic tests

function newBjTable() {
  return {
    phase: "betting", // betting | playing | settled
    seats: [null, null, null, null],
    viewers: new Map(), // key -> { player, key, name }
    deck: [],
    dealerHand: [],
    activeSeat: -1,
    turnEndsAt: 0,
    turnTimer: null,
    round: 0,
    message: "Take a seat or watch the table.",
    results: [],
  };
}

function getBjTable() {
  if (!bjTable) bjTable = newBjTable();
  return bjTable;
}

function clearTurnTimer(t) {
  if (t.turnTimer) {
    clearTimeout(t.turnTimer);
    t.turnTimer = null;
  }
  t.turnEndsAt = 0;
}

function resetBjTable() {
  if (bjTable) clearTurnTimer(bjTable);
  bjTable = newBjTable();
  bjInjectedDeck = null;
}

function displayName(player) {
  return String(player?.getUsername?.() ?? player?.getName?.() ?? "Player");
}

function newSeat(player, key) {
  return {
    key,
    player,
    name: displayName(player),
    bet: 0,
    ready: false,
    inRound: false,
    hand: [],
    split: false,
    hands: null,
    activeHandIndex: 0,
    doubled: false,
    done: false,
    outcome: null,
    payout: 0,
    platinumPaid: 0,
    message: "",
    gone: false, // logged out / closed while hand in progress
  };
}

function seatIndexOf(t, key) {
  return t.seats.findIndex((s) => s && s.key === key);
}

function seatedList(t) {
  return t.seats.filter(Boolean);
}

function bjAddViewer(player) {
  const t = getBjTable();
  const key = playerKey(player);
  t.viewers.set(key, { player, key, name: displayName(player) });
  const idx = seatIndexOf(t, key);
  if (idx >= 0) t.seats[idx].player = player; // refresh ref
  return t;
}

function canSeatSplit(seat) {
  return !!(seat && !seat.split && !seat.doubled && seat.hand.length === 2 && seat.hand[0].rank === seat.hand[1].rank);
}

function canSeatDouble(seat) {
  if (!seat) return false;
  if (seat.split && Array.isArray(seat.hands)) {
    const h = seat.hands[seat.activeHandIndex];
    return !!(h && !h.done && !h.doubled && !h.fromSplitAces && h.cards.length === 2);
  }
  return seat.hand.length === 2 && !seat.doubled;
}

function serializeTableSeat(t, seat, i, viewerKey) {
  if (!seat) return { index: i, occupied: false };
  const activeHand = seat.split && Array.isArray(seat.hands) ? seat.hands[seat.activeHandIndex] || seat.hands[0] : null;
  const displayCards = activeHand ? activeHand.cards : seat.hand;
  const score = displayCards.length ? scoreHand(displayCards) : { total: 0, soft: false, isBlackjack: false };
  const serializedHands = seat.split && Array.isArray(seat.hands)
    ? seat.hands.map((h, hi) => ({
        index: hi,
        cards: h.cards,
        score: h.cards.length ? scoreHand(h.cards) : { total: 0, soft: false, isBlackjack: false },
        bet: h.bet,
        doubled: h.doubled,
        done: h.done,
        active: t.phase === "playing" && t.activeSeat === i && seat.activeHandIndex === hi && !h.done,
        outcome: h.outcome,
        payout: h.payout,
        platinumPaid: h.platinumPaid,
      }))
    : null;
  return {
    index: i,
    occupied: true,
    name: seat.name,
    isYou: seat.key === viewerKey,
    bet: seat.split && Array.isArray(seat.hands) ? seat.hands.reduce((acc, h) => acc + h.bet, 0) : seat.bet,
    ready: seat.ready,
    inRound: seat.inRound,
    hand: displayCards,
    split: !!seat.split,
    activeHandIndex: seat.split ? seat.activeHandIndex : 0,
    hands: serializedHands,
    score,
    doubled: activeHand ? activeHand.doubled : seat.doubled,
    done: seat.done,
    active: t.phase === "playing" && t.activeSeat === i,
    outcome: seat.outcome,
    payout: seat.payout,
    platinumPaid: seat.platinumPaid,
    message: seat.message,
  };
}

function serializeTableFor(player) {
  const t = getBjTable();
  const key = playerKey(player);
  const idx = seatIndexOf(t, key);
  const me = idx >= 0 ? t.seats[idx] : null;
  const seated = seatedList(t);
  const hideHole = t.phase === "playing";
  const dealerHand = t.dealerHand.length === 0 ? [] : (hideHole ? [t.dealerHand[0], { rank: "?", suit: "?" }] : t.dealerHand);
  const dealerScore = t.dealerHand.length === 0
    ? { total: 0, soft: false, isBlackjack: false }
    : (hideHole ? scoreHand([t.dealerHand[0]]) : scoreHand(t.dealerHand));
  const myTurn = !!(me && t.phase === "playing" && t.activeSeat === idx && me.inRound && !me.done);
  const now = Date.now();

  // legacy single-player fields (your seat) for compatibility
  let legacyPhase = "idle";
  if (me && me.inRound && t.phase === "playing") legacyPhase = myTurn ? "player_turn" : "player_turn";
  else if (me && me.inRound && t.phase === "settled") legacyPhase = "settled";

  return {
    multiplayer: true,
    phase: t.phase,
    round: t.round,
    seats: t.seats.map((s, i) => serializeTableSeat(t, s, i, key)),
    seatedCount: seated.length,
    maxSeats: BJ_SEATS,
    spectatorCount: [...t.viewers.keys()].filter((k) => seatIndexOf(t, k) < 0).length,
    spectators: [...t.viewers.values()].filter((v) => seatIndexOf(t, v.key) < 0).map((v) => v.name),
    dealerHand,
    dealerScore,
    activeSeat: t.phase === "playing" ? t.activeSeat : -1,
    turnEndsAt: t.turnEndsAt,
    turnMsLeft: t.turnEndsAt ? Math.max(0, t.turnEndsAt - now) : 0,
    turnTimeoutMs: BJ_TURN_TIMEOUT_MS,
    message: t.message,
    results: t.results,
    you: {
      seated: idx >= 0,
      seat: idx,
      role: idx >= 0 ? "player" : "spectator",
      ready: !!me?.ready,
      bet: me?.bet ?? 0,
      myTurn,
      canJoin: idx < 0 && seated.length < BJ_SEATS,
      canLeave: idx >= 0 && !(me.inRound && t.phase === "playing"),
      canBet: idx >= 0 && t.phase !== "playing" && !me.ready,
      canDeal: idx >= 0 && t.phase !== "playing" && (seated.length === 1 ? true : me.ready),
      canAct: myTurn,
      canDouble: myTurn && canSeatDouble(me),
      canSplit: myTurn && canSeatSplit(me),
    },
    // legacy fields
    legacyPhase,
    bet: me?.bet ?? 0,
    doubled: !!me?.doubled,
    playerHand: me?.hand ?? [],
    playerScore: me && me.hand.length ? scoreHand(me.hand) : { total: 0, soft: false, isBlackjack: false },
    canDouble: myTurn && canSeatDouble(me),
    canSplit: myTurn && canSeatSplit(me),
    outcome: me?.outcome ?? null,
    payout: me?.payout ?? 0,
    platinumPaid: me?.platinumPaid ?? 0,
  };
}

function bjBroadcast(extraByKey = null) {
  EscrowLedger.sync();
  const t = getBjTable();
  for (const v of t.viewers.values()) {
    const payload = {
      type: "state",
      game: "blackjack",
      balance: getBalance(v.player),
      state: serializeTableFor(v.player),
    };
    const extra = extraByKey && extraByKey.get(v.key);
    if (extra) Object.assign(payload, extra);
    sendCasinoPacket(v.player, payload);
  }
}

function bjReplyError(player, error) {
  sendCasinoPacket(player, {
    type: "state",
    game: "blackjack",
    balance: getBalance(player),
    state: serializeTableFor(player),
    error,
  });
}

function bjJoin(player, rawSeat = null) {
  const t = bjAddViewer(player);
  const key = playerKey(player);
  if (seatIndexOf(t, key) >= 0) return { ok: false, error: "You are already seated at this table." };
  let idx = -1;
  if (rawSeat !== null && rawSeat !== undefined && rawSeat !== "") {
    idx = Math.floor(Number(rawSeat));
    if (!Number.isInteger(idx) || idx < 0 || idx >= BJ_SEATS) return { ok: false, error: "Invalid seat." };
    if (t.seats[idx]) return { ok: false, error: "That seat is taken." };
  } else {
    idx = t.seats.findIndex((s) => !s);
    if (idx < 0) return { ok: false, error: "All 4 seats are taken — you can keep spectating." };
  }
  t.seats[idx] = newSeat(player, key);
  if (t.phase !== "playing") t.seats[idx].message = "Seated. Place your bet.";
  else t.seats[idx].message = "Seated. You'll join the next hand.";
  t.message = displayName(player) + " took seat " + (idx + 1) + ".";
  return { ok: true, seat: idx };
}

function refundLockedBet(seat) {
  if (seat.bet > 0 && seat.ready && !seat.inRound) {
    const amount = seat.bet;
    seat.bet = 0;
    seat.ready = false;
    payoutGp(seat.player, amount);
    return amount;
  }
  return 0;
}

function bjLeaveSeat(player, { silent = false } = {}) {
  const t = getBjTable();
  const key = playerKey(player);
  const idx = seatIndexOf(t, key);
  if (idx < 0) return { ok: false, error: "You are not seated at this table." };
  const seat = t.seats[idx];
  if (seat.inRound && t.phase === "playing") {
    return { ok: false, error: "You can leave your seat after this hand finishes." };
  }
  const refunded = refundLockedBet(seat);
  t.seats[idx] = null;
  if (!silent) t.message = seat.name + " left seat " + (idx + 1) + " to spectate." + (refunded ? " Bet refunded." : "");
  if (t.phase !== "playing") maybeAutoDeal(t);
  return { ok: true, refunded };
}

function placeSeatBet(t, seat, rawBet) {
  if (t.phase === "playing") return { ok: false, error: "A hand is in progress — wait for the next hand." };
  if (seat.ready) return { ok: false, error: "Your bet is already placed for this hand." };
  const check = validateBet(rawBet);
  if (!check.ok) return check;
  const seatLimit = Stats.checkCanWager(seat.player, check.bet);
  if (!seatLimit.ok) return seatLimit;
  const spend = deductBet(seat.player, check.bet, Math.floor(check.bet * 2.5));
  if (!spend.ok) return spend;
  // new betting round clears previous results
  if (t.phase === "settled") clearRoundForBetting(t);
  seat.bet = check.bet;
  seat.ready = true;
  seat.outcome = null;
  seat.payout = 0;
  seat.message = "Bet placed: " + fmtGp(check.bet) + " GP.";
  return { ok: true };
}

function clearRoundForBetting(t) {
  t.phase = "betting";
  t.dealerHand = [];
  t.activeSeat = -1;
  t.results = [];
  for (const s of t.seats) {
    if (!s) continue;
    s.hand = [];
    s.split = false;
    s.hands = null;
    s.activeHandIndex = 0;
    s.inRound = false;
    s.done = false;
    s.doubled = false;
    s.outcome = null;
    s.payout = 0;
    s.platinumPaid = 0;
    s.message = "";
  }
}

function maybeAutoDeal(t) {
  if (t.phase === "playing") return false;
  const seated = seatedList(t);
  if (seated.length >= 2 && seated.every((s) => s.ready)) {
    bjStartRound(t);
    return true;
  }
  return false;
}

function settleSeatBj(seat, outcome, ret, message) {
  seat.done = true;
  seat.outcome = outcome;
  if (ret > 0) {
    const paid = payoutGp(seat.player, ret);
    seat.payout = paid.totalGp;
    seat.platinumPaid = paid.platinumAdded;
  } else {
    seat.payout = 0;
    seat.platinumPaid = 0;
  }
  seat.message = message;
}

function bjStartRound(t, injectedDeck = null) {
  const participants = t.seats.filter((s) => s && s.ready && s.bet > 0);
  if (participants.length === 0) return { ok: false, error: "No bets placed yet." };
  clearRoundForBetting(t);
  // clearRoundForBetting resets ready? no, it doesn't touch ready/bet
  t.round++;
  const deck = Array.isArray(injectedDeck) ? [...injectedDeck]
    : (Array.isArray(bjInjectedDeck) ? [...bjInjectedDeck] : createShuffledDeck());
  bjInjectedDeck = null;
  t.deck = deck;

  // Standard order: one card to each seat (seat order), dealer up, second card to each seat, dealer hole
  const order = t.seats.map((s, i) => (s && s.ready && s.bet > 0 ? i : -1)).filter((i) => i >= 0);
  for (const i of order) { t.seats[i].hand = []; t.seats[i].split = false; t.seats[i].hands = null; t.seats[i].activeHandIndex = 0; t.seats[i].inRound = true; t.seats[i].doubled = false; t.seats[i].done = false; t.seats[i].ready = false; }
  for (const s of t.seats) if (s && !s.inRound) { s.hand = []; s.message = s.bet > 0 ? s.message : "Sitting out this hand."; }
  for (const i of order) t.seats[i].hand.push(t.deck.pop());
  t.dealerHand = [t.deck.pop()];
  for (const i of order) t.seats[i].hand.push(t.deck.pop());
  t.dealerHand.push(t.deck.pop());

  t.phase = "playing";
  const dScore = scoreHand(t.dealerHand);

  for (const i of order) {
    const seat = t.seats[i];
    const pScore = scoreHand(seat.hand);
    if (pScore.isBlackjack || dScore.isBlackjack) {
      if (pScore.isBlackjack && dScore.isBlackjack) {
        settleSeatBj(seat, "push", seat.bet, "Both have Blackjack! Push — " + fmtGp(seat.bet) + " GP returned.");
      } else if (pScore.isBlackjack) {
        settleSeatBj(seat, "blackjack", Math.floor(seat.bet * 2.5), "BLACKJACK! Paid 3:2 — " + fmtGp(Math.floor(seat.bet * 2.5)) + " GP!");
      } else {
        settleSeatBj(seat, "lose", 0, "Dealer has Blackjack!");
      }
    } else {
      seat.message = "Waiting for turn.";
    }
  }
  if (dScore.isBlackjack) {
    bjFinishRound(t);
    return { ok: true };
  }
  t.message = "Cards dealt.";
  advanceTurn(t, -1);
  return { ok: true };
}

function advanceTurn(t, fromIdx) {
  clearTurnTimer(t);
  for (let i = fromIdx + 1; i < BJ_SEATS; i++) {
    const s = t.seats[i];
    if (s && s.inRound && !s.done) {
      if (s.gone) {
        // disconnected player: auto-stand
        s.done = true;
        s.message = "Auto-stood (left the table).";
        continue;
      }
      t.activeSeat = i;
      s.message = "Your turn — Hit, Stand, or Double Down.";
      t.message = s.name + "'s turn.";
      armTurnTimer(t, i);
      return;
    }
  }
  bjFinishRound(t);
}

function armTurnTimer(t, seatIdx) {
  t.turnEndsAt = Date.now() + BJ_TURN_TIMEOUT_MS;
  const round = t.round;
  t.turnTimer = setTimeout(() => {
    t.turnTimer = null;
    if (t.phase !== "playing" || t.activeSeat !== seatIdx || t.round !== round) return;
    const s = t.seats[seatIdx];
    if (!s) return;
    s.done = true;
    s.message = "Time's up — auto-stood.";
    advanceTurn(t, seatIdx);
    bjBroadcast();
  }, BJ_TURN_TIMEOUT_MS);
  if (typeof t.turnTimer.unref === "function") t.turnTimer.unref();
}

function recordBlackjackTable(t) {
  if (!t || t.statsRecordedRound === t.round) return;
  t.statsRecordedRound = t.round;
  for (const s of t.seats) {
    if (!s || !s.inRound) continue;
    const wager = s.split && Array.isArray(s.hands)
      ? s.hands.reduce((acc, h) => acc + (Number(h.bet) || 0), 0)
      : (Number(s.bet) || 0);
    const payout = Number(s.payout) || 0;
    Stats.recordRound(s.player, {
      game: "blackjack",
      wager,
      payout,
      summary: "Blackjack: " + (s.outcome || "settled"),
    });
    if (payout > wager) celebrateCasinoWin(s.player, payout - wager, wager);
  }
}

function bjFinishRound(t) {
  clearTurnTimer(t);
  t.activeSeat = -1;
  const hasContender = t.seats.some((s) => {
    if (!s || !s.inRound) return false;
    if (s.split && Array.isArray(s.hands)) {
      return s.hands.some((h) => h.outcome == null);
    }
    return s.outcome == null;
  });
  if (hasContender) {
    while (scoreHand(t.dealerHand).total < 17) t.dealerHand.push(t.deck.pop());
  }
  const dScore = scoreHand(t.dealerHand);
  const results = [];
  for (const s of t.seats) {
    if (!s || !s.inRound) continue;
    if (s.split && Array.isArray(s.hands)) {
      let totalPayout = 0;
      let totalPlat = 0;
      const handSummaries = [];
      for (let hi = 0; hi < s.hands.length; hi++) {
        const h = s.hands[hi];
        h.done = true;
        if (h.outcome == null) {
          const pScore = scoreHand(h.cards);
          if (dScore.total > 21 || pScore.total > dScore.total) {
            const ret = h.bet * 2;
            const paid = payoutGp(s.player, ret);
            h.outcome = "win";
            h.payout = paid.totalGp;
            h.platinumPaid = paid.platinumAdded;
          } else if (pScore.total === dScore.total) {
            const paid = payoutGp(s.player, h.bet);
            h.outcome = "push";
            h.payout = paid.totalGp;
            h.platinumPaid = paid.platinumAdded;
          } else {
            h.outcome = "lose";
            h.payout = 0;
            h.platinumPaid = 0;
          }
        }
        totalPayout += h.payout;
        totalPlat += h.platinumPaid;
        handSummaries.push("Hand " + (hi + 1) + ": " + h.outcome.toUpperCase() + (h.payout > 0 ? " (" + fmtGp(h.payout) + ")" : ""));
      }
      s.done = true;
      s.payout = totalPayout;
      s.platinumPaid = totalPlat;
      const outcomes = s.hands.map((h) => h.outcome);
      s.outcome = outcomes.every((o) => o === outcomes[0]) ? outcomes[0] : "split";
      s.message = "Split settled — " + handSummaries.join(" · ") + ".";
      results.push({
        seat: t.seats.indexOf(s),
        name: s.name,
        bet: s.hands.reduce((acc, h) => acc + h.bet, 0),
        outcome: s.outcome,
        payout: s.payout,
        hands: s.hands.map((h) => ({ bet: h.bet, outcome: h.outcome, payout: h.payout })),
      });
    } else {
      if (s.outcome == null) {
        const pScore = scoreHand(s.hand);
        if (dScore.total > 21 || pScore.total > dScore.total) {
          const ret = s.bet * 2;
          settleSeatBj(s, "win", ret, (dScore.total > 21 ? "Dealer busts (" + dScore.total + ")! " : "") + s.name + " wins (" + pScore.total + " vs " + dScore.total + ")! Paid " + fmtGp(ret) + " GP.");
        } else if (pScore.total === dScore.total) {
          settleSeatBj(s, "push", s.bet, "Push (" + pScore.total + " vs " + dScore.total + "). " + fmtGp(s.bet) + " GP returned.");
        } else {
          settleSeatBj(s, "lose", 0, "Dealer wins (" + dScore.total + " vs " + pScore.total + ").");
        }
      }
      results.push({ seat: t.seats.indexOf(s), name: s.name, bet: s.bet, outcome: s.outcome, payout: s.payout });
    }
  }
  t.results = results;
  t.phase = "settled";
  t.message = "Hand over — Dealer " + dScore.total + ". Place bets for the next hand.";
  recordBlackjackTable(t);
  // Remove players who left/logged out mid-hand; their hands were settled normally.
  for (let i = 0; i < BJ_SEATS; i++) {
    const s = t.seats[i];
    if (s && s.gone) {
      t.seats[i] = null;
      t.viewers.delete(s.key);
    }
  }
  for (const s of t.seats) {
    if (!s) continue;
    s.inRound = false;
    s.ready = false;
    s.bet = 0;
  }
}

function activeSeatFor(t, player) {
  const idx = seatIndexOf(t, playerKey(player));
  if (idx < 0) return { ok: false, error: "You are spectating — take a seat to play." };
  if (t.phase !== "playing" || t.activeSeat !== idx) return { ok: false, error: "It's not your turn." };
  const seat = t.seats[idx];
  if (!seat.inRound || seat.done) return { ok: false, error: "No active hand." };
  return { ok: true, idx, seat };
}

function advanceSplitHandOrSeat(t, idx, s) {
  if (!s.split || !Array.isArray(s.hands)) {
    s.done = true;
    advanceTurn(t, idx);
    return;
  }
  const nextIdx = s.hands.findIndex((h, i) => i > s.activeHandIndex && !h.done);
  if (nextIdx >= 0) {
    s.activeHandIndex = nextIdx;
    const h = s.hands[nextIdx];
    s.message = "Playing Hand " + (nextIdx + 1) + " (total " + scoreHand(h.cards).total + "). Hit, Stand, or Double.";
    clearTurnTimer(t);
    armTurnTimer(t, idx);
    return;
  }
  s.done = true;
  advanceTurn(t, idx);
}

function tableSplit(player) {
  const t = getBjTable();
  const a = activeSeatFor(t, player);
  if (!a.ok) return a;
  const s = a.seat;
  if (s.split) return { ok: false, error: "You can only split once per round (two-hand play)." };
  if (s.hand.length !== 2 || s.doubled) return { ok: false, error: "You can only split your initial 2-card hand." };
  if (s.hand[0].rank !== s.hand[1].rank) return { ok: false, error: "Both cards must be the same rank to split." };

  const extraBet = s.bet;
  const splitLimit = Stats.checkCanWager(s.player, extraBet);
  if (!splitLimit.ok) return splitLimit;
  const spend = deductBet(s.player, extraBet, extraBet * 4);
  if (!spend.ok) return spend;

  const isAces = s.hand[0].rank === "A";
  const h0 = {
    cards: [s.hand[0], t.deck.pop()],
    bet: extraBet,
    doubled: false,
    done: isAces,
    outcome: null,
    payout: 0,
    platinumPaid: 0,
    fromSplitAces: isAces,
  };
  const h1 = {
    cards: [s.hand[1], t.deck.pop()],
    bet: extraBet,
    doubled: false,
    done: isAces,
    outcome: null,
    payout: 0,
    platinumPaid: 0,
    fromSplitAces: isAces,
  };
  s.split = true;
  s.hands = [h0, h1];
  s.activeHandIndex = 0;

  if (isAces) {
    s.done = true;
    s.message = "Split Aces — 1 card each, auto-standing (" + scoreHand(h0.cards).total + " & " + scoreHand(h1.cards).total + ").";
    advanceTurn(t, a.idx);
    return { ok: true };
  }

  // Auto-stand any split hand that immediately hits 21 (pays 1:1, not 3:2)
  if (scoreHand(h0.cards).total === 21) h0.done = true;
  if (scoreHand(h1.cards).total === 21) h1.done = true;

  if (h0.done && h1.done) {
    s.done = true;
    s.message = "Split hands both at 21 — standing.";
    advanceTurn(t, a.idx);
  } else if (h0.done) {
    s.activeHandIndex = 1;
    s.message = "Hand 1 at 21! Playing Hand 2 (total " + scoreHand(h1.cards).total + ").";
    clearTurnTimer(t);
    armTurnTimer(t, a.idx);
  } else {
    s.message = "Split! Playing Hand 1 (total " + scoreHand(h0.cards).total + "). Hit, Stand, or Double.";
    clearTurnTimer(t);
    armTurnTimer(t, a.idx);
  }
  return { ok: true };
}

function tableHit(player) {
  const t = getBjTable();
  const a = activeSeatFor(t, player);
  if (!a.ok) return a;
  const s = a.seat;

  if (s.split && Array.isArray(s.hands)) {
    const h = s.hands[s.activeHandIndex];
    if (!h || h.done) return { ok: false, error: "No active split hand." };
    h.cards.push(t.deck.pop());
    const pScore = scoreHand(h.cards);
    if (pScore.total > 21) {
      h.done = true;
      h.outcome = "bust";
      h.payout = 0;
      s.message = "Hand " + (s.activeHandIndex + 1) + " busted (" + pScore.total + ")!";
      advanceSplitHandOrSeat(t, a.idx, s);
    } else if (pScore.total === 21) {
      h.done = true;
      s.message = "Hand " + (s.activeHandIndex + 1) + " hit 21 — standing.";
      advanceSplitHandOrSeat(t, a.idx, s);
    } else {
      s.message = "Hand " + (s.activeHandIndex + 1) + " total: " + pScore.total + (pScore.soft ? " (soft)" : "") + ". Hit or Stand.";
    }
    return { ok: true };
  }

  s.hand.push(t.deck.pop());
  const pScore = scoreHand(s.hand);
  if (pScore.total > 21) {
    settleSeatBj(s, "bust", 0, "Bust (" + pScore.total + ")! Lost " + fmtGp(s.bet) + " GP.");
    advanceTurn(t, a.idx);
  } else if (pScore.total === 21) {
    s.done = true;
    s.message = "21 — standing.";
    advanceTurn(t, a.idx);
  } else {
    s.message = "Total: " + pScore.total + (pScore.soft ? " (soft)" : "") + ". Hit or Stand.";
  }
  return { ok: true };
}

function tableStand(player) {
  const t = getBjTable();
  const a = activeSeatFor(t, player);
  if (!a.ok) return a;
  const s = a.seat;

  if (s.split && Array.isArray(s.hands)) {
    const h = s.hands[s.activeHandIndex];
    if (!h || h.done) return { ok: false, error: "No active split hand." };
    h.done = true;
    s.message = "Hand " + (s.activeHandIndex + 1) + " standing on " + scoreHand(h.cards).total + ".";
    advanceSplitHandOrSeat(t, a.idx, s);
    return { ok: true };
  }

  s.done = true;
  s.message = "Standing on " + scoreHand(s.hand).total + ".";
  advanceTurn(t, a.idx);
  return { ok: true };
}

function tableDouble(player) {
  const t = getBjTable();
  const a = activeSeatFor(t, player);
  if (!a.ok) return a;
  const s = a.seat;

  if (s.split && Array.isArray(s.hands)) {
    const h = s.hands[s.activeHandIndex];
    if (!h || h.done || h.doubled || h.cards.length !== 2 || h.fromSplitAces) {
      return { ok: false, error: "You can only Double Down on a 2-card non-Ace split hand." };
    }
    const extraBet = h.bet;
    const dblLimit = Stats.checkCanWager(s.player, extraBet);
    if (!dblLimit.ok) return dblLimit;
    const spend = deductBet(s.player, extraBet, extraBet * 4);
    if (!spend.ok) return spend;
    h.bet += extraBet;
    h.doubled = true;
    h.cards.push(t.deck.pop());
    h.done = true;
    const pScore = scoreHand(h.cards);
    if (pScore.total > 21) {
      h.outcome = "bust";
      h.payout = 0;
      s.message = "Hand " + (s.activeHandIndex + 1) + " doubled and busted (" + pScore.total + ")!";
    } else {
      s.message = "Hand " + (s.activeHandIndex + 1) + " doubled — standing on " + pScore.total + ".";
    }
    advanceSplitHandOrSeat(t, a.idx, s);
    return { ok: true };
  }

  if (s.hand.length !== 2 || s.doubled) return { ok: false, error: "You can only Double Down on your initial 2-card hand." };
  const extraBet = s.bet;
  const dblLimit = Stats.checkCanWager(s.player, extraBet);
  if (!dblLimit.ok) return dblLimit;
  const spend = deductBet(s.player, extraBet, s.bet * 4);
  if (!spend.ok) return spend;
  s.bet += extraBet;
  s.doubled = true;
  s.hand.push(t.deck.pop());
  const pScore = scoreHand(s.hand);
  if (pScore.total > 21) {
    settleSeatBj(s, "bust", 0, "Doubled down and busted (" + pScore.total + ")! Lost " + fmtGp(s.bet) + " GP.");
  } else {
    s.done = true;
    s.message = "Doubled down — standing on " + pScore.total + ".";
  }
  advanceTurn(t, a.idx);
  return { ok: true };
}

function tableDeal(player, rawBet, dealNow) {
  const t = bjAddViewer(player);
  const key = playerKey(player);
  let idx = seatIndexOf(t, key);
  if (idx < 0) {
    if (dealNow) return { ok: false, error: "Take a seat before dealing." };
    const j = bjJoin(player);
    if (!j.ok) return j;
    idx = j.seat;
  }
  if (t.phase === "playing") return { ok: false, error: "A hand is in progress — wait for the next hand." };
  const seat = t.seats[idx];
  if (!seat.ready && rawBet !== undefined && rawBet !== null && !dealNow) {
    const pb = placeSeatBet(t, seat, rawBet);
    if (!pb.ok) return pb;
  }
  const seated = seatedList(t);
  if (seated.length <= 1) {
    if (!seat.ready) return { ok: false, error: "Place your bet first." };
    return bjStartRound(t);
  }
  if (!seat.ready) return { ok: false, error: "Place your bet first." };
  if (maybeAutoDeal(t)) return { ok: true };
  if (dealNow || seated.length > 1) {
    // Deal Now: a ready player starts the hand; seated players who haven't bet sit out.
    return bjStartRound(t);
  }
  return { ok: true };
}

function tableBet(player, rawBet) {
  const t = bjAddViewer(player);
  const idx = seatIndexOf(t, playerKey(player));
  if (idx < 0) return { ok: false, error: "Take a seat before placing a bet." };
  const pb = placeSeatBet(t, t.seats[idx], rawBet);
  if (!pb.ok) return pb;
  t.message = t.seats[idx].name + " placed a bet of " + fmtGp(t.seats[idx].bet) + " GP.";
  maybeAutoDeal(t);
  return { ok: true };
}

/** Player closed the modal, walked away, or logged out. */
function bjRemoveViewer(player, { logout = false } = {}) {
  const t = getBjTable();
  const key = playerKey(player);
  const idx = seatIndexOf(t, key);
  if (idx >= 0) {
    const seat = t.seats[idx];
    seat.player = player;
    if (seat.inRound && t.phase === "playing") {
      seat.gone = true;
      if (t.activeSeat === idx && !seat.done) {
        seat.done = true;
        seat.message = "Auto-stood (left the table).";
        advanceTurn(t, idx);
      } else if (!seat.done) {
        seat.message = "Left the table — will auto-stand.";
      }
      t.viewers.delete(key);
      bjBroadcast();
      return;
    }
    refundLockedBet(seat);
    t.seats[idx] = null;
    t.message = seat.name + " left the table.";
  }
  t.viewers.delete(key);
  if (logout || idx >= 0) bjBroadcast();
}

// --- Table Interactions & Plugin Message Handler ---
function isAnyCasinoEnabled() {
  return isEnabled() || isGambaArenaEnabled();
}

function openBlackjack(player) {
  if (!isAnyCasinoEnabled() || !player) return false;
  bjAddViewer(player);
  sendCasinoPacket(player, {
    type: "open",
    game: "blackjack",
    minBet: MIN_BET,
    maxBet: MAX_BET,
    balance: getBalance(player),
    state: serializeTableFor(player),
  });
  return true;
}

function openRoulette(player) {
  if (!isAnyCasinoEnabled() || !player) return false;
  bjRemoveViewer(player);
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
  if (!isAnyCasinoEnabled()) return false;
  return openBlackjack(event?.player);
}

function onRouletteTableClick(event) {
  if (!isAnyCasinoEnabled()) return false;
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

  if (!isAnyCasinoEnabled()) {
    sendCasinoPacket(player, { type: "close", error: "Casino is currently disabled." });
    return;
  }

  const data = event.data || {};
  const action = String(data.action ?? "");

  if (action === "close") {
    bjRemoveViewer(player);
    sendCasinoPacket(player, { type: "close" });
    return;
  }

  if (action === "set_mute") {
    Stats.setMuted(player, Boolean(data.muted));
    sendCasinoPacket(player, { type: "profile", balance: getBalance(player) });
    return;
  }
  if (action === "set_loss_limit") {
    const res = Stats.setDailyLossLimit(player, data.limitGp);
    sendCasinoPacket(player, { type: "profile", balance: getBalance(player), ...(res.ok ? { notice: res.dailyLossLimitGp > 0 ? `Daily loss limit set to ${res.dailyLossLimitGp.toLocaleString("en-US")} GP.` : "Daily loss limit disabled." } : { error: res.error }) });
    return;
  }
  if (action === "set_pause") {
    const res = Stats.setSelfPause(player, data.minutes);
    sendCasinoPacket(player, { type: "profile", balance: getBalance(player), ...(res.ok ? { notice: `Self-pause activated for ${data.minutes} minute(s).` } : { error: res.error }) });
    return;
  }
  if (action === "stats_history") {
    const scope = data.scope === "admin" ? "admin" : "self";
    const res = Stats.getHistoryFor(player, { scope });
    sendCasinoPacket(player, {
      type: "history",
      balance: getBalance(player),
      ...(res.ok ? { history: res } : { error: res.error }),
    });
    return;
  }

  if (!isNearCasino(player)) {
    bjRemoveViewer(player);
    sendCasinoPacket(player, { type: "close", error: "You walked too far from the Edgeville Casino tables." });
    return;
  }

  if (action.startsWith("bj_")) {
    bjAddViewer(player);
    const prevPhase = bjTable.phase;
    let res = { ok: true };
    if (action === "bj_sync") res = { ok: true };
    else if (action === "bj_join" || action === "bj_sit") res = bjJoin(player, data.seat);
    else if (action === "bj_leave" || action === "bj_leave_seat") res = bjLeaveSeat(player);
    else if (action === "bj_bet" || action === "bj_ready") res = tableBet(player, data.bet);
    else if (action === "bj_deal") res = tableDeal(player, data.bet, false);
    else if (action === "bj_deal_now") res = tableDeal(player, data.bet, true);
    else if (action === "bj_hit") res = tableHit(player);
    else if (action === "bj_stand") res = tableStand(player);
    else if (action === "bj_double") res = tableDouble(player);
    else if (action === "bj_split") res = tableSplit(player);
    else res = { ok: false, error: "Unknown Blackjack action." };

    const extra = new Map();
    if (!res.ok) extra.set(playerKey(player), { error: res.error });
    bjBroadcast(extra);
    return;
  }

  if (action === "rl_spin") {
    const res = Array.isArray(data.bets)
      ? rouletteSpinMulti(player, data.bets)
      : rouletteSpin(player, data.bet, data.betType, data.number);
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
    recordSoloBlackjack(player, session);
  }
  blackjackSessions.delete(key);
  rouletteHistory.delete(key);
  bjRemoveViewer(player, { logout: true });
}

function onStartup() {
  EscrowLedger.recoverOnStartup();
  clearHouseAndSpawnTables(api?.core);
}

// ---- Crash-recovery escrow snapshot (EscrowLedger) ----
// Held Blackjack escrow: locked bets waiting for the deal, and in-round bets (including split
// hands and doubles) whose hand has not been settled yet. Busted hands are already settled (lost).
function escrowSnapshot() {
  const rows = [];
  const t = bjTable;
  if (!t) return rows;
  for (const s of t.seats) {
    if (!s) continue;
    let amount = 0;
    if (s.split && Array.isArray(s.hands)) {
      if (s.inRound) for (const h of s.hands) if (h && h.outcome == null) amount += h.bet;
    } else if (s.inRound && t.phase === "playing") {
      if (s.outcome == null) amount = s.bet;
    } else if (s.ready && !s.inRound) {
      amount = s.bet;
    }
    if (amount > 0) rows.push({ game: "blackjack", player: s.key, amount });
  }
  return rows;
}
EscrowLedger.registerProvider("blackjack", escrowSnapshot);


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
    pluginApi.onPlayerLogout((e) => { onPlayerLogout(e); EscrowLedger.sync(); });
    if (typeof pluginApi.onPlayerLogin === "function") {
      pluginApi.onPlayerLogin((e) => EscrowLedger.deliverTo(e?.player ?? e));
    }
    pluginApi.persistAttribute?.(EscrowLedger.RECEIPTS_ATTR, []);
    pluginApi.onCustomEvent("network:plugin-message", (e) => { onPluginMessage(e); EscrowLedger.sync(); });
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
    isNearCasino,
    isPracticeRingEnabled,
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
    clearSessions: () => { blackjackSessions.clear(); rouletteHistory.clear(); resetBjTable(); },
    rouletteSpinMulti,
    getBjTable,
    serializeTableFor,
    bjJoin,
    bjLeaveSeat,
    tableBet,
    tableDeal,
    tableHit,
    tableStand,
    tableDouble,
    tableSplit,
    escrowSnapshot,
    bjRemoveViewer,
    bjStartRound,
    BJ_TURN_TIMEOUT_MS,
    setInjectedDeck: (d) => { bjInjectedDeck = d; },
    expireTurn: () => {
      const t = getBjTable();
      if (t.phase !== "playing" || t.activeSeat < 0) return false;
      const i = t.activeSeat;
      const seat = t.seats[i];
      if (!seat) return false;
      clearTurnTimer(t);
      seat.done = true;
      seat.message = "Time's up — auto-stood.";
      advanceTurn(t, i);
      bjBroadcast();
      return true;
    },
  },
};
