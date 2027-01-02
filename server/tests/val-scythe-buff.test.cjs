// Run after the TS build: node --test tests/val-scythe-buff.test.cjs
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
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { BonusManager } = require("../dist/game/model/equipment/BonusManager");
const { Skill } = require("../dist/game/model/Skill");
const { Location } = require("../dist/game/model/Location");
const { FightType } = require("../dist/game/content/combat/FightType");
const { CombatType } = require("../dist/game/content/combat/CombatType");
const { AccuracyFormulasDpsCalc: Accuracy } = require("../dist/game/content/combat/formula/AccuracyFormulasDpsCalc");
const { PrayerHandler } = require("../dist/game/content/PrayerHandler");
const Buff = require("../plugins/items/ValScytheBuff.plugin");

const CHARGED = [22325, 25736, 25739];
const UNCHARGED = [22486, 25738, 25741];
const ARMOUR = [
  [Equipment.HEAD_SLOT, 26382],     // Torva full helm
  [Equipment.CAPE_SLOT, 21295],     // Infernal cape
  [Equipment.AMULET_SLOT, 29801],   // Amulet of rancour
  [Equipment.BODY_SLOT, 26384],     // Torva platebody
  [Equipment.LEG_SLOT, 26386],      // Torva platelegs
  [Equipment.HANDS_SLOT, 22981],    // Ferocious gloves
  [Equipment.FEET_SLOT, 13239],     // Primordial boots
  [Equipment.RING_SLOT, 25485],     // Ultor ring
];

let core;
let overrides = {};
let realConfig;
let forceAccurate = false;
let realRandom;
let realRoll;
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
  realRoll = Accuracy.rollAccuracy;
});

afterEach(() => {
  overrides = {};
  forceAccurate = false;
  if (core) core.Misc.randomInclusive = realRandom;
  if (realRoll) Accuracy.rollAccuracy = realRoll;
});

function withBuff(value, fn) {
  overrides = { [Buff.SWITCH]: value };
  try { return fn(); } finally { overrides = {}; }
}

function makePlayer(weapon, { gear = true, prayer = PrayerHandler.PIETY } = {}) {
  const p = new Player(null);
  p.setUsername("scythe" + (++counter));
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
    // Super combat: 5 + 15% = +19.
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
  if (CHARGED.includes(weapon)) item.setMetaValue("scythe-of-vitur-charges", 20000);
  p.getEquipment().setItem(Equipment.WEAPON_SLOT, item);
  BonusManager.update(p);
  p.setFightType(FightType.SCYTHE_CHOP);
}

function makeNpc(id = 9416, size) {
  const npc = new NPC(id, new Location(3200, 3201, 0));
  npc.getHitpoints = () => 100000;
  if (size !== undefined) npc.getSize = () => size;
  return npc;
}

function stats(p, target) {
  core.CombatFactory.clearHitRollCache(p);
  if (target) core.CombatFactory.clearHitRollCache(target);
  const rolls = Accuracy.specialRolls(p, target, CombatType.MELEE, undefined, undefined, true);
  const melee = core.DamageFormulas;
  return {
    damage: withVictim(p, target, () => melee.calculateMaxMeleeHit(p)),
    accuracy: rolls.attack,
    defence: rolls.defence,
  };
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
    const method = core.CombatFactory.getMethod(p);
    return method.hits(p, target).map((hit) => hit.getTotalDamage());
  } finally {
    forceAccurate = previous;
    core.Misc.randomInclusive = realRandom;
  }
}

const boost = (n) => Math.floor((n * 120) / 100);
const split = (n, size) => Array.from({ length: Math.min(3, size) }, (_, i) => Math.floor(n / 2 ** i));

test("scythe switch defaults off under tests and on live; explicit values win", () => {
  assert.equal(Buff.SWITCH, "Val:scytheBuff");
  const cfg = Buff.config[Buff.SWITCH];
  assert.equal(cfg.type, "boolean");
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
  assert.equal(Buff.isEnabled(), false);
  withBuff(true, () => assert.equal(Buff.isEnabled(), true));
  withBuff(false, () => assert.equal(Buff.isEnabled(), false));
  const context = process.env.NODE_TEST_CONTEXT;
  const argv = process.argv;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((a) => a !== "--test");
    assert.equal(Buff.isEnabled(), true, "unset is on live");
    withBuff(false, () => assert.equal(Buff.isEnabled(), false));
    withBuff(true, () => assert.equal(Buff.isEnabled(), true));
    process.argv = [...process.argv, "--test"];
    assert.equal(Buff.isEnabled(), false);
    withBuff(true, () => assert.equal(Buff.isEnabled(), true));
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
});

test("every charged scythe gets +20% damage on all hits and +20% accuracy, once", () => {
  for (const id of CHARGED) {
    const p = makePlayer(id);
    for (const size of [1, 2, 3, 5]) {
      const npc = makeNpc(9416, size);
      const off = withBuff(false, () => ({ ...stats(p, npc), hits: maxSwing(p, npc) }));
      const unset = { ...stats(p, npc), hits: maxSwing(p, npc) };
      const on = withBuff(true, () => ({ ...stats(p, npc), hits: maxSwing(p, npc) }));
      assert.deepEqual(unset, off, "disabled during tests by default");
      assert.equal(on.damage, boost(off.damage), `scythe ${id} damage`);
      assert.equal(on.accuracy, boost(off.accuracy), `scythe ${id} accuracy`);
      assert.deepEqual(off.hits, split(off.damage, size));
      assert.deepEqual(on.hits, split(on.damage, size));
      assert.ok(on.damage > off.damage);
    }
  }
});

test("the scythe buff applies in PvP too, like the toxic blowpipe buff", () => {
  const target = makePlayer(4151, { gear: false, prayer: null });
  for (const id of CHARGED) {
    const p = makePlayer(id);
    const off = withBuff(false, () => ({ ...stats(p, target), hits: maxSwing(p, target) }));
    const on = withBuff(true, () => ({ ...stats(p, target), hits: maxSwing(p, target) }));
    assert.equal(on.damage, boost(off.damage));
    assert.equal(on.accuracy, boost(off.accuracy));
    assert.deepEqual(on.hits, [on.damage]);
  }
});

test("uncharged scythes and other weapons are unchanged", () => {
  const npc = makeNpc(9416, 5);
  for (const id of [...UNCHARGED, 4151, 25484, 29796, 28543, 12926]) {
    const p = makePlayer(id);
    const read = () => ({
      ...stats(p, npc),
      ranged: core.DamageFormulas.calculateMaxRangedHit(p),
    });
    assert.deepEqual(withBuff(true, read), withBuff(false, read), `weapon ${id}`);
  }
  // Switching away from a charged scythe removes the buff immediately.
  const p = makePlayer(22325);
  wield(p, 4151);
  assert.deepEqual(withBuff(true, () => stats(p, npc)), withBuff(false, () => stats(p, npc)));
  assert.equal(Buff._test.boost(p, 0), 0);
  assert.equal(Buff._test.boost(npc, 100), 100);
});

test("each scythe hit rolls its own buffed accuracy", () => {
  const p = makePlayer(22325);
  const npc = makeNpc(9416, 3);
  const off = withBuff(false, () => stats(p, npc));
  const on = withBuff(true, () => stats(p, npc));
  assert.equal(on.accuracy, boost(off.accuracy));
  const realAccuracyRoll = Accuracy.rollAccuracy;
  const events = [];
  // Spy on the accuracy formula without sharing one result between hits.
  Accuracy.rollAccuracy = function (...args) {
    const rolls = Accuracy.specialRolls(args[0], args[1], args[2]);
    events.push(rolls.attack);
    // First hit misses; the second and third still get their own successful rolls.
    return events.length > 1;
  };
  try {
    const hits = withBuff(true, () => core.CombatFactory.getMethod(p).hits(p, npc));
    assert.equal(events.length, 3);
    assert.deepEqual(events, [on.accuracy, on.accuracy, on.accuracy]);
    assert.deepEqual(hits.map((h) => h.isAccurate()), [false, true, true]);
    assert.equal(hits[0].getTotalDamage(), 0);
    for (const i of [1, 2]) assert.ok(hits[i].getTotalDamage() <= Math.floor(on.damage / 2 ** i));
  } finally {
    Accuracy.rollAccuracy = realAccuracyRoll;
  }
});

test("charged scythe variants keep their OSRS stats and 5-tick speed", () => {
  const { WeaponProfiles } = require("../dist/game/content/combat/WeaponProfile");
  for (const id of CHARGED) {
    const p = makePlayer(id, { gear: false, prayer: null });
    assert.deepEqual(p.getBonusManager().getAttackBonus().slice(0, 3), [70, 125, 30]);
    assert.equal(p.getBonusManager().getOtherBonus()[BonusManager.STRENGTH], 75);
    assert.equal(WeaponProfiles.attackSpeed(p, 4), 5);
    assert.equal(core.CombatFactory.getMethod(p).constructor.name, "ScytheCombatMethod");
  }
});

test("scythe multi-hits and the buff work against Nightmare, Phosani, Boss Rush and raid bosses", (t) => {
  const p = makePlayer(22325);
  const ids = [
    9416, 9417, 9418, 9419, 9425, 9426, 9427, 9428, 9460,
    ...Array.from({ length: 10 }, (_, i) => 50030 + i),
    ...Array.from({ length: 10 }, (_, i) => 50061 + i),
    7540, 7550, 7552, 7562, 7566,       // Chambers of Xeric
    8338, 8359, 8361, 8372, 8374, 8387, // Theatre of Blood
    10680, 11719, 11730, 11747, 11756,  // Tombs of Amascut
  ];
  const rows = [];
  withBuff(true, () => {
    for (const id of ids) {
      const npc = makeNpc(id);
      const size = npc.getSize();
      const s = stats(p, npc);
      const hits = maxSwing(p, npc);
      rows.push(`${id} ${npc.getCurrentDefinition().getName()}: size ${size}, hits ${hits.join("/")}`);
      assert.equal(hits.length, Math.max(1, Math.min(3, size)), `npc ${id} size ${size}`);
    }
  });
  t.diagnostic(rows.join("\n"));
});

if (process.env.SCYTHE_PREVIEW_DATA) {
  test("record preview numbers from the combat formulas", () => {
    const out = [];
    for (const [name, prayer] of [["Piety", PrayerHandler.PIETY], ["Zeal", PrayerHandler.ZEAL]]) {
      const p = makePlayer(22325, { prayer });
      const npc = makeNpc(9416);
      const off = withBuff(false, () => ({ ...stats(p, npc), hits: maxSwing(p, npc) }));
      const on = withBuff(true, () => ({ ...stats(p, npc), hits: maxSwing(p, npc) }));
      out.push({
        name, off, on,
        strength: p.getBonusManager().getOtherBonus()[BonusManager.STRENGTH],
        slash: p.getBonusManager().getAttackBonus()[BonusManager.ATTACK_SLASH],
        gear: p.getEquipment().getItems().filter((i) => i && i.getId() > 0).map((i) => i.getDefinition().getName()),
        chanceOff: Accuracy.hitChance(off.accuracy, off.defence),
        chanceOn: Accuracy.hitChance(on.accuracy, on.defence),
      });
    }
    fs.writeFileSync(process.env.SCYTHE_PREVIEW_DATA, JSON.stringify(out, null, 2));
  });
}
