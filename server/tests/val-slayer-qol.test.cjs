// node --test tests/val-slayer-qol.test.cjs
// Val: Boosted Superior Slayer & Task QoL (ValSlayerQol, "Val:slayerQol"): superiors 1 in 50 (1 in 200 normally),
// task cancel 10 points (30 normally), task block halved (100 -> 50). Unset in world.json: ON live outside
// node --test, OFF under node --test so the base Slayer tests keep the OSRS numbers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
CachePipeline.initialize();
new NpcDefinitionLoader().load();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { PacketSender } = require("../dist/net/packet/PacketSender");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");

const Slayer = require("../plugins/skills/Slayer.plugin");
const Data = require("../plugins/skills/slayer/Data.Slayer");
const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
const Rewards = require("../plugins/skills/slayer/Rewards.Slayer");
const Superiors = require("../plugins/skills/slayer/Superiors.Slayer");
const Qol = require("../plugins/world/ValSlayerQol.plugin");

const SWITCH = "Val:slayerQol";
const VANNAKA = 3;
const DURADEL = 5;
const KRYSTILIA = 7;

const core = PluginManager.getCoreApi();
const handlers = { events: new Map() };
const spawned = [];
const slayerApi = {
  core,
  persistAttribute() {},
  onPlayerLogin() {}, onPlayerLogout() {}, onPlayerDisconnect() {}, onPlayerMapSquareChange() {}, onServerStartup() {},
  onNpcDeath() {}, onCanAttack() {}, onNpcInteraction() {}, onAnyNpcInteraction() {}, onNpcDialogueCondition() {},
  onItemAction() {}, onInterfaceActionButton() {}, onCombatHitRoll() {}, onCombatHitResolved() {}, onNpcHitModify() {},
  onPlayerDealtDamage() {}, registerIncomingDamageModifier() {}, onNpcBeforeDeath() {}, registerNpcCombatMethodProvider() {},
  onItemOnNpc() {}, onItemOnItem() {}, registerCommand() {}, registerDefinitionSource() {}, onCanShop() {},
  spawnNpc: (definition) => { spawned.push(definition); return { getCombat: () => ({ attack() {} }) }; },
  onCustomEvent: (name, fn) => handlers.events.set(name, [...(handlers.events.get(name) ?? []), fn]),
  emitCustomEvent: (name, payload) => { for (const fn of handlers.events.get(name) ?? []) fn(payload); },
  sendMultiChatboxPrompt: (player, title, ...pairs) => { player.prompt = { title, pairs }; },
};
Slayer.register(slayerApi);
Qol.register(slayerApi);

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function setSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === SWITCH ? value : readConfig(key, fallback)));
}

const setVarbit = (player, name, value) => player.getPacketSender().sendVarbit(CacheDefinitions.getVarbitId(name), value);
const varbit = (player, name) => player.getPacketSender().getVarbit(CacheDefinitions.getVarbitId(name));

function createPlayer({ points = 1000 } = {}) {
  const attributes = new Map();
  const messages = [];
  const player = {
    messages,
    isPlayer: () => true,
    isPlayerBot: () => false,
    getSession: () => ({ sendClientPacket() {}, write() {} }),
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    sendMessage: (message) => messages.push(message),
    setInterfaceId() {},
    getInterfaceId: () => 426,
    getFrameUpdater: () => ({ clear() {}, clearGroup() {} }),
    getSkillManager: () => ({ getMaxLevel: () => 99, getCurrentLevel: () => 99, getCombatLevel: () => 126, addExperiences() {} }),
    getEquipment: () => ({ getItems: () => [] }),
    getInventory: () => ({ getFreeSlots: () => 28, contains: () => false, adds() {}, deleteNumber() {} }),
  };
  const sender = new PacketSender(player);
  player.getPacketSender = () => sender;
  setVarbit(player, "slayer_points", points);
  player.getPacketSender().sendConfig(101, 1000); // quest points: every block slot open
  return player;
}

function giveTask(player, masterId, name, amount = 10) {
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_target"), taskId(name));
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_count"), amount);
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_count_original"), amount);
  setVarbit(player, "slayer_master", masterId);
  setVarbit(player, "slayer_master_in_focus", masterId);
}

const taskId = (name) => [...Data.get().taskById.values()].find((task) => task.displayName === name).id;

function npcNamed(name) {
  const count = CacheDefinitions.getCounts().npcs;
  for (let id = 0; id < count; id++) {
    const type = CacheDefinitions.getNpc(id);
    if (type?.name === name && (type.actions ?? []).includes("Attack")) {
      const location = { getX: () => 3200, getY: () => 3200, getZ: () => 0 };
      const definition = core.NpcDefinition.forId(id);
      return { getId: () => id, isNpc: () => true, getDefinition: () => definition, getCurrentDefinition: () => definition, getLocation: () => location };
    }
  }
  throw new Error("no attackable NPC named " + name);
}

test("the switch is declared, unset in world.json and OFF under node --test", () => {
  assert.ok(Qol.config[SWITCH], "switch declared");
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined, "unset in world.json");
  assert.equal(Qol._test.isEnabled(), false, "off under node --test");
});

test("unset switch is ON outside node --test (live server)", () => {
  const script = "const Q = require(" + JSON.stringify(path.join(__dirname, "..", "plugins", "world", "ValSlayerQol.plugin.js")) + ");"
    + "process.stdout.write(String(Q._test.isEnabled()));";
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ["-e", script], { env, encoding: "utf8" });
  assert.equal(run.stdout, "true", run.stderr);
});

test("superiors: 1 in 200 under node --test, 1 in 50 live", (t) => {
  const player = createPlayer();
  Rewards.setUnlockBit(player, 35, true);
  const bloodveld = npcNamed("Bloodveld");
  // random 0.01: floor(0.01*200)=2 -> no; floor(0.01*50)=0 -> yes. random 0.03: floor(1.5)=1 -> no even at 1/50.
  assert.equal(Superiors.taskKill({ player, npc: bloodveld }, () => 0.01), null, "1 in 200: 0.01 misses");
  assert.ok(Superiors.taskKill({ player, npc: bloodveld }, () => 0), "1 in 200: a roll of 0 hits");

  setSwitch(t, true);
  assert.ok(Superiors.taskKill({ player, npc: bloodveld }, () => 0.01), "1 in 50: 0.01 hits");
  assert.ok(Superiors.taskKill({ player, npc: bloodveld }, () => 0.019), "1 in 50: 0.019 hits");
  assert.equal(Superiors.taskKill({ player, npc: bloodveld }, () => 0.03), null, "1 in 50: 0.03 misses");
});

test("superiors: a better bonus (lower denominator) is kept", (t) => {
  setSwitch(t, true);
  const better = (rule) => { rule.chance = Math.min(rule.chance, 25); };
  const worse = (rule) => { rule.chance = Math.min(rule.chance, 100); };
  slayerApi.onCustomEvent("slayer:superior-spawn", better);
  const rule = { player: {}, npc: {}, unlocked: true, chance: 200 };
  slayerApi.emitCustomEvent("slayer:superior-spawn", rule);
  assert.equal(rule.chance, 25, "1 in 25 league bonus stays");
  handlers.events.set("slayer:superior-spawn", handlers.events.get("slayer:superior-spawn").filter((fn) => fn !== better));

  slayerApi.onCustomEvent("slayer:superior-spawn", worse);
  const rule2 = { player: {}, npc: {}, unlocked: true, chance: 150 };
  slayerApi.emitCustomEvent("slayer:superior-spawn", rule2);
  assert.equal(rule2.chance, 50, "Elite CA 1 in 150 becomes 1 in 50");
  handlers.events.set("slayer:superior-spawn", handlers.events.get("slayer:superior-spawn").filter((fn) => fn !== worse));
});

test("cancel: 30 points under node --test, 10 live", (t) => {
  const player = createPlayer({ points: 100 });
  giveTask(player, DURADEL, "Bloodveld");
  assert.equal(Rewards.cancelPrice(player), 30);
  assert.equal(Rewards.cancel(player), true);
  assert.equal(varbit(player, "slayer_points"), 70, "30 deducted");

  setSwitch(t, true);
  giveTask(player, DURADEL, "Bloodveld");
  assert.equal(Rewards.cancelPrice(player), 10);
  assert.equal(Rewards.cancel(player), true);
  assert.equal(varbit(player, "slayer_points"), 60, "10 deducted");
  assert.equal(Tasks.current(player), null);
});

test("cancel: Mortimer's 100-point cancel is unchanged; too few points refuses with the live cost", (t) => {
  setSwitch(t, true);
  const mort = createPlayer({ points: 500 });
  setVarbit(mort, "slayer_master", 10);
  assert.equal(Rewards.cancelPrice(mort), 100);

  const poor = createPlayer({ points: 9 });
  giveTask(poor, DURADEL, "Bloodveld");
  assert.equal(Rewards.cancel(poor), false);
  assert.equal(poor.messages.at(-1), "You need 10 points to cancel your task.");
  assert.equal(varbit(poor, "slayer_points"), 9);
  assert.ok(Tasks.current(poor), "task kept");

  const enough = createPlayer({ points: 10 });
  giveTask(enough, DURADEL, "Bloodveld");
  assert.equal(Rewards.cancel(enough), true, "exactly 10 points is enough");
  assert.equal(varbit(enough, "slayer_points"), 0);
});

test("block: 100 -> 50 live (Duradel, Krystilia), other masters halved; unchanged under node --test", (t) => {
  const base = createPlayer({ points: 500 });
  giveTask(base, DURADEL, "Bloodveld");
  Rewards.block(base);
  assert.equal(varbit(base, "slayer_points"), 400, "Duradel block costs 100 normally");

  setSwitch(t, true);
  const duradel = createPlayer({ points: 500 });
  giveTask(duradel, DURADEL, "Bloodveld");
  Rewards.block(duradel);
  assert.equal(varbit(duradel, "slayer_points"), 450, "Duradel block costs 50 live");

  const vannaka = createPlayer({ points: 500 });
  const name = Data.get().masters.get(VANNAKA).tasks[0].task.displayName;
  giveTask(vannaka, VANNAKA, name);
  Rewards.block(vannaka);
  assert.equal(varbit(vannaka, "slayer_points"), 470, "Vannaka block 60 -> 30");
});

test("block: the task list confirmation shows the live cost; too few points refuses", (t) => {
  setSwitch(t, true);
  const player = createPlayer({ points: 500 });
  setVarbit(player, "slayer_master_in_focus", KRYSTILIA);
  const tasks = Data.get().masters.get(KRYSTILIA).tasks;
  const slotOf = tasks.findIndex((entry) => entry.task.displayName === "Black Demons");
  Rewards.listClick({ player, slot: slotOf });
  assert.deepEqual(player.prompt.pairs.filter((v) => typeof v === "string"), ["Block Black Demons (50 points)", "Don't Block"]);

  const poor = createPlayer({ points: 49 });
  giveTask(poor, KRYSTILIA, "Black Demons");
  Rewards.block(poor);
  assert.equal(poor.messages.at(-1), "You need 50 points to block your task.");
  assert.equal(varbit(poor, "slayer_points"), 49);
  assert.ok(Tasks.current(poor));
});

test("the master's cancel option names the charged price", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "plugins", "skills", "slayer", "Masters.Slayer.js"), "utf8");
  assert.match(src, /options\.push\(\{ text: cancelTaskOption\(player\)/);
  assert.match(src, /price === 30 \? CANCEL_TASK_OPTION/);
});

test("the browser client shows the reduced costs in the Slayer Rewards confirmations", () => {
  const patch = fs.readFileSync(path.join(__dirname, "..", "..", "client", "rs", "cs2", "slayerRewardCosts.ts"), "utf8");
  assert.match(patch, /SLAYER_BLOCK_COST = 823/);
  assert.match(patch, /SLAYER_CANCEL_COST = 9741/);
  const loader = fs.readFileSync(path.join(__dirname, "..", "..", "client", "game", "cs2", "ClientScriptLoader.ts"), "utf8");
  assert.match(loader, /applySlayerRewardCosts\(script\);/);
});
