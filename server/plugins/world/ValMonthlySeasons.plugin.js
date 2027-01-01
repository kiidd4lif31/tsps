"use strict";
/**
 * Val (MAR-176 & MAR-232): Monthly Leaderboard Seasons.
 *
 * - Season 1 starts January 1, 2027, America/New_York (ET).
 * - Leaderboard only — zero account resets.
 * - Bots strictly excluded.
 * - Points from boss kills, new collection log items, skill prestiges, Boss Rush waves, and clue completions.
 * - Top 3 earn gold + Boss Mystery Boxes + Cosmetic Ornament Kit Mystery Boxes; 1st place earns permanent
 *   "Champion of <Month>" title (integrated into ::titles).
 * - Top Clue Hunter earns a Cosmetic Ornament Kit Mystery Box + permanent "Master Sleuth (<Month>)" title.
 * - Persistent atomic save file survives restarts and pays offline winners exactly once on login.
 *
 * Switch: Val:monthlySeasons (ON live outside node --test; OFF under node --test; explicit boolean wins).
 */

const fs = require("node:fs");
const path = require("node:path");

const SWITCH = "Val:monthlySeasons";
const WINDOW_SWITCH = "Val:seasonsWindow";
const SCORING_SWITCH = "Val:seasonsScoringFixes";
const CLUE_PRIZE = Object.freeze({ cosmeticBoxes: 1 });
const DEFAULT_SAVE_PATH = path.resolve(__dirname, "../../data/saves/val-monthly-seasons.json");
const SEASON_1_KEY = "2027-01";
const COINS_ID = 995;
const BOSS_MYSTERY_BOX_ID = 50007;
const COSMETIC_KIT_BOX_ID = 50053;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const POINT_VALUES = Object.freeze({
  standardBossKill: 5,
  endgameBossKill: 15,
  raidOrEchoKill: 30,
  newCollectionLogItem: 25,
  skillPrestigeStar: 100,
  bossRushWave: 10,
  bossRushHardBonus: 50,
  clueEasy: 10,
  clueMedium: 20,
  clueHard: 35,
  clueElite: 60,
  clueMaster: 100,
});

const TOP3_PRIZES = Object.freeze([
  { rank: 1, coins: 100_000_000, bmb: 5, cosmeticBoxes: 3, title: true },
  { rank: 2, coins: 50_000_000,  bmb: 3, cosmeticBoxes: 2, title: false },
  { rank: 3, coins: 25_000_000,  bmb: 2, cosmeticBoxes: 1, title: false },
]);

let api = null;
let savePath = DEFAULT_SAVE_PATH;
let clockOverride = null;
let store = null;

function isTestProcess() {
  return process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}

function isEnabled(pluginApi = api) {
  const a = pluginApi || api;
  const raw = a?.getPluginConfig?.(SWITCH, undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function isBot(player) {
  if (!player) return true;
  if (player.isBot === true) return true;
  if (typeof player.isPlayerBot === "function" ? player.isPlayerBot() === true : player.isPlayerBot === true) return true;
  if (typeof player.getAttribute === "function") {
    if (player.getAttribute("bots:bot") === true || player.getAttribute("bot:isBot") === true || player.getAttribute("bot-skip-persistence") === true) {
      return true;
    }
  }
  return false;
}

function nowDate() {
  return clockOverride ? new Date(clockOverride()) : new Date();
}

/** Returns YYYY-MM in America/New_York (ET). */
function getEtSeasonKey(date = nowDate()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value || "2027";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  return `${year}-${month}`;
}

function monthNameOf(seasonKey) {
  const m = Number(String(seasonKey).split("-")[1]) - 1;
  return MONTH_NAMES[m] || seasonKey;
}

function emptyStore() {
  return {
    version: 1,
    activeSeason: SEASON_1_KEY,
    seasons: {},
    pendingPayouts: {},   // usernameLower -> [ { id, seasonKey, reason, coins, bmb, cosmeticBoxes, titlePlain? } ]
    championTitles: {},   // usernameLower -> [ { plain, formatted, source } ]
  };
}

function loadStore() {
  if (store) return store;
  try {
    if (fs.existsSync(savePath)) {
      const parsed = JSON.parse(fs.readFileSync(savePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        store = {
          version: 1,
          activeSeason: parsed.activeSeason || SEASON_1_KEY,
          seasons: parsed.seasons || {},
          pendingPayouts: parsed.pendingPayouts || {},
          championTitles: parsed.championTitles || {},
        };
        return store;
      }
    }
  } catch { /* fallback to empty */ }
  store = emptyStore();
  return store;
}

function saveStore() {
  if (!store) return;
  try {
    fs.mkdirSync(path.dirname(savePath), { recursive: true });
    const tmp = savePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, savePath);
  } catch { /* ignore in read-only test mocks */ }
}

function ensureSeason(seasonKey) {
  const s = loadStore();
  if (!s.seasons[seasonKey]) {
    s.seasons[seasonKey] = {
      key: seasonKey,
      finalized: false,
      players: {}, // usernameLower -> { name, points, bossKills, clog, prestiges, bossRush, clues }
      winners: [],
      topClueHunter: null,
    };
  }
  return s.seasons[seasonKey];
}

function rankSeason(season) {
  return Object.entries(season.players || {})
    .map(([key, row]) => ({ key, ...row }))
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}

function rankClueHunters(season) {
  return Object.entries(season.players || {})
    .map(([key, row]) => ({ key, ...row }))
    .filter((r) => (r.clues || 0) > 0)
    .sort((a, b) => (b.clues || 0) - (a.clues || 0) || b.points - a.points || a.name.localeCompare(b.name));
}

function finalizeSeason(seasonKey) {
  const s = loadStore();
  const season = s.seasons[seasonKey];
  if (!season || season.finalized) return false;
  season.finalized = true;
  const monthName = monthNameOf(seasonKey);
  const ranked = rankSeason(season);

  for (let i = 0; i < Math.min(3, ranked.length); i++) {
    const winner = ranked[i];
    const prize = TOP3_PRIZES[i];
    const payoutId = `${seasonKey}:rank${prize.rank}`;
    const titlePlain = prize.title ? `Champion of ${monthName}` : null;
    if (!s.pendingPayouts[winner.key]) s.pendingPayouts[winner.key] = [];
    if (!s.pendingPayouts[winner.key].some((p) => p.id === payoutId)) {
      s.pendingPayouts[winner.key].push({
        id: payoutId,
        seasonKey,
        reason: `Season ${monthName} Rank #${prize.rank}`,
        coins: prize.coins,
        bmb: prize.bmb,
        cosmeticBoxes: prize.cosmeticBoxes,
        titlePlain,
      });
    }
    if (titlePlain) {
      if (!s.championTitles[winner.key]) s.championTitles[winner.key] = [];
      if (!s.championTitles[winner.key].some((t) => t.plain === titlePlain)) {
        s.championTitles[winner.key].push({
          key: `season-${seasonKey}-champ`,
          plain: titlePlain,
          formatted: `<col=ffd700>${titlePlain}</col>`,
          source: `Monthly Season (${seasonKey} #1)`,
        });
      }
    }
    season.winners.push({ rank: prize.rank, name: winner.name, points: winner.points });
  }

  // Top Clue Hunter cosmetic reward
  const clueRanked = rankClueHunters(season);
  if (clueRanked.length > 0) {
    const topCluer = clueRanked[0];
    const cluePayoutId = `${seasonKey}:topClueHunter`;
    const clueTitle = `Master Sleuth (${monthName})`;
    if (!s.pendingPayouts[topCluer.key]) s.pendingPayouts[topCluer.key] = [];
    if (!s.pendingPayouts[topCluer.key].some((p) => p.id === cluePayoutId)) {
      s.pendingPayouts[topCluer.key].push({
        id: cluePayoutId,
        seasonKey,
        reason: `Season ${monthName} Top Clue Hunter (${topCluer.clues} clues)`,
        coins: 0,
        bmb: 0,
        cosmeticBoxes: CLUE_PRIZE.cosmeticBoxes,
        titlePlain: clueTitle,
      });
    }
    if (!s.championTitles[topCluer.key]) s.championTitles[topCluer.key] = [];
    if (!s.championTitles[topCluer.key].some((t) => t.plain === clueTitle)) {
      s.championTitles[topCluer.key].push({
        key: `season-${seasonKey}-clues`,
        plain: clueTitle,
        formatted: `<col=55ccff>${clueTitle}</col>`,
        source: `Monthly Season (${seasonKey} Top Clue Hunter)`,
      });
    }
    season.topClueHunter = { name: topCluer.name, clues: topCluer.clues };
  }

  saveStore();
  return true;
}

/** Checks if the ET calendar month rolled past activeSeason and finalizes finished seasons once. */
function checkRollover(date = nowDate()) {
  if (!isEnabled()) return false;
  const currentKey = getEtSeasonKey(date);
  if (currentKey < SEASON_1_KEY) return false; // Pre-Season 1 (before Jan 1, 2027 ET)
  const s = loadStore();
  let rolled = false;
  for (const key of Object.keys(s.seasons)) {
    if (key < currentKey && !s.seasons[key].finalized) {
      if (finalizeSeason(key)) rolled = true;
    }
  }
  if (s.activeSeason < currentKey) {
    s.activeSeason = currentKey;
    ensureSeason(currentKey);
    saveStore();
    rolled = true;
  }
  return rolled;
}

function giveItemOrBank(player, itemId, amount) {
  if (!player || !amount || amount <= 0) return;
  const inv = player.getInventory?.();
  const def = api?.core?.ItemDefinition?.forId?.(itemId);
  const stackable = Boolean(def?.isStackable?.());
  const fits = inv && (stackable ? (inv.contains?.(itemId) || inv.getFreeSlots?.() >= 1) : (inv.getFreeSlots?.() >= amount));
  if (fits && typeof inv.add === "function") {
    inv.add(itemId, amount);
    return;
  }
  const bank = player.getBank?.(0);
  if (bank && typeof bank.add === "function") {
    bank.add(itemId, amount);
  }
}

/** Pays any pending season payouts for a player exactly once (idempotent across restarts). */
function claimPendingPayouts(player) {
  if (!isEnabled() || !player || isBot(player)) return 0;
  const username = String(player.getUsername?.() || "").trim();
  if (!username) return 0;
  const key = username.toLowerCase();
  const s = loadStore();
  const pending = s.pendingPayouts[key];
  if (!Array.isArray(pending) || pending.length === 0) return 0;

  // Clear and persist BEFORE delivering so a crash can never double-pay
  delete s.pendingPayouts[key];
  saveStore();

  for (const p of pending) {
    if (p.coins > 0) giveItemOrBank(player, COINS_ID, p.coins);
    if (p.bmb > 0) giveItemOrBank(player, BOSS_MYSTERY_BOX_ID, p.bmb);
    if (p.cosmeticBoxes > 0) giveItemOrBank(player, COSMETIC_KIT_BOX_ID, p.cosmeticBoxes);
    player.sendMessage?.(`<col=ffd700>[Monthly Season] Paid reward for ${p.reason}!${p.titlePlain ? " Permanent title unlocked: " + p.titlePlain : ""}</col>`);
  }
  return pending.length;
}

function addPoints(player, category, amount, extraClues = 0, date = nowDate()) {
  if (!isEnabled() || !player || isBot(player) || amount <= 0) return false;
  const currentKey = getEtSeasonKey(date);
  if (currentKey < SEASON_1_KEY) return false; // Season 1 starts Jan 1, 2027 ET
  checkRollover(date);

  const username = String(player.getUsername?.() || "").trim();
  if (!username) return false;
  const key = username.toLowerCase();
  const season = ensureSeason(currentKey);
  if (!season.players[key]) {
    season.players[key] = { name: username, points: 0, bossKills: 0, clog: 0, prestiges: 0, bossRush: 0, clues: 0 };
  }
  const row = season.players[key];
  row.name = username;
  row.points += amount;
  if (category === "bossKills") row.bossKills += 1;
  else if (category === "clog") row.clog += 1;
  else if (category === "prestiges") row.prestiges += 1;
  else if (category === "bossRush") row.bossRush += 1;
  else if (category === "clues") row.clues += Math.max(1, extraClues);
  saveStore();
  return true;
}

function getUnlockedSeasonTitles(player) {
  const username = String(player?.getUsername?.() || "").trim().toLowerCase();
  if (!username) return [];
  const s = loadStore();
  return Array.isArray(s.championTitles[username]) ? s.championTitles[username].map((t) => ({ ...t })) : [];
}

function handleSeasonChatCommand({ player }) {
  if (!isEnabled()) {
    player.sendMessage?.("Monthly Leaderboard Seasons are currently disabled.");
    return;
  }
  checkRollover();
  const currentKey = getEtSeasonKey();
  if (currentKey < SEASON_1_KEY) {
    player.sendMessage?.("<col=ffd700>Season 1 begins January 1, 2027 (ET)! Earn points from boss kills, new Collection Log items, prestiges, Boss Rush, and clues.</col>");
    return;
  }
  const season = ensureSeason(currentKey);
  const ranked = rankSeason(season);
  player.sendMessage?.(`<col=ffd700>=== Monthly Season: ${monthNameOf(currentKey)} (${currentKey}) ===</col>`);
  if (ranked.length === 0) {
    player.sendMessage?.("No points recorded yet this season.");
  } else {
    for (let i = 0; i < Math.min(10, ranked.length); i++) {
      const r = ranked[i];
      player.sendMessage?.(`#${i + 1} ${r.name} — ${r.points} pts (Bosses: ${r.bossKills}, CLog: ${r.clog}, Clues: ${r.clues})`);
    }
  }
}

// --- Corrected scoring (Val:seasonsScoringFixes) ----------------------------------------------
function isScoringFixesEnabled(pluginApi = api) {
  const raw = (pluginApi || api)?.getPluginConfig?.(SCORING_SWITCH, undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

const RAID_AREA_CLASSES = new Set(["TombsOfAmascutArea", "TheatreOfBloodArea", "TheatreArea"]);
// Nex and both Nightmares report credited players separately; their loot rolls are not kills.
const COMPLETION_ENDGAME_BOSSES = new Set(["nex", "the nightmare", "nightmare", "nightmare, the", "phosani's nightmare"]);
// The Boss Token shop's endgame tier, plus Zulrah and Vorkath for Seasons only.
let endgameNames = null;
function getEndgameNames() {
  if (!endgameNames) {
    const shop = require("./ValBossRewardShop.plugin");
    endgameNames = new Set([...shop.ENDGAME_BOSS_NAMES, "zulrah", "vorkath"]);
  }
  return endgameNames;
}

function npcName(npc) {
  return String(npc?.getDefinition?.()?.getName?.() ?? npc?.getName?.() ?? "").toLowerCase().replace(/\u2019/g, "'");
}

function inSeparateActivity(entity) {
  if (!entity) return false;
  if (entity.__toaRoom || entity.__tobRoom || entity.__valRaidNpc || entity.__valBossRush) return true;
  for (const area of [entity.getPrivateArea?.(), entity.getArea?.()]) {
    if (area && (area.isBossRushInstance || RAID_AREA_CLASSES.has(area.constructor?.name))) return true;
  }
  return false;
}

function uniquePlayers(players) {
  const seen = new Set();
  return players.filter((p) => {
    if (!p) return false;
    const key = String(p.getUsername?.() || "").trim().toLowerCase() || p;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// --- Scrollable Monthly Seasons window (native quest journal 119) -----------------------------
const JOURNAL_GROUP = 119;
const journalId = (child) => (JOURNAL_GROUP << 16) | child;
const JOURNAL_TITLE = journalId(5);
const JOURNAL_CLOSE = journalId(8);
const JOURNAL_SWITCH = journalId(9);
const JOURNAL_BACK = journalId(10);
const JOURNAL_FIRST_LINE = 11;
const JOURNAL_LINE_COUNT = 210;
const JOURNAL_LINES_VARP = 4398;
const FLOATER_OVERLAY = (161 << 16) | 18;
const WINDOW_TOP_PLAYERS = 20;
const WINDOW_WIDTH = 52;
const WC = { head: "000080", title: "800000", section: "000080", text: "000000", self: "006000", sub: "5a5a5a" };
const WINDOW_INDENT = "    ";
// Cache script 600: [horizontal alignment, vertical alignment, line height, component].
// The cache draws the journal title on the left and centers every body line.
const SET_TEXT_ALIGN = 600;
const hiscoresLinks = new WeakMap();
// player -> body lines changed by Seasons. Reopening journal 119 keeps its widgets loaded.
const seasonsAlignment = new WeakMap();

function restoreJournalAlignment(player) {
  const count = seasonsAlignment.get(player);
  if (count === undefined) return;
  seasonsAlignment.delete(player);
  const sender = player?.getPacketSender?.();
  if (!sender?.sendInterfaceScript) return;
  sender.sendInterfaceScript(SET_TEXT_ALIGN, [0, 0, 0, JOURNAL_TITLE]);
  for (let i = 0; i < count; i++) sender.sendInterfaceScript(SET_TEXT_ALIGN, [1, 0, 0, journalId(JOURNAL_FIRST_LINE + i)]);
}

function isWindowEnabled(pluginApi = api) {
  const raw = (pluginApi || api)?.getPluginConfig?.(WINDOW_SWITCH, undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function monthStartEt(year, month) {
  // ET midnight is 04:00 UTC during daylight time and 05:00 UTC during standard time.
  for (const hour of [4, 5]) {
    const candidate = new Date(Date.UTC(year, month - 1, 1, hour));
    const etHour = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23",
    }).format(candidate);
    if (Number(etHour) === 0) return candidate;
  }
  return new Date(Date.UTC(year, month - 1, 1, 5));
}

function formatRemaining(ms) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return days + "d " + hours + "h " + minutes + "m";
  if (hours > 0) return hours + "h " + minutes + "m";
  return minutes + "m";
}

function num(n) { return Number(n || 0).toLocaleString("en-US"); }
function plural(n, one, many = one + "s") { return num(n) + " " + (Number(n) === 1 ? one : many); }
function safeName(name) { return String(name ?? "Unknown").replace(/[<>]/g, "").replace(/[\r\n]/g, "").slice(0, 20); }
function formatCoins(coins) {
  if (coins >= 1000000 && coins % 1000000 === 0) return coins / 1000000 + "M coins";
  return num(coins) + " coins";
}

function buildSeasonWindow(player) {
  const date = nowDate();
  const currentKey = getEtSeasonKey(date);
  const preSeason = currentKey < SEASON_1_KEY;
  const key = preSeason ? SEASON_1_KEY : currentKey;
  const [year, month] = key.split("-").map(Number);
  const monthName = monthNameOf(key);
  const seasonNumber = (year - 2027) * 12 + month;
  const title = "Season " + seasonNumber + " - " + monthName + " " + year;
  const lines = [];

  const add = (text, color = WC.text, indent = "") => {
    if (text === "") { lines.push(""); return; }
    const words = String(text).split(/\s+/).filter(Boolean);
    let current = indent;
    for (const word of words) {
      if (current.trim() && (current + " " + word).length > WINDOW_WIDTH) {
        lines.push("<col=" + color + ">" + current + "</col>");
        current = indent + word;
      } else {
        current += (current.trim() ? " " : "") + word;
      }
    }
    if (current.trim()) lines.push("<col=" + color + ">" + current + "</col>");
  };
  const section = (text) => {
    if (lines.length) lines.push("");
    add(text, WC.head);
  };
  const breakdown = (row) => {
    const r = row || {};
    add("Bosses: " + num(r.bossKills) + " | CLog: " + num(r.clog) + " | Clues: " + num(r.clues), WC.sub, WINDOW_INDENT);
    add("Prestiges: " + num(r.prestiges) + " | Boss Rush: " + num(r.bossRush), WC.sub, WINDOW_INDENT);
  };

  if (preSeason) {
    const start = monthStartEt(2027, 1);
    add("Season 1 has not started yet.", WC.section);
    add("Starts January 1, 2027 at 12:00 AM ET (in " + formatRemaining(start.getTime() - date.getTime()) + ").");
  } else {
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    const end = monthStartEt(nextYear, nextMonth);
    add("Time left: " + formatRemaining(end.getTime() - date.getTime()), WC.section);
    add("Ends " + MONTH_NAMES[nextMonth - 1] + " 1, " + nextYear + " at 12:00 AM ET.");
  }

  const empty = { key, players: {} };
  const season = preSeason ? empty : (loadStore().seasons?.[key] || empty);
  const liveBots = new Set();
  try {
    const world = typeof api?.getWorld === "function" ? api.getWorld() : api?.core?.World;
    world?.getPlayers?.()?.forEach?.((p) => {
      if (p && isBot(p)) {
        const name = String(p.getUsername?.() || "").trim().toLowerCase();
        if (name) liveBots.add(name);
      }
    });
  } catch { /* offline or mock world */ }
  // addPoints already excludes bots. Also hide any currently online bot in the displayed list.
  const visible = liveBots.size ? {
    ...season,
    players: Object.fromEntries(Object.entries(season.players || {}).filter(([k]) => !liveBots.has(k.toLowerCase()))),
  } : season;
  const ranked = rankSeason(visible);
  const clueRanked = rankClueHunters(visible);
  const viewer = String(player?.getUsername?.() || "").trim().toLowerCase();

  section("Your standing");
  if (isBot(player)) {
    add("Bots are not included in Monthly Seasons.");
  } else {
    const index = ranked.findIndex((r) => r.key === viewer);
    if (index >= 0) {
      add("#" + (index + 1) + " of " + num(ranked.length) + " - " + plural(ranked[index].points, "point"), WC.self);
      breakdown(ranked[index]);
    } else {
      add("You are not ranked yet - 0 points.");
      breakdown(null);
    }
  }

  section("Leaderboard");
  if (preSeason) {
    add("No players are ranked before Season 1 begins.");
  } else if (!ranked.length) {
    add("No points recorded yet this season.");
    add("Be the first to score and claim #1!");
  } else {
    const shown = Math.min(WINDOW_TOP_PLAYERS, ranked.length);
    for (let i = 0; i < shown; i++) {
      const r = ranked[i];
      const self = !isBot(player) && r.key === viewer;
      add("#" + (i + 1) + " " + safeName(r.name) + (self ? " (you)" : "") + " - " + plural(r.points, "point"), self ? WC.self : WC.section);
      breakdown(r);
    }
    if (ranked.length > shown) add("Showing the top " + shown + " of " + num(ranked.length) + " players.", WC.sub);
  }

  section("Top Clue Hunter");
  if (clueRanked.length) {
    const c = clueRanked[0];
    add(safeName(c.name) + " - " + plural(c.clues, "clue") + " completed", WC.section);
  } else {
    add("No clues completed yet this season.");
  }

  section(monthName + " prizes");
  const ordinal = ["1st", "2nd", "3rd"];
  for (const prize of TOP3_PRIZES) {
    add((ordinal[prize.rank - 1] || "#" + prize.rank) + " place: " + formatCoins(prize.coins), WC.section);
    const items = [];
    if (prize.bmb) items.push(plural(prize.bmb, "Boss Mystery Box", "Boss Mystery Boxes"));
    if (prize.cosmeticBoxes) items.push(plural(prize.cosmeticBoxes, "Ornament Kit box", "Ornament Kit boxes"));
    for (const item of items) add(item, WC.text, WINDOW_INDENT);
    if (prize.title) add("Permanent title: Champion of " + monthName, WC.text, WINDOW_INDENT);
  }
  add("Top Clue Hunter:", WC.section);
  add(plural(CLUE_PRIZE.cosmeticBoxes, "Ornament Kit box", "Ornament Kit boxes"), WC.text, WINDOW_INDENT);
  add("Permanent title: Master Sleuth (" + monthName + ")", WC.text, WINDOW_INDENT);
  add("Offline winners get prizes at their next login.", WC.sub);

  section("How to earn points");
  const p = POINT_VALUES;
  add("Boss kill (150+ HP monster): " + p.standardBossKill + " points");
  if (isScoringFixesEnabled()) add("Endgame boss kill: " + p.endgameBossKill + " points");
  add("ToB, ToA or Echo boss: " + p.raidOrEchoKill + " points");
  add("New Collection Log item: " + p.newCollectionLogItem + " points");
  add("Skill prestige: " + p.skillPrestigeStar + " points");
  add("Boss Rush wave: " + p.bossRushWave + " points, +" + p.bossRushHardBonus + " on hard mode" + (isScoringFixesEnabled() ? " per wave" : ""));
  add("Clues:");
  add("Easy " + p.clueEasy + " | Medium " + p.clueMedium + " | Hard " + p.clueHard, WC.text, WINDOW_INDENT);
  add("Elite " + p.clueElite + " | Master " + p.clueMaster, WC.text, WINDOW_INDENT);
  add("Leaderboard resets monthly. Bots are excluded.", WC.sub);

  return { title, lines: lines.slice(0, JOURNAL_LINE_COUNT) };
}

function openSeasonWindow(player) {
  const sender = player?.getPacketSender?.();
  if (!sender?.sendSubInterface || !sender?.sendString || !sender?.sendInterfaceScript) return false;
  if (!isWindowEnabled() || !isEnabled()) return false;
  try {
    checkRollover();
    const view = buildSeasonWindow(player);
    const updater = player.getFrameUpdater?.();
    const setText = (uid, text) => {
      updater?.clear?.(uid);
      sender.sendString(text, uid);
    };
    sender.sendConfig?.(JOURNAL_LINES_VARP, view.lines.length);
    sender.sendSubInterface(FLOATER_OVERLAY, JOURNAL_GROUP, 0);
    sender.sendInterfaceFlagsRange?.(JOURNAL_CLOSE, -1, -1, 1 << 1);
    sender.sendInterfaceScript(5240, []);
    sender.sendInterfaceDisplayState?.(JOURNAL_SWITCH, true);
    sender.sendInterfaceDisplayState?.(JOURNAL_BACK, true);
    setText(JOURNAL_TITLE, "<col=" + WC.title + ">" + view.title + "</col>");
    view.lines.forEach((line, i) => setText(journalId(JOURNAL_FIRST_LINE + i), line));
    seasonsAlignment.set(player, view.lines.length);
    sender.sendInterfaceScript(SET_TEXT_ALIGN, [1, 1, 0, JOURNAL_TITLE]);
    view.lines.forEach((line, i) => sender.sendInterfaceScript(SET_TEXT_ALIGN, [0, 0, 0, journalId(JOURNAL_FIRST_LINE + i)]));
    sender.sendInterfaceScript(2523, [0, view.lines.length]);
    return true;
  } catch (error) {
    console.warn("[Monthly Seasons] Could not open the seasons window:", error?.message || error);
    return false;
  }
}

function handleSeasonCommand(event) {
  const { player } = event;
  if (isEnabled() && isWindowEnabled() && openSeasonWindow(player)) return true;
  return handleSeasonChatCommand(event);
}

function hiscoresWindowAvailable() {
  return isEnabled() && isWindowEnabled();
}

const HISCORES_HINT = "Type ::season to open the Monthly Seasons window.";

function offerSeasonsFromHiscores({ player } = {}) {
  if (!player || isBot(player) || !hiscoresWindowAvailable()) return;
  if (typeof api?.sendMultiChatboxPrompt !== "function" || player.getDialogueManager?.()?.isActive?.()) {
    player.sendMessage?.(HISCORES_HINT);
    return;
  }
  const shown = api.sendMultiChatboxPrompt(
    player,
    "Would you also like to view Monthly Seasons?",
    "Open Monthly Seasons",
    () => { if (hiscoresWindowAvailable()) handleSeasonCommand({ player }); },
    "No thanks",
    () => {}
  );
  if (shown === false) player.sendMessage?.(HISCORES_HINT);
}

function attachHiscoresLink(event) {
  const { player } = event || {};
  if (!player || !hiscoresWindowAvailable()) return;
  const sender = player.getPacketSender?.();
  if (!sender?.sendInterfaceActions || !sender?.sendInterfaceFlagsRange || !sender?.sendString) return;
  event.lines = ["<col=" + WC.head + ">[ Click here to open Monthly Seasons ]</col>", ""];
}

function enableHiscoresLink(event) {
  const { player, line, component } = event || {};
  if (!player || !Number.isInteger(component) || !hiscoresWindowAvailable()) return;
  const sender = player.getPacketSender?.();
  if (!sender?.sendInterfaceActions || !sender?.sendInterfaceFlagsRange || !sender?.sendString) return;
  try {
    player.getFrameUpdater?.()?.clear?.(component);
    sender.sendString(line, component);
    sender.sendInterfaceActions(component, ["Open Monthly Seasons"]);
    sender.sendInterfaceFlagsRange(component, -1, -1, 1 << 1);
    hiscoresLinks.set(player, { component, line, mount: sender.getSubInterfaceAt?.(FLOATER_OVERLAY) });
  } catch { /* ::season remains available */ }
}

function clickHiscoresLink(event) {
  const player = event?.player;
  const link = player && hiscoresLinks.get(player);
  if (!link || event.buttonId !== link.component || !hiscoresWindowAvailable()) return false;
  const sender = player.getPacketSender?.();
  const mount = sender?.getSubInterfaceAt?.(FLOATER_OVERLAY);
  const cached = player.getFrameUpdater?.()?.interfaceTextMap?.get(link.component);
  hiscoresLinks.delete(player);
  if ((link.mount && mount !== link.mount) || (cached && cached.currentState !== link.line)) return false;
  sender?.sendInterfaceFlagsRange?.(link.component, -1, -1, 0);
  sender?.sendInterfaceActions?.(link.component, []);
  handleSeasonCommand({ player });
  return true;
}

module.exports = {
  name: "ValMonthlySeasons",
  description: "Monthly Leaderboard Seasons starting Jan 1, 2027 ET (no account resets, bots excluded, restart-safe rollover with offline winner payouts and permanent Champion titles).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Monthly Leaderboard Seasons",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Tracks monthly seasonal points from boss kills, new Collection Log items, prestiges, Boss Rush, and clues, with Top 3 prizes and permanent Champion titles.",
    },
    [SCORING_SWITCH]: {
      type: "boolean",
      label: "Monthly Seasons corrected scoring",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Awards Seasons points for Boss Rush waves, new Collection Log items, skill prestiges, Tombs of Amascut completions and endgame boss kills, and counts each kill only once.",
    },
    [WINDOW_SWITCH]: {
      type: "boolean",
      label: "Monthly Seasons popup window",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Opens a scrollable Monthly Seasons window from ::season and the hiscores. When off, ::season prints the leaderboard in chat.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onServerStartup(() => {
      if (!isEnabled()) return;
      loadStore();
      checkRollover();
    });
    pluginApi.onPlayerLogin?.(({ player }) => {
      if (!isEnabled() || !player || isBot(player)) return;
      checkRollover();
      claimPendingPayouts(player);
    });
    pluginApi.onCustomEvent("val:titles:collect", (ev) => {
      if (!isEnabled() || !ev?.player || !Array.isArray(ev.titles)) return;
      for (const t of getUnlockedSeasonTitles(ev.player)) ev.titles.push(t);
    });
    pluginApi.onCustomEvent("val:season:points", (ev) => {
      if (!ev?.player || !ev?.points) return;
      addPoints(ev.player, ev.category || "bossKills", ev.points, ev.clues || 0);
    });
    pluginApi.onCustomEvent("npc-drops:roll", (ev) => {
      if (!isEnabled() || !ev?.player || ev.echo || ev.countKill === false) return;
      const maxHp = Number(ev.npc?.getDefinition?.()?.getHitpoints?.() ?? ev.npc?.getMaxHitpoints?.() ?? 0);
      if (isScoringFixesEnabled(pluginApi)) {
        const npc = ev.npc;
        // Raids, Echo encounters and Boss Rush award their own points on completion.
        if (npc?.getAttribute?.("echo-boss:encounter") || npc?.__ggRoof?.echo) return;
        if (inSeparateActivity(npc) || inSeparateActivity(ev.player)) return;
        const name = npcName(npc);
        if (COMPLETION_ENDGAME_BOSSES.has(name)) return;
        if (name && getEndgameNames().has(name)) {
          addPoints(ev.player, "bossKills", POINT_VALUES.endgameBossKill);
          return;
        }
      }
      if (maxHp >= 150) addPoints(ev.player, "bossKills", POINT_VALUES.standardBossKill);
    });
    pluginApi.onCustomEvent("combat-achievements:kill", (ev) => {
      if (!isEnabled() || !isScoringFixesEnabled(pluginApi) || !ev?.player) return;
      const name = String(ev.monster || "").toLowerCase().replace(/\u2019/g, "'");
      if (!COMPLETION_ENDGAME_BOSSES.has(name)) return;
      if (ev.echo || ev.npc?.getAttribute?.("echo-boss:encounter") || inSeparateActivity(ev.player)) return;
      addPoints(ev.player, "bossKills", POINT_VALUES.endgameBossKill);
    });
    pluginApi.onCustomEvent("boss-rush:wave-cleared", (ev) => {
      if (!isEnabled() || !isScoringFixesEnabled(pluginApi) || !Array.isArray(ev?.players)) return;
      const points = POINT_VALUES.bossRushWave + (ev.hardMode ? POINT_VALUES.bossRushHardBonus : 0);
      for (const p of uniquePlayers(ev.players)) addPoints(p, "bossRush", points);
    });
    pluginApi.onCustomEvent("collection-log:slot-filled", (ev) => {
      // Silent entries are login re-syncs (pets) or backfills, not newly earned items.
      if (!isEnabled() || !isScoringFixesEnabled(pluginApi) || !ev?.player || ev.silent) return;
      addPoints(ev.player, "clog", POINT_VALUES.newCollectionLogItem);
    });
    pluginApi.onCustomEvent("val:season:skill-prestige", (ev) => {
      if (!isEnabled() || !isScoringFixesEnabled(pluginApi) || !ev?.player) return;
      addPoints(ev.player, "prestiges", POINT_VALUES.skillPrestigeStar);
    });
    pluginApi.onCustomEvent("echo-boss:credited", (ev) => {
      if (ev?.player) addPoints(ev.player, "bossKills", POINT_VALUES.raidOrEchoKill);
    });
    pluginApi.onCustomEvent("tob:completed", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      for (const p of (isScoringFixesEnabled(pluginApi) ? uniquePlayers(players) : players)) addPoints(p, "bossKills", POINT_VALUES.raidOrEchoKill);
    });
    pluginApi.onCustomEvent("toa:raid-won", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      if (isScoringFixesEnabled(pluginApi) && !Array.isArray(ev?.players) && !ev?.player && Array.isArray(ev?.raid?.players)) {
        for (const p of uniquePlayers(ev.raid.players)) addPoints(p, "bossKills", POINT_VALUES.raidOrEchoKill);
        return;
      }
      for (const p of (isScoringFixesEnabled(pluginApi) ? uniquePlayers(players) : players)) addPoints(p, "bossKills", POINT_VALUES.raidOrEchoKill);
    });
    pluginApi.onCustomEvent("collection-log:unlocked", (ev) => {
      if (ev?.player) addPoints(ev.player, "clog", POINT_VALUES.newCollectionLogItem);
    });
    pluginApi.onCustomEvent("prestige:completed", (ev) => {
      if (ev?.player) addPoints(ev.player, "prestiges", POINT_VALUES.skillPrestigeStar);
    });
    pluginApi.onCustomEvent("clue:completed", (ev) => {
      if (!ev?.player) return;
      const tier = String(ev.tier || "easy").toLowerCase();
      const pts = tier === "master" ? POINT_VALUES.clueMaster
        : tier === "elite" ? POINT_VALUES.clueElite
        : tier === "hard" ? POINT_VALUES.clueHard
        : tier === "medium" ? POINT_VALUES.clueMedium
        : POINT_VALUES.clueEasy;
      addPoints(ev.player, "clues", pts, 1);
    });

    pluginApi.onCustomEvent("val:season:open", (ev) => {
      if (!ev?.player || !hiscoresWindowAvailable()) return;
      ev.handled = true;
      handleSeasonCommand({ player: ev.player });
    });
    pluginApi.onCustomEvent("val:season:hiscores-opened", offerSeasonsFromHiscores);
    pluginApi.onCustomEvent("val:season:hiscores-link", attachHiscoresLink);
    pluginApi.onCustomEvent("val:season:hiscores-link-open", enableHiscoresLink);
    pluginApi.onCustomEvent("interface:opened", (ev) => {
      if (ev?.player && (ev.groupId === JOURNAL_GROUP || ev.targetUid === FLOATER_OVERLAY)) hiscoresLinks.delete(ev.player);
      // Other windows share journal 119. Restore its native alignment before they write to it;
      // Seasons applies its own alignment after mounting.
      if (ev?.player && ev.groupId === JOURNAL_GROUP) restoreJournalAlignment(ev.player);
      else if (ev?.player && ev.targetUid === FLOATER_OVERLAY) seasonsAlignment.delete(ev.player);
    });
    pluginApi.onCustomEvent("interface:closed", (ev) => {
      if (ev?.player && ev.interfaceId === JOURNAL_GROUP) {
        hiscoresLinks.delete(ev.player);
        seasonsAlignment.delete(ev.player);
      }
    });
    pluginApi.onInterfaceActionButton?.([journalId(JOURNAL_FIRST_LINE), journalId(JOURNAL_FIRST_LINE + 1)], clickHiscoresLink);
    pluginApi.onInterfaceActionButton?.(JOURNAL_CLOSE, (event) => {
      if (!isWindowEnabled()) return false;
      const sender = event.player?.getPacketSender?.();
      if (!sender?.closeSubInterface) return false;
      sender.closeSubInterface(FLOATER_OVERLAY);
      return true;
    });

    pluginApi.registerCommand("season", handleSeasonCommand, undefined, "View current Monthly Season leaderboard");
    pluginApi.registerCommand("seasons", handleSeasonCommand, undefined, "View current Monthly Season leaderboard");
    pluginApi.registerCommand("leaderboard", handleSeasonCommand, undefined, "View current Monthly Season leaderboard");
  },
  SWITCH,
  WINDOW_SWITCH,
  SCORING_SWITCH,
  isScoringFixesEnabled,
  CLUE_PRIZE,
  isWindowEnabled,
  buildSeasonWindow,
  SEASON_1_KEY,
  POINT_VALUES,
  TOP3_PRIZES,
  isEnabled,
  getEtSeasonKey,
  addPoints,
  checkRollover,
  finalizeSeason,
  claimPendingPayouts,
  getUnlockedSeasonTitles,
  _test: {
    setApi(v) { api = v; },
    setSavePath(p) { savePath = p; store = null; },
    setClock(fn) { clockOverride = fn; },
    reset() { store = null; clockOverride = null; },
    getStore() { return loadStore(); },
  },
};
