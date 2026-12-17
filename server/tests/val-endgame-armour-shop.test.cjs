// Run after a server build: node --test tests/val-endgame-armour-shop.test.cjs
// Val's Endgame Armour Shop (48, "Endgame Armour Shop") in the Edgeville home, sold by the Endgame Armour
// Merchant (custom NPC 50005, Horvik's model 2882) at (3101, 3506). Coins, unlimited stock, no buyback,
// no quest locks. Also covers Blade of Saeldor (c) (24551) no-buyback in Shop 46.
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

const EndgameArmourShop = require("../plugins/npcs/ValEndgameArmourShop.plugin");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const SHOP = 48;
const CRYSTAL_SHOP = 46;
const NPC = 50005;
const TILE = [3101, 3506];
const UNLIMITED = 2000000000;

/** Exact undamaged item IDs and prices in coins. */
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

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
  RegionManager.init?.();
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`endgame${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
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

test("shop 48 stocks all 17 undamaged endgame armour pieces at exact prices, unlimited, no buyback", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  assert.ok(shop, "shop 48 exists");
  assert.equal(shop.name, "Endgame Armour Shop");
  assert.equal(shop.currency, "COINS");
  assert.equal(shop.buysNothing, true, "no buyback");
  assert.deepEqual(shop.npcInteractions, [{ npcIds: [NPC], optionSlot: 3 }]);
  assert.equal(shop.originalStock.length, ITEMS.length, "exactly 17 items");

  const loaded = ShopDefinition.forId(SHOP);
  assert.equal(loaded.getCurrency(), "COINS");
  assert.equal(loaded.getSalesPolicy().buysNothing, true);

  for (const [name, id, price] of ITEMS) {
    const row = shop.originalStock.find((entry) => entry.id === id);
    assert.ok(row, `${name} (${id})`);
    const def = ItemDefinition.forId(id);
    assert.equal(def.getName(), name, `item ${id} name`);
    assert.equal(def.isNoted(), false, `item ${id} unnoted`);
    assert.doesNotMatch(def.getName(), /damaged/i, `item ${id} undamaged`);
    assert.equal(row.price, price, `price of ${name}`);
    assert.equal(row.amount, UNLIMITED, `unlimited stock of ${name}`);
    assert.equal(row.restockTicks, 100, `restock of ${name}`);
    assert.equal(loaded.getOriginalStock().find((entry) => entry.id === id)?.price, price, `loaded price of ${name}`);
  }

  assert.equal(read("custom-shops.json").filter((entry) => entry.id === SHOP).length, 1);
  assert.equal(read("shops.json").filter((entry) => entry.id === SHOP).length, 0, "48 is not a Wiki shop");
});

test("Endgame Armour Merchant (50005) uses Horvik's model, has Talk-to and Trade, and stands on a free walkable Edgeville tile", () => {
  const row = read("custom-definitions.json").rows.find((entry) => entry.kind === "npc" && entry.id === NPC);
  assert.ok(row, "custom NPC 50005");
  assert.equal(row.baseId, 2882, "Horvik's armour merchant model");
  assert.equal(row.fields.name, "Endgame Armour Merchant");

  const def = NpcDefinition.forId(NPC);
  assert.equal(def.getName(), "Endgame Armour Merchant");
  assert.equal(def.getActions()[0], "Talk-to");
  assert.equal(def.getActions()[2], "Trade", "Trade is option 3");
  assert.equal(NpcDefinition.forId(2882).getName(), "Horvik", "Varrock's Horvik is unchanged");

  const spawns = read("npc-spawns-custom.json");
  const spawn = spawns.find((entry) => entry.id === NPC);
  assert.ok(spawn, "spawned in npc-spawns-custom.json");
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
      for (const trader of shop.npcInteractions ?? []) assert.ok(!trader.npcIds.includes(NPC), `${file} shop ${shop.id}`);
    }
  }
});

function current(p) {
  const d = p.getDialogueManager().getCurrent();
  return d ? { kind: d.constructor.name, text: String(d.getText?.() ?? "") } : null;
}

test("Talk-to introduces the endgame armour stock", () => {
  const p = player();
  assert.equal(EndgameArmourShop._test.talk({ player: p, npc: { getId: () => NPC }, npcId: NPC }), true);
  const seen = [];
  for (let i = 0; i < 6 && current(p); i++) {
    seen.push(current(p).text);
    p.getDialogueManager().advance?.();
    if (seen.length > 1 && current(p) && String(current(p).text) === seen.at(-1)) break;
  }
  const text = seen.join(" ");
  assert.match(text, /Torva/);
  assert.match(text, /Oathplate/);
  assert.match(text, /Ancestral/);
  assert.match(text, /Masori/);
  assert.match(text, /Bandos/);
  assert.match(text, /Virtus/);
});

test("buying each endgame armour piece takes exact coins and refuses when 1 gp short", () => {
  for (const [name, id, price] of ITEMS) {
    const p = player(price + 7);
    assert.equal(ShopManager.open(p, SHOP, true), true, "shop 48 opens");
    buy(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `bought ${name}: ` + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 7, `paid ${price} for ${name}`);

    const poor = player(price - 1);
    ShopManager.open(poor, SHOP, true);
    buy(poor, id);
    assert.equal(poor.getInventory().getAmount(id), 0, `${name} refused`);
    assert.equal(poor.getInventory().getAmount(COINS), price - 1, "no coins taken");
  }
  const runtime = ShopDefinition.forId(SHOP).getOriginalStock();
  for (const [, id] of ITEMS) assert.equal(runtime.find((row) => row.id === id).amount, UNLIMITED);
});

test("shop 48 buys nothing back (unnoted and noted forms) and shop 46 refuses Blade of Saeldor buyback", () => {
  for (const [name, id] of ITEMS) {
    const def = ItemDefinition.forId(id);
    const idsToCheck = [id];
    if (def.getNoteId() > 0 && def.getNoteId() !== id) idsToCheck.push(def.getNoteId());
    for (const sellId of idsToCheck) {
      const p = player(0);
      p.getInventory().add(new Item(sellId, 1), false);
      ShopManager.open(p, SHOP, true);
      sell(p, sellId);
      assert.equal(p.getInventory().getAmount(sellId), 1, `${name} (${sellId}) stays`);
      assert.equal(p.getInventory().getAmount(COINS), 0, `no coins paid for ${name} (${sellId})`);

      const req = { shopId: SHOP, itemId: sellId, sellable: true };
      EndgameArmourShop._test.refuseBuyback(req);
      assert.equal(req.sellable, false, `plugin refuses ${sellId} at shop 48`);
    }
  }

  for (const bladeId of [24551, 24552, 23995, 23996, 23997, 25870]) {
    const req = { shopId: CRYSTAL_SHOP, itemId: bladeId, sellable: true };
    EndgameArmourShop._test.refuseBuyback(req);
    assert.equal(req.sellable, false, `plugin refuses blade ${bladeId} at shop 46`);
  }
});

test("none of the 17 endgame armour pieces or Blade of Saeldor (c) have a quest lock to equip", () => {
  const p = player(0);
  for (const [name, id] of [...ITEMS, ["Blade of Saeldor (c)", 24551, 100000000]]) {
    assert.equal(PluginManager.emitCanEquip(p, new Item(id, 1)), null, `no quest lock on ${name} (${id})`);
  }
});
