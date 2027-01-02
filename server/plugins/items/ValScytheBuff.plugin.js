"use strict";

/**
 * Val: +20% accuracy and damage for the charged Scythe of Vitur, Holy Scythe of Vitur and
 * Sanguine Scythe of Vitur, in PvM and PvP alike (the same scope as the toxic blowpipe's +3%).
 * The scythe derives its second and third hits from the boosted max hit, so every hit gets it once.
 * Switch "Val:scytheBuff": unset means on live, off under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:scytheBuff";
const CHARGED_SCYTHES = new Set([
  22325, // Scythe of Vitur
  25736, // Holy Scythe of Vitur
  25739, // Sanguine Scythe of Vitur
]);

let api = null;
let registered = false;

function isEnabled() {
  let raw;
  try {
    const source = api?.getPluginConfig ? api : require("../../dist/plugins/PluginManager").PluginManager;
    raw = source.getPluginConfig(SWITCH, undefined);
  } catch {
    raw = undefined;
  }
  if (typeof raw === "boolean") return raw;
  return !(process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT));
}

function boost(attacker, value) {
  if (!attacker?.isPlayer?.() || !(value > 0) || !isEnabled()) return value;
  const core = api.core;
  const weapon = attacker.getAsPlayer().getEquipment()?.get(core.Equipment.WEAPON_SLOT);
  if (!weapon || !CHARGED_SCYTHES.has(Number(weapon.getId()))) return value;
  return Math.floor((value * 120) / 100);
}

module.exports = {
  name: "ValScytheBuff",
  description: "Val: charged Scythe of Vitur variants get +20% accuracy and damage.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Scythe of Vitur +20% accuracy and damage",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Charged normal, Holy and Sanguine Scythes of Vitur get +20% accuracy and +20% damage on every hit. Uncharged scythes are unchanged.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    if (registered) return;
    registered = true;
    api.registerMeleeAttackAccuracyModifier(boost);
    api.registerMeleeHitModifier(boost);
  },
  SWITCH,
  isEnabled,
  _test: { boost, CHARGED_SCYTHES },
};
