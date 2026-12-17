/**
 * Val (MAR-88): Kurask leaf-bladed drops and Vannaka's leaf-bladed stock.
 *
 * Drops (npc-drop-overrides.json): Kurask (410, 411), King kurask (7405) and Bloodthirsty kurask (12576) already
 * drop the Leaf-bladed sword (11902, 1/384) and Leaf-bladed battleaxe (20727, 1/1,026); the Leaf-bladed spear
 * (4158) is added to all three tables as a tertiary drop at 1/256, so King kurask's 3 rolls per kill don't
 * multiply it.
 *
 * Shop (custom-shops.json): Vannaka's Edgeville Melee Shop (40) sells the Leaf-bladed spear (4158) at 31,000,
 * the Leaf-bladed sword (11902) at 60,000 and the Leaf-bladed battleaxe (20727) at 150,000, unlimited stock
 * (2,000,000,000).
 *
 * No buyback ("shop:can-sell"): the ::shops Melee Weapon Shop (5) sells the Leaf-bladed battleaxe at its cache
 * value, 96,000, below 85% of Vannaka's 150,000 (127,500), so a buyback would let players buy it there and sell
 * it to Vannaka. The spear is untradeable in this cache (no shop buys it), and the sword gets the same rule so
 * the three are treated alike. Noted forms (11903, 20728) are refused too.
 */
const SHOP_ID = 40;
const NO_BUYBACK = new Set([4158, 11902, 11903, 20727, 20728]);

function refuseLeafBladedBuyback(request) {
  if (!request || Number(request.shopId) !== SHOP_ID) return;
  if (NO_BUYBACK.has(Number(request.itemId))) request.sellable = false;
}

module.exports = {
  name: "ValKuraskLeafBladed",
  description: "Vannaka's Edgeville Melee Shop (40) does not buy back the Leaf-bladed spear, sword or battleaxe, because the ::shops Melee Weapon Shop (5) sells the battleaxe at 96,000 (Val, MAR-88).",
  _test: { refuseLeafBladedBuyback, NO_BUYBACK, SHOP_ID },
  register(api) {
    api.onCustomEvent("shop:can-sell", refuseLeafBladedBuyback);
  },
};
