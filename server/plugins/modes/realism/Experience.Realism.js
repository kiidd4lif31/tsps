/**
 * A Realism account's gains take its own rate in place of the world's: SkillManager multiplies by
 * the world's experienceMultiplier and then by the hooks' `multiplier`, so the hook divides the
 * world's rate back out. Other rates on the account (a league's) still stack on top.
 */
const Common = require("./Common.Realism");

function experience(event) {
  if (!Common.isRealism(event.player)) return;
  const world = Number(Common.api.core.GameConstants.EXPERIENCE_MULTIPLIER);
  const base = Number.isFinite(world) && world > 0 ? world : 1;
  event.multiplier = (Number(event.multiplier) || 1) * (Common.experienceRate() / base);
}

module.exports = function attach(api) {
  api.onCanGainExperience(experience);
};

module.exports._test = { experience };
