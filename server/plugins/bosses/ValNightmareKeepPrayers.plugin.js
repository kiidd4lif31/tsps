"use strict";

/**
 * Val: The Nightmare and Phosani's Nightmare do not switch the player's prayers off; normal prayer drain, spore yawns and the curse remain.
 * Switch "Val:nightmareKeepPrayers": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:nightmareKeepPrayers";
const EVENT = "val:nightmare-keep-prayers";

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
  name: "ValNightmareKeepPrayers",
  description: "Val: The Nightmare and Phosani's Nightmare do not switch the player's prayers off; normal prayer drain, spore yawns and the curse remain.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Nightmare and Phosani keep player prayers",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Spores in The Nightmare and Phosani's Nightmare neither turn off running nor prevent turning it on. Yawning, prayer drain and slower attacks remain.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
