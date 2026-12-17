/**
 * Val (MAR-68): the Eye of Ayak never uses charges.
 *
 * - Every cast asks "combat:consume-charge" (PoweredStaff.useCharge); answering skip leaves the charge count as
 *   it was, so a charged Eye of Ayak (31113) stays charged forever and never reverts to Eye of Ayak (uncharged)
 *   (31115). Same pattern as ValUnlimitedTridents and ValUnlimitedTentacle.
 * - The Edgeville Untradeables Shop (45) sells the charged Eye of Ayak (31113) at 75,000,000; one bought there
 *   comes fully charged (50,000 charges, "item:fill-charges"), since a shop item carries no charges of its own.
 *   Shop 45 never buys back the Eye of Ayak in any form (charged 31113, uncharged 31115, noted uncharged 31116).
 * - On login, an Eye of Ayak in the inventory, equipment or bank (charged or uncharged) is filled to 50,000
 *   charges, so one drained or emptied before this change is full and charged again.
 *
 * The switch "Magic:unlimitedEyeOfAyak" (unset: on for Val's live server, off under node --test so the base
 * Eye of Ayak tests keep OSRS charges; an explicit world.json / world.local.json value wins). The shop's
 * no-buyback rule does not depend on the switch.
 */
const path = require("node:path");

const SHOP = 45;
const SWITCH = "Magic:unlimitedEyeOfAyak";
const EYE_OF_AYAK = 31113; // charged
const EYE_OF_AYAK_UNCHARGED = 31115;
const EYE_OF_AYAK_UNCHARGED_NOTED = 31116;
const EYES = new Set([EYE_OF_AYAK, EYE_OF_AYAK_UNCHARGED]);
const NO_BUYBACK = new Set([EYE_OF_AYAK, EYE_OF_AYAK_UNCHARGED, EYE_OF_AYAK_UNCHARGED_NOTED]);

let api = null;

function unlimited() {
  const { PluginManager } = require("../../src/main/typescript/elvarg/plugins/PluginManager");
  const configured = PluginManager.getPluginConfig(SWITCH, undefined);
  if (typeof configured === "boolean") return configured;
  if (process.env.NODE_TEST_CONTEXT !== undefined) return false;
  return PluginManager.getLoadedPluginFiles?.(path.resolve("plugins"))
    ?.has(path.resolve("plugins/items/ValUnlimitedEyeOfAyak.plugin.js")) === true;
}

function neverUseCharge(event) {
  if (event && Number(event.itemId) === EYE_OF_AYAK && unlimited()) event.skip = true;
}

function fill(player, item) {
  api.emitCustomEvent("item:fill-charges", { player, item, handled: false });
}

function chargeBought(event) {
  if (!event || event.shopId !== SHOP || Number(event.itemId) !== EYE_OF_AYAK || !unlimited()) return;
  const items = event.player?.getInventory?.()?.getItems?.() ?? [];
  for (const item of items) {
    if (!item || item.getId?.() !== EYE_OF_AYAK) continue;
    fill(event.player, item);
  }
  event.player?.getInventory?.()?.refreshItems?.();
}

function fillOnLogin({ player }) {
  if (!player || !unlimited()) return;
  const containers = [player.getInventory?.(), player.getEquipment?.()];
  // Bank tabs are 0..Bank.TOTAL_BANK_TABS - 1 (11).
  for (let tab = 0; tab < 11; tab++) {
    try { containers.push(player.getBank?.(tab)); } catch { /* no bank */ }
  }
  for (const container of containers) {
    for (const item of container?.getItems?.() ?? []) {
      if (!item || item.getAmount?.() < 1) continue;
      if (EYES.has(Number(item.getId?.()))) fill(player, item);
    }
  }
  player.getInventory?.()?.refreshItems?.();
  player.getEquipment?.()?.refreshItems?.();
}

function refuseBuyback(request) {
  if (request && request.shopId === SHOP && NO_BUYBACK.has(Number(request.itemId))) request.sellable = false;
}

module.exports = {
  name: "ValUnlimitedEyeOfAyak",
  description: "The Eye of Ayak never uses charges; the Untradeables Shop (45) sells it fully charged and never buys it back.",
  config: {
    [SWITCH]: {
      type: "boolean", label: "Unlimited Eye of Ayak charges",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "The Eye of Ayak never uses charges and never reverts to Eye of Ayak (uncharged).",
    },
  },
  _test: {
    unlimited, neverUseCharge, chargeBought, fillOnLogin, refuseBuyback, SHOP, SWITCH,
    EYE_OF_AYAK, EYE_OF_AYAK_UNCHARGED, EYE_OF_AYAK_UNCHARGED_NOTED,
  },
  register(pluginApi) {
    api = pluginApi;
    api.onCustomEvent("combat:consume-charge", neverUseCharge);
    api.onCustomEvent("shop:purchase", chargeBought);
    api.onCustomEvent("shop:can-sell", refuseBuyback);
    api.onPlayerLogin?.(fillOnLogin);
  },
};
