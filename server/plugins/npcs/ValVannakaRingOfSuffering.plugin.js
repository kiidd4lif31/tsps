"use strict";

/**
 * Val: Vannaka's Edgeville Melee Shop (40) sells Ring of suffering (ri) (20657) at 16,000,000 gp,
 * unlimited stock (2,000,000,000), and pre-charges each purchased ring to the max 100,000 recoil
 * charges ("ring-of-suffering:charges" item metadata) so it works immediately on equip.
 *
 * Switch "Val:vannakaRingOfSuffering" (unset in world.json): on for the live server, off under
 * node --test; an explicit boolean in world.json / world.local.json wins.
 */

const SHOP_ID = 40;
const SWITCH = "Val:vannakaRingOfSuffering";
const UNLIMITED = 2_000_000_000;
const RING_ID = 20657; // Ring of suffering (ri)
const PRICE = 16_000_000;
const MAX_CHARGES = 100_000;
const CHARGES_META_KEY = "ring-of-suffering:charges";
const LEGACY_CHARGES_META_KEY = "ring-of-suffering";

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
  if (s.originalAmounts.has(RING_ID)) return false;
  s.originalAmounts.set(RING_ID, UNLIMITED);
  s.stock.set(RING_ID, Math.max(UNLIMITED, s.stock.get(RING_ID) ?? 0));
  s.itemPrices.set(RING_ID, PRICE);
  if (!s.order.includes(RING_ID)) s.order.push(RING_ID);
  return true;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

function chargePurchasedRings(event) {
  if (!isEnabled()) return 0;
  if (Number(event?.shopId) !== SHOP_ID || Number(event?.itemId) !== RING_ID) return 0;
  const player = event?.player;
  const items = player?.getInventory?.()?.getItems?.();
  if (!Array.isArray(items)) return 0;

  let charged = 0;
  for (const item of items) {
    if (!item || Number(item.getId?.()) !== RING_ID) continue;
    const current = Number(item.getMetaValue?.(CHARGES_META_KEY) ?? item.getMetaValue?.(LEGACY_CHARGES_META_KEY) ?? 0);
    if (Number.isFinite(current) && current > 0) continue;
    item.setMetaValue?.(CHARGES_META_KEY, MAX_CHARGES);
    item.setMetaValue?.(LEGACY_CHARGES_META_KEY, undefined);
    charged += 1;
  }
  if (charged > 0) {
    player.getInventory?.().refreshItems?.();
    player.sendMessage?.("Your Ring of suffering (ri) comes fully charged with 100,000 recoil charges.");
  }
  return charged;
}

module.exports = {
  name: "ValVannakaRingOfSuffering",
  description: "Vannaka's Edgeville Melee Shop (40) sells max-charged Ring of suffering (ri) (20657) for 16m gp (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Vannaka sells max-charged Ring of suffering (ri)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds Ring of suffering (ri) (20657, 16m gp) to Vannaka's shop (40) pre-charged to 100,000 recoil charges.",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, chargePurchasedRings, SHOP_ID, SWITCH, RING_ID, PRICE, MAX_CHARGES, CHARGES_META_KEY },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => addStock());
    pluginApi.onCustomEvent("shop:opened", onShopOpened);
    pluginApi.onCustomEvent("shop:purchase", chargePurchasedRings);
  },
};
