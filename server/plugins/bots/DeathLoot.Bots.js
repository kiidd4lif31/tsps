"use strict";

// What a bot leaves when it dies in the Wilderness. Killed by a real player (or a player's
// follow_player companion), its drop goes to that player alone, with blood money by its PvP profile
// on a PvP world (Presets); killed by anything else it drops nothing, so bots fighting bots do not
// litter the Wilderness with their kits. Elsewhere a bot dies as any player does.

const { Item } = require("../../src/main/typescript/elvarg/game/model/Item");
const { ItemIdentifiers } = require("../../src/main/typescript/elvarg/util/ItemIdentifiers");
const { Wilderness } = require("../../src/main/typescript/elvarg/game/content/wilderness/Wilderness");
const { ATTR_BOT_OWNER } = require("../player-sdk/Server.PlayerSdk");
const LootKeys = require("../items/LootKeys.plugin");
const Presets = require("../modes/pvp/Presets.PvpMode");

const ATTR_RECRUIT_OWNER_USERNAME = ATTR_BOT_OWNER;

let World = null;
let ItemOnGroundManager = null;

/** Called once at register, before any death-loot event fires. */
function initBotDeathLootCoreAccess(api) {
  World = api.getWorld();
  ItemOnGroundManager = api.getItemOnGroundManager();
}

const PROFILE_LOOT_RULES = Object.freeze({
  novice: Object.freeze({
    bloodMoney: 75,
  }),
  standard: Object.freeze({
    bloodMoney: 150,
  }),
  veteran: Object.freeze({
    bloodMoney: 300,
  }),
  elite: Object.freeze({
    bloodMoney: 500,
  }),
});

const BH_ORNAMENT_KITS = Object.freeze([
  Object.freeze({ id: 26707, name: "Dragon claws ornament kit" }),
  Object.freeze({ id: 26709, name: "Dragon warhammer ornament kit" }),
  Object.freeze({ id: 27098, name: "Elder maul ornament kit" }),
  Object.freeze({ id: 26713, name: "Armadyl armour ornament kit" }),
  Object.freeze({ id: 26717, name: "Bandos armour ornament kit" }),
  Object.freeze({ id: 26711, name: "Heavy ballista ornament kit" }),
  Object.freeze({ id: 27121, name: "Dagon'hai robes ornament kit" }),
  Object.freeze({ id: 27113, name: "Elder chaos robes ornament kit" }),
]);

const BH_KIT_DROP_DENOMINATOR = Object.freeze({
  novice: 120,
  standard: 80,
  veteran: 50,
  elite: 30,
});

function isWildernessPkBot(victim, runtime) {
  return Boolean(runtime?.statesByName?.get?.(victim?.getUsername?.())?.pvp);
}

function rollBhOrnamentKitDrop(profileId, rng = Math.random) {
  const denom = BH_KIT_DROP_DENOMINATOR[String(profileId ?? "").toLowerCase()] ?? BH_KIT_DROP_DENOMINATOR.standard;
  if (rng() * denom >= 1) return null;
  const idx = Math.min(BH_ORNAMENT_KITS.length - 1, Math.floor(rng() * BH_ORNAMENT_KITS.length));
  return BH_ORNAMENT_KITS[idx];
}

function rewardBhOrnamentKit(killer, victim, profileId, rng = Math.random) {
  // Not gated on PvpMode: Wilderness PK bots can drop rare BH ornament kits on normal worlds too.
  const kit = rollBhOrnamentKitDrop(profileId, rng);
  if (!kit) return null;
  const payout = resolveBloodMoneyRecipient(killer);
  const recipient = payout?.recipient;
  if (!recipient) return null;
  const loc = victim?.getLocation?.()?.clone?.() ?? victim?.getLocation?.();
  if (loc && ItemOnGroundManager?.registerNonGlobals) {
    ItemOnGroundManager.registerNonGlobals(recipient, new Item(kit.id, 1), loc);
  } else if (recipient.getInventory?.()?.adds) {
    recipient.getInventory().adds(kit.id, 1);
  }
  recipient.getPacketSender?.().sendMessage?.(
    `@red@Rare drop! The Wilderness PKer dropped a ${kit.name}!`
  );
  return kit;
}

const deathLootPlans = new WeakMap();

function getProfileLootRules(profileId) {
  return PROFILE_LOOT_RULES[String(profileId ?? "").toLowerCase()] ?? PROFILE_LOOT_RULES.standard;
}

function isRealPlayer(player) {
  return player?.isRegistered?.() === true && player?.isPlayerBot?.() !== true;
}

function isRecruitedBy(victim, player) {
  const ownerUsername = victim?.getAttribute?.(ATTR_RECRUIT_OWNER_USERNAME);
  const username = player?.getUsername?.();
  return typeof ownerUsername === "string" && typeof username === "string" &&
    ownerUsername.toLowerCase() === username.toLowerCase();
}

function isEligibleBotRewardKill(killer, victim) {
  return isRealPlayer(killer) && !isRecruitedBy(victim, killer) &&
    Wilderness.isIn?.(killer) === true && Wilderness.isIn?.(victim) === true;
}

function shouldSuppressDefaultBotDrops(victim) {
  // Other areas use normal server deaths; only Wilderness bots have custom rewards.
  return victim?.isPlayerBot?.() === true && Wilderness.isIn(victim);
}

function resolveProfileId(victim, runtime) {
  return runtime?.statesByName?.get?.(victim?.getUsername?.())?.pvp?.profileId ?? "standard";
}

function resolveBloodMoneyRecipient(killer) {
  if (!killer) {
    return null;
  }
  if (isRealPlayer(killer)) {
    return {
      recipient: killer,
      viaBot: null,
    };
  }
  if (killer?.isPlayerBot?.() !== true) {
    return null;
  }

  const ownerUsername = killer.getAttribute?.(ATTR_RECRUIT_OWNER_USERNAME);
  if (!ownerUsername) {
    return null;
  }

  const owner = World.getPlayerByName(ownerUsername);
  if (!isRealPlayer(owner)) {
    return null;
  }

  return {
    recipient: owner,
    viaBot: killer,
  };
}

function rewardBloodMoney(killer, victim, amount) {
  // Blood money is the PvP world's currency (PvpMode turns on the PK shops' prices in it); OSRS only has it
  // in Deadman Mode, so a regular world's bot kills pay none.
  if (Presets.isEnabled() !== true) {
    return;
  }
  const payout = resolveBloodMoneyRecipient(killer);
  if (!payout?.recipient || amount <= 0) {
    return;
  }

  const recipient = payout.recipient;
  const viaBot = payout.viaBot;
  if (
    recipient.getInventory?.().contains?.(ItemIdentifiers.BLOOD_MONEY) ||
    (recipient.getInventory?.().getFreeSlots?.() ?? 0) > 0
  ) {
    recipient.getInventory().adds(ItemIdentifiers.BLOOD_MONEY, amount);
  } else {
    ItemOnGroundManager.registerNonGlobals(
      recipient,
      new Item(ItemIdentifiers.BLOOD_MONEY, amount),
      victim.getLocation?.()?.clone?.() ?? victim.getLocation?.()
    );
  }
  if (viaBot) {
    recipient.getPacketSender?.().sendMessage?.(
      `${viaBot.getUsername?.() ?? "Your bot"} has given you ${amount} blood money from his kill.`
    );
    return;
  }
  recipient
    .getPacketSender?.()
    .sendMessage?.(`You've received ${amount} blood money for that kill!`);
}

function getOrCreateDeathLootPlan(victim, killer, runtime) {
  let plan = deathLootPlans.get(victim);
  if (plan) {
    return plan;
  }

  const canRewardKiller = isEligibleBotRewardKill(killer, victim);
  const profileId = resolveProfileId(victim, runtime);
  const rules = getProfileLootRules(profileId);
  if (canRewardKiller) {
    rewardBloodMoney(killer, victim, rules.bloodMoney);
    if (isWildernessPkBot(victim, runtime)) {
      rewardBhOrnamentKit(killer, victim, profileId);
    }
  }

  plan = {
    killer: canRewardKiller ? killer : null,
  };
  deathLootPlans.set(victim, plan);
  return plan;
}

function handleBotDeathItemDrop(event, runtime) {
  const victim = event?.player;
  if (!shouldSuppressDefaultBotDrops(victim)) {
    return;
  }

  const plan = getOrCreateDeathLootPlan(
    victim,
    event?.killer,
    runtime
  );
  const selectedDrop = plan?.killer && event.dropEligible;

  // Use the same skull/protection eligibility for equipped and carried items as players.
  if (selectedDrop && LootKeys.isEligibleKill(event.killer, victim)) {
    return;
  }

  event.handled = true;
  if (!selectedDrop) {
    return;
  }

  const location = event?.location ?? victim?.getLocation?.()?.clone?.();
  if (!location) {
    return;
  }

  ItemOnGroundManager.registerNonGlobals(
    plan.killer,
    event.item?.clone?.() ?? new Item(event.item.getId(), event.item.getAmount?.() ?? 1),
    location
  );
}

function clearBotDeathLootPlan(victim) {
  if (victim) {
    deathLootPlans.delete(victim);
  }
}

module.exports = {
  initBotDeathLootCoreAccess,
  clearBotDeathLootPlan,
  handleBotDeathItemDrop,
  BH_ORNAMENT_KITS,
  BH_KIT_DROP_DENOMINATOR,
  rollBhOrnamentKitDrop,
  rewardBhOrnamentKit,
  getOrCreateDeathLootPlan,
};
