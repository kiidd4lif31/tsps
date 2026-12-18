// Run: node --test tests/val-unlimited-gathering-buyer.test.cjs
// Val (MAR-71): unlimited gathering (trees/rocks never deplete, fishing spots never move or stop), barbarian fishing
// without Otto Godblessed's training, Barbarian rod (11323) for 5,000 in shop 44, and the Edgeville Resource Buyer
// (NPC 50010) at (3092, 3502) buying logs, raw/cooked fish, ores and bars, noted or unnoted.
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
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { Location } = require("../dist/game/model/Location");
const { World } = require("../dist/game/World");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");

const Val = require("../plugins/world/ValUnlimitedGatheringAndBuyer.plugin.js");
const Layout = require("../plugins/world/ValEdgevilleLayout.plugin.js");
const GemStall = require("../plugins/world/ValEdgevilleDuplicateGemStall.plugin.js");
const Well = require("../plugins/world/ValWellOfGoodwill.plugin.js");
const Relocation = require("../plugins/skills/fishing/Relocation.Fishing");
const Daeyalt = require("../plugins/skills/mining/DaeyaltEssence.Mining");
const V = Val._test;
const SWITCH = "Val:unlimitedGatheringAndBuyer";

const COINS = 995;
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
  core.RegionManager.init();
  for (let x = 3072; x <= 3112; x += 8) for (let y = 3472; y <= 3512; y += 8) RegionManager.loadMapFiles(x, y);
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 7000;
function player(at = [3089, 3502, 0]) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername("valmar71" + index);
  p.setRegistered(true);
  p.setLocation(new Location(...at));
  p.needsPlacement = false;
  const connection = new ClientConnection(channel);
  connection.player = p;
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  for (const skill of core.Skill.values()) {
    p.getSkillManager().setMaxLevel(skill, 99);
    p.getSkillManager().setCurrentLevel(skill, 99, true);
  }
  p.getInventory().resetItems();
  return { player: p, connection };
}
const amount = (p, id) => p.getInventory().getAmount(id);
function give(p, id, n) { p.getInventory().add(new Item(id, n), false); }

async function ticks(f, count) {
  for (let i = 0; i < count; i++) {
    core.TaskManager.processWalkTo(f.player.getIndex());
    f.player.getMovementQueue().process();
    core.TaskManager.process();
  }
}

// ------------------------------------------------------------------ switch

test("switch Val:unlimitedGatheringAndBuyer: declared, unset in world.json, off under node --test, on live", () => {
  assert.equal(V.SWITCH, SWITCH);
  assert.equal(Val.config[SWITCH].type, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(world, SWITCH), false);
  setSwitch(undefined);
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(V.isEnabled(), false, "off under node --test");
  setSwitch(true);
  assert.equal(V.isEnabled(), true);
  setSwitch(false);
  assert.equal(V.isEnabled(), false);
  setSwitch(undefined);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(V.isEnabled(), true, "on live when unset"); } finally { process.env.NODE_TEST_CONTEXT = saved; }
});

// ------------------------------------------------------------------ woodcutting

const TREE_AT = [1666, 3136, 0];
async function chopTree(t, f, count) {
  core.RegionManager.loadMapFiles(TREE_AT[0], TREE_AT[1]);
  f.player.setLocation(new Location(...TREE_AT));
  f.player.needsPlacement = false;
  give(f.player, core.ItemIdentifiers.RUNE_AXE, 1);
  const tree = new core.GameObject(core.ObjectIdentifiers.TREE, new Location(TREE_AT[0] + 1, TREE_AT[1], 0), 10, 0, null);
  core.ObjectManager.register(tree, true);
  t.after(() => { try { core.ObjectManager.deregister(tree, true); } catch {} });
  t.mock.method(Math, "random", () => (new Error().stack.includes("maybeDropBirdNest") ? 0.99 : 0));
  await f.connection.dispatch([{ type: "object_option", id: tree.getId(), x: TREE_AT[0] + 1, y: TREE_AT[1], action: "Chop down" }]);
  f.connection.processTurnPackets();
  await ticks(f, count);
  return tree;
}
const treeStands = (tree) => core.ObjectManager.objectsAt(tree.getLocation()).some((o) => o.getId() === tree.getId());

test("woodcutting: with the switch on a normal tree never falls and logs keep coming", async (t) => {
  setSwitch(true);
  const f = player();
  t.after(() => f.player.setRegistered(false));
  const tree = await chopTree(t, f, 40);
  assert.equal(treeStands(tree), true, "the tree stands, no stump");
  assert.ok(amount(f.player, 1511) >= 2, "logs keep coming: " + amount(f.player, 1511));
  assert.equal(require("../plugins/skills/Woodcutting.plugin").isWoodcuttingActive(f.player), true, "still chopping");
  setSwitch(undefined);
});

test("woodcutting: with the switch off the tree falls to a stump as usual", async (t) => {
  setSwitch(undefined);
  const f = player();
  t.after(() => f.player.setRegistered(false));
  const tree = await chopTree(t, f, 40);
  assert.equal(treeStands(tree), false, "a stump in its place");
  assert.equal(amount(f.player, 1511), 1);
});

// ------------------------------------------------------------------ mining

const MINING_PLUGIN = require.resolve("../plugins/skills/Mining.plugin");
function miningHarness() {
  const interactions = new Map();
  const tasks = [];
  const registered = [];
  const noop = () => {};
  const api = new Proxy({
    core,
    getTaskManager: () => ({ submit(task) { task.setRunning(true); tasks.push(task); } }),
    getObjectManager: () => ({ register: (object) => registered.push(object), deregister: noop }),
    onObjectInteraction: (name, actions) => interactions.set(name, actions),
    emitCustomEvent: (name, event) => PM.emitCustomEvent(name, event),
    persistAttribute: noop,
  }, { get: (target, key) => target[key] ?? noop });
  delete require.cache[MINING_PLUGIN];
  const Mining = require(MINING_PLUGIN);
  Mining.register(api);
  return { interactions, registered, tick(count = 1) { while (count-- > 0) [...tasks].forEach((task) => task.tick()); } };
}

function miningPlayer() {
  const f = player([3285, 3367, 0]);
  const p = f.player;
  p.getInventory().add(new Item(core.ItemIdentifiers.RUNE_PICKAXE, 1), false);
  return p;
}

function mineRock(h, p, name, rockId) {
  const rock = new core.GameObject(rockId, new Location(3285, 3368, 0), 10, 0, null);
  const original = MapObjects.get;
  // The rock stays "there" for the whole session, whatever the map holds at 3285,3368.
  MapObjects.get = (id) => (id === rock.getId() ? rock : null);
  h.interactions.get(name).Mine({ player: p, object: rock, definition: { getName: () => name } });
  return () => { MapObjects.get = original; };
}

for (const [name, rockId, ore] of [["Iron rocks", 11365, 440], ["Runite rocks", 14859, 451], ["Copper rocks", 7453, 436], ["Gem rocks", 11381, null]]) {
  test(`mining: ${name} never depletes with the switch on, and depletes with it off`, (t) => {
    t.mock.method(Math, "random", () => 0);
    for (const on of [true, false]) {
      setSwitch(on ? true : undefined);
      const h = miningHarness();
      const p = miningPlayer();
      const restore = mineRock(h, p, name, rockId);
      h.tick(80);
      restore();
      const mined = ore == null ? p.messages.filter((m) => /clue geode|just mined/i.test(m)).length : amount(p, ore);
      if (on) {
        assert.equal(h.registered.length, 0, name + " stays standing");
        assert.ok(mined >= 2, name + " keeps giving ore: " + mined);
      } else {
        assert.ok(h.registered.length > 0, name + " depletes as usual");
      }
      p.setRegistered(false);
    }
    setSwitch(undefined);
  });
}

test("mining: the moving Daeyalt essence rock stays put with the switch on", () => {
  core.RegionManager.loadMapFiles(3674, 9765);
  for (let i = 0; i < 3 && !Daeyalt._test.state().active; i++) Daeyalt._test.move(() => 0);
  const before = Daeyalt._test.state().active;
  assert.ok(before, "a Daeyalt rock is active");
  setSwitch(true);
  for (let i = 0; i < 5; i++) Daeyalt._test.move(() => 0);
  assert.deepEqual(Daeyalt._test.state().active, before);
  setSwitch(undefined);
  Daeyalt._test.move(() => 0);
  assert.notDeepEqual(Daeyalt._test.state().active, before, "moves as usual with the switch off");
});

// ------------------------------------------------------------------ fishing

const SWAMP_TILES = [[3240, 3146], [3240, 3147], [3241, 3148], [3242, 3143], [3242, 3148], [3244, 3150], [3245, 3152], [3246, 3155]];

function spotsWorld(t) {
  Relocation.reset();
  const actors = [], tasks = [];
  const api = PM.createApi("ValUnlimitedGatheringSpots");
  api.getTaskManager = () => ({ submit(task) { tasks.push(task); return core.TaskManager.submit(task); } });
  const Fishing = require("../plugins/skills/Fishing.plugin");
  Relocation.attach(api, { spotTools: () => [Fishing.TOOLS.NET], names: Fishing.FISHING_SPOT_NAMES });
  t.after(() => {
    for (const npc of actors) if (npc.isRegistered()) World.getNpcs().remove(npc);
    for (const task of tasks) task.stop();
    core.TaskManager.process();
    Relocation.reset();
  });
  const spot = (tile, id) => {
    const npc = core.NPC.create(id, new Location(...tile, 0));
    assert.equal(World.getNpcs().add(npc), true);
    npc.setNeedsPlacement(false);
    actors.push(npc);
    return npc;
  };
  const step = (count) => { for (let i = 0; i < count; i++) { World.processCycle++; core.TaskManager.process(); } };
  return { spot, step };
}

function leapingSpotId() {
  for (let id = 0; id < 17005; id++) {
    const d = NpcDefinition.forId(id);
    if (!d || !/fishing spot/i.test(d.getName?.() ?? "")) continue;
    if ((d.getActions?.() ?? []).some((a) => a && /use-rod/i.test(a))) return id;
  }
  return null;
}

test("fishing: spots, including the barbarian leaping fish spot, never move with the switch on", (t) => {
  const { spot, step } = spotsWorld(t);
  core.RegionManager.loadMapFiles(3240, 3146);
  const leaping = leapingSpotId();
  assert.ok(leaping, "found a Use-rod (barbarian) fishing spot");
  core.RegionManager.loadMapFiles(3104, 3424);
  const normal = spot(SWAMP_TILES[0], core.NpcIdentifiers.FISHING_SPOT_30);
  const barb = spot([3104, 3424], leaping);
  const at = (n) => [n.getLocation().getX(), n.getLocation().getY()];
  const barbStart = at(barb);
  t.mock.method(Math, "random", () => 0);
  setSwitch(true);
  step(1200);
  assert.deepEqual(at(normal), SWAMP_TILES[0], "net/bait spot stayed");
  assert.deepEqual(at(barb), barbStart, "leaping fish spot stayed");
  setSwitch(undefined);
  step(600);
  assert.notDeepEqual(at(normal), SWAMP_TILES[0], "moves as usual with the switch off");
});

test("fishing: barbarian rod fishing needs no Otto Godblessed training with the switch on", () => {
  const ask = () => {
    const request = { player: player().player, unlock: "barbarian_rod", allowed: null };
    PM.emitCustomEvent("fishing:unlocked", request);
    return request.allowed;
  };
  setSwitch(undefined);
  assert.notEqual(ask(), true, "locked without training when off");
  setSwitch(true);
  assert.equal(ask(), true, "unlocked when on");
  setSwitch(undefined);
});

// ------------------------------------------------------------------ shop 44

test("shop 44 sells the Barbarian rod (11323) for 5,000 and stocks feathers (314) and fishing bait (313)", () => {
  const s = ShopManager.shopsById.get(44);
  setSwitch(undefined);
  assert.equal(V.addRodToShop(), false, "nothing added while off");
  setSwitch(true);
  V.addRodToShop();
  assert.equal(s.itemPrices.get(11323), 5000);
  assert.equal(s.originalAmounts.get(11323), 2_000_000_000);
  assert.ok(s.order.includes(11323));
  for (const id of [314, 313]) assert.ok(s.originalAmounts.has(id) || s.stock.has(id), id + " stocked in shop 44");

  const f = player();
  give(f.player, COINS, 10_000);
  assert.equal(ShopManager.open(f.player, 44, true), true);
  const slot = ShopManager.getOpenShop(f.player).stock.findIndex((entry) => entry.itemId === 11323);
  assert.ok(slot >= 0, "rod on display");
  ShopManager.handleWidgetAction(f.player, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: 11323 });
  assert.equal(amount(f.player, 11323), 1, "bought the rod");
  assert.equal(amount(f.player, COINS), 5_000, "paid 5,000");
  setSwitch(undefined);
});

// ------------------------------------------------------------------ Resource Buyer

const buyers = () => Array.from(World.getNpcs()).filter((n) => n && n.getId() === V.BUYER_ID);

test("Resource Buyer NPC 50010 is defined, spawns once at (3092, 3502) on a walkable tile with no overlap", () => {
  const def = NpcDefinition.forId(50010);
  assert.equal(def.getName(), "Resource Buyer");
  assert.deepEqual(def.getActions().filter(Boolean), ["Talk-to", "Sell-all", "Trade"]);
  setSwitch(undefined);
  assert.equal(V.spawnBuyer(), false);
  assert.equal(buyers().length, 0, "not spawned while off");

  setSwitch(true);
  switches.set("Val:edgevilleLayout", true);
  switches.set("Val:edgevilleDuplicateGemStall", true);
  switches.set("Val:wellOfGoodwill", true);
  Layout._test.applyLayout(core);
  GemStall._test.spawnDuplicate(core);
  Well._test.spawnWell(core);
  V.onStartup();
  V.spawnBuyer();
  const list = buyers();
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].getLocation().getX(), list[0].getLocation().getY(), list[0].getLocation().getZ()], [3092, 3502, 0]);

  const [x, y] = [3092, 3502];
  assert.equal(RegionManager.blocked(new Location(x, y, 0), null), false, "walkable");
  assert.deepEqual(MapObjects.getObjectsAt(new Location(x, y, 0), null) || [], [], "no object on the tile");
  // Neighbours open so players can reach it.
  for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
    assert.equal(RegionManager.blocked(new Location(nx, ny, 0), null), false, "open " + nx + "," + ny);
  }
  const occupied = new Map();
  for (const file of ["npc-spawns.json", "npc-spawns-custom.json"]) {
    for (const npc of JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"))) {
      if ((npc.level ?? 0) === 0) occupied.set(npc.x + "," + npc.y, npc.name);
    }
  }
  for (let sx = 3090; sx <= 3099; sx++) occupied.set(sx + ",3506", "shop row");
  occupied.set("3096,3503", "Emblem Trader");
  occupied.set("3089,3500", "Runecrafting Wizard");
  for (const [ox, oy, what] of [[3089, 3502, "world spawn"], [3087, 3496, "glory landing"],
    [3094, 3502, "Well"], [3095, 3502, "Well"], [3094, 3503, "Well"], [3095, 3503, "Well"],
    [3087, 3504, "pool"], [3088, 3504, "pool"], [3087, 3505, "pool"], [3088, 3505, "pool"],
    [3086, 3500, "fairy tree"], [3087, 3500, "fairy tree"], [3086, 3501, "fairy tree"], [3087, 3501, "fairy tree"],
    [3099, 3484, "gem stall"], [3100, 3484, "gem stall"], [3099, 3485, "gem stall"], [3100, 3485, "gem stall"],
    [3099, 3486, "gem stall"], [3100, 3486, "gem stall"], [3099, 3487, "gem stall"], [3100, 3487, "gem stall"]]) {
    occupied.set(ox + "," + oy, what);
  }
  assert.equal(occupied.has(x + "," + y), false, "overlaps " + occupied.get(x + "," + y));
  for (const n of World.getNpcs()) {
    if (!n || n.getId() === V.BUYER_ID) continue;
    const p = n.getLocation();
    assert.ok(!(p.getX() === x && p.getY() === y && p.getZ() === 0), "live NPC " + n.getId() + " on the buyer tile");
  }
  switches.delete("Val:edgevilleLayout");
  switches.delete("Val:edgevilleDuplicateGemStall");
  switches.delete("Val:wellOfGoodwill");
  setSwitch(undefined);
});

const EXPECTED = {
  // Logs
  1511: 750, 2862: 750, 1521: 1250, 1519: 2000, 6333: 3000, 1517: 4000, 6332: 5500, 1515: 7500, 1513: 12500, 19669: 17500,
  // Raw fish
  317: 500, 327: 750, 335: 1250, 11328: 1250, 331: 1750, 11330: 1750, 359: 2500, 377: 3500, 371: 4500, 3142: 4500,
  7944: 6000, 11332: 6000, 383: 9000, 13439: 13000, 11934: 15000,
  // Cooked fish
  315: 750, 325: 1125, 333: 1875, 329: 2625, 361: 3750, 379: 5250, 373: 6750, 3144: 6750, 7946: 9000, 385: 13500,
  13441: 19500, 11936: 22500,
  // Ores
  436: 750, 438: 750, 434: 750, 440: 2000, 442: 3000, 453: 3500, 444: 4500, 447: 6500, 449: 11000, 21347: 17500, 451: 22500,
  // Bars
  2349: 1750, 2351: 3500, 2355: 5000, 2353: 7000, 2357: 9000, 2359: 13000, 2361: 21000, 2363: 40000,
};

test("Resource Buyer pays the exact tier price for every item, unnoted and noted", () => {
  setSwitch(true);
  for (const [idText, price] of Object.entries(EXPECTED)) {
    const id = Number(idText);
    const note = ItemDefinition.forId(id).getNoteId();
    for (const form of note > 0 ? [id, note] : [id]) {
      const f = player();
      give(f.player, form, 3);
      const result = V.sellAll(f.player);
      assert.equal(result.coins, 3 * price, id + " form " + form);
      assert.equal(amount(f.player, COINS), 3 * price);
      assert.equal(amount(f.player, form), 0);
      assert.equal(result.lines[0].noted, form !== id);
    }
  }
  setSwitch(undefined);
});

test("Resource Buyer sells a mixed inventory of noted and unnoted resources in one go with a breakdown", () => {
  setSwitch(true);
  const f = player();
  const p = f.player;
  give(p, 1512, 10);   // Logs (noted) 750
  give(p, 1513, 2);    // Magic logs 12,500
  give(p, 11329, 5);   // Leaping trout (noted) 1,250
  give(p, 11332, 1);   // Leaping sturgeon 6,000
  give(p, 385, 4);     // Shark 13,500
  give(p, 452, 3);     // Runite ore (noted) 22,500
  give(p, 2363, 1);    // Runite bar 40,000
  give(p, 995, 100);
  give(p, 590, 1);     // tinderbox, not bought
  const expected = 10 * 750 + 2 * 12500 + 5 * 1250 + 6000 + 4 * 13500 + 3 * 22500 + 40000;
  const buyer = { getId: () => 50010, getSpawnPosition: () => new Location(3092, 3502, 0) };
  assert.equal(V.sellNow({ player: p, npc: buyer }), true);
  assert.equal(amount(p, COINS), 100 + expected);
  for (const id of [1512, 1513, 11329, 11332, 385, 452, 2363]) assert.equal(amount(p, id), 0, "sold " + id);
  assert.equal(amount(p, 590), 1, "tinderbox kept");
  assert.ok(p.messages.some((m) => m.includes("10 x Logs (noted) at 750 = 7,500 coins")), p.messages.join("\n"));
  assert.ok(p.messages.some((m) => m.includes("Paid you") && m.includes(expected.toLocaleString("en-US"))), p.messages.join("\n"));

  // Nothing to sell.
  p.messages.length = 0;
  V.sellAll(p);
  assert.ok(p.messages.some((m) => m.includes("no logs, fish, ores or bars")));
  assert.equal(amount(p, COINS), 100 + expected);

  // Switch off: the buyer does nothing.
  setSwitch(undefined);
  give(p, 1511, 5);
  assert.equal(V.sellNow({ player: p, npc: buyer }), false);
  assert.equal(amount(p, 1511), 5);
  assert.equal(amount(p, COINS), 100 + expected);
});

test("every priced item in the price table scales up by tier within its category", () => {
  for (const { category, tiers } of V.PRICE_TABLE) {
    for (let i = 1; i < tiers.length; i++) assert.ok(tiers[i].price > tiers[i - 1].price, category + " tier " + tiers[i].tier);
  }
  assert.deepEqual(V.PRICE_TABLE.map((c) => c.category), ["Logs", "Raw fish", "Cooked fish", "Ores", "Bars"]);
});
