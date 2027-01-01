"use strict";

/**
 * Val: Zeal prayer scroll (custom item 50054), sold by the Endgame Armour Shop (48) for 200,000,000 coins.
 * Reading it unlocks Zeal through the same function as the Horn of Bran.
 * Switch "Val:zealScroll": unset means on live, off under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:zealScroll";
const SCROLL_ID = 50054;

let api = null;

function isEnabled() {
  let raw;
  try {
    const source = api?.getPluginConfig ? api : require("../../dist/plugins/PluginManager").PluginManager;
    raw = source.getPluginConfig(SWITCH, undefined);
  } catch {
    raw = undefined;
  }
  if (typeof raw === "boolean") return raw;
  return !(process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT));
}

function readScroll({ player, itemId, slot }) {
  if (!player || !isEnabled()) return false;
  if (itemId !== undefined && itemId !== SCROLL_ID) return false;
  const horn = require("../minigames/tfa/Rewards.FracturedArchive");
  const inventory = player.getInventory();
  const held = Number.isInteger(slot) ? inventory.getItems()[slot] : null;
  if (!held || held.getId() !== SCROLL_ID || held.getAmount() < 1) return true;

  if (player.getAttribute("prayer:zeal-unlocked") === true) {
    player.sendMessage("You already know the Zeal prayer.");
    return true;
  }

  const request = {
    player,
    message: "You read the scroll and unlock the Zeal prayer! It replaces Piety in your prayer book.",
    prepare: true,
    available: false,
    unlocked: false,
  };
  api.emitCustomEvent(horn.ZEAL_UNLOCK_EVENT, request);
  if (!request.available) {
    player.sendMessage("You can't read this scroll right now.");
    return true;
  }

  const before = inventory.getAmount(SCROLL_ID);
  inventory.deleteAtSlot(slot, 1);
  if (inventory.getAmount(SCROLL_ID) !== before - 1) return true;
  request.prepare = false;
  api.emitCustomEvent(horn.ZEAL_UNLOCK_EVENT, request);
  return true;
}

module.exports = {
  name: "ValZealScroll",
  description: "Val: Zeal prayer scroll (50054), sold in the Endgame Armour Shop, unlocks Zeal like the Horn of Bran.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Zeal prayer scroll in the Endgame Armour Shop",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Sells a tradeable Zeal prayer scroll for 200,000,000 coins in the Endgame Armour Shop. Reading it unlocks Zeal.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    api.onItemAction("Zeal prayer scroll", { Read: readScroll });
  },
  SWITCH,
  SCROLL_ID,
  isEnabled,
  readScroll,
};
