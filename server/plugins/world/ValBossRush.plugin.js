"use strict";

const { dying: valEntityIsDying } = require("./ValDyingCheckFix.plugin");

/**
 * Val (MAR-175): Boss Rush Mode (Solo & Duo) with Dedicated Hub, Right-Click Invite & Escape Rope.
 *
 * - Dedicated Boss Rush Hub at (3327, 4755, 0) with Bank chest (4483), Boss Rush Portal (65006),
 *   Leaderboard noticeboard (65007), and Edgeville Exit Portal (65008). Banking is allowed in the Hub
 *   and strictly blocked inside the Boss Rush arena.
 * - Right-click player option (slot 4: "Boss Rush Invite") active ONLY inside the Hub and cleared on exit,
 *   plus command fallbacks (::bossrush invite/accept/decline/leaveparty).
 * - ::teleports / Spiritual Fairy Tree: "Boss Rush Hub" (Minigames tab) lands at (3327, 4755, 0) while Val:bossRush is on.
 * - Solo & Duo (max 2 players) escalating back-to-back bosses in a private 8x8 KBD/NMZ TemplatedInstanceArea.
 * - Clickable Escape Rope (65009, cloned from 3832) inside the KBD lair at arena local (37, 9, 0), one tile
 *   north-east of the player spawn (36, 8). Left-click "Cash-out" (100% between waves only), right-click
 *   "Leave" (100% cash-out between waves, forfeit confirmation for 50% mid-wave).
 * - Safe death: NEVER loses worn or inventory items, preserves Hardcore Ironman status (itemsLost = false),
 *   restores stats & returns to the Boss Rush Hub (3327, 4755, 0), keeping 50% of the player's pot.
 * - Solo & Duo leaderboards persisted in val:bossRush (in-game Journal 119 + web /api/hiscores/boss-rush).
 *
 * Switch "Val:bossRush": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 */

const fs = require("node:fs");
const path = require("node:path");

const SWITCH = "Val:bossRush";
const SIGNATURE_SWITCH = "Val:bossRushSignatures";
const MODIFIER_SWITCH = "Val:bossRushModifiers";
const CHOICE_WINDOW_SWITCH = "Val:bossRushChoiceWindow";
const HARD_HISCORES_SWITCH = "Val:bossRushHardModeHiscores";
/** plugin_message channel for the Colosseum-style Boss Rush choice window (client/components/BossRushChoice). */
const CHOICE_WINDOW_CHANNEL = "val-boss-rush-choice";
/** If the client never confirms the window opened (older client build), fall back to the chatbox prompt. */
const CHOICE_WINDOW_ACK_TIMEOUT_MS = 2500;
let choiceOfferSerial = 0;
const ATTRIBUTE_KEY = "val:bossRush";
const DEFINITION_SOURCE = "val-boss-rush";
const NO_RETREAT_FLAG = "combat:no-retreat";

// ---- Tunable Reward & Balance Constants (Val review before live restart) -------------------------

const COINS_ID = 995;
const PLATINUM_TOKEN_ID = 13204;
const BOSS_MYSTERY_BOX_ID = 50007;
const SLAYER_CASKET_ID = 50008;
const SUPERIOR_SLAYER_BOX_ID = 50009;
const BOSS_TOKEN_ID = 50052;
const MAX_STACK = 2_147_483_647;

const ITEM_NAMES = Object.freeze({
  [BOSS_MYSTERY_BOX_ID]: "Boss mystery box",
  [SLAYER_CASKET_ID]: "Slayer casket",
  [SUPERIOR_SLAYER_BOX_ID]: "Superior slayer box",
  [BOSS_TOKEN_ID]: "Boss token",
});

/** Per-wave GP added to each participant's unclaimed pot for Waves 1..10 (cumulative 20,300,000 gp). */
const WAVE_GP_REWARDS = Object.freeze([
  250_000,   // Wave 1:  Giant Mole
  400_000,   // Wave 2:  King Black Dragon
  600_000,   // Wave 3:  Sarachnis (+1 Slayer casket)
  800_000,   // Wave 4:  Chaos Elemental
  1_500_000, // Wave 5:  Dagannoth Rex (+1 Boss mystery box)
  2_000_000, // Wave 6:  Kalphite Queen
  2_500_000, // Wave 7:  Commander Zilyana (+1 Superior slayer box)
  3_250_000, // Wave 8:  K'ril Tsutsaroth
  4_000_000, // Wave 9:  General Graardor
  5_000_000, // Wave 10: Corporeal Beast (+2 Boss mystery boxes)
]);

/** Endless (Wave 11+) per-wave GP ramp and hard cap. */

const HARD_WAVE_GP_REWARDS = Object.freeze([
  750_000,    // Wave 1 (3x)
  1_200_000,  // Wave 2 (3x)
  1_800_000,  // Wave 3 (3x)
  2_400_000,  // Wave 4 (3x)
  4_500_000,  // Wave 5 (3x)
  6_000_000,  // Wave 6 (3x)
  7_500_000,  // Wave 7 (3x)
  9_750_000,  // Wave 8 (3x)
  12_000_000, // Wave 9 (3x)
  15_000_000, // Wave 10 (3x) -> 60,900,000 full cash-out
]);

const HARD_MILESTONE_BOXES = Object.freeze({
  3: Object.freeze([{ id: SLAYER_CASKET_ID, amount: 3 }]),
  5: Object.freeze([{ id: BOSS_MYSTERY_BOX_ID, amount: 3 }]),
  7: Object.freeze([{ id: SUPERIOR_SLAYER_BOX_ID, amount: 3 }]),
  10: Object.freeze([{ id: BOSS_MYSTERY_BOX_ID, amount: 6 }]),
});

const ENDLESS_GP_STEP = 500_000;
const ENDLESS_GP_CAP = 10_000_000;

/** Guaranteed milestone box rewards added to each participant's pot on clearing these waves. */
const MILESTONE_BOXES = Object.freeze({
  3: [{ id: SLAYER_CASKET_ID, amount: 1 }],
  5: [{ id: BOSS_MYSTERY_BOX_ID, amount: 1 }],
  7: [{ id: SUPERIOR_SLAYER_BOX_ID, amount: 1 }],
  10: [{ id: BOSS_MYSTERY_BOX_ID, amount: 2 }],
});

/** Every N waves past Wave 10 (15, 20, 25, ...), add +1 Boss mystery box. */
const ENDLESS_BOX_INTERVAL = 5;

/** Party scaling & reward constants (1 to 4 players, tunable). */
const MAX_PARTY_SIZE = 4;
const DUO_HP_MULTIPLIER = 1.65;
const DUO_DAMAGE_MULTIPLIER = 1.0;
const DUO_REWARD_MULTIPLIER = 1.0;
const PARTY_HP_MULTIPLIERS = Object.freeze({ 1: 1.0, 2: DUO_HP_MULTIPLIER, 3: 2.3, 4: 2.95 });
const PARTY_DAMAGE_MULTIPLIERS = Object.freeze({ 1: 1.0, 2: DUO_DAMAGE_MULTIPLIER, 3: 1.05, 4: 1.1 });
const PARTY_REWARD_MULTIPLIERS = Object.freeze({ 1: 1.0, 2: DUO_REWARD_MULTIPLIER, 3: 0.85, 4: 0.75 });
const INVITE_TTL_MS = 60_000;

/** Share of accumulated pot kept on death / mid-fight forfeit / disconnect (0.5 = 50%). Cashout = 100%. */
const DEATH_KEEP_RATIO = 0.5;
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

/** Generous intermission timeout (3 minutes): auto-cashes out undecided players safely to Hub. */
const INTERMISSION_TIMEOUT_MS = 180_000;
/** Between-wave temporary upgrades & challenge picks (offered every 2 waves). */
const MODIFIER_WAVE_INTERVAL = 2;
const MODIFIER_TIMEOUT_MS = 25_000;

const RUN_UPGRADE_POOL = Object.freeze([
  { id: "vampiric_strikes", name: "Vampiric Strikes", kind: "upgrade", desc: "Restore 3 HP every 4th hit on a Boss Rush boss." },
  { id: "dodge_focus", name: "Focused Footwork", kind: "upgrade", desc: "Dodging a signature attack restores 10 Prayer & 10% Spec." },
  { id: "executioner", name: "Executioner's Edge", kind: "upgrade", desc: "+12% damage dealt while the boss is below 35% HP." },
  { id: "iron_resolve", name: "Iron Resolve", kind: "upgrade", desc: "Reduce incoming Boss Rush boss damage by 10%." },
  { id: "swift_spec", name: "Overcharged Spec", kind: "upgrade", desc: "Restore +25% Special Attack energy at the start of every wave." },
]);

const RUN_CHALLENGE_POOL = Object.freeze([
  { id: "enraged_boss", name: "[CHALLENGE] Enraged Boss", kind: "challenge", hpMult: 1.25, dmgMult: 1.15, cadenceDelta: 0, tokenReward: 6, desc: "Next boss +25% HP & +15% max hit; clear for +6 Boss Tokens." },
  { id: "relentless_fury", name: "[CHALLENGE] Relentless Fury", kind: "challenge", hpMult: 1.20, dmgMult: 1.05, cadenceDelta: -1, tokenReward: 8, desc: "Next boss +20% HP & faster signatures; clear for +8 Boss Tokens." },
]);


// ---- Locations, Hub & Custom Loc IDs -------------------------------------------------------------

/** Edgeville home tile (reached via Hub Exit Portal or ::home). */
const EDGEVILLE_HOME = Object.freeze({ x: 3089, y: 3502, z: 0 });

/** Dedicated Boss Rush Hub (Clan Wars Classic open courtyard, 121/121 open tiles verified). */
const HUB_BOUNDS = Object.freeze({ minX: 3318, maxX: 3336, minY: 4748, maxY: 4764, z: 0 });
const HUB_SPAWN = Object.freeze({ x: 3327, y: 4755, z: 0 });

/** Right-click player option slot 4 (slots 1=Attack, 2=Trade, 3=Follow; slot 4 is free). */
const INVITE_OPTION_SLOT = 4;
const INVITE_OPTION_LABEL = "Boss Rush Invite";

/** Custom loc IDs (65000..65005 used by Edgeville/Skilling plugins; 65006..65009 are Boss Rush). */
const HUB_BANK_CHEST_ID = 4483; // Real cache Bank chest (1x1, Use/Collect)
const HUB_ENTRY_PORTAL_ID = 65006; // Custom loc cloned from 4525 (2x2 Portal)
const HUB_LEADERBOARD_ID = 65007; // Custom loc cloned from 31846 (1x1 Notice board)
const HUB_EXIT_PORTAL_ID = 65008; // Custom loc cloned from 26738 (1x1 Exit portal)
const ARENA_ESCAPE_ROPE_ID = 65009; // Custom loc cloned from 3832 (1x1 Rope, clipType 0: never blocks its tile)

const HUB_OBJECTS = Object.freeze([
  { id: HUB_ENTRY_PORTAL_ID, x: 3326, y: 4758, z: 0, type: 10, face: 0, label: "Boss Rush Portal" },
  { id: HUB_BANK_CHEST_ID, x: 3323, y: 4755, z: 0, type: 10, face: 1, label: "Bank chest" },
  { id: HUB_LEADERBOARD_ID, x: 3331, y: 4755, z: 0, type: 10, face: 3, label: "Boss Rush Leaderboard" },
  { id: HUB_EXIT_PORTAL_ID, x: 3327, y: 4751, z: 0, type: 10, face: 2, label: "Edgeville Portal" },
]);

/** Flat 8x8 open arena template (KBD / Nightmare Zone arena: x2240..2303, y4672..4735, plane 0). */
const ARENA_TEMPLATE = Object.freeze({
  sourceChunkX: 280,
  sourceChunkY: 584,
  widthChunks: 8,
  heightChunks: 8,
  plane: 0,
  playerLocalX: 36,
  playerLocalY: 8,
  partnerLocalX: 35,
  partnerLocalY: 8,
  playerSpawnOffsets: Object.freeze([
    Object.freeze({ x: 36, y: 8 }),
    Object.freeze({ x: 35, y: 8 }),
    Object.freeze({ x: 36, y: 7 }),
    Object.freeze({ x: 35, y: 7 }),
  ]),
  bossLocalX: 36,
  bossLocalY: 20,
  ropeLocalX: 37,
  ropeLocalY: 9,
});

/** Native Journal interface 119 for in-game leaderboard. */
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

/** Commands blocked while inside the Boss Rush arena (allowed in Hub!). */
const BLOCKED_COMMANDS = new Set([
  "bank", "ge", "gecollect", "grandexchange",
  "home", "edge", "edgeville", "tele", "teleport", "teleports", "tp",
  "trade", "shop", "shops",
]);

/**
 * Wave 1..10 iconic arena-safe boss roster (Custom NPC IDs 50030..50039).
 */
const WAVE_ROSTER = Object.freeze([
  {
    wave: 1, id: 50030, baseId: 5779, name: "Boss Rush: Giant Mole", short: "Giant Mole",
    baseHp: 220, baseMaxHit: 21, attackSpeed: 4, reach: 1,
    attacks: [{ style: "MELEE", anim: 3312, weight: 10 }],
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
      { style: "MELEE", anim: 8147, weight: 6 },
      { style: "RANGED", anim: 4410, projectile: 1686, weight: 4 },
    ],
  },
  {
    wave: 4, id: 50033, baseId: 2054, name: "Boss Rush: Chaos Elemental", short: "Chaos Elemental",
    baseHp: 380, baseMaxHit: 28, attackSpeed: 5, reach: 10,
    attacks: [
      { style: "MAGIC", anim: 3146, projectile: 557, weight: 6 },
      { style: "RANGED", anim: 3146, projectile: 554, weight: 4 },
    ],
  },
  {
    wave: 5, id: 50034, baseId: 2267, name: "Boss Rush: Dagannoth Rex", short: "Dagannoth Rex",
    baseHp: 440, baseMaxHit: 31, attackSpeed: 4, reach: 1,
    attacks: [{ style: "MELEE", anim: 2853, weight: 10 }],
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


/**
 * Hard Mode Wave 1..10 endgame boss roster (Custom NPC IDs 50061..50070).
 */
const HARD_WAVE_ROSTER = Object.freeze([
  {
    wave: 1, id: 50061, baseId: 8061, name: "Boss Rush (Hard): Vorkath", short: "Vorkath",
    baseHp: 450, baseMaxHit: 32, attackSpeed: 5, reach: 10,
    attacks: [
      { style: "MAGIC", anim: 7952, projectile: 1479, weight: 5 },
      { style: "RANGED", anim: 7952, projectile: 1477, weight: 5 },
    ],
  },
  {
    wave: 2, id: 50062, baseId: 2042, name: "Boss Rush (Hard): Zulrah", short: "Zulrah",
    baseHp: 520, baseMaxHit: 34, attackSpeed: 4, reach: 10,
    attacks: [
      { style: "RANGED", anim: 5069, projectile: 1044, weight: 5 },
      { style: "MAGIC", anim: 5069, projectile: 1046, weight: 5 },
    ],
  },
  {
    wave: 3, id: 50063, baseId: 5862, name: "Boss Rush (Hard): Cerberus", short: "Cerberus",
    baseHp: 600, baseMaxHit: 36, attackSpeed: 4, reach: 8,
    attacks: [
      { style: "MELEE", anim: 4491, weight: 4 },
      { style: "MAGIC", anim: 4492, projectile: 1242, weight: 3 },
      { style: "RANGED", anim: 4492, projectile: 1245, weight: 3 },
    ],
  },
  {
    wave: 4, id: 50064, baseId: 8615, name: "Boss Rush (Hard): Alchemical Hydra", short: "Alchemical Hydra",
    baseHp: 700, baseMaxHit: 38, attackSpeed: 5, reach: 10,
    attacks: [
      { style: "RANGED", anim: 8235, projectile: 1663, weight: 5 },
      { style: "MAGIC", anim: 8236, projectile: 1662, weight: 5 },
    ],
  },
  {
    wave: 5, id: 50065, baseId: 12077, name: "Boss Rush (Hard): Phantom Muspah", short: "Phantom Muspah",
    baseHp: 780, baseMaxHit: 40, attackSpeed: 5, reach: 10,
    attacks: [
      { style: "RANGED", anim: 9922, projectile: 2329, weight: 5 },
      { style: "MAGIC", anim: 9918, projectile: 2327, weight: 5 },
    ],
  },
  {
    wave: 6, id: 50066, baseId: 13668, name: "Boss Rush (Hard): Araxxor", short: "Araxxor",
    baseHp: 860, baseMaxHit: 42, attackSpeed: 4, reach: 8,
    attacks: [
      { style: "MELEE", anim: 11476, weight: 6 },
      { style: "RANGED", anim: 11477, projectile: 2925, weight: 4 },
    ],
  },
  {
    wave: 7, id: 50067, baseId: 12191, name: "Boss Rush (Hard): Duke Sucellus", short: "Duke Sucellus",
    baseHp: 950, baseMaxHit: 44, attackSpeed: 5, reach: 10,
    attacks: [
      { style: "MELEE", anim: 10176, weight: 5 },
      { style: "MAGIC", anim: 10177, projectile: 2434, weight: 5 },
    ],
  },
  {
    wave: 8, id: 50068, baseId: 12214, name: "Boss Rush (Hard): The Leviathan", short: "The Leviathan",
    baseHp: 1050, baseMaxHit: 46, attackSpeed: 4, reach: 10,
    attacks: [
      { style: "RANGED", anim: 10281, projectile: 2487, weight: 5 },
      { style: "MAGIC", anim: 10281, projectile: 2489, weight: 5 },
    ],
  },
  {
    wave: 9, id: 50069, baseId: 11278, name: "Boss Rush (Hard): Nex", short: "Nex",
    baseHp: 1180, baseMaxHit: 48, attackSpeed: 4, reach: 10,
    attacks: [
      { style: "MELEE", anim: 9181, weight: 4 },
      { style: "MAGIC", anim: 9188, projectile: 1997, weight: 3 },
      { style: "RANGED", anim: 9188, projectile: 2012, weight: 3 },
    ],
  },
  {
    wave: 10, id: 50070, baseId: 9425, name: "Boss Rush (Hard): The Nightmare", short: "The Nightmare",
    baseHp: 1350, baseMaxHit: 52, attackSpeed: 5, reach: 10,
    attacks: [
      { style: "MELEE", anim: 8594, weight: 4 },
      { style: "MAGIC", anim: 8595, projectile: 1764, weight: 3 },
      { style: "RANGED", anim: 8596, projectile: 1766, weight: 3 },
    ],
  },
]);

const ALL_ROSTER = Object.freeze([...WAVE_ROSTER, ...HARD_WAVE_ROSTER]);

const ROSTER_IDS = new Set(ALL_ROSTER.map((b) => b.id));
/**
 * Signature attacks for all 20 Boss Rush bosses (10 Hard + 10 Normal).
 * Uses real OSRS animations, projectiles, tile graphics, and sound effects sized for the arena.
 */
const SIGNATURE_WINDUP_TICKS = 2; // 2 game ticks = 1.2s warning before impact
const BOSS_SIGNATURE_ATTACKS = Object.freeze({
  // ---- Hard Mode (50061..50070) ----
  50061: Object.freeze([
    { name: "High-Arc Fireball", kind: "tile_aoe", pattern: "cross", anim: 7960, projectile: 1481, warnGfx: 157, impactGfx: 157, sound: 156, windupTicks: 2, damageScale: 1.15, telegraph: "Vorkath rears back for a massive fireball! Move!" },
    { name: "Acid Rain", kind: "tile_aoe", pattern: "ring", anim: 7957, warnGfx: 1483, impactGfx: 1483, sound: 156, windupTicks: 2, damageScale: 0.9, telegraph: "Acid pools splatter around you! Step clear!" },
  ]),
  50062: Object.freeze([
    { name: "Toxic Venom Clouds", kind: "tile_aoe", pattern: "ring", anim: 5069, projectile: 1045, warnGfx: 1045, impactGfx: 1045, sound: 156, windupTicks: 2, damageScale: 0.95, telegraph: "Zulrah spits venom clouds! Move off the marked tiles!" },
    { name: "Jad-Phase Magic Surge", kind: "prayer_check", style: "MAGIC", anim: 5069, projectile: 1046, impactGfx: 1046, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "Zulrah charges a massive Magic surge! Pray Magic!" },
  ]),
  50063: Object.freeze([
    { name: "Lava Pools", kind: "tile_aoe", pattern: "cross", anim: 4493, warnGfx: 1246, impactGfx: 1247, sound: 156, windupTicks: 2, damageScale: 1.05, telegraph: "Grrrrrrrrrrrrrr! Lava erupts beneath you!" },
    { name: "Summoned Souls", kind: "prayer_check", style: "RANGED", anim: 4494, projectile: 1245, impactGfx: 1245, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "Aaarrrooooooo! Pray Ranged against the soul volley!" },
  ]),
  50064: Object.freeze([
    { name: "Poison Globules", kind: "tile_aoe", pattern: "ring", anim: 8234, projectile: 1644, warnGfx: 1645, impactGfx: 1645, sound: 156, windupTicks: 2, damageScale: 0.95, telegraph: "Hydra launches poison globules! Step aside!" },
    { name: "Lightning Surge", kind: "tile_aoe", pattern: "line", anim: 8236, warnGfx: 1666, impactGfx: 1666, sound: 156, windupTicks: 2, damageScale: 1.05, telegraph: "Lightning crackles across the floor!" },
  ]),
  50065: Object.freeze([
    { name: "Corrupted Spikes", kind: "tile_aoe", pattern: "cross", anim: 9920, warnGfx: 2335, impactGfx: 2335, sound: 156, windupTicks: 2, damageScale: 1.05, telegraph: "Spikes erupt from the arena floor! Dodge!" },
    { name: "Corruption Smite", kind: "prayer_check", style: "MAGIC", anim: 9918, projectile: 2327, impactGfx: 2328, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "Phantom Muspah channels Magic corruption! Pray Magic!" },
  ]),
  50066: Object.freeze([
    { name: "Acidic Cleave", kind: "tile_aoe", pattern: "cross", anim: 11478, warnGfx: 2926, impactGfx: 2926, sound: 156, windupTicks: 2, damageScale: 1.05, telegraph: "Araxxor winds up an acidic cleave! Move!" },
    { name: "Venomous Web Burst", kind: "tile_aoe", pattern: "ring", anim: 11477, projectile: 2925, warnGfx: 2926, impactGfx: 2926, sound: 156, windupTicks: 2, damageScale: 0.95, telegraph: "Venomous webs blanket the ground!" },
  ]),
  50067: Object.freeze([
    { name: "Freezing Vent Slam", kind: "nova", radius: 2, anim: 10176, warnGfx: 2433, impactGfx: 2433, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "Duke Sucellus inhales frost! Step back!" },
    { name: "Glacial Gaze", kind: "tile_aoe", pattern: "single", anim: 10177, projectile: 2434, warnGfx: 2435, impactGfx: 2435, sound: 156, windupTicks: 2, damageScale: 1.15, telegraph: "Duke's gaze locks onto your tile! Move!" },
  ]),
  50068: Object.freeze([
    { name: "Boulder Barrage", kind: "tile_aoe", pattern: "ring", anim: 10281, warnGfx: 2490, impactGfx: 2490, sound: 156, windupTicks: 2, damageScale: 1.0, telegraph: "Falling boulders! Dodge the marked tiles!" },
    { name: "Abyssal Volley", kind: "prayer_check", style: "RANGED", anim: 10281, projectile: 2487, impactGfx: 2488, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "The Leviathan fires a piercing Ranged orb! Pray Ranged!" },
  ]),
  50069: Object.freeze([
    { name: "Shadow Smash", kind: "tile_aoe", pattern: "cross", anim: 9189, warnGfx: 383, impactGfx: 383, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "Fear the Shadow! Step off the dark tiles!" },
    { name: "Ice Prison", kind: "prayer_check", style: "MAGIC", anim: 9188, projectile: 1997, impactGfx: 369, sound: 156, windupTicks: 2, damageScale: 1.15, telegraph: "Die now, in a prison of ice! Pray Magic!" },
  ]),
  50070: Object.freeze([
    { name: "Grasping Claws", kind: "tile_aoe", pattern: "ring", anim: 8598, warnGfx: 1767, impactGfx: 1767, sound: 156, windupTicks: 2, damageScale: 1.15, telegraph: "Darkness erupts beneath your feet! Move!" },
    { name: "Curse of Ash", kind: "prayer_check", style: "MAGIC", anim: 8595, projectile: 1764, impactGfx: 1765, sound: 156, windupTicks: 2, damageScale: 1.15, telegraph: "The Nightmare unleashes cursed Magic! Pray Magic!" },
  ]),
  // ---- Normal Mode (50030..50039) ----
  50030: Object.freeze([
    { name: "Burrow Tremor", kind: "nova", radius: 2, anim: 3312, warnGfx: 157, impactGfx: 157, sound: 156, windupTicks: 2, damageScale: 0.95, telegraph: "The Giant Mole shakes the earth! Step back!" },
  ]),
  50031: Object.freeze([
    { name: "Dragonfire Carpet", kind: "tile_aoe", pattern: "line", anim: 81, projectile: 393, warnGfx: 157, impactGfx: 157, sound: 156, windupTicks: 2, damageScale: 1.0, telegraph: "King Black Dragon scorches a line of tiles!" },
  ]),
  50032: Object.freeze([
    { name: "Sticky Web Slam", kind: "tile_aoe", pattern: "single", anim: 4410, projectile: 1686, warnGfx: 1687, impactGfx: 1687, sound: 156, windupTicks: 2, damageScale: 0.95, telegraph: "Sarachnis hurls a heavy web at your tile! Move!" },
  ]),
  50033: Object.freeze([
    { name: "Discordant Blast", kind: "tile_aoe", pattern: "ring", anim: 3146, projectile: 557, warnGfx: 157, impactGfx: 157, sound: 156, windupTicks: 2, damageScale: 0.95, telegraph: "Chaotic energy crackles around you!" },
  ]),
  50034: Object.freeze([
    { name: "Tail Quake", kind: "nova", radius: 2, anim: 2853, warnGfx: 157, impactGfx: 157, sound: 156, windupTicks: 2, damageScale: 1.0, telegraph: "Dagannoth Rex winds up a massive tail slam! Step back!" },
  ]),
  50035: Object.freeze([
    { name: "Vengeance Bolt", kind: "prayer_check", style: "MAGIC", anim: 6240, projectile: 280, impactGfx: 281, sound: 156, windupTicks: 2, damageScale: 1.05, telegraph: "Kalphite Queen charges a Magic bolt! Pray Magic!" },
  ]),
  50036: Object.freeze([
    { name: "Saradomin's Lightning", kind: "tile_aoe", pattern: "cross", anim: 6970, warnGfx: 1221, impactGfx: 1221, sound: 156, windupTicks: 2, damageScale: 1.05, telegraph: "Saradomin lend me strength! Dodge the lightning!" },
  ]),
  50037: Object.freeze([
    { name: "Zamorakian Smash", kind: "prayer_check", style: "MELEE", anim: 6948, impactGfx: 1225, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "YARRRRRRR! Pray Melee against K'ril's smash!" },
  ]),
  50038: Object.freeze([
    { name: "Bandos Ground Slam", kind: "nova", radius: 2, anim: 7021, warnGfx: 1202, impactGfx: 1202, sound: 156, windupTicks: 2, damageScale: 1.05, telegraph: "Split their skulls! Step back from Graardor!" },
  ]),
  50039: Object.freeze([
    { name: "Dark Core Splash", kind: "tile_aoe", pattern: "cross", anim: 1680, projectile: 315, warnGfx: 317, impactGfx: 317, sound: 156, windupTicks: 2, damageScale: 1.1, telegraph: "The Corporeal Beast launches a dark energy splash! Move!" },
  ]),
});


// ---- Module State --------------------------------------------------------------------------------

let api = null;
let core = null;
let runSerial = 0;
let BossRushAreaClass = null;
let hubArea = null;
let hubObjectsSpawned = false;
let dbPathOverride = null;
let nowFn = () => Date.now();
let rngFn = () => Math.random();

/** Active runs keyed by lowercase username (also WeakMap by Player reference). */
const activeRunsByUser = new Map();
const activeRunsByPlayer = new WeakMap();

/** Active Hub duo parties: Map<lowerUsername, { leaderKey, members: Player[] }> */
const partiesByUser = new Map();
/** Pending invites: Map<targetLowerUsername, { fromPlayer, fromKey, fromName, expiresAt }> */
const pendingInvitesByTarget = new Map();
/** Tracks which players currently have the Hub right-click option active. */
const hubOptionActive = new WeakSet();

const hooks = {
  createArea: null,
  spawnNpc: null,
  spawnObject: null,
  deliverCoins: null,
  deliverItem: null,
  scheduleTask: null,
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

function isSignaturesEnabled() {
  if (!isEnabled()) return false;
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SIGNATURE_SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function isChoiceWindowEnabled() {
  if (!isModifiersEnabled()) return false;
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(CHOICE_WINDOW_SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

/**
 * Hard Mode records kept separately (hardBestWave / hardDuoBestWave ...) so the hiscores can show
 * Hard Mode Boss Rush on its own. Unset: ON live, OFF under node --test; explicit boolean wins.
 * When off, Hard Mode runs count toward the normal Solo/Duo records as before.
 */
function isHardHiscoresEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(HARD_HISCORES_SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return !(process.argv.includes("--test") || process.env.NODE_TEST_CONTEXT !== undefined);
}

function isModifiersEnabled() {
  if (!isEnabled()) return false;
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(MODIFIER_SWITCH, undefined);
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

function onlinePlayerByName(name) {
  const target = String(name ?? "").trim().toLowerCase();
  if (!target) return null;
  const World = getCore()?.World;
  try {
    const direct = World?.getPlayerByName?.(name);
    if (direct && direct.isRegistered?.() !== false) return direct;
  } catch { /* mock */ }
  try {
    for (const p of World?.getPlayers?.() ?? []) {
      if (p && userKeyOf(p) === target && p.isRegistered?.() !== false) return p;
    }
  } catch { /* mock */ }
  return null;
}

function tell(player, message) {
  try { player?.sendMessage?.(message); } catch { /* mock */ }
}

function broadcast(message) {
  try {
    getCore()?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(message));
  } catch { /* no world */ }
}

function locationOf(x, y, z = 0) {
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

function inHubCoords(loc) {
  if (!loc) return false;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z ?? 0;
  return z === HUB_BOUNDS.z && x >= HUB_BOUNDS.minX && x <= HUB_BOUNDS.maxX && y >= HUB_BOUNDS.minY && y <= HUB_BOUNDS.maxY;
}

function isInHub(player) {
  if (!isPlayer(player) || isInBossRush(player)) return false;
  return inHubCoords(player.getLocation?.());
}

function setHubInviteOption(player, enabled) {
  if (!isPlayer(player)) return;
  const currentlySet = hubOptionActive.has(player);
  if (enabled && !currentlySet) {
    hubOptionActive.add(player);
    try { player.getPacketSender?.()?.sendPlayerOption?.(INVITE_OPTION_SLOT, INVITE_OPTION_LABEL, false); } catch { /* mock */ }
  } else if (!enabled && currentlySet) {
    hubOptionActive.delete(player);
    try { player.getPacketSender?.()?.sendPlayerOption?.(INVITE_OPTION_SLOT, "null", false); } catch { /* mock */ }
  }
}

function syncHubOption(player) {
  if (!isPlayer(player)) return;
  setHubInviteOption(player, isEnabled() && isInHub(player));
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

function clampPartySize(partySize) {
  if (typeof partySize === "boolean") return partySize ? 2 : 1;
  return Math.max(1, Math.min(MAX_PARTY_SIZE, Math.floor(Number(partySize) || 1)));
}

function partyHpMultiplier(partySize = 1) {
  return PARTY_HP_MULTIPLIERS[clampPartySize(partySize)] ?? 1.0;
}

function partyDamageMultiplier(partySize = 1) {
  return PARTY_DAMAGE_MULTIPLIERS[clampPartySize(partySize)] ?? 1.0;
}

function partyRewardMultiplier(partySize = 1) {
  return PARTY_REWARD_MULTIPLIERS[clampPartySize(partySize)] ?? 1.0;
}

function bossForWave(wave, partySize = 1, hardMode = false) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  const size = clampPartySize(partySize);
  const isDuo = size >= 2;
  const roster = hardMode ? HARD_WAVE_ROSTER : WAVE_ROSTER;
  const index = (w - 1) % roster.length;
  const cycle = Math.floor((w - 1) / roster.length);
  const template = roster[index];
  const hpMult = hpMultiplierForWave(w);
  const dmgMult = damageMultiplierForWave(w);
  const partyHpMult = partyHpMultiplier(size);
  const partyDmgMult = partyDamageMultiplier(size);
  const scaledHp = Math.max(1, Math.round(template.baseHp * hpMult * partyHpMult));
  const scaledMaxHit = Math.max(1, Math.round(template.baseMaxHit * dmgMult * partyDmgMult));
  return {
    ...template,
    wave: w,
    cycle,
    partySize: size,
    isDuo,
    hpMultiplier: hpMult,
    damageMultiplier: dmgMult,
    duoHpMultiplier: partyHpMult,
    partyHpMultiplier: partyHpMult,
    partyDamageMultiplier: partyDmgMult,
    scaledHp,
    scaledMaxHit,
    displayName: cycle > 0 ? template.short + " (Tier " + (cycle + 1) + ")" : template.short,
  };
}

function gpRewardForWave(wave, partySizeOrDuo = 1, hardMode = false) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  const table = hardMode ? HARD_WAVE_GP_REWARDS : WAVE_GP_REWARDS;
  const mult = hardMode ? 3 : 1;
  let base;
  if (w <= table.length) {
    base = table[w - 1];
  } else {
    const base10 = table[table.length - 1];
    base = Math.min(ENDLESS_GP_CAP * mult, base10 + (w - table.length) * ENDLESS_GP_STEP * mult);
  }
  return Math.floor(base * partyRewardMultiplier(partySizeOrDuo));
}

function boxRewardsForWave(wave, hardMode = false) {
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  const milestones = hardMode ? HARD_MILESTONE_BOXES : MILESTONE_BOXES;
  if (milestones[w]) {
    return milestones[w].map((b) => ({ id: b.id, amount: b.amount }));
  }
  if (w > WAVE_ROSTER.length && (w - WAVE_ROSTER.length) % ENDLESS_BOX_INTERVAL === 0) {
    return [{ id: BOSS_MYSTERY_BOX_ID, amount: hardMode ? 3 : 1 }];
  }
  return [];
}

function rewardForWave(wave, isDuo = false, hardMode = false) {
  return {
    wave: Math.max(1, Math.floor(Number(wave) || 1)),
    gp: gpRewardForWave(wave, isDuo, hardMode),
    boxes: boxRewardsForWave(wave, hardMode),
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

// ---- Persistence (Player Attribute: Solo + Duo) --------------------------------------------------

function defaultState() {
  return {
    bestWave: 0,
    bestWaveTimeMs: 0,
    totalRuns: 0,
    totalWavesCleared: 0,
    bestCashoutGp: 0,
    totalCashedOutGp: 0,
    duoBestWave: 0,
    duoBestWaveTimeMs: 0,
    duoBestPartner: "",
    duoTotalRuns: 0,
    duoWavesCleared: 0,
    duoBestCashoutGp: 0,
    hardBestWave: 0,
    hardBestWaveTimeMs: 0,
    hardTotalRuns: 0,
    hardWavesCleared: 0,
    hardBestCashoutGp: 0,
    hardDuoBestWave: 0,
    hardDuoBestWaveTimeMs: 0,
    hardDuoBestPartner: "",
    hardDuoTotalRuns: 0,
    hardDuoWavesCleared: 0,
    hardDuoBestCashoutGp: 0,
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
  base.duoBestWave = Math.max(0, Math.floor(Number(raw.duoBestWave) || 0));
  base.duoBestWaveTimeMs = Math.max(0, Math.floor(Number(raw.duoBestWaveTimeMs) || 0));
  base.duoBestPartner = typeof raw.duoBestPartner === "string" ? raw.duoBestPartner.slice(0, 32) : "";
  base.duoTotalRuns = Math.max(0, Math.floor(Number(raw.duoTotalRuns) || 0));
  base.duoWavesCleared = Math.max(0, Math.floor(Number(raw.duoWavesCleared) || 0));
  base.duoBestCashoutGp = Math.max(0, Math.floor(Number(raw.duoBestCashoutGp) || 0));
  base.hardBestWave = Math.max(0, Math.floor(Number(raw.hardBestWave) || 0));
  base.hardBestWaveTimeMs = Math.max(0, Math.floor(Number(raw.hardBestWaveTimeMs) || 0));
  base.hardTotalRuns = Math.max(0, Math.floor(Number(raw.hardTotalRuns) || 0));
  base.hardWavesCleared = Math.max(0, Math.floor(Number(raw.hardWavesCleared) || 0));
  base.hardBestCashoutGp = Math.max(0, Math.floor(Number(raw.hardBestCashoutGp) || 0));
  base.hardDuoBestWave = Math.max(0, Math.floor(Number(raw.hardDuoBestWave) || 0));
  base.hardDuoBestWaveTimeMs = Math.max(0, Math.floor(Number(raw.hardDuoBestWaveTimeMs) || 0));
  base.hardDuoBestPartner = typeof raw.hardDuoBestPartner === "string" ? raw.hardDuoBestPartner.slice(0, 32) : "";
  base.hardDuoTotalRuns = Math.max(0, Math.floor(Number(raw.hardDuoTotalRuns) || 0));
  base.hardDuoWavesCleared = Math.max(0, Math.floor(Number(raw.hardDuoWavesCleared) || 0));
  base.hardDuoBestCashoutGp = Math.max(0, Math.floor(Number(raw.hardDuoBestCashoutGp) || 0));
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

  const invCoins = addStackableToContainer(inv, COINS_ID, remaining);
  if (invCoins > 0) { remaining -= invCoins; via.push("inventory"); }

  if (remaining >= 1000) {
    const tokensWanted = Math.floor(remaining / 1000);
    const invTokens = addStackableToContainer(inv, PLATINUM_TOKEN_ID, tokensWanted);
    if (invTokens > 0) { remaining -= invTokens * 1000; via.push("platinum tokens (inventory)"); }
  }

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
    const bankAdded = addStackableToContainer(bank, id, remaining);
    if (bankAdded > 0) { remaining -= bankAdded; via.push("bank"); }
  }

  return { delivered: total - remaining, remaining, via };
}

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

// ---- Custom Definitions (NPCs 50030..50039 + Locs 65006..65009) ----------------------------------

function customDefinitionRows() {
  const npcRows = ALL_ROSTER.map((boss) => ({
    kind: "npc",
    id: boss.id,
    baseId: boss.baseId,
    fields: { name: boss.name },
  }));
  const locRows = [
    {
      kind: "loc",
      id: HUB_ENTRY_PORTAL_ID,
      baseId: 4525,
      fields: { name: "Boss Rush Portal", actions: ["Enter", "Duo Info", "Enter Hard", null, null] },
    },
    {
      kind: "loc",
      id: HUB_LEADERBOARD_ID,
      baseId: 31846,
      fields: { name: "Boss Rush Leaderboard", actions: ["View", "Web Hiscores", null, null, null] },
    },
    {
      kind: "loc",
      id: HUB_EXIT_PORTAL_ID,
      baseId: 26738,
      fields: { name: "Edgeville Portal", actions: ["Exit", null, null, null, null] },
    },
    {
      kind: "loc",
      id: ARENA_ESCAPE_ROPE_ID,
      baseId: 3832,
      fields: { name: "Escape rope", actions: ["Cash-out", "Leave", null, null, null] },
    },
  ];
  return [...npcRows, ...locRows];
}

function copyBaseNpcCombatAnims(customId, baseId) {
  const NpcDefinition = getCore()?.NpcDefinition;
  if (!NpcDefinition?.forId) return false;
  const baseDef = NpcDefinition.forId(baseId);
  const customDef = NpcDefinition.forId(customId);
  if (!baseDef || !customDef || baseDef === NpcDefinition.DEFAULT || customDef === NpcDefinition.DEFAULT) return false;
  if (typeof baseDef.getDeathAnim === "function") customDef.deathAnim = baseDef.getDeathAnim();
  if (typeof baseDef.getDefenceAnim === "function") customDef.defenceAnim = baseDef.getDefenceAnim();
  if (typeof baseDef.getDeathTicks === "function") customDef.deathTicks = baseDef.getDeathTicks();
  if (typeof baseDef.getDeathSound === "function") customDef.deathSound = baseDef.getDeathSound();
  if (typeof baseDef.getHitSound === "function") customDef.hitSound = baseDef.getHitSound();
  return true;
}

function syncBossCombatAnimations() {
  for (const boss of ALL_ROSTER) copyBaseNpcCombatAnims(boss.id, boss.baseId);
}

function registerDefinitions() {
  const CD = getCore()?.CacheDefinitions;
  if (!CD?.registerCustomDefinitions) return false;
  try {
    const rows = customDefinitionRows();
    const missing = rows.filter((row) => CD.getCustomDefinitionOwner?.(row.kind, row.id) !== DEFINITION_SOURCE);
    if (missing.length > 0) {
      CD.registerCustomDefinitions(rows, DEFINITION_SOURCE);
      for (const boss of ALL_ROSTER) getCore()?.NpcDefinition?.invalidateCache?.(boss.id);
      for (const id of [HUB_ENTRY_PORTAL_ID, HUB_LEADERBOARD_ID, HUB_EXIT_PORTAL_ID, ARENA_ESCAPE_ROPE_ID]) {
        getCore()?.ObjectDefinition?.invalidateCache?.(id);
      }
    }
    syncBossCombatAnimations();
    return true;
  } catch (error) {
    console.error("[ValBossRush] could not register custom definitions:", error?.message ?? error);
    return false;
  }
}

// ---- Arena-Safe Combat Methods -------------------------------------------------------------------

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
      const meta = npc?.__valBossRush;
      if (meta) {
        meta.attackCount = (meta.attackCount || 0) + 1;
        const run = findRunById(meta.runId);
        if (run && run.players.length > 1) {
          const alive = run.players.filter((p) => p && !run.downedUsers?.has(userKeyOf(p)) && !valEntityIsDying(p) && (p.getHitpoints?.() ?? 1) > 0);
          if (alive.length > 1 && (!alive.includes(target) || meta.attackCount % 2 === 0)) {
            const others = alive.filter((p) => p !== target);
            const next = others[Math.floor(rngFn() * others.length)] ?? alive[0];
            if (next && next !== target) {
              target = next;
              try { npc.getCombat?.()?.attack?.(next); } catch { /* mock */ }
            }
          }
        }
      }
      if (meta && isSignaturesEnabled()) {
        const run = findRunById(meta.runId);
        const baseCadence = run && (run.hardMode || run.currentWave > WAVE_ROSTER.length) ? 3 : 4;
        const cadence = Math.max(2, baseCadence + (run?.activeChallenge?.cadenceDelta ?? 0));
        if (run && meta.attackCount % cadence === 0) {
          const sigRes = triggerSignatureAttack(run, npc, bossDef, target);
          if (sigRes) {
            this.currentAttack = null;
            this.hitDelay = 0;
            return;
          }
        }
      }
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
      if (!this.currentAttack) return [];
      const meta = npc?.__valBossRush;
      const run = meta ? findRunById(meta.runId) : null;
      const rawMax = meta?.scaledMaxHit ?? bossDef.baseMaxHit;
      const maxHit = hasUpgrade(run, "iron_resolve") ? Math.max(1, Math.floor(rawMax * 0.9)) : rawMax;
      const delay = this.hitDelay || 0;
      const hit = new PendingHit(npc, target, this, delay);
      CombatFactory.applyStyleDamage(hit, maxHit, { minHit: 0, bypassProtectionPrayer: false });
      return [hit];
    }
  };
}


function computeSignatureTiles(sig, npc, players) {
  const tiles = [];
  const seen = new Set();
  const pushTile = (x, y, z) => {
    const k = x + "," + y + "," + z;
    if (!seen.has(k)) {
      seen.add(k);
      tiles.push(locationOf(x, y, z));
    }
  };

  if (sig.kind === "nova") {
    const loc = npc?.getLocation?.();
    if (!loc) return tiles;
    const cx = loc.getX();
    const cy = loc.getY();
    const cz = loc.getZ?.() ?? 0;
    const r = Math.max(1, Math.min(3, sig.radius || 2));
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (dx === 0 && dy === 0) continue;
        if (Math.abs(dx) + Math.abs(dy) <= r + 1) pushTile(cx + dx, cy + dy, cz);
      }
    }
    return tiles;
  }

  for (const p of players) {
    const loc = p?.getLocation?.();
    if (!loc) continue;
    const px = loc.getX();
    const py = loc.getY();
    const pz = loc.getZ?.() ?? 0;
    if (sig.pattern === "single") {
      pushTile(px, py, pz);
    } else if (sig.pattern === "line") {
      pushTile(px, py, pz);
      pushTile(px - 1, py, pz);
      pushTile(px + 1, py, pz);
    } else if (sig.pattern === "ring") {
      pushTile(px, py, pz);
      pushTile(px - 1, py - 1, pz);
      pushTile(px + 1, py - 1, pz);
      pushTile(px - 1, py + 1, pz);
      pushTile(px + 1, py + 1, pz);
    } else {
      // cross (default): center + 4 cardinal tiles
      pushTile(px, py, pz);
      pushTile(px + 1, py, pz);
      pushTile(px - 1, py, pz);
      pushTile(px, py + 1, pz);
      pushTile(px, py - 1, pz);
    }
  }
  return tiles;
}

function sendTileGraphicToPlayers(players, tile, gfxId) {
  if (!gfxId || !tile) return;
  const Graphic = getCore()?.Graphic;
  const gfx = Graphic ? new Graphic(gfxId) : { id: gfxId };
  for (const p of players) {
    try { p?.getPacketSender?.()?.sendGraphic?.(gfx, tile); } catch { /* mock */ }
  }
}

function sendSoundToPlayers(players, soundId) {
  if (!soundId) return;
  for (const p of players) {
    try { p?.getPacketSender?.()?.sendSoundEffect?.(soundId, 1, 0); } catch { /* mock */ }
  }
}

function playerProtectsStyle(player, style) {
  if (!player || !style) return false;
  try {
    const PrayerHandler = getCore()?.PrayerHandler;
    if (PrayerHandler && typeof PrayerHandler.isActivated === "function") {
      if (style === "MELEE") return Boolean(PrayerHandler.isActivated(player, PrayerHandler.PROTECT_FROM_MELEE));
      if (style === "RANGED") return Boolean(PrayerHandler.isActivated(player, PrayerHandler.PROTECT_FROM_MISSILES));
      if (style === "MAGIC") return Boolean(PrayerHandler.isActivated(player, PrayerHandler.PROTECT_FROM_MAGIC));
    }
  } catch { /* mock */ }
  if (typeof player.isProtectingStyle === "function") {
    return Boolean(player.isProtectingStyle(style));
  }
  return false;
}

function applySignatureDamage(player, damage, sourceNpc = null) {
  const dmg = Math.max(0, Math.floor(damage));
  if (dmg <= 0 || !player || valEntityIsDying(player)) return 0;
  const c = getCore();
  if (c?.HitDamage && c?.HitMask) {
    const hit = new c.HitDamage(dmg, c.HitMask.RED);
    if (sourceNpc && typeof hit.setSource === "function") hit.setSource(sourceNpc);
    const queue = player.getCombat?.()?.getHitQueue?.();
    if (queue && typeof queue.addPendingDamage === "function") {
      // HitQueue.addPendingDamage takes an ARRAY of HitDamage instances.
      queue.addPendingDamage([hit]);
      return dmg;
    }
    if (typeof player.decrementHealth === "function") {
      player.decrementHealth(hit);
      return dmg;
    }
  }
  // Minimal unit-test mock fallback when HitDamage is unavailable.
  if (typeof player.decrementHealth === "function") {
    player.decrementHealth(dmg);
    return dmg;
  }
  return dmg;
}

function cancelPendingSignatures(run) {
  if (!run?.pendingSignatures) return;
  for (const handle of [...run.pendingSignatures]) {
    try { handle?.cancel?.(); } catch { /* ignore */ }
  }
  run.pendingSignatures.clear();
}

function scheduleBossRushTicks(ticks, fn, run = null) {
  let cancelled = false;
  let task = null;
  let timer = null;
  const handle = {
    get cancelled() { return cancelled; },
    cancel() {
      cancelled = true;
      if (task && typeof task.stop === "function") {
        try { task.stop(); } catch { /* ignore */ }
      }
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (run?.pendingSignatures) run.pendingSignatures.delete(handle);
    },
  };
  if (run) {
    if (!run.pendingSignatures) run.pendingSignatures = new Set();
    run.pendingSignatures.add(handle);
  }
  const wrapped = () => {
    if (run?.pendingSignatures) run.pendingSignatures.delete(handle);
    if (cancelled) return;
    fn();
  };
  if (hooks.scheduleTask) {
    hooks.scheduleTask(ticks, wrapped);
    return handle;
  }
  const c = getCore();
  if (c?.Task && c?.TaskManager?.submit) {
    const DelayTask = class extends c.Task {
      constructor() { super(Math.max(1, ticks), false); }
      execute() {
        try { wrapped(); } finally { this.stop(); }
      }
    };
    task = new DelayTask();
    c.TaskManager.submit(task);
    return handle;
  }
  timer = setTimeout(wrapped, Math.max(1, ticks) * 600);
  if (typeof timer.unref === "function") timer.unref();
  return handle;
}

function isBossAliveForSignature(run, npc) {
  if (!run || run.ended || run.phase !== "fighting" || run.bossNpc !== npc) return false;
  if (!npc || valEntityIsDying(npc)) return false;
  if (typeof npc.getHitpoints === "function" && npc.getHitpoints() <= 0) return false;
  return true;
}

function triggerSignatureAttack(run, npc, bossDef, target) {
  const list = BOSS_SIGNATURE_ATTACKS[bossDef.id];
  if (!list || list.length === 0) return null;
  const sig = list[Math.floor(rngFn() * list.length)] ?? list[0];
  const alive = run.players.filter((p) => p && !run.downedUsers?.has(userKeyOf(p)) && !valEntityIsDying(p) && (p.getHitpoints?.() ?? 1) > 0);
  if (alive.length === 0) return null;

  const windupTicks = SIGNATURE_WINDUP_TICKS;
  // Warning phase (tick 0): clearly telegraph first; actual impact/damage lands 2 ticks (1.2s) later.
  if (sig.telegraph) {
    try { npc.forceChat?.(sig.telegraph); } catch { /* mock */ }
    for (const p of alive) {
      tell(p, "<col=ffaa00>[Boss Rush — " + bossDef.short + " WARNING]</col> " + sig.telegraph + " (1.2s)");
    }
  }
  sendSoundToPlayers(alive, sig.sound);

  const meta = npc.__valBossRush || {};
  const maxHit = Math.max(5, Math.round((meta.scaledMaxHit ?? bossDef.baseMaxHit) * (sig.damageScale ?? 1.0)));

  if (sig.kind === "prayer_check") {
    const chosenTarget = alive.includes(target) ? target : alive[0];
    const targetLoc = chosenTarget?.getLocation?.();
    if (targetLoc && sig.impactGfx) {
      sendTileGraphicToPlayers(alive, targetLoc, sig.warnGfx ?? sig.impactGfx);
    }
    const result = { sig, kind: "prayer_check", windupTicks, target: chosenTarget, resolved: false, cancelled: false, damageDealt: 0 };
    scheduleBossRushTicks(windupTicks, () => {
      if (!isBossAliveForSignature(run, npc)) {
        result.cancelled = true;
        return;
      }
      if (!run.players.includes(chosenTarget) || valEntityIsDying(chosenTarget)) return;
      result.resolved = true;
      const Animation = getCore()?.Animation;
      if (sig.anim) {
        try { npc.performAnimation?.(Animation ? new Animation(sig.anim) : { id: sig.anim }); } catch { /* mock */ }
      }
      const Projectile = getCore()?.Projectile;
      if (sig.projectile && Projectile?.createProjectile && chosenTarget) {
        try {
          Projectile.createProjectile(npc, chosenTarget, sig.projectile, 35, 65, 43, 31).sendProjectile();
        } catch { /* mock */ }
      }
      sendSoundToPlayers([chosenTarget], sig.sound);
      if (sig.impactGfx) {
        const Graphic = getCore()?.Graphic;
        try { chosenTarget.performGraphic?.(Graphic ? new Graphic(sig.impactGfx) : { id: sig.impactGfx }); } catch { /* mock */ }
      }
      if (playerProtectsStyle(chosenTarget, sig.style)) {
        tell(chosenTarget, "<col=00cc66>[Boss Rush]</col> Your prayer blocked " + sig.name + "!");
        result.damageDealt = 0;
      } else {
        const dmg = Math.max(1, Math.floor(maxHit * (0.55 + rngFn() * 0.45)));
        result.damageDealt = applySignatureDamage(chosenTarget, dmg, npc);
        tell(chosenTarget, "<col=ff3300>[Boss Rush]</col> Hit by " + sig.name + " for " + result.damageDealt + " damage! (Pray " + sig.style + ")");
      }
    }, run);
    return result;
  }

  // tile_aoe or nova: show ground warning markers now, evaluate damage & impact 2 ticks (1.2s) later.
  const markedTiles = computeSignatureTiles(sig, npc, alive);
  for (const tile of markedTiles) {
    sendTileGraphicToPlayers(alive, tile, sig.warnGfx);
  }
  const markedKeys = new Set(markedTiles.map((t) => t.getX() + "," + t.getY() + "," + (t.getZ?.() ?? 0)));
  const result = { sig, kind: sig.kind, windupTicks, markedTiles, resolved: false, cancelled: false, hits: [] };
  scheduleBossRushTicks(windupTicks, () => {
    if (!isBossAliveForSignature(run, npc)) {
      result.cancelled = true;
      return;
    }
    result.resolved = true;
    const Animation = getCore()?.Animation;
    if (sig.anim) {
      try { npc.performAnimation?.(Animation ? new Animation(sig.anim) : { id: sig.anim }); } catch { /* mock */ }
    }
    const currentAlive = run.players.filter((p) => p && !run.downedUsers?.has(userKeyOf(p)) && !valEntityIsDying(p) && (p.getHitpoints?.() ?? 1) > 0);
    for (const tile of markedTiles) {
      sendTileGraphicToPlayers(currentAlive, tile, sig.impactGfx);
    }
    sendSoundToPlayers(currentAlive, sig.sound);
    for (const p of currentAlive) {
      const loc = p.getLocation?.();
      if (!loc) continue;
      const pk = loc.getX() + "," + loc.getY() + "," + (loc.getZ?.() ?? 0);
      if (markedKeys.has(pk)) {
        const dmg = Math.max(1, Math.floor(maxHit * (0.5 + rngFn() * 0.5)));
        const dealt = applySignatureDamage(p, dmg, npc);
        result.hits.push({ player: p, damage: dealt });
        tell(p, "<col=ff3300>[Boss Rush]</col> Caught in " + sig.name + " for " + dealt + " damage!");
      } else {
        if (hasUpgrade(run, "dodge_focus")) {
          try {
            const Skill = getCore()?.Skill;
            const sm = p.getSkillManager?.();
            if (Skill?.PRAYER && sm) {
              const maxP = Number(sm.getMaxLevel?.(Skill.PRAYER) ?? 99);
              const curP = Number(sm.getCurrentLevel?.(Skill.PRAYER) ?? 0);
              sm.setCurrentLevel?.(Skill.PRAYER, Math.min(maxP, curP + 10), true);
            }
            const curS = Number(p.getSpecialPercentage?.() ?? 0);
            p.setSpecialPercentage?.(Math.min(100, curS + 10));
          } catch { /* mock */ }
          tell(p, "<col=00cc66>[Boss Rush]</col> Dodged " + sig.name + "! (+10 Prayer, +10% Spec)");
        } else {
          tell(p, "<col=00cc66>[Boss Rush]</col> Dodged " + sig.name + "!");
        }
      }
    }
  });
  return result;
}

function findRunById(runId) {
  if (!runId) return null;
  for (const run of activeRunsByUser.values()) {
    if (run && !run.ended && run.id === runId) return run;
  }
  return null;
}

function registerCombatMethods(pluginApi) {
  if (!pluginApi?.registerNpcCombatMethodProvider) return;
  for (const boss of ALL_ROSTER) {
    const MethodClass = createBossCombatMethod(boss);
    if (MethodClass) {
      pluginApi.registerNpcCombatMethodProvider(boss.id, MethodClass, { singleton: false });
    }
  }
}

// ---- Spiritual Fairy Tree / ::teleports destination ---------------------------------------------

/**
 * "Boss Rush Hub" on the ::teleports Minigames tab (Minigames group). The Edgeville Spiritual Fairy Tree
 * opens ::teleports, so the same entry is in the tree's menu. Added to the live destination list at
 * startup (like ValHerbiboarAndFossilIsland / ValDt2AndBloodTorva) so data/teleports.json is unchanged
 * and every existing row keeps its id. Only listed while Val:bossRush is on.
 */
const TELEPORT_DESTINATION = Object.freeze({
  key: "boss-rush-hub",
  name: "Boss Rush Hub",
  tab: "minigames",
  group: "Minigames",
  tile: [HUB_SPAWN.x, HUB_SPAWN.y, HUB_SPAWN.z],
  icon: "castlewars_ticket",
  description: "The Boss Rush Hub: bank up, invite a duo partner, and enter the Boss Rush Portal.",
  terms: "boss rush hub duo solo arena waves cashout",
});

function destinationsModule() {
  try {
    return require("../interface/teleportinterface/Destinations.TeleportInterface");
  } catch {
    return null;
  }
}

let teleportExtra = null;
let wrappedTeleportLookups = false;
function syncTeleportDestination() {
  const D = destinationsModule();
  if (!D || !Array.isArray(D.DESTINATIONS)) return false;
  if (!wrappedTeleportLookups) {
    const byId = D.byId, byKey = D.byKey;
    D.byId = (id) => byId(id) ?? (isEnabled() && teleportExtra && teleportExtra.id === id ? teleportExtra : undefined);
    D.byKey = (key) => byKey(key) ?? (isEnabled() && teleportExtra && teleportExtra.key === key ? teleportExtra : undefined);
    wrappedTeleportLookups = true;
  }
  const index = D.DESTINATIONS.findIndex((d) => d.key === TELEPORT_DESTINATION.key);
  if (isEnabled() && index < 0) {
    teleportExtra = { ...TELEPORT_DESTINATION, tile: [...TELEPORT_DESTINATION.tile], id: D.DESTINATIONS.length + 1, tabs: [TELEPORT_DESTINATION.tab], type: "NORMAL" };
    D.DESTINATIONS.push(teleportExtra);
  } else if (!isEnabled() && index >= 0 && D.DESTINATIONS[index] === teleportExtra) {
    D.DESTINATIONS.splice(index, 1);
    teleportExtra = null;
  }
  return true;
}

// ---- Hub Area & Objects --------------------------------------------------------------------------

function spawnHubObjects() {
  if (hubObjectsSpawned || !isEnabled()) return false;
  registerDefinitions();
  const c = getCore();
  const GameObject = c?.GameObject;
  const ObjectManager = c?.ObjectManager;
  if (!hooks.spawnObject && (!GameObject || !ObjectManager)) return false;

  for (const spec of HUB_OBJECTS) {
    const loc = locationOf(spec.x, spec.y, spec.z);
    try {
      if (hooks.spawnObject) {
        hooks.spawnObject({ id: spec.id, location: loc, type: spec.type, face: spec.face, area: null });
      } else {
        ObjectManager.register(new GameObject(spec.id, loc, spec.type, spec.face, null), true);
      }
    } catch (error) {
      console.error("[ValBossRush] failed to spawn Hub object " + spec.id + ":", error?.message ?? error);
    }
  }
  hubObjectsSpawned = true;
  return true;
}

function createHubArea() {
  const c = getCore();
  if (!c?.Area || !c?.Boundary) return null;
  const { Area, Boundary } = c;
  class BossRushHubArea extends Area {
    constructor() {
      super([new Boundary(HUB_BOUNDS.minX, HUB_BOUNDS.maxX, HUB_BOUNDS.minY, HUB_BOUNDS.maxY, HUB_BOUNDS.z)]);
    }

    getName() {
      return "Boss Rush Hub";
    }

    postEnter(mobile) {
      super.postEnter(mobile);
      if (!mobile?.isPlayer?.()) return;
      const p = mobile.getAsPlayer?.() ?? mobile;
      setHubInviteOption(p, isEnabled());
    }

    postLeave(mobile, logout) {
      super.postLeave(mobile, logout);
      if (!mobile?.isPlayer?.()) return;
      const p = mobile.getAsPlayer?.() ?? mobile;
      setHubInviteOption(p, false);
      if (logout) {
        leaveParty(p, { silent: true });
      }
    }
  }
  return new BossRushHubArea();
}

function teleportToHub(player) {
  if (!isEnabled()) {
    tell(player, "Boss Rush is currently disabled on this world.");
    return { ok: false, reason: "disabled" };
  }
  if (isInBossRush(player)) {
    tell(player, "<col=ff0000>[Boss Rush]</col> You are inside an active run! Use the Escape rope or ::bossrush leave / ::bossrush cashout.");
    return { ok: false, reason: "in-run" };
  }
  if (player.getCombat?.()?.inCombat?.()) {
    tell(player, "<col=ff0000>[Boss Rush]</col> Finish your current combat before entering the Boss Rush Hub.");
    return { ok: false, reason: "in-combat" };
  }
  if ((player.getWildernessLevel?.() ?? 0) > 0) {
    tell(player, "<col=ff0000>[Boss Rush]</col> You cannot teleport to the Boss Rush Hub from the Wilderness.");
    return { ok: false, reason: "wilderness" };
  }
  if (player.getPrivateArea?.()) {
    tell(player, "<col=ff0000>[Boss Rush]</col> Leave your current instance before entering the Boss Rush Hub.");
    return { ok: false, reason: "private-area" };
  }

  spawnHubObjects();
  const dest = locationOf(HUB_SPAWN.x, HUB_SPAWN.y, HUB_SPAWN.z);
  movePlayerSafely(player, dest, null);
  setHubInviteOption(player, true);
  tell(
    player,
    "<col=ff7000>[Boss Rush Hub]</col> Welcome! Bank west, view records east, exit south, or enter the north portal to start. " +
    "Right-click another player here (or use ::bossrush invite <name>) to form a Duo!"
  );
  return { ok: true };
}

function exitHubToEdgeville(player) {
  leaveParty(player, { silent: false });
  setHubInviteOption(player, false);
  movePlayerSafely(player, locationOf(EDGEVILLE_HOME.x, EDGEVILLE_HOME.y, EDGEVILLE_HOME.z), null);
  tell(player, "<col=ff7000>[Boss Rush]</col> Returned to Edgeville.");
  return { ok: true };
}

// ---- Duo Party Management (Max 2 Players, Hub-Only) ----------------------------------------------

function partyOf(player) {
  const key = userKeyOf(player);
  return key ? (partiesByUser.get(key) ?? null) : null;
}

function leaveParty(player, { silent = false } = {}) {
  const key = userKeyOf(player);
  if (!key) return false;
  pendingInvitesByTarget.delete(key);
  const party = partiesByUser.get(key);
  if (!party) return false;

  partiesByUser.delete(key);
  party.members = party.members.filter((m) => m !== player && userKeyOf(m) !== key);

  if (party.members.length <= 1) {
    for (const m of party.members) {
      const mk = userKeyOf(m);
      if (mk) partiesByUser.delete(mk);
      if (!silent) {
        tell(m, "<col=ff7000>[Boss Rush Party]</col> " + usernameOf(player) + " left your Boss Rush party. Party disbanded.");
      }
    }
  } else {
    const promoted = party.leaderKey === key;
    if (promoted) {
      party.leaderKey = userKeyOf(party.members[0]);
    }
    for (const m of party.members) {
      if (!silent) {
        tell(
          m,
          "<col=ff7000>[Boss Rush Party]</col> " + usernameOf(player) + " left the party (" + party.members.length + "/" + MAX_PARTY_SIZE + ")." +
          (promoted ? " " + usernameOf(party.members[0]) + " is now the party leader." : "")
        );
      }
    }
  }
  if (!silent) tell(player, "<col=ff7000>[Boss Rush Party]</col> You left your Boss Rush party.");
  return true;
}

function inviteToParty(inviter, target) {
  if (!isEnabled()) return { ok: false, reason: "disabled" };
  if (!isPlayer(inviter) || !isPlayer(target)) return { ok: false, reason: "invalid-player" };
  if (inviter === target || userKeyOf(inviter) === userKeyOf(target)) {
    tell(inviter, "<col=ff0000>[Boss Rush Duo]</col> You cannot invite yourself.");
    return { ok: false, reason: "self" };
  }
  if (!isInHub(inviter)) {
    tell(inviter, "<col=ff0000>[Boss Rush Duo]</col> You must be in the Boss Rush Hub (::bossrush) to invite a partner.");
    return { ok: false, reason: "inviter-not-in-hub" };
  }
  if (!isInHub(target)) {
    tell(inviter, "<col=ff0000>[Boss Rush Duo]</col> " + usernameOf(target) + " must be in the Boss Rush Hub to join a duo.");
    return { ok: false, reason: "target-not-in-hub" };
  }
  if (isInBossRush(inviter) || isInBossRush(target)) {
    tell(inviter, "<col=ff0000>[Boss Rush Duo]</col> Both players must be out of an active run to form a duo.");
    return { ok: false, reason: "in-run" };
  }

  const existingInviterParty = partyOf(inviter);
  if (existingInviterParty) {
    if (existingInviterParty.leaderKey !== userKeyOf(inviter)) {
      tell(inviter, "<col=ff0000>[Boss Rush Party]</col> Only the party leader can invite more players.");
      return { ok: false, reason: "not-party-leader" };
    }
    if (existingInviterParty.members.length >= MAX_PARTY_SIZE) {
      tell(inviter, "<col=ff0000>[Boss Rush Party]</col> Your party is already full (" + MAX_PARTY_SIZE + "/" + MAX_PARTY_SIZE + ")! Use ::bossrush leaveparty first.");
      return { ok: false, reason: "party-full" };
    }
  }
  const existingTargetParty = partyOf(target);
  if (existingTargetParty) {
    tell(inviter, "<col=ff0000>[Boss Rush Duo]</col> " + usernameOf(target) + " is already in a Boss Rush party.");
    return { ok: false, reason: "target-in-party" };
  }

  const targetKey = userKeyOf(target);
  const inviterKey = userKeyOf(inviter);
  const inviterName = usernameOf(inviter);
  pendingInvitesByTarget.set(targetKey, {
    fromPlayer: inviter,
    fromKey: inviterKey,
    fromName: inviterName,
    expiresAt: nowFn() + INVITE_TTL_MS,
  });

  tell(inviter, "<col=006600>[Boss Rush Duo]</col> Sent a Boss Rush Duo invite to " + usernameOf(target) + ".");
  tell(
    target,
    "<col=ff7000>[Boss Rush Duo]</col> <col=ffff00>" + inviterName + "</col> invited you to a Boss Rush Duo! " +
    "Type ::bossrush accept or ::bossrush decline."
  );

  if (typeof api?.sendMultiChatboxPrompt === "function") {
    try {
      api.sendMultiChatboxPrompt(
        target,
        "Boss Rush Duo Invite from " + inviterName,
        "Accept Duo Invite",
        () => acceptInvite(target),
        "Decline",
        () => declineInvite(target)
      );
    } catch { /* mock */ }
  }
  return { ok: true };
}

function acceptInvite(target) {
  const targetKey = userKeyOf(target);
  const inv = pendingInvitesByTarget.get(targetKey);
  if (!inv) {
    tell(target, "<col=ff0000>[Boss Rush Duo]</col> You have no pending Boss Rush invite.");
    return { ok: false, reason: "no-invite" };
  }
  pendingInvitesByTarget.delete(targetKey);
  if (nowFn() > inv.expiresAt) {
    tell(target, "<col=ff0000>[Boss Rush Duo]</col> That Boss Rush invite expired.");
    return { ok: false, reason: "expired" };
  }
  const leader = inv.fromPlayer;
  if (!leader || !isInHub(leader) || !isInHub(target) || isInBossRush(leader) || isInBossRush(target)) {
    tell(target, "<col=ff0000>[Boss Rush Duo]</col> Both players must be in the Boss Rush Hub to form a duo.");
    return { ok: false, reason: "not-in-hub" };
  }
  if (partyOf(target)) {
    tell(target, "<col=ff0000>[Boss Rush Party]</col> You are already in a Boss Rush party.");
    return { ok: false, reason: "already-in-party" };
  }
  const leaderParty = partyOf(leader);
  if (leaderParty) {
    if (leaderParty.leaderKey !== inv.fromKey) {
      tell(target, "<col=ff0000>[Boss Rush Party]</col> " + inv.fromName + " is no longer the party leader.");
      return { ok: false, reason: "already-in-party" };
    }
    if (leaderParty.members.length >= MAX_PARTY_SIZE) {
      tell(target, "<col=ff0000>[Boss Rush Party]</col> " + inv.fromName + "'s party is already full (" + MAX_PARTY_SIZE + "/" + MAX_PARTY_SIZE + ").");
      return { ok: false, reason: "party-full" };
    }
    leaderParty.members.push(target);
    partiesByUser.set(targetKey, leaderParty);
    for (const m of leaderParty.members) {
      if (m !== target) {
        tell(m, "<col=006600>[Boss Rush Party]</col> " + usernameOf(target) + " joined the party (" + leaderParty.members.length + "/" + MAX_PARTY_SIZE + ")!");
      }
    }
    tell(target, "<col=006600>[Boss Rush Party]</col> Joined " + inv.fromName + "'s Boss Rush party (" + leaderParty.members.length + "/" + MAX_PARTY_SIZE + ")! Waiting for the leader to start.");
    return { ok: true, party: leaderParty };
  }

  const party = { leaderKey: inv.fromKey, members: [leader, target] };
  partiesByUser.set(inv.fromKey, party);
  partiesByUser.set(targetKey, party);

  tell(leader, "<col=006600>[Boss Rush Party]</col> " + usernameOf(target) + " joined your party (2/" + MAX_PARTY_SIZE + ")! Invite up to " + MAX_PARTY_SIZE + " or click the Boss Rush Portal (::bossrush start / ::bossrush hard) to begin.");
  tell(target, "<col=006600>[Boss Rush Party]</col> Joined " + inv.fromName + "'s Boss Rush party (2/" + MAX_PARTY_SIZE + ")! Waiting for the leader to enter the portal.");
  return { ok: true, party };
}

function declineInvite(target) {
  const targetKey = userKeyOf(target);
  const inv = pendingInvitesByTarget.get(targetKey);
  if (!inv) {
    tell(target, "<col=ff0000>[Boss Rush Duo]</col> You have no pending Boss Rush invite.");
    return { ok: false, reason: "no-invite" };
  }
  pendingInvitesByTarget.delete(targetKey);
  tell(target, "<col=ff7000>[Boss Rush Duo]</col> Declined " + inv.fromName + "'s Boss Rush invite.");
  if (inv.fromPlayer) {
    tell(inv.fromPlayer, "<col=ff7000>[Boss Rush Duo]</col> " + usernameOf(target) + " declined your Boss Rush invite.");
  }
  return { ok: true };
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

    playerSpawnTile(index = 0) {
      const offsets = ARENA_TEMPLATE.playerSpawnOffsets;
      const slot = offsets[Math.max(0, Math.floor(index)) % offsets.length];
      return this.tile(slot.x, slot.y, ARENA_TEMPLATE.plane);
    }

    bossSpawnTile() {
      return this.tile(ARENA_TEMPLATE.bossLocalX, ARENA_TEMPLATE.bossLocalY, ARENA_TEMPLATE.plane);
    }

    ropeTile() {
      return this.tile(ARENA_TEMPLATE.ropeLocalX, ARENA_TEMPLATE.ropeLocalY, ARENA_TEMPLATE.plane);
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

function potForPlayer(run, player) {
  const key = userKeyOf(player);
  if (!run.potsByUser.has(key)) run.potsByUser.set(key, { gp: 0, boxes: {} });
  return run.potsByUser.get(key);
}


// ---- Between-Wave Upgrades & Challenges (Idea 5) -------------------------------------------------

// ---- Colosseum-style choice window (plugin_message "val-boss-rush-choice") -------------------------

const CHOICE_WINDOW_ICONS = Object.freeze({
  vampiric_strikes: "blood",
  dodge_focus: "boots",
  executioner: "sword",
  iron_resolve: "shield",
  swift_spec: "spec",
  enraged_boss: "flame",
  relentless_fury: "skull",
});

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

/** Sends one payload to the player's client. Returns false when the client can't be reached. */
function sendChoicePacket(player, payload) {
  try {
    if (typeof player?._onBossRushChoicePacket === "function") {
      player._onBossRushChoicePacket(payload);
      return true;
    }
    const encode = getEncodePluginMessage();
    const session = player?.getSession?.();
    if (encode && typeof session?.sendClientPacket === "function") {
      const sent = session.sendClientPacket(encode(CHOICE_WINDOW_CHANNEL, payload));
      return sent !== false;
    }
  } catch { /* client unreachable */ }
  return false;
}

function choiceWindowPayload(run, offer, player, type) {
  const key = userKeyOf(player);
  const counts = [0, 0, 0];
  for (const idx of offer.votes.values()) {
    if (idx >= 0 && idx < counts.length) counts[idx] += 1;
  }
  const mine = offer.votes.has(key) ? offer.votes.get(key) + 1 : 0;
  return {
    type,
    offerId: offer.id,
    wave: offer.wave,
    nextWave: offer.wave + 1,
    hardMode: Boolean(run.hardMode),
    timeoutMs: MODIFIER_TIMEOUT_MS,
    remainingMs: Math.max(0, (offer.expiresAt ?? Date.now()) - Date.now()),
    group: run.players.length >= 2,
    partySize: run.players.length,
    potText: formatPotSummary(potForPlayer(run, player)),
    yourPick: mine,
    choices: offer.choices.map((c, i) => ({
      option: i + 1,
      id: c.id,
      kind: c.kind === "challenge" ? "challenge" : "upgrade",
      name: String(c.name ?? "").replace(/^\[CHALLENGE\]\s*/, ""),
      desc: String(c.desc ?? ""),
      icon: CHOICE_WINDOW_ICONS[c.id] ?? (c.kind === "challenge" ? "skull" : "sword"),
      tokenReward: c.kind === "challenge" ? (c.tokenReward ?? 0) : 0,
      votes: counts[i] ?? 0,
    })),
    players: run.players.map((p) => {
      const k = userKeyOf(p);
      return { name: usernameOf(p), pick: offer.votes.has(k) ? offer.votes.get(k) + 1 : 0 };
    }),
  };
}

function sendChoiceWindow(run, offer, player, type) {
  return sendChoicePacket(player, choiceWindowPayload(run, offer, player, type));
}

function sendModifierChatPrompt(player, choices, run = null) {
  if (typeof api?.sendMultiChatboxPrompt !== "function") return;
  const activeRun = run || activeRunOf(player);
  const potText = activeRun ? formatPotSummary(potForPlayer(activeRun, player)) : "100%";
  try {
    api.sendMultiChatboxPrompt(
      player,
      "Pick a Boss Rush Upgrade (or Challenge)",
      "1: " + choices[0].name,
      () => pickModifier(player, 1),
      "2: " + choices[1].name,
      () => pickModifier(player, 2),
      "3: " + choices[2].name,
      () => pickModifier(player, 3),
      "Cash out 100% (" + potText + ")",
      () => cashoutRun(player)
    );
  } catch { /* mock */ }
}

function clearChoiceAckTimer(offer) {
  if (offer?.ackTimer) {
    clearTimeout(offer.ackTimer);
    offer.ackTimer = null;
  }
}

/** Older clients ignore the unknown channel: if nobody's window confirmed, show the chatbox prompt. */
function scheduleChoiceWindowAckCheck(run, offer) {
  if (!offer || offer.windowUsers.size === 0) return;
  clearChoiceAckTimer(offer);
  offer.ackTimer = setTimeout(() => {
    offer.ackTimer = null;
    if (run.ended || run.modifierOffer !== offer || offer.resolved) return;
    for (const p of run.players) {
      const key = userKeyOf(p);
      if (!offer.windowUsers.has(key) || offer.ackedUsers.has(key)) continue;
      offer.windowUsers.delete(key);
      sendChoicePacket(p, { type: "close", offerId: offer.id, reason: "no-ack" });
      sendModifierChatPrompt(p, offer.choices, run);
    }
  }, CHOICE_WINDOW_ACK_TIMEOUT_MS);
  if (typeof offer.ackTimer.unref === "function") offer.ackTimer.unref();
}

function broadcastChoiceWindowUpdate(run) {
  const offer = run?.modifierOffer;
  if (!offer || offer.resolved) return;
  for (const p of run.players) {
    if (offer.windowUsers.has(userKeyOf(p))) sendChoiceWindow(run, offer, p, "update");
  }
}

function closeChoiceWindows(run, offer, reason) {
  if (!offer) return;
  clearChoiceAckTimer(offer);
  for (const p of run?.players ?? []) {
    if (offer.windowUsers.has(userKeyOf(p))) {
      sendChoicePacket(p, { type: "close", offerId: offer.id, reason });
    }
  }
  offer.windowUsers.clear();
}

function closeChoiceWindowForPlayer(run, player, reason) {
  const offer = run?.modifierOffer;
  if (!offer || !player) return;
  const key = userKeyOf(player);
  if (offer.windowUsers.has(key)) {
    offer.windowUsers.delete(key);
    sendChoicePacket(player, { type: "close", offerId: offer.id, reason });
  }
  offer.ackedUsers.delete(key);
}

function onChoiceWindowMessage(event) {
  if (!event || event.channel !== CHOICE_WINDOW_CHANNEL) return;
  event.handled = true;
  const player = event.player;
  if (!player) return;
  const data = event.data && typeof event.data === "object" ? event.data : {};
  const action = String(data.action ?? "");
  const run = activeRunOf(player);
  const offer = run?.modifierOffer;
  const offerId = Number(data.offerId);

  if (action === "ack") {
    if (offer && !offer.resolved && offer.id === offerId) offer.ackedUsers.add(userKeyOf(player));
    return;
  }
  if (action === "cashout") {
    if (!run || !offer || offer.resolved || offer.id !== offerId || run.phase !== "intermission") {
      sendChoicePacket(player, { type: "close", offerId: Number.isFinite(offerId) ? offerId : 0, reason: "stale" });
      return;
    }
    closeChoiceWindowForPlayer(run, player, "cashout");
    cashoutRun(player);
    return;
  }
  if (action === "pick") {
    // Server-side validation: must be in a run with this exact open offer, and option 1, 2 or 3.
    if (!run || !offer || offer.resolved || offer.id !== offerId) {
      sendChoicePacket(player, { type: "close", offerId: Number.isFinite(offerId) ? offerId : 0, reason: "stale" });
      return;
    }
    const option = typeof data.option === "number" ? data.option : Number(String(data.option ?? "").trim());
    if (!Number.isInteger(option) || option < 1 || option > offer.choices.length) {
      sendChoiceWindow(run, offer, player, "update");
      return;
    }
    pickModifier(player, option);
    return;
  }
}


function clearModifierTimer(run) {
  if (run?.modifierTimer) {
    clearTimeout(run.modifierTimer);
    run.modifierTimer = null;
  }
}

function rollModifierChoices(run) {
  const activeIds = new Set((run?.activeUpgrades ?? []).map((u) => u.id));
  const eligible = RUN_UPGRADE_POOL.filter((u) => !activeIds.has(u.id));
  const pool = eligible.length >= 2 ? [...eligible] : [...RUN_UPGRADE_POOL];
  const picks = [];
  while (picks.length < 2 && pool.length > 0) {
    const idx = Math.floor(rngFn() * pool.length);
    picks.push(pool.splice(idx, 1)[0]);
  }
  const challenge = RUN_CHALLENGE_POOL[Math.floor(rngFn() * RUN_CHALLENGE_POOL.length)] ?? RUN_CHALLENGE_POOL[0];
  picks.push(challenge);
  return picks;
}

function applyChosenModifier(run, choice) {
  if (!run || !choice) return;
  if (choice.kind === "challenge") {
    run.pendingChallenge = choice;
    for (const p of run.players) {
      tell(p, "<col=ff3300>[Boss Rush Challenge]</col> Selected <col=ffff00>" + choice.name + "</col>: " + choice.desc);
    }
  } else {
    if (!run.activeUpgrades.some((u) => u.id === choice.id)) {
      run.activeUpgrades.push(choice);
    }
    for (const p of run.players) {
      tell(p, "<col=00cc66>[Boss Rush Upgrade]</col> Selected <col=ffff00>" + choice.name + "</col>: " + choice.desc);
    }
  }
}

function resolveModifierOffer(run, { timedOut = false, autoAdvance = true } = {}) {
  const offer = run?.modifierOffer;
  if (!offer || offer.resolved) return null;
  offer.resolved = true;
  clearModifierTimer(run);

  const counts = [0, 0, 0];
  for (const choiceIdx of offer.votes.values()) {
    if (choiceIdx >= 0 && choiceIdx < offer.choices.length) counts[choiceIdx] += 1;
  }
  let bestIdx = 0;
  let bestCount = -1;
  for (let i = 0; i < offer.choices.length; i++) {
    if (counts[i] > bestCount) {
      bestCount = counts[i];
      bestIdx = i;
    }
  }
  const chosen = offer.choices[bestIdx] ?? offer.choices[0];
  if (timedOut && bestCount <= 0) {
    for (const p of run.players) {
      tell(p, "<col=ff7000>[Boss Rush]</col> Upgrade choice timed out — auto-selected <col=ffff00>" + chosen.name + "</col>.");
    }
  }
  applyChosenModifier(run, chosen);
  run.modifierOffer = null;
  closeChoiceWindows(run, offer, "resolved");
  if (autoAdvance && !run.ended && run.phase === "intermission" && run.players.length === 1 && run.players[0]) {
    // Solo run: picking an upgrade or challenge immediately starts the next wave.
    continueNextWave(run.players[0]);
  }
  return chosen;
}

function openModifierOfferForRun(run) {
  if (!run || run.ended || !isModifiersEnabled()) return null;
  const choices = rollModifierChoices(run);
  const offer = {
    id: ++choiceOfferSerial,
    wave: run.wavesCleared,
    choices,
    votes: new Map(),
    resolved: false,
    expiresAt: Date.now() + MODIFIER_TIMEOUT_MS,
    windowUsers: new Set(),
    ackedUsers: new Set(),
    ackTimer: null,
  };
  run.modifierOffer = offer;

  for (const p of run.players) {
    tell(p, "<col=00ffff>[Boss Rush — Pick an Upgrade or Challenge]</col> Use <col=ffff00>::bossrush pick 1|2|3</col> (auto-picks Option 1 in 25s):");
    choices.forEach((c, idx) => {
      tell(p, "  " + (idx + 1) + ") <col=ffff00>" + c.name + "</col> — " + c.desc);
    });
    if (isChoiceWindowEnabled() && sendChoiceWindow(run, offer, p, "open")) {
      offer.windowUsers.add(userKeyOf(p));
      continue;
    }
    sendModifierChatPrompt(p, choices, run);
  }

  clearModifierTimer(run);
  run.modifierTimer = setTimeout(() => {
    if (!run.ended && run.modifierOffer === offer && !offer.resolved) {
      resolveModifierOffer(run, { timedOut: true });
    }
  }, MODIFIER_TIMEOUT_MS);
  if (typeof run.modifierTimer.unref === "function") run.modifierTimer.unref();
  scheduleChoiceWindowAckCheck(run, offer);
  return offer;
}

function pickModifier(player, optionNumber) {
  const run = activeRunOf(player);
  if (!run || !run.modifierOffer || run.modifierOffer.resolved) {
    tell(player, "<col=ff7000>[Boss Rush]</col> There is no active upgrade choice right now.");
    return { ok: false, reason: "no-offer" };
  }
  const idx = Math.floor(Number(optionNumber)) - 1;
  if (idx < 0 || idx >= run.modifierOffer.choices.length) {
    tell(player, "<col=ff0000>[Boss Rush]</col> Pick 1, 2, or 3 (::bossrush pick 1|2|3).");
    return { ok: false, reason: "invalid-option" };
  }
  const key = userKeyOf(player);
  run.modifierOffer.votes.set(key, idx);
  const picked = run.modifierOffer.choices[idx];
  tell(player, "<col=00cc66>[Boss Rush]</col> Voted for " + picked.name + ".");

  const allVoted = run.players.every((p) => run.modifierOffer.votes.has(userKeyOf(p)));
  if (!allVoted) broadcastChoiceWindowUpdate(run);
  if (allVoted) {
    const resolved = resolveModifierOffer(run, { timedOut: false });
    return { ok: true, resolved };
  }
  return { ok: true, waiting: true };
}

function hasUpgrade(run, upgradeId) {
  return Boolean(run?.activeUpgrades?.some((u) => u.id === upgradeId));
}

function clearIntermissionTimer(run) {
  if (run?.intermissionTimer) {
    clearTimeout(run.intermissionTimer);
    run.intermissionTimer = null;
  }
}

function removeRunNpc(run) {
  cancelPendingSignatures(run);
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
  cancelPendingSignatures(run);
  if (run.modifierOffer) closeChoiceWindows(run, run.modifierOffer, "run-end");
  clearIntermissionTimer(run);
  clearModifierTimer(run);
  removeRunNpc(run);
  if (run.area) {
    const area = run.area;
    run.area = null;
    try { area.destroy?.(); } catch { /* mock */ }
  }
}

function unregisterPlayerFromRun(run, player) {
  if (!run || !player) return;
  const key = userKeyOf(player);
  activeRunsByPlayer.delete(player);
  if (key && activeRunsByUser.get(key) === run) activeRunsByUser.delete(key);
  run.players = run.players.filter((p) => p !== player && userKeyOf(p) !== key);
  run.readyUsers.delete(key);
  run.downedUsers?.delete(key);
  closeChoiceWindowForPlayer(run, player, "left");
  if (run.players.length > 0) broadcastChoiceWindowUpdate(run);
  if (run.area) {
    try { run.area.remove?.(player); } catch { /* mock */ }
  }
  if (run.leader === player) {
    run.leader = run.players[0] ?? null;
  }
  if (run.players.length === 0) {
    run.ended = true;
    destroyRunInstance(run);
  } else if (run.bossNpc && run.phase === "fighting") {
    // Retarget surviving partner immediately so duo -> solo transition never stalls!
    try { run.bossNpc.getCombat?.()?.attack?.(run.players[0]); } catch { /* mock */ }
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

// ---- Starting & Running Waves (Solo & Duo) -------------------------------------------------------

function canPlayerEnterArena(player) {
  if (!isEnabled()) return { ok: false, reason: "Boss Rush is currently disabled." };
  if (!isPlayer(player)) return { ok: false, reason: "Only players can enter Boss Rush." };
  if (activeRunOf(player)) return { ok: false, reason: usernameOf(player) + " is already in a Boss Rush run!" };
  if (valEntityIsDying(player) || (player.getHitpoints?.() ?? 1) <= 0) {
    return { ok: false, reason: usernameOf(player) + " cannot enter Boss Rush while dying." };
  }
  if (player.getCombat?.()?.inCombat?.()) {
    return { ok: false, reason: usernameOf(player) + " must finish combat before entering Boss Rush." };
  }
  if ((player.getWildernessLevel?.() ?? 0) > 0) {
    return { ok: false, reason: usernameOf(player) + " cannot enter Boss Rush from the Wilderness." };
  }
  if (player.getPrivateArea?.()) {
    return { ok: false, reason: usernameOf(player) + " must leave their current instance first." };
  }
  return { ok: true };
}

function spawnArenaRope(run) {
  const ropeTile = run.area?.ropeTile?.() ?? locationOf(ARENA_TEMPLATE.ropeLocalX, ARENA_TEMPLATE.ropeLocalY, 0);
  try {
    if (hooks.spawnObject) {
      hooks.spawnObject({ id: ARENA_ESCAPE_ROPE_ID, location: ropeTile, type: 10, face: 0, area: run.area });
      return true;
    }
    const c = getCore();
    if (c?.GameObject && c?.ObjectManager) {
      c.ObjectManager.register(new c.GameObject(ARENA_ESCAPE_ROPE_ID, ropeTile, 10, 0, run.area), true);
      return true;
    }
  } catch (error) {
    console.error("[ValBossRush] failed to spawn arena escape rope:", error?.message ?? error);
  }
  return false;
}

function spawnWaveBoss(run, wave) {
  const partySize = run.players.length;
  const baseBossInfo = bossForWave(wave, partySize, Boolean(run.hardMode));
  const activeChallenge = run.pendingChallenge ?? null;
  run.pendingChallenge = null;
  run.activeChallenge = activeChallenge;
  const bossInfo = activeChallenge
    ? {
        ...baseBossInfo,
        scaledHp: Math.max(1, Math.round(baseBossInfo.scaledHp * (activeChallenge.hpMult ?? 1))),
        scaledMaxHit: Math.max(1, Math.round(baseBossInfo.scaledMaxHit * (activeChallenge.dmgMult ?? 1))),
        displayName: baseBossInfo.displayName + " [CHALLENGE]",
      }
    : baseBossInfo;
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
    isDuo: partySize >= 2,
    scaledHp: bossInfo.scaledHp,
    scaledMaxHit: bossInfo.scaledMaxHit,
    hpMultiplier: bossInfo.hpMultiplier,
    damageMultiplier: bossInfo.damageMultiplier,
  };

  try { npc.setMaxHitpoints?.(bossInfo.scaledHp); } catch { /* mock */ }
  try { npc.setHitpoints?.(bossInfo.scaledHp); } catch { /* mock */ }
  try { npc.setFlag?.(NO_RETREAT_FLAG); } catch { /* mock */ }
  try { run.area?.add?.(npc); } catch { /* mock */ }
  if (run.players[0]) {
    try { npc.getCombat?.()?.attack?.(run.players[0]); } catch { /* mock */ }
  }

  run.phase = "fighting";
  run.currentWave = wave;
  run.currentBoss = bossInfo;
  run.bossNpc = npc;
  run.readyUsers.clear();
  if (run.downedUsers) {
    for (const entry of run.downedUsers.values()) clearDownedFlags(entry?.player);
    run.downedUsers.clear();
  }
  run.reviveUsedThisWave = false;
  run.waveStartedAt = nowFn();

  if (hasUpgrade(run, "swift_spec")) {
    for (const p of run.players) {
      try {
        const cur = Number(p.getSpecialPercentage?.() ?? 0);
        p.setSpecialPercentage?.(Math.min(100, cur + 25));
      } catch { /* mock */ }
    }
  }
  const modeTag = partySize >= 2 ? " [" + partySize + "P " + bossInfo.partyHpMultiplier + "x HP]" : "";
  for (const p of run.players) {
    tell(
      p,
      "<col=ff7000>[Boss Rush" + modeTag + "]</col> Wave " + wave + ": <col=ff0000>" + bossInfo.displayName + "</col> " +
      "(HP: " + formatNumber(bossInfo.scaledHp) + " [" + bossInfo.hpMultiplier.toFixed(2) + "x], Max Hit: " + bossInfo.scaledMaxHit + "). Fight!"
    );
  }
  return npc;
}

function startRun(player, options = {}) {
  const hardMode = Boolean(options?.hardMode);
  const party = partyOf(player);
  let participants = [player];

  if (party && party.members.length > 1) {
    if (party.leaderKey !== userKeyOf(player)) {
      tell(player, "<col=ff0000>[Boss Rush Duo]</col> Only the party leader can start the Duo run! (Or use ::bossrush leaveparty to go solo.)");
      return { ok: false, reason: "not-party-leader" };
    }
    for (const m of party.members) {
      if (!isInHub(m)) {
        tell(player, "<col=ff0000>[Boss Rush Duo]</col> Both players must be in the Boss Rush Hub to start a Duo!");
        return { ok: false, reason: "partner-not-in-hub" };
      }
    }
    participants = [...party.members];
  }

  for (const p of participants) {
    const check = canPlayerEnterArena(p);
    if (!check.ok) {
      tell(player, "<col=ff0000>[Boss Rush]</col> " + check.reason);
      return { ok: false, reason: check.reason };
    }
  }

  const startedAsDuo = participants.length >= 2;
  const partnerNamesByUser = new Map();
  if (startedAsDuo) {
    for (const p of participants) {
      const others = participants.filter((o) => o !== p).map((o) => usernameOf(o));
      partnerNamesByUser.set(userKeyOf(p), others.join(", "));
    }
    // Disband lobby party now that they're entering the arena together
    for (const m of participants) partiesByUser.delete(userKeyOf(m));
  }

  const run = {
    id: ++runSerial,
    leader: participants[0],
    players: [...participants],
    startedPartySize: participants.length,
    startedAsDuo,
    hardMode,
    partnerNamesByUser,
    area: null,
    phase: "starting",
    currentWave: 0,
    wavesCleared: 0,
    duoWavesCleared: 0,
    duoElapsedMs: 0,
    currentBoss: null,
    bossNpc: null,
    potsByUser: new Map(),
    readyUsers: new Set(),
    elapsedCombatMs: 0,
    waveStartedAt: 0,
    intermissionTimer: null,
    modifierTimer: null,
    modifierOffer: null,
    activeUpgrades: [],
    pendingChallenge: null,
    activeChallenge: null,
    downedUsers: new Map(),
    reviveUsedThisWave: false,
    allowInternalMove: false,
    ended: false,
  };

  for (const p of participants) {
    run.potsByUser.set(userKeyOf(p), { gp: 0, boxes: {} });
  }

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

  registerDefinitions();
  spawnArenaRope(run);

  participants.forEach((p, idx) => {
    activeRunsByPlayer.set(p, run);
    activeRunsByUser.set(userKeyOf(p), run);
    setHubInviteOption(p, false);
    const offset = ARENA_TEMPLATE.playerSpawnOffsets[idx % ARENA_TEMPLATE.playerSpawnOffsets.length];
    const spawnTile = run.area?.playerSpawnTile?.(idx) ?? locationOf(offset.x, offset.y, 0);
    try { run.area?.add?.(p); } catch { /* mock */ }
    movePlayerSafely(p, spawnTile, run);
    tell(
      p,
      "<col=ff7000>[Boss Rush]</col> Welcome to " + (startedAsDuo ? "Duo " : "Solo ") + "Boss Rush! " +
      "No banking or teleports. Deaths are SAFE (keep 100% gear & " + Math.round(DEATH_KEEP_RATIO * 100) + "% pot). " +
      "The Escape rope is just north-east of spawn: left-click Cash-out between waves for 100%, or right-click Leave to forfeit mid-wave!"
    );
  });

  const npc = spawnWaveBoss(run, 1);
  if (!npc) {
    destroyRunInstance(run);
    for (const p of [...participants]) {
      unregisterPlayerFromRun(run, p);
      movePlayerSafely(p, locationOf(HUB_SPAWN.x, HUB_SPAWN.y, HUB_SPAWN.z), null);
      setHubInviteOption(p, true);
      tell(p, "<col=ff0000>[Boss Rush]</col> Failed to spawn Wave 1 boss. Returned to the Boss Rush Hub.");
    }
    return { ok: false, reason: "spawn-failed" };
  }

  return { ok: true, run };
}

function recordProgressAndCheckRecord(player, state, run, keptGp) {
  // Bots keep their Boss Rush rewards but never set personal bests or server records (Val).
  if (player?.isPlayerBot?.()) return { newPersonalBest: false, isNewServerRecord: false };
  const wavesCleared = run.wavesCleared;
  const elapsedMs = run.elapsedCombatMs;
  const isDuoRun = run.startedAsDuo;
  const partnerName = run.partnerNamesByUser.get(userKeyOf(player)) ?? "";

  let newPersonalBest = false;
  let isNewServerRecord = false;

  const hardSeparate = Boolean(run.hardMode) && isHardHiscoresEnabled();

  if (hardSeparate && isDuoRun) {
    const duoWaves = run.duoWavesCleared > 0 ? run.duoWavesCleared : wavesCleared;
    const duoTime = run.duoElapsedMs > 0 ? run.duoElapsedMs : elapsedMs;
    const prevTop = getLeaderboardEntries({ limit: 1, type: "hard-duo" })[0] ?? null;
    if (
      duoWaves > state.hardDuoBestWave ||
      (duoWaves > 0 && duoWaves === state.hardDuoBestWave && (state.hardDuoBestWaveTimeMs === 0 || duoTime < state.hardDuoBestWaveTimeMs))
    ) {
      state.hardDuoBestWave = duoWaves;
      state.hardDuoBestWaveTimeMs = Math.max(1, Math.floor(duoTime));
      state.hardDuoBestPartner = partnerName;
      newPersonalBest = true;
    }
    state.hardDuoTotalRuns += 1;
    state.hardDuoWavesCleared += duoWaves;
    if (keptGp > state.hardDuoBestCashoutGp) state.hardDuoBestCashoutGp = keptGp;
    state.totalCashedOutGp += keptGp;
    state.lastRunAt = nowFn();

    isNewServerRecord = duoWaves > 0 && (
      !prevTop ||
      duoWaves > prevTop.bestWave ||
      (duoWaves === prevTop.bestWave && duoTime < prevTop.bestWaveTimeMs && prevTop.name.toLowerCase() !== userKeyOf(player))
    );
  } else if (hardSeparate) {
    const prevTop = getLeaderboardEntries({ limit: 1, type: "hard" })[0] ?? null;
    if (
      wavesCleared > state.hardBestWave ||
      (wavesCleared > 0 && wavesCleared === state.hardBestWave && (state.hardBestWaveTimeMs === 0 || elapsedMs < state.hardBestWaveTimeMs))
    ) {
      state.hardBestWave = wavesCleared;
      state.hardBestWaveTimeMs = Math.max(1, Math.floor(elapsedMs));
      newPersonalBest = true;
    }
    state.hardTotalRuns += 1;
    state.hardWavesCleared += wavesCleared;
    if (keptGp > state.hardBestCashoutGp) state.hardBestCashoutGp = keptGp;
    state.totalCashedOutGp += keptGp;
    state.lastRunAt = nowFn();

    isNewServerRecord = wavesCleared > 0 && (
      !prevTop ||
      wavesCleared > prevTop.bestWave ||
      (wavesCleared === prevTop.bestWave && elapsedMs < prevTop.bestWaveTimeMs && prevTop.name.toLowerCase() !== userKeyOf(player))
    );
  } else if (isDuoRun) {
    const duoWaves = run.duoWavesCleared > 0 ? run.duoWavesCleared : wavesCleared;
    const duoTime = run.duoElapsedMs > 0 ? run.duoElapsedMs : elapsedMs;
    const prevTop = getLeaderboardEntries({ limit: 1, type: "duo" })[0] ?? null;
    if (
      duoWaves > state.duoBestWave ||
      (duoWaves > 0 && duoWaves === state.duoBestWave && (state.duoBestWaveTimeMs === 0 || duoTime < state.duoBestWaveTimeMs))
    ) {
      state.duoBestWave = duoWaves;
      state.duoBestWaveTimeMs = Math.max(1, Math.floor(duoTime));
      state.duoBestPartner = partnerName;
      newPersonalBest = true;
    }
    state.duoTotalRuns += 1;
    state.duoWavesCleared += duoWaves;
    if (keptGp > state.duoBestCashoutGp) state.duoBestCashoutGp = keptGp;
    state.totalCashedOutGp += keptGp;
    state.lastRunAt = nowFn();

    isNewServerRecord = duoWaves > 0 && (
      !prevTop ||
      duoWaves > prevTop.bestWave ||
      (duoWaves === prevTop.bestWave && duoTime < prevTop.bestWaveTimeMs && prevTop.name.toLowerCase() !== userKeyOf(player))
    );
  } else {
    const prevTop = getLeaderboardEntries({ limit: 1, type: "solo" })[0] ?? null;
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
    if (keptGp > state.bestCashoutGp) state.bestCashoutGp = keptGp;
    state.totalCashedOutGp += keptGp;
    state.lastRunAt = nowFn();

    isNewServerRecord = wavesCleared > 0 && (
      !prevTop ||
      wavesCleared > prevTop.bestWave ||
      (wavesCleared === prevTop.bestWave && elapsedMs < prevTop.bestWaveTimeMs && prevTop.name.toLowerCase() !== userKeyOf(player))
    );
  }

  return { newPersonalBest, isNewServerRecord };
}

function sendIntermissionSummary(run, player) {
  const nextWave = run.wavesCleared + 1;
  const nextBoss = bossForWave(nextWave, run.players.length, Boolean(run.hardMode));
  const pot = potForPlayer(run, player);
  const potText = formatPotSummary(pot);
  const keepPct = Math.round(DEATH_KEEP_RATIO * 100);

  tell(
    player,
    "<col=006600>[Boss Rush]</col> Wave " + run.wavesCleared + " cleared! " +
    "Total time: " + formatDurationMs(run.elapsedCombatMs) + " | Your pot: <col=ffff00>" + potText + "</col>."
  );
  tell(
    player,
    "<col=ff7000>[Boss Rush]</col> Next up: Wave " + nextWave + " — " + nextBoss.displayName +
    " (HP: " + formatNumber(nextBoss.scaledHp) + (run.players.length >= 2 ? " [DUO]" : "") + "). " +
    "Cash out for 100%, or Continue (dying keeps " + keepPct + "% of pot, never loses gear)."
  );
  tell(player, "Commands: ::bossrush next | ::bossrush cashout | click Escape rope");
  return { nextWave, nextBoss, potText };
}

function openIntermissionPromptForPlayer(run, player, { sendChatSummary = true } = {}) {
  const nextWave = run.wavesCleared + 1;
  const nextBoss = bossForWave(nextWave, run.players.length, Boolean(run.hardMode));
  const pot = potForPlayer(run, player);
  const potText = formatPotSummary(pot);
  if (sendChatSummary) sendIntermissionSummary(run, player);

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

// ---- Empowered Vesta's longsword drop (Val:empoweredVesta) ---------------------------------------
// Hard Mode Boss Rush only: when the Araxxor wave (wave 6, and its repeats on waves 16, 26, ...) is
// cleared, each human player still in the run rolls 1% once per run. Not boosted by any drop multiplier.
const EMPOWERED_VESTA_DROP_CHANCE = 0.01;
const EMPOWERED_VESTA_WAVE_INDEX = 6;

function empoweredVestaPlugin() {
  try { return require("../items/ValEmpoweredVesta.plugin"); } catch { return null; }
}

function isEmpoweredVestaEnabled() {
  const plugin = empoweredVestaPlugin();
  return Boolean(plugin && plugin.isEnabled());
}

function isHardAraxxorWave(wave, hardMode) {
  if (!hardMode) return false;
  const boss = bossForWave(wave, 1, true);
  return boss.short === "Araxxor" && ((wave - 1) % HARD_WAVE_ROSTER.length) + 1 === EMPOWERED_VESTA_WAVE_INDEX;
}

function deliverEmpoweredVesta(player, id) {
  const res = deliverItem(player, id, 1);
  if (res.remaining <= 0) return res.via.join("+") || "inventory";
  // Inventory and bank are full (or an ultimate ironman with a full inventory): drop it at their feet.
  try {
    const c = getCore();
    if (c?.ItemOnGroundManager && c?.Item) {
      c.ItemOnGroundManager.registers(player, new c.Item(id, 1));
      return "ground";
    }
  } catch { /* fall through */ }
  return "failed";
}

function rollEmpoweredVestaDrop(run, wave) {
  if (!run || !isHardAraxxorWave(wave, Boolean(run.hardMode))) return [];
  if (!isEmpoweredVestaEnabled()) return [];
  const plugin = empoweredVestaPlugin();
  const id = plugin.EMPOWERED_VESTA_ID;
  if (!run.empoweredVestaRolled) run.empoweredVestaRolled = new Set();
  const results = [];
  for (const p of run.players) {
    if (!p || p.isPlayerBot?.()) continue;
    const key = userKeyOf(p);
    if (run.empoweredVestaRolled.has(key)) continue;
    run.empoweredVestaRolled.add(key);
    const won = rngFn() < EMPOWERED_VESTA_DROP_CHANCE;
    if (!won) {
      results.push({ player: key, won: false });
      continue;
    }
    const where = deliverEmpoweredVesta(p, id);
    if (where === "failed") {
      tell(p, "<col=ff0000>[Boss Rush]</col> Your " + plugin.ITEM_NAME + " could not be delivered. Please contact an admin.");
    } else {
      tell(p, "<col=ff7000>[Boss Rush]</col> <col=ff0000>You received " + plugin.ITEM_NAME + "!</col>" +
        (where === "bank" ? " It was sent to your bank." : where === "ground" ? " It fell at your feet." : ""));
      broadcast("<col=ff7000>[Boss Rush]</col> <col=ffff00>" + usernameOf(p) + "</col> received <col=ff0000>" +
        plugin.ITEM_NAME + "</col> after defeating Araxxor in Hard Mode Boss Rush!");
    }
    results.push({ player: key, won: true, where });
  }
  return results;
}

function onBossKilled(run, killedNpc) {
  if (!run || run.ended || run.phase !== "fighting") return false;
  if (run.bossNpc && killedNpc && run.bossNpc !== killedNpc) return false;

  const wave = run.currentWave;
  const waveElapsed = Math.max(1, nowFn() - run.waveStartedAt);
  run.elapsedCombatMs += waveElapsed;
  run.wavesCleared = wave;
  const activeDuo = run.players.length >= 2;
  if (activeDuo) {
    run.duoWavesCleared = wave;
    run.duoElapsedMs = run.elapsedCombatMs;
  }
  cancelPendingSignatures(run);
  run.bossNpc = null;
  run.phase = "intermission";
  run.readyUsers.clear();
  if (run.downedUsers && run.downedUsers.size > 0) {
    for (const entry of [...run.downedUsers.values()]) {
      reviveDownedBossRushPlayer(run, entry.player, 0.5);
    }
    run.downedUsers.clear();
  }

  // Add wave rewards to EACH surviving human participant's own pot (bots excluded)
  const reward = rewardForWave(wave, run.players.length, Boolean(run.hardMode));
  const clearedChallenge = run.activeChallenge;
  run.activeChallenge = null;
  for (const p of run.players) {
    if (!p?.isPlayerBot?.()) {
      const pot = potForPlayer(run, p);
      pot.gp += reward.gp;
      for (const b of reward.boxes) {
        const key = String(b.id);
        pot.boxes[key] = (pot.boxes[key] || 0) + b.amount;
      }
      if (clearedChallenge?.tokenReward > 0) {
        const tk = String(BOSS_TOKEN_ID);
        pot.boxes[tk] = (pot.boxes[tk] || 0) + clearedChallenge.tokenReward;
        tell(p, "<col=00ffff>[Boss Rush Challenge]</col> Cleared " + clearedChallenge.name + "! Added +" + clearedChallenge.tokenReward + " Boss Tokens to your pot.");
      }
    }
    try { p.getCombat?.()?.reset?.(); } catch { /* mock */ }
    applyOptionalIntermissionRestore(p);
  }

  api?.emitCustomEvent?.("boss-rush:wave-cleared", {
    players: [...run.players],
    runId: run.id,
    wave,
    hardMode: Boolean(run.hardMode),
  });

  rollEmpoweredVestaDrop(run, wave);

  // Milestone broadcasts (Wave 5, 10, 15, ...)
  if (wave % BROADCAST_WAVE_INTERVAL === 0) {
    const names = run.players.map((p) => usernameOf(p)).join(" & ");
    broadcast(
      "<col=ff7000>[Boss Rush]</col> <col=ffff00>" + names + "</col> cleared Wave " +
      wave + " (" + bossForWave(wave, 1, Boolean(run.hardMode)).short + ")" + (run.hardMode ? (activeDuo ? " in Hard Duo Boss Rush" : " in Hard Boss Rush") : (activeDuo ? " in Duo Boss Rush" : " in Boss Rush")) +
      "! (" + formatDurationMs(run.elapsedCombatMs) + ")"
    );
  }

  clearIntermissionTimer(run);
  run.intermissionTimer = setTimeout(() => {
    if (!run.ended && run.phase === "intermission") {
      for (const p of [...run.players]) {
        if (!run.readyUsers.has(userKeyOf(p))) {
          tell(p, "<col=ff7000>[Boss Rush]</col> Intermission timed out — cashing you out safely to the Hub for 100%!");
          exitPlayerFromRun(p, "cashout");
        }
      }
    }
  }, INTERMISSION_TIMEOUT_MS);
  if (typeof run.intermissionTimer.unref === "function") run.intermissionTimer.unref();

  for (const p of run.players) {
    openIntermissionPromptForPlayer(run, p);
  }
  if (isModifiersEnabled() && wave % MODIFIER_WAVE_INTERVAL === 0) {
    openModifierOfferForRun(run);
  }
  return true;
}

function tryAdvanceIntermission(run) {
  if (!run || run.ended || run.phase !== "intermission") return null;
  if (run.players.length === 0) return null;
  const allReady = run.players.every((p) => run.readyUsers.has(userKeyOf(p)));
  if (!allReady) return { waiting: true };

  clearIntermissionTimer(run);
  if (run.modifierOffer && !run.modifierOffer.resolved) {
    resolveModifierOffer(run, { timedOut: false, autoAdvance: false });
  }
  const nextWave = run.wavesCleared + 1;
  const npc = spawnWaveBoss(run, nextWave);
  if (!npc) {
    for (const p of [...run.players]) {
      tell(p, "<col=ff0000>[Boss Rush]</col> Could not spawn Wave " + nextWave + ". Cashing you out safely to the Hub!");
      exitPlayerFromRun(p, "cashout");
    }
    return { ok: false, reason: "spawn-failed" };
  }
  return { ok: true, wave: nextWave };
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
  const key = userKeyOf(player);
  run.readyUsers.add(key);

  const res = tryAdvanceIntermission(run);
  if (res?.waiting) {
    tell(player, "<col=ff7000>[Boss Rush Duo]</col> Marked ready for Wave " + (run.wavesCleared + 1) + "! Waiting for your partner to Continue or Cash out.");
    for (const p of run.players) {
      if (p !== player) {
        tell(p, "<col=ff7000>[Boss Rush Duo]</col> " + usernameOf(player) + " is ready to continue to Wave " + (run.wavesCleared + 1) + "!");
      }
    }
    return { ok: true, waiting: true };
  }
  return res ?? { ok: false };
}

function clearDownedFlags(player) {
  if (!player) return;
  try { player.setUntargetable?.(false); } catch { /* mock */ }
  try { player.setNpcTransformationId?.(-1); } catch { /* mock */ }
  try { player.getMovementQueue?.()?.setBlockMovement?.(false); } catch { /* mock */ }
}

function exitPlayerFromRun(player, mode) {
  const run = activeRunOf(player);
  if (!run) return { ok: false, reason: "not-in-run" };
  const exitingKey = userKeyOf(player);
  if (run.downedUsers?.has(exitingKey)) {
    run.downedUsers.delete(exitingKey);
    clearDownedFlags(player);
  }

  const keepRatio = mode === "cashout"
    ? 1.0
    : mode === "death"
      ? DEATH_KEEP_RATIO
      : FORFEIT_KEEP_RATIO;
  const playerPot = potForPlayer(run, player);
  const keptPot = scalePot(playerPot, keepRatio);
  const wavesCleared = run.wavesCleared;
  const elapsedMs = run.elapsedCombatMs;

  // Notify surviving duo partner if any
  const survivingPartners = run.players.filter((p) => p !== player && userKeyOf(p) !== userKeyOf(player));

  unregisterPlayerFromRun(run, player);

  const state = getState(player);
  const { newPersonalBest, isNewServerRecord } = recordProgressAndCheckRecord(player, state, run, keptPot.gp);

  const isOffline = mode === "logout" || mode === "disconnect";
  const payout = potIsEmpty(keptPot)
    ? { delivered: { gp: 0, boxes: {} }, overflow: { gp: 0, boxes: {} }, hasOverflow: false }
    : payoutPot(player, state, keptPot, { queueOnly: isOffline });

  saveState(player, state, "boss-rush-" + mode);

  // Return to the Boss Rush Hub!
  const hubDest = locationOf(HUB_SPAWN.x, HUB_SPAWN.y, HUB_SPAWN.z);
  if (isOffline) {
    try { player.setLocation?.(hubDest); } catch { /* mock */ }
    setHubInviteOption(player, false);
  } else {
    if (mode === "death") restorePlayerFull(player);
    else try { player.getCombat?.()?.reset?.(); } catch { /* mock */ }
    movePlayerSafely(player, hubDest, null);
    setHubInviteOption(player, true);
  }

  for (const partner of survivingPartners) {
    const why = mode === "cashout" ? "cashed out to the Hub" : mode === "death" ? "was defeated (safe death)" : "left the arena";
    const contText = survivingPartners.length === 1 ? "You are continuing solo!" : "Continuing with " + survivingPartners.length + " players!";
    tell(partner, "<col=ff7000>[Boss Rush Party]</col> " + usernameOf(player) + " " + why + ". " + contText);
  }

  // Prevent stranding any downed teammates if the last living player logged out, forfeited, or cashed out
  if (!run.ended && run.downedUsers && run.downedUsers.size > 0) {
    const stillLiving = run.players.filter((p) => p && !run.downedUsers.has(userKeyOf(p)) && !valEntityIsDying(p));
    if (stillLiving.length === 0) {
      const stranded = [...run.downedUsers.values()].map((e) => e.player).filter(Boolean);
      run.downedUsers.clear();
      for (const dp of stranded) {
        clearDownedFlags(dp);
        exitPlayerFromRun(dp, "death");
      }
    }
  }

  // If the remaining partner was already marked ready during intermission, advance now!
  if (!run.ended && run.phase === "intermission") {
    tryAdvanceIntermission(run);
  }

  if (!isOffline) {
    const label = mode === "cashout"
      ? "Cashed out (100%) to the Boss Rush Hub"
      : mode === "death"
        ? "Safe death — gear kept! Kept " + Math.round(keepRatio * 100) + "% of pot"
        : "Forfeited to the Hub — kept " + Math.round(keepRatio * 100) + "% of pot";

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
      tell(player, "<col=00ffff>[Boss Rush]</col> New " + (run.hardMode && isHardHiscoresEnabled() ? "Hard Mode " : "") + (run.startedAsDuo ? "Duo" : "Solo") + " personal best: Wave " + wavesCleared + " (" + formatDurationMs(elapsedMs) + ")!");
    }
  }

  if (isNewServerRecord && wavesCleared >= 1) {
    broadcast(
      "<col=ff7000>[Boss Rush]</col> <col=ffff00>" + usernameOf(player) + "</col> set a new #1 " +
      (run.hardMode && isHardHiscoresEnabled() ? "Hard Mode " : "") + (run.startedAsDuo ? "Duo " : "Solo ") + "Boss Rush server record: Wave " + wavesCleared +
      " in " + formatDurationMs(elapsedMs) + "!"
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
    tell(player, "<col=ff0000>[Boss Rush]</col> You can only cash out for 100% during intermission! Right-click the Escape rope and choose Leave, or use ::bossrush leave, to forfeit for " + Math.round(FORFEIT_KEEP_RATIO * 100) + "%.");
    return { ok: false, reason: "not-intermission" };
  }
  return exitPlayerFromRun(player, "cashout");
}

function leaveRun(player) {
  const run = activeRunOf(player);
  if (!run) {
    tell(player, "<col=ff0000>[Boss Rush]</col> You are not in a Boss Rush run.");
    return { ok: false, reason: "not-in-run" };
  }
  if (run.phase === "intermission" && run.wavesCleared >= 1) {
    return exitPlayerFromRun(player, "cashout");
  }
  return exitPlayerFromRun(player, "forfeit");
}

/** Which rope option was used: "leave" for right-click option 2, otherwise "cashout" (left-click option 1). */
function ropeChoice(event) {
  const action = typeof event?.option === "string" ? event.option.trim().toLowerCase() : "";
  if (action === "leave") return "leave";
  if (action === "cash-out") return "cashout";
  const click = Number(event?.clickType ?? (typeof event?.option === "number" ? event.option : 1));
  return click === 2 ? "leave" : "cashout";
}

function handleEscapeRopeClick(player, choice = "leave") {
  const run = activeRunOf(player);
  if (!run) return false;

  if (choice === "cashout") {
    // Left-click "Cash-out": 100% between waves; never forfeits mid-wave.
    if (run.phase !== "intermission") {
      tell(player, "<col=ff0000>[Boss Rush]</col> You can only Cash-out for 100% between waves! Right-click the Escape rope and choose Leave to forfeit for " + Math.round(FORFEIT_KEEP_RATIO * 100) + "%.");
      return true;
    }
    exitPlayerFromRun(player, "cashout");
    return true;
  }

  if (run.phase === "intermission") {
    // Right-click "Leave" between waves: safe 100% cash-out to the Hub.
    exitPlayerFromRun(player, "cashout");
    return true;
  }
  return promptRopeForfeit(player);
}

function promptRopeForfeit(player) {
  const run = activeRunOf(player);
  if (!run) return false;
  const pot = potForPlayer(run, player);

  if (run.phase === "intermission") {
    const potText = formatPotSummary(pot);
    if (typeof api?.sendMultiChatboxPrompt === "function") {
      api.sendMultiChatboxPrompt(
        player,
        "Climb Escape Rope to Hub? (" + potText + ")",
        "Cash out 100% to Hub (" + potText + ")",
        () => exitPlayerFromRun(player, "cashout"),
        "Stay in arena",
        () => tell(player, "<col=ff7000>[Boss Rush]</col> Staying in the arena.")
      );
      return true;
    }
    exitPlayerFromRun(player, "cashout");
    return true;
  }

  // Active wave: confirm forfeit warning (50% pot kept, 100% gear kept)
  const kept = scalePot(pot, FORFEIT_KEEP_RATIO);
  const keptText = formatPotSummary(kept);
  const keepPct = Math.round(FORFEIT_KEEP_RATIO * 100);
  if (typeof api?.sendMultiChatboxPrompt === "function") {
    api.sendMultiChatboxPrompt(
      player,
      "Forfeit Boss Rush? Keep 100% gear & " + keepPct + "% pot (" + keptText + ")",
      "Yes, climb out to Hub (" + keepPct + "% pot)",
      () => exitPlayerFromRun(player, "forfeit"),
      "No, stay and fight",
      () => tell(player, "<col=ff7000>[Boss Rush]</col> Staying in the fight!")
    );
    return true;
  }
  exitPlayerFromRun(player, "forfeit");
  return true;
}


function isTeammateReviveActive() {
  try {
    const rev = require("./ValTeammateRevive.plugin");
    return Boolean(rev?.isEnabled?.());
  } catch {
    return false;
  }
}

function reviveDownedBossRushPlayer(run, player, hpRatio = 0.5) {
  if (!run || !player) return false;
  const key = userKeyOf(player);
  if (!run.downedUsers?.has(key)) return false;
  run.downedUsers.delete(key);
  try { player.setUntargetable?.(false); } catch { /* mock */ }
  try { player.setNpcTransformationId?.(-1); } catch { /* mock */ }
  try { player.getMovementQueue?.()?.setBlockMovement?.(false); } catch { /* mock */ }
  try {
    const Skill = getCore()?.Skill;
    const sm = player.getSkillManager?.();
    if (Skill?.HITPOINTS && sm) {
      const maxHp = Number(sm.getMaxLevel?.(Skill.HITPOINTS) ?? 99);
      const targetHp = Math.max(1, Math.round(maxHp * hpRatio));
      if (typeof player.setHitpoints === "function") player.setHitpoints(targetHp);
      sm.setCurrentLevel?.(Skill.HITPOINTS, targetHp, true);
    }
    if (Skill?.PRAYER && sm) {
      const maxPr = Number(sm.getMaxLevel?.(Skill.PRAYER) ?? 99);
      sm.setCurrentLevel?.(Skill.PRAYER, Math.max(1, Math.round(maxPr * hpRatio)), true);
    }
  } catch { /* mock */ }
  tell(player, "<col=00cc66>[Boss Rush Revive]</col> You have been revived at " + Math.round(hpRatio * 100) + "% HP!");
  return true;
}

function handleSafeDeath(player) {
  const run = activeRunOf(player);
  if (!run) return false;
  const key = userKeyOf(player);

  // In 2-4 player fights, first death per wave enters revivable downed state if a living teammate remains.
  if (
    isTeammateReviveActive() &&
    run.phase === "fighting" &&
    !run.reviveUsedThisWave &&
    !run.downedUsers.has(key) &&
    run.players.length >= 2
  ) {
    const livingTeammates = run.players.filter((p) => p !== player && !run.downedUsers.has(userKeyOf(p)) && !valEntityIsDying(p));
    if (livingTeammates.length >= 1) {
      run.downedUsers.set(key, { player, tile: player.getLocation?.(), downedAt: nowFn() });
      try { player.setUntargetable?.(true); } catch { /* mock */ }
      try { player.getCombat?.()?.reset?.(); } catch { /* mock */ }
      try { player.getMovementQueue?.()?.setBlockMovement?.(true); } catch { /* mock */ }
      try {
        const Skill = getCore()?.Skill;
        const sm = player.getSkillManager?.();
        if (Skill?.HITPOINTS && sm) sm.setCurrentLevel?.(Skill.HITPOINTS, 1, true);
      } catch { /* mock */ }
      tell(player, "<col=ff7000>[Boss Rush Revive]</col> You are down! A teammate can stand beside you and type <col=ffff00>::revive</col> (1 revive per wave).");
      for (const mate of livingTeammates) {
        tell(mate, "<col=00ffff>[Boss Rush Revive]</col> " + usernameOf(player) + " is down! Stand within 2 tiles and type <col=ffff00>::revive</col> (3s channel, 1 per wave).");
      }
      if (run.bossNpc) {
        try { run.bossNpc.getCombat?.()?.attack?.(livingTeammates[0]); } catch { /* mock */ }
      }
      return true;
    }
  }

  // If this death causes a team wipe while another teammate was downed, safely exit downed teammates too.
  const remainingLiving = run.players.filter((p) => p !== player && !run.downedUsers.has(userKeyOf(p)));
  if (remainingLiving.length === 0 && run.downedUsers.size > 0) {
    const downedPlayers = [...run.downedUsers.values()].map((e) => e.player).filter((p) => p !== player);
    run.downedUsers.clear();
    for (const dp of downedPlayers) {
      try { dp.setUntargetable?.(false); } catch { /* mock */ }
      try { dp.getMovementQueue?.()?.setBlockMovement?.(false); } catch { /* mock */ }
      exitPlayerFromRun(dp, "death");
    }
  }

  exitPlayerFromRun(player, "death");
  return true;
}

function handleDisconnectOrLogout(player, source = "logout") {
  leaveParty(player, { silent: false });
  setHubInviteOption(player, false);
  const run = activeRunOf(player);
  if (!run) return false;
  exitPlayerFromRun(player, source === "disconnect" ? "disconnect" : "logout");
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

// ---- Leaderboard (Solo & Duo, Online + Offline SQLite) -------------------------------------------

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

function rowFromState(name, st, type) {
  if (type === "hard") {
    if (st.hardBestWave <= 0) return null;
    return {
      name,
      bestWave: st.hardBestWave,
      bestWaveTimeMs: st.hardBestWaveTimeMs,
      totalRuns: st.hardTotalRuns,
      totalWavesCleared: st.hardWavesCleared,
      bestCashoutGp: st.hardBestCashoutGp,
      totalCashedOutGp: st.totalCashedOutGp,
    };
  }
  if (type === "hard-duo") {
    if (st.hardDuoBestWave <= 0) return null;
    return {
      name,
      bestWave: st.hardDuoBestWave,
      bestWaveTimeMs: st.hardDuoBestWaveTimeMs,
      partner: st.hardDuoBestPartner,
      totalRuns: st.hardDuoTotalRuns,
      totalWavesCleared: st.hardDuoWavesCleared,
      bestCashoutGp: st.hardDuoBestCashoutGp,
      totalCashedOutGp: st.totalCashedOutGp,
    };
  }
  if (type === "duo") {
    if (st.duoBestWave <= 0) return null;
    return {
      name,
      bestWave: st.duoBestWave,
      bestWaveTimeMs: st.duoBestWaveTimeMs,
      partner: st.duoBestPartner,
      totalRuns: st.duoTotalRuns,
      totalWavesCleared: st.duoWavesCleared,
      bestCashoutGp: st.duoBestCashoutGp,
      totalCashedOutGp: st.totalCashedOutGp,
    };
  }
  if (st.bestWave <= 0) return null;
  return {
    name,
    bestWave: st.bestWave,
    bestWaveTimeMs: st.bestWaveTimeMs,
    totalRuns: st.totalRuns,
    totalWavesCleared: st.totalWavesCleared,
    bestCashoutGp: st.bestCashoutGp,
    totalCashedOutGp: st.totalCashedOutGp,
  };
}

function readOfflineEntries(type = "solo") {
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
      if (save?.attributes?.["bots:pool"] !== undefined) continue; // saved bot accounts never rank
      const st = normalizeState(save?.attributes?.[ATTRIBUTE_KEY]);
      const entry = rowFromState(String(save.username ?? row.username), st, type);
      if (entry) out.push(entry);
    }
    return out;
  } catch {
    return [];
  } finally {
    try { db?.close?.(); } catch { /* ignore */ }
  }
}

function getLeaderboardEntries({ limit = 50, type = "solo" } = {}) {
  const mode = type === "duo" || type === "hard" || type === "hard-duo" ? type : "solo";
  const byKey = new Map();
  for (const e of readOfflineEntries(mode)) {
    byKey.set(e.name.toLowerCase(), e);
  }
  try {
    const players = getCore()?.World?.getPlayers?.() ?? [];
    for (const p of players) {
      if (!isPlayer(p) || p.isPlayerBot?.()) continue;
      const name = usernameOf(p);
      if (!name) continue;
      const entry = rowFromState(name, getState(p), mode);
      if (entry) byKey.set(name.toLowerCase(), entry);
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

function showLeaderboard(player, type = "all") {
  const soloEntries = getLeaderboardEntries({ limit: 25, type: "solo" });
  const duoEntries = getLeaderboardEntries({ limit: 25, type: "duo" });
  const lines = [
    "Ranked by Best Wave (tiebreaker: fastest clear time).",
    "",
  ];
  if (type !== "duo") {
    lines.push("--- SOLO BOSS RUSH ---");
    if (soloEntries.length === 0) {
      lines.push("No Solo records yet. Visit ::bossrush to set #1!");
    } else {
      for (const e of soloEntries) {
        lines.push("#" + e.rank + " " + e.name + " — Wave " + e.bestWave + " (" + formatDurationMs(e.bestWaveTimeMs) + ") | Best: " + formatGp(e.bestCashoutGp));
      }
    }
    lines.push("");
  }
  if (type !== "solo") {
    lines.push("--- DUO BOSS RUSH ---");
    if (duoEntries.length === 0) {
      lines.push("No Duo records yet. Right-click a player in the Hub to form a Duo!");
    } else {
      for (const e of duoEntries) {
        const partner = e.partner ? " w/ " + e.partner : "";
        lines.push("#" + e.rank + " " + e.name + partner + " — Wave " + e.bestWave + " (" + formatDurationMs(e.bestWaveTimeMs) + ") | Best: " + formatGp(e.bestCashoutGp));
      }
    }
  }
  openJournal(player, "Boss Rush Leaderboard", lines);
  return { solo: soloEntries, duo: duoEntries };
}

function showOverview(player) {
  const st = getState(player);
  const run = activeRunOf(player);
  const party = partyOf(player);
  tell(player, "<col=ff7000>=== Boss Rush (Solo & Duo Endurance) ===</col>");
  tell(
    player,
    "Solo Best: Wave " + st.bestWave + (st.bestWaveTimeMs > 0 ? " (" + formatDurationMs(st.bestWaveTimeMs) + ")" : "") +
    " | Duo Best: Wave " + st.duoBestWave + (st.duoBestPartner ? " w/ " + st.duoBestPartner : "") +
    " | Total Cashed: " + formatGp(st.totalCashedOutGp)
  );
  if (party) {
    tell(player, "<col=00ffff>Hub Duo Party:</col> " + party.members.map((m) => usernameOf(m)).join(" & "));
  }
  if (!potIsEmpty(st.pendingClaim)) {
    tell(player, "<col=ffff00>Pending Claim:</col> " + formatPotSummary(st.pendingClaim) + " (use ::bossrush claim)");
  }
  if (run) {
    const pot = potForPlayer(run, player);
    tell(player, "<col=00ffff>Active Run:</col> Phase=" + run.phase + " | Waves=" + run.wavesCleared + " | Your Pot=" + formatPotSummary(pot));
  }
  tell(player, "Commands: ::bossrush [hub|start|next|cashout|leave|claim|top|invite <name>|accept|decline|leaveparty]");
}

// ---- Command Handler -----------------------------------------------------------------------------

function handleCommand(event) {
  const { player, parts } = event ?? {};
  if (event && typeof event === "object") event.handled = true;
  if (!isEnabled()) {
    tell(player, "Boss Rush is currently disabled on this world.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").trim().toLowerCase();
  if (!sub || sub === "hub") {
    if (isInBossRush(player)) {
      showOverview(player);
    } else if (isInHub(player)) {
      showOverview(player);
    } else {
      teleportToHub(player);
    }
    return true;
  }
  if (sub === "status" || sub === "help") {
    showOverview(player);
    return true;
  }
  if (sub === "start" || sub === "enter" || sub === "play") {
    startRun(player, { hardMode: false });
    return true;
  }
  if (sub === "hard" || sub === "hardmode" || sub === "hm") {
    startRun(player, { hardMode: true });
    return true;
  }
  if (sub === "next" || sub === "continue") {
    continueNextWave(player);
    return true;
  }
  if (sub === "pick" || sub === "upgrade" || sub === "mod") {
    pickModifier(player, parts?.[2]);
    return true;
  }
  if (sub === "cashout" || sub === "cash-out" || sub === "cash_out" || sub === "cash") {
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
    const modeArg = String(parts?.[2] ?? "all").trim().toLowerCase();
    showLeaderboard(player, modeArg === "duo" ? "duo" : modeArg === "solo" ? "solo" : "all");
    return true;
  }
  if (sub === "invite" || sub === "duo") {
    const targetName = parts.slice(2).join(" ").trim();
    if (!targetName) {
      tell(player, "Usage: ::bossrush invite <player name> (or right-click them in the Hub).");
      return true;
    }
    const target = onlinePlayerByName(targetName);
    if (!target) {
      tell(player, "<col=ff0000>[Boss Rush Duo]</col> Player \"" + targetName + "\" is not online.");
      return true;
    }
    inviteToParty(player, target);
    return true;
  }
  if (sub === "accept") {
    acceptInvite(player);
    return true;
  }
  if (sub === "decline") {
    declineInvite(player);
    return true;
  }
  if (sub === "leaveparty" || sub === "party") {
    if (!leaveParty(player)) {
      tell(player, "<col=ff7000>[Boss Rush Duo]</col> You are not in a Boss Rush party.");
    }
    return true;
  }
  tell(player, "Unknown subcommand \"" + sub + "\". Try ::bossrush hub | start | next | cashout | leave | claim | top | invite <name>");
  return true;
}

// ---- Anti-Exploit & Event Hooks ------------------------------------------------------------------

function guardTeleport(event) {
  const run = activeRunOf(event?.player);
  if (!run || run.allowInternalMove) return;
  event.allow = false;
  tell(event.player, "<col=ff0000>[Boss Rush]</col> Teleports are disabled inside the Boss Rush arena. Use the Escape rope or ::bossrush cashout / ::bossrush leave.");
}

function guardBank(event) {
  // Banking is ALLOWED in the Boss Rush Hub, strictly BLOCKED inside the arena!
  if (!isInBossRush(event?.player)) return;
  event.allow = false;
  if (!event.quiet) tell(event.player, "<col=ff0000>[Boss Rush]</col> Banking is disabled inside the Boss Rush arena.");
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
  tell(event.player, "<col=ff0000>[Boss Rush]</col> ::" + cmd + " is disabled inside the Boss Rush arena. Use the Escape rope or ::bossrush cashout / ::bossrush leave.");
}

function guardIntermissionHit(event) {
  const run = activeRunOf(event?.player);
  if (!run) return;
  if (run.phase === "intermission") {
    try { event.hit?.setTotalDamage?.(0); } catch { /* mock */ }
    return;
  }
  if (run.phase === "fighting" && run.bossNpc && (!event?.target || event.target === run.bossNpc)) {
    const dmg = Number(event.hit?.getTotalDamage?.() ?? 0);
    if (dmg > 0) {
      if (hasUpgrade(run, "executioner")) {
        const curHp = Number(run.bossNpc.getHitpoints?.() ?? 0);
        const maxHp = Number(run.bossNpc.getMaxHitpoints?.() ?? run.bossNpc.__valBossRush?.scaledHp ?? 0);
        if (maxHp > 0 && curHp / maxHp < 0.35) {
          try { event.hit.setTotalDamage(Math.max(dmg + 1, Math.round(dmg * 1.12))); } catch { /* mock */ }
        }
      }
      if (hasUpgrade(run, "vampiric_strikes")) {
        const pk = userKeyOf(event.player);
        run.vampCounts = run.vampCounts || new Map();
        const next = (run.vampCounts.get(pk) || 0) + 1;
        run.vampCounts.set(pk, next);
        if (next % 4 === 0) {
          try {
            const Skill = getCore()?.Skill;
            const sm = event.player.getSkillManager?.();
            if (Skill?.HITPOINTS && sm) {
              const max = Number(sm.getMaxLevel?.(Skill.HITPOINTS) ?? 99);
              const cur = Number(sm.getCurrentLevel?.(Skill.HITPOINTS) ?? 0);
              sm.setCurrentLevel?.(Skill.HITPOINTS, Math.min(max, cur + 3), true);
            }
          } catch { /* mock */ }
        }
      }
    }
  }
}

function guardIntermissionAttack(event) {
  const runA = activeRunOf(event?.attacker);
  const runT = activeRunOf(event?.target);
  if ((runA && runA.phase === "intermission") || (runT && runT.phase === "intermission")) {
    event.allow = false;
    return;
  }
  if (runA && runA.downedUsers?.has(userKeyOf(event?.attacker))) {
    event.allow = false;
  }
}

function handleHubRightClickOption(event) {
  if (!isEnabled()) return;
  if (event?.option !== INVITE_OPTION_SLOT) return;
  if (!isInHub(event?.player)) return;
  event.handled = true;
  inviteToParty(event.player, event.target);
}

function handleObjectInteraction(event) {
  if (!isEnabled()) return;
  const id = Number(event?.objectId ?? event?.object?.getId?.() ?? -1);
  const player = event?.player;
  if (!player) return;

  if (id === ARENA_ESCAPE_ROPE_ID && isInBossRush(player)) {
    event.handled = true;
    handleEscapeRopeClick(player, ropeChoice(event));
    return;
  }
  if (id === HUB_ENTRY_PORTAL_ID && isInHub(player)) {
    event.handled = true;
    const action = typeof event?.option === "string" ? event.option.trim().toLowerCase() : "";
    const click = Number(event?.clickType ?? (typeof event?.option === "number" ? event.option : 1));
    if (action === "enter hard" || click === 3) {
      startRun(player, { hardMode: true });
    } else if (action === "duo info" || click === 2) {
      tell(
        player,
        "<col=ff7000>[Boss Rush Duo]</col> Right-click another player in the Hub (or ::bossrush invite <name>) to form a Duo (" +
        DUO_HP_MULTIPLIER + "x boss HP, 100% reward per player). Party leader enters the portal to start!"
      );
    } else {
      startRun(player, { hardMode: false });
    }
    return;
  }
  if (id === HUB_LEADERBOARD_ID && isInHub(player)) {
    event.handled = true;
    const action = typeof event?.option === "string" ? event.option.trim().toLowerCase() : "";
    const click = Number(event?.clickType ?? (typeof event?.option === "number" ? event.option : 1));
    if (action === "web hiscores" || click === 2) {
      try { player.getPacketSender?.()?.sendUrlOpen?.("/hiscores/#view=boss-rush"); } catch { /* mock */ }
      tell(player, "Opening Boss Rush Hiscores at /hiscores/#view=boss-rush.");
    } else {
      showLeaderboard(player, "all");
    }
    return;
  }
  if (id === HUB_EXIT_PORTAL_ID && isInHub(player)) {
    event.handled = true;
    exitHubToEdgeville(player);
    return;
  }
}

function onShutdown() {
  const uniqueRuns = new Set(activeRunsByUser.values());
  for (const run of uniqueRuns) {
    for (const p of [...run.players]) {
      try {
        exitPlayerFromRun(p, "logout");
      } catch {
        unregisterPlayerFromRun(run, p);
      }
    }
  }
  partiesByUser.clear();
  pendingInvitesByTarget.clear();
}

// ---- Plugin Export -------------------------------------------------------------------------------

module.exports = {
  name: "ValBossRush",
  description: "Solo & Duo escalating Boss Rush endurance mode (::bossrush) with dedicated Hub, right-click invite, clickable Escape rope, safe death with partial pot retention, overflow claims, and Solo/Duo leaderboards.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Boss Rush Mode",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Solo & 2-4 player escalating boss endurance mode (::bossrush) with dedicated Hub, right-click party invite, no banking inside arena, clickable Escape rope, cash-out vs continue intermissions, safe death with partial pot retention, and Solo/Duo leaderboard.",
    },
    [SIGNATURE_SWITCH]: {
      type: "boolean",
      label: "Enable Boss Rush Signature Attacks",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Gives all 10 Hard and 10 Normal Boss Rush bosses telegraphed signature attacks with animations, sound cues, and dodgeable marked tiles.",
    },
    [MODIFIER_SWITCH]: {
      type: "boolean",
      label: "Enable Boss Rush Between-Wave Upgrades & Challenges",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Every 2 waves in Boss Rush, offers 3 choices (2 temporary run upgrades + 1 harder-boss Challenge for Boss Tokens) with group voting and a 25s auto-pick timeout.",
    },
    [HARD_HISCORES_SWITCH]: {
      type: "boolean",
      label: "Record Boss Rush Hard Mode Separately for the Hiscores",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Hard Mode Boss Rush runs (solo and duo/party) save their own records (hardBestWave, hardDuoBestWave) so the web hiscores can show Hard Mode Boss Rush separately. When off, Hard Mode runs count toward the normal Solo/Duo records as before.",
    },
    [CHOICE_WINDOW_SWITCH]: {
      type: "boolean",
      label: "Show Boss Rush Upgrades & Challenges in a Colosseum-style Window",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Shows the between-wave Boss Rush upgrade/challenge choice as a pop-up window with three cards, a countdown and group votes. Falls back to the chatbox prompt if the window can't open; ::bossrush pick 1|2|3 always works.",
    },
  },
  SWITCH,
  SIGNATURE_SWITCH,
  MODIFIER_SWITCH,
  CHOICE_WINDOW_SWITCH,
  HARD_HISCORES_SWITCH,
  isHardHiscoresEnabled,
  CHOICE_WINDOW_CHANNEL,
  BOSS_TOKEN_ID,
  MODIFIER_WAVE_INTERVAL,
  MODIFIER_TIMEOUT_MS,
  RUN_UPGRADE_POOL,
  RUN_CHALLENGE_POOL,
  BOSS_SIGNATURE_ATTACKS,
  SIGNATURE_WINDUP_TICKS,
  cancelPendingSignatures,
  isSignaturesEnabled,
  isModifiersEnabled,
  isChoiceWindowEnabled,
  triggerSignatureAttack,
  pickModifier,
  resolveModifierOffer,
  hasUpgrade,
  ATTRIBUTE_KEY,
  COINS_ID,
  PLATINUM_TOKEN_ID,
  BOSS_MYSTERY_BOX_ID,
  SLAYER_CASKET_ID,
  SUPERIOR_SLAYER_BOX_ID,
  WAVE_GP_REWARDS,
  HARD_WAVE_GP_REWARDS,
  HARD_MILESTONE_BOXES,
  HARD_WAVE_ROSTER,
  ENDLESS_GP_STEP,
  ENDLESS_GP_CAP,
  MILESTONE_BOXES,
  ENDLESS_BOX_INTERVAL,
  MAX_PARTY_SIZE,
  DUO_HP_MULTIPLIER,
  DUO_DAMAGE_MULTIPLIER,
  DUO_REWARD_MULTIPLIER,
  PARTY_HP_MULTIPLIERS,
  PARTY_DAMAGE_MULTIPLIERS,
  PARTY_REWARD_MULTIPLIERS,
  partyHpMultiplier,
  partyDamageMultiplier,
  partyRewardMultiplier,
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
  HUB_BOUNDS,
  HUB_SPAWN,
  HUB_OBJECTS,
  HUB_BANK_CHEST_ID,
  HUB_ENTRY_PORTAL_ID,
  HUB_LEADERBOARD_ID,
  HUB_EXIT_PORTAL_ID,
  ARENA_ESCAPE_ROPE_ID,
  INVITE_OPTION_SLOT,
  INVITE_OPTION_LABEL,
  ARENA_TEMPLATE,
  WAVE_ROSTER,
  ROSTER_IDS,
  isEnabled,
  isInHub,
  inHubCoords,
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
  partyOf,
  teleportToHub,
  TELEPORT_DESTINATION,
  syncTeleportDestination,
  exitHubToEdgeville,
  inviteToParty,
  acceptInvite,
  declineInvite,
  leaveParty,
  startRun,
  continueNextWave,
  cashoutRun,
  leaveRun,
  handleEscapeRopeClick,
  claimPendingRewards,
  handleSafeDeath,
  reviveDownedBossRushPlayer,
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
      const uniqueRuns = new Set(activeRunsByUser.values());
      for (const run of uniqueRuns) destroyRunInstance(run);
      activeRunsByUser.clear();
      partiesByUser.clear();
      pendingInvitesByTarget.clear();
      hubObjectsSpawned = false;
      runSerial = 0;
      hooks.createArea = null;
      hooks.spawnNpc = null;
      hooks.spawnObject = null;
      hooks.deliverCoins = null;
      hooks.deliverItem = null;
      hooks.scheduleTask = null;
      nowFn = () => Date.now();
      rngFn = () => Math.random();
    },
    spawnHubObjects,
    syncHubOption,
    registerDefinitions,
    setHubInviteOption,
    onBossKilled,
    rollEmpoweredVestaDrop,
    isHardAraxxorWave,
    onChoiceWindowMessage,
    handleCommand,
    handleObjectInteraction,
    handleHubRightClickOption,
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

    hubArea = createHubArea();
    if (hubArea && typeof api.registerArea === "function") {
      api.registerArea(hubArea);
    }

    syncTeleportDestination();
    api.onCustomEvent?.("plugins:loaded", () => { syncTeleportDestination(); });

    api.onServerStartup(() => {
      syncTeleportDestination();
      if (isEnabled()) spawnHubObjects();
    });

    api.registerCommand("bossrush", handleCommand, core.PlayerRights.NONE, "Boss Rush Hub & mode: ::bossrush [hub|start|next|cashout|leave|claim|top|invite <name>|accept|decline|leaveparty]");
    api.registerCommand("br", handleCommand, core.PlayerRights.NONE, "Alias for ::bossrush");
    api.registerCommand("cashout", (event) => {
      if (!isEnabled()) return false;
      if (event && typeof event === "object") event.handled = true;
      cashoutRun(event?.player);
      return true;
    }, core.PlayerRights.NONE, "Cash out 100% of your Boss Rush pot during intermission");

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
    api.onObjectInteraction(handleObjectInteraction);
    api.onPlayerOption(handleHubRightClickOption);
    api.onCustomEvent("player:option-route", handleHubRightClickOption);

    api.onPlayerLocationChange(({ player }) => {
      syncHubOption(player);
    });

    api.onNpcDeath((event) => {
      const npc = event?.npc;
      const meta = npc?.__valBossRush;
      if (!meta) return;
      for (const run of new Set(activeRunsByUser.values())) {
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
      syncHubOption(player);
      const st = getState(player);
      if (!potIsEmpty(st.pendingClaim)) {
        tell(player, "<col=ff7000>[Boss Rush]</col> You have unclaimed Boss Rush rewards (" + formatPotSummary(st.pendingClaim) + ")! Type <col=ffff00>::bossrush claim</col>.");
      }
    });

    api.onCustomEvent?.("network:plugin-message", onChoiceWindowMessage);

    api.onPlayerLogout(({ player }) => {
      handleDisconnectOrLogout(player, "logout");
    });

    api.onPlayerDisconnect(({ player }) => {
      handleDisconnectOrLogout(player, "disconnect");
    });

    api.onServerShutdown(onShutdown);
  },
};
