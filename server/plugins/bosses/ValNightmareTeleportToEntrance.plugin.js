"use strict";

/**
 * Val: Nightmare and Phosani's Nightmare teleports land in the Sisterhood Sanctuary,
 * directly in front of their separate entrances, instead of in Slepe.
 * The landing tiles are the same outside-instance tiles used when leaving each dream.
 *
 * Switch "Val:nightmareTeleportToEntrance": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const { lobby } = require("./data/nightmare.json");
const SWITCH = "Val:nightmareTeleportToEntrance";
const EVENT = "val:nightmare-teleport-to-entrance";

const LANDINGS = Object.freeze({
  nightmare: Object.freeze({
    tile: Object.freeze([...lobby.exit]),
    description: "Sisterhood Sanctuary, right in front of the sleeping Nightmare. Choose Disturb to enter.",
  }),
  "phosanis-nightmare": Object.freeze({
    tile: Object.freeze([...lobby.phosaniExit]),
    description: "Sisterhood Sanctuary, right in front of the Pool of Nightmares. Drink from it to enter Phosani's Nightmare.",
  }),
});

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

function onDestination(request) {
  if (!request || !Object.prototype.hasOwnProperty.call(LANDINGS, request.key) || !isEnabled()) return;
  const landing = LANDINGS[request.key];
  request.tile = [...landing.tile];
  request.description = landing.description;
}

function register(pluginApi) {
  api = pluginApi;
  api.onCustomEvent(EVENT, onDestination);
}

module.exports = {
  name: "ValNightmareTeleportToEntrance",
  description: "Val: Nightmare and Phosani's Nightmare teleports land directly outside their entrances in the Sisterhood Sanctuary.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Nightmare teleports land outside the encounter",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Nightmare teleports land beside the sleeping Nightmare, and Phosani's Nightmare teleports land beside the Pool of Nightmares, instead of in Slepe.",
    },
  },
  register,
  SWITCH,
  EVENT,
  isEnabled,
  _test: { onDestination, LANDINGS },
};
