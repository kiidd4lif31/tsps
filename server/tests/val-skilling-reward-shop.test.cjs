// Run: node --test tests/val-skilling-reward-shop.test.cjs
// Val (MAR-124): Skilling Reward Shop - Skilling tokens from skilling XP, Skilling points, shop 49 (Spirit angler
// outfit, skilling outfits and bags), outfit bonuses, and the two Edgeville rows.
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
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { Location } = require("../dist/game/model/Location");
const { World } = require("../dist/game/World");
const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");

const Plugin = require("../plugins/world/ValSkillingRewardShop.plugin.js");
const Buyer = require("../plugins/world/ValUnlimitedGatheringAndBuyer.plugin.js");
const Layout = require("../plugins/world/ValEdgevilleLayout.plugin.js");
const Wizard = require("../plugins/areas/ValRcEssenceAndAltarWizard.plugin.js");
const V = Plugin._test;
const SWITCH = "Val:skillingRewardShop";
const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const world = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "world.json"), "utf8")).pluginConfig ?? {};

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

let index = 9000;
function player() {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername("valmar124" + index);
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
const amount = (p, id) => p.getInventory().getAmount(id);
const itemName = (id) => CacheDefinitions.getItem(id)?.name;

function wear(p, outfit, count) {
  const eq = p.getEquipment();
  outfit.pieces.slice(0, count).forEach(([id], i) => eq.setItem(i, new Item(id, 1)));
  // Put pieces in their real slots instead: find slot by equipping through the definition if possible.
}

// ------------------------------------------------------------------ switch

test("switch Val:skillingRewardShop: declared, unset in world.json, off under node --test, on live", () => {
  assert.equal(V.SWITCH, SWITCH);
  assert.equal(Plugin.config[SWITCH].type, "boolean");
  assert.equal(world[SWITCH], undefined, "unset in world.json");
  setSwitch(undefined);
  assert.equal(V.isEnabled(), false, "off under node --test");
  setSwitch(true);
  assert.equal(V.isEnabled(), true);
  setSwitch(false);
  assert.equal(V.isEnabled(), false);
  setSwitch(undefined);
});

test("live gate off: no tokens, no NPC, no shop, no outfit bonus", () => {
  setSwitch(undefined);
  const p = player();
  for (let i = 0; i < 20; i++) V.onExperienceGained({ player: p, skill: core.Skill.MINING, experience: 5000, multiplied: true, rate: 15 });
  assert.equal(amount(p, V.TOKEN_ID), 0);
  assert.equal(V.spawnNpc(), false);
  assert.equal(V.registerShop(), false);
  wear(p, V.OUTFITS[1], 4);
  const ev = { player: p, skill: core.Skill.MINING, multiplier: 1 };
  V.onCanGainExperience(ev);
  assert.equal(ev.multiplier, 1);
});

// ------------------------------------------------------------------ tokens

test("Skilling token is a stackable custom item 50010", () => {
  const def = CacheDefinitions.getItem(V.TOKEN_ID);
  assert.equal(def.name, "Skilling token");
  assert.equal(core.ItemDefinition.forId(V.TOKEN_ID).isStackable(), true);
});

test("tokens: base-XP progress, 30 s per-player cooldown, only skilling skills, medium rate", () => {
  setSwitch(true);
  let clock = 1_000_000;
  V.setNow(() => clock);
  try {
    const p = player();
    // 15x world rate: 9,000 added XP = 600 base XP = one token.
    assert.equal(V.onExperienceGained({ player: p, skill: core.Skill.MINING, experience: 9000, multiplied: true, rate: 15 }), 1);
    assert.equal(amount(p, V.TOKEN_ID), 1);
    // Within the cooldown nothing more drops, even with lots of XP (fast methods can't flood).
    clock += 10_000;
    for (let i = 0; i < 50; i++) V.onExperienceGained({ player: p, skill: core.Skill.FISHING, experience: 9000, multiplied: true, rate: 15 });
    assert.equal(amount(p, V.TOKEN_ID), 1, "cooldown holds");
    clock += 20_000;
    assert.equal(V.onExperienceGained({ player: p, skill: core.Skill.FISHING, experience: 10, multiplied: true, rate: 15 }), 1, "banked progress pays after cooldown");
    assert.equal(amount(p, V.TOKEN_ID), 2);
    // Combat XP never gives tokens.
    clock += 60_000;
    V.onExperienceGained({ player: p, skill: core.Skill.ATTACK, experience: 100000, multiplied: true, rate: 60 });
    assert.equal(amount(p, V.TOKEN_ID), 2);
    // Small gains accumulate: 600 base XP total.
    const q = player();
    let got = 0;
    for (let i = 0; i < 12; i++) { clock += 31_000; got += V.onExperienceGained({ player: q, skill: core.Skill.WOODCUTTING, experience: 50 * 15, multiplied: true, rate: 15 }); }
    assert.equal(got, 1);
    // Medium grind: ~60k base XP/hour of normal training -> ~100 tokens/hour.
    assert.ok(60_000 / V.XP_PER_TOKEN >= 80 && 60_000 / V.XP_PER_TOKEN <= 120);
    assert.equal(3_600_000 / V.TOKEN_COOLDOWN_MS, 120, "hard cap 120 tokens/hour");
  } finally {
    V.setNow(null);
    setSwitch(undefined);
  }
});

test("turn-in converts every token into persisted Skilling points", () => {
  setSwitch(true);
  try {
    const p = player();
    p.getInventory().addItem(new Item(V.TOKEN_ID, 45));
    assert.equal(V.turnInTokens(p), 45);
    assert.equal(amount(p, V.TOKEN_ID), 0);
    assert.equal(V.points(p), 45);
    assert.equal(V.turnInTokens(p), 0, "nothing left to turn in");
    assert.ok(PlayerSave.persistentAttributeKeys.has(V.POINTS_ATTRIBUTE), "points persisted");
    V.skillpointsCommand({ player: p });
    assert.ok(p.messages.some((m) => /Skilling points: .*45/.test(m)), p.messages.join(" | "));
  } finally { setSwitch(undefined); }
});

// ------------------------------------------------------------------ shop

test("shop 49 sells the Spirit angler outfit (not regular angler), outfits grouped piece by piece, bags last", () => {
  setSwitch(true);
  try {
    assert.equal(V.registerShop(), true);
    const shop = ShopManager.shopsById.get(V.SHOP_ID);
    assert.ok(shop, "shop 49 registered");
    const order = shop.order.filter((id) => id > 0);
    const expected = [
      [25592, 25594, 25596, 25598], // Spirit angler headband, top, waders, boots
      [12013, 12014, 12015, 12016], // Prospector
      [10941, 10939, 10940, 10933], // Lumberjack
      [13646, 13642, 13640, 13644], // Farmer's
      [20708, 20704, 20706, 20710], // Pyromancer
      [5554, 5553, 5555, 5556, 5557], // Rogue's
      [24872, 24874, 24876, 24878], // Carpenter's
      [26850, 26852, 26854, 26856], // Raiments of the Eye
      [25438, 25434, 25436, 25440], // Zealot's
      [27023, 27025, 27029, 27027], // Smiths'
      [29263, 29265, 29267, 29269], // Guild hunter
      [25582, 28140, 12019, 12020, 13226, 24882, 22994], // bags
      [50012, 25090, 50050], // Auto-note gathering scroll, 150 Skilling points
    ].flat();
    assert.deepEqual(order, expected);
    for (const id of [13258, 13259, 13260, 13261]) assert.ok(!order.includes(id), "no regular angler " + id);
    assert.match(itemName(25592), /^Spirit angler/);
    for (const row of V.STOCK) {
      assert.equal(itemName(row.id), row.name, "cache name of " + row.id);
      assert.equal(shop.itemPrices.get(row.id), row.price, "price of " + row.name);
      assert.ok(shop.stock.get(row.id) >= 1_000_000_000, "unlimited " + row.name);
    }
    assert.equal(shop.definition.getCurrency(), V.CURRENCY);
    // Buying spends Skilling points.
    const p = player();
    V.setPoints(p, 100);
    assert.equal(ShopManager.open(p, V.SHOP_ID, true), true);
    assert.equal(V.points(p), 100);
    const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === 25592);
    ShopManager.handleWidgetAction(p, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 1, option: "Buy 1", slot: slot + 1, itemId: 25592 });
    assert.equal(amount(p, 25592), 1, "bought Spirit angler headband: " + p.messages.slice(-3).join(" | "));
    assert.equal(V.points(p), 60, "40 Skilling points spent");
    const poor = player();
    V.setPoints(poor, 10);
    ShopManager.open(poor, V.SHOP_ID, true);
    ShopManager.handleWidgetAction(poor, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 1, option: "Buy 1", slot: slot + 1, itemId: 25592 });
    assert.equal(amount(poor, 25592), 0, "not enough points");
    assert.equal(V.points(poor), 10);
  } finally { setSwitch(undefined); }
});

// ------------------------------------------------------------------ outfit bonuses

function equipPieces(p, outfit, count) {
  const eq = p.getEquipment();
  for (const [id] of outfit.pieces.slice(0, count)) {
    const slot = core.ItemDefinition.forId(id).getEquipmentSlot?.() ?? core.ItemDefinition.forId(id).getEquipmentType?.()?.getSlot?.();
    assert.ok(Number.isInteger(slot) && slot >= 0, "slot for " + id);
    eq.setItem(slot, new Item(id, 1));
  }
}

test("outfit XP: +2% per piece and +2% full set (+10% for a full 4-piece set), only in the outfit's skill", () => {
  setSwitch(true);
  try {
    const spirit = V.OUTFITS.find((o) => o.key === "spiritAngler");
    const p = player();
    equipPieces(p, spirit, 1);
    let ev = { player: p, skill: core.Skill.FISHING, multiplier: 1 };
    V.onCanGainExperience(ev);
    assert.ok(Math.abs(ev.multiplier - 1.02) < 1e-9, "one piece " + ev.multiplier);
    equipPieces(p, spirit, 4);
    ev = { player: p, skill: core.Skill.FISHING, multiplier: 1 };
    V.onCanGainExperience(ev);
    assert.ok(Math.abs(ev.multiplier - 1.10) < 1e-9, "full set " + ev.multiplier);
    ev = { player: p, skill: core.Skill.MINING, multiplier: 1 };
    V.onCanGainExperience(ev);
    assert.equal(ev.multiplier, 1, "other skill unaffected");
    ev = { player: p, skill: core.Skill.FISHING, multiplier: 1, preview: true };
    V.onCanGainExperience(ev);
    assert.equal(ev.multiplier, 1, "preview untouched");
  } finally { setSwitch(undefined); }
});

test("gathering double: full Prospector rolls 12%, extra ore goes to the inventory and is credited to the Resource Buyer", () => {
  setSwitch(true);
  switches.set("Val:unlimitedGatheringAndBuyer", true);
  try {
    const prospector = V.OUTFITS.find((o) => o.key === "prospector");
    const p = player();
    equipPieces(p, prospector, 4);
    assert.ok(Math.abs(V.procChance(p, "prospector") - 0.12) < 1e-9);
    V.setRandom(() => 0.11);
    V.onStorageGather({ player: p, itemId: 440, amount: 1, stored: 0, skill: core.Skill.MINING });
    assert.equal(amount(p, 440), 1, "extra iron ore");
    assert.equal(Buyer._test.earnedOf(p, 440), 1, "extra credited as earned");
    V.setRandom(() => 0.13);
    V.onStorageGather({ player: p, itemId: 440, amount: 1, stored: 0, skill: core.Skill.MINING });
    assert.equal(amount(p, 440), 1, "no proc above the chance");
    V.onStorageGather({ player: p, itemId: 440, amount: 1, stored: 0 });
    assert.equal(amount(p, 440), 1, "container requests without a skill ignored");
  } finally {
    V.setRandom(null);
    switches.delete("Val:unlimitedGatheringAndBuyer");
    setSwitch(undefined);
  }
});

test("production perks: Rogue's doubles loot, Carpenter's saves a material, Zealot's keeps ashes", () => {
  setSwitch(true);
  try {
    V.setRandom(() => 0);
    const p = player();
    equipPieces(p, V.OUTFITS.find((o) => o.key === "rogue"), 5);
    const loot = { player: p, multiplier: 1 };
    V.onThievingLoot(loot);
    assert.equal(loot.multiplier, 2);
    const q = player();
    equipPieces(q, V.OUTFITS.find((o) => o.key === "carpenter"), 4);
    const mats = { player: q, materials: [[960, 4]] };
    V.onConstructionMaterials(mats);
    assert.equal(mats.materials[0][1], 3);
    const r = player();
    equipPieces(r, V.OUTFITS.find((o) => o.key === "zealot"), 4);
    const sc = { player: r, itemId: 592, keep: false };
    V.onScatterConsumption(sc);
    assert.equal(sc.keep, true);
  } finally { V.setRandom(null); setSwitch(undefined); }
});

// ------------------------------------------------------------------ NPC and rows

test("NPC 50011 defined; the MAR-166 PvM row (3084, 3490..3496) and skilling row (3091..3097, 3487) are walkable and unobstructed", () => {
  const def = NpcDefinition.forId(V.NPC_ID);
  assert.equal(def.getName(), "Skilling Reward Shop");
  assert.deepEqual(def.getActions().filter(Boolean), ["Talk-to", "Trade"]);
  setSwitch(true);
  for (const k of ["Val:edgevilleLayout", "Val:unlimitedGatheringAndBuyer", "Val:rcEssenceAndAltarWizard"]) switches.set(k, true);
  try {
    Layout._test.applyLayout(core);
    Buyer._test.spawnBuyer();
    Wizard._test.spawnWizard();
    assert.equal(V.spawnNpc(), true);
    V.spawnNpc();
    const live = Array.from(World.getNpcs()).filter(Boolean);
    const at = (x, y) => live.filter((n) => n.getLocation().getX() === x && n.getLocation().getY() === y && n.getLocation().getZ() === 0);
    const name = (n) => n.getDefinition?.()?.getName?.() ?? NpcDefinition.forId(n.getId())?.getName?.();
    // MAR-166: PvM/combat shops east of the Casino (x=3084, facing East), skilling shops south of the bank (y=3487, facing South).
    const pvm = [3496, 3495, 3494, 3493, 3492, 3491, 3490].map((y) => at(3084, y));
    assert.deepEqual(pvm.map((l) => l.length), [1, 1, 1, 1, 1, 1, 1], "PvM row one NPC per tile");
    assert.deepEqual(pvm.map((l) => l[0].getId()), [403, 50003, 3247, 2883, 50004, 50005, 50006]);
    const row2 = [3091, 3092, 3093, 3094, 3095, 3096].map((x) => at(x, 3487));
    assert.deepEqual(row2.map((l) => l.length), [1, 1, 1, 1, 1, 1], "skilling row one NPC per tile");
    assert.deepEqual(row2.map((l) => l[0].getId()), [50002, 775, 3218, 50010, 4399, 50011], row2.map((l) => l.map(name)).join(","));
    for (let x = 3090; x <= 3103; x++) assert.equal(at(x, 3506).length, 0, "old north shop row y=3506 empty " + x);
    for (const x of [3099, 3100, 3101, 3102, 3103]) assert.equal(at(x, 3504).length, 0, "old Skilling & Utility row y=3504 empty " + x);
    const deco = (o) => [673, 1257, 1258, 1259, 1838, 1844, 1902, 37434].includes(o.getId());
    for (const [x, y, wx, wy] of [...[3496, 3495, 3494, 3493, 3492, 3491, 3490].map((y) => [3084, y, 3085, y]),
      ...[3091, 3092, 3093, 3094, 3095, 3096].map((x) => [x, 3487, x, 3486])]) {
      assert.equal(RegionManager.blocked(new Location(x, y, 0), null), false, "walkable " + x + "," + y);
      assert.equal(RegionManager.blocked(new Location(wx, wy, 0), null), false, "walkway " + wx + "," + wy);
      assert.equal(RegionManager.canMove(wx, wy, x, y, 0, 1, 1, null), true, "reachable " + x + "," + y);
      assert.ok((MapObjects.getObjectsAt(new Location(x, y, 0), null) || []).every(deco), "no blocking object " + x + "," + y);
    }
  } finally {
    for (const k of ["Val:edgevilleLayout", "Val:unlimitedGatheringAndBuyer", "Val:rcEssenceAndAltarWizard"]) switches.delete(k);
    setSwitch(undefined);
  }
});

// ------------------------------------------------------------------ organized shops

test("Edgeville shops 40-45 keep every item and price, now grouped by set, tier and category", () => {
  const shops = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "custom-shops.json"), "utf8"));
  const ids = (id) => shops.find((s) => s.id === id).originalStock.map((r) => r.id);
  const consecutive = (list, group, label) => {
    const start = list.indexOf(group[0]);
    assert.ok(start >= 0, label + " present");
    assert.deepEqual(list.slice(start, start + group.length), group, label + " grouped");
  };
  const s40 = ids(40);
  assert.equal(s40.length, 127);
  consecutive(s40, [4708, 4710, 4712, 4714], "Ahrim's");
  consecutive(s40, [29028, 29022, 29025, 28997], "Blood Moon");
  consecutive(s40, [1163, 1113, 1127, 1079, 1093, 1185, 1201, 4131], "Rune armour");
  const s45 = ids(45);
  assert.equal(s45.length, 75);
  consecutive(s45, [11665, 11664, 11663, 13072, 13073, 8842], "Void");
  consecutive(s42(), [1167, 1129, 1095, 1063], "Leather");
  function s42() { return ids(42); }
  const s44 = ids(44);
  assert.equal(s44.length, 134); // 133 + 29 Hunter supplies (MAR-125), minus the 28 grimy/clean Herblore herbs moved out (Val)
  consecutive(s44, [1267, 1269, 1273, 1271, 1275, 11920], "Pickaxes");
  assert.equal(ids(41).length, 83);
  assert.equal(ids(43).length, 47);
});

// ------------------------------------------------------------------ MAR-124: barbarian fishing gives no fish, 2x XP, tokens still accrue

function leapingSpotId() {
  for (let id = 0; id < 17005; id++) {
    const d = NpcDefinition.forId(id);
    if (!d || !/fishing spot/i.test(d.getName?.() ?? "")) continue;
    if ((d.getActions?.() ?? []).some((a) => a && /use-rod/i.test(a))) return id;
  }
  return null;
}

test("MAR-124 barbarian fishing: Spirit angler double never adds a leaping fish, and Skilling tokens still accrue from its XP", async (t) => {
  setSwitch(true);
  switches.set("Val:unlimitedGatheringAndBuyer", true);
  V.setRandom(() => 0); // every Spirit angler double roll procs
  try {
    const leaping = leapingSpotId();
    assert.ok(leaping, "found a Use-rod (barbarian) fishing spot");
    const d = NpcDefinition.forId(leaping);
    const click = d.getActions().findIndex((a) => a && /use-rod/i.test(a)) + 1;
    const results = {};
    for (const on of [false, true]) {
      switches.set("Val:unlimitedGatheringAndBuyer", on);
      const p = player();
      t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
      for (const skill of core.Skill.values()) { p.getSkillManager().setMaxLevel(skill, 99); p.getSkillManager().setCurrentLevel(skill, 99, true); }
      equipPieces(p, V.OUTFITS.find((o) => o.key === "spiritAngler"), 4);
      core.RegionManager.loadMapFiles(3104, 3424);
      p.setLocation(new Location(3104, 3424, 0));
      p.needsPlacement = false;
      p.getInventory().add(new Item(11323, 1), false);
      p.getInventory().add(new Item(314, 500), false);
      p.setAttribute("barbarian-training", { fishingRod: 2 });
      const npc = core.NPC.create(leaping, new Location(3105, 3424, 0));
      assert.equal(World.getNpcs().add(npc), true);
      npc.setNeedsPlacement(false);
      t.after(() => { if (npc.isRegistered()) World.getNpcs().remove(npc); });
      const fishBefore = p.getSkillManager().getExperience(core.Skill.FISHING);
      t.mock.method(Math, "random", () => 0.002);
      PM.emitNpcInteraction({ player: p, npc, npcId: leaping, option: "Use-rod", clickType: click, handled: false });
      for (let i = 0; i < 80; i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); }
      t.mock.restoreAll();
      const leap = [11328, 11329, 11330, 11331, 11332, 11333].reduce((n, id) => n + amount(p, id), 0);
      const progress = (Number(p.getAttribute("val:skillingTokenProgress")) || 0) + amount(p, 50010) * 600;
      results[on] = { leap, fishXp: p.getSkillManager().getExperience(core.Skill.FISHING) - fishBefore, progress, tokens: amount(p, 50010), messages: p.messages.slice(-4) };
    }
    assert.ok(results[false].leap > 0, "switch off: leaping fish (and Spirit angler extras) as usual");
    assert.equal(results[true].leap, 0, "switch on: no leaping fish, even with a full Spirit angler outfit always proccing: " + results[true].messages.join(" | "));
    assert.ok(results[true].fishXp > 0, "switch on: Fishing XP granted");
    assert.ok(results[true].progress > 0, "switch on: Skilling token progress accrues from barbarian fishing XP");
  } finally {
    V.setRandom(null);
    switches.delete("Val:unlimitedGatheringAndBuyer");
    setSwitch(undefined);
  }
});

test("skilling outfit XP bonus never slows down Skilling token progress", () => {
  setSwitch(true);
  try {
    const bare = new Player(null);
    const dressed = new Player(null);
    const outfit = V.OUTFITS.find((o) => o.skill === "MINING");
    assert.ok(outfit, "mining outfit present");
    const { Equipment } = core;
    const slots = [Equipment.HEAD_SLOT, Equipment.BODY_SLOT, Equipment.LEG_SLOT, Equipment.FEET_SLOT];
    outfit.pieces.forEach(([id], i) => dressed.getEquipment().setItem(slots[i], new Item(id, 1)));
    const bonus = V.xpBonus(dressed, outfit);
    assert.ok(bonus > 0, "outfit grants XP bonus");

    const baseXp = 100;
    const worldRate = 15;
    V.onExperienceGained({ player: bare, skill: core.Skill.MINING, experience: baseXp * worldRate, multiplied: true, rate: worldRate });
    V.onExperienceGained({ player: dressed, skill: core.Skill.MINING, experience: baseXp * worldRate * (1 + bonus), multiplied: true, rate: worldRate * (1 + bonus) });
    const bareProg = Number(bare.getAttribute(V.PROGRESS_ATTRIBUTE));
    const dressedProg = Number(dressed.getAttribute(V.PROGRESS_ATTRIBUTE));
    assert.ok(dressedProg >= bareProg, `dressed progress (${dressedProg}) must not be below bare progress (${bareProg})`);
  } finally {
    setSwitch(undefined);
  }
});
