"use strict";

/**
 * Val: rooftop Agility lap gold.
 *
 * Switch "Val:rooftopLapGold": unset in world.json; ON live outside node --test, OFF under node --test.
 * When enabled, finishing a rooftop Agility lap ("agility:lap" { player, course, count }) pays coins by course:
 *   Draynor 50,000 | Al Kharid 75,000 | Varrock 100,000 | Canifis 135,000 | Falador 175,000 |
 *   Seers' Village 225,000 | Pollnivneach 285,000 | Prifddinas 320,000 | Rellekka 360,000 | Ardougne 450,000.
 * Coins go to the inventory, or to the bank when the inventory cannot take them. Other (non-rooftop) courses pay nothing.
 */

const SWITCH = "Val:rooftopLapGold";
const COINS = 995;
const MAX_STACK = 2_147_483_647;

const LAP_GOLD = new Map([
  ["draynor", { name: "Draynor Village Rooftop", level: 10, gold: 50_000 }],
  ["alkharid", { name: "Al Kharid Rooftop", level: 20, gold: 75_000 }],
  ["varrock", { name: "Varrock Rooftop", level: 30, gold: 100_000 }],
  ["canifis", { name: "Canifis Rooftop", level: 40, gold: 135_000 }],
  ["falador", { name: "Falador Rooftop", level: 50, gold: 175_000 }],
  ["seers", { name: "Seers' Village Rooftop", level: 60, gold: 225_000 }],
  ["pollnivneach", { name: "Pollnivneach Rooftop", level: 70, gold: 285_000 }],
  ["prifddinas", { name: "Prifddinas Rooftop", level: 75, gold: 320_000 }],
  ["rellekka", { name: "Rellekka Rooftop", level: 80, gold: 360_000 }],
  ["ardougne", { name: "Ardougne Rooftop", level: 90, gold: 450_000 }],
]);

let api = null;
let core = null;

function pluginManager() {
  try {
    return require("../../../dist/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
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

const fmt = (n) => Number(n).toLocaleString("en-US");

/** Pays coins to the inventory, else the bank. Returns "inventory", "bank" or null. */
function pay(player, amount) {
  const inventory = player.getInventory();
  const Item = core.Item;
  if (inventory.getAmount(COINS) + amount <= MAX_STACK
      && (inventory.getAddableAmount?.(new Item(COINS, amount)) ?? amount) >= amount) {
    inventory.add(new Item(COINS, amount), true);
    return "inventory";
  }
  const bank = player.getBank?.(0);
  if (bank && typeof bank.add === "function") {
    try {
      bank.add(new Item(COINS, amount));
      return "bank";
    } catch { /* fall through */ }
  }
  if (inventory.getAmount(COINS) + amount <= MAX_STACK) {
    inventory.add(new Item(COINS, amount), true);
    return "inventory";
  }
  return null;
}

function onLap(event) {
  if (!event?.player || !isEnabled()) return null;
  const entry = LAP_GOLD.get(String(event.course ?? ""));
  if (!entry) return null;
  const laps = Math.max(1, Number(event.count) || 1);
  const amount = entry.gold * laps;
  const where = pay(event.player, amount);
  if (!where) {
    event.player.sendMessage("You could not be paid " + fmt(amount) + " coins for your " + entry.name + " lap.");
    return null;
  }
  event.player.sendMessage("<col=006600>[Rooftop Agility]</col> You receive <col=ff981f>" + fmt(amount) + " coins</col> for completing a lap of the "
    + entry.name + " course" + (where === "bank" ? " (sent to your bank)" : "") + ".");
  return { course: event.course, amount, where };
}

module.exports = {
  name: "ValRooftopLapGold",
  description: "Finishing a rooftop Agility lap pays coins, from 50,000 (Draynor) up to 450,000 (Ardougne).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Rooftop Agility lap gold",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Pays coins for each rooftop Agility lap: Draynor 50k, Al Kharid 75k, Varrock 100k, Canifis 135k, Falador 175k, Seers' Village 225k, Pollnivneach 285k, Prifddinas 320k, Rellekka 360k, Ardougne 450k.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.onCustomEvent("agility:lap", onLap);
  },
  _test: { SWITCH, LAP_GOLD, isEnabled, onLap, pay },
};
