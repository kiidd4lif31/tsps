/**
 * The Stat Reset Master at the Edgeville home (Val's world): a paid service that resets one skill.
 *
 * Talk-to offers two tiers, both prices shown:
 *  - Standard (STAT_RESET_PRICE, 5,000,000 coins): the chosen skill goes back to level 1
 *    (Hitpoints to level 10).
 *  - Premium (STAT_RESET_PREMIUM_PRICE, 15,000,000 coins): the chosen skill goes down to a level
 *    the player picks, from 1 (Hitpoints 10) up to one below its current level. This tier is
 *    isolated in the "Premium tier" section so it can be changed.
 * Both prices can be changed with the settings StatReset:price and StatReset:premiumPrice.
 *
 * The NPC is custom NPC 50001 (data/definitions/custom-definitions.json: the Wise Old Man's
 * model, named "Stat Reset Master"), spawned in npc-spawns-custom.json at (3093, 3501), against
 * the north wall of the Edgeville bank.
 *
 * Safety: refused in combat, in the Wilderness, or while any skill is boosted or drained; Hitpoints
 * never goes below 10; worn items whose requirements are no longer met come off into the
 * inventory, or the bank when the inventory is full; combat level, prayer points and the skills
 * tab are updated; every reset is logged.
 */

// --- Prices (one place) ---------------------------------------------------------------------
const STAT_RESET_PRICE = 5_000_000;
const STAT_RESET_PREMIUM_PRICE = 15_000_000;
const PRICE_CONFIG = "StatReset:price";
const PREMIUM_PRICE_CONFIG = "StatReset:premiumPrice";

const NPC_NAME = "Stat Reset Master";
const HITPOINTS_FLOOR = 10;
/** A skill at or above this level asks for a second confirmation. */
const SECOND_CONFIRM_LEVEL = 90;
const SKILLS_PER_PAGE = 3;

const TIERS = Object.freeze({ standard: "standard", premium: "premium" });

let api = null;
let core = null;

function coins(amount) {
  return Number(amount).toLocaleString("en-US");
}

function priceOf(tier) {
  // Literal keys, so the settings completeness check sees each one being read.
  const value = tier === TIERS.premium
    ? Number(api?.getPluginConfig?.("StatReset:premiumPrice", STAT_RESET_PREMIUM_PRICE) ?? STAT_RESET_PREMIUM_PRICE)
    : Number(api?.getPluginConfig?.("StatReset:price", STAT_RESET_PRICE) ?? STAT_RESET_PRICE);
  const fallback = tier === TIERS.premium ? STAT_RESET_PREMIUM_PRICE : STAT_RESET_PRICE;
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function skillName(skill) {
  const name = String(skill.getName());
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

function floorLevel(skill) {
  return skill === core.Skill.HITPOINTS ? HITPOINTS_FLOOR : 1;
}

function baseLevel(player, skill) {
  return player.getSkillManager().getMaxLevel(skill);
}

// --- Dialogues -------------------------------------------------------------------------------

function options(player, title, entries) {
  const { DialogueChainBuilder, OptionDialogue } = core;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      // Option resumes carry their one-based choice.
      executeOption(option) {
        const entry = entries[Number(option) - 1];
        if (entry) entry[1]();
        else player.getPacketSender().sendInterfaceRemoval();
      },
    }, ...entries.map(([label]) => label)).setTitle(title),
  ));
}

function npcSay(player, npcId, text, then) {
  const { DialogueChainBuilder, NpcDialogue, ActionDialogue, EndDialogue } = core;
  const chain = new DialogueChainBuilder().add(new NpcDialogue(0, npcId, text));
  if (then) chain.add(new ActionDialogue(1, { execute: then }));
  else chain.add(new EndDialogue(1));
  player.getDialogueManager().startDialogues(chain);
}

function close(player) {
  player.getPacketSender().sendInterfaceRemoval();
}

/** Talk-to: both tiers and both prices. */
function talk(event) {
  const player = event.player;
  const npcId = event.npc?.getId?.() ?? event.npcId;
  const standard = priceOf(TIERS.standard);
  const premium = priceOf(TIERS.premium);
  npcSay(player, npcId,
    `I can reset one of your skills. A full reset back to level 1 costs ${coins(standard)} coins.<br>` +
    `Resetting a skill to a level you choose costs ${coins(premium)} coins.`,
    () => options(player, "Select an option", [
      [`Reset a skill to level 1 (${coins(standard)} coins)`, () => chooseSkill(player, TIERS.standard, 0)],
      [`Reset a skill to a level I choose (${coins(premium)} coins)`, () => chooseSkill(player, TIERS.premium, 0)],
      ["Never mind.", () => close(player)],
    ]));
  return true;
}

/** The skill picker: pages of three skills in skills-tab order, "More..." and "Never mind.". */
function chooseSkill(player, tier, page) {
  const skills = core.Skill.values();
  const pages = Math.ceil(skills.length / SKILLS_PER_PAGE);
  const current = ((page % pages) + pages) % pages;
  const shown = skills.slice(current * SKILLS_PER_PAGE, current * SKILLS_PER_PAGE + SKILLS_PER_PAGE);
  const entries = shown.map((skill) => [`${skillName(skill)} (level ${baseLevel(player, skill)})`, () => skillChosen(player, tier, skill)]);
  if (pages > 1) entries.push(["More...", () => chooseSkill(player, tier, current + 1)]);
  entries.push(["Never mind.", () => close(player)]);
  options(player, tier === TIERS.premium ? "Which skill? (premium)" : "Which skill?", entries);
}

function skillChosen(player, tier, skill) {
  const blocked = blockReason(player);
  if (blocked) return npcless(player, blocked);
  const level = baseLevel(player, skill);
  if (level <= floorLevel(skill)) {
    close(player);
    player.sendMessage(`Your ${skillName(skill)} is already level ${level}; there is nothing to reset.`);
    return;
  }
  if (tier === TIERS.premium) return askPremiumLevel(player, skill);
  confirm(player, TIERS.standard, skill, floorLevel(skill), false);
}

function npcless(player, text) {
  const { DialogueChainBuilder, StatementDialogue, EndDialogue } = core;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder()
    .add(new StatementDialogue(0, text), new EndDialogue(1)));
}

// --- Premium tier (isolated: change what the premium tier does here) --------------------------

/** Premium: the levels the player may reset `skill` to, lowest first. */
function premiumTargets(player, skill) {
  const targets = [];
  for (let level = floorLevel(skill); level < baseLevel(player, skill); level++) targets.push(level);
  return targets;
}

/** Premium: asks for the target level, then confirms. */
function askPremiumLevel(player, skill) {
  const targets = premiumTargets(player, skill);
  const low = targets[0];
  const high = targets[targets.length - 1];
  close(player);
  player.setEnteredAmountAction({
    execute(amount) {
      const target = Math.floor(Number(amount));
      if (!Number.isFinite(target) || target < low || target > high) {
        player.sendMessage(`Choose a ${skillName(skill)} level from ${low} to ${high}. Your ${skillName(skill)} stays as it is.`);
        return;
      }
      confirm(player, TIERS.premium, skill, target, false);
    },
  });
  player.getPacketSender().sendEnterAmountPrompt(
    `Reset ${skillName(skill)} to which level? (${low}-${high})`);
}

// --- Confirmation and payment ----------------------------------------------------------------

function confirmText(player, tier, skill, target) {
  const name = skillName(skill);
  const price = priceOf(tier);
  const from = baseLevel(player, skill);
  if (tier === TIERS.premium) {
    return `This will lower your ${name} from level ${from} to level ${target}. The XP above level ${target} will be deleted. This can't be undone. Pay ${coins(price)} coins?`;
  }
  const floor = floorLevel(skill);
  return `This will reset ${name} to level ${floor} and delete all its XP. This can't be undone. Pay ${coins(price)} coins?`;
}

function confirm(player, tier, skill, target, second) {
  const price = priceOf(tier);
  let title = confirmText(player, tier, skill, target);
  const needsSecond = baseLevel(player, skill) >= SECOND_CONFIRM_LEVEL;
  if (second) title = `Are you sure? Your ${skillName(skill)} is level ${baseLevel(player, skill)}. ` + title;
  options(player, title, [
    [`Yes, pay ${coins(price)} coins.`, () => {
      if (needsSecond && !second) return confirm(player, tier, skill, target, true);
      performReset(player, tier, skill, target);
    }],
    ["No.", () => close(player)],
  ]);
}

// --- Safety ----------------------------------------------------------------------------------

/** Why the player can't reset a skill right now, or null. */
function blockReason(player) {
  const { CombatFactory, Wilderness, Skill } = core;
  if (CombatFactory.inLiveCombat(player) || CombatFactory.inCombat(player)) {
    return "You can't reset a skill while you're in combat.";
  }
  if (Wilderness.isIn(player)) return "You can't reset a skill in the Wilderness.";
  const skills = player.getSkillManager();
  for (const skill of Skill.values()) {
    const current = skills.getCurrentLevel(skill);
    const resting = skills.getRestingLevel(skill);
    // Hitpoints below its level is damage and Prayer below its level is used prayer points.
    const drainedCounts = skill !== Skill.HITPOINTS && skill !== Skill.PRAYER;
    if (current > resting || (drainedCounts && current < resting)) {
      return "Your stats are boosted or drained. Wait until they return to normal, then try again.";
    }
  }
  return null;
}

// --- Coins: inventory first, then the bank ---------------------------------------------------

function bankTabs(player) {
  const tabs = [];
  for (let tab = 0; tab < core.Bank.BANK_SEARCH_TAB_INDEX; tab++) {
    const bank = player.getBank(tab);
    if (bank) tabs.push(bank);
  }
  return tabs;
}

function bankCoins(player) {
  const id = core.ItemIdentifiers.COINS;
  return bankTabs(player).reduce((total, bank) => total + bank.getAmount(id), 0);
}

function takeCoins(player, amount) {
  const id = core.ItemIdentifiers.COINS;
  const inventory = player.getInventory();
  const fromInventory = Math.min(amount, inventory.getAmount(id));
  const fromBank = amount - fromInventory;
  if (fromInventory > 0) inventory.deleteNumber(id, fromInventory);
  let rest = fromBank;
  for (const bank of bankTabs(player)) {
    if (rest <= 0) break;
    const taken = Math.min(rest, bank.getAmount(id));
    if (taken <= 0) continue;
    bank.delete(id, taken);
    bank.refreshItems?.();
    rest -= taken;
  }
  return { fromInventory, fromBank, paid: rest === 0 };
}

// --- Gear ------------------------------------------------------------------------------------

function wornItems(player) {
  const equipment = player.getEquipment();
  const worn = [];
  for (let slot = 0; slot < equipment.capacity(); slot++) {
    const item = equipment.getItems()[slot];
    if (item && item.getId() > 0) worn.push({ slot, item });
  }
  return worn;
}

function unmetWorn(player) {
  return wornItems(player).filter(({ item }) => !core.EquipmentRequirements.meets(player, item.getDefinition()));
}

/** Where a worn item can go: the inventory, else a bank tab. Null when neither has room. */
function destinationFor(player, item) {
  const inventory = player.getInventory();
  const stacks = item.getDefinition().isStackable() && inventory.getItems().some((held) => held && held.getId() === item.getId());
  if (stacks ? inventory.getAddableAmount(item) >= item.getAmount() : inventory.getFreeSlots() > 0) return { where: "inventory" };
  const tab = bankTabs(player).find((bank) => bank.canTake(item));
  return tab ? { where: "bank", tab } : null;
}

/** Takes worn items off into the inventory, or the bank when the inventory is full. */
function unequipWorn(player, worn) {
  const { Item, PluginManager, Equipment, BonusManager, WeaponInterfaceManager, Flag } = core;
  const removed = [];
  for (const { slot, item } of worn) {
    if (player.getEquipment().getItems()[slot] !== item) continue;
    if (PluginManager.emitCanUnequip?.(player, slot, item) === false) continue;
    const destination = destinationFor(player, item);
    if (!destination) continue;
    player.getEquipment().setItem(slot, new Item(-1, 0));
    if (destination.where === "inventory") player.getInventory().add(item, false);
    else destination.tab.add(item, false);
    if (slot === Equipment.WEAPON_SLOT) {
      player.setSpecialActivated?.(false);
      WeaponInterfaceManager.assign(player);
    }
    removed.push({ name: item.getDefinition().getName(), where: destination.where });
  }
  if (removed.length) {
    player.getEquipment().refreshItems();
    player.getInventory().refreshItems();
    BonusManager.update(player);
    player.getUpdateFlag().flag(Flag.APPEARANCE);
  }
  return removed;
}

/** Worn items that would come off once `skill` is `target`, checked against the new levels. */
function gearAfterReset(player, skill, target) {
  const skills = player.getSkillManager();
  const levels = [];
  for (const other of core.Skill.values()) levels[other.getIndex()] = other === skill ? target : skills.getMaxLevel(other);
  const view = {
    getSkillManager: () => ({
      getMaxLevel: (other) => (other === skill ? target : skills.getMaxLevel(other)),
      getCombatLevel: () => core.SkillManager.calculateCombatLevel(levels),
    }),
  };
  return wornItems(player).filter(({ item }) => !core.EquipmentRequirements.meets(view, item.getDefinition()));
}

/**
 * Plans where each item would go, in order: the inventory first, then the bank. False when one
 * has nowhere to go. Coins paid from the inventory can free a slot, which is ignored.
 */
function gearFits(player, worn) {
  let freeInventory = player.getInventory().getFreeSlots();
  for (const { item } of worn) {
    const inventory = player.getInventory();
    const stacks = item.getDefinition().isStackable() && inventory.getItems().some((held) => held && held.getId() === item.getId());
    if (stacks && inventory.getAddableAmount(item) >= item.getAmount()) continue;
    if (!stacks && freeInventory > 0) { freeInventory -= 1; continue; }
    if (bankTabs(player).some((bank) => bank.canTake(item))) continue;
    return false;
  }
  return true;
}

// --- The reset -------------------------------------------------------------------------------

function performReset(player, tier, skill, target, pinChecked = false) {
  close(player);
  const name = skillName(skill);
  const price = priceOf(tier);
  const skills = player.getSkillManager();
  const refuse = (text) => { player.sendMessage(text); return false; };

  const blocked = blockReason(player);
  if (blocked) return refuse(blocked);
  const before = baseLevel(player, skill);
  if (target < floorLevel(skill) || target >= before) {
    return refuse(`Your ${name} can't be reset to level ${target}.`);
  }

  const inventoryCoins = player.getInventory().getAmount(core.ItemIdentifiers.COINS);
  if (inventoryCoins + bankCoins(player) < price) {
    return refuse(`You need ${coins(price)} coins to reset your ${name}.`);
  }
  // Coins from the bank are behind the Bank PIN, as the bank itself is.
  if (!pinChecked && inventoryCoins < price) {
    const pin = { player, feature: "stat-reset", resume: () => performReset(player, tier, skill, target, true) };
    api.emitCustomEvent("bank-pin:guard", pin);
    if (pin.locked) return false;
  }

  const gear = gearAfterReset(player, skill, target);
  const stuck = gear.find(({ slot, item }) => core.PluginManager.emitCanUnequip?.(player, slot, item) === false);
  if (stuck) {
    return refuse(`You can't take off your ${stuck.item.getDefinition().getName()} here, so your ${name} can't be reset right now.`);
  }
  if (!gearFits(player, gear)) {
    return refuse("Your inventory and bank are full, so the equipment you could no longer wear has nowhere to go. Make some room first.");
  }

  const paid = takeCoins(player, price);
  if (!paid.paid) return refuse(`You need ${coins(price)} coins to reset your ${name}.`);

  const beforeXp = skills.getExperience(skill);
  const xp = core.SkillManager.getExperienceForLevel(target);
  skills.setExperiences(skill, xp, false).setMaxLevels(skill, target, false).setCurrentLevel(skill, target, false);
  if (skill === core.Skill.HITPOINTS) player.setHitpoints(target);
  if (skill === core.Skill.PRAYER) core.PrayerHandler.deactivatePrayers(player);
  skills.updateSkill(skill);
  player.getPacketSender().sendSkillsSnapshot?.();

  const removed = unequipWorn(player, unmetWorn(player));
  core.BonusManager.update(player);
  core.WeaponInterfaceManager.assign(player);
  player.getUpdateFlag().flag(core.Flag.APPEARANCE);

  const paidFrom = paid.fromBank > 0 ? `${coins(paid.fromInventory)} from inventory, ${coins(paid.fromBank)} from bank` : "inventory";
  console.log(`[stat-reset] ${player.getUsername()} ${tier}: ${name} level ${before} (${beforeXp} XP) -> level ${target} (${xp} XP) for ${price} coins (${paidFrom})` +
    (removed.length ? `; unequipped ${removed.map((entry) => `${entry.name} to ${entry.where}`).join(", ")}` : ""));

  player.sendMessage(`Your ${name} has been reset to level ${target} for ${coins(price)} coins.` +
    (paid.fromBank > 0 ? ` ${coins(paid.fromBank)} coins were taken from your bank.` : ""));
  for (const entry of removed) {
    player.sendMessage(`Your ${entry.name} has been removed to your ${entry.where === "bank" ? "bank" : "inventory"}.`);
  }
  return true;
}

module.exports = {
  name: "StatReset",
  description: "The Stat Reset Master at the Edgeville bank: paid single-skill resets, to level 1 or to a chosen level.",
  config: {
    [PRICE_CONFIG]: {
      type: "number", label: "Stat reset price (coins)", default: STAT_RESET_PRICE, min: 0, max: 2147483647, integer: true,
      help: "Coins to reset one skill back to level 1 (Hitpoints to 10) at the Stat Reset Master.",
    },
    [PREMIUM_PRICE_CONFIG]: {
      type: "number", label: "Premium stat reset price (coins)", default: STAT_RESET_PREMIUM_PRICE, min: 0, max: 2147483647, integer: true,
      help: "Coins to reset one skill down to a level the player chooses at the Stat Reset Master.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.onNpcInteraction(NPC_NAME, { "Talk-to": talk });
  },
  _test: {
    talk, chooseSkill, skillChosen, confirm, performReset, blockReason, premiumTargets, askPremiumLevel,
    priceOf, gearAfterReset,
    STAT_RESET_PRICE, STAT_RESET_PREMIUM_PRICE, NPC_NAME, TIERS,
    attach(pluginApi) { api = pluginApi; core = pluginApi.core; },
  },
};
