// Run after a build: node --test tests/val-skilling-shop-saplings.test.cjs
// Val: the Edgeville Skilling Supplies Shop (44, Farmer Bea) sells tree saplings instead of tree seeds. Every tree
// seed in shop 44 is swapped in place for its sapling, unlimited, at the sapling's GE guide price. Non-tree seeds
// stay. Saplings come noted (Val:skillingShopsNoted) and are the ids the Farming plugin plants.
// Switch "Val:skillingShopSaplings": off under node --test unless set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
const { execFileSync } = require("node:child_process");
process.env.DISABLE_PLAYER_BOTS = "1";
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Val = require("../plugins/world/ValSkillingShopSaplings.plugin.js");
const FarmingData = require("../plugins/skills/farming/Data.Farming");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 44;
const SWITCH = "Val:skillingShopSaplings";
const NOTED_SWITCH = "Val:skillingShopsNoted";
// [seed, seed name, seed price, sapling, sapling name, sapling price, farming crop key]
const SWAPS = [
  [5312, "Acorn", 92, 5370, "Oak sapling", 352, "OAK"],
  [5313, "Willow seed", 45, 5371, "Willow sapling", 547, "WILLOW"],
  [5314, "Maple seed", 2388, 5372, "Maple sapling", 3218, "MAPLE"],
  [5315, "Yew seed", 10021, 5373, "Yew sapling", 11579, "YEW"],
  [5316, "Magic seed", 61068, 5374, "Magic sapling", 64422, "MAGIC"],
  [21486, "Teak seed", 73, 21477, "Teak sapling", 439, "TEAK"],
  [21488, "Mahogany seed", 116, 21480, "Mahogany sapling", 814, "MAHOGANY"],
  [22869, "Celastrus seed", 19958, 22856, "Celastrus sapling", 23057, "CELASTRUS"],
  [22871, "Redwood tree seed", 11128, 22859, "Redwood sapling", 14516, "REDWOOD"],
  [5283, "Apple tree seed", 16, 5496, "Apple sapling", 236, "APPLE"],
  [5284, "Banana tree seed", 37, 5497, "Banana sapling", 210, "BANANA"],
  [5285, "Orange tree seed", 29, 5498, "Orange sapling", 93, "ORANGE"],
  [5286, "Curry tree seed", 46, 5499, "Curry sapling", 292, "CURRY"],
  [5287, "Pineapple seed", 48, 5500, "Pineapple sapling", 222, "PINEAPPLE"],
  [5288, "Papaya tree seed", 984, 5501, "Papaya sapling", 1809, "PAPAYA"],
  [5289, "Palm tree seed", 12245, 5502, "Palm sapling", 14357, "PALM"],
  [5290, "Calquat tree seed", 289, 5503, "Calquat sapling", 971, "CALQUAT"],
  [22877, "Dragonfruit tree seed", 122435, 22866, "Dragonfruit sapling", 130155, "DRAGONFRUIT"],
];
const SEEDS = SWAPS.map((r) => r[0]);
const SAPLINGS = SWAPS.map((r) => r[3]);
// Non-tree seeds in shop 44 that must stay exactly as they are.
const NON_TREE_SEEDS = [
  5318, 5319, 5324, 5322, 5320, 5323, 5321, 22879, 22873, // allotment
  5291, 5292, 5293, 5294, 5295, 5296, 5297, 5298, 5299, 5300, 5301, 5302, 5303, 5304, // herb
  5305, 5308, 5306, 5309, 5310, 5311, 5307, // hops
  5096, 5097, 5098, 5099, 5100, 22887, 5281, // flower / belladonna
  5101, 5102, 5103, 5104, 5105, 5106, 5280, // bush / cactus
];

const realGetPluginConfig = PM.getPluginConfig;
const overrides = new Map();
PM.getPluginConfig = function (key, fallback) {
  if (overrides.has(key)) { const v = overrides.get(key); return v === undefined ? fallback : v; }
  return realGetPluginConfig.call(this, key, fallback);
};
const setSwitch = (v) => overrides.set(SWITCH, v);

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  FarmingData.initializeFarmingData();
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 8600;
function player(coins = 0) {
  const p = new Player(null);
  p.setIndex(index++);
  p.setUsername("vss" + index);
  p.setRegistered(true);
  const sender = new Proxy({}, { get: (_t, key) => key === "sendEnterAmountPrompt" ? () => sender : () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (m) => { p.messages.push(String(m)); };
  if (coins) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}
const display = (p) => ShopManager.getOpenShop(p).stock;
function openShop() {
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  return p;
}
function buy(p, itemId, option, buttonNum, amount) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum, option, slot: slot + 1, itemId,
  });
  if (amount !== undefined) p.getEnteredAmountAction().execute(amount);
}
const baseStock = () => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"))
  .find((s) => s.id === SHOP).originalStock;

// ---------------------------------------------------------------- switch

test("the switch is unset in world.json, off under node --test, on outside it, and an explicit value wins", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false, "unset in world.json");
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  assert.equal(Val._test.isEnabled(), false, "off under node --test");
  const plugin = path.resolve(__dirname, "..", "plugins", "world", "ValSkillingShopSaplings.plugin.js");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const script = "process.chdir(" + JSON.stringify(path.resolve(__dirname, "..")) + "); console.log(require(" + JSON.stringify(plugin) + ")._test.isEnabled())";
  assert.equal(execFileSync(process.execPath, ["-e", script], { env, encoding: "utf8" }).trim(), "true", "on for the live server when unset");
  try {
    setSwitch(true); assert.equal(Val._test.isEnabled(), true);
    setSwitch(false); assert.equal(Val._test.isEnabled(), false);
  } finally { overrides.delete(SWITCH); }
});

// ---------------------------------------------------------------- data

test("the swap table covers every tree seed in custom-shops.json shop 44 and matches item names, GE guide prices and Farming", () => {
  const stock = baseStock();
  const ids = stock.map((r) => r.id);
  // Every shop 44 item whose Farming crop is a tree type must be in the table.
  const treeTypes = new Set(["TREE", "FRUIT_TREE", "HARDWOOD_TREE", "CALQUAT", "SPIRIT_TREE", "CELASTRUS", "REDWOOD", "CRYSTAL_TREE"]);
  const treeSeedsInShop = [];
  for (const crop of FarmingData.CROPS.values()) {
    if (treeTypes.has(crop.type) && ids.includes(crop.seed)) treeSeedsInShop.push(crop.seed);
  }
  assert.deepEqual([...treeSeedsInShop].sort((a, b) => a - b), [...SEEDS].sort((a, b) => a - b), "every tree seed in shop 44 is swapped");
  assert.deepEqual(Val._test.SWAPS.map((r) => [r[0], r[1], r[2]]), SWAPS.map((r) => [r[0], r[3], r[5]]));
  const guide = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "item-guide-prices.json"), "utf8")).data;
  for (const [seed, seedName, seedPrice, sapling, saplingName, price, key] of SWAPS) {
    assert.equal(ItemDefinition.forId(seed).getName(), seedName);
    assert.equal(ItemDefinition.forId(sapling).getName(), saplingName);
    assert.equal(ItemDefinition.forId(sapling).isNoted(), false, saplingName + " is the unnoted item");
    assert.equal(stock.find((r) => r.id === seed).price, seedPrice, seedName + " old price");
    assert.equal(guide[String(sapling)], price, saplingName + " at its GE guide price");
    assert.ok(price >= seedPrice, saplingName + " not cheaper than the seed");
    const crop = FarmingData.SEEDS.get(sapling);
    assert.ok(crop, saplingName + " " + sapling + " is plantable in Farming");
    assert.equal(crop.key, key);
    assert.equal(crop.sapling, sapling);
    assert.equal(crop.seed, seed, saplingName + " grows from " + seedName);
  }
  for (const id of NON_TREE_SEEDS) {
    assert.ok(ids.includes(id), id + " in shop 44");
    const crop = FarmingData.SEEDS.get(id);
    assert.ok(!crop || !treeTypes.has(crop.type), id + " is not a tree seed");
  }
});

// ---------------------------------------------------------------- shop

test("switch off: shop 44 still sells the tree seeds and no saplings", () => {
  const shown = display(openShop());
  const map = new Map(shown.map((e) => [e.itemId, e]));
  for (const [seed, seedName, seedPrice, sapling] of SWAPS) {
    assert.equal(map.get(seed)?.price, seedPrice, seedName + " still sold");
    assert.equal(map.has(sapling), false, "no sapling " + sapling);
  }
});

test("switch on: every tree seed is replaced in place by its sapling, unlimited; non-tree seeds untouched", () => {
  const before = display(openShop()).map((e) => e.itemId);
  const beforePrices = new Map(display(openShop()).map((e) => [e.itemId, e.price]));
  setSwitch(true);
  try {
    const p = openShop();
    const shown = display(p);
    const ids = shown.map((e) => e.itemId);
    const map = new Map(shown.map((e) => [e.itemId, e]));
    for (const seed of SEEDS) assert.equal(ids.includes(seed), false, "tree seed " + seed + " gone");
    for (const [seed, , , sapling, saplingName, price] of SWAPS) {
      const e = map.get(sapling);
      assert.ok(e, saplingName + " on display");
      assert.equal(e.price, price, saplingName + " price");
      assert.ok(e.amount >= UNLIMITED, saplingName + " unlimited");
      assert.equal(ids.filter((x) => x === sapling).length, 1, saplingName + " once");
      assert.equal(ids.indexOf(sapling), before.indexOf(seed), saplingName + " in the seed's slot");
    }
    assert.equal(ids.length, before.length, "same number of slots");
    for (const id of NON_TREE_SEEDS) {
      assert.ok(map.has(id), "non-tree seed " + id + " still sold");
      assert.equal(map.get(id).price, beforePrices.get(id), "non-tree seed " + id + " price unchanged");
      assert.equal(ids.indexOf(id), before.indexOf(id), "non-tree seed " + id + " slot unchanged");
    }
    for (let i = 0; i < before.length; i++) {
      if (!SEEDS.includes(before[i])) assert.equal(ids[i], before[i], "slot " + i + " unchanged");
    }
    openShop();
    assert.deepEqual(display(openShop()).map((e) => e.itemId), ids, "reopening does not change the shop again");
    assert.equal(baseStock().some((r) => SAPLINGS.includes(r.id)), false, "custom-shops.json unchanged");
  } finally { overrides.delete(SWITCH); }
});

test("switch on: saplings are bought cleanly from shop 44, noted when Val:skillingShopsNoted is on, at the sapling price", () => {
  setSwitch(true);
  overrides.set(NOTED_SWITCH, true);
  try {
    for (const [, , , sapling, saplingName, price] of SWAPS) {
      const note = ItemDefinition.forId(sapling).getNoteId();
      assert.ok(note > 0 && ItemDefinition.forId(note).isNoted() && ItemDefinition.forId(note).unNote() === sapling, saplingName + " has a noted form");
      const b = player(price + 7);
      ShopManager.open(b, SHOP, true);
      buy(b, sapling, "Buy 1", 1);
      assert.equal(b.getInventory().getAmount(note), 1, "bought one " + saplingName + " noted: " + b.messages.join(" | "));
      assert.equal(b.getInventory().getAmount(sapling), 0);
      assert.equal(b.getInventory().getAmount(COINS), 7, "paid " + price + " for " + saplingName);
      const c = player(price * 25 + 5);
      ShopManager.open(c, SHOP, true);
      buy(c, sapling, "Buy X", 6, 25);
      assert.equal(c.getInventory().getAmount(note), 25, "bought 25 " + saplingName + " noted: " + c.messages.join(" | "));
      assert.equal(c.getInventory().getItems().filter((it) => it && it.getId() > 0).length, 2, "bulk buy takes one slot");
      assert.equal(c.getInventory().getAmount(COINS), 5);
      const poor = player(price - 1);
      ShopManager.open(poor, SHOP, true);
      buy(poor, sapling, "Buy 1", 1);
      assert.equal(poor.getInventory().getAmount(note) + poor.getInventory().getAmount(sapling), 0, "cannot afford " + saplingName);
    }
  } finally { overrides.delete(SWITCH); overrides.delete(NOTED_SWITCH); }
});

function sell(p, id, option = "Sell 1") {
  const slot = p.getInventory().getItems().findIndex((it) => it && it.getId() === id);
  assert.ok(slot >= 0, id + " in inventory");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option, slot, itemId: id,
  });
}

test("switch on: shop 44 buys saplings (and their notes) back for less than it charges, so there is no flip", () => {
  setSwitch(true);
  try {
    for (const [, , , sapling, saplingName, price] of SWAPS) {
      for (const id of [sapling, ItemDefinition.forId(sapling).getNoteId()]) {
        const p = player(0);
        p.getInventory().add(new Item(id, 1), false);
        ShopManager.open(p, SHOP, true);
        sell(p, id);
        const paid = p.getInventory().getAmount(COINS);
        assert.ok(paid < price, saplingName + " (" + id + ") sold back for " + paid + " < " + price + ": " + p.messages.join(" | "));
      }
    }
    // Tree seeds are no longer stocked, so shop 44 no longer buys them back.
    const q = player(0);
    q.getInventory().add(new Item(5316, 1), false);
    ShopManager.open(q, SHOP, true);
    sell(q, 5316);
    assert.equal(q.getInventory().getAmount(COINS), 0, "Magic seed not bought back: " + q.messages.join(" | "));
  } finally { overrides.delete(SWITCH); }
});
