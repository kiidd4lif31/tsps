"use strict";

/**
 * Val (MAR-175): Solo Boss Rush Mode (extensible for duo later).
 *
 * One gear setup, no banking, back-to-back escalating bosses in a private instanced arena.
 * After each boss, choose Continue or Cash out during a safe intermission.
 * Safe death: NEVER loses worn or inventory items, preserves Hardcore Ironman status,
 * restores stats & teleports to Edgeville (3089, 3502, 0), and keeps 50% of the accumulated pot.
 *
 * Switch "Val:bossRush": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 *
 * Commands:
 *   ::bossrush             - Overview, personal records, active run status & help
 *   ::bossrush start       - Enter Boss Rush with your current gear & inventory
 *   ::bossrush next        - Continue to the next wave during intermission (alias: continue)
 *   ::bossrush cashout     - Cash out 100% of your unclaimed pot during intermission
 *   ::bossrush leave       - Leave Boss Rush (100% during intermission if >=1 wave; 50% mid-fight)
 *   ::bossrush claim       - Claim any pending overflow or disconnect rewards
 *   ::bossrush top         - In-game Boss Rush leaderboard (Journal 119; aliases: lb, hiscores)
 */

const fs = require("node:fs");
const path = require("node:path");

const SWITCH = "Val:bossRush";
const ATTRIBUTE_KEY = "val:bossRush";
const DEFINITION_SOURCE = "val-boss-rush";
const NO_RETREAT_FLAG = "combat:no-retreat";

// ---- Tunable Reward & Balance Constants (Val review before live restart) -------------------------

const COINS_ID = 995;
const PLATINUM_TOKEN_ID = 13204;
const BOSS_MYSTERY_BOX_ID = 50007;
const SLAYER_CASKET_ID = 50008;
const SUPERIOR_SLAYER_BOX_ID = 50009;
const MAX_STACK = 2_147_483_647;

const ITEM_NAMES = Object.freeze({
  [BOSS_MYSTERY_BOX_ID]: "Boss mystery box",
  [SLAYER_CASKET_ID]: "Slayer casket",
  [SUPERIOR_SLAYER_BOX_ID]: "Superior slayer box",
});

/** Per-wave GP added to the unclaimed pot for Waves 1..10 (cumulative 11,500,000 gp). */
const WAVE_GP_REWARDS = Object.freeze([
  250_000,   // Wave 1:  Giant Mole
  400_000,   // Wave 2:  King Black Dragon
  600_000,   // Wave 3:  Sarachnis (+1 Slayer casket)
  800_000,   // Wave 4:  Chaos Elemental
  1_000_000, // Wave 5:  Dagannoth Rex (+1 Boss mystery box)
  1_200_000, // Wave 6:  Kalphite Queen
  1_400_000, // Wave 7:  Commander Zilyana (+1 Superior slayer box)
  1_650_000, // Wave 8:  K'ril Tsutsaroth
  1_950_000, // Wave 9:  General Graardor
  2_250_000, // Wave 10: Corporeal Beast (+2 Boss mystery boxes)
]);

/** Endless (Wave 11+) per-wave GP ramp and hard cap to prevent economy runaway. */
const ENDLESS_GP_STEP = 250_000;
const ENDLESS_GP_CAP = 5_000_000;

/** Guaranteed milestone box rewards added to the pot on clearing these waves. */
const MILESTONE_BOXES = Object.freeze({
  3: [{ id: SLAYER_CASKET_ID, amount: 1 }],
  5: [{ id: BOSS_MYSTERY_BOX_ID, amount: 1 }],
  7: [{ id: SUPERIOR_SLAYER_BOX_ID, amount: 1 }],
  10: [{ id: BOSS_MYSTERY_BOX_ID, amount: 2 }],
});

/** Every N waves past Wave 10 (15, 20, 25, ...), add +1 Boss mystery box. */
const ENDLESS_BOX_INTERVAL = 5;

/** Share of accumulated pot kept on death (0.5 = 50% kept, 50% lost). Cashout keeps 100%. */
const DEATH_KEEP_RATIO = 0.5;

/** Share of accumulated pot kept on mid-fight forfeit / combat-log / disconnect (0.5 = 50%). */
const FORFEIT_KEEP_RATIO = 0.5;

/** Optional intermission HP/Prayer restore fraction (0 = pure endurance, no free refill). */
const INTERMISSION_RESTORE_RATIO = 0;

/** Difficulty scaling curves (monotonic, capped for stability). */
const HP_SCALE_PER_WAVE = 0.08;
const ENDLESS_HP_SCALE_PER_WAVE = 0.18;
const MAX_HP_MULTIPLIER = 10.0;

const DMG_SCALE_PER_WAVE = 0.04;
const ENDLESS_DMG_SCALE_PER_WAVE = 0.06;
const MAX_DAMAGE_MULTIPLIER = 3.0;

/** Broadcast wave milestones every N waves (5, 10, 15, ...). */
const BROADCAST_WAVE_INTERVAL = 5;

/** Generous intermission timeout (3 minutes): auto-cashes out safely if player AFKs. */
const INTERMISSION_TIMEOUT_MS = 180_000;

/** Edgeville home return tile. */
const EDGEVILLE_HOME = Object.freeze({ x: 3089, y: 3502, z: 0 });

/** Flat 8x8 open arena template (KBD / Nightmare Zone arena: x2240..2303, y4672..4735, plane 0). */
const ARENA_TEMPLATE = Object.freeze({
  sourceChunkX: 280,
  sourceChunkY: 584,
  widthChunks: 8,
  heightChunks: 8,
  plane: 0,
  playerLocalX: 36,
  playerLocalY: 8,
  bossLocalX: 36,
  bossLocalY: 20,
});

/** Native Journal interface 119 for in-game leaderboard (shared with ::prestige top / ::logranks top). */
const JOURNAL_GROUP = 119;
const JOURNAL_TITLE = (JOURNAL_GROUP << 16) | 5;
const JOURNAL_CLOSE = (JOURNAL_GROUP << 16) | 8;
const JOURNAL_SWITCH = (JOURNAL_GROUP << 16) | 9;
const JOURNAL_BACK = (JOURNAL_GROUP << 16) | 10;
const JOURNAL_FIRST_LINE = 11;
const JOURNAL_LINE_COUNT = 210;
const JOURNAL_LINES_VARP = 4398;
const JOURNAL_RESET_SCRIPT = 5240;
const JOURNAL_SCROLL_SCRIPT = 2523;
const FLOATER_OVERLAY = (161 << 16) | 18;

/** Commands blocked while inside Boss Rush so players cannot bank/GE/teleport out. */
const BLOCKED_COMMANDS = new Set([
  "bank", "ge", "gecollect", "grandexchange",
  "home", "edge", "edgeville", "tele", "teleport", "teleports", "tp",
  "trade", "shop", "shops",
]);

/**
 * Wave 1..10 iconic arena-safe boss roster.
 * Custom NPC IDs 50030..50039 clone the real boss definitions while guaranteeing:
 * - Zero normal world drops, zero boss KC / pet / collection log double-firing
 * - Zero native-coordinate script crashes (burrowing, room teleports, disarms)
 * - Authentic animations, styles, projectiles, and scaled HP/damage.
 */
const WAVE_ROSTER = Object.freeze([
  {
    wave: 1, id: 50030, baseId: 5779, name: "Boss Rush: Giant Mole", short: "Giant Mole",
    baseHp: 220, baseMaxHit: 21, attackSpeed: 4, reach: 1,
    attacks: [
      { style: "MELEE", anim: 3312, weight: 10 },
    ],
  },
  {
    wave: 2, id: 50031, baseId: 239, name: "Boss Rush: King Black Dragon", short: "King Black Dragon",
    baseHp: 260, baseMaxHit: 25, attackSpeed: 4, reach: 8,
    attacks: [
      { style: "MELEE", anim: 91, weight: 5 },
      { style: "MAGIC", anim: 81, projectile: 393, weight: 5 },
    ],
  },
  {
    wave: 3, id: 50032, baseId: 8713, name: "Boss Rush: Sarachnis", short: "Sarachnis",
    baseHp: 340, baseMaxHit: 27, attackSpeed: 4, reach: 8,
    attacks: [
      { style: "MELEE", anim: 8318, weight: 6 },
      { style: "RANGED", anim: 4410, projectile: 1686, weight: 4 },
    ],
  },
  {
    wave: 4, id: 50033, baseId: 2054, name: "Boss Rush: Chaos Elemental", short: "Chaos Elemental",
    baseHp: 380, baseMaxHit: 28, attackSpeed: 5, reach: 10,
    attacks: [
      { style: "MAGIC", anim: 3147, projectile: 557, weight: 6 },
      { style: "RANGED", anim: 3147, projectile: 554, weight: 4 },
    ],
  },
  {
    wave: 5, id: 50034, baseId: 2267, name: "Boss Rush: Dagannoth Rex", short: "Dagannoth Rex",
    baseHp: 440, baseMaxHit: 31, attackSpeed: 4, reach: 1,
    attacks: [
      { style: "MELEE", anim: 2853, weight: 10 },
    ],
  },
  {
    wave: 6, id: 50035, baseId: 963, name: "Boss Rush: Kalphite Queen", short: "Kalphite Queen",
    baseHp: 500, baseMaxHit: 32, attackSpeed: 4, reach: 10,
    attacks: [
      { style: "MELEE", anim: 6241, weight: 3 },
      { style: "MAGIC", anim: 6240, projectile: 280, weight: 4 },
      { style: "RANGED", anim: 6240, projectile: 288, weight: 3 },
    ],
  },
  {
    wave: 7, id: 50036, baseId: 2205, name: "Boss Rush: Commander Zilyana", short: "Commander Zilyana",
    baseHp: 560, baseMaxHit: 34, attackSpeed: 3, reach: 6,
    attacks: [
      { style: "MELEE", anim: 6967, weight: 6 },
      { style: "MAGIC", anim: 6970, projectile: 1221, weight: 4 },
    ],
  },
  {
    wave: 8, id: 50037, baseId: 3129, name: "Boss Rush: K'ril Tsutsaroth", short: "K'ril Tsutsaroth",
    baseHp: 620, baseMaxHit: 37, attackSpeed: 5, reach: 8,
    attacks: [
      { style: "MELEE", anim: 6948, weight: 6 },
      { style: "MAGIC", anim: 6950, projectile: 1225, weight: 4 },
    ],
  },
  {
    wave: 9, id: 50038, baseId: 2215, name: "Boss Rush: General Graardor", short: "General Graardor",
    baseHp: 700, baseMaxHit: 40, attackSpeed: 5, reach: 8,
    attacks: [
      { style: "MELEE", anim: 7018, weight: 6 },
      { style: "RANGED", anim: 7021, projectile: 1202, weight: 4 },
    ],
  },
  {
    wave: 10, id: 50039, baseId: 319, name: "Boss Rush: Corporeal Beast", short: "Corporeal Beast",
    baseHp: 820, baseMaxHit: 45, attackSpeed: 4, reach: 10,
    attacks: [
      { style: "MELEE", anim: 1682, weight: 5 },
      { style: "MAGIC", anim: 1680, projectile: 316, weight: 5 },
    ],
  },
]);

const ROSTER_IDS = new Set(WAVE_ROSTER.map((b) => b.id));

// ---- Module State --------------------------------------------------------------------------------

let api = null;
let core = null;
let runSerial = 0;
let BossRushAreaClass = null;
let dbPathOverride = null;
let nowFn = () => Date.now();
let rngFn = () => Math.random();

/** Active runs keyed by lowercase username (also mapped by Player reference for fast lookups). */
const activeRunsByUser = new Map();
const activeRunsByPlayer = new WeakMap();
/** Optional test/runtime hooks for area creation and NPC spawning in unit tests. */
const hooks = {
  createArea: null,
  spawnNpc: null,
  deliverCoins: null,
  deliverItem: null,
};

// ---- Core & Switch Helpers -----------------------------------------------------------------------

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

function isEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function getCore() {
  if (core) return core;
  if (api?.core) return api.core;
  const pm = pluginManager();
  return pm?.getCoreApi?.() ?? null;
}

function isPlayer(p) {
  return Boolean(p) && (p.isPlayer?.() ?? true);
}

function usernameOf(player) {
  return String(player?.getUsername?.() ?? player?.username ?? "").trim();
}

function userKeyOf(player) {
  return usernameOf(player).toLowerCase();
}

function tell(player, message) {
  try {
    player?.sendMessage?.(message);
  } catch { /* mock */ }
}

function broadcast(message) {
  try {
    getCore()?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(message));
  } catch { /* no world */ }
}

function locationOf(x, y, z) {
  const Location = getCore()?.Location;
  return Location ? new Location(x, y, z) : { x, y, z, getX: () => x, getY: () => y, getZ: () => z, clone: () => locationOf(x, y, z) };
}

function formatNumber(n) {
  return Math.max(0, Math.floor(Number(n) || 0)).toLocaleString("en-US");
}

function formatGp(gp) {
  const n = Math.max(0, Math.floor(Number(gp) || 0));
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return (Number.isInteger(m) ? String(m) : m.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")) + "m gp";
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return (Number.isInteger(k) ? String(k) : k.toFixed(1).replace(/\.0$/, "")) + "k gp";
  }
  return n + " gp";
}

function formatDurationMs(ms) {
  const totalMs = Math.max(0, Math.floor(Number(ms) || 0));
  const totalSec = Math.floor(totalMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((totalMs % 1000) / 100);
  if (mins > 0) return mins + "m " + String(secs).padStart(2, "0") + "." + tenths + "s";
  return secs + "." + tenths + "s";
}

function isUltimateIronman(player) {
  try {
    const query = { player, mode: "none" };
    api?.emitCustomEvent?.("ironman:mode", query);
    if (query.mode === "ultimate") return true;
  } catch { /* ignore */ }
  return player?.getAttribute?.("ironman:mode") === "ultimate";
}

// ---- Scaling & Reward Formulas -------------------------------------------------------------------

function hpMultiplierForWave(wave) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  if (w <= WAVE_ROSTER.length) {
    return Number((1 + (w - 1) * HP_SCALE_PER_WAVE).toFixed(4));
  }
  const base10 = 1 + (WAVE_ROSTER.length - 1) * HP_SCALE_PER_WAVE;
  const raw = base10 + (w - WAVE_ROSTER.length) * ENDLESS_HP_SCALE_PER_WAVE;
  return Number(Math.min(MAX_HP_MULTIPLIER, raw).toFixed(4));
}

function damageMultiplierForWave(wave) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  if (w <= WAVE_ROSTER.length) {
    return Number((1 + (w - 1) * DMG_SCALE_PER_WAVE).toFixed(4));
  }
  const base10 = 1 + (WAVE_ROSTER.length - 1) * DMG_SCALE_PER_WAVE;
  const raw = base10 + (w - WAVE_ROSTER.length) * ENDLESS_DMG_SCALE_PER_WAVE;
  return Number(Math.min(MAX_DAMAGE_MULTIPLIER, raw).toFixed(4));
}

function bossForWave(wave) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  const index = (w - 1) % WAVE_ROSTER.length;
  const cycle = Math.floor((w - 1) / WAVE_ROSTER.length);
  const template = WAVE_ROSTER[index];
  const hpMult = hpMultiplierForWave(w);
  const dmgMult = damageMultiplierForWave(w);
  const scaledHp = Math.max(1, Math.round(template.baseHp * hpMult));
  const scaledMaxHit = Math.max(1, Math.round(template.baseMaxHit * dmgMult));
  return {
    ...template,
    wave: w,
    cycle,
    hpMultiplier: hpMult,
    damageMultiplier: dmgMult,
    scaledHp,
    scaledMaxHit,
    displayName: cycle > 0 ? template.short + " (Tier " + (cycle + 1) + ")" : template.short,
  };
}

function gpRewardForWave(wave) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  if (w <= WAVE_GP_REWARDS.length) return WAVE_GP_REWARDS[w - 1];
  const base10 = WAVE_GP_REWARDS[WAVE_GP_REWARDS.length - 1];
  return Math.min(ENDLESS_GP_CAP, base10 + (w - WAVE_GP_REWARDS.length) * ENDLESS_GP_STEP);
}

function boxRewardsForWave(wave) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  if (MILESTONE_BOXES[w]) {
    return MILESTONE_BOXES[w].map((b) => ({ id: b.id, amount: b.amount }));
  }
  if (w > WAVE_ROSTER.length && (w - WAVE_ROSTER.length) % ENDLESS_BOX_INTERVAL === 0) {
    return [{ id: BOSS_MYSTERY_BOX_ID, amount: 1 }];
  }
  return [];
}

function rewardForWave(wave) {
  return {
    wave: Math.max(1, Math.floor(Number(wave) || 1)),
    gp: gpRewardForWave(wave),
    boxes: boxRewardsForWave(wave),
  };
}

function scalePot(pot, ratio) {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const gp = Math.floor(Math.max(0, Number(pot?.gp) || 0) * r);
  const boxes = {};
  for (const [idStr, amt] of Object.entries(pot?.boxes ?? {})) {
    const kept = Math.floor(Math.max(0, Number(amt) || 0) * r);
    if (kept > 0) boxes[idStr] = kept;
  }
  return { gp, boxes };
}

function formatPotSummary(pot) {
  const parts = [formatGp(pot?.gp ?? 0)];
  for (const [idStr, amt] of Object.entries(pot?.boxes ?? {})) {
    const count = Math.floor(Number(amt) || 0);
    if (count <= 0) continue;
    const id = Number(idStr);
    const label = ITEM_NAMES[id] ?? ("Item #" + id);
    parts.push(count + "x " + label + (count > 1 ? (label.endsWith("x") ? "es" : "s") : ""));
  }
  return parts.join(" + ");
}

function potIsEmpty(pot) {
  if ((Number(pot?.gp) || 0) > 0) return false;
  for (const amt of Object.values(pot?.boxes ?? {})) {
    if ((Number(amt) || 0) > 0) return false;
  }
  return true;
}

// ---- Persistence (Player Attribute) --------------------------------------------------------------

function defaultState() {
  return {
    bestWave: 0,
    bestWaveTimeMs: 0,
    totalRuns: 0,
    totalWavesCleared: 0,
    bestCashoutGp: 0,
    totalCashedOutGp: 0,
    lastRunAt: 0,
    pendingClaim: { gp: 0, boxes: {} },
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== "object") return base;
  base.bestWave = Math.max(0, Math.floor(Number(raw.bestWave) || 0));
  base.bestWaveTimeMs = Math.max(0, Math.floor(Number(raw.bestWaveTimeMs) || 0));
  base.totalRuns = Math.max(0, Math.floor(Number(raw.totalRuns) || 0));
  base.totalWavesCleared = Math.max(0, Math.floor(Number(raw.totalWavesCleared) || 0));
  base.bestCashoutGp = Math.max(0, Math.floor(Number(raw.bestCashoutGp) || 0));
  base.totalCashedOutGp = Math.max(0, Math.floor(Number(raw.totalCashedOutGp) || 0));
  base.lastRunAt = Math.max(0, Math.floor(Number(raw.lastRunAt) || 0));
  if (raw.pendingClaim && typeof raw.pendingClaim === "object") {
    base.pendingClaim.gp = Math.max(0, Math.floor(Number(raw.pendingClaim.gp) || 0));
    if (raw.pendingClaim.boxes && typeof raw.pendingClaim.boxes === "object") {
      for (const [k, v] of Object.entries(raw.pendingClaim.boxes)) {
        const n = Math.max(0, Math.floor(Number(v) || 0));
        if (n > 0) base.pendingClaim.boxes[String(k)] = n;
      }
    }
  }
  return base;
}

function getState(player) {
  return normalizeState(player?.getAttribute?.(ATTRIBUTE_KEY));
}

function saveState(player, state, reason = "boss-rush") {
  const normalized = normalizeState(state);
  player?.setAttribute?.(ATTRIBUTE_KEY, normalized);
  try {
    api?.emitCustomEvent?.("persistence:save", { player, reason });
  } catch { /* ignore */ }
  return normalized;
}

function addToPendingClaim(state, gp, boxes) {
  state.pendingClaim.gp = Math.max(0, Math.floor(state.pendingClaim.gp || 0)) + Math.max(0, Math.floor(gp || 0));
  for (const [idStr, amt] of Object.entries(boxes ?? {})) {
    const n = Math.max(0, Math.floor(Number(amt) || 0));
    if (n <= 0) continue;
    state.pendingClaim.boxes[idStr] = (state.pendingClaim.boxes[idStr] || 0) + n;
  }
}

// ---- Reward Delivery (Inventory -> Bank -> Pending Claim) ----------------------------------------

function itemStackable(id) {
  if (id === COINS_ID || id === PLATINUM_TOKEN_ID) return true;
  try {
    const def = getCore()?.ItemDefinition?.forId?.(id);
    if (def && typeof def.isStackable === "function") return def.isStackable() === true;
  } catch { /* mock */ }
  return false;
}

function addStackableToContainer(container, id, amount) {
  if (!container || amount <= 0) return 0;
  const Item = getCore()?.Item;
  if (!Item) return 0;
  const current = Number(container.getAmount?.(id) ?? 0);
  const hasSlot = current > 0 || (container.getFreeSlots?.() ?? 0) > 0;
  if (!hasSlot) return 0;
  const space = Math.max(0, MAX_STACK - current);
  const toAdd = Math.min(amount, space);
  if (toAdd <= 0) return 0;
  const item = new Item(id, toAdd);
  if (typeof container.addItem === "function") container.addItem(item);
  else if (typeof container.add === "function") container.add(item, false);
  try { container.refreshItems?.(); } catch { /* mock */ }
  return toAdd;
}

function addNonStackableToContainer(container, id, amount) {
  if (!container || amount <= 0) return 0;
  const Item = getCore()?.Item;
  if (!Item) return 0;
  const free = Math.max(0, Number(container.getFreeSlots?.() ?? 0));
  const toAdd = Math.min(amount, free);
  if (toAdd <= 0) return 0;
  for (let i = 0; i < toAdd; i++) {
    const item = new Item(id, 1);
    if (typeof container.addItem === "function") container.addItem(item);
    else if (typeof container.add === "function") container.add(item, false);
  }
  try { container.refreshItems?.(); } catch { /* mock */ }
  return toAdd;
}

function deliverCoins(player, gp) {
  const total = Math.max(0, Math.floor(Number(gp) || 0));
  if (total <= 0) return { deliveredGp: 0, remainingGp: 0, via: [] };
  if (hooks.deliverCoins) return hooks.deliverCoins(player, total);

  let remaining = total;
  const via = [];
  const inv = player?.getInventory?.();
  const uim = isUltimateIronman(player);
  const bank = uim ? null : player?.getBank?.(0);

  // 1. Coins to inventory
  const invCoins = addStackableToContainer(inv, COINS_ID, remaining);
  if (invCoins > 0) { remaining -= invCoins; via.push("inventory"); }

  // 2. Platinum tokens to inventory if still remaining >= 1000
  if (remaining >= 1000) {
    const tokensWanted = Math.floor(remaining / 1000);
    const invTokens = addStackableToContainer(inv, PLATINUM_TOKEN_ID, tokensWanted);
    if (invTokens > 0) { remaining -= invTokens * 1000; via.push("platinum tokens (inventory)"); }
  }

  // 3. Bank fallback (skip for UIM)
  if (remaining > 0 && bank) {
    const bankCoins = addStackableToContainer(bank, COINS_ID, remaining);
    if (bankCoins > 0) { remaining -= bankCoins; via.push("bank"); }
    if (remaining >= 1000) {
      const tokensWanted = Math.floor(remaining / 1000);
      const bankTokens = addStackableToContainer(bank, PLATINUM_TOKEN_ID, tokensWanted);
      if (bankTokens > 0) { remaining -= bankTokens * 1000; via.push("platinum tokens (bank)"); }
    }
  }

  return { deliveredGp: total - remaining, remainingGp: remaining, via };
}

function deliverItem(player, id, amount) {
  const total = Math.max(0, Math.floor(Number(amount) || 0));
  if (total <= 0) return { delivered: 0, remaining: 0, via: [] };
  if (hooks.deliverItem) return hooks.deliverItem(player, id, total);

  let remaining = total;
  const via = [];
  const stackable = itemStackable(id);
  const inv = player?.getInventory?.();
  const uim = isUltimateIronman(player);
  const bank = uim ? null : player?.getBank?.(0);

  const invAdded = stackable
    ? addStackableToContainer(inv, id, remaining)
    : addNonStackableToContainer(inv, id, remaining);
  if (invAdded > 0) { remaining -= invAdded; via.push("inventory"); }

  if (remaining > 0 && bank) {
    // Bank items always stack in bank slots
    const bankAdded = addStackableToContainer(bank, id, remaining);
    if (bankAdded > 0) { remaining -= bankAdded; via.push("bank"); }
  }

  return { delivered: total - remaining, remaining, via };
}

/** Delivers a pot { gp, boxes } to player, queueing any overflow into state.pendingClaim. */
function payoutPot(player, state, pot, options = {}) {
  const queueOnly = options.queueOnly === true;
  const overflowBoxes = {};
  let overflowGp = 0;
  let deliveredGp = 0;
  const deliveredBoxes = {};

  if (queueOnly) {
    overflowGp = Math.max(0, Math.floor(Number(pot?.gp) || 0));
    for (const [idStr, amt] of Object.entries(pot?.boxes ?? {})) {
      const n = Math.max(0, Math.floor(Number(amt) || 0));
      if (n > 0) overflowBoxes[idStr] = n;
    }
  } else {
    const coinRes = deliverCoins(player, pot?.gp ?? 0);
    deliveredGp = coinRes.deliveredGp;
    overflowGp = coinRes.remainingGp;
    for (const [idStr, amt] of Object.entries(pot?.boxes ?? {})) {
      const id = Number(idStr);
      const res = deliverItem(player, id, amt);
      if (res.delivered > 0) deliveredBoxes[idStr] = res.delivered;
      if (res.remaining > 0) overflowBoxes[idStr] = res.remaining;
    }
  }

  const hasOverflow = overflowGp > 0 || Object.keys(overflowBoxes).length > 0;
  if (hasOverflow) {
    addToPendingClaim(state, overflowGp, overflowBoxes);
  }

  return {
    delivered: { gp: deliveredGp, boxes: deliveredBoxes },
    overflow: { gp: overflowGp, boxes: overflowBoxes },
    hasOverflow,
  };
}

// ---- Custom NPC Definitions & Arena-Safe Combat Methods ------------------------------------------

function customNpcRows() {
  return WAVE_ROSTER.map((boss) => ({
    kind: "npc",
    id: boss.id,
    baseId: boss.baseId,
    fields: { name: boss.name },
  }));
}

function registerDefinitions() {
  const CD = getCore()?.CacheDefinitions;
  if (!CD?.registerCustomDefinitions) return false;
  try {
    const missing = customNpcRows().filter((row) => CD.getCustomDefinitionOwner?.("npc", row.id) !== DEFINITION_SOURCE);
    if (missing.length === 0) return true;
    CD.registerCustomDefinitions(customNpcRows(), DEFINITION_SOURCE);
    for (const boss of WAVE_ROSTER) getCore()?.NpcDefinition?.invalidateCache?.(boss.id);
    return true;
  } catch (error) {
    console.error("[ValBossRush] could not register custom boss definitions:", error?.message ?? error);
    return false;
  }
}

function pickAttack(attacks) {
  let total = 0;
  for (const a of attacks) total += a.weight ?? 1;
  let roll = rngFn() * total;
  for (const a of attacks) {
    roll -= a.weight ?? 1;
    if (roll <= 0) return a;
  }
  return attacks[0];
}

function createBossCombatMethod(bossDef) {
  const c = getCore();
  if (!c?.CombatMethod || !c?.CombatType || !c?.CombatFactory || !c?.PendingHit || !c?.Animation) return null;
  const { CombatMethod, CombatType, CombatFactory, PendingHit, Animation, Projectile } = c;

  return class BossRushCombatMethod extends CombatMethod {
    constructor() {
      super();
      this.currentAttack = bossDef.attacks[0];
      this.hitDelay = 0;
    }

    type() {
      return CombatType[this.currentAttack?.style ?? "MELEE"] ?? CombatType.MELEE;
    }

    attackDistance() {
      return bossDef.reach ?? 1;
    }

    attackSpeed() {
      return bossDef.attackSpeed ?? 4;
    }

    start(npc, target) {
      const attack = pickAttack(bossDef.attacks);
      this.currentAttack = attack;
      this.hitDelay = 0;
      if (!attack) return;
      if (attack.anim) {
        try { npc.performAnimation(new Animation(attack.anim)); } catch { /* mock */ }
      }
      if (attack.projectile && Projectile?.createProjectile && target) {
        try {
          const dist = Projectile.centreOf(npc).getDistance(Projectile.centreOf(target));
          const start = 35;
          const end = start + 10 + Math.max(1, dist) * 8;
          Projectile.createProjectile(npc, target, attack.projectile, start, end, 43, 31)
            .withAngle(15)
            .withProgress(11)
            .sendProjectile();
          this.hitDelay = Projectile.ticksToLand ? Projectile.ticksToLand(end) : 1;
        } catch {
          this.hitDelay = 1;
        }
      }
    }

    hits(npc, target) {
      const meta = npc?.__valBossRush;
      const maxHit = meta?.scaledMaxHit ?? bossDef.baseMaxHit;
      const delay = this.hitDelay || 0;
      const hit = new PendingHit(npc, target, this, delay);
      CombatFactory.applyStyleDamage(hit, maxHit, { minHit: 0, bypassProtectionPrayer: false });
      return [hit];
    }
  };
}

function registerCombatMethods(pluginApi) {
  if (!pluginApi?.registerNpcCombatMethodProvider) return;
  for (const boss of WAVE_ROSTER) {
    const MethodClass = createBossCombatMethod(boss);
    if (MethodClass) {
      pluginApi.registerNpcCombatMethodProvider(boss.id, MethodClass, { singleton: false });
    }
  }
}

// ---- Instanced Arena Area ------------------------------------------------------------------------

function getAreaClass() {
  if (BossRushAreaClass) return BossRushAreaClass;
  const c = getCore();
  if (!c?.TemplatedInstanceArea) return null;
  const { TemplatedInstanceArea } = c;

  BossRushAreaClass = class BossRushArea extends TemplatedInstanceArea {
    constructor(run) {
      super(ARENA_TEMPLATE.widthChunks, ARENA_TEMPLATE.heightChunks);
      this.run = run;
      this.isBossRushInstance = true;
      for (let x = 0; x < ARENA_TEMPLATE.widthChunks; x++) {
        for (let y = 0; y < ARENA_TEMPLATE.heightChunks; y++) {
          this.setChunk(ARENA_TEMPLATE.plane, x, y, {
            sourceChunkX: ARENA_TEMPLATE.sourceChunkX + x,
            sourceChunkY: ARENA_TEMPLATE.sourceChunkY + y,
            sourcePlane: ARENA_TEMPLATE.plane,
            rotation: 0,
          });
        }
      }
    }

    getName() {
      return "Boss Rush Arena";
    }

    isMulti() {
      return true;
    }

    allowSummonPet() {
      return false;
    }

    canTeleport() {
      return this.run?.allowInternalMove === true ? true : false;
    }

    playerSpawnTile() {
      return this.tile(ARENA_TEMPLATE.playerLocalX, ARENA_TEMPLATE.playerLocalY, ARENA_TEMPLATE.plane);
    }

    bossSpawnTile() {
      return this.tile(ARENA_TEMPLATE.bossLocalX, ARENA_TEMPLATE.bossLocalY, ARENA_TEMPLATE.plane);
    }

    postLeave(mobile, logout) {
      super.postLeave(mobile, logout);
      if (!mobile?.isPlayer?.()) return;
      const player = mobile.getAsPlayer?.() ?? mobile;
      if (logout) {
        handleDisconnectOrLogout(player, "area-logout");
      }
    }

    destroy() {
      if (this.isDestroyed?.()) return;
      super.destroy();
    }
  };

  return BossRushAreaClass;
}

// ---- Active Run Lookup & Lifecycle ---------------------------------------------------------------

function activeRunOf(player) {
  if (!player) return null;
  const direct = activeRunsByPlayer.get(player);
  if (direct && !direct.ended) return direct;
  const key = userKeyOf(player);
  if (!key) return null;
  const byKey = activeRunsByUser.get(key);
  return byKey && !byKey.ended ? byKey : null;
}

function isInBossRush(player) {
  return activeRunOf(player) !== null;
}

function clearIntermissionTimer(run) {
  if (run?.intermissionTimer) {
    clearTimeout(run.intermissionTimer);
    run.intermissionTimer = null;
  }
}

function removeRunNpc(run) {
  const npc = run?.bossNpc;
  if (!npc) return;
  run.bossNpc = null;
  try {
    npc.__skipDefaultRespawn = true;
    npc.getCombat?.()?.reset?.();
    if (run.area && typeof run.area.remove === "function") run.area.remove(npc);
    if (typeof npc.setArea === "function") npc.setArea(null);
    const removeQ = getCore()?.World?.getRemoveNPCQueue?.();
    if (removeQ && typeof removeQ.push === "function") removeQ.push(npc);
  } catch { /* mock */ }
}

function destroyRunInstance(run) {
  if (!run) return;
  clearIntermissionTimer(run);
  removeRunNpc(run);
  if (run.area) {
    const area = run.area;
    run.area = null;
    try { area.destroy?.(); } catch { /* mock */ }
  }
}

function unregisterRun(run) {
  if (!run) return;
  run.ended = true;
  for (const p of run.players) {
    activeRunsByPlayer.delete(p);
    const k = userKeyOf(p);
    if (k && activeRunsByUser.get(k) === run) activeRunsByUser.delete(k);
  }
}

function movePlayerSafely(player, dest, run) {
  if (run) run.allowInternalMove = true;
  try {
    if (typeof player.moveTo === "function") player.moveTo(dest);
    else if (typeof player.setLocation === "function") player.setLocation(dest);
  } finally {
    if (run) run.allowInternalMove = false;
  }
}

function restorePlayerFull(player) {
  try { player.resetAttributes?.(); } catch { /* mock */ }
  try { player.setPoisonDamage?.(0); } catch { /* mock */ }
  try { player.setVenomDamage?.(0); } catch { /* mock */ }
  try { player.setSkullTimer?.(0); } catch { /* mock */ }
  try { player.setRunEnergy?.(100); } catch { /* mock */ }
  try { player.setSpecialPercentage?.(100); } catch { /* mock */ }
  try { player.getCombat?.()?.reset?.(); } catch { /* mock */ }
  try { player.getMovementQueue?.()?.setBlockMovement?.(false); } catch { /* mock */ }
  try { player.setUntargetable?.(false); } catch { /* mock */ }
  try {
    const Skill = getCore()?.Skill;
    const sm = player.getSkillManager?.();
    if (Skill && sm) {
      if (Skill.HITPOINTS) sm.setCurrentLevel?.(Skill.HITPOINTS, sm.getMaxLevel?.(Skill.HITPOINTS) ?? 99, true);
      if (Skill.PRAYER) sm.setCurrentLevel?.(Skill.PRAYER, sm.getMaxLevel?.(Skill.PRAYER) ?? 99, true);
    }
  } catch { /* mock */ }
}

function applyOptionalIntermissionRestore(player) {
  if (!(INTERMISSION_RESTORE_RATIO > 0)) return;
  try {
    const Skill = getCore()?.Skill;
    const sm = player.getSkillManager?.();
    if (!Skill || !sm) return;
    for (const s of [Skill.HITPOINTS, Skill.PRAYER]) {
      if (!s) continue;
      const max = Number(sm.getMaxLevel?.(s) ?? 0);
      const cur = Number(sm.getCurrentLevel?.(s) ?? 0);
      if (max > 0 && cur < max) {
        const next = Math.min(max, cur + Math.ceil(max * INTERMISSION_RESTORE_RATIO));
        sm.setCurrentLevel?.(s, next, true);
      }
    }
  } catch { /* mock */ }
}

// ---- Starting & Running Waves --------------------------------------------------------------------

function canStartBossRush(player) {
  if (!isEnabled()) return { ok: false, reason: "Boss Rush is currently disabled." };
  if (!isPlayer(player)) return { ok: false, reason: "Only players can enter Boss Rush." };
  if (activeRunOf(player)) return { ok: false, reason: "You are already in a Boss Rush run! Use ::bossrush status." };
  if (player.isDying?.() || (player.getHitpoints?.() ?? 1) <= 0) {
    return { ok: false, reason: "You cannot enter Boss Rush while dying." };
  }
  if (player.getCombat?.()?.inCombat?.()) {
    return { ok: false, reason: "Finish your current combat before entering Boss Rush." };
  }
  if ((player.getWildernessLevel?.() ?? 0) > 0) {
    return { ok: false, reason: "You cannot enter Boss Rush from the Wilderness." };
  }
  if (player.getPrivateArea?.()) {
    return { ok: false, reason: "Leave your current instance before starting Boss Rush." };
  }
  return { ok: true };
}

function spawnWaveBoss(run, wave) {
  const bossInfo = bossForWave(wave);
  registerDefinitions();
  const spawnTile = run.area?.bossSpawnTile?.() ?? locationOf(ARENA_TEMPLATE.bossLocalX, ARENA_TEMPLATE.bossLocalY, 0);
  const uniqueKey = "val-boss-rush:" + run.id + ":wave:" + wave;
  let npc = null;
  try {
    npc = hooks.spawnNpc
      ? hooks.spawnNpc({ id: bossInfo.id, x: spawnTile.getX(), y: spawnTile.getY(), z: spawnTile.getZ(), wanderRadius: 2, unique: uniqueKey, bossInfo, run })
      : api?.spawnNpc?.({ id: bossInfo.id, x: spawnTile.getX(), y: spawnTile.getY(), z: spawnTile.getZ(), wanderRadius: 2, unique: uniqueKey });
  } catch (error) {
    console.error("[ValBossRush] failed to spawn wave " + wave + " boss:", error?.message ?? error);
  }
  if (!npc) return null;

  npc.__skipDefaultRespawn = true;
  npc.__valBossRush = {
    runId: run.id,
    wave,
    bossId: bossInfo.id,
    scaledHp: bossInfo.scaledHp,
    scaledMaxHit: bossInfo.scaledMaxHit,
    hpMultiplier: bossInfo.hpMultiplier,
    damageMultiplier: bossInfo.damageMultiplier,
  };

  try { npc.setMaxHitpoints?.(bossInfo.scaledHp); } catch { /* mock */ }
  try { npc.setHitpoints?.(bossInfo.scaledHp); } catch { /* mock */ }
  try { npc.setFlag?.(NO_RETREAT_FLAG); } catch { /* mock */ }
  try { run.area?.add?.(npc); } catch { /* mock */ }
  try { npc.getCombat?.()?.attack?.(run.leader); } catch { /* mock */ }

  run.phase = "fighting";
  run.currentWave = wave;
  run.currentBoss = bossInfo;
  run.bossNpc = npc;
  run.waveStartedAt = nowFn();

  tell(
    run.leader,
    "<col=ff7000>[Boss Rush]</col> Wave " + wave + ": <col=ff0000>" + bossInfo.displayName + "</col> " +
    "(HP: " + formatNumber(bossInfo.scaledHp) + " [" + bossInfo.hpMultiplier.toFixed(2) + "x], Max Hit: " + bossInfo.scaledMaxHit + "). Fight!"
  );
  return npc;
}

function startRun(player) {
  const check = canStartBossRush(player);
  if (!check.ok) {
    tell(player, "<col=ff0000>[Boss Rush]</col> " + check.reason);
    return { ok: false, reason: check.reason };
  }

  const run = {
    id: ++runSerial,
    leader: player,
    players: [player], // Solo now; array kept clean for future duo support
    area: null,
    phase: "starting", // "starting" | "fighting" | "intermission" | "ended"
    currentWave: 0,
    wavesCleared: 0,
    currentBoss: null,
    bossNpc: null,
    pot: { gp: 0, boxes: {} },
    elapsedCombatMs: 0,
    waveStartedAt: 0,
    intermissionTimer: null,
    allowInternalMove: false,
    ended: false,
  };

  try {
    if (hooks.createArea) {
      run.area = hooks.createArea(run);
    } else {
      const AreaClass = getAreaClass();
      if (!AreaClass) {
        tell(player, "<col=ff0000>[Boss Rush]</col> Instanced arena system is unavailable.");
        return { ok: false, reason: "no-area-class" };
      }
      run.area = new AreaClass(run);
    }
  } catch (error) {
    console.error("[ValBossRush] could not allocate arena instance:", error?.message ?? error);
    tell(player, "<col=ff0000>[Boss Rush]</col> Could not create an arena instance right now. Try again shortly.");
    return { ok: false, reason: "area-alloc-failed" };
  }

  activeRunsByPlayer.set(player, run);
  activeRunsByUser.set(userKeyOf(player), run);

  const playerSpawn = run.area?.playerSpawnTile?.() ?? locationOf(ARENA_TEMPLATE.playerLocalX, ARENA_TEMPLATE.playerLocalY, 0);
  try { run.area?.add?.(player); } catch { /* mock */ }
  movePlayerSafely(player, playerSpawn, run);

  tell(
    player,
    "<col=ff7000>[Boss Rush]</col> Welcome to Boss Rush! No banking, no teleports. " +
    "Deaths are SAFE (never lose gear; keep " + Math.round(DEATH_KEEP_RATIO * 100) + "% of your pot). Cash out between waves for 100%!"
  );

  const npc = spawnWaveBoss(run, 1);
  if (!npc) {
    destroyRunInstance(run);
    unregisterRun(run);
    movePlayerSafely(player, locationOf(EDGEVILLE_HOME.x, EDGEVILLE_HOME.y, EDGEVILLE_HOME.z), null);
    tell(player, "<col=ff0000>[Boss Rush]</col> Failed to spawn Wave 1 boss. Returned to Edgeville.");
    return { ok: false, reason: "spawn-failed" };
  }

  return { ok: true, run };
}

function recordProgressAndCheckRecord(player, state, wavesCleared, elapsedMs, cashoutGp) {
  const prevTop = getLeaderboardEntries({ limit: 1 })[0] ?? null;
  let newPersonalBest = false;
  if (
    wavesCleared > state.bestWave ||
    (wavesCleared > 0 && wavesCleared === state.bestWave && (state.bestWaveTimeMs === 0 || elapsedMs < state.bestWaveTimeMs))
  ) {
    state.bestWave = wavesCleared;
    state.bestWaveTimeMs = Math.max(1, Math.floor(elapsedMs));
    newPersonalBest = true;
  }
  state.totalRuns += 1;
  state.totalWavesCleared += wavesCleared;
  if (cashoutGp > state.bestCashoutGp) state.bestCashoutGp = cashoutGp;
  state.totalCashedOutGp += cashoutGp;
  state.lastRunAt = nowFn();

  const isNewServerRecord = wavesCleared > 0 && (
    !prevTop ||
    wavesCleared > prevTop.bestWave ||
    (wavesCleared === prevTop.bestWave && elapsedMs < prevTop.bestWaveTimeMs && prevTop.name.toLowerCase() !== userKeyOf(player))
  );

  return { newPersonalBest, isNewServerRecord };
}

function openIntermissionPrompt(run) {
  const player = run.leader;
  const nextWave = run.wavesCleared + 1;
  const nextBoss = bossForWave(nextWave);
  const potText = formatPotSummary(run.pot);
  const keepPct = Math.round(DEATH_KEEP_RATIO * 100);

  tell(
    player,
    "<col=006600>[Boss Rush]</col> Wave " + run.wavesCleared + " cleared! " +
    "Total time: " + formatDurationMs(run.elapsedCombatMs) + " | Unclaimed pot: <col=ffff00>" + potText + "</col>."
  );
  tell(
    player,
    "<col=ff7000>[Boss Rush]</col> Next up: Wave " + nextWave + " — " + nextBoss.displayName +
    " (HP: " + formatNumber(nextBoss.scaledHp) + ", " + nextBoss.hpMultiplier.toFixed(2) + "x). " +
    "Cash out for 100%, or Continue (dying keeps " + keepPct + "% of pot, never loses gear)."
  );
  tell(player, "Commands: ::bossrush next | ::bossrush cashout | ::bossrush leave");

  if (typeof api?.sendMultiChatboxPrompt === "function") {
    try {
      api.sendMultiChatboxPrompt(
        player,
        "Boss Rush — Wave " + run.wavesCleared + " Cleared (" + potText + ")",
        "Continue to Wave " + nextWave + " (" + nextBoss.displayName + ")",
        () => continueNextWave(player),
        "Cash out 100% (" + potText + ")",
        () => cashoutRun(player)
      );
    } catch { /* mock */ }
  }
}

function onBossKilled(run, killedNpc) {
  if (!run || run.ended || run.phase !== "fighting") return false;
  if (run.bossNpc && killedNpc && run.bossNpc !== killedNpc) return false;

  const wave = run.currentWave;
  const waveElapsed = Math.max(1, nowFn() - run.waveStartedAt);
  run.elapsedCombatMs += waveElapsed;
  run.wavesCleared = wave;
  run.bossNpc = null;
  run.phase = "intermission";

  // Add wave rewards to pot
  const reward = rewardForWave(wave);
  run.pot.gp += reward.gp;
  for (const b of reward.boxes) {
    const key = String(b.id);
    run.pot.boxes[key] = (run.pot.boxes[key] || 0) + b.amount;
  }

  // Stop combat & apply optional intermission restore (0% by default)
  try { run.leader.getCombat?.()?.reset?.(); } catch { /* mock */ }
  applyOptionalIntermissionRestore(run.leader);

  // Milestone broadcasts (Wave 5, 10, 15, ...)
  if (wave % BROADCAST_WAVE_INTERVAL === 0) {
    broadcast(
      "<col=ff7000>[Boss Rush]</col> <col=ffff00>" + usernameOf(run.leader) + "</col> has cleared Wave " +
      wave + " (" + bossForWave(wave).short + ") in Boss Rush! (" + formatDurationMs(run.elapsedCombatMs) + ")"
    );
  }

  // Generous intermission timeout: auto-cashout safely so player is never stuck
  clearIntermissionTimer(run);
  run.intermissionTimer = setTimeout(() => {
    if (!run.ended && run.phase === "intermission") {
      tell(run.leader, "<col=ff7000>[Boss Rush]</col> Intermission timed out — cashing you out safely for 100%!");
      cashoutRun(run.leader);
    }
  }, INTERMISSION_TIMEOUT_MS);
  if (typeof run.intermissionTimer.unref === "function") run.intermissionTimer.unref();

  openIntermissionPrompt(run);
  return true;
}

function continueNextWave(player) {
  const run = activeRunOf(player);
  if (!run) {
    tell(player, "<col=ff0000>[Boss Rush]</col> You are not in a Boss Rush run.");
    return { ok: false, reason: "not-in-run" };
  }
  if (run.phase !== "intermission") {
    tell(player, "<col=ff0000>[Boss Rush]</col> Finish the current wave before advancing!");
    return { ok: false, reason: "not-intermission" };
  }
  clearIntermissionTimer(run);
  const nextWave = run.wavesCleared + 1;
  const npc = spawnWaveBoss(run, nextWave);
  if (!npc) {
    tell(player, "<col=ff0000>[Boss Rush]</col> Could not spawn Wave " + nextWave + ". Cashing you out safely!");
    return cashoutRun(player);
  }
  return { ok: true, wave: nextWave };
}

function finishRun(player, mode) {
  const run = activeRunOf(player);
  if (!run) {
    return { ok: false, reason: "not-in-run" };
  }

  const keepRatio = mode === "cashout"
    ? 1.0
    : mode === "death"
      ? DEATH_KEEP_RATIO
      : FORFEIT_KEEP_RATIO;
  const keptPot = scalePot(run.pot, keepRatio);
  const wavesCleared = run.wavesCleared;
  const elapsedMs = run.elapsedCombatMs;

  destroyRunInstance(run);
  unregisterRun(run);

  const state = getState(player);
  const { newPersonalBest, isNewServerRecord } = recordProgressAndCheckRecord(
    player,
    state,
    wavesCleared,
    elapsedMs,
    keptPot.gp
  );

  const isOffline = mode === "logout" || mode === "disconnect";
  const payout = potIsEmpty(keptPot)
    ? { delivered: { gp: 0, boxes: {} }, overflow: { gp: 0, boxes: {} }, hasOverflow: false }
    : payoutPot(player, state, keptPot, { queueOnly: isOffline });

  saveState(player, state, "boss-rush-" + mode);

  const home = locationOf(EDGEVILLE_HOME.x, EDGEVILLE_HOME.y, EDGEVILLE_HOME.z);
  if (isOffline) {
    try { player.setLocation?.(home); } catch { /* mock */ }
  } else {
    if (mode === "death") restorePlayerFull(player);
    else try { player.getCombat?.()?.reset?.(); } catch { /* mock */ }
    movePlayerSafely(player, home, null);
  }

  if (!isOffline) {
    const label = mode === "cashout"
      ? "Cashed out (100%)"
      : mode === "death"
        ? "Safe death — gear kept! Kept " + Math.round(keepRatio * 100) + "% of pot"
        : "Forfeited — kept " + Math.round(keepRatio * 100) + "% of pot";

    if (potIsEmpty(keptPot)) {
      tell(player, "<col=ff7000>[Boss Rush]</col> " + label + ". Waves cleared: " + wavesCleared + ".");
    } else {
      tell(
        player,
        "<col=006600>[Boss Rush]</col> " + label + "! Waves cleared: " + wavesCleared +
        " (" + formatDurationMs(elapsedMs) + ") — Payout: <col=ffff00>" + formatPotSummary(keptPot) + "</col>."
      );
    }

    if (payout.hasOverflow) {
      tell(
        player,
        "<col=ff7000>[Boss Rush]</col> Some rewards overflowed your inventory/bank and were saved! Use <col=ffff00>::bossrush claim</col> once you have space."
      );
    }
    if (newPersonalBest && wavesCleared > 0) {
      tell(player, "<col=00ffff>[Boss Rush]</col> New personal best: Wave " + wavesCleared + " (" + formatDurationMs(elapsedMs) + ")!");
    }
  }

  if (isNewServerRecord && wavesCleared >= 1) {
    broadcast(
      "<col=ff7000>[Boss Rush]</col> <col=ffff00>" + usernameOf(player) + "</col> set a new #1 Boss Rush server record: Wave " +
      wavesCleared + " in " + formatDurationMs(elapsedMs) + "!"
    );
  }

  return { ok: true, mode, wavesCleared, elapsedMs, keptPot, payout, state };
}

function cashoutRun(player) {
  const run = activeRunOf(player);
  if (!run) {
    tell(player, "<col=ff0000>[Boss Rush]</col> You are not in a Boss Rush run.");
    return { ok: false, reason: "not-in-run" };
  }
  if (run.phase !== "intermission") {
    tell(player, "<col=ff0000>[Boss Rush]</col> You can only cash out for 100% during intermission! Use ::bossrush leave to forfeit for " + Math.round(FORFEIT_KEEP_RATIO * 100) + "%.");
    return { ok: false, reason: "not-intermission" };
  }
  return finishRun(player, "cashout");
}

function leaveRun(player) {
  const run = activeRunOf(player);
  if (!run) {
    tell(player, "<col=ff0000>[Boss Rush]</col> You are not in a Boss Rush run.");
    return { ok: false, reason: "not-in-run" };
  }
  if (run.phase === "intermission" && run.wavesCleared >= 1) {
    return finishRun(player, "cashout");
  }
  return finishRun(player, "forfeit");
}

function handleSafeDeath(player) {
  const run = activeRunOf(player);
  if (!run) return false;
  finishRun(player, "death");
  return true;
}

function handleDisconnectOrLogout(player, source = "logout") {
  const run = activeRunOf(player);
  if (!run) return false;
  finishRun(player, source === "disconnect" ? "disconnect" : "logout");
  return true;
}

function claimPendingRewards(player) {
  const state = getState(player);
  if (potIsEmpty(state.pendingClaim)) {
    tell(player, "<col=ff7000>[Boss Rush]</col> You have no pending Boss Rush rewards to claim.");
    return { ok: false, reason: "nothing-to-claim" };
  }
  const toClaim = {
    gp: state.pendingClaim.gp,
    boxes: { ...state.pendingClaim.boxes },
  };
  state.pendingClaim = { gp: 0, boxes: {} };
  const payout = payoutPot(player, state, toClaim, { queueOnly: false });
  saveState(player, state, "boss-rush-claim");

  if (!potIsEmpty(payout.delivered)) {
    tell(player, "<col=006600>[Boss Rush]</col> Claimed: <col=ffff00>" + formatPotSummary(payout.delivered) + "</col>!");
  }
  if (payout.hasOverflow) {
    tell(player, "<col=ff7000>[Boss Rush]</col> Still pending (make space & run ::bossrush claim): " + formatPotSummary(payout.overflow));
  }
  return { ok: true, payout, state };
}

// ---- Leaderboard (Online + Offline SQLite) -------------------------------------------------------

function defaultSavesDbPath() {
  if (dbPathOverride) return dbPathOverride;
  const candidates = [
    path.resolve(__dirname, "..", "..", "data", "saves", "players.sqlite"),
    path.resolve(process.cwd(), "data", "saves", "players.sqlite"),
    path.resolve(process.cwd(), "server", "data", "saves", "players.sqlite"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function sortLeaderboard(entries) {
  return [...entries].sort((a, b) => {
    if (b.bestWave !== a.bestWave) return b.bestWave - a.bestWave;
    const ta = a.bestWaveTimeMs > 0 ? a.bestWaveTimeMs : Number.MAX_SAFE_INTEGER;
    const tb = b.bestWaveTimeMs > 0 ? b.bestWaveTimeMs : Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    if (b.totalWavesCleared !== a.totalWavesCleared) return b.totalWavesCleared - a.totalWavesCleared;
    if (b.bestCashoutGp !== a.bestCashoutGp) return b.bestCashoutGp - a.bestCashoutGp;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

function readOfflineEntries() {
  const dbPath = defaultSavesDbPath();
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch {
    return [];
  }
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 3000;");
    const rows = db.prepare("SELECT username, save_json FROM player_saves").all();
    const out = [];
    for (const row of rows) {
      if (!row?.username || String(row.username).includes(":")) continue;
      let save;
      try { save = JSON.parse(row.save_json); } catch { continue; }
      if (!save || save.unmade === true) continue;
      const raw = save?.attributes?.[ATTRIBUTE_KEY];
      const st = normalizeState(raw);
      if (st.bestWave <= 0) continue;
      out.push({
        name: String(save.username ?? row.username),
        bestWave: st.bestWave,
        bestWaveTimeMs: st.bestWaveTimeMs,
        totalRuns: st.totalRuns,
        totalWavesCleared: st.totalWavesCleared,
        bestCashoutGp: st.bestCashoutGp,
        totalCashedOutGp: st.totalCashedOutGp,
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    try { db?.close?.(); } catch { /* ignore */ }
  }
}

function getLeaderboardEntries({ limit = 50 } = {}) {
  const byKey = new Map();
  for (const e of readOfflineEntries()) {
    byKey.set(e.name.toLowerCase(), e);
  }
  try {
    const players = getCore()?.World?.getPlayers?.() ?? [];
    for (const p of players) {
      if (!isPlayer(p)) continue;
      const name = usernameOf(p);
      if (!name) continue;
      const st = getState(p);
      if (st.bestWave <= 0) continue;
      byKey.set(name.toLowerCase(), {
        name,
        bestWave: st.bestWave,
        bestWaveTimeMs: st.bestWaveTimeMs,
        totalRuns: st.totalRuns,
        totalWavesCleared: st.totalWavesCleared,
        bestCashoutGp: st.bestCashoutGp,
        totalCashedOutGp: st.totalCashedOutGp,
      });
    }
  } catch { /* no world */ }

  const sorted = sortLeaderboard(Array.from(byKey.values()));
  return sorted.slice(0, Math.max(1, limit)).map((e, i) => ({ rank: i + 1, ...e }));
}

function openJournal(player, title, lines) {
  const sender = player?.getPacketSender?.();
  if (!sender) {
    tell(player, "=== " + title + " ===");
    for (const l of lines.slice(0, 15)) tell(player, l);
    return;
  }
  try {
    sender.sendInterface?.(JOURNAL_GROUP);
    sender.sendString?.(JOURNAL_TITLE, title);
    sender.sendConfig?.(JOURNAL_LINES_VARP, lines.length);
    sender.sendClientScript?.(JOURNAL_RESET_SCRIPT);
    for (let i = 0; i < JOURNAL_LINE_COUNT; i++) {
      sender.sendString?.((JOURNAL_GROUP << 16) | (JOURNAL_FIRST_LINE + i), lines[i] ?? "");
    }
    sender.sendClientScript?.(JOURNAL_SCROLL_SCRIPT, lines.length);
    sender.sendInterfaceDisplayState?.(JOURNAL_BACK, true);
    sender.sendInterfaceDisplayState?.(JOURNAL_SWITCH, true);
    sender.sendInterfaceDisplayState?.(JOURNAL_CLOSE, false);
    sender.sendInterfaceDisplayState?.(FLOATER_OVERLAY, true);
  } catch {
    tell(player, "=== " + title + " ===");
    for (const l of lines.slice(0, 15)) tell(player, l);
  }
}

function showLeaderboard(player) {
  const entries = getLeaderboardEntries({ limit: 50 });
  const lines = [
    "Ranked by Best Wave (tiebreaker: fastest clear time).",
    "",
  ];
  if (entries.length === 0) {
    lines.push("No Boss Rush records yet. Type ::bossrush start to set #1!");
  } else {
    for (const e of entries) {
      lines.push(
        "#" + e.rank + " " + e.name + " — Wave " + e.bestWave +
        " (" + formatDurationMs(e.bestWaveTimeMs) + ") | Best: " + formatGp(e.bestCashoutGp) +
        " | Runs: " + e.totalRuns
      );
    }
  }
  openJournal(player, "Boss Rush Leaderboard", lines);
  return entries;
}

function showOverview(player) {
  const st = getState(player);
  const run = activeRunOf(player);
  tell(player, "<col=ff7000>=== Boss Rush (Solo Endurance) ===</col>");
  tell(player, "Personal Best: Wave " + st.bestWave + (st.bestWaveTimeMs > 0 ? " (" + formatDurationMs(st.bestWaveTimeMs) + ")" : "") +
    " | Runs: " + st.totalRuns + " | Total Waves: " + st.totalWavesCleared + " | Best Cashout: " + formatGp(st.bestCashoutGp));
  if (!potIsEmpty(st.pendingClaim)) {
    tell(player, "<col=ffff00>Pending Claim:</col> " + formatPotSummary(st.pendingClaim) + " (use ::bossrush claim)");
  }
  if (run) {
    tell(player, "<col=00ffff>Active Run:</col> Phase=" + run.phase + " | Waves Cleared=" + run.wavesCleared +
      " | Unclaimed Pot=" + formatPotSummary(run.pot));
  }
  tell(player, "Commands: ::bossrush start | next | cashout | leave | claim | top");
}

// ---- Command Handler -----------------------------------------------------------------------------

function handleCommand({ player, parts }) {
  if (!isEnabled()) {
    tell(player, "Boss Rush is currently disabled on this world.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").trim().toLowerCase();
  if (!sub || sub === "status" || sub === "help") {
    showOverview(player);
    return true;
  }
  if (sub === "start" || sub === "enter" || sub === "play") {
    startRun(player);
    return true;
  }
  if (sub === "next" || sub === "continue") {
    continueNextWave(player);
    return true;
  }
  if (sub === "cashout" || sub === "cash") {
    cashoutRun(player);
    return true;
  }
  if (sub === "leave" || sub === "forfeit" || sub === "exit" || sub === "quit") {
    leaveRun(player);
    return true;
  }
  if (sub === "claim") {
    claimPendingRewards(player);
    return true;
  }
  if (sub === "top" || sub === "lb" || sub === "leaderboard" || sub === "hiscores") {
    showLeaderboard(player);
    return true;
  }
  tell(player, "Unknown subcommand \"" + sub + "\". Try ::bossrush start | next | cashout | leave | claim | top");
  return true;
}

// ---- Anti-Exploit & Event Hooks ------------------------------------------------------------------

function guardTeleport(event) {
  const run = activeRunOf(event?.player);
  if (!run || run.allowInternalMove) return;
  event.allow = false;
  tell(event.player, "<col=ff0000>[Boss Rush]</col> Teleports are disabled inside Boss Rush. Use ::bossrush cashout or ::bossrush leave.");
}

function guardBank(event) {
  if (!isInBossRush(event?.player)) return;
  event.allow = false;
  if (!event.quiet) tell(event.player, "<col=ff0000>[Boss Rush]</col> Banking is disabled inside Boss Rush.");
}

function guardTrade(event) {
  if (!isInBossRush(event?.player) && !isInBossRush(event?.target)) return;
  event.allow = false;
  tell(event.player, "<col=ff0000>[Boss Rush]</col> Trading is disabled inside Boss Rush.");
}

function guardShop(event) {
  if (!isInBossRush(event?.player)) return;
  event.allow = false;
  tell(event.player, "<col=ff0000>[Boss Rush]</col> Shops are disabled inside Boss Rush.");
}

function guardDropItem(event) {
  if (!isInBossRush(event?.player)) return;
  if ("allow" in event) event.allow = false;
  if ("handled" in event) event.handled = true;
  if ("suppressDefaultDrop" in event) event.suppressDefaultDrop = true;
  tell(event.player, "<col=ff0000>[Boss Rush]</col> Dropping items is disabled inside Boss Rush.");
}

function guardGroundPickup(event) {
  if (!isInBossRush(event?.player)) return false;
  tell(event.player, "<col=ff0000>[Boss Rush]</col> Picking up ground items is disabled inside Boss Rush.");
  return true;
}

function guardBlockedCommands(event) {
  if (!isInBossRush(event?.player)) return;
  const cmd = String(event?.command ?? event?.parts?.[0] ?? "").trim().toLowerCase();
  if (!BLOCKED_COMMANDS.has(cmd)) return;
  event.handled = true;
  tell(event.player, "<col=ff0000>[Boss Rush]</col> ::" + cmd + " is disabled inside Boss Rush. Use ::bossrush cashout or ::bossrush leave.");
}

function guardIntermissionHit(event) {
  const run = activeRunOf(event?.player);
  if (!run || run.phase !== "intermission") return;
  try { event.hit?.setTotalDamage?.(0); } catch { /* mock */ }
}

function guardIntermissionAttack(event) {
  const runA = activeRunOf(event?.attacker);
  const runT = activeRunOf(event?.target);
  if ((runA && runA.phase === "intermission") || (runT && runT.phase === "intermission")) {
    event.allow = false;
  }
}

function onShutdown() {
  for (const run of Array.from(activeRunsByUser.values())) {
    try {
      finishRun(run.leader, "logout");
    } catch {
      destroyRunInstance(run);
      unregisterRun(run);
    }
  }
}

// ---- Plugin Export -------------------------------------------------------------------------------

module.exports = {
  name: "ValBossRush",
  description: "Solo escalating Boss Rush endurance mode (::bossrush) with private arena, cash-out/continue intermissions, safe death with partial pot retention, overflow claims, and leaderboard.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Boss Rush Mode",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Solo escalating boss endurance mode (::bossrush) with one gear setup, no banking, cash-out vs continue intermissions, safe death with partial pot retention, and Boss Rush leaderboard.",
    },
  },
  SWITCH,
  ATTRIBUTE_KEY,
  COINS_ID,
  PLATINUM_TOKEN_ID,
  BOSS_MYSTERY_BOX_ID,
  SLAYER_CASKET_ID,
  SUPERIOR_SLAYER_BOX_ID,
  WAVE_GP_REWARDS,
  ENDLESS_GP_STEP,
  ENDLESS_GP_CAP,
  MILESTONE_BOXES,
  ENDLESS_BOX_INTERVAL,
  DEATH_KEEP_RATIO,
  FORFEIT_KEEP_RATIO,
  INTERMISSION_RESTORE_RATIO,
  HP_SCALE_PER_WAVE,
  ENDLESS_HP_SCALE_PER_WAVE,
  MAX_HP_MULTIPLIER,
  DMG_SCALE_PER_WAVE,
  ENDLESS_DMG_SCALE_PER_WAVE,
  MAX_DAMAGE_MULTIPLIER,
  EDGEVILLE_HOME,
  ARENA_TEMPLATE,
  WAVE_ROSTER,
  ROSTER_IDS,
  isEnabled,
  hpMultiplierForWave,
  damageMultiplierForWave,
  bossForWave,
  gpRewardForWave,
  boxRewardsForWave,
  rewardForWave,
  scalePot,
  formatPotSummary,
  getState,
  saveState,
  activeRunOf,
  isInBossRush,
  startRun,
  continueNextWave,
  cashoutRun,
  leaveRun,
  claimPendingRewards,
  handleSafeDeath,
  handleDisconnectOrLogout,
  getLeaderboardEntries,
  sortLeaderboard,
  showLeaderboard,
  showOverview,
  _test: {
    attach(pluginApi) {
      api = pluginApi;
      core = pluginApi?.core ?? null;
    },
    setDbPath(p) { dbPathOverride = p; },
    setNow(fn) { nowFn = fn || (() => Date.now()); },
    setRng(fn) { rngFn = fn || (() => Math.random()); },
    setHooks(next) { Object.assign(hooks, next); },
    resetState() {
      for (const run of Array.from(activeRunsByUser.values())) destroyRunInstance(run);
      activeRunsByUser.clear();
      runSerial = 0;
      hooks.createArea = null;
      hooks.spawnNpc = null;
      hooks.deliverCoins = null;
      hooks.deliverItem = null;
      nowFn = () => Date.now();
      rngFn = () => Math.random();
    },
    onBossKilled,
    handleCommand,
    guardTeleport,
    guardBank,
    guardTrade,
    guardShop,
    guardDropItem,
    guardGroundPickup,
    guardBlockedCommands,
    guardIntermissionHit,
    guardIntermissionAttack,
    onShutdown,
    deliverCoins,
    deliverItem,
    payoutPot,
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.persistAttribute(ATTRIBUTE_KEY, {});
    registerDefinitions();
    registerCombatMethods(pluginApi);

    api.registerCommand("bossrush", handleCommand, core.PlayerRights.NONE, "Solo Boss Rush mode: ::bossrush [start|next|cashout|leave|claim|top]");
    api.registerCommand("br", handleCommand, core.PlayerRights.NONE, "Alias for ::bossrush");

    api.onCommand(guardBlockedCommands);
    api.onCanTeleport(guardTeleport);
    api.onCanBank(guardBank);
    api.onCanBankItem(guardBank);
    api.onCanTrade(guardTrade);
    api.onCanShop(guardShop);
    api.onItemDropPolicy(guardDropItem);
    api.onGroundItemPickup(guardGroundPickup);
    api.onPlayerHitModify(guardIntermissionHit);
    api.onCanAttack(guardIntermissionAttack);

    api.onNpcDeath((event) => {
      const npc = event?.npc;
      const meta = npc?.__valBossRush;
      if (!meta) return;
      for (const run of activeRunsByUser.values()) {
        if (run.id === meta.runId) {
          onBossKilled(run, npc);
          return;
        }
      }
    });

    // Safe death: never drop or lose any worn/inventory items, and keep HCIM status intact (itemsLost === false).
    api.onShouldDropItemsOnDeath((event) => {
      if (isInBossRush(event?.player)) {
        event.shouldDrop = false;
      }
    });

    api.onCustomEvent("player:death-bones", (event) => {
      if (isInBossRush(event?.player)) {
        event.allow = false;
      }
    });

    api.onPlayerDeath((event) => {
      if (!isInBossRush(event?.player)) return;
      event.handled = true;
      handleSafeDeath(event.player);
    });

    api.onPlayerLogin(({ player }) => {
      if (!isPlayer(player)) return;
      const st = getState(player);
      if (!potIsEmpty(st.pendingClaim)) {
        tell(player, "<col=ff7000>[Boss Rush]</col> You have unclaimed Boss Rush rewards (" + formatPotSummary(st.pendingClaim) + ")! Type <col=ffff00>::bossrush claim</col>.");
      }
    });

    api.onPlayerLogout(({ player }) => {
      handleDisconnectOrLogout(player, "logout");
    });

    api.onPlayerDisconnect(({ player }) => {
      handleDisconnectOrLogout(player, "disconnect");
    });

    api.onServerShutdown(onShutdown);
  },
};
