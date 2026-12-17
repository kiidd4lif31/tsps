// Run after a server build: node --test tests/untradeable-shop.test.cjs
// The Edgeville Untradeables shop (45): Trade on the custom NPC "Untradeables" (50002) at (3096, 3506),
// between Wizard Akutha and Lowe, sells untradeable quest rewards and the Infernal cape and Dizana's quiver
// (1,500,000,000 coins each, Val's price) with no quest or minigame requirement.
//
// PLACEHOLDER PRICES: every price except the Infernal cape and Dizana's quiver is a placeholder for Val to
// confirm, set at or above the item's value so no shop's buyback can pay more than the item cost.
// The same holds for the amulets added to the Edgeville melee (40), magic (41) and ranged (42) shops.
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
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Skill } = require("../dist/game/model/Skill");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const SHOP = 45;
const NPC = 50002;
const INFERNAL_CAPE = 21295;
const DIZANAS_QUIVER = 28951;
const FIRE_CAPE = 6570;
const FIRM_PRICE = 2147483647; // Val: max cash
const UNLIMITED = 2000000000;

/** The shop's stock: id, price, and whether the price is Val's firm price. */
const STOCK = {
  "Infernal cape": [INFERNAL_CAPE, FIRM_PRICE, true],
  "Dizana's quiver": [DIZANAS_QUIVER, FIRM_PRICE, true],
  "Fire cape": [FIRE_CAPE, 2500000, true], // Val: 2.5m
  // Val: fighter torso and the elite void set.
  "Fighter torso": [10551, 1500000, true], "Elite void top": [13072, 1500000, true],
  "Elite void robe": [13073, 1500000, true], "Void knight gloves": [8842, 750000, true],
  "Void mage helm": [11663, 750000, true], "Void ranger helm": [11664, 750000, true],
  "Void melee helm": [11665, 750000, true],
  // Val: imbued god capes, 5m each.
  "Imbued Saradomin cape": [21791, 5000000, true], "Imbued Guthix cape": [21793, 5000000, true],
  "Imbued Zamorak cape": [21795, 5000000, true],
  // Val: the six completed god books, 1m each.
  "Holy book": [3840, 1000000, true], "Unholy book": [3842, 1000000, true], "Book of Balance": [3844, 1000000, true],
  "Book of War": [12608, 1000000, true], "Book of Law": [12610, 1000000, true], "Book of Darkness": [12612, 1000000, true],
  // Val (MAR-73): Saturated heart, 100m, replaces the Imbued heart (20724).
  "Saturated heart": [27641, 100000000, true],
  "Bronze gloves": [7454, 1000], "Iron gloves": [7455, 1000], "Steel gloves": [7456, 1000],
  "Black gloves": [7457, 1000], "Mithril gloves": [7458, 2000], "Adamant gloves": [7459, 3000],
  "Rune gloves": [7460, 5000], "Dragon gloves": [7461, 100000], "Barrows gloves": [7462, 150000],
  "Ava's attractor": [10498, 7000], "Ava's accumulator": [10499, 7000], "Ava's assembler": [22109, 65000],
  "Ghostspeak amulet": [552, 1000], "Salve amulet": [4081, 1000], "Salve amulet (e)": [10588, 5000],
  "Dramen staff": [772, 1000], "Mythical cape": [22114, 15000], "Ancient staff": [4675, 100000],
  "Cooking gauntlets": [775, 1000], "Goldsmith gauntlets": [776, 1000], "Chaos gauntlets": [777, 1000],
  "Ectophial": [4252, 4600], "Helm of Neitiznot": [10828, 60000], "Neitiznot faceguard": [24271, 100000000, true], "Holy wrench": [6714, 1000],
  "Ring of Charos(a)": [6465, 1000], "Lunar ring": [9104, 5000], "Drakan's medallion": [22400, 30000],
  "Crystal bow": [23983, 350000], "Cape of Legends": [1052, 1900], "Boots of lightness": [88, 1000],
  // Val: the dwarf multicannon, 187,500 a part (750,000 a set, Nulodion's price), and steel cannonballs at 200.
  "Cannon base": [6, 187500, true], "Cannon stand": [8, 187500, true],
  "Cannon barrels": [10, 187500, true], "Cannon furnace": [12, 187500, true],
  "Steel cannonball": [2, 200, true],
  // Val: treads, boots, rings, Rada's blessing 4, Bonecrusher and Ash sanctifier.
  "Avernic treads (max)": [31097, 250000000, true],
  "Pegasian boots": [13237, 15000000, true], "Primordial boots": [13239, 15000000, true], "Eternal boots": [13235, 15000000, true],
  "Berserker ring (i)": [11773, 5000000, true], "Archers ring (i)": [11771, 5000000, true],
  "Seers ring (i)": [11770, 5000000, true], "Warrior ring (i)": [11772, 5000000, true],
  "Ultor ring": [28307, 25000000, true], "Magus ring": [28313, 25000000, true],
  "Venator ring": [28310, 25000000, true], "Bellator ring": [28316, 25000000, true],
  "Ring of wealth": [2572, 1000000, true], "Ring of wealth (i)": [12785, 1000000, true],
  "Rada's blessing 4": [22947, 5000000, true], "Bonecrusher": [13116, 2000000, true], "Ash sanctifier": [25781, 2000000, true],
  // Val (MAR-68): Eye of Ayak (charged), 75m.
  "Eye of Ayak": [31113, 75000000, true],
  // Val (MAR-73): Slayer helmet (i), 35m.
  "Slayer helmet (i)": [11865, 35000000, true],
};

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`untrad${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

const slotOf = (p, id) => p.getInventory().getItems().findIndex((item) => item?.getId() === id);

function buy(p, shopId, id) {
  const slot = ShopDefinition.forId(shopId).getOriginalStock().findIndex((stock) => stock.id === id) + 1;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot, itemId: id,
  });
}

function sell(p, id) {
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot: slotOf(p, id), itemId: id,
  });
}

test("shop 45 stocks the Infernal cape and Dizana's quiver at max cash (2,147,483,647), and the quest rewards, all unlimited", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  assert.ok(shop, "shop 45");
  assert.equal(shop.name, "Edgeville Untradeables Shop");
  assert.equal(shop.currency, "COINS");
  assert.deepEqual(shop.npcInteractions, [{ npcIds: [NPC], optionSlot: 3 }]);
  const ids = shop.originalStock.map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length, "no duplicates");
  for (const [name, [id, price]] of Object.entries(STOCK)) {
    const row = shop.originalStock.find((entry) => entry.id === id);
    assert.ok(row, `${name} (${id})`);
    assert.equal(ItemDefinition.forId(id).getName(), name, `item ${id}`);
    assert.equal(row.price, price, `price of ${name}`);
    assert.equal(row.amount, UNLIMITED, `unlimited stock of ${name}`);
  }
  assert.equal(ids.length, Object.keys(STOCK).length, "nothing extra");
  // Excluded: the Quest point cape, minigame rewards and diary rewards.
  // The Fire cape (6570) was excluded too until Val asked for it at 2,500,000.
  // The Fighter torso (10551) was excluded as a minigame reward until Val asked for it.
  for (const banned of [9813]) assert.ok(!ids.includes(banned), "not sold: " + banned);
});

test("the Neitiznot faceguard (24271) is in shop 45 at Val's price of 100,000,000", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  const rows = shop.originalStock.filter((row) => row.id === 24271);
  assert.equal(rows.length, 1, "Neitiznot faceguard once");
  assert.equal(ItemDefinition.forId(24271).getName(), "Neitiznot faceguard");
  assert.equal(rows[0].price, 100000000, "100M");
  assert.equal(ShopDefinition.forId(SHOP).getOriginalStock().find((row) => row.id === 24271)?.price, 100000000, "loaded price");
});

test("every placeholder price is at or above the item's value", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  for (const row of shop.originalStock) {
    assert.ok(row.price >= ItemDefinition.forId(row.id).getValue(), `price of ${row.id} is below its value`);
  }
  const shops = read("custom-shops.json");
  for (const [shopId, id] of [[40, 19553], [40, 6585], [41, 12002], [42, 19547]]) {
    const row = shops.find((entry) => entry.id === shopId).originalStock.find((entry) => entry.id === id);
    assert.ok(row.price >= ItemDefinition.forId(id).getValue(), `price of ${id} in shop ${shopId} is below its value`);
  }
});

test("the amulets are in the Edgeville melee, magic and ranged shops, once each", () => {
  const shops = read("custom-shops.json");
  const count = (shopId, id) => shops.find((entry) => entry.id === shopId).originalStock.filter((row) => row.id === id).length;
  assert.equal(count(40, 19553), 1, "Amulet of torture in the melee shop");
  assert.equal(count(40, 6585), 1, "Amulet of fury in the melee shop");
  assert.equal(count(41, 12002), 1, "Occult necklace in the magic shop");
  assert.equal(count(42, 19547), 1, "Necklace of anguish in the ranged shop");
  assert.equal(count(40, 1725), 1, "Amulet of strength stays once");
  assert.equal(count(40, 1731), 1, "Amulet of power stays once");
  for (const shopId of [40, 41, 42, SHOP]) {
    for (const rancour of [29801, 29804]) assert.equal(count(shopId, rancour), 0, "no Amulet of rancour in " + shopId);
  }
  const loaded = (shopId, id) => ShopDefinition.forId(shopId).getOriginalStock().some((row) => row.id === id);
  assert.ok(loaded(40, 19553) && loaded(40, 6585) && loaded(41, 12002) && loaded(42, 19547), "loaded stock");
});

test("the Untradeables NPC is defined with Trade and spawned at (3096, 3506), clear of the other home NPCs", () => {
  const row = read("custom-definitions.json").rows.find((entry) => entry.kind === "npc" && entry.id === NPC);
  assert.ok(row, "custom NPC 50002");
  assert.equal(row.fields.name, "Untradeables");
  const definition = NpcDefinition.forId(NPC);
  assert.equal(definition.getName(), "Untradeables");
  assert.equal(definition.getActions()[2], "Trade", "Trade is option 3");
  const spawns = read("npc-spawns-custom.json");
  const spawn = spawns.find((entry) => entry.id === NPC);
  assert.deepEqual([spawn.x, spawn.y, spawn.level], [3096, 3506, 0]);
  const taken = [[3095, 3506], [3097, 3506], [3098, 3506], [3099, 3506], [3093, 3501], [3093, 3506], [3094, 3506],
    [3086, 3501], [3092, 3498], [3086, 3498], [3090, 3494], [3083, 3505], [3081, 3506], [3097, 3512], [3083, 3504]];
  for (const [x, y] of taken) assert.ok(x !== spawn.x || y !== spawn.y, `not on ${x},${y}`);
  assert.equal(spawns.filter((entry) => entry.x === spawn.x && entry.y === spawn.y).length, 1, "alone on its tile");
  // No other shop claims this NPC's Trade.
  for (const file of ["shops.json", "custom-shops.json"]) {
    for (const shop of read(file)) {
      if (shop.id === SHOP) continue;
      for (const trader of shop.npcInteractions ?? []) assert.ok(!trader.npcIds.includes(NPC), file + " shop " + shop.id);
    }
  }
});

test("the shop opens, and a fresh account buys the Infernal cape and Dizana's quiver for max cash each", () => {
  // One coin stack holds at most 2,147,483,647, so each 1.5B purchase gets its own player.
  for (const id of [INFERNAL_CAPE, DIZANAS_QUIVER]) {
    const p = player(FIRM_PRICE); // exactly max cash
    assert.equal(ShopManager.open(p, SHOP, true), true, "shop 45 opens");
    buy(p, SHOP, id);
    assert.equal(p.getInventory().getAmount(id), 1, `bought ${id}: ` + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 0, `paid max cash for ${id}`);
  }
  // Unlimited: the stock stays full after the sales.
  const runtime = ShopDefinition.forId(SHOP).getOriginalStock();
  for (const id of [INFERNAL_CAPE, DIZANAS_QUIVER]) assert.equal(runtime.find((row) => row.id === id).amount, UNLIMITED);
});

test("a player without max cash cannot buy the cape, and Barrows gloves sell for the placeholder price", () => {
  const p = player(FIRM_PRICE - 1);
  ShopManager.open(p, SHOP, true);
  for (const id of [INFERNAL_CAPE, DIZANAS_QUIVER]) {
    buy(p, SHOP, id);
    assert.equal(p.getInventory().getAmount(id), 0, `${id} refused`);
    assert.match(p.messages.at(-1) ?? "", /enough coins/, p.messages.join(" | "));
  }
  assert.equal(p.getInventory().getAmount(COINS), FIRM_PRICE - 1, "no coins taken");
  // A coin stack holds at most max cash, so the Barrows gloves buyer is a separate player.
  const g = player(150000);
  ShopManager.open(g, SHOP, true);
  buy(g, SHOP, 7462);
  assert.equal(g.getInventory().getAmount(7462), 1, g.messages.join(" | "));
  assert.equal(g.getInventory().getAmount(COINS), 0);
});

test("the shop buys none of its untradeables back, and its tradeable stock only at 85% of the price", () => {
  for (const id of [INFERNAL_CAPE, DIZANAS_QUIVER, 7462, 22109, 552, 4081, 772, 22114]) {
    const p = player();
    p.getInventory().add(new Item(id, 1), false);
    ShopManager.open(p, SHOP, true);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `${id} stays`);
    assert.equal(p.getInventory().getAmount(COINS), 0, `${id} pays nothing`);
    assert.match(p.messages.at(-1) ?? "", /cannot be sold/, `${id}: ` + p.messages.join(" | "));
  }
  for (const [id, price] of [[4675, 100000], [10828, 60000]]) {
    const p = player();
    p.getInventory().add(new Item(id, 1), false);
    ShopManager.open(p, SHOP, true);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 0, `${id} sold`);
    // The shop changes made armour unlimited everywhere, so the Helm of Neitiznot (10828) can be bought without
    // limit for 31,239 in the Melee Armor Shop (6). The resale cap (ShopStockRules) pays at most one coin less.
    const expected = id === 10828 ? Math.min(Math.floor(price * 0.85), 31239 - 1) : Math.floor(price * 0.85);
    assert.equal(p.getInventory().getAmount(COINS), expected, `${id} refund`);
  }
});

test("the Fire cape (6570) is in shop 45 at Val's price of 2,500,000, stays untradeable, and buys for 2.5m", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  assert.equal(shop.originalStock.filter((row) => row.id === FIRE_CAPE).length, 1, "Fire cape once");
  assert.equal(ItemDefinition.forId(FIRE_CAPE).getName(), "Fire cape");
  assert.equal(ShopDefinition.forId(SHOP).getOriginalStock().find((row) => row.id === FIRE_CAPE)?.price, 2500000, "loaded price");
  const trade = read("item-player-tradeability.json");
  const rows = trade.rows;
  assert.equal(rows.find((row) => row && row.id === FIRE_CAPE)?.playerTradeable, false, "still untradeable");
  const p = player(2500000 + 1000);
  ShopManager.open(p, SHOP, true);
  buy(p, SHOP, FIRE_CAPE);
  assert.equal(p.getInventory().getAmount(FIRE_CAPE), 1, "bought: " + p.messages.join(" | "));
  assert.equal(p.getInventory().getAmount(COINS), 1000, "paid 2.5m");
  // No buyback: the shop pays nothing for it, so buying and reselling cannot profit.
  sell(p, FIRE_CAPE);
  assert.equal(p.getInventory().getAmount(FIRE_CAPE), 1, "fire cape stays");
  assert.equal(p.getInventory().getAmount(COINS), 1000, "pays nothing");
  assert.match(p.messages.at(-1) ?? "", /cannot be sold/, p.messages.join(" | "));
  const poor = player(2499999);
  ShopManager.open(poor, SHOP, true);
  buy(poor, SHOP, FIRE_CAPE);
  assert.equal(poor.getInventory().getAmount(FIRE_CAPE), 0, "refused below 2.5m");
});

test("the Fighter torso and elite void set are in shop 45 at Val's prices, buy for those prices, and are never bought back", () => {
  const added = [
    [10551, "Fighter torso", 1500000], [13072, "Elite void top", 1500000], [13073, "Elite void robe", 1500000],
    [8842, "Void knight gloves", 750000], [11663, "Void mage helm", 750000], [11664, "Void ranger helm", 750000],
    [11665, "Void melee helm", 750000],
  ];
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  const trade = read("item-player-tradeability.json").rows;
  for (const [id, name, price] of added) {
    assert.equal(shop.originalStock.filter((row) => row.id === id).length, 1, `${name} once`);
    assert.equal(ItemDefinition.forId(id).getName(), name, `item ${id}`);
    assert.equal(ShopDefinition.forId(SHOP).getOriginalStock().find((row) => row.id === id)?.price, price, `loaded price of ${name}`);
    assert.equal(trade.find((row) => row && row.id === id)?.playerTradeable, false, `${name} untradeable`);
    const p = player(price + 1000);
    ShopManager.open(p, SHOP, true);
    buy(p, SHOP, id);
    assert.equal(p.getInventory().getAmount(id), 1, `bought ${name}: ` + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 1000, `paid ${price} for ${name}`);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `${name} stays`);
    assert.equal(p.getInventory().getAmount(COINS), 1000, `${name} pays nothing`);
    assert.match(p.messages.at(-1) ?? "", /cannot be sold/, p.messages.join(" | "));
    const poor = player(price - 1);
    ShopManager.open(poor, SHOP, true);
    buy(poor, SHOP, id);
    assert.equal(poor.getInventory().getAmount(id), 0, `${name} refused below its price`);
  }
});

test("Vannaka's Edgeville Melee Shop (40) sells the Berserker helm (3751)", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === 40);
  assert.equal(shop.name, "Edgeville Melee Shop");
  const rows = shop.originalStock.filter((row) => row.id === 3751);
  assert.equal(rows.length, 1, "Berserker helm once");
  assert.equal(ItemDefinition.forId(3751).getName(), "Berserker helm");
  assert.ok(rows[0].price > 0);
});

test("the imbued Saradomin, Guthix and Zamorak capes are in shop 45 at 5,000,000, never bought back, and wearable with no quests done", () => {
  const added = [[21791, "Imbued Saradomin cape"], [21793, "Imbued Guthix cape"], [21795, "Imbued Zamorak cape"]];
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  PluginManager.getCoreApi().WeaponInterfaceManager.assign = () => {};
  for (const [id, name] of added) {
    assert.equal(shop.originalStock.filter((row) => row.id === id).length, 1, `${name} once`);
    const row = shop.originalStock.find((r) => r.id === id);
    assert.equal(row.price, 5000000, `price of ${name}`);
    assert.equal(row.amount, UNLIMITED, `unlimited ${name}`);
    assert.equal(ItemDefinition.forId(id).getName(), name, `item ${id}`);
    const p = player(5001000);
    ShopManager.open(p, SHOP, true);
    buy(p, SHOP, id);
    assert.equal(p.getInventory().getAmount(id), 1, `bought ${name}: ` + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 1000, `paid 5m for ${name}`);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `${name} stays`);
    assert.equal(p.getInventory().getAmount(COINS), 1000, `${name} pays nothing`);
    assert.match(p.messages.at(-1) ?? "", /cannot be sold/, p.messages.join(" | "));
    const poor = player(4999999);
    ShopManager.open(poor, SHOP, true);
    buy(poor, SHOP, id);
    assert.equal(poor.getInventory().getAmount(id), 0, `${name} refused below 5m`);
    // Wear it with no quests done (only the 50 Magic level requirement applies).
    const w = player();
    for (const skill of Skill.values()) { w.getSkillManager().setMaxLevel(skill, 99); w.getSkillManager().setCurrentLevel(skill, 99, true); }
    w.getInventory().setItem(0, new Item(id, 1));
    EquipPacketListener.equip(w, id, 0, Inventory.INTERFACE_ID);
    const slot = ItemDefinition.forId(id).getEquipmentType().getSlot();
    assert.equal(w.getEquipment().getItems()[slot]?.getId(), id, `wore ${name}: ` + w.messages.join(" | "));
  }
});

test("the six completed god books are in shop 45 at 1,000,000, never bought back, and wearable in the shield slot with no quests done", () => {
  const added = [[3840, "Holy book"], [3842, "Unholy book"], [3844, "Book of Balance"], [12608, "Book of War"], [12610, "Book of Law"], [12612, "Book of Darkness"]];
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  PluginManager.getCoreApi().WeaponInterfaceManager.assign = () => {};
  for (const [id, name] of added) {
    assert.equal(shop.originalStock.filter((row) => row.id === id).length, 1, `${name} once`);
    const row = shop.originalStock.find((r) => r.id === id);
    assert.equal(row.price, 1000000, `price of ${name}`);
    assert.equal(row.amount, UNLIMITED, `unlimited ${name}`);
    assert.equal(ItemDefinition.forId(id).getName(), name, `item ${id}`);
    const p = player(1001000);
    ShopManager.open(p, SHOP, true);
    buy(p, SHOP, id);
    assert.equal(p.getInventory().getAmount(id), 1, `bought ${name}: ` + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 1000, `paid 1m for ${name}`);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `${name} stays`);
    assert.equal(p.getInventory().getAmount(COINS), 1000, `${name} pays nothing`);
    assert.match(p.messages.at(-1) ?? "", /cannot be sold/, p.messages.join(" | "));
    const poor = player(999999);
    ShopManager.open(poor, SHOP, true);
    buy(poor, SHOP, id);
    assert.equal(poor.getInventory().getAmount(id), 0, `${name} refused below 1m`);
    const w = player();
    for (const skill of Skill.values()) { w.getSkillManager().setMaxLevel(skill, 99); w.getSkillManager().setCurrentLevel(skill, 99, true); }
    w.getInventory().setItem(0, new Item(id, 1));
    EquipPacketListener.equip(w, id, 0, Inventory.INTERFACE_ID);
    const slot = ItemDefinition.forId(id).getEquipmentType().getSlot();
    assert.equal(w.getEquipment().getItems()[slot]?.getId(), id, `wore ${name}: ` + w.messages.join(" | "));
  }
});

test("the Saturated heart (27641) replaces the Imbued heart in shop 45 at 100,000,000, buys for 100m, and is never bought back", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  assert.equal(shop.originalStock.filter((row) => row.id === 20724).length, 0, "Imbued heart no longer sold");
  assert.equal(shop.originalStock.filter((row) => row.id === 27641).length, 1, "once");
  const row = shop.originalStock.find((r) => r.id === 27641);
  assert.equal(row.price, 100000000);
  assert.equal(row.amount, UNLIMITED);
  const ids = shop.originalStock.map((r) => r.id);
  assert.equal(ids.indexOf(27641), ids.indexOf(12612) + 1, "after the god books");
  assert.equal(ItemDefinition.forId(27641).getName(), "Saturated heart");
  assert.equal(ShopDefinition.forId(SHOP).getOriginalStock().find((r) => r.id === 27641)?.price, 100000000, "loaded price");
  const p = player(100001000);
  ShopManager.open(p, SHOP, true);
  buy(p, SHOP, 27641);
  assert.equal(p.getInventory().getAmount(27641), 1, "bought: " + p.messages.join(" | "));
  assert.equal(p.getInventory().getAmount(COINS), 1000, "paid 100m");
  sell(p, 27641);
  assert.equal(p.getInventory().getAmount(27641), 1, "heart stays: " + p.messages.join(" | "));
  assert.equal(p.getInventory().getAmount(COINS), 1000, "pays nothing");
  // The Imbued heart and noted Saturated heart are not bought back either.
  for (const id of [20724, 20725, 27647]) {
    const q = player();
    q.getInventory().add(new Item(id, 1), false);
    ShopManager.open(q, SHOP, true);
    sell(q, id);
    assert.equal(q.getInventory().getAmount(id), 1, id + " stays");
    assert.equal(q.getInventory().getAmount(COINS), 0, id + " pays nothing");
  }
  const poor = player(99999999);
  ShopManager.open(poor, SHOP, true);
  buy(poor, SHOP, 27641);
  assert.equal(poor.getInventory().getAmount(27641), 0, "refused below 100m");
  assert.equal(poor.getInventory().getAmount(COINS), 99999999);
});

test("the dwarf multicannon parts and cannonballs are in shop 45, buy at Val's prices, cannonballs in bulk, and are never bought back", () => {
  const runtime = ShopDefinition.forId(SHOP).getOriginalStock();
  for (const id of [6, 8, 10, 12, 2]) assert.equal(runtime.find((row) => row.id === id).amount, UNLIMITED, "unlimited " + id);
  const set = player(750000);
  ShopManager.open(set, SHOP, true);
  for (const id of [6, 8, 10, 12]) buy(set, SHOP, id);
  for (const id of [6, 8, 10, 12]) assert.equal(set.getInventory().getAmount(id), 1, "bought part " + id + ": " + set.messages.join(" | "));
  assert.equal(set.getInventory().getAmount(COINS), 0, "a full set costs 750,000");
  // Bulk cannonballs: one Buy X takes at most 5,000, so 10,000 takes two.
  const balls = player(2_000_000);
  const prompts = [];
  const sender = new Proxy({}, { get: (_t, key) => key === "sendEnterAmountPrompt" ? (t) => { prompts.push(t); return sender; } : () => sender });
  balls.getPacketSender = () => sender;
  ShopManager.open(balls, SHOP, true);
  for (let i = 0; i < 2; i++) {
    const slot = ShopManager.getOpenShop(balls).stock.findIndex((entry) => entry.itemId === 2);
    ShopManager.handleWidgetAction(balls, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId: 2 });
    balls.getEnteredAmountAction().execute(5_000);
    assert.equal(ShopManager.shopsById.get(SHOP).stock.get(2), UNLIMITED, "cannonball stock stays unlimited");
  }
  assert.equal(balls.getInventory().getAmount(2), 10_000, "bought 10,000 cannonballs: " + balls.messages.join(" | "));
  assert.equal(balls.getInventory().getAmount(COINS), 2_000_000 - 10_000 * 200, "paid 200 each");
  for (const id of [6, 8, 10, 12, 2]) {
    const p = player();
    p.getInventory().add(new Item(id, 1), false);
    ShopManager.open(p, SHOP, true);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, id + " stays");
    assert.equal(p.getInventory().getAmount(COINS), 0, id + " pays nothing");
  }
});

test("the treads, boots, rings, Rada's blessing 4, Bonecrusher and Ash sanctifier are in shop 45 at Val's prices, unlimited, and never bought back", () => {
  const NEW = [[31097, 250000000], [13237, 15000000], [13239, 15000000], [13235, 15000000],
    [11773, 5000000], [11771, 5000000], [11770, 5000000], [11772, 5000000],
    [28307, 25000000], [28313, 25000000], [28310, 25000000], [28316, 25000000],
    [2572, 1000000], [12785, 1000000], [22947, 5000000], [13116, 2000000], [25781, 2000000]];
  const runtime = ShopDefinition.forId(SHOP).getOriginalStock();
  for (const [id, price] of NEW) {
    const row = runtime.find((r) => r.id === id);
    assert.ok(row, id + " stocked");
    assert.equal(row.price, price, "price " + id);
    assert.equal(row.amount, UNLIMITED, "unlimited " + id);
    const p = player(price);
    ShopManager.open(p, SHOP, true);
    buy(p, SHOP, id);
    assert.equal(p.getInventory().getAmount(id), 1, "bought " + id + ": " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 0, "paid " + price + " for " + id);
    const s = player();
    s.getInventory().add(new Item(id, 1), false);
    ShopManager.open(s, SHOP, true);
    sell(s, id);
    assert.equal(s.getInventory().getAmount(id), 1, id + " stays");
    assert.equal(s.getInventory().getAmount(COINS), 0, id + " pays nothing");
  }
});
