"use strict";

/**
 * Val: the Edgeville General Store (shop 1102, Shop keeper 2821 / assistant 2822) sells Mithril seeds (299)
 * at 300 gp each with unlimited stock (2,000,000,000), appended to the shop at runtime so shops.json and
 * custom-shops.json stay untouched.
 *
 * Switch "Val:generalStoreMithrilSeeds" (unset in world.json): on for the live server,
 * off under node --test; an explicit boolean in world.json / world.local.json wins.
 */

const SHOP_ID = 1102; // Edgeville General Store
const SWITCH = "Val:generalStoreMithrilSeeds";
const UNLIMITED = 2_000_000_000;
const ITEM_ID = 299; // Mithril seeds
const PRICE = 300;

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
  if (s.originalAmounts.has(ITEM_ID)) return false;
  s.originalAmounts.set(ITEM_ID, UNLIMITED);
  s.stock.set(ITEM_ID, Math.max(UNLIMITED, s.stock.get(ITEM_ID) ?? 0));
  s.itemPrices.set(ITEM_ID, PRICE);
  if (!s.order.includes(ITEM_ID)) s.order.push(ITEM_ID);
  return true;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

module.exports = {
  name: "ValGeneralStoreMithrilSeeds",
  description: "Edgeville General Store (1102) sells Mithril seeds (299) at 300 gp, unlimited (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Edgeville General Store sells Mithril seeds",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds Mithril seeds (299) to the Edgeville General Store (1102) at 300 gp with unlimited stock.",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, SHOP_ID, SWITCH, UNLIMITED, ITEM_ID, PRICE },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => addStock());
    pluginApi.onCustomEvent("shop:opened", onShopOpened);
  },
};
