// Run after the TS build: node --test tests/val-zulrah-scales-pricing.test.cjs
// Val (t1049s3315): the Edgeville Herblore Shop (50) sells Zulrah's scales (12934) unlimited at 2,501 coins, and
// every coin shop that buys them (general stores, Edgeville home shops) pays the flat 2,500 coins each from
// ValZulrahScalesBuyback, with ValHerbloreShop and ValShopExpansionsAndBuyback both on (live-server setup).
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");

const Herb = require("../plugins/world/ValHerbloreShop.plugin");
const Exp = require("../plugins/world/ValShopExpansionsAndBuyback.plugin");
const Scales = require("../plugins/npcs/ValZulrahScalesBuyback.plugin");

const SCALES = 12934;
const COINS = 995;
const UNLIMITED = 2000000000;
const GENERAL_STORES = [1102, 1005];
const HOME_SHOPS = [40, 41, 42, 43, 44, 45, 46];

const warnings = [];
const realWarn = console.warn;
console.warn = (...a) => { warnings.push(a.map(String).join(" ")); realWarn(...a); };
const realGetPluginConfig = PluginManager.getPluginConfig.bind(PluginManager);

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  // Live-server setup: both switches on (they default off under node --test when unset).
  PluginManager.getPluginConfig = (key, fallback) =>
    key === "Val:herbloreShop" || key === "Val:shopExpansionsAndBuyback" ? true : realGetPluginConfig(key, fallback);
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PluginManager.emitServerStartup({});
  Herb._test.registerShop();
  Exp._test.apply();
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`zscales${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().adds(COINS, coins);
  return p;
}
const shop = (id) => ShopManager.shopsById.get(id);

function sell(shopId, amount = 1) {
  const p = player();
  p.getInventory().add(new Item(SCALES, amount), false);
  ShopManager.open(p, shopId, true);
  const slot = p.getInventory().getItems().findIndex((i) => i && i.getId() === SCALES);
  const before = shop(shopId)?.stock.get(SCALES) ?? 0;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: amount > 1 ? "Sell 10" : "Sell 1", slot, itemId: SCALES,
  });
  return {
    paid: p.getInventory().getAmount(COINS),
    left: p.getInventory().getAmount(SCALES),
    stockBefore: before,
    stockAfter: shop(shopId)?.stock.get(SCALES) ?? 0,
    messages: [...p.messages],
  };
}

test("ValZulrahScalesBuyback still declares the flat 2,500 coins", () => {
  assert.equal(Scales._test.FLAT_PRICE, 2500);
});

test("Herblore Shop (50) stocks Zulrah's scales unlimited at 2,501 coins", () => {
  const s = shop(50);
  assert.ok(s, "shop 50 registered");
  assert.equal(String(s.definition.getCurrency()).toUpperCase(), "COINS");
  assert.equal(s.itemPrices.get(SCALES), 2501);
  assert.equal(s.originalAmounts.get(SCALES), UNLIMITED);
  const p = player(10_000);
  ShopManager.open(p, 50, true);
  const slot = s.order.indexOf(SCALES) + 1;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot, itemId: SCALES,
  });
  assert.equal(p.getInventory().getAmount(SCALES), 1, "bought one: " + p.messages.join(" / "));
  assert.equal(10_000 - p.getInventory().getAmount(COINS), 2501, "paid 2,501 coins");
});

test("no other coin shop stocks Zulrah's scales below 2,501", () => {
  for (const [id, s] of ShopManager.shopsById) {
    if (id === 50 || !s.originalAmounts?.has(SCALES)) continue;
    if (String(s.definition.getCurrency()).toUpperCase() !== "COINS") continue;
    const price = Number(s.itemPrices?.get(SCALES) ?? 0);
    assert.fail(`shop ${id} ${s.definition.getName()} stocks scales at ${price}`);
  }
});

test("general stores and Edgeville home shops pay the flat 2,500 per scale, and sold scales never enter stock", () => {
  for (const shopId of [...GENERAL_STORES, ...HOME_SHOPS]) {
    const one = sell(shopId);
    assert.equal(one.left, 0, `sold to shop ${shopId}: ${one.messages.join(" / ")}`);
    assert.equal(one.paid, 2500, `shop ${shopId} pays 2,500 (got ${one.paid})`);
    assert.equal(one.stockAfter, one.stockBefore, `shop ${shopId} stock unchanged`);
    const ten = sell(shopId, 10);
    assert.equal(ten.left, 0);
    assert.equal(ten.paid, 25_000, `shop ${shopId} pays 2,500 each for 10 (got ${ten.paid})`);
    assert.equal(ten.stockAfter, ten.stockBefore);
  }
});

test("no flip loop: buying a scale for 2,501 and selling it back pays 2,500", () => {
  const buy = shop(50).itemPrices.get(SCALES);
  for (const shopId of [...GENERAL_STORES, ...HOME_SHOPS]) assert.ok(sell(shopId).paid < buy, `shop ${shopId} pays less than ${buy}`);
});

test("the Herblore Shop itself buys nothing back", () => {
  const r = sell(50);
  assert.equal(r.left, 1);
  assert.equal(r.paid, 0);
});

test("plugin load shows no warnings for the touched plugins", () => {
  const bad = warnings.filter((w) => /ValHerbloreShop|ValShopExpansionsAndBuyback|ValZulrahScalesBuyback|configDeclaration/i.test(w));
  assert.deepEqual(bad, []);
});
