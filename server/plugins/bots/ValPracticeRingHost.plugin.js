"use strict";

/**
 * Bot-host bridge for the Edgeville Safe 1v1 PK Practice Ring.
 *
 * Keeps all bot deployment, plan stopping, and PvP runtime state sync inside plugins/bots/
 * while content (plugins/world/ValEdgevillePracticeRing.plugin.js) only emits domain events.
 */

const NO_RETREAT = () => ({ handled: false, status: "running" });

let api = null;

function getPvpRuntimeSafe() {
  try {
    return require("./bot-scripts/pvp/PvpFight.BotScripts").pvpRuntime();
  } catch {
    return null;
  }
}

function getHandleOfSafe(player) {
  if (!player) return null;
  try {
    const { handleOf } = require("../player-sdk/Handles.PlayerSdk");
    return typeof handleOf === "function" ? handleOf(player) : null;
  } catch {
    return null;
  }
}

function onSpawn(event) {
  if (!api || !event?.tier || !event?.location) return;
  const deployEvent = {
    action: "deploy",
    script: "pvp_fighter",
    params: {
      profile: event.tier.profile,
      kit: event.tier.kit,
      hotspot: "roaming",
      until: "forever",
    },
    count: 1,
    location: event.location,
    prefix: event.prefix ?? "Practice_",
    source: "practice-ring",
  };
  api.emitCustomEvent("bots:control", deployEvent);
  event.result = deployEvent.result;
  try {
    require("./ValPracticeBotUpgrades.plugin")._test.rememberSpawn({ result: deployEvent.result });
  } catch {
    // upgrades unavailable
  }
  event.error = deployEvent.error;
}

function onSync(event) {
  if (!event?.botUsername || !event?.player) return;
  const rt = getPvpRuntimeSafe();
  if (!rt?.statesByName) return;
  const state = rt.statesByName.get(event.botUsername);
  if (!state?.pvp) return;

  const nowMs = Date.now();
  const humanName = event.player?.getUsername?.() ?? event.player?.getName?.() ?? null;
  const pvpMode = rt.controller?.behaviorMode?.PVP ?? "pvp";
  state.mode = pvpMode;
  state.pvp.targetPlayer = getHandleOfSafe(event.player);
  if (humanName) state.pvp.targetUsername = humanName;
  state.pvp.phase = "combat";
  state.pvp.retreat = null;
  state.pvp.defensive = NO_RETREAT;
  state.pvp.endsAt = Math.max(Number(state.pvp.endsAt ?? 0), nowMs + 60_000);
  if (event.bounds) {
    state.roaming = state.roaming ?? {};
    state.roaming.roamBounds = event.bounds;
  }
}

function onDespawn(event) {
  if (!api || !event) return;
  if (event.planId) {
    try {
      api.emitCustomEvent("bots:control", { action: "plan-stop", id: event.planId });
    } catch {
      // fall through to explicit remove
    }
  }
  if (event.botUsername) {
    try {
      api.emitCustomEvent("bots:control", { action: "remove", username: event.botUsername });
    } catch {
      // ignore if already removed
    }
  }
}

module.exports = {
  name: "ValPracticeRingHost",
  description: "Bot-host bridge for the Edgeville Safe 1v1 PK Practice Ring.",
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("practice-ring:spawn", onSpawn);
    pluginApi.onCustomEvent("practice-ring:sync", onSync);
    pluginApi.onCustomEvent("practice-ring:despawn", onDespawn);
  },
};
