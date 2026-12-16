/**
 * The Wise Old Man at home sells every skillcape: Talk-to lists the skills the player has 99 in,
 * and the chosen cape is sold through the skill masters' own rules ("skillcapes:buy": 99 in the
 * skill, 99,000 coins, two free slots, the hood free, trimmed with more than one 99). Elsewhere
 * he keeps his own talk.
 */
const Common = require("./Common.HomeHub");

const WISE_OLD_MAN = "Wise Old Man";
const PAGE_SIZE = 3;
const PRICE = 99000;
const NO_99S = "Come back when you have reached level 99 in a skill, and I will sell you its cape.";
const NOT_SOLD = "You need 99,000 coins and two free inventory spaces for a cape and its hood.";

function skillName(skillKey) {
  return skillKey.charAt(0) + skillKey.slice(1).toLowerCase();
}

/** The skills this player could buy a cape for: 99 in them, by the skillcape data's skill list. */
function masteredSkills(player) {
  const query = { player, skills: [] };
  Common.api.emitCustomEvent("skillcapes:mastered", query);
  return query.skills;
}

function npcSay(player, npcId, text) {
  const { DialogueChainBuilder, NpcDialogue, EndDialogue } = Common.api.core;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(new NpcDialogue(0, npcId, text), new EndDialogue(1)));
}

function buy(player, npcId, skillKey) {
  player.getPacketSender().sendInterfaceRemoval();
  const request = { player, skill: skillKey, sold: false };
  Common.api.emitCustomEvent("skillcapes:buy", request);
  if (request.sold) player.sendMessage("The Wise Old Man sells you a " + skillName(skillKey) + " cape and hood for 99,000 coins.");
  else npcSay(player, npcId, NOT_SOLD);
}

/** A page of up to three skills, "More..." when there are more, and "Never mind." */
function showPage(player, npcId, skills, page) {
  const { DialogueChainBuilder, OptionDialogue } = Common.api.core;
  const start = page * PAGE_SIZE;
  const shown = skills.slice(start, start + PAGE_SIZE);
  const more = start + PAGE_SIZE < skills.length || page > 0;
  const labels = shown.map((skill) => skillName(skill) + " cape (99k)");
  if (more) labels.push("More...");
  labels.push("Never mind.");
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      executeOption(option) {
        const index = Number(option) - 1;
        if (index >= 0 && index < shown.length) buy(player, npcId, shown[index]);
        else if (more && index === shown.length) {
          showPage(player, npcId, skills, start + PAGE_SIZE < skills.length ? page + 1 : 0);
        } else player.getPacketSender().sendInterfaceRemoval();
      },
    }, ...labels).setTitle("Buy a skillcape?"),
  ));
}

function talk(event) {
  if (!Common.npcAtHome(event)) return false;
  const npcId = event.definition?.getId?.() ?? event.npcId;
  const skills = masteredSkills(event.player);
  if (skills.length === 0) npcSay(event.player, npcId, NO_99S);
  else showPage(event.player, npcId, skills, 0);
  return true;
}

module.exports = function attach(api) {
  api.onNpcInteraction(WISE_OLD_MAN, { "Talk-to": talk });
};

module.exports._test = { talk, showPage, buy, masteredSkills, PRICE };
