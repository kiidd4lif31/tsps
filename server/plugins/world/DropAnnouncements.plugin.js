/**
 * Server-wide announcements: a drop of 1 in DropAnnouncements:rarity or rarer (by its table's base
 * rate) and every new pet go out to everyone's chatbox.
 */
const ENABLED_CONFIG = "DropAnnouncements:enabled";
const RARITY_CONFIG = "DropAnnouncements:rarity";
const DEFAULT_RARITY = 128;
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
  return drops.filter((drop) => (known.get(drop?.itemId) ?? 1) <= limit).map((drop) => {
    const amount = Number(drop.amount) > 1 ? Number(drop.amount).toLocaleString("en-US") + " x " : "";
    return COLOUR + player.getUsername() + " received a rare drop: " + amount + itemName(drop.itemId) + " from " + npcName(npcId) + "!" + END;
  });
}

function announceDrops(event) {
  if (!enabled()) return;
  for (const line of dropLines(event)) broadcast(line);
}

function announcePet(event) {
  if (!enabled() || !event?.player) return;
  broadcast(COLOUR + event.player.getUsername() + " has a funny feeling like they're being followed: " + itemName(event.itemId) + "!" + END);
}

module.exports = {
  name: "DropAnnouncements",
  description: "Announces rare drops and new pets to everyone on the server.",
  config: {
    [ENABLED_CONFIG]: {
      type: "boolean", label: "Rare drop and pet announcements", default: true,
      help: "Tells everyone online when a player gets a rare drop or a pet.",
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
  _test: { init, dropLines, tableRarities, announcePet },
};
