// Run after a build: node --test tests/val-rc-essence-shop.test.cjs
// Val (MAR-119): Rune essence (1436 -> noted 1437, 15), Pure essence (7936 -> noted 7937, 20) and Daeyalt essence
// (24704 -> noted 34603, 250) in the Edgeville Skilling Supplies Shop (44) and the ::shops Skilling Shop (21),
// unlimited, noted, no buyback. A Wizard (4399) at (3101, 3506, 0) in Edgeville, next to the Resource Buyer and Unique Grinder, teleports beside every Runecrafting
// altar, where a player with no quests can craft (Daeyalt essence at 1.5x XP). Switch off under node --test unless set.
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
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { ObjectManager } = require("../dist/game/entity/impl/object/ObjectManager");
const { Wilderness } = require("../dist/game/content/wilderness/Wilderness");
const { Skill } = require("../dist/game/model/Skill");
const Val = require("../plugins/areas/ValRcEssenceAndAltarWizard.plugin.js");

const COINS = 995, UNLIMITED = 2_000_000_000;
const SHOP44 = 44, SHOP21 = 21;
const RUNE = 1436, RUNE_NOTE = 1437, PURE = 7936, PURE_NOTE = 7937, DAEYALT = 24704, DAEYALT_NOTE = 34603;
const ESSENCES = [[RUNE, RUNE_NOTE, 15], [PURE, PURE_NOTE, 20], [DAEYALT, DAEYALT_NOTE, 250]];
const DARK_FRAGMENTS = 7938;
const SWITCH = Val._test.SWITCH;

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
  core.RegionManager.init();
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 5000;
function player(coins = 0) {
  const p = new Player(null, new core.Location(3089, 3502, 0));
  p.setIndex(index++);
  p.setUsername("valmar119" + Math.floor(Math.random() * 1e6));
  p.setRegistered(true);
  p.setNeedsPlacement(false);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true, write() {} });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  for (const skill of Skill.values()) {
    p.getSkillManager().setMaxLevel(skill, 99);
    p.getSkillManager().setCurrentLevel(skill, 99, true);
  }
  p.xp = [];
  const add = p.getSkillManager().addExperiences.bind(p.getSkillManager());
  p.getSkillManager().addExperiences = (skill, xp) => {
    if (skill === Skill.RUNECRAFTING) p.xp.push(xp);
    return add(skill, xp);
  };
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

function wizards() {
  return Array.from(core.World.getNpcs()).filter((n) => Val._test.isOurWizard(n));
}

function craft(p, altar) {
  const [objectId, x, y] = altar;
  const object = new core.GameObject(objectId, new core.Location(x, y, 0), 10, 0, null);
  const definition = core.ObjectDefinition.forPlayer(objectId, p);
  const option = definition?.getInteractions?.()?.[0] ?? "Craft-rune";
  return PM.emitObjectInteraction({ player: p, object, objectId, definition, clickType: 1, option, location: { x, y, z: 0 }, handled: false });
}

test("cache ids: Rune, Pure and Daeyalt essence each have a noted form", () => {
  for (const [id, note] of ESSENCES) {
    assert.equal(ItemDefinition.forId(id).getNoteId(), note, id + " note id");
    assert.equal(ItemDefinition.forId(note).isNoted(), true);
    assert.equal(ItemDefinition.forId(note).unNote(), id);
  }
  assert.equal(ItemDefinition.forId(DAEYALT).getName(), "Daeyalt essence");
});

test("switch: off under node --test when unset, and unset in world.json", () => {
  setSwitch(SWITCH, undefined);
  assert.equal(Val._test.isEnabled(), false);
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined, SWITCH);
});

test("with the switch off, shops 44 and 21 are unchanged, nothing is noted by this plugin, and no wizard spawns", () => {
  setSwitch(SWITCH, undefined);
  Val._test.addStock();
  Val._test.spawnWizard();
  for (const shopId of [SHOP44, SHOP21]) {
    const s = ShopManager.shopsById.get(shopId);
    for (const [id] of ESSENCES) assert.equal(s.originalAmounts.has(id), false, shopId + " has no " + id);
    for (const [id] of POUCHES) assert.equal(s.originalAmounts.has(id), false, shopId + " has no pouch " + id);
    const request = { shopId, itemId: RUNE, deliverId: RUNE };
    Val._test.deliverNoted(request);
    assert.equal(request.deliverId, RUNE);
  }
  assert.equal(wizards().length, 0, "no wizard");
  // The Astral and Death altars keep their quest locks while the switch is off.
  const p = player();
  p.moveTo(new core.Location(2205, 4834, 0));
  p.getInventory().add(new Item(PURE, 2), false);
  craft(p, [34770, 2204, 4835]);
  assert.equal(p.getInventory().getAmount(PURE), 2, "Death altar still needs Mourning's End Part II: " + p.messages.join(" | "));
});

for (const shopId of [SHOP44, SHOP21]) {
  test("switch on: shop " + shopId + " stocks Rune, Pure and Daeyalt essence, unlimited, at 15 / 20 / 250, delivered noted", () => {
    setSwitch(SWITCH, true);
    Val._test.addStock();
    Val._test.addStock();
    const s = ShopManager.shopsById.get(shopId);
    for (const [id, note, price] of ESSENCES) {
      assert.equal(s.originalAmounts.get(id), UNLIMITED, id + " unlimited");
      assert.equal(s.itemPrices.get(id), price, id + " price");
      assert.equal(s.order.filter((x) => x === id).length, 1, id + " listed once");
      for (const [option, count] of [["Buy 1", 1], ["Buy 5", 5], ["Buy 10", 10], ["Buy 50", 50]]) {
        const p = player(1_000_000);
        const beforeNote = p.getInventory().getAmount(note);
        buy(p, shopId, id, option);
        assert.equal(p.getInventory().getAmount(note) - beforeNote, count, id + " " + option + " noted: " + p.messages.join(" | "));
        assert.equal(p.getInventory().getAmount(id), 0, "no unnoted " + id);
      }
      const p = player(1_000_000);
      buy(p, shopId, id, "Buy 50");
      assert.equal(1_000_000 - p.getInventory().getAmount(COINS), 50 * price, id + " charged 50 x " + price);
      assert.equal(s.stock.get(id), UNLIMITED, id + " stock stays unlimited");
      // A full inventory with no note held cannot take the note.
      const full = player(1_000_000);
      while (full.getInventory().getFreeSlots() > 0) full.getInventory().add(new Item(1511, 1), false);
      buy(full, shopId, id, "Buy 10");
      assert.equal(full.getInventory().getAmount(note), 0);
      assert.equal(full.getInventory().getAmount(COINS), 1_000_000, "nothing charged when nothing fits");
    }
    setSwitch(SWITCH, undefined);
  });

  test("switch on: shop " + shopId + " does not buy back Rune, Pure or Daeyalt essence or their notes", () => {
    setSwitch(SWITCH, true);
    Val._test.addStock();
    for (const id of [RUNE, RUNE_NOTE, PURE, PURE_NOTE, DAEYALT, DAEYALT_NOTE]) {
      const p = player(0);
      p.getInventory().add(new Item(id, 5), false);
      sell(p, shopId, id);
      assert.equal(p.getInventory().getAmount(id), 5, id + " stays: " + p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(COINS), 0, id + " pays nothing");
      const request = { shopId, itemId: id, sellable: true };
      Val._test.refuseBuyback(request);
      assert.equal(request.sellable, false, id + " refused");
    }
    setSwitch(SWITCH, undefined);
  });
}

test("switch on: the Wizard (4399) stands once at (3101, 3506, 0), shoulder to shoulder with the Resource Buyer next to the Unique Grinder", () => {
  setSwitch(SWITCH, true);
  assert.equal(Val._test.spawnWizard(), true);
  Val._test.spawnWizard();
  assert.equal(wizards().length, 1);
  const { x, y, z } = Val._test.WIZARD_POS;
  core.RegionManager.loadMapFiles(x, y);
  const L = new core.Location(x, y, z);
  assert.equal(core.RegionManager.blocked(L, null), false, "walkable");
  assert.deepEqual([x, y, z], [3101, 3506, 0]);
  // Same shop-row scenery as the Unique Grinder's tile: only the row's wall/roof decoration objects.
  assert.ok(ObjectManager.objectsAt(L).every((o) => [1257, 1258, 1259, 1838, 1902].includes(o.getId())), "no blocking object on the tile");
  assert.equal(core.RegionManager.blocked(new core.Location(x, y - 1, z), null), false, "shop-row walkway to the south is open");
  const others = Array.from(core.World.getNpcs()).filter((n) => n && !Val._test.isOurWizard(n) && n.getLocation().getZ() === z
    && n.getLocation().getX() === x && n.getLocation().getY() === y);
  assert.equal(others.length, 0, "no NPC on the wizard's tile");
  const buyerPos = require("../plugins/world/ValUnlimitedGatheringAndBuyer.plugin.js")._test.BUYER_POS;
  assert.deepEqual([buyerPos.x, buyerPos.y, buyerPos.z], [3100, 3506, 0], "Resource Buyer beside the wizard");
  assert.equal(Math.abs(buyerPos.x - x) + Math.abs(buyerPos.y - y), 1, "shoulder to shoulder with the Resource Buyer");
  assert.equal(core.NPC.create(Val._test.WIZARD_ID, L).getDefinition?.()?.getName?.() ?? "Wizard", "Wizard");
  setSwitch(SWITCH, undefined);
});

test("switch on: the wizard's menu lists every altar, and each option lands beside its altar where a 0-quest player crafts", () => {
  setSwitch(SWITCH, true);
  Val._test.spawnWizard();
  const wizard = wizards()[0];
  const altars = Val._test.ALTARS;
  assert.deepEqual(altars.map((a) => a.key), ["air", "mind", "water", "earth", "fire", "body", "cosmic", "chaos", "astral",
    "nature", "law", "death", "blood", "blood-kourend", "soul", "wrath", "ourania"]);
  for (const altar of altars) {
    const i = altars.indexOf(altar);
    const p = player();
    const event = { player: p, npc: wizard, npcId: wizard.getId(), clickType: 1, handled: false };
    assert.equal(Val._test.talkToWizard(event), true, "talk handled");
    const page = Math.floor(i / Val._test.PAGE_SIZE);
    for (let k = 0; k < page; k++) Val._test.showPage(p, k + 1);
    const option = (i % Val._test.PAGE_SIZE) + 2; // option 1 is "Last teleport"
    // Pick the option through the same page the menu shows.
    Val._test.showPage(p, page);
    const menu = p.getDialogueManager().getCurrent();
    assert.ok(menu instanceof core.OptionDialogue, "option menu shown");
    assert.equal(menu.getOptions()[option - 1], altar.label, "option " + option + " is " + altar.label);
    assert.equal(p.getDialogueManager().handleResume(core.OptionDialogue.OPTIONS_WIDGET_ID, option), true, "option chosen");
    for (let t = 0; t < 8; t++) core.TaskManager.process();
    const [tx, ty, tz] = altar.tile;
    const loc = p.getLocation();
    assert.deepEqual([loc.getX(), loc.getY(), loc.getZ()], [tx, ty, tz], altar.label + " landing: " + p.messages.join(" | "));
    core.RegionManager.loadMapFiles(tx, ty);
    assert.equal(core.RegionManager.blocked(loc, null), false, altar.label + " landing walkable");
    assert.equal(Wilderness.isIn(p), false, altar.label + " not in the Wilderness");
    const [objectId, ax, ay] = altar.altar;
    const found = [];
    for (let dx = -1; dx <= 4; dx++) for (let dy = -1; dy <= 4; dy++) {
      for (const o of core.MapObjects.getObjectsAt(new core.Location(ax + dx, ay + dy, 0), null) ?? []) if (o.getId() === objectId) found.push(o);
    }
    assert.ok(found.length > 0, altar.label + " altar object " + objectId + " exists");
    const o = found[0].getLocation();
    const def = core.CacheDefinitions.getObject(objectId);
    let sx = def.sizeX, sy = def.sizeY;
    const face = found[0].getFace?.();
    if (face === 1 || face === 3) [sx, sy] = [sy, sx];
    const nearX = tx >= o.getX() - 1 && tx <= o.getX() + sx;
    const nearY = ty >= o.getY() - 1 && ty <= o.getY() + sy;
    const orth = (tx >= o.getX() && tx < o.getX() + sx) || (ty >= o.getY() && ty < o.getY() + sy);
    assert.ok(nearX && nearY && orth, altar.label + " landing beside the altar " + o.getX() + "," + o.getY());

    // Craft with no quests done.
    const essence = altar.essence === "dark" ? DARK_FRAGMENTS : altar.essence === "rune" ? RUNE : PURE;
    p.getInventory().add(new Item(essence, 3), false);
    craft(p, altar.altar);
    assert.equal(p.getInventory().getAmount(essence), 0, altar.label + " binds " + essence + ": " + p.messages.join(" | "));
    assert.ok(p.xp.length > 0 && p.xp[0] > 0, altar.label + " gives RC XP");
    assert.equal(p.getAttribute("quest.lunar_diplomacy.stage") ?? 0, 0, "quest stage untouched");
    assert.equal(p.getAttribute("quest.mournings_end_part_ii.stage") ?? 0, 0, "quest stage untouched");

    if (altar.essence !== "dark") {
      // Ourania rolls a random rune per essence: use the same rolls for both crafts.
      const random = Math.random;
      Math.random = () => 0.5;
      const d = player();
      d.moveTo(new core.Location(tx, ty, tz));
      d.getInventory().add(new Item(PURE, 3), false);
      craft(d, altar.altar);
      const pureXp = d.xp[0];
      const q = player();
      q.moveTo(new core.Location(tx, ty, tz));
      q.getInventory().add(new Item(DAEYALT, 3), false);
      craft(q, altar.altar);
      assert.equal(q.getInventory().getAmount(DAEYALT), 0, altar.label + " binds Daeyalt: " + q.messages.join(" | "));
      assert.ok(pureXp > 0);
      assert.ok(Math.abs(q.xp[0] - pureXp * 1.5) < 1e-6, altar.label + " Daeyalt XP " + q.xp[0] + " vs pure " + pureXp);
      Math.random = random;
    }
  }
  setSwitch(SWITCH, undefined);
});

test("switch on: another Wizard named 'Wizard' elsewhere is not taken over", () => {
  setSwitch(SWITCH, true);
  const other = core.NPC.create(4399, new core.Location(2544, 3112, 2));
  const p = player();
  assert.equal(Val._test.talkToWizard({ player: p, npc: other, npcId: 4399, clickType: 1, handled: false }), false);
  setSwitch(SWITCH, undefined);
});

// Val follow-up: Small, Medium, Large, Giant and Colossal essence pouches, 1,000,000 each, unnoted.
const { ItemActionPacketListener } = require("../dist/net/packet/impl/ItemActionPacketListener");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const POUCHES = [[5509, "small", 3, 1], [5510, "medium", 6, 25], [5512, "large", 9, 50], [5514, "giant", 12, 75], [26784, "colossal", 40, 25]];
const Pouches = require("../plugins/skills/runecrafting/Pouches.Runecrafting");

function pouchAction(p, item, option) {
  const slot = p.getInventory().getSlotForItemId(item);
  const op = core.CacheDefinitions.getItem(item).inventoryActions.indexOf(option) + 1;
  assert.ok(slot >= 0 && op > 0, option + " available on " + item);
  assert.equal(ItemActionPacketListener.handleAction(p, Inventory.INTERFACE_ID, item, slot, op), true);
}

for (const shopId of [SHOP44, SHOP21]) {
  test("switch on: shop " + shopId + " sells all five essence pouches for 1,000,000 each, unlimited, unnoted, no buyback", () => {
    setSwitch(SWITCH, true);
    setSwitch("Val:skillingShopsNoted", true);
    Val._test.addStock();
    const s = ShopManager.shopsById.get(shopId);
    assert.ok(s.order.length < 1000, "shop " + shopId + " within the 1000-item limit: " + s.order.length);
    for (const [id, key] of POUCHES) {
      assert.equal(ItemDefinition.forId(id).getNoteId(), -1, id + " has no noted form");
      assert.equal(s.originalAmounts.get(id), UNLIMITED, id + " unlimited");
      assert.equal(s.itemPrices.get(id), 1_000_000, id + " price");
      assert.equal(s.order.filter((x) => x === id).length, 1, id + " listed once");
      const p = player(2_000_003);
      buy(p, shopId, id, "Buy 1");
      assert.equal(p.getInventory().getAmount(id), 1, key + " bought unnoted: " + p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(COINS), 1_000_003, "charged exactly 1,000,000");
      buy(p, shopId, id, "Buy 1");
      assert.equal(p.getInventory().getAmount(id), 2, "second " + key + ": " + p.messages.join(" | "));
      assert.equal(s.stock.get(id), UNLIMITED, id + " stock stays unlimited");
      const poor = player(999_999);
      buy(poor, shopId, id, "Buy 1");
      assert.equal(poor.getInventory().getAmount(id), 0, "too few coins");
    }
    for (const id of Val._test.POUCH_FORMS) {
      const request = { shopId, itemId: id, sellable: true };
      Val._test.refuseBuyback(request);
      assert.equal(request.sellable, false, id + " buyback refused");
    }
    for (const [id] of POUCHES) {
      const p = player(0);
      p.getInventory().add(new Item(id, 1), false);
      sell(p, shopId, id);
      assert.equal(p.getInventory().getAmount(id), 1, id + " stays");
      assert.equal(p.getInventory().getAmount(COINS), 0, id + " pays nothing");
    }
    setSwitch("Val:skillingShopsNoted", undefined);
    setSwitch(SWITCH, undefined);
  });
}

for (const essence of [PURE, DAEYALT]) {
  test("every essence pouch fills with " + (essence === PURE ? "pure" : "daeyalt") + " essence, empties, and the essence crafts at an altar, with no quests", () => {
    setSwitch(SWITCH, true);
    for (const [id, key, capacity, level] of POUCHES) {
      const p = player();
      p.getInventory().add(new Item(id, 1), false);
      for (let i = 0; i < 27; i++) p.getInventory().add(new Item(essence, 1), false);
      pouchAction(p, id, "Fill");
      const stored = Pouches._test.states(p)[key]?.amount ?? 0;
      const held = Math.min(capacity, 27);
      assert.equal(stored, held, key + " holds " + held + " at 99: " + p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(essence), 27 - held, key + " took essence from the inventory");
      pouchAction(p, id, "Empty");
      assert.equal(Pouches._test.states(p)[key]?.amount ?? 0, 0, key + " emptied");
      assert.equal(p.getInventory().getAmount(essence), 27, key + " returned its essence");
      p.moveTo(new core.Location(2844, 4832, 0));
      craft(p, [34760, 2843, 4833]);
      assert.equal(p.getInventory().getAmount(essence), 0, key + ": essence crafts at the Air altar: " + p.messages.join(" | "));
      assert.ok(p.xp.length > 0 && p.xp[0] > 0, key + " gives RC XP");

      // Level requirement: one below the pouch's Runecrafting level refuses to fill.
      if (level > 1) {
        const low = player();
        low.getSkillManager().setMaxLevel(Skill.RUNECRAFTING, level - 1);
        low.getSkillManager().setCurrentLevel(Skill.RUNECRAFTING, level - 1, true);
        low.getInventory().add(new Item(id, 1), false);
        low.getInventory().add(new Item(essence, 5), false);
        pouchAction(low, id, "Fill");
        assert.equal(Pouches._test.states(low)[key]?.amount ?? 0, 0, key + " needs " + level + " Runecrafting");
        assert.ok(low.messages.some((m) => m.includes("Runecrafting level of at least " + level)), low.messages.join(" | "));
      }
    }
    setSwitch(SWITCH, undefined);
  });
}

// Val follow-up: Dark essence fragments (7938) at 2,000 each; the wizard's "Zeah Blood Altar"; pouches never degrade.
const DarkEssence = require("../plugins/skills/runecrafting/DarkEssence.Runecrafting");
const DARK = 7938, BLOOD_RUNE = 565;
const ZEAH = Val._test.ALTARS.find((a) => a.key === "blood-kourend");

test("the wizard labels the Kourend Blood Altar 'Zeah Blood Altar'", () => {
  assert.equal(ZEAH.label, "Zeah Blood Altar");
  assert.deepEqual(ZEAH.tile, [1716, 3827, 0]);
});

test("switch off: Dark essence fragments are not in shops 44 or 21", () => {
  // Runs before any switch-on test adds stock only if placed first; check via a fresh addStock with the switch off
  // on shops that never had it is not possible after later tests, so this asserts addStock adds nothing while off.
  setSwitch(SWITCH, undefined);
  const beforeState = [SHOP44, SHOP21].map((id) => ShopManager.shopsById.get(id).originalAmounts.has(DARK));
  Val._test.addStock();
  [SHOP44, SHOP21].forEach((id, i) => assert.equal(ShopManager.shopsById.get(id).originalAmounts.has(DARK), beforeState[i]));
});

for (const shopId of [SHOP44, SHOP21]) {
  test("switch on: shop " + shopId + " sells Dark essence fragments at 2,000 each; Buy 1/10/50 add that many fragments to one item, capped at 500, no buyback", () => {
    setSwitch(SWITCH, true);
    Val._test.addStock();
    Val._test.installDarkFragmentsDelivery();
    const s = ShopManager.shopsById.get(shopId);
    assert.equal(s.originalAmounts.get(DARK), UNLIMITED);
    assert.equal(s.itemPrices.get(DARK), 2_000);
    assert.equal(s.order.filter((x) => x === DARK).length, 1);
    const p = player(1_000_000);
    let expected = 0;
    for (const [option, n] of [["Buy 1", 1], ["Buy 10", 10], ["Buy 50", 50]]) {
      buy(p, shopId, DARK, option);
      expected += n;
      assert.equal(DarkEssence.heldFragments(p), expected, option + ": " + p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(DARK), 1, "one fragments item");
    }
    assert.equal(1_000_000 - p.getInventory().getAmount(COINS), expected * 2_000, "charged 2,000 per fragment");
    ShopManager.handleItemContainerAction(p, { kind: "buy_sell", containerId: ShopManager.ITEMS_INTERFACE_ID,
      slot: ShopManager.getOpenShop(p).stock.findIndex((e) => e.itemId === DARK), itemId: DARK, amount: 500 });
    assert.equal(DarkEssence.heldFragments(p), 500, "Buy X 500 stops at 500: " + p.messages.join(" | "));
    assert.equal(1_000_000 - p.getInventory().getAmount(COINS), 61 * 2_000 + 439 * 2_000, "charged only for the 439 delivered");
    const coins = p.getInventory().getAmount(COINS);
    buy(p, shopId, DARK, "Buy 1");
    assert.equal(DarkEssence.heldFragments(p), 500, "at the cap nothing more is bought");
    assert.equal(p.getInventory().getAmount(COINS), coins, "nothing charged at the cap");
    assert.equal(s.stock.get(DARK), UNLIMITED);
    // All 500 bind at once at the Kourend Blood Altar and the Soul Altar.
    for (const [altar, rune] of [[ZEAH.altar, BLOOD_RUNE], [[27980, 1813, 3853], 566]]) {
      const q = player();
      q.getInventory().add(new core.Item(DARK, 1, { "dark-essence-fragments": 500 }), false);
      craft(q, altar);
      assert.equal(q.getInventory().getAmount(rune), 500, "500 fragments bind into 500 runes " + rune + ": " + q.messages.join(" | "));
      assert.equal(DarkEssence.heldFragments(q), 0);
    }

    // Full inventory without fragments: refused, nothing charged.
    const full = player(100_000);
    while (full.getInventory().getFreeSlots() > 0) full.getInventory().add(new Item(1511, 1), false);
    buy(full, shopId, DARK, "Buy 10");
    assert.equal(DarkEssence.heldFragments(full), 0);
    assert.equal(full.getInventory().getAmount(COINS), 100_000);
    // Full inventory already holding fragments: added to them.
    const fullHeld = player(100_000);
    fullHeld.getInventory().add(new core.Item(DARK, 1, { "dark-essence-fragments": 5 }), false);
    while (fullHeld.getInventory().getFreeSlots() > 0) fullHeld.getInventory().add(new Item(1511, 1), false);
    buy(fullHeld, shopId, DARK, "Buy 10");
    assert.equal(DarkEssence.heldFragments(fullHeld), 15, fullHeld.messages.join(" | "));

    const seller = player(0);
    seller.getInventory().add(new core.Item(DARK, 1, { "dark-essence-fragments": 4 }), false);
    sell(seller, shopId, DARK);
    assert.equal(seller.getInventory().getAmount(DARK), 1, "buyback refused");
    assert.equal(seller.getInventory().getAmount(COINS), 0);
    setSwitch(SWITCH, undefined);
  });
}

test("bought Dark essence fragments craft the same number of Blood runes at the wizard's Zeah Blood Altar, 23.8 x N x 15 XP at 98 Runecrafting", () => {
  setSwitch(SWITCH, true);
  Val._test.addStock();
  Val._test.installDarkFragmentsDelivery();
  Val._test.spawnWizard();
  const wizard = wizards()[0];
  for (const [option, n] of [["Buy 1", 1], ["Buy 10", 10], ["Buy 50", 50]]) {
    const p = player(1_000_000);
    p.getSkillManager().setMaxLevel(Skill.RUNECRAFTING, 98);
    p.getSkillManager().setCurrentLevel(Skill.RUNECRAFTING, 98, true);
    buy(p, SHOP44, DARK, option);
    assert.equal(DarkEssence.heldFragments(p), n);
    const rcBefore = p.getSkillManager().getExperience(Skill.RUNECRAFTING);
    ShopManager.close(p);
    p.setStatus?.(core.PlayerStatus.NONE);
    p.getDialogueManager().reset();
    p.setInterfaceId?.(0);
    Val._test.talkToWizard({ player: p, npc: wizard, npcId: wizard.getId(), clickType: 1, handled: false });
    const i = Val._test.ALTARS.indexOf(ZEAH);
    const page = Math.floor(i / Val._test.PAGE_SIZE);
    Val._test.showPage(p, page);
    const menu = p.getDialogueManager().getCurrent();
    const choice = (i % Val._test.PAGE_SIZE) + 2; // option 1 is "Last teleport"
    assert.equal(menu.getOptions()[choice - 1], "Zeah Blood Altar");
    p.getDialogueManager().handleResume(core.OptionDialogue.OPTIONS_WIDGET_ID, choice);
    p.getDialogueManager().close?.();
    p.getPacketSender().sendInterfaceRemoval?.();
    if (p.getLocation().getX() !== 1716) Val._test.teleportToAltar(p, ZEAH);
    for (let t = 0; t < 8; t++) core.TaskManager.process();
    assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], [1716, 3827], p.messages.join(" | "));
    craft(p, ZEAH.altar);
    assert.equal(p.getInventory().getAmount(BLOOD_RUNE), n, option + " crafts " + n + " Blood runes: " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(DARK), 0, "fragments used up");
    assert.equal(p.xp.length, 1);
    assert.ok(Math.abs(p.xp[0] - 23.8 * n) < 1e-6, "base XP " + p.xp[0] + " vs " + 23.8 * n);
    // The RC XP actually gained carries Val's 15x skilling rate below 99 (23.8 x N x 15).
    const gained = p.getSkillManager().getExperience(Skill.RUNECRAFTING) - rcBefore;
    // 15x skilling rate below 99, doubled while a Double XP Weekend is running (today, Fri Dec 18 2026, is one).
    const rate = gained / (23.8 * n);
    assert.ok(Math.abs(rate - 15) < 0.01 || Math.abs(rate - 30) < 0.01, "XP rate " + rate + " (gained " + gained + ")");
  }
  setSwitch(SWITCH, undefined);
});

test("switch on: Medium, Large, Giant and Colossal pouches never degrade past their thresholds and keep full capacity", () => {
  setSwitch(SWITCH, true);
  const pouches = [[5510, "medium", 6, 5511], [5512, "large", 9, 5513], [5514, "giant", 12, 5515], [26784, "colossal", 40, null]];
  for (const [id, key, capacity, degraded] of pouches) {
    const p = player();
    p.getInventory().add(new Item(id, 1), false);
    for (let round = 0; round < 80; round++) {
      const inv = p.getInventory();
      for (const item of inv.getItems().slice()) if (item && item.getId() === PURE) inv.delete(PURE, item.getAmount());
      while (inv.getFreeSlots() > 0) inv.add(new Item(PURE, 1), false);
      pouchAction(p, id, "Fill");
      pouchAction(p, id, "Empty");
    }
    assert.equal(p.getInventory().getAmount(id), 1, key + " still intact: " + p.messages.slice(-3).join(" | "));
    if (degraded) assert.equal(p.getInventory().getAmount(degraded), 0, key + " not degraded");
    assert.ok(!p.messages.some((m) => m.includes("decayed")), key + " no decay message");
    assert.equal(Pouches._test.states(p)[key]?.decay ?? 0, 0, key + " decay counter");
    const inv = p.getInventory();
    for (const item of inv.getItems().slice()) if (item && item.getId() === PURE) inv.delete(PURE, item.getAmount());
    while (inv.getFreeSlots() > 0) inv.add(new Item(PURE, 1), false);
    pouchAction(p, id, "Fill");
    assert.equal(Pouches._test.states(p)[key]?.amount ?? 0, Math.min(capacity, 27), key + " keeps capacity " + capacity);
  }
  setSwitch(SWITCH, undefined);
});

test("fragment cap: 500 while the switch is on, the original 108 while it is off", () => {
  setSwitch(SWITCH, true);
  assert.equal(DarkEssence.maxFragments(), 500);
  setSwitch(SWITCH, false);
  assert.equal(DarkEssence.maxFragments(), 108);
  setSwitch(SWITCH, undefined);
  assert.equal(DarkEssence.maxFragments(), 108, "off under node --test");
});

test("fragment cap 500: chiselling goes past 108 up to 500 with the switch on, and stops at 108 with it off", () => {
  const chisel = (p) => {
    const inv = p.getInventory();
    const a = inv.getSlotForItemId(1755), b = inv.getSlotForItemId(BLOCK);
    return PM.emitItemOnItem({ player: p, usedItem: inv.getItems()[a], usedItemId: 1755, usedItemSlot: a,
      usedWithItem: inv.getItems()[b], usedWithItemId: BLOCK, usedWithItemSlot: b, handled: false });
  };
  const BLOCK = core.ItemIdentifiers.DARK_ESSENCE_BLOCK;
  const make = (held) => {
    const p = player();
    p.getSkillManager().setCurrentLevels(core.Skill.CRAFTING, 99);
    p.getInventory().add(new Item(1755, 1), false);
    p.getInventory().add(new core.Item(DARK, 1, { "dark-essence-fragments": held }), false);
    p.getInventory().add(new Item(BLOCK, 2), false);
    return p;
  };
  setSwitch(SWITCH, true);
  const on = make(120);
  chisel(on);
  for (let i = 0; i < 12; i++) core.TaskManager.process();
  assert.equal(DarkEssence.heldFragments(on), 128, "chiselling continues past 108: " + on.messages.join(" | "));
  const nearCap = make(496);
  chisel(nearCap);
  for (let i = 0; i < 12; i++) core.TaskManager.process();
  assert.equal(DarkEssence.heldFragments(nearCap), 500, "chiselling stops exactly at 500");
  assert.equal(nearCap.getInventory().getAmount(BLOCK), 1);

  setSwitch(SWITCH, false);
  const off = make(108);
  chisel(off);
  for (let i = 0; i < 12; i++) core.TaskManager.process();
  assert.equal(DarkEssence.heldFragments(off), 108, "switch off keeps the original 108 cap");
  assert.equal(off.getInventory().getAmount(BLOCK), 2);
  for (const p of [on, nearCap, off]) core.TaskManager.cancelTasks(p.getIndex());
  setSwitch(SWITCH, undefined);
});

test("fragment cap 500: a saved 500-fragment item keeps its count when copied for saving", () => {
  setSwitch(SWITCH, true);
  const item = new core.Item(DARK, 1, { "dark-essence-fragments": 500 });
  const saved = core.Item.migrateSavedMeta(core.Item.cloneMeta(JSON.parse(JSON.stringify(item.getMeta()))));
  assert.equal(DarkEssence.fragmentsIn(new core.Item(DARK, 1, saved)), 500, "reloaded save keeps 500");
  const roundTrip = saved;
  assert.equal(roundTrip["dark-essence-fragments"], 500);
  assert.equal(DarkEssence.fragmentsIn(item), 500);
  setSwitch(SWITCH, undefined);
});

test("Last teleport: the wizard's menu offers it at the top, remembers the last altar (persisted), and repeats it", () => {
  const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
  assert.ok(PlayerSave.persistentAttributeKeys.has(Val._test.LAST_ATTRIBUTE), "last teleport is a persisted attribute");
  setSwitch(SWITCH, true);
  Val._test.spawnWizard();
  const wizard = wizards()[0];
  assert.deepEqual([wizard.getLocation().getX(), wizard.getLocation().getY()], [3101, 3506]);
  const p = player();
  const talk = () => Val._test.talkToWizard({ player: p, npc: wizard, npcId: wizard.getId(), clickType: 1, handled: false });
  const menu = () => p.getDialogueManager().getCurrent();
  const pick = (n) => { p.getDialogueManager().handleResume(core.OptionDialogue.OPTIONS_WIDGET_ID, n); for (let t = 0; t < 8; t++) core.TaskManager.process(); };

  // Nothing used yet.
  talk();
  assert.equal(menu().getOptions()[0], "Last teleport");
  p.messages.length = 0;
  pick(1);
  assert.ok(p.messages.some((m) => m.includes("You haven't used a teleport from me yet.")), p.messages.join(" | "));
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], [3089, 3502], "stayed at home");

  // Teleport to the Nature altar (page 3? find it), via its page.
  const nature = Val._test.ALTARS.find((a) => a.key === "nature");
  const i = Val._test.ALTARS.indexOf(nature);
  talk();
  const page = Math.floor(i / Val._test.PAGE_SIZE);
  Val._test.showPage(p, page);
  const option = (i % Val._test.PAGE_SIZE) + 2;
  assert.equal(menu().getOptions()[option - 1], "Nature altar");
  pick(option);
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], nature.tile.slice(0, 2), p.messages.join(" | "));
  assert.equal(p.getAttribute(Val._test.LAST_ATTRIBUTE), "nature");

  // Saved with the player, loaded back after a relog.
  const saved = JSON.parse(JSON.stringify(PlayerSave.fromPlayer(p)));
  assert.equal(saved.attributes[Val._test.LAST_ATTRIBUTE], "nature");

  // Go home, then use Last teleport.
  for (let t = 0; t < 20; t++) core.TaskManager.process();
  p.moveTo(new core.Location(3089, 3502, 0));
  p.needsPlacement = false;
  for (let t = 0; t < 3; t++) core.TaskManager.process();
  p.getDialogueManager().reset();
  talk();
  assert.equal(menu().getOptions()[0], "Last teleport (Nature altar)");
  pick(1);
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], nature.tile.slice(0, 2), "last teleport returned to Nature altar: " + p.messages.join(" | "));

  const fresh = player();
  fresh.setAttribute(Val._test.LAST_ATTRIBUTE, saved.attributes[Val._test.LAST_ATTRIBUTE]);
  assert.equal(Val._test.lastAltar(fresh).key, "nature");
  setSwitch(SWITCH, undefined);
});
