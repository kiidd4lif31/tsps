// Run after the TS build: node --test tests/val-zeal-scroll.test.cjs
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
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");

const EndgameArmourShop = require("../plugins/npcs/ValEndgameArmourShop.plugin");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const SHOP = 48;
const CRYSTAL_SHOP = 46;
const UNLIMITED = 2000000000;
const SWITCH = "Val:endgameShopWeapons";
const BUYBACK_SWITCH = "Val:endgameArmourBuyback";
const ZARYTE = 26374;
const SOULREAPER = 28338;
const BOW = 25865;
const BOW_C = 25867;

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
  p.setUsername(`shopw${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

const count = (p, id) => p.getInventory().getAmount(id);
const slotOf = (p, id) => p.getInventory().getItems().findIndex((item) => item && item.getId() === id);
const order = (shopId) => ShopManager.shopsById.get(shopId).order;

function buy(p, shopId, id) {
  const slot = order(shopId).indexOf(id) + 1;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot, itemId: id,
  });
}

function sell(p, id) {
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot: slotOf(p, id), itemId: id,
  });
}

function value(p, id) {
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Value", slot: slotOf(p, id), itemId: id,
  });
  return p.messages.at(-1);
}

const Zeal = require("../plugins/items/ValZealScroll.plugin");
const Inquisitor = require("../plugins/npcs/ValEndgameInquisitor.plugin");
const Horn = require("../plugins/minigames/tfa/Rewards.FracturedArchive");
const GE = require("../plugins/interface/GrandExchange.plugin")._test;
const { PrayerData, PrayerHandler } = require("../dist/game/content/PrayerHandler");
const { Skill } = require("../dist/game/model/Skill");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { ItemActionPacketListener } = require("../dist/net/packet/impl/ItemActionPacketListener");
const { ItemIds } = require("../dist/util/IdEnums");

const SCROLL = 50054;
const PRICE = 200_000_000;
const ATTR = "prayer:zeal-unlocked";
const on = {
  "Val:zealScroll": true,
  "Val:endgameInquisitor": true,
  [BUYBACK_SWITCH]: true,
  "Val:shopExpansionsAndBuyback": true,
};
const READ_MESSAGE = "You read the scroll and unlock the Zeal prayer! It replaces Piety in your prayer book.";

function reader(coins = 0) {
  const p = player(coins);
  p.varbits = [];
  const sender = new Proxy({}, { get: (_, key) => (...args) => {
    if (key === "sendVarbit") p.varbits.push(args);
    return sender;
  } });
  p.getPacketSender = () => sender;
  return p;
}

function readScroll(p, slot = slotOf(p, SCROLL)) {
  return ItemActionPacketListener.handleAction(p, Inventory.INTERFACE_ID, SCROLL, slot, 1, "Read");
}

function zealCheck(p) {
  const event = { player: p, prayer: PrayerData.ZEAL, disabled: false };
  Horn._test.zealRequirements(event);
  return event;
}

test("Zeal scroll is a tradeable custom item with the Dexterous prayer scroll look and no shared note", () => {
  const row = read("custom-items.json").find((item) => item.id === SCROLL);
  assert.equal(row.baseItemId, 21034);
  const client = CacheDefinitions.getItem(SCROLL);
  const base = CacheDefinitions.getItem(21034);
  assert.equal(client.name, "Zeal prayer scroll");
  assert.equal(client.examine, "A scroll that teaches the Zeal prayer.");
  assert.equal(client.model, base.model);
  assert.deepEqual(client.inventoryActions, ["Read", null, null, null, "Drop"]);
  assert.equal(client.isTradable, true);
  const def = ItemDefinition.forId(SCROLL);
  assert.equal(def.getName(), "Zeal prayer scroll");
  assert.equal(def.isNoted(), false);
  assert.equal(def.getNoteId(), -1);
  assert.equal(def.isTradeable(), true);
  assert.equal(def.isPlayerTradeable(), true);
  assert.equal(def.getHighAlchValue(), ItemDefinition.forId(21034).getHighAlchValue());
});

test("Zeal switch defaults off under tests and on live; explicit values win", () => {
  assert.equal(Zeal.SWITCH, "Val:zealScroll");
  const cfg = Zeal.config[Zeal.SWITCH];
  assert.equal(cfg.type, "boolean");
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
  assert.equal(Zeal.isEnabled(), false);
  withConfig({ [Zeal.SWITCH]: true }, () => assert.equal(Zeal.isEnabled(), true));
  withConfig({ [Zeal.SWITCH]: false }, () => assert.equal(Zeal.isEnabled(), false));
  const context = process.env.NODE_TEST_CONTEXT;
  const argv = process.argv;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((a) => a !== "--test");
    withConfig({ [Zeal.SWITCH]: undefined }, () => assert.equal(Zeal.isEnabled(), true));
    withConfig({ [Zeal.SWITCH]: false }, () => assert.equal(Zeal.isEnabled(), false));
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
});

test("disabled Zeal switch hides the scroll and leaves the other Endgame items and the player's scroll alone", () => {
  for (const values of [{}, { ...on, "Val:zealScroll": false }]) {
    ShopManager.initialize();
    withConfig({ ...values, "Val:endgameInquisitor": true }, () => {
      const p = reader();
      ShopManager.initialize();
      assert.equal(ShopManager.open(p, SHOP, true), true);
      const shop = ShopManager.shopsById.get(SHOP);
      assert.equal(shop.order.includes(SCROLL), false);
      assert.equal(shop.originalAmounts.has(SCROLL), false);
      assert.equal(shop.itemPrices.has(SCROLL), false);
      assert.equal(shop.originalAmounts.has(24417), true);
      assert.equal(Inquisitor.priceMap().has(SCROLL), false);

      p.getInventory().add(new Item(SCROLL, 1), false);
      readScroll(p);
      assert.equal(count(p, SCROLL), 1);
      assert.notEqual(p.getAttribute(ATTR), true);
    });
  }
  ShopManager.initialize();
});

test("shop 48 sells the Zeal scroll for 200M with the same stock, buyback and Grand Exchange prices", () => {
  withConfig(on, () => {
    const p = reader(PRICE + 7);
    assert.equal(ShopManager.open(p, SHOP, true), true);
    const shop = ShopManager.shopsById.get(SHOP);
    assert.equal(shop.definition.getCurrency(), "COINS");
    assert.equal(shop.order.filter((id) => id === SCROLL).length, 1);
    assert.equal(shop.itemPrices.get(SCROLL), PRICE);
    assert.equal(shop.originalAmounts.get(SCROLL), UNLIMITED);
    assert.equal(shop.stock.get(SCROLL), UNLIMITED);
    assert.equal(shop.itemRestockTicks.get(SCROLL), 100);

    buy(p, SHOP, SCROLL);
    assert.equal(count(p, SCROLL), 1, p.messages.join(" | "));
    assert.equal(count(p, COINS), 7);

    const poor = reader(PRICE - 1);
    ShopManager.open(poor, SHOP, true);
    buy(poor, SHOP, SCROLL);
    assert.equal(count(poor, SCROLL), 0);
    assert.equal(count(poor, COINS), PRICE - 1);

    const stockBeforeSale = shop.stock.get(SCROLL);
    ShopManager.open(p, SHOP, true);
    sell(p, SCROLL);
    assert.equal(count(p, SCROLL), 0, p.messages.join(" | "));
    assert.equal(count(p, COINS), PRICE + 7);
    assert.equal(shop.stock.get(SCROLL), stockBeforeSale);

    assert.equal(GE.buyPrice(SCROLL), PRICE);
    for (const selling of [true, false]) {
      for (const price of [1, PRICE - 1, PRICE, 1_000_000_000]) {
        assert.equal(GE.fillUnitPrice({ itemId: SCROLL, sell: selling, price, quantity: 1 }),
          !selling && price < PRICE ? price : PRICE, `GE selling=${selling} price=${price}`);
      }
    }
  });
});

test("reading the Zeal scroll consumes the clicked scroll and unlocks Zeal without level checks", () => {
  withConfig(on, () => {
    const p = reader();
    const skills = p.getSkillManager();
    for (const skill of [Skill.PRAYER, Skill.ATTACK, Skill.STRENGTH, Skill.DEFENCE]) skills.setMaxLevel(skill, 1);
    p.getInventory().setItem(0, new Item(SCROLL, 1));
    p.getInventory().setItem(1, new Item(SCROLL, 1));
    assert.equal(zealCheck(p).message, "You have not unlocked that prayer.");

    readScroll(p, 1);
    assert.equal(p.getInventory().getItems()[0].getId(), SCROLL);
    assert.notEqual(p.getInventory().getItems()[1].getId(), SCROLL);
    assert.equal(count(p, SCROLL), 1);
    assert.equal(p.getAttribute(ATTR), true);
    assert.deepEqual(p.varbits.filter(([id]) => id === 16578), [[16578, 1]]);
    assert.deepEqual(p.messages, [READ_MESSAGE]);
    assert.equal(PrayerHandler.bookPrayer(p, PrayerHandler.PIETY), PrayerHandler.ZEAL);

    // Activating Zeal still needs the normal combat levels.
    assert.match(zealCheck(p).message, /75 Attack, 75 Strength and 70 Defence/);
    for (const skill of [Skill.PRAYER, Skill.ATTACK, Skill.STRENGTH, Skill.DEFENCE]) skills.setMaxLevel(skill, 99);
    assert.equal(zealCheck(p).disabled, false);

    readScroll(p, 0);
    assert.equal(count(p, SCROLL), 1);
    assert.equal(p.messages.at(-1), "You already know the Zeal prayer.");
    assert.deepEqual(p.varbits.filter(([id]) => id === 16578), [[16578, 1]]);

    // The same persistent attribute is resent by the Horn of Bran's login handler.
    const login = PluginManager.loginHooks ?? [];
    const zealLogin = login.filter((hook) => hook.handler?.name === "syncZeal" || hook.handlerName === "syncZeal");
    assert.equal(zealLogin.length, 1, "one login handler for Zeal");
    p.varbits.length = 0;
    PluginManager.executeHook(zealLogin[0], { player: p, username: p.getUsername() }, "login", "player_login");
    assert.deepEqual(p.varbits, [[16578, 1]]);

    // A horn carried into Camelot afterwards is kept because Zeal is already known.
    p.getInventory().add(new Item(ItemIds.HORN_OF_BRAN, 1), false);
    Horn._test.enterCamelot(p);
    assert.equal(count(p, ItemIds.HORN_OF_BRAN), 1);
    assert.equal(p.messages.at(-1), "You already know the Zeal prayer.");
  });
});

test("Horn of Bran still unlocks Zeal, after which reading a scroll keeps the scroll", () => {
  for (const values of [on, {}]) {
    withConfig(values, () => {
      const p = reader();
      p.getInventory().add(new Item(ItemIds.HORN_OF_BRAN, 1), false);
      Horn._test.enterCamelot(p);
      assert.equal(count(p, ItemIds.HORN_OF_BRAN), 0);
      assert.equal(p.getAttribute(ATTR), true);
      assert.deepEqual(p.varbits.filter(([id]) => id === 16578), [[16578, 1]]);
      assert.deepEqual(p.messages, ["You present the Horn of Bran to King Arthur. You have unlocked the Zeal prayer."]);
      p.getInventory().add(new Item(SCROLL, 1), false);
      withConfig(on, () => readScroll(p));
      assert.equal(count(p, SCROLL), 1);
      assert.equal(p.messages.at(-1), "You already know the Zeal prayer.");
    });
  }
});

test("a stale click on a slot without the Zeal scroll does not unlock anything", () => {
  withConfig(on, () => {
    const p = reader();
    p.getInventory().setItem(0, new Item(21034, 1));
    p.getInventory().setItem(1, new Item(SCROLL, 1));
    Zeal.readScroll({ player: p, itemId: SCROLL, slot: 0 });
    assert.notEqual(p.getAttribute(ATTR), true);
    assert.equal(count(p, SCROLL), 1);
    assert.equal(count(p, 21034), 1);
  });
});
