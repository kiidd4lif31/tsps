// Run after a build: node --test tests/val-vannaka-prayer-armour.test.cjs
// Val (MAR-133): Vannaka's Edgeville Melee Shop (40, Vannaka 403) sells the full Sunfire fanatic set (helm 28933
// 1,000,000, cuirass 28936 1,500,000, chausses 28939 2,000,000) and the full Proselyte set (sallet 9672 8,000,
// hauberk 9674 12,000, cuisse 9676 10,000, tasset 9678 10,000), unlimited. Switch "Val:vannakaPrayerArmour": off
// under node --test unless set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Val = require("../plugins/npcs/ValVannakaPrayerArmour.plugin.js");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 40;
const EXPECTED = [
  [28933, "Sunfire fanatic helm", 1_000_000],
  [28936, "Sunfire fanatic cuirass", 1_500_000],
  [28939, "Sunfire fanatic chausses", 2_000_000],
  [9672, "Proselyte sallet", 8_000],
  [9674, "Proselyte hauberk", 12_000],
  [9676, "Proselyte cuisse", 10_000],
  [9678, "Proselyte tasset", 10_000],
];

const realGetPluginConfig = PM.getPluginConfig;
function setSwitch(value) {
  PM.getPluginConfig = function (key, fallback) {
    if (key === Val._test.SWITCH) return value === undefined ? fallback : value;
    return realGetPluginConfig.call(this, key, fallback);
  };
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername("vpa" + Math.floor(Math.random() * 1e6));
  p.setRegistered(true);
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? () => sender : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  if (coins) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}
const display = (p) => ShopManager.getOpenShop(p).stock;
function buy(p, itemId, option, buttonNum, amount) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum, option, slot: slot + 1, itemId,
  });
  if (amount !== undefined) p.getEnteredAmountAction().execute(amount);
}

test("the cache names of the seven pieces, they are wearable, and the plugin's price list", () => {
  for (const [id, n] of EXPECTED) {
    const d = ItemDefinition.forId(id);
    assert.equal(d.getName(), n, "item " + id);
    assert.equal(d.isNoted(), false, n + " unnoted");
    assert.ok(d.getEquipmentType().slot >= 0, n + " equippable");
  }
  assert.deepEqual(Val._test.STOCK, EXPECTED.map(([id, , price]) => [id, price]));
});

test("shop 40 is Vannaka's Edgeville Melee Shop, opened by Vannaka (403)", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const s = data.find((x) => x.id === SHOP);
  assert.equal(s.name, "Edgeville Melee Shop");
  assert.equal(s.currency, "COINS");
  assert.ok(s.npcInteractions.some((n) => n.npcIds.includes(403)), "Vannaka opens shop 40");
});

test("the switch is off under node --test by default, so shop 40 does not stock the seven pieces", () => {
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  assert.equal(Val._test.isEnabled(), false);
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const shown = new Set(display(p).map((e) => e.itemId));
  for (const [id] of EXPECTED) assert.equal(shown.has(id), false, id + " not stocked with the switch off");
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const stock = data.find((s) => s.id === SHOP).originalStock.map((r) => r.id);
  for (const [id] of EXPECTED) assert.equal(stock.includes(id), false, id + " not in custom-shops.json");
});

test("with the switch on, shop 40 shows both full sets at their prices, unlimited, and Buy 1 / Buy X charge exactly", () => {
  setSwitch(true);
  try {
    const p = player();
    assert.equal(ShopManager.open(p, SHOP, true), true);
    const shown = new Map(display(p).map((e) => [e.itemId, e]));
    for (const [id, n, price] of EXPECTED) {
      const e = shown.get(id);
      assert.ok(e, n + " on display");
      assert.equal(e.price, price, n + " price");
      assert.ok(e.amount >= UNLIMITED, n + " unlimited");
      assert.equal(display(p).filter((x) => x.itemId === id).length, 1, n + " once");
    }
    ShopManager.open(p, SHOP, true);
    assert.equal(display(p).filter((x) => x.itemId === 9672).length, 1, "reopening does not add twice");
    for (const [id, n, price] of EXPECTED) {
      const b = player(price + 7);
      ShopManager.open(b, SHOP, true);
      buy(b, id, "Buy 1", 1);
      assert.equal(b.getInventory().getAmount(id), 1, "bought " + n + ": " + b.messages.join(" | "));
      assert.equal(b.getInventory().getAmount(COINS), 7, "paid " + price + " for " + n);
      const c = player(price * 2 + 3);
      ShopManager.open(c, SHOP, true);
      buy(c, id, "Buy X", 6, 2);
      assert.equal(c.getInventory().getAmount(id), 2, "bought two " + n + ": " + c.messages.join(" | "));
      assert.equal(c.getInventory().getAmount(ItemDefinition.forId(id).getNoteId()), 0, n + " delivered unnoted");
      assert.equal(c.getInventory().getAmount(COINS), 3, "paid " + price + " each for two " + n);
      assert.ok(ShopManager.shopsById.get(SHOP).stock.get(id) >= UNLIMITED, n + " stock stays unlimited");
      const poor = player(price - 1);
      ShopManager.open(poor, SHOP, true);
      buy(poor, id, "Buy 1", 1);
      assert.equal(poor.getInventory().getAmount(id), 0, "cannot afford " + n);
    }
    // Existing stock is unchanged.
    assert.equal(shown.get(4151)?.price, 2500000, "abyssal whip still 2.5m");
    assert.equal(shown.get(1127)?.price, 38300, "rune platebody still 38,300");
  } finally {
    setSwitch(undefined);
  }
});

test("with the switch explicitly off, nothing is added", () => {
  setSwitch(false);
  try {
    assert.equal(Val._test.isEnabled(), false);
    assert.equal(Val._test.addStock(), false);
  } finally {
    setSwitch(undefined);
  }
});
