"use strict";

/**
 * Val: any Dark totem piece drop is the full Dark totem.
 *
 * The Catacombs of Kourend / Giants' Den totem pieces (Catacombs monsters 1 in (500 - hitpoints), superior
 * Slayer monsters always) and Skotizo's totem table piece are all added to a kill's loot by the Skotizo
 * plugin's "npc-drops:add" (plugins/bosses/skotizo/Totems.Skotizo.js); Skotizo's flat piece tertiaries are
 * stripped from his table by NpcDrops. While this switch is on, every Dark totem base (19679), Dark totem
 * middle (19681) and Dark totem top (19683) in a kill's rolled loot becomes a full Dark totem (19685),
 * keeping its amount and everything else on the drop (noted flag, ground options), so the loot lands on
 * the same tile for the same owner.
 *
 * Hooks, editing the drop list in place:
 * - "npc-drops:roll": before the collection log reads the loot (it reads it in a microtask once the roll's
 *   handlers finish), so the full Dark totem is what is logged.
 * - "npc-drops:generated": a last pass before the Auto-Looter and NpcDrops.placeDrops see the loot.
 * - "npc-drops:roll-shared": shared-table rolls (answered by NpcDrops), for completeness.
 * Existing pieces in the pack or bank are not touched: combining the three pieces still makes a Dark totem.
 *
 * Switch "Val:fullDarkTotemDrops": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json value wins.
 */

const SWITCH = "Val:fullDarkTotemDrops";
const DARK_TOTEM_BASE = 19679;
const DARK_TOTEM_MIDDLE = 19681;
const DARK_TOTEM_TOP = 19683;
const DARK_TOTEM = 19685;
const PIECES = new Set([DARK_TOTEM_BASE, DARK_TOTEM_MIDDLE, DARK_TOTEM_TOP]);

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

/** Turns every Dark totem piece in `drops` into a full Dark totem. Returns how many drops changed. */
function replacePieces(drops) {
  if (!isEnabled() || !Array.isArray(drops)) return 0;
  let changed = 0;
  for (const drop of drops) {
    if (drop && PIECES.has(drop.itemId)) {
      drop.itemId = DARK_TOTEM;
      changed++;
    }
  }
  return changed;
}

function onDrops(event) {
  if (event) replacePieces(event.drops);
}

module.exports = {
  name: "ValFullDarkTotemDrops",
  description: "Any Dark totem piece an NPC drops (Catacombs monsters, superior Slayer monsters, Skotizo) is a full Dark totem instead (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Dark totem piece drops are full Dark totems",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Replaces every dropped Dark totem base, middle or top with a full Dark totem. Pieces already owned still combine as usual.",
    },
  },
  _test: { isEnabled, replacePieces, SWITCH, PIECES, DARK_TOTEM },
  register(pluginApi) {
    pluginApi.onCustomEvent("npc-drops:roll", onDrops);
    pluginApi.onCustomEvent("npc-drops:generated", onDrops);
    pluginApi.onCustomEvent("npc-drops:roll-shared", onDrops);
  },
};
