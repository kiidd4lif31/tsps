"use strict";

/**
 * Val: crash-safe casino escrow journal (hard-kill / power-loss recovery).
 *
 * Stored in its own JSON journal (server/data/saves/val-casino-escrow.json by default; gitignored),
 * written atomically (temp file + fsync + rename) whenever the held escrow changes.
 * Player attributes (players.sqlite) are only flushed on autosave/logout/shutdown, so they cannot
 * record escrow at the moment a bet is taken; the journal can.
 *
 * Format:
 * {
 *   "version": 1,
 *   "nextRecoveryId": 3,
 *   "active":  { "<game>:<player>": { "game", "player", "amount", "updatedAt" } },
 *   "owed":    { "<recoveryId>":    { "player", "amount", "games": [..], "createdAt" } },
 *   "applied": { "<recoveryId>":    { "player", "amount", "destination", "appliedAt" } }
 * }
 *
 * Exactly-once recovery:
 *  1. Startup moves every "active" entry into "owed" (one owed record per player) in ONE atomic write.
 *     A crash before that write leaves "active" intact (retried next start); after it, "active" is empty.
 *  2. Delivery (startup for online players, otherwise on login) writes the owed -> applied move in ONE
 *     atomic journal write BEFORE crediting the bank (or val:casinoPendingGp / ::casino claim fallback).
 *     A crash between the mark and the credit can lose that one credit (logged), but never dupes it.
 *  3. "applied" records are pruned once the player logs in during a LATER boot, i.e. after their save
 *     (bank / pending attribute) has certainly been written at logout.
 *
 * OFF under node --test unless a test calls configure({ force: true, dir }).
 */

const fs = require("fs");
const path = require("path");
const Currency = require("./CasinoCurrency");

const FILE_NAME = "val-casino-escrow.json";
const RECEIPTS_ATTR = "val:casinoEscrowReceipts";
const DEFAULT_DIR = path.resolve(__dirname, "..", "..", "..", "data", "saves");

let dirOverride = null;
let forceEnabled = false;
let state = null; // { version, nextRecoveryId, active, owed, applied }
const crypto = require("crypto");
let bootId = crypto.randomUUID();
let recoveredThisBoot = false;
let providers = new Map(); // name -> () => [{ key, game, player, amount }]
let lastActiveJson = null;
let playerLookup = null; // (name) => online player | null
let log = (msg) => console.log(msg);

function pluginManager() {
  try { return require("../../../dist/plugins/PluginManager").PluginManager; } catch { return null; }
}

function switchOn(name) {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(name, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function isEnabled() {
  if (forceEnabled) return true;
  if (process.env.NODE_TEST_CONTEXT !== undefined) return false;
  return switchOn("Val:gambaArena") || switchOn("Val:edgevilleCasino");
}

function filePath() {
  return path.join(dirOverride || DEFAULT_DIR, FILE_NAME);
}

function emptyState() {
  return { version: 1, nextRecoveryId: 1, active: {}, owed: {}, applied: {} };
}

function load() {
  if (state) return state;
  state = emptyState();
  try {
    const raw = fs.readFileSync(filePath(), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      state.version = 1;
      state.nextRecoveryId = Math.max(1, Math.floor(Number(parsed.nextRecoveryId) || 1));
      for (const k of ["active", "owed", "applied"]) {
        if (parsed[k] && typeof parsed[k] === "object") state[k] = parsed[k];
      }
    }
  } catch (e) {
    if (e && e.code !== "ENOENT") {
      // Corrupt journal: keep a copy for inspection and start empty rather than crash the server.
      try { fs.copyFileSync(filePath(), filePath() + ".corrupt-" + Date.now()); } catch { /* ignore */ }
      log("[CasinoEscrow] Could not read escrow journal: " + (e && e.message));
    }
  }
  lastActiveJson = JSON.stringify(state.active);
  return state;
}

function writeAtomic() {
  const file = filePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + ".tmp";
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, JSON.stringify(state, null, 2) + "\n", null, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  try {
    const dfd = fs.openSync(path.dirname(file), "r");
    try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
  } catch { /* directory fsync not supported everywhere */ }
}

function registerProvider(name, fn) {
  if (typeof fn === "function") providers.set(name, fn);
}

function setPlayerLookup(fn) {
  playerLookup = typeof fn === "function" ? fn : null;
}

function snapshotActive() {
  const active = {};
  for (const [name, fn] of providers.entries()) {
    let rows = [];
    try { rows = fn() || []; } catch (e) { log("[CasinoEscrow] snapshot " + name + " failed: " + (e && e.message)); }
    for (const r of rows) {
      const amount = Math.floor(Number(r.amount) || 0);
      if (!(amount > 0) || !r.player) continue;
      const key = r.key || (r.game + ":" + r.player);
      if (active[key]) active[key].amount += amount;
      else active[key] = { game: r.game, player: String(r.player).toLowerCase(), amount, updatedAt: Date.now() };
    }
  }
  return active;
}

/** Recompute held escrow from the live tables and persist it if it changed. */
function sync() {
  if (!isEnabled()) return false;
  const s = load();
  const active = snapshotActive();
  const json = JSON.stringify(active);
  if (json === lastActiveJson) return false;
  const prev = s.active;
  s.active = active;
  try {
    writeAtomic();
    lastActiveJson = json;
    return true;
  } catch (e) {
    s.active = prev;
    log("[CasinoEscrow] Failed to write escrow journal: " + (e && e.message));
    return false;
  }
}

function receiptsOf(player) {
  const v = player?.getAttribute?.(RECEIPTS_ATTR);
  return Array.isArray(v) ? v.map(String) : [];
}

function addReceipt(player, id) {
  if (typeof player?.setAttribute !== "function") return;
  const list = receiptsOf(player);
  if (!list.includes(String(id))) list.push(String(id));
  player.setAttribute(RECEIPTS_ATTR, list);
}

function depositToBank(player, gp) {
  if (!player || typeof player.getBank !== "function" || !(gp > 0)) return false;
  // Prefer Platinum tokens for large amounts; fall back to coins for non-multiples of 1,000.
  const tokens = Math.floor(gp / Currency.GP_PER_TOKEN);
  const rem = gp - tokens * Currency.GP_PER_TOKEN;
  if (rem === 0 && tokens > 0) return Currency.tryDepositToBank(player, Currency.PLATINUM_TOKEN, tokens);
  if (gp <= Currency.MAX_STACK) return Currency.tryDepositToBank(player, Currency.COINS, gp);
  return false;
}

/**
 * Deliver owed recovery credits for one online player.
 * Marks owed -> applied on disk before crediting (exactly once).
 */
function deliverTo(player) {
  if (!isEnabled() || !player) return { delivered: 0, banked: 0, pending: 0 };
  const s = load();
  const name = String(Currency.playerKey(player)).toLowerCase();
  const receipts = new Set(receiptsOf(player));
  let changed = false;
  let delivered = 0, banked = 0, pending = 0;

  // Prune applied records from earlier boots once the player is back (their save was written at logout).
  for (const [id, rec] of Object.entries(s.applied)) {
    if (rec.player === name && rec.boot !== bootId && receipts.has(String(id))) {
      delete s.applied[id];
      changed = true;
    }
  }

  for (const [id, rec] of Object.entries(s.owed)) {
    if (rec.player !== name) continue;
    if (receipts.has(String(id))) {
      // Already credited in a session whose save survived; just retire it.
      delete s.owed[id];
      changed = true;
      continue;
    }
    // Mark applied BEFORE crediting.
    delete s.owed[id];
    s.applied[id] = { player: name, amount: rec.amount, boot: bootId, destination: "pending-credit", appliedAt: Date.now() };
    try {
      writeAtomic();
    } catch (e) {
      // Could not persist the mark: undo in memory and leave it owed for later.
      delete s.applied[id];
      s.owed[id] = rec;
      log("[CasinoEscrow] Could not mark recovery " + id + " applied: " + (e && e.message));
      continue;
    }
    addReceipt(player, id);
    let dest = "bank";
    if (depositToBank(player, rec.amount)) {
      banked += rec.amount;
    } else {
      Currency.addPendingGp(player, rec.amount);
      dest = "claim";
      pending += rec.amount;
    }
    delivered += rec.amount;
    s.applied[id].destination = dest;
    changed = true;
    try {
      player.sendMessage?.(dest === "bank"
        ? "<col=b8860b>[Casino]</col> " + Currency.fmtGp(rec.amount) + " GP from an interrupted casino game was refunded to your bank."
        : "<col=ff7000>[Casino]</col> " + Currency.fmtGp(rec.amount) + " GP from an interrupted casino game is waiting for you. Type ::casino claim.");
    } catch { /* ignore */ }
  }
  if (changed) {
    try { writeAtomic(); } catch (e) { log("[CasinoEscrow] journal write failed: " + (e && e.message)); }
  }
  return { delivered, banked, pending };
}

/** Startup: convert unsettled escrow into owed refunds (atomic), then deliver to any online players. */
function recoverOnStartup() {
  if (!isEnabled()) return { converted: 0, amount: 0 };
  if (recoveredThisBoot) return { converted: 0, amount: 0, skipped: true };
  recoveredThisBoot = true;
  const s = load();
  const entries = Object.values(s.active);
  let converted = 0;
  if (entries.length > 0) {
    const byPlayer = new Map();
    for (const e of entries) {
      const p = String(e.player).toLowerCase();
      if (!byPlayer.has(p)) byPlayer.set(p, { amount: 0, games: [] });
      const b = byPlayer.get(p);
      b.amount += Math.floor(Number(e.amount) || 0);
      if (!b.games.includes(e.game)) b.games.push(e.game);
    }
    const backupActive = s.active;
    const added = [];
    for (const [p, b] of byPlayer.entries()) {
      if (!(b.amount > 0)) continue;
      const id = String(s.nextRecoveryId++);
      s.owed[id] = { player: p, amount: b.amount, games: b.games, createdAt: Date.now() };
      added.push(id);
      converted += b.amount;
    }
    s.active = {};
    try {
      writeAtomic();
      lastActiveJson = JSON.stringify(s.active);
    } catch (e) {
      s.active = backupActive;
      for (const id of added) delete s.owed[id];
      log("[CasinoEscrow] Recovery write failed: " + (e && e.message));
      return { converted: 0, amount: 0 };
    }
    log("[CasinoEscrow] Recovered " + entries.length + " unsettled casino escrow entr" + (entries.length === 1 ? "y" : "ies") + " (" + converted + " GP) for refund.");
  }
  if (playerLookup) {
    for (const rec of Object.values(s.owed)) {
      const p = playerLookup(rec.player);
      if (p) deliverTo(p);
    }
  }
  return { converted: entries.length, amount: converted };
}

/** Simulated process restart: drop in-memory journal state (disk untouched). */
function discardMemory() {
  state = null;
  lastActiveJson = null;
  recoveredThisBoot = false;
  bootId = crypto.randomUUID();
}

function configure({ dir = null, force = false } = {}) {
  dirOverride = dir;
  forceEnabled = !!force;
  state = null;
  lastActiveJson = null;
}

function readJournal() {
  try { return JSON.parse(fs.readFileSync(filePath(), "utf8")); } catch { return null; }
}

module.exports = {
  FILE_NAME,
  RECEIPTS_ATTR,
  isEnabled,
  filePath,
  configure,
  registerProvider,
  setPlayerLookup,
  sync,
  recoverOnStartup,
  deliverTo,
  discardMemory,
  readJournal,
  snapshotActive,
};
