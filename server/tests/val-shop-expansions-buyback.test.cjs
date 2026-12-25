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
function sell(shopId, id, amount = 1, option = "Sell 1") {
  const p = player();
  p.getInventory().add(new Item(id, amount), false);
  ShopManager.open(p, shopId, true);
  const slot = slotOf(p, id);
  const before = p.getInventory().getAmount(COINS);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option, slot, itemId: id,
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

test("general stores keep buysAt 85% and changePer; home shops buy any tradeable drop at the sell-back ladder price", () => {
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
        const expected = T.ladderSellPrice(T.referencePrice(T.chargedBases.get(id) ?? id));
        assert.equal(r.paid, expected, `${name} at shop ${shopId} pays the sell-back ladder price (got ${r.paid}, expected ${expected})`);
      }
    }
  });
});

test("Edgeville reward/quest/tool untradeables sell back on the ladder (Val t993u), and shop 45 buys the Eye of Ayak", () => {
  withConfig({ [SWITCH]: true, "Val:magicShopAndSalve": true, "Val:unlimitedInfernalPickaxe": true, "Val:rcEssenceAndAltarWizard": true, "Val:divineRunePouchShop": true }, () => {
    T.apply();
    ShopManager.open(player(), 45, true); ShopManager.open(player(), 44, true);
    for (const id of [25818, 6570, 28220, 21295, 10551, 11665, 28951, 21791, 7462, 22109, 11773, 12018, 13243, 5509, 13116, 27281]) {
      const r = sell(GENERAL, id);
      assert.equal(r.sold, true, id + " sold: " + r.messages.join(" / "));
      const ref = T.referencePrice(id);
      assert.ok(r.paid > 0 && r.paid < ref || (ref <= 1 && r.paid >= 0), id + " paid " + r.paid + " ref " + ref);
      const lowest = T.lowestShopBuyPrice(id);
      if (lowest != null) assert.ok(r.paid < lowest, id + " paid " + r.paid + " < lowest coin price " + lowest);
    }
    assert.equal(sell(GENERAL, 6570).paid, 2400000, "Fire cape 2.5m - 100k");
    assert.equal(sell(GENERAL, 25818).paid, 900000, "Book of the Dead 1m - 100k");
    const eye = sell(45, 31113);
    assert.equal(eye.sold, true, "shop 45 buys the Eye of Ayak back");
    assert.equal(eye.paid, 74900000, "Eye of Ayak 75m - 100k");
    assert.equal(sell(48, 21006).sold, false, "shop 48 buys nothing outside its own stock");
  });
});

test("Edgeville untradeable combat gear is bought back at the sell-back ladder price", () => {
  withConfig({ [SWITCH]: true, "Val:vannakaWeapons": true, "Val:endgameShopWeapons": true, "Val:magicShopAndSalve": true, "Val:elidinisWardFortified": true }, () => {
    T.apply();
    ShopManager.open(player(), 40, true); ShopManager.open(player(), 46, true); ShopManager.open(player(), 41, true);
    const cases = [
      [29589, "Emberlight", 49900000],
      [29591, "Scorching bow", 49900000],
      [29594, "Purging staff", 49900000],
      [25867, "Bow of Faerdhinen (c)", 119900000],
      [23987, "Crystal halberd", 59900000],
      [23971, "Crystal helm", 9900000],
      [23975, "Crystal body", 39900000],
      [23979, "Crystal legs", 29900000],
      [24551, "Blade of Saeldor (c)", 99900000],
      [31097, "Avernic treads (max)", 249900000],
      [11865, "Slayer helmet (i)", 34900000],
      [28260, "Blood ancient sceptre", 14900000],
      [27251, "Elidinis' ward (f)", 24900000],
    ];
    for (const [id, name, expected] of cases) {
      for (const shopId of [GENERAL, 40, 46]) {
        const r = sell(shopId, id);
        assert.equal(r.sold, true, name + " sold to shop " + shopId + ": " + r.messages.join(" / "));
        assert.equal(r.paid, expected, name + " at shop " + shopId);
      }
    }
    assert.equal(sell(GENERAL, 12006).paid, 4900000, "Abyssal tentacle: PK Weapon Shop 13 raised to the 5m Edgeville price");
    assert.equal(sell(GENERAL, 24271).paid, 99900000, "Neitiznot faceguard: PK Armor Shop 14 raised to the 100m Edgeville price");
  });
});

test("tradeable Edgeville shop stock refused by another plugin is bought back below the lowest coin-shop price", () => {
  on(() => {
    const kodai = sell(41, 21006);
    assert.equal(kodai.sold, true, kodai.messages.join(" / "));
    assert.equal(kodai.paid, 29900000, "Kodai: PK Weapon Shop 13 raised to the 30m Edgeville price");
    for (const [shopId, id] of [[40, 22978], [42, 21012], [42, 11785], [41, 30070], [40, 29577]]) {
      const r = sell(shopId, id);
      assert.equal(r.sold, true, "shop " + shopId + " buys " + id + ": " + r.messages.join(" / "));
      const lowest = T.lowestShopBuyPrice(id) ?? T.referencePrice(id);
      assert.ok(r.paid < lowest, id + ": paid " + r.paid + " < lowest coin price " + lowest);
    }
    const prims = sell(45, 13239);
    assert.equal(prims.sold, true, "shop 45 buys Primordial boots back");
    assert.equal(prims.paid, 14900000, "Primordial boots: 15m Edgeville price - 100k (PK Armor Shop 14 raised from 75,000)");
  });
});

test("general stores and home shops buy every rune back on the ladder, below the cheapest coin rune shop", () => {
  on(() => {
    for (const rune of [554, 555, 556, 557, 558, 559, 560, 561, 562, 563, 564, 565, 566, 4694, 4699, 9075, 21880, 28929, 30843]) {
      for (const shopId of [GENERAL, 1222, 41, 44]) {
        const r = sell(shopId, rune, 1);
        assert.equal(r.sold, true, `rune ${rune} bought by ${shopId}: ` + r.messages.join(" / "));
        const ref = T.lowestShopBuyPrice(rune) ?? value(rune);
        assert.equal(r.paid, T.ladderSellPrice(ref), `rune ${rune} pays the ladder price each`);
        assert.ok(r.paid < ref, `rune ${rune}: no flip`);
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

test("sell-back ladder: >= 500k pays reference - 100k, 10,001..499,999 pays reference - 10k, <= 10k keeps 85%", () => {
  const L = T.ladderSellPrice;
  assert.equal(L(75_000_000), 74_900_000);
  assert.equal(L(100_000_000), 99_900_000);
  assert.equal(L(50_000_000), 49_900_000);
  assert.equal(L(30_000_000), 29_900_000);
  assert.equal(L(15_000_000), 14_900_000);
  assert.equal(L(1_000_000), 900_000);
  assert.equal(L(500_000), 400_000, "boundary 500,000");
  assert.equal(L(499_999), 489_999, "boundary 499,999");
  assert.equal(L(250_000), 240_000);
  assert.equal(L(100_000), 90_000);
  assert.equal(L(50_000), 40_000);
  assert.equal(L(15_000), 5_000);
  assert.equal(L(10_001), 1, "boundary 10,001");
  assert.equal(L(10_000), 8_500, "boundary 10,000 keeps 85%");
  assert.equal(L(1_000), 850);
  assert.equal(L(1), 0);
});

test("sell-back ladder in shops: shop prices, charged forms, Dragon hunter lance, anti-flip over every coin shop stock", () => {
  on(() => {
    T.apply();
    ShopManager.open(player(), 40, true); ShopManager.open(player(), 46, true);
    // Stocked at the Endgame shop: reference is that shop price.
    assert.equal(sell(GENERAL, 29796).paid, 49_900_000, "Noxious halberd 50m -> 49.9m");
    assert.equal(sell(40, 29806).paid, 14_900_000, "Aranea boots 15m -> 14.9m");
    assert.equal(sell(GENERAL, 27610).paid, 99_900_000, "Venator bow (charged form priced via its stocked form) 100m -> 99.9m");
    assert.equal(sell(GENERAL, 27612).paid, 99_900_000, "Venator bow (uncharged) paid as the 100m stocked form");
    assert.equal(sell(GENERAL, 22323).paid, 4_900_000, "Sanguinesti staff 5m -> 4.9m");
    // Dragon hunter lance: Edgeville Melee Shop (40) sells it at 75m, but the PK Weapon Shop (13) sells it at 300,000,
    // so the safe reference is 300,000 -> 290,000 (74.9m would let players buy it for 300k and sell it for 74.9m).
    assert.equal(T.lowestShopBuyPrice(22978), 75_000_000, "PK Weapon Shop 13 raised to the 75m Edgeville price");
    assert.equal(shop(40).itemPrices.get(22978), 75_000_000);
    const lance = sell(GENERAL, 22978);
    assert.equal(lance.paid, 74_900_000, "Dragon hunter lance buyback");
    assert.equal(sell(40, 22978).paid, 74_900_000, "shop 40 buys the lance back at 74.9m");

    // Anti-flip: every item stocked by any coin shop sells back below the cheapest coin-shop price.
    let checked = 0;
    for (const s of ShopManager.shopsById.values()) {
      if (String(s.definition.getCurrency()).toUpperCase() !== "COINS") continue;
      for (const id of s.originalAmounts.keys()) {
        const lowest = T.lowestShopBuyPrice(id);
        if (lowest == null) continue;
        const paid = T.sellPriceOfBase(GENERAL, T.chargedBases.get(id) ?? id);
        assert.ok(paid < lowest, "item " + id + " buyback " + paid + " < lowest shop price " + lowest);
        checked++;
      }
    }
    assert.ok(checked > 500, "checked " + checked + " stocked items");
  });
});

test("sell-back of several at once pays the ladder price for each (changePer no longer lowers it), and cheap items keep 85%", () => {
  on(() => {
    const one = sell(GENERAL, 1511).paid; // logs, cheap
    assert.ok(T.referencePrice(1511) <= 10_000);
    assert.equal(one, Math.floor(T.referencePrice(1511) * 850 / 1000), "cheap item keeps 85% of its reference price");
    const ten = sell(GENERAL, 1511, 10, "Sell 10").paid;
    assert.equal(ten, one * 10, "ten cheap logs pay 10x");
    const whip1 = sell(GENERAL, 4151).paid;
    const whip5 = sell(GENERAL, 4151, 5, "Sell 5").paid;
    assert.equal(whip5, whip1 * 5, "five whips pay 5x the ladder price");
  });
});

test("cheaper duplicate listings in older coin shops are raised to the Edgeville price, and Edgeville gear sells back at that price - 100k", () => {
  withConfig({ [SWITCH]: true, "Val:vannakaWeapons": true, "Val:endgameShopWeapons": true, "Val:magicShopAndSalve": true, "Val:endgameArmourBuyback": true }, () => {
    T.apply();
    for (const sid of [40, 41, 42, 45, 46, 48]) ShopManager.open(player(), sid, true);
    T.syncEdgevillePrices(true);
    const cases = [
      [13239, "Primordial boots", 14900000], [13237, "Pegasian boots", 14900000], [13235, "Eternal boots", 14900000],
      [26382, "Torva full helm", 999900000], [26384, "Torva platebody", 999900000], [26386, "Torva platelegs", 999900000],
      [21018, "Ancestral hat", 149900000], [21021, "Ancestral robe top", 149900000], [21024, "Ancestral robe bottom", 149900000],
      [27235, "Masori mask (f)", 124900000], [27238, "Masori body (f)", 124900000], [27241, "Masori chaps (f)", 124900000],
      [22978, "Dragon hunter lance", 74900000], [21012, "Dragon hunter crossbow", 74900000], [21006, "Kodai wand", 29900000],
      [26374, "Zaryte crossbow", 299900000], [13576, "Dragon warhammer", 29900000], [2577, "Ranger boots", 4900000],
      [13652, "Dragon claws", 29900000], [11785, "Armadyl crossbow", 29900000], [19553, "Amulet of torture", 13900000],
    ];
    for (const [id, name, expected] of cases) {
      const r = sell(GENERAL, id);
      assert.equal(r.sold, true, name + " sold: " + r.messages.join(" / "));
      assert.equal(r.paid, expected, name + " at the general store");
      assert.ok(r.paid < T.lowestShopBuyPrice(id), name + " below lowest coin price");
    }
    assert.equal(sell(40, 13576).paid, 29900000, "Dragon warhammer at shop 40");
    assert.equal(sell(48, 13576).paid, 30000000, "shop 48 keeps its own 100% buyback of its stock");
    // The older shops now charge the Edgeville price, so buying there and selling back loses money.
    const price = (sid, id) => { const s = shop(sid); const o = Number(s.itemPrices.get(id) ?? 0); return o > 0 ? o : value(id); };
    assert.equal(price(14, 13239), 15000000, "PK Armor Shop 14 charges 15m for Primordial boots");
    assert.equal(price(13, 22978), 75000000, "PK Weapon Shop 13 charges 75m for the lance");
    assert.equal(price(5, 13576), 30000000, "Melee Weapon Shop 5 charges 30m for the warhammer");
    assert.equal(price(9, 21012), 75000000, "Range Weapon Shop 9 charges 75m for the DHCB");
  });
});

test("Partyhat Shop buys partyhats back for its token price - 100 tokens (100k gp); coin shops never take partyhats", () => {
  withConfig({ [SWITCH]: true }, () => {
    T.apply();
    for (const [id, expected] of [[1044, 2999900], [1040, 2999900], [1046, 2999900], [1038, 3999900], [1048, 3999900], [1042, 4999900]]) {
      const p = player();
      p.getInventory().add(new Item(id, 1), false);
      ShopManager.open(p, 47, true);
      ShopManager.handleWidgetAction(p, { groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot: slotOf(p, id), itemId: id });
      assert.equal(held(p, id).length, 0, id + " sold to shop 47: " + p.messages.join(" / "));
      assert.equal(p.getInventory().getAmount(13204), expected, id + " tokens");
    }
    const other = player();
    other.getInventory().add(new Item(4151, 1), false);
    ShopManager.open(other, 47, true);
    ShopManager.handleWidgetAction(other, { groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot: slotOf(other, 4151), itemId: 4151 });
    assert.equal(held(other, 4151).length, 1, "shop 47 does not buy other items");
    for (const shopId of [GENERAL, 40]) {
      const r = sell(shopId, 1042);
      assert.equal(r.sold, false, "partyhat not sold to coin shop " + shopId);
    }
  });
});

test("named GE buyback: Ring of suffering and its variants (ri untouched), 14m", () => {
  withConfig({ [SWITCH]: true, "Val:vannakaRingOfSuffering": true }, () => {
    T.apply();
    ShopManager.open(player(), 40, true);
    T.syncEdgevillePrices(true);
    for (const id of [19550, 20655, 19710]) {
      for (const shopId of [GENERAL, 40]) {
        const r = sell(shopId, id);
        assert.equal(r.sold, true, id + " sold to " + shopId + ": " + r.messages.join(" / "));
        assert.equal(r.paid, 13900000, id + " pays 14m - 100k");
      }
    }
    const price = (sid, id) => { const s = shop(sid); const o = Number(s.itemPrices.get(id) ?? 0); return o > 0 ? o : value(id); };
    assert.equal(price(14, 19550), 14000000, "PK Armor Shop 14 charges 14m for Ring of suffering");
    assert.equal(price(14, 19710), 14000000, "PK Armor Shop 14 charges 14m for Ring of suffering (i)");
    const ri = sell(GENERAL, 20657);
    assert.equal(ri.sold, true);
    assert.equal(ri.paid, 13900000, "Ring of suffering (ri) aligned to 14m - 100k: " + ri.paid);
  });
});

test("named price: Tormented bracelet (19544) follows Val's 14m zenyte price", () => {
  on(() => {
    T.apply();
    assert.equal(T.NAMED_PRICE_OVERRIDES.get(19544), 14000000);
    assert.equal(T.referencePrice(19544), 14000000);
    for (const shopId of [GENERAL, 40]) {
      const r = sell(shopId, 19544);
      assert.equal(r.sold, true, "Tormented bracelet sold to " + shopId + ": " + r.messages.join(" / "));
      assert.equal(r.paid, 13900000, "Tormented bracelet pays 14m - 100k at " + shopId);
    }
    // Aligned with the other Zenytes: Torture, Anguish and Ring of suffering (ri) are all 14m (13.9m buyback).
    for (const id of [19553, 19547, 20657]) assert.equal(T.referencePrice(id), 14000000, id + " aligned to 14m");
    assert.equal(T.NAMED_PRICE_OVERRIDES.has(20659), false, "20659 Giant Squirrel untouched");
  });
});

test("Edgeville stock lookup never throws (regression: ReferenceError: now is not defined in shop:sell-price)", () => {
  on(() => {
    T.apply();
    const failures = [];
    const origError = console.error;
    const origLog = console.log;
    const capture = (...a) => { const line = a.map(String).join(" "); if (/hook failed|ReferenceError/.test(line)) failures.push(line); };
    console.error = capture;
    console.log = capture;
    try {
      const s40 = shop(40);
      // Rebuild the Edgeville stock cache several times by changing shop 40's stock signature.
      for (let i = 0; i < 3; i++) {
        s40.originalAmounts.set(314 + i, 1);
        assert.equal(typeof T.stockedInEdgeville(19550), "boolean");
        // 19492 (untradeable "Zenyte bracelet") goes through stockedInEdgeville in the sell-price hook.
        sell(GENERAL, 19492);
        const r = sell(GENERAL, 19550);
        assert.equal(r.paid, 13900000, "Ring of suffering still pays 14m - 100k after a cache rebuild");
        s40.originalAmounts.delete(314 + i);
      }
    } finally {
      console.error = origError;
      console.log = origLog;
      for (let i = 0; i < 3; i++) shop(40).originalAmounts.delete(314 + i);
      shop(40).originalAmounts.delete(995);
    }
    assert.deepEqual(failures, [], "no shop hook failures");
  });
});

test("Tormented bracelet (19544) is sold at 14m in PK Armor Shop 14 and Edgeville Magic Shop 41 (Val t1024u)", () => {
  on(() => {
    T.apply();
    assert.equal(ItemDefinition.forId(19544).getName(), "Tormented bracelet");
    for (const shopId of [14, 41]) {
      ShopManager.open(player(), shopId, true);
      assert.ok(order(shopId).includes(19544), "shop " + shopId + " stocks Tormented bracelet");
      assert.equal(shop(shopId).originalAmounts.get(19544), UNLIMITED, "unlimited in " + shopId);
      assert.equal(shop(shopId).itemPrices.get(19544), 14000000, "shop " + shopId + " charges 14m");
      const p = player(14000000);
      buy(p, shopId, 19544);
      assert.equal(held(p, 19544).length, 1, "bought from " + shopId + ": " + p.messages.join(" / "));
      assert.equal(p.getInventory().getAmount(COINS), 0, "paid 14m in " + shopId);
    }
    assert.equal(T.lowestShopBuyPrice(19544), 14000000);
    for (const shopId of [GENERAL, 40, 41]) {
      const r = sell(shopId, 19544);
      assert.equal(r.sold, true, "sold to " + shopId + ": " + r.messages.join(" / "));
      assert.equal(r.paid, 13900000, "sells back for 14m - 100k at " + shopId);
      assert.ok(r.paid < 14000000, "no flip");
    }
  });
});

test("Zaryte vambraces (26235) is sold at 75m in Edgeville Ranged Shop 42 and sells back for 74.9m (Val t1027u)", () => {
  on(() => {
    T.apply();
    assert.equal(ItemDefinition.forId(26235).getName(), "Zaryte vambraces");
    ShopManager.open(player(), 42, true);
    assert.ok(order(42).includes(26235), "shop 42 stocks Zaryte vambraces");
    assert.equal(shop(42).originalAmounts.get(26235), UNLIMITED, "unlimited in 42");
    assert.equal(shop(42).itemPrices.get(26235), 75000000, "shop 42 charges 75m");
    const p = player(75000000);
    buy(p, 42, 26235);
    assert.equal(held(p, 26235).length, 1, "bought from 42: " + p.messages.join(" / "));
    assert.equal(p.getInventory().getAmount(COINS), 0, "paid 75m in 42");
    const poor = player(74999999);
    buy(poor, 42, 26235);
    assert.equal(held(poor, 26235).length, 0, "refused when short");
    // PK Armor Shop 14 already sold it at its 200,000 cache value: raised to 75m, not newly stocked anywhere else.
    assert.ok(order(14).includes(26235), "PK Armor Shop 14 keeps its existing Zaryte vambraces stock");
    const q = player(75000000);
    buy(q, 14, 26235);
    assert.equal(held(q, 26235).length, 1, "bought from 14");
    assert.equal(q.getInventory().getAmount(COINS), 0, "PK Armor Shop 14 charges 75m too");
    assert.equal(T.lowestShopBuyPrice(26235), 75000000);
    for (const [sid, s] of ShopManager.shopsById) {
      if (s.originalAmounts?.has(26235)) assert.ok([14, 42].includes(sid), "only shops 14 and 42 stock Zaryte vambraces, not " + sid);
    }
    assert.ok(!order(41).includes(26235), "not added to the Magic Shop");
    for (const shopId of [GENERAL, 40, 41, 42]) {
      const r = sell(shopId, 26235);
      assert.equal(r.sold, true, "sold to " + shopId + ": " + r.messages.join(" / "));
      assert.equal(r.paid, 74900000, "sells back for 75m - 100k at " + shopId);
      assert.ok(r.paid < 75000000, "no flip");
    }
    let checked = 0;
    for (const s of ShopManager.shopsById.values()) {
      if (String(s.definition.getCurrency()).toUpperCase() !== "COINS") continue;
      if (!s.originalAmounts.has(26235)) continue;
      const price = Number(s.itemPrices.get(26235) ?? 0) || value(26235);
      assert.ok(price >= 75000000, "coin shop charges at least 75m for Zaryte vambraces, got " + price);
      checked++;
    }
    assert.ok(checked >= 2, "checked " + checked + " coin shops");
  });
});

test("Confliction gauntlets (31106) is sold at 75m in Edgeville Magic Shop 41 and sells back for 74.9m (Val t1027u)", () => {
  on(() => {
    T.apply();
    assert.equal(ItemDefinition.forId(31106).getName(), "Confliction gauntlets");
    ShopManager.open(player(), 41, true);
    assert.ok(order(41).includes(31106), "shop 41 stocks Confliction gauntlets");
    assert.equal(shop(41).originalAmounts.get(31106), UNLIMITED, "unlimited in 41");
    assert.equal(shop(41).itemPrices.get(31106), 75000000, "shop 41 charges 75m");
    const p = player(75000000);
    buy(p, 41, 31106);
    assert.equal(held(p, 31106).length, 1, "bought from 41: " + p.messages.join(" / "));
    assert.equal(p.getInventory().getAmount(COINS), 0, "paid 75m in 41");
    const poor = player(74999999);
    buy(poor, 41, 31106);
    assert.equal(held(poor, 31106).length, 0, "refused when short");
    assert.equal(T.lowestShopBuyPrice(31106), 75000000);
    for (const [sid, s] of ShopManager.shopsById) {
      if (s.originalAmounts?.has(31106)) assert.equal(sid, 41, "only shop 41 stocks Confliction gauntlets, not " + sid);
    }
    assert.ok(!order(42).includes(31106) && !order(14).includes(31106), "not added to the Ranged or PK Armor shop");
    for (const shopId of [GENERAL, 40, 41, 42]) {
      const r = sell(shopId, 31106);
      assert.equal(r.sold, true, "sold to " + shopId + ": " + r.messages.join(" / "));
      assert.equal(r.paid, 74900000, "sells back for 75m - 100k at " + shopId);
      assert.ok(r.paid < 75000000, "no flip");
    }
  });
});

// Val (t1060u): Dragonfire shield (11284, uncharged) in Edgeville Melee Shop 40 at 3m, Dragonfire ward (22003,
// uncharged) in Edgeville Ranged Shop 42 at 11m, unlimited. PK Armor Shop 14 sells the charged forms 11283 / 22002
// for 2,000,000 coins and Empty turns a charged shield into its uncharged form, so 14 is raised to 3m / 11m.
const DFS = 11284;
const DFS_CHARGED = 11283;
const WARD = 22003;
const WARD_CHARGED = 22002;
const DFS_PRICE = 3000000;
const WARD_PRICE = 11000000;
const PK_ARMOR = 14;

function removeStock(shopId, id) {
  const s = shop(shopId);
  s.originalAmounts.delete(id);
  s.stock.delete(id);
  s.itemPrices.delete(id);
  s.itemRestockTicks?.delete?.(id);
  const i = s.order.indexOf(id);
  if (i >= 0) s.order.splice(i, 1);
}

test("Dragonfire shield (11284) is sold at 3m in Edgeville Melee Shop 40 and Dragonfire ward (22003) at 11m in Edgeville Ranged Shop 42, unlimited (Val t1060u)", () => {
  on(() => {
    T.apply();
    assert.equal(ItemDefinition.forId(DFS).getName(), "Dragonfire shield");
    assert.equal(ItemDefinition.forId(WARD).getName(), "Dragonfire ward");
    assert.equal(ItemDefinition.forId(DFS).isPlayerTradeable(), true, "11284 is the tradeable uncharged shield");
    assert.equal(ItemDefinition.forId(WARD).isPlayerTradeable(), true, "22003 is the tradeable uncharged ward");
    for (const [shopId, id, price] of [[40, DFS, DFS_PRICE], [42, WARD, WARD_PRICE]]) {
      ShopManager.open(player(), shopId, true);
      assert.ok(order(shopId).includes(id), "shop " + shopId + " stocks " + id);
      assert.equal(shop(shopId).originalAmounts.get(id), UNLIMITED, "unlimited in " + shopId);
      assert.equal(shop(shopId).itemPrices.get(id), price, "shop " + shopId + " charges " + price);
      const p = player(price);
      buy(p, shopId, id);
      assert.equal(held(p, id).length, 1, "bought from " + shopId + ": " + p.messages.join(" / "));
      assert.equal(p.getInventory().getAmount(COINS), 0, "paid " + price + " in " + shopId);
      const poor = player(price - 1);
      buy(poor, shopId, id);
      assert.equal(held(poor, id).length, 0, "refused when short");
    }
    assert.ok(!order(40).includes(WARD) && !order(42).includes(DFS), "each shield only in its own shop");
    assert.ok(!order(40).includes(DFS_CHARGED) && !order(42).includes(WARD_CHARGED), "the uncharged forms are stocked, not the charged ones");
    for (const [sid, s] of ShopManager.shopsById) {
      if (s.originalAmounts?.has(DFS)) assert.equal(sid, 40, "only shop 40 stocks 11284, not " + sid);
      if (s.originalAmounts?.has(WARD)) assert.equal(sid, 42, "only shop 42 stocks 22003, not " + sid);
    }
  });
});

test("Dragonfire shield and ward stock is re-added when shop 40 / 42 opens after another plugin removed it", () => {
  on(() => {
    T.apply();
    assert.equal(T.applied, true);
    removeStock(40, DFS);
    removeStock(42, WARD);
    assert.ok(!order(40).includes(DFS) && !order(42).includes(WARD));
    T.onShopOpened({ shopId: 40 });
    T.onShopOpened({ shopId: 42 });
    assert.ok(order(40).includes(DFS), "shop 40 re-stocks 11284 on open");
    assert.equal(shop(40).originalAmounts.get(DFS), UNLIMITED);
    assert.equal(shop(40).itemPrices.get(DFS), DFS_PRICE);
    assert.ok(order(42).includes(WARD), "shop 42 re-stocks 22003 on open");
    assert.equal(shop(42).originalAmounts.get(WARD), UNLIMITED);
    assert.equal(shop(42).itemPrices.get(WARD), WARD_PRICE);
  });
});

test("Dragonfire shield and ward buyback: 2.9m / 10.9m, PK Armor Shop 14 raised to 3m / 11m, no flip through charging or Empty", () => {
  on(() => {
    T.apply();
    ShopManager.open(player(), 40, true);
    ShopManager.open(player(), 42, true);
    // PK Armor Shop 14 (coins at runtime) sold the charged shields for 2,000,000: raised to the Edgeville prices.
    assert.ok(order(PK_ARMOR).includes(DFS_CHARGED) && order(PK_ARMOR).includes(WARD_CHARGED), "shop 14 keeps its charged shields");
    assert.equal(String(shop(PK_ARMOR).definition.getCurrency()).toUpperCase(), "COINS");
    assert.equal(shop(PK_ARMOR).itemPrices.get(DFS_CHARGED), DFS_PRICE, "shop 14 charged Dragonfire shield raised to 3m");
    assert.equal(shop(PK_ARMOR).itemPrices.get(WARD_CHARGED), WARD_PRICE, "shop 14 charged Dragonfire ward raised to 11m");
    for (const id of [DFS, DFS_CHARGED]) assert.equal(T.referencePrice(id), DFS_PRICE, "reference " + id);
    for (const id of [WARD, WARD_CHARGED]) assert.equal(T.referencePrice(id), WARD_PRICE, "reference " + id);

    const shops = [GENERAL, 1005, 40, 41, 42, 43, 44, 45, 46, 47, 48];
    for (const shopId of shops) {
      if (!shop(shopId)) continue;
      for (const [id, buyback, price] of [[DFS, 2900000, DFS_PRICE], [DFS_CHARGED, 2900000, DFS_PRICE], [WARD, 10900000, WARD_PRICE]] ) {
        const r = sell(shopId, id);
        if (r.sold) {
          assert.ok(r.paid < price, id + " sold to " + shopId + " pays " + r.paid + " < " + price);
          if (shopId !== 47) assert.equal(r.paid, buyback, id + " sells back for " + buyback + " at " + shopId + ": " + r.messages.join(" / "));
        }
      }
      // Charged ward is untradeable and stays refused; it can only become the uncharged 22003 through Empty.
      const w = sell(shopId, WARD_CHARGED);
      assert.equal(w.sold, false, "charged ward 22002 not bought by " + shopId);
    }
    for (const shopId of [GENERAL, 40, 42]) {
      assert.equal(sell(shopId, DFS).paid, 2900000, "11284 -> 2.9m at " + shopId);
      assert.equal(sell(shopId, DFS_CHARGED).paid, 2900000, "11283 -> 2.9m at " + shopId);
      assert.equal(sell(shopId, WARD).paid, 10900000, "22003 -> 10.9m at " + shopId);
    }
    // Every coin shop that sells any of the four forms charges at least the Edgeville price.
    for (const [sid, s] of ShopManager.shopsById) {
      if (String(s.definition.getCurrency()).toUpperCase() !== "COINS") continue;
      for (const [id, price] of [[DFS, DFS_PRICE], [DFS_CHARGED, DFS_PRICE], [WARD, WARD_PRICE], [WARD_CHARGED, WARD_PRICE]]) {
        if (!s.originalAmounts?.has(id)) continue;
        const charged = Number(s.itemPrices.get(id) ?? 0) || value(id);
        assert.ok(charged >= price, "coin shop " + sid + " charges " + charged + " for " + id + ", at least " + price);
      }
    }
    // Selling any form to shop 14 itself never pays more than its raised price.
    for (const id of [DFS_CHARGED, WARD_CHARGED, DFS, WARD]) {
      const r = sell(PK_ARMOR, id);
      if (r.sold) assert.ok(r.paid < (id === WARD || id === WARD_CHARGED ? WARD_PRICE : DFS_PRICE), id + " sold to 14 pays " + r.paid);
    }
  });
});

test("ValShopExpansionsAndBuyback config declaration validates with no problems", () => {
  const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
  const entries = Object.entries(Plugin.config ?? {});
  assert.ok(entries.length >= 1, "declares its switch");
  for (const [key, decl] of entries) assert.deepEqual(validateDeclaration(key, decl), [], key);
});

// Val (t1073u): "yes" - add the uncharged Toxic staff (12902) to the 12m named price overrides, so freshly
// uncharged drops sell back for 11,900,000 instead of the cache value (1,000,006) minus 100,000.
const TOXIC_UNCHARGED = 12902;
const TOXIC_UNCHARGED_NOTED = 12903;
const TOXIC_CHARGED = 12904;
const TOXIC_PRICE = 12000000;
const Vannaka = require("../plugins/npcs/ValVannakaWeapons.plugin");

test("Toxic staff (uncharged) 12902 and noted 12903 sell back for 11,900,000; charged 12904 stays 11,900,000; no flip (Val t1073u)", () => {
  withConfig({ [SWITCH]: true, [Vannaka._test.SWITCH]: true }, () => {
    T.apply();
    Vannaka._test.addStock(); // Vannaka's Edgeville Melee Shop 40 stocks the charged 12904 at 12,000,000
    ShopManager.open(player(), 40, true);
    T.syncEdgevillePrices(true);

    assert.equal(ItemDefinition.forId(TOXIC_UNCHARGED).getName(), "Toxic staff (uncharged)");
    assert.equal(ItemDefinition.forId(TOXIC_UNCHARGED_NOTED).isNoted(), true, "12903 is the noted form");
    assert.equal(ItemDefinition.forId(TOXIC_UNCHARGED_NOTED).unNote(), TOXIC_UNCHARGED, "12903 unnotes to 12902");
    assert.equal(T.NAMED_PRICE_OVERRIDES.get(TOXIC_UNCHARGED), TOXIC_PRICE);
    assert.equal(T.NAMED_PRICE_OVERRIDES.has(TOXIC_CHARGED), false, "12904 needs no override: shops 7, 13 and 40 stock it at 12m");
    assert.equal(T.referencePrice(TOXIC_UNCHARGED), TOXIC_PRICE);
    assert.equal(T.referencePrice(TOXIC_CHARGED), TOXIC_PRICE);

    for (const shopId of [GENERAL, 1005, 40, 41, 42, 43, 44, 45, 46]) {
      for (const id of [TOXIC_UNCHARGED, TOXIC_UNCHARGED_NOTED, TOXIC_CHARGED]) {
        const r = sell(shopId, id);
        assert.equal(r.sold, true, id + " sold to " + shopId + ": " + r.messages.join(" / "));
        assert.equal(r.paid, 11900000, id + " pays 12m - 100k at " + shopId);
      }
    }

    // Every buyback shop that takes them pays the same 11,900,000 (quest/Fremennik-locked stores refuse the probe player).
    let checked = 0;
    for (const [shopId] of ShopManager.shopsById) {
      if (!T.isBuybackShop(shopId)) continue;
      for (const id of [TOXIC_UNCHARGED, TOXIC_UNCHARGED_NOTED, TOXIC_CHARGED]) {
        const r = sell(shopId, id);
        if (!r.sold) continue;
        assert.equal(r.paid, 11900000, id + " pays 11,900,000 at buyback shop " + shopId);
        checked++;
      }
    }
    assert.ok(checked >= 3 * 60, "checked most buyback shops: " + checked);

    // Shops 7 and 13 sell the charged 12904 and buy it back for 10,200,000; they refuse the uncharged forms.
    // Shop 48 (Endgame) refuses all three.
    for (const shopId of [7, 13]) {
      assert.equal(sell(shopId, TOXIC_CHARGED).paid, 10200000, "12904 sold to " + shopId);
      for (const id of [TOXIC_UNCHARGED, TOXIC_UNCHARGED_NOTED]) assert.equal(sell(shopId, id).sold, false, id + " refused by " + shopId);
    }
    for (const id of [TOXIC_UNCHARGED, TOXIC_UNCHARGED_NOTED, TOXIC_CHARGED]) {
      assert.equal(sell(48, id).sold, false, id + " refused by Endgame shop 48");
    }

    // No flip: only the charged 12904 is sold by shops, and every coin shop charges at least 12,000,000 for it
    // (Magic Weapon Shop 7 and PK Weapon Shop 13 are synced to Vannaka's 12m), above the 11,900,000 buyback.
    const sellers = [];
    for (const [sid, s] of ShopManager.shopsById) {
      if (String(s.definition.getCurrency()).toUpperCase() !== "COINS") continue;
      for (const id of [TOXIC_UNCHARGED, TOXIC_UNCHARGED_NOTED]) {
        assert.ok(!s.originalAmounts?.has(id), "coin shop " + sid + " does not sell uncharged " + id);
      }
      for (const id of [TOXIC_CHARGED]) {
        if (!s.originalAmounts?.has(id)) continue;
        sellers.push(sid);
        const charged = Number(s.itemPrices.get(id) ?? 0) || value(id);
        assert.ok(charged >= TOXIC_PRICE, "coin shop " + sid + " charges " + charged + " for 12904, at least 12m");
      }
    }
    assert.deepEqual(sellers.sort((a, b) => a - b), [7, 13, 40], "12904 is sold by shops 7, 13 and 40");
  });
});

test("rare boss & raid drop buyback overrides pay fair prices with zero shop flip loops", () => {
  on(() => {
    T.apply();
    for (const sid of [40, 41, 42, 45, 46, 48]) ShopManager.open(player(), sid, true);
    T.syncEdgevillePrices(true);

    const expected = [
      [21043, "Kodai insignia", 24_900_000],
      [21034, "Dexterous prayer scroll", 12_900_000],
      [21079, "Arcane prayer scroll", 2_900_000],
      [21000, "Twisted buckler", 7_900_000],
      [25859, "Enhanced crystal weapon seed", 84_900_000],
      [23956, "Crystal armour seed", 4_900_000],
      [20724, "Imbued heart", 49_900_000],
      [26376, "Torva full helm (damaged)", 149_900_000],
      [26378, "Torva platebody (damaged)", 129_900_000],
      [26380, "Torva platelegs (damaged)", 79_900_000],
      [26372, "Nihil horn", 249_900_000],
      [31088, "Avernic treads", 139_900_000],
      [12819, "Elysian sigil", 499_900_000],
      [12827, "Arcane sigil", 94_900_000],
      [12823, "Spectral sigil", 14_900_000],
      [22966, "Hydra's claw", 39_900_000],
      [13231, "Primordial crystal", 13_900_000],
      [19529, "Zenyte shard", 12_900_000],
      [27614, "Venator shard", 15_900_000],
      [12924, "Toxic blowpipe (empty)", 6_900_000],
      [12926, "Toxic blowpipe", 6_900_000],
      [29580, "Tormented synapse", 29_900_000],
      [27687, "Voidwaker gem", 24_900_000],
      [28919, "Tonalztics of Ralos (uncharged)", 149_900_000],
      [6737, "Berserker ring", 2_900_000],
      [22547, "Craw's bow (u)", 10_900_000],
      [11335, "Dragon full helm", 39_900_000],
      [22100, "Dragon metal slice", 49_900_000],
      [19553, "Amulet of torture", 13_900_000],
      [19547, "Necklace of anguish", 13_900_000],
    ];
    for (const [id, name, expectedPaid] of expected) {
      assert.equal(ItemDefinition.forId(id)?.getName(), name, `item ${id} name`);
      const r = sell(GENERAL, id);
      assert.equal(r.sold, true, `${name} (${id}) sold: ${r.messages.join(" / ")}`);
      assert.equal(r.paid, expectedPaid, `${name} (${id}) buyback`);
    }

    // Verify ZERO flip loop across every coin shop for every NAMED_PRICE_OVERRIDES item
    for (const [id] of T.NAMED_PRICE_OVERRIDES) {
      const lowest = T.lowestShopBuyPrice(id);
      if (lowest != null) {
        const buyback = T.ladderSellPrice(T.referencePrice(id));
        assert.ok(buyback < lowest, `item ${id}: buyback ${buyback} must be strictly below lowest coin shop buy price ${lowest}`);
      }
    }
  });
});
