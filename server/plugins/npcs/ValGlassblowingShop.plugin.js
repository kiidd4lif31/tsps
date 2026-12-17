/**
 * Val: the Edgeville Skilling Supplies Shop (44) buys every glassblown item, and its noted form, for a flat
 * 80 coins each. Shop 44 is not a general store, so it normally buys only what it stocks: the glassblown items
 * are listed at 0 in the live shop's own-stock table when shop 44 opens (without joining its display order),
 * and hidden from display ("shop:stock-visible") so they take no slot and cannot be bought. What players sell is
 * not added to the stock ("shop:keep-stock" with `selling`), so nothing shows up later either.
 * Molten glass (1775) is sold by shop 44 at 80 each with unlimited stock (custom-shops.json, kept by the shop's
 * own keep-stock on purchases).
 */
const SHOP_ID = 44;
const FLAT_PRICE = 80;

/** Every product of blowing molten glass (plugins/skills/data/crafting.json glassblowing recipes). */
const GLASSBLOWN = new Map([
  [1919, "Beer glass"],
  [4527, "Empty candle lantern"],
  [4525, "Empty oil lamp"],
  [229, "Vial"],
  [6667, "Empty fishbowl"],
  [567, "Unpowered orb"],
  [4542, "Lantern lens"],
  [10980, "Empty light orb"],
]);

let core = null;
function unNote(itemId) {
  try {
    const definition = core?.ItemDefinition?.forId(Number(itemId));
    const unnoted = definition?.unNote?.();
    return Number.isInteger(unnoted) && unnoted > 0 ? unnoted : Number(itemId);
  } catch {
    return Number(itemId);
  }
}
const isGlassblown = (itemId) => GLASSBLOWN.has(unNote(itemId));
const inShop = (request) => request && Number(request.shopId) === SHOP_ID;
const coins = (request) => String(request.currency ?? "COINS").toUpperCase() === "COINS";

/** The shop's live stock tables, which shop 44 lists its buyback rows in. */
let shopsById = null;

/**
 * Shop 44 buys only what it stocks, so list the glassblown items there at 0. They are added to the live
 * shop's own-stock table only (not to its display order or its definition), so they never show.
 */
function listGlassblown() {
  const shop = shopsById?.get?.(SHOP_ID);
  if (!shop?.originalAmounts) return;
  for (const id of GLASSBLOWN.keys()) {
    if (!shop.originalAmounts.has(id)) shop.originalAmounts.set(id, 0);
  }
}

/** `shop:stock-visible`: the glassblown items never show in shop 44. */
function hideGlassblown(request) {
  if (inShop(request) && isGlassblown(request.itemId)) request.visible = false;
}

/** `shop:sell-price`: a flat 80 coins each in shop 44; other shops keep their own price. */
function flatGlassPrice(request) {
  if (inShop(request) && coins(request) && isGlassblown(request.itemId)) request.price = FLAT_PRICE;
}

/**
 * `shop:can-sell`: the Empty candle lantern, Empty oil lamp, Empty fishbowl and Empty light orb are marked not
 * sellable to shops, but Val wants every glassblown item sellable to shop 44, so allow them there only.
 */
function allowGlassblown(request) {
  if (inShop(request) && coins(request) && isGlassblown(request.itemId)) request.sellable = true;
}

/** `shop:keep-stock`: glassblown items sold to shop 44 are paid for but not added to its stock. */
function keepGlassOutOfStock(request) {
  if (inShop(request) && request.selling === true && isGlassblown(request.itemId)) request.keep = true;
}

module.exports = {
  name: "ValGlassblowingShop",
  description: "Edgeville Skilling Supplies Shop (44) buys all glassblown items for a flat 80 coins each, never stocking them.",
  _test: { listGlassblown, hideGlassblown, flatGlassPrice, keepGlassOutOfStock, allowGlassblown, GLASSBLOWN, SHOP_ID, FLAT_PRICE },
  register(api) {
    core = api.core ?? null;
    shopsById = core?.ShopManager?.shopsById ?? null;
    api.onCustomEvent("shop:opened", (event) => { if (Number(event?.shopId) === SHOP_ID) listGlassblown(); });
    api.onCustomEvent("shop:stock-visible", hideGlassblown);
    api.onCustomEvent("shop:can-sell", allowGlassblown);
    api.onCustomEvent("shop:sell-price", flatGlassPrice);
    api.onCustomEvent("shop:keep-stock", keepGlassOutOfStock);
  },
};
