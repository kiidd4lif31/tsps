// Run after `yarn build`: node --test tests/val-goading-potion-shop.test.cjs
// Val: the ::shops Potion Shop (3) and the Edgeville Food, Potions & Supplies Shop (43, the Fishmonger)
// sell Goading potion(4) (30137) with unlimited stock.
const assert = require("node:assert/strict");
const fs = require("node:fs");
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
const { PluginManager } = require("../dist/plugins/PluginManager");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const POTION_SHOP = 3;
const EDGEVILLE_SUPPLIES = 43;
const EDGEVILLE_GOADING_PRICE = 59_059; // GE guide price, Shop 43's pricing style
const GOADING_4 = 30137;
const GOADING_4_NOTED = 30138;
const UNLIMITED = 2_000_000_000;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  require("../plugins/items/ItemDefinitionLoader.plugin").register({ log() {}, onPlayerLogin() {}, registerContentEndpoint() {} });
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});

function buyer(coins = UNLIMITED) {
  const p = new Player(null);
  p.setUsername("goadingbuyer" + Math.floor(Math.random() * 1e6));
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  p.getInventory().add(new Item(995, coins), false);
  return p;
}

function buyX(p, itemId, amount, shopId = POTION_SHOP) {
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display in shop " + shopId);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId,
  });
  assert.equal(p.prompts.at(-1), "How many would you like to buy?");
  p.getEnteredAmountAction().execute(amount);
}

const stockOf = (shopId, itemId) => ShopManager.shopsById.get(shopId).stock.get(itemId) ?? 0;

test("30137 is Goading potion(4)", () => {
  assert.equal(ItemDefinition.forId(GOADING_4).getName(), "Goading potion(4)");
});

test("Potion Shop (3) stocks Goading potion(4) unlimited", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === POTION_SHOP);
  assert.equal(shop.name, "Potion Shop");
  const row = shop.originalStock.find((entry) => entry.id === GOADING_4);
  assert.ok(row, "Goading potion(4) is in shop 3's stock list");
  assert.equal(row.amount, UNLIMITED);
  assert.equal(shop.originalStock.filter((entry) => entry.id === GOADING_4).length, 1, "listed once");
  assert.equal(ShopDefinition.forId(POTION_SHOP).getName(), "Potion Shop");
  const loaded = ShopDefinition.forId(POTION_SHOP).getOriginalStock().find((entry) => entry.id === GOADING_4);
  assert.ok(loaded, "loaded shop 3 has Goading potion(4)");
  assert.equal(loaded.amount, UNLIMITED);
  assert.equal(stockOf(POTION_SHOP, GOADING_4), UNLIMITED, "runtime stock is unlimited");
});

test("Edgeville Food, Potions & Supplies Shop (43) stocks Goading potion(4) unlimited, at the GE guide price", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === EDGEVILLE_SUPPLIES);
  assert.equal(shop.name, "Edgeville Food, Potions & Supplies Shop");
  const rows = shop.originalStock.filter((entry) => entry.id === GOADING_4);
  assert.equal(rows.length, 1, "Goading potion(4) is listed once in shop 43");
  assert.equal(rows[0].amount, UNLIMITED);
  assert.equal(rows[0].price, EDGEVILLE_GOADING_PRICE);
  assert.equal(read("item-guide-prices.json").data[String(GOADING_4)], EDGEVILLE_GOADING_PRICE, "price is the GE guide price");
  const loaded = ShopDefinition.forId(EDGEVILLE_SUPPLIES).getOriginalStock().find((entry) => entry.id === GOADING_4);
  assert.ok(loaded, "loaded shop 43 has Goading potion(4)");
  assert.equal(stockOf(EDGEVILLE_SUPPLIES, GOADING_4), UNLIMITED, "runtime stock is unlimited");
});

test("Goading potion(4) is buyable from the Edgeville shop (43) for coins and the stock never runs down", () => {
  const p = buyer();
  assert.equal(ShopManager.open(p, EDGEVILLE_SUPPLIES, true), true, "shop 43 opens");
  const coinsBefore = p.getInventory().getAmount(995);
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === GOADING_4);
  assert.ok(slot >= 0, "Goading potion(4) is on display in shop 43");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: GOADING_4,
  });
  assert.equal(p.getInventory().getAmount(GOADING_4), 1, "Buy 1 gives one Goading potion(4)");
  assert.equal(coinsBefore - p.getInventory().getAmount(995), EDGEVILLE_GOADING_PRICE, "Buy 1 costs the guide price");
  // 2,000,000,000 coins buy about 33,800 at 59,059 each, so buy 6 x 5,000.
  const BATCHES = 6;
  for (let i = 0; i < BATCHES; i++) {
    buyX(p, GOADING_4, 5_000, EDGEVILLE_SUPPLIES);
    assert.equal(stockOf(EDGEVILLE_SUPPLIES, GOADING_4), UNLIMITED, "stock stays unlimited");
  }
  assert.equal(p.getInventory().getAmount(GOADING_4_NOTED), 5_000 * BATCHES, "bought 200,000 Goading potion(4) as notes");
  const spent = coinsBefore - p.getInventory().getAmount(995);
  console.log("Goading potion(4) shop 43: paid " + spent + " for " + (1 + 5_000 * BATCHES));
});

test("Goading potion(4) is buyable from Potion Shop (3) for coins and the stock never runs down", () => {
  const p = buyer();
  assert.equal(ShopManager.open(p, POTION_SHOP, true), true, "shop 3 opens");
  const coinsBefore = p.getInventory().getAmount(995);
  // Buy 1 gives the unnoted potion.
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === GOADING_4);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: GOADING_4,
  });
  assert.equal(p.getInventory().getAmount(GOADING_4), 1, "Buy 1 gives one Goading potion(4)");
  // Potions bought more than one at a time come as notes, so Buy X delivers Goading potion(4) notes (30138).
  // One Buy X is capped at 5,000 per action (ShopManager.MAX_ACTION_AMOUNT).
  const BATCHES = 40;
  for (let i = 0; i < BATCHES; i++) {
    buyX(p, GOADING_4, 5_000);
    assert.equal(stockOf(POTION_SHOP, GOADING_4), UNLIMITED, "stock stays unlimited");
  }
  assert.equal(p.getInventory().getAmount(GOADING_4_NOTED), 5_000 * BATCHES, "bought 200,000 Goading potion(4) as notes");
  const bought = 1 + 5_000 * BATCHES;
  const spent = coinsBefore - p.getInventory().getAmount(995);
  assert.ok(spent > 0, "paid coins");
  console.log("Goading potion(4) shop 3: paid " + spent + " for " + bought + " (" + spent / bought + " each)");
});

test("no shop other than 3 and 43 stocks any Goading potion dose, so there is no cheaper source to flip against", () => {
  const def = ItemDefinition.forId(GOADING_4);
  console.log("Goading potion(4) value " + def.getValue() + ", noted " + def.getNoteId?.());
  for (const file of ["shops.json", "custom-shops.json"]) {
    for (const shop of read(file)) {
      if (shop.id === POTION_SHOP || (file === "custom-shops.json" && shop.id === EDGEVILLE_SUPPLIES)) continue;
      for (const row of shop.originalStock ?? []) {
        assert.ok(![30137, 30138, 30139, 30140, 30141, 30142, 30143, 30144, 30145, 30146, 30147, 30148].includes(row.id),
          file + " shop " + shop.id + " " + shop.name + " also stocks Goading potion " + row.id);
      }
    }
  }
});
