"use strict";

/**
 * Val: applies The Nightmare's and Phosani's Nightmare's attacks when they land.
 * Switch "Val:nightmareImpactTiming": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:nightmareImpactTiming";
const EVENT = "val:nightmare-impact-timing";

let api = null;

function isEnabled() {
  let raw;
  if (api?.getPluginConfig) {
    raw = api.getPluginConfig(SWITCH, undefined);
  } else {
    try {
      raw = require("../../dist/plugins/PluginManager").PluginManager.getPluginConfig(SWITCH, undefined);
    } catch {
      raw = undefined;
    }
  }
  if (typeof raw === "boolean") return raw;
  return !(process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT));
}

function register(pluginApi) {
  api = pluginApi;
  api.onCustomEvent(EVENT, (request) => {
    if (request) request.enabled = isEnabled();
  });
}

module.exports = {
  name: "ValNightmareImpactTiming",
  description: "Val: checks protection prayers and ground attack positions when Nightmare attacks land.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Nightmare and Phosani damage on impact",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Checks protection prayers when Nightmare and Phosani hits land, and checks the player's position after movement when claws, surges, melee attacks and Corpse Flower flies land.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
