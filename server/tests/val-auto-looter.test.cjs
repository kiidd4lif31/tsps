// Val: Boss & Slayer Auto-Looter toggle (::autoloot).
// Run after build: node --test tests/val-auto-looter.test.cjs
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { Item } = require("../dist/game/model/Item");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const AutoLooter = require("../plugins/world/ValAutoLooter.plugin.js");
const State = require("../plugins/skills/slayer/State.Slayer");
const SlayerData = require("../plugins/skills/slayer/Data.Slayer");

const COINS = 995;
const BONES = 526;
const LOGS = 1511;
const CLUE_EASY = 2677;
const SLAYER_CASKET = 50008;
const SUPERIOR_BOX = 50009;
const BOSS_BOX = 50007;
const TWISTED_BOW = 20997;
const ZULRAH = 2042;
const ABYSSAL_DEMON = 415;
const GOBLIN = 3029;
const SWITCH = "Val:autoLooter";
const A = AutoLooter._test;

let core;
let next = 7900;
const readConfig = PM.getPluginConfig.bind(PM);
let switchValue = true;
function withSwitch(value) { switchValue = value; }

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); core.ObjectDefinition.init(); PM.emitServerStartup({});
  PM.getPluginConfig = (key, fallback) => (key === SWITCH ? switchValue : readConfig(key, fallback));
});
after(() => { PM.emitServerShutdown({}); setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref(); });

function player(t, name = "valal") {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const session = new PlayerSession(channel);
  const p = new Player(session);
  p.setIndex(next++); p.setUsername(name + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0)); p.needsPlacement = false;
  session.setPlayer(p);
  const connection = new ClientConnection(channel); connection.player = p;
  const messages = [];
  t.mock.method(p.getPacketSender(), "sendMessage", (m) => { messages.push(String(m)); return p.getPacketSender(); });
  t.after(() => {
    for (const g of [...core.World.getItems()]) if (g.getOwner?.() === p.getUsername()) core.ItemOnGroundManager.deregister(g);
    p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex());
    switchValue = true;
  });
  return { p, messages };
}

function npc(id, at) {
  return { getId: () => id, getLocation: () => at, isRegistered: () => true, getAttribute: () => undefined, getCurrentDefinition: () => core.CacheDefinitions.getNpc(id) };
}

/** A kill's rolled loot: "npc-drops:generated", then NpcDrops puts what is left on the floor. */
function kill(p, npcId, drops, { held = false } = {}) {
 
  const at = p.getLocation().clone();
  const n = npc(npcId, at);
  A.beforeDeath({ npc: n });
  const event = { player: p, npc: n, npcId, drops, handled: held };
  PM.emitCustomEvent("npc-drops:generated", event);
  if (!event.handled) NpcDrops.__internals.placeDrops(p, event.drops, at);
  A.afterDeath({ killer: p, npc: n, npcId });
  return event;
}

function ground(p, id) {
  let total = 0;
  for (const g of core.World.getItems()) {
    if (g.isPendingRemoval?.() || g.getOwner?.() !== p.getUsername()) continue;
    if (g.getItem().getId() === id) total += g.getItem().getAmount();
  }
  return total;
}

function bankAmount(p, id) {
  let total = 0;
  for (const bank of p.getBanks?.() ?? [p.getBank(0)]) total += bank?.getAmount?.(id) ?? 0;
  return total;
}

function fillInventory(p) {
  const inv = p.getInventory();
  while (inv.getFreeSlots() > 0) inv.add(new Item(LOGS, 1), false);
}

function on(p, ...parts) {
  PM.executeCommand?.(p, "autoloot", parts);
}

function run(p, ...parts) {
  A.command({ player: p, parts: ["autoloot", ...parts] });
}

function giveAbyssalTask(p) {
  const taskId = SlayerData.npcTaskId(ABYSSAL_DEMON);
  assert.ok(taskId > 0, "abyssal demons have a Slayer task");
  State.setVarp(p, "slayer_count", 10);
  State.setVarp(p, "slayer_target", taskId);
}

test("the switch is off under node --test when unset, declared by the plugin, and unset in world.json", (t) => {
  assert.equal(readConfig(SWITCH, undefined), undefined);
  switchValue = undefined;
  const saved = process.env.NODE_TEST_CONTEXT;
  assert.equal(A.isEnabled(), false, "off under node --test");
  delete process.env.NODE_TEST_CONTEXT;
  assert.equal(A.isEnabled(), true, "on live outside node --test");
  process.env.NODE_TEST_CONTEXT = saved;
  switchValue = false;
  assert.equal(A.isEnabled(), false, "explicit false wins");
  switchValue = true;
  assert.ok(AutoLooter.config[SWITCH], "declared");
});

test("::autoloot is registered, off by default, and toggles / on / off / status", (t) => {
  const { p, messages } = player(t);
  assert.ok(PM.getRegisteredCommands(p).some((c) => c.command === "autoloot"), "::autoloot is registered");
  assert.notEqual(p.getAttribute(A.ENABLED_ATTRIBUTE), true, "default off");
  run(p);
  assert.equal(p.getAttribute(A.ENABLED_ATTRIBUTE), true);
  run(p, "status");
  assert.ok(messages.some((m) => /Auto-Looter: .*ON/.test(m)), messages.join(" | "));
  run(p, "off");
  assert.equal(p.getAttribute(A.ENABLED_ATTRIBUTE), false);
  run(p, "off");
  assert.equal(p.getAttribute(A.ENABLED_ATTRIBUTE), false);
  run(p, "on");
  assert.equal(p.getAttribute(A.ENABLED_ATTRIBUTE), true);
  run(p);
  assert.equal(p.getAttribute(A.ENABLED_ATTRIBUTE), false);
  run(p, "bones");
  assert.equal(p.getAttribute(A.BONES_ATTRIBUTE), true);
  run(p, "bones", "off");
  assert.equal(p.getAttribute(A.BONES_ATTRIBUTE), false);
  run(p, "bogus");
  assert.ok(messages.some((m) => /Usage: ::autoloot/.test(m)));
});

test("the toggles are persisted attributes", (t) => {
  const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
  const keys = PlayerSave.persistentAttributeKeys;
  if (keys?.has) {
   
    assert.ok(keys.has(A.BONES_ATTRIBUTE));
  } else {
    // Fall back to the source: the plugin registers both with persistAttribute.
    const src = require("node:fs").readFileSync(path.resolve(__dirname, "../plugins/world/ValAutoLooter.plugin.js"), "utf8");
    assert.match(src, /persistAttribute\?\.\(ENABLED_ATTRIBUTE, false\)/);
    assert.match(src, /persistAttribute\?\.\(BONES_ATTRIBUTE, false\)/);
  }
});

 test("boss kill with auto-loot on: coins, clues, boxes and uniques go to the inventory, nothing duplicated", (t) => {
  const { p } = player(t);
  run(p, "on");
  kill(p, ZULRAH, [{ itemId: COINS, amount: 5000 }, { itemId: CLUE_EASY, amount: 1 }, { itemId: BOSS_BOX, amount: 1 }, { itemId: TWISTED_BOW, amount: 1 }, { itemId: BONES, amount: 1 }]);
  assert.equal(p.getInventory().getAmount(COINS), 5000);
  assert.equal(p.getInventory().getAmount(CLUE_EASY), 1);
  assert.equal(p.getInventory().getAmount(BOSS_BOX), 1);
  assert.equal(p.getInventory().getAmount(TWISTED_BOW), 1);
  assert.equal(ground(p, COINS), 0);
  assert.equal(ground(p, TWISTED_BOW), 0);
  assert.equal(ground(p, BONES), 1, "bones stay on the floor unless ::autoloot bones is on");
});

test("Ring of wealth and auto-loot together never duplicate coins", (t) => {
  const { p } = player(t);
  p.getEquipment().setItem(Equipment.RING_SLOT, new Item(2572, 1));
  run(p, "on");
  kill(p, ZULRAH, [{ itemId: COINS, amount: 1234 }]);
  assert.equal(p.getInventory().getAmount(COINS) + bankAmount(p, COINS) + ground(p, COINS), 1234);
  assert.equal(p.getInventory().getAmount(COINS), 1234);
});

test("auto-loot off: boss loot stays on the floor", (t) => {
  const { p } = player(t);
  kill(p, ZULRAH, [{ itemId: COINS, amount: 700 }, { itemId: TWISTED_BOW, amount: 1 }]);
  assert.equal(p.getInventory().getAmount(COINS), 0);
  assert.equal(ground(p, COINS), 700);
  assert.equal(ground(p, TWISTED_BOW), 1);
});

test("on-task Slayer kill: coins, clues, Slayer caskets and Superior boxes are looted; ordinary drops are not", (t) => { const { p } = player(t);
  giveAbyssalTask(p);
  run(p, "on");
  kill(p, ABYSSAL_DEMON, [{ itemId: COINS, amount: 300 }, { itemId: CLUE_EASY, amount: 1 }, { itemId: SLAYER_CASKET, amount: 1 }, { itemId: SUPERIOR_BOX, amount: 1 }, { itemId: LOGS, amount: 1 }]);
  assert.equal(p.getInventory().getAmount(COINS), 300);
  assert.equal(p.getInventory().getAmount(CLUE_EASY), 1);
  assert.equal(p.getInventory().getAmount(SLAYER_CASKET), 1);
  assert.equal(p.getInventory().getAmount(SUPERIOR_BOX), 1);
  assert.equal(ground(p, LOGS), 1);
});

test("a Slayer monster killed off task is not auto-looted", (t) => {
  const { p } = player(t);
  run(p, "on");
  kill(p, ABYSSAL_DEMON, [{ itemId: COINS, amount: 300 }]);
  assert.equal(p.getInventory().getAmount(COINS), 0);
  assert.equal(ground(p, COINS), 300);
});

test("non-boss, non-Slayer kills are never auto-looted", (t) => {
  const { p } = player(t);
  run(p, "on");
  kill(p, GOBLIN, [{ itemId: COINS, amount: 50 }, { itemId: BONES, amount: 1 }]);
  assert.equal(p.getInventory().getAmount(COINS), 0);
  assert.equal(ground(p, COINS), 50);
});

test("full inventory: loot goes to the bank; full inventory and bank: it stays on the floor", (t) => { const { p } = player(t);
  run(p, "on");
  fillInventory(p);
  kill(p, ZULRAH, [{ itemId: TWISTED_BOW, amount: 1 }, { itemId: CLUE_EASY, amount: 1 }]);
  assert.equal(bankAmount(p, TWISTED_BOW), 1);
  assert.equal(bankAmount(p, CLUE_EASY), 1);
  assert.equal(ground(p, TWISTED_BOW), 0);

  const bank = p.getBank(0);
  for (let i = 0, guard = 0; bank.getFreeSlots() > 0 && guard < 5000; guard++) bank.add(new Item(1000 + 2 * (i++), 1), false);
 
  // Make sure no stack/placeholder can take the bow.
  kill(p, ZULRAH, [{ itemId: 11832, amount: 1 }]); // Bandos chestplate: unique, unstackable
  const kept = bankAmount(p, 11832) + p.getInventory().getAmount(11832);
  assert.equal(kept + ground(p, 11832), 1, "never duplicated or lost");
  assert.equal(ground(p, 11832), 1, "inventory and bank full: the drop stays on the floor");
});

test("::autoloot bones buries bones from boss kills for Prayer XP", (t) => {
  const { p } = player(t);
  run(p, "on");
  run(p, "bones");
  const xp = () => p.getSkillManager().getExperience(core.Skill.PRAYER);
  const before = xp();
  kill(p, ZULRAH, [{ itemId: BONES, amount: 1 }, { itemId: COINS, amount: 10 }]);
  assert.ok(xp() > before, "prayer xp from buried bones");
  assert.equal(ground(p, BONES), 0);
  assert.equal(p.getInventory().getAmount(BONES), 0);
});

test("loot a corpse holds back is left alone", (t) => {
  const { p } = player(t);
  run(p, "on");
  const drops = [{ itemId: COINS, amount: 900 }];
  kill(p, ZULRAH, drops, { held: true });
  assert.deepEqual(drops, [{ itemId: COINS, amount: 900 }]);
  assert.equal(p.getInventory().getAmount(COINS), 0);
});

test("boss coins placed by another loot path during the death are collected once", (t) => {
  const { p } = player(t);
  run(p, "on");
  const at = p.getLocation().clone();
  const n = npc(ZULRAH, at);
  A.beforeDeath({ npc: n });
  core.ItemOnGroundManager.registerLocation(p, new Item(COINS, 25000), at);
  A.afterDeath({ killer: p, npc: n, npcId: ZULRAH });
  assert.equal(p.getInventory().getAmount(COINS), 25000);
  assert.equal(ground(p, COINS), 0);
});

test("floor stacks that were already there before the kill are not taken", (t) => {
  const { p } = player(t);
  run(p, "on");
  const at = p.getLocation().clone();
  core.ItemOnGroundManager.registerLocation(p, new Item(TWISTED_BOW, 1), at);
  const n = npc(ZULRAH, at);
  A.beforeDeath({ npc: n });
  A.afterDeath({ killer: p, npc: n, npcId: ZULRAH });
  assert.equal(p.getInventory().getAmount(TWISTED_BOW), 0);
  assert.equal(ground(p, TWISTED_BOW), 1);
});

test("switch off: ::autoloot says disabled and nothing is auto-looted", (t) => {
  const { p, messages } = player(t);
  p.setAttribute(A.ENABLED_ATTRIBUTE, true);
  withSwitch(false);
  run(p, "on");
  assert.ok(messages.some((m) => /disabled/.test(m)), messages.join(" | "));
  kill(p, ZULRAH, [{ itemId: COINS, amount: 400 }]);
  assert.equal(p.getInventory().getAmount(COINS), 0);
  assert.equal(ground(p, COINS), 400);
});
