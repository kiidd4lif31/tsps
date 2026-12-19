"use strict";

/**
 * Val (MAR-152): Wire up Elidinis' ward (f) (27251) and Elidinis' ward (or) (27253):
 * - Ensures both have EquipmentType.SHIELD and full OSRS fortified bonuses
 *   (+25 Magic attack, +53/+55/+73/+2/+52 def, +5% Magic dmg, +4 Prayer).
 * - Adds fortification recipe: use Elidinis' ward (25985) on Arcane sigil (12827) -> Elidinis' ward (f) (27251).
 * - Stocks Elidinis' ward (f) (27251) in Edgeville Magic Shop (41) at 25,000,000 gp (unlimited stock).
 *
 * Switch "Val:elidinisWardFortified" (unset in world.json): on for the live server, off under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 */

const SWITCH = "Val:elidinisWardFortified";
const SHOP_ID = 41;
const UNLIMITED = 2_000_000_000;
const BASE_WARD_ID = 25985;
const ARCANE_SIGIL_ID = 12827;
const WARD_F_ID = 27251;
const WARD_OR_ID = 27253;
const SHOP_PRICE = 25_000_000;
const FORTIFIED_BONUSES = [0, 0, 0, 25, 0, 53, 55, 73, 2, 52, 0, 0, 5, 4];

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

function applyDefinitions() {
  if (!isEnabled()) return false;
  const ItemDefinition = core?.ItemDefinition;
  const EquipmentType = core?.EquipmentType;
  if (!ItemDefinition?.forId) return false;

  let applied = false;
  for (const id of [WARD_F_ID, WARD_OR_ID]) {
    const def = ItemDefinition.forId(id);
    if (!def) continue;
    if (EquipmentType?.SHIELD && def.getEquipmentType?.()?.getSlot?.() === -1) {
      def.equipmentType = EquipmentType.SHIELD;
    }
    const bonuses = def.getBonuses?.();
    const hasStats = Array.isArray(bonuses) && bonuses.some((v) => Number(v) !== 0);
    if (!hasStats) {
      def.bonuses = [...FORTIFIED_BONUSES];
    }
    applied = true;
  }
  return applied;
}

function addShopStock() {
  if (!isEnabled()) return false;
  const s = core?.ShopManager?.shopsById?.get?.(SHOP_ID);
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  if (s.originalAmounts.has(WARD_F_ID)) return false;
  s.originalAmounts.set(WARD_F_ID, UNLIMITED);
  s.stock.set(WARD_F_ID, Math.max(UNLIMITED, s.stock.get(WARD_F_ID) ?? 0));
  s.itemPrices.set(WARD_F_ID, SHOP_PRICE);
  if (!s.order.includes(WARD_F_ID)) s.order.push(WARD_F_ID);
  return true;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  if (addShopStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

function fortifyWard(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  const inv = player?.getInventory?.();
  if (!inv) return false;
  if (!inv.contains?.(BASE_WARD_ID) || !inv.contains?.(ARCANE_SIGIL_ID)) return false;
  inv.deletes?.(BASE_WARD_ID, 1);
  inv.deletes?.(ARCANE_SIGIL_ID, 1);
  inv.adds?.(WARD_F_ID, 1);
  inv.refreshItems?.();
  player.sendMessage?.("You fortify Elidinis' ward with the Arcane sigil, creating Elidinis' ward (f).");
  return true;
}

module.exports = {
  name: "ValElidinisWardFortified",
  description: "Wires Elidinis' ward (f)/(or) SHIELD slot, OSRS stats, fortification recipe, and Edgeville Magic Shop (41) stock (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Elidinis' ward (f) stats, fortification recipe, and shop stock",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Sets SHIELD slot & OSRS bonuses on Elidinis' ward (f)/(or), adds the Arcane sigil fortification recipe, and stocks 27251 in shop 41.",
    },
  },
  _test: { isEnabled, applyDefinitions, addShopStock, onShopOpened, fortifyWard, SWITCH, SHOP_ID, BASE_WARD_ID, ARCANE_SIGIL_ID, WARD_F_ID, WARD_OR_ID, SHOP_PRICE, FORTIFIED_BONUSES },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => {
      applyDefinitions();
      addShopStock();
    });
    pluginApi.onCustomEvent?.("shop:opened", onShopOpened);
    pluginApi.onItemOnItem?.("Elidinis' ward", "Arcane sigil", fortifyWard, { noted: false });
  },
};
