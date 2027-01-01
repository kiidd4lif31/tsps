"use strict";

/**
 * Val: Phosani's Nightmare has two shield and totem phases; the second totem blast kills her, with no desperation phase.
 * Switch "Val:phosaniTwoPhases": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:phosaniTwoPhases";
const EVENT = "val:phosani-two-phases";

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
  name: "ValPhosaniTwoPhases",
  description: "Val: Phosani's Nightmare has two shield and totem phases; the second totem blast kills her, with no desperation phase.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Phosani two phases without desperation",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Phosani: two shield and totem phases. The first totem blast halves her health and the second kills her, with no desperation phase.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
