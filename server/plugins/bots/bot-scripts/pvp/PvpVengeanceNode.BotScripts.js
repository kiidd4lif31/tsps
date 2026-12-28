"use strict";

const PvpEffects = require("./PvpEffects.BotScripts");
const { getWeaponId, SUPPORTED_KO_WEAPONS, SUPPORTED_SPEC_WEAPONS } = require("./PvpCombatRuntimeCache.BotScripts");
const { isF2pKit } = require("./PvpKits.BotScripts");
const { server, data, tileDistance } = require("./Game.BotScripts");

const PROFILE_VENGEANCE_USE_CHANCE = Object.freeze({
  novice: 0.34,
  standard: 0.56,
  veteran: 0.78,
  elite: 0.92,
});

function randomInRange(min, max) {
  const lower = Math.min(min, max);
  const upper = Math.max(min, max);
  return lower + Math.floor(Math.random() * (upper - lower + 1));
}

function isEngagedWithTarget(player, target) {
  if (!player || !target) {
    return false;
  }
  const S = server();
  return !!(
    S.target(player) === target ||
    S.attacker(player) === target ||
    S.combatFollowing(player) === target ||
    S.following(player) === target ||
    S.target(target) === player ||
    S.attacker(target) === player ||
    S.combatFollowing(target) === player
  );
}

function resolvePrecastDistance(profile) {
  const chaseDistance = Number(profile?.chaseDistanceTiles ?? 8);
  if (!Number.isFinite(chaseDistance)) {
    return 7;
  }
  return Math.max(6, Math.min(10, Math.floor(chaseDistance)));
}

const MELEE_SPEC_RANGE_TILES = 2;
const OWN_SPEC_STACK_WINDOW_MS = 1800;

function specialStyleOf(weaponId) {
  try {
    return weaponId > 0 ? data().special(weaponId)?.style ?? null : null;
  } catch (_error) {
    return null;
  }
}

/**
 * v2 real incoming-threat signal (attackReadyIn(target) alone is true on idle ticks, so it is not used):
 * - the opponent holds a melee spec / KO weapon and is within close range (or just closed in), or
 * - the opponent's special is switched on (visible spec bar), or
 * - Hard / Elite are about to launch their own KO spec (stack Vengeance with it).
 */
function readIncomingThreat(player, target, state, profile, nowMs) {
  const S = server();
  const pvp = state?.pvp ?? {};
  const here = S.location(player);
  const there = S.location(target);
  const distance = here && there && here.z === there.z ? tileDistance(here, there) : 99;
  const previous = Number(pvp.vengLastTargetDistance ?? 99);
  pvp.vengLastTargetDistance = distance;
  const closedIn = distance <= 1 && previous > distance;

  const targetWeaponId = getWeaponId(target);
  const targetMeleeSpec =
    targetWeaponId > 0 &&
    SUPPORTED_KO_WEAPONS.includes(targetWeaponId) &&
    (specialStyleOf(targetWeaponId) ?? "melee") === "melee";
  const opponentSpecOn = typeof S.specialActive === "function" && S.specialActive(target) === true;

  const tier = Number(profile?.confidenceTier ?? 0);
  const ownWeaponId = getWeaponId(player);
  const ownSpecSoon =
    tier >= 3 &&
    S.specialEnergy(player) >= 50 &&
    ((ownWeaponId > 0 && SUPPORTED_SPEC_WEAPONS.includes(ownWeaponId)) ||
      (Number(pvp.lastSpecAt ?? 0) > 0 && nowMs - Number(pvp.lastSpecAt) <= OWN_SPEC_STACK_WINDOW_MS)) &&
    S.healthRatio(target) <= Number(profile?.specKoHpRatio ?? 0.5);

  return {
    distance,
    incoming:
      (targetMeleeSpec && (distance <= MELEE_SPEC_RANGE_TILES || closedIn)) ||
      (opponentSpecOn && distance <= MELEE_SPEC_RANGE_TILES + 6),
    ownSpecSoon,
    closedIn,
  };
}

class PvpVengeanceNode {
  constructor(options = {}) {
    this.setPhase = options.setPhase;
    this.scheduleCombatAction = options.scheduleCombatAction;
    this.getProfile = options.getProfile;
    this.pvpPhase = options.pvpPhase;
  }

  tick(context) {
    const { player, state, nowMs, target } = context ?? {};
    const pvp = state?.pvp;
    if (!player || !state || !pvp || !target) {
      return { handled: false, status: "failure" };
    }
    if (isF2pKit(pvp.kitId)) {
      return { handled: false, status: "running" };
    }
    const S = server();
    if (S.spellbook(player) !== "lunar") {
      return { handled: false, status: "running" };
    }
    if (nowMs < Number(pvp.nextVengeanceAttemptAt ?? 0)) {
      return { handled: false, status: "running" };
    }
    if (
      !S.online(target) ||
      S.healthRatio(target) <= 0 ||
      S.healthRatio(player) <= 0
    ) {
      return { handled: false, status: "running" };
    }
    if (S.hasVengeance(player)) {
      pvp.nextVengeanceAttemptAt = nowMs + randomInRange(1200, 2200);
      return { handled: false, status: "running" };
    }
    if (!S.vengeanceReady(player)) {
      pvp.nextVengeanceAttemptAt = nowMs + randomInRange(900, 1800);
      return { handled: false, status: "running" };
    }

    const profile = this.getProfile?.(state) ?? null;
    const baseUseChance =
      PROFILE_VENGEANCE_USE_CHANCE[profile?.id ?? ""] ??
      PROFILE_VENGEANCE_USE_CHANCE.standard;
    const timingChance = Number(profile?.vengeanceTimingChance ?? 0);
    const threat = readIncomingThreat(player, target, state, profile, nowMs);
    const incomingSpecThreat = threat.incoming || threat.ownSpecSoon;
    // Hard & Elite time Vengeance against incoming spec / hit windows rather than casting blind.
    if (Number(profile?.confidenceTier ?? 0) >= 3 && !incomingSpecThreat && Math.random() < timingChance) {
      pvp.nextVengeanceAttemptAt = nowMs + 600;
      return { handled: false, status: "running" };
    }
    const useChance = incomingSpecThreat ? Math.max(baseUseChance, timingChance) : baseUseChance;
    if (Math.random() > useChance) {
      pvp.nextVengeanceAttemptAt = nowMs + randomInRange(1200, 2600);
      return { handled: false, status: "running" };
    }

    const here = S.location(player), there = S.location(target);
    const distance = here && there ? tileDistance(here, there) : 99;
    const engaged = isEngagedWithTarget(player, target);
    if (!engaged && distance > resolvePrecastDistance(profile)) {
      pvp.nextVengeanceAttemptAt = nowMs + randomInRange(1000, 1900);
      return { handled: false, status: "running" };
    }

    PvpEffects.castSelf(player, "Vengeance");
    if (S.hasVengeance(player)) {
      pvp.lastVengeanceAt = nowMs;
      pvp.nextVengeanceAttemptAt = nowMs + randomInRange(1800, 3200);
      this.setPhase?.(state, this.pvpPhase?.COMBAT ?? "combat");
      return { handled: true, status: "running" };
    }

    pvp.nextVengeanceAttemptAt = nowMs + randomInRange(1600, 3200);
    return { handled: false, status: "running" };
  }
}

module.exports = {
  PvpVengeanceNode,
};
