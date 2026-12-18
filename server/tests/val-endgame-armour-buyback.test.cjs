// Run after the TS build: node --test tests/val-endgame-armour-buyback.test.cjs
// Val: the Endgame Armour Shop (48) buys back every item it stocks (and its noted form) for exactly its own
// buy price, 100%. Switch "Val:endgameArmourBuyback": off under node --test unless a test turns it on.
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
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");

const EndgameArmourShop = require("../plugins/npcs/ValEndgameArmourShop.plugin");

const COINS = 995;
const SHOP = 48;
const CRYSTAL_SHOP = 46;
const MAX_STACK = 2147483647;
const SWITCH = "Val:endgameArmourBuyback";

/** Exact item IDs and shop 48 prices in coins. */
const ITEMS = [
  ["Torva full helm", 26382, 1000000000],
  ["Torva platebody", 26384, 1000000000],
  ["Torva platelegs", 26386, 1000000000],
  ["Oathplate helm", 30750, 300000000],
  ["Oathplate chest", 30753, 300000000],
  ["Oathplate legs", 30756, 300000000],
  ["Ancestral hat", 21018, 150000000],
  ["Ancestral robe top", 21021, 150000000],
  ["Ancestral robe bottom", 21024, 150000000],
  ["Masori mask (f)", 27235, 125000000],
  ["Masori body (f)", 27238, 125000000],
  ["Masori chaps (f)", 27241, 125000000],
  ["Bandos chestplate", 11832, 40000000],
  ["Bandos tassets", 11834, 40000000],
  ["Virtus mask", 26241, 80000000],
  ["Virtus robe top", 26243, 90000000],
  ["Virtus robe bottom", 26245, 80000000],
];
const NOT_STOCKED = [["Lobster", 379], ["Rune platebody", 1127], ["Dragon claws", 13652], ["Blade of Saeldor (c)", 24551]];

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

function live(on, fn) {
  overrides = on ? { [SWITCH]: true } : {};
  try { return fn(); } finally { overrides = {}; }
}

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`buyback${Math.floor(Math.random() * 1e6)}`);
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

function value(p, id) {
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Value", slot: slotOf(p, id), itemId: id,
  });
  return p.messages.at(-1);
}

function sell(p, id, option = "Sell 1") {
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option, slot: slotOf(p, id), itemId: id,
  });
}

const commas = (n) => n.toLocaleString("en-US");

function forms(id) {
  const def = ItemDefinition.forId(id);
  const note = def.getNoteId();
  return note > 0 && note !== id && ItemDefinition.forId(note).isNoted() ? [id, note] : [id];
}

test("the switch is off under node --test and follows an explicit config value", () => {
  assert.equal(EndgameArmourShop._test.BUYBACK_SWITCH, SWITCH);
  assert.equal(EndgameArmourShop._test.isBuybackEnabled(), false);
  live(true, () => assert.equal(EndgameArmourShop._test.isBuybackEnabled(), true));
  overrides = { [SWITCH]: false };
  try { assert.equal(EndgameArmourShop._test.isBuybackEnabled(), false); } finally { overrides = {}; }
});

test("switch off: shop 48 still buys nothing back", () => {
  for (const [name, id] of ITEMS) {
    for (const sellId of forms(id)) {
      const p = player(0);
      p.getInventory().add(new Item(sellId, 1), false);
      ShopManager.open(p, SHOP, true);
      sell(p, sellId);
      assert.equal(count(p, sellId), 1, `${name} (${sellId}) stays`);
      assert.equal(count(p, COINS), 0, `no coins for ${name}`);
    }
  }
});

test("switch on: every shop 48 item (and note) is valued and bought back at exactly 100% of its shop 48 price", () => {
  live(true, () => {
    const stock = ShopDefinition.forId(SHOP).getOriginalStock();
    assert.equal(stock.length, ITEMS.length);
    for (const [name, id, price] of ITEMS) {
      assert.equal(stock.find((row) => row.id === id).price, price, `${name} shop price`);
      for (const sellId of forms(id)) {
        const p = player(0);
        p.getInventory().add(new Item(sellId, 1), false);
        ShopManager.open(p, SHOP, true);
        const quoted = value(p, sellId);
        assert.match(quoted, /shop will buy for/, `${name} (${sellId}) value: ${quoted}`);
        assert.ok(quoted.includes(`${commas(price)} coin`), `${name} (${sellId}) quoted ${quoted}, expected ${commas(price)}`);
        sell(p, sellId);
        assert.equal(count(p, sellId), 0, `${name} (${sellId}) sold`);
        assert.equal(count(p, COINS), price, `${name} (${sellId}) paid exactly ${price}`);
      }
    }
  });
});

test("switch on: selling several pays 100% each and leaves the unlimited stock alone", () => {
  live(true, () => {
    const shop = ShopManager.shopsById.get(SHOP);
    const before = shop.stock.get(11832);
    const p = player(0);
    p.getInventory().add(new Item(11832, 1), false);
    p.getInventory().add(new Item(11832, 1), false);
    p.getInventory().add(new Item(11832, 1), false);
    ShopManager.open(p, SHOP, true);
    sell(p, 11832, "Sell 5");
    assert.equal(count(p, 11832), 0);
    assert.equal(count(p, COINS), 3 * 40000000);
    assert.equal(shop.stock.get(11832), before, "stock unchanged");
  });
});

test("switch on: shop 48 refuses items it does not stock", () => {
  live(true, () => {
    for (const [name, id] of NOT_STOCKED) {
      const p = player(0);
      p.getInventory().add(new Item(id, 1), false);
      ShopManager.open(p, SHOP, true);
      const quoted = value(p, id);
      assert.doesNotMatch(quoted ?? "", /shop will buy for/, `${name} value: ${quoted}`);
      sell(p, id);
      assert.equal(count(p, id), 1, `${name} stays`);
      assert.equal(count(p, COINS), 0, `no coins for ${name}`);
    }
  });
});

test("switch on: shop 46 still refuses Blade of Saeldor (c)", () => {
  live(true, () => {
    const req = { shopId: CRYSTAL_SHOP, itemId: 24551, sellable: true };
    EndgameArmourShop._test.refuseBuyback(req);
    assert.equal(req.sellable, false);
  });
});

test("switch on: a sale that would push coins past 2,147,483,647 is refused and the item is kept", () => {
  live(true, () => {
    for (const [name, id, price] of ITEMS) {
      // Exactly one coin too many.
      const held = MAX_STACK - price + 1;
      const p = player(held);
      p.getInventory().add(new Item(id, 1), false);
      ShopManager.open(p, SHOP, true);
      sell(p, id);
      assert.equal(count(p, id), 1, `${name} kept on overflow`);
      assert.equal(count(p, COINS), held, `${name} coins unchanged on overflow`);

      // Exactly at the limit is fine.
      const exact = player(MAX_STACK - price);
      exact.getInventory().add(new Item(id, 1), false);
      ShopManager.open(exact, SHOP, true);
      sell(exact, id);
      assert.equal(count(exact, id), 0, `${name} sold at the limit`);
      assert.equal(count(exact, COINS), MAX_STACK, `${name} reaches the int32 limit`);
    }
    // Two Torva at once from 200,000,000 coins would overflow: nothing sold.
    const two = player(200000000);
    two.getInventory().add(new Item(26382, 1), false);
    two.getInventory().add(new Item(26382, 1), false);
    ShopManager.open(two, SHOP, true);
    sell(two, 26382, "Sell 5");
    assert.ok(count(two, 26382) >= 1, "at least the overflowing Torva kept");
    assert.equal(count(two, COINS) + count(two, 26382) * 1000000000, 200000000 + 2 * 1000000000, "coins + items conserved");
  });
});
