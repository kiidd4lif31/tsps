/**
 * Val's world: XP rates per game mode, split into combat and skilling, on top of the world's
 * experienceMultiplier (1 here). The rates are the XpRates:<mode>Combat / <mode>Skilling settings.
 *  - combat: Attack, Strength, Defence, Hitpoints, Ranged and Magic
 *  - skilling: every other skill, Prayer included. Prayer XP from combat (the Ectoplasmator's
 *    kills) is not told apart from bones, altars and offerings, so all Prayer takes the skilling
 *    rate; bones therefore count as skilling, as asked.
 * Realism accounts use XpRates:realismCombat / realismSkilling too. Realism's own hook still swaps the
 * world's experienceMultiplier for Realism:experienceRate (kept at 1), so Realism ignores the
 * global multiplier and Realism:experienceRate acts as an extra scale on both of its rates.
 * Once a skill is 99, that skill alone drops to XpRates:combatPost99 (10) for a combat skill or
 * XpRates:skillingPost99 (10) for a skilling skill, in every mode except Realism.
 * ::doublexp (DoubleXp) multiplies non-Realism gains on top of these rates and skips Realism.
 */
const MODES = Object.freeze({
  normal: { combat: 60, skilling: 15 },
  realism: { combat: 3, skilling: 3 },
  ironman: { combat: 60, skilling: 15 },
  hardcore: { combat: 60, skilling: 15 },
  ultimate: { combat: 60, skilling: 15 },
  group: { combat: 60, skilling: 15 },
});
const LABELS = { normal: "Normal", realism: "Realism", ironman: "Ironman", hardcore: "Hardcore Ironman", ultimate: "Ultimate Ironman", group: "Group Ironman" };
const IRONMAN_KEYS = Object.freeze({
  ironman: "ironman", hardcore: "hardcore", ultimate: "ultimate",
  group: "group", "group-hardcore": "group", "group-unranked": "group",
});
const POST99_COMBAT = 10;
const POST99_SKILLING = 10;
const COMBAT_SKILLS = ["ATTACK", "STRENGTH", "DEFENCE", "HITPOINTS", "RANGED", "MAGIC"];

/** Config keys are namespace:key, so "normal" + "combat" gives XpRates:normalCombat. */
const KEY = (mode, kind) => "XpRates:" + mode + kind.charAt(0).toUpperCase() + kind.slice(1);

let api = null;
let combatSkills = null;

function configured(key, fallback) {
  switch (key) {
    // Written out so the config completeness check sees every key being read.
    case "XpRates:normalCombat": return api?.getPluginConfig("XpRates:normalCombat", 60);
    case "XpRates:normalSkilling": return api?.getPluginConfig("XpRates:normalSkilling", 15);
    case "XpRates:realismCombat": return api?.getPluginConfig("XpRates:realismCombat", 3);
    case "XpRates:realismSkilling": return api?.getPluginConfig("XpRates:realismSkilling", 3);
    case "XpRates:ironmanCombat": return api?.getPluginConfig("XpRates:ironmanCombat", 60);
    case "XpRates:ironmanSkilling": return api?.getPluginConfig("XpRates:ironmanSkilling", 15);
    case "XpRates:hardcoreCombat": return api?.getPluginConfig("XpRates:hardcoreCombat", 60);
    case "XpRates:hardcoreSkilling": return api?.getPluginConfig("XpRates:hardcoreSkilling", 15);
    case "XpRates:ultimateCombat": return api?.getPluginConfig("XpRates:ultimateCombat", 60);
    case "XpRates:ultimateSkilling": return api?.getPluginConfig("XpRates:ultimateSkilling", 15);
    case "XpRates:groupCombat": return api?.getPluginConfig("XpRates:groupCombat", 60);
    case "XpRates:groupSkilling": return api?.getPluginConfig("XpRates:groupSkilling", 15);
    case "XpRates:combatPost99": return api?.getPluginConfig("XpRates:combatPost99", 10);
    case "XpRates:skillingPost99": return api?.getPluginConfig("XpRates:skillingPost99", 10);
  }
  return fallback;
}

function rate(mode, kind) {
  const fallback = MODES[mode][kind];
  const value = Number(configured(KEY(mode, kind), fallback));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function isRealism(player) {
  const query = { player, realism: false };
  api.emitCustomEvent("realism:query", query);
  return query.realism === true;
}

/** The rate-table mode of a player: realism, an Ironman mode, or normal. */
function modeOf(player) {
  if (isRealism(player)) return "realism";
  const query = { player, mode: "none" };
  api.emitCustomEvent("ironman:mode", query);
  return IRONMAN_KEYS[query.mode] ?? "normal";
}

function isCombatSkill(skill) {
  combatSkills ??= new Set(COMBAT_SKILLS.map((name) => api.core.Skill[name]));
  return combatSkills.has(skill);
}

/**
 * Post-99: once one skill is 99 (its base level from XP, boosts and drains ignored), that skill
 * alone uses XpRates:combatPost99 (combat skills) or XpRates:skillingPost99 (the rest) in every
 * mode except Realism. The level is read before the gain lands, so the gain that carries a skill
 * to 99 still gets the full rate.
 */
function post99(player, skill, mode, combat) {
  if (mode === "realism") return null;
  const level = Number(player.getSkillManager?.()?.getMaxLevel?.(skill));
  if (!(level >= 99)) return null;
  const fallback = combat ? POST99_COMBAT : POST99_SKILLING;
  const value = Number(configured(combat ? "XpRates:combatPost99" : "XpRates:skillingPost99", fallback));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Fixed-amount rewards pay their stated XP, as in OSRS: lamps, tomes and books chosen through the
 * XP reward window, quest completion rewards (onReward), and NPC hand-ins that pay a set amount
 * (Barlak's bones and shells). They are told apart by the call that granted the XP.
 */
const FIXED_REWARD_FRAMES = [
  /plugins\/interface\/XpReward\.plugin\.js/,
  /QuestRuntime\.js:\d+/,
  /plugins\/npcs\/Barlak\.plugin\.js/,
  /confirmLamp/,
];

function isFixedReward() {
  const stack = String(new Error().stack ?? "");
  const frames = stack.split("\n").slice(2);
  if (frames.some((frame) => /plugins\/interface\/XpReward\.plugin\.js/.test(frame) || /confirmLamp/.test(frame))) return true;
  if (frames.some((frame) => /plugins\/npcs\/Barlak\.plugin\.js/.test(frame))) return true;
  // A quest completion reward: QuestRuntime's complete() calling the quest's onReward.
  const runtime = frames.findIndex((frame) => /QuestRuntime\.js/.test(frame) && /\.complete /.test(frame));
  return runtime > 0 && frames.slice(0, runtime).some((frame) => /onReward/.test(frame));
}

function experience(event) {
  if (!event?.player) return;
  if (isFixedReward()) return;
  const mode = modeOf(event.player);
  const combat = isCombatSkill(event.skill);
  const kind = combat ? "combat" : "skilling";
  const applied = post99(event.player, event.skill, mode, combat) ?? rate(mode, kind);
  event.multiplier = (Number(event.multiplier) || 1) * applied;
}

// One literal key per line so the world-config completeness check can see every declaration.
const config = {
  "XpRates:normalCombat": {},
  "XpRates:normalSkilling": {},
  "XpRates:realismCombat": {},
  "XpRates:realismSkilling": {},
  "XpRates:ironmanCombat": {},
  "XpRates:ironmanSkilling": {},
  "XpRates:hardcoreCombat": {},
  "XpRates:hardcoreSkilling": {},
  "XpRates:ultimateCombat": {},
  "XpRates:ultimateSkilling": {},
  "XpRates:groupCombat": {},
  "XpRates:groupSkilling": {},
  "XpRates:combatPost99": {
    type: "number", label: "Combat XP rate after 99", default: POST99_COMBAT, min: 0.1, max: 100,
    help: "XP multiplier for one combat skill (Attack, Strength, Defence, Hitpoints, Ranged or Magic) once that skill is 99, for every mode except Realism. Each combat skill switches on its own; Realism keeps its rate.",
  },
  "XpRates:skillingPost99": {
    type: "number", label: "Skilling XP rate after 99", default: POST99_SKILLING, min: 0.1, max: 100,
    help: "XP multiplier for one skilling skill (every skill other than the combat skills, Prayer included) once that skill is 99, for every mode except Realism. Each skill switches on its own; Realism keeps its rate.",
  },
};
for (const [mode, rates] of Object.entries(MODES)) {
  for (const kind of ["combat", "skilling"]) {
    config[KEY(mode, kind)] = {
      type: "number", label: LABELS[mode] + " " + kind + " XP rate", default: rates[kind], min: 0.1, max: 100,
      help: kind === "combat"
        ? "XP multiplier for Attack, Strength, Defence, Hitpoints, Ranged and Magic for " + LABELS[mode] + " accounts, on top of the world's experienceMultiplier."
        : "XP multiplier for every other skill, Prayer included, for " + LABELS[mode] + " accounts, on top of the world's experienceMultiplier."
          + (mode === "realism" ? " Multiplied by Realism:experienceRate (1); Realism ignores the world's experienceMultiplier." : "")
          + (mode === "group" ? " Group, Hardcore Group and Unranked Group Ironmen." : ""),
    };
  }
}

module.exports = {
  name: "XpRates",
  description: "XP rates per game mode, split into combat and skilling, Realism included.",
  config,
  register(pluginApi) {
    api = pluginApi;
    combatSkills = null;
    pluginApi.onCanGainExperience(experience);
  },
  _test: { experience, modeOf, rate, MODES },
};
