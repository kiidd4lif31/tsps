/**
 * Val (MAR-133): Vannaka's Edgeville Melee Shop (40, Vannaka 403) sells the full Sunfire fanatic armour set and the
 * full Proselyte armour set (both leg pieces), unlimited stock (2,000,000,000):
 * - Sunfire fanatic helm (28933) 1,000,000, Sunfire fanatic cuirass (28936) 1,500,000,
 *   Sunfire fanatic chausses (28939) 2,000,000 (about their Grand Exchange prices),
 * - Proselyte sallet (9672) 8,000, Proselyte hauberk (9674) 12,000, Proselyte cuisse (9676) 10,000 and
 *   Proselyte tasset (9678) 10,000 (the Proselyte Temple Knight Armoury prices, each piece's value).
 * They are added to the live shop's stock, order and price table on the first "shop:opened" of shop 40 (shops are
 * built after plugins load; also at server startup), so custom-shops.json stays as it is and the base shop data tests
 * are untouched. As stocked items, shop 40 buys them back like its other armour.
 *
 * Switch "Val:vannakaPrayerArmour" (unset in world.json): on for the live server, off under node --test so the base
 * shop tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SHOP_ID = 40;
const SWITCH = "Val:vannakaPrayerArmour";
const UNLIMITED = 2_000_000_000;

/** [item id, coin price] */
const STOCK = [
  [28933, 1_000_000], // Sunfire fanatic helm
  [28936, 1_500_000], // Sunfire fanatic cuirass
  [28939, 2_000_000], // Sunfire fanatic chausses
  [9672, 8_000], // Proselyte sallet
  [9674, 12_000], // Proselyte hauberk
  [9676, 10_000], // Proselyte cuisse
  [9678, 10_000], // Proselyte tasset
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

/** Add the seven prayer armour pieces to the live shop 40 once. */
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
  return added;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  // The interface is already drawn when "shop:opened" fires, so redraw it with the new stock.
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

module.exports = {
  name: "ValVannakaPrayerArmour",
  description: "Vannaka's Edgeville Melee Shop (40) sells the Sunfire fanatic set (helm 1m, cuirass 1.5m, chausses 2m) and the Proselyte set (sallet 8k, hauberk 12k, cuisse 10k, tasset 10k), unlimited (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Vannaka sells the Sunfire fanatic and Proselyte armour sets",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds the Sunfire fanatic helm, cuirass and chausses and the Proselyte sallet, hauberk, cuisse and tasset to Vannaka's shop.",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, STOCK, SHOP_ID, SWITCH, UNLIMITED },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => addStock());
    pluginApi.onCustomEvent("shop:opened", onShopOpened);
  },
};
