// Run: node --test tests/val-slayer-caskets.test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
CachePipeline.initialize();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");

const Caskets = require("../plugins/skills/ValSlayerCaskets.plugin");
const State = require("../plugins/skills/slayer/State.Slayer");

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === Caskets.SWITCH ? value : readConfig(key, fallback)));
}

function makeItem(id, amount = 1) {
  return { getId: () => id, getAmount: () => amount, getDefinition: () => ({ isStackable: () => id === 2 || id === 995 || id >= 30000 }) };
}

function makeMockPlayer() {
  const varbits = new Map();
  const attrs = new Map();
  const messages = [];
  const items = new Array(28).fill(null);
  const bankItems = [];
  const inventory = {
    getItems: () => items,
    getFreeSlots: () => items.filter((x) => !x).length,
    containsNumber: (id) => items.some((x) => x?.getId() === id),
    addItem(item) {
      const slot = items.findIndex((x) => !x);
      if (slot < 0) return false;
      items[slot] = item;
      return true;
    },
    deleteAtSlot(slot, amt) {
      const it = items[slot];
      if (!it) return;
      const left = (it.getAmount?.() ?? 1) - amt;
      items[slot] = left <= 0 ? null : makeItem(it.getId(), left);
    },
    delete(id, amt) {
      const idx = items.findIndex((x) => x?.getId() === id);
      if (idx >= 0) this.deleteAtSlot(idx, amt);
    },
    refreshItems() {},
    forceAdd(_p, item) { bankItems.push(item); },
  };
  return {
    varbits,
    messages,
    items,
    bankItems,
    getUsername: () => "Val",
    getVarbit: (id) => varbits.get(id) ?? 0,
    setVarbit: (id, v) => varbits.set(id, v),
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getPacketSender: () => ({ getVarbit: (id) => varbits.get(id) ?? 0, sendVarbit: (id, v) => varbits.set(id, v), getVarp: () => 0 }),
    sendMessage: (m) => messages.push(m),
    getInventory: () => inventory,
    getBank: () => ({ add: (item) => bankItems.push(item) }),
  };
}

function registerPlugin(broadcasts = []) {
  const itemActions = new Map();
  let deathHandler = null;
  let taskKillHandler = null;
  Caskets.register({
    core: {
      CacheDefinitions,
      Item: class { constructor(id, amount) { this._id = id; this._amount = amount; } getId() { return this._id; } getAmount() { return this._amount; } },
      World: { getPlayers: () => [{ sendMessage: (m) => broadcasts.push(m) }] },
    },
    onCustomEvent: (name, fn) => { if (name === "slayer:on-task-kill") taskKillHandler = fn; },
    onNpcDeath: (fn) => { deathHandler = fn; },
    onItemAction: (id, opt, fn) => itemActions.set(id + ":" + opt, fn),
    emitCustomEvent() {},
  });
  return { itemActions, deathHandler, taskKillHandler };
}

test("switch defaults OFF under node --test and custom items 50008/50009 exist", (t) => {
  mockSwitch(t, undefined);
  assert.equal(Caskets.isEnabled(), false);
  mockSwitch(t, true);
  assert.equal(Caskets.isEnabled(), true);

  const items = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/custom-items.json"), "utf8"));
  assert.ok(items.some((x) => x.id === 50008 && x.objType.name === "Slayer casket"));
  assert.ok(items.some((x) => x.id === 50009 && x.objType.name === "Superior slayer box"));
});

test("on-task kill drops Slayer casket at 1/100 and skips superiors; superior death guarantees Superior box", (t) => {
  mockSwitch(t, true);
  const { deathHandler } = registerPlugin();
  const player = makeMockPlayer();

  // Normal on-task kill with rng = 0.005 (0.005 * 100 = 0.5 -> floor 0) drops casket
  assert.equal(Caskets.handleOnTaskKill({ player, npcName: "Abyssal demon" }, () => 0.005), true);
  assert.ok(player.items.some((it) => it?.getId() === Caskets.SLAYER_CASKET_ID));

  // Normal on-task kill with rng = 0.5 does NOT drop casket
  assert.equal(Caskets.handleOnTaskKill({ player, npcName: "Abyssal demon" }, () => 0.5), false);

  // Superior on-task kill does NOT double-drop normal casket
  assert.equal(Caskets.handleOnTaskKill({ player, npcName: "Greater abyssal demon" }, () => 0.0), false);

  // Killing a superior guarantees Superior slayer box
  deathHandler({ killer: player, npc: { getDefinition: () => ({ getName: () => "Greater abyssal demon" }) } });
  assert.ok(player.items.some((it) => it?.getId() === Caskets.SUPERIOR_BOX_ID));
});

test("opening Slayer casket and Superior slayer box awards Slayer points, supplies, and rare bonus roll", (t) => {
  mockSwitch(t, true);
  const broadcasts = [];
  registerPlugin(broadcasts);
  const player = makeMockPlayer();
  player.items[0] = makeItem(Caskets.SLAYER_CASKET_ID, 1);
  player.items[1] = makeItem(Caskets.SUPERIOR_BOX_ID, 1);

  // Deterministic rng that triggers normal casket without bonus (rng = 0.5)
  const res1 = Caskets.openContainer({ player, slot: 0 }, false, () => 0.5);
  assert.ok(res1.points >= 10 && res1.points <= 25);
  assert.equal(res1.bonusPrize, null);
  assert.equal(player.items.some((it) => it?.getId() === Caskets.SLAYER_CASKET_ID), false);
  const ptsAfter1 = State.varbit(player, "slayer_points");
  assert.equal(ptsAfter1, res1.points);

  // Deterministic rng = 0.01 triggers Superior slayer box + Boss mystery box bonus + broadcast
  const res2 = Caskets.openContainer({ player, slot: 1 }, true, () => 0.01);
  assert.ok(res2.points >= 30 && res2.points <= 60);
  assert.equal(res2.bonusPrize.id, Caskets.BOSS_MYSTERY_BOX_ID);
  assert.ok(player.items.some((it) => it?.getId() === Caskets.BOSS_MYSTERY_BOX_ID));
  assert.equal(broadcasts.length, 1);
  assert.equal(State.varbit(player, "slayer_points"), ptsAfter1 + res2.points);
});
