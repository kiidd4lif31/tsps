// Run: node --test tests/val-herblore-shop.test.cjs
// Val: standalone Edgeville Herblore Shop (NPC 50012 at (3103, 3506), shop 50), Herblore items out of shop 44,
// and a minimum Herblore level of 3.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { Item } = require("../dist/game/model/Item");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { SkillManager } = require("../dist/game/content/skill/SkillManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { Location } = require("../dist/game/model/Location");
const { World } = require("../dist/game/World");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");

const Plugin = require("../plugins/world/ValHerbloreShop.plugin.js");
const Layout = require("../plugins/world/ValEdgevilleLayout.plugin.js");
const V = Plugin._test;
const SWITCH = "Val:herbloreShop";
const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const world = read("world.json").pluginConfig ?? {};

const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };
let core;

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  Document.apply(core, path.join(__dirname, ".."));
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PM.emitServerStartup({});
  RegionManager.init();
  for (let x = 3072; x <= 3112; x += 8) for (let y = 3472; y <= 3512; y += 8) RegionManager.loadMapFiles(x, y);
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 9500;
function player(name) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername(name ?? ("valherb" + index));
  p.setRegistered(true);
  p.setLocation(new Location(3089, 3502, 0));
  p.needsPlacement = false;
  const connection = new ClientConnection(channel);
  connection.player = p;
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  p.getInventory().resetItems();
  return p;
}
const itemName = (id) => ItemDefinition.forId(id).getName();
const setHerb = (p, level) => {
  const sm = p.getSkillManager();
  sm.setMaxLevels(core.Skill.HERBLORE, level, false);
  sm.setExperience(core.Skill.HERBLORE, SkillManager.getExperienceForLevel(level));
  sm.setCurrentLevel(core.Skill.HERBLORE, level, false);
};

const GRIMY = [199, 201, 203, 205, 207, 3049, 209, 211, 213, 3051, 215, 2485, 217, 219];
const CLEAN = [249, 251, 253, 255, 257, 2998, 259, 261, 263, 3000, 265, 2481, 267, 269];
const HUNTER = [10006, 10008, 10031, 10025, 10010, 11259, 10012, 11260, 10150, 21126, 10092, 10029, 29305, 954, 34631,
  10142, 10143, 10144, 10145, 9994, 9996, 29166, 31712, 1511, 8792, 21512, 21652, 2162, 11334];

test("switch Val:herbloreShop: declared, unset in world.json, off under node --test", () => {
  assert.equal(V.SWITCH, SWITCH);
  assert.equal(Plugin.config[SWITCH].type, "boolean");
  assert.equal(world[SWITCH], undefined, "unset in world.json");
  assert.equal(V.isEnabled(), false, "off under node --test");
  setSwitch(true);
  assert.equal(V.isEnabled(), true);
  setSwitch(undefined);
});

test("shop 44 no longer sells the grimy or clean Herblore herbs, and keeps Hunter and the other skilling supplies", () => {
  const shop = read("custom-shops.json").find((s) => s.id === 44);
  const ids = shop.originalStock.map((r) => r.id);
  for (const id of [...GRIMY, ...CLEAN]) assert.ok(!ids.includes(id), "herb " + id + " removed");
  for (const id of HUNTER) assert.ok(ids.includes(id), "Hunter supply " + id + " kept");
  for (const id of [1349, 1267, 303, 5341, 5291, 5312, 1775]) assert.ok(ids.includes(id), "skilling supply " + id + " kept");
  assert.equal(ids.length, 134);
});

test("NPC 50012 Herblore Shop is defined with Talk-to and Trade", () => {
  const def = NpcDefinition.forId(V.NPC_ID);
  assert.equal(V.NPC_ID, 50012);
  assert.equal(def.getName(), "Herblore Shop");
  assert.deepEqual(def.getActions().filter(Boolean), ["Talk-to", "Trade"]);
});

test("the Herblore Shop NPC spawns at (3097, 3487) on a walkable tile, alone, shoulder to shoulder with the MAR-166 skilling row south of the bank", () => {
  setSwitch(true);
  switches.set("Val:edgevilleLayout", true);
  try {
    Layout._test.applyLayout(core);
    V.onStartup();
    V.spawnNpc();
    const live = Array.from(World.getNpcs()).filter(Boolean);
    const at = (x, y) => live.filter((n) => n.getLocation().getX() === x && n.getLocation().getY() === y && n.getLocation().getZ() === 0);
    const mine = at(3097, 3487);
    assert.equal(mine.length, 1, "one NPC on 3097,3487");
    assert.equal(at(3103, 3506).length, 0, "old north-row tile 3103,3506 empty");
    assert.equal(mine[0].getId(), 50012);
    assert.ok(at(3096, 3487).length <= 1, "at most the Skilling Reward Shop beside it");
    const L = new Location(3097, 3487, 0);
    assert.equal(RegionManager.blocked(L, null), false, "walkable");
    assert.equal(RegionManager.blocked(new Location(3097, 3486, 0), null), false, "walkway south open");
    const deco = (o) => [673, 1257, 1258, 1259, 1838, 1844, 1902, 37434].includes(o.getId());
    assert.ok((MapObjects.getObjectsAt(L, null) || []).every(deco), "no blocking object");
  } finally {
    switches.delete("Val:edgevilleLayout");
    setSwitch(undefined);
  }
});

test("shop 50 is registered with only unfinished potions then their ingredients, all priced", () => {
  setSwitch(true);
  try {
    V.registerShop();
    const def = core.ShopDefinition.forId(50);
    assert.ok(def, "shop 50");
    assert.equal(def.getName(), "Herblore Shop");
    assert.equal(def.getCurrency(), "COINS");
    const ids = def.getOriginalStock().map((s) => s.id);
    assert.deepEqual(ids, V.STOCK.map((r) => r.id));
    assert.equal(new Set(ids).size, ids.length, "no duplicates");
    const unfCount = V.UNFINISHED.length;
    ids.slice(0, unfCount).forEach((id) => assert.match(itemName(id), /\(unf\)$|^Unfinished potion$/, itemName(id)));
    ids.slice(unfCount).forEach((id) => assert.doesNotMatch(itemName(id), /\(unf\)/i, itemName(id)));
    for (const row of def.getOriginalStock()) {
      assert.ok(row.price > 0, "price of " + row.id);
      assert.ok(row.amount >= 1_000_000_000, "unlimited " + row.id);
    }
    // No raw herbs (Torstol excepted: it is Super combat / Anti-venom+'s ingredient).
    for (const id of [...GRIMY, ...CLEAN.filter((h) => h !== 269)]) assert.ok(!ids.includes(id), "no raw herb " + id);
    for (const id of [227, 229, 5935, 22446]) assert.ok(!ids.includes(id), "no vials " + id);
  } finally {
    setSwitch(undefined);
  }
});

test("every Herblore recipe's unfinished potion and its second/third/upgrade ingredients are stocked", () => {
  const data = require("../plugins/skills/data/herblore.json");
  const obj = (n) => CacheDefinitions.getObjId(n);
  const stocked = new Set(V.STOCK.map((r) => r.id));
  const isUnf = (id) => /\(unf\)$/.test(itemName(id)) || itemName(id) === "Unfinished potion";
  const unfIds = new Set();
  let checked = 0;
  for (const recipe of data.recipes) {
    const product = obj(recipe.product);
    if (isUnf(product)) {
      unfIds.add(product);
      assert.ok(stocked.has(product), "unfinished potion stocked: " + itemName(product));
    }
  }
  const bases = new Set([obj("vial_water"), obj("vial_blood"), obj("coconut_milk")]);
  for (const recipe of data.recipes) {
    if (/^ii_/.test(recipe.product)) continue; // Imp repellent (Impetuous Impulses) is not a potion.
    const product = obj(recipe.product);
    if (isUnf(product)) {
      // Guthix balance (unf) is made from a restore potion and garlic.
      if (/^guthix_balance_unf/.test(recipe.product)) continue;
      continue;
    }
    const ingredients = recipe.ingredients.map(([n]) => obj(n));
    const usesUnf = ingredients.some((id) => unfIds.has(id));
    const isUpgrade = !usesUnf && ingredients.some((id) => /\(\d\)$/.test(itemName(id)));
    const isBalm = ingredients.includes(4840);
    if (!usesUnf && !isUpgrade && !isBalm) continue;
    for (const id of ingredients) {
      if (unfIds.has(id) || bases.has(id)) continue;
      if (/\(\d\)$/.test(itemName(id))) continue; // finished potions used in upgrades / mixtures
      if (id === obj("snakeweed_mixture")) continue;
      checked++;
      assert.ok(stocked.has(id), "ingredient stocked: " + itemName(id) + " for " + itemName(product));
    }
  }
  assert.ok(checked > 40, "checked ingredients: " + checked);
});

test("Herblore below 3 is raised to level 3 (174 XP) on login when on; 3+ untouched; off leaves level 1", () => {
  assert.equal(SkillManager.getExperienceForLevel(3), 174);
  const low = player();
  setHerb(low, 1);
  V.onPlayerLogin({ player: low });
  assert.equal(low.getSkillManager().getMaxLevel(core.Skill.HERBLORE), 1, "switch off under node --test");

  setSwitch(true);
  try {
    for (const level of [1, 2]) {
      const p = player();
      setHerb(p, level);
      V.onPlayerLogin({ player: p });
      const sm = p.getSkillManager();
      assert.equal(sm.getMaxLevel(core.Skill.HERBLORE), 3, "level " + level + " raised");
      assert.equal(sm.getExperience(core.Skill.HERBLORE), 174);
      assert.ok(sm.getCurrentLevel(core.Skill.HERBLORE) >= 3);
    }
    for (const level of [3, 4, 50, 99]) {
      const p = player();
      setHerb(p, level);
      const xp = p.getSkillManager().getExperience(core.Skill.HERBLORE);
      V.onPlayerLogin({ player: p });
      assert.equal(p.getSkillManager().getMaxLevel(core.Skill.HERBLORE), level, "level " + level + " untouched");
      assert.equal(p.getSkillManager().getExperience(core.Skill.HERBLORE), xp);
    }
  } finally {
    setSwitch(undefined);
  }
});

test("a level 3 player mixes an Attack potion from the shop's Guam potion (unf) and Eye of newt without Druidic Ritual", () => {
  setSwitch(true);
  try {
    V.installHerbloreGate();
    const p = player();
    setHerb(p, 1);
    V.onPlayerLogin({ player: p });
    assert.equal(p.getSkillManager().getMaxLevel(core.Skill.HERBLORE), 3);
    const quest = { player: p, key: "druidic_ritual", complete: null };
    PM.emitCustomEvent("quest:is-complete", quest);
    assert.equal(quest.complete, false, "Druidic Ritual itself is not completed");
    const inv = p.getInventory();
    inv.addItem(new Item(91, 1));
    inv.addItem(new Item(221, 1));
    const a = inv.getSlotForItemId(221), b = inv.getSlotForItemId(91);
    PM.emitItemOnItem({ player: p, usedItem: inv.getItems()[a], usedItemId: 221, usedItemSlot: a,
      usedWithItem: inv.getItems()[b], usedWithItemId: 91, usedWithItemSlot: b, handled: false });
    for (let i = 0; i < 4; i++) core.TaskManager.process();
    assert.ok(inv.getAmount(121) > 0, "Attack potion(3) made; messages: " + p.messages.join(" | "));
    assert.ok(!p.messages.some((m) => /Druidic Ritual/.test(m)), "not blocked by Druidic Ritual");
    // Outside Herblore the quest still reads incomplete.
    const again = { player: p, key: "druidic_ritual", complete: null };
    PM.emitCustomEvent("quest:is-complete", again);
    assert.equal(again.complete, false);
  } finally {
    setSwitch(undefined);
  }
});

// ---------------------------------------------------------------- noted purchases (shop 50)

const COINS = 995;
const FILLER = 1359; // rune axe, unstackable
const enteredPrompts = new WeakMap();

function buyer(coins = 1_000_000_000) {
  const p = player();
  const prompts = [];
  enteredPrompts.set(p, prompts);
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}
const held = (p, id) => p.getInventory().getAmount(id);

function openHerbloreShop(p) {
  V.registerShop();
  ShopManager.open(p, 50, true);
}

function buy(p, itemId, option) {
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, `${itemId} is on display in shop 50`);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option, slot: slot + 1, itemId,
  });
}

function buyX(p, itemId, amount) {
  const prompts = enteredPrompts.get(p);
  prompts.length = 0;
  buy(p, itemId, "Buy X");
  assert.deepEqual(prompts, ["How many would you like to buy?"]);
  p.getEnteredAmountAction().execute(amount);
}

function fillLeaving(p, free) {
  const inv = p.getInventory();
  while (inv.getFreeSlots() > free) inv.add(new Item(FILLER, 1), false);
  assert.equal(inv.getFreeSlots(), free);
}

function withShop(fn) {
  setSwitch(true);
  try { return fn(); } finally { setSwitch(undefined); }
}

test("noted: with the switch off under node --test, shop 50 delivery is unchanged", () => {
  assert.equal(V.isEnabled(), false);
  const request = { shopId: 50, itemId: 99, deliverId: 99 };
  V.deliverNoted(request);
  assert.equal(request.deliverId, 99);
});

for (const [itemId, noteId, label] of [
  [99, 100, "Ranarr potion (unf)"],
  [231, 232, "Snape grass"],
  [221, 222, "Eye of newt"],
  [223, 224, "Red spiders' eggs"],
]) {
  test(`noted: shop 50 ${label} is delivered noted on Buy 1 / 5 / 10 / 50 / X, with correct coins`, () => withShop(() => {
    const p = buyer();
    openHerbloreShop(p);
    const price = V.STOCK.find((r) => r.id === itemId).price;
    let coins = held(p, COINS);
    let total = 0;
    for (const [option, n] of [["Buy 1", 1], ["Buy 5", 5], ["Buy 10", 10], ["Buy 50", 50]]) {
      buy(p, itemId, option);
      total += n;
      assert.equal(held(p, noteId), total, option + " noted");
      assert.equal(coins - held(p, COINS), price * n, option + " coins");
      coins = held(p, COINS);
    }
    buyX(p, itemId, 250);
    total += 250;
    assert.equal(held(p, noteId), total, "Buy X noted");
    assert.equal(held(p, itemId), 0, "no unnoted items");
    assert.equal(coins - held(p, COINS), price * 250, "Buy X coins");
  }));
}

test("noted: shop 50 bulk buy of 1,000 with only 1 free slot gets all 1,000 noted", () => withShop(() => {
  const p = buyer();
  openHerbloreShop(p);
  fillLeaving(p, 1);
  buyX(p, 99, 1000);
  assert.equal(held(p, 100), 1000);
  assert.equal(held(p, 99), 0);
  assert.equal(p.getInventory().getFreeSlots(), 0);
  // 0 free slots works once the note is already held.
  buyX(p, 99, 1500);
  assert.equal(held(p, 100), 2500);
}));

test("noted: shop 50 stackable ingredients are delivered as they are", () => withShop(() => {
  const p = buyer();
  openHerbloreShop(p);
  const stackable = V.STOCK.map((r) => r.id).filter((id) => ItemDefinition.forId(id).isStackable());
  assert.deepEqual(stackable, [21622, 32360, 31708, 23964, 12640, 11994, 32362, 26368, 12934, 31710, 27616, 29784]);
  for (const id of stackable) {
    buy(p, id, "Buy 50");
    assert.equal(held(p, id), 50, itemName(id) + " stays as-is");
  }
}));

test("noted: every shop 50 item: noteable ones deliver their note, stackable / unnoteable ones deliver themselves", () => withShop(() => {
  const unnoteable = [];
  for (const row of V.STOCK) {
    const request = { shopId: 50, itemId: row.id, deliverId: row.id };
    V.deliverNoted(request);
    const d = ItemDefinition.forId(row.id);
    const noteId = d.getNoteId();
    const noteable = !d.isStackable() && noteId > 0 && ItemDefinition.forId(noteId).isNoted();
    if (noteable) {
      assert.equal(request.deliverId, noteId, row.name + " noted");
      assert.equal(ItemDefinition.forId(noteId).unNote(), row.id);
    } else {
      assert.equal(request.deliverId, row.id, row.name + " unchanged");
      if (!d.isStackable()) unnoteable.push(row.id);
    }
    const other = { shopId: 44, itemId: row.id, deliverId: row.id };
    V.deliverNoted(other);
    assert.equal(other.deliverId, row.id, "other shops untouched by the Herblore Shop");
  }
  assert.deepEqual(unnoteable, [5942, 5936, 5951, 5939, 1526], "unnoteable: Antidote+/++, Weapon poison+/++ (unf), Snake weed");
  const p = buyer();
  openHerbloreShop(p);
  buy(p, 5942, "Buy 5");
  assert.equal(held(p, 5942), 5, "Antidote+ (unf) has no note and comes as-is");
}));
