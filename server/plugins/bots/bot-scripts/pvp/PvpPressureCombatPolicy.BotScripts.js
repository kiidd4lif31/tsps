"use strict";

const PvpEffects = require("./PvpEffects.BotScripts");
const FreezeMemory = require("./FreezeMemory.BotScripts");

const { server, data, tileDistance } = require("./Game.BotScripts");
const {
  equipStyleGear,
  equipTankGear,
  resolveOffensiveSpell,
  BOW_INTERFACES,
  CROSSBOW_INTERFACES,
  getAmmoId,
  getPvpCombatSnapshot,
  getWeaponId,
  invalidatePvpCombatSnapshot,
  isRangedInterface,
  resolveInventorySlotByItemId,
  isStaffInterface,
  resolveCurrentCombatType,
} = require("./PvpCombatRuntimeCache.BotScripts");

const PRESSURE_WINDOW_TICKS = 1;
const MELEE_DISTANCE_TILES = 1;
const PRESSURE_RETRY_COOLDOWN_MS = 450;
const PRESSURE_FAILURE_COOLDOWN_MS = 300;
const FREEZE_SPELLS = Object.freeze({
  standard: "Bind",
  veteran: "Snare",
  elite: "Entangle",
});
const ICE_FREEZE_SPELLS = new Set(["Ice Barrage", "Ice Blitz", "Ice Burst", "Ice Rush"]);
const STYLES = new Set(["melee", "ranged", "magic"]);

/** Val: practice ring bot upgrades (mage swaps, potions, seeds). Null for every other bot or switch off. */
function practicePressureHook(context, phase) {
  try {
    return require("../../ValPracticeBotUpgrades.plugin").practicePressure(context, phase) ?? null;
  } catch {
    return null;
  }
}

function currentWorldCycle(nowMs) {
  const S = server();
  if (typeof S.worldCycle === "function") {
    return Number(S.worldCycle() ?? 0);
  }
  return Math.floor(nowMs / Number(data().tickMs ?? 600));
}

// The bot has no established combat style until it picks one, so callers can
// pass null: anything but a style maps to -1 (no prayer) instead of throwing.
function protectingPrayerFor(combatType) {
  return STYLES.has(combatType) ? data().protectingPrayer(combatType) : -1;
}

function getDistance(player, target) {
  const playerLoc = player ? server().location(player) : null;
  const targetLoc = target ? server().location(target) : null;
  if (!playerLoc || !targetLoc || playerLoc.z !== targetLoc.z) {
    return 99;
  }
  return tileDistance(playerLoc, targetLoc);
}

function getTargetHpRatio(target) {
  const S = server();
  return target ? S.healthRatio(target) : 0;
}

function isAttackWindowOpen(player) {
  return !!player && server().attackReadyIn(player, PRESSURE_WINDOW_TICKS);
}

function equipInventoryItem(player, slot, itemId) {
  if (!player || slot < 0 || itemId <= 0) {
    return false;
  }
  PvpEffects.equip(player, itemId, slot);
  return true;
}

function isLikelyMeleeThreat(target) {
  const targetWeapon = target ? server().weaponInterface(target) : null;
  if (!targetWeapon) {
    return false;
  }
  if (isStaffInterface(targetWeapon) || isRangedInterface(targetWeapon)) {
    return false;
  }
  return true;
}

function canUseMagicPressure(player) {
  return resolveOffensiveSpell(player) != null;
}

function shouldUseFreeze(player, profile, magicCandidate, pressureContext) {
  if (!magicCandidate || !FREEZE_SPELLS[profile?.id]) {
    return false;
  }
  if (server().spellbook(player) !== "normal") {
    return false;
  }
  if (!pressureContext?.targetLikelyMeleeThreat) {
    return false;
  }
  if (pressureContext?.targetFrozen || pressureContext?.targetFreezeImmune) {
    return false;
  }
  const chance = Number(profile?.refreezeChance ?? profile?.nextHitFreezeChance ?? profile?.freezeUseChance ?? 0);
  return chance > 0 && Math.random() <= chance;
}

function tryTeleblockFleeingTarget(player, target, state, profile, pressureContext, nowMs) {
  const tbChance = Number(profile?.teleblockFleeingChance ?? 0);
  if (tbChance <= 0) return false;
  const S = server();
  if (S.spellbook(player) !== "normal") return false;
  if (typeof S.canCast === "function" && !S.canCast(player, "Teleblock")) return false;
  const fleeing = Number(pressureContext?.distance ?? 0) >= 3 || Number(pressureContext?.targetHpRatio ?? 1) <= 0.35;
  if (!fleeing) return false;
  const targetName = String(S.name(target) ?? "").toLowerCase();
  const blockedUntil = Number(state?.pvp?.teleblockedTargets?.[targetName] ?? 0);
  if (blockedUntil > nowMs) return false;
  if (Math.random() > tbChance) return false;

  PvpEffects.castOn(player, target, "Teleblock");
  if (state?.pvp) {
    state.pvp.lastTeleblockAt = nowMs;
    state.pvp.teleblockedTargets ??= {};
    if (targetName) {
      state.pvp.teleblockedTargets[targetName] = nowMs + 300_000;
    }
  }
  return true;
}

function buildPressureContext(player, target, state) {
  const S = server();
  const targetPrayers = target ? S.overheadPrayers(target) : [];
  let currentCombatType = null;
  const runtimeSnapshot = state?.pvp?.runtimeCombatSnapshot?.snapshot ?? null;
  if (runtimeSnapshot?.currentCombatType != null) {
    currentCombatType = runtimeSnapshot.currentCombatType;
  } else {
    currentCombatType = resolveCurrentCombatType(
      player,
      S.weaponInterface(player),
      getWeaponId(player)
    );
  }
  return {
    targetPrayers,
    targetHpRatio: getTargetHpRatio(target),
    distance: getDistance(player, target),
    preferredStyle: state?.pvp?.preferredCombatStyle,
    targetFrozen: !!target && S.frozen(target),
    targetFreezeImmune: !!target && FreezeMemory.freezeImmune(target),
    targetLikelyMeleeThreat: isLikelyMeleeThreat(target),
    magicPressureAvailable: canUseMagicPressure(player),
    currentCombatType,
  };
}

function isCurrentStyleAlreadyGoodEnough(pressureContext) {
  if (!pressureContext) {
    return false;
  }
  const currentCombatType = pressureContext.currentCombatType;
  if (!STYLES.has(currentCombatType)) {
    return false;
  }
  const targetPrayers = pressureContext.targetPrayers ?? [];
  if (targetPrayers[data().protectingPrayer(currentCombatType)] === true) {
    return false;
  }

  const distance = Number(pressureContext.distance ?? 99);
  if (currentCombatType === "melee") {
    return distance <= MELEE_DISTANCE_TILES;
  }
  if (currentCombatType === "ranged") {
    return distance > MELEE_DISTANCE_TILES;
  }
  if (currentCombatType === "magic") {
    if (
      pressureContext.targetLikelyMeleeThreat &&
      !pressureContext.targetFrozen &&
      !pressureContext.targetFreezeImmune
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function scoreCandidate(candidate, state, profile, pressureContext) {
  if (!candidate) {
    return Number.NEGATIVE_INFINITY;
  }
  const targetPrayers = pressureContext?.targetPrayers ?? [];
  const targetHpRatio = Number(pressureContext?.targetHpRatio ?? 1);
  const distance = Number(pressureContext?.distance ?? 99);
  const preferredStyle = pressureContext?.preferredStyle ?? state?.pvp?.preferredCombatStyle;
  let score = candidate.current ? 0.35 : 0.2;

  if (candidate.combatType === "magic" && pressureContext?.magicPressureAvailable !== true) {
    return Number.NEGATIVE_INFINITY;
  }

  try {
    const protectingPrayer = data().protectingPrayer(candidate.combatType);
    if (targetPrayers[protectingPrayer] === true) {
      score -= 1.6;
    } else {
      score += 0.9;
    }
  } catch (_error) {
    score += 0.2;
  }

  if (
    (candidate.combatType === "magic" && preferredStyle === "hybrid") ||
    (candidate.combatType === "ranged" && preferredStyle === "range") ||
    (candidate.combatType === "melee" && preferredStyle === "melee")
  ) {
    score += 0.12;
  }

  if (candidate.combatType === "melee") {
    if (distance <= MELEE_DISTANCE_TILES) {
      score += 0.95;
    } else {
      score -= 1.1;
    }
    if (targetHpRatio <= Number(profile?.nextHitMeleeFinisherHpRatio ?? profile?.specKoHpRatio ?? 0.45) &&
        targetPrayers[protectingPrayerFor("melee")] !== true) {
      score += 0.95;
    }
    if (pressureContext?.targetFrozen) {
      score += 0.2;
    }
  } else if (candidate.combatType === "ranged") {
    if (distance > MELEE_DISTANCE_TILES) {
      score += 0.65;
    }
    if (pressureContext?.targetFrozen) {
      score += 0.55;
    }
    if (!candidate.ammo && (BOW_INTERFACES.has(candidate.weaponInterface) || CROSSBOW_INTERFACES.has(candidate.weaponInterface))) {
      score -= 2;
    }
  } else if (candidate.combatType === "magic") {
    if (pressureContext?.targetLikelyMeleeThreat) {
      score += 0.45;
    }
    if (!pressureContext?.targetFrozen && !pressureContext?.targetFreezeImmune) {
      const refreezeBonus = Number(profile?.refreezeChance ?? 0) > 0 ? 0.65 : 0.25;
      score += refreezeBonus;
    }
  }

  return score;
}

function chooseBestCandidate(candidates, state, profile, pressureContext) {
  const valid = [...candidates.values()].filter(
    (c) => scoreCandidate(c, state, profile, pressureContext) > Number.NEGATIVE_INFINITY
  );
  if (!valid.length) return null;

  const targetPrayers = pressureContext?.targetPrayers ?? [];
  const offPrayer = valid.filter((c) => targetPrayers[protectingPrayerFor(c.combatType)] !== true);
  const accuracy = Number(profile?.offPrayerAccuracy ?? 0.7);

  let pool = valid;
  if (offPrayer.length > 0 && Math.random() <= accuracy) {
    pool = offPrayer;
  } else if (offPrayer.length > 0 && valid.length > 1) {
    // Missed the off-prayer read: pick randomly among available styles.
    return valid[Math.floor(Math.random() * valid.length)];
  }

  let bestCandidate = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const candidate of pool) {
    const score = scoreCandidate(candidate, state, profile, pressureContext);
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }
  return bestCandidate;
}

function maybeEquipCandidate(player, candidate, state, profile = null) {
  if (!candidate) {
    return false;
  }
  let switchedCount = 0;
  const weaponSlot = resolveInventorySlotByItemId(
    player,
    candidate.weaponId,
    state?.pvp?.runtimeCombatSnapshot?.snapshot ?? null,
    candidate.slot
  );
  if (weaponSlot >= 0 && getWeaponId(player) !== candidate.weaponId) {
    equipInventoryItem(player, weaponSlot, candidate.weaponId);
    invalidatePvpCombatSnapshot(state);
    switchedCount += 1;
  }
  const ammoId = candidate.ammo?.ammoId ?? candidate.ammo?.itemId ?? -1;
  const ammoSlot = resolveInventorySlotByItemId(
    player,
    ammoId,
    state?.pvp?.runtimeCombatSnapshot?.snapshot ?? null,
    candidate.ammo?.slot ?? -1
  );
  if (
    candidate.ammo &&
    ammoSlot >= 0 &&
    getAmmoId(player) !== (candidate.ammo.ammoId ?? candidate.ammo.itemId)
  ) {
    equipInventoryItem(player, ammoSlot, candidate.ammo.ammoId ?? candidate.ammo.itemId);
    invalidatePvpCombatSnapshot(state);
  }
  if (getWeaponId(player) !== candidate.weaponId) return false;
  const maxSwitches = Number(profile?.maxGearSwitches);
  const gearChanged = equipStyleGear(player, candidate.combatType, {
    maxSwitches: Number.isFinite(maxSwitches) && maxSwitches > 0 ? maxSwitches : undefined,
    alreadySwitched: switchedCount,
  });
  if (gearChanged) invalidatePvpCombatSnapshot(state);
  return true;
}

/**
 * Between-hit NH techniques:
 * 1. Tank gear camping (Hard 50%, Elite 90%): swap to defensive body/legs/shield after attacking.
 * 2. Fake switches (Medium 6%, Hard 20%, Elite 35%): 2-3 ticks before the next attack, equip an
 *    off-style weapon to bait the opponent's overhead, then switch to the real style on the attack tick.
 */
function maybeDoBetweenHitActions(player, state, target, profile, nowMs) {
  const pvp = state?.pvp;
  if (!player || !pvp || !target || !profile) return false;
  const S = server();
  const delay = typeof S.attackDelay === "function" ? Number(S.attackDelay(player) ?? 0) : 0;
  if (delay < 2) return false;

  const cycle = currentWorldCycle(nowMs);

  // 1. Fake switch 2-3 ticks before attack is ready
  const fakeChance = Number(profile?.fakeSwitchChance ?? 0);
  if (fakeChance > 0 && delay >= 2 && delay <= 3 && pvp.lastFakeSwitchCycle !== cycle) {
    pvp.lastFakeSwitchCycle = cycle;
    if (Math.random() < fakeChance) {
      const snapshot = getPvpCombatSnapshot(player, state, nowMs);
      const currentWeaponId = getWeaponId(player);
      const fakeOptions = [...(snapshot?.styleCandidatesByType?.values() ?? [])].filter(
        (c) => c && c.weaponId > 0 && c.weaponId !== currentWeaponId
      );
      if (fakeOptions.length > 0) {
        const fakeCandidate = fakeOptions[Math.floor(Math.random() * fakeOptions.length)];
        const slot = resolveInventorySlotByItemId(player, fakeCandidate.weaponId, snapshot, fakeCandidate.slot);
        if (slot >= 0 && equipInventoryItem(player, slot, fakeCandidate.weaponId)) {
          invalidatePvpCombatSnapshot(state);
          pvp.fakeSwitchActive = true;
          pvp.lastFakeSwitchAt = nowMs;
          return true;
        }
      }
    }
  }

  // 2. Tank camping between hits (Upgrade 5: matched to the opponent's expected attack style)
  const tankChance = Number(profile?.tankBetweenHitsChance ?? 0);
  if (tankChance > 0 && pvp.lastTankCampCycle !== cycle) {
    pvp.lastTankCampCycle = cycle;
    if (Math.random() < tankChance) {
      const maxTank = Math.min(3, Math.max(1, Number(profile?.maxGearSwitches ?? 3)));
      const expectedStyle =
        pvp.predictedTargetCombatType ??
        pvp.observedPrayerTargetCombatType ??
        resolveCurrentCombatType(target, S.weaponInterface(target), getWeaponId(target));
      if (equipTankGear(player, { maxSwitches: maxTank, expectedStyle })) {
        invalidatePvpCombatSnapshot(state);
        return true;
      }
    }
  }

  return false;
}

function tryQueuedSpecialAttack(player, target) {
  if (!player || !target) {
    return false;
  }
  const graniteQueued = server().specialQueued(player);
  if (!server().specialActive(player) && !graniteQueued) {
    return false;
  }
  PvpEffects.attack(player, target);
  return true;
}

function executePressureStyle(player, target, candidate, state, profile, nowMs) {
  if (!player || !candidate) {
    return false;
  }
  if (!maybeEquipCandidate(player, candidate, state, profile)) {
    return false;
  }
  if (candidate.combatType === "magic") {
    const spell = resolveOffensiveSpell(player);
    if (!spell) return false;
    if (isStaffInterface(server().weaponInterface(player))) {
      PvpEffects.autocast(player, spell);
    }
    PvpEffects.castOn(player, target, spell);
    if (ICE_FREEZE_SPELLS.has(spell)) {
      FreezeMemory.recordFreeze(target, spell, nowMs);
    }
  } else {
    server().client(player).sendSetAutocast(null);
    PvpEffects.attack(player, target);
  }
  if (state?.pvp) {
    state.pvp.fakeSwitchActive = false;
  }
  return true;
}

function schedulePressureCheck(state, nowMs, delayMs) {
  if (!state?.pvp) {
    return false;
  }
  state.pvp.nextPressureCheckAt = nowMs + Math.max(100, Math.floor(delayMs));
  return true;
}

function maybeRunPressureCombatScript(context) {
  const {
    player,
    state,
    target,
    nowMs,
    profile,
    scheduleCombatAction,
    scheduleFreezeReview,
  } = context ?? {};
  const pvp = state?.pvp;
  if (!player || !target || !pvp || !profile) {
    return { handled: false, forcedCombatType: null };
  }
  const cycle = currentWorldCycle(nowMs);
  // Upgrade 2 & 3 coordination: hold normal pressure hit on a 1-tick delayed KO spec or Vengeance stall tick.
  if (pvp.specDelayActiveCycle === cycle || pvp.respectVengeanceStallCycle === cycle) {
    return { handled: true, forcedCombatType: null };
  }

  if (!isAttackWindowOpen(player)) {
    pvp.pressureAttackReviewed = false;
    const betweenResult = practicePressureHook(context, "between");
    if (betweenResult?.handled) return betweenResult;
    maybeDoBetweenHitActions(player, state, target, profile, nowMs);
    return { handled: false, forcedCombatType: null };
  }
  // Val: practice Elite rechecks its queued attack until the attack actually fires.
  if (pvp.profileId === "elite") {
    let elite = false;
    try {
      elite = require("../../ValPracticeBotUpgrades.plugin").isPracticeElite(player, state);
    } catch {}
    if (elite) {
      const result = practicePressureHook(context, "attack");
      if (result) {
        pvp.lastPressureScriptAt = nowMs;
        scheduleCombatAction?.(state, nowMs);
        return result;
      }
    }
  }
  // Val: practice ring mage swaps decide once per attack opportunity, before the pressure cooldown.
  if (!pvp.pressureAttackReviewed && pvp.lastSpecAt !== nowMs) {
    const practiceResult = practicePressureHook(context, "attack");
    if (practiceResult) {
      pvp.lastPressureScriptAt = nowMs;
      schedulePressureCheck(state, nowMs, PRESSURE_RETRY_COOLDOWN_MS);
      scheduleCombatAction?.(state, nowMs);
      return practiceResult;
    }
  }
  // Hold the selected setup until this attack opportunity has passed. This also
  // prevents repeated rolls while chasing or waiting for a clear attack tile.
  if (pvp.pressureAttackReviewed || pvp.lastSpecAt === nowMs) {
    return { handled: true, forcedCombatType: null };
  }
  if (nowMs < Number(pvp.nextPressureCheckAt ?? 0)) {
    return { handled: false, forcedCombatType: null };
  }

  const queuedSpecialHandled = server().measure(
    "bot.pvp.pressure_script.queued_special",
    () => tryQueuedSpecialAttack(player, target)
  );
  if (queuedSpecialHandled) {
    pvp.lastPressureScriptAt = nowMs;
    schedulePressureCheck(state, nowMs, PRESSURE_RETRY_COOLDOWN_MS);
    scheduleCombatAction?.(state, nowMs);
    const combatSnapshot = getPvpCombatSnapshot(player, state, nowMs);
    return {
      handled: true,
      forcedCombatType:
        combatSnapshot?.currentCombatType ??
        resolveCurrentCombatType(player, server().weaponInterface(player), getWeaponId(player)),
    };
  }

  const cooldownMs = Math.max(200, Number(profile?.nextHitScriptCooldownMs ?? 450));
  if (nowMs < Number(pvp.lastPressureScriptAt ?? 0) + cooldownMs) {
    return { handled: false, forcedCombatType: null };
  }
  pvp.pressureAttackReviewed = true;
  if (Math.random() > Number(profile?.nextHitScriptChance ?? 1)) {
    schedulePressureCheck(state, nowMs, PRESSURE_FAILURE_COOLDOWN_MS);
    return { handled: false, forcedCombatType: null };
  }

  const combatSnapshot = server().measure("bot.pvp.pressure_script.snapshot", () =>
    getPvpCombatSnapshot(player, state, nowMs)
  );
  const candidates = new Map(combatSnapshot?.styleCandidatesByType);
  const pressureContext = server().measure("bot.pvp.pressure_script.context", () =>
    buildPressureContext(player, target, state)
  );
  // Upgrade 6 (Anti-baiting): track rapid opponent overhead flicking so flicking between
  // prayers every tick can never trap the bot in a switch loop or stop it from attacking.
  const targetUsername = server().name(target);
  const overheadKey =
    (pressureContext.targetPrayers[data().protectingPrayer("melee")] ? "m" : "") +
    (pressureContext.targetPrayers[data().protectingPrayer("ranged")] ? "r" : "") +
    (pressureContext.targetPrayers[data().protectingPrayer("magic")] ? "g" : "");
  let ohTrack = pvp.targetOverheadTrack;
  if (!ohTrack || ohTrack.targetUsername !== targetUsername) {
    ohTrack = { targetUsername, lastKey: overheadKey, changeCycles: [] };
    pvp.targetOverheadTrack = ohTrack;
  } else if (ohTrack.lastKey !== overheadKey) {
    ohTrack.lastKey = overheadKey;
    ohTrack.changeCycles.push(cycle);
    while (ohTrack.changeCycles.length > 0 && cycle - ohTrack.changeCycles[0] > 3) {
      ohTrack.changeCycles.shift();
    }
  }
  const rapidOverheadFlick = ohTrack.changeCycles.length >= 2;
  if (!pressureContext.magicPressureAvailable) candidates.delete("magic");
  if (candidates.size > 1) pressureContext.preferredStyle = "hybrid";

  // Teleblock fleeing targets (Normal spellbook)
  if (tryTeleblockFleeingTarget(player, target, state, profile, pressureContext, nowMs)) {
    pvp.lastPressureScriptAt = nowMs;
    schedulePressureCheck(state, nowMs, PRESSURE_RETRY_COOLDOWN_MS);
    scheduleCombatAction?.(state, nowMs);
    return { handled: true, forcedCombatType: "magic" };
  }

  const meleeFinisher =
    pressureContext.targetHpRatio <= Number(profile.nextHitMeleeFinisherHpRatio ?? profile.specKoHpRatio ?? 0.45) &&
    (pressureContext.distance <= MELEE_DISTANCE_TILES || !server().frozen(player)) &&
    pressureContext.targetPrayers[data().protectingPrayer("melee")] !== true
      ? candidates.get("melee")
      : null;
  if (
    !meleeFinisher &&
    candidates.size < 2 &&
    pressureContext.currentCombatType !== "magic" &&
    pressureContext.preferredStyle !== "hybrid" &&
    server().measure("bot.pvp.pressure_script.fast_keep_style", () =>
      isCurrentStyleAlreadyGoodEnough(pressureContext)
    )
  ) {
    schedulePressureCheck(state, nowMs, PRESSURE_RETRY_COOLDOWN_MS);
    return {
      handled: false,
      forcedCombatType: pressureContext?.currentCombatType ?? null,
    };
  }
  const magicCandidate = candidates.get("magic") ?? null;
  const tickMs = Number(data().tickMs ?? 600);
  const styleSwitchEveryTicks = Math.max(1, Number(profile?.styleSwitchEveryTicks ?? 4));
  // Hard/Elite (4 ticks) can switch every 4-tick attack; Medium (5) ~every attack; Easy (6) slower.
  const switchIntervalMs = Math.max(0, (styleSwitchEveryTicks - 1) * tickMs);
  const canSwitchStyle =
    pvp.fakeSwitchActive === true ||
    nowMs >= Number(pvp.lastStyleSwitchAt ?? 0) + switchIntervalMs;

  const shouldFreeze = canSwitchStyle && server().measure("bot.pvp.pressure_script.freeze_check", () =>
    shouldUseFreeze(player, profile, magicCandidate, pressureContext)
  );
  if (shouldFreeze) {
    if (
      server().measure("bot.pvp.pressure_script.freeze_cast", () =>
        maybeEquipCandidate(player, magicCandidate, state, profile)
      )
    ) {
      const spell = FREEZE_SPELLS[profile.id];
      PvpEffects.castOn(player, target, spell);
      FreezeMemory.recordFreeze(target, spell, nowMs);
      pvp.lastStyleSwitchAt = nowMs;
      pvp.lastFreezeAt = nowMs;
      pvp.lastPressureScriptAt = nowMs;
      pvp.fakeSwitchActive = false;
      schedulePressureCheck(state, nowMs, PRESSURE_RETRY_COOLDOWN_MS);
      scheduleCombatAction?.(state, nowMs);
      scheduleFreezeReview?.(state, nowMs);
      return { handled: true, forcedCombatType: "magic" };
    }
  }

  let bestCandidate = server().measure("bot.pvp.pressure_script.choose_candidate", () =>
    meleeFinisher ?? chooseBestCandidate(candidates, state, profile, pressureContext)
  );
  const currentCandidate = [...candidates.values()].find((candidate) => candidate.current);
  if (currentCandidate && bestCandidate && bestCandidate !== currentCandidate && !canSwitchStyle) {
    bestCandidate = currentCandidate;
  }
  if (!bestCandidate) {
    schedulePressureCheck(state, nowMs, PRESSURE_FAILURE_COOLDOWN_MS);
    return { handled: false, forcedCombatType: null };
  }
  if (bestCandidate.combatType !== pressureContext.currentCombatType && !meleeFinisher && !pvp.fakeSwitchActive) {
    const currentProtected = pressureContext.targetPrayers[
      protectingPrayerFor(pressureContext.currentCombatType)
    ] === true;
    const candidateProtected = pressureContext.targetPrayers[
      protectingPrayerFor(bestCandidate.combatType)
    ] === true;
    const switchChance = Math.min(0.995,
      Number(profile?.offPrayerAccuracy ?? profile?.nextHitStyleSwitchChance ?? profile?.switchChance ?? 0.5) +
      (currentProtected && !candidateProtected ? 0.1 : 0));
    if (Math.random() > switchChance) {
      // Upgrade 6: never stall attacking when a style switch roll misses or opponent flicks overheads;
      // commit and attack with the current style instead.
      if (currentCandidate) {
        bestCandidate = currentCandidate;
      } else if (!rapidOverheadFlick) {
        schedulePressureCheck(state, nowMs, PRESSURE_FAILURE_COOLDOWN_MS);
        return { handled: false, forcedCombatType: null };
      }
    }
  }
  if (
    !server().measure("bot.pvp.pressure_script.execute_style", () =>
      executePressureStyle(player, target, bestCandidate, state, profile, nowMs)
    )
  ) {
    schedulePressureCheck(state, nowMs, PRESSURE_FAILURE_COOLDOWN_MS);
    return { handled: false, forcedCombatType: null };
  }

  if (bestCandidate.combatType !== pressureContext.currentCombatType) pvp.lastStyleSwitchAt = nowMs;
  pvp.lastPressureScriptAt = nowMs;
  schedulePressureCheck(state, nowMs, PRESSURE_RETRY_COOLDOWN_MS);
  scheduleCombatAction?.(state, nowMs);
  return { handled: true, forcedCombatType: bestCandidate.combatType };
}

module.exports = {
  chooseBestCandidate,
  maybeDoBetweenHitActions,
  maybeRunPressureCombatScript,
  tryTeleblockFleeingTarget,
};
