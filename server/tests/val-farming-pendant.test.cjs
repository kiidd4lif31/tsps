// Run after a build: node --test tests/val-farming-pendant.test.cjs
// Val (MAR-136): the Farming pendant (custom item 50013), sold by the Edgeville Skilling Supplies Shop (44, Farmer Bea)
// for 50,000 coins, unlimited. Rub in the inventory or worn opens a menu of every tree patch on the server (regular
// tree, fruit tree, hardwood, calquat, spirit tree, redwood, celastrus, crystal tree), and picking one teleports the
// player to a walkable tile beside it. Switch "Val:farmingPendant": off under node --test unless set.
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
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { MultiChatboxPrompt } = require("../dist/game/model/menu/MultiChatboxPrompt");
const { TeleportHandler } = require("../dist/game/model/teleportation/TeleportHandler");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");
const Val = require("../plugins/world/ValFarmingPendant.plugin.js");
const FarmingData = require("../plugins/skills/data/farming-data.json");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 44;
const SWITCH = "Val:farmingPendant";
const PENDANT = 50013, PRICE = 50_000;
const TREE_TYPES = ["TREE", "FRUIT_TREE", "HARDWOOD_TREE", "CALQUAT", "SPIRIT_TREE", "REDWOOD", "CELASTRUS", "CRYSTAL_TREE"];

// Teleports are recorded and land at once (the real one runs on game ticks).
const teleports = [];
TeleportHandler.teleport = (player, target) => {
  teleports.push([target.getX(), target.getY(), target.getZ()]);
  player.moveTo(target.clone());
};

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
  RegionManager.init();
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 8600;
function player(coins = 0) {
  const p = new Player(null);
  p.setIndex(index++);
  p.setUsername("vfp" + index);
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
function buy(p, itemId, option, buttonNum) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum, option, slot: slot + 1, itemId,
  });
}

const pending = (p) => MultiChatboxPrompt.getPending(p);
function choose(p, label) {
  const menu = pending(p);
  assert.ok(menu, "a menu is open for " + label);
  const i = menu.options.indexOf(label);
  assert.ok(i >= 0, label + " is offered: " + menu.options.join(" | "));
  return MultiChatboxPrompt.handleInterfaceActionClick({ player: p, buttonId: MultiChatboxPrompt.OPTIONS_WIDGET_ID, slot: i + 1 });
}
function rubInventory(p) {
  const slot = p.getInventory().getSlotForItemId(PENDANT);
  assert.ok(slot >= 0, "pendant in inventory");
  return PM.emitItemAction({ player: p, interfaceId: Inventory.INTERFACE_ID, item: p.getInventory().getItems()[slot],
    itemId: PENDANT, slot, clickType: 3, option: "Rub", handled: false });
}
function rubWorn(p) {
  const item = p.getEquipment().getItems()[Equipment.AMULET_SLOT];
  assert.equal(item?.getId(), PENDANT, "pendant worn");
  // Worn click 2 is the first worn option, Rub (param 451).
  return PM.emitItemAction({ player: p, interfaceId: Equipment.INVENTORY_INTERFACE_ID, item,
    itemId: PENDANT, slot: Equipment.AMULET_SLOT, clickType: 2, handled: false });
}

/** Walk through the menus to a destination: category, then pages of "More..." until it is listed. */
function goTo(p, category, name) {
  choose(p, category);
  for (let guard = 0; guard < 10; guard++) {
    const menu = pending(p);
    assert.ok(menu, "category menu open");
    assert.ok(menu.options.length <= 5, "at most five rows: " + menu.options.join(" | "));
    if (menu.options.includes(name)) { choose(p, name); return; }
    choose(p, "More...");
  }
  assert.fail(name + " not found in " + category);
}

// ---------------------------------------------------------------- switch

test("the switch is unset in world.json, off under node --test, on outside it, and an explicit value wins", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false, "unset in world.json");
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  assert.equal(Val._test.isEnabled(), false, "off under node --test");
  const plugin = path.resolve(__dirname, "..", "plugins", "world", "ValFarmingPendant.plugin.js");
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

// ---------------------------------------------------------------- item

test("the Farming pendant is custom item 50013, an amulet in the neck slot with Rub, and has no noted form", () => {
  const d = ItemDefinition.forId(PENDANT);
  assert.equal(d.getName(), "Farming pendant");
  assert.equal(d.equipmentType?.slot, 2, "neck slot");
  const t = CacheDefinitions.getItem(PENDANT);
  assert.ok(t.inventoryActions.includes("Rub"), "inventory Rub: " + JSON.stringify(t.inventoryActions));
  assert.ok(t.inventoryActions.includes("Wear"), "inventory Wear");
  assert.equal(t.params?.get?.(451), "Rub", "worn Rub");
  assert.equal(d.getNoteId() > 0 && ItemDefinition.forId(d.getNoteId())?.isNoted?.() ? d.getNoteId() : -1, -1, "no noted form");
  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-items.json"), "utf8"));
  assert.equal(rows.filter((r) => r.id === PENDANT).length, 1);
});

// ---------------------------------------------------------------- shop

test("switch off: shop 44 does not stock the Farming pendant, custom-shops.json is unchanged, and Rub does nothing", () => {
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  assert.equal(display(p).some((e) => e.itemId === PENDANT), false, "not stocked with the switch off");
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  assert.equal(data.find((s) => s.id === SHOP).originalStock.some((r) => r.id === PENDANT), false, "not in custom-shops.json");
  p.getInventory().add(new Item(PENDANT, 1), false);
  rubInventory(p);
  assert.equal(pending(p), null, "no menu with the switch off");
});

test("switch on: shop 44 stocks the Farming pendant, unlimited, 50,000 coins, and it can be bought and worn in the neck slot", () => {
  setSwitch(true);
  try {
    const p = player();
    assert.equal(ShopManager.open(p, SHOP, true), true);
    const e = display(p).find((x) => x.itemId === PENDANT);
    assert.ok(e, "pendant on display");
    assert.equal(e.price, PRICE);
    assert.ok(e.amount >= UNLIMITED, "unlimited");
    ShopManager.open(p, SHOP, true);
    assert.equal(display(p).filter((x) => x.itemId === PENDANT).length, 1, "reopening does not add twice");

    const b = player(PRICE + 7);
    ShopManager.open(b, SHOP, true);
    buy(b, PENDANT, "Buy 1", 1);
    assert.equal(b.getInventory().getAmount(PENDANT), 1, "bought the pendant: " + b.messages.join(" | "));
    assert.equal(b.getInventory().getAmount(COINS), 7, "paid 50,000");
    const poor = player(PRICE - 1);
    ShopManager.open(poor, SHOP, true);
    buy(poor, PENDANT, "Buy 1", 1);
    assert.equal(poor.getInventory().getAmount(PENDANT), 0, "cannot afford it");

    b.setHitpoints?.(10);
    const slot = b.getInventory().getSlotForItemId(PENDANT);
    EquipPacketListener.equip(b, PENDANT, slot, Inventory.INTERFACE_ID);
    assert.equal(b.getEquipment().getItems()[Equipment.AMULET_SLOT]?.getId(), PENDANT, "worn in the neck slot: " + b.messages.join(" | "));
  } finally { setSwitch(undefined); }
});

// ---------------------------------------------------------------- destinations

test("every tree patch in the Farming data has a destination (except the two map copies), each on a walkable tile beside its patch", () => {
  const patches = FarmingData.patches.filter((p) => TREE_TYPES.includes(p.type));
  const excluded = new Set(Val._test.EXCLUDED_PATCHES.map((e) => e.patch.join(",")));
  const destinations = Val._test.CATEGORIES.flatMap((c) => c.destinations.map((d) => ({ ...d, category: c.key })));
  const covered = new Set(destinations.map((d) => d.patch.join(",")));
  for (const p of patches) {
    const key = p.x + "," + p.y;
    if (excluded.has(key)) { assert.equal(covered.has(key), false, key + " excluded"); continue; }
    assert.ok(covered.has(key), p.type + " patch at " + key + " has a teleport");
  }
  assert.equal(destinations.length, patches.length - excluded.size, "one destination per real tree patch");
  const patchAt = new Map(patches.map((p) => [p.x + "," + p.y, p]));
  const categoryOf = { TREE: "regular", FRUIT_TREE: "fruit" };
  for (const d of destinations) {
    const p = patchAt.get(d.patch.join(","));
    assert.ok(p, d.name + " names a real patch");
    assert.equal(d.category, categoryOf[p.type] ?? "special", d.name + " in the right category");
    const [x, y, z] = d.tile;
    RegionManager.loadMapFiles(x, y);
    assert.equal(RegionManager.blocked(new Location(x, y, z)), false, d.name + " landing " + x + "," + y + " is walkable");
    const inPatch = x >= p.x && x <= p.x + 2 && y >= p.y && y <= p.y + 2;
    assert.equal(inPatch && p.type !== "REDWOOD", false, d.name + " landing is not inside the patch");
    assert.ok(Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) <= 6, d.name + " landing is beside the patch");
    // Reachable from the landing: a walk to a tile next to the patch (or its grown tree) exists.
    const seen = new Set([x + "," + y]);
    const q = [[x, y]];
    while (q.length) {
      const [cx, cy] = q.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy, k = nx + "," + ny;
        if (seen.has(k) || Math.abs(nx - x) > 12 || Math.abs(ny - y) > 12) continue;
        if (RegionManager.canMove(cx, cy, nx, ny, z, 1, 1)) { seen.add(k); q.push([nx, ny]); }
      }
    }
    let beside = false;
    for (let ax = p.x - 2; ax <= p.x + 4 && !beside; ax++) {
      for (let ay = p.y - 2; ay <= p.y + 5 && !beside; ay++) {
        if (seen.has(ax + "," + ay) && !RegionManager.blocked(new Location(ax, ay, z))) beside = true;
      }
    }
    assert.ok(beside, d.name + " landing can walk up to the patch");
  }
});

// ---------------------------------------------------------------- teleports

test("switch on: Rub from the inventory opens the category menu and teleports to patches in every category", () => {
  setSwitch(true);
  try {
    for (const [category, name, tile] of [
      ["Regular Tree Patches", "Lumbridge", [3191, 3233, 0]],
      ["Regular Tree Patches", "Auburn Valley", [1364, 3319, 0]],
      ["Fruit Tree Patches", "Catherby", [2859, 3432, 0]],
      ["Fruit Tree Patches", "Prifddinas", [2793, 6107, 0]],
      ["Hardwood & Special Trees", "Fossil Island hardwood (east)", [3706, 3835, 0]],
      ["Hardwood & Special Trees", "Great Conch calquat", [3126, 2403, 0]],
      ["Hardwood & Special Trees", "Hosidius spirit tree", [1691, 3540, 0]],
      ["Hardwood & Special Trees", "Farming Guild redwood", [1229, 3759, 0]],
      ["Hardwood & Special Trees", "Prifddinas crystal tree", [3290, 6117, 0]],
    ]) {
      const p = player();
      p.setHitpoints?.(10);
      p.getInventory().add(new Item(PENDANT, 1), false);
      teleports.length = 0;
      assert.equal(rubInventory(p), true, "Rub handled");
      assert.deepEqual(pending(p)?.options, ["Regular Tree Patches", "Fruit Tree Patches", "Hardwood & Special Trees", "Nowhere"]);
      goTo(p, category, name);
      assert.deepEqual(teleports, [tile], name + " teleport: " + p.messages.join(" | "));
      assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], tile.slice(0, 2));
      assert.equal(p.getInventory().getAmount(PENDANT), 1, "pendant not consumed");
    }
  } finally { setSwitch(undefined); }
});

test("switch on: Rub while worn opens the menu and teleports, and every destination can be reached through the pages", () => {
  setSwitch(true);
  try {
    const reached = [];
    for (const c of Val._test.CATEGORIES) {
      for (const d of c.destinations) {
        const p = player();
        p.setHitpoints?.(10);
        p.getEquipment().setItem(Equipment.AMULET_SLOT, new Item(PENDANT, 1));
        teleports.length = 0;
        assert.equal(rubWorn(p), true, "worn Rub handled");
        assert.equal(pending(p)?.title, "Farming pendant: teleport to a tree patch");
        goTo(p, c.label, d.name);
        assert.deepEqual(teleports, [d.tile], d.name);
        assert.equal(p.getEquipment().getItems()[Equipment.AMULET_SLOT]?.getId(), PENDANT, "still worn, no charges used");
        reached.push(d.name);
      }
    }
    assert.equal(reached.length, 31);
  } finally { setSwitch(undefined); }
});

test("switch on: Back returns to the categories, and a player without the pendant is not teleported", () => {
  setSwitch(true);
  try {
    const p = player();
    p.setHitpoints?.(10);
    p.getInventory().add(new Item(PENDANT, 1), false);
    rubInventory(p);
    choose(p, "Fruit Tree Patches");
    choose(p, "Back");
    assert.equal(pending(p)?.title, "Farming pendant: teleport to a tree patch");
    choose(p, "Nowhere");

    const q = player();
    q.setHitpoints?.(10);
    q.getInventory().add(new Item(PENDANT, 1), false);
    rubInventory(q);
    choose(q, "Regular Tree Patches");
    q.getInventory().delete(PENDANT, 1);
    teleports.length = 0;
    choose(q, "Varrock");
    assert.deepEqual(teleports, [], "dropped pendant: no teleport");
  } finally { setSwitch(undefined); }
});
