/**
 * Val: Zulrah's scales (12934) sell for a flat 2,500 coins each to any shop that buys them (every general
 * store). The scales the shop takes are not added to its stock, so nobody can buy them back cheap and
 * sell them again.
 */
const ZULRAH_SCALES = 12934;
const FLAT_PRICE = 2500;

function flatScalePrice(request) {
  if (!request || Number(request.itemId) !== ZULRAH_SCALES) return;
  if (String(request.currency ?? "COINS").toUpperCase() !== "COINS") return;
  request.price = FLAT_PRICE;
}

function keepScalesOutOfStock(request) {
  if (request && request.selling === true && Number(request.itemId) === ZULRAH_SCALES) request.keep = true;
}

module.exports = {
  name: "ValZulrahScalesBuyback",
  description: "Zulrah's scales sell for a flat 2,500 coins each and never go into a shop's stock.",
  _test: { flatScalePrice, keepScalesOutOfStock, ZULRAH_SCALES, FLAT_PRICE },
  register(api) {
    api.onCustomEvent("shop:sell-price", flatScalePrice);
    api.onCustomEvent("shop:keep-stock", keepScalesOutOfStock);
  },
};
