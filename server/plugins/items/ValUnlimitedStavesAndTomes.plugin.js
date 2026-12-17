/**
 * Val (MAR-70): Iban's staff and the elemental tomes never use charges.
 *
 * - Iban's staff (u) (12658) and Iban's staff (1409), with their ornament forms (33332, 33330), never lose a
 *   charge on Iban Blast, even an empty one still casts ("magic:iban-charge" skip, IbansStaff.plugin.js).
 * - Tome of Fire (20714), Tome of Water (25574) and Tome of Earth (30064) never lose a page charge when a spell
 *   uses them ("magic:tome-charge" skip, as Gridmaster's Rune Saviour does), so they never run out and never
 *   revert to the empty tome. Their rune supply and damage/accuracy bonuses stay as they are.
 * - The Edgeville Magic Shop (41) sells Iban's staff (u) and the three tomes; one bought there comes fully
 *   charged ("item:fill-charges"). A tome from the shop carries no pages of its own, so it would be empty.
 * - On login, an Iban's staff or charged tome in the inventory, equipment or bank is filled, so anything
 *   drained (or bought empty) before this change is full again.
 *
 * Same pattern as ValUnlimitedTridents and ValUnlimitedTentacle. The switch "Magic:unlimitedIbanAndTomes"
 * (unset: on for Val's live server, off under node --test so the base Iban and tome tests keep OSRS charges; an
 * explicit world.json / world.local.json value wins).
 */
const path = require("node:path");

const MAGIC_SHOP = 41;
const SWITCH = "Magic:unlimitedIbanAndTomes";
// Iban's staff, Iban's staff (u), and their ornament forms.
const IBAN_STAVES = new Set([1409, 12658, 33330, 33332]);
// Tome of Fire, Tome of Water, Tome of Earth (charged forms).
const TOMES = new Set([20714, 25574, 30064]);
const SHOP_ITEMS = new Set([1409, 12658, 20714, 25574, 30064]);

let api = null;

function unlimited() {
  const { PluginManager } = require("../../src/main/typescript/elvarg/plugins/PluginManager");
  const configured = PluginManager.getPluginConfig(SWITCH, undefined);
  if (typeof configured === "boolean") return configured;
  if (process.env.NODE_TEST_CONTEXT !== undefined) return false;
  return PluginManager.getLoadedPluginFiles?.(path.resolve("plugins"))
    ?.has(path.resolve("plugins/items/ValUnlimitedStavesAndTomes.plugin.js")) === true;
}

function keepTomeCharge(event) {
  if (event && unlimited()) event.skip = true;
}

function keepIbanCharge(event) {
  if (event && IBAN_STAVES.has(Number(event.itemId)) && unlimited()) event.skip = true;
}

function fill(player, item) {
  api.emitCustomEvent("item:fill-charges", { player, item, handled: false });
}

function chargeBought(event) {
  if (!event || event.shopId !== MAGIC_SHOP || !SHOP_ITEMS.has(Number(event.itemId)) || !unlimited()) return;
  const items = event.player?.getInventory?.()?.getItems?.() ?? [];
  for (const item of items) {
    if (!item || item.getId?.() !== Number(event.itemId)) continue;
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
      const id = Number(item.getId?.());
      if (IBAN_STAVES.has(id) || TOMES.has(id)) fill(player, item);
    }
  }
}

module.exports = {
  name: "ValUnlimitedStavesAndTomes",
  description: "Iban's staff and the Tomes of Fire, Water and Earth never use charges; the Edgeville Magic Shop sells them fully charged.",
  config: {
    [SWITCH]: {
      type: "boolean", label: "Unlimited Iban's staff and elemental tome charges",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Iban's staff and the Tomes of Fire, Water and Earth never use charges and never run out.",
    },
  },
  _test: { unlimited, keepTomeCharge, keepIbanCharge, chargeBought, fillOnLogin, MAGIC_SHOP, SWITCH },
  register(pluginApi) {
    api = pluginApi;
    api.onCustomEvent("magic:tome-charge", keepTomeCharge);
    api.onCustomEvent("magic:iban-charge", keepIbanCharge);
    api.onCustomEvent("shop:purchase", chargeBought);
    api.onPlayerLogin?.(fillOnLogin);
  },
};
