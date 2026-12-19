"use strict";

/**
 * Val (MAR-141): Motherlode Mine quality of life.
 * Val: "also make sure both water wheels dont break ever at motherlode mine and make the bigger sack upgrade and
 *       upstairs available right away".
 *
 * While the switch is on:
 * - Water wheels: both struts are repaired at startup as before and never break again: the strut timer in
 *   Machine.tick and the developer command ::mlmstrut skip breaking (a strut found broken is repaired on the next
 *   tick), so the water always flows and Percy never calls out a jammed wheel.
 * - Bigger sack: every player counts as having Percy's bigger sack (189 pay-dirt instead of 108): the deposit
 *   capacity, the HUD's bigger-sack varbit (5556) and Percy's unlock menu, which treats it as owned so he never
 *   offers or charges the 200 nuggets for it. The saved "biggerSack" flag is not written.
 * - Upstairs: every player counts as having paid for the restricted mine, so the ladder up works without the
 *   100-nugget unlock and Percy's menu treats the upper level as owned. The ladder keeps OSRS's 57 Mining
 *   requirement (base level, as Percy checks it) for players who never bought the access.
 * - Upper hopper: every player counts as having paid for the restricted hopper upstairs, so depositing pay-dirt in
 *   it works right away without the 50-nugget unlock, and Percy's menu treats it as owned.
 *
 * - Ore veins: lower and upper level veins never deplete (both run on a timer started by their first pay-dirt,
 *   38-45 ticks below and 60-67 above), so mining carries on until the inventory is full. A vein depleted before
 *   the switch went on comes back on the next tick. ValUnlimitedGatheringAndBuyer does not touch Motherlode Mine.
 *
 * Switch "Val:motherlodeMineQol" (unset in world.json): on for the live server, off under node --test; an explicit
 * world.json / world.local.json value wins. With the switch off every Motherlode Mine behaviour is unchanged.
 */

const SWITCH = "Val:motherlodeMineQol";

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

/** Machine asks before a strut breaks (its timer and ::mlmstrut), and repairs a broken one while true. */
function wheelsNeverBreak() {
  return isEnabled();
}

/** State asks for the sack capacity and the HUD's bigger-sack varbit. */
function biggerSackUnlocked() {
  return isEnabled();
}

/** The ladder and Percy ask whether the player has the restricted mine. */
function upperLevelUnlocked() {
  return isEnabled();
}

/** Machine's upper hopper check and Percy ask whether the player has the restricted hopper. */
function upperHopperUnlocked() {
  return isEnabled();
}

/** Veins asks before starting a vein's depletion timer or depleting it. */
function veinsNeverDeplete() {
  return isEnabled();
}

module.exports = {
  name: "ValMotherlodeMineQol",
  description: "Val: Motherlode Mine water wheels never break, and the bigger sack, upstairs and the upper hopper are unlocked right away, and ore veins never deplete.",
  register() {},
  isEnabled,
  wheelsNeverBreak,
  biggerSackUnlocked,
  upperLevelUnlocked,
  upperHopperUnlocked,
  veinsNeverDeplete,
  _test: { SWITCH, isEnabled, wheelsNeverBreak, biggerSackUnlocked, upperLevelUnlocked, upperHopperUnlocked, veinsNeverDeplete },
};
