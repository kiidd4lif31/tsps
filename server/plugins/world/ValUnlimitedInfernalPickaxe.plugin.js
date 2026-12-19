/**
 * Val: the Edgeville Skilling Supplies Shop (44, Farmer Bea at home) sells the Infernal pickaxe (13243), and every
 * Infernal pickaxe has unlimited charges.
 *
 * Shop: Infernal pickaxe (13243, charged form) is added right after the Dragon pickaxe (11920) at 2,500,000 gp
 * (Dragon pickaxe 558,473 gp in the same shop), unlimited stock (2,000,000,000). Added on server startup and on
 * "shop:opened" of shop 44 (shops are built after plugins load), so custom-shops.json stays as it is. The pickaxe is
 * untradeable, so shops do not buy it back.
 *
 * Charges: plugins/skills/mining/InfernalPickaxe.Mining.js exports tryCombustOre, and Mining.plugin.js calls it through
 * the module object on every successful mine. This plugin wraps that export: while the switch is on, the pickaxe that
 * would pay for a proc (weapon slot first, then inventory, the same order as findChargedPickaxe) is snapshotted
 * (id + "infernal-pickaxe" charge metadata) before the call and put back exactly as it was afterwards, so a proc still
 * destroys the ore and grants its Smithing XP but never spends a charge and never turns the pickaxe into its uncharged
 * form (13244 / 25369 / 30346), even on its last charge.
 *
 * Pickaxes already owned: an uncharged Infernal pickaxe can never proc, so uncharged ones a player already owns are
 * turned back into their charged form on login and whenever a proc is attempted, in the inventory, the worn weapon
 * slot and every bank tab:
 *   13244 -> 13243, 25369 -> 25063 (or), 30346 -> 30345 (or).
 *
 * Switch "Val:unlimitedInfernalPickaxe" (unset in world.json): on for the live server, off under node --test so the
 * base shop and Infernal pickaxe tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
"use strict";

const InfernalPickaxe = require("../skills/mining/InfernalPickaxe.Mining");

const SHOP_ID = 44;
const SWITCH = "Val:unlimitedInfernalPickaxe";
const UNLIMITED = 2_000_000_000;
const PICKAXE_ID = 13243; // Infernal pickaxe
const DRAGON_PICKAXE_ID = 11920;
const PRICE = 2_500_000;
const CHARGES_META_KEY = "infernal-pickaxe";
const MAX_CHARGES = 5000;

/** uncharged id -> charged id (InfernalPickaxe.Mining's unchargedByCharged, reversed). */
const CHARGED_BY_UNCHARGED = new Map([
  [13244, 13243],
  [25369, 25063],
  [30346, 30345],
]);
const CHARGED_IDS = new Set(CHARGED_BY_UNCHARGED.values());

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

// ---------------------------------------------------------------- shop

function shop() {
  return core?.ShopManager?.shopsById?.get?.(SHOP_ID) ?? null;
}

function addStock() {
  if (!isEnabled()) return false;
  const s = shop();
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  if (s.originalAmounts.has(PICKAXE_ID) || s.order.includes(PICKAXE_ID)) return false;
  s.originalAmounts.set(PICKAXE_ID, UNLIMITED);
  s.stock.set(PICKAXE_ID, UNLIMITED);
  s.itemPrices.set(PICKAXE_ID, PRICE);
  if (s.itemRestockTicks && typeof s.itemRestockTicks.set === "function") s.itemRestockTicks.set(PICKAXE_ID, 100);
  const dragon = s.order.indexOf(DRAGON_PICKAXE_ID);
  if (dragon >= 0) s.order.splice(dragon + 1, 0, PICKAXE_ID);
  else s.order.push(PICKAXE_ID);
  return true;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  // The interface is already drawn when "shop:opened" fires, so redraw it with the new stock.
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

// ---------------------------------------------------------------- owned pickaxes

function containers(player) {
  const list = [];
  try { const inv = player?.getInventory?.(); if (inv) list.push(inv); } catch {}
  try { const eq = player?.getEquipment?.(); if (eq) list.push(eq); } catch {}
  try {
    const banks = player?.getBanks?.();
    if (Array.isArray(banks)) for (const bank of banks) if (bank) list.push(bank);
  } catch {}
  return list;
}

/** Turns every uncharged Infernal pickaxe the player owns back into its charged form. Returns how many changed. */
function rechargeOwned(player) {
  if (!isEnabled() || !player) return 0;
  let changed = 0;
  for (const container of containers(player)) {
    const items = container.getItems?.();
    if (!items || typeof items.length !== "number") continue;
    let touched = false;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const charged = item ? CHARGED_BY_UNCHARGED.get(Number(item.getId?.())) : undefined;
      if (charged === undefined) continue;
      item.setId(charged);
      item.setMetaValue?.(CHARGES_META_KEY, { charges: MAX_CHARGES });
      touched = true;
      changed++;
    }
    if (touched) container.refreshItems?.();
  }
  return changed;
}

function onPlayerLogin(player) {
  rechargeOwned(player?.player ?? player);
}

// ---------------------------------------------------------------- unlimited charges on proc

function weaponSlot() {
  const slot = core?.Equipment?.WEAPON_SLOT;
  return Number.isInteger(slot) ? slot : 3;
}

/** The pickaxe a proc would charge: same lookup as InfernalPickaxe.Mining's findChargedPickaxe. */
function findPickaxe(player, pickaxeId) {
  const weapon = player?.getEquipment?.()?.getItems?.()?.[weaponSlot()];
  if (weapon?.getId?.() === pickaxeId) return weapon;
  return player?.getInventory?.()?.getItems?.()?.find?.((item) => item?.getId?.() === pickaxeId) ?? null;
}

function cloneMeta(value) {
  return value && typeof value === "object" ? { ...value } : value;
}

let originalTryCombustOre = null;

function unlimitedTryCombustOre(player, pickaxeId, oreId) {
  const original = originalTryCombustOre ?? InfernalPickaxe.tryCombustOre;
  if (!isEnabled()) return original(player, pickaxeId, oreId);
  rechargeOwned(player);
  let id = Number(pickaxeId);
  if (CHARGED_BY_UNCHARGED.has(id)) id = CHARGED_BY_UNCHARGED.get(id);
  if (!CHARGED_IDS.has(id)) return original(player, pickaxeId, oreId);

  const item = findPickaxe(player, id);
  const before = item ? { id: item.getId(), meta: cloneMeta(item.getMetaValue?.(CHARGES_META_KEY)) } : null;
  const result = original(player, id, oreId);
  if (item && before) {
    const metaNow = item.getMetaValue?.(CHARGES_META_KEY);
    if (item.getId() !== before.id || JSON.stringify(metaNow ?? null) !== JSON.stringify(before.meta ?? null)) {
      item.setId(before.id);
      item.setMetaValue?.(CHARGES_META_KEY, cloneMeta(before.meta));
      player.getInventory?.()?.refreshItems?.();
      player.getEquipment?.()?.refreshItems?.();
    }
  }
  return result;
}
unlimitedTryCombustOre.valUnlimitedInfernalPickaxe = true;

function installWrapper() {
  if (InfernalPickaxe.tryCombustOre === unlimitedTryCombustOre) return false;
  if (!InfernalPickaxe.tryCombustOre?.valUnlimitedInfernalPickaxe) originalTryCombustOre = InfernalPickaxe.tryCombustOre;
  InfernalPickaxe.tryCombustOre = unlimitedTryCombustOre;
  return true;
}

module.exports = {
  name: "ValUnlimitedInfernalPickaxe",
  description: "Edgeville Skilling Supplies (44, Farmer Bea) sells the Infernal pickaxe (13243) for 2.5m gp, and Infernal pickaxes never lose charges (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Sell the Infernal pickaxe in the Edgeville Skilling Supplies Shop; Infernal pickaxes never lose charges",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds Infernal pickaxe (13243, 2.5m gp, unlimited) to shop 44 after the Dragon pickaxe. Infernal pickaxe procs still smelt ore for Smithing XP but never use charges or turn uncharged; uncharged ones players own are recharged.",
    },
  },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    installWrapper();
    pluginApi.onServerStartup?.(() => addStock());
    pluginApi.onCustomEvent?.("shop:opened", onShopOpened);
    pluginApi.onPlayerLogin?.(onPlayerLogin);
  },
};

module.exports._test = {
  isEnabled, addStock, onShopOpened, rechargeOwned, onPlayerLogin, installWrapper, unlimitedTryCombustOre,
  SHOP_ID, SWITCH, UNLIMITED, PICKAXE_ID, DRAGON_PICKAXE_ID, PRICE, CHARGES_META_KEY, CHARGED_BY_UNCHARGED,
};
