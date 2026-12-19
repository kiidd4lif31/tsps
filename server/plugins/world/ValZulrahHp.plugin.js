"use strict";

/**
 * Val: Sets Zulrah's max hitpoints to 350 across all three forms (2042, 2043, 2044).
 *
 * Switch "Val:zulrahHp350" (unset in world.json): on for the live server, off under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 */

const SWITCH = "Val:zulrahHp350";
const ZULRAH_IDS = [2042, 2043, 2044];
const ZULRAH_HP = 350;

let core = null;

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

function applyZulrahHp() {
  if (!isEnabled()) return 0;
  const NpcDefinition = core?.NpcDefinition;
  if (!NpcDefinition?.forId) return 0;
  let updated = 0;
  for (const id of ZULRAH_IDS) {
    const def = NpcDefinition.forId(id);
    if (!def?.setMaxHitpoints) continue;
    def.setMaxHitpoints(ZULRAH_HP);
    updated += 1;
  }
  return updated;
}

module.exports = {
  name: "ValZulrahHp",
  description: "Sets Zulrah's max hitpoints to 350 on all three forms (2042, 2043, 2044) (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Set Zulrah HP to 350",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Lowers Zulrah's max hitpoints from 500 to 350 across green, red, and blue forms.",
    },
  },
  isEnabled,
  _test: { isEnabled, applyZulrahHp, SWITCH, ZULRAH_IDS, ZULRAH_HP },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => applyZulrahHp());
  },
};
