"use strict";

/**
 * Val's world: a fixed XP reward pays its stated XP. Lamps, tomes and books, random-event and diary
 * lamps, and set hand-in or point-shop amounts are granted through here, which marks the gain
 * SkillManager.asFixedReward (XpRates checks isFixedRewardScope) so the rates leave it alone; only XP from actions
 * takes the rates. Works with any skill manager, a test stand-in included.
 */
const { SkillManager } = require("../../../src/main/typescript/elvarg/game/content/skill/SkillManager");

/** Adds `amount` XP in `skill` as a fixed reward; returns the manager for chaining. */
function addFixedXp(manager, skill, amount) {
  if (!manager) return manager;
  // addExperiences is addExperience(skill, amount, true); content (and its tests) mostly use it.
  return SkillManager.asFixedReward(() => (typeof manager.addExperiences === "function"
    ? manager.addExperiences(skill, amount)
    : manager.addExperience(skill, amount, true)));
}

/**
 * Val: a lamp, the Book of Knowledge or an XP tome. Pays the stated amount, or the boosted amount when
 * Val:boostedLampAndTomeXp is on (plugins/world/ValBoostedLampAndTomeXp.plugin.js), still as a fixed reward.
 */
function addLampXp(manager, skill, amount) {
  if (!manager) return manager;
  let boosted = amount;
  try {
    const player = manager.player ?? manager.getPlayer?.();
    boosted = require("../../world/ValBoostedLampAndTomeXp.plugin").boostedAmount(player, skill, amount, manager);
  } catch {
    boosted = amount;
  }
  return addFixedXp(manager, skill, boosted);
}

/** Whether a fixed reward of `amount` XP in `skill` would land (canGainExperience for a fixed reward). */
function canGainFixedXp(manager, skill, amount) {
  if (!manager || typeof manager.canGainExperience !== "function") return true;
  return SkillManager.asFixedReward(() => manager.canGainExperience(skill, amount, true));
}

/** Runs `fn` with every gain in it a fixed reward. */
function asFixedReward(fn) {
  return SkillManager.asFixedReward(fn);
}

module.exports = { addFixedXp, addLampXp, canGainFixedXp, asFixedReward };
