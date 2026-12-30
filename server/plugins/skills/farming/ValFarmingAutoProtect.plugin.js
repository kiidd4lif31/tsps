"use strict";

/**
 * Val: farming crops are automatically protected by the farmer when they are planted.
 *
 * Farming's "farming:planted" fires once a seed, sapling or seed-box planting has taken root (Patches.Farming.plant).
 * This plugin then takes coins from the player's inventory, worth the crop's normal gardener protection payment
 * at the server's Grand Exchange guide prices (server/data/definitions/item-guide-prices.json), and marks the patch
 * protected exactly as paying the gardener does (state.protected), so the crop cannot become diseased or die.
 * Herbs, flowers and the other crops no gardener protects have no payment item; they pay a modest flat coin cost
 * by tier (NO_PAYMENT_COSTS).
 *
 * Coins come from the inventory first; when the inventory is short, the bank pays (the whole fee when the bank alone
 * covers it, otherwise the remainder after the inventory coins). Without enough coins in the inventory and bank
 * combined the crop stays planted and unprotected, and the player is told how many
 * coins the automatic protection needed. Crops that never get diseased (poison ivy, grapes, anima and crystal
 * trees, Hespori), crops a league relic already keeps from disease, and patches already protected cost nothing.
 *
 * Switch "Val:farmingAutoProtect": unset in world.json; ON live outside node --test, OFF under node --test so
 * existing tests keep unpaid plantings; an explicit world.json / world.local.json value wins.
 */

const SWITCH = "Val:farmingAutoProtect";

/**
 * Val: 15x farming growth speed on the live server.
 * Switch "Val:farmingGrowthMultiplier": unset in world.json; 15 live outside node --test, untouched (Farming's own
 * Farming:growthMultiplier, 1) under node --test. An explicit world.json Farming:growthMultiplier always wins, and an
 * explicit Val:farmingGrowthMultiplier value is used as the rate.
 */
const GROWTH_SWITCH = "Val:farmingGrowthMultiplier";
const FARMING_GROWTH_CONFIG = "Farming:growthMultiplier";
const LIVE_GROWTH_MULTIPLIER = 15;
const COINS = 995;

/** Grand Exchange guide prices of the gardener protection payment items. */
const PAYMENT_ITEM_VALUE = {
  6032: 6,     // Compost
  5438: 1098,  // Potatoes(10)
  5458: 1291,  // Onions(10)
  5478: 896,   // Cabbages(10)
  5931: 707,   // Jute fibre
  5386: 983,   // Apples(5)
  5970: 58,    // Curry leaf
  247: 477,    // Jangerberries
  6010: 22,    // Marigolds
  6008: 917,   // Barley malt
  5968: 410,   // Tomatoes(5)
  1947: 8,     // Grain
  6012: 569,   // Nasturtiums
  1779: 2,     // Flax
  31457: 831,  // Hemp
  5406: 406,   // Strawberries(5)
  5982: 17,    // Watermelon
  6004: 142,   // Mushroom
  5396: 1702,  // Oranges(5)
  6016: 1327,  // Cactus spine
  5974: 1014,  // Coconut
  5986: 64,    // Sweetcorn
  5416: 780,   // Bananas(5)
  2114: 147,   // Pineapple
  5972: 1596,  // Papaya fruit
  225: 141,    // Limpwurt root
  5998: 604,   // Yanillian hops
  239: 792,    // White berries
  22929: 571,  // Dragonfruit
  753: 88,     // Cadava berries
  231: 902,    // Snape grass
  21555: 34,   // Numulite
  6018: 173,   // Poison ivy berries
  4012: 140,   // Monkey nuts
  4014: 930,   // Monkey bar
  9082: 20,    // Ground tooth (untradeable; its item value)
  3138: 51,    // Potato cactus
  21504: 28,   // Giant seaweed
  31481: 955,  // Elkhorn coral
  31484: 1840, // Pillar coral
};

/** Crops no gardener protects: a modest flat cost by tier (Farming level). */
const NO_PAYMENT_COSTS = {
  // Herbs
  GUAM: 250, MARRENTILL: 250, TARROMIN: 250,
  HARRALANDER: 500, GOUTWEED: 500, RANARR: 500, TOADFLAX: 500,
  IRIT: 1000, AVANTOE: 1000, KWUARM: 1000,
  SNAPDRAGON: 1500, HUASCA: 1500, CADANTINE: 1500,
  LANTADYME: 2500, DWARF_WEED: 2500, TORSTOL: 2500,
  // Flowers
  MARIGOLD: 100, ROSEMARY: 100,
  NASTURTIUM: 250, WOAD: 250, LIMPWURT: 250,
  WHITE_LILY: 500,
  // Other patches without a gardener payment
  MUSHROOM: 500, BELLADONNA: 1000,
};
const DEFAULT_NO_PAYMENT_COST = 500;

/** Crops the growth model never makes diseased (Model.Farming diseaseFree). */
const NEVER_DISEASED_CROPS = new Set(["POISON_IVY", "HESPORI", "CRYSTAL_TREE"]);
const NEVER_DISEASED_TYPES = new Set(["ANIMA", "GRAPES"]);

let api = null;
let farming = null;

function pluginManager() {
  try {
    return require("../../../dist/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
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

/** The growth rate Val wants, or null to leave Farming's own setting alone. */
function wantedGrowthMultiplier() {
  const pm = pluginManager();
  if (!pm || typeof pm.getPluginConfig !== "function") return null;
  const farmingOwn = pm.getPluginConfig(FARMING_GROWTH_CONFIG, undefined);
  if (farmingOwn !== undefined && farmingOwn !== null) return null;
  const configured = pm.getPluginConfig(GROWTH_SWITCH, undefined);
  if (configured !== undefined && configured !== null) {
    const n = Number(configured);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return process.env.NODE_TEST_CONTEXT === undefined ? LIVE_GROWTH_MULTIPLIER : null;
}

/** Runs after every server-startup hook (Farming reads Farming:growthMultiplier at startup). */
function applyGrowthMultiplier() {
  const rate = wantedGrowthMultiplier();
  if (rate === null) return null;
  const { Model } = farmingModules();
  Model.setGrowthMultiplier(rate);
  return rate;
}

function onStartupGrowth() {
  setImmediate(applyGrowthMultiplier);
}

function farmingModules() {
  if (!farming) {
    require("./Core.Farming").init(api);
    farming = {
      Data: require("./Data.Farming"),
      Patches: require("./Patches.Farming"),
      Model: require("./Model.Farming"),
    };
    farming.Data.initializeFarmingData();
  }
  return farming;
}

function format(n) {
  return Number(n).toLocaleString("en-US");
}

/** The coin cost of automatic protection for a crop, or 0 when it needs none. */
function protectionCost(crop) {
  if (!crop || NEVER_DISEASED_CROPS.has(crop.key) || NEVER_DISEASED_TYPES.has(crop.type)) return 0;
  if (crop.payment?.length) {
    let total = 0;
    for (const [id, count] of crop.payment) {
      const value = PAYMENT_ITEM_VALUE[id];
      total += (value ?? 0) * count;
    }
    return total;
  }
  return NO_PAYMENT_COSTS[crop.key] ?? DEFAULT_NO_PAYMENT_COST;
}

function paymentDescription(crop, Data) {
  const core = api.core;
  return crop.payment.map(([id, count]) => {
    const name = core.CacheDefinitions.getItem(id)?.name ?? "items";
    return count + " x " + name;
  }).join(", ");
}

/** "farming:planted": charge coins and protect the freshly planted crop. */
function onPlanted(event) {
  if (!isEnabled() || !event?.player || !event.patch) return false;
  const { Data, Patches } = farmingModules();
  const { player, patch } = event;
  const state = Patches.stateFor(player, patch);
  if (!state.crop || state.crop !== event.crop || state.protected || state.diseaseFree) return false;
  const crop = Data.CROPS.get(state.crop);
  const cost = protectionCost(crop);
  if (!(cost > 0)) return false;
  const inventory = player.getInventory();
  const invCoins = inventory.getAmount(COINS);
  const banks = typeof player.getBanks === "function"
    ? (player.getBanks() ?? []).filter((b, tab) => b && tab !== api?.core?.Bank?.BANK_SEARCH_TAB_INDEX)
    : [];
  const bankCoins = banks.reduce((sum, b) => sum + (b.getAmount?.(COINS) ?? 0), 0);
  let paidFrom = "inventory";
  if (invCoins >= cost) {
    inventory.deleteNumber(COINS, cost);
    inventory.refreshItems?.();
  } else if (invCoins + bankCoins >= cost) {
    // Inventory short but inventory + bank together cover it: take the inventory coins first, the rest from the bank.
    let left = cost;
    if (invCoins > 0) {
      inventory.deleteNumber(COINS, invCoins);
      inventory.refreshItems?.();
      left -= invCoins;
      paidFrom = "inventory and bank";
    } else {
      paidFrom = "bank";
    }
    for (const bank of banks) {
      if (left <= 0) break;
      const take = Math.min(left, bank.getAmount?.(COINS) ?? 0);
      if (take <= 0) continue;
      bank.deleteNumber(COINS, take);
      bank.refreshItems?.();
      left -= take;
    }
  } else {
    const haveText = bankCoins > 0
      ? format(invCoins) + " in your inventory and " + format(bankCoins) + " in your bank"
      : format(invCoins);
    player.sendMessage("You need " + format(cost) + " coins in your inventory and bank combined for automatic farmer protection, but you have "
      + haveText + ". Your crop is planted unprotected.");
    return false;
  }
  state.protected = true;
  const basis = crop.payment?.length ? " (the value of " + paymentDescription(crop, Data) + ")" : "";
  const sourceNote = paidFrom === "bank" ? " from your bank"
    : paidFrom === "inventory and bank" ? " (" + format(invCoins) + " from your inventory and " + format(cost - invCoins) + " from your bank)" : "";
  player.sendMessage("You pay " + format(cost) + " coins" + sourceNote + basis + " and a farmer automatically protects your crop.");
  Patches.syncPatch?.(player, patch);
  api.core.PluginManager.emitCustomEvent("farming:protected", { player, npc: null, patch, crop: crop.key });
  return true;
}

module.exports = {
  name: "ValFarmingAutoProtect",
  description: "On planting, charges coins worth the gardener's protection payment and protects the crop from disease and death.",
  members: true,
  config: {
    [GROWTH_SWITCH]: {
      type: "number",
      label: "Val's farming growth speed",
      defaultText: "15 on Val's live server when unset; Farming's own speed under the base unit tests",
      help: "Crops grow this many times faster. An explicit Farming:growthMultiplier in world.json wins.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    api.onCustomEvent("farming:planted", onPlanted);
    api.onServerStartup?.(onStartupGrowth);
  },
  _test: { SWITCH, isEnabled, onPlanted, protectionCost, PAYMENT_ITEM_VALUE, NO_PAYMENT_COSTS, COINS,
    GROWTH_SWITCH, FARMING_GROWTH_CONFIG, LIVE_GROWTH_MULTIPLIER, wantedGrowthMultiplier, applyGrowthMultiplier },
};
