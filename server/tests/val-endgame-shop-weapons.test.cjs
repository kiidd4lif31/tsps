// Run after the TS build: node --test tests/val-endgame-shop-weapons.test.cjs
// Val (MAR-153): Endgame Armour Shop (48) sells Zaryte crossbow (26374) and Soulreaper axe (28338) at 300,000,000 gp
// each; Elven Crystal Merchant (46) sells Bow of Faerdhinen (c) (25867) instead of Bow of Faerdhinen (25865) at
// 120,000,000 gp. Runtime-only stock behind "Val:endgameShopWeapons" (off under node --test unless turned on).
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

test("item IDs: 28338 is the tradeable equippable Soulreaper axe, 26374 Zaryte crossbow, 25867 Bow of Faerdhinen (c)", () => {
  assert.equal(ItemDefinition.forId(SOULREAPER).getName(), "Soulreaper axe");
  assert.equal(ItemDefinition.forId(SOULREAPER).isNoted(), false);
  assert.equal(CacheDefinitions.getItem(SOULREAPER).wearPos, 3, "28338 is equippable");
  assert.equal(CacheDefinitions.getItem(SOULREAPER).isTradable, true, "28338 is the tradeable axe");
  assert.equal(CacheDefinitions.getItem(25484).isTradable, false, "25484 is the untradeable Check form");
  assert.equal(ItemDefinition.forId(ZARYTE).getName(), "Zaryte crossbow");
  assert.equal(ItemDefinition.forId(ZARYTE).isNoted(), false);
  assert.equal(CacheDefinitions.getItem(ZARYTE).wearPos, 3);
  assert.equal(ItemDefinition.forId(BOW_C).getName(), "Bow of Faerdhinen (c)");
  assert.equal(ItemDefinition.forId(BOW_C).isNoted(), false);
  assert.equal(CacheDefinitions.getItem(BOW_C).wearPos, 3);
  const p = player();
  for (const id of [ZARYTE, SOULREAPER, BOW_C]) {
    assert.equal(PluginManager.emitCanEquip(p, new Item(id, 1)), null, `no equip lock on ${id}`);
  }
});

test("the switch is off under node --test, on for the live server, and follows explicit config", () => {
  assert.equal(EndgameArmourShop._test.WEAPONS_SWITCH, SWITCH);
  assert.equal(EndgameArmourShop._test.isWeaponsEnabled(), false);
  withConfig({ [SWITCH]: true }, () => assert.equal(EndgameArmourShop._test.isWeaponsEnabled(), true));
  withConfig({ [SWITCH]: false }, () => assert.equal(EndgameArmourShop._test.isWeaponsEnabled(), false));
  assert.equal(read("world.json").plugins?.[SWITCH], undefined, "unset in world.json");
  // custom-shops.json is untouched: shop 48 still lists 17 armour pieces, shop 46 still lists 25865.
  assert.equal(read("custom-shops.json").find((s) => s.id === SHOP).originalStock.length, 17);
  assert.ok(read("custom-shops.json").find((s) => s.id === CRYSTAL_SHOP).originalStock.some((r) => r.id === BOW));
});

test("switch off: shops 48 and 46 keep their original stock", () => {
  EndgameArmourShop._test.applyWeaponStock();
  assert.ok(!order(SHOP).includes(ZARYTE) && !order(SHOP).includes(SOULREAPER));
  assert.ok(order(CRYSTAL_SHOP).includes(BOW) && !order(CRYSTAL_SHOP).includes(BOW_C));
});

test("switch on: shop 48 adds Zaryte crossbow and Soulreaper axe at 300m, unlimited; shop 46 swaps in Bow of Faerdhinen (c)", () => {
  withConfig({ [SWITCH]: true }, () => {
    const before48 = [...order(SHOP)];
    const crystalBefore = [...order(CRYSTAL_SHOP)];
    const bowSlot = crystalBefore.indexOf(BOW);
    EndgameArmourShop._test.onShopOpened({ shopId: SHOP });
    EndgameArmourShop._test.onShopOpened({ shopId: CRYSTAL_SHOP });

    const s48 = ShopManager.shopsById.get(SHOP);
    assert.deepEqual(s48.order, [...before48, ZARYTE, SOULREAPER], "weapons appended after the armour");
    for (const id of [ZARYTE, SOULREAPER]) {
      assert.equal(s48.itemPrices.get(id), 300000000, `price of ${id}`);
      assert.equal(s48.originalAmounts.get(id), UNLIMITED, `unlimited ${id}`);
      assert.equal(s48.stock.get(id), UNLIMITED, `stock ${id}`);
      assert.equal(s48.itemRestockTicks.get(id), 100, `restock ${id}`);
    }

    const s46 = ShopManager.shopsById.get(CRYSTAL_SHOP);
    const expected = [...crystalBefore];
    expected[bowSlot] = BOW_C;
    assert.deepEqual(s46.order, expected, "25867 takes 25865's slot");
    assert.equal(s46.originalAmounts.has(BOW), false);
    assert.equal(s46.itemPrices.get(BOW_C), 120000000);
    assert.equal(s46.originalAmounts.get(BOW_C), UNLIMITED);
    assert.equal(s46.stock.get(BOW_C), UNLIMITED);

    // Idempotent.
    EndgameArmourShop._test.applyWeaponStock();
    assert.deepEqual(s48.order, [...before48, ZARYTE, SOULREAPER]);
    assert.deepEqual(s46.order, expected);
  });
});

test("switch on: buying the new weapons takes exact coins and refuses when 1 gp short", () => {
  withConfig({ [SWITCH]: true }, () => {
    for (const [shopId, id, price] of [[SHOP, ZARYTE, 300000000], [SHOP, SOULREAPER, 300000000], [CRYSTAL_SHOP, BOW_C, 120000000]]) {
      const p = player(price + 7);
      assert.equal(ShopManager.open(p, shopId, true), true, `shop ${shopId} opens`);
      buy(p, shopId, id);
      assert.equal(count(p, id), 1, `bought ${id}: ` + p.messages.join(" | "));
      assert.equal(count(p, COINS), 7, `paid ${price} for ${id}`);

      const poor = player(price - 1);
      ShopManager.open(poor, shopId, true);
      buy(poor, shopId, id);
      assert.equal(count(poor, id), 0, `${id} refused`);
      assert.equal(count(poor, COINS), price - 1);
    }
    // The uncorrupted bow is no longer sold by shop 46.
    assert.equal(order(CRYSTAL_SHOP).includes(BOW), false);
    // Existing armour is still sold.
    const p = player(40000007);
    ShopManager.open(p, SHOP, true);
    buy(p, SHOP, 11832);
    assert.equal(count(p, 11832), 1, "Bandos chestplate still sold");
  });
});

test("shop 48 buyback: with buyback on, the new weapons (and noted forms) sell back at exactly 300m; others still refused", () => {
  withConfig({ [SWITCH]: true, [BUYBACK_SWITCH]: true }, () => {
    for (const id of [ZARYTE, SOULREAPER]) {
      const def = ItemDefinition.forId(id);
      const note = def.getNoteId();
      const forms = note > 0 && note !== id && ItemDefinition.forId(note).isNoted() ? [id, note] : [id];
      for (const sellId of forms) {
        const p = player(0);
        p.getInventory().add(new Item(sellId, 1), false);
        ShopManager.open(p, SHOP, true);
        const quoted = value(p, sellId);
        assert.match(quoted ?? "", /shop will buy for/, `${sellId} value: ${quoted}`);
        sell(p, sellId);
        assert.equal(count(p, sellId), 0, `${sellId} sold back`);
        assert.equal(count(p, COINS), 300000000, `${sellId} paid 300m`);
      }
    }
    const p = player(0);
    p.getInventory().add(new Item(379, 1), false);
    ShopManager.open(p, SHOP, true);
    sell(p, 379);
    assert.equal(count(p, 379), 1, "lobster refused");
  });
  withConfig({ [SWITCH]: true }, () => {
    for (const id of [ZARYTE, SOULREAPER]) {
      const p = player(0);
      p.getInventory().add(new Item(id, 1), false);
      ShopManager.open(p, SHOP, true);
      sell(p, id);
      assert.equal(count(p, id), 1, `${id} kept while buyback is off`);
      assert.equal(count(p, COINS), 0);
    }
  });
});

test("shop 46 never buys back Bow of Faerdhinen (c), other bow forms, or Blade of Saeldor (c)", () => {
  for (const live of [false, true]) {
    withConfig(live ? { [SWITCH]: true } : {}, () => {
      for (const id of [BOW, BOW_C, 25862, 25884, 25886, 25896, 27187, 33021, 24551]) {
        const req = { shopId: CRYSTAL_SHOP, itemId: id, sellable: true };
        EndgameArmourShop._test.refuseBuyback(req);
        assert.equal(req.sellable, false, `plugin refuses ${id} at shop 46 (live=${live})`);

        const p = player(0);
        p.getInventory().add(new Item(id, 1), false);
        ShopManager.open(p, CRYSTAL_SHOP, true);
        sell(p, id);
        assert.equal(count(p, id), 1, `${id} stays in inventory`);
        assert.equal(count(p, COINS), 0, `no coins for ${id}`);
      }
      // Other shops are unaffected by the shop 46 rule.
      const req = { shopId: 43, itemId: BOW_C, sellable: true };
      EndgameArmourShop._test.refuseBuyback(req);
      assert.equal(req.sellable, true);
    });
  }
});

test("definition stock of shops 46 and 48 is unchanged", () => {
  assert.equal(ShopDefinition.forId(SHOP).getOriginalStock().length, 17);
  assert.ok(ShopDefinition.forId(CRYSTAL_SHOP).getOriginalStock().some((r) => r.id === BOW));
});
