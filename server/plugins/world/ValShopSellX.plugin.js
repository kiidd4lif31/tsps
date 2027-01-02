"use strict";

/**
 * Val: "Sell X" on the shop's inventory side asks how many of an item to sell.
 * Switch "Val:shopSellX": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:shopSellX";
let api = null;

function isEnabled() {
  let raw;
  if (api?.getPluginConfig) {
    raw = api.getPluginConfig(SWITCH, undefined);
  } else {
    try {
      raw = require("../../dist/plugins/PluginManager").PluginManager.getPluginConfig(SWITCH, undefined);
    } catch {
      raw = undefined;
    }
  }
  if (typeof raw === "boolean") return raw;
  return !(process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT));
}

function onSellX(request) {
  if (request) request.enabled = isEnabled();
}

function register(pluginApi) {
  api = pluginApi;
  api.onCustomEvent("val:shop-sell-x", onSellX);
}

module.exports = {
  name: "ValShopSellX",
  description: "Val: adds Sell X to shops, letting players choose how many of an item to sell.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Shop Sell X",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds a Sell X right-click option to inventory items while a shop is open. The player enters how many to sell.",
    },
  },
  register,
  SWITCH,
  isEnabled,
};
