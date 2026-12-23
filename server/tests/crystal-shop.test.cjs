// Run after a server build: node --test tests/crystal-shop.test.cjs
// The Elven Crystal Merchant (custom NPC 50003, Eluned's model) at (3094, 3506) in the Edgeville home
// sells shop 46: Bow of Faerdhinen 120,000,000, crystal halberd 60,000,000, crystal helm 10,000,000,
// crystal body 40,000,000 and crystal legs 30,000,000 (Val's prices; change them in custom-shops.json).
//
// The crystal armour, the Bow of Faerdhinen and the crystal halberd are permanent in this world:
// they never lose charges, never go inactive and never need crystal shards (PermanentCrystalGear.js).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
// Val: this file asserts Val's never-degrade behaviour, which now sits behind the switch "Val:neverDegradeGear"
// (off under node --test when unset), so the switch is set on here. The off state is covered by val-never-degrade-gear.
{
  const PMx = require("../dist/plugins/PluginManager").PluginManager;
  const realGetPluginConfig = PMx.getPluginConfig;
  PMx.getPluginConfig = function (key, fallback) {
    if (key === "Val:neverDegradeGear") return true;
    return realGetPluginConfig.call(this, key, fallback);
  };
}

const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { ItemIdentifiers } = require("../dist/util/ItemIdentifiers");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");

const CrystalArmour = require("../plugins/items/CrystalArmour.plugin");
const CrystalHalberd = require("../plugins/items/CrystalHalberd.plugin");
const BowOfFaerdhinen = require("../plugins/items/BowOfFaerdhinen.plugin");
const PermanentCrystalGear = require("../plugins/items/PermanentCrystalGear");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const COINS = 995;
const SHOP = 46;
const NPC = 50003;
const TILE = [3094, 3506];
const UNLIMITED = 2000000000;

/** Val's prices. */
const PRICES = {
  "Bow of Faerdhinen": [25865, 120000000],
  "Crystal halberd": [23987, 60000000],
  "Crystal helm": [23971, 10000000],
  "Crystal body": [23975, 40000000],
  "Crystal legs": [23979, 30000000],
  "Blade of Saeldor (c)": [24551, 100000000],
};
const TOTAL = 360000000;

const bowAmmoHandlers = [];
const halberdHitHandlers = [];

function recordingApi(plugin, capture) {
  const core = PluginManager.getCoreApi();
  return new Proxy({}, {
    get(_target, property) {
      if (property === "core") return core;
      if (property in capture) return capture[property];
      return () => {};
    },
  });
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
  RegionManager.init?.();
  // Register the crystal plugins on the real core, capturing the handlers that spend charges.
  CrystalArmour.register(recordingApi(CrystalArmour, {}));
  CrystalHalberd.register(recordingApi(CrystalHalberd, { onCombatHitResolved: (handler) => halberdHitHandlers.push(handler) }));
  BowOfFaerdhinen.register(recordingApi(BowOfFaerdhinen, { registerRangedAmmoHandler: (handler) => bowAmmoHandlers.push(handler) }));
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`crystal${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

function buy(p, id) {
  const slot = ShopDefinition.forId(SHOP).getOriginalStock().findIndex((stock) => stock.id === id) + 1;
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot, itemId: id,
  });
}

test("shop 46 sells the Bow of Faerdhinen, crystal halberd, helm, body and legs at Val's prices, unlimited", () => {
  const shop = read("custom-shops.json").find((entry) => entry.id === SHOP);
  assert.ok(shop, "shop 46");
  assert.equal(shop.name, "Elven Crystal Merchant");
  assert.equal(shop.currency, "COINS");
  assert.deepEqual(shop.npcInteractions, [{ npcIds: [NPC], optionSlot: 3 }]);
  assert.equal(shop.originalStock.length, Object.keys(PRICES).length, "exactly the six crystal items");
  let total = 0;
  for (const [name, [id, price]] of Object.entries(PRICES)) {
    const row = shop.originalStock.find((entry) => entry.id === id);
    assert.ok(row, `${name} (${id})`);
    assert.equal(ItemDefinition.forId(id).getName(), name, `item ${id}`);
    assert.equal(row.price, price, `price of ${name}`);
    assert.equal(row.amount, UNLIMITED, `unlimited stock of ${name}`);
    assert.equal(row.restockTicks, 100, `restock of ${name}`);
    assert.equal(ShopDefinition.forId(SHOP).getOriginalStock().find((entry) => entry.id === id)?.price, price, `loaded price of ${name}`);
    total += row.price;
  }
  assert.equal(total, TOTAL, "the six items together");
  // No other shop uses id 46.
  assert.equal(read("custom-shops.json").filter((entry) => entry.id === SHOP).length, 1);
});

test("the Elven Crystal Merchant is an elf with Trade, spawned on a free tile in the Edgeville shop row", () => {
  const row = read("custom-definitions.json").rows.find((entry) => entry.kind === "npc" && entry.id === NPC);
  assert.ok(row, "custom NPC 50003");
  assert.equal(row.baseId, 8766, "Eluned's elf model");
  assert.equal(row.fields.name, "Elven Crystal Merchant");
  const definition = NpcDefinition.forId(NPC);
  assert.equal(definition.getName(), "Elven Crystal Merchant");
  assert.equal(definition.getActions()[2], "Trade", "Trade is option 3");
  const spawns = read("npc-spawns-custom.json");
  const spawn = spawns.find((entry) => entry.id === NPC);
  assert.deepEqual([spawn.x, spawn.y, spawn.level], [...TILE, 0]);
  assert.equal(spawn.wanderRadius, 0, "stays on its tile");
  assert.equal(spawns.filter((entry) => entry.x === spawn.x && entry.y === spawn.y).length, 1, "alone on its tile");
  for (const other of read("npc-spawns.json")) {
    assert.ok((other.level ?? 0) !== 0 || other.x !== spawn.x || other.y !== spawn.y, `not on ${other.name}`);
  }
  assert.equal(RegionManager.blocked(new Location(spawn.x, spawn.y, 0)), false, "walkable tile, no object on it");
  const world = read("world.json");
  assert.ok(world.spawn.x !== spawn.x || world.spawn.y !== spawn.y, "not on the home spawn");
  for (const file of ["shops.json", "custom-shops.json"]) {
    for (const shop of read(file)) {
      if (shop.id === SHOP) continue;
      for (const trader of shop.npcInteractions ?? []) assert.ok(!trader.npcIds.includes(NPC), file + " shop " + shop.id);
    }
  }
});

test("a player buys each crystal item for its price, and cannot buy without the coins", () => {
  for (const [name, [id, price]] of Object.entries(PRICES)) {
    const p = player(price + 7);
    assert.equal(ShopManager.open(p, SHOP, true), true, "shop 46 opens");
    buy(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, `bought ${name}: ` + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(COINS), 7, `paid ${price} for ${name}`);

    const poor = player(price - 1);
    ShopManager.open(poor, SHOP, true);
    buy(poor, id);
    assert.equal(poor.getInventory().getAmount(id), 0, `${name} refused`);
    assert.equal(poor.getInventory().getAmount(COINS), price - 1, "no coins taken");
  }
  const runtime = ShopDefinition.forId(SHOP).getOriginalStock();
  for (const [, [id]] of Object.entries(PRICES)) assert.equal(runtime.find((row) => row.id === id).amount, UNLIMITED);
});

function worn(slot, id, meta) {
  const p = player();
  const it = new Item(id, 1);
  if (meta) for (const [key, value] of Object.entries(meta)) it.setMetaValue(key, value);
  p.getEquipment().set(slot, it);
  return { p, it: p.getEquipment().getItems()[slot] };
}

test("permanent crystal armour never loses charges when hit, even on its last charge", () => {
  for (const [slot, id, inactive] of [
    [Equipment.HEAD_SLOT, 23971, 23973], [Equipment.BODY_SLOT, 23975, 23977], [Equipment.LEG_SLOT, 23979, 23981],
    [Equipment.BODY_SLOT, 27697, 27699],
  ]) {
    const { p, it } = worn(slot, id, { "crystal-armour": { charges: 1 } });
    for (let hit = 0; hit < 5; hit++) CrystalArmour._test.onIncomingDamage(p, { getDamage: () => 5 }, () => 1);
    assert.equal(p.getEquipment().getItems()[slot].getId(), id, `${id} stays active (not ${inactive})`);
    assert.equal(CrystalArmour._test.charges(p.getEquipment().getItems()[slot]), 1, `${id} keeps its charges`);
    assert.ok(!p.messages.some((m) => /run out of charges/.test(m)), p.messages.join(" | "));
  }
});

test("permanent crystal armour gives its full bonus even in an inactive form, and never reverts to seeds", () => {
  const active = player();
  active.getEquipment().set(Equipment.HEAD_SLOT, new Item(23971, 1));
  active.getEquipment().set(Equipment.BODY_SLOT, new Item(23975, 1));
  active.getEquipment().set(Equipment.LEG_SLOT, new Item(23979, 1));
  active.getEquipment().set(Equipment.WEAPON_SLOT, new Item(25865, 1));
  const inactive = player();
  inactive.getEquipment().set(Equipment.HEAD_SLOT, new Item(23973, 1));
  inactive.getEquipment().set(Equipment.BODY_SLOT, new Item(23977, 1));
  inactive.getEquipment().set(Equipment.LEG_SLOT, new Item(23981, 1));
  inactive.getEquipment().set(Equipment.WEAPON_SLOT, new Item(25865, 1));
  const a = CrystalArmour._test.bonus(active);
  const b = CrystalArmour._test.bonus(inactive);
  assert.ok(Math.abs(a.accuracy - 0.30) < 1e-9, "active set 30%");
  assert.deepEqual(b, a, "an inactive permanent set gives the same bonus");

  const p = player();
  const helm = new Item(23971, 1);
  p.getInventory().add(helm, false);
  const slot = p.getInventory().getItems().findIndex((entry) => entry?.getId() === 23971);
  CrystalArmour._test.dismantle({ player: p, item: p.getInventory().getItems()[slot], slot });
  assert.equal(p.getInventory().getAmount(23971), 1, "the helm stays");
  assert.equal(p.getInventory().getAmount(ItemIdentifiers.CRYSTAL_ARMOUR_SEED), 0, "no seeds");
});

test("the permanent crystal halberd never loses charges on a hit", () => {
  assert.equal(halberdHitHandlers.length, 1, "halberd hit handler");
  for (const id of [23987, 24125]) {
    const { p } = worn(Equipment.WEAPON_SLOT, id, { "crystal-halberd": { charges: 1 } });
    for (let hit = 0; hit < 3; hit++) {
      halberdHitHandlers[0]({ attacker: p, target: {}, hit: { isAccurate: () => true, getTotalDamage: () => 5 } });
    }
    const weapon = p.getEquipment().getItems()[Equipment.WEAPON_SLOT];
    assert.equal(weapon.getId(), id, `${id} stays active`);
    assert.equal(CrystalHalberd.charges(weapon), 1, `${id} keeps its charge`);
  }
});

test("the permanent Bow of Faerdhinen fires with no charges left and never goes inactive", () => {
  assert.equal(bowAmmoHandlers.length, 1, "bow ammo handler");
  for (const id of [25865, 25886]) {
    const { p } = worn(Equipment.WEAPON_SLOT, id, { "bow-of-faerdhinen:charges": { charges: 0, used: 10000 } });
    // Combat sets the ranged weapon profile when a shot starts; do the same here.
    p.getCombat().setRangedWeapon(PluginManager.getCoreApi().RangedWeapon.BOW_OF_FAERDHINEN[0]);
    for (let shot = 0; shot < 3; shot++) {
      assert.equal(bowAmmoHandlers[0].decrementAmmo(p, null, 1), true, "the bow handles its own ammo");
    }
    const weapon = p.getEquipment().getItems()[Equipment.WEAPON_SLOT];
    assert.equal(weapon.getId(), id, `${id} stays charged`);
    assert.equal(weapon.getMetaValue("bow-of-faerdhinen:charges").charges, 0, "no charge spent, none needed");
  }
});

test("only the crystal armour, Bow of Faerdhinen and crystal halberd are permanent", () => {
  PermanentCrystalGear.build({ ItemIdentifiers });
  for (const id of [23971, 23975, 23979, 23973, 25865, 25862, 23987, 23989]) assert.ok(PermanentCrystalGear.isPermanent(id), `permanent ${id}`);
  // Crystal bow (new, full, inactive), crystal shield, crystal tools, Blade of Saeldor, Gauntlet armour.
  for (const id of [4212, 4224, 4214, 23983, 23985, 23680, 23673, 23762, 23953, 23959, 23886, 23889]) {
    assert.ok(!PermanentCrystalGear.isPermanent(id), `not permanent ${id} (${ItemDefinition.forId(id).getName()})`);
  }
});

test("Blade of Saeldor (c) in shop 46 never degrades, has no quest lock, and cannot be sold back", () => {
  const BLADE_C = 24551;
  const p = player(0);
  p.getInventory().add(new Item(BLADE_C, 1), false);
  assert.equal(PluginManager.emitCanEquip(p, new Item(BLADE_C, 1)), null, "no quest lock to equip Blade of Saeldor (c)");

  // Shop 46 refuses to buy back Blade of Saeldor (c)
  assert.equal(ShopManager.open(p, SHOP, true), true, "shop 46 opens");
  const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === BLADE_C);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: BLADE_C,
  });
  assert.equal(p.getInventory().getAmount(BLADE_C), 1, "Blade of Saeldor (c) stays in inventory");
  assert.equal(p.getInventory().getAmount(COINS), 0, "no coins paid out for Blade of Saeldor (c)");

  // Corrupted Blade of Saeldor never degrades or uses charges on melee swings
  const BladePlugin = require("../plugins/items/BladeOfSaeldor.plugin");
  const meleeHandlers = [];
  BladePlugin.register(recordingApi(BladePlugin, {
    onCustomEvent: (name, handler) => { if (name === "combat:attack-started") meleeHandlers.push(handler); },
  }));
  const { p: fighter } = worn(Equipment.WEAPON_SLOT, BLADE_C);
  for (let i = 0; i < 5; i++) {
    for (const h of meleeHandlers) {
      h({ attacker: fighter, method: { type: () => PluginManager.getCoreApi().CombatType.MELEE } });
    }
  }
  const weapon = fighter.getEquipment().getItems()[Equipment.WEAPON_SLOT];
  assert.equal(weapon.getId(), BLADE_C, "Blade of Saeldor (c) stays corrupted/active");
  assert.equal(weapon.getMetaValue("blade-of-saeldor:charges"), undefined, "no charges tracked or spent");
});
