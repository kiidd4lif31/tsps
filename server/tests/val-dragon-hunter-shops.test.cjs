// Run after a build: node --test tests/val-dragon-hunter-shops.test.cjs
// Val (MAR-73): Dragon hunter gear, enchanted dragon bolts, Saturated heart and Slayer helmet (i).
// - Edgeville Ranged Shop (42, Lowe): Sapphire/Ruby/Diamond dragon bolts (e) 21940/21944/21946 at 2,500 each,
//   Armadyl crossbow 11785 at 30,000,000, Dragon hunter crossbow 21012 at 75,000,000.
// - Edgeville Magic Shop (41): Dragon hunter wand 30070 at 20,000,000.
// - Edgeville Melee Shop (40, Vannaka): Dragon hunter lance 22978 at 75,000,000.
// - Edgeville Untradeables Shop (45): Saturated heart 27641 at 100,000,000 instead of the Imbued heart 20724,
//   and Slayer helmet (i) 11865 at 35,000,000; neither bought back.
// All unlimited stock (2,000,000,000). The Armadyl crossbow and Dragon hunter weapons are not bought back,
// because the ::shops Range Weapon Shop (9) sells the crossbows far cheaper.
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
const { NPC } = require("../dist/game/entity/impl/npc/NPC");
const { Location } = require("../dist/game/model/Location");
const { Item } = require("../dist/game/model/Item");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Skill } = require("../dist/game/model/Skill");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Effects = require("../dist/game/content/combat/EquipmentEffects");

const COINS = 995, UNLIMITED = 2_000_000_000;
const LOWES = 42, MAGIC = 41, VANNAKA = 40, UNTRADEABLES = 45, RANGE_WEAPON_SHOP = 9;
const SAPPHIRE_DBE = 21940, RUBY_DBE = 21944, DIAMOND_DBE = 21946;
const ARMADYL_CROSSBOW = 11785, DHCB = 21012, DH_WAND = 30070, DH_LANCE = 22978;
const IMBUED_HEART = 20724, SATURATED_HEART = 27641, SLAYER_HELM_I = 11865;

const EXPECTED = {
  [LOWES]: [[SAPPHIRE_DBE, "Sapphire dragon bolts (e)", 2500], [RUBY_DBE, "Ruby dragon bolts (e)", 2500],
    [DIAMOND_DBE, "Diamond dragon bolts (e)", 2500], [ARMADYL_CROSSBOW, "Armadyl crossbow", 30000000],
    [DHCB, "Dragon hunter crossbow", 75000000]],
  [MAGIC]: [[DH_WAND, "Dragon hunter wand", 20000000]],
  [VANNAKA]: [[DH_LANCE, "Dragon hunter lance", 75000000]],
  [UNTRADEABLES]: [[SATURATED_HEART, "Saturated heart", 100000000], [SLAYER_HELM_I, "Slayer helmet (i)", 35000000]],
};

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
  core = PM.getCoreApi();
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});
after(() => PM.emitServerShutdown({}));

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername("dh" + Math.floor(Math.random() * 1e6));
  p.setRegistered(true);
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  if (coins) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}
const name = (id) => ItemDefinition.forId(id).getName();
const display = (p) => ShopManager.getOpenShop(p).stock;
const data = () => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));

function buyX(p, itemId, amount) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId,
  });
  assert.equal(p.prompts.at(-1), "How many would you like to buy?");
  p.getEnteredAmountAction().execute(amount);
}
function sell(p, id) {
  const slot = p.getInventory().getItems().findIndex((item) => item?.getId() === id);
  assert.ok(slot >= 0, id + " in inventory");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: id,
  });
}

test("the cache names and ids of every item", () => {
  for (const rows of Object.values(EXPECTED)) for (const [id, n] of rows) assert.equal(name(id), n, "item " + id);
  assert.equal(name(IMBUED_HEART), "Imbued heart");
});

test("the shop ids: 42 Lowe's ranged, 41 magic, 40 Vannaka melee, 45 untradeables", () => {
  const shops = data();
  assert.equal(shops.find((s) => s.id === LOWES).name, "Edgeville Ranged Shop");
  assert.deepEqual(shops.find((s) => s.id === LOWES).npcInteractions, [{ npcIds: [2883], optionSlot: 3 }]);
  assert.equal(shops.find((s) => s.id === MAGIC).name, "Edgeville Magic Shop");
  assert.equal(shops.find((s) => s.id === VANNAKA).name, "Edgeville Melee Shop");
  assert.equal(shops.find((s) => s.id === UNTRADEABLES).name, "Edgeville Untradeables Shop");
});

for (const [shopId, rows] of Object.entries(EXPECTED)) {
  test("shop " + shopId + " stocks the new items at Val's prices, unlimited, and charges those prices", () => {
    const s = data().find((entry) => entry.id === Number(shopId));
    const p = player();
    assert.equal(ShopManager.open(p, Number(shopId), true), true);
    const shown = new Map(display(p).map((entry) => [entry.itemId, entry]));
    for (const [id, n, price] of rows) {
      const row = s.originalStock.find((r) => r.id === id);
      assert.ok(row, n + " in shop " + shopId + " data");
      assert.equal(s.originalStock.filter((r) => r.id === id).length, 1, n + " once");
      assert.equal(row.price, price, n + " data price");
      assert.equal(row.amount, UNLIMITED, n + " unlimited in data");
      const entry = shown.get(id);
      assert.ok(entry, n + " on display in shop " + shopId);
      assert.equal(entry.price, price, n + " displayed price");
      assert.ok(entry.amount >= UNLIMITED, n + " unlimited on display");
      const count = [SAPPHIRE_DBE, RUBY_DBE, DIAMOND_DBE].includes(id) ? 10 : 1;
      const b = player(price * count + 5);
      ShopManager.open(b, Number(shopId), true);
      buyX(b, id, count);
      assert.equal(b.getInventory().getAmount(id), count, "bought " + n + ": " + b.messages.join(" | "));
      assert.equal(b.getInventory().getAmount(COINS), 5, "paid " + price + " each for " + n);
    }
  });
}

test("shop 45 no longer sells the Imbued heart (20724)", () => {
  const s = data().find((entry) => entry.id === UNTRADEABLES);
  assert.ok(!s.originalStock.some((r) => r.id === IMBUED_HEART));
});

test("the dragon bolts (e) cost more than Lowe's other bolts and are bought back at 85% (2,125), below their price", () => {
  const p = player();
  ShopManager.open(p, LOWES, true);
  const shown = new Map(display(p).map((entry) => [entry.itemId, entry]));
  assert.equal(shown.get(9144)?.price, 380, "runite bolts still 380");
  for (const id of [SAPPHIRE_DBE, RUBY_DBE, DIAMOND_DBE]) {
    const s = player();
    s.getInventory().add(new Item(id, 3), false);
    ShopManager.open(s, LOWES, true);
    sell(s, id);
    assert.equal(s.getInventory().getAmount(COINS), 2125, name(id) + " buyback: " + s.messages.join(" | "));
    assert.ok(2125 < 2500);
  }
});

test("shops 42, 41 and 40 do not buy back the Armadyl crossbow or Dragon hunter crossbow, wand and lance (noted too)", () => {
  const cases = [[LOWES, ARMADYL_CROSSBOW], [LOWES, 11786], [LOWES, DHCB], [LOWES, 21013],
    [MAGIC, DH_WAND], [MAGIC, 30071], [VANNAKA, DH_LANCE], [VANNAKA, 22979]];
  for (const [shopId, id] of cases) {
    const s = player();
    s.getInventory().add(new Item(id, 1), false);
    ShopManager.open(s, shopId, true);
    sell(s, id);
    assert.equal(s.getInventory().getAmount(id), 1, id + " stays in shop " + shopId + ": " + s.messages.join(" | "));
    assert.equal(s.getInventory().getAmount(COINS), 0, id + " pays nothing in shop " + shopId);
  }
  // Why: shop 9 sells both crossbows far below 85% of Lowe's prices.
  const p = player();
  ShopManager.open(p, RANGE_WEAPON_SHOP, true);
  const shown = new Map(display(p).map((entry) => [entry.itemId, entry]));
  assert.ok(shown.get(DHCB).price < 0.85 * 75000000);
  assert.ok(shown.get(ARMADYL_CROSSBOW).price < 0.85 * 30000000);
});

test("shop 45 never buys back the Saturated heart (or noted) or the Slayer helmet (i)", () => {
  for (const id of [SATURATED_HEART, 27647, SLAYER_HELM_I, IMBUED_HEART]) {
    const s = player();
    s.getInventory().add(new Item(id, 1), false);
    ShopManager.open(s, UNTRADEABLES, true);
    sell(s, id);
    assert.equal(s.getInventory().getAmount(id), 1, id + " stays: " + s.messages.join(" | "));
    assert.equal(s.getInventory().getAmount(COINS), 0, id + " pays nothing");
  }
});

test("the Slayer helmet (i) from shop 45 can be equipped with no quests or Slayer unlocks (10 Defence)", () => {
  core.WeaponInterfaceManager.assign = () => {};
  const p = player(35000000);
  for (const skill of Skill.values()) { p.getSkillManager().setMaxLevel(skill, 99); p.getSkillManager().setCurrentLevel(skill, 99, true); }
  ShopManager.open(p, UNTRADEABLES, true);
  buyX(p, SLAYER_HELM_I, 1);
  const slot = p.getInventory().getItems().findIndex((i) => i?.getId() === SLAYER_HELM_I);
  assert.ok(slot >= 0, "bought the helmet: " + p.messages.join(" | "));
  EquipPacketListener.equip(p, SLAYER_HELM_I, slot, Inventory.INTERFACE_ID);
  assert.equal(p.getEquipment().getItems()[0]?.getId(), SLAYER_HELM_I, "worn: " + p.messages.join(" | "));
  // Below 10 Defence it is refused.
  const low = player();
  for (const skill of Skill.values()) { low.getSkillManager().setMaxLevel(skill, 99); low.getSkillManager().setCurrentLevel(skill, 99, true); }
  low.getSkillManager().setMaxLevel(Skill.DEFENCE, 9);
  low.getInventory().setItem(0, new Item(SLAYER_HELM_I, 1));
  EquipPacketListener.equip(low, SLAYER_HELM_I, 0, Inventory.INTERFACE_ID);
  assert.notEqual(low.getEquipment().getItems()[0]?.getId(), SLAYER_HELM_I, "needs 10 Defence");
});

test("a worn Slayer helmet (i) (11865) boosts melee, ranged and magic accuracy and damage on a Slayer task only", (t) => {
  let onTask = true;
  const emit = PM.emitCustomEvent.bind(PM);
  t.mock.method(PM, "emitCustomEvent", (n, request) => {
    const r = emit(n, request);
    if (n === "slayer:on-task" && request) request.onTask = onTask;
    return r;
  });
  const target = new NPC(1, new Location(3200, 3200));
  const wearer = (head) => {
    const p = player();
    if (head) p.getEquipment().setItem(0, new Item(head, 1));
    t.mock.method(p.getCombat(), "getTarget", () => target);
    return p;
  };
  const rolls = (p) => [
    Effects.applyMeleeAttackAccuracyModifiers(p, 600), Effects.applyMeleeHitModifiers(p, 600),
    Effects.applyRangedAttackAccuracyModifiers(p, 1000), Effects.applyRangedHitModifiers(p, 1000),
    Effects.applyMagicAttackAccuracyModifiers(p, 1000), Effects.applyMagicHitModifiers(p, 1000),
  ];
  const bare = rolls(wearer(0));
  onTask = true;
  const imbued = rolls(wearer(SLAYER_HELM_I));
  assert.deepEqual(imbued, [Math.floor(bare[0] * 7 / 6), Math.floor(bare[1] * 7 / 6),
    Math.floor(bare[2] * 23 / 20), Math.floor(bare[3] * 23 / 20), Math.floor(bare[4] * 23 / 20), Math.floor(bare[5] * 23 / 20)],
    "on task: melee 7/6, ranged and magic 15%");
  assert.ok(imbued.every((v, i) => v > bare[i]), "every roll boosted");
  // The plain Slayer helmet boosts melee only.
  const plain = rolls(wearer(11864));
  assert.deepEqual(plain.slice(2), bare.slice(2), "plain helmet: no ranged/magic boost");
  onTask = false;
  assert.deepEqual(rolls(wearer(SLAYER_HELM_I)), bare, "off task: no boost");
});
