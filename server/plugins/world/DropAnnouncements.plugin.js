/**
 * Server-wide announcements: a drop of 1 in DropAnnouncements:rarity or rarer (by its table's base
 * rate) and every new pet (boss or skilling, from the central "pets:obtained" event) go out to
 * everyone's chatbox, with the boss kill count or the skill and level when known.
 */
const ENABLED_CONFIG = "DropAnnouncements:enabled";
const RARITY_CONFIG = "DropAnnouncements:rarity";
const DEFAULT_RARITY = 128;
const MIN_VALUE_CONFIG = "DropAnnouncements:minValue";
const DEFAULT_MIN_VALUE = 1000000;
const COINS = 995;
const COLOUR = "<col=ef1020>";
const END = "</col>";

let pluginApi = null;
const rarities = new WeakMap();

function init(api) {
  pluginApi = api;
}

function enabled() {
  return pluginApi?.getPluginConfig(ENABLED_CONFIG, true) !== false;
}

/** The base chance of each item a table can drop: the best of its rows, main and tertiary. */
function tableRarities(table) {
  if (!table || typeof table !== "object") return new Map();
  if (!rarities.has(table)) {
    const map = new Map();
    for (const row of [...(table.entries ?? []), ...(table.tertiary ?? [])]) {
      const rarity = Number(row?.rarity);
      if (!Number.isInteger(row?.item_id) || !Number.isFinite(rarity) || rarity <= 0) continue;
      map.set(row.item_id, Math.max(map.get(row.item_id) ?? 0, rarity));
    }
    rarities.set(table, map);
  }
  return rarities.get(table);
}

function minValue() {
  const value = Number(pluginApi?.getPluginConfig(MIN_VALUE_CONFIG, DEFAULT_MIN_VALUE));
  return Number.isFinite(value) && value > 0 ? value : Infinity; // 0 or less turns the value rule off
}

let prices = null;
function priceTables() {
  if (!prices) {
    const fs = require("node:fs");
    const path = require("node:path");
    const dir = path.resolve(process.cwd(), "data", "definitions");
    const load = (file) => { try { return JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).data ?? {}; } catch { return {}; } };
    prices = { ge: load("item-prices.json"), guide: load("item-guide-prices.json") };
  }
  return prices;
}

/** One item's value: GE price (higher of the latest high/low quotes), else guide price, else store value. */
function unitValue(itemId) {
  const def = pluginApi.core.ItemDefinition.forId(itemId);
  const baseId = def?.isNoted?.() && def.getNoteId?.() >= 0 ? def.getNoteId() : itemId;
  const { ge, guide } = priceTables();
  const quote = ge[baseId];
  const gePrice = quote ? Math.max(Number(quote.high) || 0, Number(quote.low) || 0) : 0;
  if (gePrice > 0) return gePrice;
  const guidePrice = Number(guide[baseId]);
  if (guidePrice > 0) return guidePrice;
  return Number(pluginApi.core.ItemDefinition.forId(baseId)?.getValue?.()) || 0;
}

function stackValue(drop) {
  const amount = Math.max(1, Number(drop?.amount) || 1);
  return unitValue(drop.itemId) * amount;
}

function formatValue(value) {
  const trim = (n) => n.toFixed(1).replace(/\.0$/, "");
  if (value >= 1e9) return trim(value / 1e9) + "b";
  if (value >= 1e6) return trim(value / 1e6) + "m";
  if (value >= 1e3) return trim(value / 1e3) + "k";
  return String(Math.round(value));
}

function threshold() {
  const value = Number(pluginApi?.getPluginConfig(RARITY_CONFIG, DEFAULT_RARITY));
  return 1 / (Number.isFinite(value) && value > 1 ? value : DEFAULT_RARITY);
}

function broadcast(text) {
  pluginApi.core.World.getPlayers().forEach((reader) => reader?.sendMessage?.(text));
}

function itemName(itemId) {
  return pluginApi.core.ItemDefinition.forId(itemId)?.getName?.() ?? "an item";
}

function npcName(npcId) {
  return pluginApi.core.CacheDefinitions.getNpc(npcId)?.name ?? "a monster";
}

/** The announcements for one kill's drops (exported for tests). */
function dropLines(event) {
  const { player, npcId, drops, table } = event ?? {};
  if (!player || !Array.isArray(drops)) return [];
  const known = tableRarities(table);
  const limit = threshold();
  const min = minValue();
  const lines = [];
  for (const drop of drops) {
    if (!drop || !Number.isInteger(drop.itemId)) continue;
    const amount = Number(drop.amount) > 1 ? Number(drop.amount).toLocaleString("en-US") + " x " : "";
    const rare = (known.get(drop.itemId) ?? 1) <= limit;
    const coins = drop.itemId === COINS || /^coins$/i.test(itemName(drop.itemId));
    const value = coins ? 0 : stackValue(drop);
    const valuable = value >= min;
    if (valuable) {
      // Big drops (Val: anything worth 1m or more), announced once even when also rare.
      lines.push(COLOUR + "[News] " + player.getUsername() + " received a drop: " + amount + itemName(drop.itemId) + " (" + formatValue(value) + ")!" + END);
    } else if (rare) {
      lines.push(COLOUR + player.getUsername() + " received a rare drop: " + amount + itemName(drop.itemId) + " from " + npcName(npcId) + "!" + END);
    }
  }
  return lines;
}

function announceDrops(event) {
  if (!enabled()) return;
  for (const line of dropLines(event)) broadcast(line);
}

/**
 * Boss pets and the Combat Achievements boss-page name(s) their kill count is kept under
 * (player attribute "combat-achievements:kills"). Keyed by the pet family's base item id, or by
 * the pet row's name where variants share an item. A raid with modes adds its modes' counts.
 */
const KILLS_ATTRIBUTE = "combat-achievements:kills";
const LEGACY_KEYS = (() => {
  try { return require("../achievements/combatachievements/data/legacy-monster-keys.json").names ?? {}; } catch { return {}; }
})();
const BOSS_BY_FAMILY_ITEM = new Map([
  [28246, ["Whisperer, The"]], [28248, ["Vardorvis"]], [28250, ["Duke Sucellus"]], [28252, ["Leviathan, The"]],
  [29836, ["Araxxor"]], [28801, ["Scurrius"]],
  [27352, ["Tombs of Amascut", "EM: Tombs of Amascut", "XM: Tombs of Amascut"]],
  [28960, ["Fortis Colosseum"]], [26348, ["Nex"]], [21992, ["Vorkath"]], [27590, ["Phantom Muspah"]],
  [21291, ["TzKal-Zuk"]], [21750, ["Grotesque Guardians"]], [21748, ["Grotesque Guardians"]],
  [13262, ["Abyssal Sire"]], [12816, ["Corporeal Beast"]], [13177, ["Venenatis"]], [13178, ["Callisto"]],
  [13247, ["Cerberus"]], [11995, ["Chaos Elemental"]], [13179, ["Vet'ion"]], [13181, ["Scorpia"]],
  [13225, ["TzTok-Jad"]], [12643, ["DK: Supreme"]], [12644, ["DK: Prime"]], [12645, ["DK: Rex"]],
  [12649, ["Kree'arra"]], [12650, ["General Graardor"]], [12651, ["Commander Zilyana"]], [12652, ["K'ril Tsutsaroth"]],
  [12646, ["Giant Mole"]], [12653, ["King Black Dragon"]], [12647, ["Kalphite Queen"]], [12655, ["Kraken"]],
  [21273, ["Skotizo"]], [22746, ["Alchemical Hydra"]], [23495, ["Sarachnis"]], [23760, ["Zalcano"]],
  [24491, ["Nightmare, The", "Phosani's Nightmare"]], [23757, ["Crystalline Hunllef", "Corrupted Hunllef"]],
  [25602, ["Tempoross"]], [12648, ["Thermonuclear Smoke Devil"]], [20851, ["Chambers of Xeric", "CM: Chambers of Xeric"]],
  [22473, ["Theatre of Blood", "EM: Theatre of Blood", "HM: Theatre of Blood"]], [34646, ["Fractured Archive, The"]],
  [33642, ["Maggot King"]], [34042, ["Mad Angel, The"]], [30154, ["Amoxliatl"]], [30622, ["Royal Titans"]], [30888, ["Yama"]],
  [31130, ["Doom of Mokhaiotl"]], [31285, ["Shellbane Gryphon"]], [20693, ["Wintertodt"]],
]);
const BOSS_BY_PET_NAME = new Map([
  ["SNAKELING", ["Zulrah"]], ["MAGMA_SNAKELING", ["Zulrah"]], ["TANZANITE_SNAKELING", ["Zulrah"]],
  ["SMOKE_DEVIL", ["Thermonuclear Smoke Devil"]], ["SMOKE_DEVIL_NORMAL", ["Thermonuclear Smoke Devil"]],
  ["OLMLET", ["Chambers of Xeric", "CM: Chambers of Xeric"]],
  ["LIL_ZIK", ["Theatre of Blood", "EM: Theatre of Blood", "HM: Theatre of Blood"]],
  ["ORION", ["Fractured Archive, The"]], ["ORION_ROBED", ["Fractured Archive, The"]],
  ["MAGGOT_MARQUESS", ["Maggot King"]], ["AGGY", ["Mad Angel, The"]],
]);
const OLMLET_FAMILY = new Set(["OLMLET", "PUPPADILE", "TEKTINY", "ENRAGED_TEKTINY", "VANGUARD_PET", "VASA_MINIRIO", "VESPINA", "FLYING_VESPINA"]);
const LIL_ZIK_FAMILY = new Set(["LIL_ZIK", "LIL_MAIDEN", "LIL_BLOAT", "LIL_NYLO", "LIL_SOT", "LIL_XARP"]);

function bossKeys(event) {
  const name = event.petName ?? "";
  if (BOSS_BY_PET_NAME.has(name)) return BOSS_BY_PET_NAME.get(name);
  if (OLMLET_FAMILY.has(name)) return BOSS_BY_PET_NAME.get("OLMLET");
  if (LIL_ZIK_FAMILY.has(name)) return BOSS_BY_PET_NAME.get("LIL_ZIK");
  for (const id of [event.familyItemId, event.itemId]) {
    if (BOSS_BY_FAMILY_ITEM.has(id)) return BOSS_BY_FAMILY_ITEM.get(id);
  }
  return null;
}

/** The player's saved kill count for those boss pages, or null when there is none. */
function bossKillCount(player, keys) {
  const saved = player?.getAttribute?.(KILLS_ATTRIBUTE);
  if (!keys || !saved || typeof saved !== "object") return null;
  let total = 0;
  let found = false;
  for (const [key, value] of Object.entries(saved)) {
    const name = /^\d+$/.test(key) ? LEGACY_KEYS[key] : key;
    if (keys.includes(name) && Number(value) > 0) { total += Number(value); found = true; }
  }
  return found ? total : null;
}

/** Skilling pets whose row carries no skill: Herbi (herbiboar) and Quetzin are Hunter pets. */
const SKILL_BY_PET_NAME = new Map([["HERBI", "Hunter"], ["QUETZIN", "Hunter"]]);

function skillLevel(player, skillRef, skillName) {
  try {
    const skills = player.getSkillManager?.();
    if (!skills) return null;
    let skill = skillRef;
    if (!skill) {
      const { Skill } = require("../../src/main/typescript/elvarg/game/model/Skill");
      skill = Skill.values().find((candidate) => candidate.getName() === skillName);
    }
    const level = skill ? Number(skills.getMaxLevel(skill)) : NaN;
    return Number.isFinite(level) && level > 0 ? level : null;
  } catch {
    return null;
  }
}

/** The announcement for one new pet (exported for tests). */
function petLine(event) {
  const { player, itemId } = event;
  const name = player.getUsername();
  const pet = itemName(itemId);
  const skill = event.skill ?? SKILL_BY_PET_NAME.get(event.petName) ?? null;
  if (skill) {
    const level = skillLevel(player, event.skillRef, skill);
    return COLOUR + "[News] " + name + " has received a pet: " + pet + " (" + skill + (level ? ", level " + level : "") + ")" + END;
  }
  const kc = bossKillCount(player, bossKeys(event));
  return COLOUR + "[News] " + name + " has received a pet: " + pet + "!" + (kc ? " (KC " + kc.toLocaleString("en-US") + ")" : "") + END;
}

function announcePet(event) {
  if (!enabled() || !event?.player) return;
  broadcast(petLine(event));
}

module.exports = {
  name: "DropAnnouncements",
  description: "Announces rare drops and new pets to everyone on the server.",
  config: {
    [ENABLED_CONFIG]: {
      type: "boolean", label: "Rare drop and pet announcements", default: true,
      help: "Tells everyone online when a player gets a rare drop or a pet.",
    },
    [MIN_VALUE_CONFIG]: {
      type: "number", label: "Announce drops worth at least", default: DEFAULT_MIN_VALUE, min: 0,
      help: "A drop stack worth this many coins or more (GE, guide or store value) is announced to everyone. Coin drops never are. 0 turns this off.",
    },
    [RARITY_CONFIG]: {
      type: "number", label: "Announce drops rarer than 1 in", default: DEFAULT_RARITY, min: 2, max: 100000,
      help: "A drop is announced when its base drop rate is this rare or rarer. 128 announces 1/128 and rarer.",
    },
  },
  register(api) {
    init(api);
    api.onCustomEvent("npc-drops:roll", announceDrops);
    api.onCustomEvent("pets:obtained", announcePet);
  },
  _test: { init, dropLines, tableRarities, announcePet, petLine, unitValue, stackValue, formatValue },
};
