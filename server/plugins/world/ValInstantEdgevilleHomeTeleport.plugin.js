"use strict";

/**
 * Val: the Lumbridge Home Teleport (standard spellbook) is instant and lands at Edgeville home.
 *
 * Switch "Val:instantEdgevilleHomeTeleport": unset in world.json; ON live outside node --test, OFF under node --test.
 * When enabled, clicking Lumbridge Home Teleport (option 1) is taken over before HomeTeleports' long cast:
 * no channeling animation, no 30-minute cooldown, and the player is teleported at once to the world spawn
 * (world.json spawn, 3089, 3502, 0: ::home / respawn). The usual teleport rules still apply (busy, combat,
 * Wilderness level, teleblock, blocked destinations). The animation picker (option 10) and the other
 * spellbooks' home teleports are untouched. When disabled, HomeTeleports behaves exactly as before.
 */

const SWITCH = "Val:instantEdgevilleHomeTeleport";
const SPELL = "lumbridge home teleport";
const EDGEVILLE_HOME = { x: 3089, y: 3502, z: 0 };

let api = null;
let core = null;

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

function spellName(event) {
  const itemId = event.itemId ?? -1;
  const packed = Number.isInteger(event.groupId) && Number.isInteger(event.childId)
    ? (event.groupId << 16) | (event.childId & 0xffff)
    : -1;
  const defs = core?.CacheDefinitions;
  return (defs?.getSpellName?.(event.buttonId, itemId) ?? defs?.getSpellName?.(packed, itemId) ?? "").toLowerCase();
}

function homeTile() {
  const spawn = core?.WorldDefinition?.getSpawn?.() ?? core?.World?.spawn;
  if (spawn && Number.isInteger(spawn.x ?? spawn.getX?.())) {
    return new core.Location(spawn.x ?? spawn.getX(), spawn.y ?? spawn.getY(), spawn.z ?? spawn.getZ?.() ?? 0);
  }
  return new core.Location(EDGEVILLE_HOME.x, EDGEVILLE_HOME.y, EDGEVILLE_HOME.z);
}

function onInterfaceAction(event) {
  if (!event || event.handled || !isEnabled()) return;
  if (spellName(event) !== SPELL) return;
  const op = event.opId ?? event.action ?? 1;
  if (op !== 1) return;
  event.handled = true;
  const { player } = event;
  if (core.CombatFactory?.inCombat?.(player)) {
    player.sendMessage("You can't use this spell during combat.");
    return;
  }
  const destination = homeTile();
  if (!core.TeleportHandler.checkReqs(player, destination)) return;
  // Instant: no cast animation and no teleport delay; the player is moved straight to Edgeville home.
  const from = player.getLocation()?.clone?.() ?? null;
  const fromInstance = player.getPrivateArea?.() != null;
  core.TeleportHandler.onTeleporting?.(player);
  player.getMovementQueue?.()?.reset?.();
  if (player.getPrivateArea?.()) player.setPrivateArea?.(null);
  player.moveTo(destination.clone());
  core.PluginManager?.emitCustomEvent?.("teleport:landed", { player, from, fromInstance, to: destination.clone() });
  player.sendMessage("You have been teleported to Edgeville.");
}

/** Runs before HomeTeleports' own interface hook, which would otherwise handle the click first. */
function installFirst() {
  const pm = pluginManager();
  const hooks = pm?.interfaceActionClickHooks;
  if (!Array.isArray(hooks)) return false;
  const index = hooks.findIndex((hook) => hook.pluginName === "ValInstantEdgevilleHomeTeleport");
  if (index < 0) return false;
  if (index > 0) {
    const [hook] = hooks.splice(index, 1);
    hooks.unshift(hook);
  }
  return true;
}

module.exports = {
  name: "ValInstantEdgevilleHomeTeleport",
  description: "The Lumbridge Home Teleport is instant (no cast, no cooldown) and teleports to Edgeville home (3089, 3502).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Instant Edgeville Lumbridge Home Teleport",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Lumbridge Home Teleport teleports instantly to Edgeville home (3089, 3502) with no cast animation and no cooldown.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.onInterfaceActionClick(onInterfaceAction);
    installFirst();
    api.onServerStartup?.(() => { core = api.core; installFirst(); });
  },
  _test: { SWITCH, SPELL, EDGEVILLE_HOME, isEnabled, onInterfaceAction, installFirst, spellName, homeTile },
};
