// Run after `yarn build`: node --test tests/shop-consumables-unlimited.test.cjs
//
// Val's shop rules (ShopStockRules): in every NPC shop, food, potions, drinks, arrows, runes, ammo and
// thrown ammo have unlimited stock and, when unstackable and bought more than one at a time, come as
// notes; armour has unlimited stock and is always bought unnoted. The Amulet of accuracy is added to
// the Edgeville Ranged Shop (42) with unlimited stock. No shop pays more for such an item than it can
// be bought for without limit, so unlimited stock cannot be turned into gold.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Rules = require("../dist/game/model/container/shop/ShopStockRules");

const COINS = 995;
const LOBSTER = 379, LOBSTER_NOTE = 380;
const PRAYER_POTION = 2434, PRAYER_POTION_NOTE = 2435;
const RUNE_ARROW = 892, LAW_RUNE = 563;
const RUNE_PLATEBODY = 1127, RUNE_PLATEBODY_NOTE = 1128;
const GREEN_DHIDE_BODY = 1135;
const RUNE_SCIMITAR = 1333;
const AMULET_OF_ACCURACY = 1478;
const EDGEVILLE_RANGED = 42, EDGEVILLE_MELEE = 40, EDGEVILLE_MAGIC = 41, EDGEVILLE_FOOD = 43, SKILLING = 44;
const UNLIMITED = Rules.UNLIMITED_STOCK;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  require("../plugins/items/ItemDefinitionLoader.plugin").register({ log() {}, onPlayerLogin() {}, registerContentEndpoint() {} });
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});

function player(coins = 100_000_000) {
  const p = new Player(null);
  p.setUsername(`bulk${Math.floor(Math.random() * 1e6)}`);
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

function stockOf(shopId, itemId) {
  return ShopManager.shopsById.get(shopId).stock.get(itemId) ?? 0;
}

function displaySlot(p, shopId, itemId) {
  const stock = ShopManager.getOpenShop(p).stock;
  return stock.findIndex((entry) => entry.itemId === itemId);
}

function buy(p, shopId, itemId, option, buttonNum = 0) {
  const slot = displaySlot(p, shopId, itemId);
  assert.ok(slot >= 0, `${itemId} is on display in shop ${shopId}`);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum, option, slot: slot + 1, itemId,
  });
}

function sell(p, itemId, option = "Sell 50") {
  const slot = p.getInventory().getItems().findIndex((item) => item?.getId() === itemId);
  assert.ok(slot >= 0, `${itemId} is in the inventory`);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option, slot, itemId,
  });
}

const count = (p, id) => p.getInventory().getAmount(id);

test("items are sorted by their definitions", () => {
  assert.equal(ItemDefinition.forId(AMULET_OF_ACCURACY).getName(), "Amulet of accuracy");
  assert.equal(Rules.shopStockRule(LOBSTER).category, "food");
  assert.equal(Rules.shopStockRule(PRAYER_POTION).category, "potion");
  assert.equal(Rules.shopStockRule(RUNE_ARROW).category, "ammo");
  assert.equal(Rules.shopStockRule(LAW_RUNE).category, "rune");
  assert.equal(Rules.shopStockRule(RUNE_PLATEBODY).category, "armour");
  assert.equal(Rules.shopStockRule(GREEN_DHIDE_BODY).category, "armour");
  assert.equal(Rules.shopStockRule(RUNE_PLATEBODY).noted, false, "armour is never noted");
  assert.equal(Rules.shopStockRule(RUNE_SCIMITAR), null, "weapons are not included");
  assert.equal(Rules.shopStockRule(AMULET_OF_ACCURACY), null, "jewellery is not included by category");
  assert.equal(Rules.notedDelivery(LOBSTER), LOBSTER_NOTE);
  assert.equal(Rules.notedDelivery(PRAYER_POTION), PRAYER_POTION_NOTE);
  assert.equal(Rules.notedDelivery(RUNE_PLATEBODY), -1);
  assert.equal(Rules.notedDelivery(RUNE_ARROW), -1, "stackable ammo needs no note");
});

test("every shop's own stock of food, potions, ammo, runes and armour is unlimited; other stock is unchanged", () => {
  let unlimited = 0;
  for (const definition of ShopDefinition.all()) {
    const shopId = definition.getId();
    // A shop may list an item twice (Paramaya Inn lists the 619 ticket twice); the runtime sums the rows.
    const listed = new Map();
    for (const row of definition.getOriginalStock()) listed.set(row.id, (listed.get(row.id) ?? 0) + row.amount);
    for (const entry of [...listed].map(([id, amount]) => ({ id, amount }))) {
      const runtime = ShopManager.shopsById.get(shopId).originalAmounts.get(entry.id);
      if (entry.amount > 0 && Rules.hasUnlimitedStock(shopId, entry.id)) {
        assert.ok(runtime >= UNLIMITED, `${definition.getName()} ${entry.id}`);
        assert.ok(runtime <= Math.max(UNLIMITED, entry.amount), `${definition.getName()} ${entry.id} not inflated twice`);
        unlimited++;
      } else {
        assert.equal(runtime, entry.amount, `${definition.getName()} ${entry.id} keeps its stock`);
      }
    }
  }
  assert.ok(unlimited > 1000, `unlimited rows: ${unlimited}`);
  // Edgeville shops: ammo and armour unlimited, weapons and the skilling shop's tools unchanged.
  assert.ok(stockOf(EDGEVILLE_RANGED, RUNE_ARROW) >= UNLIMITED);
  assert.ok(stockOf(EDGEVILLE_RANGED, GREEN_DHIDE_BODY) >= UNLIMITED - 100_000);
  assert.ok(stockOf(EDGEVILLE_MELEE, RUNE_PLATEBODY) >= UNLIMITED - 100_000);
  // Val (MAR-77): every weapon in Vannaka's Edgeville Melee Shop (40) now has unlimited stock.
  assert.ok(stockOf(EDGEVILLE_MELEE, RUNE_SCIMITAR) >= UNLIMITED, "rune scimitar unlimited at Vannaka");
  assert.ok(stockOf(EDGEVILLE_MAGIC, LAW_RUNE) >= UNLIMITED - 100_000);
  assert.ok(stockOf(EDGEVILLE_FOOD, LOBSTER) >= UNLIMITED - 100_000);
  const axe = ShopDefinition.forId(SKILLING).getOriginalStock().find((r) => r.id === 1359);
  assert.equal(stockOf(SKILLING, 1359), axe.amount, "rune axe in the skilling shop");
});

test("buying food: one comes unnoted, several come as notes, and the stock does not run down", () => {
  const p = player();
  ShopManager.open(p, EDGEVILLE_FOOD);
  buy(p, EDGEVILLE_FOOD, LOBSTER, "Buy 1");
  assert.equal(count(p, LOBSTER), 1);
  assert.equal(count(p, LOBSTER_NOTE), 0);

  buy(p, EDGEVILLE_FOOD, LOBSTER, "Buy 10");
  assert.equal(count(p, LOBSTER), 1);
  assert.equal(count(p, LOBSTER_NOTE), 10);

  buy(p, EDGEVILLE_FOOD, LOBSTER, "Buy 50");
  assert.equal(count(p, LOBSTER_NOTE), 60);

  // Buy X: op 6 asks for an amount.
  buy(p, EDGEVILLE_FOOD, LOBSTER, "Buy X", 6);
  assert.deepEqual(p.prompts, ["How many would you like to buy?"]);
  p.getEnteredAmountAction().execute(200);
  assert.equal(count(p, LOBSTER_NOTE), 260);
  assert.equal(count(p, LOBSTER), 1);

  buy(p, EDGEVILLE_FOOD, PRAYER_POTION, "Buy 5");
  assert.equal(count(p, PRAYER_POTION_NOTE), 5);
  assert.equal(count(p, PRAYER_POTION), 0);

  assert.ok(stockOf(EDGEVILLE_FOOD, LOBSTER) >= UNLIMITED - 100_000);
  for (let i = 0; i < 20; i++) buy(p, EDGEVILLE_FOOD, LOBSTER, "Buy 50");
  assert.ok(stockOf(EDGEVILLE_FOOD, LOBSTER) >= UNLIMITED - 100_000, "stock stays unlimited");
  assert.ok(ShopManager.getOpenShop(p).stock.find((e) => e.itemId === LOBSTER).amount >= UNLIMITED - 100_000);
});

test("stackable ammo and runes are bought in bulk and never run out", () => {
  const p = player();
  ShopManager.open(p, EDGEVILLE_RANGED);
  buy(p, EDGEVILLE_RANGED, RUNE_ARROW, "Buy 50");
  assert.equal(count(p, RUNE_ARROW), 50);
  for (let i = 0; i < 40; i++) buy(p, EDGEVILLE_RANGED, RUNE_ARROW, "Buy 50");
  assert.equal(count(p, RUNE_ARROW), 2050);
  assert.ok(stockOf(EDGEVILLE_RANGED, RUNE_ARROW) >= UNLIMITED - 100_000);
  ShopManager.open(p, EDGEVILLE_MAGIC);
  buy(p, EDGEVILLE_MAGIC, LAW_RUNE, "Buy 50");
  assert.equal(count(p, LAW_RUNE), 50);
  assert.ok(stockOf(EDGEVILLE_MAGIC, LAW_RUNE) >= UNLIMITED - 100_000);
});

test("armour has unlimited stock and is delivered unnoted, however many are bought", () => {
  const p = player();
  ShopManager.open(p, EDGEVILLE_MELEE);
  buy(p, EDGEVILLE_MELEE, RUNE_PLATEBODY, "Buy 5");
  assert.equal(count(p, RUNE_PLATEBODY), 5);
  assert.equal(count(p, RUNE_PLATEBODY_NOTE), 0);
  buy(p, EDGEVILLE_MELEE, RUNE_PLATEBODY, "Buy 10");
  assert.equal(count(p, RUNE_PLATEBODY), 15);
  assert.equal(count(p, RUNE_PLATEBODY_NOTE), 0);
  assert.ok(stockOf(EDGEVILLE_MELEE, RUNE_PLATEBODY) >= UNLIMITED - 100_000);
  // A weapon in the same shop keeps its stock and runs down.
  const before = stockOf(EDGEVILLE_MELEE, RUNE_SCIMITAR);
  buy(p, EDGEVILLE_MELEE, RUNE_SCIMITAR, "Buy 1");
  assert.equal(stockOf(EDGEVILLE_MELEE, RUNE_SCIMITAR), before - 1);

  ShopManager.open(p, EDGEVILLE_RANGED);
  buy(p, EDGEVILLE_RANGED, GREEN_DHIDE_BODY, "Buy 10");
  assert.equal(count(p, GREEN_DHIDE_BODY), 10);
  assert.equal(count(p, ItemDefinition.forId(GREEN_DHIDE_BODY).getNoteId()), 0);
  assert.ok(stockOf(EDGEVILLE_RANGED, GREEN_DHIDE_BODY) >= UNLIMITED - 100_000);
});

test("the Edgeville Ranged Shop sells the Amulet of accuracy, unlimited and unnoted", () => {
  const entry = ShopDefinition.forId(EDGEVILLE_RANGED).getOriginalStock().find((row) => row.id === AMULET_OF_ACCURACY);
  assert.ok(entry, "shop 42 stocks the amulet");
  assert.equal(entry.price, 945);
  assert.ok(stockOf(EDGEVILLE_RANGED, AMULET_OF_ACCURACY) >= UNLIMITED);
  const p = player();
  ShopManager.open(p, EDGEVILLE_RANGED);
  const coins = count(p, COINS);
  buy(p, EDGEVILLE_RANGED, AMULET_OF_ACCURACY, "Buy 5");
  assert.equal(count(p, AMULET_OF_ACCURACY), 5);
  assert.equal(count(p, 1479), 0, "not noted");
  assert.equal(coins - count(p, COINS), 5 * 945);
});

test("selling noted food back works, and buying then selling cannot make gold", () => {
  const general = ShopDefinition.all().find((s) => s.getName() === "Edgeville General Store").getId();
  for (const shopId of [EDGEVILLE_FOOD, general, 0]) {
    const p = player(10_000_000);
    ShopManager.open(p, EDGEVILLE_FOOD);
    buy(p, EDGEVILLE_FOOD, LOBSTER, "Buy 50");
    assert.equal(count(p, LOBSTER_NOTE), 50);
    ShopManager.open(p, shopId);
    const before = count(p, COINS);
    sell(p, LOBSTER_NOTE, "Sell 50");
    assert.equal(count(p, LOBSTER_NOTE), 0, `the notes are sold to shop ${shopId}`);
    // Bought 50 for their price; selling them back pays less.
    const lobsterPrice = ShopDefinition.forId(EDGEVILLE_FOOD).getOriginalStock().find((r) => r.id === LOBSTER).price;
    assert.ok(count(p, COINS) - before < 50 * lobsterPrice, `no profit at shop ${shopId}`);
  }
});

test("no coin shop pays more for an unlimited item than the cheapest unlimited shop charges", () => {
  const shops = [...ShopManager.shopsById.values()].filter((s) => String(s.definition.getCurrency()) === "COINS");
  const cheapest = new Map();
  for (const shop of shops) {
    const id = shop.definition.getId();
    for (const [itemId, original] of shop.originalAmounts) {
      if (original < UNLIMITED || !Rules.hasUnlimitedStock(id, itemId)) continue;
      const price = ShopManager.shopCharge(shop, ItemDefinition.forId(itemId));
      if (price > 0) cheapest.set(itemId, Math.min(cheapest.get(itemId) ?? Infinity, price));
    }
  }
  assert.ok(cheapest.size > 500);
  let checked = 0;
  for (const shop of shops) {
    for (const [itemId, price] of cheapest) {
      if (!ShopManager.buysItem(shop, itemId)) continue;
      const paid = ShopManager.sellPrice(shop, ItemDefinition.forId(itemId), null, 0);
      assert.ok(paid < price || price <= 1, `${shop.definition.getName()} pays ${paid} for ${itemId} bought for ${price}`);
      checked++;
    }
  }
  assert.ok(checked > 1000);

  // Round trip through the Edgeville shops and a general store: armour, ammo and runes.
  const general = ShopDefinition.all().find((s) => s.getName() === "Edgeville General Store").getId();
  for (const [from, itemId] of [[EDGEVILLE_MELEE, RUNE_PLATEBODY], [EDGEVILLE_RANGED, RUNE_ARROW], [EDGEVILLE_MAGIC, LAW_RUNE]]) {
    const p = player(50_000_000);
    const start = count(p, COINS);
    ShopManager.open(p, from);
    buy(p, from, itemId, "Buy 10");
    ShopManager.open(p, general);
    sell(p, itemId, "Sell 50");
    assert.equal(count(p, itemId), 0, "sold to the general store");
    ShopManager.open(p, from);
    buy(p, from, itemId, "Buy 10");
    sell(p, itemId, "Sell 50");
    assert.ok(count(p, COINS) <= start, `round trip of ${itemId} does not profit`);
  }
});
