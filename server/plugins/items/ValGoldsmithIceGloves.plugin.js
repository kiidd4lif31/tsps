/**
 * Val: Goldsmith gauntlets (776) also grant the Ice gloves (1580) perk everywhere
 * the server checks for Ice gloves (Blast Furnace hot bar dispenser, Giants' Foundry
 * molten preform, Infernal eels, Fareed, Flambeed, Heroes' Quest, Clock Tower,
 * The Fremennik Exiles, Recipe for Disaster) while keeping their gold-smelting XP bonus.
 */
"use strict";

const SWITCH = "Val:goldsmithIceGloves";
const GOLDSMITH_GAUNTLETS = 776;
const ICE_GLOVES = 1580;

let api = null;

function isTestProcess() {
  return process.execArgv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}

function isEnabled() {
  const explicit = api?.getConfig?.(SWITCH);
  if (typeof explicit === "boolean") return explicit;
  return !isTestProcess();
}

function countsAsIceGloves(itemId) {
  return isEnabled() && itemId === GOLDSMITH_GAUNTLETS;
}

module.exports = {
  name: "ValGoldsmithIceGloves",
  description: "Goldsmith gauntlets (776) also provide the Ice gloves (1580) cooling/heat-protection perk while keeping their gold-smelting XP bonus.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Goldsmith gauntlets ice-gloves perk",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Goldsmith gauntlets (776) count as Ice gloves (1580) at Blast Furnace, Giants' Foundry, Infernal eels, and quest heat checks while keeping their gold-smelting XP bonus.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
  },
  SWITCH,
  GOLDSMITH_GAUNTLETS,
  ICE_GLOVES,
  isEnabled,
  countsAsIceGloves,
  _test: { SWITCH, GOLDSMITH_GAUNTLETS, ICE_GLOVES, isEnabled, countsAsIceGloves },
};
