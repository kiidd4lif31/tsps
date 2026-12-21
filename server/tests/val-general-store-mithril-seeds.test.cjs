// Run after the TS build: node --test tests/val-general-store-mithril-seeds.test.cjs
// Val: Edgeville General Store (1102) sells Mithril seeds (299) at 300 gp, unlimited stock.
// Behind "Val:generalStoreMithrilSeeds" (off under node --test unless turned on).
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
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

const Plugin = require("../plugins/npcs/ValGeneralStoreMithrilSeeds.plugin");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const SHOP = 1102;
const SEEDS = 299;
const PRICE = 300;
const UNLIMITED = 2000000000;
const SWITCH = "Val:generalStoreMithrilSeeds";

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

function withConfig(values, fn) {
  overrides = values;
  try { return fn(); } finally { overrides = {}; }
}

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername("gsm" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

const shop = () => ShopManager.shopsById.get(SHOP);

test("shop 1102 is the Edgeville General Store and the data files are unchanged", () => {
  const def = read("shops.json").find((s) => s.id === SHOP);
  assert.equal(def.name, "Edgeville General Store");
  assert.equal(def.originalStock.some((e) => e.id === SEEDS), false);
  assert.equal(read("custom-shops.json").some((s) => s.originalStock?.some((e) => e.id === SEEDS)), false);
  assert.equal(read("world.json").pluginConfig?.[SWITCH], undefined, "unset in world.json");
});

test("the switch is off under node --test, on for the live server, and follows explicit config", () => {
  assert.equal(Plugin._test.isEnabled(), false);
  const ctx = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(Plugin._test.isEnabled(), true); } finally { process.env.NODE_TEST_CONTEXT = ctx; }
  withConfig({ [SWITCH]: true }, () => assert.equal(Plugin._test.isEnabled(), true));
  withConfig({ [SWITCH]: false }, () => {
    delete process.env.NODE_TEST_CONTEXT;
    try { assert.equal(Plugin._test.isEnabled(), false); } finally { process.env.NODE_TEST_CONTEXT = ctx; }
  });
});

test("with the switch off, the Edgeville General Store does not stock Mithril seeds", () => {
  Plugin._test.addStock();
  assert.equal(shop().originalAmounts.has(SEEDS), false);
});

test("with the switch on, Mithril seeds are stocked unlimited at 300 gp and can be bought", () => {
  withConfig({ [SWITCH]: true }, () => {
    Plugin._test.onShopOpened({ shopId: SHOP });
    const s = shop();
    assert.equal(s.originalAmounts.get(SEEDS), UNLIMITED);
    assert.equal(s.stock.get(SEEDS), UNLIMITED);
    assert.equal(s.itemPrices.get(SEEDS), PRICE);
    assert.ok(s.order.includes(SEEDS));
    assert.equal(Plugin._test.addStock(), false, "adding twice does not duplicate the stock");
    assert.equal(s.order.filter((id) => id === SEEDS).length, 1);

    const p = player(10_000);
    assert.equal(ShopManager.open(p, SHOP, true), true);
    const slot = s.order.indexOf(SEEDS) + 1;
    for (let i = 0; i < 3; i++) {
      ShopManager.handleWidgetAction(p, {
        groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot, itemId: SEEDS,
      });
    }
    assert.equal(p.getInventory().getAmount(SEEDS), 3, "bought 3 Mithril seeds");
    assert.equal(p.getInventory().getAmount(COINS), 10_000 - 3 * PRICE, "300 gp each");
    assert.ok(s.stock.get(SEEDS) >= UNLIMITED - 3, "stock stays effectively unlimited");
  });
});
