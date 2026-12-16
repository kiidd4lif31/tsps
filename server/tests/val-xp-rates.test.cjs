// Run after `yarn build`: node --test tests/val-xp-rates.test.cjs
// Val's per-mode XP rates (XpRates): Normal and every Ironman mode 60x combat / 15x skilling, each skill dropping to 10x once it is 99,
// Realism 3x combat / 3x skilling; Realism ignores the world multiplier and ::doublexp.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");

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
    registerCommand: (name, handler) => add(hooks, `command:${name}`, handler),
    onCustomEvent: (name, handler) => add(custom, name, handler),
    emitCustomEvent: (name, payload) => (custom[name] ?? []).forEach((handler) => handler(payload)),
    sendMultiChatboxPrompt: () => {},
  }, { get: (target, key) => (key in target ? target[key] : (handler) => add(hooks, String(key), handler)) });
  require("../plugins/modes/Ironman.plugin").register(api);
  require("../plugins/modes/Realism.plugin").register(api);
  require("../plugins/commands/DoubleXp.plugin").register(api);
  require("../plugins/modes/XpRates.plugin").register(api);
});

function account(name) {
  const player = new Player(null);
  player.setUsername(name);
  const sender = new Proxy({}, { get: () => () => sender });
  player.getPacketSender = () => sender;
  player.sendMessage = () => {};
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

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} !== ${expected}`);

function modes() {
  const normal = account("normal");
  const out = { normal };
  for (const mode of ["ironman", "hardcore", "ultimate", "group"]) {
    const player = account(mode);
    run("command:ironman", { player, parts: ["ironman", mode] });
    out[mode] = player;
  }
  const realism = account("realism");
  run("command:realism", { player: realism, parts: ["realism", "on"] });
  out.realism = realism;
  return out;
}

test("world.json ships the per-mode rates, experienceMultiplier 1 and Realism's 15% drop bonus", () => {
  const world = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../data/definitions/world.json"), "utf8"));
  assert.equal(world.experienceMultiplier, 1);
  const expected = {
    "XpRates:normalCombat": 60, "XpRates:normalSkilling": 15,
    "XpRates:ironmanCombat": 60, "XpRates:ironmanSkilling": 15,
    "XpRates:hardcoreCombat": 60, "XpRates:hardcoreSkilling": 15,
    "XpRates:ultimateCombat": 60, "XpRates:ultimateSkilling": 15,
    "XpRates:groupCombat": 60, "XpRates:groupSkilling": 15,
    "XpRates:realismCombat": 3, "XpRates:realismSkilling": 3,
    "XpRates:combatPost99": 10, "XpRates:skillingPost99": 10,
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(world.pluginConfig[key], value, key);
  assert.equal(world.pluginConfig["Realism:experienceRate"], 1);
  assert.equal(world.pluginConfig["Realism:dropRateBonus"], 15);
  const XpRates = require("../plugins/modes/XpRates.plugin");
  for (const [key, value] of Object.entries(expected)) assert.equal(XpRates.config[key].default, value, key + " default");
});

test("each mode gets its combat and skilling rate from the plugin defaults", () => {
  const who = modes();
  const S = core.Skill;
  for (const mode of ["normal", "ironman", "hardcore", "ultimate", "group"]) {
    assert.equal(who[mode].getAttribute("ironman:mode") ?? "normal", mode === "normal" ? "normal" : mode);
    for (const skill of [S.ATTACK, S.STRENGTH, S.DEFENCE, S.HITPOINTS, S.RANGED, S.MAGIC]) near(rate(who[mode], skill), 60, mode + " combat");
    for (const skill of [S.PRAYER, S.FISHING, S.MINING, S.WOODCUTTING, S.THIEVING, S.SLAYER]) near(rate(who[mode], skill), 15, mode + " skilling");
  }
  for (const skill of [S.ATTACK, S.STRENGTH, S.DEFENCE, S.HITPOINTS, S.RANGED, S.MAGIC]) near(rate(who.realism, skill), 3, "realism combat");
  for (const skill of [S.PRAYER, S.FISHING, S.MINING, S.WOODCUTTING]) near(rate(who.realism, skill), 3, "realism skilling");
});

test("fractional rates work and the configured keys override the defaults", () => {
  const who = modes();
  config["XpRates:normalSkilling"] = 2.5;
  config["XpRates:realismCombat"] = 1.5;
  try {
    near(rate(who.normal, core.Skill.FISHING), 2.5, "normal skilling 2.5");
    near(rate(who.ironman, core.Skill.FISHING), 15, "ironman untouched");
    near(rate(who.realism, core.Skill.ATTACK), 1.5, "realism combat 1.5");
  } finally {
    delete config["XpRates:normalSkilling"];
    delete config["XpRates:realismCombat"];
  }
});

test("Realism ignores the world's experienceMultiplier; other modes scale with it; experienceRate is an extra scale", () => {
  const who = modes();
  near(rate(who.normal, core.Skill.ATTACK, 10), 600, "normal on a 10x world");
  near(rate(who.realism, core.Skill.ATTACK, 10), 3, "realism on a 10x world");
  near(rate(who.realism, core.Skill.FISHING, 10), 3, "realism skilling on a 10x world");
  config["Realism:experienceRate"] = 2;
  try {
    near(rate(who.realism, core.Skill.ATTACK, 10), 6, "experienceRate scales realism");
    near(rate(who.normal, core.Skill.ATTACK, 1), 60, "experienceRate does not touch normal");
  } finally {
    delete config["Realism:experienceRate"];
  }
});

test("::doublexp doubles every non-Realism mode and leaves Realism alone", () => {
  const who = modes();
  const admin = account("admin");
  run("command:doublexp", { player: admin, parts: ["doublexp", "on"] });
  try {
    for (const mode of ["normal", "ironman", "hardcore", "ultimate", "group"]) {
      near(rate(who[mode], core.Skill.ATTACK), 120, mode + " combat doubled");
      near(rate(who[mode], core.Skill.FISHING), 30, mode + " skilling doubled");
    }
    near(rate(who.realism, core.Skill.ATTACK), 3, "realism combat unchanged");
    near(rate(who.realism, core.Skill.FISHING), 3, "realism skilling unchanged");
  } finally {
    run("command:doublexp", { player: admin, parts: ["doublexp", "off"] });
  }
  near(rate(who.normal, core.Skill.ATTACK), 60, "double xp off again");
});

const setLevel = (player, skill, level) => player.getSkillManager().setMaxLevel(skill, level, false);

test("after 99 a skill drops to 10x, per skill, for combat and skilling; Realism never changes", () => {
  const who = modes();
  const S = core.Skill;
  for (const mode of ["normal", "ironman", "hardcore", "ultimate", "group"]) {
    const player = who[mode];
    setLevel(player, S.ATTACK, 99);
    near(rate(player, S.ATTACK), 10, mode + " Attack at 99");
    near(rate(player, S.STRENGTH), 60, mode + " Strength still below 99");
    setLevel(player, S.MAGIC, 120);
    near(rate(player, S.MAGIC), 10, mode + " Magic past 99");
    near(rate(player, S.HITPOINTS), 60, mode + " Hitpoints still below 99");
    setLevel(player, S.FISHING, 99);
    near(rate(player, S.FISHING), 10, mode + " Fishing at 99");
    near(rate(player, S.MINING), 15, mode + " Mining still below 99");
    setLevel(player, S.PRAYER, 99);
    near(rate(player, S.PRAYER), 10, mode + " Prayer at 99 uses the skilling post-99 rate");
    setLevel(player, S.ATTACK, 98);
    near(rate(player, S.ATTACK), 60, mode + " Attack back below 99");
  }
  const realism = who.realism;
  for (const skill of [S.ATTACK, S.STRENGTH, S.FISHING, S.PRAYER]) setLevel(realism, skill, 99);
  near(rate(realism, S.ATTACK), 3, "realism combat at 99");
  near(rate(realism, S.FISHING), 3, "realism skilling at 99");
  near(rate(realism, S.PRAYER), 3, "realism Prayer at 99");
});

test("the post-99 rates are configurable", () => {
  const who = modes();
  const S = core.Skill;
  setLevel(who.normal, S.ATTACK, 99);
  setLevel(who.normal, S.FISHING, 99);
  config["XpRates:combatPost99"] = 5;
  config["XpRates:skillingPost99"] = 7.5;
  try {
    near(rate(who.normal, S.ATTACK), 5, "combat post-99 override");
    near(rate(who.normal, S.FISHING), 7.5, "skilling post-99 override, fractional");
  } finally {
    delete config["XpRates:combatPost99"];
    delete config["XpRates:skillingPost99"];
  }
});
