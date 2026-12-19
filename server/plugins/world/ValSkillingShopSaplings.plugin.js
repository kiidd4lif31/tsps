/**
 * Val: the Edgeville Skilling Supplies Shop (44, Farmer Bea at home) sells tree saplings instead of tree seeds.
 *
 * Every tree seed in shop 44 is swapped in place (same slot) for its matching sapling, on server startup and on
 * "shop:opened" of shop 44 (shops are built after plugins load), so custom-shops.json stays as it is:
 *   Acorn 5312 -> Oak sapling 5370, Willow seed 5313 -> Willow sapling 5371, Maple seed 5314 -> Maple sapling 5372,
 *   Yew seed 5315 -> Yew sapling 5373, Magic seed 5316 -> Magic sapling 5374,
 *   Teak seed 21486 -> Teak sapling 21477, Mahogany seed 21488 -> Mahogany sapling 21480,
 *   Celastrus seed 22869 -> Celastrus sapling 22856, Redwood tree seed 22871 -> Redwood sapling 22859,
 *   Apple tree seed 5283 -> Apple sapling 5496, Banana tree seed 5284 -> Banana sapling 5497,
 *   Orange tree seed 5285 -> Orange sapling 5498, Curry tree seed 5286 -> Curry sapling 5499,
 *   Pineapple seed 5287 -> Pineapple sapling 5500, Papaya tree seed 5288 -> Papaya sapling 5501,
 *   Palm tree seed 5289 -> Palm sapling 5502, Calquat tree seed 5290 -> Calquat sapling 5503,
 *   Dragonfruit tree seed 22877 -> Dragonfruit sapling 22866.
 * (Spirit seed and Crystal acorn are not sold in shop 44. Non-tree seeds - allotment, herb, hops, flower,
 * belladonna, bush, cactus - stay as they are.)
 * Stock stays unlimited (2,000,000,000). Prices are the saplings' Grand Exchange guide prices, as the rest of shop 44,
 * and never below the seed's old price, so a sapling never costs less than the seed it replaces.
 * Saplings are unstackable with a noted form, so Val:skillingShopsNoted hands them over noted like shop 44's other
 * unstackables. The Farming plugin plants each of these sapling ids in its tree / fruit tree / hardwood / special patch.
 *
 * Switch "Val:skillingShopSaplings" (unset in world.json): on for the live server, off under node --test so the
 * base shop tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SHOP_ID = 44;
const SWITCH = "Val:skillingShopSaplings";
const UNLIMITED = 2_000_000_000;

/** [tree seed id, sapling id, sapling price, seed name, sapling name] */
const SWAPS = [
  [5312, 5370, 352, "Acorn", "Oak sapling"],
  [5313, 5371, 547, "Willow seed", "Willow sapling"],
  [5314, 5372, 3_218, "Maple seed", "Maple sapling"],
  [5315, 5373, 11_579, "Yew seed", "Yew sapling"],
  [5316, 5374, 64_422, "Magic seed", "Magic sapling"],
  [21486, 21477, 439, "Teak seed", "Teak sapling"],
  [21488, 21480, 814, "Mahogany seed", "Mahogany sapling"],
  [22869, 22856, 23_057, "Celastrus seed", "Celastrus sapling"],
  [22871, 22859, 14_516, "Redwood tree seed", "Redwood sapling"],
  [5283, 5496, 236, "Apple tree seed", "Apple sapling"],
  [5284, 5497, 210, "Banana tree seed", "Banana sapling"],
  [5285, 5498, 93, "Orange tree seed", "Orange sapling"],
  [5286, 5499, 292, "Curry tree seed", "Curry sapling"],
  [5287, 5500, 222, "Pineapple seed", "Pineapple sapling"],
  [5288, 5501, 1_809, "Papaya tree seed", "Papaya sapling"],
  [5289, 5502, 14_357, "Palm tree seed", "Palm sapling"],
  [5290, 5503, 971, "Calquat tree seed", "Calquat sapling"],
  [22877, 22866, 130_155, "Dragonfruit tree seed", "Dragonfruit sapling"],
];

let core = null;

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

function shop() {
  return core?.ShopManager?.shopsById?.get?.(SHOP_ID) ?? null;
}

/** Swap every tree seed in the live shop 44 for its sapling, in the same slot. Returns true if anything changed. */
function swapSeeds() {
  if (!isEnabled()) return false;
  const s = shop();
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  let changed = false;
  for (const [seed, sapling, price] of SWAPS) {
    if (!s.originalAmounts.has(seed) && !s.order.includes(seed)) {
      if (s.originalAmounts.has(sapling) && s.itemPrices.get(sapling) !== Math.max(price, 0)) {
        s.itemPrices.set(sapling, price);
        changed = true;
      }
      continue;
    }
    const seedPrice = s.itemPrices.get(seed) ?? 0;
    const saplingPrice = Math.max(price, seedPrice);
    const amount = Math.max(UNLIMITED, s.originalAmounts.get(seed) ?? 0);
    s.originalAmounts.delete(seed);
    s.stock.delete(seed);
    s.itemPrices.delete(seed);
    s.itemRestockTicks?.delete?.(seed);
    s.originalAmounts.set(sapling, Math.max(amount, s.originalAmounts.get(sapling) ?? 0));
    s.stock.set(sapling, Math.max(amount, s.stock.get(sapling) ?? 0));
    s.itemPrices.set(sapling, saplingPrice);
    const at = s.order.indexOf(seed);
    const already = s.order.indexOf(sapling);
    if (at >= 0) {
      if (already >= 0) s.order.splice(at, 1);
      else s.order[at] = sapling;
    } else if (already < 0) {
      s.order.push(sapling);
    }
    changed = true;
  }
  return changed;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  // The interface is already drawn when "shop:opened" fires, so redraw it with the swapped stock.
  if (swapSeeds()) core?.ShopManager?.refresh?.(SHOP_ID);
}

module.exports = {
  name: "ValSkillingShopSaplings",
  description: "Edgeville Skilling Supplies (44, Farmer Bea) sells tree saplings in place of tree seeds (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Sell tree saplings instead of tree seeds in the Edgeville Skilling Supplies Shop",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Swaps every tree seed in shop 44 for its sapling, in the same slot, unlimited, at the sapling's GE guide price.",
    },
  },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => swapSeeds());
    pluginApi.onCustomEvent("shop:opened", onShopOpened);
  },
};

module.exports._test = { isEnabled, swapSeeds, onShopOpened, SWAPS, SHOP_ID, SWITCH, UNLIMITED };
