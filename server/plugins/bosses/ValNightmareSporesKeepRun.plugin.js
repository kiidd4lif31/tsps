"use strict";

/**
 * Val: Spores in The Nightmare and Phosani's Nightmare neither turn off running nor prevent turning it on. Yawning, prayer drain and slower attacks remain.
 * Switch "Val:nightmareSporesKeepRun": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:nightmareSporesKeepRun";
const EVENT = "val:nightmare-spores-keep-run";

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
  name: "ValNightmareSporesKeepRun",
  description: "Val: Spores in The Nightmare and Phosani's Nightmare neither turn off running nor prevent turning it on. Yawning, prayer drain and slower attacks remain.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Nightmare and Phosani spores keep running",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Spores in The Nightmare and Phosani's Nightmare neither turn off running nor prevent turning it on. Yawning, prayer drain and slower attacks remain.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
