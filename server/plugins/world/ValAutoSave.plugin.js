"use strict";

/**
 * Val: 2-minute periodic player autosave.
 *
 * Every 2 minutes, while at least one player is online, every online player is saved with
 * World.savePlayers("autosave"), so a power cut or crash loses at most about 2 minutes of progress.
 * With nobody online the tick does nothing (and logs nothing). The existing per-player Autosave plugin
 * (every 5-10 minutes, spread over ticks) is left as it is, and ::saveall already exists.
 *
 * Switch "Val:autoSave": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json value wins.
 */

const SWITCH = "Val:autoSave";
const INTERVAL_MS = 120_000;
const REASON = "autosave";

let api = null;
let timer = null;
/** Test seam: replaces World.savePlayers. */
let saveOverride = null;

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

function onlineCount() {
  const players = api?.core?.World?.getPlayers?.();
  if (!players) return 0;
  let count = 0;
  for (const player of players) if (player) count++;
  return count;
}

/** One interval tick. Returns the number of online players saved (0 when skipped). */
function tick() {
  if (!isEnabled()) return 0;
  const online = onlineCount();
  if (online <= 0) return 0;
  try {
    const save = saveOverride ?? ((reason) => api.core.World.savePlayers(reason));
    save(REASON);
    return online;
  } catch (error) {
    console.error("[val-autosave] Periodic player autosave failed", error);
    return 0;
  }
}

function start() {
  if (timer || !isEnabled()) return;
  timer = setInterval(() => {
    try {
      tick();
    } catch (error) {
      console.error("[val-autosave] Periodic player autosave failed", error);
    }
  }, INTERVAL_MS);
  timer.unref?.();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  name: "ValAutoSave",
  description: "Saves every online player every 2 minutes (while anyone is online), so a power cut or crash loses at most about 2 minutes.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "2-minute player autosave",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Every 2 minutes, saves all online players (World.savePlayers(\"autosave\")) while anyone is online.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    api.onServerStartup(start);
    api.onServerShutdown(stop);
  },
  _test: {
    SWITCH, INTERVAL_MS, REASON, isEnabled, tick, start, stop,
    isRunning: () => timer !== null,
    getTimer: () => timer,
    setSaveOverride: (fn) => { saveOverride = fn; },
  },
};
