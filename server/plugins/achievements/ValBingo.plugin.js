/**
 * Val (MAR-106): Monthly PvM / Slayer / Skilling Bingo Mini-Game.
 *
 * Switch "Val:bingo": unset in world.json; ON live outside node --test, OFF under node --test.
 *
 * Features:
 * - Official Monthly Event:
 *   * 5x5 square tile grid Bingo card (center tile FREE), 7-day timer, 100,000,000 gp (100m)
 *     game-spawned prize (NOT a player buy-in pot!), limited to 1 official payout per calendar month (YYYY-MM).
 *   * Alternates every calendar month between Free-for-All (even months, e.g. Dec 2026 = month 12)
 *     and 2v2 Teams (odd months, e.g. Jan 2027 = month 1).
 *   * In 2v2, teammates share one board & progress; winning splits the 100m gp prize 50m / 50m.
 *   * Winner is first team/player to complete any full 5-in-a-row line (row, col, diagonal)
 *     OR most stamped tiles when the 7-day timer expires.
 * - Casual Practice Matches (anytime):
 *   * 3x3 square tile grid Bingo card (center tile FREE), 2-hour timer, 0 GP spawned.
 *   * Supports 1v1, 2v2 (shared team board), or Free-for-All (ffa).
 * - Mixed Tile Pool (all 3 categories with real server hooks):
 *   * PvM: boss kills (onNpcDeath), unique drops (npc-drops:roll), collection log unlocks (collection-log:slot-filled).
 *   * Slayer: task completions (slayer:task-completed), on-task kills (slayer:on-task-kill),
 *     Superior Slayer kills (onNpcDeath), Slayer Caskets (npc-drops:roll), Slayer XP (onExperienceGained).
 *   * Skilling: Woodcutting, Mining, Fishing, Cooking, Herblore, Crafting, Fletching, Agility,
 *     Thieving, Smithing, Firemaking, Combat, and Total XP (onExperienceGained).
 * - Polished 5x5 / 3x3 Square Tile Grid UI (::bingo):
 *   * Real Bingo card modal with B-I-N-G-O headers, colored tile highlights (green = your team/account
 *     stamped, amber = rival stamped, dark stone = open), live progress text, and automatic live UI refresh
 *     whenever you or your teammate progresses or stamps a tile while ::bingo is open.
 * - Persisted to server/data/saves/val-bingo-state.json so active matches, boards, teams, monthly payout cap,
 *   and offline pending payouts survive server restarts.
 */

const fs = require("node:fs");
const path = require("node:path");
const { TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../interface/widgetGroup");

const SWITCH = "Val:bingo";
const GROUP_ID = 30031;
const MAIN_MODAL_UID = (161 << 16) | 16;

const COINS_ID = 995;
const BOSS_MYSTERY_BOX_ID = 50007;
const SLAYER_CASKET_ID = 50008;
const SUPERIOR_BOX_ID = 50009;

const MONTHLY_PRIZE_GP = 100_000_000;
const MONTHLY_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const PRACTICE_DURATION_MS = 2 * 60 * 60 * 1000;     // 2 hours

const MODAL_WIDTH = 494;
const MODAL_HEIGHT = 316;

// Widget component IDs:
// 0=ROOT, 1=FRAME, 2=STATUS_PRIMARY, 3=STATUS_SCORES, 4..8=COL_HEADERS (B,I,N,G,O)
// Cells 0..24 (5x5): each cell has 5 components starting at 20 + i*5:
//   +0 BG, +1 BORDER, +2 OWNED_HIGHLIGHT (green), +3 RIVAL_HIGHLIGHT (amber), +4 TEXT
const COMPONENT = {
  ROOT: 0,
  FRAME: 1,
  STATUS_PRIMARY: 2,
  STATUS_SCORES: 3,
  COL_HEADER_START: 4,
  CELL_BASE: 20,
  CELL_STRIDE: 5,
};
const CELL_OFFSET = { BG: 0, BORDER: 1, OWNED: 2, RIVAL: 3, TEXT: 4 };
const COL_LETTERS = ["B", "I", "N", "G", "O"];

const uid = (component) => (GROUP_ID << 16) | component;
const cellComponent = (slot, offset) => COMPONENT.CELL_BASE + slot * COMPONENT.CELL_STRIDE + offset;

// --- Boss / Monster / Drop catalogs (aligned with ValDailyBounties & ValSlayerCaskets) ---
const BOSS_NAMES = [
  "general graardor", "kree'arra", "commander zilyana", "k'ril tsutsaroth", "nex",
  "zulrah", "vorkath", "cerberus", "kraken", "thermonuclear smoke devil", "abyssal sire",
  "alchemical hydra", "dusk", "dawn", "araxxor", "corporeal beast", "kalphite queen",
  "king black dragon", "giant mole", "dagannoth rex", "dagannoth prime", "dagannoth supreme",
  "callisto", "artio", "venenatis", "spindel", "vet'ion", "calvar'ion", "scorpia",
  "chaos elemental", "chaos fanatic", "crazy archaeologist", "sarachnis", "skotizo",
  "phantom muspah", "vardorvis", "duke sucellus", "the leviathan", "the whisperer",
  "nightmare", "phosani's nightmare", "scurrius", "hueycoatl", "amoxliatl", "yama",
];
const GWD_NAMES = ["general graardor", "kree'arra", "commander zilyana", "k'ril tsutsaroth", "nex"];
const SLAYER_BOSS_NAMES = ["cerberus", "kraken", "thermonuclear smoke devil", "abyssal sire", "alchemical hydra", "dusk", "dawn", "araxxor"];
const WILDY_BOSS_NAMES = ["callisto", "artio", "venenatis", "spindel", "vet'ion", "calvar'ion", "scorpia", "chaos elemental", "chaos fanatic", "crazy archaeologist", "king black dragon"];
const SUPERIOR_NAMES = [
  "crushing hand", "chasm crawler", "screaming banshee", "twisted banshee", "giant rockslug",
  "cockathrice", "flaming pyrelord", "infernal pyrelord", "monstrous basilisk", "malevolent mage",
  "insatiable bloodveld", "insatiable mutated bloodveld", "vitreous jelly", "vitreous warped jelly",
  "cave abomination", "abhorrent spectre", "repugnant spectre", "choke devil", "king kurask",
  "marble gargoyle", "nechryarch", "greater abyssal demon", "night beast", "nuclear smoke devil",
  "colossal hydra", "shadow wyrm", "guardian drake", "spiked turoth",
];

// Notable boss unique item IDs
const GWD_UNIQUE_IDS = new Set([
  11810, 11812, 11814, 11816, // hilts
  11826, 11828, 11830, // armadyl
  11832, 11834, 11836, // bandos
  11785, 11787, 11789, 11791, 11824, // acb, steam, sara sword, sotd, zamorakian spear
  26235, 26370, 26372, 26374, 26376, 26378, 26380, // nex
]);
const ZULRAH_UNIQUE_IDS = new Set([12922, 12927, 12932, 12936]); // tanz fang, serp visage, magic fang, uncut onyx
const DK_RING_IDS = new Set([6731, 6733, 6735, 6737]); // seers, archers, warrior, berserker
const BARROWS_IDS = new Set([
  4708, 4710, 4712, 4714, // ahrim
  4716, 4718, 4720, 4722, // dharok
  4724, 4726, 4728, 4730, // guthan
  4732, 4734, 4736, 4738, // karil
  4745, 4747, 4749, 4751, // torag
  4753, 4755, 4757, 4759, // verac
]);
const CERB_CRYSTAL_IDS = new Set([13227, 13229, 13231, 13233]); // eternal, pegasian, primordial, smouldering
const SLAYER_UNIQUE_IDS = new Set([4151, 11905, 12002, 12004, 20724, 21270, 11235, 22975, 22983]);

function nameIncludesAny(name, list) {
  const lower = String(name || "").toLowerCase();
  return list.some((k) => lower.includes(k));
}

// --- Mixed Tile Pools (all 3 categories: PvM, Slayer, Skilling) ---
// Every tile has a monthly target and a faster practiceTarget for 2h 3x3 matches.
const TILE_POOL = [
  // PvM tiles
  { id: "pvm-boss-15", category: "pvm", title: "40 Boss Kills", practiceTitle: "3 Boss Kills", kind: "npc-kill", target: 40, practiceTarget: 3, matchNpc: (n) => nameIncludesAny(n, BOSS_NAMES) },
  { id: "pvm-gwd-10", category: "pvm", title: "25 GWD Bosses", practiceTitle: "2 GWD Bosses", kind: "npc-kill", target: 25, practiceTarget: 2, matchNpc: (n) => nameIncludesAny(n, GWD_NAMES) },
  { id: "pvm-zulrah-vorkath-10", category: "pvm", title: "30 Zulrah/Vork", practiceTitle: "2 Zulrah/Vork", kind: "npc-kill", target: 30, practiceTarget: 2, matchNpc: (n) => nameIncludesAny(n, ["zulrah", "vorkath"]) },
  { id: "pvm-wildy-10", category: "pvm", title: "25 Wildy Bosses", practiceTitle: "2 Wildy Bosses", kind: "npc-kill", target: 25, practiceTarget: 2, matchNpc: (n) => nameIncludesAny(n, WILDY_BOSS_NAMES) },
  { id: "pvm-dragons-40", category: "pvm", title: "100 Dragons", practiceTitle: "8 Dragons", kind: "npc-kill", target: 100, practiceTarget: 8, matchNpc: (n) => nameIncludesAny(n, ["dragon", "wyvern", "vorkath"]) },
  { id: "pvm-gwd-unique", category: "pvm", title: "2 GWD Uniques", practiceTitle: "Any GWD Unique", kind: "npc-drop", target: 2, practiceTarget: 1, matchItem: (id) => GWD_UNIQUE_IDS.has(id) },
  { id: "pvm-zulrah-unique", category: "pvm", title: "2 Zulrah Uniques", practiceTitle: "Zulrah Unique", kind: "npc-drop", target: 2, practiceTarget: 1, matchItem: (id) => ZULRAH_UNIQUE_IDS.has(id) },
  { id: "pvm-barrows-piece", category: "pvm", title: "3 Barrows Pieces", practiceTitle: "Barrows Piece", kind: "npc-drop", target: 3, practiceTarget: 1, matchItem: (id) => BARROWS_IDS.has(id) },
  { id: "pvm-dk-ring", category: "pvm", title: "2 DK Rings", practiceTitle: "Any DK Ring", kind: "npc-drop", target: 2, practiceTarget: 1, matchItem: (id) => DK_RING_IDS.has(id) },
  { id: "pvm-cerb-crystal", category: "pvm", title: "2 Cerb Crystals", practiceTitle: "Cerb Crystal", kind: "npc-drop", target: 2, practiceTarget: 1, matchItem: (id) => CERB_CRYSTAL_IDS.has(id) },
  { id: "pvm-clog-2", category: "pvm", title: "4 C-Log Slots", practiceTitle: "1 C-Log Slot", kind: "clog-slot", target: 4, practiceTarget: 1 },
  { id: "pvm-boss-box", category: "pvm", title: "2 Boss Boxes", practiceTitle: "Boss Myst Box", kind: "npc-drop", target: 2, practiceTarget: 1, matchItem: (id) => id === BOSS_MYSTERY_BOX_ID },

  // Slayer tiles
  { id: "slayer-tasks-3", category: "slayer", title: "8 Slayer Tasks", practiceTitle: "1 Slayer Task", kind: "slayer-task", target: 8, practiceTarget: 1 },
  { id: "slayer-kills-100", category: "slayer", title: "300 Task Kills", practiceTitle: "20 Task Kills", kind: "slayer-kill", target: 300, practiceTarget: 20 },
  { id: "slayer-superior-1", category: "slayer", title: "3 Superior Kills", practiceTitle: "1 Superior Kill", kind: "npc-kill", target: 3, practiceTarget: 1, matchNpc: (n) => nameIncludesAny(n, SUPERIOR_NAMES) },
  { id: "slayer-casket-1", category: "slayer", title: "2 Slayer Caskets", practiceTitle: "Slayer Casket", kind: "npc-drop", target: 2, practiceTarget: 1, matchItem: (id) => id === SLAYER_CASKET_ID || id === SUPERIOR_BOX_ID },
  { id: "slayer-xp-250k", category: "slayer", title: "1.5M Slayer XP", practiceTitle: "375k Slayer XP", kind: "skill-xp", skills: ["SLAYER"], target: 1_500_000, practiceTarget: 375_000 },
  { id: "slayer-boss-10", category: "slayer", title: "30 Slayer Bosses", practiceTitle: "2 Slayer Boss", kind: "npc-kill", target: 30, practiceTarget: 2, matchNpc: (n) => nameIncludesAny(n, SLAYER_BOSS_NAMES) },
  { id: "slayer-unique-1", category: "slayer", title: "2 Slayer Uniques", practiceTitle: "Slayer Unique", kind: "npc-drop", target: 2, practiceTarget: 1, matchItem: (id) => SLAYER_UNIQUE_IDS.has(id) },

  // Skilling tiles (all backed by real SkillManager -> PluginManager.emitExperienceGained)
  { id: "skill-wc-250k", category: "skilling", title: "1.5M WC XP", practiceTitle: "375k WC XP", kind: "skill-xp", skills: ["WOODCUTTING"], target: 1_500_000, practiceTarget: 375_000 },
  { id: "skill-mining-250k", category: "skilling", title: "1.5M Mining XP", practiceTitle: "375k Mining XP", kind: "skill-xp", skills: ["MINING"], target: 1_500_000, practiceTarget: 375_000 },
  { id: "skill-fish-250k", category: "skilling", title: "1.5M Fishing XP", practiceTitle: "375k Fishing XP", kind: "skill-xp", skills: ["FISHING"], target: 1_500_000, practiceTarget: 375_000 },
  { id: "skill-cook-300k", category: "skilling", title: "2M Cook XP", practiceTitle: "500k Cook XP", kind: "skill-xp", skills: ["COOKING"], target: 2_000_000, practiceTarget: 500_000 },
  { id: "skill-herb-200k", category: "skilling", title: "1.2M Herb XP", practiceTitle: "300k Herb XP", kind: "skill-xp", skills: ["HERBLORE"], target: 1_200_000, practiceTarget: 300_000 },
  { id: "skill-craft-250k", category: "skilling", title: "1.5M Craft XP", practiceTitle: "375k Craft XP", kind: "skill-xp", skills: ["CRAFTING"], target: 1_500_000, practiceTarget: 375_000 },
  { id: "skill-fletch-300k", category: "skilling", title: "2M Fletch XP", practiceTitle: "500k Fletch XP", kind: "skill-xp", skills: ["FLETCHING"], target: 2_000_000, practiceTarget: 500_000 },
  { id: "skill-agil-150k", category: "skilling", title: "1M Agil XP", practiceTitle: "250k Agil XP", kind: "skill-xp", skills: ["AGILITY"], target: 1_000_000, practiceTarget: 250_000 },
  { id: "skill-thiev-300k", category: "skilling", title: "2M Thiev XP", practiceTitle: "500k Thiev XP", kind: "skill-xp", skills: ["THIEVING"], target: 2_000_000, practiceTarget: 500_000 },
  { id: "skill-smith-250k", category: "skilling", title: "1.5M Smith XP", practiceTitle: "375k Smith XP", kind: "skill-xp", skills: ["SMITHING"], target: 1_500_000, practiceTarget: 375_000 },
  { id: "skill-fm-300k", category: "skilling", title: "2M FM XP", practiceTitle: "500k FM XP", kind: "skill-xp", skills: ["FIREMAKING"], target: 2_000_000, practiceTarget: 500_000 },
  { id: "skill-combat-500k", category: "skilling", title: "2.5M Combat XP", practiceTitle: "625k Combat XP", kind: "skill-xp", skills: ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "HITPOINTS"], target: 2_500_000, practiceTarget: 625_000 },
  { id: "skill-total-1m", category: "skilling", title: "3M Total XP", practiceTitle: "750k Total XP", kind: "skill-xp", skills: null, target: 3_000_000, practiceTarget: 750_000 },
];

const TILE_BY_ID = new Map(TILE_POOL.map((t) => [t.id, t]));

let api = null;
let nowFn = () => Date.now();
let stateFilePath = path.resolve(__dirname, "..", "..", "data", "saves", "val-bingo-state.json");
let state = {
  match: null,         // active or lobby match object
  paidMonths: {},      // { "YYYY-MM": { winner, mode, prizeGp, awardedAt } }
  pendingPayouts: {},  // { lowerUsername: gpAmount }
};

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

function isPlayer(p) {
  return Boolean(p) && (p.isPlayer?.() ?? true);
}

function normUser(name) {
  return String(name || "").trim().toLowerCase();
}

function isAdmin(player) {
  const rights = player?.getRights?.();
  if (!rights) return false;
  const rName = String(rights.name?.() ?? rights.getName?.() ?? rights).toUpperCase();
  return rName.includes("ADMIN") || rName.includes("OWNER") || rName.includes("DEV");
}

/** Local server calendar month key (YYYY-MM). */
function monthKey(ms = nowFn()) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return y + "-" + m;
}

/**
 * Official monthly mode alternation:
 * - Even calendar months (month % 2 === 0, e.g. Dec 2026 = month 12): "ffa" (Free-for-All)
 * - Odd calendar months  (month % 2 === 1, e.g. Jan 2027 = month 1):  "2v2" (2v2 Teams)
 */
function officialModeForMonth(mKey = monthKey()) {
  const monthNum = Number(String(mKey).split("-")[1]);
  return monthNum % 2 === 0 ? "ffa" : "2v2";
}

function modeLabel(mode) {
  if (mode === "2v2") return "2v2 Teams";
  if (mode === "1v1") return "1v1 Duel";
  return "Free-for-All";
}

function formatCompact(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1) + "M";
  if (n >= 1_000) return Math.floor(n / 1_000) + "k";
  return String(n);
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (d > 0) return d + "d " + h + "h";
  if (h > 0) return h + "h " + m + "m";
  return m + "m";
}

function normalizeSkillName(skill) {
  if (!skill) return "";
  if (typeof skill === "string") return skill.toUpperCase();
  if (typeof skill.getName === "function") return String(skill.getName()).toUpperCase();
  if (typeof skill.name === "string") return skill.name.toUpperCase();
  if (typeof skill === "number" && api?.core?.Skill?.forId) {
    const s = api.core.Skill.forId(skill);
    if (s) return normalizeSkillName(s);
  }
  return String(skill).toUpperCase();
}

// --- Persistence ---
function loadState() {
  try {
    if (!fs.existsSync(stateFilePath)) return;
    const raw = JSON.parse(fs.readFileSync(stateFilePath, "utf8"));
    if (raw && typeof raw === "object") {
      state = {
        match: raw.match ?? null,
        paidMonths: raw.paidMonths && typeof raw.paidMonths === "object" ? raw.paidMonths : {},
        pendingPayouts: raw.pendingPayouts && typeof raw.pendingPayouts === "object" ? raw.pendingPayouts : {},
      };
    }
  } catch {
    // Keep clean default state on parse error
  }
}

function saveState() {
  try {
    fs.mkdirSync(path.dirname(stateFilePath), { recursive: true });
    fs.writeFileSync(stateFilePath, JSON.stringify(state, null, 2) + "\n", "utf8");
  } catch {
    // Ignore disk write failures in read-only test contexts
  }
}

// --- Board Generation (balanced mix of PvM + Slayer + Skilling) ---
function shuffleCopy(arr, rng = Math.random) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function generateBoard(gridSize, isPractice, rng = Math.random) {
  const total = gridSize * gridSize;
  const center = Math.floor(total / 2);
  const needed = total - 1;

  const pvm = shuffleCopy(TILE_POOL.filter((t) => t.category === "pvm"), rng);
  const slayer = shuffleCopy(TILE_POOL.filter((t) => t.category === "slayer"), rng);
  const skilling = shuffleCopy(TILE_POOL.filter((t) => t.category === "skilling"), rng);

  // Guarantee balanced representation from all 3 categories
  const chosen = [];
  const quotas = gridSize === 5 ? { pvm: 9, slayer: 6, skilling: 9 } : { pvm: 3, slayer: 2, skilling: 3 };
  chosen.push(...pvm.slice(0, quotas.pvm));
  chosen.push(...slayer.slice(0, quotas.slayer));
  chosen.push(...skilling.slice(0, quotas.skilling));

  // Top up if any pool was smaller than quota
  const usedIds = new Set(chosen.map((t) => t.id));
  for (const t of shuffleCopy(TILE_POOL, rng)) {
    if (chosen.length >= needed) break;
    if (!usedIds.has(t.id)) {
      chosen.push(t);
      usedIds.add(t.id);
    }
  }

  const mixed = shuffleCopy(chosen.slice(0, needed), rng);
  const tiles = [];
  let idx = 0;
  for (let i = 0; i < total; i++) {
    if (i === center) {
      tiles.push({
        index: i,
        id: "free",
        category: "free",
        title: "FREE SPACE",
        kind: "free",
        target: 1,
      });
    } else {
      const def = mixed[idx++];
      tiles.push({
        index: i,
        id: def.id,
        category: def.category,
        title: isPractice ? def.practiceTitle : def.title,
        kind: def.kind,
        target: isPractice ? def.practiceTarget : def.target,
      });
    }
  }
  return tiles;
}

// --- Winning line detection (any full row, column, or diagonal) ---
function winningLines(gridSize) {
  const lines = [];
  for (let r = 0; r < gridSize; r++) {
    const row = [];
    const col = [];
    for (let c = 0; c < gridSize; c++) {
      row.push(r * gridSize + c);
      col.push(c * gridSize + r);
    }
    lines.push(row, col);
  }
  const d1 = [];
  const d2 = [];
  for (let i = 0; i < gridSize; i++) {
    d1.push(i * gridSize + i);
    d2.push(i * gridSize + (gridSize - 1 - i));
  }
  lines.push(d1, d2);
  return lines;
}

function hasBingoLine(gridSize, stampedSet) {
  for (const line of winningLines(gridSize)) {
    if (line.every((idx) => stampedSet.has(idx))) return line;
  }
  return null;
}

// --- Helpers for Online Players, Messaging, Payouts ---
function onlinePlayers() {
  const out = [];
  const list = api?.core?.World?.getPlayers?.();
  if (!list) return out;
  for (const p of list) {
    if (p && p.isRegistered?.() !== false) out.push(p);
  }
  return out;
}

function findOnlinePlayer(username) {
  const target = normUser(username);
  return onlinePlayers().find((p) => normUser(p.getUsername?.()) === target) ?? null;
}

function broadcast(message) {
  for (const p of onlinePlayers()) {
    try { p.sendMessage?.(message); } catch { /* ignore */ }
  }
}

function notifyMatchPlayers(match, message) {
  const members = new Set();
  for (const team of Object.values(match.teams)) {
    for (const u of team.members) members.add(normUser(u));
  }
  for (const p of onlinePlayers()) {
    if (members.has(normUser(p.getUsername?.()))) {
      try { p.sendMessage?.(message); } catch { /* ignore */ }
    }
  }
}

function deliverCoins(player, amount) {
  if (!player || amount <= 0) return false;
  const Item = api?.core?.Item;
  if (!Item) return false;
  const inv = player.getInventory?.();
  const item = new Item(COINS_ID, amount);
  if (inv) {
    const fits = (inv.getFreeSlots?.() ?? 0) > 0 || inv.containsNumber?.(COINS_ID);
    if (fits) {
      inv.addItem(item);
      try { inv.refreshItems?.(); } catch { /* ignore */ }
      return true;
    }
  }
  try {
    player.getBank?.(0)?.add?.(item, false);
    return true;
  } catch {
    try { inv?.forceAdd?.(player, item); return true; } catch { return false; }
  }
}

function awardPrizeToMember(username, amount, reason) {
  if (amount <= 0) return;
  const online = findOnlinePlayer(username);
  if (online && deliverCoins(online, amount)) {
    online.sendMessage?.(
      "<col=006600>[Bingo Prize]</col> You received <col=ff981f>" +
      amount.toLocaleString() + " gp</col> " + reason + "!"
    );
    return;
  }
  const key = normUser(username);
  state.pendingPayouts[key] = (Number(state.pendingPayouts[key]) || 0) + amount;
  saveState();
}

function claimPendingPayout(player) {
  if (!isEnabled() || !isPlayer(player)) return;
  const key = normUser(player.getUsername?.());
  const owed = Number(state.pendingPayouts[key]) || 0;
  if (owed <= 0) return;
  if (deliverCoins(player, owed)) {
    delete state.pendingPayouts[key];
    saveState();
    player.sendMessage?.(
      "<col=006600>[Bingo Prize]</col> Your pending Bingo prize of <col=ff981f>" +
      owed.toLocaleString() + " gp</col> has been delivered!"
    );
  }
}

// --- Team Helpers ---
function playerTeamId(match, username) {
  if (!match) return null;
  const key = normUser(username);
  for (const [tid, team] of Object.entries(match.teams)) {
    if (team.members.some((m) => normUser(m) === key)) return tid;
  }
  return null;
}

function ensureTeamState(match, teamId) {
  const team = match.teams[teamId];
  if (!team) return null;
  if (!team.progress) team.progress = {};
  if (!Array.isArray(team.stamped)) team.stamped = [];
  const center = Math.floor((match.gridSize * match.gridSize) / 2);
  if (!team.stamped.includes(center)) team.stamped.push(center);
  return team;
}

function teamDisplayName(teamId, team) {
  if (team.label) return team.label;
  return teamId;
}

// --- Custom Square Grid Widget Interface (5x5 / 3x3) ---
function buildBingoInterface() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(COMPONENT.ROOT, -1, {
    rawWidth: MODAL_WIDTH, rawHeight: MODAL_HEIGHT,
    width: MODAL_WIDTH, height: MODAL_HEIGHT,
    xPositionMode: 1, yPositionMode: 1,
  });
  add(COMPONENT.FRAME, root, {
    widthMode: 1, heightMode: 1, width: MODAL_WIDTH, height: MODAL_HEIGHT,
  });
  add(COMPONENT.STATUS_PRIMARY, root, {
    type: TYPE_TEXT, rawX: 16, rawY: 32, rawWidth: MODAL_WIDTH - 32, rawHeight: 16,
    width: MODAL_WIDTH - 32, height: 16, fontId: 495, textColor: 0xffd27f,
    textShadowed: true, xTextAlignment: 1, yTextAlignment: 1, text: "",
  });
  add(COMPONENT.STATUS_SCORES, root, {
    type: TYPE_TEXT, rawX: 16, rawY: 48, rawWidth: MODAL_WIDTH - 32, rawHeight: 14,
    width: MODAL_WIDTH - 32, height: 14, fontId: 494, textColor: 0xd8cdb8,
    textShadowed: true, xTextAlignment: 1, yTextAlignment: 1, text: "",
  });

  // 5x5 grid layout: 5 cols * 88px + 4 gaps * 4px = 456px; margin = (494 - 456) / 2 = 19px
  const startX = 19;
  const headerY = 63;
  const startY = 78;
  const cellW = 88;
  const cellH = 41;
  const gapX = 4;
  const gapY = 4;

  for (let c = 0; c < 5; c++) {
    add(COMPONENT.COL_HEADER_START + c, root, {
      type: TYPE_TEXT,
      rawX: startX + c * (cellW + gapX), rawY: headerY,
      rawWidth: cellW, rawHeight: 14, width: cellW, height: 14,
      fontId: 495, textColor: 0xffb83f, textShadowed: true,
      xTextAlignment: 1, yTextAlignment: 1, text: COL_LETTERS[c],
    });
  }

  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const slot = r * 5 + c;
      const x = startX + c * (cellW + gapX);
      const y = startY + r * (cellH + gapY);
      // 1. Dark stone base
      add(cellComponent(slot, CELL_OFFSET.BG), root, {
        type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: cellW, rawHeight: cellH,
        width: cellW, height: cellH, filled: true, color: 0x2a231b,
      });
      // 2. Green highlight when player/team stamped it (hidden by default)
      add(cellComponent(slot, CELL_OFFSET.OWNED), root, {
        type: TYPE_RECTANGLE, rawX: x + 1, rawY: y + 1, rawWidth: cellW - 2, rawHeight: cellH - 2,
        width: cellW - 2, height: cellH - 2, filled: true, color: 0x1e5c2c,
        hidden: true, isHidden: true,
      });
      // 3. Amber highlight when rival stamped it (hidden by default)
      add(cellComponent(slot, CELL_OFFSET.RIVAL), root, {
        type: TYPE_RECTANGLE, rawX: x + 1, rawY: y + 1, rawWidth: cellW - 2, rawHeight: cellH - 2,
        width: cellW - 2, height: cellH - 2, filled: true, color: 0x5c3c18,
        hidden: true, isHidden: true,
      });
      // 4. Crisp tile border
      add(cellComponent(slot, CELL_OFFSET.BORDER), root, {
        type: TYPE_RECTANGLE, rawX: x, rawY: y, rawWidth: cellW, rawHeight: cellH,
        width: cellW, height: cellH, filled: false, color: 0x6b5b47,
      });
      // 5. Centered tile label + progress
      add(cellComponent(slot, CELL_OFFSET.TEXT), root, {
        type: TYPE_TEXT, rawX: x + 2, rawY: y + 2, rawWidth: cellW - 4, rawHeight: cellH - 4,
        width: cellW - 4, height: cellH - 4, fontId: 494, textColor: 0xefe6d5,
        textShadowed: true, xTextAlignment: 1, yTextAlignment: 1, text: "",
      });
    }
  }

  return { groupId: GROUP_ID, widgets };
}

function setCellVisible(sender, slot, visible) {
  sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.BG)), !visible);
  sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.BORDER)), !visible);
  sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.TEXT)), !visible);
  if (!visible) {
    sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.OWNED)), true);
    sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.RIVAL)), true);
  }
}

function renderBingoBoard(player) {
  const sender = player.getPacketSender?.();
  if (!sender) return;

  const mKey = monthKey();
  const officialMode = officialModeForMonth(mKey);
  const monthPaid = Boolean(state.paidMonths[mKey]);
  const match = state.match;

  if (!match) {
    // Preview card when no match is running
    const status1 = "No Active Match | Monthly (" + mKey + "): " + modeLabel(officialMode) +
      (monthPaid ? " (100m Claimed)" : " (100m Prize Ready)");
    const status2 = "Start: ::bingo start monthly  OR  ::bingo start <1v1|2v2|ffa> practice";
    sender.sendString(status1, uid(COMPONENT.STATUS_PRIMARY));
    sender.sendString(status2, uid(COMPONENT.STATUS_SCORES));
    for (let c = 0; c < 5; c++) sender.sendInterfaceDisplayState(uid(COMPONENT.COL_HEADER_START + c), false);

    // Deterministic preview of this month's mixed tile pool
    let seed = 1337;
    const previewRng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const preview = generateBoard(5, false, previewRng);
    for (let slot = 0; slot < 25; slot++) {
      const tile = preview[slot];
      setCellVisible(sender, slot, true);
      const isFree = tile.kind === "free";
      sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.OWNED)), !isFree);
      sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.RIVAL)), true);
      const label = isFree ? "<col=ffd27f>FREE</col><br>Center" : tile.title + "<br><col=b0a08a>Preview</col>";
      sender.sendString(label, uid(cellComponent(slot, CELL_OFFSET.TEXT)));
    }
    return;
  }

  const gridSize = match.gridSize;
  const viewerTeamId = playerTeamId(match, player.getUsername?.());
  const viewerTeam = viewerTeamId ? ensureTeamState(match, viewerTeamId) : null;

  const badge = match.isOfficial ? "Monthly 100m" : "Practice 3x3";
  const timeText = match.status === "lobby"
    ? "Lobby (::bingo join / ::bingo begin)"
    : match.status === "finished"
      ? "Finished — Winner: " + (match.winnerLabel || "None")
      : formatDuration(match.endsAt - nowFn()) + " left";
  sender.sendString(badge + " (" + modeLabel(match.mode) + ") | " + timeText, uid(COMPONENT.STATUS_PRIMARY));

  // Scoreboard line
  const scoreParts = Object.entries(match.teams).map(([tid, t]) => {
    const cnt = (t.stamped?.length ?? 0);
    return teamDisplayName(tid, t) + ": " + cnt + "/" + (gridSize * gridSize);
  });
  const scoresText = scoreParts.length > 0
    ? scoreParts.join("  |  ")
    : "Waiting for players (::bingo join)";
  sender.sendString(scoresText, uid(COMPONENT.STATUS_SCORES));

  // Column headers: show all 5 for 5x5, or center 3 (I, N, G) for 3x3
  for (let c = 0; c < 5; c++) {
    const show = gridSize === 5 || (c >= 1 && c <= 3);
    sender.sendInterfaceDisplayState(uid(COMPONENT.COL_HEADER_START + c), !show);
  }

  // Map visual 5x5 slots -> board index (center 3x3 at rows 1..3, cols 1..3 when gridSize === 3)
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const slot = r * 5 + c;
      let boardIdx = -1;
      if (gridSize === 5) {
        boardIdx = slot;
      } else if (r >= 1 && r <= 3 && c >= 1 && c <= 3) {
        boardIdx = (r - 1) * 3 + (c - 1);
      }

      if (boardIdx < 0) {
        setCellVisible(sender, slot, false);
        continue;
      }

      setCellVisible(sender, slot, true);
      const tile = match.board[boardIdx];
      const isFree = tile.kind === "free";
      const viewerStamped = isFree || (viewerTeam ? viewerTeam.stamped.includes(boardIdx) : false);
      const rivalStamped = !viewerStamped && Object.entries(match.teams).some(
        ([tid, t]) => tid !== viewerTeamId && Array.isArray(t.stamped) && t.stamped.includes(boardIdx)
      );

      sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.OWNED)), !viewerStamped);
      sender.sendInterfaceDisplayState(uid(cellComponent(slot, CELL_OFFSET.RIVAL)), !rivalStamped);

      let text;
      if (isFree) {
        text = "<col=ffd27f>FREE</col><br><col=7cff7c>STAMPED</col>";
      } else if (viewerStamped) {
        text = tile.title + "<br><col=7cff7c>DONE</col>";
      } else {
        const cur = viewerTeam ? (Number(viewerTeam.progress[tile.id]) || 0) : 0;
        const prog = formatCompact(cur) + "/" + formatCompact(tile.target);
        text = tile.title + "<br><col=" + (rivalStamped ? "ffb84d" : "d4c6ad") + ">" + prog + "</col>";
      }
      sender.sendString(text, uid(cellComponent(slot, CELL_OFFSET.TEXT)));
    }
  }
}

function openBingoInterface(player) {
  const sender = player.getPacketSender?.();
  if (!sender) return;
  player.setInterfaceId?.(GROUP_ID);
  sender.sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "PvM & Skilling Bingo"] }],
  });
  renderBingoBoard(player);
}

function refreshOpenBoards() {
  for (const p of onlinePlayers()) {
    if (p.getInterfaceId?.() === GROUP_ID) {
      renderBingoBoard(p);
    }
  }
}

// --- Match Lifecycle & Finishing ---
function finishMatch(winningTeamId, reason) {
  const match = state.match;
  if (!match || match.status !== "active") return false;
  match.status = "finished";
  match.finishedAt = nowFn();

  const team = winningTeamId ? match.teams[winningTeamId] : null;
  const winnerLabel = team ? teamDisplayName(winningTeamId, team) + " (" + team.members.join(", ") + ")" : "No winner";
  match.winnerTeamId = winningTeamId;
  match.winnerLabel = winnerLabel;

  let prizePaid = 0;
  if (match.isOfficial && team && team.members.length > 0 && !state.paidMonths[match.monthKey]) {
    prizePaid = MONTHLY_PRIZE_GP;
    state.paidMonths[match.monthKey] = {
      winner: winnerLabel,
      mode: match.mode,
      prizeGp: MONTHLY_PRIZE_GP,
      awardedAt: match.finishedAt,
    };
    const perMember = Math.floor(MONTHLY_PRIZE_GP / team.members.length);
    for (const member of team.members) {
      awardPrizeToMember(member, perMember, "for winning the " + match.monthKey + " Monthly Bingo");
    }
  }

  saveState();
  const prizeSuffix = prizePaid > 0
    ? " and won the game-funded " + prizePaid.toLocaleString() + " gp prize!"
    : " (Practice Match)!";
  broadcast("<col=ef1020>[News] Bingo Winner: " + winnerLabel + " won by " + reason + prizeSuffix + "</col>");
  refreshOpenBoards();
  return true;
}

function checkExpiry(ms = nowFn()) {
  const match = state.match;
  if (!match || match.status !== "active") return false;
  if (ms < match.endsAt) return false;

  // Pick team with most stamped tiles (tie-breaker: earliest lastStampAt)
  let bestTeamId = null;
  let bestCount = -1;
  let bestTime = Infinity;
  for (const [tid, team] of Object.entries(match.teams)) {
    const count = team.stamped?.length ?? 0;
    const stampTime = team.lastStampAt ?? Infinity;
    if (count > bestCount || (count === bestCount && stampTime < bestTime)) {
      bestCount = count;
      bestTime = stampTime;
      bestTeamId = tid;
    }
  }
  return finishMatch(bestTeamId, "most tiles (" + Math.max(0, bestCount) + ") at timer end");
}

// --- Real-Time Tile Progress Tracking ---
function advanceTiles(player, kind, opts = {}) {
  if (!isEnabled() || !isPlayer(player)) return false;
  const match = state.match;
  if (!match || match.status !== "active") return false;
  if (checkExpiry()) return false;

  const username = player.getUsername?.();
  const tid = playerTeamId(match, username);
  if (!tid) return false;
  const team = ensureTeamState(match, tid);
  const amount = Math.max(1, Math.floor(Number(opts.amount) || 1));

  let anyChange = false;
  let stampedAny = false;

  for (const tile of match.board) {
    if (tile.kind !== kind) continue;
    if (team.stamped.includes(tile.index)) continue;

    const def = TILE_BY_ID.get(tile.id);
    if (!def) continue;

    if (kind === "npc-kill" && typeof def.matchNpc === "function" && !def.matchNpc(opts.npcName)) continue;
    if (kind === "npc-drop" && typeof def.matchItem === "function" && !def.matchItem(opts.itemId)) continue;
    if (kind === "skill-xp" && Array.isArray(def.skills) && !def.skills.includes(opts.skillName)) continue;

    const prev = Number(team.progress[tile.id]) || 0;
    const next = Math.min(tile.target, prev + amount);
    if (next === prev) continue;

    team.progress[tile.id] = next;
    anyChange = true;

    if (next >= tile.target) {
      team.stamped.push(tile.index);
      team.lastStampAt = nowFn();
      stampedAny = true;
      notifyMatchPlayers(
        match,
        "<col=006600>[Bingo]</col> <col=ff981f>" + username + "</col> (" + teamDisplayName(tid, team) +
        ") stamped <col=00ffff>" + tile.title + "</col>! (" + team.stamped.length + "/" + match.board.length + ")"
      );

      const line = hasBingoLine(match.gridSize, new Set(team.stamped));
      if (line) {
        saveState();
        finishMatch(tid, "BINGO (" + match.gridSize + "-in-a-row)");
        return true;
      }
    }
  }

  if (anyChange) {
    saveState();
    refreshOpenBoards();
  }
  return anyChange || stampedAny;
}

// --- Commands (::bingo) ---
function handleStart(player, args) {
  const mKey = monthKey();
  const officialMode = officialModeForMonth(mKey);
  const existing = state.match;
  if (existing && (existing.status === "lobby" || existing.status === "active")) {
    player.sendMessage("A Bingo match is already in progress or in lobby! Use ::bingo status or ::bingo end.");
    return true;
  }

  // Parse args: ::bingo start monthly | ::bingo start <1v1|2v2|ffa> [monthly|practice]
  const a1 = (args[0] || "").toLowerCase();
  const a2 = (args[1] || "").toLowerCase();
  const isOfficial = a1 === "monthly" || a2 === "monthly";

  let mode;
  if (isOfficial) {
    if (state.paidMonths[mKey]) {
      player.sendMessage(
        "The official " + mKey + " Monthly 100m gp Bingo prize was already awarded to " +
        state.paidMonths[mKey].winner + ". Start a casual practice match with ::bingo start <1v1|2v2|ffa> practice!"
      );
      return true;
    }
    mode = officialMode;
    if (a1 && a1 !== "monthly" && a1 !== officialMode) {
      player.sendMessage(
        "Official Monthly Bingo alternates each month — " + mKey + " is " + modeLabel(officialMode) +
        "! Creating an official " + modeLabel(officialMode) + " lobby."
      );
    }
  } else {
    if (!["1v1", "2v2", "ffa"].includes(a1)) {
      player.sendMessage("Usage: ::bingo start monthly  OR  ::bingo start <1v1|2v2|ffa> practice");
      return true;
    }
    mode = a1;
  }

  const gridSize = isOfficial ? 5 : 3;
  const durationMs = isOfficial ? MONTHLY_DURATION_MS : PRACTICE_DURATION_MS;
  const creator = player.getUsername?.() ?? "Player";

  const match = {
    id: "bingo-" + nowFn(),
    isOfficial,
    monthKey: mKey,
    mode,
    gridSize,
    durationMs,
    status: "lobby",
    creator,
    createdAt: nowFn(),
    startedAt: null,
    endsAt: null,
    board: generateBoard(gridSize, !isOfficial),
    teams: {},
  };

  // Auto-join the creator
  if (mode === "ffa") {
    match.teams[normUser(creator)] = { label: creator, members: [creator], progress: {}, stamped: [Math.floor((gridSize * gridSize) / 2)] };
  } else {
    match.teams.teamA = { label: "Team A", members: [creator], progress: {}, stamped: [Math.floor((gridSize * gridSize) / 2)] };
    match.teams.teamB = { label: "Team B", members: [], progress: {}, stamped: [Math.floor((gridSize * gridSize) / 2)] };
  }

  state.match = match;
  saveState();

  const desc = isOfficial
    ? "Official Monthly " + modeLabel(mode) + " Bingo (5x5, 7 days, 100m gp game-funded prize!)"
    : "Practice " + modeLabel(mode) + " Bingo (3x3, 2 hours, casual)";
  broadcast("<col=006600>[Bingo]</col> " + creator + " opened a " + desc + " lobby! Type ::bingo join to enter.");
  return true;
}

function handleJoin(player, args) {
  const match = state.match;
  if (!match || match.status !== "lobby") {
    player.sendMessage("There is no open Bingo lobby to join. Start one with ::bingo start monthly or ::bingo start <1v1|2v2|ffa> practice.");
    return true;
  }
  const username = player.getUsername?.() ?? "Player";
  if (playerTeamId(match, username)) {
    player.sendMessage("You are already in this Bingo lobby!");
    return true;
  }

  if (match.mode === "ffa") {
    const key = normUser(username);
    match.teams[key] = { label: username, members: [username], progress: {}, stamped: [Math.floor((match.gridSize * match.gridSize) / 2)] };
    saveState();
    notifyMatchPlayers(match, "<col=006600>[Bingo]</col> " + username + " joined the Free-for-All Bingo lobby!");
    return true;
  }

  const maxPerTeam = match.mode === "2v2" ? 2 : 1;
  const req = (args[0] || "").toLowerCase();
  let targetId = null;
  if (req === "teama" || req === "a") targetId = "teamA";
  else if (req === "teamb" || req === "b") targetId = "teamB";
  else {
    // Auto-balance to the smaller team with room
    const aLen = match.teams.teamA.members.length;
    const bLen = match.teams.teamB.members.length;
    if (aLen <= bLen && aLen < maxPerTeam) targetId = "teamA";
    else if (bLen < maxPerTeam) targetId = "teamB";
    else if (aLen < maxPerTeam) targetId = "teamA";
  }

  if (!targetId || match.teams[targetId].members.length >= maxPerTeam) {
    player.sendMessage("That team (or lobby) is full!");
    return true;
  }

  match.teams[targetId].members.push(username);
  saveState();
  notifyMatchPlayers(match, "<col=006600>[Bingo]</col> " + username + " joined " + match.teams[targetId].label + "!");
  return true;
}

function handleBegin(player) {
  const match = state.match;
  if (!match || match.status !== "lobby") {
    player.sendMessage("There is no Bingo lobby waiting to begin.");
    return true;
  }
  const username = player.getUsername?.() ?? "";
  if (normUser(username) !== normUser(match.creator) && !isAdmin(player)) {
    player.sendMessage("Only the lobby creator (" + match.creator + ") or an admin can begin the match.");
    return true;
  }

  if (match.mode === "ffa") {
    if (Object.keys(match.teams).length < 2) {
      player.sendMessage("Need at least 2 players to begin a Free-for-All Bingo match.");
      return true;
    }
  } else {
    const aLen = match.teams.teamA?.members.length ?? 0;
    const bLen = match.teams.teamB?.members.length ?? 0;
    if (aLen < 1 || bLen < 1) {
      player.sendMessage("Both Team A and Team B need at least 1 player before beginning.");
      return true;
    }
  }

  match.status = "active";
  match.startedAt = nowFn();
  match.endsAt = match.startedAt + match.durationMs;
  saveState();

  broadcast(
    "<col=ef1020>[News] " + (match.isOfficial ? "Monthly 100m gp " : "Practice ") +
    modeLabel(match.mode) + " Bingo has BEGUN!</col> First to a " + match.gridSize +
    "-in-a-row line (or most tiles in " + formatDuration(match.durationMs) + ") wins! Type ::bingo to view the card."
  );
  refreshOpenBoards();
  return true;
}

function handleStatus(player) {
  const mKey = monthKey();
  const officialMode = officialModeForMonth(mKey);
  const match = state.match;
  player.sendMessage(
    "<col=ff981f>[Bingo]</col> Official " + mKey + " mode: " + modeLabel(officialMode) +
    " (100m gp game-funded prize: " + (state.paidMonths[mKey] ? "Claimed by " + state.paidMonths[mKey].winner : "Available") + ")."
  );
  if (!match) {
    player.sendMessage("No active Bingo match. Use ::bingo start monthly or ::bingo start <1v1|2v2|ffa> practice.");
    return true;
  }
  const timeInfo = match.status === "active" ? formatDuration(match.endsAt - nowFn()) + " remaining" : match.status;
  player.sendMessage(
    (match.isOfficial ? "Monthly 5x5" : "Practice 3x3") + " " + modeLabel(match.mode) + " — " + timeInfo
  );
  for (const [tid, team] of Object.entries(match.teams)) {
    player.sendMessage(" - " + teamDisplayName(tid, team) + " [" + team.members.join(", ") + "]: " + (team.stamped?.length ?? 0) + "/" + match.board.length + " tiles");
  }
  return true;
}

function handleLeave(player) {
  const match = state.match;
  if (!match || match.status !== "lobby") {
    player.sendMessage("You can only leave while a Bingo match is still in the lobby.");
    return true;
  }
  const username = player.getUsername?.() ?? "";
  const tid = playerTeamId(match, username);
  if (!tid) {
    player.sendMessage("You are not in the Bingo lobby.");
    return true;
  }
  match.teams[tid].members = match.teams[tid].members.filter((m) => normUser(m) !== normUser(username));
  if (match.mode === "ffa" && match.teams[tid].members.length === 0) delete match.teams[tid];
  saveState();
  player.sendMessage("You left the Bingo lobby.");
  return true;
}

function handleEnd(player) {
  const match = state.match;
  if (!match) {
    player.sendMessage("There is no Bingo match to end.");
    return true;
  }
  const username = player.getUsername?.() ?? "";
  if (normUser(username) !== normUser(match.creator) && !isAdmin(player)) {
    player.sendMessage("Only the creator (" + match.creator + ") or an admin can end the match.");
    return true;
  }
  state.match = null;
  saveState();
  broadcast("<col=006600>[Bingo]</col> " + username + " ended the current Bingo match.");
  refreshOpenBoards();
  return true;
}

function handleCommand({ player, parts = [] }) {
  if (!isEnabled()) return false;
  checkExpiry();
  const sub = (parts[1] || "").toLowerCase();
  const args = parts.slice(2);
  if (!sub) {
    openBingoInterface(player);
    return true;
  }
  if (sub === "start") return handleStart(player, args);
  if (sub === "join") return handleJoin(player, args);
  if (sub === "begin") return handleBegin(player);
  if (sub === "status") return handleStatus(player);
  if (sub === "leave") return handleLeave(player);
  if (sub === "end") return handleEnd(player);
  player.sendMessage("Bingo commands: ::bingo, ::bingo start monthly, ::bingo start <1v1|2v2|ffa> practice, ::bingo join [teamA|teamB], ::bingo begin, ::bingo status, ::bingo leave, ::bingo end");
  return true;
}

// --- Server Hooks ---
function handleNpcDeath(event) {
  const killer = event?.killer;
  if (!isPlayer(killer)) return;
  const npcName = event?.npc?.getDefinition?.()?.getName?.() ?? event?.npc?.getName?.() ?? event?.npcName ?? "";
  if (!npcName) return;
  advanceTiles(killer, "npc-kill", { npcName });
}

function handleNpcDropsRoll(event) {
  const player = event?.player;
  if (!isPlayer(player)) return;
  const drops = Array.isArray(event?.drops) ? event.drops : [];
  for (const d of drops) {
    const itemId = Number(d?.itemId ?? d?.id ?? d?.getId?.());
    if (Number.isInteger(itemId) && itemId > 0) {
      advanceTiles(player, "npc-drop", { itemId });
    }
  }
}

function handleExperienceGained(event) {
  const player = event?.player;
  if (!isPlayer(player)) return;
  const xp = Math.floor(Number(event?.experience) || 0);
  if (xp <= 0) return;
  const skillName = normalizeSkillName(event?.skill);
  advanceTiles(player, "skill-xp", { skillName, amount: xp });
}

module.exports = {
  name: "ValBingo",
  description: "Monthly PvM, Slayer & Skilling Bingo mini-game (5x5 7-day official alternating FFA/2v2 with 100m gp game-funded prize, plus casual 3x3 practice matches) with a square Bingo card UI (::bingo).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Monthly PvM, Slayer & Skilling Bingo (::bingo)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Enables ::bingo with a 5x5 square tile grid card, monthly 100m gp game-funded alternating FFA/2v2 events, and casual 3x3 practice matches.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    loadState();
    api.registerCustomInterface(buildBingoInterface());
    api.registerCommand("bingo", handleCommand, undefined, "Open the PvM/Slayer/Skilling Bingo card or manage a match (start/join/begin/status/leave/end)");
    api.onPlayerLogin((ev) => claimPendingPayout(ev?.player));
    api.onPlayerProcess(() => {
      if (state.match?.status === "active" && nowFn() >= state.match.endsAt) checkExpiry();
    });
    api.onNpcDeath(handleNpcDeath);
    api.onExperienceGained(handleExperienceGained);
    api.onCustomEvent("npc-drops:roll", handleNpcDropsRoll);
    api.onCustomEvent("slayer:task-completed", (ev) => advanceTiles(ev?.player, "slayer-task"));
    api.onCustomEvent("slayer:on-task-kill", (ev) => advanceTiles(ev?.player, "slayer-kill"));
    api.onCustomEvent("collection-log:slot-filled", (ev) => advanceTiles(ev?.player, "clog-slot"));
  },
  _test: {
    SWITCH,
    GROUP_ID,
    COMPONENT,
    CELL_OFFSET,
    MONTHLY_PRIZE_GP,
    MONTHLY_DURATION_MS,
    PRACTICE_DURATION_MS,
    TILE_POOL,
    uid,
    cellComponent,
    isEnabled,
    monthKey,
    officialModeForMonth,
    generateBoard,
    hasBingoLine,
    checkExpiry,
    getState: () => state,
    resetState: () => { state = { match: null, paidMonths: {}, pendingPayouts: {} }; },
    setStateFile: (file) => { stateFilePath = file; },
    setNow: (fn) => { nowFn = fn; },
    loadState,
    saveState,
  },
};
