/**
 * Val: the Edgeville Untradeables Shop (45) never buys back the Imbued heart (20724, or noted 20725).
 * The heart is tradeable, so without this the shop would buy it back like its other tradeable stock.
 * The same goes for the dwarf multicannon parts and cannonballs.
 */
const SHOP = 45;
const HEARTS = new Set([20724, 20725]);
// Val: the dwarf multicannon parts (6, 8, 10, 12, and noted 7, 9, 11, 13) and steel cannonballs (2), all tradeable.
const CANNON = new Set([2, 6, 7, 8, 9, 10, 11, 12, 13]);

function refuseHeartBuyback(request) {
  if (request && request.shopId === SHOP && (HEARTS.has(Number(request.itemId)) || CANNON.has(Number(request.itemId)))) request.sellable = false;
}

module.exports = {
  name: "UntradeablesShopNoHeartBuyback",
  description: "The Untradeables shop (45) does not buy the Imbued heart back.",
  _test: { refuseHeartBuyback },
  register(api) {
    api.onCustomEvent("shop:can-sell", refuseHeartBuyback);
  },
};
