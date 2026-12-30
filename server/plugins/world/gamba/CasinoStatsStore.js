"use strict";

/**
 * Val (Dec 30, 2026): Bounded, atomic server-side Casino Stats, Round History,
 * Personal Daily Loss Limit / Self-Pause, Session Win/Loss, Mute preference,
 * and Daily Per-Game GP In/Out Tracking (no PvP fee).
 */

const fs = require("node:fs");
const path = require("node:path");
const Currency = require("./CasinoCurrency");

const DEFAULT_STORE_PATH = path.resolve(__dirname, "../../../data/saves/val-casino-stats.json");
const MAX_HISTORY_RECORDS = 500;
const MAX_PLAYER_HISTORY_RETURN = 50;
const MAX_ADMIN_HISTORY_RETURN = 100;
const MAX_DAILY_DAYS_KEPT = 30;
const MAX_PLAYER_LIMIT_ENTRIES = 2000;
const MAX_PAUSE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days max self-pause
const MAX_LOSS_LIMIT_GP = 100_000_000_000; // 100B GP sanity cap

// Transparent odds, payouts & house edge reference shown in both modals
const CASINO_ODDS_INFO = Object.freeze([
  { game: "Blackjack", payouts: "Win 1:1 · Blackjack 3:2 · Split & Double supported", houseEdge: "~0.5% (Dealer stands on all 17s)" },
  { game: "European Roulette", payouts: "Straight 35:1 · Split 17:1 · Street 11:1 · Corner 8:1 · Dozen/Col 2:1 · Even-Money 1:1", houseEdge: "2.70% (Single-Zero 37 pockets)" },
  { game: "Three Card Poker", payouts: "Ante/Play 1:1 (Q-high+ qualifies) · Ante Bonus up to 5:1 · Pair Plus up to 40:1", houseEdge: "~3.37% Ante · ~7.28% Pair Plus" },
  { game: "House Dice (55x2)", payouts: "Roll 55–100 wins 2x (1:1 profit) · Roll 1–54 loses", houseEdge: "8.00% (46% win chance)" },
  { game: "House Flower Poker", payouts: "Best 5-flower poker hand wins 2x (1:1 profit) · Ties replant free", houseEdge: "0.00% (Fair RNG, ties replant; 5 Mithril seeds/game)" },
  { game: "PvP Hold'em / Dice / Flower Poker", payouts: "100% of pot to winner · Server-escrowed", houseEdge: "0.00% (No PvP fee)" },
]);

let storePath = DEFAULT_STORE_PATH;
function isNodeTestRunner() {
  return process.execArgv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}
let persistEnabled = !isNodeTestRunner();

// Persisted state
let state = {
  version: 1,
  history: [],          // [{ ts, player, game, wager, payout, net, summary }]
  daily: {},            // { "YYYY-MM-DD": { [game]: { rounds, gpIn, gpOut, netHouse } } }
  playerLimits: {},     // { [playerKey]: { dailyLossLimitGp, pauseUntilMs, muted, dailyLoss: { day, netLossGp } } }
};

// Ephemeral per-session stats (cleared on logout / reset)
const sessionStats = new Map(); // playerKey -> { rounds, wagered, returned, net, startedAt }

function todayKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isAdminOrOwner(player) {
  if (!player) return false;
  try {
    const rights = typeof player.getRights === "function" ? player.getRights() : player.rights;
    if (!rights) return false;
    if (typeof rights === "number") return rights >= 2;
    if (typeof rights.getId === "function" && Number(rights.getId()) >= 2) return true;
    const name = String(
      typeof rights.name === "function" ? rights.name() : (rights.name ?? rights.toString?.() ?? ""),
    ).toUpperCase();
    return name.includes("ADMIN") || name.includes("OWNER") || name.includes("DEV");
  } catch {
    return false;
  }
}

function getOrCreateLimitRecord(key, nowMs = Date.now()) {
  const day = todayKey(nowMs);
  let rec = state.playerLimits[key];
  if (!rec || typeof rec !== "object") {
    rec = {
      dailyLossLimitGp: 0,
      pauseUntilMs: 0,
      muted: false,
      dailyLoss: { day, netLossGp: 0 },
    };
    state.playerLimits[key] = rec;
    // Prune oldest inactive entries if map grows beyond cap
    const keys = Object.keys(state.playerLimits);
    if (keys.length > MAX_PLAYER_LIMIT_ENTRIES) {
      for (const k of keys.slice(0, keys.length - MAX_PLAYER_LIMIT_ENTRIES)) {
        if (k !== key) delete state.playerLimits[k];
      }
    }
  }
  if (!rec.dailyLoss || rec.dailyLoss.day !== day) {
    rec.dailyLoss = { day, netLossGp: 0 };
  }
  if (!rec.dailySoloHoldemWin || rec.dailySoloHoldemWin.day !== day) {
    rec.dailySoloHoldemWin = { day, netProfitGp: 0 };
  }
  return rec;
}

function saveAtomic() {
  if (!persistEnabled) return;
  try {
    const dir = path.dirname(storePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${storePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), "utf8");
    fs.renameSync(tmp, storePath);
  } catch {
    // Non-fatal: never crash gameplay on stats disk error
  }
}

function loadFromDisk() {
  if (!persistEnabled) return;
  try {
    if (!fs.existsSync(storePath)) return;
    const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
    if (!parsed || typeof parsed !== "object") return;
    state = {
      version: 1,
      history: Array.isArray(parsed.history) ? parsed.history.slice(-MAX_HISTORY_RECORDS) : [],
      daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
      playerLimits: parsed.playerLimits && typeof parsed.playerLimits === "object" ? parsed.playerLimits : {},
    };
    pruneDailyDays();
  } catch {
    // Keep clean in-memory state if file is corrupt
  }
}

function pruneDailyDays() {
  const days = Object.keys(state.daily).sort();
  if (days.length > MAX_DAILY_DAYS_KEPT) {
    for (const d of days.slice(0, days.length - MAX_DAILY_DAYS_KEPT)) {
      delete state.daily[d];
    }
  }
}

/**
 * Server-side enforcement gate before ANY casino wager/buy-in/challenge stake is deducted.
 */
function getSoloHoldemDailyProfit(player, nowMs = Date.now()) {
  const key = Currency.playerKey(player);
  if (!key) return 0;
  const rec = getOrCreateLimitRecord(key, nowMs);
  return Math.max(0, Number(rec.dailySoloHoldemWin?.netProfitGp) || 0);
}

function checkSoloHoldemWinCap(player, capGp, nowMs = Date.now()) {
  if (!(capGp > 0)) return { ok: true, profitToday: 0, remaining: Infinity };
  const profitToday = getSoloHoldemDailyProfit(player, nowMs);
  if (profitToday >= capGp) {
    return {
      ok: false,
      profitToday,
      remaining: 0,
      error: `Daily Solo Hold'em win cap reached (${Currency.fmtGp(profitToday)} / ${Currency.fmtGp(capGp)} GP). Cash out or play PvP Hold'em — resets tomorrow.`,
    };
  }
  return { ok: true, profitToday, remaining: capGp - profitToday };
}

function checkCanWager(player, betGp, nowMs = Date.now()) {
  const key = Currency.playerKey(player);
  if (!key) return { ok: true };
  const rec = getOrCreateLimitRecord(key, nowMs);

  if (rec.pauseUntilMs > nowMs) {
    const minsLeft = Math.max(1, Math.ceil((rec.pauseUntilMs - nowMs) / 60_000));
    return {
      ok: false,
      error: `Your self-pause is active (${minsLeft} min remaining). Take a break or wait for it to expire.`,
    };
  }

  const limit = Number(rec.dailyLossLimitGp) || 0;
  if (limit > 0) {
    const curLoss = Math.max(0, Number(rec.dailyLoss?.netLossGp) || 0);
    if (curLoss >= limit) {
      return {
        ok: false,
        error: `Daily loss limit reached (${Currency.fmtGp(curLoss)} / ${Currency.fmtGp(limit)} GP). Resets tomorrow.`,
      };
    }
    const wager = Math.max(0, Math.floor(Number(betGp) || 0));
    if (curLoss + wager > limit) {
      const remaining = Math.max(0, limit - curLoss);
      return {
        ok: false,
        error: `Wager of ${Currency.fmtGp(wager)} GP exceeds your remaining daily loss limit (${Currency.fmtGp(remaining)} GP left).`,
      };
    }
  }

  return { ok: true };
}

/**
 * Records a settled round for history, session stats, daily loss tracking, and daily per-game GP in/out.
 * No PvP fee is ever taken; for PvP games, pass isPvp: true so netHouse stays 0.
 */
function recordRound(player, { game, wager = 0, payout = 0, summary = "", isPvp = false, nowMs = Date.now() }) {
  const key = Currency.playerKey(player);
  const name = String(player?.getUsername?.() ?? player?.getName?.() ?? key ?? "Player");
  const w = Math.max(0, Math.floor(Number(wager) || 0));
  const p = Math.max(0, Math.floor(Number(payout) || 0));
  const net = p - w;
  const day = todayKey(nowMs);
  const gameKey = String(game || "unknown");

  // 1. Bounded round history
  state.history.push({
    ts: nowMs,
    playerKey: key,
    player: name,
    game: gameKey,
    wager: w,
    payout: p,
    net,
    summary: String(summary || "").slice(0, 140),
  });
  if (state.history.length > MAX_HISTORY_RECORDS) {
    state.history.splice(0, state.history.length - MAX_HISTORY_RECORDS);
  }

  // 2. Daily per-game GP in/out
  if (!state.daily[day]) state.daily[day] = {};
  if (!state.daily[day][gameKey]) {
    state.daily[day][gameKey] = { rounds: 0, gpIn: 0, gpOut: 0, netHouse: 0 };
  }
  const bucket = state.daily[day][gameKey];
  bucket.rounds += 1;
  bucket.gpIn += w;
  bucket.gpOut += p;
  if (!isPvp) {
    bucket.netHouse += (w - p);
  }
  pruneDailyDays();

  // 3. Player session & daily net loss tracking
  if (key) {
    let sess = sessionStats.get(key);
    if (!sess) {
      sess = { rounds: 0, wagered: 0, returned: 0, net: 0, startedAt: nowMs };
      sessionStats.set(key, sess);
    }
    sess.rounds += 1;
    sess.wagered += w;
    sess.returned += p;
    sess.net += net;

    const rec = getOrCreateLimitRecord(key, nowMs);
    // Daily net loss tracks cumulative net loss (wins reduce net loss down to 0)
    rec.dailyLoss.netLossGp = Math.max(0, (Number(rec.dailyLoss.netLossGp) || 0) - net);
    if (gameKey === "holdem_solo") {
      rec.dailySoloHoldemWin.netProfitGp = Math.max(0, (Number(rec.dailySoloHoldemWin.netProfitGp) || 0) + net);
    }
  }

  saveAtomic();
}

function setDailyLossLimit(player, rawLimitGp, nowMs = Date.now()) {
  const key = Currency.playerKey(player);
  if (!key) return { ok: false, error: "Invalid player." };
  const n = Number(rawLimitGp);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > MAX_LOSS_LIMIT_GP) {
    return { ok: false, error: "Daily loss limit must be 0 (off) or a whole number up to 100B GP." };
  }
  const rec = getOrCreateLimitRecord(key, nowMs);
  rec.dailyLossLimitGp = n;
  saveAtomic();
  return { ok: true, dailyLossLimitGp: n };
}

function setSelfPause(player, rawMinutes, nowMs = Date.now()) {
  const key = Currency.playerKey(player);
  if (!key) return { ok: false, error: "Invalid player." };
  const mins = Number(rawMinutes);
  if (!Number.isFinite(mins) || !Number.isInteger(mins) || mins < 1 || mins * 60_000 > MAX_PAUSE_MS) {
    return { ok: false, error: "Pause duration must be a whole number of minutes (1 min to 30 days)." };
  }
  const rec = getOrCreateLimitRecord(key, nowMs);
  const target = nowMs + mins * 60_000;
  // Never allow shortening an existing active pause
  if (rec.pauseUntilMs > target) {
    return { ok: false, error: "Cannot shorten an active self-pause." };
  }
  rec.pauseUntilMs = target;
  saveAtomic();
  return { ok: true, pauseUntilMs: target };
}

function setMuted(player, muted) {
  const key = Currency.playerKey(player);
  if (!key) return false;
  const rec = getOrCreateLimitRecord(key);
  rec.muted = Boolean(muted);
  saveAtomic();
  return rec.muted;
}

function isMuted(player) {
  const key = Currency.playerKey(player);
  if (!key) return false;
  return Boolean(state.playerLimits[key]?.muted);
}

function clearSession(player) {
  const key = Currency.playerKey(player);
  if (key) sessionStats.delete(key);
}

function getPlayerProfile(player, nowMs = Date.now()) {
  const key = Currency.playerKey(player);
  const rec = key ? getOrCreateLimitRecord(key, nowMs) : { dailyLossLimitGp: 0, pauseUntilMs: 0, muted: false, dailyLoss: { day: todayKey(nowMs), netLossGp: 0 } };
  const sess = (key && sessionStats.get(key)) || { rounds: 0, wagered: 0, returned: 0, net: 0, startedAt: nowMs };
  const admin = isAdminOrOwner(player);

  return {
    session: { ...sess },
    limits: {
      dailyLossLimitGp: rec.dailyLossLimitGp,
      dailyNetLossGp: rec.dailyLoss.netLossGp,
      pauseUntilMs: rec.pauseUntilMs > nowMs ? rec.pauseUntilMs : 0,
      pauseMinutesLeft: rec.pauseUntilMs > nowMs ? Math.max(1, Math.ceil((rec.pauseUntilMs - nowMs) / 60_000)) : 0,
    },
    muted: Boolean(rec.muted),
    isAdmin: admin,
    odds: CASINO_ODDS_INFO,
  };
}

function getHistoryFor(player, { scope = "self", nowMs = Date.now() } = {}) {
  const key = Currency.playerKey(player);
  const admin = isAdminOrOwner(player);

  if (scope === "admin") {
    if (!admin) {
      return { ok: false, error: "Admin permission required." };
    }
    const day = todayKey(nowMs);
    return {
      ok: true,
      scope: "admin",
      today: day,
      dailyToday: state.daily[day] || {},
      dailyAll: state.daily,
      rounds: state.history.slice(-MAX_ADMIN_HISTORY_RETURN).reverse().map((r) => ({
        ts: r.ts,
        player: r.player,
        game: r.game,
        wager: r.wager,
        payout: r.payout,
        net: r.net,
        summary: r.summary,
      })),
    };
  }

  const own = state.history
    .filter((r) => r.playerKey === key)
    .slice(-MAX_PLAYER_HISTORY_RETURN)
    .reverse()
    .map((r) => ({
      ts: r.ts,
      player: r.player,
      game: r.game,
      wager: r.wager,
      payout: r.payout,
      net: r.net,
      summary: r.summary,
    }));

  return {
    ok: true,
    scope: "self",
    rounds: own,
  };
}

function configure({ filePath, persist } = {}) {
  if (typeof filePath === "string") storePath = filePath;
  if (typeof persist === "boolean") persistEnabled = persist;
}

function resetAll({ clearDisk = false } = {}) {
  state = { version: 1, history: [], daily: {}, playerLimits: {} };
  sessionStats.clear();
  if (clearDisk && persistEnabled) {
    try { if (fs.existsSync(storePath)) fs.unlinkSync(storePath); } catch { /* ignore */ }
  }
}

loadFromDisk();

module.exports = {
  CASINO_ODDS_INFO,
  MAX_HISTORY_RECORDS,
  todayKey,
  isAdminOrOwner,
  checkCanWager,
  getSoloHoldemDailyProfit,
  checkSoloHoldemWinCap,
  recordRound,
  setDailyLossLimit,
  setSelfPause,
  setMuted,
  isMuted,
  clearSession,
  getPlayerProfile,
  getHistoryFor,
  configure,
  loadFromDisk,
  saveAtomic,
  resetAll,
};
