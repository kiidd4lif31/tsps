"use strict";

/**
 * Val: Inquisitor's armour and mace, plus additional weapons, in the Endgame Armour Shop (48).
 * Coins, unlimited stock, matching the shop's existing stock. Runtime only.
 * Switch "Val:endgameInquisitor": unset means on live, off under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:endgameInquisitor";
const SHOP_ID = 48;
const UNLIMITED = 2_000_000_000;
const RESTOCK_TICKS = 100;

const ITEMS = [
  { id: 24419, name: "Inquisitor's great helm", price: 135_000_000 },
  { id: 24420, name: "Inquisitor's hauberk", price: 135_000_000 },
  { id: 24421, name: "Inquisitor's plateskirt", price: 135_000_000 },
  { id: 24417, name: "Inquisitor's mace", price: 200_000_000 },
];

// Edit these coin prices. An item without a valid price is not added to the shop.
const ADDITIONAL_ITEMS = [
  { id: 24511, name: "Harmonised orb", price: 150_000_000 },
  { id: 24514, name: "Volatile orb", price: 125_000_000 },
  { id: 24517, name: "Eldritch orb", price: 100_000_000 },
  { id: 24422, name: "Nightmare staff", price: 30_000_000 },
  // Uncharged: the player charges it with blood runes to get the wieldable staff (22323).
  { id: 22481, name: "Sanguinesti staff (uncharged)", price: 20_000_000 },
];

// Val:zealScroll has its own switch; the shop, buyback and Grand Exchange rules are the same.
const ZealScroll = require("../items/ValZealScroll.plugin");
const ZEAL_SCROLL = { id: ZealScroll.SCROLL_ID, name: "Zeal prayer scroll", price: 200_000_000 };

let api = null;
let core = null;

function isEnabled() {
  let raw;
  try {
    const source = api?.getPluginConfig ? api : require("../../dist/plugins/PluginManager").PluginManager;
    raw = source.getPluginConfig(SWITCH, undefined);
  } catch {
    raw = undefined;
  }
  if (typeof raw === "boolean") return raw;
  return !(process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT));
}

function availableItems() {
  return [...ITEMS, ...ADDITIONAL_ITEMS, ...(ZealScroll.isEnabled() ? [ZEAL_SCROLL] : [])].filter((item) =>
    Number.isSafeInteger(item.price) && item.price > 0 && item.price <= 2_147_483_647);
}

function priceMap() {
  const map = new Map(availableItems().map((item) => [item.id, item.price]));
  const pieces = [24419, 24420, 24421];
  if (pieces.every((id) => map.has(id))) {
    map.set(24488, pieces.reduce((sum, id) => sum + map.get(id), 0));
  }
  if (map.has(22481)) map.set(22323, map.get(22481)); // Charged Sanguinesti staff
  return map;
}

function unNote(itemId) {
  const id = Number(itemId);
  const definition = core?.ItemDefinition?.forId?.(id);
  return definition && typeof definition.unNote === "function" ? definition.unNote() : id;
}

function applyStock() {
  if (!isEnabled()) return false;
  const shop = core?.ShopManager?.shopsById?.get?.(SHOP_ID);
  if (!shop?.originalAmounts || !shop.stock || !shop.order || !shop.itemPrices) return false;
  let changed = false;
  for (const { id, price } of availableItems()) {
    if (shop.originalAmounts.has(id)) continue;
    shop.originalAmounts.set(id, UNLIMITED);
    shop.stock.set(id, UNLIMITED);
    shop.itemPrices.set(id, price);
    shop.itemRestockTicks?.set?.(id, RESTOCK_TICKS);
    if (!shop.order.includes(id)) shop.order.push(id);
    changed = true;
  }
  if (changed) core.ShopManager.lowestUnlimitedPrices = null;
  return changed;
}

function onShopOpened(event) {
  if (applyStock() && Number(event?.shopId) === SHOP_ID) core.ShopManager.refresh?.(SHOP_ID);
}

/** Coin shops never pay more than the purchase price, including packed armour and charged staves. */
function capShopResale(request) {
  if (!request || !isEnabled()) return;
  if (String(request.currency ?? "").toUpperCase() !== "COINS") return;
  const cap = priceMap().get(unNote(request.itemId));
  if (cap !== undefined && Number(request.price) > cap) request.price = cap;
}

function capGrandExchange(request) {
  if (!request || !isEnabled()) return;
  const cap = priceMap().get(unNote(request.itemId));
  if (cap !== undefined) {
    request.cap = request.cap > 0 ? Math.min(request.cap, cap) : cap;
  }
}

/** The Unique Grinder excludes items sold in coin shops. */
function blockGrinding(request) {
  if (!request || !isEnabled()) return;
  if (priceMap().has(unNote(request.itemId))) request.blocked = true;
}

const events = [
  ["shop:opened", onShopOpened],
  ["shop:sell-price-final", capShopResale],
  ["ge:sell-price-cap", capGrandExchange],
  ["val:grinder-can-grind", blockGrinding],
];

function register(pluginApi) {
  api = pluginApi;
  core = api.core ?? null;
  for (const [name, handler] of events) api.onCustomEvent(name, handler);
  api.onServerStartup?.(() => applyStock());
}

module.exports = {
  name: "ValEndgameInquisitor",
  description: "Val: adds Inquisitor gear, Nightmare items and an uncharged Sanguinesti staff to the Endgame Armour Shop.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Endgame shop Inquisitor and Nightmare items",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds Inquisitor's armour (135m each), Inquisitor's mace (200m), and additional Nightmare items and an uncharged Sanguinesti staff to the Endgame Armour Shop, and caps their resale prices.",
    },
  },
  register,
  SWITCH,
  ITEMS,
  ADDITIONAL_ITEMS,
  isEnabled,
  applyStock,
  priceMap,
};
