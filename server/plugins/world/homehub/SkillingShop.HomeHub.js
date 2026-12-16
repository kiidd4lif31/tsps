/**
 * Farmer Bea at home (shop 44, "Edgeville Skilling Supplies Shop"): Trade opens the skilling
 * supplies shop. Her Trade is not bound in custom-shops.json because the Farmer Bea at her farm
 * (The Birds and the Wasps) opens "Bea's Hunting Gear" with it after the quest, so only the copy
 * within the home radius takes the option over.
 * Every item is stocked at 2,000,000,000 (unlimited, as in shop 45) and never runs down (keepStock).
 */
const Common = require("./Common.HomeHub");

const FARMER_BEA = 3218;
const TRADE_CLICK = 3;
const SHOP_ID = 44;

function trade(event) {
  const npcId = event.npcId ?? event.npc?.getId?.();
  if (npcId !== FARMER_BEA || event.clickType !== TRADE_CLICK) return;
  if (!Common.npcAtHome(event)) return;
  if (!Common.api.core.ShopManager.open(event.player, SHOP_ID, true)) return;
  event.handled = true;
}

/** Val: every item in shop 44 has unlimited stock, so a purchase leaves the shop's own stock as it was. */
function keepStock(request) {
  if (request && request.shopId === SHOP_ID && !request.selling) request.keep = true;
}

module.exports = function attach(api) {
  api.onBeforeNpcInteraction(trade);
  api.onCustomEvent?.("shop:keep-stock", keepStock);
};

module.exports._test = { trade, keepStock, FARMER_BEA, SHOP_ID };
