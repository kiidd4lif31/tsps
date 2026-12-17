// Run: node --test tests/val-collection-log-milestones.test.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const RealItem = require("../dist/game/model/Item").Item;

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
      Item: RealItem,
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

// --- Real PluginManager dispatch ---
const { before } = require("node:test");
const { Player } = require("../dist/game/entity/impl/player/Player");
const path = require("node:path");
const { CachePipeline } = require("../dist/game/cache/CachePipeline");

let pluginsLoaded = null;
before(async () => {
  CachePipeline.initialize();
  pluginsLoaded = PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  await pluginsLoaded;
});

function realPlayer(name) {
  const p = new Player(null);
  p.setUsername(name + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => (..._args) => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  const messages = [];
  p.sendMessage = (m) => messages.push(String(m));
  p.messages = messages;
  return p;
}
const held = (p, id) => p.getInventory().getAmount(id) + p.getBank(0).getAmount(id);

test("::milestones through real PluginManager command dispatch answers", async (t) => {
  await pluginsLoaded;
  mockSwitch(t, true);
  const p = realPlayer("clogcmd");
  assert.equal(PluginManager.emitCommand({ player: p, raw: "milestones", base: "milestones", parts: ["milestones"], handled: false }), true);
  assert.ok(p.messages.some((m) => m.includes("[Collection Log Milestones]")), p.messages.join(" | "));
});

test("filling a Collection Log slot through real PluginManager events awards the 25-unique milestone once", async (t) => {
  await pluginsLoaded;
  mockSwitch(t, true);
  const p = realPlayer("clogfill");
  p.setAttribute("clog.items", Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(1000 + i), 1])));
  PluginManager.emitCustomEvent("collection-log:slot-filled", { player: p, itemId: 1024 });
  assert.ok(Milestones.getClaimed(p).includes(25), "25 milestone claimed, got " + JSON.stringify(Milestones.getClaimed(p)));
  assert.ok(p.messages.some((m) => m.includes("[Collection Log Milestone]") && m.includes("25")), p.messages.join(" | "));
  const boxes = held(p, Milestones.BOSS_MYSTERY_BOX_ID);
  PluginManager.emitCustomEvent("collection-log:slot-filled", { player: p, itemId: 1024 });
  assert.equal(held(p, Milestones.BOSS_MYSTERY_BOX_ID), boxes, "milestone is not paid twice");
});

test("login through real PluginManager dispatch checks milestones", async (t) => {
  await pluginsLoaded;
  mockSwitch(t, true);
  const p = realPlayer("cloglogin");
  p.setAttribute("clog.items", Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(2000 + i), 1])));
  PluginManager.emitPlayerLogin({ player: p, username: p.getUsername() });
  assert.ok(Milestones.getClaimed(p).includes(25), "25 milestone claimed on login, got " + JSON.stringify(Milestones.getClaimed(p)));
});
