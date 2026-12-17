// Run: node --test tests/val-collection-log-milestones.test.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");

const Milestones = require("../plugins/achievements/ValCollectionLogMilestones.plugin");

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === Milestones.SWITCH ? value : readConfig(key, fallback)));
}

function makeMockPlayer() {
  const attrs = new Map();
  const messages = [];
  const items = new Array(28).fill(null);
  const bankItems = [];
  const inventory = {
    getItems: () => items,
    getFreeSlots: () => items.filter((x) => !x).length,
    containsNumber: (id) => items.some((x) => x?.getId() === id),
    addItem(item) {
      if (item.getId() === 995) {
        const existing = items.findIndex((x) => x?.getId() === 995);
        if (existing >= 0) {
          const prev = items[existing].getAmount();
          items[existing] = { getId: () => 995, getAmount: () => prev + item.getAmount() };
          return true;
        }
      }
      const slot = items.findIndex((x) => !x);
      if (slot < 0) return false;
      items[slot] = item;
      return true;
    },
    refreshItems() {},
    forceAdd(_p, item) { bankItems.push(item); },
  };
  return {
    attrs,
    messages,
    items,
    bankItems,
    getUsername: () => "Val",
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => messages.push(m),
    getInventory: () => inventory,
    getBank: () => ({ add: (item) => bankItems.push(item) }),
  };
}

function registerPlugin(getSlotsFn, broadcasts = []) {
  const handlers = new Map();
  const commands = new Map();
  const persisted = [];
  Milestones.register({
    core: {
      Item: class { constructor(id, amount) { this._id = id; this._amount = amount; } getId() { return this._id; } getAmount() { return this._amount; } },
      World: { getPlayers: () => [{ sendMessage: (m) => broadcasts.push(m) }] },
    },
    persistAttribute: (k, d) => persisted.push([k, d]),
    onCustomEvent: (name, fn) => handlers.set(name, fn),
    onPlayerLogin: (fn) => handlers.set("login", fn),
    registerCommand: (name, fn) => commands.set(name, fn),
    emitCustomEvent(name, payload) {
      if (name === "collection-log:slots") payload.count = getSlotsFn(payload.player);
    },
  });
  return { handlers, commands, persisted };
}

test("switch defaults OFF under node --test and ON when explicitly enabled", (t) => {
  mockSwitch(t, undefined);
  assert.equal(Milestones.isEnabled(), false);
  mockSwitch(t, true);
  assert.equal(Milestones.isEnabled(), true);
});

test("milestones pay out once each at 25, 50, 100, 250 with boxes, coins, title, and broadcast", (t) => {
  mockSwitch(t, true);
  let slotCount = 24;
  const broadcasts = [];
  const { handlers, commands, persisted } = registerPlugin(() => slotCount, broadcasts);
  assert.ok(persisted.some(([k]) => k === Milestones.CLAIMED_ATTRIBUTE));

  const player = makeMockPlayer();

  // At 24 uniques: nothing awarded
  handlers.get("collection-log:slot-filled")({ player });
  assert.deepEqual(Milestones.getClaimed(player), []);
  assert.equal(broadcasts.length, 0);

  // Hit 25 uniques -> 1 box, 1m gp, Collector title, 1 broadcast
  slotCount = 25;
  handlers.get("collection-log:slot-filled")({ player });
  assert.deepEqual(Milestones.getClaimed(player), [25]);
  assert.equal(player.items.filter((x) => x?.getId() === Milestones.BOSS_MYSTERY_BOX_ID).length, 1);
  assert.equal(player.items.find((x) => x?.getId() === 995).getAmount(), 1_000_000);
  assert.equal(player.getAttribute(Milestones.LOYALTY_TITLE_ATTRIBUTE), "@yel@Collector");
  assert.equal(broadcasts.length, 1);

  // Re-triggering at 25 does NOT double-pay
  handlers.get("collection-log:slot-filled")({ player });
  handlers.get("login")({ player });
  assert.equal(player.items.filter((x) => x?.getId() === Milestones.BOSS_MYSTERY_BOX_ID).length, 1);
  assert.equal(broadcasts.length, 1);

  // Jumping to 105 awards both 50 and 100 once (2 + 4 = 6 more boxes -> 7 total; 2.5m + 5m -> 8.5m gp)
  slotCount = 105;
  handlers.get("collection-log:slot-filled")({ player });
  assert.deepEqual(Milestones.getClaimed(player), [25, 50, 100]);
  assert.equal(player.items.filter((x) => x?.getId() === Milestones.BOSS_MYSTERY_BOX_ID).length, 7);
  assert.equal(player.items.find((x) => x?.getId() === 995).getAmount(), 8_500_000);
  assert.equal(player.getAttribute(Milestones.LOYALTY_TITLE_ATTRIBUTE), "@mag@Completionist");
  assert.equal(broadcasts.length, 3);

  // ::milestones title 25 equips unlocked title; ::milestones title 250 is rejected
  commands.get("milestones")({ player, parts: ["milestones", "title", "25"] });
  assert.equal(player.getAttribute(Milestones.LOYALTY_TITLE_ATTRIBUTE), "@yel@Collector");
  commands.get("milestones")({ player, parts: ["milestones", "title", "250"] });
  assert.equal(player.getAttribute(Milestones.LOYALTY_TITLE_ATTRIBUTE), "@yel@Collector");

  // Hit 250 -> +8 boxes (15 total), +15m gp (23.5m total), Grand Collector title
  slotCount = 250;
  commands.get("milestones")({ player, parts: ["milestones"] });
  assert.deepEqual(Milestones.getClaimed(player), [25, 50, 100, 250]);
  assert.equal(player.items.filter((x) => x?.getId() === Milestones.BOSS_MYSTERY_BOX_ID).length, 15);
  assert.equal(player.items.find((x) => x?.getId() === 995).getAmount(), 23_500_000);
  assert.equal(player.getAttribute(Milestones.LOYALTY_TITLE_ATTRIBUTE), "@red@Grand Collector");
});
