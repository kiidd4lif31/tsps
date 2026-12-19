// Run after a build: node --test tests/val-birdhouses-secateurs.test.cjs
// Val (MAR-135): Edgeville Skilling Supplies (44) sells Magic secateurs (7409, 40,000) and every bird house tier
// (Bird house 21512 already stocked; Oak 21515, Willow 21518, Teak 21521, Maple 22192, Mahogany 22195, Yew 22198,
// Magic 22201, Redwood 22204 at their GE guide prices), unlimited. Bird houses are ready 10 minutes after they are
// filled with seeds (instead of 50). Emptying a bird house gives no bird's nests and pays coins by tier: 20,000,
// 30,000, 40,000, 55,000, 70,000, 90,000, 115,000, 145,000, 180,000. Switch "Val:skillingBirdhousesAndSecateurs":
// off under node --test unless set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
const { execFileSync } = require("node:child_process");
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
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const C = require("../plugins/skills/hunter/Context.Hunter");
const Birdhouses = require("../plugins/skills/hunter/Birdhouses.Hunter");
const Val = require("../plugins/world/ValSkillingBirdhousesAndSecateurs.plugin.js");
const FarmingModel = require("../plugins/skills/farming/Model.Farming");
const FarmingData = require("../plugins/skills/farming/Data.Farming");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 44;
const SWITCH = "Val:skillingBirdhousesAndSecateurs";
const MIN = 60 * 1000;
const MAGIC_SECATEURS = 7409;
const BIRD_HOUSES = [
  [21512, "Bird house", 428], [21515, "Oak bird house", 456], [21518, "Willow bird house", 1133],
  [21521, "Teak bird house", 1319], [22192, "Maple bird house", 1055], [22195, "Mahogany bird house", 1164],
  [22198, "Yew bird house", 1073], [22201, "Magic bird house", 1750], [22204, "Redwood bird house", 1961],
];
const ADDED = [[MAGIC_SECATEURS, "Magic secateurs", 40000], ...BIRD_HOUSES.slice(1)];
const TIER_COINS = [20000, 30000, 40000, 55000, 70000, 90000, 115000, 145000, 180000];
const NESTS = [5070, 5071, 5072, 5073, 5074, 5075, 7413, 13653, 22798, 22799, 22800, 22801, 19712, 19714, 19716, 19718, 23127];

const realGetPluginConfig = PM.getPluginConfig;
function setSwitch(value) {
  PM.getPluginConfig = function (key, fallback) {
    if (key === SWITCH) return value === undefined ? fallback : value;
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

let index = 8100;
function player(coins = 0) {
  const p = new Player(null);
  p.setIndex(index++);
  p.setUsername("vbs" + index);
  p.setRegistered(true);
  const sender = new Proxy({}, { get: (_t, key) => key === "sendEnterAmountPrompt" ? () => sender : () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (m) => { p.messages.push(String(m)); };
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

// ---------------------------------------------------------------- bird house fixture (as tests/birdhouses.test.cjs)
function fixture() {
  const dropped = [], messages = [], attributes = new Map(), area = null, xpGained = [];
  let location = new C.H.core.Location(3677, 3882, 0);
  const sender = new Proxy({}, { get: () => () => {} });
  const p = {
    getAttribute: key => attributes.get(key), setAttribute: (key, value) => attributes.set(key, value),
    getPacketSender: () => sender, sendMessage: message => messages.push(String(message)),
    getEquipment: () => ({ getItems: () => [] }),
    getSkillManager: () => ({ getCurrentLevel: () => 99, getMaxLevel: () => 99, addExperiences: (s, x) => xpGained.push(x), stopSkillable() {} }),
    getCombat: () => ({ getTarget: () => null, getAttacker: () => null }),
    isRegistered: () => true, getHitpoints: () => 99, busy: () => false, performAnimation() {},
    getBank: () => ({ getItems: () => [], contains: () => false }),
    getLocation: () => location, moveTo: to => { location = to; }, getPrivateArea: () => area, getUsername: () => "ValBirdhouse",
  };
  const inventory = new Inventory(p);
  p.getInventory = () => inventory;
  const core = PM.getCoreApi();
  C.H.core = { ...core, ItemOnGroundManager: { registerLocation: (_, item) => dropped.push([item.getId(), item.getAmount()]) } };
  C.H.api = { emitCustomEvent() {} };
  C.H.data = require("../plugins/skills/hunter/Data.Hunter").build(core);
  C.H.tick = 0; C.H.actions.clear(); C.H.players.clear();
  Birdhouses.initialize();
  const id = [...Birdhouses.bases.keys()][0];
  const at = location, object = { getId: () => id, getLocation: () => at, getPrivateArea: () => area };
  return { player: p, inventory, object, dropped, messages, xpGained, id };
}

/** Put a seeded bird house of the given tier, filled ageMs ago, on the fixture's space. */
function seededHouse(f, tier, ageMs, seeds = 10) {
  const state = f.player.getAttribute(Birdhouses.ATTRIBUTE) ?? {};
  f.player.setAttribute(Birdhouses.ATTRIBUTE, state);
  state[f.id] = { tier, seeds, filled: seeds === 10 ? Date.now() - ageMs : 0 };
  return state[f.id];
}

function ticks(n = 3) { for (let i = 0; i < n; i++) { C.H.tick++; C.processActions(); } }

/** Empty the house with every nest roll winning, so nests would certainly appear with the switch off. */
function emptyLucky(f, method = "empty") {
  const random = Math.random;
  Math.random = () => 0;
  try { Birdhouses[method]({ player: f.player, object: f.object }); ticks(); } finally { Math.random = random; }
}

const allItems = (f) => {
  const out = [...f.dropped];
  for (const it of f.inventory.getItems()) {
    if (it && it.getId() > 0) out.push([it.getId(), it.getAmount()]);
  }
  return out;
};
const countOf = (f, id) => allItems(f).filter(([i]) => i === id).reduce((s, [, a]) => s + a, 0);
const nestCount = (f) => allItems(f).filter(([i]) => NESTS.includes(i) || /^(Bird|Clue) nest/.test(ItemDefinition.forId(i)?.getName?.() ?? "")).reduce((s, [, a]) => s + a, 0);

// ---------------------------------------------------------------- switch

test("the switch is unset in world.json, off under node --test, on outside it, and an explicit value wins", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false, "unset in world.json");
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  assert.equal(Val._test.isEnabled(), false, "off under node --test");
  const plugin = path.resolve(__dirname, "..", "plugins", "world", "ValSkillingBirdhousesAndSecateurs.plugin.js");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const script = "process.chdir(" + JSON.stringify(path.resolve(__dirname, "..")) + "); console.log(require(" + JSON.stringify(plugin) + ")._test.isEnabled())";
  const out = execFileSync(process.execPath, ["-e", script], { env, encoding: "utf8" });
  assert.equal(out.trim(), "true", "on for the live server when unset");
  try {
    setSwitch(true); assert.equal(Val._test.isEnabled(), true);
    setSwitch(false); assert.equal(Val._test.isEnabled(), false);
  } finally { setSwitch(undefined); }
});

// ---------------------------------------------------------------- shop

test("item names: Magic secateurs and all nine bird house tiers", () => {
  assert.equal(ItemDefinition.forId(MAGIC_SECATEURS).getName(), "Magic secateurs");
  for (const [id, name] of BIRD_HOUSES) assert.equal(ItemDefinition.forId(id).getName(), name, "item " + id);
  assert.deepEqual(Val._test.STOCK, ADDED.map(([id, , price]) => [id, price]));
  assert.deepEqual(Val._test.TIER_COINS, TIER_COINS);
});

test("switch off: shop 44 does not stock Magic secateurs or the higher bird houses, and custom-shops.json is unchanged", () => {
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const shown = new Map(display(p).map((e) => [e.itemId, e]));
  for (const [id, name] of ADDED) assert.equal(shown.has(id), false, name + " not stocked with the switch off");
  assert.equal(shown.get(21512)?.price, 428, "regular Bird house still sold at 428");
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const stock = data.find((s) => s.id === SHOP).originalStock.map((r) => r.id);
  for (const [id] of ADDED) assert.equal(stock.includes(id), false, id + " not in custom-shops.json");
  assert.ok(stock.includes(21512) && stock.includes(8792) && stock.includes(2347) && stock.includes(1755), "Bird house, clockwork, hammer, chisel stay in shop 44");
});

test("switch on: shop 44 stocks Magic secateurs and all nine bird house tiers, unlimited, and players can buy them", () => {
  setSwitch(true);
  try {
    const p = player();
    assert.equal(ShopManager.open(p, SHOP, true), true);
    const shown = new Map(display(p).map((e) => [e.itemId, e]));
    for (const [id, name, price] of [[MAGIC_SECATEURS, "Magic secateurs", 40000], ...BIRD_HOUSES]) {
      const e = shown.get(id);
      assert.ok(e, name + " on display");
      assert.equal(e.price, price, name + " price");
      assert.ok(e.amount >= UNLIMITED, name + " unlimited");
      assert.equal(display(p).filter((x) => x.itemId === id).length, 1, name + " once");
    }
    ShopManager.open(p, SHOP, true);
    assert.equal(display(p).filter((x) => x.itemId === MAGIC_SECATEURS).length, 1, "reopening does not add twice");
    for (const [id, name, price] of ADDED) {
      const b = player(price + 7);
      ShopManager.open(b, SHOP, true);
      buy(b, id, "Buy 1", 1);
      const note = ItemDefinition.forId(id).getNoteId();
      const got = b.getInventory().getAmount(id) + (note > 0 ? b.getInventory().getAmount(note) : 0);
      assert.equal(got, 1, "bought " + name + ": " + b.messages.join(" | "));
      assert.equal(b.getInventory().getAmount(COINS), 7, "paid " + price + " for " + name);
      const c = player(price * 3 + 5);
      ShopManager.open(c, SHOP, true);
      buy(c, id, "Buy X", 6, 3);
      const got3 = c.getInventory().getAmount(id) + (note > 0 ? c.getInventory().getAmount(note) : 0);
      assert.equal(got3, 3, "bought three " + name + ": " + c.messages.join(" | "));
      assert.equal(c.getInventory().getAmount(COINS), 5, "paid " + price + " each for three " + name);
      const poor = player(price - 1);
      ShopManager.open(poor, SHOP, true);
      buy(poor, id, "Buy 1", 1);
      assert.equal(poor.getInventory().getAmount(id) + (note > 0 ? poor.getInventory().getAmount(note) : 0), 0, "cannot afford " + name);
    }
    assert.equal(shown.get(5329)?.price, 120, "normal secateurs still 120");
  } finally { setSwitch(undefined); }
});

// ---------------------------------------------------------------- Magic secateurs

test("Magic secateurs can be worn with no quest done, and give the 10% Farming yield bonus carried or worn", () => {
  for (const on of [false, true]) {
    setSwitch(on);
    try {
      const p = player();
      p.setHitpoints?.(10);
      p.getInventory().addItem(new Item(MAGIC_SECATEURS, 1));
      const slot = p.getInventory().getSlotForItemId(MAGIC_SECATEURS);
      EquipPacketListener.equip(p, MAGIC_SECATEURS, slot, Inventory.INTERFACE_ID);
      const worn = p.getEquipment().getItems().some((it) => it && it.getId() === MAGIC_SECATEURS);
      assert.equal(worn, true, "Magic secateurs equipped (switch " + on + "): " + p.messages.join(" | "));
    } finally { setSwitch(undefined); }
  }
  assert.equal(FarmingData.FORMULAS.yield.secateursMultiplier, 0.10, "10% secateurs bonus");
  const herb = [...FarmingData.CROPS.values()].find((c) => c.type === "HERB");
  assert.ok(herb, "a herb crop");
  const without = FarmingModel.saveLifeChance(herb, 70, false);
  const withIt = FarmingModel.saveLifeChance(herb, 70, true);
  assert.ok(withIt > without, "magic secateurs raise the herb save-life chance: " + without + " -> " + withIt);
});

// ---------------------------------------------------------------- timer

test("switch off: a bird house still needs the default 50 minutes", () => {
  setSwitch(undefined);
  const f = fixture();
  seededHouse(f, 0, 49 * MIN);
  emptyLucky(f);
  assert.ok(f.player.getAttribute(Birdhouses.ATTRIBUTE)[f.id], "not ready at 49 minutes");
  assert.ok(f.messages.some((m) => /will be ready in \d+ minutes/.test(m)), f.messages.join(" | "));
  const g = fixture();
  seededHouse(g, 0, 50 * MIN + 1000);
  emptyLucky(g);
  assert.equal(g.player.getAttribute(Birdhouses.ATTRIBUTE)[g.id], undefined, "ready after 50 minutes");
  assert.equal(Birdhouses.ready({ seeds: 10, tier: 0, filled: Date.now() - 11 * MIN }), false);
});

test("switch on: a bird house is ready 10 minutes after it is filled, one seed per minute, and pays full loot and XP", () => {
  setSwitch(true);
  try {
    assert.equal(Val._test.duration(Birdhouses.DURATION), 10 * MIN);
    const f = fixture();
    const house = seededHouse(f, 0, 9 * MIN);
    assert.equal(Birdhouses.ready(house), false, "not ready at 9 minutes");
    emptyLucky(f);
    assert.ok(f.player.getAttribute(Birdhouses.ATTRIBUTE)[f.id], "still there at 9 minutes");
    assert.ok(f.messages.some((m) => m === "The birdhouse will be ready in 1 minutes."), f.messages.join(" | "));
    house.filled = Date.now() - 5 * MIN - 1000;
    assert.equal(Birdhouses.seedLevel(house), 5, "five seeds used after five minutes (one per minute)");
    house.filled = Date.now() - 10 * MIN - 1000;
    assert.equal(Birdhouses.seedLevel(house), 0, "all ten seeds used after ten minutes");
    assert.equal(Birdhouses.ready(house), true, "ready after 10 minutes");
    emptyLucky(f);
    assert.equal(f.player.getAttribute(Birdhouses.ATTRIBUTE)[f.id], undefined, "emptied after 10 minutes");
    assert.equal(countOf(f, 8792), 1, "clockwork back");
    const feathers = countOf(f, C.H.core.ItemIdentifiers.FEATHER);
    assert.ok(feathers >= 30 && feathers <= 60, "feathers " + feathers);
    assert.equal(countOf(f, C.H.core.ItemIdentifiers.RAW_BIRD_MEAT), 10, "ten raw bird meat");
    assert.ok(f.xpGained.length > 0, "Hunter XP given");
    for (let tier = 0; tier < 9; tier++) {
      assert.equal(Birdhouses.ready({ seeds: 10, tier, filled: Date.now() - 10 * MIN - 500 }), true, "tier " + tier + " ready at 10 minutes");
      assert.equal(Birdhouses.ready({ seeds: 10, tier, filled: Date.now() - 9 * MIN }), false, "tier " + tier + " not ready at 9 minutes");
    }
  } finally { setSwitch(undefined); }
});

// ---------------------------------------------------------------- rewards

test("switch off: emptying a bird house still rolls bird's nests and gives no bonus coins", () => {
  setSwitch(undefined);
  const f = fixture();
  seededHouse(f, 0, 51 * MIN);
  emptyLucky(f);
  assert.equal(f.player.getAttribute(Birdhouses.ATTRIBUTE)[f.id], undefined);
  assert.ok(nestCount(f) > 0, "nests rolled with the switch off");
  assert.equal(countOf(f, COINS), 0, "no coins with the switch off");
  assert.ok(f.messages.some((m) => /retrieving .*nests?, 10 dead birds/.test(m)), f.messages.join(" | "));
});

test("switch on: no bird's nests, coins by tier (20,000 regular, 180,000 redwood, strictly increasing), 0 caught pays 0", () => {
  setSwitch(true);
  try {
    for (let tier = 0; tier < 9; tier++) {
      const f = fixture();
      seededHouse(f, tier, 10 * MIN + 1000);
      emptyLucky(f);
      assert.equal(f.player.getAttribute(Birdhouses.ATTRIBUTE)[f.id], undefined, "tier " + tier + " emptied");
      assert.equal(nestCount(f), 0, "tier " + tier + ": no bird's nests");
      assert.equal(f.inventory.getAmount(COINS), TIER_COINS[tier], "tier " + tier + " coins");
      assert.equal(countOf(f, 8792), 1, "tier " + tier + " clockwork back");
      assert.equal(countOf(f, C.H.core.ItemIdentifiers.RAW_BIRD_MEAT), 10, "tier " + tier + " raw bird meat");
      assert.ok(f.messages.some((m) => m === "Your birdhouse pays you " + TIER_COINS[tier].toLocaleString("en-US") + " coins."), f.messages.join(" | "));
      assert.ok(f.messages.some((m) => /retrieving 10 dead birds/.test(m)), "no nest count in the summary: " + f.messages.join(" | "));
      const g = fixture();
      seededHouse(g, tier, 10 * MIN + 1000);
      emptyLucky(g, "reset");
      assert.equal(nestCount(g), 0, "tier " + tier + " reset: no bird's nests");
      assert.equal(g.inventory.getAmount(COINS), TIER_COINS[tier], "tier " + tier + " reset coins");
    }
    for (let tier = 1; tier < 9; tier++) assert.ok(TIER_COINS[tier] > TIER_COINS[tier - 1], "tier " + tier + " pays more");

    assert.equal(Val._test.coinsFor({ tier: 0, seeds: 10, filled: Date.now() }), 0);
    assert.equal(Val._test.coinsFor({ tier: 8, seeds: 4, filled: 0 }), 0);
    assert.equal(Val._test.coinsFor({ tier: 0, seeds: 10, filled: Date.now() - 5 * MIN - 500 }), 10000, "half the birds: half the coins");
    const early = fixture();
    seededHouse(early, 0, 0);
    emptyLucky(early);
    assert.ok(early.player.getAttribute(Birdhouses.ATTRIBUTE)[early.id], "not ready, not emptied");
    assert.equal(countOf(early, COINS), 0, "0 caught: 0 gp");
    const dismantled = fixture();
    seededHouse(dismantled, 8, 5 * MIN);
    emptyLucky(dismantled, "dismantle");
    assert.equal(countOf(dismantled, COINS), 0, "dismantle before ready: no coins");
    assert.equal(countOf(dismantled, 8792), 1);
  } finally { setSwitch(undefined); }
});

test("switch on: coins go to the bank when the inventory is full, and to the ground when the bank is full too", () => {
  setSwitch(true);
  try {
    const I = C.H.core.ItemIdentifiers;
    const f = fixture();
    for (let slot = 0; slot < 28; slot++) f.inventory.setItem(slot, new Item(I.BRONZE_BAR, 1));
    seededHouse(f, 1, 11 * MIN);
    const tab = { items: new Map(), contains(id) { return this.items.has(id); }, getFreeSlots() { return 10; },
      getAmount(id) { return this.items.get(id) ?? 0; }, adds(id, n) { this.items.set(id, this.getAmount(id) + n); } };
    f.player.getBank = (t) => (t === 0 ? tab : null);
    emptyLucky(f);
    assert.equal(tab.getAmount(COINS), 30000, "oak coins banked");
    assert.ok(f.messages.some((m) => m === "Your birdhouse pays you 30,000 coins, sent to your bank."), f.messages.join(" | "));

    const g = fixture();
    for (let slot = 0; slot < 28; slot++) g.inventory.setItem(slot, new Item(I.BRONZE_BAR, 1));
    seededHouse(g, 8, 11 * MIN);
    emptyLucky(g);
    assert.ok(g.messages.some((m) => m === "Your birdhouse pays you 180,000 coins, dropped at your feet."), g.messages.join(" | "));
  } finally { setSwitch(undefined); }
});
