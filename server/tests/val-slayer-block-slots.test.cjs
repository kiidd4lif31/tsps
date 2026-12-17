// Run after a build: node --test tests/val-slayer-block-slots.test.cjs
// Val (MAR-96): "Slayer:unlockAllBlockSlots" (ValSlayerBlockSlots) - every Slayer task block slot (1-6 and the
// Lumbridge & Draynor elite diary slot) is open from 0 quest points, and the Slayer Rewards block slot list shows
// them all open (proxy varps 6245/6246 read by the patched client script 426).
// The switch is unset in world.json: ON on Val's live server (outside node --test), OFF under node --test so the
// base Slayer tests keep the quest point / diary gating.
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
const { Skill } = require("../dist/game/model/Skill");

const Slayer = require("../plugins/skills/Slayer.plugin");
const Data = require("../plugins/skills/slayer/Data.Slayer");
const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
const Rewards = require("../plugins/skills/slayer/Rewards.Slayer");
const BlockSlots = require("../plugins/skills/slayer/BlockSlots.Slayer");
const ValPlugin = require("../plugins/skills/ValSlayerBlockSlots.plugin");

const SWITCH = "Slayer:unlockAllBlockSlots";
const QP_PROXY = 6245;
const DIARY_PROXY = 6246;
const DIARY_VARBIT = 4538;
const SLOTS = ["1", "2", "3", "4", "5", "6", "diary"];
const VANNAKA = 3;

const core = PluginManager.getCoreApi();
const loginHooks = [];
Slayer.register({
  core,
  persistAttribute() {},
  onPlayerLogin() {},
  onPlayerLogout() {},
  onPlayerDisconnect() {},
  onPlayerMapSquareChange() {},
  onServerStartup() {},
  onNpcDeath() {},
  onCanAttack() {},
  onNpcInteraction() {},
  onAnyNpcInteraction() {},
  onNpcDialogueCondition() {},
  onItemAction() {},
  onInterfaceActionButton() {},
  onCombatHitRoll() {},
  onCombatHitResolved() {},
  onNpcHitModify() {},
  onPlayerDealtDamage() {},
  registerIncomingDamageModifier() {},
  onNpcBeforeDeath() {},
  registerNpcCombatMethodProvider() {},
  onItemOnNpc() {},
  onItemOnItem() {},
  registerCommand() {},
  registerDefinitionSource() {},
  onCanShop() {},
  spawnNpc() {},
  onCustomEvent() {},
  emitCustomEvent() {},
  sendMultiChatboxPrompt: (player, title, ...pairs) => { player.prompt = { title, pairs }; },
});
ValPlugin.register({ onPlayerLogin: (fn) => loginHooks.push(fn) });

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function setSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === SWITCH ? value : readConfig(key, fallback)));
}

const varbit = (player, name) => player.getPacketSender().getVarbit(CacheDefinitions.getVarbitId(name));
const setVarbit = (player, name, value) => player.getPacketSender().sendVarbit(CacheDefinitions.getVarbitId(name), value);
const taskId = (name) => [...Data.get().taskById.values()].find((task) => task.displayName === name).id;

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
    getSkillManager: () => ({
      getMaxLevel: () => 99,
      getCurrentLevel: () => 99,
      getCombatLevel: () => 126,
      addExperiences() {},
    }),
    getEquipment: () => ({ getItems: () => [] }),
    getInventory: () => ({ getFreeSlots: () => 28, contains: () => false, adds() {}, deleteNumber() {} }),
  };
  const sender = new PacketSender(player);
  player.getPacketSender = () => sender;
  setVarbit(player, "slayer_points", points);
  return player;
}

function giveTask(player, masterId, name, amount = 10) {
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_target"), taskId(name));
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_count"), amount);
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_count_original"), amount);
  setVarbit(player, "slayer_master", masterId);
}

/** Distinct Vannaka tasks the player can be given, by display name. */
function vannakaTasks(count) {
  const names = [];
  for (const entry of Data.get().masters.get(VANNAKA).tasks) {
    const name = entry.task.displayName;
    if (!names.includes(name)) names.push(name);
    if (names.length === count) break;
  }
  return names;
}

const blocked = (player, master = "vannaka") => SLOTS.map((slot) => varbit(player, `slayer_blocked_${master}_${slot}`));

function blockTask(player, name) {
  giveTask(player, VANNAKA, name);
  Rewards.block(player);
}

test("the switch is declared by ValSlayerBlockSlots and unset in world.json; base tests keep the OSRS gating", () => {
  assert.ok(ValPlugin.config[SWITCH], "switch declared");
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined, "unset in world.json");
  assert.equal(readConfig(SWITCH, undefined), undefined, "unset in the loaded config");
  assert.equal(BlockSlots.unlocked(), false, "off under node --test");
});

test("switch OFF: a new player with 0 quest points has no block slot", () => {
  const player = createPlayer();
  setVarbit(player, "slayer_master_in_focus", VANNAKA);
  assert.equal(player.getPacketSender().getVarp(101), 0);
  blockTask(player, vannakaTasks(1)[0]);
  assert.deepEqual(blocked(player), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(player.messages.at(-1), "You do not have any available slots in which to block this task.");

  // Quest point gating unchanged: 50 QP opens slot 1 only.
  player.getPacketSender().sendConfig(101, 50);
  blockTask(player, vannakaTasks(1)[0]);
  assert.equal(varbit(player, "slayer_blocked_vannaka_1"), taskId(vannakaTasks(1)[0]));
  blockTask(player, vannakaTasks(2)[1]);
  assert.equal(varbit(player, "slayer_blocked_vannaka_2"), 0, "slot 2 still needs 100 QP");
});

test("switch OFF: the UI proxies mirror the real quest points and diary", () => {
  const player = createPlayer();
  player.getPacketSender().sendConfig(101, 120);
  Rewards.open({ player, master: VANNAKA });
  assert.equal(player.getPacketSender().getVarp(QP_PROXY), 120);
  assert.equal(player.getPacketSender().getVarp(DIARY_PROXY), 0);
  player.getPacketSender().sendVarbit(DIARY_VARBIT, 1);
  for (const hook of loginHooks) hook({ player });
  assert.equal(player.getPacketSender().getVarp(DIARY_PROXY), 1);
});

test("switch ON: a new player with 0 quest points and no diary can fill all 7 block slots, unblock and swap", (t) => {
  setSwitch(t, true);
  assert.equal(BlockSlots.unlocked(), true);
  const player = createPlayer({ points: 1000 });
  setVarbit(player, "slayer_master_in_focus", VANNAKA);
  assert.equal(player.getPacketSender().getVarp(101), 0, "0 quest points");
  assert.equal(player.getPacketSender().getVarbit(DIARY_VARBIT), 0, "no Lumbridge elite diary");

  const names = vannakaTasks(8);
  for (let i = 0; i < 7; i++) blockTask(player, names[i]);
  assert.deepEqual(blocked(player), names.slice(0, 7).map(taskId), "all 7 slots filled");
  assert.equal(varbit(player, "slayer_points"), 1000 - 7 * 60, "each block costs Vannaka's 60");

  // All full: an eighth block is refused.
  blockTask(player, names[7]);
  assert.equal(player.messages.at(-1), "You do not have any available slots in which to block this task.");

  // Unblock slot 4 and the diary slot, then swap in other tasks.
  Rewards.unblock(player, "4");
  Rewards.unblock(player, "diary");
  assert.equal(varbit(player, "slayer_blocked_vannaka_4"), 0);
  assert.equal(varbit(player, "slayer_blocked_vannaka_diary"), 0);
  blockTask(player, names[7]);
  assert.equal(varbit(player, "slayer_blocked_vannaka_4"), taskId(names[7]), "swapped into slot 4");
  blockTask(player, names[3]);
  assert.equal(varbit(player, "slayer_blocked_vannaka_diary"), taskId(names[3]), "swapped into the diary slot");

  // Unblock through the interface's Unblock buttons (slots 69-73, 78 and diary 74).
  for (const [button, slot] of [[69, "1"], [73, "5"], [78, "6"], [74, "diary"]]) {
    Rewards.confirmClick({ player, slot: button });
    assert.equal(varbit(player, `slayer_blocked_vannaka_${slot}`), 0, `Unblock button ${button} clears slot ${slot}`);
  }
});

test("switch ON: the Slayer Rewards block slot list shows every slot open (proxies 6245/6246)", (t) => {
  setSwitch(t, true);
  const player = createPlayer();
  assert.equal(player.getPacketSender().getVarp(101), 0);
  for (const hook of loginHooks) hook({ player });
  assert.ok(player.getPacketSender().getVarp(QP_PROXY) >= 300, "login: slots 1-6 read 300+ quest points");
  assert.equal(player.getPacketSender().getVarp(DIARY_PROXY), 1, "login: diary slot reads finished");
  player.getPacketSender().sendConfig(QP_PROXY, 0);
  player.getPacketSender().sendConfig(DIARY_PROXY, 0);
  Rewards.open({ player, master: VANNAKA });
  assert.ok(player.getPacketSender().getVarp(QP_PROXY) >= 300, "opening the rewards refreshes the proxies");
  assert.equal(player.getPacketSender().getVarp(DIARY_PROXY), 1);
  assert.equal(player.getPacketSender().getVarp(101), 0, "the real quest points are untouched");
});

test("switch ON: blocking from the master's task list also uses every slot", (t) => {
  setSwitch(t, true);
  const player = createPlayer({ points: 1000 });
  setVarbit(player, "slayer_master_in_focus", VANNAKA);
  const tasks = Data.get().masters.get(VANNAKA).tasks;
  let filled = 0;
  for (let row = 0; row < tasks.length && filled < 7; row++) {
    player.prompt = null;
    Rewards.listClick({ player, slot: row });
    if (!player.prompt) continue;
    player.prompt.pairs[1](); // Block
    filled = blocked(player).filter((id) => id > 0).length;
  }
  assert.equal(filled, 7, `filled ${filled}: ${player.messages.slice(-3).join(" / ")}`);
});

test("Val's live server (outside node --test, plugin loaded, switch unset) unlocks every block slot", () => {
  const root = path.resolve(__dirname, "..");
  const lines = [
    "require(" + JSON.stringify(path.join(root, "dist/Server")) + ").Server.installProductionPathResolver();",
    "(async () => {",
    "  await require(" + JSON.stringify(path.join(root, "dist/game/cache/CachePipeline")) + ").CachePipeline.initialize(" + JSON.stringify(root) + ");",
    "  const PM = require(" + JSON.stringify(path.join(root, "dist/plugins/PluginManager")) + ").PluginManager;",
    "  PM.loadFromDirectory(" + JSON.stringify(path.join(root, "plugins")) + ");",
    "  const B = require(" + JSON.stringify(path.join(root, "plugins/skills/slayer/BlockSlots.Slayer")) + ");",
    '  console.log("LIVE_UNLOCKED=" + B.unlocked());',
    "  process.exit(0);",
    "})();",
  ];
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = spawnSync(process.execPath, ["-e", lines.join("\n")], { cwd: root, env, encoding: "utf8", timeout: 180000 });
  assert.match(out.stdout, /LIVE_UNLOCKED=true/, out.stdout + out.stderr);
});
