"use strict";

const PvpEffects = require("./PvpEffects.BotScripts");
const { getPvpProfile } = require("./PvpAssignment.BotScripts");
const { server, data, randomInRange } = require("./Game.BotScripts");
const { isF2pKit } = require("./PvpKits.BotScripts");
const { resolveBotNodeContext } = require("./NodeContext.BotScripts");
const {
  getWeaponId,
  SUPPORTED_KO_WEAPONS,
  START_COMBAT_POTION_NAMES,
} = require("./PvpCombatRuntimeCache.BotScripts");

/**
 * F2P bots eat higher than their old flat 24. The pending gate below makes them take one
 * more hit before eating, and an F2P max hit is around 21 (rune 2h, ~90 Strength), so crossing at 24
 * could leave a bot eating at 3 HP — the "healing too low" report. Crossing at 36 puts the same wait
 * on roughly 23 HP for an average hit and no lower than 15 for a max one.
 */
const F2P_EAT_THRESHOLD = 36;

const RESTORE_POTION_NAMES = new Set(["Super restore", "Sanfew serum"]);
const BREW_DRAINED_STATS = Object.freeze(["attack", "strength", "ranged", "magic"]);

/** The HP a bot eats at: its profile's share of its max HP, or the free-to-play fixed line. */
function computeEatThreshold(maxHp, eatAtHpRatio, isF2p) {
  return isF2p
    ? Math.min(F2P_EAT_THRESHOLD, Math.max(1, maxHp - 1))
    : Math.max(1, Math.ceil(maxHp * eatAtHpRatio));
}

/** The inventory slots that hold food (items as sdk.inventory gives them). */
function findFoodSlots(items) {
  return items
    .map((item, slot) => (data().isFood(item?.id) ? slot : -1))
    .filter((slot) => slot >= 0);
}

function findBrewSlot(items) {
  return items.findIndex((item) => data().potionName(item?.id) === "Saradomin brew");
}

function findRestoreSlot(items) {
  return items.findIndex((item) => RESTORE_POTION_NAMES.has(data().potionName(item?.id)));
}

function findCombatRepotSlot(items) {
  return items.findIndex((item) => START_COMBAT_POTION_NAMES.has(data().potionName(item?.id)));
}

function hasDrainedCombatStats(player) {
  const S = server();
  for (const stat of BREW_DRAINED_STATS) {
    const max = S.maxLevel(player, stat);
    if (max > 1 && S.level(player, stat) < max) {
      return true;
    }
  }
  return false;
}

function isOpponentHoldingSpecThreat(player, state) {
  const S = server();
  const opponent =
    state?.pvp?.targetPlayer ??
    S.attacker(player) ??
    S.target(player);
  if (!opponent || !S.online(opponent)) {
    return false;
  }
  const weaponId = getWeaponId(opponent);
  return weaponId > 0 && SUPPORTED_KO_WEAPONS.includes(weaponId);
}

function currentWorldCycle() {
  const S = server();
  return typeof S.worldCycle === "function" ? Number(S.worldCycle() ?? 0) : null;
}

/**
 * v2 brew-first routine healing: Medium / Hard / Elite members PvP bots that carry Saradomin
 * brews sip a brew for routine healing (HP below the safe line but above the combo / triple-eat
 * lines) and save hard food and combo / triple eats for big drops and low HP. Easy keeps hard food.
 * Brews and restores add no hard-food attack delay, so a brew-only or restore-only sip marks
 * pvp.supportPotionOnly and PvpController lets the combat turn continue.
 */
const BREW_FIRST_CHANCE = Object.freeze({ 2: 0.6, 3: 0.9, 4: 1 });

function brewFirstChance(profile) {
  return BREW_FIRST_CHANCE[Number(profile?.confidenceTier ?? 0)] ?? 0;
}

function markPotionOnly(state) {
  if (state?.pvp) state.pvp.supportPotionOnly = true;
}

class EatFoodActionNode {
  constructor(botStatesByName, api, options = {}) {
    this.botStatesByName = botStatesByName;
    this.api = api;
    this.lowHpRatio = Math.max(0.05, Math.min(0.95, Number(options.lowHpRatio ?? 0.45)));
  }

  resolvePvpProfile(state) {
    if (state?.mode !== "pvp" || !state?.pvp) {
      return null;
    }
    if (state?.pvp?.profileId === "elite" && state.pvp.practiceRingBot === true) {
      try {
        const practice = require("../../ValPracticeBotUpgrades.plugin").profileForState(state);
        if (practice) return practice;
      } catch {}
    }
    return getPvpProfile(state.pvp.profileId);
  }

  getCachedPvpEatAtHpRatio(state) {
    const pvp = state?.pvp;
    if (!pvp) {
      return this.lowHpRatio;
    }
    if (state.pvp.profileId === "elite" && pvp.practiceRingBot === true) {
      try {
        const practice = require("../../ValPracticeBotUpgrades.plugin").profileForState(state);
        if (practice) return practice.safeHpRatio;
      } catch {}
    }
    const profileId = pvp.profileId ?? "standard";
    if (pvp.cachedEatAtHpRatioProfileId !== profileId) {
      pvp.cachedEatAtHpRatioProfileId = profileId;
      const profile = getPvpProfile(profileId);
      pvp.cachedEatAtHpRatio = Number(profile?.safeHpRatio ?? profile?.eatAtHpRatio ?? this.lowHpRatio);
    }
    return Number(pvp.cachedEatAtHpRatio ?? this.lowHpRatio);
  }

  consumeSlot(player, slot) {
    const S = server();
    const item = S.inventory(player)[slot];
    if (!item || item.id <= 0) return false;
    const itemId = item.id;
    const amount = item.amount ?? 1;
    PvpEffects.itemAction(player, itemId, slot);
    const remaining = S.inventory(player)[slot];
    return remaining?.id !== itemId || (remaining.amount ?? 1) < amount;
  }

  /**
   * Brew recovery runs on every support tick (even when HP has already recovered):
   * sips a Super Restore after brewRestoreAfterDoses brews or while combat stats remain
   * drained from brewing, then re-pots combat stats on Hard / Elite.
   */
  maybeRecoverFromBrews(player, state, pvpProfile) {
    const pvp = state?.pvp;
    if (!pvp || !pvpProfile) return false;
    const restoreAfter = Number(pvpProfile.brewRestoreAfterDoses ?? 0);
    if (restoreAfter <= 0) return false;
    const S = server();
    if (S.timerActive(player, "potion")) return false;

    const brewsSinceRestore = Number(pvp.brewsSinceRestore ?? 0);
    const drained = hasDrainedCombatStats(player);
    if (brewsSinceRestore >= restoreAfter || (brewsSinceRestore > 0 && drained)) {
      const restoreSlot = findRestoreSlot(S.inventory(player));
      if (restoreSlot >= 0 && this.consumeSlot(player, restoreSlot)) {
        pvp.brewsSinceRestore = 0;
        pvp.needsCombatRepot = true;
        return true;
      }
    }

    if (
      Number(pvpProfile.confidenceTier ?? 0) >= 3 &&
      pvp.needsCombatRepot === true &&
      !drained
    ) {
      const boostSlot = findCombatRepotSlot(S.inventory(player));
      if (boostSlot >= 0 && this.consumeSlot(player, boostSlot)) {
        pvp.needsCombatRepot = false;
        return true;
      }
      pvp.needsCombatRepot = false;
    }

    return false;
  }

  tick(context) {
    const resolved = resolveBotNodeContext(context, this.botStatesByName, {
      requireNotBusy: false,
      requireNotInCombat: false,
      requireNoTraversalTransition: false,
    });
    if (!resolved) {
      return "failure";
    }

    const { player, state, nowMs } = resolved;
    const S = server();
    if (!state) {
      return "failure";
    }

    const currentHp = S.level(player, "hitpoints");
    const maxHp = S.maxLevel(player, "hitpoints");
    if (currentHp <= 0 || maxHp <= 0) {
      return "failure";
    }

    if (state?.pvp) {
      state.pvp.supportPotionOnly = false;
      if (typeof state.pvp.lastObservedOwnHp === "number" && currentHp < state.pvp.lastObservedOwnHp) {
        state.pvp.lastDamageTakenAt = nowMs ?? Date.now();
      }
      state.pvp.lastObservedOwnHp = currentHp;
    }

    const pvpProfile = this.resolvePvpProfile(state);
    const isF2pPvp = state?.mode === "pvp" && isF2pKit(state.pvp?.kitId);
    const specThreat = !isF2pPvp && state?.mode === "pvp" && isOpponentHoldingSpecThreat(player, state);

    const baseRatio = state?.mode === "pvp" ? this.getCachedPvpEatAtHpRatio(state) : this.lowHpRatio;
    const vengHealRequested =
      !isF2pPvp &&
      state?.mode === "pvp" &&
      state.pvp?.respectVengeanceHealRequested === true;
    if (state?.pvp) {
      state.pvp.respectVengeanceHealRequested = false;
    }
    const effectiveRatio = vengHealRequested
      ? Math.max(baseRatio, 0.9)
      : specThreat && pvpProfile?.specThreatSafeHpRatio != null
        ? Number(pvpProfile.specThreatSafeHpRatio)
        : baseRatio;
    const lowHpThreshold = computeEatThreshold(maxHp, effectiveRatio, isF2pPvp);

    // A one-tick bite was eaten last tick while still low, so the second half of a combo is due
    // now; the food timer has expired by this tick, which the pizza half's 1-tick delay allows.
    const followUp = isF2pPvp && state.pvp.f2pComboPending === true;

    // Threat-eat: when opponent pulls a KO/spec weapon and HP is at or below specThreatSafeHpRatio,
    // higher tiers react immediately (replaces the old dead hitpoints <= 0 check).
    const tickEat =
      !isF2pPvp &&
      specThreat &&
      currentHp <= lowHpThreshold &&
      Math.random() < Number(pvpProfile?.tickEatChance ?? 0);

    const comboThreshold =
      !isF2pPvp && pvpProfile?.comboEatHpRatio != null
        ? computeEatThreshold(maxHp, Number(pvpProfile.comboEatHpRatio), false)
        : Math.max(1, Math.ceil(maxHp * Math.max(0.1, baseRatio * 0.72)));
    const tripleThreshold =
      !isF2pPvp && Number(pvpProfile?.tripleEatHpRatio ?? 0) > 0
        ? computeEatThreshold(maxHp, Number(pvpProfile.tripleEatHpRatio), false)
        : 0;

    const lowEnough = tickEat || currentHp <= comboThreshold;

    // Never waste normal food above max HP (only brews can overheal under spec threat).
    const aboveSafe = currentHp > lowHpThreshold && !tickEat;
    if (aboveSafe || (currentHp >= maxHp && !specThreat)) {
      if (isF2pPvp) {
        state.pvp.f2pFoodPending = false;
        state.pvp.f2pFoodPendingHp = null;
        state.pvp.f2pComboPending = false;
      }
      if (state?.pvp) {
        state.pvp.eatReactionReadyCycle = 0;
      }
      // Brew recovery still runs when HP is safe so drained stats get restored!
      if (!isF2pPvp && state?.mode === "pvp" && this.maybeRecoverFromBrews(player, state, pvpProfile)) {
        markPotionOnly(state);
        return "success";
      }
      return "failure";
    }

    // Tier-scaled eat reaction delay (Easy 1-3t, Medium 1-2t, Hard 0-1t, Elite 0t).
    if (!isF2pPvp && state?.mode === "pvp" && !tickEat && pvpProfile?.eatReactionTicks) {
      const minDelay = Math.max(0, Math.floor(Number(pvpProfile.eatReactionTicks.min ?? 0)));
      const maxDelay = Math.max(minDelay, Math.floor(Number(pvpProfile.eatReactionTicks.max ?? 0)));
      const cycle = currentWorldCycle();
      if (maxDelay > 0 && cycle != null) {
        if (!state.pvp.eatReactionReadyCycle || state.pvp.eatReactionReadyCycle <= 0) {
          const delay = randomInRange(minDelay, maxDelay);
          if (delay > 0) {
            state.pvp.eatReactionReadyCycle = cycle + delay;
            return "failure";
          }
        } else if (cycle < state.pvp.eatReactionReadyCycle) {
          return "failure";
        }
      }
      state.pvp.eatReactionReadyCycle = 0;
    }

    // F2P bots wait one hit after crossing the threshold unless finishing a combo.
    if (isF2pPvp && !followUp) {
      if (!state.pvp.f2pFoodPending) {
        state.pvp.f2pFoodPending = true;
        state.pvp.f2pFoodPendingHp = currentHp;
        return "failure";
      }
      if (currentHp >= state.pvp.f2pFoodPendingHp) {
        return "failure";
      }
    }

    const items = S.inventory(player);
    const foodSlots = findFoodSlots(items);
    const brewSlot = !isF2pPvp ? findBrewSlot(items) : -1;
    state.virtualFoodChargesRemaining = foodSlots.length + (brewSlot >= 0 ? 1 : 0);

    if (foodSlots.length === 0 && brewSlot < 0) {
      if (isF2pPvp) state.pvp.f2pComboPending = false;
      return "failure";
    }

    const biteOf = (slot) => data().foodBite(items[slot]?.id);
    const healOf = (slot) => biteOf(slot)?.food.heal ?? 0;
    const isFast = (slot) => {
      const b = biteOf(slot);
      return Boolean(b) && data().eatDelay(b.food, b.bite) <= 1;
    };
    const comboSlot = foodSlots.find((slot) => data().isComboFood(items[slot]?.id));
    const normalSlots = foodSlots.filter((slot) => slot !== comboSlot);
    const byHeal = (a, b) => healOf(b) - healOf(a);
    const largest = [...normalSlots].sort(byHeal)[0];
    const fastest = normalSlots.filter(isFast).sort(byHeal)[0];

    // If HP is already >= maxHp under specThreat, only drink a brew (to overheal).
    if (currentHp >= maxHp && specThreat) {
      if (brewSlot >= 0 && !S.timerActive(player, "potion") && this.consumeSlot(player, brewSlot)) {
        if (state?.pvp) {
          state.pvp.brewsSinceRestore = Number(state.pvp.brewsSinceRestore ?? 0) + 1;
          state.pvp.needsCombatRepot = true;
          state.pvp.lastFoodAt = nowMs ?? Date.now();
        }
        markPotionOnly(state);
        return "success";
      }
      return "failure";
    }

    // --- Non-F2P PvP: Triple eat (food -> brew -> karambwan), Combo eat (food -> karambwan), or Single eat / Brew ---
    if (!isF2pPvp && state?.mode === "pvp") {
      const wantTriple =
        Number(pvpProfile?.tripleEatChance ?? 0) > 0 &&
        (currentHp <= tripleThreshold || (specThreat && currentHp <= comboThreshold)) &&
        Math.random() < Number(pvpProfile.tripleEatChance);

      const wantCombo =
        !wantTriple &&
        Number(pvpProfile?.comboEatChance ?? 0) > 0 &&
        lowEnough &&
        Math.random() < Number(pvpProfile.comboEatChance);

      let ateAnything = false;
      let drankBrew = false;
      let comboEatTriggered = false;
      let tripleEatTriggered = false;

      // v2 brew-first: routine healing (above the combo line, not a spec-threat emergency) sips a
      // brew instead of hard food, so the attack is not delayed and hard food stays for big drops.
      const brewFirst = brewFirstChance(pvpProfile);
      if (
        brewFirst > 0 &&
        !wantTriple &&
        !lowEnough &&
        !(specThreat && tickEat) &&
        brewSlot >= 0 &&
        !S.timerActive(player, "potion") &&
        Math.random() < brewFirst &&
        this.consumeSlot(player, brewSlot)
      ) {
        state.pvp.brewsSinceRestore = Number(state.pvp.brewsSinceRestore ?? 0) + 1;
        state.pvp.needsCombatRepot = true;
        state.pvp.lastFoodAt = nowMs ?? Date.now();
        state.pvp.lastBrewFirstAt = nowMs ?? Date.now();
        markPotionOnly(state);
        const afterBrew = S.inventory(player);
        state.virtualFoodChargesRemaining =
          findFoodSlots(afterBrew).length + (findBrewSlot(afterBrew) >= 0 ? 1 : 0);
        S.log("bot_brew_first", {
          username: S.name(player),
          currentHp,
          nextHp: S.level(player, "hitpoints"),
          specThreat,
          threshold: lowHpThreshold,
        });
        return "success";
      }

      const foodBlocked = S.timerActive(player, "food");
      const potionBlocked = S.timerActive(player, "potion");
      const karambwanBlocked = S.timerActive(player, "karambwan");

      // v3 pot-block awareness: drinking a potion sets TimerKey.FOOD for 3 ticks (Potions.plugin.js),
      // while combo food (karambwan) uses TimerKey.KARAMBWAN (Food.plugin.js). Never send a wasted
      // hard-food click during pot-block; prefer karambwan immediately when HP needs healing.
      let consumedHardFood = false;
      if (foodBlocked && !karambwanBlocked && comboSlot !== undefined) {
        if (this.consumeSlot(player, comboSlot)) {
          ateAnything = true;
          state.pvp.lastPotBlockKarambwanAt = nowMs ?? Date.now();
        }
      } else {
        // 1. Primary hard food (only when TimerKey.FOOD is clear)
        if (!foodBlocked && largest !== undefined && this.consumeSlot(player, largest)) {
          ateAnything = true;
          consumedHardFood = true;
        }

        // 2. Brew step: in triple eat, or as fallback when no hard food was eaten
        if ((wantTriple || !ateAnything) && !potionBlocked && !S.timerActive(player, "potion")) {
          const liveBrewSlot = findBrewSlot(S.inventory(player));
          if (liveBrewSlot >= 0 && this.consumeSlot(player, liveBrewSlot)) {
            drankBrew = true;
            ateAnything = true;
            state.pvp.brewsSinceRestore = Number(state.pvp.brewsSinceRestore ?? 0) + 1;
            state.pvp.needsCombatRepot = true;
          }
        }

        // 3. Karambwan (combo food) step: in triple eat, combo eat, or as fallback when hard food is blocked/empty
        if (!karambwanBlocked && !S.timerActive(player, "karambwan")) {
          const liveItems = S.inventory(player);
          const liveComboSlot = findFoodSlots(liveItems).find((slot) =>
            data().isComboFood(liveItems[slot]?.id)
          );
          if (liveComboSlot !== undefined && (wantTriple || wantCombo || !ateAnything)) {
            if (this.consumeSlot(player, liveComboSlot)) {
              const hadPrimary = ateAnything;
              ateAnything = true;
              if (hadPrimary) {
                comboEatTriggered = true;
                state.pvp.lastComboEatAt = nowMs ?? Date.now();
              }
              if (wantTriple && drankBrew) {
                tripleEatTriggered = true;
                state.pvp.lastTripleEatAt = nowMs ?? Date.now();
              }
            }
          }
        }
      }

      if (!ateAnything) {
        // If we couldn't eat (e.g. food timer active), still try brew recovery if due.
        if (this.maybeRecoverFromBrews(player, state, pvpProfile)) {
          markPotionOnly(state);
          return "success";
        }
        return "failure";
      }
      // A lone brew (no hard food left) is potion-only too; anything with hard food is an eat.
      if (drankBrew && !consumedHardFood && !comboEatTriggered) {
        markPotionOnly(state);
      }

      const afterItems = S.inventory(player);
      state.virtualFoodChargesRemaining =
        findFoodSlots(afterItems).length + (findBrewSlot(afterItems) >= 0 ? 1 : 0);
      state.pvp.lastFoodAt = nowMs ?? Date.now();
      S.log("bot_food_eat", {
        username: S.name(player),
        currentHp,
        nextHp: S.level(player, "hitpoints"),
        comboEatTriggered,
        tripleEatTriggered,
        drankBrew,
        specThreat,
        chargesRemaining: state.virtualFoodChargesRemaining,
        maxHp,
        threshold: lowHpThreshold,
      });
      return "success";
    }

    // --- F2P PvP and non-PvP eating (preserved) ---
    const firstSlot = followUp
      ? (largest ?? comboSlot)
      : (isF2pPvp && lowEnough && fastest) || largest || comboSlot;
    if (firstSlot === undefined) return "failure";
    const firstBite = biteOf(firstSlot);
    const firstIsFast = Boolean(firstBite) && data().eatDelay(firstBite.food, firstBite.bite) <= 1;

    if (!this.consumeSlot(player, firstSlot)) return "failure";
    if (isF2pPvp) {
      state.pvp.f2pFoodPending = false;
      state.pvp.f2pFoodPendingHp = null;
    }

    let comboEatTriggered = false;
    if (
      Number(pvpProfile?.confidenceTier ?? 0) >= 3 &&
      firstSlot !== comboSlot &&
      comboSlot !== undefined &&
      lowEnough &&
      Math.random() < Number(pvpProfile.comboEatChance ?? 0)
    ) {
      comboEatTriggered = this.consumeSlot(player, comboSlot);
      if (comboEatTriggered) state.pvp.lastComboEatAt = nowMs ?? Date.now();
    }
    if (isF2pPvp) state.pvp.f2pComboPending = Boolean(firstIsFast && lowEnough && !comboEatTriggered);
    state.virtualFoodChargesRemaining = findFoodSlots(S.inventory(player)).length;
    if (state?.pvp) state.pvp.lastFoodAt = nowMs ?? Date.now();
    S.log("bot_food_eat", {
      username: S.name(player),
      currentHp,
      nextHp: S.level(player, "hitpoints"),
      comboEatTriggered,
      chargesRemaining: state.virtualFoodChargesRemaining,
      maxHp,
      threshold: lowHpThreshold,
    });
    return "success";
  }
}

module.exports = {
  EatFoodActionNode,
  computeEatThreshold,
  findBrewSlot,
  findRestoreSlot,
  isOpponentHoldingSpecThreat,
};
