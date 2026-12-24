/**
 * Val (MAR-197): Shayzien armour tier 5 with no requirements, and the Slayer helmet as a Shayzien helm (5).
 * - The Edgeville Untradeables Shop (45, NPC "Untradeables" 50002) sells the five Shayzien tier 5 pieces,
 *   unlimited stock (2,000,000,000), for 1,000 coins each:
 *   Shayzien gloves (5) 13377, Shayzien boots (5) 13378, Shayzien helm (5) 13379, Shayzien greaves (5) 13380 and
 *   Shayzien platebody (5) 13381 (the canonical ids ShayzienCombatRing and the CoX shamans use; 18454-18458 are
 *   "Null" placeholders). There is no Combat Ring or favour requirement to buy them.
 *   They are added to the live shop's stock, order and price table at server startup (and when shop 45 opens), so
 *   custom-shops.json stays as it is and the base shop data tests are untouched.
 * - While the switch is on, the 20 Defence requirement of 13377-13381 (item-gameplay.json requirements[1] = 20) is
 *   cleared at runtime on the item definitions, so a 1 Defence player can wear them. The original arrays are kept
 *   and put back if the switch is off (and on server shutdown).
 * - Buyback: once shop 45 stocks them, the Edgeville buyback (ValShopExpansionsAndBuyback) buys them back at its
 *   85% ladder price of the lowest coin-shop price (850), and ShopManager's unlimited-resale cap keeps any coin
 *   shop at or below 999, so buying at 1,000 and selling back can never profit.
 * - The Slayer helmet part lives in Shamans.ChambersOfXeric.js (blobShare), behind the same switch.
 *
 * Switch "Val:shayzienShopAndHelm" (unset in world.json): on for the live server, off under node --test so the base
 * shop and CoX tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SWITCH = "Val:shayzienShopAndHelm";
const SHOP_ID = 45;
const UNLIMITED = 2_000_000_000;
const PRICE = 1_000;
const DEFENCE_INDEX = 1;

/** [item id, coin price] */
const STOCK = [
  [13377, PRICE], // Shayzien gloves (5)
  [13378, PRICE], // Shayzien boots (5)
  [13379, PRICE], // Shayzien helm (5)
  [13380, PRICE], // Shayzien greaves (5)
  [13381, PRICE], // Shayzien platebody (5)
];

let core = null;
/** item id -> the requirements array as loaded, before this plugin cleared it. */
const originalRequirements = new Map();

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

/** Add the five Shayzien tier 5 pieces to the live Untradeables Shop (45) once. */
function addStock() {
  if (!isEnabled()) return false;
  const s = shop();
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  let added = false;
  for (const [id, price] of STOCK) {
    if (s.originalAmounts.has(id)) continue;
    s.originalAmounts.set(id, UNLIMITED);
    s.stock.set(id, Math.max(UNLIMITED, s.stock.get(id) ?? 0));
    s.itemPrices.set(id, price);
    if (!s.order.includes(id)) s.order.push(id);
    added = true;
  }
  // ShopManager's unlimited-resale cap remembers the lowest unlimited price; forget it so it sees the new stock.
  if (added && core?.ShopManager) core.ShopManager.lowestUnlimitedPrices = null;
  return added;
}

/** Clear (switch on) or restore (switch off) the 20 Defence requirement of the five pieces. */
function syncRequirements() {
  const ItemDefinition = core?.ItemDefinition;
  if (!ItemDefinition?.forId) return;
  const enabled = isEnabled();
  for (const [id] of STOCK) {
    const requirements = ItemDefinition.forId(id)?.getRequirements?.();
    if (!Array.isArray(requirements)) continue;
    if (enabled) {
      if (!originalRequirements.has(id)) originalRequirements.set(id, [...requirements]);
      requirements.fill(0);
    } else if (originalRequirements.has(id)) {
      const original = originalRequirements.get(id);
      for (let i = 0; i < requirements.length; i++) requirements[i] = original[i] ?? 0;
      originalRequirements.delete(id);
    }
  }
}

function apply() {
  syncRequirements();
  return addStock();
}

function onShopOpened(event) {
  syncRequirements();
  if (Number(event?.shopId) !== SHOP_ID) return;
  // The interface is already drawn when "shop:opened" fires, so redraw it with the new stock.
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

function restoreRequirements() {
  const ItemDefinition = core?.ItemDefinition;
  for (const [id, original] of originalRequirements) {
    const requirements = ItemDefinition?.forId?.(id)?.getRequirements?.();
    if (!Array.isArray(requirements)) continue;
    for (let i = 0; i < requirements.length; i++) requirements[i] = original[i] ?? 0;
  }
  originalRequirements.clear();
}

module.exports = {
  name: "ValShayzienShopAndHelm",
  description: "The Edgeville Untradeables Shop (45) sells the five Shayzien tier 5 pieces for 1,000 coins each, unlimited, wearable with no Defence requirement, and any Slayer helmet counts as a Shayzien helm (5) against the Chambers of Xeric Lizardman shamans (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Shayzien tier 5 armour in the Untradeables shop, no requirements, and Slayer helmet as Shayzien helm (5)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds Shayzien gloves, boots, helm, greaves and platebody (5) to the Edgeville Untradeables Shop (45) for 1,000 coins each, removes their 20 Defence requirement, and makes every Slayer helmet count as a Shayzien helm (5) against the Lizardman shamans' acid blob in the Chambers of Xeric.",
    },
  },
  _test: { isEnabled, addStock, syncRequirements, apply, onShopOpened, restoreRequirements, STOCK, SHOP_ID, SWITCH, UNLIMITED, PRICE, DEFENCE_INDEX },
  register(api) {
    core = api.core ?? null;
    api.onServerStartup?.(apply);
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onServerShutdown?.(restoreRequirements);
  },
};
