/**
 * Shared by the Realism units: whether an account is Realism, the two settings, and setting it.
 */
const ATTRIBUTE = "realism:enabled";
/** Drops rarer than this get the bonus: the same line NpcDrops draws for boss uniques. */
const RARE_CHANCE = 1 / 10;
const LABEL = "Realism";

let api = null;

function init(pluginApi) {
  api = pluginApi;
}

function isRealism(player) {
  return player?.getAttribute?.(ATTRIBUTE) === true;
}

/** The account's XP rate (Realism:experienceRate): a positive number, 1 if the setting is not. */
function experienceRate() {
  const rate = Number(api?.getPluginConfig("Realism:experienceRate", 1));
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

/** The rare drop multiplier (Realism:dropRateBonus, in percent): 1.15 for 15. */
function dropMultiplier() {
  const bonus = Number(api?.getPluginConfig("Realism:dropRateBonus", 15));
  return Number.isFinite(bonus) && bonus > 0 ? 1 + bonus / 100 : 1;
}

/** "realism:query" { player, realism }: whether the account is Realism, for other plugins. */
function answerQuery(query) {
  if (query) query.realism = isRealism(query.player);
}

function formatRate(rate) {
  return `${Number(rate.toFixed(2))}x`;
}

/** The one-line summary the choice and the login show. */
function summary() {
  const bonus = Math.round((dropMultiplier() - 1) * 100);
  const scale = experienceRate();
  const split = (kind) => {
    const fallback = 3;
    const value = Number(kind === "combat" ? api?.getPluginConfig("XpRates:realismCombat", 3) : api?.getPluginConfig("XpRates:realismSkilling", 3));
    return (Number.isFinite(value) && value > 0 ? value : fallback) * scale;
  };
  return `${formatRate(split("combat"))} combat / ${formatRate(split("skilling"))} skilling XP${bonus > 0 ? `, +${bonus}% rare drop chance` : ""}`;
}

/** Makes an account Realism (true) or Normal (false); an Ironman leaves their mode first. */
function setRealism(player, enabled) {
  if (enabled) {
    const query = { player, mode: "none" };
    api.emitCustomEvent("ironman:mode", query);
    if (query.mode && query.mode !== "none") api.emitCustomEvent("ironman:set-mode", { player, mode: "none", handled: false });
  }
  player.setAttribute(ATTRIBUTE, enabled === true);
  api.emitCustomEvent("realism:changed", { player, enabled: enabled === true });
}

module.exports = {
  ATTRIBUTE, RARE_CHANCE, LABEL, init, isRealism, answerQuery, experienceRate, dropMultiplier, summary, setRealism,
  get api() { return api; },
};
