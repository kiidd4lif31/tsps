"use strict";

/**
 * Val: never-degrade Barrows, Perilous Moons, crystal gear, and charged endgame gear.
 *
 * Switch "Val:neverDegradeGear": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in config wins.
 *
 * When enabled:
 *   - Barrows armour and weapons never lose durability in combat, on a PvP death or when dropped
 *     (BarrowsEquipment.plugin.js, the Val no-degrade behaviour of 8a46edd205, now behind this switch).
 *   - Crystal armour (every colour), the Bow of Faerdhinen (every recolour) and the crystal halberd never
 *     lose charges or go inactive (PermanentCrystalGear.js, the Val permanent crystal gear of 66674a2af5).
 *   - The Blade of Saeldor, crystal bow, Scythe of vitur (all variants), Tumeken's shadow,
 *     Sanguinesti staff (and Holy variant), Venator bow (and Echo variant), Revenant weapons
 *     (Webweaver bow, Ursine chainmace, Accursed sceptre, Craw's bow, Viggora's chainmace,
 *     Thammaron's sceptre), Amulet of blood fury, and Dizana's quiver never spend charges in combat:
 *     all ask "combat:consume-charge" before spending one, and this plugin answers skip for them.
 * When disabled every one of them degrades / uses charges as in OSRS.
 *
 * Perilous Moons armour and weapons have no degradation in this build (no durability or charge code), so
 * they never degrade either way. The crystal shield has no charge code in this build either.
 * Only the charge spent on a swing/shot/hit is skipped: Check, shards, revert, uncharge and corruption are untouched.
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

/** Spared charged weapon/equipment IDs: Blade of Saeldor, crystal bow stages, and charged endgame gear. */
function buildSparedIds() {
  const ids = new Set();
  try {
    const { ItemIdentifiers: I } = require("../../dist/util/ItemIdentifiers");
    const keys = [
      "BLADE_OF_SAELDOR",
      // Scythe of vitur (all charged variants)
      "SCYTHE_OF_VITUR",
      "HOLY_SCYTHE_OF_VITUR",
      "SANGUINE_SCYTHE_OF_VITUR",
      "CORRUPTED_SCYTHE_OF_VITUR",
      // Tumeken's shadow
      "TUMEKENS_SHADOW",
      "CORRUPTED_TUMEKENS_SHADOW",
      // Sanguinesti staff (and Holy variant)
      "SANGUINESTI_STAFF",
      "HOLY_SANGUINESTI_STAFF",
      // Venator bow (and Echo variant)
      "VENATOR_BOW",
      "ECHO_VENATOR_BOW",
      // Revenant weapons (upgraded and base, including autocasting sceptre variants)
      "WEBWEAVER_BOW",
      "URSINE_CHAINMACE",
      "ACCURSED_SCEPTRE",
      "ACCURSED_SCEPTRE_A_",
      "CRAWS_BOW",
      "VIGGORAS_CHAINMACE",
      "THAMMARONS_SCEPTRE",
      "THAMMARONS_SCEPTRE_A_",
      // Amulet of blood fury
      "AMULET_OF_BLOOD_FURY",
      // Dizana's quiver (charged & locked charged; blessed/max cape variants are already infinite)
      "DIZANAS_QUIVER",
      "DIZANAS_QUIVER_L_",
    ];
    for (const key of keys) {
      if (Number.isInteger(I[key])) ids.add(I[key]);
    }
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

/** "combat:consume-charge": spared gear keeps its charges while enabled. */
function keepCharge(event) {
  if (!event || event.skip) return;
  if (!sparesCharge(event.itemId)) return;
  if (!isEnabled()) return;
  event.skip = true;
}

module.exports = {
  name: "ValNeverDegradeGear",
  description: "Barrows, Perilous Moons, crystal gear, and charged endgame gear (Scythe, Shadow, Sanguinesti, Venator, Revenant weapons, Blood fury, Dizana's quiver) never degrade or lose charges.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Never-degrade Barrows, Moons, crystal and charged endgame gear",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Barrows gear never degrades, crystal gear never loses charges, and charged endgame gear (Scythe of vitur, Tumeken's shadow, Sanguinesti staff, Venator bow, Revenant weapons, Amulet of blood fury, and Dizana's quiver) never spends charges in combat.",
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
