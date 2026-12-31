"use strict";

/**
 * Val: Phosani's Nightmare sleepwalkers, including desperation ones, move one tile every two ticks instead of every tick.
 * Switch "Val:phosaniSlowSleepwalkers": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:phosaniSlowSleepwalkers";
const EVENT = "val:phosani-slow-sleepwalkers";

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
  name: "ValPhosaniSlowSleepwalkers",
  description: "Val: Phosani's Nightmare sleepwalkers, including desperation ones, move one tile every two ticks instead of every tick.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Phosani slower sleepwalkers",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Phosani's Nightmare sleepwalkers, including desperation ones, move one tile every two ticks instead of every tick. The normal Nightmare is unchanged.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
