"use strict";

/**
 * Val: the Wilderness starts at level 7 at the ditch. Every existing Wilderness level, including
 * underground and boss caves, moves up by 6. Tiles without a Wilderness level stay at 0.
 * Switch "Val:wildernessStartsAt7": on for the live server, off under node --test.
 */
const SWITCH = "Val:wildernessStartsAt7";
const OFFSET = 6;
// Unnamed varp with no varbits in this cache; shared with the browser and RuneLite gateway patches.
const VARP = 6249;
let api = null;

function isEnabled() {
  try {
    const configured = api
      ? api.getPluginConfig(SWITCH, undefined)
      : require("../../dist/plugins/PluginManager").PluginManager.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  } catch {
    // Use the default.
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function sync(player) {
  if (!player || player.isPlayerBot?.() === true) return;
  player.getPacketSender?.()?.sendConfig?.(VARP, isEnabled() ? 1 : 0);
}

module.exports = {
  name: "ValWildernessStart",
  description: "Starts the Wilderness at level 7 and raises every Wilderness level by 6.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Wilderness starts at level 7",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds 6 to every Wilderness level, so the Wilderness starts at level 7 just north of the ditch. Teleport limits stay at levels 20 and 30 and are reached 48 tiles sooner.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    const enabled = isEnabled();
    const Wilderness = pluginApi.core.Wilderness;
    Wilderness.setLevelOffset(enabled ? OFFSET : 0);

    pluginApi.onPlayerLogin(({ player }) => {
      sync(player);
      if (player && player.isPlayerBot?.() !== true) {
        pluginApi.getTaskManager().submit(new pluginApi.core.CountdownTask(player, 3, () => sync(player)));
      }
    });
  },
  _test: { SWITCH, OFFSET, VARP, isEnabled, sync },
};
