"use strict";

/**
 * Val (MAR-96): "Slayer:unlockAllBlockSlots" (ValSlayerBlockSlots) opens every Slayer task block
 * slot (slots 1-6 and the Lumbridge & Draynor elite diary slot) without quest points or the diary.
 * An explicit world.json / world.local.json value wins. When unset, Val's live server
 * (ValSlayerBlockSlots loaded outside node --test) has it on, while the base unit tests keep the
 * OSRS quest point / diary gating.
 *
 * The Rewards interface's block slots are drawn by the cache's client script 426, which reads the
 * quest points (varp 101) and the diary (varbit 4538). The browser client points those two reads at
 * proxy varps 6245 and 6246 (client/rs/cs2/slayerBlockSlotsUnlock.ts). syncUi sends the proxies:
 * 1000 quest points and a finished diary while unlocked, otherwise the player's real values.
 */
const SWITCH = "Slayer:unlockAllBlockSlots";
const QUEST_POINTS_VARP = 101;
const LUMBRIDGE_ELITE_VARBIT = 4538;
const UI_QUEST_POINTS_PROXY_VARP = 6245;
const UI_DIARY_PROXY_VARP = 6246;
const UNLOCKED_QUEST_POINTS = 1000;

function pluginManager() {
  try {
    return require("../../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../../dist/plugins/PluginManager").PluginManager;
    } catch {
      return null;
    }
  }
}

function unlocked() {
  const PluginManager = pluginManager();
  if (!PluginManager) return false;
  const configured = PluginManager.getPluginConfig(SWITCH, undefined);
  if (typeof configured === "boolean") return configured;
  if (process.env.NODE_TEST_CONTEXT !== undefined) return false;
  const path = require("node:path");
  return PluginManager.getLoadedPluginFiles?.(path.resolve("plugins"))?.has(path.resolve("plugins/skills/ValSlayerBlockSlots.plugin.js")) === true;
}

/** Sends the block slot UI proxies (varps 6245/6246) to the player. */
function syncUi(player) {
  if (!player?.getPacketSender) return;
  const sender = player.getPacketSender();
  const all = unlocked();
  sender.sendConfig(UI_QUEST_POINTS_PROXY_VARP, all ? UNLOCKED_QUEST_POINTS : sender.getVarp(QUEST_POINTS_VARP));
  sender.sendConfig(UI_DIARY_PROXY_VARP, all ? 1 : sender.getVarbit(LUMBRIDGE_ELITE_VARBIT));
}

module.exports = {
  SWITCH,
  unlocked,
  syncUi,
  UI_QUEST_POINTS_PROXY_VARP,
  UI_DIARY_PROXY_VARP,
};
