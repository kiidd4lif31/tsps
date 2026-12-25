// Scatter Ashes (https://oldschool.runescape.wiki/w/Purging_staff):
// 25% special energy; demon-only Demonbane magic strike using the strongest Demonbane tier
// for the caster's Magic level (Inferior 16 / Superior 23 / Dark 30), with Purging staff
// demonbane scaling (+50% damage / +80% accuracy with Mark of Darkness; +25% damage / +20%
// accuracy without, scaled by any target demonbane vulnerability). If the special attack kills
// the target, the 25% special attack energy is refunded immediately.
module.exports = function registerPurgingStaffSpecialAttack(api) {
  const {
    Animation,
    CombatMethod,
    CombatSpecial,
    CombatType,
    DamageFormulas,
    Graphic,
    ItemIdentifiers,
    MagicCombatMethod,
    Misc,
    PendingHit,
    Skill,
    World,
  } = api.core;

  const DRAIN = 25;
  // rsprox_transcripts/235/03315.txt:39781 and :40372 (against a skeleton, the purging staff worn): the special is
  // disarmed with this line and no energy is spent.
  const REFUSAL = "You can't use this special attack against non-demon enemies.";
  const REFUND_MESSAGE = "Your Purging staff restores your special attack energy.";

  // Cache sequence 8977 (HUMAN_SPELLCAST_DEMONBANE) and Arceuus Demonbane spotanims from CombatSpells.ts.
  const CAST_ANIMATION = new Animation(8977);
  const DEMONBANE_TIERS = [
    { level: 82, name: "Dark Demonbane", baseMaxHit: 30, startGraphic: 1869, endGraphic: 1870 },
    { level: 62, name: "Superior Demonbane", baseMaxHit: 23, startGraphic: 1867, endGraphic: 1868 },
    { level: 1, name: "Inferior Demonbane", baseMaxHit: 16, startGraphic: 1865, endGraphic: 1866 },
  ];

  const DEMONBANE_VULNERABILITY_ATTRIBUTE = "combat:demonbane-vulnerability";

  function isDemon(target) {
    return target?.isNpc?.() === true && target.getAsNpc().getCurrentDefinition().hasAttribute("demon");
  }

  function hasMarkOfDarkness(character) {
    return Number(character?.getAttribute?.("arceuus:mark-until") ?? 0) > World.getProcessCycle();
  }

  function tierFor(character) {
    const magic = character?.isPlayer?.()
      ? character.getAsPlayer().getSkillManager().getCurrentLevel(Skill.MAGIC)
      : 82;
    return DEMONBANE_TIERS.find((t) => magic >= t.level) ?? DEMONBANE_TIERS[DEMONBANE_TIERS.length - 1];
  }

  function scaledDemonbane(target, multiplier) {
    const vulnerability = Number(target?.getAttribute?.(DEMONBANE_VULNERABILITY_ATTRIBUTE));
    return vulnerability > 0 ? 1 + (multiplier - 1) * vulnerability : multiplier;
  }

  function demonbaneMaxHit(character, target) {
    const tier = tierFor(character);
    const baseMult = hasMarkOfDarkness(character) ? 1.5 : 1.25;
    const mult = scaledDemonbane(target, baseMult);
    const scaled = Math.floor(tier.baseMaxHit * mult);
    return Math.max(1, DamageFormulas.applyMagicDamageBonus(character, scaled));
  }

  const lastTierByAttacker = new WeakMap();

  class PurgingStaffCombatMethod extends CombatMethod {
    hits(character, target) {
      const hit = new PendingHit(character, target, this, 2);
      if (hit.isAccurate() && character.isPlayer()) {
        const maxHit = demonbaneMaxHit(character, target);
        hit.setTotalDamage(Misc.randomInclusive(1, maxHit));
      }
      return [hit];
    }

    type() {
      return CombatType.MAGIC;
    }

    canAttack(character, target) {
      if (!isDemon(target)) {
        character.sendMessage(REFUSAL);
        character.setSpecialActivated(false);
        if (character.isPlayer()) CombatSpecial.updateBar(character.getAsPlayer());
        return false;
      }
      return super.canAttack(character, target);
    }

    start(character, target) {
      CombatSpecial.drain(character, DRAIN);
      const tier = tierFor(character);
      lastTierByAttacker.set(character, tier);
      character.performAnimation(CAST_ANIMATION);
      character.performGraphic(new Graphic(tier.startGraphic));
    }

    handleAfterHitEffects(hit) {
      const attacker = hit.getAttacker();
      const target = hit.getTarget();
      const tier = lastTierByAttacker.get(attacker) ?? tierFor(attacker);
      if (target) {
        target.performGraphic(hit.isAccurate() ? new Graphic(tier.endGraphic) : MagicCombatMethod.SPLASH_GRAPHIC);
      }
      if (
        attacker?.isPlayer?.() &&
        target &&
        (target.getHitpoints() <= 0 || target.isDying?.() === true)
      ) {
        const player = attacker.getAsPlayer();
        player.setSpecialPercentage(Math.min(100, player.getSpecialPercentage() + DRAIN));
        CombatSpecial.updateBar(player);
        player.sendMessage(REFUND_MESSAGE);
      }
    }

    attackSpeed() {
      return 5;
    }

    attackDistance() {
      return 10;
    }

    finished(character, target) {
      character.getCombat().reset(false);
      character.setMobileInteraction(target);
      character.getMovementQueue().reset();
    }
  }

  api.registerCombatSpecial({
    id: "purging_staff",
    itemIds: [ItemIdentifiers.PURGING_STAFF, ItemIdentifiers.PURGING_STAFF_2],
    drainAmount: DRAIN,
    strengthMultiplier: 1.5,
    accuracyMultiplier: 1.8,
    traits: {
      hitCount: 1,
      accuracyMultiplier: 1.8,
      damageMultiplier: 1.5,
      rollAttackType: "magic",
      damageType: "magic",
    },
    combatMethod: new PurgingStaffCombatMethod(),
  });
};
