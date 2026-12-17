// Run after a build: node --test tests/val-glassblowing-shop.test.cjs
// Val: the Edgeville Skilling Supplies Shop (44) sells Molten glass (1775) at 80 with unlimited stock, and buys
// every glassblown item (noted too) for a flat 80 each without adding it to its stock.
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

const SHOP = 44, COINS = 995, MOLTEN_GLASS = 1775, UNLIMITED = 2_000_000_000, PRICE = 80;
const GLASSBLOWN = [
  [1919, "Beer glass"], [4527, "Empty candle lantern"], [4525, "Empty oil lamp"], [229, "Vial"],
  [6667, "Empty fishbowl"], [567, "Unpowered orb"], [4542, "Lantern lens"], [10980, "Empty light orb"],
];

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`glasser${Math.floor(Math.random() * 1e6)}`);
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  if (coins) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

const shop = () => ShopManager.shopsById.get(SHOP);
const stockOf = (itemId) => shop().stock.get(itemId) ?? 0;
const display = (p) => ShopManager.getOpenShop(p).stock;
const coinsOf = (p) => p.getInventory().getAmount(COINS);

function buyX(p, itemId, amount) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display in shop 44");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId,
  });
  assert.equal(p.prompts.at(-1), "How many would you like to buy?");
  p.getEnteredAmountAction().execute(amount);
}

function sell(p, itemId, option = "Sell 50") {
  const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === itemId);
  assert.ok(slot >= 0, "holding " + itemId);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option, slot, itemId,
  });
}

function notedId(itemId) {
  const noteId = ItemDefinition.forId(itemId).getNoteId?.();
  if (!Number.isInteger(noteId) || noteId <= 0) return -1;
  const note = ItemDefinition.forId(noteId);
  return note && note.isNoted() && note.unNote() === itemId ? noteId : -1;
}

test("shop 44 lists Molten glass at 80 with unlimited stock", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const row = data.find((entry) => entry.id === SHOP).originalStock.find((entry) => entry.id === MOLTEN_GLASS);
  assert.deepEqual(row && [row.amount, row.price], [UNLIMITED, PRICE]);
  assert.equal(stockOf(MOLTEN_GLASS), UNLIMITED);
});

test("buying Molten glass costs 80 each and never depletes shop 44", () => {
  const p = player(1_000_000);
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const shown = display(p).find((entry) => entry.itemId === MOLTEN_GLASS);
  assert.ok(shown, "Molten glass is on display");
  assert.equal(shown.price, PRICE);
  buyX(p, MOLTEN_GLASS, 20);
  const got = p.getInventory().getItems().filter((item) => item && [MOLTEN_GLASS, MOLTEN_GLASS + 1].includes(item.getId()))
    .reduce((sum, item) => sum + item.getAmount(), 0);
  assert.equal(got, 20, "bought 20 molten glass");
  assert.equal(coinsOf(p), 1_000_000 - 20 * PRICE);
  assert.equal(stockOf(MOLTEN_GLASS), UNLIMITED, "stock stays unlimited");
});

test("glassblown items are not shown in shop 44 and cannot be bought there", () => {
  const p = player(1_000_000);
  ShopManager.open(p, SHOP, true);
  const ids = display(p).map((entry) => entry.itemId);
  for (const [id, name] of GLASSBLOWN) assert.ok(!ids.includes(id), name + " is hidden");
  assert.ok(ids.includes(MOLTEN_GLASS));
});

for (const [id, name] of GLASSBLOWN) {
  for (const noted of [false, true]) {
    test(`${name}${noted ? " (noted)" : ""} sells to shop 44 for 80 each and is not stocked`, (t) => {
      const soldId = noted ? notedId(id) : id;
      if (noted && soldId < 0) return t.skip(name + " has no noted form");
      const p = player();
      p.getInventory().add(new Item(soldId, 10), false);
      assert.equal(ShopManager.open(p, SHOP, true), true);
      sell(p, soldId);
      const left = p.getInventory().getItems().filter((item) => item && item.getId() === soldId)
        .reduce((sum, item) => sum + item.getAmount(), 0);
      assert.equal(left, 0, "all 10 sold");
      assert.equal(coinsOf(p), 10 * PRICE, "paid 80 each");
      assert.equal(stockOf(id), 0, "not added to shop 44 stock");
      assert.ok(!display(p).some((entry) => entry.itemId === id), "still hidden");
    });
  }
}
