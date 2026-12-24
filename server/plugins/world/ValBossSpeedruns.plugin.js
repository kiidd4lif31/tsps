"use strict";

/**
 * Val: Boss Personal Bests & Server Speedrun Board.
 *
 * Kill times (in 0.6s game ticks, shown as m:ss.s, e.g. 0:42.6):
 * - Bosses and raids that already time their fights are taken from their own events:
 *   "boss:timed" (Zulrah, Vorkath; every kill), "boss:personal-best" (only on a new personal best, which is all a
 *   PB board needs: The Nightmare, Phosani's Nightmare, Grotesque Guardians, Vardorvis, Phantom Muspah, Nex, Yama,
 *   Hueycoatl, Amoxliatl, Araxxor, Royal Titans, The Mad Angel, The Leviathan, The Whisperer, Brutus, Hespori,
 *   Doom of Mokhaiotl delves, TzHaar-Ket-Rak challenges, Chambers of Xeric per mode and team size),
 *   "gauntlet:timed" (The Gauntlet / Corrupted Gauntlet), "tob:completed" (Theatre of Blood per mode and team size)
 *   and "toa:raid-won" (Tombs of Amascut per mode and team size, overall time).
 * - Every other boss (Cerberus, the God Wars generals, Corporeal Beast, Kraken, King Black Dragon, the Dagannoth
 *   Kings, Kalphite Queen, Alchemical Hydra, Duke Sucellus, Scurrius, Abyssal Sire, ...) is timed from the player's
 *   first hit on the boss to its death. Bosses covered by their own events (and raid rooms) are not timed this way.
 *
 * Personal bests are kept per player in the persisted attribute "val:bossPbs" ({ boss: { ticks, at } }). A first
 * timed kill or a faster one tells the player "New Personal Best at <boss>: <time> (previous: <time>)!".
 * The server board (top 10 fastest distinct players per boss) is saved in data/saves/val-boss-speedruns.json
 * (written to a temp file and renamed, like val-well-of-goodwill.json). A new #1 server record is broadcast.
 *
 * ::pb [boss]                 your personal bests (with your server rank if in the top 10) / one boss in detail
 * ::speedruns [boss]          the #1 server record of every boss / the top 10 for one boss (::records is an alias)
 *
 * Switch "Val:bossSpeedruns": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json value wins. Under node --test nothing is written to the live
 * save file unless a test sets its own path (_test.setSavePath).
 */

const fs = require("fs");
const path = require("path");

const SWITCH = "Val:bossSpeedruns";
const PB_ATTRIBUTE = "val:bossPbs";
const TOP = 10;
const TICK_SECONDS = 0.6;
const DEFAULT_SAVE_PATH = path.resolve(__dirname, "..", "..", "data", "saves", "val-boss-speedruns.json");
const TAG = "<col=ff981f>[Speedruns]</col> ";
const PB_TAG = "<col=00ffff>[Personal Best]</col> ";
/** An unfinished fallback fight older than this (ticks, 2 hours) is forgotten. */
const STALE_TICKS = 12000;

/** Boss NPC name (lowercase) -> board name, for bosses timed from first hit to death. */
const FALLBACK_BOSSES = new Map(Object.entries({
  "cerberus": "Cerberus",
  "general graardor": "General Graardor",
  "kree'arra": "Kree'arra",
  "commander zilyana": "Commander Zilyana",
  "k'ril tsutsaroth": "K'ril Tsutsaroth",
  "corporeal beast": "Corporeal Beast",
  "kraken": "Kraken",
  "thermonuclear smoke devil": "Thermonuclear Smoke Devil",
  "king black dragon": "King Black Dragon",
  "dagannoth rex": "Dagannoth Rex",
  "dagannoth prime": "Dagannoth Prime",
  "dagannoth supreme": "Dagannoth Supreme",
  "kalphite queen": "Kalphite Queen",
  "giant mole": "Giant Mole",
  "alchemical hydra": "Alchemical Hydra",
  "duke sucellus": "Duke Sucellus",
  "scurrius": "Scurrius",
  "abyssal sire": "Abyssal Sire",
  "sarachnis": "Sarachnis",
  "skotizo": "Skotizo",
  "chaos elemental": "Chaos Elemental",
  "chaos fanatic": "Chaos Fanatic",
  "crazy archaeologist": "Crazy Archaeologist",
  "deranged archaeologist": "Deranged Archaeologist",
  "scorpia": "Scorpia",
  "callisto": "Callisto",
  "venenatis": "Venenatis",
  "vet'ion": "Vet'ion",
  "artio": "Artio",
  "calvar'ion": "Calvar'ion",
  "spindel": "Spindel",
  "obor": "Obor",
  "bryophyta": "Bryophyta",
  "the mimic": "The Mimic",
  "shellbane gryphon": "Shellbane Gryphon",
  "tormented demon": "Tormented Demon",
  "maggot king": "Maggot King",
  "tztok-jad": "TzTok-Jad",
  "tzkal-zuk": "TzKal-Zuk",
}));

/** Common short names players may type. */
const ALIASES = new Map(Object.entries({
  "zul": "zulrah", "vork": "vorkath", "hydra": "alchemical hydra", "kbd": "king black dragon",
  "corp": "corporeal beast", "kq": "kalphite queen", "mole": "giant mole", "sire": "abyssal sire",
  "graardor": "general graardor", "bandos": "general graardor", "zilyana": "commander zilyana", "sara": "commander zilyana",
  "kril": "k'ril tsutsaroth", "zammy": "k'ril tsutsaroth", "kree": "kree'arra", "arma": "kree'arra",
  "muspah": "phantom muspah", "duke": "duke sucellus", "levi": "the leviathan", "leviathan": "the leviathan",
  "whisperer": "the whisperer", "nightmare": "the nightmare", "pn": "phosani's nightmare", "phosani": "phosani's nightmare",
  "huey": "the hueycoatl", "hueycoatl": "the hueycoatl", "thermy": "thermonuclear smoke devil", "jad": "tztok-jad",
  "zuk": "tzkal-zuk", "inferno": "tzkal-zuk", "fight caves": "tztok-jad", "cox": "chambers of xeric",
  "tob": "theatre of blood", "toa": "tombs of amascut", "cg": "corrupted gauntlet", "rex": "dagannoth rex",
  "prime": "dagannoth prime", "supreme": "dagannoth supreme", "smoke devil": "thermonuclear smoke devil",
  "royal titans": "royal titans", "titans": "royal titans", "doom": "doom of mokhaiotl", "gg": "grotesque guardians",
}));

let api = null;
let savePath = DEFAULT_SAVE_PATH;
let board = null; // { version: 1, bosses: { [boss]: [{ name, key, ticks, at }] } }
let tickOverride = null;
let clockOverride = null;
/** npc instance -> Map(player -> { boss, tick }) */
const fights = new WeakMap();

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

function underTest() {
  return process.env.NODE_TEST_CONTEXT !== undefined;
}

function tick() {
  if (tickOverride != null) return tickOverride;
  const cycle = api?.core?.World?.getProcessCycle?.();
  return Number.isFinite(cycle) ? cycle : 0;
}

function now() {
  return clockOverride ?? Date.now();
}

/** Ticks -> "m:ss.s" (0.6s ticks). */
function formatTicks(ticks) {
  const tenths = Math.round(Math.max(0, Number(ticks) || 0) * TICK_SECONDS * 10);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return minutes + ":" + String(seconds).padStart(2, "0") + "." + (tenths % 10);
}

function playerName(player) {
  return String(player?.getUsername?.() ?? player?.getName?.() ?? "Unknown");
}

function nameKey(name) {
  return String(name ?? "").trim().toLowerCase().replace(/_/g, " ");
}

function npcName(npc) {
  return npc?.getCurrentDefinition?.()?.getName?.() ?? npc?.getDefinition?.()?.getName?.() ?? null;
}

// --- Persistence ---

function loadBoard() {
  board = { version: 1, bosses: {} };
  try {
    if (!fs.existsSync(savePath)) return;
    const raw = JSON.parse(fs.readFileSync(savePath, "utf8"));
    const bosses = raw && typeof raw === "object" && raw.bosses && typeof raw.bosses === "object" ? raw.bosses : {};
    for (const [boss, rows] of Object.entries(bosses)) {
      if (!Array.isArray(rows)) continue;
      const clean = rows
        .filter((row) => row && typeof row.name === "string" && Number.isFinite(Number(row.ticks)) && Number(row.ticks) > 0)
        .map((row) => ({ name: row.name, key: nameKey(row.key ?? row.name), ticks: Number(row.ticks), at: Number(row.at) || 0 }));
      if (clean.length) board.bosses[boss] = sortRows(clean).slice(0, TOP);
    }
  } catch {
    // Unreadable file: start with an empty board.
  }
}

function saveBoard() {
  if (underTest() && savePath === DEFAULT_SAVE_PATH) return;
  try {
    fs.mkdirSync(path.dirname(savePath), { recursive: true });
    const tmp = savePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(board, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, savePath);
  } catch {
    // Ignore disk write failures.
  }
}

function ensureLoaded() {
  if (!board) loadBoard();
}

function sortRows(rows) {
  return rows.sort((a, b) => a.ticks - b.ticks || a.at - b.at || a.name.localeCompare(b.name));
}

// --- Personal bests ---

function pbsOf(player) {
  const stored = player?.getAttribute?.(PB_ATTRIBUTE);
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

function broadcast(text) {
  const players = api?.core?.World?.getPlayers?.();
  if (!players) return;
  for (const reader of players) reader?.sendMessage?.(text);
}

/**
 * Records a timed kill. Returns { pb, previous, record } describing what changed, or null when ignored.
 */
function recordKill(player, boss, ticks) {
  if (!isEnabled() || !player || typeof boss !== "string" || !boss.trim()) return null;
  if (player.isPlayerBot?.()) return null; // bots never appear on the speedrun board or set records (Val)
  ticks = Number(ticks);
  if (!Number.isFinite(ticks) || ticks <= 0) return null;
  boss = boss.trim();
  ensureLoaded();
  const at = now();
  const result = { boss, ticks, pb: false, previous: null, record: false };

  // Personal best
  const pbs = { ...pbsOf(player) };
  const previous = pbs[boss] && Number(pbs[boss].ticks) > 0 ? Number(pbs[boss].ticks) : null;
  result.previous = previous;
  if (previous == null || ticks < previous) {
    pbs[boss] = { ticks, at };
    player.setAttribute?.(PB_ATTRIBUTE, pbs);
    result.pb = true;
    player.sendMessage?.(PB_TAG + "New Personal Best at " + boss + ": <col=ff0000>" + formatTicks(ticks) + "</col>"
      + (previous != null ? " (previous: " + formatTicks(previous) + ")" : "") + "!");
  }

  // Server board: one row per player (their best)
  const name = playerName(player);
  const key = nameKey(name);
  const rows = [...(board.bosses[boss] ?? [])];
  const oldTop = rows[0] ?? null;
  const mine = rows.find((row) => row.key === key);
  let changed = false;
  if (mine) {
    if (ticks < mine.ticks) {
      mine.ticks = ticks;
      mine.at = at;
      mine.name = name;
      changed = true;
    }
  } else if (rows.length < TOP || ticks < rows[rows.length - 1].ticks) {
    rows.push({ name, key, ticks, at });
    changed = true;
  }
  if (changed) {
    sortRows(rows);
    board.bosses[boss] = rows.slice(0, TOP);
    const newTop = board.bosses[boss][0];
    if (newTop && newTop.key === key && newTop.ticks === ticks && (!oldTop || ticks < oldTop.ticks)) {
      result.record = true;
      broadcast(TAG + "<col=ffffff>" + name + "</col> set a new server record for <col=ffffff>" + boss + "</col>: <col=ff0000>"
        + formatTicks(ticks) + "</col>" + (oldTop ? " (previous: " + formatTicks(oldTop.ticks) + " by " + oldTop.name + ")" : "") + "!");
    }
    saveBoard();
  }
  return result;
}

function rankOf(boss, player) {
  ensureLoaded();
  const key = nameKey(playerName(player));
  const index = (board.bosses[boss] ?? []).findIndex((row) => row.key === key);
  return index < 0 ? null : index + 1;
}

// --- Event sources ---

function onTimed(event) {
  if (event?.player) recordKill(event.player, event.boss, event.ticks);
}

function onGauntletTimed(event) {
  if (!event?.player || event.echo) return;
  recordKill(event.player, event.corrupted ? "Corrupted Gauntlet" : "The Gauntlet", event.ticks);
}

function teamSuffix(size) {
  const n = Math.max(1, Math.floor(Number(size) || 1));
  return " (Team Size: " + n + ")";
}

function onTobCompleted(event) {
  if (!event?.player || event.mode === "entry") return;
  const mode = event.mode === "hard" ? "Hard Mode " : "";
  recordKill(event.player, mode + "Theatre of Blood" + teamSuffix(event.size), event.ticks);
}

function toaModeName(raidLevel) {
  if (raidLevel >= 300) return "Expert";
  if (raidLevel >= 150) return "Normal";
  return "Entry";
}

function onToaWon(event) {
  const raid = event?.raid;
  if (!raid) return;
  const ticks = Number(raid.totalTicks);
  if (!(ticks > 0)) return;
  const mode = toaModeName(Number(raid.raidLevel) || 0);
  const size = raid.original?.size ?? raid.players?.length ?? 1;
  const boss = "Tombs of Amascut: " + mode + " Mode" + teamSuffix(size);
  for (const player of raid.players ?? []) recordKill(player, boss, ticks);
}

// --- Fallback timing: first hit -> death ---

function fallbackBoss(npc) {
  const name = npcName(npc);
  return name ? FALLBACK_BOSSES.get(String(name).toLowerCase()) ?? null : null;
}

function onDealtDamage(event) {
  if (!isEnabled()) return;
  const { player, target } = event ?? {};
  if (!player || !target || target.isPlayer?.()) return;
  const damage = Number(event.hit?.getDamage?.() ?? event.hit?.damage ?? 1);
  if (!(damage > 0)) return;
  const boss = fallbackBoss(target);
  if (!boss) return;
  let byPlayer = fights.get(target);
  if (!byPlayer) fights.set(target, (byPlayer = new Map()));
  if (!byPlayer.has(player)) byPlayer.set(player, { boss, tick: tick() });
}

function onNpcDeath(event) {
  const npc = event?.npc;
  if (!npc) return;
  const byPlayer = fights.get(npc);
  if (!byPlayer) return;
  fights.delete(npc);
  if (!isEnabled()) return;
  const end = tick();
  for (const [player, fight] of byPlayer) {
    const ticks = end - fight.tick;
    if (ticks > 0 && ticks <= STALE_TICKS) recordKill(player, fight.boss, ticks);
  }
}

function onPlayerDeath({ player } = {}) {
  // Nothing to clear per player cheaply (WeakMap keyed by npc); stale fights are dropped by STALE_TICKS.
  void player;
}

// --- Boss name lookup ---

function normalize(text) {
  return String(text ?? "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
}

function knownBosses(player) {
  ensureLoaded();
  const names = new Set([...Object.keys(board.bosses), ...Object.keys(pbsOf(player ?? {}))]);
  return [...names];
}

/** Bosses matching a typed name: exact, alias, prefix, then substring. Returns { boss } or { matches }. */
function findBoss(query, player) {
  const q0 = normalize(query);
  if (!q0) return { matches: [] };
  const q = ALIASES.get(q0) ?? q0;
  const all = knownBosses(player);
  const exact = all.filter((boss) => normalize(boss) === q);
  if (exact.length === 1) return { boss: exact[0] };
  const prefix = all.filter((boss) => normalize(boss).startsWith(q));
  if (prefix.length === 1) return { boss: prefix[0] };
  const partial = all.filter((boss) => normalize(boss).includes(q));
  if (partial.length === 1) return { boss: partial[0] };
  const matches = prefix.length ? prefix : partial;
  return { matches: matches.sort() };
}

function dateText(at) {
  if (!at) return "";
  const d = new Date(at);
  return " on " + d.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });
}

// --- Commands ---

function argsOf(event) {
  const parts = Array.isArray(event?.parts) ? event.parts.slice(1) : [];
  return parts.join(" ").trim();
}

function pbCommand(event) {
  const player = event?.player;
  if (!player) return false;
  if (!isEnabled()) {
    player.sendMessage(TAG + "Boss personal bests are currently disabled.");
    return true;
  }
  ensureLoaded();
  const query = argsOf(event);
  const pbs = pbsOf(player);
  if (!query) {
    const bosses = Object.keys(pbs).filter((boss) => Number(pbs[boss]?.ticks) > 0).sort();
    if (!bosses.length) {
      player.sendMessage(PB_TAG + "You have no timed boss kills yet. Kill a boss to set your first Personal Best.");
      return true;
    }
    player.sendMessage(PB_TAG + "Your Personal Bests (" + bosses.length + "):");
    for (const boss of bosses) {
      const rank = rankOf(boss, player);
      player.sendMessage(boss + ": <col=ff0000>" + formatTicks(pbs[boss].ticks) + "</col>" + (rank ? " (server rank #" + rank + ")" : ""));
    }
    return true;
  }
  const found = findBoss(query, player);
  if (!found.boss) {
    player.sendMessage(TAG + (found.matches.length
      ? "Which boss? " + found.matches.slice(0, 8).join(", ")
      : "No recorded times for '" + query + "'."));
    return true;
  }
  const boss = found.boss;
  const mine = Number(pbs[boss]?.ticks) > 0 ? Number(pbs[boss].ticks) : null;
  const top = (board.bosses[boss] ?? [])[0] ?? null;
  const rank = rankOf(boss, player);
  player.sendMessage(PB_TAG + boss + ": " + (mine != null
    ? "your PB <col=ff0000>" + formatTicks(mine) + "</col>" + (rank ? " (server rank #" + rank + ")" : "")
    : "you have no PB yet"));
  if (top) {
    let diff = "";
    if (mine != null && mine > top.ticks) diff = " (you are " + formatTicks(mine - top.ticks) + " behind)";
    else if (mine != null && mine === top.ticks) diff = " (tied)";
    player.sendMessage(TAG + "Server #1: <col=ffffff>" + top.name + "</col> <col=ff0000>" + formatTicks(top.ticks) + "</col>" + diff);
  } else {
    player.sendMessage(TAG + "No server record for " + boss + " yet.");
  }
  return true;
}

function speedrunsCommand(event) {
  const player = event?.player;
  if (!player) return false;
  if (!isEnabled()) {
    player.sendMessage(TAG + "The boss speedrun board is currently disabled.");
    return true;
  }
  ensureLoaded();
  const query = argsOf(event);
  if (!query) {
    const bosses = Object.keys(board.bosses).filter((boss) => board.bosses[boss]?.length).sort();
    if (!bosses.length) {
      player.sendMessage(TAG + "No server records yet. Kill a boss to set the first one!");
      return true;
    }
    player.sendMessage(TAG + "Server records (#1 per boss):");
    for (const boss of bosses) {
      const top = board.bosses[boss][0];
      player.sendMessage(boss + ": <col=ffffff>" + top.name + "</col> <col=ff0000>" + formatTicks(top.ticks) + "</col>");
    }
    return true;
  }
  const found = findBoss(query, player);
  if (!found.boss) {
    player.sendMessage(TAG + (found.matches.length
      ? "Which boss? " + found.matches.slice(0, 8).join(", ")
      : "No recorded times for '" + query + "'."));
    return true;
  }
  const rows = board.bosses[found.boss] ?? [];
  player.sendMessage(TAG + "Top " + TOP + " fastest at " + found.boss + ":");
  rows.forEach((row, index) => {
    player.sendMessage("#" + (index + 1) + " <col=ffffff>" + row.name + "</col> <col=ff0000>" + formatTicks(row.ticks) + "</col>" + dateText(row.at));
  });
  return true;
}

module.exports = {
  name: "ValBossSpeedruns",
  description: "Boss Personal Bests (val:bossPbs) and the server Boss Speedrun Board (top 10 per boss, ::pb, ::speedruns / ::records).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Boss Personal Bests & Server Speedrun Board",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Times boss and raid kills, keeps each player's personal bests (::pb [boss]) and a server top 10 per boss (::speedruns [boss], ::records), and announces new #1 server records.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.persistAttribute?.(PB_ATTRIBUTE, {});
    pluginApi.onCustomEvent("boss:timed", onTimed);
    pluginApi.onCustomEvent("boss:personal-best", onTimed);
    pluginApi.onCustomEvent("gauntlet:timed", onGauntletTimed);
    pluginApi.onCustomEvent("tob:completed", onTobCompleted);
    pluginApi.onCustomEvent("toa:raid-won", onToaWon);
    pluginApi.onPlayerDealtDamage(onDealtDamage);
    pluginApi.onNpcDeath(onNpcDeath);
    pluginApi.onServerStartup(() => { if (isEnabled()) loadBoard(); });
    pluginApi.registerCommand("pb", pbCommand, undefined, "Your boss Personal Bests (::pb [boss])");
    pluginApi.registerCommand("speedruns", speedrunsCommand, undefined, "Server boss speedrun records (::speedruns [boss])");
    pluginApi.registerCommand("records", speedrunsCommand, undefined, "Server boss speedrun records (::records [boss])");
  },
  _test: {
    SWITCH, PB_ATTRIBUTE, TOP, DEFAULT_SAVE_PATH, FALLBACK_BOSSES,
    isEnabled, formatTicks, recordKill, rankOf, loadBoard, saveBoard,
    onTimed, onGauntletTimed, onTobCompleted, onToaWon, onDealtDamage, onNpcDeath, onPlayerDeath,
    pbCommand, speedrunsCommand, findBoss,
    setApi(value) { api = value; },
    setSavePath(value) { savePath = value ? path.resolve(value) : DEFAULT_SAVE_PATH; board = null; },
    setTick(value) { tickOverride = value; },
    setClock(value) { clockOverride = value; },
    reset() { board = null; tickOverride = null; clockOverride = null; },
    board() { ensureLoaded(); return board; },
  },
};
