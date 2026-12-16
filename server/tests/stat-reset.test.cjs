// Run after building: node --test tests/stat-reset.test.cjs
// The Stat Reset Master at the Edgeville bank (plugins/world/StatReset.plugin.js): paid single-skill
// resets, 5,000,000 coins back to level 1 or 15,000,000 coins down to a chosen level.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { scenario } = require("./helpers/scenario.cjs");

const plugin = require("../plugins/world/StatReset.plugin");
const T = plugin._test;
const { MultiChatboxPrompt } = require("../dist/game/model/menu/MultiChatboxPrompt");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const NPC_ID = 50001;
const COINS = 995;
const OPTIONS = (219 << 16) | 1;

const SKILL_KEYS = ["attack", "strength", "defence", "hitpoints", "ranged", "prayer", "magic", "cooking", "woodcutting",
  "fletching", "fishing", "firemaking", "crafting", "smithing", "mining", "herblore", "agility", "thieving", "slayer",
  "farming", "runecrafting", "construction", "hunter", "sailing"];
const skills = (level, extra = {}) => ({
  ...Object.fromEntries(SKILL_KEYS.map((key) => [key, key === "hitpoints" ? Math.max(10, level) : level])),
  ...extra,
});

async function setup(t, account = {}) {
  const s = await scenario(t, { at: [3093, 3502], ...account });
  T.attach({ core: s.core, getPluginConfig: (key, fallback) => fallback, emitCustomEvent: () => {} });
  return s;
}

const manager = (p) => p.getDialogueManager();
function current(p) {
  const d = manager(p).getCurrent();
  return d ? { kind: d.constructor.name, title: d.getTitle?.(), options: d.getOptions?.(), text: d.getText?.() } : null;
}
/** Picks option n (1-based) of the option dialogue showing. */
function pick(p, n) {
  assert.equal(manager(p).handleResume(OPTIONS, n), true, "option " + n + " of " + JSON.stringify(current(p)));
}
function advance(p) {
  manager(p).advance?.();
}
function coinsOf(p) {
  return p.getInventory().getAmount(COINS);
}
function bankCoinsOf(s, p) {
  let total = 0;
  for (let tab = 0; tab < s.core.Bank.BANK_SEARCH_TAB_INDEX; tab++) total += p.getBank(tab).getAmount(COINS);
  return total;
}
function level(s, p, name) {
  return p.getSkillManager().getMaxLevel(s.core.Skill[name]);
}
function xp(s, p, name) {
  return p.getSkillManager().getExperience(s.core.Skill[name]);
}
/** Talk-to, continue past the greeting, pick a tier (1 standard, 2 premium), then page to and pick a skill. */
function startTalk(s, p) {
  T.talk({ player: p, npc: { getId: () => NPC_ID }, npcId: NPC_ID });
}
function chooseTier(p, tier) {
  // The greeting line is showing; continuing opens the tier menu.
  for (let i = 0; i < 3 && current(p)?.kind !== "OptionDialogue"; i++) advance(p);
  pick(p, tier === "premium" ? 2 : 1);
}
function pickSkill(s, p, name) {
  const index = s.core.Skill.values().indexOf(s.core.Skill[name]);
  const page = Math.floor(index / 3);
  for (let i = 0; i < page; i++) {
    const opts = current(p).options;
    pick(p, opts.indexOf("More...") + 1);
  }
  const opts = current(p).options;
  const n = opts.findIndex((label) => label.startsWith(name.charAt(0) + name.slice(1).toLowerCase() + " ("));
  assert.ok(n >= 0, name + " offered in " + JSON.stringify(opts));
  pick(p, n + 1);
}

test("the Stat Reset Master is a custom NPC standing at (3093, 3501) by the Edgeville bank", async (t) => {
  const s = await setup(t);
  const definition = s.core.NpcDefinition.forId(NPC_ID);
  assert.equal(definition.getName(), "Stat Reset Master");
  assert.equal(definition.getActions()[0], "Talk-to");
  const spawn = read("npc-spawns-custom.json").find((entry) => entry.id === NPC_ID);
  assert.deepEqual([spawn.x, spawn.y, spawn.level], [3093, 3501, 0]);
  const row = read("custom-definitions.json").rows.find((entry) => entry.kind === "npc" && entry.id === NPC_ID);
  assert.equal(row.baseId, 2108, "the Wise Old Man's model");
});

test("Talk-to shows both tiers and both prices: 5,000,000 and 15,000,000", async (t) => {
  const s = await setup(t);
  const p = s.player;
  assert.equal(T.STAT_RESET_PRICE, 5000000);
  assert.equal(T.STAT_RESET_PREMIUM_PRICE, 15000000);
  startTalk(s, p);
  assert.match(current(p).text, /5,000,000 coins/);
  assert.match(current(p).text, /15,000,000 coins/);
  advance(p);
  assert.deepEqual(current(p).options, [
    "Reset a skill to level 1 (5,000,000 coins)",
    "Reset a skill to a level I choose (15,000,000 coins)",
    "Never mind.",
  ]);
});

test("a standard reset takes 5,000,000 coins and puts the skill back to level 1", async (t) => {
  const s = await setup(t, { skills: skills(70), inventory: [["Coins", 6000000]] });
  const p = s.player;
  startTalk(s, p);
  chooseTier(p, "standard");
  pickSkill(s, p, "WOODCUTTING");
  const c = current(p);
  assert.match(c.title, /reset Woodcutting to level 1 and delete all its XP/);
  assert.match(c.title, /can't be undone\. Pay 5,000,000 coins\?/);
  assert.deepEqual(c.options, ["Yes, pay 5,000,000 coins.", "No."]);
  pick(p, 1);
  assert.equal(level(s, p, "WOODCUTTING"), 1);
  assert.equal(xp(s, p, "WOODCUTTING"), 0);
  assert.equal(coinsOf(p), 1000000);
  assert.equal(level(s, p, "ATTACK"), 70, "other skills untouched");
});

test("confirmation No does nothing", async (t) => {
  const s = await setup(t, { skills: skills(70), inventory: [["Coins", 6000000]] });
  const p = s.player;
  startTalk(s, p);
  chooseTier(p, "standard");
  pickSkill(s, p, "MINING");
  pick(p, 2);
  assert.equal(level(s, p, "MINING"), 70);
  assert.equal(coinsOf(p), 6000000);
});

test("not enough coins: nothing changes", async (t) => {
  const s = await setup(t, { skills: skills(70), inventory: [["Coins", 4999999]] });
  const p = s.player;
  T.performReset(p, "standard", s.core.Skill.MINING, 1);
  assert.equal(level(s, p, "MINING"), 70);
  assert.equal(coinsOf(p), 4999999);
});

test("coins short in the inventory come from the bank", async (t) => {
  const s = await setup(t, { skills: skills(70), inventory: [["Coins", 1000000]], bank: [["Coins", 4500000]] });
  const p = s.player;
  assert.equal(T.performReset(p, "standard", s.core.Skill.MINING, 1), true);
  assert.equal(level(s, p, "MINING"), 1);
  assert.equal(coinsOf(p), 0);
  assert.equal(bankCoinsOf(s, p), 500000);
});

test("Hitpoints resets to level 10 (1,154 XP), never lower", async (t) => {
  const s = await setup(t, { skills: skills(80), inventory: [["Coins", 20000000]] });
  const p = s.player;
  assert.equal(T.performReset(p, "standard", s.core.Skill.HITPOINTS, 10), true);
  assert.equal(level(s, p, "HITPOINTS"), 10);
  assert.equal(xp(s, p, "HITPOINTS"), 1154);
  assert.equal(p.getHitpoints(), 10);
  assert.equal(T.performReset(p, "standard", s.core.Skill.HITPOINTS, 10), false, "already 10");
  assert.equal(T.performReset(p, "premium", s.core.Skill.HITPOINTS, 5), false, "below 10 refused");
  assert.equal(level(s, p, "HITPOINTS"), 10);
  assert.equal(coinsOf(p), 15000000);
});

test("premium: pick a skill, choose the level, pay 15,000,000", async (t) => {
  const s = await setup(t, { skills: skills(80), inventory: [["Coins", 16000000]] });
  const p = s.player;
  startTalk(s, p);
  chooseTier(p, "premium");
  pickSkill(s, p, "FISHING");
  const action = p.getEnteredAmountAction();
  assert.ok(action, "asks for the level");
  action.execute(50);
  const c = current(p);
  assert.match(c.title, /lower your Fishing from level 80 to level 50/);
  assert.match(c.title, /Pay 15,000,000 coins\?/);
  pick(p, 1);
  assert.equal(level(s, p, "FISHING"), 50);
  assert.equal(xp(s, p, "FISHING"), s.core.SkillManager.getExperienceForLevel(50));
  assert.equal(coinsOf(p), 1000000);
});

test("premium: a level not below the current one, or below the floor, is refused", async (t) => {
  const s = await setup(t, { skills: skills(60), inventory: [["Coins", 20000000]] });
  const p = s.player;
  T.askPremiumLevel(p, s.core.Skill.FISHING);
  p.getEnteredAmountAction().execute(60);
  assert.equal(level(s, p, "FISHING"), 60);
  T.askPremiumLevel(p, s.core.Skill.HITPOINTS);
  p.getEnteredAmountAction().execute(9);
  assert.equal(level(s, p, "HITPOINTS"), 60);
  assert.equal(coinsOf(p), 20000000);
  assert.deepEqual([T.premiumTargets(p, s.core.Skill.HITPOINTS)[0], T.premiumTargets(p, s.core.Skill.FISHING)[0]], [10, 1]);
  assert.equal(T.premiumTargets(p, s.core.Skill.FISHING).at(-1), 59);
});

test("blocked in combat, in the Wilderness, or with boosted or drained stats", async (t) => {
  const s = await setup(t, { skills: skills(70), inventory: [["Coins", 6000000]] });
  const p = s.player;
  const mining = s.core.Skill.MINING;
  p.getSkillManager().setCurrentLevel(s.core.Skill.ATTACK, 75, false);
  T.performReset(p, "standard", mining, 1);
  assert.equal(level(s, p, "MINING"), 70, "boosted");
  p.getSkillManager().setCurrentLevel(s.core.Skill.ATTACK, 70, false);
  p.getSkillManager().setCurrentLevel(s.core.Skill.STRENGTH, 60, false);
  T.performReset(p, "standard", mining, 1);
  assert.equal(level(s, p, "MINING"), 70, "drained");
  p.getSkillManager().setCurrentLevel(s.core.Skill.STRENGTH, 70, false);

  const realCombat = s.core.CombatFactory.inLiveCombat;
  s.core.CombatFactory.inLiveCombat = () => true;
  try { T.performReset(p, "standard", mining, 1); } finally { s.core.CombatFactory.inLiveCombat = realCombat; }
  assert.equal(level(s, p, "MINING"), 70, "in combat");

  const realWild = s.core.Wilderness.isIn;
  s.core.Wilderness.isIn = () => true;
  try { T.performReset(p, "standard", mining, 1); } finally { s.core.Wilderness.isIn = realWild; }
  assert.equal(level(s, p, "MINING"), 70, "in the Wilderness");
  assert.equal(coinsOf(p), 6000000);

  assert.equal(T.performReset(p, "standard", mining, 1), true);
  assert.equal(level(s, p, "MINING"), 1);
});

test("worn gear whose requirements are no longer met comes off into the inventory", async (t) => {
  const s = await setup(t, { skills: skills(70), inventory: [["Coins", 12000000]], equipment: ["Rune platebody", "Rune scimitar"] });
  const p = s.player;
  const worn = () => p.getEquipment().getItems().filter((i) => i && i.getId() > 0).map((i) => i.getDefinition().getName()).sort();
  assert.deepEqual(worn(), ["Rune platebody", "Rune scimitar"]);
  assert.equal(T.performReset(p, "standard", s.core.Skill.DEFENCE, 1), true);
  assert.deepEqual(worn(), ["Rune scimitar"], "platebody needs Defence");
  assert.ok(p.getInventory().getItems().some((i) => i && i.getDefinition().getName() === "Rune platebody"));
  assert.equal(T.performReset(p, "standard", s.core.Skill.ATTACK, 1), true);
  assert.deepEqual(worn(), [], "scimitar needs Attack");
  assert.ok(p.getInventory().getItems().some((i) => i && i.getDefinition().getName() === "Rune scimitar"));
});

test("with a full inventory, unequipped gear goes to the bank", async (t) => {
  const inventory = [["Coins", 6000000], ...Array.from({ length: 27 }, () => "Lobster")];
  const s = await setup(t, { skills: skills(70), inventory, equipment: ["Rune platebody"] });
  const p = s.player;
  assert.equal(T.performReset(p, "standard", s.core.Skill.DEFENCE, 1), true);
  assert.equal(p.getEquipment().getItems().filter((i) => i && i.getId() > 0).length, 0);
  const inBank = [];
  for (let tab = 0; tab < s.core.Bank.BANK_SEARCH_TAB_INDEX; tab++) {
    for (const i of p.getBank(tab).getItems()) if (i && i.getId() > 0) inBank.push(i.getDefinition().getName());
  }
  assert.ok(inBank.includes("Rune platebody"), JSON.stringify(inBank));
});

test("combat level is recalculated after a combat skill reset", async (t) => {
  const s = await setup(t, { skills: skills(90), inventory: [["Coins", 6000000]] });
  const p = s.player;
  const before = p.getSkillManager().getCombatLevel();
  assert.equal(T.performReset(p, "standard", s.core.Skill.STRENGTH, 1), true);
  assert.ok(p.getSkillManager().getCombatLevel() < before);
});
