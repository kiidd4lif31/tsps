"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const Chest = require("../plugins/world/ValEdgevilleCrystalChest.plugin");
const T = Chest._test;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
});

function makePlayer(keys = 0) {
  const p = new Player(null);
  p.setUsername("cchest_" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  if (keys > 0) p.getInventory().adds(T.CRYSTAL_KEY, keys);
  return p;
}

test("ValEdgevilleCrystalChest config validates cleanly and switch defaults OFF under node --test, ON live", () => {
  for (const [k, decl] of Object.entries(Chest.config)) {
    assert.deepEqual(validateDeclaration(k, decl), [], k);
  }
  assert.equal(T.isEnabled(), false, "off under node --test");
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(T.isEnabled(), true, "on live when unset");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});

test("Crystal chest loot table items all exist in cache and do not undercut Boss Mystery Box megas", () => {
  const MEGA_IDS = new Set([20997, 22325, 27275, 26382, 26384, 26386, 12817]);
  for (const entry of T.LOOT_TABLE) {
    assert.ok(ItemDefinition.forId(entry.id)?.getName(), `item ${entry.id} exists`);
    assert.equal(MEGA_IDS.has(entry.id), false, `no mega rare ${entry.id}`);
  }
  assert.ok(Math.abs(T.TOTAL_WEIGHT - 100) < 0.01, "weights sum to 100");
});

test("Opening the Edgeville Crystal Chest consumes a key and awards coins + uncut dragonstone + bonus loot", () => {
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const noKey = makePlayer(0);
    assert.equal(T.openChest(noKey), false);
    assert.match(noKey.messages[0], /Crystal key/);

    const p = makePlayer(2);
    const loot = T.openChest(p, () => 0.01);
    assert.ok(loot && loot.coins >= 100_000 && loot.coins <= 350_000);
    assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 1, "consumed 1 key");
    assert.equal(p.getInventory().getAmount(995), loot.coins);
    assert.equal(p.getInventory().getAmount(1631), 1, "guaranteed uncut dragonstone");
    assert.equal(p.getAttribute("val:crystalChestOpened"), 1);

    // Boss kills >= 150 HP can drop a crystal key (bots excluded)
    const drops = [];
    T.onBossDropRoll({ player: p, npc: { getMaxHitpoints: () => 500 }, drops }, () => 0);
    assert.equal(drops.length, 1);
    assert.equal(drops[0].itemId, T.CRYSTAL_KEY);

    const lowDrops = [];
    T.onBossDropRoll({ player: p, npc: { getMaxHitpoints: () => 50 }, drops: lowDrops }, () => 0);
    assert.equal(lowDrops.length, 0, "non-bosses do not get boss key drop");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});

const { Item } = require("../dist/game/model/Item");
const { Location } = require("../dist/game/model/Location");
const { GameObject } = require("../dist/game/entity/impl/object/GameObject");
const MAX_STACK = 2_147_483_647;
const FILLER = 385;

function withChest(t, enabled = true) {
  const original = PluginManager.getPluginConfig;
  const state = { enabled };
  t.mock.method(PluginManager, "getPluginConfig", function (key, fallback) {
    if (key === T.SWITCH) return state.enabled;
    return original.call(this, key, fallback);
  });
  t.mock.method(Math, "random", () => 0.01);
  return state;
}

function chestObject(id = T.CHEST_ID) {
  return new GameObject(id, new Location(T.CHEST_POS.x, T.CHEST_POS.y, T.CHEST_POS.z), T.CHEST_POS.type, T.CHEST_POS.face, null);
}

function clickChest(player, clickType, id = T.CHEST_ID) {
  const object = chestObject(id);
  const definition = object.getDefinition();
  const event = {
    player, object, definition, objectId: id, clickType,
    option: definition.getInteractions()?.[clickType - 1]?.toLowerCase(),
    location: { x: T.CHEST_POS.x, y: T.CHEST_POS.y, z: T.CHEST_POS.z },
    handled: false,
  };
  PluginManager.emitObjectInteraction(event);
  return event;
}

function useOnChest(player, itemId = T.CRYSTAL_KEY, id = T.CHEST_ID) {
  const object = chestObject(id);
  const items = player.getInventory().getItems();
  const itemSlot = items.findIndex((item) => item && item.getId() === itemId);
  const event = {
    player, object, definition: object.getDefinition(), objectId: id,
    item: items[itemSlot], itemId, itemSlot, interfaceType: 0,
    location: { x: T.CHEST_POS.x, y: T.CHEST_POS.y, z: T.CHEST_POS.z },
    handled: false,
  };
  PluginManager.emitItemOnObject(event);
  return event;
}

const contents = (container) => container.getItems().map((item) => [item.getId(), item.getAmount()]);

function fillInventory(player, extra = []) {
  const inv = player.getInventory();
  for (const [id, amount] of extra) inv.adds(id, amount);
  for (let i = 0; i < inv.getItems().length; i++) {
    if (inv.getItems()[i].getId() === -1) inv.setItem(i, new Item(FILLER, 1));
  }
  assert.equal(inv.getFreeSlots(), 0);
}

function assertRefused(player, before, pattern) {
  assert.deepEqual(contents(player.getInventory()), before, "inventory and keys are unchanged");
  assert.ok(player.getBank(0).isEmpty(), "nothing is silently banked");
  assert.equal(Number(player.getAttribute("val:crystalChestOpened") ?? 0), 0);
  assert.ok(player.messages.some((m) => pattern.test(m)), player.messages.join("\n"));
}

test("PluginManager dispatches Open, Check-loot and Crystal key use on the Edgeville chest", (t) => {
  withChest(t);
  assert.deepEqual(chestObject().getDefinition().getInteractions().slice(0, 2), ["Open", "Check-loot"]);

  const p = makePlayer(2);
  const checked = clickChest(p, 2);
  assert.equal(checked.handled, true);
  assert.equal(checked.option, "check-loot");
  assert.match(p.messages[0], /Opened: 0\. Guaranteed: Uncut dragonstone/);
  assert.match(p.messages[1], /Possible bonus loot/);
  assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 2, "checking loot keeps the keys");

  const opened = clickChest(p, 1);
  assert.equal(opened.handled, true);
  assert.equal(opened.option, "open");
  assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 1);
  assert.equal(p.getInventory().getAmount(995), 102_500);
  assert.equal(p.getInventory().getAmount(1631), 1);
  assert.equal(p.getInventory().getAmount(386), 15);

  const used = useOnChest(p);
  assert.equal(used.handled, true);
  assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 0);
  assert.equal(p.getInventory().getAmount(995), 205_000);
  assert.equal(p.getInventory().getAmount(1631), 2);
  assert.equal(p.getInventory().getAmount(386), 30);
  assert.equal(p.getAttribute("val:crystalChestOpened"), 2);

  const noKey = makePlayer(0);
  clickChest(noKey, 1);
  assert.match(noKey.messages[0], /You need a Crystal key/);
  assert.equal(noKey.getInventory().getAmount(995), 0);
});

test("Edgeville chest dispatch respects its switch and ignores unrelated items and chests", (t) => {
  const state = withChest(t, false);
  const p = makePlayer(1);
  const before = contents(p.getInventory());
  clickChest(p, 1);
  clickChest(p, 2);
  useOnChest(p);
  assert.deepEqual(contents(p.getInventory()), before);
  assert.deepEqual(p.messages.filter((m) => /Crystal Chest/.test(m)), []);

  state.enabled = true;
  p.getInventory().adds(FILLER, 1);
  const wrongItem = useOnChest(p, FILLER);
  assert.equal(wrongItem.handled, false);

  // An object with no chest handler must not open the Edgeville chest.
  const other = useOnChest(p, T.CRYSTAL_KEY, 65013);
  assert.equal(other.handled, false);
  assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 1);
  assert.equal(p.getInventory().getAmount(995), 0);
});

test("Full inventory refuses to open the chest and keeps the key", (t) => {
  withChest(t);
  for (const action of [(p) => clickChest(p, 1), (p) => useOnChest(p)]) {
    const p = makePlayer(1);
    fillInventory(p);
    const before = contents(p.getInventory());

    // One free slot after using the key still isn't enough for three separate rewards.
    for (const freeslot of [false, true]) {
      if (freeslot) p.getInventory().setItem(27, new Item(-1, 0));
      const snapshot = contents(p.getInventory());
      p.messages.length = 0;
      action(p);
      assertRefused(p, snapshot, /You need more inventory space to open the chest\./);
    }
    assert.equal(before[0][0], T.CRYSTAL_KEY);

    // Two free slots plus the slot freed by the last key fit all three rewards.
    p.getInventory().setItem(26, new Item(-1, 0));
    action(p);
    assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 0);
    assert.equal(p.getInventory().getAmount(995), 102_500);
    assert.equal(p.getInventory().getAmount(1631), 1);
    assert.equal(p.getInventory().getAmount(386), 15);
    assert.equal(p.getInventory().getFreeSlots(), 0);
    assert.ok(p.getBank(0).isEmpty());
  }
});

test("A full inventory can open the chest when the freed key slot is enough for the remaining loot", (t) => {
  withChest(t);
  const p = makePlayer(1);
  fillInventory(p, [[995, 1000], [386, 5]]);
  useOnChest(p);
  assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 0);
  assert.equal(p.getInventory().getAmount(995), 103_500);
  assert.equal(p.getInventory().getAmount(386), 20);
  assert.equal(p.getInventory().getAmount(1631), 1);
  assert.equal(p.getInventory().getFreeSlots(), 0);
  assert.ok(p.getBank(0).isEmpty());
});

test("Coin and other stack limits refuse the chest without losing items or the key", (t) => {
  withChest(t);
  for (const [id, amount] of [[995, MAX_STACK], [995, MAX_STACK - 102_499], [386, MAX_STACK]]) {
    for (const action of [(p) => clickChest(p, 1), (p) => useOnChest(p)]) {
      const p = makePlayer(1);
      p.getInventory().adds(id, amount);
      const before = contents(p.getInventory());
      action(p);
      assertRefused(p, before, /You can't hold any more .*Bank some before opening the chest\. You kept your Crystal key\./);
    }
  }

  const exact = makePlayer(1);
  exact.getInventory().adds(995, MAX_STACK - 102_500);
  exact.getInventory().adds(386, MAX_STACK - 15);
  clickChest(exact, 1);
  assert.equal(exact.getInventory().getAmount(T.CRYSTAL_KEY), 0);
  assert.equal(exact.getInventory().getAmount(995), MAX_STACK);
  assert.equal(exact.getInventory().getAmount(386), MAX_STACK);
  assert.equal(exact.getInventory().getAmount(1631), 1);
  assert.equal(exact.getAttribute("val:crystalChestOpened"), 1);
});
