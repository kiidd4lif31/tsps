"use strict";

/**
 * Val: Well of Goodwill in Edgeville.
 *
 * A "Well of Goodwill" (custom loc 65001, the classic 2x2 Well 884 model, with Inspect and Donate options)
 * stands at (3084, 3502, 0) in the Edgeville hub, replacing the regular well (MAR-166), covering (3094..3095, 3502..3503): open ground east of
 * world spawn (3089, 3502), one tile west of the Emblem Trader (3096, 3503), with open walkways around it.
 *
 * Players donate coins from their inventory with ::well donate <amount> (2.5m, 500k, 2500000, 2,500,000 or
 * "all" up to what the Well still needs). The minimum donation is 100,000 GP (or exactly what is left when
 * less than 100,000 GP is needed). Every donation is announced server-wide with the progress.
 *
 * When the Well reaches 10,000,000 GP (about 2.5M each for 4 players), a 2-hour server-wide boost starts:
 * +25% XP in every skill (onCanGainExperience multiplier) and +10% Boss & Raid Drop Rate (the same
 * "npc-drops:chance" rare boss rows and boss/raid "drops:chance" unique rolls as Weekend Bonus Events).
 * Both multiply on top of the world's rates, mode boosts and Weekend Bonus Events.
 * Donations while the boost is active count toward the next fill; each further 10M GP adds 2 hours to the
 * running boost (any GP past 10M carries over to the next fill).
 *
 * ::well (or Inspect on the Well) shows progress, the boost time left and how to donate.
 * The pool and the boost expiry are saved in data/saves/val-well-of-goodwill.json across restarts.
 *
 * Switch "Val:wellOfGoodwill": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json value wins.
 */

const fs = require("fs");
const path = require("path");

const SWITCH = "Val:wellOfGoodwill";
const WELL_ID = 65001;
const WELL_BASE_ID = 884;
const WELL_NAME = "Well of Goodwill";
// MAR-166: the Well of Goodwill replaces the regular Edgeville well (884) at (3084, 3502, 0); it used to
// stand at (3094, 3502, 0), north of the bank.
const WELL = { x: 3084, y: 3502, z: 0, type: 10, face: 1, sizeX: 2, sizeY: 2 };
const OLD_WELL = { x: 3094, y: 3502, z: 0 };
const REGULAR_WELL_ID = 884;
const THRESHOLD = 10_000_000;
const MIN_DONATION = 100_000;
const BOOST_MS = 2 * 60 * 60 * 1000;
const XP_MULTIPLIER = 1.25;
const BOSS_DROP_MULTIPLIER = 1.1;
const RARE_CHANCE = 1 / 10;
const NPC_BOSS_PARAM = 1361;
const COINS = 995;
const TAG = "<col=0088cc>[Well of Goodwill]</col> ";
const BOSS_DROP_SOURCES = new Set([
  "barrows", "moons of peril", "doom of mokhaiotl", "zalcano", "the gauntlet", "the corrupted gauntlet",
  "fortis colosseum", "chambers of xeric", "theatre of blood", "tombs of amascut",
]);

let api = null;
let clock = null;
let stateFilePath = path.resolve(__dirname, "..", "..", "data", "saves", "val-well-of-goodwill.json");
let state = { pool: 0, boostUntil: 0 };
let loaded = false;
let overrideBossIds = null;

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

function now() {
  return clock ?? Date.now();
}

// --- Persistence ---
function loadState() {
  loaded = true;
  state = { pool: 0, boostUntil: 0 };
  try {
    if (!fs.existsSync(stateFilePath)) return;
    const raw = JSON.parse(fs.readFileSync(stateFilePath, "utf8"));
    if (raw && typeof raw === "object") {
      const pool = Math.floor(Number(raw.pool));
      const boostUntil = Math.floor(Number(raw.boostUntil));
      state.pool = Number.isFinite(pool) && pool > 0 ? Math.min(pool, THRESHOLD - 1) : 0;
      state.boostUntil = Number.isFinite(boostUntil) && boostUntil > 0 ? boostUntil : 0;
    }
  } catch {
    // Unreadable file: start from an empty Well.
  }
}

function saveState() {
  try {
    fs.mkdirSync(path.dirname(stateFilePath), { recursive: true });
    const tmp = stateFilePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, stateFilePath);
  } catch {
    // Ignore disk write failures in read-only contexts.
  }
}

function ensureLoaded() {
  if (!loaded) loadState();
}

// --- Helpers ---
const fmt = (n) => Math.floor(Number(n) || 0).toLocaleString("en-US");

function boostActive(ms = now()) {
  ensureLoaded();
  return isEnabled() && state.boostUntil > ms;
}

function remainingText(ms) {
  const totalMin = Math.max(0, Math.ceil(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return h + "h " + m + "m";
  return m + "m";
}

function broadcast(text) {
  const players = api?.core?.World?.getPlayers?.();
  if (!players) return;
  for (const reader of players) reader?.sendMessage?.(text);
}

function playerName(player) {
  return player?.getUsername?.() ?? player?.getName?.() ?? "Someone";
}

/** Parses 2500000, 2,500,000, 500k, 2.5m, 1b. Returns a positive integer or null. */
function parseAmount(text) {
  const s = String(text ?? "").trim().toLowerCase().replace(/,/g, "").replace(/_/g, "");
  const m = /^(\d+(?:\.\d+)?)([kmb]?)$/.exec(s);
  if (!m) return null;
  const mult = { "": 1, k: 1e3, m: 1e6, b: 1e9 }[m[2]];
  const value = Math.floor(Number(m[1]) * mult + 1e-6);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function needed() {
  return THRESHOLD - state.pool;
}

// --- Status ---
function statusLines() {
  ensureLoaded();
  const lines = [];
  lines.push(TAG + "Edgeville Well of Goodwill: <col=0000ff>" + fmt(state.pool) + " / " + fmt(THRESHOLD) + " GP</col> donated (" + fmt(needed()) + " GP to go).");
  if (state.boostUntil > now()) {
    lines.push("The Well of Goodwill boost is <col=00aa00>ACTIVE</col>: +25% XP and +10% Boss & Raid drop rate, " + remainingText(state.boostUntil - now()) + " left. Donations now count toward the next fill, which adds 2 more hours.");
  } else {
    lines.push("When filled, the whole server gets +25% XP and +10% Boss & Raid drop rate for 2 hours.");
  }
  lines.push("Donate coins from your inventory with ::well donate <amount> (e.g. ::well donate 2.5m, 500k or all). Minimum " + fmt(MIN_DONATION) + " GP.");
  return lines;
}

// --- Donations ---
function donate(player, text) {
  ensureLoaded();
  const inv = player.getInventory?.();
  if (!inv) return;
  const coins = Number(inv.getAmount?.(COINS)) || 0;
  const left = needed();
  let amount;
  if (String(text ?? "").toLowerCase() === "all") {
    amount = Math.min(coins, left);
    if (amount <= 0) {
      player.sendMessage("You have no coins in your inventory to donate.");
      return;
    }
  } else {
    amount = parseAmount(text);
    if (amount === null) {
      player.sendMessage("Usage: ::well donate <amount>, e.g. ::well donate 2.5m, ::well donate 500k or ::well donate all.");
      return;
    }
  }
  if (amount > left) amount = left; // never take more than the Well still needs
  const minimum = Math.min(MIN_DONATION, left);
  if (amount < minimum) {
    player.sendMessage("The minimum Well of Goodwill donation is " + fmt(minimum) + " GP.");
    return;
  }
  if (coins < amount) {
    player.sendMessage("You don't have " + fmt(amount) + " coins in your inventory (you have " + fmt(coins) + ").");
    return;
  }
  inv.delete(COINS, amount);
  state.pool += amount;
  const name = playerName(player);
  let filled = false;
  if (state.pool >= THRESHOLD) {
    filled = true;
    state.pool -= THRESHOLD;
    const t = now();
    state.boostUntil = (state.boostUntil > t ? state.boostUntil : t) + BOOST_MS;
  }
  saveState();
  broadcast(TAG + name + " donated " + fmt(amount) + " GP. Progress: " + fmt(state.pool) + " / " + fmt(THRESHOLD) + " GP.");
  if (filled) {
    broadcast("<col=0088cc>[Well of Goodwill]</col> <col=ff0000>The Well of Goodwill is full!</col> Everyone gets +25% XP and +10% Boss & Raid drop rate. Boost time left: " + remainingText(state.boostUntil - now()) + ".");
  }
  player.sendMessage("Thank you for supporting the server!");
}

function command({ player, parts } = {}) {
  if (!player?.sendMessage) return true;
  if (!isEnabled()) {
    player.sendMessage("The Well of Goodwill is currently disabled on this server.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub === "" || sub === "status" || sub === "info") {
    for (const line of statusLines()) player.sendMessage(line);
    return true;
  }
  if (sub === "donate" || sub === "give") {
    if (parts?.[2] === undefined) {
      player.sendMessage("Usage: ::well donate <amount>, e.g. ::well donate 2.5m, ::well donate 500k or ::well donate all.");
      return true;
    }
    donate(player, parts[2]);
    return true;
  }
  player.sendMessage("Usage: ::well to see the Well of Goodwill status, or ::well donate <amount>.");
  return true;
}

// --- Well object ---
function isOurWell(event) {
  const obj = event?.object;
  const id = event?.objectId ?? (typeof obj?.getId === "function" ? obj.getId() : obj?.id);
  if (id !== WELL_ID) return false;
  const loc = typeof obj?.getLocation === "function" ? obj.getLocation() : obj?.location;
  if (!loc) return true;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z;
  return x === WELL.x && y === WELL.y && z === WELL.z;
}

function inspectWell(event) {
  if (!isEnabled() || !isOurWell(event)) return false;
  for (const line of statusLines()) event.player.sendMessage(line);
  return true;
}

function donateWell(event) {
  if (!isEnabled() || !isOurWell(event)) return false;
  for (const line of statusLines()) event.player.sendMessage(line);
  event.player.sendMessage("To donate, type ::well donate <amount>, for example ::well donate 2.5m.");
  return true;
}

function wellsAt(MapObjects, Location) {
  return (MapObjects.getObjectsAt(new Location(WELL.x, WELL.y, WELL.z), null) || []).filter((o) => o.getId() === WELL_ID);
}

function spawnWell(core) {
  if (!isEnabled() || !core) return false;
  const { GameObject, Location, ObjectManager, RegionManager, MapObjects } = core;
  if (RegionManager?.loadMapFiles) RegionManager.loadMapFiles(WELL.x, WELL.y);
  // Remove the regular well (and a copy left at the old spot by an earlier layout) before placing ours.
  if (MapObjects) {
    for (const [wx, wy, id] of [[WELL.x, WELL.y, REGULAR_WELL_ID], [OLD_WELL.x, OLD_WELL.y, WELL_ID]]) {
      for (const obj of [...(MapObjects.getObjectsAt(new Location(wx, wy, WELL.z), null) || [])]) {
        if (obj && obj.getId() === id && obj.getLocation().getX() === wx && obj.getLocation().getY() === wy) {
          ObjectManager.deregister(obj, true);
        }
      }
    }
  }
  if (MapObjects && wellsAt(MapObjects, Location).length > 0) return true;
  ObjectManager.register(new GameObject(WELL_ID, new Location(WELL.x, WELL.y, WELL.z), WELL.type, WELL.face, null), true);
  return true;
}

function onStartup() {
  loadState();
  spawnWell(api.core);
}

// --- Boost hooks ---
function overrideBosses() {
  if (overrideBossIds) return overrideBossIds;
  overrideBossIds = new Set();
  try {
    const overrides = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-drop-overrides.json"), "utf8"));
    for (const id of Object.keys(overrides.bossNpcs ?? {}).map(Number)) if (Number.isInteger(id)) overrideBossIds.add(id);
  } catch {
    // No overrides: the cache's boss param decides.
  }
  return overrideBossIds;
}

function isBoss(npcId) {
  if (npcId === null || npcId === undefined || npcId === "") return false;
  const id = Number(npcId);
  if (!Number.isInteger(id) || id < 0) return false;
  if (overrideBosses().has(id)) return true;
  const core = api?.core;
  return Number.isInteger(core?.CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM));
}

/** onCanGainExperience: +25% XP in every skill while the boost runs. */
function experience(event) {
  if (!event?.player || !boostActive()) return;
  event.multiplier = (Number(event.multiplier) || 1) * XP_MULTIPLIER;
}

function npcDropChance(request) {
  if (!request?.player || !Array.isArray(request.rules) || !boostActive()) return;
  const npcId = request.npcId ?? request.npc?.getId?.();
  if (!isBoss(npcId)) return;
  request.rules.push({ pattern: /.*/, multiplier: BOSS_DROP_MULTIPLIER, rarerThan: RARE_CHANCE });
}

function dropChance(request) {
  if (!request?.player || !Array.isArray(request.rules) || !boostActive()) return;
  if (!BOSS_DROP_SOURCES.has(String(request.source ?? "").trim().toLowerCase())) return;
  request.rules.push({ pattern: /.*/, multiplier: BOSS_DROP_MULTIPLIER });
}

function loginNotice({ player } = {}) {
  if (!player?.sendMessage || !boostActive()) return;
  player.sendMessage(TAG + "The Well of Goodwill boost is active: +25% XP and +10% Boss & Raid drop rate, " + remainingText(state.boostUntil - now()) + " left.");
}

module.exports = {
  name: "ValWellOfGoodwill",
  description: "Edgeville Well of Goodwill: players donate coins (::well donate); at 10,000,000 GP the server gets 2 hours of +25% XP and +10% Boss & Raid drop rate.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Well of Goodwill",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Spawns the Well of Goodwill at (3094, 3502) in Edgeville. Donations (::well donate <amount>, minimum 100,000 GP) fill it at 10,000,000 GP for 2 hours of +25% XP and +10% Boss & Raid drop rate. ::well shows the status.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onServerStartup(onStartup);
    pluginApi.onCanGainExperience(experience);
    pluginApi.onCustomEvent("npc-drops:chance", npcDropChance);
    pluginApi.onCustomEvent("drops:chance", dropChance);
    pluginApi.onPlayerLogin(loginNotice);
    pluginApi.registerCommand("well", command, undefined, "Well of Goodwill status (::well) or donate (::well donate <amount>)");
    pluginApi.onObjectInteraction(WELL_NAME, { Inspect: inspectWell, Donate: donateWell });
  },
  _test: {
    SWITCH, WELL_ID, WELL_BASE_ID, WELL_NAME, WELL, OLD_WELL, REGULAR_WELL_ID, THRESHOLD, MIN_DONATION, BOOST_MS, XP_MULTIPLIER, BOSS_DROP_MULTIPLIER,
    isEnabled, loadState, saveState, parseAmount, statusLines, command, donate, spawnWell, isOurWell, inspectWell, donateWell,
    experience, npcDropChance, dropChance, boostActive, loginNotice,
    getState: () => ({ ...state }),
    setApi: (value) => { api = value; },
    setClock: (ms) => { clock = ms; },
    setStateFile: (file) => { stateFilePath = file; loaded = false; },
  },
};
