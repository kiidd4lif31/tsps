"use strict";

/**
 * Val: Edgeville Food, Potions & Supplies Shop (43) sells Anti-venom+(4) (12913, 14,000 gp)
 * and Extended anti-venom+(4) (29824, 16,500 gp) with unlimited stock (2,000,000,000),
 * inserted right after Sanfew serum(4) (10925) so custom-shops.json stays untouched.
 *
 * Switch "Val:potionShopAntiVenomPlus" (unset in world.json): on for the live server,
 * off under node --test; an explicit boolean in world.json / world.local.json wins.
 */

const SHOP_ID = 43;
const SWITCH = "Val:potionShopAntiVenomPlus";
const UNLIMITED = 2_000_000_000;
const INSERT_AFTER_ID = 10925; // Sanfew serum(4)

/** [item id, coin price] */
const STOCK = [
  [12913, 14_000], // Anti-venom+(4) ("super antivenom potion")
  [29824, 16_500], // Extended anti-venom+(4)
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

function addStock() {
  if (!isEnabled()) return false;
  const s = shop();
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  let added = false;
  const toInsert = [];
  for (const [id, price] of STOCK) {
    if (s.originalAmounts.has(id)) continue;
    s.originalAmounts.set(id, UNLIMITED);
    s.stock.set(id, Math.max(UNLIMITED, s.stock.get(id) ?? 0));
    s.itemPrices.set(id, price);
    if (!s.order.includes(id)) toInsert.push(id);
    added = true;
  }
  if (toInsert.length > 0) {
    const idx = s.order.indexOf(INSERT_AFTER_ID);
    if (idx >= 0) {
      s.order.splice(idx + 1, 0, ...toInsert);
    } else {
      s.order.push(...toInsert);
    }
  }
  return added;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

module.exports = {
  name: "ValPotionShopAntiVenomPlus",
  description: "Edgeville Food, Potions & Supplies Shop (43) sells Anti-venom+(4) (14k) and Extended anti-venom+(4) (16.5k), unlimited (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Edgeville potion shop sells Anti-venom+(4) and Extended anti-venom+(4)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds Anti-venom+(4) and Extended anti-venom+(4) to Edgeville Food, Potions & Supplies Shop (43).",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, STOCK, SHOP_ID, SWITCH, UNLIMITED, INSERT_AFTER_ID },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => addStock());
    pluginApi.onCustomEvent("shop:opened", onShopOpened);
  },
};
