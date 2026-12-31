"use strict";

/**
 * Val: reduces Phosani's Nightmare's shield to 200 per phase.
 * Switch "Val:phosaniShield200": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:phosaniShield200";
const EVENT = "val:phosani-shield-200";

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
  name: "ValPhosaniShield200",
  description: "Val: gives Phosani's Nightmare a 200-point shield in each phase.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Phosani shield of 200 per phase",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Reduces Phosani's Nightmare shield from 400 to 200 in each phase. The normal Nightmare is unchanged.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
