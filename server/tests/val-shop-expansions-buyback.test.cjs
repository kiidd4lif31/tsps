// Run after the TS build: node --test tests/val-shop-expansions-buyback.test.cjs
// Val (MAR-154): skilling shop expansions (shops 44 and 21), Endgame shop (48) Noxious halberd / Dragon warhammer /
// max-charged Venator bow / Aranea boots, Untradeables shop (45) Book of the Dead, and universal 85% drop buyback at
// general stores and Edgeville home shops (no runes). Switch "Val:shopExpansionsAndBuyback": off under node --test
// unless turned on; on for the live server when unset; explicit boolean wins.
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
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");

const Plugin = require("../plugins/world/ValShopExpansionsAndBuyback.plugin");
const Buyer = require("../plugins/world/ValUnlimitedGatheringAndBuyer.plugin");
const T = Plugin._test;

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const UNLIMITED = 2000000000;
const SWITCH = "Val:shopExpansionsAndBuyback";
const GENERAL = 1102;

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

function on(fn) { return withConfig({ [SWITCH]: true }, () => { T.apply(); return fn(); }); }

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`shopexp${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().adds(COINS, coins);
  return p;
}

const shop = (id) => ShopManager.shopsById.get(id);
const order = (shopId) => shop(shopId).order;
const slotOf = (p, id) => p.getInventory().getItems().findIndex((item) => item && item.getId() === id);
const held = (p, id) => p.getInventory().getItems().filter((x) => x && x.getId() === id);
const total = (p, id) => p.getInventory().getItems().filter((x) => x && (x.getId() === id || x.getId() === id + 1)).reduce((t, x) => t + x.getAmount(), 0);

function buy(p, shopId, id, option = "Buy 1") {
  ShopManager.open(p, shopId, true);
  const slot = order(shopId).indexOf(id) + 1;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option, slot, itemId: id,
  });
}

/** Sell one of id to shopId: { paid, messages, sold } */
function sell(shopId, id, amount = 1) {
  const p = player();
  p.getInventory().add(new Item(id, amount), false);
  ShopManager.open(p, shopId, true);
  const slot = slotOf(p, id);
  const before = p.getInventory().getAmount(COINS);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: id,
  });
  const left = held(p, id).reduce((t, x) => t + x.getAmount(), 0);
  return { paid: p.getInventory().getAmount(COINS) - before, messages: [...p.messages], sold: left < amount };
}

const value = (id) => Number(ItemDefinition.forId(id).getValue());
const pct85 = (id) => Math.floor(value(id) * 850 / 1000);

const BARS = [2349, 2351, 2353, 2355, 2357, 2359, 2361, 2363];
const FELLING = [28196, 28199, 28202, 28205, 28208, 28211, 28214, 28217, 28220];
const LOGS = [1511, 1521, 1519, 6333, 1517, 6332, 1515, 1513, 19669, 10810];
const FLETCHING = [1777, 53, 39, 40, 41, 42, 43, 44, 11237, 21350, 819, 820, 821, 822, 823, 824, 11232, 25853,
  806, 807, 808, 809, 810, 811, 11230, 25849];
const RAW_FISH = [317, 321, 327, 345, 335, 331, 349, 353, 341, 359, 363, 377, 371, 10138, 7944, 3142, 383, 395, 389, 13439, 11934];
const SKILLING = [...BARS, ...FELLING, ...LOGS, ...FLETCHING, ...RAW_FISH];

test("the switch is off under node --test, on for the live server when unset, and follows explicit config", () => {
  assert.equal(T.SWITCH, SWITCH);
  assert.equal(T.isEnabled(), false, "off under node --test");
  withConfig({ [SWITCH]: true }, () => assert.equal(T.isEnabled(), true));
  withConfig({ [SWITCH]: false }, () => assert.equal(T.isEnabled(), false));
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(T.isEnabled(), true, "on live when unset");
    withConfig({ [SWITCH]: false }, () => assert.equal(T.isEnabled(), false, "explicit false wins live"));
  } finally { process.env.NODE_TEST_CONTEXT = saved; }
  assert.equal(read("world.json").pluginConfig?.[SWITCH], undefined, "unset in world.json");
});

test("switch off: no stock added and general stores still pay 40%", () => {
  T.apply();
  assert.ok(!order(44).includes(2349));
  assert.ok(!order(48).includes(29796));
  assert.ok(!order(45).includes(25818));
  assert.equal(shop(GENERAL).definition.getSalesPolicy().buysAt, 400);
  const r = sell(GENERAL, 21006);
  assert.equal(r.paid, Math.floor(value(21006) * 400 / 1000));
});

test("skilling shops 44 and 21 sell all bars, felling axes (incl. crystal), logs, fletching supplies and raw fish, unlimited", () => {
  on(() => {
    for (const shopId of [44, 21]) {
      for (const id of SKILLING) {
        assert.ok(order(shopId).includes(id), `shop ${shopId} stocks ${id} ${ItemDefinition.forId(id).getName()}`);
        assert.equal(shop(shopId).originalAmounts.get(id), UNLIMITED, `unlimited ${id}`);
        const price = shop(shopId).itemPrices.get(id);
        assert.ok(price > 0, `priced ${id}`);
        assert.ok(price >= pct85(id), `${id} price ${price} >= 85% of value ${pct85(id)}`);
      }
    }
    assert.ok(!order(44).includes(13258) && !order(44).includes(13259), "regular angler outfit not added");
    assert.equal(shop(44).itemPrices.get(28220), 520000, "Crystal felling axe 520,000");
    assert.equal(ItemDefinition.forId(28220).getName(), "Crystal felling axe");
    const p = player(1000000);
    const before = p.getInventory().getAmount(COINS);
    buy(p, 44, 2363);
    assert.ok(total(p, 2363) >= 1, "runite bar bought");
    assert.equal(before - p.getInventory().getAmount(COINS), shop(44).itemPrices.get(2363), "runite bar bought at its price");
  });
});

test("endgame shop 48: Noxious halberd 50m, Dragon warhammer 30m, Venator bow 100m fully charged, Aranea boots 29806 15m", () => {
  on(() => {
    const s = shop(48);
    assert.equal(s.itemPrices.get(29796), 50000000);
    assert.equal(s.itemPrices.get(13576), 30000000);
    assert.equal(s.itemPrices.get(27610), 100000000);
    assert.equal(s.itemPrices.get(29806), 15000000);
    for (const id of [29796, 13576, 27610, 29806]) assert.equal(s.originalAmounts.get(id), UNLIMITED);
    assert.equal(ItemDefinition.forId(29796).getName(), "Noxious halberd");
    assert.equal(ItemDefinition.forId(27610).getName(), "Venator bow");
    assert.equal(ItemDefinition.forId(29806).getName(), "Aranea boots");
    assert.equal(ItemDefinition.forId(29806).isNoted(), false);
    assert.equal(ItemDefinition.forId(29807).isNoted(), true, "29807 is the noted form");

    const p = player(200000000);
    let before = p.getInventory().getAmount(COINS);
    buy(p, 48, 27610);
    assert.equal(before - p.getInventory().getAmount(COINS), 100000000);
    const bow = held(p, 27610)[0];
    assert.ok(bow, "charged Venator bow delivered");
    assert.equal(T.venatorCharges(bow), 50000, "full 50,000 charges");

    before = p.getInventory().getAmount(COINS);
    buy(p, 48, 29806);
    assert.equal(before - p.getInventory().getAmount(COINS), 15000000);
    assert.equal(held(p, 29806).length, 1);

    before = p.getInventory().getAmount(COINS);
    buy(p, 48, 13576);
    assert.equal(before - p.getInventory().getAmount(COINS), 30000000);
    buy(p, 48, 29796);
    assert.equal(held(p, 29796).length, 1);

    const poor = player(49999999);
    buy(poor, 48, 29796);
    assert.equal(held(poor, 29796).length, 0, "refused when short");
  });
});

test("untradeables shop 45 sells the Book of the Dead (25818) at 1,000,000", () => {
  on(() => {
    assert.equal(ItemDefinition.forId(25818).getName(), "Book of the Dead");
    assert.ok(order(45).includes(25818));
    assert.equal(shop(45).itemPrices.get(25818), 1000000);
    const p = player(1000000);
    buy(p, 45, 25818);
    assert.equal(held(p, 25818).length, 1);
    assert.equal(p.getInventory().getAmount(COINS), 0);
  });
});

test("general stores pay 85% and keep changePer; home shops buy any tradeable drop at 85%", () => {
  on(() => {
    for (const id of [GENERAL, 1005, 1222, 1362]) {
      const policy = shop(id).definition.getSalesPolicy();
      assert.equal(policy.buysAt, 850, `shop ${id} buysAt`);
      assert.equal(policy.changePer, 30, `shop ${id} changePer kept`);
    }
    const drops = [
      [21006, "Kodai wand"], [21043, "Kodai insignia"], [31115, "Eye of Ayak (uncharged)"], [31113, "Eye of Ayak"],
      [29806, "Aranea boots"], [29796, "Noxious halberd"], [27681, "Voidwaker hilt"], [27614, "Venator shard"],
      [22323, "Sanguinesti staff"], [27275, "Tumeken's shadow"], [27610, "Venator bow"], [4151, "Abyssal whip"],
      [13576, "Dragon warhammer"],
    ];
    for (const [id, name] of drops) {
      for (const shopId of [GENERAL, 40, 42, 43, 44, 46]) {
        const r = sell(shopId, id);
        assert.ok(r.sold, `${name} sold to shop ${shopId}: ${r.messages.join(" / ")}`);
        assert.ok(r.paid <= pct85(id) && r.paid >= Math.floor(pct85(id) * 0.9), `${name} at shop ${shopId} pays 85% (got ${r.paid}, 85% ${pct85(id)})`);
      }
    }
  });
});

test("untradeables stay refused, existing per-shop no-buyback rules stay", () => {
  on(() => {
    for (const id of [25818, 6570, 28220]) {
      const r = sell(GENERAL, id);
      assert.equal(r.sold, false, `${id} refused`);
      assert.ok(r.messages.some((m) => /cannot be sold/.test(m)), r.messages.join(" / "));
    }
    withConfig({ [SWITCH]: true, "Val:magicShopAndSalve": true }, () => {
      assert.equal(sell(41, 21006).sold, false, "shop 41 still never buys the Kodai wand back");
    });
    assert.equal(sell(45, 31113).sold, false, "shop 45 still never buys the Eye of Ayak back");
    assert.equal(sell(48, 21006).sold, false, "shop 48 buys nothing");
    // Anti-flip refusals of other plugins, which load before this one, are not undone.
    for (const [shopId, id, name] of [
      [40, 11902, "Leaf-bladed sword"], [40, 20727, "Leaf-bladed battleaxe"], [42, 11785, "Armadyl crossbow"],
      [42, 21012, "Dragon hunter crossbow"], [41, 30070, "Dragon hunter wand"], [40, 22978, "Dragon hunter lance"],
      [45, 2572, "Ring of wealth"], [45, 28307, "Ultor ring"], [45, 31097, "Avernic treads (max)"],
      [46, 24551, "Blade of Saeldor (c)"], [46, 25865, "Bow of Faerdhinen"], [44, 7936, "Pure essence"],
    ]) {
      assert.equal(sell(shopId, id).sold, false, `shop ${shopId} still refuses ${name}`);
    }
  });
});

test("general stores and home shops refuse every rune with the normal refusal message", () => {
  on(() => {
    for (const rune of [554, 555, 556, 557, 558, 559, 560, 561, 562, 563, 564, 565, 566, 4694, 4699, 9075, 21880, 28929, 30843]) {
      for (const shopId of [GENERAL, 1222, 41, 44]) {
        const r = sell(shopId, rune, 10);
        assert.equal(r.sold, false, `rune ${rune} refused by ${shopId}`);
        assert.equal(r.paid, 0);
        assert.ok(r.messages.includes("This item cannot be sold."), r.messages.join(" / "));
      }
    }
  });
});

test("anti-flip: no newly added item sells below its 85% buyback, and selling it back pays less than it cost", () => {
  on(() => {
    const added = [[44, SKILLING], [21, SKILLING], [48, [29796, 13576, 27610, 29806]], [45, [25818]]];
    for (const [shopId, ids] of added) {
      for (const id of ids) {
        const price = shop(shopId).itemPrices.get(id);
        assert.ok(price >= pct85(id), `shop ${shopId} item ${id}: ${price} >= ${pct85(id)}`);
        const r = sell(GENERAL, id);
        if (r.sold) assert.ok(r.paid < price, `shop ${shopId} item ${id}: buyback ${r.paid} < price ${price}`);
      }
    }
  });
});

test("Resource Buyer: items bought from a shop are not earned, so they cannot be sold to it", () => {
  on(() => {
    const B = Buyer._test;
    withConfig({ [SWITCH]: true, [B.SWITCH]: true }, () => {
      const p = player(1000000);
      buy(p, 44, 2363, "Buy 5");
      buy(p, 44, 1513, "Buy 5");
      buy(p, 44, 383, "Buy 5");
      assert.ok(total(p, 2363) >= 5, "bought runite bars");
      assert.equal(B.earnedOf(p, 2363), 0);
      assert.equal(B.earnedOf(p, 1513), 0);
      assert.equal(B.earnedOf(p, 383), 0);
      const coins = p.getInventory().getAmount(COINS);
      const result = B.sellAll(p);
      assert.equal(result.sold, 0, "nothing shop-bought is bought by the Resource Buyer");
      assert.equal(p.getInventory().getAmount(COINS), coins);
    });
  });
});
