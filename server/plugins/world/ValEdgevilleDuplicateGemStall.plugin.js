"use strict";

/**
 * Val (MAR-94): a second gem stall in Edgeville, right next to the existing one.
 *
 * The Edgeville gem stall (11731, type 10, face 1, 2x2) stands at (3099, 3486, 0) and covers
 * (3099..3100, 3486..3487). This spawns an identical gem stall at (3099, 3484, 0), directly south of it,
 * covering (3099..3100, 3484..3485): the same id, type and face, on open tiles that continue the stall column.
 * It is an ordinary gem stall, so the Thieving plugin's "Gem stall" Steal-from handler, coin payout,
 * level and 3-tick restock apply to it unchanged.
 *
 * Switch "Val:edgevilleDuplicateGemStall": unset in world.json; ON live outside node --test, OFF under
 * node --test so existing tests keep their map; an explicit world.json / world.local.json value wins.
 */
const SWITCH = "Val:edgevilleDuplicateGemStall";

const GEM_STALL_ID = 11731;
const ORIGINAL = { x: 3099, y: 3486, z: 0 };
const DUPLICATE = { x: 3099, y: 3484, z: 0, type: 10, face: 1 };

let api = null;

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

function stallsAt(MapObjects, Location, pos) {
  return (MapObjects.getObjectsAt(new Location(pos.x, pos.y, pos.z), null) || []).filter((o) => o.getId() === GEM_STALL_ID);
}

function layoutSwitchOn() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig("Val:edgevilleLayout", undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function spawnDuplicate(core) {
  if (!isEnabled() || !core) return false;
  // MAR-166: with Val:edgevilleLayout on, all six Edgeville stalls stand inside the south hall; the duplicate
  // gem stall goes to (3096, 3476, 0) facing West (face 3), beside the other gem stall at (3096, 3478, 0).
  if (layoutSwitchOn()) {
    const { GameObject, Location, ObjectManager, RegionManager, MapObjects } = core;
    const spot = { x: 3096, y: 3476, z: 0 };
    if (RegionManager?.loadMapFiles) RegionManager.loadMapFiles(spot.x, spot.y);
    if (MapObjects && stallsAt(MapObjects, Location, spot).length > 0) return true;
    ObjectManager.register(new GameObject(GEM_STALL_ID, new Location(spot.x, spot.y, spot.z), DUPLICATE.type, 3, null), true);
    return true;
  }
  const { GameObject, Location, ObjectManager, RegionManager, MapObjects } = core;
  if (RegionManager?.loadMapFiles) RegionManager.loadMapFiles(DUPLICATE.x, DUPLICATE.y);
  if (MapObjects && stallsAt(MapObjects, Location, DUPLICATE).length > 0) return true; // already there
  const stall = new GameObject(GEM_STALL_ID, new Location(DUPLICATE.x, DUPLICATE.y, DUPLICATE.z), DUPLICATE.type, DUPLICATE.face, null);
  ObjectManager.register(stall, true);
  return true;
}

function onStartup() {
  spawnDuplicate(api.core);
}

module.exports = {
  name: "ValEdgevilleDuplicateGemStall",
  description: "Spawns a second Edgeville gem stall (11731) at (3099, 3484, 0), directly south of the existing gem stall.",
  members: true,
  register(pluginApi) {
    api = pluginApi;
    api.onServerStartup(onStartup);
  },
  _test: { SWITCH, isEnabled, spawnDuplicate, GEM_STALL_ID, ORIGINAL, DUPLICATE },
};
