/**
 * The rare drop bonus: every roll that asks what makes it likelier gets one rule for a Realism
 * account, multiplying the chance by 1 + Realism:dropRateBonus / 100.
 * - NPC drop tables (`npc-drops:chance`): rows rarer than 1 in 10 only (NpcDrops' `rarerThan`),
 *   so common loot keeps its OSRS rate.
 * - Other rollers (`drops:chance`: raid chests, Barrows, Wintertodt, the Gauntlet...): the items
 *   the collection log lists, their uniques, since those rollers only know an item's name.
 * - A minigame's rare find (`minigame:chance`): its own multiplier.
 */
const Common = require("./Common.Realism");

const EVERY_NAME = /.*/;
/** The collection log's tabs (Bosses, Raids, Clues, Minigames, Other): param 683 their category enum. */
const LOG_TAB_STRUCTS = [471, 472, 473, 474, 475];
const LOG_CATEGORIES_PARAM = 683;
const LOG_ITEMS_PARAM = 690;

let logNames = null;

/** The names of every collection log item, lower case, read from the cache on first use. */
function collectionLogNames() {
  if (logNames) return logNames;
  logNames = new Set();
  const CacheDefinitions = Common.api?.core?.CacheDefinitions;
  if (!CacheDefinitions) return logNames;
  for (const struct of LOG_TAB_STRUCTS) {
    const categories = CacheDefinitions.getStructParams(struct)?.get(LOG_CATEGORIES_PARAM);
    if (categories == null) continue;
    for (const category of CacheDefinitions.getEnumValues(Number(categories)).values()) {
      const items = CacheDefinitions.getStructParams(Number(category))?.get(LOG_ITEMS_PARAM);
      if (items == null) continue;
      for (const item of CacheDefinitions.getEnumValues(Number(items)).values()) {
        const name = CacheDefinitions.getItem(Number(item))?.name;
        if (name && name !== "null") logNames.add(name.toLowerCase());
      }
    }
  }
  return logNames;
}

const LOGGED_NAME = { test: (name) => collectionLogNames().has(String(name ?? "").toLowerCase()) };

function multiplier(player) {
  return Common.isRealism(player) ? Common.dropMultiplier() : 1;
}

/** `npc-drops:chance`: every row rarer than 1 in 10. */
function answerNpcChance(request) {
  if (!request?.player || !Array.isArray(request.rules)) return;
  const boost = multiplier(request.player);
  if (boost > 1) request.rules.push({ pattern: EVERY_NAME, multiplier: boost, rarerThan: Common.RARE_CHANCE });
}

/** `drops:chance`: the collection log's items. */
function answerChance(request) {
  if (!request?.player || !Array.isArray(request.rules)) return;
  const boost = multiplier(request.player);
  if (boost > 1) request.rules.push({ pattern: LOGGED_NAME, multiplier: boost });
}

function answerMinigameChance(request) {
  const boost = multiplier(request?.player);
  if (boost > 1) request.multiplier = (Number(request.multiplier) || 1) * boost;
}

module.exports = function attach(api) {
  api.onCustomEvent("npc-drops:chance", answerNpcChance);
  api.onCustomEvent("drops:chance", answerChance);
  api.onCustomEvent("minigame:chance", answerMinigameChance);
};

module.exports._test = { answerNpcChance, answerChance, answerMinigameChance, collectionLogNames };
