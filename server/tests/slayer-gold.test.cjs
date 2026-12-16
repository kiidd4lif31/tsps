
// Slayer gold sources: on-task drop boosts, the coin bonus per finished task, on-task training
// cash, the Edgeville master's ensouled head and Larran's key buyback, and superiors' extra roll.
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
const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
const Data = require("../plugins/skills/slayer/Data.Slayer");
const Gold = require("../plugins/skills/slayer/Gold.Slayer");
const TrainingCash = require("../plugins/npcs/TrainingCashDrops.plugin");
const Drops = require("../plugins/npcs/NpcDrops.plugin");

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
  onPlayerMapSquareChange() {},
  onCustomEvent: (name, fn) => handlers.events.set(name, [...(handlers.events.get(name) ?? []), fn]),
  emitCustomEvent: (name, payload) => {
    for (const fn of handlers.events.get(name) ?? []) fn(payload);
    if (name === "npc-dialogue:start") {
      prompts.push(payload);
      payload.handled = true;
    }
  },
  sendMultiChatboxPrompt() {},
};
Slayer.register(api);
const dropApi = { ...PluginManager.createApi("SlayerGoldDropTest"), log() {},
  getItemOnGroundManager: () => ({ registerLocation() {} }) };
Drops.register(dropApi);
TrainingCash.register({ ...api, getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback) });

const setVarbit = (player, name, value) => player.getPacketSender().sendVarbit(CacheDefinitions.getVarbitId(name), value);
const taskId = (displayName) => [...Data.get().taskById.values()].find((task) => task.displayName === displayName).id;

function createPlayer({ items = [] } = {}) {
  const attributes = new Map();
  const messages = [];
  const inventory = items.map(([id, amount]) => [id, amount]);
  const ground = [];
  const player = {
    messages, inventory, ground,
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
      adds: (id, amount) => {
        const slot = inventory.find(([item]) => item === id);
        if (slot && core.ItemDefinition.forId(id).isStackable()) slot[1] += amount;
        else inventory.push([id, amount]);
      },
      forceAdd(_player, item) {
        const id = item.getId();
        if (inventory.some(([each]) => each === id) || inventory.length < 28) this.adds(id, item.getAmount());
        else ground.push([id, item.getAmount()]);
      },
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
  return player;
}

const coins = (player) => player.getInventory().getAmount(995) + player.ground.filter(([id]) => id === 995).reduce((s, [, n]) => s + n, 0);

function giveTask(player, masterId, displayName, amount = 10) {
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_target"), taskId(displayName));
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_count"), amount);
  player.getPacketSender().sendConfig(CacheDefinitions.getVarpId("slayer_count_original"), amount);
  setVarbit(player, "slayer_master", masterId);
}

function npc(id, location = new core.Location(3200, 3200, 0)) {
  const definition = core.NpcDefinition.forId(id);
  return { getId: () => id, isNpc: () => true, getLocation: () => location, getDefinition: () => definition, getCurrentDefinition: () => definition };
}

/** The chance rules a kill of npcId asks for. */
function rulesFor(player, id) {
  const request = { player, npc: npc(id), npcId: id, source: core.NpcDefinition.forId(id).getName(), rules: [] };
  api.emitCustomEvent("npc-drops:chance", request);
  return request.rules.filter((rule) => rule.pattern instanceof RegExp);
}
const ruleFor = (rules, item) => rules.find((rule) => rule.pattern.test(item));

test("on-task kills get the OSRS on-task rates for the noted uniques; off-task kills don't", () => {
  const off = createPlayer();
  assert.equal(rulesFor(off, 8612).length, 0, "no task, no boost");

  const drake = createPlayer();
  giveTask(drake, 8, "Drakes");
  const drakeRules = rulesFor(drake, 8612);
  for (const item of ["Drake's claw", "Drake's tooth"]) assert.equal(ruleFor(drakeRules, item)?.outOf, 512, item);
  for (const item of ["Dragon knife", "Dragon thrownaxe"]) assert.equal(ruleFor(drakeRules, item)?.outOf, 2000, item);
  assert.equal(rulesFor(drake, 8610).length, 0, "a wyrm on a drake task is off task");

  const basilisk = createPlayer();
  giveTask(basilisk, 8, "Basilisks");
  assert.equal(ruleFor(rulesFor(basilisk, 9293), "Basilisk jaw")?.outOf, 1000);

  const wyrm = createPlayer();
  giveTask(wyrm, 8, "Wyrms");
  for (const item of ["Dragon shortsword", "Dragon harpoon", "Dragon knife", "Dragon thrownaxe"]) assert.equal(ruleFor(rulesFor(wyrm, 8610), item)?.outOf, 2000, item);
  assert.equal(ruleFor(rulesFor(wyrm, 15500), "Dragon metal sheet")?.outOf, 45, "lava strykewyrms count for wyrm tasks");

  const hydra = createPlayer();
  giveTask(hydra, 8, "Hydras");
  const hydraRules = rulesFor(hydra, 8609);
  for (const item of ["Hydra's eye", "Hydra's fang", "Hydra's heart"]) assert.equal(ruleFor(hydraRules, item)?.outOf, 360.72, item);
  assert.equal(ruleFor(hydraRules, "Hydra tail")?.outOf, 1001);
  assert.equal(rulesFor(hydra, 8615).length, 0, "the Alchemical Hydra has no on-task note");

  const other = createPlayer();
  giveTask(other, 5, "Bloodveld");
  assert.equal(rulesFor(other, 8612).length, 0, "a drake on another task is off task");
});

test("mossy keys improve while a moss giants task is assigned, except from Krystilia", () => {
  const player = createPlayer();
  giveTask(player, 3, "Moss Giants");
  assert.equal(ruleFor(rulesFor(player, 2090), "Mossy key")?.multiplier, 2, "1/150 to 1/75");
  assert.equal(ruleFor(rulesFor(player, 8195), "Mossy key")?.outOf, 8, "Bryophyta 1/16 to 1/8");
  const wild = createPlayer();
  giveTask(wild, 7, "Moss Giants");
  assert.equal(rulesFor(wild, 2090).length, 0, "Krystilia tasks do not increase the drop rate");
});

test("the drop roller applies the on-task rule to a real drake kill", (t) => {
  const { Player } = require("../dist/game/entity/impl/player/Player");
  const player = new Player(null);
  player.setIndex(1950);
  player.setRegistered(true);
  player.getSession = () => ({ sendClientPacket: () => true, write() {} });
  t.after(() => player.setRegistered(false));
  const sender = player.getPacketSender();
  sender.sendConfig(CacheDefinitions.getVarpId("slayer_target"), taskId("Drakes"));
  sender.sendConfig(CacheDefinitions.getVarpId("slayer_count"), 10);
  sender.sendVarbit(CacheDefinitions.getVarbitId("slayer_master"), 8);
  const drake = PluginManager.spawnNpc({ id: 8612, x: 3200, y: 3200, z: 0 }, "SlayerGoldDropTest");
  t.after(() => core.World.getNpcs().remove(drake));
  const rules = [];
  const request = { player, npc: drake, npcId: 8612, source: "Drake", rules };
  api.emitCustomEvent("npc-drops:chance", request);
  assert.equal(ruleFor(rules, "Drake's claw")?.outOf, 512);
});

test("a finished task pays 25,000 coins per master base point; Turael and reset tasks pay nothing", () => {
  const duradel = createPlayer();
  giveTask(duradel, 5, "Bloodveld", 1);
  api.emitCustomEvent("slayer:task-completed", { player: duradel, master: 5 });
  assert.equal(coins(duradel), 375000, "Duradel's 15 x 25,000");

  const vannaka = createPlayer();
  api.emitCustomEvent("slayer:task-completed", { player: vannaka, master: 3 });
  assert.equal(coins(vannaka), 200000, "Vannaka's 8 x 25,000");

  const turael = createPlayer();
  api.emitCustomEvent("slayer:task-completed", { player: turael, master: 1 });
  assert.equal(coins(turael), 0, "Turael pays nothing");

  config["Slayer:taskCoinBonusPerPoint"] = 1000;
  try {
    const small = createPlayer();
    api.emitCustomEvent("slayer:task-completed", { player: small, master: 5 });
    assert.equal(coins(small), 15000, "the rate is one config constant");
  } finally {
    delete config["Slayer:taskCoinBonusPerPoint"];
  }
});

test("completing a task through the Slayer plugin pays the coin bonus", () => {
  const player = createPlayer();
  setVarbit(player, "slayer_tasks_completed", 4);
  giveTask(player, 5, "Bloodveld", 1);
  Tasks.complete(player, Tasks.current(player));
  assert.equal(coins(player), 375000);
});

function trainingCash(player, id, random = 0) {
  const drops = [];
  const table = { table_id: "hill_giant" };
  const saved = Math.random;
  Math.random = () => random;
  try {
    api.emitCustomEvent("npc-drops:add", { player, npc: npc(id), npcId: id, drops, table });
  } finally {
    Math.random = saved;
  }
  return drops.filter((drop) => drop.itemId === 995).map((drop) => drop.amount);
}

test("training cash drops pay 1.5x when the kill counts toward the current task", () => {
  const base = TrainingCash._test.amountFor("hill_giant");
  assert.ok(base > 0);
  const hillGiant = 2098;
  assert.equal(core.NpcDefinition.forId(hillGiant).getName(), "Hill Giant");
  const off = createPlayer();
  assert.deepEqual(trainingCash(off, hillGiant), [base], "no task: the normal amount");
  const on = createPlayer();
  giveTask(on, 3, "Hill Giants");
  assert.deepEqual(trainingCash(on, hillGiant), [Math.floor(base * 1.5)], "on task: 1.5x");
  const other = createPlayer();
  giveTask(other, 3, "Bloodveld");
  assert.deepEqual(trainingCash(other, hillGiant), [base], "another task: the normal amount");
});

test("the Edgeville master buys ensouled heads by tier and Larran's keys for 120,000", () => {
  for (const tier of Gold.HEAD_TIERS) {
    for (const [id, name] of tier.heads) {
      assert.equal(core.ItemDefinition.forId(id).getName(), name, "item " + id);
      assert.equal(core.ItemDefinition.forId(id + 1).getName(), name, "noted item " + (id + 1));
    }
  }
  assert.equal(core.ItemDefinition.forId(23490).getName(), "Larran's key");
  const player = createPlayer({ items: [[13448, 2], [13475, 1], [13476, 1], [13511, 1], [23490, 2], [526, 3]] });
  const total = Gold._test.sell(player);
  assert.equal(total, 2 * 10000 + 2 * 20000 + 50000 + 2 * 120000);
  assert.equal(coins(player), total);
  assert.equal(player.getInventory().getAmount(526), 3, "bones are not bought");
  assert.equal(player.getInventory().getAmount(13448), 0);

  const empty = createPlayer();
  assert.equal(Gold._test.sell(empty), 0);
  assert.match(empty.messages.at(-1), /no ensouled heads or Larran's keys/);
});

test("only the Edgeville hub Nieve offers to buy heads and keys, with a confirmation", () => {
  const nieve = core.NpcDefinition.forId(6797);
  const notice = { player: createPlayer(), definition: nieve, npcId: 6797, options: [{ text: "I need another assignment." }] };
  Gold._test.menu(notice);
  assert.ok(notice.options.some((option) => option.text === Gold.SELL_OPTION));
  const vannaka = { player: createPlayer(), definition: core.NpcDefinition.forId(403), npcId: 403, options: [{ text: "I need another assignment." }] };
  Gold._test.menu(vannaka);
  assert.equal(vannaka.options.length, 1, "hub Vannaka does not buy");

  const player = createPlayer({ items: [[13508, 1]] });
  prompts.length = 0;
  const event = { player, option: Gold.SELL_OPTION, definition: nieve, npcId: 6797, immediate: true };
  Gold._test.choice(event);
  assert.equal(event.end, true);
  assert.equal(prompts.length, 1, "a confirmation is shown");
  assert.equal(player.getInventory().getAmount(13508), 1, "nothing sold before confirming");
  Gold._test.dialogueAction({ player, action: Gold.SELL_ACTION });
  assert.equal(coins(player), 50000);

  const used = createPlayer({ items: [[23490, 1]] });
  prompts.length = 0;
  const use = { player: used, definition: nieve, npcId: 6797, itemId: 23490 };
  Gold._test.itemOnNpc(use);
  assert.equal(use.handled, true);
  assert.equal(prompts.length, 1);
});

test("superiors add one extra roll on the normal monster's table and keep their uniques", () => {
  const rewards = { extraRolls: 0 };
  api.emitCustomEvent("slayer:superior-rewards", rewards);
  assert.equal(rewards.extraRolls, 1);
  const relic = { extraRolls: 3 };
  Gold._test.superiorRewards(relic);
  assert.equal(relic.extraRolls, 4, "a league relic's rolls are kept");
});
