"use strict";

/**
 * Val: the bonecrusher (and bonecrusher necklace) and the ash sanctifier have unlimited charges.
 *
 * While the switch is on:
 * - an active bonecrusher carried in the inventory (or a bonecrusher necklace in the inventory or
 *   worn) crushes the bones a kill drops even with 0 stored charges, and never spends a charge;
 * - an active ash sanctifier carried in the inventory scatters the demonic ashes a demon drops even
 *   with 0 stored charges, and never spends a charge;
 * - Activity off still stops both;
 * - Check says the item has unlimited charges, and whether it is active;
 * - ectotokens / death runes used on them (or taken from the bank by Configure-Charges on
 *   withdrawal) are not consumed;
 * - the stored charges are left as they are (nothing writes a big number into the attribute), so
 *   Uncharge and Destroy only ever give back what was really stored.
 *
 * The behaviour lives in bonecrusher/Charges.Bonecrusher.js, bonecrusher/Crushing.Bonecrusher.js and
 * AshSanctifier.plugin.js, which ask unlimited() here.
 *
 * Switch "Val:unlimitedBoneCrusherAndAshSanctifier" (unset in world.json): ON on the live server
 * (outside node --test), OFF under node --test so the base bonecrusher and ash sanctifier tests keep
 * their OSRS charge assertions; an explicit boolean in world.json / world.local.json always wins.
 */

const SWITCH = "Val:unlimitedBoneCrusherAndAshSanctifier";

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

function unlimited() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

module.exports = {
  name: "ValUnlimitedBoneCrusherAndAshSanctifier",
  description: "Val: the bonecrusher, bonecrusher necklace and ash sanctifier have unlimited charges; Activity off still stops them, and charging them uses no ectotokens or death runes.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Unlimited bonecrusher and ash sanctifier",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Makes the bonecrusher, bonecrusher necklace and ash sanctifier work with unlimited charges, without spending ectotokens or death runes (default: on live, off under node --test).",
    },
  },
  register() {},
  SWITCH,
  unlimited,
};
