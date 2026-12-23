"use strict";

/**
 * Val: boosted XP from XP lamps, the Book of Knowledge and XP tomes.
 *
 * Switch "Val:boostedLampAndTomeXp": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in config wins.
 *
 * When enabled, a lamp, the Book of Knowledge or an XP tome pays its stated XP times:
 *   - Normal and every Ironman mode: 15x in a skill below 99, 10x once that skill is 99
 *     (the same pre-99 / post-99 rule as XpRates: the skill's base level from XP, read before the gain
 *     lands, so the lamp that carries a skill to 99 still gets 15x),
 *   - Realism: 3x.
 * The lamp/tome sites grant through FixedReward.addLampXp, which still marks the gain as a fixed reward
 * (SkillManager.asFixedReward), so the mode rates (XpRates) never multiply it again: no double-stacking.
 * Point shops, quest XP and quest reward lamps/tomes, and minigame/activity hand-ins keep using
 * FixedReward.addFixedXp and stay at their stated XP. When disabled every site pays its stated XP as before.
 *
 * Double XP weekend, ::doublexp and the Well of Goodwill boost every gain through onCanGainExperience,
 * fixed rewards included, so they still stack on top of the boosted lamp/tome XP, as they did on the
 * stated lamp XP before.
 */

const SWITCH = "Val:boostedLampAndTomeXp";
const PRE99 = 15;
const POST99 = 10;
const REALISM = 3;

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

function isRealism(player) {
  const pm = pluginManager();
  if (!pm || typeof pm.emitCustomEvent !== "function") return false;
  const query = { player, realism: false };
  pm.emitCustomEvent("realism:query", query);
  return query.realism === true;
}

/** The lamp/tome XP multiplier for this player and skill: 1 when the switch is off. */
function multiplierFor(player, skill, manager) {
  if (!player || !isEnabled()) return 1;
  if (isRealism(player)) return REALISM;
  const skills = manager ?? player.getSkillManager?.();
  const level = Number(skills?.getMaxLevel?.(skill));
  return level >= 99 ? POST99 : PRE99;
}

/** The XP a lamp, the Book of Knowledge or an XP tome actually pays for a stated `amount`. */
function boostedAmount(player, skill, amount, manager) {
  const multiplier = multiplierFor(player, skill, manager);
  if (multiplier === 1 || !Number.isFinite(amount)) return amount;
  return Math.floor(amount * multiplier * 10 + 1e-6) / 10;
}

module.exports = {
  name: "ValBoostedLampAndTomeXp",
  description: "XP lamps, the Book of Knowledge and XP tomes pay 15x (Normal/Ironman, skill below 99), 10x (skill at 99+) or 3x (Realism) their stated XP.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Boosted lamp and tome XP",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "XP lamps, the Book of Knowledge and XP tomes pay 15x their stated XP in a skill below 99 and 10x once it is 99 (Normal and Ironman modes), or 3x (Realism). Point shops, quest rewards and hand-ins are unchanged.",
    },
  },
  register() {},
  SWITCH,
  isEnabled,
  multiplierFor,
  boostedAmount,
};
