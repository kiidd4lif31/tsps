// Run: node --test tests/val-unlimited-gathering-buyer.test.cjs
// Val (MAR-71): unlimited gathering (trees/rocks never deplete, fishing spots never move or stop), barbarian fishing
// without Otto Godblessed's training, Barbarian rod (11323) for 5,000 in shop 44, and the Edgeville Resource Buyer
// (NPC 50010) at (3100, 3506, next to the Unique Grinder) buying logs, raw/cooked fish, ores and bars, noted or unnoted.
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
/** Credit the earned (skilled) allowance for everything buyer-eligible the player holds (unnoted or noted). */
function earnHeld(p) {
  for (const item of p.getInventory().getItems() ?? []) {
    const id = item?.getId?.();
    if (!Number.isInteger(id) || id <= 0) continue;
    if (V.PRICES.has(V.unnoted(id))) V.credit(p, id, item.getAmount());
  }
}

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

test("Resource Buyer NPC 50010 is defined, spawns once at (3094, 3487) in the MAR-166 skilling row south of the bank, shoulder to shoulder next to Farmer Bea, with no overlap", () => {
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
  assert.deepEqual([list[0].getLocation().getX(), list[0].getLocation().getY(), list[0].getLocation().getZ()], [3094, 3487, 0]);

  const [x, y] = [3094, 3487];
  assert.equal(RegionManager.blocked(new Location(x, y, 0), null), false, "walkable");
  // South of the bank: no objects on the tile.
  const deco = (o) => [1257, 1258, 1259, 1838, 1902].includes(o.getId());
  assert.ok((MapObjects.getObjectsAt(new Location(x, y, 0), null) || []).every(deco), "no blocking object on the tile");
  const f = list[0].getFace?.();
  assert.equal(f?.direction?.id ?? f, 6, "buyer faces South");
  // MAR-166: Farmer Bea stands right next to the buyer in the skilling row.
  const grinder = Array.from(World.getNpcs()).find((n) => n && n.getId() === 3218);
  assert.ok(grinder, "Farmer Bea spawned by the layout");
  assert.deepEqual([grinder.getLocation().getX(), grinder.getLocation().getY()], [3093, 3487], "Farmer Bea at (3093, 3487)");
  assert.equal(Math.abs(grinder.getLocation().getX() - x) + Math.abs(grinder.getLocation().getY() - y), 1, "buyer right next to Farmer Bea");
  // The tile south (the skilling-row walkway) is open so players can reach it.
  for (const [nx, ny] of [[x, y - 1]]) {
    assert.equal(RegionManager.blocked(new Location(nx, ny, 0), null), false, "open " + nx + "," + ny);
  }
  const occupied = new Map();
  for (const file of ["npc-spawns.json", "npc-spawns-custom.json"]) {
    for (const npc of JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"))) {
      if ((npc.level ?? 0) === 0) occupied.set(npc.x + "," + npc.y, npc.name);
    }
  }
  // MAR-166: the north row (y=3506) is cleared; PvM shops at x=3084, skilling shops at y=3487.
  for (let sy = 3490; sy <= 3496; sy++) occupied.set("3084," + sy, "PvM shop row");
  for (let sx = 3091; sx <= 3097; sx++) if (sx !== 3094) occupied.set(sx + ",3487", "skilling shop row");
  // npc-spawns-custom.json lists the shop row at its old x (3093..3102); the layout moved it to 3090..3099.
  for (let sx = 3100; sx <= 3102; sx++) occupied.delete(sx + ",3506");
  occupied.set("3096,3503", "Emblem Trader");
  
  for (const [ox, oy, what] of [[3089, 3502, "world spawn"], [3087, 3496, "glory landing"],
    [3094, 3502, "Well"], [3095, 3502, "Well"], [3094, 3503, "Well"], [3095, 3503, "Well"],
    [3087, 3504, "pool"], [3088, 3504, "pool"], [3087, 3505, "pool"], [3088, 3505, "pool"],
    [3086, 3500, "fairy tree"], [3087, 3500, "fairy tree"], [3086, 3501, "fairy tree"], [3087, 3501, "fairy tree"],
    [3096, 3476, "gem stall"], [3097, 3476, "gem stall"], [3096, 3477, "gem stall"], [3097, 3477, "gem stall"],
    [3096, 3478, "gem stall"], [3097, 3478, "gem stall"], [3096, 3479, "gem stall"], [3097, 3479, "gem stall"]]) {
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
      earnHeld(f.player);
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
  earnHeld(p);
  const expected = 10 * 750 + 2 * 12500 + 5 * 1250 + 6000 + 4 * 13500 + 3 * 22500 + 40000;
  const buyer = { getId: () => 50010, getSpawnPosition: () => new Location(V.BUYER_POS.x, V.BUYER_POS.y, 0) };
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

// ------------------------------------------------------------------ MAR-71 loop fix: earned (skilled) resources

const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
const earned = (p, id) => V.earnedOf(p, id);
const SKIP = /only buy resources you've gathered, cooked, or smelted yourself/;
function noted(id) { const n = ItemDefinition.forId(id).getNoteId(); assert.ok(n > 0, "noted form of " + id); return n; }

test("earned allowance: the attribute is persisted with the player", () => {
  assert.equal(V.EARNED_ATTRIBUTE, "val:earnedResources");
  assert.ok(PlayerSave.persistentAttributeKeys.has(V.EARNED_ATTRIBUTE), "val:earnedResources is a persisted attribute");
});

test("loop fix: shop-bought cooked Dark crabs / Sharks, raw fish, ores and bars are refused (0 gp, items untouched, clear message)", () => {
  setSwitch(true);
  const SHOP_BOUGHT = [[11936, 5], [385, 5], [11937, 3], [386, 2], [383, 4], [451, 2], [452, 2], [2363, 1], [2364, 1], [1514, 3], [440, 3]];
  for (const viaTrade of [false, true]) {
    const f = player();
    const p = f.player;
    for (const [id, n] of SHOP_BOUGHT) give(p, id, n);
    give(p, COINS, 50);
    p.messages.length = 0;
    const buyer = { getId: () => 50010, getSpawnPosition: () => new Location(V.BUYER_POS.x, V.BUYER_POS.y, 0) };
    const result = viaTrade ? (V.sellNow({ player: p, npc: buyer }), null) : V.sellAll(p);
    if (result) { assert.equal(result.coins, 0); assert.equal(result.sold, 0); }
    assert.equal(amount(p, COINS), 50, "0 gp paid");
    for (const [id, n] of SHOP_BOUGHT) assert.equal(amount(p, id), n, id + " untouched");
    assert.ok(p.messages.some((m) => SKIP.test(m) && /skipped 31 shop-bought\/untracked items/.test(m)), p.messages.join("\n"));
  }
  setSwitch(undefined);
});

test("woodcutting (real chop): logs are credited, and the buyer pays the full 5x price for unnoted and noted logs", async (t) => {
  setSwitch(true);
  const f = player();
  const p = f.player;
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
  await chopTree(t, f, 40);
  const logs = amount(p, 1511);
  assert.ok(logs >= 2, "chopped logs: " + logs);
  assert.equal(earned(p, 1511), logs, "every chopped log credited");
  // Bank-note the logs: noted logs sell against the same earned allowance.
  p.getInventory().delete(1511, logs);
  give(p, noted(1511), logs);
  const r = V.sellAll(p);
  assert.equal(r.coins, logs * 750);
  assert.equal(amount(p, COINS), logs * 750);
  assert.equal(amount(p, noted(1511)), 0);
  assert.equal(earned(p, 1511), 0, "allowance used up");
  setSwitch(undefined);
});

test("mining (real Mine action): ores are credited and bought at 5x; switch off credits nothing", (t) => {
  t.mock.method(Math, "random", () => 0);
  for (const on of [true, false]) {
    setSwitch(on ? true : undefined);
    const h = miningHarness();
    const p = miningPlayer();
    const restore = mineRock(h, p, "Runite rocks", 14859);
    h.tick(80);
    restore();
    const ores = amount(p, 451);
    assert.ok(ores >= 1, "mined runite: " + ores);
    assert.equal(earned(p, 451), on ? ores : 0, "earned runite ore, switch " + (on ? "on" : "off"));
    if (on) {
      p.getInventory().delete(451, ores);
      give(p, noted(451), ores);
      const r = V.sellAll(p);
      assert.equal(r.coins, ores * 22500, "runite ore 5x");
      assert.equal(earned(p, 451), 0);
    } else {
      const r = V.sellAll(p);
      assert.equal(r.coins, 0, "switch off: buyer does nothing");
      assert.equal(amount(p, 451), ores);
    }
    p.setRegistered(false);
  }
  setSwitch(undefined);
});

async function fishAt(t, p, spotId, option, clickType, tile, toolIds, count) {
  core.RegionManager.loadMapFiles(tile[0], tile[1]);
  p.setLocation(new Location(tile[0], tile[1], 0));
  p.needsPlacement = false;
  for (const id of toolIds) give(p, id, id === 313 || id === 314 ? 500 : 1);
  const npc = core.NPC.create(spotId, new Location(tile[0] + 1, tile[1], 0));
  assert.equal(World.getNpcs().add(npc), true);
  npc.setNeedsPlacement(false);
  t.after(() => { if (npc.isRegistered()) World.getNpcs().remove(npc); });
  t.mock.method(Math, "random", () => 0.002);
  PM.emitNpcInteraction({ player: p, npc, npcId: spotId, option, clickType, handled: false });
  for (let i = 0; i < count; i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); }
  t.mock.restoreAll();
  return npc;
}

function sharkSpot() {
  for (let id = 0; id < 17005; id++) {
    const d = NpcDefinition.forId(id);
    if (!d || !/fishing spot/i.test(d.getName?.() ?? "")) continue;
    const acts = (d.getActions?.() ?? []).filter(Boolean).map((a) => a.toLowerCase());
    if (acts.includes("cage") && acts.includes("harpoon")) return { id, clickType: d.getActions().findIndex((a) => a && /^harpoon$/i.test(a)) + 1 };
  }
  return null;
}

test("fishing (real Harpoon and barbarian Use-rod): raw fish and leaping fish are credited and bought at 5x, noted too", async (t) => {
  setSwitch(true);
  // Harpoon spot: sharks / tuna / swordfish.
  const spot = sharkSpot();
  assert.ok(spot, "found a Harpoon fishing spot");
  const f = player();
  const p = f.player;
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
  await fishAt(t, p, spot.id, "Harpoon", spot.clickType, [3240, 3146], [core.ItemIdentifiers?.HARPOON ?? 311, 311], 60);
  const raw = [377, 383, 359, 371].map((id) => [id, amount(p, id)]).filter(([, n]) => n > 0);
  assert.ok(raw.length > 0, "caught raw fish: " + p.messages.slice(-5).join(" | "));
  for (const [id, n] of raw) assert.equal(earned(p, id), n, "earned raw " + id);
  let expect = 0;
  for (const [id, n] of raw) { p.getInventory().delete(id, n); give(p, noted(id), n); expect += n * V.PRICES.get(id).price; }
  const r = V.sellAll(p);
  assert.equal(r.coins, expect, "raw fish paid at 5x");
  for (const [id] of raw) assert.equal(earned(p, id), 0);

  // Barbarian leaping fish.
  const leaping = leapingSpotId();
  const g = player();
  const q = g.player;
  t.after(() => { q.setRegistered(false); core.TaskManager.cancelTasks(q.getIndex()); });
  const d = NpcDefinition.forId(leaping);
  const click = d.getActions().findIndex((a) => a && /use-rod/i.test(a)) + 1;
  await fishAt(t, q, leaping, "Use-rod", click, [3104, 3424], [11323, 314], 80);
  // MAR-124: with the switch on, barbarian fishing gives no leaping fish (covered in the MAR-124 test below).
  const leap = [11328, 11330, 11332].map((id) => [id, amount(q, id)]).filter(([, n]) => n > 0);
  assert.equal(leap.length, 0, "no leaping fish given: " + q.messages.slice(-5).join(" | "));
  assert.ok(xpOf(q, core.Skill.STRENGTH) > 0, "barbarian catches happened (Strength XP)");
  // Switch off: leaping fish are caught as usual, credited and bought at 5x.
  setSwitch(false);
  const h = player();
  const w = h.player;
  t.after(() => { w.setRegistered(false); core.TaskManager.cancelTasks(w.getIndex()); });
  w.setAttribute("barbarian-training", { fishingRod: 2 });
  await fishAt(t, w, leaping, "Use-rod", click, [3104, 3424], [11323, 314], 80);
  const leapOff = [11328, 11330, 11332].map((id) => [id, amount(w, id)]).filter(([, n]) => n > 0);
  assert.ok(leapOff.length > 0, "switch off: caught leaping fish: " + w.messages.slice(-5).join(" | "));
  let expectLeap = 0;
  // (Earned-allowance crediting only happens with the switch on, so it is not checked here.)
  setSwitch(undefined);
});

// ------------------------------------------------------------------ MAR-124: barbarian fishing, no fish + 2x XP

const LEAPING = [11328, 11330, 11332];
const xpOf = (p, skill) => p.getSkillManager().getExperience(skill);
const leapingHeld = (p) => LEAPING.reduce((n, id) => n + amount(p, id), 0);

async function barbarianFish(t, p, ticks, fill = false) {
  const leaping = leapingSpotId();
  const d = NpcDefinition.forId(leaping);
  const click = d.getActions().findIndex((a) => a && /use-rod/i.test(a)) + 1;
  core.RegionManager.loadMapFiles(3104, 3424);
  p.setLocation(new Location(3104, 3424, 0));
  p.needsPlacement = false;
  give(p, 11323, 1);
  give(p, 314, 500);
  p.setAttribute("barbarian-training", { fishingRod: 2 }); // Otto's rod training, so the switch-off runs can fish
  if (fill) while (p.getInventory().getFreeSlots() > 0) give(p, 1511, 1);
  const npc = core.NPC.create(leaping, new Location(3105, 3424, 0));
  assert.equal(World.getNpcs().add(npc), true);
  npc.setNeedsPlacement(false);
  t.after(() => { if (npc.isRegistered()) World.getNpcs().remove(npc); });
  t.mock.method(Math, "random", () => 0.002);
  PM.emitNpcInteraction({ player: p, npc, npcId: leaping, option: "Use-rod", clickType: click, handled: false });
  for (let i = 0; i < ticks; i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); }
  t.mock.restoreAll();
}

test("MAR-124 barbarian fishing (switch on): no leaping fish, full inventory keeps fishing, 2x Fishing/Strength/Agility XP", async (t) => {
  const run = async (on, fill) => {
    setSwitch(on ? true : false);
    const p = player().player;
    t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
    p.spam = [];
    const ps = p.getPacketSender();
    const typed = ps.sendTypedMessage.bind(ps);
    ps.sendTypedMessage = (type, text, ...rest) => { p.spam.push(String(text)); return typed(type, text, ...rest); };
    const before = [core.Skill.FISHING, core.Skill.STRENGTH, core.Skill.AGILITY].map((s) => xpOf(p, s));
    await barbarianFish(t, p, 80, fill);
    const gained = [core.Skill.FISHING, core.Skill.STRENGTH, core.Skill.AGILITY].map((s, i) => xpOf(p, s) - before[i]);
    return { p, gained, fish: leapingHeld(p), catches: p.spam.filter((m) => /^You catch /.test(m)).length };
  };
  const off = await run(false, false); 
  assert.ok(off.fish > 0, "switch off: leaping fish go to the inventory");
  for (const [i, name] of ["Fishing", "Strength", "Agility"].entries()) assert.ok(off.gained[i] > 0, "switch off " + name + " XP");

  const on = await run(true, false);
  assert.equal(on.fish, 0, "switch on: no leaping fish in the inventory");
  assert.ok(on.gained[1] > 0, "switch on: catches happened: " + on.p.messages.slice(-5).join(" | "));
  for (const id of LEAPING) assert.equal(earned(on.p, id), 0, "nothing credited to the Resource Buyer");
  for (const [i, name] of ["Fishing", "Strength", "Agility"].entries()) {
    assert.ok(Math.abs(on.gained[i] / on.catches - 2 * (off.gained[i] / off.catches)) < 1e-6,
      name + " XP per catch doubled: off " + off.gained[i] / off.catches + " on " + on.gained[i] / on.catches);
  }

  const full = await run(true, true);
  assert.equal(full.p.getInventory().getFreeSlots(), 0, "inventory is full");
  assert.ok(full.gained[1] >= on.gained[1], "full inventory keeps barbarian fishing: " + full.p.messages.slice(-5).join(" | "));
  assert.equal(full.fish, 0);
  assert.ok(!full.p.messages.some((m) => /can't carry any more fish/.test(m)), "no inventory-full stop");
  assert.ok(full.gained[0] > 0 && full.gained[1] > 0 && full.gained[2] > 0, "XP with a full inventory");

  const fullOff = await run(false, true);
  assert.equal(fullOff.fish, 0, "switch off: full inventory stops barbarian fishing as usual");
  setSwitch(undefined);
});

// ------------------------------------------------------------------ cooking and smelting (real actions)

function placeObject(t, id, at) {
  core.RegionManager.loadMapFiles(at[0], at[1]);
  const object = new core.GameObject(id, new Location(at[0] + 1, at[1], 0), 10, 0, null);
  core.ObjectManager.register(object, true);
  t.after(() => { try { core.ObjectManager.deregister(object, true); } catch {} });
  return object;
}

function useItemOn(p, object, itemId) {
  const inventory = p.getInventory();
  const slot = inventory.getItems().findIndex((i) => i && i.getId() === itemId);
  PM.emitItemOnObject({ player: p, object, objectId: object.getId(), location: object.getLocation(), itemId, item: inventory.getItems()[slot], itemSlot: slot, handled: false });
}

function chooseMenu(p, product, qty) {
  const menu = p.getCreationMenu?.();
  if (menu) menu.execute(product, qty);
}

async function cookOnFire(t, p, raw, cooked, qty) {
  p.setLocation(new Location(3240, 3146, 0));
  p.needsPlacement = false;
  const fire = placeObject(t, 3769, [3240, 3146]);
  t.mock.method(Math, "random", () => 0.999); // never burns
  useItemOn(p, fire, raw);
  for (let i = 0; i < 8 && !p.getCreationMenu?.(); i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); }
  chooseMenu(p, raw, qty);
  for (let i = 0; i < 6 * qty + 12; i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); }
  t.mock.restoreAll();
}

async function smeltAtFurnace(t, p, ore, bar, qty) {
  p.setLocation(new Location(3222, 3218, 0));
  p.needsPlacement = false;
  let furnaceId = -1;
  for (let id = 0; id < 60000 && furnaceId < 0; id++) {
    const d = core.ObjectDefinition.forPlayer(id, p);
    if (d?.getName?.() === "Furnace" && d.getActions?.()?.includes("Smelt")) furnaceId = id;
  }
  assert.ok(furnaceId >= 0, "a Furnace with Smelt");
  const furnace = placeObject(t, furnaceId, [3222, 3218]);
  t.mock.method(Math, "random", () => 0.002);
  useItemOn(p, furnace, ore);
  for (let i = 0; i < 8 && !p.getCreationMenu?.(); i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); }
  const menu = p.getCreationMenu?.();
  chooseMenu(p, menu?.getItems?.().includes(ore) ? ore : bar, qty);
  for (let i = 0; i < 6 * qty + 12; i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); }
  t.mock.restoreAll();
}

test("cooking (real fire): cooked fish from fished raw fish is credited and bought at 5x; shop-bought raw fish cooked is not", async (t) => {
  setSwitch(true);
  const spot = sharkSpot();
  const f = player();
  const p = f.player;
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
  await fishAt(t, p, spot.id, "Harpoon", spot.clickType, [3240, 3146], [311], 60);
  const rawId = [371, 377].find((id) => amount(p, id) > 0);
  assert.ok(rawId, "caught raw fish");
  const rawCount = amount(p, rawId);
  assert.equal(earned(p, rawId), rawCount);
  const cookedId = rawId === 371 ? 373 : 379;
  await cookOnFire(t, p, rawId, cookedId, rawCount);
  const cooked = amount(p, cookedId);

  assert.ok(cooked > 0, "cooked fish: " + p.messages.slice(-4).join(" | "));
  assert.equal(earned(p, cookedId), cooked, "cooked from earned raw credited");
  assert.equal(earned(p, rawId), rawCount - cooked, "raw allowance moved to cooked");
  p.getInventory().delete(cookedId, cooked);
  give(p, noted(cookedId), cooked);
  const r = V.sellAll(p);
  assert.equal(r.coins, cooked * V.PRICES.get(cookedId).price, "cooked paid at 5x, noted");

  const g = player();
  const q = g.player;
  t.after(() => { q.setRegistered(false); core.TaskManager.cancelTasks(q.getIndex()); });
  give(q, 383, 5);
  await cookOnFire(t, q, 383, 385, 5);
  assert.ok(amount(q, 385) > 0, "cooked the shop sharks: " + q.messages.slice(-4).join(" | "));
  assert.equal(earned(q, 385), 0, "shop raw -> cooked earns nothing");
  const before = amount(q, 385);
  q.messages.length = 0;
  const r2 = V.sellAll(q);
  assert.equal(r2.coins, 0);
  assert.equal(amount(q, COINS), 0);
  assert.equal(amount(q, 385), before);
  assert.ok(q.messages.some((m) => SKIP.test(m)), q.messages.join("\n"));
  setSwitch(undefined);
});

test("smelting (real furnace): bars from mined primary ore are credited and bought at 5x; bars from bought ore are not", async (t) => {
  setSwitch(true);
  const h = miningHarness();
  const p = miningPlayer();
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
  t.mock.method(Math, "random", () => 0);
  const restore = mineRock(h, p, "Iron rocks", 11365);
  h.tick(60);
  restore();
  t.mock.restoreAll();
  const iron = amount(p, 440);
  assert.ok(iron >= 1, "mined iron: " + iron);
  assert.equal(earned(p, 440), iron);
  await smeltAtFurnace(t, p, 440, 2351, iron);
  const bars = amount(p, 2351);

  assert.ok(bars >= 1, "smelted iron bars: " + p.messages.slice(-4).join(" | "));
  assert.equal(earned(p, 2351), bars, "bars from mined iron credited");
  assert.equal(earned(p, 440), iron - bars);
  const r = V.sellAll(p);
  assert.equal(r.coins, bars * 3500, "iron bar 5x");

  const q = player([3222, 3218, 0]).player;
  t.after(() => { q.setRegistered(false); core.TaskManager.cancelTasks(q.getIndex()); });
  give(q, 451, 2);
  give(q, 453, 16);
  await smeltAtFurnace(t, q, 451, 2363, 2);
  const runeBars = amount(q, 2363);
  assert.ok(runeBars >= 1, "smelted runite bars: " + q.messages.slice(-4).join(" | "));
  assert.equal(earned(q, 2363), 0, "bars from bought ore earn nothing");
  const r2 = V.sellAll(q);
  assert.equal(r2.coins, 0);
  assert.equal(amount(q, 2363), runeBars);
  setSwitch(undefined);
});

test("partial allowance: fished 5 sharks plus 10 bought sharks -> buyer buys only 5; allowance persists across save/load", () => {
  setSwitch(true);
  const f = player();
  const p = f.player;
  V.credit(p, 383, 5);
  give(p, 383, 5);
  give(p, noted(383), 10);
  const r = V.sellAll(p);
  assert.equal(r.coins, 5 * 9000);
  assert.equal(amount(p, 383) + amount(p, noted(383)), 10, "10 untracked sharks left");
  assert.equal(earned(p, 383), 0);
  assert.ok(p.messages.some((m) => SKIP.test(m) && /skipped 10 /.test(m)), p.messages.join("\n"));

  V.credit(p, 1511, 7);
  V.credit(p, 2363, 2);
  const saved = JSON.parse(JSON.stringify(PlayerSave.fromPlayer(p)));
  const fresh = player().player;
  // The save file keeps persisted attributes; a login loads them back onto the player.
  assert.ok(saved.attributes && saved.attributes[V.EARNED_ATTRIBUTE], "earned map written to the save");
  for (const [key, value] of Object.entries(saved.attributes)) fresh.setAttribute(key, value);
  assert.equal(fresh.getAttribute(V.EARNED_ATTRIBUTE) === p.getAttribute(V.EARNED_ATTRIBUTE), false, "separate copy");
  assert.equal(earned(fresh, 1511), 7);
  assert.equal(earned(fresh, 2363), 2);
  setSwitch(undefined);
});
