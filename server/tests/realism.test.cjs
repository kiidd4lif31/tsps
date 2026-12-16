// Run after `yarn build`: node --test tests/realism.test.cjs
// Realism accounts (docs/realism.md): their own XP rate, the rare drop bonus, and choosing the mode
// through the Ironman setup's None button.
const assert = require("node:assert/strict");
const path = require("node:path");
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
const prompts = [];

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
    sendMultiChatboxPrompt: (player, title, ...options) => prompts.push({ player, title, options }),
  }, { get: (target, key) => (key in target ? target[key] : (handler) => add(hooks, String(key), handler)) });
  require("../plugins/modes/Ironman.plugin").register(api);
  require("../plugins/modes/Realism.plugin").register(api);
});

function account(name) {
  const player = new Player(null);
  player.setUsername(name);
  const messages = [];
  const sender = new Proxy({}, { get: () => () => sender });
  player.getPacketSender = () => sender;
  player.sendMessage = (text) => messages.push(text);
  return Object.assign(player, { messages });
}

const run = (name, event) => (hooks[name] ?? []).forEach((handler) => handler(event));
const command = (player, ...parts) => run("command:realism", { player, parts: ["realism", ...parts] });

/** What SkillManager.addExperience multiplies a gain by: the world's rate times the hooks'. */
function rate(player, world) {
  const saved = core.GameConstants.EXPERIENCE_MULTIPLIER;
  core.GameConstants.EXPERIENCE_MULTIPLIER = world;
  try {
    const event = { player, skill: core.Skill.ATTACK, experience: 10, allow: null, multiplier: 1 };
    run("onCanGainExperience", event);
    return world * event.multiplier;
  } finally {
    core.GameConstants.EXPERIENCE_MULTIPLIER = saved;
  }
}

test("a Realism account levels at its own rate, whatever the world's experienceMultiplier", () => {
  const realism = account("realism");
  command(realism, "on");
  const normal = account("normal");
  assert.equal(rate(normal, 10), 10, "a normal account keeps the world's rate");
  assert.ok(Math.abs(rate(realism, 10) - 1) < 1e-9, "1x by default on a 10x world");
  assert.ok(Math.abs(rate(realism, 1) - 1) < 1e-9);
  config["Realism:experienceRate"] = 2;
  try {
    assert.ok(Math.abs(rate(realism, 25) - 2) < 1e-9, "Realism:experienceRate sets it");
  } finally {
    delete config["Realism:experienceRate"];
  }
});

test("the rare drop bonus: 15% on NPC rows rarer than 1 in 10, collection log items on other rolls", () => {
  const NpcDrops = require("../plugins/npcs/NpcDrops.plugin").__internals;
  const realism = account("realism");
  command(realism, "on");
  const rules = [];
  custom["npc-drops:chance"].forEach((handler) => handler({ player: realism, rules }));
  assert.equal(rules.length, 1);
  const rare = { name: "Dragon pickaxe", weight: 1, out_of: 1000 };
  const common = { name: "Coins", weight: 30, out_of: 128 };
  const nothing = { name: "Nothing", weight: 1, out_of: 1000 };
  assert.ok(Math.abs(NpcDrops.rulesMultiplier(rare, rules) - 1.15) < 1e-9);
  assert.equal(NpcDrops.rulesMultiplier(common, rules), 1, "common loot keeps its rate");
  assert.equal(NpcDrops.rulesMultiplier(nothing, rules), 1, "never a Nothing row");

  const normalRules = [];
  custom["npc-drops:chance"].forEach((handler) => handler({ player: account("normal"), rules: normalRules }));
  assert.equal(normalRules.length, 0, "a normal account gets no bonus");

  const raid = [];
  custom["drops:chance"].forEach((handler) => handler({ player: realism, source: "Chambers of Xeric", rules: raid }));
  assert.equal(raid.length, 1);
  assert.equal(raid[0].pattern.test("Twisted bow"), true, "a raid unique is a collection log item");
  assert.equal(raid[0].pattern.test("Coins"), false);

  const find = { player: realism, minigame: "pyramid-plunder", kind: "pharaohs-sceptre", multiplier: 1 };
  custom["minigame:chance"].forEach((handler) => handler(find));
  assert.ok(Math.abs(find.multiplier - 1.15) < 1e-9);

  config["Realism:dropRateBonus"] = 0;
  try {
    const none = [];
    custom["npc-drops:chance"].forEach((handler) => handler({ player: realism, rules: none }));
    assert.equal(none.length, 0, "0 turns the bonus off");
  } finally {
    delete config["Realism:dropRateBonus"];
  }
});

test("Realism is a regular account: choosing an Ironman mode ends it, and ::realism on leaves Ironman", () => {
  const player = account("switcher");
  command(player, "on");
  assert.equal(player.getAttribute("realism:enabled"), true);
  run("command:ironman", { player, parts: ["ironman", "hardcore"] });
  assert.equal(player.getAttribute("ironman:mode"), "hardcore");
  assert.notEqual(player.getAttribute("realism:enabled"), true, "an Ironman is not Realism");
  command(player, "on");
  assert.equal(player.getAttribute("realism:enabled"), true);
  assert.equal(player.getAttribute("ironman:mode"), null, "Realism leaves the Ironman mode");
});

test("the setup's None button asks Normal or Realism while any mode may be chosen, and only steps down after", () => {
  const player = account("newcomer");
  let closed = 0;
  const choose = (upgrades) => {
    prompts.length = 0;
    const request = { player, upgrades, initial: upgrades, handled: false, close: () => closed++ };
    custom["ironman:standard-chosen"].forEach((handler) => handler(request));
    return request;
  };
  const island = choose(true);
  assert.equal(island.handled, true);
  assert.equal(closed, 1, "the setup closes for the question");
  assert.equal(prompts.length, 1);
  const [normalLabel, , realismLabel, pickRealism] = prompts[0].options;
  assert.match(normalLabel, /^Normal/);
  assert.match(realismLabel, /^Realism \(3x combat \/ 3x skilling XP, \+15% rare drop chance\)/);
  pickRealism();
  assert.equal(player.getAttribute("realism:enabled"), true);

  // Off the island (Adam): a Realism account may become Normal, a Normal one is not asked.
  const adam = choose(false);
  assert.equal(adam.handled, true);
  prompts[0].options[1]();
  assert.notEqual(player.getAttribute("realism:enabled"), true);
  const again = choose(false);
  assert.equal(again.handled, false, "a normal account off the island can't become Realism");
  assert.equal(prompts.length, 0);
});
