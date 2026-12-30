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
        cosmeticBoxes: 1,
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

function handleSeasonCommand({ player }) {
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
      if (maxHp >= 150) addPoints(ev.player, "bossKills", POINT_VALUES.standardBossKill);
    });
    pluginApi.onCustomEvent("echo-boss:credited", (ev) => {
      if (ev?.player) addPoints(ev.player, "bossKills", POINT_VALUES.raidOrEchoKill);
    });
    pluginApi.onCustomEvent("tob:completed", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      for (const p of players) addPoints(p, "bossKills", POINT_VALUES.raidOrEchoKill);
    });
    pluginApi.onCustomEvent("toa:raid-won", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      for (const p of players) addPoints(p, "bossKills", POINT_VALUES.raidOrEchoKill);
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

    pluginApi.registerCommand("season", handleSeasonCommand, undefined, "View current Monthly Season leaderboard");
    pluginApi.registerCommand("seasons", handleSeasonCommand, undefined, "View current Monthly Season leaderboard");
    pluginApi.registerCommand("leaderboard", handleSeasonCommand, undefined, "View current Monthly Season leaderboard");
  },
  SWITCH,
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
