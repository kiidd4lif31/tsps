"use strict";

/**
 * Val: Vesta's longsword (empowered), custom item 50062 based on Vesta's longsword (22613).
 * Every positive equipment bonus is multiplied by EMPOWERED_VESTA_MULTIPLIER (3x: 354 strength,
 * 363 slash, 318 stab). Same 5-tick speed, requirements and attack styles as the normal sword,
 * and the same Feint special (custom-items.json specialAttack.from 22613). It never degrades.
 * Its only source is a 1% roll after the Araxxor wave (hard mode wave 6) in Hard Mode Boss Rush
 * (ValBossRush.plugin.js). Normal Vesta's longswords are unchanged.
 *
 * Switch "Val:empoweredVesta": unset means ON live and OFF under node --test; an explicit boolean wins.
 * While off, the sword keeps the normal Vesta's longsword bonuses and no drops are rolled.
 */

const SWITCH = "Val:empoweredVesta";
const EMPOWERED_VESTA_ID = 50062;
const BASE_VESTA_ID = 22613;
/** Val's final choice: 3x stats. Change only this to retune the sword. */
const EMPOWERED_VESTA_MULTIPLIER = 3;
/** Normal Vesta's longsword bonuses (item-gameplay.json 22613). */
const BASE_BONUSES = Object.freeze([106, 121, -2, 0, 0, 1, 4, 3, 0, 0, 118, 0, 0, 0]);
const EMPOWERED_BONUSES = Object.freeze(BASE_BONUSES.map((b) => (b > 0 ? Math.round(b * EMPOWERED_VESTA_MULTIPLIER) : b)));
const ITEM_NAME = "Vesta's longsword (empowered)";

let api = null;

function isTestProcess() {
  return process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}

function isEnabled() {
  let raw;
  try {
    const source = api?.getPluginConfig ? api : require("../../dist/plugins/PluginManager").PluginManager;
    raw = source.getPluginConfig(SWITCH, undefined);
  } catch {
    raw = undefined;
  }
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

/** Sets the custom sword's bonuses for the current switch state. */
function applyBonuses() {
  const ItemDefinition = api?.core?.ItemDefinition ?? require("../../dist/game/definition/ItemDefinition").ItemDefinition;
  const def = ItemDefinition.forId(EMPOWERED_VESTA_ID);
  if (!def || def.getId?.() !== EMPOWERED_VESTA_ID) return null;
  const bonuses = isEnabled() ? EMPOWERED_BONUSES : BASE_BONUSES;
  def.bonuses = [...bonuses];
  return [...bonuses];
}

function keepForVictim(event) {
  for (let i = event.items.length - 1; i >= 0; i--) {
    if (Number(event.items[i]?.getId?.()) === EMPOWERED_VESTA_ID) {
      event.untradeables.push(...event.items.splice(i, 1));
    }
  }
}

module.exports = {
  name: "ValEmpoweredVesta",
  description: "Val: Vesta's longsword (empowered) with 3x stats, a 1% drop after the Araxxor wave in Hard Mode Boss Rush.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Empowered Vesta's longsword (3x stats, Hard Mode Boss Rush drop)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Vesta's longsword (empowered) has 3x the positive stats of Vesta's longsword in PvM and PvP, keeps its 5-tick speed and Feint special, and never degrades. It drops at 1% after the Araxxor wave in Hard Mode Boss Rush, once per player per run. When off, it has normal Vesta's longsword stats and does not drop.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    applyBonuses();
    // Custom items are registered by the item loader; re-apply once every plugin has loaded.
    api.onServerStartup?.(() => applyBonuses());
    const blocked = (player, id) => Number(id) === EMPOWERED_VESTA_ID && player?.isPlayerBot?.() === true;
    api.onCanEquip?.((event) => {
      if (blocked(event.player, event.item?.getId?.())) event.allow = false;
    });
    api.onCanUseItem?.((event) => {
      if (blocked(event.player, event.itemId)) event.allow = false;
    });
    api.onGroundItemPickup?.((event) => {
      const id = event.groundItem?.getItem?.()?.getId?.() ?? event.groundItemId;
      if (blocked(event.player, id)) event.handled = true;
    });
    // If a bot kills a player carrying the sword, the bot does not get it; the player keeps it.
    api.onPlayerDeathDrops?.((event) => {
      if (!event.killer?.isPlayerBot?.() || event.player?.isPlayerBot?.()) return;
      keepForVictim(event);
    });
  },
  SWITCH,
  EMPOWERED_VESTA_ID,
  BASE_VESTA_ID,
  EMPOWERED_VESTA_MULTIPLIER,
  BASE_BONUSES,
  EMPOWERED_BONUSES,
  ITEM_NAME,
  isEnabled,
  applyBonuses,
};
