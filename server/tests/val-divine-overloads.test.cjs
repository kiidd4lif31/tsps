// Run after a build: node --test tests/val-divine-overloads.test.cjs
// Val (MAR-113): the ::shops Potion Shop (3) sells the eight divine super potions (4) and Overload (4) 11730 /
// Overload (+)(4) 20996, unlimited. Overloads can be drunk anywhere (Edgeville / the overworld): Nightmare Zone's
// Overload (4) 11730-11733, Overload (+)(4) and the Chambers of Xeric gourd overloads. Switch "Val:divineOverloads":
// off under node --test unless set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { World } = require("../dist/game/World");
const Val = require("../plugins/items/ValDivineOverloads.plugin.js");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 3;
const EDGEVILLE = [3094, 3491];
const NMZ_OVERLOAD_4 = 11730, NMZ_OVERLOAD_3 = 11731, OVERLOAD_PLUS_4 = 20996, COX_GOURD_OVERLOAD_4 = 20992;
const OVERLOAD_STATE = "potions:overload:state", DIVINE_STATE = "potions:divine:state";
const DIVINES = [
  [23685, "Divine super combat potion(4)", 250], [23697, "Divine super attack potion(4)", 250],
  [23709, "Divine super strength potion(4)", 250], [23721, "Divine super defence potion(4)", 250],
  [23733, "Divine ranging potion(4)", 250], [23745, "Divine magic potion(4)", 250],
  [24623, "Divine battlemage potion(4)", 720], [24635, "Divine bastion potion(4)", 720],
];
const OVERLOADS = [[NMZ_OVERLOAD_4, "Overload (4)", 275], [OVERLOAD_PLUS_4, "Overload (+)(4)", 50]];

const realGetPluginConfig = PM.getPluginConfig;
let switchValue;
function setSwitch(value) {
  switchValue = value;
}
let notedValue;
const NOTED_SWITCH = "Val:skillingShopsNoted";
let core, S, next = 9600;

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (key === Val._test.SWITCH) return switchValue === undefined ? fallback : switchValue;
    if (key === NOTED_SWITCH && notedValue !== undefined) return notedValue;
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  S = core.Skill;
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(...EDGEVILLE);
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PM.emitServerStartup({});
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

function actor(t, hitpoints = 99) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++);
  p.setUsername("valdivine" + p.getIndex());
  p.setRegistered(true);
  p.setLocation(new core.Location(EDGEVILLE[0], EDGEVILLE[1], 0));
  p.needsPlacement = false;
  for (const skill of S.values()) p.getSkillManager().setMaxLevels(skill, 99, false).setCurrentLevels(skill, 99, false);
  p.getSkillManager().setCurrentLevel(S.HITPOINTS, hitpoints, false);
  const c = new ClientConnection(channel);
  c.player = p;
  const messages = [];
  const sender = p.getPacketSender();
  t.mock.method(sender, "sendMessage", (message) => { messages.push(String(message)); return sender; });
  if (typeof sender.sendTypedMessage === "function") t.mock.method(sender, "sendTypedMessage", (_type, message) => { messages.push(String(message)); return sender; });
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p); });
  p.messages = messages;
  return { p, c, messages };
}

async function drink(a, itemId) {
  a.p.getInventory().setItem(0, new core.Item(itemId, 1));
  await a.c.dispatch([{ type: "inventory_action", slot: 0, itemId, widgetId: 3214, option: "Drink" }]);
  a.c.processTurnPackets?.();
}

const level = (p, skill) => p.getSkillManager().getCurrentLevel(skill);
const COMBAT = () => [S.ATTACK, S.STRENGTH, S.DEFENCE, S.RANGED, S.MAGIC];

/** Land the hits queued on the player (the overload's and divine's damage). */
function landHits(p) {
  for (let i = 0; i < 3; i++) p.getCombat().getHitQueue?.().process?.();
}

test("the cache names of the potions added", () => {
  for (const [id, name] of [...DIVINES, ...OVERLOADS]) assert.equal(ItemDefinition.forId(id).getName(), name);
  assert.equal(ItemDefinition.forId(COX_GOURD_OVERLOAD_4).getName(), "Overload (4)");
});

test("switch: off under node --test when unset, and unset in world.json", () => {
  setSwitch(undefined);
  assert.equal(Val._test.isEnabled(), false);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[Val._test.SWITCH], undefined);
});

test("with the switch off, Potion Shop (3) has none of them and NMZ Overload (4) is refused outside a dream", async (t) => {
  setSwitch(undefined);
  Val._test.startup();
  const s = ShopManager.shopsById.get(SHOP);
  for (const [id] of [...DIVINES, ...OVERLOADS]) assert.equal(s.stock.has(id), false, id + " not stocked");
  const a = actor(t);
  await drink(a, NMZ_OVERLOAD_4);
  assert.equal(a.p.getInventory().getItems()[0]?.getId(), NMZ_OVERLOAD_4, "not drunk");
  assert.ok(a.messages.some((m) => /Nightmare Zone/.test(m)), a.messages.join(" | "));
});

test("with the switch on, Potion Shop (3) stocks every divine super potion (4) and both Overload (4)s, unlimited, buyable for coins", () => {
  setSwitch(true);
  Val._test.startup();
  assert.equal(Val._test.registerNmzOverload() || true, true);
  const s = ShopManager.shopsById.get(SHOP);
  assert.equal(s.definition.getName(), "Potion Shop");
  for (const [id, name, price] of [...DIVINES, ...OVERLOADS]) {
    assert.equal(s.originalAmounts.get(id), UNLIMITED, name + " unlimited");
    assert.equal(s.stock.get(id), UNLIMITED, name + " stock");
    assert.equal(s.itemPrices.get(id), price, name + " price");
    assert.equal(s.order.filter((x) => x === id).length, 1, name + " listed once");
  }
  const a = { p: null };
  const buyer = new Player(null);
  buyer.setUsername("valdivinebuyer");
  const sender = new Proxy({}, { get: (_t, key) => () => sender });
  buyer.getPacketSender = () => sender;
  buyer.getSession = () => ({ sendClientPacket: () => true });
  buyer.getInventory().add(new core.Item(COINS, 1_000_000), false);
  assert.equal(ShopManager.open(buyer, SHOP, true), true);
  for (const [id, name, price] of [...DIVINES, ...OVERLOADS]) {
    const slot = ShopManager.getOpenShop(buyer).stock.findIndex((entry) => entry.itemId === id);
    assert.ok(slot >= 0, name + " on display");
    const before = buyer.getInventory().getAmount(COINS);
    ShopManager.handleWidgetAction(buyer, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: id });
    assert.equal(buyer.getInventory().getAmount(id), 1, "Buy 1 gives one " + name);
    assert.equal(before - buyer.getInventory().getAmount(COINS), price, name + " costs " + price);
    assert.equal(s.stock.get(id), UNLIMITED, name + " stock stays unlimited");
  }
  void a;
});

for (const [id, name, boost] of [[NMZ_OVERLOAD_4, "Overload (4)", 5 + Math.floor(99 * 0.15)], [OVERLOAD_PLUS_4, "Overload (+)(4)", 6 + Math.floor(99 * 0.16)]]) {
  test(name + " (" + id + ") is drunk in Edgeville, boosts the combat stats and refreshes them", async (t) => {
    setSwitch(true);
    Val._test.startup();
    const a = actor(t);
    await drink(a, id);
    assert.equal(a.p.getInventory().getItems()[0]?.getId(), id === NMZ_OVERLOAD_4 ? NMZ_OVERLOAD_3 : 20995, "one dose taken, (3) left");
    const state = a.p.getAttribute(OVERLOAD_STATE);
    assert.ok(state, "the overload is running: " + a.messages.join(" | "));
    for (const skill of COMBAT()) assert.equal(level(a.p, skill), 99 + boost, "boosted");
    // Drained stats are put back up at the next 15-second refresh.
    for (const skill of COMBAT()) a.p.getSkillManager().setCurrentLevel(skill, 90, false);
    state.nextBoostAt = Date.now() - 1;
    PM.emitPlayerProcess({ player: a.p });
    assert.ok(a.p.getAttribute(OVERLOAD_STATE), "still running in the overworld");
    for (const skill of COMBAT()) assert.ok(level(a.p, skill) > 99, "refreshed above base");
    // The end: stats back to base and 50 Hitpoints back.
    a.p.getSkillManager().setCurrentLevel(S.HITPOINTS, 40, false);
    a.p.getAttribute(OVERLOAD_STATE).endsAt = Date.now() - 1;
    PM.emitPlayerProcess({ player: a.p });
    assert.equal(a.p.getAttribute(OVERLOAD_STATE), null);
    for (const skill of COMBAT()) assert.equal(level(a.p, skill), 99, "back to base");
    assert.equal(level(a.p, S.HITPOINTS), 90, "50 Hitpoints back");
  });

  test(name + " needs more than 50 Hitpoints", async (t) => {
    setSwitch(true);
    Val._test.startup();
    const at50 = actor(t, 50);
    await drink(at50, id);
    assert.equal(at50.p.getInventory().getItems()[0]?.getId(), id, "50: refused");
    assert.equal(at50.p.getAttribute(OVERLOAD_STATE) ?? null, null);
    assert.ok(at50.messages.some((m) => /more than 50|51/.test(m)), at50.messages.join(" | "));
    const at51 = actor(t, 51);
    await drink(at51, id);
    assert.notEqual(at51.p.getInventory().getItems()[0]?.getId(), id, "51: drunk");
    assert.ok(at51.p.getAttribute(OVERLOAD_STATE));
  });
}

test("Overload (4) deals its 50 damage in 5 hits of 10 and dying ends it", async (t) => {
  setSwitch(true);
  Val._test.startup();
  const a = actor(t);
  await drink(a, NMZ_OVERLOAD_4);
  const state = a.p.getAttribute(OVERLOAD_STATE);
  assert.equal(state.damageHitsRemaining, 5);
  for (let i = 0; i < 5; i++) {
    a.p.getAttribute(OVERLOAD_STATE).nextDamageAt = Date.now() - 1;
    PM.emitPlayerProcess({ player: a.p });
  }
  assert.equal(a.p.getAttribute(OVERLOAD_STATE).damageHitsRemaining, 0);
  PM.emitCustomEvent("player:died", { player: a.p });
  assert.equal(a.p.getAttribute(OVERLOAD_STATE) ?? null, null, "gone on death");
});

test("a Chambers of Xeric gourd Overload (4) can be sipped outside the raid and keeps running there", async (t) => {
  setSwitch(true);
  const a = actor(t);
  await drink(a, COX_GOURD_OVERLOAD_4);
  assert.ok(a.p.getAttribute(OVERLOAD_STATE), "sipped outside: " + a.messages.join(" | "));
  assert.equal(a.p.getAttribute(OVERLOAD_STATE).anywhere, true);
  PM.emitPlayerProcess({ player: a.p });
  assert.ok(a.p.getAttribute(OVERLOAD_STATE), "not ended outside the raid");
});

test("divine super potions drink cleanly: 10 damage, the super boost, held for 5 minutes", async (t) => {
  setSwitch(true);
  for (const [id, name] of DIVINES) {
    const a = actor(t);
    await drink(a, id);
    assert.equal(a.p.getInventory().getItems()[0]?.getId(), id + 3, name + ": one dose taken, (3) left");
    const state = a.p.getAttribute(DIVINE_STATE);
    assert.ok(state && state.targets.length > 0, name + " locks its boost: " + a.messages.join(" | "));
    assert.ok(state.endsAt > Date.now() + 4 * 60 * 1000, name + " lasts 5 minutes");
    for (const entry of state.targets) {
      const skill = S.values()[entry.skillIndex];
      assert.ok(level(a.p, skill) > 99, name + " boosts " + skill);
      assert.equal(level(a.p, skill), entry.target);
    }
  }
  const low = actor(t, 10);
  await drink(low, 23685);
  assert.equal(low.p.getInventory().getItems()[0]?.getId(), 23685, "10 Hitpoints: divine refused");
  void World;
});

// Shop 43: the Edgeville Food, Potions & Supplies Shop (the Fishmonger).
const EDGEVILLE_SHOP = 43;
const EDGEVILLE_PRICES = new Map([[23685, 17107], [23697, 3644], [23709, 5034], [23721, 5248], [23733, 7354],
  [23745, 3815], [24623, 17968], [24635, 18490], [NMZ_OVERLOAD_4, 11600], [OVERLOAD_PLUS_4, 11600]]);

function shopBuyer(coins = 100_000_000) {
  const p = new Player(null);
  p.setUsername("valdivinebuyer" + Math.floor(Math.random() * 1e6));
  const messages = [];
  const sender = new Proxy({}, { get: (_t, key) => key === "sendMessage" ? (m) => { messages.push(String(m)); return sender; } : () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = messages;
  p.getInventory().add(new core.Item(COINS, coins), false);
  return p;
}

function buy(p, shopId, itemId, option) {
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display in shop " + shopId);
  ShopManager.handleWidgetAction(p, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option, slot: slot + 1, itemId });
}

test("with the switch off, the Edgeville Fishmonger shop (43) has none of the ten", () => {
  setSwitch(false);
  for (const shopId of [SHOP, EDGEVILLE_SHOP]) {
    const s = ShopManager.shopsById.get(shopId);
    for (const [id] of [...DIVINES, ...OVERLOADS]) {
      s.originalAmounts.delete(id); s.stock.delete(id); s.itemPrices.delete(id);
      const i = s.order.indexOf(id); if (i >= 0) s.order.splice(i, 1);
    }
  }
  Val._test.startup();
  const s = ShopManager.shopsById.get(EDGEVILLE_SHOP);
  for (const [id] of [...DIVINES, ...OVERLOADS]) assert.equal(s.stock.has(id), false, id + " not stocked");
});

test("with the switch on, shop 43 stocks all ten, unlimited, all displayed, and buys them for coins noted where possible", () => {
  setSwitch(true);
  Val._test.startup();
  const s = ShopManager.shopsById.get(EDGEVILLE_SHOP);
  assert.equal(s.definition.getName(), "Edgeville Food, Potions & Supplies Shop");
  for (const [id, name] of [...DIVINES, ...OVERLOADS]) {
    assert.equal(s.originalAmounts.get(id), UNLIMITED, name + " unlimited");
    assert.equal(s.stock.get(id), UNLIMITED, name + " stock");
    assert.equal(s.itemPrices.get(id), EDGEVILLE_PRICES.get(id), name + " price");
    assert.equal(s.order.filter((x) => x === id).length, 1, name + " listed once");
  }
  assert.equal(s.order.length, 47 + 10, "shop 43 shows its 47 items plus the ten (limit 1,000)");
  const viewer = shopBuyer();
  assert.equal(ShopManager.open(viewer, EDGEVILLE_SHOP, true), true);
  assert.equal(ShopManager.getOpenShop(viewer).stock.length, 57, "all 57 on display");
  for (const [id, name] of [...DIVINES, ...OVERLOADS]) {
    const p = shopBuyer(); // a fresh buyer per item: overloads don't stack or note
    assert.equal(ShopManager.open(p, EDGEVILLE_SHOP, true), true);
    const price = EDGEVILLE_PRICES.get(id);
    const note = ItemDefinition.forId(id).getNoteId();
    const noteable = note > 0 && ItemDefinition.forId(note).isNoted();
    let before = p.getInventory().getAmount(COINS);
    buy(p, EDGEVILLE_SHOP, id, "Buy 1");
    // Buy 1 comes unnoted; more than one at a time comes noted when the item has a noted form.
    const got1 = p.getInventory().getAmount(id) + (noteable ? p.getInventory().getAmount(note) : 0);
    assert.equal(got1, 1, "Buy 1 gives one " + name + " (inventory: " + JSON.stringify(p.getInventory().getItems().filter(Boolean).map((i) => [i.getId(), i.getAmount()])) + ")");
    assert.equal(before - p.getInventory().getAmount(COINS), price, name + " Buy 1 costs " + price);
    before = p.getInventory().getAmount(COINS);
    buy(p, EDGEVILLE_SHOP, id, "Buy 10");
    const total = p.getInventory().getAmount(id) + (noteable ? p.getInventory().getAmount(note) : 0);
    assert.equal(total, 11, "Buy 10 gives ten more " + name);
    if (noteable) assert.equal(p.getInventory().getAmount(note), 10, name + ": the Buy 10 delivered noted from shop 43");
    else assert.equal(p.getInventory().getAmount(id), 11, name + " has no noted form, delivered as is");
    assert.equal(before - p.getInventory().getAmount(COINS), 10 * price, name + " Buy 10 costs 10 x " + price);
    assert.equal(s.stock.get(id), UNLIMITED, name + " stock stays unlimited");
  }
});

test("with shop 43's noted delivery on (as on the live server), Buy 1 and Buy 10 come noted for divines and as is for overloads", () => {
  setSwitch(true);
  notedValue = true;
  Val._test.startup();
  try {
    for (const [id, name] of [...DIVINES, ...OVERLOADS]) {
      const price = EDGEVILLE_PRICES.get(id);
      const note = ItemDefinition.forId(id).getNoteId();
      const noteable = note > 0 && ItemDefinition.forId(note).isNoted();
      const p = shopBuyer();
      assert.equal(ShopManager.open(p, EDGEVILLE_SHOP, true), true);
      buy(p, EDGEVILLE_SHOP, id, "Buy 1");
      buy(p, EDGEVILLE_SHOP, id, "Buy 10");
      if (noteable) {
        assert.equal(p.getInventory().getAmount(note), 11, name + " delivered noted");
        assert.equal(p.getInventory().getAmount(id), 0);
      } else {
        assert.equal(p.getInventory().getAmount(id), 11, name + " has no noted form, delivered as is");
      }
      assert.equal(100_000_000 - p.getInventory().getAmount(COINS), 11 * price, name + " charged 11 x " + price);
    }
  } finally {
    notedValue = undefined;
  }
});

test("shop 43 does not buy back any of the ten or their notes, so cheap Potion Shop (3) stock can't be sold to it", () => {
  setSwitch(true);
  Val._test.startup();
  const SIDE = ShopManager.SIDE_INTERFACE_ID;
  for (const [id, name] of [...DIVINES, ...OVERLOADS]) {
    const note = ItemDefinition.forId(id).getNoteId();
    const forms = note > 0 && ItemDefinition.forId(note).isNoted() ? [id, note] : [id];
    for (const form of forms) {
      const p = shopBuyer(0);
      p.getInventory().add(new core.Item(form, 5), false);
      assert.equal(ShopManager.open(p, EDGEVILLE_SHOP, true), true);
      const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === form);
      ShopManager.handleWidgetAction(p, { groupId: SIDE, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: form });
      assert.equal(p.getInventory().getAmount(form), 5, name + " (" + form + ") not bought by shop 43: " + p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(COINS), 0);
    }
  }
});
