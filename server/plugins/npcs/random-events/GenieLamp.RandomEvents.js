"use strict";
const FixedXp = require("../../modes/xprates/FixedReward.XpRates"); // Val's world: fixed XP rewards are not multiplied by the rates
const LampBoost = require("../../world/ValBoostedLampAndTomeXp.plugin"); // Val: boosted lamp/tome XP (Val:boostedLampAndTomeXp)

// Skill-level reward/slot consumption adapted from Void RandomEventGift.kt (BSD-3).
// The skill is chosen on the xpreward interface (plugins/interface/XpReward.plugin.js).
// The lamp gives 10 x the skill's level: "Your wish has been granted!<br>You have been awarded
// 980 Runecraft XP!". The Book of Knowledge uses the same flow at 15 x level, with its own lines:
// "Your brain power serves you well!<br>You have been awarded 1,275 Agility experience!".
// The xpreward plugin copies the box to chat.
const pending = new WeakMap();

function openReward(api, { player, item, itemId, slot }, multiplier) {
  if (itemId !== api.core.ItemIdentifiers.LAMP && itemId !== api.core.ItemIdentifiers.BOOK_OF_KNOWLEDGE) {
    return false;
  }
  if (!player.isRegistered() || player.getInventory().get(slot) !== item) return true;
  const request = { item, itemId, slot, multiplier };
  pending.set(player, request);
  // Wiki (Lamp): "The Construction option cannot be selected unless the player owns a house."
  const house = { player, owns: true };
  api.emitCustomEvent("construction:owns-house", house);
  const skills = house.owns === false
    ? api.core.Skill.values().filter((skill) => skill !== api.core.Skill.CONSTRUCTION)
    : undefined;
  api.emitCustomEvent("xpreward:open", { player, skills, onConfirm: (skill, name) => grant(api, player, request, skill, name) });
  return true;
}

function rub(api, event) {
  return openReward(api, event, 10);
}

function read(api, event) {
  return openReward(api, event, 15);
}

/** The message box text, or null when the lamp/book is kept. */
function grant(api, player, request, skill, name = skill.getName()) {
  if (pending.get(player) !== request) return null;
  pending.delete(player);
  if (!player.isRegistered()) return null;
  const inventory = player.getInventory();
  if (inventory.get(request.slot) !== request.item || request.item.getId() !== request.itemId) return null;
  const manager = player.getSkillManager();
  const before = manager.getExperience(skill);
  // Val: boosted lamp/tome XP when Val:boostedLampAndTomeXp is on; the message shows what is awarded.
  const xp = LampBoost.boostedAmount(player, skill, manager.getMaxLevel(skill) * request.multiplier, manager);
  // Val's world: the lamp pays its stated amount, a fixed reward the XP rates do not multiply
  // (live's leagues multiply it; Val's rates apply only to XP from actions).
  // Keep the lamp when a world/account rule blocks XP (F2P member skill, XP lock).
  FixedXp.addFixedXp(manager, skill, xp);
  if (manager.getExperience(skill) === before) return null;
  inventory.deleteAtSlot(request.slot, 1);
  if (request.itemId !== api.core.ItemIdentifiers.LAMP) {
    return `Your brain power serves you well!<br>You have been awarded ${xp.toLocaleString("en-GB")} ${name} experience!`;
  }
  return `Your wish has been granted!<br>You have been awarded ${xp} ${name} XP!`;
}

function cleanup({ player }) { pending.delete(player); }

module.exports = { rub, read, grant, cleanup };
