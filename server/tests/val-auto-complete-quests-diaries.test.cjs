// Run: node --test tests/val-auto-complete-quests-diaries.test.cjs
// Val: all quests and all 12 Achievement Diary task lists are completed on login when Val:autoCompleteQuestsAndDiaries is on.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { Location } = require("../dist/game/model/Location");

const Val = require("../plugins/world/ValAutoCompleteQuestsAndDiaries.plugin.js");
const V = Val._test;
const QuestRuntime = require("../plugins/quests/QuestRuntime");
const Progress = require("../plugins/achievements/diaries/Progress.AchievementDiaries");
const { DIARIES, TIERS } = require("../plugins/achievements/diaries/Data.AchievementDiaries");
const SWITCH = "Val:autoCompleteQuestsAndDiaries";
const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 9500;
function player() {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername("valauto" + index);
  p.setRegistered(true);
  p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new Location(3089, 3502, 0));
  p.needsPlacement = false;
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  return p;
}
const login = (p) => PM.emitCustomEvent("player:bootstrap-complete", { player: p, username: p.getUsername() });
const quests = () => QuestRuntime.getRegisteredQuests();
const incomplete = (p) => quests().filter((q) => !q.isComplete(p)).map((q) => q.key);
const diaryMissing = (p) => V.diaryTasksMissing(p);
const invCount = (p) => p.getInventory().getValidItems().reduce((n, i) => n + i.getAmount(), 0);
const bankCount = (p) => p.getBanks().reduce((n, b) => n + (b ? b.getValidItems().reduce((m, i) => m + i.getAmount(), 0) : 0), 0);
const levels = (p) => PM.getCoreApi().Skill.values().map((s) => p.getSkillManager().getMaxLevel(s));

test("switch: declared, unset in world.json, off under node --test, on live, explicit boolean wins", () => {
  assert.equal(Val.config[SWITCH].type, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false);
  setSwitch(undefined);
  assert.equal(V.isEnabled(), false);
  setSwitch(true);
  assert.equal(V.isEnabled(), true);
  setSwitch(false);
  assert.equal(V.isEnabled(), false);
  setSwitch(undefined);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(V.isEnabled(), true, "on live when unset"); } finally { process.env.NODE_TEST_CONTEXT = saved; }
});

test("disabled (default under node --test): login changes nothing", () => {
  setSwitch(undefined);
  const p = player();
  login(p);
  assert.ok(incomplete(p).length > 100);
  assert.ok(diaryMissing(p) > 400);
  assert.deepEqual(p.messages, []);
});

test("enabled: login completes all quests and all 12 diaries quietly, no reward items, one summary; claimable; idempotent", () => {
  setSwitch(true);
  assert.equal(DIARIES.length, 12);
  const p = player();
  // Partial progress: a few quests done and a claimed diary tier stays as it is.
  const some = quests().find((q) => q.key === "cooks_assistant");
  some.complete(p, { scroll: false, announce: false });
  const ardougne = DIARIES.find((d) => d.key === "ardougne");
  Progress.completeTask(p, ardougne, ardougne.tiers.easy.tasks[0].key, { silent: true });
  Progress.claimTier(p, ardougne, "easy");
  p.messages.length = 0;
  const invBefore = invCount(p), bankBefore = bankCount(p), levelsBefore = levels(p);
  const pointsBefore = Number(p.getAttribute(QuestRuntime.QUEST_POINTS_ATTRIBUTE)) || 0;

  login(p);
  assert.deepEqual(incomplete(p), [], "every quest complete");
  assert.equal(diaryMissing(p), 0, "every diary task done");
  for (const diary of DIARIES) for (const tier of TIERS) assert.ok(Progress.isTierComplete(p, diary, tier), diary.key + " " + tier);
  assert.deepEqual([...Progress.claimedTiers(p, ardougne)], ["easy"], "claimed tier kept");
  for (const diary of DIARIES) for (const tier of TIERS) {
    if (diary.key === "ardougne" && tier === "easy") continue;
    assert.ok(!Progress.claimedTiers(p, diary).has(tier), "reward still claimable: " + diary.key + " " + tier);
  }
  assert.equal(invCount(p), invBefore, "no reward items in inventory");
  assert.equal(bankCount(p), bankBefore, "no reward items in bank");
  assert.deepEqual(levels(p), levelsBefore, "no XP levels");
  assert.ok((Number(p.getAttribute(QuestRuntime.QUEST_POINTS_ATTRIBUTE)) || 0) > pointsBefore + 100, "quest points added");
  const ropes = quests().find((q) => q.key === "learning_the_ropes");
  assert.ok(ropes.getStage(p) >= 1000, "Learning the Ropes at finished-island value");
  assert.equal(p.messages.length, 1, "one summary: " + p.messages.join(" | "));
  assert.match(p.messages[0], /Auto-completed \d+ quests and \d+ Achievement Diary tasks/);
  console.log("summary:", p.messages[0], "points", p.getAttribute(QuestRuntime.QUEST_POINTS_ATTRIBUTE));

  // Second login: fast no-op, silent, nothing reset.
  p.messages.length = 0;
  const snapshot = JSON.stringify([p.getAttribute(Progress.TASKS_ATTRIBUTE), p.getAttribute(Progress.REWARDS_ATTRIBUTE), p.getAttribute(QuestRuntime.QUEST_POINTS_ATTRIBUTE)]);
  login(p);
  assert.deepEqual(p.messages, [], "silent on later login");
  assert.equal(JSON.stringify([p.getAttribute(Progress.TASKS_ATTRIBUTE), p.getAttribute(Progress.REWARDS_ATTRIBUTE), p.getAttribute(QuestRuntime.QUEST_POINTS_ATTRIBUTE)]), snapshot);
  assert.equal(invCount(p), invBefore);
  setSwitch(undefined);
});

test("enabled: Tutorial Island in progress leaves Learning the Ropes alone; pending Edgeville start waits for tutorial:completed", () => {
  setSwitch(true);
  const ropes = quests().find((q) => q.key === "learning_the_ropes");
  const p = player();
  p.setAttribute("tutorial-island:progress", 40);
  login(p);
  assert.equal(ropes.isComplete(p), false);
  assert.ok(ropes.getStage(p) < 671, "Learning the Ropes stage untouched");
  assert.deepEqual(incomplete(p), ["learning_the_ropes"]);
  const q = player();
  q.setAttribute("tutorial-island:edgeville-start-pending", true);
  login(q);
  assert.ok(incomplete(q).length > 100, "nothing completed while the Edgeville start is pending");
  assert.deepEqual(q.messages, []);
  q.setAttribute("tutorial-island:edgeville-start-pending", null);
  q.setAttribute("tutorial-island:progress", 1000);
  PM.emitCustomEvent("tutorial:completed", { player: q });
  assert.deepEqual(incomplete(q), []);
  assert.equal(q.messages.length, 1, q.messages.join(" | "));
  // Tutorial finished later: tutorial:completed finishes the rest.
  p.setAttribute("tutorial-island:progress", 1000);
  PM.emitCustomEvent("tutorial:completed", { player: p });
  assert.equal(ropes.isComplete(p), true);
  setSwitch(undefined);
});

test("enabled: a new account login (isNewAccount) and a full inventory leave no reward items or follower pet", () => {
  setSwitch(true);
  const core = PM.getCoreApi();
  const p = player();
  for (let i = 0; i < 28; i++) p.getInventory().add(new core.Item(core.ItemIdentifiers.SHARK, 1), false);
  const invBefore = invCount(p);
  const groundBefore = new Set(core.World.getItems());
  PM.emitCustomEvent("player:bootstrap-complete", { player: p, username: p.getUsername(), isNewAccount: true });
  assert.deepEqual(incomplete(p), []);
  assert.equal(diaryMissing(p), 0);
  assert.equal(p.getAttribute("recipe-for-disaster:rescues"), 255, "all eight RFD rescues");
  assert.equal(invCount(p), invBefore, "inventory unchanged");
  const dropped = [...core.World.getItems()].filter((i) => !groundBefore.has(i) && !i.isPendingRemoval());
  assert.equal(dropped.length, 0, "no reward items on the floor");
  assert.ok(!p.getAttribute("pets:current"), "no follower pet from Gertrude's Cat");
  assert.equal(p.messages.length, 1, p.messages.join(" | "));
  setSwitch(undefined);
});
