// Run after the TS build: node --test tests/val-skilling-shops-noted.test.cjs
// Val: purchases from the Edgeville skilling supply shops (43 Fishmonger, 44 Farmer Bea) come noted.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");

const COINS = 995;
const FOOD_SHOP = 43, SKILLING = 44, MELEE = 40, RANGED = 42;
const RUNE_AXE = 1359, RUNE_AXE_NOTE = 1360;
const SUPERCOMPOST = 6034, SUPERCOMPOST_NOTE = 6035; // was grimy ranarr (207) until the Herblore herbs left shop 44 (Val)
const MOLTEN_GLASS = 1775, MOLTEN_GLASS_NOTE = 1776;
const RANARR_SEED = 5295, FEATHER = 314;
const LOBSTER = 379, LOBSTER_NOTE = 380;
const ROCK_HAMMER = 4162, ROCK_HAMMER_NOTE = 4163;
const RUNE_PLATEBODY = 1127;
const SWITCH = "Val:skillingShopsNoted";

let overrides = {};
const realGetPluginConfig = PluginManager.getPluginConfig.bind(PluginManager);

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
  PluginManager.getPluginConfig = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : realGetPluginConfig(key, fallback);
});

function live(on, fn) {
  overrides = on ? { [SWITCH]: true } : {};
  try { return fn(); } finally { overrides = {}; }
}

function player(coins = 100_000_000) {
  const p = new Player(null);
  p.setUsername(`noted${Math.floor(Math.random() * 1e6)}`);
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

const count = (p, id) => p.getInventory().getAmount(id);
const stockOf = (shopId, itemId) => ShopManager.shopsById.get(shopId).stock.get(itemId) ?? 0;

function buy(p, shopId, itemId, option) {
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, `${itemId} is on display in shop ${shopId}`);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option, slot: slot + 1, itemId,
  });
}

function buyX(p, shopId, itemId, amount) {
  buy(p, shopId, itemId, "Buy X");
  assert.deepEqual(p.prompts, ["How many would you like to buy?"]);
  p.prompts.length = 0;
  p.getEnteredAmountAction().execute(amount);
}

/** Fill every free inventory slot except `free` with unstackable rune axes. */
function fillLeaving(p, free) {
  const inv = p.getInventory();
  while (inv.getFreeSlots() > free) inv.add(new Item(RUNE_AXE, 1), false);
  assert.equal(inv.getFreeSlots(), free);
}

test("the switch is off under node --test and skilling shop buys stay unnoted", () => {
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  const plugin = require("../plugins/npcs/ValSkillingShopsNoted.plugin.js");
  assert.equal(plugin._test.isEnabled(), false);
  const p = player();
  ShopManager.open(p, SKILLING);
  buy(p, SKILLING, RUNE_AXE, "Buy 1");
  buy(p, SKILLING, RUNE_AXE, "Buy 5");
  assert.equal(count(p, RUNE_AXE), 6);
  assert.equal(count(p, RUNE_AXE_NOTE), 0);
});

for (const [shopId, itemId, noteId, label] of [
  [SKILLING, RUNE_AXE, RUNE_AXE_NOTE, "rune axe"],
  [SKILLING, SUPERCOMPOST, SUPERCOMPOST_NOTE, "supercompost"],
  [SKILLING, MOLTEN_GLASS, MOLTEN_GLASS_NOTE, "molten glass"],
  [FOOD_SHOP, LOBSTER, LOBSTER_NOTE, "lobster"],
]) {
  test(`shop ${shopId}: ${label} is delivered noted, single and bulk, with correct coins`, () => live(true, () => {
    const p = player();
    ShopManager.open(p, shopId);
    const before = count(p, COINS);
    const stock = stockOf(shopId, itemId);
    buy(p, shopId, itemId, "Buy 1");
    assert.equal(count(p, noteId), 1, "single buy noted");
    assert.equal(count(p, itemId), 0);
    const unit = before - count(p, COINS);
    assert.ok(unit > 0, "paid coins");

    let c = count(p, COINS);
    buy(p, shopId, itemId, "Buy 10");
    assert.equal(count(p, noteId), 11);
    const ten = c - count(p, COINS);

    c = count(p, COINS);
    buy(p, shopId, itemId, "Buy 50");
    assert.equal(count(p, noteId), 61);
    assert.ok(c - count(p, COINS) >= ten, "bulk costs at least as much as 10");

    buyX(p, shopId, itemId, 100);
    assert.equal(count(p, noteId), 161);
    assert.equal(count(p, itemId), 0);
    assert.ok(stockOf(shopId, itemId) <= stock - 161 || stockOf(shopId, itemId) >= 1_000_000_000, "stock deducted (or unlimited)");
  }));
}

test("bulk buy with only 1 free slot gets the full 100 noted", () => live(true, () => {
  const p = player();
  ShopManager.open(p, SKILLING);
  fillLeaving(p, 1);
  const coins = count(p, COINS);
  buyX(p, SKILLING, SUPERCOMPOST, 100);
  assert.equal(count(p, SUPERCOMPOST_NOTE), 100);
  assert.equal(count(p, SUPERCOMPOST), 0);
  assert.equal(p.getInventory().getFreeSlots(), 0);
  assert.ok(count(p, COINS) < coins);
}));

test("bulk buy with 0 free slots works when the note is already held", () => live(true, () => {
  const p = player();
  p.getInventory().add(new Item(RUNE_AXE_NOTE, 3), false);
  ShopManager.open(p, SKILLING);
  fillLeaving(p, 0);
  buy(p, SKILLING, RUNE_AXE, "Buy 50");
  assert.equal(count(p, RUNE_AXE_NOTE), 53);
}));

test("shop 43: rock hammer (stock 10) is noted on a single buy and on buying its whole stock", () => live(true, () => {
  const p = player();
  ShopManager.open(p, FOOD_SHOP);
  buy(p, FOOD_SHOP, ROCK_HAMMER, "Buy 1");
  assert.equal(count(p, ROCK_HAMMER_NOTE), 1);
  buy(p, FOOD_SHOP, ROCK_HAMMER, "Buy 10");
  assert.ok(count(p, ROCK_HAMMER_NOTE) > 1, "bulk noted");
  assert.equal(count(p, ROCK_HAMMER), 0);
}));

test("stackable skilling items are delivered as they are", () => live(true, () => {
  const p = player();
  ShopManager.open(p, SKILLING);
  buy(p, SKILLING, RANARR_SEED, "Buy 50");
  buy(p, SKILLING, FEATHER, "Buy 50");
  assert.equal(count(p, RANARR_SEED), 50);
  assert.equal(count(p, FEATHER), 50);
}));

test("other shops are unchanged: melee armour stays unnoted", () => live(true, () => {
  const p = player();
  ShopManager.open(p, MELEE);
  buy(p, MELEE, RUNE_PLATEBODY, "Buy 5");
  assert.equal(count(p, RUNE_PLATEBODY), 5);
  assert.equal(count(p, RUNE_PLATEBODY + 1), 0);
  ShopManager.open(p, RANGED);
}));

test("an explicit false in the config turns it off even on the live server", () => {
  const plugin = require("../plugins/npcs/ValSkillingShopsNoted.plugin.js");
  overrides = { [SWITCH]: false };
  try { assert.equal(plugin._test.isEnabled(), false); } finally { overrides = {}; }
});
