"use strict";

/**
 * Val: Phosani's Nightmare makes 2-6 standard attacks between specials instead of 1-5, and 1-5 before the first special of a phase instead of 0-4.
 * Switch "Val:phosaniSpecialGap": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:phosaniSpecialGap";
const EVENT = "val:phosani-special-gap";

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
  name: "ValPhosaniSpecialGap",
  description: "Val: Phosani's Nightmare makes 2-6 standard attacks between specials instead of 1-5, and 1-5 before the first special of a phase instead of 0-4.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Phosani longer gap between specials",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Phosani's Nightmare makes 2-6 standard attacks between specials instead of 1-5, and 1-5 before the first special of a phase instead of 0-4. The normal Nightmare is unchanged.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
