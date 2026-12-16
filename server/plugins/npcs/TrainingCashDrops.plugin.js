/**
 * Training cash drops: a kill of a monster on one of data/training-cash-drops.json's drop tables
 * has a chance (45% by default) of a coin stack on top of its drops, sized by the table's tier
 * (tier 1 is 10,000 coins, each tier 5,000 more, up to 75,000). The tiers follow the ::teleports
 * Training spots, from Rock Crabs up to Rune dragons.
 */
const DATA = require("./data/training-cash-drops.json");

const ENABLED_CONFIG = "TrainingCashDrops:enabled";
const CHANCE_CONFIG = "TrainingCashDrops:chance";

let pluginApi = null;

function init(api) {
  pluginApi = api;
}

/** The coin stack a drop table's kill can add: its tier's amount, or 0 off the list. */
function amountFor(tableId) {
  const tier = DATA.tables[tableId];
  return tier === undefined ? 0 : Number(DATA.tiers[String(tier)]) || 0;
}

/** The chance per kill, 0-1 (TrainingCashDrops:chance in percent). */
function chance() {
  const percent = Number(pluginApi?.getPluginConfig(CHANCE_CONFIG, 45));
  return Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 100) / 100 : DATA.chancePercent / 100;
}

function addCash(event, random = Math.random) {
  if (pluginApi?.getPluginConfig(ENABLED_CONFIG, true) === false || !Array.isArray(event?.drops)) return;
  let amount = amountFor(event.table?.table_id);
  if (amount <= 0 || random() >= chance()) return;
  // Plugins may scale the stack (Slayer: 1.5x when the kill counts toward the current task).
  const coinDrop = { player: event.player, npc: event.npc, npcId: event.npcId ?? event.npc?.getId?.() ?? null, amount, label: "Training cash drop" };
  pluginApi.emitCustomEvent?.("npc-drops:coin-drop", coinDrop);
  amount = Number.isFinite(coinDrop.amount) && coinDrop.amount > 0 ? Math.floor(coinDrop.amount) : amount;
  event.drops.push({ itemId: pluginApi.core.ItemIdentifiers.COINS, amount, noted: false });
}

module.exports = {
  name: "TrainingCashDrops",
  description: "Training monsters have a chance of dropping a coin stack sized by their level tier (10k to 75k).",
  config: {
    [ENABLED_CONFIG]: {
      type: "boolean", label: "Training cash drops", default: true,
      help: "Training monsters (the drop tables in plugins/npcs/data/training-cash-drops.json) can drop a coin stack on top of their drops.",
    },
    [CHANCE_CONFIG]: {
      type: "number", label: "Training cash drop chance (%)", default: 45, min: 0, max: 100,
      help: "The chance per kill of the coin stack. The amount per tier is in training-cash-drops.json.",
    },
  },
  register(api) {
    init(api);
    api.onCustomEvent("npc-drops:add", addCash);
  },
  _test: { init, amountFor, chance, addCash },
};
