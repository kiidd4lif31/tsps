// Run after a server build: node --test tests/val-partyhat-shop.test.cjs
// Val's Partyhat flex shop (47, "Partyhat Shop") in the Edgeville home, sold by the Partyhat Merchant
// (custom NPC 50004, Party Pete's model) at (3100, 3506). Priced in Platinum tokens (13204, 1 = 1,000 coins):
// Green, Yellow and Purple partyhats 3,000,000 tokens (3b), Red and White 4,000,000 (4b), Blue 5,000,000 (5b).
// Unlimited stock, no buyback.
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
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");

const PartyhatShop = require("../plugins/npcs/ValPartyhatShop.plugin");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const PLATINUM_TOKEN = 13204;
const SHOP = 47;
const NPC = 50004;
const TILE = [3100, 3506];
const UNLIMITED = 2000000000;

/** Val's prices, in platinum tokens. */
const PRICES = {
  "Green partyhat": [1044, 3000000],
  "Yellow partyhat": [1040, 3000000],
  "Purple partyhat": [1046, 3000000],
  "Red partyhat": [1038, 4000000],
  "White partyhat": [1048, 4000000],
  "Blue partyhat": [1042, 5000000],
};

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
  RegionManager.init?.();
});

function player(tokens = 0, coins = 0) {
  const p = new Player(null);
  p.setUsername(`partyhat${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (tokens > 0) p.getInventory().add(new Item(PLATINUM_TOKEN, tokens), false);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

function buy(p, id, option = "Buy 1") {
  const slot = ShopDefinition.forId(SHOP).getOriginalStock().findIndex((stock) => stock.id === id) + 1;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option, slot, itemId: id,
  });
}

function slotOf(p, id) {
  return p.getInventory().getItems().findIndex((item) => item && item.getId() === id);
}

function sell(p, id) {
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot: slotOf(p, id), itemId: id,
  });
}

test("shop 47 sells all six partyhats for 3m / 3m / 3m / 4m / 4m / 5m platinum tokens, unlimited, no buyback", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  assert.ok(shop, "shop 47");
  assert.equal(shop.name, "Partyhat Shop");
  assert.equal(String(shop.currency).toUpperCase(), "PLATINUM TOKEN");
  assert.equal(shop.buysNothing, true, "no buyback");
  assert.deepEqual(shop.npcInteractions, [{ npcIds: [NPC], optionSlot: 3 }]);
  assert.equal(shop.originalStock.length, 6, "exactly the six partyhats");
  assert.equal(ItemDefinition.forId(PLATINUM_TOKEN).getName(), "Platinum token");
  for (const [name, [id, price]] of Object.entries(PRICES)) {
    const row = shop.originalStock.find((entry) => entry.id === id);
    assert.ok(row, `${name} (${id})`);
    assert.equal(ItemDefinition.forId(id).getName(), name, `item ${id}`);
    assert.equal(row.price, price, `price of ${name}`);
    assert.equal(row.amount, UNLIMITED, `unlimited stock of ${name}`);
  }
  const loaded = ShopDefinition.forId(SHOP);
  assert.equal(loaded.getCurrency(), "PLATINUM TOKEN", "loaded currency");
  assert.equal(loaded.getSalesPolicy().buysNothing, true);
  for (const [name, [id, price]] of Object.entries(PRICES)) {
    assert.equal(loaded.getOriginalStock().find((entry) => entry.id === id)?.price, price, `loaded price of ${name}`);
  }
  assert.equal(read("custom-shops.json").filter((entry) => entry.id === SHOP).length, 1);
  assert.equal(read("shops.json").filter((entry) => entry.id === SHOP).length, 0, "47 is not a Wiki shop");
});

test("platinum tokens are a shop currency paid from the inventory", () => {
  const handler = ShopManager.currencyHandlers.get("PLATINUM TOKEN");
  assert.ok(handler, "PLATINUM TOKEN registered");
  assert.equal(handler.itemId, PLATINUM_TOKEN);
  const p = player(1234);
  assert.equal(handler.amount(p), 1234);
});

test("the Partyhat Merchant is Party Pete's model with Talk-to and Trade, on a free tile at the end of the Edgeville shop row", () => {
  const row = read("custom-definitions.json").rows.find((entry) => entry.kind === "npc" && entry.id === NPC);
  assert.ok(row, "custom NPC 50004");
  assert.equal(row.baseId, 5792, "Party Pete's model");
  assert.equal(row.fields.name, "Partyhat Merchant");
  const definition = NpcDefinition.forId(NPC);
  assert.equal(definition.getName(), "Partyhat Merchant");
  assert.equal(definition.getActions()[0], "Talk-to");
  assert.equal(definition.getActions()[2], "Trade", "Trade is option 3");
  assert.equal(NpcDefinition.forId(5792).getName(), "Party Pete", "the Party Room's Party Pete is unchanged");
  const spawns = read("npc-spawns-custom.json");
  const spawn = spawns.find((entry) => entry.id === NPC);
  assert.deepEqual([spawn.x, spawn.y, spawn.level], [...TILE, 0]);
  assert.equal(spawn.wanderRadius, 0, "stays on its tile");
  assert.equal(spawns.filter((entry) => entry.x === spawn.x && entry.y === spawn.y).length, 1, "alone on its tile");
  for (const other of read("npc-spawns.json")) {
    assert.ok((other.level ?? 0) !== 0 || other.x !== spawn.x || other.y !== spawn.y, `not on ${other.name}`);
  }
  assert.equal(RegionManager.blocked(new Location(spawn.x, spawn.y, 0)), false, "walkable tile, no object on it");
  for (const file of ["shops.json", "custom-shops.json"]) {
    for (const shop of read(file)) {
      if (shop.id === SHOP) continue;
      for (const trader of shop.npcInteractions ?? []) assert.ok(!trader.npcIds.includes(NPC), file + " shop " + shop.id);
    }
  }
});

function current(p) {
  const d = p.getDialogueManager().getCurrent();
  return d ? { kind: d.constructor.name, text: String(d.getText?.() ?? "") } : null;
}

test("Talk-to explains the prices and that platinum tokens come from using coins on a bank booth", () => {
  const p = player();
  assert.equal(PartyhatShop._test.talk({ player: p, npc: { getId: () => NPC }, npcId: NPC }), true);
  const seen = [];
  for (let i = 0; i < 6 && current(p); i++) {
    seen.push(current(p).text);
    p.getDialogueManager().advance?.();
    if (seen.length > 1 && current(p) && String(current(p).text) === seen.at(-1)) break;
  }
  const text = seen.join(" ");
  assert.match(text, /Platinum tokens/, text);
  assert.match(text, /3,000,000/);
  assert.match(text, /4,000,000/);
  assert.match(text, /5,000,000/);
  assert.match(text, /bank booth/);
});

test("buying a partyhat takes exactly its platinum tokens and gives the partyhat; too few tokens fails cleanly", () => {
  for (const [name, [id, price]] of Object.entries(PRICES)) {
    const p = player(price + 7, 5000);
    assert.equal(ShopManager.open(p, SHOP, true), true, "shop 47 opens");
    buy(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `bought ${name}: ` + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(PLATINUM_TOKEN), 7, `paid ${price} tokens for ${name}`);
    assert.equal(p.getInventory().getAmount(COINS), 5000, "coins untouched");

    const poor = player(price - 1);
    ShopManager.open(poor, SHOP, true);
    buy(poor, id);
    assert.equal(poor.getInventory().getAmount(id), 0, `${name} refused`);
    assert.equal(poor.getInventory().getAmount(PLATINUM_TOKEN), price - 1, "no tokens taken");
    assert.match(poor.messages.at(-1) ?? "", /don't have enough platinum tokens/, poor.messages.join(" | "));

    // Coins alone cannot pay.
    const coinOnly = player(0, 2000000000);
    ShopManager.open(coinOnly, SHOP, true);
    buy(coinOnly, id);
    assert.equal(coinOnly.getInventory().getAmount(id), 0, `${name} refused for coins`);
    assert.equal(coinOnly.getInventory().getAmount(COINS), 2000000000, "no coins taken");
  }
  const stock = read("custom-shops.json").find((entry) => entry.id === SHOP).originalStock;
  for (const [, [id]] of Object.entries(PRICES)) assert.equal(stock.find((row) => row.id === id).amount, UNLIMITED);
});

test("the Partyhat Shop buys nothing back, so partyhats cannot be sold for tokens", () => {
  for (const [name, [id]] of Object.entries(PRICES)) {
    const p = player(0);
    p.getInventory().add(new Item(id, 1), false);
    ShopManager.open(p, SHOP, true);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `${name} stays`);
    assert.equal(p.getInventory().getAmount(PLATINUM_TOKEN), 0, "pays nothing");
    assert.match(p.messages.at(-1) ?? "", /cannot be sold|cannot sell|can't sell/, p.messages.join(" | "));
  }
});
