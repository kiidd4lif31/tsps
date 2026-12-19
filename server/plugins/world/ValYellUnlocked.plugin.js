"use strict";

/**
 * Val (MAR-150): Unlock ::yell / ::y / /y for all players with zero cooldown on the live server.
 *
 * Mute checks, IP-mute checks, and blocked-word filtering remain intact.
 * Note: the OSRS client strips a leading "/" and sends { type: "chat", messageType: "friends_chat", text: "y <msg>" }.
 * We intercept both that packet and any public_chat starting with "/y ", plus register "::y" as an alias for "::yell".
 *
 * Switch "Val:yellUnlocked" (unset in world.json): on for the live server, off under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 */

const SWITCH = "Val:yellUnlocked";
let yellRunner = null;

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

function setYellRunner(fn) {
  yellRunner = typeof fn === "function" ? fn : null;
}

/** Extracts the yell text if the chat packet is `/y <msg>` (either friends_chat `"y <msg>"` or public_chat `"/y <msg>"`). */
function extractSlashYell(packet) {
  if (!packet || typeof packet.text !== "string") return null;
  const text = packet.text.trim();
  if (packet.type === "chat" && packet.messageType === "friends_chat") {
    const match = /^y(?:\s+(.*))?$/i.exec(text);
    return match ? (match[1] ?? "").trim() : null;
  }
  if (packet.type === "public_chat") {
    const match = /^\/y(?:\s+(.*))?$/i.exec(text);
    return match ? (match[1] ?? "").trim() : null;
  }
  return null;
}

function tryHandleSlashYell(player, packet) {
  if (!isEnabled() || !yellRunner) return false;
  const message = extractSlashYell(packet);
  if (message === null) return false;
  yellRunner({ player, raw: `yell ${message}` });
  return true;
}

module.exports = {
  name: "ValYellUnlocked",
  description: "Unlocks ::yell, ::y, and /y for all players with no cooldown on Val's live server (Val:yellUnlocked).",
  SWITCH,
  isEnabled,
  setYellRunner,
  extractSlashYell,
  tryHandleSlashYell,
  register(api) {
    api.onSocialPacket?.((event) => {
      if (tryHandleSlashYell(event?.player, event?.packet)) {
        event.handled = true;
      }
    });
  },
};
