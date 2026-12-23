// Run after yarn build: node --test tests/val-boosted-lamp-tome-xp.test.cjs
// Val: XP lamps, the Book of Knowledge and XP tomes pay boosted XP when Val:boostedLampAndTomeXp is on:
// Normal/Ironman 15x in a skill below 99 and 10x once it is 99, Realism 3x. Off under node --test by default.
// Point shops and minigame/activity hand-ins stay at their stated XP; mode rates never stack on top.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const XpReward = require("../plugins/interface/XpReward.plugin");
const FixedXp = require("../plugins/modes/xprates/FixedReward.XpRates");
const Val = require("../plugins/world/ValBoostedLampAndTomeXp.plugin");
const Genie = require("../plugins/npcs/random-events/GenieLamp.RandomEvents");
const DiaryLamps = require("../plugins/achievements/diaries/Lamps.AchievementDiaries");
const CombatLamps = require("../plugins/achievements/combatachievements/Rewards.CombatAchievements");
const QuestLamps = require("../plugins/items/QuestRewardLamps.plugin");
const Museum = require("../plugins/world/Museum.plugin");
const GridLamps = require("../plugins/modes/gridmaster/Rewards.GridMaster");
const TempleTrekking = require("../plugins/minigames/TempleTrekking.plugin");
const Weekend = require("../plugins/world/DoubleXpWeekend.plugin");
const DoubleXp = require("../plugins/commands/DoubleXp.plugin");
const CAData = require("../plugins/achievements/combatachievements/Data.CombatAchievements");

const SWITCH = "Val:boostedLampAndTomeXp";
const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };

let core;
let next = 7000;
before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
});
after(() => { setSwitch(undefined); PM.emitServerShutdown({}); });

function actor(t, { level = 50, mode = "normal" } = {}) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++);
  p.setUsername("lampboost" + p.getIndex());
  p.setRegistered(true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.needsPlacement = false;
  for (const skill of core.Skill.values()) p.getSkillManager().setMaxLevels(skill, level, false).setCurrentLevels(skill, level, false);
  if (mode === "realism") p.setAttribute("realism:enabled", true);
  else if (mode !== "normal") p.setAttribute("ironman:mode", mode);
  const c = new ClientConnection(channel);
  c.player = p;
  t.after(() => {
    PM.emitPlayerLogout({ player: p, username: p.getUsername() });
    p.setRegistered(false);
    core.TaskManager.cancelTasks(p.getIndex());
  });
  return { p, c, inv: p.getInventory() };
}
const xp = (f, skill) => f.p.getSkillManager().getExperience(skill);
async function send(f, packet) {
  await f.c.dispatch([packet]);
  f.c.processTurnPackets();
}
function xpSlot(skill) {
  for (let slot = 0; slot < 24; slot++) if (XpReward._test.skillForSlot(slot) === skill) return slot;
  assert.fail("no xpreward slot for the skill");
}
/** Rubs the held item (option) and picks the skill on the XP reward interface; returns the XP gained. */
async function rubAndChoose(f, itemId, skill, option = "Rub") {
  const slot = f.inv.getItems().findIndex((held) => held?.getId() === itemId);
  assert.ok(slot >= 0, "item " + itemId + " held");
  const before = xp(f, skill);
  await send(f, { type: "inventory_action", slot, itemId, widgetId: 3214, option });
  await send(f, { type: "dialogue_continue", widgetId: 240 << 16, childIndex: xpSlot(skill) });
  f.p.getDialogueManager().reset();
  f.p.getPacketSender().sendInterfaceRemoval();
  return xp(f, skill) - before;
}
function give(f, itemId) { f.inv.add(new core.Item(itemId, 1), true); }

const LAMP = 2528, BOOK = 11640, DIARY_HARD = 13147, QUEST_LAMP = 34755, MUSEUM_LAMP = 11185, FISHING_TOME_1 = 7779;
const caLamp = () => CAData.tiers()[0];

/** Rubs each lamp/tome site for Fishing and returns the XP gained. */
async function gains(t, opts, mult) {
  const out = {};
  let f = actor(t, opts); give(f, LAMP);
  out.genie = await rubAndChoose(f, LAMP, core.Skill.FISHING);
  f = actor(t, opts); give(f, BOOK);
  out.book = await rubAndChoose(f, BOOK, core.Skill.FISHING, "Read");
  f = actor(t, opts); give(f, DIARY_HARD);
  out.diary = await rubAndChoose(f, DIARY_HARD, core.Skill.FISHING);
  f = actor(t, opts);
  const tier = caLamp();
  f.p.setAttribute("combat-achievements:claimed", CAData.tiers().map((x) => x.tier));
  give(f, tier.lamp);
  out.combat = await rubAndChoose(f, tier.lamp, core.Skill.FISHING);
  f = actor(t, opts); give(f, QUEST_LAMP);
  out.questLamp = await rubAndChoose(f, QUEST_LAMP, core.Skill.FISHING);
  f = actor(t, opts); give(f, MUSEUM_LAMP);
  out.museum = await rubAndChoose(f, MUSEUM_LAMP, core.Skill.FISHING);
  f = actor(t, opts); give(f, FISHING_TOME_1);
  const before = xp(f, core.Skill.FISHING);
  const slot = f.inv.getItems().findIndex((held) => held?.getId() === FISHING_TOME_1);
  await send(f, { type: "inventory_action", slot, itemId: FISHING_TOME_1, widgetId: 3214, option: "Read" });
  out.tome = xp(f, core.Skill.FISHING) - before;
  out.f = f;
  return out;
}

function expectedBase(level) {
  const ca = 5000;
  return { genie: level * 10, book: level * 15, diary: 15000, combat: ca, questLamp: 500, museum: 1000 };
}

test("switch Val:boostedLampAndTomeXp: declared, unset in world.json, off under node --test, on live, explicit boolean wins", () => {
  assert.equal(Val.config[SWITCH].type, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false);
  setSwitch(undefined);
  assert.equal(Val.isEnabled(), false);
  setSwitch(true);
  assert.equal(Val.isEnabled(), true);
  setSwitch(false);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(Val.isEnabled(), false, "explicit false wins live");
    setSwitch(undefined);
    assert.equal(Val.isEnabled(), true, "on live when unset");
  } finally { process.env.NODE_TEST_CONTEXT = saved; }
  setSwitch(undefined);
});

test("off by default under node --test: every lamp and tome pays its stated XP", async (t) => {
  setSwitch(undefined);
  const g = await gains(t, { level: 50 });
  const base = expectedBase(50);
  for (const k of Object.keys(base)) assert.equal(g[k], base[k], k);
  assert.ok(g.tome >= 1100 && g.tome <= 1650, "tome tier 1 stated 1,100-1,650: " + g.tome);
  assert.equal(g.f.inv.getAmount(FISHING_TOME_1), 0, "tome read");
});

const cases = [
  ["normal below 99", { level: 50, mode: "normal" }, 15],
  ["ironman below 99", { level: 50, mode: "ironman" }, 15],
  ["hardcore below 99", { level: 50, mode: "hardcore" }, 15],
  ["normal at 99", { level: 99, mode: "normal" }, 10],
  ["ultimate at 99", { level: 99, mode: "ultimate" }, 10],
  ["realism below 99", { level: 50, mode: "realism" }, 3],
  ["realism at 99", { level: 99, mode: "realism" }, 3],
];
for (const [label, opts, mult] of cases) {
  test("on: " + label + " lamps and tomes pay " + mult + "x", async (t) => {
    setSwitch(true);
    try {
      const g = await gains(t, opts);
      const base = expectedBase(opts.level);
      for (const k of Object.keys(base)) assert.equal(g[k], base[k] * mult, k);
      assert.ok(g.tome >= 1100 * mult && g.tome <= 1650 * mult, "tome " + g.tome);
    } finally { setSwitch(undefined); }
  });
}

const dialogueText = (f) => String(f.p.getDialogueManager().getCurrent()?.getText?.() ?? "");
/** Rubs and chooses, returning [xp gained, reward dialogue text]. */
async function rubText(f, itemId, skill, option = "Rub") {
  const slot = f.inv.getItems().findIndex((held) => held?.getId() === itemId);
  assert.ok(slot >= 0, "item " + itemId + " held");
  const before = xp(f, skill);
  await send(f, { type: "inventory_action", slot, itemId, widgetId: 3214, option });
  await send(f, { type: "dialogue_continue", widgetId: 240 << 16, childIndex: xpSlot(skill) });
  const text = dialogueText(f);
  f.p.getDialogueManager().reset();
  f.p.getPacketSender().sendInterfaceRemoval();
  return [xp(f, skill) - before, text];
}
const fmt = (n) => n.toLocaleString("en-GB");

test("on: reward messages show the boosted XP actually awarded", async (t) => {
  setSwitch(true);
  try {
    for (const [opts, mult] of [[{ level: 50 }, 15], [{ level: 99 }, 10], [{ level: 50, mode: "realism" }, 3]]) {
      const fishing = core.Skill.FISHING.getName();
      let f = actor(t, opts); give(f, LAMP);
      let [gained, text] = await rubText(f, LAMP, core.Skill.FISHING);
      assert.equal(gained, 500 * mult * (opts.level / 50));
      assert.equal(text, "Your wish has been granted!<br>You have been awarded " + gained + " " + fishing + " XP!", "genie " + mult);

      f = actor(t, opts); give(f, BOOK);
      [gained, text] = await rubText(f, BOOK, core.Skill.FISHING, "Read");
      assert.equal(gained, 750 * mult * (opts.level / 50));
      assert.equal(text, "Your brain power serves you well!<br>You have been awarded " + fmt(gained) + " " + fishing + " experience!", "book " + mult);

      f = actor(t, opts); give(f, DIARY_HARD);
      [gained, text] = await rubText(f, DIARY_HARD, core.Skill.FISHING);
      assert.equal(gained, 15000 * mult);
      assert.ok(text.includes("awarded " + fmt(gained) + " " + fishing + " experience!"), "diary " + mult + ": " + text);

      f = actor(t, opts); give(f, QUEST_LAMP);
      [gained, text] = await rubText(f, QUEST_LAMP, core.Skill.FISHING);
      assert.equal(gained, 500 * mult);
      assert.ok(text.includes("awarded " + fmt(gained) + " " + fishing + " experience!"), "quest lamp " + mult + ": " + text);

      f = actor(t, opts); give(f, MUSEUM_LAMP);
      [gained, text] = await rubText(f, MUSEUM_LAMP, core.Skill.FISHING);
      assert.equal(gained, 1000 * mult);
      assert.ok(text.includes("awarded " + fmt(gained) + " " + fishing + " experience!"), "museum " + mult + ": " + text);

      f = actor(t, opts);
      f.p.setAttribute("combat-achievements:claimed", CAData.tiers().map((x) => x.tier));
      give(f, caLamp().lamp);
      [gained, text] = await rubText(f, caLamp().lamp, core.Skill.FISHING);
      assert.equal(gained, 5000 * mult);
      assert.ok(text.includes("awarded " + fmt(gained) + " " + fishing + " experience!"), "combat lamp " + mult + ": " + text);
    }
  } finally { setSwitch(undefined); }
});

test("on: the lamp that carries a skill to 99 still gets 15x; a skill already 99 gets 10x", (t) => {
  setSwitch(true);
  try {
    const f = actor(t, { level: 98 });
    const m = f.p.getSkillManager();
    assert.equal(Val.multiplierFor(f.p, core.Skill.FISHING, m), 15);
    m.setExperience(core.Skill.FISHING, 13034431, false);
    assert.equal(m.getMaxLevel(core.Skill.FISHING), 99);
    assert.equal(Val.multiplierFor(f.p, core.Skill.FISHING, m), 10);
    assert.equal(Val.multiplierFor(f.p, core.Skill.MINING, m), 15, "other skills switch on their own");
  } finally { setSwitch(undefined); }
});

test("on: point shops, minigame/activity hand-ins and quest reward grants stay at their stated XP", (t) => {
  setSwitch(true);
  try {
    for (const opts of [{ level: 50 }, { level: 99 }, { level: 50, mode: "realism" }]) {
      const f = actor(t, opts);
      const m = f.p.getSkillManager();
      for (const skill of [core.Skill.AGILITY, core.Skill.CONSTRUCTION, core.Skill.HUNTER, core.Skill.ATTACK]) {
        const before = m.getExperience(skill);
        FixedXp.addFixedXp(m, skill, 1000); // how Pest Control, Soul Wars, Mahogany Homes, Hunter rumours, Brimhaven tickets, quest lamps... grant
        assert.equal(m.getExperience(skill) - before, 1000, skill.getName());
        const mid = m.getExperience(skill);
        FixedXp.asFixedReward(() => m.addExperiences(skill, 345));
        assert.equal(m.getExperience(skill) - mid, 345);
      }
      const before = m.getExperience(core.Skill.COOKING);
      m.addExperience(core.Skill.COOKING, 100, true); // quest completion XP path is dropped elsewhere; plain gain is not a lamp
      assert.ok(m.getExperience(core.Skill.COOKING) - before >= 100);
    }
  } finally { setSwitch(undefined); }
});

test("on: boosted lamp XP is still a fixed reward, so mode XP rates do not stack on it", async (t) => {
  setSwitch(true);
  try {
    // Normal skilling rate is 15x; a stacked lamp would pay 15 x 15 = 225x.
    const g = await gains(t, { level: 50 });
    assert.equal(g.diary, 15000 * 15);
    assert.equal(g.genie, 500 * 15);
  } finally { setSwitch(undefined); }
});

test("double XP weekend and ::doublexp still apply on top of boosted lamp XP (they boost fixed rewards too)", async (t) => {
  setSwitch(true);
  const active = Date.parse("2026-12-19T17:00:00Z"); // Saturday of the Dec 18-21 2026 double XP weekend
  try {
    assert.equal(Weekend._test.isActive(active), true, "weekend active at the test instant");
    Weekend._test.setClock(active);
    let f = actor(t, { level: 50 }); give(f, DIARY_HARD);
    assert.equal(await rubAndChoose(f, DIARY_HARD, core.Skill.FISHING), 15000 * 15 * 2);
    Weekend._test.setClock(null);
    DoubleXp._test.toggle({ player: f.p, parts: ["doublexp", "on"] });
    f = actor(t, { level: 50 }); give(f, DIARY_HARD);
    assert.equal(await rubAndChoose(f, DIARY_HARD, core.Skill.FISHING), 15000 * 15 * 2);
    f = actor(t, { level: 50, mode: "realism" }); give(f, DIARY_HARD);
    assert.equal(await rubAndChoose(f, DIARY_HARD, core.Skill.FISHING), 15000 * 3, "::doublexp skips Realism");
  } finally {
    Weekend._test.setClock(null);
    DoubleXp._test.toggle({ player: actor(t).p, parts: ["doublexp", "off"] });
    setSwitch(undefined);
  }
});
