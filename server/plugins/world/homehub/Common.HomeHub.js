/**
 * Shared by the home hub's units: the api and whether an NPC stands at home.
 */
const RADIUS_CONFIG = "HomeHub:radius";
const DEFAULT_RADIUS = 20;

let api = null;

function init(pluginApi) {
  api = pluginApi;
}

function radius() {
  const value = Number(api?.getPluginConfig(RADIUS_CONFIG, DEFAULT_RADIUS));
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_RADIUS;
}

/** Whether a location is within the home radius of the world's spawn, on its plane. */
function atHome(location) {
  const spawn = api?.core?.WorldDefinition?.WORLD_SPAWN;
  if (!spawn || !location) return false;
  return location.getZ() === spawn.getZ() &&
    Math.max(Math.abs(location.getX() - spawn.getX()), Math.abs(location.getY() - spawn.getY())) <= radius();
}

/** Whether the NPC of an interaction event is the home's own copy. */
function npcAtHome(event) {
  return atHome(event?.npc?.getLocation?.());
}

module.exports = { init, atHome, npcAtHome, get api() { return api; } };
