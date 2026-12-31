"use strict";

/**
 * Val: use the engine's dying-state getters instead of calling the isDying boolean field.
 * Switch "Val:dyingCheckFix": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:dyingCheckFix";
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

function dying(entity) {
  if (!isEnabled()) return entity.isDying?.();
  if (typeof entity.isDyingReturn === "function") return entity.isDyingReturn() === true; // Player
  if (typeof entity.isDyingFunction === "function") return entity.isDyingFunction() === true; // NPC
  return false;
}

function register(pluginApi) {
  api = pluginApi;
}

module.exports = {
  name: "ValDyingCheckFix",
  description: "Val: fixes dying-state checks in Boss Rush, Slayer auto-attack and other Val plugins.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Fix player and NPC dying checks",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Uses the engine's Player.isDyingReturn() and NPC.isDyingFunction() in Boss Rush, Slayer auto-attack, Boss Contracts, teammate revive and quick re-enter.",
    },
  },
  register,
  SWITCH,
  isEnabled,
  dying,
};
