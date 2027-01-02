// Run after the TS build: node --test tests/val-empowered-vesta.test.cjs
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, afterEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { NPC } = require("../dist/game/entity/impl/npc/NPC");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { BonusManager } = require("../dist/game/model/equipment/BonusManager");
const { Skill } = require("../dist/game/model/Skill");
const { Location } = require("../dist/game/model/Location");
const { CombatType } = require("../dist/game/content/combat/CombatType");
const { CombatSpecial } = require("../dist/game/content/combat/CombatSpecial");
const { WeaponProfiles } = require("../dist/game/content/combat/WeaponProfile");
const { AccuracyFormulasDpsCalc: Accuracy } = require("../dist/game/content/combat/formula/AccuracyFormulasDpsCalc");
const { PrayerHandler } = require("../dist/game/content/PrayerHandler");
const Vesta = require("../plugins/items/ValEmpoweredVesta.plugin");

const ID = 50062;
const BASE = 22613;
const ARMOUR = [
  [Equipment.HEAD_SLOT, 26382],
  [Equipment.CAPE_SLOT, 21295],
  [Equipment.AMULET_SLOT, 29801],
  [Equipment.BODY_SLOT, 26384],
  [Equipment.LEG_SLOT, 26386],
  [Equipment.HANDS_SLOT, 22981],
  [Equipment.FEET_SLOT, 13239],
  [Equipment.RING_SLOT, 25485],
];

let core;
let overrides = {};
let realConfig;
let forceAccurate = false;
let realRandom;
let counter = 0;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await new NpcDefinitionLoader().load();
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PluginManager.emitServerStartup({});
  core = PluginManager.getCoreApi();
  realConfig = PluginManager.getPluginConfig.bind(PluginManager);
  PluginManager.getPluginConfig = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : realConfig(key, fallback);
  const realEmit = PluginManager.emitCombatHitRoll.bind(PluginManager);
  PluginManager.emitCombatHitRoll = (event) => {
    if (forceAccurate) {
      event.forceAccurate = true;
      event.forceMaxHit = true;
    }
    return realEmit(event);
  };
  realRandom = core.Misc.randomInclusive;
});

afterEach(() => {
  overrides = {};
  forceAccurate = false;
  if (core) core.Misc.randomInclusive = realRandom;
  Vesta.applyBonuses();
});

function withSwitch(value, fn) {
  overrides = { ...overrides, [Vesta.SWITCH]: value };
  Vesta.applyBonuses();
  try { return fn(); } finally { overrides = {}; Vesta.applyBonuses(); }
}

function makePlayer(weapon, { gear = true, prayer = PrayerHandler.ZEAL } = {}) {
  const p = new Player(null);
  p.setUsername("vesta" + (++counter));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.sendMessage = () => {};
  p.setLocation(new Location(3200, 3200, 0));
  for (const s of [Skill.ATTACK, Skill.STRENGTH, Skill.DEFENCE, Skill.HITPOINTS, Skill.PRAYER, Skill.RANGED, Skill.MAGIC]) {
    p.getSkillManager().setMaxLevels(s, 99, false);
    p.getSkillManager().setCurrentLevels(s, 99, false);
  }
  if (gear) {
    p.getSkillManager().setCurrentLevels(Skill.ATTACK, 118, false);
    p.getSkillManager().setCurrentLevels(Skill.STRENGTH, 118, false);
    for (const [slot, id] of ARMOUR) p.getEquipment().setItem(slot, new Item(id, 1));
  }
  if (prayer != null) p.getPrayerActive()[prayer] = true;
  p.setHitpoints(99);
  wield(p, weapon);
  return p;
}

function wield(p, weapon) {
  const item = new Item(weapon, 1);
  if ([22325, 25736, 25739].includes(weapon)) item.setMetaValue("scythe-of-vitur-charges", 20000);
  p.getEquipment().setItem(Equipment.WEAPON_SLOT, item);
  BonusManager.update(p);
}

function makeNpc(id = 9416, size = 3) {
  const npc = new NPC(id, new Location(3200, 3201, 0));
  npc.getHitpoints = () => 100000;
  npc.getSize = () => size;
  return npc;
}

function withVictim(p, target, fn) {
  return require("../dist/game/content/combat/EquipmentEffects").withHitVictim(p, target, fn);
}

function maxSwing(p, target) {
  const previous = forceAccurate;
  forceAccurate = true;
  core.Misc.randomInclusive = (min, max) => max;
  try {
    core.CombatFactory.clearHitRollCache(p);
    return core.CombatFactory.getMethod(p).hits(p, target).map((hit) => hit.getTotalDamage());
  } finally {
    forceAccurate = previous;
    core.Misc.randomInclusive = realRandom;
  }
}

function maxMelee(p, target) {
  core.CombatFactory.clearHitRollCache(p);
  return withVictim(p, target, () => core.DamageFormulas.calculateMaxMeleeHit(p));
}

test("switch defaults off under tests and on live; explicit values win", () => {
  assert.equal(Vesta.SWITCH, "Val:empoweredVesta");
  const cfg = Vesta.config[Vesta.SWITCH];
  assert.equal(cfg.type, "boolean");
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
  assert.equal(Vesta.isEnabled(), false);
  withSwitch(true, () => assert.equal(Vesta.isEnabled(), true));
  withSwitch(false, () => assert.equal(Vesta.isEnabled(), false));
  const context = process.env.NODE_TEST_CONTEXT;
  const argv = process.argv;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((a) => a !== "--test");
    assert.equal(Vesta.isEnabled(), true, "unset is on live");
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
});

test("custom item 50062 is Vesta's longsword (empowered) with 3x positive bonuses", () => {
  assert.equal(Vesta.EMPOWERED_VESTA_MULTIPLIER, 3);
  const def = ItemDefinition.forId(ID);
  assert.equal(def.getName(), "Vesta's longsword (empowered)");
  const base = ItemDefinition.forId(BASE);
  assert.equal(base.getName(), "Vesta's longsword");
  assert.deepEqual([...base.getBonuses()].slice(0, 14), [106, 121, -2, 0, 0, 1, 4, 3, 0, 0, 118, 0, 0, 0]);
  withSwitch(true, () => {
    assert.deepEqual([...def.getBonuses()].slice(0, 14), [318, 363, -2, 0, 0, 3, 12, 9, 0, 0, 354, 0, 0, 0]);
  });
  withSwitch(false, () => {
    assert.deepEqual([...def.getBonuses()].slice(0, 14), [...base.getBonuses()].slice(0, 14));
  });
  assert.deepEqual([...def.getRequirements()], [...base.getRequirements()]);
  assert.equal(def.getEquipmentType().slot, base.getEquipmentType().slot);
  assert.equal(String(def.getWeaponInterface()?.getInterfaceId?.() ?? def.getWeaponInterface()), String(base.getWeaponInterface()?.getInterfaceId?.() ?? base.getWeaponInterface()));
  // Value capped at the normal sword's values so shops and alching can't pay absurd coins.
  assert.equal(def.getValue(), base.getValue());
  assert.equal(def.getHighAlchValue(), base.getHighAlchValue());
  assert.equal(def.getLowAlchValue(), base.getLowAlchValue());
  assert.equal(def.isTradeable?.() ?? true, true);
});

test("equipped empowered sword gives 3x bonuses, keeps 5-tick speed, styles and Feint special", () => {
  withSwitch(true, () => {
    const normal = makePlayer(BASE, { gear: false, prayer: null });
    const emp = makePlayer(ID, { gear: false, prayer: null });
    const nb = normal.getBonusManager();
    const eb = emp.getBonusManager();
    assert.deepEqual(eb.getAttackBonus().slice(0, 3), [318, 363, -2]);
    assert.equal(eb.getOtherBonus()[BonusManager.STRENGTH], 354);
    assert.deepEqual(nb.getAttackBonus().slice(0, 3), [106, 121, -2]);
    assert.equal(nb.getOtherBonus()[BonusManager.STRENGTH], 118);
    assert.equal(WeaponProfiles.attackSpeed(emp, 4), 5);
    assert.equal(WeaponProfiles.attackSpeed(emp, 4), WeaponProfiles.attackSpeed(normal, 4));
    assert.equal(emp.getWeapon(), normal.getWeapon());
    const s1 = CombatSpecial.getForWeaponId(BASE);
    const s2 = CombatSpecial.getForWeaponId(ID);
    assert.ok(s1, "normal vesta has Feint");
    assert.ok(s2, "empowered vesta has a special");
    assert.equal(s2.id, s1.id);
    assert.equal(s2.getDrainAmount?.() ?? s2.drainAmount, s1.getDrainAmount?.() ?? s1.drainAmount);
  });
});

test("combat max hit is higher with the empowered sword in PvM and PvP", () => {
  const npc = makeNpc(9416, 3);
  const target = makePlayer(4151, { gear: false, prayer: null });
  for (const victim of [npc, target]) {
    const off = withSwitch(false, () => ({ n: maxMelee(makePlayer(BASE), victim), e: maxMelee(makePlayer(ID), victim) }));
    assert.equal(off.e, off.n, "switch off: empowered sword hits like the normal one");
    const n = withSwitch(true, () => maxMelee(makePlayer(BASE), victim));
    const e = withSwitch(true, () => maxMelee(makePlayer(ID), victim));
    assert.ok(e > n, `empowered ${e} > normal ${n}`);
  }
});

test("a player equips the empowered sword from the inventory only with 78 Attack", () => {
  const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
  const { Inventory } = require("../dist/game/model/container/impl/Inventory");
  withSwitch(true, () => {
    const p = makePlayer(4151, { gear: false, prayer: null });
    p.getInventory().setItem(0, new Item(ID, 1));
    p.getSkillManager().setMaxLevels(Skill.ATTACK, 77, false);
    EquipPacketListener.equip(p, ID, 0, Inventory.INTERFACE_ID);
    assert.equal(p.getEquipment().get(Equipment.WEAPON_SLOT).getId(), 4151);
    p.getSkillManager().setMaxLevels(Skill.ATTACK, 78, false);
    EquipPacketListener.equip(p, ID, 0, Inventory.INTERFACE_ID);
    assert.equal(p.getEquipment().get(Equipment.WEAPON_SLOT).getId(), ID);
    assert.equal(p.getBonusManager().getOtherBonus()[BonusManager.STRENGTH], 354);
  });
});

test("bots cannot equip, use, pick up or loot the empowered sword", () => {
  withSwitch(true, () => {
    const bot = makePlayer(4151, { gear: false, prayer: null });
    bot.isPlayerBot = () => true;
    assert.equal(PluginManager.emitCanEquip(bot, Equipment.WEAPON_SLOT, new Item(ID, 1)), false);
    assert.equal(PluginManager.emitCanUseItem(bot, ID, "bonus"), false);
    const pickup = { player: bot, groundItem: { getItem: () => new Item(ID, 1) }, groundItemId: ID, handled: false };
    assert.equal(PluginManager.emitGroundItemPickup(pickup), true);

    const victim = makePlayer(ID, { gear: false, prayer: null });
    const sword = new Item(ID, 1);
    const death = { player: victim, killer: bot, items: [sword], untradeables: [] };
    PluginManager.emitPlayerDeathDrops(death);
    assert.equal(death.items.includes(sword), false);
    assert.equal(death.untradeables.includes(sword), true);

    const killer = makePlayer(4151, { gear: false, prayer: null });
    const pvp = { player: victim, killer, items: [sword], untradeables: [] };
    PluginManager.emitPlayerDeathDrops(pvp);
    assert.equal(pvp.items.includes(sword), true, "another player can still loot it in PvP");
    assert.equal(sword.isPlayerTradeable(), true);
    assert.deepEqual(ItemDefinition.forId(ID).getDeathComponents(), []);
  });
});

test("the empowered sword is not listed as a shop, mystery box, grinder or monster reward", () => {
  const files = [
    "data/definitions/custom-shops.json", "data/definitions/shops.json",
    "data/definitions/shop-inventories.json", "data/definitions/npc-drops.json",
    "data/definitions/npc-drop-overrides.json", "data/definitions/npc-drop-subtables.json",
    "data/definitions/reward-caskets.json", "plugins/items/ValBossMysteryBox.plugin.js",
  ];
  for (const f of files) {
    const text = fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");
    assert.equal(/\b50062\b/.test(text), false, f);
  }
});

if (process.env.VESTA_PREVIEW_DATA) {
  test("record preview numbers", () => {
    const out = {};
    withSwitch(true, () => {
      overrides[Buff()] = true;
      const npc = makeNpc(9416, 3);
      const pvp = makePlayer(4151, { gear: false, prayer: null });
      const geared = makePlayer(4151);
      for (const [label, weapon] of [["normalVesta", BASE], ["empoweredVesta", ID], ["scythe", 22325]]) {
        const p = makePlayer(weapon);
        if (weapon === 22325) p.setFightType(require("../dist/game/content/combat/FightType").FightType.SCYTHE_CHOP);
        out[label] = {
          strength: p.getBonusManager().getOtherBonus()[BonusManager.STRENGTH],
          slash: p.getBonusManager().getAttackBonus()[1],
          stab: p.getBonusManager().getAttackBonus()[0],
          speed: WeaponProfiles.attackSpeed(p, 4),
          pvmMaxMelee: maxMelee(p, npc),
          pvmHits: maxSwing(p, npc),
          pvpMaxMelee: maxMelee(p, pvp),
          pvpHits: maxSwing(p, pvp),
          pvpGearedTargetHits: maxSwing(p, geared),
          pvmSize1Hits: maxSwing(p, makeNpc(9416, 1)),
        };
      }
      out.gear = makePlayer(ID).getEquipment().getItems().filter((i) => i && i.getId() > 0).map((i) => i.getDefinition().getName());
    });
    fs.writeFileSync(process.env.VESTA_PREVIEW_DATA, JSON.stringify(out, null, 2));
  });
}
function Buff() { return "Val:scytheBuff"; }
