/**
 * Val: purchases from the Edgeville skilling supply shops come noted.
 * - Edgeville Skilling Supplies Shop (44, Farmer Bea at home)
 * - Edgeville Food, Potions & Supplies Shop (43, Fishmonger)
 * Every non-stackable item with a valid noted form is handed over as its note, even when only one is
 * bought, so a bulk buy (Buy 10 / 50 / X) needs one free slot, or none when the note is already held.
 * Stackable items (seeds, feathers, bait, thread...) and items without a noted form come as they are.
 * Prices and stock still use the shop's own item id; only the delivered id changes ("shop:delivery").
 *
 * Switch "Val:skillingShopsNoted" (unset in world.json): on for the live server, off under node --test so
 * the base shop tests keep their unnoted behaviour; an explicit world.json / world.local.json value wins.
 */
const SWITCH = "Val:skillingShopsNoted";
const SKILLING_SUPPLY_SHOPS = new Set([43, 44]);

let core = null;

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
    } catch {
      return null;
    }
  }
}

function isEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

/** The note id for an unstackable item with a valid, stackable noted form, or -1. */
function noteFor(itemId) {
  const ItemDefinition = core?.ItemDefinition;
  if (!ItemDefinition) return -1;
  const definition = ItemDefinition.forId(itemId);
  if (!definition || definition.isStackable() || definition.isNoted()) return -1;
  const noteId = definition.getNoteId();
  if (!Number.isInteger(noteId) || noteId <= 0 || noteId === itemId) return -1;
  const note = ItemDefinition.forId(noteId);
  return note && note.isNoted() && note.isStackable() && note.unNote() === itemId ? noteId : -1;
}

/** `shop:delivery`: hand skilling supply shop purchases over as notes. */
function deliverNoted(request) {
  if (!request || !SKILLING_SUPPLY_SHOPS.has(Number(request.shopId))) return;
  if (request.deliverId !== request.itemId) return; // content already changed the delivery
  if (!isEnabled()) return;
  const noteId = noteFor(Number(request.itemId));
  if (noteId > 0) request.deliverId = noteId;
}

module.exports = {
  name: "ValSkillingShopsNoted",
  description: "Edgeville skilling supply shops (43 Fishmonger, 44 Farmer Bea) hand purchases over as notes (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Deliver Edgeville skilling supply shop purchases noted",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Items bought from the Fishmonger's Food, Potions & Supplies Shop (43) and Farmer Bea's Skilling Supplies Shop (44) come noted when they have a noted form.",
    },
  },
  register(api) {
    core = api.core;
    api.onCustomEvent("shop:delivery", deliverNoted);
  },
};

module.exports._test = { deliverNoted, isEnabled, noteFor, SKILLING_SUPPLY_SHOPS, SWITCH };
