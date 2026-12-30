// Run after building the server: node --test tests/shop-buy-x.test.cjs
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { PluginManager } = require("../dist/plugins/PluginManager");

const COINS = 995;
const BLOOD_MONEY = 13307;
const PLATINUM = 13204;
const AIR_RUNE = 556;
const MAX = 2147483647;
let nextShop = 900000;
let users = 0;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  require("../plugins/items/ItemDefinitionLoader.plugin").register({ log() {}, onPlayerLogin() {}, registerContentEndpoint() {} });
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
});

function player(items = []) {
  const p = new Player(null);
  p.setUsername("buyx" + ++users);
  p.prompts = [];
  p.messages = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { p.prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.sendMessage = (message) => { p.messages.push(message); };
  for (const [id, amount] of items) p.getInventory().add(new Item(id, amount), false);
  return p;
}

const WHIP = 4151;
function makeShop(currency = "COINS", { price = 2, stock = 2000000000, policy = {} } = {}) {
  const id = nextShop++;
  const rows = [[AIR_RUNE, price, stock], [WHIP, price, stock], [391, price, stock]]
    .map(([item, itemPrice, amount]) => ({ id: item, amount, restockTicks: null, price: itemPrice }));
  ShopManager.registerShop(new ShopDefinition(id, "Buy X test shop", currency, rows, 100, 100, 100, "test", policy));
  return id;
}

function open(p, id) {
  assert.equal(ShopManager.open(p, id, true), true, "open shop " + id);
  assert.ok(ShopManager.getOpenShop(p), "shop " + id + " is open");
}

function click(p, itemId, buttonNum = 9, option) {
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is displayed");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum, option, slot: slot + 1, itemId,
  });
}

function buyX(p, itemId, amount) {
  const beforePrompts = p.prompts.length;
  click(p, itemId, 9); // native IF_BUTTON9 carries no option text
  assert.equal(p.prompts.length, beforePrompts + 1, "Buy X asks for an amount");
  assert.equal(p.prompts.at(-1), "How many would you like to buy?");
  const action = p.getEnteredAmountAction();
  p.setEnteredAmountAction(null);
  action.execute(amount);
}

const held = (p, id) => p.getInventory().getAmount(id);

test("every registered shop prompts for Buy X through the native shop click", () => {
  const ids = [...ShopManager.shopsById.keys()];
  assert.ok(ids.length > 400);
  let checked = 0;
  for (const id of ids) {
    const p = player();
    if (!ShopManager.open(p, id, true)) continue;
    const shop = ShopManager.getOpenShop(p);
    if (!shop || shop.stock.length === 0) continue;
    const item = shop.stock[0];
    click(p, item.itemId, 9);
    assert.deepEqual(p.prompts, ["How many would you like to buy?"], "shop " + id + " " + shop.name);
    p.setEnteredAmountAction(null);
    ShopManager.close(p);
    checked++;
  }
  assert.ok(checked > 400, "checked " + checked + " shops");
});

test("Buy X buys more than 5,000 stackable and noted items", () => {
  const p = player([[COINS, 2000000000]]);
  open(p, 1);
  const price = ShopManager.getOpenShop(p).stock.find((e) => e.itemId === AIR_RUNE).price;
  buyX(p, AIR_RUNE, 100000);
  assert.equal(held(p, AIR_RUNE), 100000);
  assert.equal(held(p, COINS), 2000000000 - 100000 * price);

  const id = makeShop("COINS", { price: 3 });
  open(p, id);
  buyX(p, 391, 10000);
  const note = ItemDefinition.forId(391).getNoteId();
  assert.equal(held(p, note), 10000, "food bought in bulk is noted");
  assert.equal(held(p, COINS), 2000000000 - 100000 * price - 30000);
});

test("Buy X on a non-stackable item is limited to free inventory slots", () => {
  const id = makeShop("COINS", { price: 10 });
  const p = player([[COINS, 10000], [WHIP, 1], [WHIP, 1]]);
  open(p, id);
  const free = p.getInventory().getFreeSlots();
  buyX(p, WHIP, 100000);
  assert.equal(held(p, WHIP), 2 + free);
  assert.equal(p.getInventory().getFreeSlots(), 0);
  assert.equal(held(p, COINS), 10000 - free * 10);

  buyX(p, WHIP, 5);
  buyX(p, AIR_RUNE, 10000);
  assert.equal(held(p, COINS), 10000 - free * 10, "a full inventory is not charged");
  assert.equal(held(p, AIR_RUNE), 0);
});

test("Buy X buys only what the player can afford and what the shop stocks", () => {
  const id = makeShop("COINS", { price: 3 });
  const p = player([[COINS, 20000]]);
  open(p, id);
  buyX(p, AIR_RUNE, 100000);
  assert.equal(held(p, AIR_RUNE), 6666);
  assert.equal(held(p, COINS), 2);
  buyX(p, AIR_RUNE, 1);
  assert.equal(held(p, AIR_RUNE), 6666);
  assert.equal(held(p, COINS), 2);
  assert.ok(p.messages.some((m) => /don't have enough coins/.test(String(m))), p.messages.join(" | "));

  const limited = makeShop("COINS", { price: 1, stock: 7000 });
  const q = player([[COINS, 100000]]);
  open(q, limited);
  const shop = ShopManager.shopsById.get(limited);
  shop.stock.set(AIR_RUNE, 7000);
  shop.originalAmounts.set(AIR_RUNE, 7000);
  buyX(q, AIR_RUNE, 10000);
  assert.equal(held(q, AIR_RUNE), 7000);
  assert.equal(held(q, COINS), 93000);
});

test("invalid, zero and negative Buy X amounts buy nothing", () => {
  const id = makeShop();
  const p = player([[COINS, 1000]]);
  open(p, id);
  for (const amount of [0, -1, -50000, NaN, Infinity, -Infinity, 1.5, "10", null, undefined, {}]) {
    buyX(p, AIR_RUNE, amount);
    assert.equal(held(p, AIR_RUNE), 0, String(amount));
    assert.equal(held(p, COINS), 1000, String(amount));
  }
});

test("Buy X never overflows an item stack or the payment", () => {
  const id = makeShop("COINS", { price: 1 });
  const p = player([[AIR_RUNE, MAX - 10000], [COINS, 100000]]);
  open(p, id);
  buyX(p, AIR_RUNE, Number.MAX_SAFE_INTEGER);
  assert.equal(held(p, AIR_RUNE), MAX);
  assert.equal(held(p, COINS), 90000);
  buyX(p, AIR_RUNE, 10000);
  assert.equal(held(p, AIR_RUNE), MAX);
  assert.equal(held(p, COINS), 90000);

  const expensive = makeShop("COINS", { price: 1000000000 });
  const q = player([[COINS, MAX]]);
  open(q, expensive);
  buyX(q, AIR_RUNE, MAX);
  assert.equal(held(q, AIR_RUNE), 2);
  assert.equal(held(q, COINS), MAX - 2000000000);

  const free = makeShop("COINS", { price: 1 });
  const r = player();
  const original = PluginManager.emitCustomEvent;
  PluginManager.emitCustomEvent = function (name, event) {
    const result = original.apply(this, arguments);
    if (name === "shop:buy-price" && event.player === r) event.price = 0;
    return result;
  };
  try {
    open(r, free);
    buyX(r, AIR_RUNE, MAX);
  } finally {
    PluginManager.emitCustomEvent = original;
  }
  assert.equal(held(r, AIR_RUNE), 2000000000, "free purchase is still limited by the shop's stock");
});

test("blood money, points and custom plugin currency shops support large Buy X purchases", () => {
  const blood = makeShop("BLOOD_MONEY", { price: 2 });
  const p = player([[BLOOD_MONEY, 50000], [COINS, 100]]);
  open(p, blood);
  buyX(p, AIR_RUNE, 10000);
  assert.equal(held(p, AIR_RUNE), 10000);
  assert.equal(held(p, BLOOD_MONEY), 30000);
  buyX(p, AIR_RUNE, 100000);
  assert.equal(held(p, AIR_RUNE), 25000);
  assert.equal(held(p, BLOOD_MONEY), 0);
  assert.equal(held(p, COINS), 100, "coins are not charged");

  const points = makeShop("POINTS", { price: 3 });
  const q = player();
  q.setAttribute("shop:points", 40000);
  open(q, points);
  buyX(q, AIR_RUNE, 10000);
  assert.equal(held(q, AIR_RUNE), 10000);
  assert.equal(q.getAttribute("shop:points"), 10000);
  buyX(q, AIR_RUNE, 10000);
  assert.equal(held(q, AIR_RUNE), 13333);
  assert.equal(q.getAttribute("shop:points"), 1);

  let tokens = 30000;
  ShopManager.registerCurrency("BUY_X_BOSS_TOKENS", {
    name: "boss tokens",
    amount: () => tokens,
    add: (_p, n) => { tokens += n; },
    remove: (_p, n) => { tokens -= n; },
  });
  const custom = makeShop("BUY_X_BOSS_TOKENS", { price: 2 });
  const r = player();
  open(r, custom);
  buyX(r, AIR_RUNE, 12000);
  assert.equal(held(r, AIR_RUNE), 12000);
  assert.equal(tokens, 6000);
  buyX(r, AIR_RUNE, 12000);
  assert.equal(held(r, AIR_RUNE), 15000);
  assert.equal(tokens, 0);
  buyX(r, AIR_RUNE, 1);
  assert.equal(held(r, AIR_RUNE), 15000);

  const platinum = player([[PLATINUM, 6000000]]);
  open(platinum, 47);
  const hats = ShopManager.getOpenShop(platinum).stock;
  buyX(platinum, hats[0].itemId, 10000);
  assert.equal(held(platinum, hats[0].itemId), 2, "platinum tokens pay for two partyhats");
  assert.equal(held(platinum, PLATINUM), 0);
});

test("large purchases in stock-priced shops charge the rising price", () => {
  const id = makeShop("COINS", { price: null, policy: { sellsAt: 1000, buysAt: 500, changePer: 1 } });
  const p = player([[COINS, 100000000]]);
  open(p, id);
  const shop = ShopManager.shopsById.get(id);
  const def = ItemDefinition.forId(AIR_RUNE);
  let expected = 0;
  const prices = [];
  for (let i = 0; i < 10000; i++) {
    const price = ShopManager.buyPrice(p, shop, def, i);
    prices.push(price);
    expected += price;
  }
  assert.ok(prices[9999] > prices[0], "price rises");
  buyX(p, AIR_RUNE, 10000);
  assert.equal(held(p, AIR_RUNE), 10000);
  assert.equal(held(p, COINS), 100000000 - expected);

  // Stop where the player can no longer pay, charging only for delivered units.
  shop.stock.set(AIR_RUNE, shop.originalAmounts.get(AIR_RUNE));
  const budget = prices.slice(0, 6000).reduce((a, b) => a + b, 0);
  const q = player([[COINS, budget]]);
  open(q, id);
  buyX(q, AIR_RUNE, 2000000000);
  assert.equal(held(q, AIR_RUNE), 6000);
  assert.equal(held(q, COINS), 0);
});

test("fixed shop options and Value keep working in every quantity mode", () => {
  const id = makeShop("COINS", { price: 1 });
  const p = player([[COINS, 1000]]);
  open(p, id);
  click(p, AIR_RUNE, 1);
  click(p, AIR_RUNE, 2);
  assert.equal(held(p, AIR_RUNE), 1);
  click(p, AIR_RUNE, 5);
  assert.equal(held(p, AIR_RUNE), 51);

  ShopManager.handleWidgetAction(p, { groupId: 300, childId: 8, buttonNum: 1 });
  p.messages.length = 0;
  click(p, AIR_RUNE, 6); // native op 6 is Value when left-click buys a selected quantity
  assert.deepEqual(p.prompts, []);
  assert.ok(p.messages.some((m) => /costs/.test(String(m))), p.messages.join(" | "));
  buyX(p, AIR_RUNE, 100);
  assert.equal(held(p, AIR_RUNE), 151);

  click(p, AIR_RUNE, 6, "Buy X");
  assert.equal(p.prompts.length, 2, "explicitly labelled Buy X still works");
});
