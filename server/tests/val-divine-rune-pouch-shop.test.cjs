// Run after a build: node --test tests/val-divine-rune-pouch-shop.test.cjs
// Val (MAR-115): the Edgeville Untradeables Shop (45) sells the Divine rune pouch (27281) for 5,000,000 coins,
// unlimited, and never buys it back. Switch "Val:divineRunePouchShop": off under node --test unless set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Val = require("../plugins/npcs/ValDivineRunePouchShop.plugin.js");
const Pouch = require("../plugins/items/runepouch/Common.RunePouch");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 45;
const DIVINE_RUNE_POUCH = 27281, PRICE = 5_000_000;
const RUNE_POUCH = 12791;

const realGetPluginConfig = PM.getPluginConfig;
let switchValue;
const setSwitch = (value) => { switchValue = value; };

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (key === Val._test.SWITCH) return switchValue === undefined ? fallback : switchValue;
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PM.emitServerStartup({});
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

function buyer(coins) {
  const p = new Player(null);
  p.setUsername("valpouch" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

test("the cache names 27281 Divine rune pouch", () => {
  assert.equal(ItemDefinition.forId(DIVINE_RUNE_POUCH).getName(), "Divine rune pouch");
});

test("switch: off under node --test when unset, and unset in world.json", () => {
  setSwitch(undefined);
  assert.equal(Val._test.isEnabled(), false);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[Val._test.SWITCH], undefined);
});

test("with the switch off, the Untradeables Shop (45) is unchanged", () => {
  setSwitch(undefined);
  Val._test.addStock();
  const s = ShopManager.shopsById.get(SHOP);
  assert.equal(s.definition.getName(), "Edgeville Untradeables Shop");
  assert.equal(s.stock.has(DIVINE_RUNE_POUCH), false, "no Divine rune pouch");
  assert.equal(s.originalAmounts.has(DIVINE_RUNE_POUCH), false);
  assert.equal(s.order.includes(DIVINE_RUNE_POUCH), false);
  const p = buyer(10_000_000);
  assert.equal(ShopManager.open(p, SHOP, true), true);
  assert.equal(ShopManager.getOpenShop(p).stock.some((entry) => entry.itemId === DIVINE_RUNE_POUCH), false, "not displayed");
});

test("with the switch on, shop 45 stocks the Divine rune pouch, unlimited, at 5,000,000 coins, and buying charges 5,000,000", () => {
  setSwitch(true);
  Val._test.addStock();
  const s = ShopManager.shopsById.get(SHOP);
  assert.equal(s.originalAmounts.get(DIVINE_RUNE_POUCH), UNLIMITED, "unlimited");
  assert.equal(s.stock.get(DIVINE_RUNE_POUCH), UNLIMITED, "stock");
  assert.equal(s.itemPrices.get(DIVINE_RUNE_POUCH), PRICE, "price");
  assert.equal(s.order.filter((x) => x === DIVINE_RUNE_POUCH).length, 1, "listed once");
  // Adding again doesn't duplicate it.
  Val._test.addStock();
  assert.equal(s.order.filter((x) => x === DIVINE_RUNE_POUCH).length, 1);

  const p = buyer(PRICE + 1);
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === DIVINE_RUNE_POUCH);
  assert.ok(slot >= 0, "on display");
  ShopManager.handleWidgetAction(p, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: DIVINE_RUNE_POUCH });
  assert.equal(p.getInventory().getAmount(DIVINE_RUNE_POUCH), 1, "bought the Divine rune pouch: " + p.messages.join(" | "));
  assert.equal(p.getInventory().getAmount(COINS), 1, "charged exactly 5,000,000");
  // Like shop 45's other non-armour stock (e.g. the Saturated heart), a purchase lowers the displayed count by one
  // and the shop restocks it back to its unlimited 2,000,000,000 original amount.
  assert.ok(s.stock.get(DIVINE_RUNE_POUCH) >= UNLIMITED - 1, "stock stays unlimited");
  assert.equal(s.originalAmounts.get(DIVINE_RUNE_POUCH), UNLIMITED, "original amount stays unlimited");

  const poor = buyer(PRICE - 1);
  assert.equal(ShopManager.open(poor, SHOP, true), true);
  ShopManager.handleWidgetAction(poor, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: DIVINE_RUNE_POUCH });
  assert.equal(poor.getInventory().getAmount(DIVINE_RUNE_POUCH), 0, "4,999,999 coins can't buy it");
  assert.equal(poor.getInventory().getAmount(COINS), PRICE - 1);
});

test("shop 45 does not buy the Divine rune pouch back", () => {
  setSwitch(true);
  Val._test.addStock();
  for (const id of [DIVINE_RUNE_POUCH, 27282, 27509]) {
    const p = buyer(0);
    p.getInventory().add(new Item(id, 1), false);
    assert.equal(ShopManager.open(p, SHOP, true), true);
    const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === id);
    ShopManager.handleWidgetAction(p, { groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: id });
    assert.equal(p.getInventory().getAmount(id), 1, id + " stays: " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 0, id + " pays nothing");
  }
});

test("the rune pouch system recognises the Divine rune pouch as a 4-slot pouch", () => {
  const divine = new Item(DIVINE_RUNE_POUCH, 1);
  assert.equal(Pouch.isPouch(divine), true, "is a pouch");
  assert.equal(Pouch.slotCount(null, divine), 4, "four slots");
  assert.equal(Pouch.slotCount(null, new Item(RUNE_POUCH, 1)), 3, "the plain rune pouch has three");
  assert.equal(Pouch.MAX_AMOUNT, 16000);
});
