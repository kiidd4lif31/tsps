"use strict";

/**
 * Val: Boosted Superior Slayer & Task QoL.
 *
 * - Superior Slayer monsters: 1 in 50 instead of 1 in 200 ("slayer:superior-spawn" { player, npc, unlocked, chance },
 *   chance being the 1-in denominator). The Elite Combat Achievement bonus (1 in 150) and league bonuses are kept
 *   when they are better: the lowest denominator wins. Bigger and Badder and the superiors toggle-off still apply.
 * - Task cancel/skip for Slayer points: 30 -> 10 ("slayer:reward-cost" { kind: "cancel" }). Mortimer's 100-point
 *   cancel is unchanged.
 * - Task block: halved, so the 100-point blocks (Duradel, Krystilia) cost 50 ("slayer:reward-cost" { kind: "block" }).
 *   Cheaper masters scale the same way (e.g. Vannaka 60 -> 30, Nieve 90 -> 45).
 *   Both the deduction and the "You need N points" / task list "Block X (N points)" texts use these costs, and the
 *   master's "Can I cancel that task? (N Points)" option shows the price (Masters.Slayer.js). The Slayer Rewards
 *   confirmation "Cost: N points" is drawn by cache scripts 823/9741, patched in the browser client
 *   (client/rs/cs2/slayerRewardCosts.ts) to the same numbers.
 *
 * Switch "Val:slayerQol": unset in world.json; ON live outside node --test, OFF under node --test (so the base
 * Slayer tests keep 1/200, 30 and 100); an explicit world.json / world.local.json value wins.
 */

const SWITCH = "Val:slayerQol";
const SUPERIOR_ONE_IN = 50;
const CANCEL_FROM = 30;
const CANCEL_TO = 10;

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

function superiorSpawn(rule) {
  if (!rule || !isEnabled()) return;
  const chance = Number(rule.chance);
  rule.chance = Number.isFinite(chance) && chance > 0 ? Math.min(chance, SUPERIOR_ONE_IN) : SUPERIOR_ONE_IN;
}

/** Halved block cost, never below 1 unless it was free. */
function halvedBlockCost(cost) {
  return cost > 0 ? Math.max(1, Math.round(cost / 2)) : cost;
}

function rewardCost(request) {
  if (!request || !isEnabled()) return;
  const cost = Number(request.cost);
  if (!Number.isFinite(cost)) return;
  if (request.kind === "cancel" && cost === CANCEL_FROM) request.cost = CANCEL_TO;
  else if (request.kind === "block") request.cost = halvedBlockCost(cost);
}

module.exports = {
  name: "ValSlayerQol",
  description: "Boosted Superior Slayer (1 in 50) and cheaper Slayer task cancel (10 points) and block (100 -> 50 points).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Boosted Superior Slayer & Task QoL",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Superior Slayer monsters spawn 1 in 50 (1 in 200 normally), cancelling a task costs 10 Slayer points (30 normally) and blocking costs half (100 -> 50).",
    },
  },
  register(api) {
    api.onCustomEvent("slayer:superior-spawn", superiorSpawn);
    api.onCustomEvent("slayer:reward-cost", rewardCost);
  },
  _test: { SWITCH, SUPERIOR_ONE_IN, isEnabled, superiorSpawn, rewardCost, halvedBlockCost },
};
