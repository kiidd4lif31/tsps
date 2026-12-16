// Run after yarn build: TZ=UTC node --test tests/double-xp-weekend.test.cjs
// Automatic double XP weekends (DoubleXpWeekend): Friday 00:00 to Monday 00:00 America/New_York every other
// weekend from Dec 18, 2026, 2x on top of the mode rates (XpRates) for every mode.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, afterEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");

const Weekend = require("../plugins/world/DoubleXpWeekend.plugin");

let core;
const hooks = {};
const custom = {};
const config = {};

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  require("../plugins/items/ItemDefinitionLoader.plugin").register({ log() {}, registerContentEndpoint() {}, onPlayerLogin() {} });
  core = PluginManager.getCoreApi();
  const add = (table, name, handler) => (table[name] ??= []).push(handler);
  const api = new Proxy({
    core,
    persistAttribute() {},
    getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
    registerCommand: (name, handler) => add(hooks, "command:" + name, handler),
    onCustomEvent: (name, handler) => add(custom, name, handler),
    emitCustomEvent: (name, payload) => (custom[name] ?? []).forEach((handler) => handler(payload)),
    sendMultiChatboxPrompt: () => {},
  }, { get: (target, key) => (key in target ? target[key] : (handler) => add(hooks, String(key), handler)) });
  require("../plugins/modes/Ironman.plugin").register(api);
  require("../plugins/modes/Realism.plugin").register(api);
  require("../plugins/commands/DoubleXp.plugin").register(api);
  require("../plugins/modes/XpRates.plugin").register(api);
  Weekend.register(api);
  // The real plugin set, so SkillManager.addExperience runs the real hooks.
  PluginManager.loadFromDirectory(path.resolve(__dirname, "../plugins"));
});

/** The loaded plugins read world.json's pluginConfig through PluginManager's cache. */
function setWorldConfig(key, value) {
  const cache = PluginManager.pluginConfigCache ?? (PluginManager.pluginConfigCache = {});
  if (value === undefined) delete cache[key]; else cache[key] = value;
}

afterEach(() => {
  for (const key of Object.keys(config)) delete config[key];
  for (const key of ["DoubleXpWeekend:enabled", "DoubleXpWeekend:multiplier", "DoubleXpWeekend:anchorDate", "DoubleXpWeekend:periodDays", "DoubleXpWeekend:durationHours"]) setWorldConfig(key, undefined);
  Weekend._test.setClock(null);
});

function account(name) {
  const player = new Player(null);
  player.setUsername(name);
  player.messages = [];
  const sender = new Proxy({}, { get: () => () => sender });
  player.getPacketSender = () => sender;
  player.sendMessage = (text) => { player.messages.push(String(text)); };
  return player;
}

const run = (name, event) => (hooks[name] ?? []).forEach((handler) => handler(event));

/** What SkillManager.addExperience multiplies a gain by: the world's rate times the hooks'. */
function rate(player, skill, world = 1) {
  const saved = core.GameConstants.EXPERIENCE_MULTIPLIER;
  core.GameConstants.EXPERIENCE_MULTIPLIER = world;
  try {
    const event = { player, skill, experience: 10, allow: null, multiplier: 1 };
    run("onCanGainExperience", event);
    return world * event.multiplier;
  } finally {
    core.GameConstants.EXPERIENCE_MULTIPLIER = saved;
  }
}

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, message + ": " + actual + " !== " + expected);

/** An instant from a New York wall-clock time, given its UTC offset that day (-5 EST, -4 EDT). */
const et = (text, offset = -5) => Date.parse(text + (offset === -5 ? "-05:00" : "-04:00"));

function activeAt(ms) {
  Weekend._test.setClock(ms);
  return Weekend._test.isActive();
}

test("the schedule boundaries in New York time", () => {
  assert.equal(activeAt(et("2026-12-17T23:59:00")), false, "Dec 17 23:59 ET off");
  assert.equal(activeAt(et("2026-12-17T23:59:59")), false, "Dec 17 23:59:59 ET off");
  assert.equal(activeAt(et("2026-12-18T00:00:00")), true, "Dec 18 00:00 ET on");
  assert.equal(activeAt(et("2026-12-19T12:00:00")), true, "Saturday on");
  assert.equal(activeAt(et("2026-12-20T23:59:00")), true, "Dec 20 23:59 ET on");
  assert.equal(activeAt(et("2026-12-21T00:00:00")), false, "Dec 21 00:00 ET off");
  for (const day of ["25", "26", "27"]) assert.equal(activeAt(et("2026-12-" + day + "T12:00:00")), false, "Dec " + day + " off weekend");
  assert.equal(activeAt(et("2026-12-31T23:59:59")), false, "Dec 31 off");
  assert.equal(activeAt(et("2027-01-01T00:00:00")), true, "Jan 1 00:00 ET on");
  for (const day of ["01", "02", "03"]) assert.equal(activeAt(et("2027-01-" + day + "T18:00:00")), true, "Jan " + day + " on");
  assert.equal(activeAt(et("2027-01-03T23:59:59")), true, "Jan 3 23:59 ET on");
  assert.equal(activeAt(et("2027-01-04T00:00:00")), false, "Jan 4 00:00 ET off");
  assert.equal(activeAt(et("2027-01-15T00:00:00")), true, "Jan 15 on");
  assert.equal(activeAt(et("2026-12-04T12:00:00")), false, "before the anchor off");
  assert.equal(activeAt(et("2026-11-20T12:00:00")), false, "an earlier weekend before the anchor off");
});

test("the schedule follows New York time, not UTC", () => {
  // 2026-12-18T00:30Z is still Dec 17 19:30 in New York.
  assert.equal(activeAt(Date.parse("2026-12-18T00:30:00Z")), false);
  // 2026-12-21T04:30Z is Dec 20 23:30 in New York.
  assert.equal(activeAt(Date.parse("2026-12-21T04:30:00Z")), true);
  assert.equal(activeAt(Date.parse("2026-12-21T05:00:00Z")), false);
});

test("daylight saving: the March 2027 weekend runs from Friday 00:00 EST to Monday 00:00 EDT", () => {
  // Weekends: ... Feb 26, Mar 12, Mar 26. DST starts Sunday Mar 14, 2027 at 02:00.
  assert.equal(activeAt(et("2027-03-11T23:59:00")), false, "Mar 11 23:59 EST off");
  assert.equal(activeAt(et("2027-03-12T00:00:00")), true, "Mar 12 00:00 EST on");
  assert.equal(activeAt(et("2027-03-14T01:59:00")), true, "before the clocks go forward");
  assert.equal(activeAt(et("2027-03-14T03:01:00", -4)), true, "after the clocks go forward");
  assert.equal(activeAt(et("2027-03-14T23:59:00", -4)), true, "Mar 14 23:59 EDT on");
  assert.equal(activeAt(et("2027-03-15T00:00:00", -4)), false, "Mar 15 00:00 EDT off");
  // 71 real hours after the start is Monday 00:00 EDT.
  assert.equal(et("2027-03-15T00:00:00", -4) - et("2027-03-12T00:00:00"), 71 * 3600 * 1000);
  assert.equal(activeAt(et("2027-03-19T12:00:00", -4)), false, "Mar 19 off weekend");
  assert.equal(activeAt(et("2027-03-26T00:00:00", -4)), true, "Mar 26 on");
  // Weekends: Oct 22 to Oct 25, Nov 5 to Nov 8 (DST ends Sunday Nov 7), Nov 19 to Nov 22.
  assert.equal(activeAt(et("2027-10-24T23:59:00", -4)), true, "Oct 24 23:59 EDT on");
  assert.equal(activeAt(et("2027-10-25T00:00:00", -4)), false, "Oct 25 00:00 EDT off");
  assert.equal(activeAt(et("2027-11-05T00:00:00", -4)), true, "Nov 5 00:00 EDT on");
  assert.equal(activeAt(et("2027-11-07T23:59:00")), true, "Nov 7 23:59 EST on, after the clocks went back");
  assert.equal(activeAt(et("2027-11-08T00:00:00")), false, "Nov 8 00:00 EST off");
  assert.equal(et("2027-11-08T00:00:00") - et("2027-11-05T00:00:00", -4), 73 * 3600 * 1000, "73 real hours");
  assert.equal(activeAt(et("2027-11-12T00:00:00")), false, "Nov 12 off weekend");
  assert.equal(activeAt(et("2027-11-19T00:00:00")), true, "Nov 19 00:00 EST on");
  assert.equal(activeAt(et("2027-11-21T23:59:00")), true, "Nov 21 23:59 EST on");
  assert.equal(activeAt(et("2027-11-22T00:00:00")), false, "Nov 22 00:00 EST off");
});

test("XP is doubled while a weekend is active, on top of every mode's rate, and not otherwise", () => {
  const S = core.Skill;
  const normal = account("normal");
  const iron = account("iron");
  run("command:ironman", { player: iron, parts: ["ironman", "ironman"] });
  const realism = account("realism");
  run("command:realism", { player: realism, parts: ["realism", "on"] });

  Weekend._test.setClock(et("2026-12-17T23:59:00"));
  near(rate(normal, S.ATTACK), 60, "off: normal combat");
  near(rate(normal, S.WOODCUTTING), 15, "off: normal skilling");

  Weekend._test.setClock(et("2026-12-19T12:00:00"));
  near(rate(normal, S.ATTACK), 120, "on: normal combat 60x2");
  near(rate(normal, S.WOODCUTTING), 30, "on: normal skilling 15x2");
  near(rate(normal, S.PRAYER), 30, "on: Prayer");
  near(rate(iron, S.STRENGTH), 120, "on: ironman combat");
  near(rate(iron, S.FISHING), 30, "on: ironman skilling");
  near(rate(realism, S.ATTACK), 6, "on: realism combat 3x2");
  near(rate(realism, S.FISHING), 6, "on: realism skilling 3x2");
  normal.getSkillManager().setMaxLevel(S.ATTACK, 99, false);
  near(rate(normal, S.ATTACK), 20, "on: post-99 10x2");

  const xp = normal.getSkillManager();
  const beforeXp = xp.getExperience(S.WOODCUTTING);
  xp.addExperience(S.WOODCUTTING, 100);
  const gainedOn = xp.getExperience(S.WOODCUTTING) - beforeXp;

  Weekend._test.setClock(et("2026-12-21T00:00:00"));
  near(rate(normal, S.WOODCUTTING), 15, "ended: normal skilling");
  near(rate(realism, S.FISHING), 3, "ended: realism");
  const before2 = xp.getExperience(S.WOODCUTTING);
  xp.addExperience(S.WOODCUTTING, 100);
  const gainedOff = xp.getExperience(S.WOODCUTTING) - before2;
  assert.ok(gainedOn > 0 && Math.abs(gainedOn - 2 * gainedOff) < 1e-6, "addExperience doubled: " + gainedOn + " vs " + gainedOff);
});

test("the weekend multiplier is configurable and the feature can be switched off", () => {
  const S = core.Skill;
  const normal = account("normal");
  Weekend._test.setClock(et("2026-12-19T12:00:00"));
  setWorldConfig("DoubleXpWeekend:multiplier", 3);
  near(rate(normal, S.WOODCUTTING), 45, "3x weekend");
  const xp = normal.getSkillManager();
  const b = xp.getExperience(S.MINING);
  xp.addExperience(S.MINING, 10);
  near(xp.getExperience(S.MINING) - b, 450, "3x weekend through addExperience");
  setWorldConfig("DoubleXpWeekend:multiplier", undefined);
  setWorldConfig("DoubleXpWeekend:enabled", false);
  near(rate(normal, S.WOODCUTTING), 15, "disabled");
  assert.equal(Weekend._test.isActive(), false);
});

test("login messages and start/end broadcasts", () => {
  const player = account("login");
  Weekend._test.setClock(et("2026-12-16T12:00:00"));
  run("onPlayerLogin", { player });
  assert.match(player.messages.at(-1), /Next double XP weekend: Friday Dec 18 12 AM ET to Monday Dec 21 12 AM ET/);

  Weekend._test.setClock(et("2026-12-19T12:00:00"));
  run("onPlayerLogin", { player });
  assert.match(player.messages.at(-1), /Double XP weekend is active until Monday Dec 21 12 AM ET!/);

  Weekend._test.startup();
  Weekend._test.setClock(et("2026-12-20T23:59:00"));
  assert.equal(Weekend._test.checkTransitions(), null, "no change, no broadcast");
  Weekend._test.setClock(et("2026-12-21T00:00:00"));
  assert.match(Weekend._test.checkTransitions(), /Double XP weekend has ended.*Friday Jan 1/);
  assert.equal(Weekend._test.checkTransitions(), null, "announced once");
  Weekend._test.setClock(et("2027-01-01T00:00:00"));
  assert.match(Weekend._test.checkTransitions(), /Double XP weekend has started!.*Monday Jan 4 12 AM ET/);

  assert.ok(hooks["command:dxpweekend"], "admin ::dxpweekend registered");
});

test("world.json carries the double XP weekend settings", () => {
  const world = require("../data/definitions/world.json");
  assert.equal(world.pluginConfig["DoubleXpWeekend:enabled"], true);
  assert.equal(world.pluginConfig["DoubleXpWeekend:multiplier"], 2);
  assert.equal(world.pluginConfig["DoubleXpWeekend:anchorDate"], "2026-12-18");
  assert.equal(world.pluginConfig["DoubleXpWeekend:periodDays"], 14);
  assert.equal(world.pluginConfig["DoubleXpWeekend:durationHours"], 72);
});
