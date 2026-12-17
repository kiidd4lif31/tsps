// Run after a build: node --test tests/val-prayers-unlocked.test.cjs
// Val (MAR-74): "Prayers:unlockScrollPrayers" - Chivalry, Piety, Rigour and Augury unlock from their Prayer and
// Defence levels alone: no King's Ransom / Knight Waves, no Dexterous or Arcane prayer scroll. The switch is unset
// in world.json: Val's live server (not under node --test, all plugins loaded including ValPrayersUnlocked) has it
// on, checked below in a child process outside the test runner. Under node --test with the switch unset the OSRS
// unlocks stay, as prayer-unlocks and knight-waves tests see them.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { PrayerHandler, PrayerData } = require("../dist/game/content/PrayerHandler");
const { Skill } = require("../dist/game/model/Skill");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); core.ObjectDefinition.init();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const readConfig = PM.getPluginConfig.bind(PM);
function withSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === "Prayers:unlockScrollPrayers" ? value : readConfig(key, fallback));
}

let next = 9800;
/** A player with no quests, no Knight Waves and no scrolls read. */
function player(t, prayer, defence) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++); p.setUsername("valpray" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0)); p.needsPlacement = false;
  t.after(() => { core.TaskManager.cancelTasks(p); p.setRegistered(false); });
  const sm = p.getSkillManager();
  sm.setMaxLevels(Skill.PRAYER, prayer, false).setCurrentLevel(Skill.PRAYER, prayer, false);
  sm.setMaxLevels(Skill.DEFENCE, defence, false).setCurrentLevel(Skill.DEFENCE, defence, false);
  const quests = require("../plugins/quests/QuestRuntime").getRegisteredQuests();
  const kr = quests.find((q) => q.key === "kings_ransom");
  if (kr) kr.setStage(p, 0);
  for (const a of ["prayer:rigour-unlocked", "prayer:augury-unlocked"]) p.setAttribute(a, false);
  const varbits = [], messages = [];
  const sender = p.getPacketSender();
  const origVarbit = sender.sendVarbit.bind(sender);
  sender.sendVarbit = (id, value) => { varbits.push([id, value]); return origVarbit(id, value); };
  t.after(() => { sender.sendVarbit = origVarbit; });
  t.mock.method(sender, "sendMessage", (m) => { messages.push(String(m)); return sender; });
  t.mock.method(p.getDialogueManager(), "startDialogues", () => {});
  return { p, varbits, messages };
}

const PRAYERS = [["CHIVALRY", 34], ["PIETY", 35], ["RIGOUR", 33], ["AUGURY", 36]];
const active = (p, name) => PrayerHandler.isActivated(p, PrayerHandler[name]) === true;

test("Val's live server unlocks the prayers with the switch unset; base tests keep the OSRS unlocks", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig["Prayers:unlockScrollPrayers"], undefined, "unset in world.json");
  assert.equal(require("../plugins/skills/PrayerUnlocks.plugin")._test.valPrayersUnlocked(), false, "under node --test the OSRS unlocks stay");
  const script = `
    delete process.env.NODE_TEST_CONTEXT;
    const path = require("node:path");
    require(${JSON.stringify(path.resolve(__dirname, "../dist/Server"))}).Server.installProductionPathResolver();
    const PM = require(${JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager"))}).PluginManager;
    (async () => {
      await require(${JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline"))}).CachePipeline.initialize(${JSON.stringify(path.resolve(__dirname, ".."))});
      PM.loadFromDirectory(${JSON.stringify(path.resolve(__dirname, "../plugins"))});
      console.log("LIVE_PRAYERS=" + require(${JSON.stringify(path.resolve(__dirname, "../plugins/skills/PrayerUnlocks.plugin"))})._test.valPrayersUnlocked());
      process.exit(0);
    })();
  `;
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", script], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_PRAYERS=true/, out.stdout + out.stderr);
});

test("switch on: 99 Prayer / 99 Defence with no quests or scrolls activates Chivalry, Piety, Rigour and Augury", (t) => {
  withSwitch(t, true);
  for (const [name, child] of PRAYERS) {
    const f = player(t, 99, 99);
    PrayerHandler.togglePrayer(f.p, child);
    assert.equal(active(f.p, name), true, name + ": " + f.messages.join(" | "));
  }
});

test("switch on: exactly the required levels work (Chivalry 60/65, Piety 70/70, Rigour 74/70, Augury 77/70)", (t) => {
  withSwitch(t, true);
  for (const [name, child, prayer, defence] of [["CHIVALRY", 34, 60, 65], ["PIETY", 35, 70, 70], ["RIGOUR", 33, 74, 70], ["AUGURY", 36, 77, 70]]) {
    const f = player(t, prayer, defence);
    PrayerHandler.togglePrayer(f.p, child);
    assert.equal(active(f.p, name), true, name + ": " + f.messages.join(" | "));
  }
});

test("switch on: a player below the Prayer or Defence requirement still cannot use them", (t) => {
  withSwitch(t, true);
  const cases = [
    ["CHIVALRY", 34, 59, 99], ["CHIVALRY", 34, 99, 64],
    ["PIETY", 35, 69, 99], ["PIETY", 35, 99, 69],
    ["RIGOUR", 33, 73, 99], ["RIGOUR", 33, 99, 69],
    ["AUGURY", 36, 76, 99], ["AUGURY", 36, 99, 69],
  ];
  for (const [name, child, prayer, defence] of cases) {
    const f = player(t, prayer, defence);
    PrayerHandler.togglePrayer(f.p, child);
    assert.equal(active(f.p, name), false, `${name} at Prayer ${prayer} / Defence ${defence}`);
  }
});

test("switch on: login sends the prayer-tab unlock varbits (Knight Waves state 8, Rigour 5451, Augury 5452)", (t) => {
  withSwitch(t, true);
  const f = player(t, 99, 99);
  PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername() });
  const last = (id) => f.varbits.filter(([v]) => v === id).map(([, value]) => value).pop();
  assert.equal(last(3909), 8, "Chivalry/Piety revealed");
  assert.equal(last(5451), 1, "Rigour unlocked");
  assert.equal(last(5452), 1, "Augury unlocked");
  assert.notEqual(last(5453), 1, "Preserve still needs its torn prayer scroll");
});

test("switch on: Preserve still needs its torn prayer scroll", (t) => {
  withSwitch(t, true);
  const f = player(t, 99, 99);
  const event = { player: f.p, prayer: PrayerData.PRESERVE, disabled: null };
  require("../plugins/skills/PrayerUnlocks.plugin")._test.prayerRequirements(event);
  assert.equal(event.disabled, true);
});

test("switch off (explicit false) and unset under node --test: the OSRS unlocks still apply", (t) => {
  for (const value of [false, undefined]) {
    withSwitch(t, value);
    for (const [name, child] of PRAYERS) {
      const f = player(t, 99, 99);
      PrayerHandler.togglePrayer(f.p, child);
      assert.equal(active(f.p, name), false, name + " without quest/scroll, switch " + value);
    }
    const f = player(t, 99, 99);
    PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername() });
    const last = (id) => f.varbits.filter(([v]) => v === id).map(([, value]) => value).pop();
    assert.notEqual(last(3909), 8, "Knight Waves not done");
    assert.notEqual(last(5451), 1);
    assert.notEqual(last(5452), 1);
    t.mock.restoreAll();
  }
});
