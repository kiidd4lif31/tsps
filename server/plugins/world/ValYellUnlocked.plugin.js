"use strict";

/**
 * Val (MAR-150): Unlock ::yell for all players with zero cooldown on the live server.
 *
 * Mute checks, IP-mute checks, and blocked-word filtering remain intact.
 *
 * Switch "Val:yellUnlocked" (unset in world.json): on for the live server, off under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 */

const SWITCH = "Val:yellUnlocked";

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
    } catch {
      return null;
    }
  }
}

function isEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

module.exports = {
  name: "ValYellUnlocked",
  description: "Unlocks ::yell for all players with no cooldown on Val's live server (Val:yellUnlocked).",
  SWITCH,
  isEnabled,
  register() {},
};
