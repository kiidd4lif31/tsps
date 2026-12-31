"use strict";

/**
 * Val: Phosani's Nightmare totems need 80 charge instead of 200, a 60% reduction. The totem blast removes the same boss health as before.
 * Switch "Val:phosaniTotemsReduced": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:phosaniTotemsReduced";
const EVENT = "val:phosani-totems-reduced";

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
  name: "ValPhosaniTotemsReduced",
  description: "Val: Phosani's Nightmare totems need 80 charge instead of 200, a 60% reduction. The totem blast removes the same boss health as before.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Phosani reduced totem charge",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Phosani's Nightmare totems need 80 charge instead of 200, a 60% reduction. The totem blast removes the same boss health as before. The normal Nightmare is unchanged.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
