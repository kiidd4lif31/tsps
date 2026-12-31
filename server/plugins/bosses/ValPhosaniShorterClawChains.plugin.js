"use strict";

/**
 * Val: Phosani's Nightmare sends 3 sets of claws with her flowers and spores instead of 5 and 6. Desperation phase claws are unchanged.
 * Switch "Val:phosaniShorterClawChains": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:phosaniShorterClawChains";
const EVENT = "val:phosani-shorter-claw-chains";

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
  name: "ValPhosaniShorterClawChains",
  description: "Val: Phosani's Nightmare sends 3 sets of claws with her flowers and spores instead of 5 and 6. Desperation phase claws are unchanged.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Phosani shorter claw chains",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Phosani's Nightmare sends 3 sets of claws with her flowers and spores instead of 5 and 6. Desperation phase claws are unchanged. The normal Nightmare is unchanged.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
};
