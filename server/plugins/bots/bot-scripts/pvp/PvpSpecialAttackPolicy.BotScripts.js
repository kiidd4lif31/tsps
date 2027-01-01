"use strict";

const PvpEffects = require("./PvpEffects.BotScripts");

const { equipStyleGear } = require("./PvpCombatRuntimeCache.BotScripts");

const { getPvpProfile } = require("./PvpAssignment.BotScripts");
const { randomInRange, server, data, tileDistance } = require("./Game.BotScripts");
const {
  getAmmoId,
  getPvpCombatSnapshot,
  getWeaponId,
  invalidatePvpCombatSnapshot,
  resolveInventorySlotByItemId,
  START_COMBAT_POTION_NAMES,
  SUPPORTED_SPEC_WEAPONS,
  SUPPORTED_KO_WEAPONS,
  COMBAT_ITEM_IDS,
} = require("./PvpCombatRuntimeCache.BotScripts");

const SAFE_FAKE_EAT_POTIONS = new Set(["Super restore", "Sanfew serum", ...START_COMBAT_POTION_NAMES]);
const SPEC_DECEPTION_COOLDOWN_MIN_TICKS = 12;
const SPEC_DECEPTION_COOLDOWN_MAX_TICKS = 20;

function currentWorldCycle(nowMs = Date.now()) {
  const S = server();
  if (typeof S.worldCycle === "function") return Number(S.worldCycle() ?? 0);
  return Math.floor(nowMs / Number(data().tickMs ?? 600));
}

function findSafeFakeEatPotionSlot(player) {
  const S = server();
  const items = S.inventory(player) ?? [];
  for (let slot = 0; slot < items.length; slot += 1) {
    const item = items[slot];
    if (!item || item.id <= 0) continue;
    const potName = data().potionName(item.id);
    // Never sip a Saradomin brew as a pot-trick right before a KO spec (drains combat stats).
    if (potName && SAFE_FAKE_EAT_POTIONS.has(potName)) {
      return { slot, itemId: item.id, name: potName };
    }
  }
  return null;
}

/**
 * Upgrade 2: Occasional 1-tick delayed attack or pot-trick fake-eat before a KO spec (Hard/Elite).
 * Strictly gated: only when bot's own HP is safe, opponent is not holding a KO spec threat,
 * bot is not retreating, and on a 12-20 tick cooldown so it never looks like lag.
 * Returns { hold: boolean, releaseNow: boolean }.
 */
function maybePlanSpecDeception(player, target, state, profile, nowMs) {
  const pvp = state?.pvp;
  if (!player || !target || !pvp || !profile) return { hold: false, releaseNow: false };
  const S = server();
  const cycle = currentWorldCycle(nowMs);
  const targetUsername = typeof S.name === "function" ? S.name(target) : null;

  const pending = pvp.pendingDelayedSpec;
  if (pending) {
    if (
      pending.targetUsername !== targetUsername ||
      pvp.retreat ||
      cycle > pending.expiresCycle
    ) {
      pvp.pendingDelayedSpec = null;
      return { hold: false, releaseNow: false };
    }
    if (cycle < pending.readyCycle) {
      pvp.specDelayActiveCycle = cycle;
      return { hold: true, releaseNow: false };
    }
    // Ready: clear and fire the KO spec immediately without chaining another delay.
    pvp.pendingDelayedSpec = null;
    pvp.specDelayActiveCycle = -1;
    return { hold: false, releaseNow: true };
  }

  const delayChance = Number(profile?.specDelayChance ?? 0);
  const fakeEatChance = Number(profile?.specFakeEatChance ?? 0);
  if (delayChance <= 0 && fakeEatChance <= 0) return { hold: false, releaseNow: false };
  if (pvp.retreat) return { hold: false, releaseNow: false };
  if (cycle < Number(pvp.nextSpecDeceptionCycle ?? 0)) return { hold: false, releaseNow: false };

  // Safety gate: only deceive when own HP is safely at or above safeHpRatio and target is not holding a KO weapon.
  const ownHpRatio = Number(S.healthRatio(player) ?? 0);
  const safeHpRatio = Number(profile?.safeHpRatio ?? profile?.eatAtHpRatio ?? 0.7);
  if (ownHpRatio < safeHpRatio) return { hold: false, releaseNow: false };
  const targetWeaponId = getWeaponId(target);
  if (targetWeaponId > 0 && SUPPORTED_KO_WEAPONS.includes(targetWeaponId)) {
    return { hold: false, releaseNow: false };
  }

  if (pvp.lastSpecDeceptionRollCycle === cycle) return { hold: false, releaseNow: false };
  pvp.lastSpecDeceptionRollCycle = cycle;

  // Try pot-trick fake-eat first (sip a safe non-brew potion so the drink animation masks the upcoming spec)
  const potionBlocked = typeof S.timerActive === "function" ? S.timerActive(player, "potion") : false;
  if (fakeEatChance > 0 && !potionBlocked && Math.random() < fakeEatChance) {
    const pot = findSafeFakeEatPotionSlot(player);
    if (pot) {
      PvpEffects.itemAction(player, pot.itemId, pot.slot);
      pvp.pendingDelayedSpec = {
        targetUsername,
        readyCycle: cycle + 1,
        expiresCycle: cycle + 2,
        kind: "pot_trick",
      };
      pvp.specDelayActiveCycle = cycle;
      pvp.lastSpecFakeEatAt = nowMs;
      pvp.nextSpecDeceptionCycle =
        cycle + randomInRange(SPEC_DECEPTION_COOLDOWN_MIN_TICKS, SPEC_DECEPTION_COOLDOWN_MAX_TICKS);
      return { hold: true, releaseNow: false };
    }
  }

  // Otherwise try a rare 1-tick calculated delay before the KO spec
  if (delayChance > 0 && Math.random() < delayChance) {
    pvp.pendingDelayedSpec = {
      targetUsername,
      readyCycle: cycle + 1,
      expiresCycle: cycle + 2,
      kind: "delay",
    };
    pvp.specDelayActiveCycle = cycle;
    pvp.lastSpecDelayAt = nowMs;
    pvp.nextSpecDeceptionCycle =
      cycle + randomInRange(SPEC_DECEPTION_COOLDOWN_MIN_TICKS, SPEC_DECEPTION_COOLDOWN_MAX_TICKS);
    return { hold: true, releaseNow: false };
  }

  return { hold: false, releaseNow: false };
}

const POST_SPEC_SWITCHBACK_DELAY_MIN_MS = 700;
const POST_SPEC_SWITCHBACK_DELAY_MAX_MS = 1300;
const ONE_TICK_ATTACK_WINDOW_TICKS = 2;
const ONE_TICK_FAST_CHECK_COOLDOWN_MS = 450;
const SWITCHBACK_RETRY_COOLDOWN_MS = 450;
const PRESSURE_DAMAGE_WINDOW_MS = 6000;
const GMAUL_STACK_WINDOW_MS = 1200;
// A bot that pulls its KO weapon out keeps it only while a KO looks possible; after
// this long without the fight ending it stows the weapon and goes back to the main
// DPS weapon (issue #441).
const SPEC_WEAPON_HOLD_MIN_MS = 15000;
const SPEC_WEAPON_HOLD_MAX_MS = 20000;

function markSpecUsed(pvp, nowMs) {
  pvp.lastSpecAt = nowMs;
  pvp.specSwitchbackAt =
    nowMs + randomInRange(POST_SPEC_SWITCHBACK_DELAY_MIN_MS, POST_SPEC_SWITCHBACK_DELAY_MAX_MS);
  pvp.nextSwitchbackCheckAt = pvp.specSwitchbackAt;
}

/**
 * Tracks how long the bot has been holding a non-primary spec weapon and returns true
 * once it should give up and stow it. Call every combat tick before switching back.
 */
function trackSpecWeaponHold(pvp, player, nowMs) {
  const currentWeaponId = getWeaponId(player);
  const primaryWeaponId = Number(pvp?.generatedPrimaryWeaponId ?? -1);
  const holdingSpecWeapon =
    currentWeaponId > 0 &&
    currentWeaponId !== primaryWeaponId &&
    SUPPORTED_KO_WEAPONS.includes(currentWeaponId);
  if (!holdingSpecWeapon) {
    pvp.heldSpecWeaponId = 0;
    pvp.specWeaponStowAt = 0;
    return false;
  }
  if (pvp.heldSpecWeaponId !== currentWeaponId) {
    pvp.heldSpecWeaponId = currentWeaponId;
    pvp.specWeaponStowAt = nowMs + randomInRange(SPEC_WEAPON_HOLD_MIN_MS, SPEC_WEAPON_HOLD_MAX_MS);
    return false;
  }
  return nowMs >= Number(pvp.specWeaponStowAt ?? 0);
}

// A special is sdk.data.special's record: { style, drain, strengthMultiplier, finisherDamageMultiplier }.
function getSpecialForWeaponId(weaponId) {
  return data().special(weaponId);
}

function getOwnHpRatio(player) {
  const current = Math.max(0, server().hitpoints(player));
  const max = Math.max(1, server().maxLevel(player, "hitpoints"));
  return current / max;
}

function isSpecFinisher(player, target, state, special, weaponId, profile = null) {
  if (!special || !target) return false;
  const S = server();
  const targetRatio = S.healthRatio(target);
  if (targetRatio <= 0) return false;

  const resolvedProfile = profile ?? (state?.pvp ? getPvpProfile(state.pvp.profileId) : null);
  const koRatio = Number(resolvedProfile?.specKoHpRatio ?? 0);
  if (koRatio > 0 && targetRatio <= koRatio) {
    return true;
  }

  // The target's hitpoints as a player judges them: its health bar times a hitpoints level like its own.
  const hp = Math.ceil(targetRatio * Math.max(1, S.maxLevel(player, "hitpoints")));
  if (hp === 0) return false;
  const type = special.style;
  const bonusIndex = type === "melee" ? 0 : type === "ranged" ? 1 : 2;
  const weapon = data().item(weaponId);
  const bonusFor = (id) => id > 0 ? Number(data().item(id)?.bonuses?.[10 + bonusIndex] ?? 0) : 0;
  const currentBonus = S.strengthBonus(player, type);
  let projectedBonus = currentBonus;
  if (getWeaponId(player) !== weaponId) {
    projectedBonus += bonusFor(weaponId) - bonusFor(getWeaponId(player));
    if (weapon?.twoHanded) projectedBonus -= bonusFor(S.equipment(player)[data().slots.shield]?.id ?? -1);
  }
  const ammoId = Number(state?.pvp?.generatedSpecAmmoId ?? -1);
  if (type === "ranged" && ammoId > 0) {
    projectedBonus += bonusFor(ammoId) - bonusFor(getAmmoId(player));
  }
  let maxHit;
  if (type === "magic") {
    if (weaponId !== COMBAT_ITEM_IDS.magicFinisherWeapon) return false;
    maxHit = S.maxHit(player, "volatile") * (1 + projectedBonus / 100);
  } else {
    const base = S.maxHit(player, type);
    maxHit = Math.max(0, (base - 0.5) * Math.max(0, projectedBonus + 64) /
      Math.max(1, currentBonus + 64) + 0.5) * special.strengthMultiplier;
  }
  maxHit *= special.finisherDamageMultiplier;
  return hp <= Math.floor(maxHit * 0.75);
}

function canUseOneTickProfile(profile) {
  return Number(profile?.oneTickUseChance ?? 0) > 0;
}

function isWithinMeleeRange(player, target) {
  const playerLoc = player ? server().location(player) : null;
  const targetLoc = target ? server().location(target) : null;
  if (!playerLoc || !targetLoc) {
    return false;
  }
  if (playerLoc.z !== targetLoc.z) {
    return false;
  }
  return tileDistance(playerLoc, targetLoc) <= 1;
}

function resolveInventoryWeapon(player, weaponId, snapshot = null) {
  if (!player || !Number.isInteger(weaponId) || weaponId <= 0) {
    return null;
  }
  const slot = resolveInventorySlotByItemId(player, weaponId, snapshot);
  if (slot < 0) {
    return null;
  }
  return {
    weaponId,
    slot,
    special: getSpecialForWeaponId(weaponId),
  };
}

function resolveInventorySpecWeapon(player, state, snapshot = null) {
  const cachedPreferred = snapshot?.preferredSpecCandidate ?? null;
  const preferredSlot = resolveInventorySlotByItemId(
    player,
    cachedPreferred?.weaponId ?? -1,
    snapshot,
    cachedPreferred?.slot ?? -1
  );
  if (preferredSlot >= 0) {
    return {
      weaponId: cachedPreferred.weaponId,
      slot: preferredSlot,
      special: getSpecialForWeaponId(cachedPreferred.weaponId),
    };
  }
  const cachedFallback = snapshot?.fallbackSpecCandidate ?? null;
  const fallbackSlot = resolveInventorySlotByItemId(
    player,
    cachedFallback?.weaponId ?? -1,
    snapshot,
    cachedFallback?.slot ?? -1
  );
  if (fallbackSlot >= 0) {
    return {
      weaponId: cachedFallback.weaponId,
      slot: fallbackSlot,
      special: getSpecialForWeaponId(cachedFallback.weaponId),
    };
  }
  if (!player) {
    return null;
  }
  for (const weaponId of SUPPORTED_SPEC_WEAPONS) {
    const slot = resolveInventorySlotByItemId(player, weaponId);
    if (slot >= 0) {
      return { weaponId, slot, special: getSpecialForWeaponId(weaponId) };
    }
  }
  return null;
}

function shouldPressureSpec(player, state, profile, nowMs = Date.now()) {
  const ownHpRatio = getOwnHpRatio(player);
  if (ownHpRatio > Number(profile?.specPressureHpRatio ?? 0.3)) {
    return false;
  }
  const lastTaken = Number(state?.pvp?.lastDamageTakenAt ?? 0);
  return lastTaken > 0 && nowMs - lastTaken <= PRESSURE_DAMAGE_WINDOW_MS;
}

function canSpecTarget(player, target, special) {
  if (!target || !special) return false;
  const S = server();
  if (S.healthRatio(target) <= 0) return false;
  const protection = data().protectingPrayer(special.style);
  return !S.prayerActive(target, protection) && S.specialEnergy(player) >= special.drain;
}

/**
 * v2 spec discipline: a KO spec thrown while brewed down (the spec style's stats below base)
 * hits far weaker, so Medium / Hard / Elite hold the spec until a Super restore brings them back.
 */
function isBrewedDownForSpec(player, special) {
  const S = server();
  const style = special?.style ?? "melee";
  const stats = style === "ranged" ? ["ranged"] : style === "magic" ? ["magic"] : ["attack", "strength"];
  for (const stat of stats) {
    const max = S.maxLevel(player, stat);
    if (max > 1 && S.level(player, stat) < max) {
      return true;
    }
  }
  return false;
}

function shouldUseSpecNow(player, target, state, profile, special, weaponId, nowMs = Date.now()) {
  if (!canSpecTarget(player, target, special)) return false;
  if (
    Number(profile?.confidenceTier ?? 0) >= 2 &&
    Number(state?.pvp?.brewsSinceRestore ?? 0) > 0 &&
    isBrewedDownForSpec(player, special)
  ) {
    return false;
  }
  const finisher = isSpecFinisher(player, target, state, special, weaponId, profile);
  const reliability = Number(profile?.specUseChance ?? 0.3);
  const chance = finisher ? Math.min(0.995, reliability + 0.08) :
    reliability * (shouldPressureSpec(player, state, profile, nowMs) ? 0.35 : 0.15);
  return Math.random() <= chance;
}

function equipWeaponFromInventory(player, state, slot, weaponId) {
  if (slot < 0 || weaponId <= 0) {
    return false;
  }
  PvpEffects.equip(player, weaponId, slot);
  const switched = getWeaponId(player) === weaponId;
  if (switched) {
    invalidatePvpCombatSnapshot(state);
  }
  return switched;
}

function equipAmmoFromInventory(player, state, ammoId, snapshot = null) {
  if (!player || !Number.isInteger(ammoId) || ammoId <= 0) {
    return false;
  }
  if (getAmmoId(player) === ammoId) {
    return true;
  }
  const slot = resolveInventorySlotByItemId(player, ammoId, snapshot);
  if (slot < 0) {
    return false;
  }
  PvpEffects.equip(player, ammoId, slot);
  const equipped = getAmmoId(player) === ammoId;
  if (equipped) {
    invalidatePvpCombatSnapshot(state);
  }
  return equipped;
}

function switchBackToPrimaryWeapon(player, state, snapshot = null) {
  const primaryWeaponId = Number(state?.pvp?.generatedPrimaryWeaponId ?? -1);
  if (primaryWeaponId <= 0 || getWeaponId(player) === primaryWeaponId) {
    return false;
  }
  const slot = resolveInventorySlotByItemId(player, primaryWeaponId, snapshot);
  if (slot < 0) {
    return false;
  }
  const switched = equipWeaponFromInventory(player, state, slot, primaryWeaponId);
  if (!switched) {
    return false;
  }
  const primaryAmmoId = Number(state?.pvp?.generatedPrimaryAmmoId ?? -1);
  if (primaryAmmoId > 0) {
    equipAmmoFromInventory(player, state, primaryAmmoId, snapshot);
  }
  return true;
}

function maybeSwitchBackToPrimaryWeapon(context) {
  const { player, state, nowMs } = context ?? {};
  const pvp = state?.pvp;
  if (!player || !pvp) {
    return false;
  }
  const currentWeaponId = getWeaponId(player);
  const primaryWeaponId = Number(pvp.generatedPrimaryWeaponId ?? -1);
  if (
    currentWeaponId <= 0 ||
    primaryWeaponId <= 0 ||
    currentWeaponId === primaryWeaponId ||
    !SUPPORTED_KO_WEAPONS.includes(currentWeaponId)
  ) {
    pvp.heldSpecWeaponId = 0;
    pvp.specWeaponStowAt = 0;
    pvp.nextSwitchbackCheckAt = 0;
    return false;
  }
  const stowDue = trackSpecWeaponHold(pvp, player, nowMs);
  if (nowMs < Number(pvp.nextSwitchbackCheckAt ?? 0)) {
    return false;
  }
  if (server().specialActive(player) && !stowDue) {
    pvp.nextSwitchbackCheckAt = nowMs + SWITCHBACK_RETRY_COOLDOWN_MS;
    return false;
  }
  const earliestSwitchbackAt =
    Number(pvp.specSwitchbackAt ?? 0) ||
    Number(pvp.lastSpecAt ?? 0) + POST_SPEC_SWITCHBACK_DELAY_MIN_MS;
  if (!stowDue && nowMs < earliestSwitchbackAt) {
    pvp.nextSwitchbackCheckAt = earliestSwitchbackAt;
    return false;
  }
  const attackWindowOpen = server().attackReadyIn(player, 1);
  if (!attackWindowOpen) {
    pvp.nextSwitchbackCheckAt = nowMs + SWITCHBACK_RETRY_COOLDOWN_MS;
    return false;
  }
  const combatSnapshot = getPvpCombatSnapshot(player, state, nowMs);
  const switched = switchBackToPrimaryWeapon(player, state, combatSnapshot);
  if (switched) {
    pvp.heldSpecWeaponId = 0;
    pvp.specWeaponStowAt = 0;
  }
  pvp.nextSwitchbackCheckAt = switched ? 0 : nowMs + SWITCHBACK_RETRY_COOLDOWN_MS;
  return switched;
}

function tryActivateSpecial(player, target, profile = null) {
  const S = server();
  const special = S.special(player);
  if (!canSpecTarget(player, target, special)) {
    return false;
  }
  if (S.specialActive(player)) {
    return true;
  }
  equipStyleGear(player, special.style, {
    maxSwitches: profile?.maxGearSwitches,
    alreadySwitched: 1,
  });
  S.client(player).sendSetAutocast(null);
  const before = S.specialActive(player);
  const beforePercentage = S.specialEnergy(player);
  const beforeQueued = S.specialQueued(player);
  PvpEffects.specialAttack(player);
  const afterActivated = S.specialActive(player);
  const afterPercentage = S.specialEnergy(player);
  const afterQueued = S.specialQueued(player);
  const ok =
    before !== afterActivated ||
    afterActivated === true ||
    afterQueued !== beforeQueued ||
    afterPercentage < beforePercentage;
  // Upgrade 7: ensure the newly equipped spec weapon swings on this tick when the bot had
  // dropped combat targeting (e.g. after standing/stepping/eating), so appearance & attack align.
  if (ok && typeof S.target === "function" && S.target(player) !== target) {
    PvpEffects.attack(player, target);
  }
  return ok;
}

/**
 * Granite Maul instant follow-up stack (AGS / Claws / Voidwaker / DDS -> Gmaul):
 * if the bot carries a Granite Maul, has >= 50% spec energy remaining, and target is in melee range,
 * switch to the Gmaul and fire its instant special attack.
 */
function tryGmaulFollowUpStack(player, state, target, profile, nowMs, combatSnapshot = null) {
  const pvp = state?.pvp;
  const stackChance = Number(profile?.gmaulStackChance ?? 0);
  if (!player || !pvp || !target || stackChance <= 0) {
    return false;
  }
  const gmaulId = COMBAT_ITEM_IDS.oneTickWeapon;
  if (!gmaulId || getWeaponId(player) === gmaulId) {
    return false;
  }
  const gmaulSpecial = getSpecialForWeaponId(gmaulId);
  if (!canSpecTarget(player, target, gmaulSpecial)) {
    return false;
  }
  if (
    Number(profile?.confidenceTier ?? 0) >= 2 &&
    Number(pvp.brewsSinceRestore ?? 0) > 0 &&
    isBrewedDownForSpec(player, gmaulSpecial)
  ) {
    return false;
  }
  const gmaul = resolveInventoryWeapon(player, gmaulId, combatSnapshot);
  if (!gmaul) {
    return false;
  }
  if (!isWithinMeleeRange(player, target)) {
    pvp.pendingGmaulStackUntil = nowMs + GMAUL_STACK_WINDOW_MS;
    return false;
  }
  if (Math.random() > stackChance) {
    return false;
  }
  if (!equipWeaponFromInventory(player, state, gmaul.slot, gmaul.weaponId)) {
    return false;
  }
  if (tryActivateSpecial(player, target, profile)) {
    pvp.pendingGmaulStackUntil = 0;
    pvp.lastGmaulStackAt = nowMs;
    markSpecUsed(pvp, nowMs);
    return true;
  }
  return false;
}

function maybeUseOneTickAttack(context, profile) {
  const { player, state, target, nowMs, scheduleSpecReview } = context ?? {};
  const pvp = state?.pvp;
  if (!player || !pvp || !target || !canUseOneTickProfile(profile)) {
    return false;
  }

  const cooldownMs = Math.max(600, Number(profile?.oneTickCooldownMs ?? 2400));
  if (nowMs < Number(pvp.lastOneTickAt ?? 0) + cooldownMs) {
    return false;
  }
  const attackWindowOpen = server().attackReadyIn(player, ONE_TICK_ATTACK_WINDOW_TICKS);
  if (!attackWindowOpen) {
    if (nowMs >= Number(pvp.nextOneTickCheckAt ?? 0)) {
      pvp.nextOneTickCheckAt = nowMs + ONE_TICK_FAST_CHECK_COOLDOWN_MS;
    }
    return false;
  }
  if (nowMs < Number(pvp.nextOneTickCheckAt ?? 0)) {
    return false;
  }
  pvp.nextOneTickCheckAt = nowMs + ONE_TICK_FAST_CHECK_COOLDOWN_MS;

  const combatSnapshot = getPvpCombatSnapshot(player, state, nowMs);
  const oneTickBaseChance = Number(profile?.oneTickUseChance ?? 0);
  const gmaulChance = Math.min(
    0.98,
    oneTickBaseChance + Number(profile?.oneTickGmaulChance ?? 0)
  );
  const gmaulCandidate =
    getWeaponId(player) === COMBAT_ITEM_IDS.oneTickWeapon
      ? {
          weaponId: COMBAT_ITEM_IDS.oneTickWeapon,
          slot: -1,
          special: getSpecialForWeaponId(COMBAT_ITEM_IDS.oneTickWeapon),
        }
      : resolveInventoryWeapon(player, COMBAT_ITEM_IDS.oneTickWeapon, combatSnapshot);

  // Prefer primary KO spec weapon + Gmaul follow-up stack when both are carried and energy allows,
  // otherwise use standalone 1-tick Gmaul.
  const inventorySpec = resolveInventorySpecWeapon(player, state, combatSnapshot);
  if (
    inventorySpec &&
    inventorySpec.weaponId !== COMBAT_ITEM_IDS.oneTickWeapon &&
    shouldUseSpecNow(player, target, state, profile, inventorySpec.special, inventorySpec.weaponId, nowMs) &&
    server().specialEnergy(player) >= Number(inventorySpec.special?.drain ?? 101)
  ) {
    let switchChance = Number(profile?.oneTickSwitchChance ?? 0);
    if (isSpecFinisher(player, target, state, inventorySpec.special, inventorySpec.weaponId, profile)) {
      switchChance += 0.12;
    }
    if (Math.random() <= Math.max(0.05, Math.min(0.98, switchChance))) {
      if (equipWeaponFromInventory(player, state, inventorySpec.slot, inventorySpec.weaponId)) {
        const specAmmoId = Number(pvp.generatedSpecAmmoId ?? -1);
        if (specAmmoId > 0) {
          equipAmmoFromInventory(player, state, specAmmoId, combatSnapshot);
        }
        if (tryActivateSpecial(player, target, profile)) {
          pvp.lastOneTickAt = nowMs;
          markSpecUsed(pvp, nowMs);
          // Chain instant Granite Maul stack on the same tick if carried and energy permits
          tryGmaulFollowUpStack(player, state, target, profile, nowMs, combatSnapshot);
          scheduleSpecReview?.(state, nowMs);
          return true;
        }
      }
    }
  }

  if (
    gmaulCandidate &&
    shouldUseSpecNow(player, target, state, profile, gmaulCandidate.special, gmaulCandidate.weaponId, nowMs) &&
    isWithinMeleeRange(player, target) &&
    Math.random() <= Math.max(0.05, gmaulChance)
  ) {
    if (
      gmaulCandidate.slot >= 0 &&
      !equipWeaponFromInventory(player, state, gmaulCandidate.slot, gmaulCandidate.weaponId)
    ) {
      return false;
    }
    if (tryActivateSpecial(player, target, profile)) {
      pvp.lastOneTickAt = nowMs;
      markSpecUsed(pvp, nowMs);
      scheduleSpecReview?.(state, nowMs);
      return true;
    }
  }

  return false;
}

function maybeUseSpecialAttack(context) {
  const { player, state, target, nowMs, scheduleSpecReview } = context ?? {};
  const pvp = state?.pvp;
  if (!player || !pvp || !target) {
    return false;
  }

  const S = server();
  const profile = context?.profile ?? getPvpProfile(pvp.profileId);

  // Val: practice Elite owns its special attacks; keep the generic policy from cancelling them.
  if (pvp.profileId === "elite") {
    try {
      if (require("../../ValPracticeBotUpgrades.plugin").isPracticeElite(player, state)) return false;
    } catch {}
  }

  // Execute a pending Granite Maul follow-up stack if queued from the previous tick's spec.
  if (Number(pvp.pendingGmaulStackUntil ?? 0) >= nowMs) {
    if (tryGmaulFollowUpStack(player, state, target, profile, nowMs)) {
      scheduleSpecReview?.(state, nowMs);
      return true;
    }
  } else {
    pvp.pendingGmaulStackUntil = 0;
  }

  // Recheck queued specials even while the review timer is cooling down.
  if (!canSpecTarget(player, target, S.special(player)) &&
      (S.specialActive(player) || S.specialQueued(player))) {
    S.client(player).sendSpecialAttack();
  }

  // A held KO weapon is stowed once the hold expires, even while spec review is cooling
  // down or a pressure script owns the tick.
  const stowDue = trackSpecWeaponHold(pvp, player, nowMs);
  if (stowDue && S.attackReadyIn(player, 1) && !S.specialActive(player)) {
    const stowSnapshot = getPvpCombatSnapshot(player, state, nowMs);
    if (switchBackToPrimaryWeapon(player, state, stowSnapshot)) {
      pvp.heldSpecWeaponId = 0;
      pvp.specWeaponStowAt = 0;
      scheduleSpecReview?.(state, nowMs);
      return true;
    }
  }

  if (!S.attackReadyIn(player, 1)) return false;
  if (pvp.pressureAttackReviewed) return false;
  if (pvp.backstep && S.attackDelay(player) > 1) return false;
  if (pvp.backstep) pvp.nextSpecReviewAt = 0;

  // Upgrade 3: hold KO specs while respecting an observed opponent Vengeance (within cap).
  const observedVeng = pvp.observedTargetVeng;
  if (
    observedVeng &&
    typeof S.name === "function" &&
    observedVeng.targetUsername === S.name(target) &&
    Number(profile?.respectVengeanceChance ?? 0) > 0 &&
    observedVeng.stallTicksUsed < observedVeng.maxStallTicks
  ) {
    return false;
  }

  // Upgrade 2: if a 1-tick delayed KO spec is already scheduled, check whether to hold or release it.
  let releasingDelayedSpec = false;
  if (pvp.pendingDelayedSpec) {
    const deception = maybePlanSpecDeception(player, target, state, profile, nowMs);
    if (deception.hold) {
      return true;
    }
    releasingDelayedSpec = deception.releaseNow;
  }

  const canCheckOneTick =
    !releasingDelayedSpec &&
    canUseOneTickProfile(profile) &&
    nowMs >= Number(pvp.lastOneTickAt ?? 0) + Math.max(600, Number(profile?.oneTickCooldownMs ?? 2400)) &&
    nowMs >= Number(pvp.nextOneTickCheckAt ?? 0);
  if (canCheckOneTick && maybeUseOneTickAttack(context, profile)) {
    return true;
  }
  if (!releasingDelayedSpec && nowMs < Number(pvp.nextSpecReviewAt ?? 0)) {
    return false;
  }

  const currentWeaponId = getWeaponId(player);
  const currentSpecial = S.special(player) ?? getSpecialForWeaponId(currentWeaponId);
  const currentIsFinisher =
    currentSpecial && isSpecFinisher(player, target, state, currentSpecial, currentWeaponId, profile);

  if (shouldUseSpecNow(player, target, state, profile, currentSpecial, currentWeaponId, nowMs)) {
    if (!releasingDelayedSpec && currentIsFinisher) {
      const deception = maybePlanSpecDeception(player, target, state, profile, nowMs);
      if (deception.hold) {
        return true;
      }
    }
    const activated = tryActivateSpecial(player, target, profile);
    if (activated) {
      markSpecUsed(pvp, nowMs);
      tryGmaulFollowUpStack(player, state, target, profile, nowMs);
      scheduleSpecReview?.(state, nowMs);
      return true;
    }
  }

  const combatSnapshot = getPvpCombatSnapshot(player, state, nowMs);
  const inventorySpec = resolveInventorySpecWeapon(player, state, combatSnapshot);
  const switchChance = Number(profile?.specSwitchChance ?? 0.4);
  const finisher =
    inventorySpec && isSpecFinisher(player, target, state, inventorySpec.special, inventorySpec.weaponId, profile);
  if (
    inventorySpec &&
    SUPPORTED_SPEC_WEAPONS.includes(inventorySpec.weaponId) &&
    (finisher || Math.random() <= switchChance) &&
    shouldUseSpecNow(player, target, state, profile, inventorySpec.special, inventorySpec.weaponId, nowMs)
  ) {
    if (!releasingDelayedSpec && finisher) {
      const deception = maybePlanSpecDeception(player, target, state, profile, nowMs);
      if (deception.hold) {
        return true;
      }
    }
    if (equipWeaponFromInventory(player, state, inventorySpec.slot, inventorySpec.weaponId)) {
      const specAmmoId = Number(pvp.generatedSpecAmmoId ?? -1);
      if (specAmmoId > 0) {
        equipAmmoFromInventory(player, state, specAmmoId, combatSnapshot);
      }
      const activated = tryActivateSpecial(player, target, profile);
      if (activated) {
        markSpecUsed(pvp, nowMs);
        tryGmaulFollowUpStack(player, state, target, profile, nowMs, combatSnapshot);
      }
      scheduleSpecReview?.(state, nowMs);
      return true;
    }
  }

  if (
    currentWeaponId > 0 &&
    currentWeaponId !== Number(pvp.generatedPrimaryWeaponId ?? -1) &&
    currentSpecial &&
    !S.specialActive(player)
  ) {
    switchBackToPrimaryWeapon(player, state, combatSnapshot);
  }

  scheduleSpecReview?.(state, nowMs);
  return false;
}

module.exports = {
  canSpecTarget,
  isSpecFinisher,
  resolveInventorySpecWeapon,
  shouldPressureSpec,
  trackSpecWeaponHold,
  tryGmaulFollowUpStack,
  maybeSwitchBackToPrimaryWeapon,
  maybePlanSpecDeception,
  maybeUseSpecialAttack,
};
