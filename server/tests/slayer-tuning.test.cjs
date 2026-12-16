// Slayer tuning: points multiplier, the Slayer supplies shop paid in points, and the gold task skip.
const assert = require("node:assert/strict");
const { test } = require("node:test");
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
const State = require("../plugins/skills/slayer/State.Slayer");
const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
const Tuning = require("../plugins/skills/slayer/Tuning.Slayer");

const core = PluginManager.getCoreApi();
const handlers = { events: new Map() };
const config = {};
const prompts = [];
const api = {
  core,
  persistAttribute() {},
  onPlayerLogin() {}, onPlayerLogout() {}, onPlayerDisconnect() {}, onServerStartup() {},
  onNpcDeath() {}, onCanAttack() {}, onNpcInteraction() {}, onAnyNpcInteraction() {}, onNpcDialogueCondition() {},
  onInterfaceActionButton() {}, onItemAction() {}, onItemOnNpc() {}, onItemOnItem() {}, onCombatHitRoll() {},
  onCombatHitResolved() {}, onNpcHitModify() {}, onPlayerDealtDamage() {}, registerIncomingDamageModifier() {},
  onNpcBeforeDeath() {}, registerNpcCombatMethodProvider() {}, registerCommand() {}, registerDefinitionSource() {},
  onCanShop() {}, spawnNpc: () => ({ getCombat: () => ({ attack() {} }) }),
  getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
  registerShopCurrency() {},
  onCustomEvent: (name, fn) => handlers.events.set(name, [...(handlers.events.get(name) ?? []), fn]),
  emitCustomEvent: (name, payload) => {
    for (const fn of handlers.events.get(name) ?? []) fn(payload);
    if (name === "npc-dialogue:start") {
      prompts.push(payload);
      // Stand in for NpcDialogues: the confirmation plays, and its Yes step runs the action.
      payload.handled = true;
    }
  },
  sendMultiChatboxPrompt() {},
  onPlayerMapSquareChange() {},
};
Slayer.register(api);

const varbit = (player, name) => player.getPacketSender().getVarbit(CacheDefinitions.getVarbitId(name));
const setVarbit = (player, name, value) => player.getPacketSender().sendVarbit(CacheDefinitions.getVarbitId(name), value);

function createPlayer({ coins = 0, points = 0 } = {}) {
  const attributes = new Map();
  const messages = [];
  const inventory = coins > 0 ? [[995, coins]] : [];
  const player = {
    messages, inventory,
    isPlayer: () => true, isPlayerBot: () => false,
    getUsername: () => "tester",
    getSession: () => ({ sendClientPacket() {}, write() {} }),
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    sendMessage: (message) => messages.push(message),
    setInterfaceId() {}, getInterfaceId: () => -1,
    getFrameUpdater: () => ({ clear() {}, clearGroup() {} }),
    getSkillManager: () => ({ getMaxLevel: () => 99, getCurrentLevel: () => 99, getCombatLevel: () => 126, addExperiences() {} }),
    getEquipment: () => ({ getItems: () => [] }),
    getInventory: () => ({
      getFreeSlots: () => 28 - inventory.length,
      contains: (id) => inventory.some(([item]) => item === id),
      getAmount: (id) => inventory.filter(([item]) => item === id).reduce((sum, [, amount]) => sum + amount, 0),
      adds: (id, amount) => inventory.push([id, amount]),
      deleteNumber: (id, amount) => {
        const index = inventory.findIndex(([item]) => item === id);
        if (index < 0) return;
        inventory[index][1] -= amount;
        if (inventory[index][1] <= 0) inventory.splice(index, 1);
      },
    }),
  };
  const sender = new PacketSender(player);
  player.getPacketSender = () => sender;
  if (points) setVarbit(player, "slayer_points", points);
  return player;
}

function giveTask(player, masterId = 5) {
  const result = Tasks.assign(player, require("../plugins/skills/slayer/Data.Slayer").get().masters.get(masterId));
  assert.ok(Tasks.current(player), "a task is assigned: " + JSON.stringify(result) + " " + player.messages.join("|"));
}

test("the points multiplier defaults to 3 and scales a task's points and its streak bonus", () => {
  assert.equal(Tuning._test.pointsMultiplier(), 3);
  const player = createPlayer();
  setVarbit(player, "slayer_tasks_completed", 4);
  giveTask(player, 5);
  Tasks.complete(player, Tasks.current(player));
  assert.equal(varbit(player, "slayer_points"), 45, "Duradel's 15 points x3 on the 5th task");
  const tenth = createPlayer();
  setVarbit(tenth, "slayer_tasks_completed", 9);
  giveTask(tenth, 5);
  Tasks.complete(tenth, Tasks.current(tenth));
  assert.equal(varbit(tenth, "slayer_points"), 225, "10th task: 15 x5 streak x3");
});

test("the points multiplier is configurable, and 1 keeps OSRS points", () => {
  config["Slayer:pointsMultiplier"] = 1;
  try {
    const player = createPlayer();
    setVarbit(player, "slayer_tasks_completed", 4);
    giveTask(player, 5);
    Tasks.complete(player, Tasks.current(player));
    assert.equal(varbit(player, "slayer_points"), 15);
    config["Slayer:pointsMultiplier"] = 2;
    const other = createPlayer();
    setVarbit(other, "slayer_tasks_completed", 4);
    giveTask(other, 5);
    Tasks.complete(other, Tasks.current(other));
    assert.equal(varbit(other, "slayer_points"), 30);
  } finally {
    delete config["Slayer:pointsMultiplier"];
  }
});

test("the supplies shop sells checked items for Slayer points and buys nothing back", () => {
  Tuning._test.registerSuppliesShop();
  const shop = core.ShopManager.hasShop(Tuning.SUPPLIES_SHOP_ID);
  assert.ok(shop, "shop registered");
  const definition = core.ShopDefinition.forId(Tuning.SUPPLIES_SHOP_ID);
  assert.equal(definition.getCurrency(), Tuning.SUPPLIES_CURRENCY);
  assert.equal(definition.getSalesPolicy().buysNothing, true);
  const ids = Tuning.SUPPLIES.map((entry) => entry.id);
  for (const entry of Tuning.SUPPLIES) {
    const item = core.ItemDefinition.forId(entry.id);
    assert.equal(item.getName(), entry.name, "item " + entry.id);
    assert.ok(entry.price >= 1);
  }
  for (const id of [23083, 23490, 2, 4162, 4161, 6696, 7421]) assert.ok(ids.includes(id), "stock has " + id);
  assert.equal(Tuning._test.pointsCurrency.amount(createPlayer({ points: 40 })), 40);
  const player = createPlayer({ points: 40 });
  Tuning._test.pointsCurrency.remove(player, 25);
  assert.equal(varbit(player, "slayer_points"), 15);
});

test("a master's first Talk-to menu gains the supplies and gold skip options", () => {
  const definition = core.NpcDefinition.forId(6797);
  const notice = { player: createPlayer(), definition, options: [
    { text: "I need another assignment." }, { text: "Have you any rewards for me, or anything to trade?" }, { text: "Er... Nothing..." }] };
  Tuning._test.menu(notice);
  assert.deepEqual(notice.options.slice(-2).map((option) => option.text),
    [Tuning.SUPPLIES_OPTION, "Can I skip my task for 250,000 coins?"]);
  Tuning._test.menu(notice);
  assert.equal(notice.options.filter((option) => option.text === Tuning.SUPPLIES_OPTION).length, 1, "not added twice");
  const other = { player: createPlayer(), definition: core.NpcDefinition.forId(3108), options: [{ text: "I need another assignment." }] };
  Tuning._test.menu(other);
  assert.equal(other.options.length, 1, "a Man is not a Slayer master");
});

test("the gold skip takes the price, clears the task and keeps the streak", () => {
  const player = createPlayer({ coins: 300000 });
  giveTask(player, 5);
  setVarbit(player, "slayer_tasks_completed", 12);
  assert.equal(Tuning._test.goldSkip(player), true);
  assert.equal(Tasks.current(player), null);
  assert.equal(player.getInventory().getAmount(995), 50000);
  assert.equal(varbit(player, "slayer_tasks_completed"), 12, "streak kept, as with the points cancel");
  assert.match(player.messages.at(-1), /skipped for 250,000 coins/);
});

test("the gold skip is refused with no task or too few coins", () => {
  const noTask = createPlayer({ coins: 1000000 });
  assert.equal(Tuning._test.goldSkip(noTask), false);
  assert.equal(noTask.getInventory().getAmount(995), 1000000);
  assert.match(noTask.messages.at(-1), /don't have a Slayer task/);
  const poor = createPlayer({ coins: 249999 });
  giveTask(poor, 5);
  assert.equal(Tuning._test.goldSkip(poor), false);
  assert.ok(Tasks.current(poor), "task kept");
  assert.equal(poor.getInventory().getAmount(995), 249999);
  assert.match(poor.messages.at(-1), /need 250,000 coins/);
});

test("the gold skip price is configurable, and confirming runs the skip", () => {
  config["Slayer:goldSkipPrice"] = 100000;
  try {
    const player = createPlayer({ coins: 100000 });
    giveTask(player, 5);
    const definition = core.NpcDefinition.forId(6797);
    prompts.length = 0;
    Tuning._test.choice({ player, definition, npcId: 6797, option: "Can I skip my task for 100,000 coins?" });
    return new Promise((resolve) => setImmediate(() => {
      assert.equal(prompts.length, 1, "confirmation dialogue opened");
      assert.ok(Tasks.current(player), "nothing skipped before the confirmation");
      Tuning._test.dialogueAction({ player, action: Tuning.GOLD_SKIP_ACTION });
      assert.equal(Tasks.current(player), null);
      assert.equal(player.getInventory().getAmount(995), 0);
      delete config["Slayer:goldSkipPrice"];
      resolve();
    }));
  } catch (error) {
    delete config["Slayer:goldSkipPrice"];
    throw error;
  }
});

test("Edgeville hub has Nieve beside Vannaka, clear of the other hub NPCs", () => {
  const spawns = require("../data/definitions/npc-spawns-custom.json");
  const nieve = spawns.find((spawn) => spawn.id === 6797);
  assert.deepEqual([nieve.x, nieve.y], [3083, 3504]);
  const clashes = spawns.filter((spawn) => spawn !== nieve && spawn.x === nieve.x && spawn.y === nieve.y);
  assert.deepEqual(clashes, []);
  const world = require("../data/definitions/world.json");
  assert.ok(world.pluginConfig["Slayer:levelScaledMasters"].includes("Nieve"));
});
