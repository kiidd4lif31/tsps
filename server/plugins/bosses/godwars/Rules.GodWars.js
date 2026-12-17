"use strict";

// Pure access rules, kept free of game objects so an existing smoke can assert them.
const REQUIRED_KILL_COUNT = 40;
const TROLL_STRONGHOLD_DAD_STAGE = 20;

/**
 * Val (MAR-95): "GodWars:unlockAccess" (ValGodWarsUnlocked) removes the Troll Stronghold quest lock on GWD entry,
 * keeps the GWD Fire of Unseasonal Warmth lit with no chill drain, and lands the ::teleports God Wars Dungeon
 * destination inside GWD next to the climb-up rope at (2882, 5311, 2). An explicit world.json / world.local.json
 * value wins. When unset, Val's live server (ValGodWarsUnlocked loaded outside node --test) has it on, while the
 * base unit tests keep the OSRS rules.
 */
function valGodWarsUnlocked() {
  let PluginManager;
  try {
    ({ PluginManager } = require("../../../src/main/typescript/elvarg/plugins/PluginManager"));
  } catch {
    try {
      ({ PluginManager } = require("../../../dist/plugins/PluginManager"));
    } catch {
      return false;
    }
  }
  const configured = PluginManager.getPluginConfig("GodWars:unlockAccess", undefined);
  if (typeof configured === "boolean") return configured;
  if (process.env.NODE_TEST_CONTEXT !== undefined) return false;
  const path = require("node:path");
  return PluginManager.getLoadedPluginFiles?.(path.resolve("plugins"))?.has(path.resolve("plugins/bosses/ValGodWarsUnlocked.plugin.js")) === true;
}

function canMoveBoulder(questStage, strength, agility) {
  if (!valGodWarsUnlocked() && (!Number.isFinite(questStage) || questStage < TROLL_STRONGHOLD_DAD_STAGE)) {
    return {
      ok: false,
      reason: "You need to have helped the Troll Stronghold before venturing further.",
    };
  }
  if (strength < 60 && agility < 60) {
    return {
      ok: false,
      reason: "You need a Strength or Agility level of 60 to move this boulder.",
    };
  }
  return { ok: true };
}

function canClimbEntrance(questStage, hasRope, roped) {
  if (!valGodWarsUnlocked() && (!Number.isFinite(questStage) || questStage < TROLL_STRONGHOLD_DAD_STAGE)) {
    return {
      ok: false,
      reason: "You need to have helped the Troll Stronghold before venturing down there.",
    };
  }
  if (roped) {
    return { ok: true, tiesRope: false };
  }
  if (!hasRope) {
    return { ok: false, reason: "You need a rope to climb down this hole." };
  }
  return { ok: true, tiesRope: true };
}

/**
 * A boss door: enough essence is spent first, else an ecumenical key melts into it (Wiki: the
 * essence takes priority over the key).
 */
// Val: no killcount entry fee for the God Wars boss rooms or Nex's prison. Doors open for
// everyone and nothing (essence or ecumenical key) is spent.
const NO_KILL_COUNT_REQUIRED = true;

function canOpenBossDoor(input) {
  if (NO_KILL_COUNT_REQUIRED) {
    return { ok: true, spendsEssence: 0 };
  }
  const required = input.required ?? REQUIRED_KILL_COUNT;
  if (input.killCount >= required) {
    return { ok: true, spendsEssence: required };
  }
  if (input.hasKey) {
    return { ok: true, consumesKey: true };
  }
  return { ok: false, required };
}

module.exports = {
  REQUIRED_KILL_COUNT,
  TROLL_STRONGHOLD_DAD_STAGE,
  canMoveBoulder,
  canClimbEntrance,
  canOpenBossDoor,
  valGodWarsUnlocked,
};
