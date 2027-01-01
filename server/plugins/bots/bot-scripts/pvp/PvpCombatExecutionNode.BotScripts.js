"use strict";

const PvpEffects = require("./PvpEffects.BotScripts");

const { usesSmiteOnlyPrayers } = require("./WildernessHotspotRegistry.BotScripts");
const { randomInRange, server, data, lazy } = require("./Game.BotScripts");
const {
  classifyWeaponInterface,
  getPvpCombatSnapshot,
  getWeaponId,
  resolveCurrentCombatType,
  START_COMBAT_POTION_NAMES,
  SUPPORTED_KO_WEAPONS,
} = require("./PvpCombatRuntimeCache.BotScripts");
const { tileDistance } = require("./Game.BotScripts");

// The prayer ids come from the game data on first use (Game.BotScripts lazy).
const PRAYERS = lazy(() => data().prayers);
const OVERHEAD_PRAYERS = lazy(() => data().overheadPrayers);
const PROTECTION_PRAYERS = lazy(() => Object.freeze([
  PRAYERS.PROTECT_FROM_MELEE,
  PRAYERS.PROTECT_FROM_MISSILES,
  PRAYERS.PROTECT_FROM_MAGIC,
]));
const MELEE_OFFENSIVE_PRAYERS = lazy(() => Object.freeze([
  PRAYERS.PIETY,
  PRAYERS.CHIVALRY,
  PRAYERS.ULTIMATE_STRENGTH,
]));
const RANGED_OFFENSIVE_PRAYERS = lazy(() => Object.freeze([
  PRAYERS.RIGOUR,
  PRAYERS.EAGLE_EYE,
  PRAYERS.HAWK_EYE,
  PRAYERS.SHARP_EYE,
]));
const MAGIC_OFFENSIVE_PRAYERS = lazy(() => Object.freeze([
  PRAYERS.AUGURY,
  PRAYERS.MYSTIC_MIGHT,
  PRAYERS.MYSTIC_LORE,
  PRAYERS.MYSTIC_WILL,
]));
const HYBRID_OFFENSIVE_PRAYERS = lazy(() => Object.freeze([
  ...MAGIC_OFFENSIVE_PRAYERS,
  ...RANGED_OFFENSIVE_PRAYERS,
]));
const MANAGED_OFFENSIVE_PRAYERS = lazy(() => Object.freeze([
  ...MELEE_OFFENSIVE_PRAYERS,
  ...RANGED_OFFENSIVE_PRAYERS,
  ...MAGIC_OFFENSIVE_PRAYERS,
]));
const STYLES = new Set(["melee", "ranged", "magic"]);
const STYLE_LIST = Object.freeze(["melee", "ranged", "magic"]);
const VENGEANCE_OBSERVED_MAX_AGE_TICKS = 15;
const HABIT_RECENT_WINDOW = 8;
const RAPID_WEAPON_FLIP_WINDOW_TICKS = 4;
const RAPID_WEAPON_FLIP_THRESHOLD = 3;

function createEmptyOpponentHabits(targetUsername) {
  return {
    targetUsername,
    lastObservedCycle: -1,
    lastStyle: null,
    styleHoldTicks: 0,
    styleChangeCycles: [],
    rapidWeaponFlips: false,
    justFlashedFake: false,
    lastCommittedStyle: null,
    lastCommittedCycle: -1,
    totalCommitted: 0,
    attackCounts: { melee: 0, ranged: 0, magic: 0 },
    afterFakeCounts: { melee: 0, ranged: 0, magic: 0 },
    transitions: {
      melee: { melee: 0, ranged: 0, magic: 0 },
      ranged: { melee: 0, ranged: 0, magic: 0 },
      magic: { melee: 0, ranged: 0, magic: 0 },
    },
    recentStyles: [],
  };
}

/**
 * Per-opponent visible habit tracker (Upgrade 1 & Upgrade 6): learns which styles the opponent
 * actually commits to, which style tends to follow a 1-tick weapon fake, and whether the opponent
 * is rapidly flickering weapons to bait prayers. Uses visible weapon/cast state only.
 */
function observeOpponentHabits(state, targetUsername, actualStyle, cycle) {
  const pvp = state?.pvp;
  if (!pvp || !targetUsername) return null;
  let habits = pvp.opponentHabits;
  if (!habits || habits.targetUsername !== targetUsername) {
    habits = createEmptyOpponentHabits(targetUsername);
    pvp.opponentHabits = habits;
  }
  const c = Number.isFinite(cycle) ? cycle : habits.lastObservedCycle + 1;
  if (habits.lastObservedCycle === c) {
    return habits;
  }
  habits.lastObservedCycle = c;

  if (!STYLES.has(actualStyle)) {
    return habits;
  }

  const prevStyle = habits.lastStyle;
  if (prevStyle == null) {
    habits.lastStyle = actualStyle;
    habits.styleHoldTicks = 1;
    habits.justFlashedFake = false;
    return habits;
  }

  if (actualStyle === prevStyle) {
    habits.styleHoldTicks += 1;
    // Holding a style for 2 ticks (or every 4 ticks of camping) counts as a committed style.
    if (habits.styleHoldTicks === 2 || (habits.styleHoldTicks > 2 && habits.styleHoldTicks % 4 === 2)) {
      if (habits.lastCommittedCycle !== c) {
        habits.attackCounts[actualStyle] += 1;
        habits.totalCommitted += 1;
        if (habits.lastCommittedStyle && habits.transitions[habits.lastCommittedStyle]) {
          habits.transitions[habits.lastCommittedStyle][actualStyle] += 1;
        }
        if (habits.justFlashedFake) {
          habits.afterFakeCounts[actualStyle] += 1;
          habits.justFlashedFake = false;
        }
        habits.recentStyles.push(actualStyle);
        if (habits.recentStyles.length > HABIT_RECENT_WINDOW) {
          habits.recentStyles.shift();
        }
        habits.lastCommittedStyle = actualStyle;
        habits.lastCommittedCycle = c;
      }
    }
  } else {
    // Style changed! A 1-tick hold before switching is a visible weapon flash / fake.
    habits.justFlashedFake = habits.styleHoldTicks === 1;
    habits.lastStyle = actualStyle;
    habits.styleHoldTicks = 1;
    habits.styleChangeCycles.push(c);
    while (
      habits.styleChangeCycles.length > 0 &&
      c - habits.styleChangeCycles[0] > RAPID_WEAPON_FLIP_WINDOW_TICKS
    ) {
      habits.styleChangeCycles.shift();
    }
    habits.rapidWeaponFlips = habits.styleChangeCycles.length >= RAPID_WEAPON_FLIP_THRESHOLD;
  }
  return habits;
}

/** Predict the opponent's next attack style from observed fight habits (returns null until >= 2 commits). */
function predictOpponentCombatStyle(habits) {
  if (!habits || habits.totalCommitted < 2) return null;
  if (habits.justFlashedFake) {
    let bestFakeStyle = null;
    let bestFakeCount = 0;
    for (const style of STYLE_LIST) {
      const count = habits.afterFakeCounts[style] ?? 0;
      if (count > bestFakeCount) {
        bestFakeCount = count;
        bestFakeStyle = style;
      }
    }
    if (bestFakeStyle) return bestFakeStyle;
  }
  const scores = { melee: 0, ranged: 0, magic: 0 };
  for (let i = 0; i < habits.recentStyles.length; i += 1) {
    const style = habits.recentStyles[i];
    // Slightly weight more recent attacks
    scores[style] += 1 + i * 0.15;
  }
  if (habits.lastCommittedStyle && habits.transitions[habits.lastCommittedStyle]) {
    const row = habits.transitions[habits.lastCommittedStyle];
    for (const style of STYLE_LIST) {
      scores[style] += (row[style] ?? 0) * 1.5;
    }
  }
  let bestStyle = null;
  let bestScore = 0;
  for (const style of STYLE_LIST) {
    if (scores[style] > bestScore) {
      bestScore = scores[style];
      bestStyle = style;
    }
  }
  return bestStyle;
}

/**
 * Client-visible opponent Vengeance tracker (Upgrade 3): uses only the cast animation (8316) and spotanim
 * graphic (726) that any player sees on screen. Never calls hasVengeance(target).
 *
 * A bot's turn runs at the start of a tick (TaskManager, before player input is processed), and the engine
 * clears every animation/graphic at the end of the tick it was shown, so polling them never sees a human's
 * cast. The SDK read vengeanceCastCycle(target) returns the tick on which that visible cast was shown,
 * remembered by the SDK just before the end-of-tick reset.
 */
function observeOpponentVengeance(state, target, targetUsername, cycle, confidenceTier = 0) {
  const pvp = state?.pvp;
  if (!pvp || !target || !targetUsername) return null;
  const S = server();
  const c = Number.isFinite(cycle) ? cycle : 0;
  const hpRatio = Number(S.healthRatio(target) ?? 1);
  const castCycle =
    typeof S.vengeanceCastCycle === "function" ? Number(S.vengeanceCastCycle(target) ?? -1) : -1;
  const castSeen =
    Number.isInteger(castCycle) &&
    castCycle >= 0 &&
    castCycle <= c &&
    c - castCycle <= VENGEANCE_OBSERVED_MAX_AGE_TICKS;

  if (castSeen) {
    const seen = pvp.seenTargetVengCast;
    const alreadyHandled = seen && seen.targetUsername === targetUsername && seen.castCycle === castCycle;
    if (!alreadyHandled) {
      pvp.seenTargetVengCast = { targetUsername, castCycle };
      pvp.observedTargetVeng = {
        targetUsername,
        castCycle,
        targetHpRatio: hpRatio,
        stallTicksUsed: 0,
        maxStallTicks: confidenceTier >= 4 ? 3 : 2,
        lastRollCycle: -1,
      };
      return pvp.observedTargetVeng;
    }
  }

  const current = pvp.observedTargetVeng;
  if (!current) return null;
  if (
    current.targetUsername !== targetUsername ||
    hpRatio < current.targetHpRatio - 0.001 ||
    hpRatio <= 0 ||
    (c > 0 && c - current.castCycle > VENGEANCE_OBSERVED_MAX_AGE_TICKS)
  ) {
    pvp.observedTargetVeng = null;
    return null;
  }
  // Track upward HP changes (if opponent eats, Vengeance is still up until they take damage).
  if (hpRatio > current.targetHpRatio) {
    current.targetHpRatio = hpRatio;
  }
  return current;
}

function isObservedOpponentVengeanceActive(state, targetUsername, cycle) {
  const current = state?.pvp?.observedTargetVeng;
  if (!current || !targetUsername || current.targetUsername !== targetUsername) return false;
  if (Number.isFinite(cycle) && cycle > 0 && cycle - current.castCycle > VENGEANCE_OBSERVED_MAX_AGE_TICKS) {
    return false;
  }
  return true;
}

/** v2: chance per tier to read a close-in melee threat (opponent within 1 tile / under the bot). */
const CLOSE_MELEE_PRAYER_CHANCE = Object.freeze({ 1: 0.25, 2: 0.5, 3: 0.8, 4: 0.98 });

/** Gear value that makes Smite or item protection worth considering. */
const VALUABLE_GEAR_VALUE = 3_000_000;

/** Grand Exchange wealth of what the target is wearing (issue #441: Smite only high risk). */
function equipmentGrandExchangeValue(player) {
  let total = 0;
  for (const item of player ? server().equipment(player) : []) {
    const id = item?.id;
    if (!Number.isInteger(id) || id <= 0) continue;
    total += (data().item(id)?.value ?? 0) * (item.amount ?? 1);
  }
  return total;
}

// data() lists (e.g. OVERHEAD_PRAYERS) arrive as lazy proxies, which are iterable but not arrays.
function isPrayerList(prayerIds) {
  return Array.isArray(prayerIds) || (prayerIds != null && typeof prayerIds[Symbol.iterator] === 'function');
}

function deactivatePrayerSet(player, prayerIds, exceptPrayerId = null) {
  if (!player || !isPrayerList(prayerIds)) {
    return;
  }
  for (const prayerId of prayerIds) {
    if (prayerId === exceptPrayerId) {
      continue;
    }
    if (server().prayerActive(player, prayerId)) {
      PvpEffects.prayerOff(player, prayerId);
    }
  }
}

function activateFirstAvailablePrayer(player, prayerIds) {
  if (!player || !isPrayerList(prayerIds)) {
    return null;
  }
  const S = server();
  for (const prayerId of prayerIds) {
    if (S.prayerActive(player, prayerId)) {
      return prayerId;
    }
    if (!S.canPray(player, prayerId)) continue;
    PvpEffects.prayerOn(player, prayerId);
    if (S.prayerActive(player, prayerId)) {
      return prayerId;
    }
  }
  return null;
}

function isPrayerActive(player, prayerId) {
  return !!player && server().prayerActive(player, prayerId);
}

function hasOtherActivePrayer(player, prayerIds, exceptPrayerId = null) {
  if (!player || !isPrayerList(prayerIds)) {
    return false;
  }
  const activePrayers = server().prayersOn(player);
  for (const prayerId of prayerIds) {
    if (prayerId === exceptPrayerId) {
      continue;
    }
    if (activePrayers[prayerId] === true) {
      return true;
    }
  }
  return false;
}

function normalizeCombatType(combatType) {
  return STYLES.has(combatType) ? combatType : null;
}

function currentWorldCycle() {
  const S = server();
  return typeof S.worldCycle === "function" ? Number(S.worldCycle() ?? 0) : null;
}

function readTargetCombatSignature(target) {
  const S = server();
  return {
    weaponId: getWeaponId(target),
    weaponInterface: S.weaponInterface(target),
    castSpellId: S.castingSpell(target),
    autocastSpellId: null, // an opponent's autocast setting is not on screen; its casts are (castSpellId)
    specialActive: S.specialActive(target),
  };
}

function clearApproachForTarget(player, target) {
  if (!player || !target) {
    return;
  }
  const S = server();
  // Following or facing a target that cannot be attacked ends the way it does for a player: stand still.
  if (S.following(player) === target || S.interacting(player) === target) PvpEffects.stand(player);
}

function pickWrongProtectionPrayer(correctPrayerId, previousPrayerId) {
  if (
    previousPrayerId != null &&
    previousPrayerId !== correctPrayerId &&
    PROTECTION_PRAYERS.includes(previousPrayerId)
  ) {
    return previousPrayerId;
  }
  const others = PROTECTION_PRAYERS.filter((id) => id !== correctPrayerId);
  if (!others.length) {
    return correctPrayerId;
  }
  return others[Math.floor(Math.random() * others.length)];
}

class PvpCombatExecutionNode {
  constructor(options = {}) {
    this.setPhase = options.setPhase;
    this.maybeSwitchBackToPrimaryWeapon = options.maybeSwitchBackToPrimaryWeapon;
    this.maybeUseSpecialAttack = options.maybeUseSpecialAttack;
    this.maybeRunPressureCombatScript = options.maybeRunPressureCombatScript;
    this.scheduleCombatAction = options.scheduleCombatAction;
    this.scheduleFreezeReview = options.scheduleFreezeReview;
    this.scheduleSpecReview = options.scheduleSpecReview;
    this.scheduleReviewTimers = options.scheduleReviewTimers;
    this.getProfile = options.getProfile;
    this.pvpPhase = options.pvpPhase;
  }

  trackOwnDamageTaken(player, state, nowMs) {
    const pvp = state?.pvp;
    if (!player || !pvp) {
      return;
    }
    const currentHp = server().level(player, "hitpoints");
    if (typeof pvp.lastObservedOwnHp === "number" && currentHp < pvp.lastObservedOwnHp) {
      pvp.lastDamageTakenAt = nowMs;
    }
    pvp.lastObservedOwnHp = currentHp;
  }

  resolveObservedTargetCombatType(state, target, nowMs, profile = null) {
    const pvp = state?.pvp;
    const targetUsername = target ? server().name(target) : null;
    if (!pvp || !target || !targetUsername) {
      return null;
    }

    const targetSignature = readTargetCombatSignature(target);
    let actualTargetCombatType = null;
    if (
      pvp.cachedPrayerTargetUsername === targetUsername &&
      pvp.cachedActualPrayerTargetWeaponId === targetSignature.weaponId &&
      pvp.cachedActualPrayerTargetWeaponInterface === targetSignature.weaponInterface &&
      pvp.cachedActualPrayerTargetCastSpellId === targetSignature.castSpellId &&
      pvp.cachedActualPrayerTargetAutocastSpellId === targetSignature.autocastSpellId &&
      pvp.cachedActualPrayerTargetSpecialActive === targetSignature.specialActive
    ) {
      actualTargetCombatType = normalizeCombatType(
        pvp.cachedActualPrayerTargetCombatType
      );
    } else {
      actualTargetCombatType = normalizeCombatType(
        resolveCurrentCombatType(
          target,
          targetSignature.weaponInterface,
          targetSignature.weaponId
        )
      );
      pvp.cachedActualPrayerTargetCombatType = actualTargetCombatType;
      pvp.cachedActualPrayerTargetWeaponId = targetSignature.weaponId;
      pvp.cachedActualPrayerTargetWeaponInterface = targetSignature.weaponInterface;
      pvp.cachedActualPrayerTargetCastSpellId = targetSignature.castSpellId;
      pvp.cachedActualPrayerTargetAutocastSpellId = targetSignature.autocastSpellId;
      pvp.cachedActualPrayerTargetSpecialActive = targetSignature.specialActive;
    }

    const reactionTicks = profile?.targetStyleReactionTicks ?? null;
    const minTicks = Math.max(0, Math.floor(Number(reactionTicks?.min ?? 0)));
    const maxTicks = Math.max(minTicks, Math.floor(Number(reactionTicks?.max ?? 0)));
    const cycle = currentWorldCycle();
    const tickMs = Number(data().tickMs ?? 600);

    if (pvp.cachedPrayerTargetUsername !== targetUsername) {
      pvp.cachedActualPrayerTargetCombatType = actualTargetCombatType;
      pvp.cachedActualPrayerTargetWeaponId = targetSignature.weaponId;
      pvp.cachedActualPrayerTargetWeaponInterface = targetSignature.weaponInterface;
      pvp.cachedActualPrayerTargetCastSpellId = targetSignature.castSpellId;
      pvp.cachedActualPrayerTargetAutocastSpellId = targetSignature.autocastSpellId;
      pvp.cachedActualPrayerTargetSpecialActive = targetSignature.specialActive;
      pvp.observedPrayerTargetCombatType = actualTargetCombatType;
      pvp.pendingPrayerTargetCombatType = null;
      pvp.pendingPrayerTargetCombatTypeAt = 0;
      pvp.pendingPrayerTargetCombatTypeCycle = 0;
      pvp.prayerMistakePrayerId = null;
      pvp.prayerMistakeUntilCycle = 0;
      pvp.prayerMistakeUntilMs = 0;
      return actualTargetCombatType;
    }

    const observedCombatType = normalizeCombatType(pvp.observedPrayerTargetCombatType);
    if (actualTargetCombatType == null) {
      pvp.pendingPrayerTargetCombatType = null;
      pvp.pendingPrayerTargetCombatTypeAt = 0;
      pvp.pendingPrayerTargetCombatTypeCycle = 0;
      return observedCombatType;
    }
    if (observedCombatType == null) {
      pvp.observedPrayerTargetCombatType = actualTargetCombatType;
      pvp.pendingPrayerTargetCombatType = null;
      pvp.pendingPrayerTargetCombatTypeAt = 0;
      pvp.pendingPrayerTargetCombatTypeCycle = 0;
      return actualTargetCombatType;
    }
    if (maxTicks <= 0) {
      pvp.observedPrayerTargetCombatType = actualTargetCombatType;
      pvp.pendingPrayerTargetCombatType = null;
      pvp.pendingPrayerTargetCombatTypeAt = 0;
      pvp.pendingPrayerTargetCombatTypeCycle = 0;
      return actualTargetCombatType;
    }

    if (actualTargetCombatType === observedCombatType) {
      pvp.pendingPrayerTargetCombatType = null;
      pvp.pendingPrayerTargetCombatTypeAt = 0;
      pvp.pendingPrayerTargetCombatTypeCycle = 0;
      return observedCombatType;
    }

    const pendingCombatType = normalizeCombatType(pvp.pendingPrayerTargetCombatType);
    const hasPending =
      pendingCombatType === actualTargetCombatType &&
      (Number(pvp.pendingPrayerTargetCombatTypeAt ?? 0) > 0 ||
        Number(pvp.pendingPrayerTargetCombatTypeCycle ?? 0) > 0);
    if (!hasPending) {
      const delayTicks = randomInRange(minTicks, maxTicks);
      if (delayTicks <= 0) {
        pvp.observedPrayerTargetCombatType = actualTargetCombatType;
        pvp.pendingPrayerTargetCombatType = null;
        pvp.pendingPrayerTargetCombatTypeAt = 0;
        pvp.pendingPrayerTargetCombatTypeCycle = 0;
        return actualTargetCombatType;
      }
      pvp.pendingPrayerTargetCombatType = actualTargetCombatType;
      pvp.pendingPrayerTargetCombatTypeAt = nowMs + delayTicks * tickMs;
      pvp.pendingPrayerTargetCombatTypeCycle = cycle != null ? cycle + delayTicks : 0;
      return observedCombatType;
    }

    const readyByCycle =
      cycle != null &&
      Number(pvp.pendingPrayerTargetCombatTypeCycle ?? 0) > 0 &&
      cycle >= Number(pvp.pendingPrayerTargetCombatTypeCycle ?? 0);
    const readyByMs =
      Number(pvp.pendingPrayerTargetCombatTypeAt ?? 0) > 0 &&
      nowMs >= Number(pvp.pendingPrayerTargetCombatTypeAt ?? 0);
    if (readyByCycle || readyByMs) {
      pvp.observedPrayerTargetCombatType = pendingCombatType;
      pvp.pendingPrayerTargetCombatType = null;
      pvp.pendingPrayerTargetCombatTypeAt = 0;
      pvp.pendingPrayerTargetCombatTypeCycle = 0;
      return pendingCombatType;
    }

    return observedCombatType;
  }

  resolveNextPrayerReviewAt(nowMs, baseMinMs, baseMaxMs, isStable, pendingTargetCombatTypeAt = 0) {
    const nextReviewAt =
      nowMs +
      randomInRange(
        isStable ? Math.max(baseMinMs + 200, Math.floor(baseMinMs * 2)) : baseMinMs,
        isStable ? Math.max(baseMaxMs + 400, Math.floor(baseMaxMs * 2)) : baseMaxMs
      );
    const pendingReviewAt = Number(pendingTargetCombatTypeAt ?? 0);
    if (pendingReviewAt > nowMs) {
      return Math.min(nextReviewAt, pendingReviewAt);
    }
    return nextReviewAt;
  }

  applyPrayerMistake(state, profile, desiredPrayerId, nowMs) {
    const pvp = state?.pvp;
    if (!pvp || desiredPrayerId == null || !PROTECTION_PRAYERS.includes(desiredPrayerId)) {
      return desiredPrayerId;
    }
    const mistakeChance = Math.max(0, Number(profile?.prayerMistakeChance ?? 0));
    if (mistakeChance <= 0) {
      pvp.prayerMistakePrayerId = null;
      pvp.prayerMistakeUntilCycle = 0;
      pvp.prayerMistakeUntilMs = 0;
      return desiredPrayerId;
    }
    const cycle = currentWorldCycle();
    const tickMs = Number(data().tickMs ?? 600);
    const stillInMistake =
      pvp.prayerMistakePrayerId != null &&
      ((cycle != null && Number(pvp.prayerMistakeUntilCycle ?? 0) > cycle) ||
        (cycle == null && Number(pvp.prayerMistakeUntilMs ?? 0) > nowMs));
    if (stillInMistake) {
      return pvp.prayerMistakePrayerId;
    }
    pvp.prayerMistakePrayerId = null;
    pvp.prayerMistakeUntilCycle = 0;
    pvp.prayerMistakeUntilMs = 0;

    // Roll mistake when the desired protection prayer changes (new style reaction / fakie)
    if (pvp.cachedProtectionPrayerId !== desiredPrayerId && Math.random() < mistakeChance) {
      const wrongPrayer = pickWrongProtectionPrayer(desiredPrayerId, pvp.cachedProtectionPrayerId);
      const holdTicks = Number(profile?.confidenceTier ?? 0) >= 3 ? 1 : randomInRange(1, 2);
      pvp.prayerMistakePrayerId = wrongPrayer;
      pvp.prayerMistakeUntilCycle = cycle != null ? cycle + holdTicks : 0;
      pvp.prayerMistakeUntilMs = nowMs + holdTicks * tickMs;
      return wrongPrayer;
    }
    return desiredPrayerId;
  }

  reviewPrayers(player, state, target, nowMs, profile = null) {
    const pvp = state?.pvp;
    const resolvedProfile = profile ?? this.getProfile?.(state) ?? null;
    if (!player || !pvp || !target || !resolvedProfile) {
      return false;
    }

    const basePrayerReviewMinMs = Number(resolvedProfile?.prayerReviewMs?.min ?? 1200);
    const basePrayerReviewMaxMs = Number(resolvedProfile?.prayerReviewMs?.max ?? 2400);

    this.reviewItemProtection(player, state, target, resolvedProfile);
    const confidenceTier = Number(resolvedProfile?.confidenceTier ?? 0);
    const smiteOnly = usesSmiteOnlyPrayers(player, state);

    const combatSnapshot = getPvpCombatSnapshot(player, state, nowMs);
    const playerCombatType =
      combatSnapshot?.currentCombatType ??
      resolveCurrentCombatType(player, server().weaponInterface(player), getWeaponId(player));
    const targetUsername = server().name(target);
    const targetCombatType = this.resolveObservedTargetCombatType(
      state,
      target,
      nowMs,
      resolvedProfile
    );
    const cycle = currentWorldCycle() ?? Math.floor(nowMs / Number(data().tickMs ?? 600));
    const actualStyle = normalizeCombatType(pvp.cachedActualPrayerTargetCombatType) ?? targetCombatType;
    const habits = observeOpponentHabits(state, targetUsername, actualStyle, cycle);
    const predictedStyle = predictOpponentCombatStyle(habits);
    pvp.predictedTargetCombatType = predictedStyle;
    observeOpponentVengeance(state, target, targetUsername, cycle, confidenceTier);

    const smiting =
      (smiteOnly || this.shouldSmite(player, state, target, resolvedProfile, targetUsername, nowMs)) &&
      server().canPray(player, PRAYERS.SMITE);
    let desiredProtectionPrayer = smiting
      ? PRAYERS.SMITE
      : smiteOnly
        ? null
        : this.resolveProtectionPrayer(player, target, confidenceTier, targetCombatType);

    // Upgrade 1 (Predictive prayer): Hard (0.15) & Elite (0.35) pre-switch to the opponent's
    // learned habit style before a 1-tick switch lands. Respects Edgeville smiteOnly rule.
    const predictiveChance = Number(resolvedProfile?.predictivePrayerChance ?? 0);
    if (!smiting && !smiteOnly && predictiveChance > 0 && predictedStyle) {
      const predictedPrayer = data().protectingPrayer(predictedStyle);
      if (predictedPrayer != null && server().canPray(player, predictedPrayer)) {
        if (pvp.predictivePrayerRollCycle !== cycle) {
          pvp.predictivePrayerRollCycle = cycle;
          pvp.predictivePrayerHit = Math.random() < predictiveChance;
        }
        if (pvp.predictivePrayerHit) {
          desiredProtectionPrayer = predictedPrayer;
          pvp.lastPredictivePrayerCycle = cycle;
        }
      }
    }

    // v2 close-in melee read: an opponent within 1 tile (or standing under the bot) holding a
    // melee weapon or melee KO weapon is about to hit with melee, so lean to Protect from Melee.
    // Smite-only fights (Edgeville melee / veng kits) keep their Smite-only behaviour.
    const closeMeleeThreat = !smiting && !smiteOnly && this.isCloseMeleeThreat(player, target);
    if (closeMeleeThreat) {
      const meleePrayer = data().protectingPrayer("melee");
      if (desiredProtectionPrayer !== meleePrayer) {
        if (pvp.closeMeleeReadCycle !== cycle) {
          pvp.closeMeleeReadCycle = cycle;
          const chance = CLOSE_MELEE_PRAYER_CHANCE[confidenceTier] ?? 0.5;
          pvp.closeMeleeReadHit = Math.random() < chance;
        }
        if (pvp.closeMeleeReadHit) {
          desiredProtectionPrayer = meleePrayer;
        }
      }
    }

    // Upgrade 6 (Anti-baiting): rapid 1-tick weapon flips cannot make the bot flicker prayers
    // back and forth every tick. Enforce a short hold and lean on learned habits when baited.
    if (
      !smiting &&
      !smiteOnly &&
      !closeMeleeThreat &&
      habits?.rapidWeaponFlips &&
      desiredProtectionPrayer != null
    ) {
      const minHoldTicks = confidenceTier >= 3 ? 1 : 2;
      const prevPrayer = pvp.cachedProtectionPrayerId;
      const lastSwitchCycle = Number(pvp.lastProtectionSwitchCycle ?? -999);
      if (
        prevPrayer != null &&
        PROTECTION_PRAYERS.includes(prevPrayer) &&
        desiredProtectionPrayer !== prevPrayer &&
        cycle - lastSwitchCycle <= minHoldTicks
      ) {
        desiredProtectionPrayer = prevPrayer;
      } else if (predictedStyle) {
        const habitPrayer = data().protectingPrayer(predictedStyle);
        if (habitPrayer != null && server().canPray(player, habitPrayer)) {
          desiredProtectionPrayer = habitPrayer;
        }
      }
    }

    if (!smiting && !smiteOnly && desiredProtectionPrayer != null) {
      desiredProtectionPrayer = this.applyPrayerMistake(
        state,
        resolvedProfile,
        desiredProtectionPrayer,
        nowMs
      );
    }

    // Val: practice Elite follows the opponent's visible weapon, without reading planned attacks.
    if (!smiteOnly && pvp.profileId === "elite" && pvp.practiceRingBot === true) {
      try {
        const visiblePrayer = require("../../ValPracticeBotUpgrades.plugin").eliteProtection(player, state, target);
        if (visiblePrayer != null) desiredProtectionPrayer = visiblePrayer;
      } catch {}
    }

    // Val: practice Hard/Elite anticipate a melee rush or special while frozen.
    if (!smiteOnly && (pvp.profileId === "veteran" || pvp.profileId === "elite") && pvp.practiceRingBot === true) {
      try {
        const freezePrayer = require("../../ValPracticeBotUpgrades.plugin").freezeProtection(player, state, target);
        if (freezePrayer != null) desiredProtectionPrayer = freezePrayer;
      } catch {}
    }

    const flickPrayers = confidenceTier >= 3;
    const protectionStable =
      desiredProtectionPrayer != null
        ? pvp.cachedProtectionPrayerId === desiredProtectionPrayer &&
          pvp.cachedPrayerTargetCombatType === targetCombatType &&
          pvp.cachedPrayerTargetUsername === targetUsername &&
          isPrayerActive(player, desiredProtectionPrayer) &&
          !hasOtherActivePrayer(player, OVERHEAD_PRAYERS, desiredProtectionPrayer)
        : !hasOtherActivePrayer(player, OVERHEAD_PRAYERS);
    const shouldRefreshProtectionPrayers = !protectionStable;
    if (desiredProtectionPrayer != null) {
      if (shouldRefreshProtectionPrayers) {
        if (pvp.cachedProtectionPrayerId !== desiredProtectionPrayer) {
          pvp.lastProtectionSwitchCycle = cycle;
        }
        activateFirstAvailablePrayer(player, [desiredProtectionPrayer]);
        deactivatePrayerSet(player, OVERHEAD_PRAYERS, desiredProtectionPrayer);
      }
    } else {
      if (shouldRefreshProtectionPrayers) {
        deactivatePrayerSet(player, OVERHEAD_PRAYERS);
      }
    }

    // Novice rarely uses offensive prayers (~30% of fights); Medium keeps them on;
    // Hard & Elite flick them on for the attack tick.
    let allowOffensive = true;
    if (confidenceTier < 2) {
      if (pvp.noviceOffensiveTargetUsername !== targetUsername) {
        pvp.noviceOffensiveTargetUsername = targetUsername;
        pvp.noviceOffensiveWanted = Math.random() < 0.3;
      }
      allowOffensive = pvp.noviceOffensiveWanted === true;
    } else if (flickPrayers && !server().attackReadyIn(player, 1)) {
      allowOffensive = false;
    }

    const offensivePrayerIds = allowOffensive
      ? this.resolveOffensivePrayerPriority(state, playerCombatType)
      : [];
    const preferredOffensivePrayer = offensivePrayerIds[0] ?? null;
    const offensiveStable =
      preferredOffensivePrayer == null
        ? !hasOtherActivePrayer(player, MANAGED_OFFENSIVE_PRAYERS)
        : pvp.cachedOffensivePrayerId === preferredOffensivePrayer &&
          pvp.cachedPrayerPlayerCombatType === playerCombatType &&
          isPrayerActive(player, preferredOffensivePrayer) &&
          !hasOtherActivePrayer(player, MANAGED_OFFENSIVE_PRAYERS, preferredOffensivePrayer);
    const shouldRefreshOffensivePrayers = !offensiveStable;
    let activatedOffensivePrayer = pvp.cachedOffensivePrayerId ?? null;
    if (shouldRefreshOffensivePrayers) {
      activatedOffensivePrayer = activateFirstAvailablePrayer(player, offensivePrayerIds);
      if (activatedOffensivePrayer != null) {
        deactivatePrayerSet(player, MANAGED_OFFENSIVE_PRAYERS, activatedOffensivePrayer);
      } else {
        deactivatePrayerSet(player, MANAGED_OFFENSIVE_PRAYERS);
      }
    }
    pvp.cachedProtectionPrayerId = desiredProtectionPrayer;
    pvp.cachedOffensivePrayerId = activatedOffensivePrayer ?? null;
    pvp.cachedPrayerTargetCombatType = targetCombatType;
    pvp.cachedPrayerPlayerCombatType = playerCombatType;
    pvp.cachedPrayerTargetUsername = targetUsername;
    pvp.nextPrayerReviewAt = this.resolveNextPrayerReviewAt(
      nowMs,
      basePrayerReviewMinMs,
      basePrayerReviewMaxMs,
      protectionStable && offensiveStable && !smiting,
      pvp.pendingPrayerTargetCombatTypeAt
    );
    return true;
  }

  reviewItemProtection(player, state, target, profile = null) {
    const pvp = state.pvp;
    const S = server();
    const targetUsername = S.name(target);
    const resolvedProfile = profile ?? this.getProfile?.(state) ?? null;
    if (pvp.protectItemTargetUsername !== targetUsername || pvp.protectItemWanted === undefined) {
      const chance = Number(resolvedProfile?.protectItemChance ?? 0.5);
      pvp.protectItemWanted = Math.random() < chance;
      pvp.protectItemTargetUsername = targetUsername;
    }
    if (pvp.protectItemWanted) {
      activateFirstAvailablePrayer(player, [PRAYERS.PROTECT_ITEM]);
    } else {
      deactivatePrayerSet(player, [PRAYERS.PROTECT_ITEM]);
    }
  }

  /**
   * KO-tick Smite flick: never reads the opponent's Protect Item (which is not visible
   * to another player's client). Instead, flicks Smite on a spec / KO attack tick when
   * the target is in KO HP range and risking valuable worn gear. On the next review after
   * the KO hit, returns to the protection overhead for the observed style.
   */
  shouldSmite(player, state, target, profile, targetUsername, nowMs = Date.now()) {
    const pvp = state?.pvp;
    if (!player || !pvp || !target || !targetUsername || Number(profile?.confidenceTier ?? 0) < 2) {
      return false;
    }
    const smiteChance = Number(profile?.smiteUseChance ?? 0);
    if (smiteChance <= 0) {
      return false;
    }
    const S = server();
    const koThreshold = Number(profile?.specKoHpRatio ?? 0.45);
    const targetInKoRange = S.healthRatio(target) <= koThreshold;
    const koAttackNow =
      S.specialActive(player) ||
      S.specialQueued(player) ||
      pvp.lastSpecAt === nowMs ||
      (targetInKoRange && S.attackReadyIn(player, 1));
    if (!targetInKoRange || !koAttackNow) {
      pvp.smiteFlickCycle = -1;
      pvp.smiteActive = false;
      return false;
    }
    if (equipmentGrandExchangeValue(target) < VALUABLE_GEAR_VALUE) {
      pvp.smiteActive = false;
      return false;
    }
    const cycle = currentWorldCycle() ?? Math.floor(nowMs / Number(data().tickMs ?? 600));
    if (pvp.smiteFlickCycle !== cycle || pvp.smiteTargetUsername !== targetUsername) {
      pvp.smiteFlickCycle = cycle;
      pvp.smiteTargetUsername = targetUsername;
      pvp.smiteActive = Math.random() <= smiteChance;
    }
    return pvp.smiteActive === true;
  }

  /** Opponent within 1 tile or under the bot, holding a melee weapon or a melee KO / spec weapon. */
  isCloseMeleeThreat(player, target) {
    const S = server();
    if (typeof S.location !== "function") {
      return false;
    }
    const here = S.location(player);
    const there = S.location(target);
    if (!here || !there || here.z !== there.z || tileDistance(here, there) > 1) {
      return false;
    }
    const weaponId = getWeaponId(target);
    const style = classifyWeaponInterface(S.weaponInterface(target));
    if (style === "melee") {
      return true;
    }
    if (weaponId > 0 && SUPPORTED_KO_WEAPONS.includes(weaponId)) {
      const special = data().special(weaponId);
      return !special || special.style === "melee";
    }
    return false;
  }

  resolveProtectionPrayer(player, target, confidenceTier, targetMethodType = null) {
    if (!STYLES.has(targetMethodType)) {
      return null;
    }

    const S = server();
    const targetIsThreatening =
      S.target(target) === player ||
      S.attacker(target) === player ||
      S.target(player) === target ||
      S.attacker(player) === target;
    if (!targetIsThreatening && confidenceTier < 4) {
      return null;
    }

    return data().protectingPrayer(targetMethodType);
  }

  resolveOffensivePrayerPriority(state, combatType) {
    if (combatType === "ranged") {
      return RANGED_OFFENSIVE_PRAYERS;
    }
    if (combatType === "magic") {
      return MAGIC_OFFENSIVE_PRAYERS;
    }
    if (combatType === "melee") {
      return MELEE_OFFENSIVE_PRAYERS;
    }

    const preferredStyle = state?.pvp?.preferredCombatStyle;
    if (preferredStyle === "range") {
      return RANGED_OFFENSIVE_PRAYERS;
    }
    if (preferredStyle === "hybrid") {
      return HYBRID_OFFENSIVE_PRAYERS;
    }
    return MELEE_OFFENSIVE_PRAYERS;
  }

  shouldForcePrayerSync(player, state, target, nowMs, forcedCombatType = null) {
    const pvp = state?.pvp;
    if (!player || !pvp || !target) {
      return false;
    }
    if (nowMs >= Number(pvp.nextPrayerReviewAt ?? 0)) {
      return true;
    }
    if (
      STYLES.has(forcedCombatType) &&
      pvp.cachedPrayerPlayerCombatType !== forcedCombatType
    ) {
      return true;
    }
    const targetCombatType = this.resolveObservedTargetCombatType(
      state,
      target,
      nowMs,
      this.getProfile?.(state) ?? null
    );
    return pvp.cachedPrayerTargetCombatType !== targetCombatType;
  }

  forcePrayerSync(player, state, target, nowMs, profile = null) {
    if (!player || !state || !target) {
      return false;
    }
    return this.reviewPrayers(player, state, target, nowMs, profile);
  }

  drinkPrayerPotion(player, profile) {
    const S = server();
    const maxPrayer = S.maxLevel(player, "prayer");
    if (maxPrayer <= 1 ||
        S.level(player, "prayer") > Math.floor(maxPrayer * Number(profile?.restoreAtPrayerRatio ?? 0.15)) ||
        S.timerActive(player, "potion")) return false;
    const slot = S.inventory(player).findIndex((item) =>
      ["Super restore", "Prayer potion", "Sanfew serum"].includes(data().potionName(item?.id)));
    if (slot < 0) return false;
    const itemId = S.inventory(player)[slot].id;
    PvpEffects.itemAction(player, itemId, slot);
    return S.inventory(player)[slot]?.id !== itemId;
  }

  drinkStartCombatPotion(player, state) {
    const pvp = state?.pvp;
    if (!player || !pvp || pvp.startCombatPotionsReady === true) {
      return false;
    }

    const S = server();
    const usedPotionNames = pvp.startCombatPotionNames ?? [];
    const potion = S.inventory(player)
      .map((item, slot) => ({ item, slot, name: data().potionName(item?.id) }))
      .find(({ name }) => START_COMBAT_POTION_NAMES.has(name) && !usedPotionNames.includes(name));

    if (!potion) {
      pvp.startCombatPotionsReady = true;
      return false;
    }
    if (S.timerActive(player, "potion")) {
      return true;
    }

    const itemId = potion.item.id;
    const handled = PvpEffects.itemAction(player, itemId, potion.slot);
    const replaced = S.inventory(player)[potion.slot]?.id !== itemId;
    if (handled && replaced) {
      pvp.startCombatPotionNames = [...usedPotionNames, potion.name];
      return true;
    }
    return false;
  }

  tick(context) {
    const { player, state, nowMs, target } = context ?? {};
    const pvp = state?.pvp;
    if (!player || !state || !pvp || !target) {
      return "failure";
    }
    const S = server();
    this.trackOwnDamageTaken(player, state, nowMs);

    const committedToTarget =
      S.target(player) === target ||
      S.attacker(player) === target ||
      S.combatFollowing(player) === target;
    const shouldApproachTarget = committedToTarget || S.canAttack(player, target);
    if (!shouldApproachTarget) {
      clearApproachForTarget(player, target);
      pvp.nextActionAt = Math.max(Number(pvp.nextActionAt ?? 0), nowMs + 600);
      this.setPhase?.(state, this.pvpPhase?.SEEKING ?? "seeking");
      return "running";
    }

    const profile = this.getProfile?.(state) ?? null;
    const tickCycle = currentWorldCycle() ?? Math.floor(nowMs / Number(data().tickMs ?? 600));
    const targetUsername = S.name(target);
    const observedVeng = observeOpponentVengeance(
      state,
      target,
      targetUsername,
      tickCycle,
      Number(profile?.confidenceTier ?? 0)
    );
    this.reviewItemProtection(player, state, target, profile);
    if (this.drinkPrayerPotion(player, profile) || this.drinkStartCombatPotion(player, state)) {
      // Do not skip overhead prayer review on potion-sipping ticks (B17).
      this.reviewPrayers(player, state, target, nowMs, profile);
      this.setPhase?.(state, this.pvpPhase?.COMBAT ?? "combat");
      this.scheduleCombatAction?.(state, nowMs);
      return "running";
    }
    if (Number(profile?.confidenceTier ?? 0) >= 3) {
      server().measure("bot.pvp.combat_execution.prayer_flick", () =>
        this.reviewPrayers(player, state, target, nowMs, profile)
      );
    }

    // Upgrade 3 (Respect Vengeance): when Hard/Elite observed the opponent cast Vengeance
    // (client-visible anim 8316 / graphic 726), heal or step/hold off instead of swinging
    // straight into it. Strictly capped at maxStallTicks (2t Hard / 3t Elite) so fights never stall.
    const respectVengChance = Number(profile?.respectVengeanceChance ?? 0);
    if (
      observedVeng &&
      respectVengChance > 0 &&
      observedVeng.stallTicksUsed < observedVeng.maxStallTicks &&
      S.attackReadyIn(player, 1)
    ) {
      if (observedVeng.lastRollCycle !== tickCycle) {
        observedVeng.lastRollCycle = tickCycle;
        if (Math.random() < respectVengChance) {
          observedVeng.stallTicksUsed += 1;
          pvp.respectVengeanceStallCycle = tickCycle;
          if (S.healthRatio(player) < 0.9) {
            pvp.respectVengeanceHealRequested = true;
          }
          PvpEffects.stand(player);
          this.setPhase?.(state, this.pvpPhase?.COMBAT ?? "combat");
          return "running";
        }
      }
    }

    server().measure("bot.pvp.combat_execution.spec", () =>
      this.maybeUseSpecialAttack?.({
        player,
        state,
        nowMs,
        target,
        profile,
        scheduleSpecReview: this.scheduleSpecReview,
      })
    );
    const pressureResult = server().measure(
      "bot.pvp.combat_execution.pressure_script",
      () =>
        this.maybeRunPressureCombatScript?.({
          player,
          state,
          nowMs,
          target,
          profile,
          scheduleCombatAction: this.scheduleCombatAction,
          scheduleFreezeReview: this.scheduleFreezeReview,
        })
    );
    if (pressureResult?.handled === true) {
      if (
        this.shouldForcePrayerSync(
          player,
          state,
          target,
          nowMs,
          pressureResult?.forcedCombatType ?? null
        )
      ) {
        server().measure("bot.pvp.combat_execution.prayer_review", () =>
          this.forcePrayerSync(player, state, target, nowMs, profile)
        );
      }
      this.setPhase?.(state, this.pvpPhase?.COMBAT ?? "combat");
      if (nowMs >= (pvp.nextTargetReviewAt ?? 0)) {
        this.scheduleReviewTimers?.(state, nowMs);
      }
      return "running";
    }
    server().measure("bot.pvp.combat_execution.combat_sync_or_reissue", () =>
      server().measure("bot.pvp.combat_sync.switchback", () =>
        this.maybeSwitchBackToPrimaryWeapon?.({
          player,
          state,
          nowMs,
        })
      )
    );
    if (nowMs >= Number(pvp.nextPrayerReviewAt ?? 0)) {
      server().measure("bot.pvp.combat_execution.prayer_review", () =>
        this.reviewPrayers(player, state, target, nowMs, profile)
      );
    }

    if (nowMs < (pvp.nextActionAt ?? 0)) {
      this.setPhase?.(state, this.pvpPhase?.COMBAT ?? "combat");
      return "running";
    }

    server().measure("bot.pvp.combat_execution.combat_sync_or_reissue", () =>
      server().measure("bot.pvp.combat_sync.attack_reissue", () => {
        if (!S.canAttack(player, target)) {
          clearApproachForTarget(player, target);
          return;
        }

        if (S.target(player) !== target) {
          PvpEffects.attack(player, target);
        }
      })
    );

    this.setPhase?.(state, this.pvpPhase?.COMBAT ?? "combat");
    this.scheduleCombatAction?.(state, nowMs);
    if (nowMs >= (pvp.nextTargetReviewAt ?? 0)) {
      this.scheduleReviewTimers?.(state, nowMs);
    }
    return "running";
  }
}

module.exports = {
  PvpCombatExecutionNode,
  equipmentGrandExchangeValue,
  observeOpponentHabits,
  predictOpponentCombatStyle,
  observeOpponentVengeance,
  isObservedOpponentVengeanceActive,
};
