"use strict";

/**
 * Val: never-degrade Barrows, Perilous Moons and crystal gear.
 *
 * Switch "Val:neverDegradeGear": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in config wins.
 *
 * When enabled:
 *   - Barrows armour and weapons never lose durability in combat, on a PvP death or when dropped
 *     (BarrowsEquipment.plugin.js, the Val no-degrade behaviour of 8a46edd205, now behind this switch).
 *   - Crystal armour (every colour), the Bow of Faerdhinen (every recolour) and the crystal halberd never
 *     lose charges or go inactive (PermanentCrystalGear.js, the Val permanent crystal gear of 66674a2af5).
 *   - The Blade of Saeldor never spends a charge on a swing, and the crystal bow never spends a shot of its
 *     stage: both ask "combat:consume-charge" before spending one, and this plugin answers skip for them.
 * When disabled every one of them degrades / uses charges as in OSRS.
 *
 * Perilous Moons armour and weapons have no degradation in this build (no durability or charge code), so
 * they never degrade either way. The crystal shield has no charge code in this build either.
 * Only the charge spent on a swing/shot is skipped: Check, shards, revert, uncharge and corruption are untouched.
 */

const SWITCH = "Val:neverDegradeGear";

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

let sparedIds = null;

/** Blade of Saeldor (charged) and every crystal bow stage (not the empty/new bows). */
function buildSparedIds() {
  const ids = new Set();
  try {
    const { ItemIdentifiers: I } = require("../../dist/util/ItemIdentifiers");
    if (Number.isInteger(I.BLADE_OF_SAELDOR)) ids.add(I.BLADE_OF_SAELDOR);
  } catch { /* ignore */ }
  try {
    const cb = require("../../dist/game/content/combat/ranged/CrystalBow");
    for (const id of cb.CRYSTAL_BOW_ALL_WEAPON_IDS ?? []) if (cb.isChargedCrystalBow(id)) ids.add(id);
  } catch { /* ignore */ }
  sparedIds = ids;
  return ids;
}

function sparesCharge(itemId) {
  const ids = sparedIds ?? buildSparedIds();
  return ids.has(Number(itemId));
}

/** "combat:consume-charge": the Blade of Saeldor and the crystal bow keep their charges while enabled. */
function keepCharge(event) {
  if (!event || event.skip) return;
  if (!sparesCharge(event.itemId)) return;
  if (!isEnabled()) return;
  event.skip = true;
}

module.exports = {
  name: "ValNeverDegradeGear",
  description: "Barrows, Perilous Moons and crystal gear (crystal armour, Bow of Faerdhinen, Blade of Saeldor, crystal bow, crystal halberd) never degrade or lose charges.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Never-degrade Barrows, Moons and crystal gear",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Barrows gear never degrades, and crystal armour, the Bow of Faerdhinen, the Blade of Saeldor, the crystal bow and the crystal halberd never lose charges in combat.",
    },
  },
  register(api) {
    buildSparedIds();
    api.onCustomEvent("combat:consume-charge", keepCharge);
  },
  SWITCH,
  isEnabled,
  sparesCharge,
  _test: { keepCharge, buildSparedIds },
};
