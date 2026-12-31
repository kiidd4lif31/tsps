"use strict";

/**
 * Val: fixes for The Nightmare and Phosani's Nightmare entry and delayed special attacks.
 * Switch "Val:nightmareFightFixes": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:nightmareFightFixes";
const EVENT = "val:nightmare-fight-fixes";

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
  name: "ValNightmareFightFixes",
  description: "Val: fixes Nightmare entry transitions, abandoned instances and delayed special attacks.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Nightmare entry and fight fixes",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Lets players join a Nightmare dream while its first player is entering, cleans up abandoned entries, ignores repeated entry clicks and stops delayed attacks after the fight or player has left.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
