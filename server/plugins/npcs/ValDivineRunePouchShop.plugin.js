/**
 * Val (MAR-115): the Edgeville Untradeables Shop (45, NPC "Untradeables" 50002) sells the Divine rune pouch
 * (27281, four rune slots) for 5,000,000 coins, unlimited stock (2,000,000,000). Added to the live shop's stock,
 * order and price table at server startup (and when shop 45 opens), so custom-shops.json stays as it is.
 * Shop 45 never buys the Divine rune pouch back (27281, its placeholder 27282, or the locked forms 27509/27510).
 * The rune pouch plugin (RunePouch.plugin.js) already handles the Divine rune pouch: Open, Fill, Empty, four slots,
 * bank deposits, loadouts and casting from it.
 *
 * Switch "Val:divineRunePouchShop" (unset in world.json): on for the live server, off under node --test so the
 * base Untradeables shop tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SWITCH = "Val:divineRunePouchShop";
const SHOP_ID = 45;
const UNLIMITED = 2_000_000_000;
const DIVINE_RUNE_POUCH = 27281;
const PRICE = 5_000_000;
const POUCH_FORMS = new Set([27281, 27282, 27509, 27510]);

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

/** Add the Divine rune pouch to the live Untradeables Shop (45) once. */
function addStock() {
  if (!isEnabled()) return false;
  const s = shop();
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  if (s.originalAmounts.has(DIVINE_RUNE_POUCH)) return false;
  s.originalAmounts.set(DIVINE_RUNE_POUCH, UNLIMITED);
  s.stock.set(DIVINE_RUNE_POUCH, Math.max(UNLIMITED, s.stock.get(DIVINE_RUNE_POUCH) ?? 0));
  s.itemPrices.set(DIVINE_RUNE_POUCH, PRICE);
  if (!s.order.includes(DIVINE_RUNE_POUCH)) s.order.push(DIVINE_RUNE_POUCH);
  // ShopManager's unlimited-resale cap remembers the lowest unlimited price; forget it so it sees the new stock.
  if (core?.ShopManager) core.ShopManager.lowestUnlimitedPrices = null;
  return true;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

/** "shop:can-sell": shop 45 never buys the Divine rune pouch back. */
function refuseBuyback(request) {
  if (!request || Number(request.shopId) !== SHOP_ID || !isEnabled()) return;
  if (POUCH_FORMS.has(Number(request.itemId))) request.sellable = false;
}

module.exports = {
  name: "ValDivineRunePouchShop",
  description: "The Edgeville Untradeables Shop (45) sells the Divine rune pouch for 5,000,000 coins (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Divine rune pouch in the Untradeables shop",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds the Divine rune pouch (27281) to the Edgeville Untradeables Shop (45) for 5,000,000 coins, unlimited stock.",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, refuseBuyback, SWITCH, SHOP_ID, UNLIMITED, DIVINE_RUNE_POUCH, PRICE },
  register(api) {
    core = api.core ?? null;
    api.onServerStartup?.(addStock);
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onCustomEvent("shop:can-sell", refuseBuyback);
  },
};
