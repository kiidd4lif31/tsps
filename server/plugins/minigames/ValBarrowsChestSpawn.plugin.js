/**
 * Val: climbing down into the Barrows tunnels lands the player in the chest reward room, right
 * south of the chest (3551, 9694, 0; the chest is at 3551, 9695), instead of a corner ladder room.
 * The tunnel brother, if not killed yet, rises there with them on the chest's own brother tile
 * (3550, 9694), or the nearest free tile beside the player if that one is taken.
 *
 * Barrows.plugin.js asks `barrows:tunnel-entry` where the climb down lands; unanswered (switch off)
 * it keeps the corner spawn. The brother is raised by Barrows itself, so it is the session's brother:
 * opening the chest does not raise a second one, and killing him counts as ever.
 *
 * Switch "Val:barrowsDirectChest": unset in world.json; ON live outside node --test, OFF under node --test.
 */
const Barrows = require("./Barrows.plugin");
const { Location } = require("../../src/main/typescript/elvarg/game/model/Location");

const SWITCH = "Val:barrowsDirectChest";
/** One tile south of the chest (3551, 9695, 0), walkable. */
const CHEST_ROOM_SPAWN = new Location(3551, 9694, 0);
/** Where Barrows raises the tunnel brother when the chest is opened. */
const BROTHER_TILE = new Location(3550, 9694, 0);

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

function free(location, player) {
  const rm = pluginManager()?.getCoreApi?.()?.RegionManager;
  if (!rm?.blocked) return true;
  return !rm.blocked(location, player?.getPrivateArea?.() ?? null);
}

/** The chest's brother tile, else the nearest free tile around the player (never the player's own). */
function brotherTile(player) {
  if (free(BROTHER_TILE, player)) return BROTHER_TILE.clone();
  const here = player.getLocation();
  for (let radius = 1; radius <= 3; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const tile = new Location(here.getX() + dx, here.getY() + dy, here.getZ());
        if (free(tile, player) && Barrows._test.roomAt(tile) === 4) return tile;
      }
    }
  }
  return BROTHER_TILE.clone();
}

function onTunnelEntry(entry) {
  const player = entry?.player;
  if (!player?.isPlayer?.() || !isEnabled()) return;
  entry.location = CHEST_ROOM_SPAWN.clone();
  const run = entry.run;
  if (run && !run.killed.includes(run.tunnel)) entry.spawnTunnelBrother = brotherTile({ getLocation: () => CHEST_ROOM_SPAWN, getPrivateArea: () => player.getPrivateArea?.() ?? null });
}

module.exports = {
  name: "ValBarrowsChestSpawn",
  description: "Val: climbing down into the Barrows tunnels lands in the chest reward room, with the tunnel brother rising there.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Barrows: climb down straight into the chest room",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Climbing down the hidden tunnel puts the player by the rewards chest, and the tunnel brother rises in the chest room.",
    },
  },
  register(api) {
    api.onCustomEvent("barrows:tunnel-entry", onTunnelEntry);
  },
  SWITCH,
  _test: { isEnabled, onTunnelEntry, brotherTile, CHEST_ROOM_SPAWN, BROTHER_TILE },
};
