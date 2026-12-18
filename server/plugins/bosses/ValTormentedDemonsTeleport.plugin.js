"use strict";

/**
 * Val: the ::teleports "Tormented Demons" destination (also reached from the Edgeville Spiritual
 * Fairy Tree, which opens ::teleports) lands inside the Ancient Guthixian Temple, on the tile the
 * temple door puts players after While Guthix Sleeps (4061, 4466, 0), instead of the Guthixian
 * temple teleport scroll's spot at the bottom of the Chasm of Tears (4063, 4557, 0). The chasm
 * floor is walled off from the temple (the way in is climbing the walls and crawling through the
 * Opening, which only works inside the quest's chasm area), so from 4063, 4557 nobody could walk
 * to a Tormented Demon.
 *
 * TeleportInterface.plugin.js asks "val:tormented-demons-teleport" where that destination lands;
 * unanswered (switch off) it keeps the tile in data/teleports.json.
 *
 * Switch "Val:tormentedDemonsTeleport": unset in world.json; ON live outside node --test, OFF under node --test.
 */
const SWITCH = "Val:tormentedDemonsTeleport";
/** Where the temple door (Opening) puts the player after While Guthix Sleeps; walkable. */
const TEMPLE_LANDING = Object.freeze([4061, 4466, 0]);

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

function onDestination(request) {
  if (!request || !isEnabled()) return;
  request.tile = [...TEMPLE_LANDING];
}

module.exports = {
  name: "ValTormentedDemonsTeleport",
  description: "Val: the ::teleports Tormented Demons destination lands inside the Ancient Guthixian Temple by the temple door.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Tormented Demons teleport lands inside the temple",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "The ::teleports Tormented Demons destination lands at (4061, 4466, 0) inside the Ancient Guthixian Temple, where the Tormented Demons are, instead of the bottom of the Chasm of Tears.",
    },
  },
  register(api) {
    api.onCustomEvent("val:tormented-demons-teleport", onDestination);
  },
  SWITCH,
  _test: { isEnabled, onDestination, TEMPLE_LANDING },
};
