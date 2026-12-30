"use strict";

/**
 * Val (Idea 10): Chambers of Xeric Leader Combat Room Picker (::coxrooms) & Starting Supply Chest (::coxsupplies).
 *
 * - Normal CoX party leaders can pick 2 to 6 combat rooms with ::coxrooms tekton,muttadiles,mystics,shamans
 *   (or ::coxrooms clear to return to random layouts). Challenge Mode is unaffected.
 * - Inside a normal CoX raid, each human raider can claim a limited starter supply kit once per raid
 *   via ::coxsupplies: 1 Overload (+) (4), 3 Xeric's aid (+) (4), 2 Revitalisation (+) (4),
 *   1 Prayer enhance (+) (4), and 4 top-tier cooked CoX fish.
 * - Players who still gather/craft supplies keep all normal Herblore XP and preparation points.
 *
 * Switch "Val:coxCustomLayout": unset in world.json; ON live outside node --test, OFF under node --test;
 * explicit boolean wins.
 */

const SWITCH = "Val:coxCustomLayout";
const ATTR = "val:coxRooms";
const MIN_ROOMS = 2;
const MAX_ROOMS = 6;

const ROOM_ALIASES = Object.freeze({
  tekton: "TEKTON",
  vasa: "VASA_NISTIRIO",
  guardians: "GUARDIANS",
  mystics: "DARK_ALTAR_ROOM",
  shamans: "LIZARDMEN_SHAMAN",
  muttadiles: "MUTTADILES",
  mutta: "MUTTADILES",
  vanguards: "VANGUARD",
  vangs: "VANGUARD",
  vespula: "VESPULA",
  vesp: "VESPULA",
});

/** Limited starting supply kit (real CoX raid item IDs). */
const STARTER_SUPPLIES = Object.freeze([
  { id: 20996, amount: 1, name: "Overload (+) (4)" },
  { id: 20984, amount: 3, name: "Xeric's aid (+) (4)" },
  { id: 20960, amount: 2, name: "Revitalisation (+) (4)" },
  { id: 20972, amount: 1, name: "Prayer enhance (+) (4)" },
  { id: 20868, amount: 4, name: "Cooked psykk/pysk fish" },
]);

let api = null;
const hooks = {
  getCoxRaidOf: null,
  giveSupplyItem: null,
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
    const cfg = pm.getPluginConfig(SWITCH, undefined);
    if (typeof cfg === "boolean") return cfg;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function isBot(player) {
  return !player || player.isBot === true || player.isPlayerBot === true ||
    (typeof player.isPlayerBot === "function" && player.isPlayerBot()) ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function userKeyOf(p) {
  return String(p?.getUsername?.() ?? p?.username ?? "").trim().toLowerCase();
}

function getChosenRooms(player) {
  const raw = player?.getAttribute?.(ATTR);
  return Array.isArray(raw) ? raw.filter((r) => typeof r === "string") : [];
}

function setChosenRooms(player, rooms) {
  player?.setAttribute?.(ATTR, Array.isArray(rooms) && rooms.length > 0 ? [...rooms] : null);
}

function parseRoomList(raw) {
  const tokens = String(raw ?? "")
    .toLowerCase()
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  const unknown = [];
  for (const t of tokens) {
    const mapped = ROOM_ALIASES[t];
    if (!mapped) {
      unknown.push(t);
    } else if (!out.includes(mapped)) {
      out.push(mapped);
    }
  }
  return { rooms: out, unknown };
}

function resolveCustomLayout(raid, Layout, keepResources = false) {
  if (!isEnabled() || !raid || raid.challenge) return null;
  const leader = raid.party?.leader ?? null;
  if (!leader) return null;
  const chosen = getChosenRooms(leader);
  if (chosen.length < MIN_ROOMS) return null;
  return Layout.customCombatLayout(chosen, keepResources);
}

function getCoxRaidOf(player) {
  if (hooks.getCoxRaidOf) return hooks.getCoxRaidOf(player);
  try {
    const CoxState = require("../minigames/cox/RaidState.ChambersOfXeric");
    return CoxState?.raidOf?.(player) ?? null;
  } catch {
    return null;
  }
}

function claimStarterSupplies(player) {
  if (!isEnabled()) {
    player?.sendMessage?.("CoX starting supply chest is currently disabled.");
    return { ok: false, reason: "disabled" };
  }
  if (!player || isBot(player)) return { ok: false, reason: "invalid-player" };
  const raid = getCoxRaidOf(player);
  if (!raid || raid.destroyed) {
    player.sendMessage?.("<col=ff0000>[CoX Supply Chest]</col> You must be inside a normal Chambers of Xeric raid to claim starter supplies.");
    return { ok: false, reason: "not-in-raid" };
  }
  if (raid.challenge) {
    player.sendMessage?.("<col=ff0000>[CoX Supply Chest]</col> Starter supplies are not available in Challenge Mode.");
    return { ok: false, reason: "challenge-mode" };
  }
  raid.__valSupplyClaimed = raid.__valSupplyClaimed || new Set();
  const key = userKeyOf(player);
  if (raid.__valSupplyClaimed.has(key)) {
    player.sendMessage?.("<col=ff7000>[CoX Supply Chest]</col> You already claimed your starter supply kit for this raid.");
    return { ok: false, reason: "already-claimed" };
  }
  const totalSlotsNeeded = STARTER_SUPPLIES.reduce((sum, s) => sum + s.amount, 0);
  const inv = player.getInventory?.();
  if (!hooks.giveSupplyItem && inv && typeof inv.getFreeSlots === "function" && inv.getFreeSlots() < totalSlotsNeeded) {
    player.sendMessage?.("<col=ff0000>[CoX Supply Chest]</col> You need at least " + totalSlotsNeeded + " free inventory slots to claim starter supplies.");
    return { ok: false, reason: "no-space" };
  }

  raid.__valSupplyClaimed.add(key);
  for (const s of STARTER_SUPPLIES) {
    if (hooks.giveSupplyItem) {
      hooks.giveSupplyItem(player, s.id, s.amount);
    } else if (inv && typeof inv.add === "function") {
      for (let i = 0; i < s.amount; i++) inv.add(s.id, 1);
    }
  }
  player.sendMessage?.("<col=00cc66>[CoX Supply Chest]</col> Claimed your starter kit: 1 Overload (+), 3 Xeric's aid (+), 2 Revitalisation (+), 1 Prayer enhance (+), and 4 cooked raid fish.");
  return { ok: true, items: STARTER_SUPPLIES };
}

function handleRoomsCommand(event) {
  const { player, parts } = event ?? {};
  if (event && typeof event === "object") event.handled = true;
  if (!isEnabled()) {
    player?.sendMessage?.("CoX custom combat rooms are currently disabled.");
    return true;
  }
  const rest = (parts ?? []).slice(1).join(" ").trim();
  if (!rest || rest === "status") {
    const cur = getChosenRooms(player);
    player?.sendMessage?.("<col=00ffff>[CoX Rooms]</col> Current custom rooms: " + (cur.length ? cur.join(", ") : "Random (default)") + ".");
    player?.sendMessage?.("Usage: ::coxrooms tekton,muttadiles,mystics,shamans (2-6 rooms) | ::coxrooms clear");
    player?.sendMessage?.("Rooms: tekton, vasa, guardians, mystics, shamans, muttadiles, vanguards, vespula");
    return true;
  }
  if (rest === "clear" || rest === "reset" || rest === "random") {
    setChosenRooms(player, []);
    player?.sendMessage?.("<col=00cc66>[CoX Rooms]</col> Reset to random CoX layouts.");
    return true;
  }
  const { rooms, unknown } = parseRoomList(rest);
  if (unknown.length > 0) {
    player?.sendMessage?.("<col=ff0000>[CoX Rooms]</col> Unknown room(s): " + unknown.join(", ") + ". Valid: tekton, vasa, guardians, mystics, shamans, muttadiles, vanguards, vespula.");
    return true;
  }
  if (rooms.length < MIN_ROOMS || rooms.length > MAX_ROOMS) {
    player?.sendMessage?.("<col=ff0000>[CoX Rooms]</col> Pick between " + MIN_ROOMS + " and " + MAX_ROOMS + " unique combat rooms.");
    return true;
  }
  setChosenRooms(player, rooms);
  player?.sendMessage?.("<col=00cc66>[CoX Rooms]</col> Saved custom CoX combat rooms (" + rooms.length + "): " + rooms.join(", ") + ". Applies whenever you lead a normal CoX raid!");
  return true;
}

module.exports = {
  name: "ValCoxCustomLayout",
  description: "Chambers of Xeric leader combat-room picker (::coxrooms) and optional once-per-raid starting supply chest (::coxsupplies).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable CoX Leader Room Picker & Starting Supply Chest",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Lets normal CoX party leaders pick 2-6 combat rooms (::coxrooms) and gives raiders an optional once-per-raid starting supply kit (::coxsupplies).",
    },
  },
  SWITCH,
  ATTR,
  MIN_ROOMS,
  MAX_ROOMS,
  ROOM_ALIASES,
  STARTER_SUPPLIES,
  isEnabled,
  getChosenRooms,
  setChosenRooms,
  parseRoomList,
  resolveCustomLayout,
  claimStarterSupplies,
  handleRoomsCommand,
  _test: {
    attach(pluginApi) { api = pluginApi; },
    setHooks(next) { Object.assign(hooks, next); },
    resetState() { hooks.getCoxRaidOf = null; hooks.giveSupplyItem = null; },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.persistAttribute?.(ATTR, null);
    pluginApi.registerCommand("coxrooms", handleRoomsCommand, undefined, "Pick combat rooms for normal CoX raids");
    pluginApi.registerCommand("coxsupplies", (event) => {
      if (event && typeof event === "object") event.handled = true;
      claimStarterSupplies(event?.player);
      return true;
    }, undefined, "Claim limited starting CoX raid supplies (once per normal raid)");
  },
};
