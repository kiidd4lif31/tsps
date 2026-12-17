/**
 * Val: the Trident of the seas and the Trident of the swamp (and their (e) and ornament forms) have
 * unlimited charges. A cast never uses one ("combat:consume-charge" skip), so a charged trident stays
 * charged forever. The Edgeville Magic Shop (41) sells them; one bought there comes fully charged
 * ("item:fill-charges"), since a shop item carries no charges of its own.
 */
const MAGIC_SHOP = 41;
// Trident of the seas (full), Trident of the seas, uncharged trident, Trident of the swamp, uncharged
// toxic trident, and the (e) and (o) forms, charged and uncharged.
const TRIDENTS = new Set([
  11905, 11907, 11908, 12899, 12900,
  22288, 22290, 22292, 22294,
  33314, 33316, 33318, 33320, 33322, 33323, 33326, 33328, 33434,
]);
const SHOP_TRIDENTS = new Set([11907, 12899]);
const CHARGE_KEY = "trident-charges";

let api = null;

function isTrident(id) {
  return TRIDENTS.has(Number(id));
}

function neverUseCharge(event) {
  if (event && isTrident(event.itemId)) event.skip = true;
}

function chargeBoughtTridents(event) {
  if (!event || event.shopId !== MAGIC_SHOP || !SHOP_TRIDENTS.has(Number(event.itemId))) return;
  const items = event.player?.getInventory?.()?.getItems?.() ?? [];
  for (const item of items) {
    if (!item || item.getId?.() !== Number(event.itemId)) continue;
    if (Number(item.getMetaValue?.(CHARGE_KEY) ?? 0) > 0) continue;
    api.emitCustomEvent("item:fill-charges", { player: event.player, item, handled: false });
  }
  event.player?.getInventory?.()?.refreshItems?.();
}

module.exports = {
  name: "ValUnlimitedTridents",
  description: "Tridents of the seas and swamp never use charges; the Edgeville Magic Shop sells them fully charged.",
  _test: { neverUseCharge, chargeBoughtTridents, TRIDENTS, MAGIC_SHOP },
  register(pluginApi) {
    api = pluginApi;
    api.onCustomEvent("combat:consume-charge", neverUseCharge);
    api.onCustomEvent("shop:purchase", chargeBoughtTridents);
  },
};
