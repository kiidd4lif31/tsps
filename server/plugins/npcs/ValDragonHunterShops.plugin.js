/**
 * Val (MAR-73): Dragon hunter gear in the Edgeville shops. The stock and prices are in custom-shops.json:
 * - Edgeville Ranged Shop (42, Lowe): Sapphire, Ruby and Diamond dragon bolts (e) (21940, 21944, 21946) at 2,500
 *   each, Armadyl crossbow (11785) at 30,000,000 and Dragon hunter crossbow (21012) at 75,000,000.
 * - Edgeville Magic Shop (41): Dragon hunter wand (30070) at 20,000,000.
 * - Edgeville Melee Shop (40, Vannaka): Dragon hunter lance (22978) at 75,000,000.
 * All unlimited stock (2,000,000,000).
 *
 * No buyback of the new gear ("shop:can-sell"): the ::shops Range Weapon Shop (9) sells the Armadyl crossbow at
 * 990,000 and the Dragon hunter crossbow at 80,000, far below 85% of these prices, so a buyback would let players
 * buy them cheap there and sell them to Lowe. The lance and wand get the same no-buyback rule. Noted forms
 * (11786, 21013, 30071, 22979) are refused too. The dragon bolts (e) keep the normal 85% buyback (2,125).
 */
const NO_BUYBACK = new Map([
  [42, new Set([11785, 11786, 21012, 21013])],
  [41, new Set([30070, 30071])],
  [40, new Set([22978, 22979])],
]);

function refuseGearBuyback(request) {
  if (!request) return;
  const ids = NO_BUYBACK.get(Number(request.shopId));
  if (ids && ids.has(Number(request.itemId))) request.sellable = false;
}

module.exports = {
  name: "ValDragonHunterShops",
  description: "Edgeville shops 40, 41 and 42 do not buy back the Armadyl crossbow or the Dragon hunter crossbow, wand and lance (Val, MAR-73).",
  _test: { refuseGearBuyback, NO_BUYBACK },
  register(api) {
    api.onCustomEvent("shop:can-sell", refuseGearBuyback);
  },
};
