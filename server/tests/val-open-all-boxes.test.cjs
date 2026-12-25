"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const OpenAll = require("../plugins/items/ValOpenAllBoxes.plugin");
const BossBox = require("../plugins/items/ValBossMysteryBox.plugin");
const SlayerCaskets = require("../plugins/skills/ValSlayerCaskets.plugin");
const Caskets = require("../plugins/treasuretrails/trails/Caskets.TreasureTrails");
const BegRewards = require("../plugins/treasuretrails/beginner/Rewards.BeginnerTreasureTrails");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const SlayerState = require("../plugins/skills/slayer/State.Slayer");

class MockItem {
  constructor(id, amount = 1) {
    this.id = id;
    this.amount = amount;
  }
  getId() { return this.id; }
  getAmount() { return this.amount; }
  setAmount(a) { this.amount = a; }
  getDefinition() { return mockItemDef(this.id); }
}

const STACKABLE_IDS = new Set([995, 2, 30138, 12696, 2435, 3025, 13442, 20544, 23245, 50008, 50009]);

function mockItemDef(id) {
  return {
    getId: () => id,
    getName: () => ({
      995: "Coins",
      2: "Steel cannonball",
      30138: "Goading potion(4)",
      12696: "Super combat potion(4)",
      2435: "Prayer potion(4)",
      3025: "Super restore(4)",
      13442: "Anglerfish",
      50007: "Boss mystery box",
      50008: "Slayer casket",
      50009: "Superior slayer box",
      20544: "Reward casket (hard)",
      23245: "Reward casket (beginner)",
    }[id] ?? `Item ${id}`),
    isStackable: () => STACKABLE_IDS.has(id),
    isNoted: () => false,
    getNoteId: () => -1,
    getGrandExchangeValue: () => (id === 995 ? 1 : 50000),
    getValue: () => (id === 995 ? 1 : 50000),
  };
}

function makeInventory(capacity = 28) {
  const slots = new Array(capacity).fill(null);
  return {
    slots,
    getItems() { return slots; },
    getFreeSlots() { return slots.filter((s) => !s || s.getAmount() <= 0).length; },
    containsNumber(id) { return slots.some((s) => s && s.getId() === id && s.getAmount() > 0); },
    addItem(item) {
      const id = item.getId();
      const amt = item.getAmount();
      if (STACKABLE_IDS.has(id)) {
        const existing = slots.find((s) => s && s.getId() === id && s.getAmount() > 0);
        if (existing) {
          existing.setAmount(existing.getAmount() + amt);
          return;
        }
      }
      const idx = slots.findIndex((s) => !s || s.getAmount() <= 0);
      if (idx < 0) throw new Error("Inventory full in test mock");
      slots[idx] = new MockItem(id, amt);
    },
    deleteAtSlot(slot, amount = 1) {
      const it = slots[slot];
      if (!it) return;
      if (it.getAmount() <= amount) slots[slot] = null;
      else it.setAmount(it.getAmount() - amount);
    },
    delete(id, amount = 1) {
      const idx = slots.findIndex((s) => s && s.getId() === id && s.getAmount() > 0);
      if (idx >= 0) this.deleteAtSlot(idx, amount);
    },
    setItem(slot, item) { slots[slot] = item; },
    forceAdd() { throw new Error("forceAdd must NEVER be called by ValOpenAllBoxes!"); },
    refreshItems() {},
  };
}

function makeBank(capacity = 20) {
  const map = new Map();
  return {
    map,
    capacity,
    getFreeSlots() { return Math.max(0, capacity - map.size); },
    contains(id) { return (map.get(id) || 0) > 0; },
    getItems() { return [...map.entries()].map(([id, amt]) => new MockItem(id, amt)); },
    add(item) {
      const id = item.getId();
      const amt = item.getAmount();
      if (!map.has(id) && map.size >= capacity) throw new Error("Bank full in test mock");
      map.set(id, (map.get(id) || 0) + amt);
    },
  };
}

function makePlayer({ invCapacity = 28, bankCapacity = 20, username = "Val" } = {}) {
  const inv = makeInventory(invCapacity);
  const bank = makeBank(bankCapacity);
  const attrs = new Map();
  const varbits = new Map();
  const messages = [];
  const interfaces = [];
  const subInterfaces = [];
  let lastDialogue = null;

  return {
    username,
    inv,
    bank,
    attrs,
    varbits,
    messages,
    interfaces,
    subInterfaces,
    getLastDialogue: () => lastDialogue,
    isPlayer: () => true,
    getUsername: () => username,
    getInventory: () => inv,
    getEquipment: () => ({ getItems: () => [] }),
    getBank: (tab) => (tab === 0 ? bank : { getFreeSlots: () => 0, contains: () => false, getItems: () => [] }),
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getVarbit: (k) => varbits.get(k) ?? 0,
    setVarbit: (k, v) => varbits.set(k, v),
    getCreationDate: () => new Date(Date.now() - 86400 * 1000 * 30),
    getLocation: () => ({ getX: () => 3087, getY: () => 3500, getZ: () => 0 }),
    sendMessage: (m) => messages.push(m),
    getDialogueManager: () => ({
      startDialogues: (chain) => { lastDialogue = chain; },
    }),
    getPacketSender: () => ({
      sendInterfaceRemoval() {},
      sendInterface(group) { interfaces.push({ group }); },
      sendInterfaceScript(id, args, _a, _b, invs) { interfaces.push({ script: id, args, invs }); },
      sendConfig() {},
      sendSubInterface(overlay, group) { subInterfaces.push({ overlay, group }); },
      sendInterfaceFlagsRange() {},
      sendInterfaceDisplayState() {},
      sendString() {},
      closeSubInterface() {},
    }),
  };
}

function makeApi(events = [], broadcasts = []) {
  return {
    core: {
      CacheDefinitions: { getVarbitByName: () => ({ id: 4068 }), getVarbit: () => ({ id: 4068 }) },
      Item: MockItem,
      ItemDefinition: { forId: mockItemDef, DEFAULT: null },
      Bank: { TOTAL_BANK_TABS: 10, BANK_SEARCH_TAB_INDEX: 10 },
      World: { getPlayers: () => [{ sendMessage: (m) => broadcasts.push(m) }] },
      DialogueChainBuilder: class {
        constructor() { this.steps = []; }
        add(s) { this.steps.push(s); return this; }
      },
      OptionDialogue: class {
        constructor(_id, handler, ...options) { this.handler = handler; this.options = options; }
        setTitle(t) { this.title = t; return this; }
      },
    },
    emitCustomEvent(name, payload) {
      events.push({ name, payload });
      if (name === "treasure-trails:milestone-rewards") {
        payload.handled = true;
      }
    },
    onCustomEvent() {},
    onItemAction() {},
    registerCommand() {},
    onInterfaceActionButton() {},
    persistAttribute() {},
  };
}

test("ValOpenAllBoxes config declaration passes PluginManager validation with zero warnings", () => {
  const decl = OpenAll.config[OpenAll.SWITCH];
  assert.ok(decl, "config declaration exists");
  const problems = validateDeclaration(OpenAll.SWITCH, decl);
  assert.deepEqual(problems, []);
});

test("ValOpenAllBoxes switch defaults OFF under node --test and does not interfere", () => {
  const prev = PluginManager.getPluginConfig(OpenAll.SWITCH, undefined);
  try {
    PluginManager.setPluginConfig?.(OpenAll.SWITCH, undefined);
    assert.equal(OpenAll.isEnabled(), false);

    const player = makePlayer();
    player.inv.addItem(new MockItem(50007, 1));
    player.inv.addItem(new MockItem(50007, 1));
    assert.equal(OpenAll.handleItemOpen({ player, itemId: 50007, slot: 0 }), false);
    assert.equal(OpenAll.command({ player, parts: ["openall"] }), false);
  } finally {
    if (prev !== undefined) PluginManager.setPluginConfig?.(OpenAll.SWITCH, prev);
  }
});

test("Open All Boss mystery boxes: consumes exact count, delivers all prizes, single combined journal reveal", () => {
  const events = [];
  const broadcasts = [];
  const mockApi = makeApi(events, broadcasts);
  OpenAll._test.init(mockApi);
  BossBox._test.init(mockApi);

  const player = makePlayer({ invCapacity: 28, bankCapacity: 20 });
  for (let i = 0; i < 5; i++) player.inv.addItem(new MockItem(50007, 1));

  const container = OpenAll._test.BY_ID.get(50007);
  const res = OpenAll.openAll(player, container, 100, () => 0.5);

  assert.equal(res.opened, 5);
  assert.equal(res.remaining, 0);
  assert.equal(OpenAll._test.countInInventory(player, 50007), 0);
  assert.equal(res.revealMode, "journal");
  assert.equal(player.subInterfaces.length, 1);
  assert.equal(player.subInterfaces[0].group, 119);
  assert.ok(events.some((e) => e.name === "persistence:save"));

  let totalAwarded = 0;
  for (const entry of res.totals.values()) totalAwarded += entry.amount;
  assert.equal(totalAwarded, 5);
});

test("Open All Slayer caskets & Superior slayer boxes: aggregates Slayer points and supplies cleanly", () => {
  const events = [];
  const broadcasts = [];
  const mockApi = makeApi(events, broadcasts);
  OpenAll._test.init(mockApi);
  SlayerState.init(mockApi);

  const player = makePlayer({ invCapacity: 28, bankCapacity: 20 });
  player.inv.addItem(new MockItem(50008, 4));

  const container = OpenAll._test.BY_ID.get(50008);
  const res = OpenAll.openAll(player, container, 100, () => 0.5);

  assert.equal(res.opened, 4);
  assert.equal(res.remaining, 0);
  assert.ok(res.totalSlayerPoints >= 40 && res.totalSlayerPoints <= 100);
  assert.equal(res.revealMode, "journal");
  assert.ok(player.messages.some((m) => m.includes("[Open All]") && m.includes("4x Slayer casket")));
});

test("Inventory full overflows safely to bank without dropping items", () => {
  const mockApi = makeApi();
  OpenAll._test.init(mockApi);
  BossBox._test.init(mockApi);

  // Fill inventory completely with 10 Boss mystery boxes + 18 filler items (0 free slots, but each opened box frees 1 slot).
  // Use Slayer caskets (stacked in 1 slot, so opening does NOT free an inv slot until last one!) + 27 filler items.
  const player = makePlayer({ invCapacity: 28, bankCapacity: 20 });
  player.inv.addItem(new MockItem(50008, 5));
  for (let i = 0; i < 27; i++) player.inv.addItem(new MockItem(1000 + i, 1));
  assert.equal(player.inv.getFreeSlots(), 0);

  const container = OpenAll._test.BY_ID.get(50008);
  const res = OpenAll.openAll(player, container, 100, () => 0.5);

  assert.equal(res.opened, 5);
  assert.equal(res.remaining, 0);
  assert.ok(res.bankedItems > 0, "Overflow items should have been banked");
  assert.ok(player.bank.map.size > 0, "Bank should hold overflow items");
  assert.ok(player.messages.some((m) => m.includes("sent safely to your bank")));
});

test("Bank full stops opening BEFORE consuming box and leaves remaining boxes untouched", () => {
  const mockApi = makeApi();
  OpenAll._test.init(mockApi);

  // Inventory has 5 stacked Slayer caskets + 27 unstackable fillers (0 free slots).
  // Bank has capacity 0 (completely full!).
  const player = makePlayer({ invCapacity: 28, bankCapacity: 0 });
  player.inv.addItem(new MockItem(50008, 5));
  for (let i = 0; i < 27; i++) player.inv.addItem(new MockItem(1000 + i, 1));
  assert.equal(player.inv.getFreeSlots(), 0);
  assert.equal(player.bank.getFreeSlots(), 0);

  const container = OpenAll._test.BY_ID.get(50008);
  const res = OpenAll.openAll(player, container, 100, () => 0.5);

  assert.equal(res.opened, 0);
  assert.equal(res.remaining, 5, "All 5 caskets must remain untouched when inv & bank are full");
  assert.equal(OpenAll._test.countInInventory(player, 50008), 5);
  assert.equal(res.stoppedReason, "full");
  assert.ok(player.messages.some((m) => m.includes("inventory and bank are full")));
});

test("Safety cap limits a single Open All action to 100 boxes and leaves remainder untouched", () => {
  const mockApi = makeApi();
  OpenAll._test.init(mockApi);

  const player = makePlayer({ invCapacity: 28, bankCapacity: 50 });
  player.inv.addItem(new MockItem(50008, 125));

  const container = OpenAll._test.BY_ID.get(50008);
  const res = OpenAll.openAll(player, container, 999, () => 0.5);

  assert.equal(res.opened, 100);
  assert.equal(res.remaining, 25);
  assert.equal(OpenAll._test.countInInventory(player, 50008), 25);
  assert.equal(res.stoppedReason, "cap");
});

test("Open All clue reward caskets (beginner) increments completions, emits hooks, shows single reward screen", () => {
  const events = [];
  const mockApi = makeApi(events);
  OpenAll._test.init(mockApi);
  BegRewards(mockApi);

  const player = makePlayer({ invCapacity: 28, bankCapacity: 30 });
  player.inv.addItem(new MockItem(23245, 3));

  const container = OpenAll._test.BY_ID.get(23245);
  const res = OpenAll.openAll(player, container, 100, () => 0.5);

  assert.equal(res.opened, 3);
  assert.equal(res.remaining, 0);
  assert.equal(res.revealMode, "reward-screen");
  assert.equal(events.filter((e) => e.name === "treasure-trails:casket-opened").length, 3);
  assert.ok(events.some((e) => e.name === "collection-log:obtain"));
  assert.ok(player.interfaces.some((i) => i.script === 1065));
});

test("resolveContainerQuery matches all 9 containers by key, name, and alias", () => {
  assert.equal(OpenAll.resolveContainerQuery("boss")?.id, 50007);
  assert.equal(OpenAll.resolveContainerQuery("slayer")?.id, 50008);
  assert.equal(OpenAll.resolveContainerQuery("superior")?.id, 50009);
  assert.equal(OpenAll.resolveContainerQuery("beginner")?.id, 23245);
  assert.equal(OpenAll.resolveContainerQuery("easy")?.id, 20546);
  assert.equal(OpenAll.resolveContainerQuery("medium")?.id, 20545);
  assert.equal(OpenAll.resolveContainerQuery("hard")?.id, 20544);
  assert.equal(OpenAll.resolveContainerQuery("elite")?.id, 20543);
  assert.equal(OpenAll.resolveContainerQuery("master")?.id, 19836);
  assert.equal(OpenAll.resolveContainerQuery("nonexistent"), null);
});

test("Clicking Open with 1 box skips prompt; 2+ boxes opens OptionDialogue when switch is ON", () => {
  const origGet = PluginManager.getPluginConfig;
  try {
    PluginManager.getPluginConfig = (k, def) => (k === OpenAll.SWITCH ? true : origGet.call(PluginManager, k, def));
    const mockApi = makeApi();
    OpenAll._test.init(mockApi);
    assert.equal(OpenAll.isEnabled(), true);

    const player = makePlayer();
    player.inv.addItem(new MockItem(50007, 1));
    assert.equal(OpenAll.handleItemOpen({ player, itemId: 50007, slot: 0 }), false);

    player.inv.addItem(new MockItem(50007, 1));
    assert.equal(OpenAll.handleItemOpen({ player, itemId: 50007, slot: 0 }), true);
    const dlg = player.getLastDialogue();
    assert.ok(dlg && dlg.steps.length === 1);
    assert.equal(dlg.steps[0].title, "Boss mystery box (x2)");
    assert.deepEqual(dlg.steps[0].options, ["Open 1 Boss mystery box", "Open all (2x)", "Cancel"]);
  } finally {
    PluginManager.getPluginConfig = origGet;
  }
});

test("Open All clue reward caskets (hard) rolls rewards, increments completion count, shows reward screen", () => {
  const events = [];
  const mockApi = makeApi(events);
  OpenAll._test.init(mockApi);
  Caskets(mockApi);

  const player = makePlayer({ invCapacity: 28, bankCapacity: 40 });
  player.inv.addItem(new MockItem(20544, 3));

  const container = OpenAll._test.BY_ID.get(20544);
  const res = OpenAll.openAll(player, container, 100, () => 0.5);

  assert.equal(res.opened, 3);
  assert.equal(res.remaining, 0);
  assert.equal(events.filter((e) => e.name === "treasure-trails:casket-opened").length, 3);
  assert.ok(events.some((e) => e.name === "collection-log:obtain"));
  assert.ok(res.revealMode === "reward-screen" || res.revealMode === "journal");
});
