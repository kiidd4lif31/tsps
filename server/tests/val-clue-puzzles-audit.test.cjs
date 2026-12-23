"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
CachePipeline.initialize();
const { PluginManager } = require("../dist/plugins/PluginManager");
const core = PluginManager.getCoreApi();
const plugin = require("../plugins/treasuretrails/TreasureTrails.plugin");
const Runtime = require("../plugins/treasuretrails/trails/Runtime.TreasureTrails");
const Puzzle = require("../plugins/treasuretrails/trails/Puzzle.TreasureTrails");
const Light = require("../plugins/treasuretrails/trails/Light.TreasureTrails");
const { byName } = require("../plugins/treasuretrails/trails/Tiers.TreasureTrails");

const HARD = byName.get("hard");
const MASTER = byName.get("master");
const C = core.CacheDefinitions;

function fixture() {
  const actions = new Map(), events = new Map(), buttons = new Map(), attributes = new Map(), sent = [];
  const items = Array(28).fill(null);
  const inventory = {
    getItems: () => items,
    getAmount: id => items.reduce((sum, item) => sum + (item?.getId() === id ? item.getAmount() : 0), 0),
    refreshItems() {},
    setItem(slot, item) { items[slot] = item; return inventory; },
    getFreeSlots: () => items.filter(i => !i).length,
    isFull() { return this.getFreeSlots() === 0; },
  };
  const sender = new Proxy({}, { get: (_, name) => (...args) => (sent.push([name, ...args]), sender) });
  const player = {
    getUsername: () => "MiltonTest",
    getInventory: () => inventory,
    getEquipment: () => ({ getItems: () => [] }),
    getPacketSender: () => sender,
    getLocation: () => new core.Location(3222, 3218, 0),
    getPrivateArea: () => null,
    getAttribute: key => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    sendMessage: msg => sent.push(["message", msg]),
    getDialogueManager: () => ({ startDialogues() {} }),
  };
  const api = {
    core,
    persistAttribute() {},
    onItemAction: (name, handlers) => actions.set(name, { ...actions.get(name), ...handlers }),
    onBeforeNpcInteraction() {}, onItemOnNpc() {}, onBeforeObjectInteraction() {},
    onObjectInteraction() {}, onCanUseItem() {},
    onInterfaceActionButton: (ids, fn) => {
      for (const id of [].concat(ids)) {
        if (!buttons.has(id)) buttons.set(id, []);
        buttons.get(id).push(fn);
      }
    },
    onCustomEvent: (name, fn) => { if (!events.has(name)) events.set(name, []); events.get(name).push(fn); },
    emitCustomEvent: (name, req) => { for (const fn of events.get(name) ?? []) fn(req); },
    onPlayerLogout() {}, onPlayerDisconnect() {}, onPlayerLogin() {}, onPlayerDeath() {}, onNpcDeath() {},
  };
  plugin.register(api);
  const pressSlide = slot => { for (const fn of buttons.get(C.getComponentId("trail_slidepuzzle:pieces")) ?? []) fn({ player, slot }); };
  const pressLight = index => {
    const id = C.getComponentId(`light_puzzle:button${index + 1}`);
    for (const fn of buttons.get(id) ?? []) fn({ player, buttonId: id });
  };
  return { player, items, actions, sent, pressSlide, pressLight };
}

test("every Hard and Master slide puzzle image in enum 1864 has 24 contiguous ascending piece IDs", () => {
  fixture();
  const images = [...HARD.puzzleImages, ...MASTER.puzzleImages];
  assert.deepEqual(images, [1, 2, 3, 4, 5, 6, 9]);
  for (const image of images) {
    const ids = Puzzle.pieces(image);
    assert.equal(ids.length, 24, `image ${image} has 24 pieces`);
    for (let i = 0; i < 24; i++) {
      assert.equal(ids[i], ids[0] + i, `image ${image} piece ${i} is contiguous ascending`);
    }
    const board = Puzzle.scramble();
    assert.equal(Puzzle.isSolved(board), false);
    assert.equal(board.filter(v => v === Puzzle.BLANK).length, 1);
  }
});

test("opening and clicking a second puzzle box (Hard + Master both in inventory) slides and solves the opened box", () => {
  const f = fixture();
  const hardStep = Runtime.data(HARD).steps.find(s => s.puzzle);
  const masterStep = Runtime.data(MASTER).steps.find(s => s.puzzle);
  assert.ok(hardStep && masterStep);

  // Slot 0 & 1: Master clue + Master puzzle box (earlier in inventory!)
  const masterState = { version: 1, token: "master-tok", revision: 0, completed: 1, length: 6, row: masterStep.row, image: 4 };
  f.items[0] = new core.Item(masterStep.itemId, 1).setMetaValue(Runtime.metaKey(MASTER), masterState);
  f.items[1] = new core.Item(masterStep.puzzle.itemIds[0], 1).setMetaValue(Runtime.metaKey(MASTER), masterState);

  // Slot 2 & 3: Hard clue + Hard Troll puzzle box (image 3, later in inventory!)
  const hardState = { version: 1, token: "hard-troll-tok", revision: 0, completed: 1, length: 5, row: hardStep.row, image: 3 };
  f.items[2] = new core.Item(hardStep.itemId, 1).setMetaValue(Runtime.metaKey(HARD), hardState);
  f.items[3] = new core.Item(hardStep.puzzle.itemIds[0], 1).setMetaValue(Runtime.metaKey(HARD), hardState);

  // Open the Hard Troll puzzle box in slot 3
  f.actions.get("Puzzle box (hard)").Open({ player: f.player, slot: 3, item: f.items[3], itemId: f.items[3].getId() });
  const session = Puzzle.boards().get(f.player);
  assert.equal(session.token, "hard-troll-tok");

  // Put the Troll board 1 move away from solved: blank at 23, piece 23 at 24
  session.board.splice(0, 25, ...Array.from({ length: 23 }, (_, i) => i), Puzzle.BLANK, 23);

  const sendsBefore = f.sent.filter(([name]) => name === "sendInventory").length;
  f.pressSlide(24);
  const sendsAfter = f.sent.filter(([name]) => name === "sendInventory").length;

  assert.equal(sendsAfter, sendsBefore + 1, "clicking the second box resends trail_puzzleinv");
  assert.equal(Puzzle.isSolved(session.board), true, "second box board is solved");
  assert.equal(f.items[3].getMetaValue(Runtime.metaKey(HARD)).solved, true, "Troll puzzle box marked solved");
  assert.equal(f.items[1].getMetaValue(Runtime.metaKey(MASTER)).solved, undefined, "first box left untouched");
});

test("opening and clicking a second light box routes switch presses to the opened box", () => {
  const f = fixture();
  const masterStep = Runtime.data(MASTER).steps.find(s => s.light);
  assert.ok(masterStep);

  const stateA = { version: 1, token: "light-a", revision: 0, completed: 1, length: 6, row: masterStep.row, masks: [1,2,4,8,16,32,64,128], unlit: 3 };
  const stateB = { version: 1, token: "light-b", revision: 0, completed: 1, length: 6, row: masterStep.row, masks: [1,2,4,8,16,32,64,128], unlit: 1 };
  f.items[0] = new core.Item(masterStep.itemId, 1).setMetaValue(Runtime.metaKey(MASTER), stateA);
  f.items[1] = new core.Item(masterStep.light.itemId, 1).setMetaValue(Runtime.metaKey(MASTER), stateA);
  f.items[2] = new core.Item(masterStep.itemId, 1).setMetaValue(Runtime.metaKey(MASTER), stateB);
  f.items[3] = new core.Item(masterStep.light.itemId, 1).setMetaValue(Runtime.metaKey(MASTER), stateB);

  f.actions.get("Light box").Open({ player: f.player, slot: 3, item: f.items[3], itemId: f.items[3].getId() });
  f.pressLight(0); // toggles bit 0 -> clears unlit=1 on box B
  assert.equal(f.items[3].getMetaValue(Runtime.metaKey(MASTER)).solved, true, "opened light box B solved");
  assert.equal(f.items[1].getMetaValue(Runtime.metaKey(MASTER)).unlit, 3, "other light box A untouched");
});
