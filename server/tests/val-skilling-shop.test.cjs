// Run after yarn build: node --test tests/val-skilling-shop.test.cjs
// The Edgeville skilling supplies shop (docs/home-hub.md): shop 44, opened by Trade on the home's
// Farmer Bea (3218) at (3099, 3506). Her farm copy keeps its own Trade.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PluginManager.getCoreApi();
});

const STOCK = {
  axes: [1349, 1353, 1355, 1357, 1359, 6739],
  pickaxes: [1267, 1269, 1273, 1271, 1275, 11920],
  fishing: [303, 305, 307, 309, 311, 301, 3157, 313, 314, 13431],
  farming: [5341, 5343, 952, 5329, 5331, 5325, 5350, 1925, 6032, 6034, 5376, 5418],
  basics: [590, 2347, 1755, 1733, 1734, 946, 8794, 1785],
  allotmentSeeds: [5318, 5319, 5324, 5322, 5320, 5323, 5321, 22879, 22873],
  herbSeeds: [5291, 5292, 5293, 5294, 5295, 5296, 5297, 5298, 5299, 5300, 5301, 5302, 5303, 5304],
  treeSeeds: [5312, 5313, 5314, 5315, 5316, 21486, 21488, 22869, 22871],
  fruitTreeSeeds: [5283, 5284, 5285, 5286, 5287, 5288, 5289, 5290, 22877],
  hopsSeeds: [5305, 5308, 5306, 5309, 5310, 5311, 5307],
  flowerSeeds: [5096, 5097, 5098, 5099, 5100, 22887, 5281],
  bushSeeds: [5101, 5102, 5103, 5104, 5105, 5106, 5280],
  grimyHerbs: [199, 201, 203, 205, 207, 3049, 209, 211, 213, 3051, 215, 2485, 217, 219],
  cleanHerbs: [249, 251, 253, 255, 257, 2998, 259, 261, 263, 3000, 265, 2481, 267, 269],
  // Val: Molten glass (1775), unlimited, at a flat 80 each instead of the guide price.
  glassblowing: [1775],
  // Val (MAR-125): Hunter supplies, grouped after the molten glass.
  hunter: [10006, 10008, 10031, 10025, 10010, 11259, 10012, 11260, 10150, 21126, 10092, 10029, 29305, 954, 34631,
    10142, 10143, 10144, 10145, 9994, 9996, 29166, 31712, 1511, 8792, 21512, 21652, 2162, 11334],
};
// No GE guide price: magic butterfly net 1,000, ferret 500.
const HUNTER_FIXED_PRICE = { 11259: 1000, 10092: 500 };

test("shop 44 stocks the skilling supplies, priced at the GE guide price", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === 44);
  assert.ok(shop, "shop 44");
  assert.equal(shop.currency, "COINS");
  assert.equal(shop.npcInteractions, undefined, "bound by the home plugin, not by NPC id");
  const ids = shop.originalStock.map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length, "no duplicates");
  for (const [group, wanted] of Object.entries(STOCK)) {
    for (const id of wanted) assert.ok(ids.includes(id), group + " is missing " + id);
  }
  assert.deepEqual(ids.slice().sort((a, b) => a - b), Object.values(STOCK).flat().sort((a, b) => a - b), "nothing extra");
  const guide = read("item-guide-prices.json").data;
  for (const row of shop.originalStock) {
    if (row.id === 1775) { assert.equal(row.price, 80, "molten glass at 80"); continue; }
    if (row.id in HUNTER_FIXED_PRICE) { assert.equal(row.price, HUNTER_FIXED_PRICE[row.id], "fixed Hunter price of " + row.id); continue; }
    assert.equal(row.price, Math.max(1, guide[String(row.id)]), "price of " + row.id);
    assert.ok(row.amount > 0);
  }
  for (const banned of [1351, 1265, 21483, 22994, 7409]) assert.ok(!ids.includes(banned), "not sold: " + banned);
});

test("Farmer Bea stands on her own tile in the shop row, and no other shop uses her id", () => {
  const spawn = read("npc-spawns-custom.json").find((entry) => entry.id === 3218);
  assert.deepEqual([spawn.x, spawn.y, spawn.level], [3099, 3506, 0]);
  for (const file of ["shops.json", "custom-shops.json"]) {
    for (const shop of read(file)) {
      for (const trader of shop.npcInteractions ?? []) assert.ok(!trader.npcIds.includes(3218), file + " shop " + shop.id);
    }
  }
  const others = [...read("npc-spawns-custom.json").filter((entry) => entry.id !== 3218).map((entry) => [entry.x, entry.y]),
    ...read("object-spawns.json").map((object) => [object.position.x, object.position.y])];
  // Shoulder to shoulder in the shop row (Val): her neighbours stand one tile away, nobody shares her tile.
  for (const [x, y] of others) assert.ok(x !== 3099 || y !== 3506, "alone on her tile, not " + x + "," + y);
});

test("Trade on the home's Farmer Bea opens shop 44; her farm copy keeps its Trade", () => {
  const Common = require("../plugins/world/homehub/Common.HomeHub");
  const Shop = require("../plugins/world/homehub/SkillingShop.HomeHub");
  let before_;
  const opened = [];
  const api = {
    core: { ...core, ShopManager: { open: (player, id) => { opened.push(id); return true; } } },
    getPluginConfig: (_key, fallback) => fallback,
    onBeforeNpcInteraction: (handler) => { before_ = handler; },
  };
  Common.init(api);
  Shop(api);
  const spawn = core.WorldDefinition.WORLD_SPAWN;
  const event = (x, y, clickType = 3, npcId = 3218) => ({
    player: {}, npcId, clickType, handled: false, npc: { getLocation: () => new core.Location(x, y, 0) },
  });
  const home = event(3099, 3506);
  before_(home);
  assert.equal(home.handled, true);
  assert.deepEqual(opened, [44]);
  const farm = event(3313, 3376);
  before_(farm);
  assert.equal(farm.handled, false, "the farm's Bea keeps Bea's Hunting Gear");
  const talk = event(3099, 3506, 1);
  before_(talk);
  assert.equal(talk.handled, false, "Talk-to is untouched");
  assert.deepEqual(opened, [44]);
  assert.ok(spawn);
});

// Val: every item in shop 44, bait (313) and feathers (314) included, has unlimited stock.
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");

const UNLIMITED = 2_000_000_000;
const BAIT = 313, FEATHER = 314, RUNE_AXE = 1359;

function buyer(coins = 2_000_000_000) {
  const p = new Player(null);
  p.setUsername(`skiller${Math.floor(Math.random() * 1e6)}`);
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  p.getInventory().add(new Item(995, coins), false);
  return p;
}

function buyX(p, itemId, amount) {
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display in shop 44");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId,
  });
  assert.equal(p.prompts.at(-1), "How many would you like to buy?");
  p.getEnteredAmountAction().execute(amount);
}

const stockOf = (itemId) => ShopManager.shopsById.get(44).stock.get(itemId) ?? 0;

test("every item in shop 44 is stocked unlimited (2,000,000,000), bait and feathers included", async () => {
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
  const shop = read("custom-shops.json").find((entry) => entry.id === 44);
  assert.equal(shop.originalStock.length, Object.values(STOCK).flat().length);
  for (const row of shop.originalStock) assert.equal(row.amount, UNLIMITED, "unlimited stock of " + row.id);
  for (const row of ShopDefinition.forId(44).getOriginalStock()) assert.equal(row.amount, UNLIMITED, "loaded unlimited stock of " + row.id);
  for (const row of shop.originalStock) assert.equal(stockOf(row.id), UNLIMITED, "runtime stock of " + row.id);
  assert.equal(stockOf(BAIT), UNLIMITED);
  assert.equal(stockOf(FEATHER), UNLIMITED);
});

test("bait and feathers can be bought 100,000+ in total and shop 44 never runs down", () => {
  // One Buy X is capped at 5,000 per action (ShopManager.MAX_ACTION_AMOUNT), so buy in batches.
  for (const [itemId, total] of [[BAIT, 100_000], [FEATHER, 250_000]]) {
    const p = buyer();
    assert.equal(ShopManager.open(p, 44, true), true, "shop 44 opens");
    for (let bought = 0; bought < total; bought += 5_000) {
      buyX(p, itemId, 5_000);
      assert.equal(stockOf(itemId), UNLIMITED, "stock of " + itemId + " stays unlimited");
    }
    assert.equal(p.getInventory().getAmount(itemId), total, "bought " + total + " of " + itemId);
  }
});

test("buying every item in shop 44 leaves every stock unlimited", () => {
  const rows = read("custom-shops.json").find((entry) => entry.id === 44).originalStock;
  for (const row of rows) {
    const p = buyer();
    ShopManager.open(p, 44, true);
    buyX(p, row.id, 5_000);
    const got = p.getInventory().getItems().filter((item) => item && (item.getId() === row.id || item.getId() === row.id + 1))
      .reduce((sum, item) => sum + item.getAmount(), 0);
    assert.ok(got > 0, "bought " + row.id);
    assert.equal(stockOf(row.id), UNLIMITED, "stock of " + row.id + " stays unlimited");
  }
  assert.equal(stockOf(RUNE_AXE), UNLIMITED);
});
