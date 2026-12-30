"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Plugin = require("../plugins/world/ValShopExpansionsAndBuyback.plugin");
const T = Plugin._test;

const COINS = 995;
const GENERAL = 1102;
let overrides = {};
const realGetPluginConfig = PluginManager.getPluginConfig.bind(PluginManager);

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PluginManager.getPluginConfig = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : realGetPluginConfig(key, fallback);
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername("shop2e_" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  if (coins > 0) p.getInventory().adds(COINS, coins);
  return p;
}

function sell(shopId, id) {
  const p = player();
  p.getInventory().add(new Item(id, 1), false);
  ShopManager.open(p, shopId, true);
  const slot = p.getInventory().getItems().findIndex((it) => it && it.getId() === id);
  const before = p.getInventory().getAmount(COINS);
  ShopManager.handleWidgetAction(p, { groupId: 301, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: id });
  ShopManager.close(p);
  return { paid: p.getInventory().getAmount(COINS) - before, messages: p.messages };
}

test("Dec 30 new shop items: Armadyl 20M, Fang 35M, Lightbearer 15M, Justiciar 15M, Keris variants 5M, Cooked marlin 3.5k", () => {
  overrides = { [T.SWITCH]: true };
  try {
    T.apply();
    const cases = [
      [42, 11826, "Armadyl helmet", 20_000_000],
      [42, 11828, "Armadyl chestplate", 20_000_000],
      [42, 11830, "Armadyl chainskirt", 20_000_000],
      [40, 26219, "Osmumten's fang", 35_000_000],
      [40, 25975, "Lightbearer", 15_000_000],
      [40, 22326, "Justiciar faceguard", 15_000_000],
      [40, 22327, "Justiciar chestguard", 15_000_000],
      [40, 22328, "Justiciar legguards", 15_000_000],
      [40, 25979, "Keris partisan", 5_000_000],
      [40, 25981, "Keris partisan of breaching", 5_000_000],
      [40, 27287, "Keris partisan of corruption", 5_000_000],
      [40, 27291, "Keris partisan of the sun", 5_000_000],
      [40, 30891, "Keris partisan of amascut", 5_000_000],
      [43, 32352, "Marlin", 3_500],
      [2, 32352, "Marlin", 3_500],
    ];
    for (const [shopId, id, expectedName, price] of cases) {
      assert.equal(ItemDefinition.forId(id)?.getName(), expectedName, `item ${id} name`);
      const s = ShopManager.shopsById.get(shopId);
      assert.ok(s.originalAmounts.has(id), `shop ${shopId} stocks ${expectedName} (${id})`);
      assert.equal(s.itemPrices.get(id), price, `shop ${shopId} price for ${expectedName}`);
      // Buyback equals listed price
      const sold = sell(GENERAL, id);
      assert.equal(sold.paid, price, `${expectedName} buys back at listed price ${price} (got ${sold.paid})`);
    }
  } finally {
    overrides = {};
  }
});
