"use strict";

/**
 * Val: Kraken unlocked, plus the ::teleports Kraken destination inside the boss lair.
 *
 * - Kraken Cove (public cove and the 25,000-coin private room) only lets a player attack the
 *   Kraken, its Enormous Tentacles and cave krakens on a Kraken / cave kraken Slayer task
 *   (Area.Kraken.js, Instance.Kraken.js: canAttack and refusesOffTask). While this switch is on,
 *   Area.Kraken.js and Instance.Kraken.js ask "val:kraken-off-task" and skip that task gate, so
 *   Kraken can be fought off-task. The 87 Slayer requirement (Combat.Slayer.js) is unchanged.
 * - The ::teleports Bosses tab "Kraken" (also opened from the Edgeville Spiritual Fairy Tree)
 *   lands on the surface by the cove entrance (2276, 3610, 0). While this switch is on,
 *   TeleportInterface.plugin.js asks "val:kraken-teleport" and lands it inside the Kraken boss
 *   lair on the shore tile south of the boss pool (2280, 10031, 0), the verified Kraken loot tile,
 *   three tiles from the boss whirlpool, where a fishing explosive can be thrown straight away.
 *
 * Switch "Val:krakenUnlocked": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json boolean wins.
 */
const SWITCH = "Val:krakenUnlocked";
/** Shore tile south of the boss pool (Loot.Kraken.js LOOT_TILE); walkable. */
const LAIR_LANDING = Object.freeze([2280, 10031, 0]);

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

function onOffTask(request) {
  if (request && isEnabled()) request.allowed = true;
}

function onDestination(request) {
  if (request && isEnabled()) request.tile = [...LAIR_LANDING];
}

module.exports = {
  name: "ValKrakenUnlocked",
  description: "Val: Kraken Cove can be fought off a Slayer task, and the ::teleports Kraken destination lands inside the Kraken boss lair.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Unlock Kraken off-task and land the Kraken teleport in the boss lair",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Lets players attack the Kraken, its tentacles and cave krakens in the public cove and the private room without a Kraken / cave kraken task, and lands the ::teleports Kraken destination inside the boss lair at (2280, 10031, 0).",
    },
  },
  register(api) {
    api.onCustomEvent("val:kraken-off-task", onOffTask);
    api.onCustomEvent("val:kraken-teleport", onDestination);
  },
  SWITCH,
  _test: { isEnabled, onOffTask, onDestination, LAIR_LANDING },
};
