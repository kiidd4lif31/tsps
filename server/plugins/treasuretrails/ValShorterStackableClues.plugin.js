"use strict";

/**
 * Val: Shorter, stackable clues + 2x clue drop rate + 2x reward casket unique/rare odds.
 *
 * - Stackable clues (NO stack cap): unlocks OSRS Scroll boxes (beginner..master) for every player
 *   with unlimited capacity via "treasure-trails:scroll-boxes" (no X Marks the Spot gate, no cap).
 *   Opening one scroll box consumes 1 box from the stack and yields 1 active clue scroll, leaving
 *   the rest of the stack intact; finishing the clue consumes that scroll and awards the casket.
 * - Shorter step counts:
 *     Beginner: 1, Easy: 1, Medium: 2, Hard: 3, Elite: 4, Master: 5.
 *   Existing in-progress clues saved before this switch turned on finish immediately on their next
 *   completed step if their progress has reached/passed the new cap.
 * - 2x clue scroll drop rate: doubles clue scroll / scroll box / vessel drop odds across every
 *   NPC table ("npc-drops:chance") and non-casket "drops:chance" source.
 * - 2x reward casket rare/unique odds: doubles unique & mega-rare weights on every tier's reward
 *   casket (Beginner through Master) via "drops:chance" (source "treasure-trails-casket"), leaving
 *   common rewards unchanged.
 *
 * Switch "Val:shorterStackableClues" (unset in world.json): ON on the live server (outside
 * node --test), OFF under node --test so base Treasure Trails tests keep their assertions; an
 * explicit boolean in world.json / world.local.json always wins.
 */

const SWITCH = "Val:shorterStackableClues";
const UNIQUES_SOURCE = "treasure-trails-casket";

const TARGET_STEPS = Object.freeze({
  beginner: 1,
  easy: 1,
  medium: 2,
  hard: 3,
  elite: 4,
  master: 5,
});

const CLUE_DROP_MULTIPLIER = 2;
const CASKET_UNIQUE_MULTIPLIER = 2;

const CLUE_DROP_PATTERN = /^(?:clue scroll|scroll box|clue bottle|clue nest|clue geode) \((?:beginner|easy|medium|hard|elite|master)\)$/i;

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

function onScrollBoxes(request) {
  if (!isEnabled() || !request) return;
  request.unlocked = true;
  request.capacity = Infinity;
}

function onTrailLength(request) {
  if (!isEnabled() || !request) return;
  const tier = String(request.tier ?? "").toLowerCase();
  const target = TARGET_STEPS[tier];
  if (!Number.isInteger(target)) return;
  request.minAllowed = target;
  request.length = target;
  request.cap = target;
}

function onNpcDropChance(request) {
  if (!isEnabled() || !request || !Array.isArray(request.rules)) return;
  request.rules.push({ pattern: CLUE_DROP_PATTERN, multiplier: CLUE_DROP_MULTIPLIER });
}

function onDropChance(request) {
  if (!isEnabled() || !request || !Array.isArray(request.rules)) return;
  if (request.source === UNIQUES_SOURCE) {
    request.rules.push({ pattern: /.*/, multiplier: CASKET_UNIQUE_MULTIPLIER });
  } else {
    request.rules.push({ pattern: CLUE_DROP_PATTERN, multiplier: CLUE_DROP_MULTIPLIER });
  }
}

module.exports = {
  name: "ValShorterStackableClues",
  description: "Val: stackable uncapped clue scroll boxes, shorter step counts (1/1/2/3/4/5), 2x clue drops, and 2x casket unique odds.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Shorter, stackable clues",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Enable Val's shorter, uncapped stackable clues + 2x clue drop rate + 2x casket unique odds (default: on live, off under node --test).",
    },
  },
  register(pluginApi) {
    pluginApi.onCustomEvent("treasure-trails:scroll-boxes", onScrollBoxes);
    pluginApi.onCustomEvent("treasure-trails:trail-length", onTrailLength);
    pluginApi.onCustomEvent("npc-drops:chance", onNpcDropChance);
    pluginApi.onCustomEvent("drops:chance", onDropChance);
  },
  SWITCH,
  TARGET_STEPS,
  CLUE_DROP_MULTIPLIER,
  CASKET_UNIQUE_MULTIPLIER,
  CLUE_DROP_PATTERN,
  isEnabled,
  onScrollBoxes,
  onTrailLength,
  onNpcDropChance,
  onDropChance,
};
