// Run after the TS build: node --test tests/val-endgame-inquisitor.test.cjs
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

const Inquisitor = require("../plugins/npcs/ValEndgameInquisitor.plugin");
const Grinder = require("../plugins/npcs/ValDuplicateUniqueGrinder.plugin");
const GE = require("../plugins/interface/GrandExchange.plugin")._test;
const Switch = "Val:endgameInquisitor";
const live = { [Switch]: true, [BUYBACK_SWITCH]: true, "Val:shopExpansionsAndBuyback": true };
const expected = [
  [24419, "Inquisitor's great helm", 135_000_000],
  [24420, "Inquisitor's hauberk", 135_000_000],
  [24421, "Inquisitor's plateskirt", 135_000_000],
  [24417, "Inquisitor's mace", 200_000_000],
  [24511, "Harmonised orb", 150_000_000],
  [24514, "Volatile orb", 125_000_000],
  [24517, "Eldritch orb", 100_000_000],
  [24422, "Nightmare staff", 30_000_000],
  [22481, "Sanguinesti staff (uncharged)", 20_000_000],
];

test("item definitions match the Inquisitor, Nightmare and uncharged Sanguinesti items", () => {
  for (const [id, name] of expected) {
    const d = ItemDefinition.forId(id);
    assert.equal(d.getName(), name);
    assert.equal(d.isNoted(), false);
    assert.equal(CacheDefinitions.getItem(id).isTradable, true, name);
  }
  assert.equal(ItemDefinition.forId(22323).getName(), "Sanguinesti staff");
  assert.equal(ItemDefinition.forId(24488).getName(), "Inquisitor's armour set");
  assert.deepEqual([...Inquisitor.ITEMS, ...Inquisitor.ADDITIONAL_ITEMS].map((i) => [i.id, i.name, i.price]), expected);
});

test("switch defaults off under tests and on live; explicit values win", () => {
  assert.equal(Inquisitor.SWITCH, Switch);
  const cfg = Inquisitor.config[Switch];
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
  assert.equal(Inquisitor.isEnabled(), false);
  withConfig({ [Switch]: true }, () => assert.equal(Inquisitor.isEnabled(), true));
  withConfig({ [Switch]: false }, () => assert.equal(Inquisitor.isEnabled(), false));
  const context = process.env.NODE_TEST_CONTEXT;
  const argv = process.argv;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((a) => a !== "--test");
    withConfig({ [Switch]: undefined }, () => assert.equal(Inquisitor.isEnabled(), true));
    withConfig({ [Switch]: false }, () => assert.equal(Inquisitor.isEnabled(), false));
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
});

test("disabled switch leaves the Endgame Armour Shop and grinding unchanged", () => {
  Inquisitor.applyStock();
  for (const [id] of expected) assert.equal(ShopManager.shopsById.get(SHOP).originalAmounts.has(id), false);
  for (const id of [24511, 24514, 24517]) assert.ok(Grinder.getGrindInfo(id), "orb " + id + " grindable while off");
});

test("enabled shop sells all nine items for the exact coin prices with unlimited stock", () => {
  withConfig(live, () => {
    const shop = ShopManager.shopsById.get(SHOP);
    assert.equal(shop.definition.getCurrency(), "COINS");
    const previous = [...shop.order];
    PluginManager.emitCustomEvent("shop:opened", { shopId: SHOP });
    for (const [id, name, price] of expected) {
      assert.equal(shop.order.filter((x) => x === id).length, 1, name);
      assert.equal(shop.itemPrices.get(id), price, name);
      assert.equal(shop.originalAmounts.get(id), UNLIMITED, name);
      assert.equal(shop.stock.get(id), UNLIMITED, name);
      assert.equal(shop.itemRestockTicks.get(id), 100, name);

      const p = player(price + 7);
      assert.equal(ShopManager.open(p, SHOP, true), true);
      buy(p, SHOP, id);
      assert.equal(count(p, id), 1, name + ": " + p.messages.join(" | "));
      assert.equal(count(p, COINS), 7, name);

      const poor = player(price - 1);
      ShopManager.open(poor, SHOP, true);
      buy(poor, SHOP, id);
      assert.equal(count(poor, id), 0, name + " refused when short");
      assert.equal(count(poor, COINS), price - 1);
    }
    assert.equal(shop.originalAmounts.has(22323), false, "charged Sanguinesti staff is not added");
    assert.deepEqual(shop.order.filter((id) => previous.includes(id)), previous);
    assert.equal(Inquisitor.applyStock(), false);
  });
});

test("Endgame shop buys items and notes back for the purchase price; disabled buyback still refuses", () => {
  withConfig(live, () => {
    for (const [id, name, price] of expected) {
      const def = ItemDefinition.forId(id);
      const note = def.getNoteId();
      const forms = note > 0 && note !== id && ItemDefinition.forId(note).isNoted() ? [id, note] : [id];
      for (const form of forms) {
        const p = player(0);
        const beforeStock = ShopManager.shopsById.get(SHOP).stock.get(id);
        p.getInventory().add(new Item(form, 1), false);
        ShopManager.open(p, SHOP, true);
        sell(p, form);
        assert.equal(count(p, form), 0, name + " " + form + " sold: " + p.messages.join(" | "));
        assert.equal(count(p, COINS), price, name + " " + form);
        assert.equal(ShopManager.shopsById.get(SHOP).stock.get(id), beforeStock);
      }
    }
  });
  withConfig({ [Switch]: true, [BUYBACK_SWITCH]: false }, () => {
    const p = player(0);
    p.getInventory().add(new Item(24419, 1), false);
    ShopManager.open(p, SHOP, true);
    sell(p, 24419);
    assert.equal(count(p, 24419), 1);
    assert.equal(count(p, COINS), 0);
  });
});

test("other shops, the Grand Exchange and the grinder cannot turn these purchases into profit", () => {
  for (const universal of [true, false]) {
    withConfig({ ...live, "Val:shopExpansionsAndBuyback": universal }, () => {
      PluginManager.emitCustomEvent("shop:opened", { shopId: 40 });
      const caps = new Map(expected.map(([id, , price]) => [id, price]));
      caps.set(24488, 405_000_000); // packed Inquisitor armour
      caps.set(22323, 20_000_000); // charged Sanguinesti staff
      const failures = [];
      for (const [shopId, shop] of ShopManager.shopsById) {
        if (String(shop.definition?.getCurrency?.()).toUpperCase() !== "COINS") continue;
        for (const [id, cap] of caps) {
          const def = ItemDefinition.forId(id);
          const forms = [def];
          const note = def.getNoteId();
          if (note > 0 && note !== id && ItemDefinition.forId(note).isNoted()) forms.push(ItemDefinition.forId(note));
          for (const form of forms) {
            const paid = ShopManager.sellPrice(shop, form, null, 0);
            if (paid > cap) failures.push("shop " + shopId + " pays " + paid + " for " + form.getId() + " (cap " + cap + ")");
          }
        }
      }
      assert.deepEqual(failures.slice(0, 30), []);
    });
  }
  withConfig(live, () => {
    const caps = new Map(expected.map(([id, , price]) => [id, price]));
    caps.set(24488, 405_000_000);
    for (const [id, cap] of caps) {
      const filled = GE.fillUnitPrice({ itemId: id, sell: true, price: 1_000_000_000, quantity: 1 });
      assert.ok(filled <= cap, "GE pays " + filled + " for " + id + ", cap " + cap);
      assert.ok(filled > 0);
    }
    assert.equal(GE.fillUnitPrice({ itemId: 24419, sell: true, price: 10_000_000, quantity: 1 }), 135_000_000);
    assert.equal(GE.fillUnitPrice({ itemId: 22481, sell: true, price: 1, quantity: 1 }), GE.sellPrice(22481));
  });
  withConfig({ [Switch]: false }, () => {
    assert.equal(GE.fillUnitPrice({ itemId: 24419, sell: true, price: 1, quantity: 1 }), GE.sellPrice(24419));
    for (const id of [24511, 24514, 24517]) assert.ok(Grinder.getGrindInfo(id));
  });
  withConfig(live, () => {
    for (const id of [24511, 24514, 24517]) assert.equal(Grinder.getGrindInfo(id), null);
    assert.ok(Grinder.getGrindInfo(11818), "unrelated grinder items remain grindable");
  });
});

test("coin shops do not sell these items below the Endgame price", () => {
  withConfig(live, () => {
    PluginManager.emitCustomEvent("shop:opened", { shopId: 40 });
    for (const [shopId, shop] of ShopManager.shopsById) {
      if (String(shop.definition?.getCurrency?.()).toUpperCase() !== "COINS") continue;
      for (const [id, price] of Inquisitor.priceMap()) {
        if (!shop.originalAmounts?.has(id)) continue;
        const listing = shop.itemPrices.get(id) ?? ItemDefinition.forId(id).getValue();
        assert.ok(listing >= price, "shop " + shopId + " sells " + id + " for " + listing + ", below " + price);
      }
    }
  });
});

test("Grand Exchange purchases cannot be resold to shops for a profit", async () => {
  overrides = live;
  try {
    const caps = new Map(expected.map(([id, , price]) => [id, price]));
    caps.set(24488, 405_000_000);
    for (const [id, cap] of caps) {
      assert.ok(GE.buyPrice(id) >= cap);
      for (const bid of [1, cap - 1]) {
        const p = player();
        p.getInterfaceId = () => 465;
        const sent = [];
        const sender = new Proxy({}, { get: (_, key) => (...args) => {
          if (key === "sendMessage") sent.push(args[0]);
          return sender;
        } });
        p.getPacketSender = () => sender;
        const offer = { itemId: id, sell: false, slot: 0, price: bid, quantity: 1 };
        GE.setOffer(p, offer);
        GE.confirm(p, offer);
        assert.ok(sent.some((m) => String(m).includes("minimum Grand Exchange buy price")),
          id + " bid " + bid + ": " + sent.join(" | "));
        assert.equal(Object.keys(p.getAttribute(GE.OFFERS_ATTRIBUTE) ?? {}).length, 0);
      }
      for (const bid of [cap, 1_000_000_000]) {
        const filled = GE.fillUnitPrice({ itemId: id, sell: false, price: bid, quantity: 1 });
        assert.ok(filled >= cap, "GE sells " + id + " for " + filled);
      }
    }

    const p = player();
    const old = { itemId: 22481, sell: false, slot: 0, price: 13_670_236, quantity: 1, total: 13_670_236,
      finished: false, placedAt: Date.now() - 1000, completesAt: Date.now() - 1, limitOnFill: true };
    const good = { ...old, slot: 1, price: 20_000_000, total: 20_000_000 };
    p.setAttribute(GE.OFFERS_ATTRIBUTE, { 0: old, 1: good });
    GE.restoreCompletedOffers({ player: p });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(old.aborted, true);
    assert.deepEqual(GE.payout(old), [{ itemId: COINS, amount: 13_670_236 }]);
    assert.equal(good.finished, true);
    assert.equal(Boolean(good.aborted), false);
    assert.equal(good.traded, 20_000_000);
  } finally {
    overrides = {};
  }
  withConfig({ [Switch]: false }, () => {
    assert.equal(GE.buyPrice(22481), GE.price(22481));
    assert.equal(GE.fillUnitPrice({ itemId: 22481, sell: false, price: 13_000_000, quantity: 1 }), 13_000_000);
  });
});

test("base shop definition is unchanged", () => {
  assert.equal(ShopDefinition.forId(SHOP).getOriginalStock().length, 17);
});
