// Run after a build: node --test tests/val-magic-shop-salve-delivery.test.cjs
// Val (MAR-117): Edgeville Magic Shop (41) sells the Kodai wand (21006, 30m) and Blood/Ice/Smoke/Shadow ancient
// sceptre (28260/28262/28264/28266, 15m each), unlimited, no buyback. Edgeville Untradeables Shop (45) sells
// Salve amulet(ei) (12018, 2.5m), unlimited, no buyback. A player with no quests equips all of them and the
// Divine rune pouch works. Potion Shop (3) hands divine super potions over noted; overloads that don't fit in the
// inventory go to the bank. Switches are off under node --test unless set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Skill } = require("../dist/game/model/Skill");
const { Bank } = require("../dist/game/model/container/impl/Bank");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Val = require("../plugins/npcs/ValMagicShopAndSalve.plugin.js");
const Overloads = require("../plugins/items/ValDivineOverloads.plugin.js");
const Pouch = require("../plugins/items/runepouch/Common.RunePouch");

const COINS = 995, UNLIMITED = 2_000_000_000;
const MAGIC = 41, UNTRADEABLES = 45, POTIONS = 3, FISHMONGER = 43;
const KODAI = 21006;
const SCEPTRES = [[28260, "Blood ancient sceptre"], [28262, "Ice ancient sceptre"], [28264, "Smoke ancient sceptre"], [28266, "Shadow ancient sceptre"]];
const SALVE_EI = 12018;
const DIVINE_RUNE_POUCH = 27281;
const DIVINES = [[23685, 23686], [23697, 23698], [23709, 23710], [23721, 23722], [23733, 23734], [23745, 23746], [24623, 24624], [24635, 24636]];
const OVERLOAD = 11730, OVERLOAD_PLUS = 20996;

const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (key, value) => { if (value === undefined) switches.delete(key); else switches.set(key, value); };
let core;

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PM.emitServerStartup({});
  PM.getCoreApi().WeaponInterfaceManager.assign = () => {};
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

function buyer(coins = 0) {
  const p = new Player(null);
  p.setUsername("valmar117" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  for (const skill of Skill.values()) {
    p.getSkillManager().setMaxLevel(skill, 99);
    p.getSkillManager().setCurrentLevel(skill, 99, true);
  }
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

function buy(p, shopId, itemId, option) {
  assert.equal(ShopManager.open(p, shopId, true), true);
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " on display in shop " + shopId);
  ShopManager.handleWidgetAction(p, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option, slot: slot + 1, itemId });
}

function sell(p, shopId, itemId) {
  assert.equal(ShopManager.open(p, shopId, true), true);
  const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === itemId);
  ShopManager.handleWidgetAction(p, { groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId });
}

function equipFromBag(p, id) {
  p.getInventory().setItem(0, new Item(id, 1));
  EquipPacketListener.equip(p, id, 0, Inventory.INTERFACE_ID);
  const slot = ItemDefinition.forId(id).getEquipmentType().getSlot();
  return p.getEquipment().getItems()[slot]?.getId() === id;
}

function bankAmount(p, id) {
  let total = 0;
  for (let tab = 0; tab < Bank.BANK_SEARCH_TAB_INDEX; tab++) total += p.getBank(tab)?.getAmount(id) ?? 0;
  return total;
}

function fillInventory(p, keepFree, filler = 1511) { // logs
  const inv = p.getInventory();
  while (inv.getFreeSlots() > keepFree) inv.add(new Item(filler, 1), false);
}

const MAIN = Val._test.SWITCH, OVERLOAD_SWITCH = Overloads._test.SWITCH;
const NOTED = Overloads._test.NOTED_SWITCH, BANK = Overloads._test.BANK_SWITCH;

test("cache ids: Kodai wand, the wieldable Ancient sceptres, Salve amulet(ei)", () => {
  assert.equal(ItemDefinition.forId(KODAI).getName(), "Kodai wand");
  assert.equal(ItemDefinition.forId(KODAI).isNoted(), false);
  for (const [id, name] of SCEPTRES) {
    assert.equal(ItemDefinition.forId(id).getName(), name);
    assert.ok(ItemDefinition.forId(id).getPlaceholderId() > 0, name + " is a real item with a bank placeholder");
  }
  const autocast = core.Autocasting.ancientSceptres();
  for (const [id, name] of SCEPTRES) assert.ok(autocast.includes(id), name + " autocasts Ancient Magicks");
  assert.equal(ItemDefinition.forId(SALVE_EI).getName(), "Salve amulet(ei)");
  assert.equal(ItemDefinition.forId(OVERLOAD).getNoteId(), -1, "Overload (4) has no noted form");
  assert.equal(ItemDefinition.forId(OVERLOAD_PLUS).getNoteId(), -1, "Overload (+)(4) has no noted form");
});

test("switches: off under node --test when unset, and unset in world.json", () => {
  setSwitch(MAIN, undefined);
  assert.equal(Val._test.isEnabled(), false);
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  for (const key of [MAIN, NOTED, BANK]) assert.equal(world.pluginConfig?.[key], undefined, key);
});

test("with the switch off, shops 41 and 45 are unchanged", () => {
  setSwitch(MAIN, undefined);
  Val._test.addStock();
  const magic = ShopManager.shopsById.get(MAGIC);
  assert.equal(magic.definition.getName(), "Edgeville Magic Shop");
  for (const id of [KODAI, ...SCEPTRES.map(([id]) => id)]) assert.equal(magic.originalAmounts.has(id), false, id + " not stocked");
  const untr = ShopManager.shopsById.get(UNTRADEABLES);
  assert.equal(untr.originalAmounts.has(SALVE_EI), false, "no Salve amulet(ei)");
  const request = { shopId: MAGIC, itemId: KODAI, sellable: true };
  Val._test.refuseBuyback(request);
  assert.equal(request.sellable, true);
});

test("with the switch on, the Magic Shop (41) stocks Kodai wand at 30m and the four Ancient sceptres at 15m, unlimited, and purchases charge exactly that", () => {
  setSwitch(MAIN, true);
  Val._test.addStock();
  Val._test.addStock();
  const s = ShopManager.shopsById.get(MAGIC);
  for (const [id, price] of [[KODAI, 30_000_000], ...SCEPTRES.map(([id]) => [id, 15_000_000])]) {
    assert.equal(s.originalAmounts.get(id), UNLIMITED, id + " unlimited");
    assert.equal(s.itemPrices.get(id), price, id + " price");
    assert.equal(s.order.filter((x) => x === id).length, 1, id + " listed once");
    const p = buyer(price + 7);
    buy(p, MAGIC, id, "Buy 1");
    assert.equal(p.getInventory().getAmount(id), 1, "bought " + id + ": " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 7, id + " charged exactly " + price);
    const poor = buyer(price - 1);
    buy(poor, MAGIC, id, "Buy 1");
    assert.equal(poor.getInventory().getAmount(id), 0, "too few coins can't buy " + id);
  }
});

test("the Magic Shop (41) does not buy back the Kodai wand (or its note) or the Ancient sceptres", () => {
  setSwitch(MAIN, true);
  Val._test.addStock();
  for (const id of [KODAI, 21007, 28260, 28262, 28264, 28266]) {
    const p = buyer(0);
    p.getInventory().add(new Item(id, 1), false);
    sell(p, MAGIC, id);
    assert.equal(p.getInventory().getAmount(id), 1, id + " stays: " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 0, id + " pays nothing");
  }
});

test("with the switch on, the Untradeables Shop (45) stocks Salve amulet(ei) at 2,500,000, unlimited; buying charges exactly that; no buyback", () => {
  setSwitch(MAIN, true);
  Val._test.addStock();
  const s = ShopManager.shopsById.get(UNTRADEABLES);
  assert.equal(s.definition.getName(), "Edgeville Untradeables Shop");
  assert.equal(s.originalAmounts.get(SALVE_EI), UNLIMITED);
  assert.equal(s.itemPrices.get(SALVE_EI), 2_500_000);
  assert.equal(s.order.filter((x) => x === SALVE_EI).length, 1);
  const p = buyer(2_500_003);
  buy(p, UNTRADEABLES, SALVE_EI, "Buy 1");
  assert.equal(p.getInventory().getAmount(SALVE_EI), 1, p.messages.join(" | "));
  assert.equal(p.getInventory().getAmount(COINS), 3, "charged exactly 2,500,000");
  for (const id of [SALVE_EI, 25278, 26782]) {
    const q = buyer(0);
    q.getInventory().add(new Item(id, 1), false);
    sell(q, UNTRADEABLES, id);
    assert.equal(q.getInventory().getAmount(id), 1, id + " stays");
    assert.equal(q.getInventory().getAmount(COINS), 0);
  }
});

test("a player with no quests done equips the Kodai wand, all four Ancient sceptres and Salve amulet(ei)", () => {
  setSwitch(MAIN, true);
  for (const id of [KODAI, ...SCEPTRES.map(([id]) => id), SALVE_EI]) {
    const p = buyer(0); // fresh player, no quests completed
    assert.equal(equipFromBag(p, id), true, id + " equipped: " + p.messages.join(" | "));
    assert.ok(!p.messages.some((m) => /quest/i.test(m)), id + ": " + p.messages.join(" | "));
  }
  // Skill requirements still apply: 74 Magic can't wield a sceptre (75 Magic).
  const low = buyer(0);
  low.getSkillManager().setMaxLevel(Skill.MAGIC, 74);
  low.getSkillManager().setCurrentLevel(Skill.MAGIC, 74, true);
  assert.equal(equipFromBag(low, 28260), false, "75 Magic still needed");
});

test("a player with no quests can use the Divine rune pouch (27281) as a 4-slot pouch", () => {
  const p = buyer(0);
  p.getInventory().add(new Item(DIVINE_RUNE_POUCH, 1), false);
  const pouch = Pouch.findPouch(p);
  assert.ok(pouch, "pouch found");
  assert.equal(Pouch.slotCount(p, pouch), 4);
});

test("with the switches off, Potion Shop (3) Buy 1 of a divine super potion stays unnoted and overloads that don't fit are not banked", () => {
  setSwitch(OVERLOAD_SWITCH, true);
  setSwitch(NOTED, undefined);
  setSwitch(BANK, undefined);
  Overloads._test.startup();
  const p = buyer(1_000_000);
  buy(p, POTIONS, 23685, "Buy 1");
  assert.equal(p.getInventory().getAmount(23685), 1, "unnoted");
  assert.equal(p.getInventory().getAmount(23686), 0);
  const q = buyer(1_000_000);
  fillInventory(q, 2);
  buy(q, POTIONS, OVERLOAD, "Buy 10");
  assert.equal(q.getInventory().getAmount(OVERLOAD), 2, "only the free slots: " + q.messages.join(" | "));
  assert.equal(bankAmount(q, OVERLOAD), 0, "nothing banked");
  setSwitch(OVERLOAD_SWITCH, undefined);
});

test("Potion Shop (3) hands divine super potions over noted, Buy 1 and Buy 10, charging the shop price", () => {
  setSwitch(OVERLOAD_SWITCH, true);
  setSwitch(NOTED, true);
  Overloads._test.startup();
  const s = ShopManager.shopsById.get(POTIONS);
  for (const [id, note] of DIVINES) {
    const price = s.itemPrices.get(id);
    const p = buyer(1_000_000);
    buy(p, POTIONS, id, "Buy 1");
    assert.equal(p.getInventory().getAmount(note), 1, id + " Buy 1 noted: " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(id), 0);
    buy(p, POTIONS, id, "Buy 10");
    assert.equal(p.getInventory().getAmount(note), 11, id + " Buy 10 noted");
    assert.equal(1_000_000 - p.getInventory().getAmount(COINS), 11 * price, id + " charged 11 x " + price);
  }
  const q = buyer(1_000_000);
  buy(q, POTIONS, OVERLOAD, "Buy 1");
  assert.equal(q.getInventory().getAmount(OVERLOAD), 1);
  setSwitch(NOTED, undefined);
  setSwitch(OVERLOAD_SWITCH, undefined);
});

for (const [shopId, price] of [[POTIONS, null], [FISHMONGER, 11600]]) {
  test("shop " + shopId + ": overloads bought in bulk with too few free slots go to the bank, charged only for what is delivered", () => {
    setSwitch(OVERLOAD_SWITCH, true);
    setSwitch(BANK, true);
    Overloads._test.startup();
    Overloads._test.installOverloadBankDelivery();
    for (const id of [OVERLOAD, OVERLOAD_PLUS]) {
      const unit = price ?? ShopManager.shopsById.get(shopId).itemPrices.get(id);
      const p = buyer(10_000_000);
      fillInventory(p, 3);
      buy(p, shopId, id, "Buy 10");
      assert.equal(bankAmount(p, id), 10, id + " x10 banked: " + p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(id), 0);
      assert.equal(10_000_000 - p.getInventory().getAmount(COINS), 10 * unit, "charged 10 x " + unit);
      assert.ok(p.messages.some((m) => m.includes("sent to your bank")), p.messages.join(" | "));
      buy(p, shopId, id, "Buy 50");
      assert.equal(bankAmount(p, id), 60, "Buy 50 banked too");
      assert.equal(10_000_000 - p.getInventory().getAmount(COINS), 60 * unit);
      ShopManager.handleItemContainerAction(p, { kind: "buy_sell", containerId: ShopManager.ITEMS_INTERFACE_ID,
        slot: ShopManager.getOpenShop(p).stock.findIndex((e) => e.itemId === id), itemId: id, amount: 7 });
      assert.equal(bankAmount(p, id), 67, "Buy X 7 banked");
      const r = buyer(10_000_000);
      buy(r, shopId, id, "Buy 5");
      assert.equal(r.getInventory().getAmount(id), 5, "fits: inventory");
      assert.equal(bankAmount(r, id), 0);
      const poor = buyer(3 * unit);
      fillInventory(poor, 1);
      buy(poor, shopId, id, "Buy 10");
      assert.equal(bankAmount(poor, id), 3, "only 3 affordable: " + poor.messages.join(" | "));
      assert.equal(poor.getInventory().getAmount(COINS), 0);
    }
    setSwitch(BANK, undefined);
    setSwitch(OVERLOAD_SWITCH, undefined);
  });
}
