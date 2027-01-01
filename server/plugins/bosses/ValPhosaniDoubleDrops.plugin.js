"use strict";

/**
 * Val: Phosani's Nightmare's unique and tertiary drops are twice as common as the existing live rates.
 * The normal Nightmare and every other boss are unchanged. The 25th-kill Slepey tablet guarantee is unchanged.
 *
 * Every boosted row is an independent separate or tertiary roll, so doubling each chance keeps the other
 * rows and the weighted main loot roll as they were. The base drop table is not changed.
 *
 * Switch "Val:phosaniDoubleDrops": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean wins.
 */
const SWITCH = "Val:phosaniDoubleDrops";

const ROWS = [
  "Nightmare staff", "Inquisitor's mace", "Inquisitor's great helm", "Inquisitor's hauberk",
  "Inquisitor's plateskirt", "Eldritch orb", "Harmonised orb", "Volatile orb",
  "Little Nightmare", "Jar of Dreams", "Parasitic egg", "Slepey tablet", "Clue scroll (elite)",
];
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PATTERN = new RegExp("^(?:" + ROWS.map(escape).join("|") + ")$");

let api = null;

function isEnabled() {
  let raw;
  if (api?.getPluginConfig) {
    raw = api.getPluginConfig(SWITCH, undefined);
  } else {
    try {
      raw = require("../../dist/plugins/PluginManager").PluginManager.getPluginConfig(SWITCH, undefined);
    } catch {
      raw = undefined;
    }
  }
  if (typeof raw === "boolean") return raw;
  return !(process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT));
}

function npcName(request) {
  if (request.source) return String(request.source);
  const npc = request.npc;
  const name = (npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.())?.getName?.();
  if (name) return String(name);
  const id = Number(request.npcId ?? npc?.getId?.());
  return Number.isInteger(id) ? String(api?.core?.CacheDefinitions?.getNpc?.(id)?.name ?? "") : "";
}

// npc-drops:chance reaches separate rolls and tertiary drops alike, both in the actual roll and in ::drops.
// One rule therefore doubles every listed row exactly once, on top of the existing multipliers.
function npcDropChance(request) {
  if (!request?.player || !Array.isArray(request.rules)) return;
  if (npcName(request).trim().toLowerCase() !== "phosani's nightmare") return;
  if (!isEnabled()) return;
  request.rules.push({ pattern: PATTERN, multiplier: 2 });
}

module.exports = {
  name: "ValPhosaniDoubleDrops",
  description: "Val: Phosani's Nightmare unique and tertiary drops are twice as common (Val:phosaniDoubleDrops).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Double Phosani's Nightmare rare drops",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Phosani's Nightmare only: uniques, orbs, pet, jar, parasitic egg, Slepey tablet and elite clue are twice as common.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("npc-drops:chance", npcDropChance);
  },
  SWITCH,
  _test: { SWITCH, isEnabled, npcDropChance, ROWS, PATTERN },
};
