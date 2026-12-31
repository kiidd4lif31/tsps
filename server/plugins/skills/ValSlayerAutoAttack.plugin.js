"use strict";

const { dying: valEntityIsDying } = require("../world/ValDyingCheckFix.plugin");

/**
 * Val (Idea 11): Optional Off-by-Default Toggle to Attack the Next Same-Type Slayer Monster on Task.
 *
 * - Players opt in with ::slayerauto (or ::autoslayer) [on|off|status]. OFF by default.
 * - After killing an on-task normal Slayer monster, automatically engages the nearest alive
 *   same-type Slayer monster within 6 tiles on the same plane.
 * - Strict safety exclusions: NEVER fires for real bosses (npc-drop-overrides bossNpcs / cache
 *   boss param 1361 / boss Slayer tasks), raids, private instances, PvP, Wilderness, bots, or
 *   after the Slayer task finishes.
 *
 * Switch "Val:slayerAutoAttack": unset in world.json; ON live outside node --test, OFF under
 * node --test; explicit boolean wins.
 */

const fs = require("node:fs");
const path = require("node:path");

const SWITCH = "Val:slayerAutoAttack";
const ATTR = "val:slayerAutoAttack";
const SEARCH_RADIUS = 6;
const NPC_BOSS_PARAM = 1361;
const BOSS_TASK_ID = 98;

let api = null;
let core = null;
let overrideBossIds = null;

const hooks = {
  getSlayerTask: null,
  countsForTask: null,
  getWorldNpcs: null,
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

function getCore() {
  if (core) return core;
  if (api?.core) return api.core;
  return pluginManager()?.getCoreApi?.() ?? null;
}

function overrideBosses() {
  if (overrideBossIds) return overrideBossIds;
  overrideBossIds = new Set();
  try {
    const raw = fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-drop-overrides.json"), "utf8");
    const overrides = JSON.parse(raw);
    for (const id of Object.keys(overrides.bossNpcs ?? {}).map(Number)) {
      if (Number.isInteger(id)) overrideBossIds.add(id);
    }
  } catch { /* no overrides */ }
  return overrideBossIds;
}

function isBossNpc(npc) {
  if (!npc) return false;
  if (npc.getAttribute?.("echo-boss:encounter")) return true;
  if (npc.getDefinition?.()?.isBoss?.() === true) return true;
  const id = Number(npc.getId?.() ?? npc.getDefinition?.()?.getId?.());
  if (!Number.isInteger(id) || id < 0) return false;
  if (overrideBosses().has(id)) return true;
  try { return Number.isInteger(getCore()?.CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM)); } catch { return false; }
}

function isBot(player) {
  return !player || player.isBot === true || player.isPlayerBot === true ||
    (typeof player.isPlayerBot === "function" && player.isPlayerBot()) ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function isToggleOn(player) {
  return Boolean(player?.getAttribute?.(ATTR) === true);
}

function setToggle(player, on) {
  player?.setAttribute?.(ATTR, Boolean(on));
}

function getSlayerTasksModule() {
  try { return require("./slayer/Tasks.Slayer"); } catch { return null; }
}

function getSlayerDataModule() {
  try { return require("./slayer/Data.Slayer"); } catch { return null; }
}

function getActiveTask(player) {
  if (hooks.getSlayerTask) return hooks.getSlayerTask(player);
  const Tasks = getSlayerTasksModule();
  return Tasks?.current?.(player) ?? null;
}

function isBossTask(task) {
  if (!task) return false;
  const bossTaskId = getSlayerDataModule()?.BOSS_TASK_ID ?? BOSS_TASK_ID;
  if (task.taskId === bossTaskId) return true;
  if (Number(task.bossId) > 0) return true;
  if (task.boss === true || String(task.category ?? "").toLowerCase() === "boss") return true;
  return false;
}

function taskRemainingCount(task) {
  if (!task) return 0;
  return Number(task.count ?? task.remaining ?? task.amount ?? 0);
}

function taskMatchesNpc(task, npc, player) {
  if (!task || !npc) return false;
  if (hooks.countsForTask) return Boolean(hooks.countsForTask(task, npc, player));
  const Tasks = getSlayerTasksModule();
  if (typeof Tasks?.countsFor === "function") return Boolean(Tasks.countsFor(task, npc, player));
  return false;
}

function isBossOrExcludedArea(player, npc) {
  if ((player.getWildernessLevel?.() ?? 0) > 0) return true;
  if (player.getPrivateArea?.()) return true;
  const areaName = String(player.getArea?.()?.getName?.() ?? "").toLowerCase();
  if (/(wilderness|chambers|cox|theatre|tob|amascut|toa|boss rush|duel|arena|pvp|raid|echo|gauntlet|inferno|fight cave)/.test(areaName)) {
    return true;
  }
  if (isBossNpc(npc)) return true;
  return false;
}

function npcNameOf(npc) {
  return String(npc?.getDefinition?.()?.getName?.() ?? npc?.getName?.() ?? "").trim().toLowerCase();
}

function tileDistance(a, b) {
  if (!a || !b) return Infinity;
  const az = a.getZ?.() ?? a.z ?? 0;
  const bz = b.getZ?.() ?? b.z ?? 0;
  if (az !== bz) return Infinity;
  const ax = a.getX?.() ?? a.x;
  const ay = a.getY?.() ?? a.y;
  const bx = b.getX?.() ?? b.x;
  const by = b.getY?.() ?? b.y;
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

function findNextSlayerTarget(player, killedNpc) {
  if (!isEnabled() || !player || !killedNpc || isBot(player)) return null;
  if (!isToggleOn(player)) return null;
  if (valEntityIsDying(player) || (player.getHitpoints?.() ?? 1) <= 0) return null;
  if (isBossOrExcludedArea(player, killedNpc)) return null;

  // Never interrupt PvP
  const currentTarget = player.getCombat?.()?.getTarget?.();
  if (currentTarget && currentTarget.isPlayer?.()) return null;

  const task = getActiveTask(player);
  if (!task || taskRemainingCount(task) <= 0) return null;
  if (isBossTask(task)) return null;
  if (!taskMatchesNpc(task, killedNpc, player)) return null;

  const killedName = npcNameOf(killedNpc);
  if (!killedName) return null;

  const pLoc = player.getLocation?.();
  if (!pLoc) return null;

  const npcs = hooks.getWorldNpcs ? hooks.getWorldNpcs() : (getCore()?.World?.getNpcs?.() ?? []);
  const isMulti = Boolean(player.getArea?.()?.isMulti?.());
  let best = null;
  let bestDist = Infinity;

  for (const cand of npcs) {
    if (!cand || cand === killedNpc) continue;
    if (valEntityIsDying(cand) || (cand.getHitpoints?.() ?? 0) <= 0) continue;
    if (cand.isRegistered?.() === false) continue;
    if (npcNameOf(cand) !== killedName) continue;
    if (isBossOrExcludedArea(player, cand)) continue;
    if (!taskMatchesNpc(task, cand, player)) continue;

    // In single-way combat, skip NPCs already fighting someone else
    const candTarget = cand.getCombat?.()?.getTarget?.();
    if (!isMulti && candTarget && candTarget !== player) continue;

    const d = tileDistance(pLoc, cand.getLocation?.());
    if (d <= SEARCH_RADIUS && d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

function onNpcDeath(event) {
  const player = event?.killer ?? event?.player;
  const killedNpc = event?.npc;
  if (!player || !killedNpc || !player.isPlayer?.()) return;
  const next = findNextSlayerTarget(player, killedNpc);
  if (!next) return;
  try {
    player.getCombat?.()?.attack?.(next);
  } catch { /* mock */ }
}

function handleCommand(event) {
  const { player, parts } = event ?? {};
  if (event && typeof event === "object") event.handled = true;
  if (!isEnabled()) {
    player?.sendMessage?.("Slayer auto-attack is currently disabled on this world.");
    return true;
  }
  const arg = String(parts?.[1] ?? "").trim().toLowerCase();
  if (arg === "status") {
    player?.sendMessage?.("<col=00ffff>[Slayer Auto-Attack]</col> Currently " + (isToggleOn(player) ? "<col=00cc66>ON</col>" : "<col=ff7000>OFF</col>") + " (on-task normal Slayer monsters within " + SEARCH_RADIUS + " tiles; never bosses, raids, PvP, or Wilderness).");
    return true;
  }
  const next = arg === "on" ? true : arg === "off" ? false : !isToggleOn(player);
  setToggle(player, next);
  player?.sendMessage?.("<col=00ffff>[Slayer Auto-Attack]</col> Turned " + (next ? "<col=00cc66>ON</col>" : "<col=ff7000>OFF</col>") + ". (Only attacks the next same-type on-task Slayer monster within " + SEARCH_RADIUS + " tiles; never bosses, raids, PvP, or Wilderness.)");
  return true;
}

module.exports = {
  name: "ValSlayerAutoAttack",
  description: "Off-by-default toggle (::slayerauto) to automatically attack the nearest same-type on-task Slayer monster within 6 tiles (never bosses, raids, PvP, or Wilderness).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Slayer Auto-Attack Next Monster Toggle (::slayerauto)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds an off-by-default ::slayerauto toggle that engages the nearest same-type on-task Slayer monster within 6 tiles after a kill (never bosses, raids, PvP, or Wilderness).",
    },
  },
  SWITCH,
  ATTR,
  SEARCH_RADIUS,
  NPC_BOSS_PARAM,
  BOSS_TASK_ID,
  isEnabled,
  isBossNpc,
  isBossTask,
  isToggleOn,
  setToggle,
  findNextSlayerTarget,
  handleCommand,
  _test: {
    attach(pluginApi) { api = pluginApi; core = pluginApi?.core ?? null; },
    setHooks(next) { Object.assign(hooks, next); },
    onNpcDeath,
    resetState() {
      hooks.getSlayerTask = null;
      hooks.countsForTask = null;
      hooks.getWorldNpcs = null;
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi?.core ?? null;
    pluginApi.persistAttribute?.(ATTR, false);
    pluginApi.registerCommand("slayerauto", handleCommand, undefined, "Toggle auto-attacking the next same-type Slayer monster on task");
    pluginApi.registerCommand("autoslayer", handleCommand, undefined, "Toggle auto-attacking the next same-type Slayer monster on task");
    pluginApi.onNpcDeath(onNpcDeath);
  },
};
