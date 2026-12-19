// Run after a build: node --test tests/val-motherlode-mine-qol.test.cjs
// Val (MAR-141): "make sure both water wheels dont break ever at motherlode mine and make the bigger sack upgrade
// and upstairs available right away", "also make sure i can use the hopper on the second floor right away too". Switch "Val:motherlodeMineQol": off under node --test unless set.
const assert = require("node:assert/strict");
const { test, before, beforeEach, afterEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");
const { Skill } = require("../dist/game/model/Skill");
const { ItemIds } = require("../dist/util/IdEnums");
const { PluginManager } = require("../dist/plugins/PluginManager");

const Mine = require("../plugins/areas/motherlode/State.MotherlodeMine");
const Veins = require("../plugins/areas/motherlode/Veins.MotherlodeMine");
const Machine = require("../plugins/areas/motherlode/Machine.MotherlodeMine");
const Qol = require("../plugins/world/ValMotherlodeMineQol.plugin.js");

const SWITCH = "Val:motherlodeMineQol";
const realGetPluginConfig = PluginManager.getPluginConfig;
function setSwitch(value) {
  PluginManager.getPluginConfig = function (key, fallback) {
    if (key === SWITCH) return value === undefined ? fallback : value;
    return realGetPluginConfig.call(this, key, fallback);
  };
}

const hooks = { objects: {}, conditions: [], events: {} };
const MotherlodeMine = require("../plugins/areas/MotherlodeMine.plugin");
MotherlodeMine.register({
  core: PluginManager.getCoreApi(),
  persistAttribute() {},
  onServerStartup() {},
  onPlayerLogin() {},
  onPlayerLogout() {},
  onZoneEnter() {},
  onZoneExit() {},
  onCanBankItem() {},
  onObjectRoute() {},
  onObjectInteraction: (name, actions) => { hooks.objects[name] = { ...hooks.objects[name], ...actions }; },
  onNpcDialogueCondition: (handler) => hooks.conditions.push(handler),
  onCustomEvent: (name, handler) => { (hooks.events[name] ??= []).push(handler); },
  emitCustomEvent: (name, event) => { for (const handler of hooks.events[name] ?? []) handler(event); },
  registerCommand() {},
  spawnNpc: () => null,
  removeNpc() {},
});
const { tick, climb, percyCondition, enterMine } = MotherlodeMine._test;

before(() => {
  CachePipeline.initialize();
  RegionManager.init();
  Veins.spawnAll();
  Machine.start(0);
});
afterEach(() => setSwitch(undefined));

let now = 0;
function ticks(count) {
  for (let i = 0; i < count; i++) {
    now++;
    tick();
  }
}

beforeEach(() => {
  Machine.batches.clear();
  Machine.start(now);
});

function inventory(capacity = 28) {
  const items = [];
  return {
    items,
    getAmount: (id) => items.filter((item) => item.id === id).reduce((sum, item) => sum + item.amount, 0),
    contains: (id) => items.some((item) => item.id === id),
    isFull: () => items.length >= capacity,
    getFreeSlots: () => capacity - items.length,
    add(item) {
      const stack = item.getId() === ItemIds.GOLDEN_NUGGET && items.find((entry) => entry.id === item.getId());
      if (stack) stack.amount += item.getAmount();
      else items.push({ id: item.getId(), amount: item.getAmount() });
    },
    delete(id, amount) {
      for (let i = items.length - 1; i >= 0 && amount > 0; i--) {
        if (items[i].id !== id) continue;
        const taken = Math.min(amount, items[i].amount);
        items[i].amount -= taken;
        amount -= taken;
        if (!items[i].amount) items.splice(i, 1);
      }
    },
  };
}

function player(x, y, { mining = 99 } = {}) {
  const attributes = new Map();
  const p = {
    messages: [], xp: [], animations: [], varbits: new Map(), dialogues: [],
    location: new Location(x, y, 0),
    inventory: inventory(),
    getUsername: () => "miner",
    getLocation: () => p.location,
    moveTo(location) { p.location = location; },
    isRegistered: () => true,
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    getInventory: () => p.inventory,
    getEquipment: () => ({ getItems: () => new Array(14).fill(null) }),
    getMovementQueue: () => ({ size: () => 0 }),
    getSkillManager: () => ({
      getCurrentLevel: () => mining,
      getMaxLevel: () => mining,
      addExperiences: (skill, amount) => p.xp.push([skill.getName(), amount]),
    }),
    getPacketSender() {
      const sender = new Proxy({}, { get: (_, name) => (...args) => {
        if (name === "sendVarbit") p.varbits.set(args[0], args[1]);
        return sender;
      } });
      return sender;
    },
    getDialogueManager: () => ({ startDialogues: (chain) => p.dialogues.push(chain) }),
    sendMessage: (message) => p.messages.push(message),
    performAnimation: (animation) => p.animations.push(animation.getId()),
  };
  return p;
}

function payDirt(p, count) {
  for (let i = 0; i < count; i++) p.inventory.add({ getId: () => Mine.PAY_DIRT, getAmount: () => 1 });
}
function nuggets(p, count) {
  p.inventory.add({ getId: () => ItemIds.GOLDEN_NUGGET, getAmount: () => count });
}
const depositAt = (p) => hooks.objects.Hopper.Deposit({ player: p, objectId: Machine.HOPPER, location: { x: 3748, y: 5672, z: 0 } });
const climbUp = (p) => climb({ player: p, objectId: 19044 });
const ask = (p, text) => percyCondition({ player: p, npcId: 6562, text });
const pay = (p, stepId) => hooks.events["npc-dialogue:action"].forEach((handler) => handler({ player: p, npcId: 6562, stepId, kind: "message" }));

test("the switch is off under node --test by default, on live, and an explicit boolean wins", () => {
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(Qol.isEnabled(), false);
  setSwitch(true);
  assert.equal(Qol.isEnabled(), true);
  setSwitch(false);
  assert.equal(Qol.isEnabled(), false);
  setSwitch(undefined);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(Qol.isEnabled(), true, "on for the live server");
    setSwitch(false);
    assert.equal(Qol.isEnabled(), false, "an explicit false wins live");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
    setSwitch(undefined);
  }
  assert.equal(Qol.isEnabled(), false);
});

test("switch off: the struts still break on their timer and with ::mlmstrut, and the sack and ladder are locked", () => {
  for (const strut of Machine.struts) strut.breaksAt = now;
  ticks(2);
  assert.deepEqual(Machine.struts.map((s) => s.broken), [true, true]);
  Machine.start(now);
  assert.equal(Machine.isFlowing(), true);

  const p = player(3748, 5673);
  assert.equal(Mine.capacity(Mine.stateOf(p)), 108);
  enterMine({ player: p });
  assert.equal(p.varbits.get(Mine.VARBIT_BIGGER_SACK), 0);
  climbUp(p);
  assert.deepEqual(p.messages, ["You need to pay Prospector Percy to access the upper level of the mine."]);
  assert.equal(ask(p, "If the player has none of the three upgrades unlocked:"), true);
});

test("switch on: both water wheels start running and never break, after their timers, deposits and ::mlmstrut", () => {
  setSwitch(true);
  Machine.start(now);
  assert.deepEqual(Machine.struts.map((s) => s.broken), [false, false], "both start running");
  // Every strut's break time is reached, many times over, with deposits in between.
  const p = player(3748, 5673);
  for (let round = 0; round < 12; round++) {
    for (const strut of Machine.struts) strut.breaksAt = now;
    payDirt(p, 3);
    depositAt(p);
    ticks(40);
    Machine.batches.clear();
    Mine.stateOf(p).machine = [];
    assert.deepEqual(Machine.struts.map((s) => s.broken), [false, false], "round " + round);
    assert.equal(Machine.isFlowing(), true);
  }
  Machine.forceBreak({ player: p });
  Machine.forceBreak({ player: p });
  assert.equal(Machine.isFlowing(), true, "::mlmstrut can't break them either");
  // A strut broken before the switch went on is repaired on the next tick.
  setSwitch(false);
  Machine.forceBreak({ player: p });
  assert.equal(Machine.struts.some((s) => s.broken), true);
  setSwitch(true);
  ticks(1);
  assert.deepEqual(Machine.struts.map((s) => s.broken), [false, false]);
});

test("switch on: a fresh player has the bigger sack (189) in capacity and the HUD, and Percy never charges for it", () => {
  setSwitch(true);
  const p = player(3748, 5673);
  const state = Mine.stateOf(p);
  assert.equal(state.biggerSack, undefined, "nothing saved");
  assert.equal(Mine.capacity(state), 189);
  enterMine({ player: p });
  assert.equal(p.varbits.get(Mine.VARBIT_BIGGER_SACK), 1, "the HUD shows the 189 limit");
  Mine.syncVarbits(p);
  assert.equal(p.varbits.get(Mine.VARBIT_BIGGER_SACK), 1);

  // 150 pay-dirt fit in the sack's 189 but not in the normal 108.
  state.sack = { coal: 150 };
  payDirt(p, 5);
  depositAt(p);
  assert.equal(p.inventory.getAmount(Mine.PAY_DIRT), 0, "deposited past 108");

  nuggets(p, 400);
  assert.equal(ask(p, "If the player has only the bigger sack unlocked:"), false);
  assert.equal(ask(p, "If the player has the upper level, bigger sack, and super hopper unlocked:"), true);
  assert.equal(ask(p, "If the player has 200 nuggets:"), false, "the bigger sack is already owned");
  pay(p, "percyBiggerSack");
  assert.equal(p.inventory.getAmount(ItemIds.GOLDEN_NUGGET), 400, "no 200 nuggets taken");
});

test("switch on: the upstairs ladder works right away with 57 Mining, and Percy never charges 100 nuggets", () => {
  setSwitch(true);
  const p = player(3755, 5673, { mining: 57 });
  assert.equal(Mine.stateOf(p).upperLevel, undefined);
  climbUp(p);
  assert.deepEqual(p.messages, []);
  assert.equal(p.animations.at(-1), 828, "the climb-up animation started");
  const { TaskManager } = require("../dist/game/task/TaskManager");
  for (let i = 0; i < 3; i++) TaskManager.process();
  assert.deepEqual([p.location.getX(), p.location.getY()], [3755, 5675], "climbed up");

  const low = player(3755, 5673, { mining: 56 });
  climbUp(low);
  assert.deepEqual(low.messages, ["You need a Mining level of 57 to access the upper level of the mine."]);

  nuggets(p, 400);
  assert.equal(ask(p, "If the player has only the upper level unlocked:"), false);
  pay(p, "oc01u6");
  assert.equal(p.inventory.getAmount(ItemIds.GOLDEN_NUGGET), 400, "no 100 nuggets taken");
});

const depositUpper = (p) => hooks.objects.Hopper.Deposit({ player: p, objectId: Machine.HOPPER, location: { x: 3755, y: 5677, z: 0 } });

test("switch off: the upstairs hopper still needs Percy's 50-nugget unlock", () => {
  const p = player(3755, 5676);
  payDirt(p, 2);
  depositUpper(p);
  assert.equal(p.inventory.getAmount(Mine.PAY_DIRT), 2, "nothing deposited");
  assert.equal(p.dialogues.length, 1, "Mercy refuses");
});

test("switch on: the upstairs hopper takes pay-dirt right away, and Percy never charges 50 nuggets", () => {
  setSwitch(true);
  const p = player(3755, 5676);
  assert.equal(Mine.stateOf(p).upperHopper, undefined);
  payDirt(p, 2);
  depositUpper(p);
  assert.equal(p.inventory.getAmount(Mine.PAY_DIRT), 0, "deposited upstairs");
  assert.deepEqual(Mine.stateOf(p).machine.length, 2);
  assert.equal(p.dialogues.length, 0, "no Mercy refusal");

  nuggets(p, 400);
  assert.equal(ask(p, "If the player has the upper level, bigger sack, and super hopper unlocked:"), true);
  assert.equal(ask(p, "If the player has 50 nuggets:"), false, "the upper hopper is already owned");
  pay(p, "gj_wc0");
  assert.equal(p.inventory.getAmount(ItemIds.GOLDEN_NUGGET), 400, "no 50 nuggets taken");
});

test("switch on: Percy's real transcript offers no unlocks, since all three are owned", () => {
  setSwitch(true);
  const fs = require("node:fs");
  const path = require("node:path");
  const { pickVariant, startDialogue } = require("../plugins/npcs/NpcDialogues.plugin");
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/npc-dialogues.json"), "utf8"));
  const steps = pickVariant(data["Prospector Percy"]);
  const hook = { pluginName: "MotherlodeMine", handler: hooks.conditions[0] };
  PluginManager.npcDialogueConditionHooks.unshift(hook);
  try {
    const p = player(3756, 5665);
    p.getDialogueManager = () => ({
      reset() {},
      startDialogues(chain) {
        for (const entry of [...chain.getDialogues().values()].sort((a, b) => a.getIndex() - b.getIndex())) {
          try { entry.send(p); } catch { /* unwired dialogue entries are fine here */ }
        }
      },
    });
    const menus = [];
    const lines = [];
    p.sendMessage = (m) => lines.push(m);
    const api = {
      emitCustomEvent() {},
      sendMultiChatboxPrompt(_player, _title, ...pairs) {
        const options = [];
        for (let i = 0; i < pairs.length; i += 2) options.push({ text: pairs[i], cb: pairs[i + 1] });
        menus.push(options.map((option) => option.text));
        if (menus.length === 1) options.find((option) => option.text === "Is there anything else I can unlock here?").cb();
        return true;
      },
    };
    const definition = { getName: () => "Prospector Percy", getId: () => 6562 };
    const event = { player: p, npc: { getId: () => 6562 }, npcId: 6562, definition };
    startDialogue(api, event, steps, {}, { player: p, npc: event.npc, npcId: 6562, definition, pages: [] });
    const unlocks = menus.flat().filter((text) => /nuggets/.test(text));
    assert.deepEqual(unlocks, [], "no upgrade is offered for nuggets: all three are owned");
    assert.equal(menus.length, 2, "Percy says everything is owned and returns to his main menu");
    assert.equal(ask(p, "If the player has the upper level, bigger sack, and super hopper unlocked:"), true);
  } finally {
    PluginManager.npcDialogueConditionHooks.splice(PluginManager.npcDialogueConditionHooks.indexOf(hook), 1);
  }
});

function withRandom(value, run) {
  const random = Math.random;
  Math.random = () => value;
  try { return run(); } finally { Math.random = random; }
}

/** Mines a vein with a dragon pickaxe until the inventory holds "until" pay-dirt (or "limit" ticks pass). */
function mineUntil(vein, until, limit) {
  const p = player(vein.tile[0] - 1, vein.tile[1]);
  p.inventory.add({ getId: () => ItemIds.DRAGON_PICKAXE, getAmount: () => 1 });
  withRandom(0, () => hooks.objects["Ore vein"].Mine({ player: p, objectId: vein.oreId, location: { x: vein.tile[0], y: vein.tile[1], z: 0 } }));
  for (let i = 0; i < limit && p.inventory.getAmount(Mine.PAY_DIRT) < until; i++) withRandom(0, () => ticks(1));
  return p;
}

for (const upper of [false, true]) {
  const where = upper ? "upper" : "lower";
  test("switch off: a " + where + " level ore vein still depletes on its timer", () => {
    const vein = [...Veins.veins.values()].find((c) => c.upper === upper && c.respawnsAt < 0 && c.depletesAt < 0);
    const p = mineUntil(vein, 1, 20);
    assert.equal(p.inventory.getAmount(Mine.PAY_DIRT) >= 1, true, "mined pay-dirt");
    assert.ok(vein.depletesAt > now, "its first pay-dirt starts its timer");
    Veins.stopMining(p);
    ticks(vein.depletesAt - now);
    assert.ok(vein.respawnsAt > now, "depleted");
    ticks(vein.respawnsAt - now);
    assert.equal(vein.respawnsAt, -1, "and back");
  });

  test("switch on: a " + where + " level ore vein never depletes, and mining carries on until the inventory is full", () => {
    setSwitch(true);
    const vein = [...Veins.veins.values()].find((c) => c.upper === upper && c.respawnsAt < 0 && c.depletesAt < 0);
    const p = mineUntil(vein, 27, 600);
    assert.equal(p.inventory.getAmount(Mine.PAY_DIRT), 27, "inventory filled (pickaxe + 27 pay-dirt)");
    assert.equal(vein.depletesAt, -1, "no depletion timer started");
    assert.equal(vein.respawnsAt, -1, "never depleted");
    Veins.stopMining(p);
    ticks(300);
    assert.equal(vein.respawnsAt, -1, "still live long after its normal lifespan");
    assert.equal(vein.depletesAt, -1);
  });
}

test("switch on: a vein depleted before the switch went on is live again on the next tick", () => {
  const vein = [...Veins.veins.values()].find((c) => !c.upper && c.respawnsAt < 0 && c.depletesAt < 0);
  const p = mineUntil(vein, 1, 20);
  Veins.stopMining(p);
  ticks(vein.depletesAt - now);
  assert.ok(vein.respawnsAt > now, "depleted with the switch off");
  setSwitch(true);
  ticks(1);
  assert.equal(vein.respawnsAt, -1, "live again");
  assert.equal(vein.depletesAt, -1);
});
