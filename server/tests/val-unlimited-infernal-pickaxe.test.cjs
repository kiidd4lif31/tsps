// Run after the TS build: node --test tests/val-unlimited-infernal-pickaxe.test.cjs
// Val (MAR-149): Edgeville Skilling Supplies Shop (44, Farmer Bea) sells Infernal pickaxe (13243) for 2,500,000 gp,
// unlimited stock, and Infernal pickaxes never lose charges or turn uncharged when their smelting effect procs.
// Behind "Val:unlimitedInfernalPickaxe" (off under node --test unless turned on).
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
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { Skill } = require("../dist/game/model/Skill");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { ItemIds } = require("../dist/util/IdEnums");
const { ItemIdentifiers } = require("../dist/util/ItemIdentifiers");

const Plugin = require("../plugins/world/ValUnlimitedInfernalPickaxe.plugin");
const InfernalPickaxe = require("../plugins/skills/mining/InfernalPickaxe.Mining");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const SHOP = 44;
const UNLIMITED = 2000000000;
const SWITCH = "Val:unlimitedInfernalPickaxe";
const PICKAXE = 13243;
const UNCHARGED = 13244;
const DRAGON = 11920;
const PRICE = 2500000;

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
  p.setUsername(`infp${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

const count = (p, id) => p.getInventory().getAmount(id);
const order = () => ShopManager.shopsById.get(SHOP).order;

function buy(p, id) {
  const slot = order().indexOf(id) + 1;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot, itemId: id,
  });
}

function withProc(fn) {
  const originalRandom = Math.random;
  Math.random = () => 0;
  try { return fn(); } finally { Math.random = originalRandom; }
}

const smithingXp = (p, skill) => (skill === Skill.SMITHING ? p.smithingXp : 0);

test("item ID: 13243 is the charged Infernal pickaxe, 13244 the uncharged one", () => {
  assert.equal(ItemIds.INFERNAL_PICKAXE, PICKAXE);
  assert.equal(ItemIds.INFERNAL_PICKAXE_UNCHARGED_, UNCHARGED);
  assert.equal(ItemDefinition.forId(PICKAXE).getName(), "Infernal pickaxe");
  assert.equal(ItemDefinition.forId(UNCHARGED).getName(), "Infernal pickaxe (uncharged)");
});

test("the switch is off under node --test, on for the live server, and follows explicit config", () => {
  assert.equal(Plugin._test.SWITCH, SWITCH);
  assert.equal(Plugin._test.isEnabled(), false);
  withConfig({ [SWITCH]: true }, () => assert.equal(Plugin._test.isEnabled(), true));
  withConfig({ [SWITCH]: false }, () => assert.equal(Plugin._test.isEnabled(), false));
  assert.equal(read("world.json").pluginConfig?.[SWITCH], undefined, "unset in world.json");
  assert.ok(!read("custom-shops.json").find((s) => s.id === SHOP).originalStock.some((r) => r.id === PICKAXE), "custom-shops.json unchanged");
  assert.equal(InfernalPickaxe.tryCombustOre.valUnlimitedInfernalPickaxe, true, "plugin wrapped tryCombustOre on load");
});

test("switch off: shop 44 does not sell the Infernal pickaxe and procs still spend charges", () => {
  Plugin._test.addStock();
  assert.ok(!order().includes(PICKAXE));
  const p = player();
  const item = new Item(PICKAXE, 1);
  p.getInventory().add(item, false);
  const held = p.getInventory().getItems().find((i) => i && i.getId() === PICKAXE);
  assert.equal(withProc(() => InfernalPickaxe.tryCombustOre(p, PICKAXE, ItemIds.COPPER_ORE)), true);
  assert.equal(InfernalPickaxe._test.charges(held), 4999);
});

test("switch on: shop 44 adds Infernal pickaxe right after Dragon pickaxe at 2.5m, unlimited, idempotent", () => {
  withConfig({ [SWITCH]: true }, () => {
    const before = [...order()];
    assert.ok(!before.includes(PICKAXE));
    Plugin._test.onShopOpened({ shopId: SHOP });
    const s = ShopManager.shopsById.get(SHOP);
    const expected = [...before];
    expected.splice(before.indexOf(DRAGON) + 1, 0, PICKAXE);
    assert.deepEqual(s.order, expected, "13243 follows the Dragon pickaxe");
    assert.equal(s.itemPrices.get(PICKAXE), PRICE);
    assert.ok(PRICE > s.itemPrices.get(DRAGON), "priced above the Dragon pickaxe");
    assert.equal(s.originalAmounts.get(PICKAXE), UNLIMITED);
    assert.equal(s.stock.get(PICKAXE), UNLIMITED);
    Plugin._test.applyStock?.();
    Plugin._test.addStock();
    Plugin._test.onShopOpened({ shopId: 43 });
    assert.deepEqual(s.order, expected, "idempotent, other shop opens ignored");
  });
});

test("switch on: buying the Infernal pickaxe takes 2,500,000 coins and refuses when 1 gp short; Dragon pickaxe still sold", () => {
  withConfig({ [SWITCH]: true }, () => {
    const p = player(PRICE + 7);
    assert.equal(ShopManager.open(p, SHOP, true), true);
    buy(p, PICKAXE);
    assert.equal(count(p, PICKAXE), 1, "bought: " + p.messages.join(" | "));
    assert.equal(count(p, COINS), 7);
    const bought = p.getInventory().getItems().find((i) => i && i.getId() === PICKAXE);
    assert.equal(InfernalPickaxe._test.charges(bought), 5000, "fresh pickaxe is fully charged");

    const poor = player(PRICE - 1);
    ShopManager.open(poor, SHOP, true);
    buy(poor, PICKAXE);
    assert.equal(count(poor, PICKAXE), 0);
    assert.equal(count(poor, COINS), PRICE - 1);

    const d = player(1000000);
    ShopManager.open(d, SHOP, true);
    buy(d, DRAGON);
    assert.equal(count(d, DRAGON), 1, "Dragon pickaxe still sold");
  });
});

test("switch on: procs still smelt (Smithing XP, ore destroyed) but never spend charges, even on the last charge", () => {
  withConfig({ [SWITCH]: true }, () => {
    const p = player();
    p.getInventory().add(new Item(PICKAXE, 1), false);
    const item = p.getInventory().getItems().find((i) => i && i.getId() === PICKAXE);
    const xpBefore = p.getSkillManager().getExperience(Skill.SMITHING);
    // One base proc with the switch off, to learn this world's Smithing XP per copper combust.
    const ref = player();
    ref.getInventory().add(new Item(PICKAXE, 1), false);
    const refBefore = ref.getSkillManager().getExperience(Skill.SMITHING);
    withProc(() => InfernalPickaxe.tryCombustOre(ref, PICKAXE, ItemIds.COPPER_ORE));
    const perProc = ref.getSkillManager().getExperience(Skill.SMITHING) - refBefore;
    assert.ok(perProc > 0, "a proc grants Smithing XP");
    for (let i = 0; i < 25; i++) {
      assert.equal(withProc(() => InfernalPickaxe.tryCombustOre(p, PICKAXE, ItemIds.COPPER_ORE)), true, "proc " + i);
    }
    assert.equal(p.getSkillManager().getExperience(Skill.SMITHING) - xpBefore, 25 * perProc, "Smithing XP still granted on every proc");
    assert.equal(item.getId(), PICKAXE);
    assert.equal(InfernalPickaxe._test.charges(item), 5000, "no charges spent");

    item.setMetaValue("infernal-pickaxe", { charges: 1 });
    assert.equal(withProc(() => InfernalPickaxe.tryCombustOre(p, PICKAXE, ItemIds.IRON_ORE)), true);
    assert.equal(item.getId(), PICKAXE, "never degrades to uncharged");
    assert.deepEqual(item.getMetaValue("infernal-pickaxe"), { charges: 1 });
  });
});

test("switch on: a worn Infernal pickaxe keeps its charges too", () => {
  withConfig({ [SWITCH]: true }, () => {
    const p = player();
    p.getEquipment().setItem(Equipment.WEAPON_SLOT, new Item(PICKAXE, 1));
    const worn = p.getEquipment().getItems()[Equipment.WEAPON_SLOT];
    assert.equal(worn.getId(), PICKAXE);
    assert.equal(withProc(() => InfernalPickaxe.tryCombustOre(p, PICKAXE, ItemIds.RUNITE_ORE)), true);
    assert.equal(worn.getId(), PICKAXE);
    assert.equal(InfernalPickaxe._test.charges(worn), 5000);
  });
});

test("switch on: uncharged Infernal pickaxes a player already owns are recharged on login and proc again", () => {
  const p = player();
  p.getInventory().add(new Item(UNCHARGED, 1), false);
  p.getInventory().add(new Item(25369, 1), false);
  Plugin._test.onPlayerLogin({ player: p });
  assert.equal(count(p, UNCHARGED), 1, "login does nothing while the switch is off");

  withConfig({ [SWITCH]: true }, () => {
    Plugin._test.onPlayerLogin({ player: p });
    assert.equal(count(p, UNCHARGED), 0);
    assert.equal(count(p, PICKAXE), 1);
    assert.equal(count(p, 25369), 0);
    assert.equal(count(p, 25063), 1, "(or) variant recharged to its own charged form");

    const q = player();
    q.getInventory().add(new Item(UNCHARGED, 1), false);
    assert.equal(withProc(() => InfernalPickaxe.tryCombustOre(q, UNCHARGED, ItemIds.COPPER_ORE)), true, "procs after recharge");
    assert.equal(count(q, PICKAXE), 1);
    assert.equal(count(q, UNCHARGED), 0);
  });
});

test("switch off again: base charge use returns", () => {
  const p = player();
  p.getInventory().add(new Item(PICKAXE, 1), false);
  const item = p.getInventory().getItems().find((i) => i && i.getId() === PICKAXE);
  withProc(() => InfernalPickaxe.tryCombustOre(p, PICKAXE, ItemIds.COPPER_ORE));
  assert.equal(InfernalPickaxe._test.charges(item), 4999);
});
