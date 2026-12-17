// Run after a build: node --test tests/val-kurask-leaf-bladed.test.cjs
// Val (MAR-88): Kurask (410, 411), King kurask (7405) and Bloodthirsty kurask (12576) drop the Leaf-bladed spear
// (4158) at 1/256 as a tertiary drop, next to the Leaf-bladed sword (11902) and Leaf-bladed battleaxe (20727)
// they already drop. Vannaka's Edgeville Melee Shop (40) sells all three, unlimited, at 31,000 / 60,000 /
// 150,000, and buys none of them back (the ::shops Melee Weapon Shop (5) sells the battleaxe at 96,000).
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
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");

const SHOP = 40, COINS = 995, UNLIMITED = 2_000_000_000;
const SPEAR = 4158, SWORD = 11902, BATTLEAXE = 20727;
const LEAF = [[SPEAR, 31000], [SWORD, 60000], [BATTLEAXE, 150000]];
const KURASKS = [[410, "Kurask"], [411, "Kurask"], [7405, "King kurask"], [12576, "Bloodthirsty kurask"]];

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PluginManager.emitServerStartup({});
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
  NpcDrops._test.loadDrops();
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`leaf${Math.floor(Math.random() * 1e6)}`);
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
const coinsOf = (p) => p.getInventory().getAmount(COINS);
const name = (id) => ItemDefinition.forId(id).getName();
const open = (p, shopId) => {
  assert.equal(ShopManager.open(p, shopId, true), true, "shop " + shopId);
  return ShopManager.getOpenShop(p).stock;
};
function click(p, side, slot, itemId, option, buttonNum) {
  ShopManager.handleWidgetAction(p, {
    groupId: side ? ShopManager.SIDE_INTERFACE_ID : ShopManager.MAIN_INTERFACE_ID,
    childId: side ? 0 : 16, buttonNum, option, slot: side ? slot : slot + 1, itemId,
  });
}

for (const [npcId, label] of KURASKS) {
  test(`${label} (${npcId}) drops the Leaf-bladed spear (1/256), sword and battleaxe`, () => {
    const tables = NpcDrops._test.tablesByNpc.get(npcId);
    assert.ok(tables && tables.length, label + " has a drop table");
    const rows = tables.flatMap((t) => [...(t.entries || []), ...(t.tertiary || [])]);
    const spear = rows.filter((e) => e.item_id === SPEAR);
    assert.equal(spear.length, 1, label + " drops the Leaf-bladed spear once");
    assert.equal(spear[0].weight, 1);
    assert.equal(spear[0].out_of, 256, "spear at 1/256");
    assert.ok(tables.some((t) => (t.tertiary || []).some((e) => e.item_id === SPEAR)), "spear is a tertiary drop");
    for (const id of [SWORD, BATTLEAXE]) assert.ok(rows.some((e) => e.item_id === id), `${label} drops ${name(id)}`);
  });
}

test("the Leaf-bladed spear really drops from rolled Kurask kills, about 1/256", () => {
  for (const [npcId, label] of KURASKS) {
    const table = NpcDrops._test.tablesByNpc.get(npcId)[0];
    const p = player();
    const kills = 256 * 400;
    let spears = 0;
    for (let i = 0; i < kills; i++) {
      const drops = NpcDrops.__internals.rollTable(table, p, null);
      if (drops.some((d) => (d.itemId ?? d.id ?? d.item_id) === SPEAR)) spears++;
    }
    assert.ok(spears > 250 && spears < 560, `${label} (${npcId}): ${spears} spears in ${kills} kills, expected ~400`);
  }
});

test("Vannaka's shop 40 sells the Leaf-bladed spear, sword and battleaxe at 31k / 60k / 150k, unlimited", () => {
  const p = player();
  const shown = new Map(open(p, SHOP).map((e) => [e.itemId, e]));
  const shop = ShopManager.shopsById.get(SHOP);
  for (const [id, price] of LEAF) {
    const row = shown.get(id);
    assert.ok(row, name(id) + " on display in shop 40");
    assert.equal(row.price, price, name(id) + " price");
    assert.ok((shop.stock.get(id) ?? 0) >= UNLIMITED, name(id) + " unlimited");
  }
});

test("buying each leaf-bladed weapon from Vannaka costs its price and leaves the stock unlimited", () => {
  for (const [id, price] of LEAF) {
    const p = player(1_000_000);
    const stock = open(p, SHOP);
    const slot = stock.findIndex((e) => e.itemId === id);
    click(p, false, slot, id, "Buy X", 6);
    assert.equal(p.prompts.at(-1), "How many would you like to buy?");
    p.getEnteredAmountAction().execute(1);
    assert.equal(p.getInventory().getAmount(id), 1, "bought " + name(id));
    assert.equal(1_000_000 - coinsOf(p), price, name(id) + " cost");
    assert.ok((ShopManager.shopsById.get(SHOP).stock.get(id) ?? 0) >= UNLIMITED, name(id) + " still unlimited");
  }
});

test("Vannaka does not buy back the leaf-bladed weapons, so the battleaxe can't be flipped from ::shops 5", () => {
  for (const id of [SPEAR, SWORD, 11903, BATTLEAXE, 20728]) {
    const p = player();
    open(p, SHOP);
    p.getInventory().add(new Item(id, 1), false);
    const before = coinsOf(p);
    const slot = p.getInventory().getItems().findIndex((i) => i && i.getId() === id);
    click(p, true, slot, id, "Sell 1", 0);
    assert.equal(p.getInventory().getAmount(id), 1, name(id) + " (" + id + ") not sold to Vannaka");
    assert.equal(coinsOf(p), before, "no coins paid for " + id);
  }
  // The ::shops Melee Weapon Shop (5) sells the battleaxe below 85% of Vannaka's price: the reason for no buyback.
  const p = player();
  const row = open(p, 5).find((e) => e.itemId === BATTLEAXE);
  assert.ok(row, "shop 5 sells the Leaf-bladed battleaxe");
  assert.ok(row.price < Math.floor(150000 * 0.85), "shop 5 battleaxe price " + row.price);
});
