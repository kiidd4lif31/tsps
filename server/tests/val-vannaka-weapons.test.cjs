// Run after a build: node --test tests/val-vannaka-weapons.test.cjs
// Val (MAR-110): Vannaka's Edgeville Melee Shop (40) sells Scorching bow 29591, Emberlight 29589 and Purging staff
// 29594 at 50,000,000, Toxic Staff of the Dead 12904 at 12,000,000, Dragon claws 13652 at 30,000,000 and Burning
// claws 29577 at 25,000,000, unlimited. The Toxic staff never uses scales. Switch "Val:vannakaWeapons": off under
// node --test unless set.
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
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Val = require("../plugins/npcs/ValVannakaWeapons.plugin.js");
const ToxicStaff = require("../plugins/items/ToxicStaffOfTheDead.plugin.js");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 40;
const SCORCHING_BOW = 29591, EMBERLIGHT = 29589, PURGING_STAFF = 29594;
const TOXIC_STAFF = 12904, TOXIC_UNCHARGED = 12902, DRAGON_CLAWS = 13652, BURNING_CLAWS = 29577;
const KEY = "toxic-staff-charges";
const EXPECTED = [
  [SCORCHING_BOW, "Scorching bow", 50_000_000], [EMBERLIGHT, "Emberlight", 50_000_000],
  [PURGING_STAFF, "Purging staff", 50_000_000], [TOXIC_STAFF, "Toxic Staff of the Dead", 12_000_000],
  [DRAGON_CLAWS, "Dragon claws", 30_000_000], [BURNING_CLAWS, "Burning claws", 25_000_000],
];

let savedConfig;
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
  p.setUsername("vw" + Math.floor(Math.random() * 1e6));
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
function buyX(p, itemId, amount) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId,
  });
  p.getEnteredAmountAction().execute(amount);
}
function buy1(p, itemId) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 1, option: "Buy 1", slot: slot + 1, itemId,
  });
}

test("the cache names of the six weapons, and the plugin's price list", () => {
  for (const [id, n] of EXPECTED) assert.equal(ItemDefinition.forId(id).getName(), n, "item " + id);
  assert.deepEqual(Val._test.STOCK, EXPECTED.map(([id, , price]) => [id, price]));
});

test("the switch is off under node --test by default, so shop 40 does not stock the six and the Toxic staff keeps its charges", () => {
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  assert.equal(Val._test.isEnabled(), false);
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const shown = new Set(display(p).map((e) => e.itemId));
  for (const [id] of EXPECTED) assert.equal(shown.has(id), false, id + " not stocked with the switch off");
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const stock = data.find((s) => s.id === SHOP).originalStock.map((r) => r.id);
  for (const [id] of EXPECTED) assert.equal(stock.includes(id), false, id + " not in custom-shops.json");
  const staff = new Item(TOXIC_STAFF, 1);
  staff.setMetaValue(KEY, 100);
  const w = wielder(staff);
  ToxicStaff._test.processCombatUpkeep(w);
  assert.equal(staff.getMetaValue(KEY), 90, "base drain of ten on entering combat");
});

test("with the switch on, shop 40 shows all six at Val's prices, unlimited, and Buy 1 / Buy X charge exactly", () => {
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
    // Reopening does not add them twice.
    ShopManager.open(p, SHOP, true);
    assert.equal(display(p).filter((x) => x.itemId === DRAGON_CLAWS).length, 1);
    for (const [id, n, price] of EXPECTED) {
      const b = player(price + 7);
      ShopManager.open(b, SHOP, true);
      buy1(b, id);
      assert.equal(b.getInventory().getAmount(id), 1, "bought " + n + ": " + b.messages.join(" | "));
      assert.equal(b.getInventory().getAmount(COINS), 7, "paid " + price + " for " + n);
      const c = player(price * 2 + 3);
      ShopManager.open(c, SHOP, true);
      buyX(c, id, 2);
      assert.equal(c.getInventory().getAmount(id), 2, "bought two " + n + ": " + c.messages.join(" | "));
      assert.equal(c.getInventory().getAmount(COINS), 3, "paid " + price + " each for two " + n);
      const poor = player(price - 1);
      ShopManager.open(poor, SHOP, true);
      buy1(poor, id);
      assert.equal(poor.getInventory().getAmount(id), 0, "cannot afford " + n);
    }
    // Existing stock is unchanged.
    assert.equal(shown.get(4151)?.price, 2500000, "abyssal whip still 2.5m");
  } finally {
    setSwitch(undefined);
  }
});

function wielder(staff, { inCombat = true } = {}) {
  const p = player();
  p.getEquipment().setItem(Equipment.WEAPON_SLOT, staff);
  p.getCombat = () => ({ getTarget: () => (inCombat ? {} : null) });
  return p;
}

test("with the switch on, the Toxic staff never drains scales, works at 0 charges, and an uncharged one turns charged", () => {
  setSwitch(true);
  try {
    const full = new Item(TOXIC_STAFF, 1);
    full.setMetaValue(KEY, 500);
    const w = wielder(full);
    ToxicStaff._test.processCombatUpkeep(w);
    w.setAttribute("toxic-staff:combat-charge-at", Date.now() - 120000);
    ToxicStaff._test.processCombatUpkeep(w);
    assert.equal(full.getMetaValue(KEY), 500, "no scales used");
    assert.equal(full.getId(), TOXIC_STAFF);

    const empty = new Item(TOXIC_STAFF, 1);
    const w2 = wielder(empty);
    ToxicStaff._test.processCombatUpkeep(w2);
    assert.equal(empty.getId(), TOXIC_STAFF, "0 stored charges does not uncharge it");
    assert.ok(!w2.messages.some((m) => /run out of scales/.test(m)));

    const uncharged = new Item(TOXIC_UNCHARGED, 1);
    const w3 = wielder(uncharged);
    ToxicStaff._test.processCombatUpkeep(w3);
    assert.equal(uncharged.getId(), TOXIC_STAFF, "uncharged staff becomes charged without scales");

    const checked = player();
    const staff = new Item(TOXIC_STAFF, 1);
    staff.setMetaValue(KEY, 12);
    PM.emitItemAction({ player: checked, item: staff, itemId: TOXIC_STAFF, slot: 0, clickType: 3, option: "Check", interfaceId: 149, handled: false });
    assert.ok(checked.messages.includes("Your toxic staff has unlimited charges."), checked.messages.join(" | "));
  } finally {
    setSwitch(undefined);
  }
});

test("with the switch on, a Toxic staff bought from Vannaka comes charged and full, and login fills the ones held", () => {
  setSwitch(true);
  try {
    const b = player(12_000_000);
    ShopManager.open(b, SHOP, true);
    buy1(b, TOXIC_STAFF);
    const bought = b.getInventory().getItems().find((i) => i?.getId() === TOXIC_STAFF);
    assert.ok(bought, "bought: " + b.messages.join(" | "));
    assert.equal(bought.getMetaValue(KEY), 11000, "full 11,000 charges");

    const p = player();
    p.getInventory().setItem(0, new Item(TOXIC_UNCHARGED, 1));
    const drained = new Item(TOXIC_STAFF, 1);
    drained.setMetaValue(KEY, 3);
    p.getEquipment().setItem(Equipment.WEAPON_SLOT, drained);
    Val._test.fillOnLogin({ player: p });
    assert.equal(p.getInventory().getItems()[0].getId(), TOXIC_STAFF, "uncharged in inventory becomes charged");
    assert.equal(p.getInventory().getItems()[0].getMetaValue(KEY), 11000);
    assert.equal(drained.getMetaValue(KEY), 11000, "drained worn staff refilled");
  } finally {
    setSwitch(undefined);
  }
});

test("with the switch explicitly off, nothing is added", () => {
  setSwitch(false);
  try {
    assert.equal(Val._test.isEnabled(), false);
    const req = { unlimited: false };
    Val._test.answerUnlimited(req);
    assert.equal(req.unlimited, false);
  } finally {
    setSwitch(undefined);
  }
});
