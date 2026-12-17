/**
 * Val: the Edgeville Untradeables Shop (45) never buys back the Imbued heart (20724, or noted 20725).
 * The heart is tradeable, so without this the shop would buy it back like its other tradeable stock.
 * The same goes for the dwarf multicannon parts and cannonballs.
 * Val (MAR-73): shop 45 now sells the Saturated heart (27641, noted 27647; 27642 is another Saturated heart id)
 * instead of the Imbued heart, and the Slayer helmet (i) (11865; 25177 is the Soul Wars copy). Neither is bought
 * back, and the Imbued heart stays refused.
 */
const SHOP = 45;
const HEARTS = new Set([20724, 20725, 27641, 27642, 27647, 11865, 25177]);
// Val: the dwarf multicannon parts (6, 8, 10, 12, and noted 7, 9, 11, 13) and steel cannonballs (2), all tradeable.
const CANNON = new Set([2, 6, 7, 8, 9, 10, 11, 12, 13]);
// Val: Pegasian, Primordial and Eternal boots, the Ultor, Magus, Venator and Bellator rings, and the Ring of wealth,
// with their noted forms. The other new stock (treads, imbued rings, Ring of wealth (i), Rada's blessing 4, Bonecrusher,
// Ash sanctifier) is untradeable and listed too so it is never bought back.
const ADDED = new Set([
  31097, 33172, 33173,
  13237, 13238, 13239, 13240, 13235, 13236,
  11773, 11771, 11770, 11772,
  28307, 28308, 28313, 28314, 28310, 28311, 28316, 28317,
  2572, 2573, 12785,
  22947, 13116, 25781,
]);

function refuseHeartBuyback(request) {
  if (request && request.shopId === SHOP && (HEARTS.has(Number(request.itemId)) || CANNON.has(Number(request.itemId)) || ADDED.has(Number(request.itemId)))) request.sellable = false;
}

module.exports = {
  name: "UntradeablesShopNoHeartBuyback",
  description: "The Untradeables shop (45) does not buy the Imbued heart back.",
  _test: { refuseHeartBuyback },
  register(api) {
    api.onCustomEvent("shop:can-sell", refuseHeartBuyback);
  },
};
