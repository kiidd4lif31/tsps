"use strict";

/**
 * Val: dwarf multicannon QoL.
 * - The cannon holds up to 75 cannonballs (setup auto-load, "Fire", "Load X" and the Load-x prompt all go
 *   through Common.capacity), instead of 30 (35 / 45 / 60 with Combat Achievement tiers).
 * - While the owner's cannon is firing, every shot is followed by a silent top-up from the owner's inventory
 *   (granite first, steel only when no granite is loaded, as a manual load), so it refills up to 75 and never
 *   runs dry while the owner carries cannonballs. Nothing is loaded from a logged-out owner, a broken or
 *   removed cannon, and no chat message is sent for the automatic top-up; when the cannon really runs out the
 *   usual "Your cannon is out of ammo." still shows.
 * Both are hooked through Common.capacity / Common.afterShot (Firing calls Common.afterShot after each shot).
 *
 * Switch "Val:cannonQol": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json value wins.
 */

const Cannon = require("./dwarfcannon/Common.DwarfCannon");

const SWITCH = "Val:cannonQol";
/**
 * Val: the dwarf multicannon never breaks or decays (Dec 30). Separate switch "Val:cannonNeverDecays": unset in
 * world.json; ON live outside node --test, OFF under node --test; an explicit boolean wins.
 */
const NEVER_DECAYS_SWITCH = "Val:cannonNeverDecays";
const CAPACITY = 75;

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

function neverDecays() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(NEVER_DECAYS_SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

const baseCapacity = Cannon.capacity.valCannonQol ? Cannon.capacity.base : Cannon.capacity;

function capacity(player) {
  const base = baseCapacity(player);
  return isEnabled() ? Math.max(base, CAPACITY) : base;
}
capacity.valCannonQol = true;
capacity.base = baseCapacity;

/** Silent top-up of the firing cannon from its owner's inventory, up to its capacity. Returns balls loaded. */
function afterShot(cannon) {
  if (!isEnabled()) return 0;
  if (!cannon || cannon.gone || cannon.broken || !cannon.firing) return 0;
  const player = cannon.player;
  if (!player || player.isRegistered?.() === false) return 0;
  if (Cannon.cannonOf(player) !== cannon || cannon.owner !== player.getUsername()) return 0;
  const Items = Cannon.core.ItemIdentifiers;
  const inventory = player.getInventory();
  const room = () => Cannon.capacity(player) - Cannon.balls(cannon);
  let loaded = 0;
  const granite = Math.min(room(), inventory.getAmount(Items.GRANITE_CANNONBALL));
  if (granite > 0) {
    inventory.delete(Items.GRANITE_CANNONBALL, granite);
    cannon.granite += granite;
    loaded += granite;
  }
  const steel = cannon.granite > 0 ? 0 : Math.min(room(), inventory.getAmount(Items.STEEL_CANNONBALL));
  if (steel > 0) {
    inventory.delete(Items.STEEL_CANNONBALL, steel);
    cannon.steel += steel;
    loaded += steel;
  }
  if (loaded > 0) {
    Cannon.save(cannon);
    Cannon.sendVars(cannon);
  }
  return loaded;
}

function install() {
  Cannon.capacity = capacity;
  Cannon.afterShot = afterShot;
}

module.exports = {
  name: "ValCannonQol",
  description: "Dwarf multicannon holds up to 75 cannonballs and refills itself from the owner's inventory while firing (Val).",
  config: {
    [NEVER_DECAYS_SWITCH]: {
      type: "boolean",
      label: "Dwarf multicannon never breaks or decays",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "A placed dwarf multicannon never breaks after 25 minutes and never decays away after 35; one already broken is restored to working order.",
    },
    [SWITCH]: {
      type: "boolean",
      label: "Cannon QoL: 75 cannonball capacity and auto-refill from inventory",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "The dwarf multicannon holds up to 75 cannonballs, and while it fires it tops itself up from the owner's inventory (silently) so it keeps firing while they carry cannonballs.",
    },
  },
  register() {
    install();
  },
};

module.exports.neverDecays = neverDecays;
module.exports.NEVER_DECAYS_SWITCH = NEVER_DECAYS_SWITCH;
module.exports._test = { neverDecays, isEnabled, capacity, baseCapacity, afterShot, install, SWITCH, CAPACITY };
