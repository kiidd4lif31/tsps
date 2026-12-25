// Run after `yarn build`: node --test tests/val-never-degrade-gear.test.cjs
// Val: never-degrade Barrows, Perilous Moons and crystal gear (ValNeverDegradeGear.plugin.js, switch
// "Val:neverDegradeGear": unset in world.json, on live outside node --test, off under node --test, explicit boolean wins).
// Real engine: every plugin loaded, real Players, real combat ticks, the real CombatFactory.decrementAmmo.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { CombatFactory } = require("../dist/game/content/combat/CombatFactory");
const { RangedWeapon } = require("../dist/game/content/combat/ranged/RangedData");

const SWITCH = "Val:neverDegradeGear";
const Val = require("../plugins/world/ValNeverDegradeGear.plugin");
const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };

let core, I, E;
before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); I = core.ItemIdentifiers; E = core.Equipment;
  PM.emitServerStartup({});
});
after(() => { setSwitch(undefined); PM.emitServerShutdown({}); });

let next = 9710;
function wp(t) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch)); p.setIndex(next++); p.setUsername("ndg" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3100, 3600, 0)); t.after(() => p.setRegistered(false)); return p;
}
function combatant(t, x) {
  const p = wp(t);
  p.setLocation(new core.Location(x, 3600, 0));
  p.setRights(core.PlayerRights.NONE);
  for (const skill of [core.Skill.HITPOINTS, core.Skill.ATTACK, core.Skill.STRENGTH, core.Skill.DEFENCE, core.Skill.MAGIC, core.Skill.RANGED]) {
    p.getSkillManager().setMaxLevel(skill, 99);
    p.getSkillManager().setCurrentLevel(skill, 99);
  }
  p.setHitpoints(99);
  p.setAutoRetaliate(true);
  p.setNeedsPlacement(false);
  PM.emitPlayerLogin({ player: p, username: p.getUsername() });
  p.getPacketSender().sendInterfaceRemoval();
  require("../dist/game/model/areas/AreaManager").AreaManager.process(p);
  t.after(() => { PM.emitPlayerLogout({ player: p }); p.setRegistered(false); core.TaskManager.cancelTasks(p); });
  return p;
}
function swing(b, a) {
  b.getCombat().attack(a);
  assert.equal(b.getCombat().performNewAttack(true), true, "real melee swing accepted");
}
function combatTicks(players, count) {
  const [a, b] = players;
  for (let i = 0; i < count; i++) {
    if (i % 4 === 0) { b.getCombat().attack(a); b.getCombat().performNewAttack(true); a.getCombat().attack(b); a.getCombat().performNewAttack(true); }
    core.World.processCycle++;
    core.TaskManager.process();
    for (const p of players) { p.setHitpoints(99); p.getCombat().getHitQueue().process(core.World.getProcessCycle()); }
  }
}
/** A real melee fight of `ticks` ticks between a (the geared player) and b. */
function fight(t, gear, ticks = 1000) {
  const a = combatant(t, 3100), b = combatant(t, 3101);
  gear(a);
  core.World.processCycle = 2000 + next * 7;
  swing(b, a);
  combatTicks([a, b], ticks);
  return a;
}
const worn = (p, slot) => p.getEquipment().get(slot);

// ---------- switch ----------

test("switch Val:neverDegradeGear: declared, unset in world.json, off under node --test, on live, explicit boolean wins", () => {
  assert.equal(Val.config[SWITCH].type, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false);
  setSwitch(undefined);
  assert.equal(Val.isEnabled(), false, "off under node --test when unset");
  setSwitch(true);
  assert.equal(Val.isEnabled(), true);
  setSwitch(false);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(Val.isEnabled(), false, "explicit false wins live");
    setSwitch(undefined);
    assert.equal(Val.isEnabled(), true, "on live when unset");
    setSwitch(true);
    assert.equal(Val.isEnabled(), true);
  } finally { process.env.NODE_TEST_CONTEXT = saved; }
  setSwitch(undefined);
});

// ---------- Barrows ----------

const BARROWS = {
  ahrims: [[() => E.HEAD_SLOT, 4708], [() => E.WEAPON_SLOT, 4710], [() => E.BODY_SLOT, 4712], [() => E.LEG_SLOT, 4714]],
  dharoks: [[() => E.HEAD_SLOT, 4716], [() => E.WEAPON_SLOT, 4718], [() => E.BODY_SLOT, 4720], [() => E.LEG_SLOT, 4722]],
  guthans: [[() => E.HEAD_SLOT, 4724], [() => E.WEAPON_SLOT, 4726], [() => E.BODY_SLOT, 4728], [() => E.LEG_SLOT, 4730]],
  karils: [[() => E.HEAD_SLOT, 4732], [() => E.WEAPON_SLOT, 4734], [() => E.BODY_SLOT, 4736], [() => E.LEG_SLOT, 4738]],
  torags: [[() => E.HEAD_SLOT, 4745], [() => E.WEAPON_SLOT, 4747], [() => E.BODY_SLOT, 4749], [() => E.LEG_SLOT, 4751]],
  veracs: [[() => E.HEAD_SLOT, 4753], [() => E.WEAPON_SLOT, 4755], [() => E.BODY_SLOT, 4757], [() => E.LEG_SLOT, 4759]],
};
const Barrows = () => require("../plugins/items/BarrowsEquipment.plugin");
const durability = (item) => Barrows()._test.durability(item);

for (const on of [true, false]) {
  for (const [brother, pieces] of Object.entries(BARROWS)) {
    test(`Barrows ${brother}'s armour and weapon ${on ? "stay pristine and full through a long real fight (switch on)" : "wear in a long real fight (switch off)"}`, (t) => {
      setSwitch(on);
      const a = fight(t, (p) => { for (const [slot, id] of [pieces[0], pieces[1]]) p.getEquipment().setItem(slot(), new core.Item(id, 1)); });
      for (const [slot, id] of [pieces[0], pieces[1]]) {
        const item = worn(a, slot());
        if (on) {
          assert.equal(item.getId(), id, `${id} still pristine`);
          assert.equal(item.getMetaValue?.("barrows") ?? null, null, `${id} has no durability spent`);
        } else {
          assert.ok(durability(item) < 1000, `${id} lost durability (${durability(item)})`);
        }
      }
      setSwitch(undefined);
    });
  }
}

test("Barrows: a piece already at 75/50/25 stays exactly as it is in combat when on, and keeps wearing when off", (t) => {
  const B = Barrows();
  for (const [on, start] of [[true, 700], [true, 400], [true, 100], [false, 700]]) {
    setSwitch(on);
    const helm = new core.Item(4716, 1); B._test.setDurability(helm, start);
    const beforeId = helm.getId();
    const a = fight(t, (p) => p.getEquipment().setItem(E.HEAD_SLOT, helm), 600);
    const after = worn(a, E.HEAD_SLOT);
    if (on) { assert.equal(durability(after), start); assert.equal(after.getId(), beforeId); }
    else assert.ok(durability(after) < start, `wore from ${start} to ${durability(after)}`);
  }
  setSwitch(undefined);
});

test("Barrows: dropping and a PvP death break a piece only when the switch is off", () => {
  const B = Barrows();
  for (const on of [true, false]) {
    setSwitch(on);
    const item = new core.Item(4716, 1);
    B._test.breakOnDrop({ item });
    assert.equal(durability(item), on ? 1000 : 0, `drop, switch ${on ? "on" : "off"}`);
  }
  setSwitch(undefined);
});

// ---------- Perilous Moons ----------

const MOONS = { blood: [29028, 29022, 29025], blue: [29019, 29013, 29016], eclipse: [29010, 29004, 29007] };
const MOON_WEAPONS = [28988, 28997, 29000]; // Blue Moon spear, Dual macuahuitl, Eclipse atlatl

for (const on of [true, false]) {
  test(`Perilous Moons armour and weapons keep their ids and metadata through a long real fight (switch ${on ? "on" : "off"}: this build has no Moons degradation)`, (t) => {
    setSwitch(on);
    for (const [set, ids] of Object.entries(MOONS)) {
      const a = fight(t, (p) => {
        p.getEquipment().setItem(E.HEAD_SLOT, new core.Item(ids[0], 1));
        p.getEquipment().setItem(E.BODY_SLOT, new core.Item(ids[1], 1));
        p.getEquipment().setItem(E.LEG_SLOT, new core.Item(ids[2], 1));
        p.getEquipment().setItem(E.WEAPON_SLOT, new core.Item(set === "blood" ? 28997 : set === "blue" ? 28988 : 29000, 1));
      }, 600);
      for (const [slot, id] of [[E.HEAD_SLOT, ids[0]], [E.BODY_SLOT, ids[1]], [E.LEG_SLOT, ids[2]]]) {
        assert.equal(worn(a, slot).getId(), id, `${set} moon ${id} unchanged`);
        assert.equal(worn(a, slot).getMeta?.() ?? null, null, `${set} moon ${id} gained no metadata`);
      }
      const weapon = worn(a, E.WEAPON_SLOT);
      assert.ok(MOON_WEAPONS.includes(weapon.getId()), `${set} moon weapon unchanged (${weapon.getId()})`);
    }
    setSwitch(undefined);
  });
}

// ---------- crystal armour ----------

const CrystalArmour = require("../plugins/items/CrystalArmour.plugin");
for (const on of [true, false]) {
  test(`crystal armour ${on ? "loses no charges when hit (switch on)" : "loses a charge per hit and goes inactive on its last (switch off)"}`, (t) => {
    setSwitch(on);
    for (const [slot, id, inactive] of [[E.HEAD_SLOT, 23971, 23973], [E.BODY_SLOT, 23975, 23977], [E.LEG_SLOT, 23979, 23981], [E.BODY_SLOT, 27697, 27699]]) {
      const p = wp(t);
      const piece = new core.Item(id, 1);
      piece.setMetaValue("crystal-armour", { charges: 3 });
      p.getEquipment().setItem(slot, piece);
      for (let hit = 0; hit < 2; hit++) CrystalArmour._test.onIncomingDamage(p, { getDamage: () => 5 }, () => 1);
      assert.equal(CrystalArmour._test.charges(worn(p, slot)), on ? 3 : 1, `${id} charges after two hits`);
      worn(p, slot).setMetaValue("crystal-armour", { charges: 1 });
      CrystalArmour._test.onIncomingDamage(p, { getDamage: () => 5 }, () => 1);
      assert.equal(worn(p, slot).getId(), on ? id : inactive, `${id} last charge`);
    }
    setSwitch(undefined);
  });
}

// ---------- Bow of Faerdhinen ----------

for (const on of [true, false]) {
  test(`Bow of Faerdhinen ${on ? "spends no charge per shot (switch on)" : "spends a charge per shot (switch off)"}`, (t) => {
    setSwitch(on);
    for (const id of [I.BOW_OF_FAERDHINEN]) {
      const p = wp(t);
      const bow = new core.Item(id, 1);
      bow.setMetaValue("bow-of-faerdhinen:charges", { charges: 100, used: 0 });
      p.getEquipment().setItem(E.WEAPON_SLOT, bow);
      p.getCombat().setRangedWeapon(RangedWeapon.BOW_OF_FAERDHINEN[0]);
      for (let shot = 0; shot < 3; shot++) CombatFactory.decrementAmmo(p, p.getLocation(), 1);
      const charges = bow.getMetaValue("bow-of-faerdhinen:charges")?.charges;
      assert.equal(charges, on ? 100 : 97, `${id} charges after three shots`);
    }
    // Corrupted (c) and recoloured corrupted bows never use charges, either way.
    for (const id of [25867, 25886]) {
      const p = wp(t);
      const bow = new core.Item(id, 1);
      p.getEquipment().setItem(E.WEAPON_SLOT, bow);
      p.getCombat().setRangedWeapon(RangedWeapon.BOW_OF_FAERDHINEN[0]);
      for (let shot = 0; shot < 3; shot++) CombatFactory.decrementAmmo(p, p.getLocation(), 1);
      assert.equal(bow.getId(), id, `corrupted bow ${id} unchanged`);
    }
    setSwitch(undefined);
  });
}

// ---------- Blade of Saeldor ----------

function meleeSwing(p) {
  PM.emitCustomEvent("combat:attack-started", { attacker: p, target: null, method: { type: () => core.CombatType.MELEE } });
}

for (const on of [true, false]) {
  test(`Blade of Saeldor ${on ? "spends no charge per swing (switch on)" : "spends a charge per swing (switch off)"}`, (t) => {
    setSwitch(on);
    const p = wp(t);
    const blade = new core.Item(I.BLADE_OF_SAELDOR, 1);
    blade.setMetaValue("blade-of-saeldor:charges", { charges: 100, used: 0 });
    p.getEquipment().setItem(E.WEAPON_SLOT, blade);
    for (let i = 0; i < 3; i++) meleeSwing(p);
    assert.equal(blade.getMetaValue("blade-of-saeldor:charges")?.charges, on ? 100 : 97, "charges after three swings");
    assert.equal(blade.getId(), I.BLADE_OF_SAELDOR);
    setSwitch(undefined);
  });
}

test("Blade of Saeldor on its last charge stays active when on, turns inactive when off", (t) => {
  for (const on of [true, false]) {
    setSwitch(on);
    const p = wp(t);
    const blade = new core.Item(I.BLADE_OF_SAELDOR, 1);
    blade.setMetaValue("blade-of-saeldor:charges", { charges: 1, used: 9999 });
    p.getEquipment().setItem(E.WEAPON_SLOT, blade);
    meleeSwing(p);
    PM.emitCustomEvent("combat:attack-finished", { attacker: p });
    assert.equal(blade.getId(), on ? I.BLADE_OF_SAELDOR : I.BLADE_OF_SAELDOR_INACTIVE_);
  }
  setSwitch(undefined);
});

test("Blade of Saeldor (c) never uses charges either way", (t) => {
  for (const on of [true, false]) {
    setSwitch(on);
    const p = wp(t);
    const blade = new core.Item(24551, 1);
    p.getEquipment().setItem(E.WEAPON_SLOT, blade);
    for (let i = 0; i < 3; i++) meleeSwing(p);
    assert.equal(blade.getId(), 24551);
    assert.equal(blade.getMetaValue?.("blade-of-saeldor:charges") ?? null, null);
  }
  setSwitch(undefined);
});

// ---------- crystal bow ----------

function archer(t, id) {
  const p = wp(t);
  t.mock.method(p.getCombat(), "getRangedWeapon", () => RangedWeapon.CRYSTAL_BOW);
  const bow = new core.Item(id, 1);
  p.getEquipment().setItem(E.WEAPON_SLOT, bow);
  return { p, bow };
}

for (const on of [true, false]) {
  test(`crystal bow ${on ? "spends no shot of its stage (switch on)" : "counts its shots and drops a stage (switch off)"}`, (t) => {
    setSwitch(on);
    for (const id of [I.CRYSTAL_BOW_FULL, I.CRYSTAL_BOW_FULL_I_]) {
      const { p, bow } = archer(t, id);
      CombatFactory.decrementAmmo(p, p.getLocation(), 10);
      assert.equal(bow.getMetaValue(CombatFactory.CRYSTAL_BOW_SHOTS_META) ?? 0, on ? 0 : 10, `${id} shots counted`);
      CombatFactory.decrementAmmo(p, p.getLocation(), 245);
      if (on) assert.equal(bow.getId(), id, `${id} keeps its stage`);
      else assert.notEqual(bow.getId(), id, `${id} dropped a stage after 250 shots`);
    }
    setSwitch(undefined);
  });
}

// ---------- crystal halberd ----------

const CrystalHalberd = require("../plugins/items/CrystalHalberd.plugin");
for (const on of [true, false]) {
  test(`crystal halberd ${on ? "spends no charge on a hit (switch on)" : "spends a charge per hit (switch off)"}`, (t) => {
    setSwitch(on);
    for (const id of [I.CRYSTAL_HALBERD, I.CRYSTAL_HALBERD_3]) {
      const p = wp(t);
      const halberd = new core.Item(id, 1);
      halberd.setMetaValue("crystal-halberd", { charges: 100 });
      p.getEquipment().setItem(E.WEAPON_SLOT, halberd);
      for (let i = 0; i < 3; i++) {
        core.World.processCycle += 2;
        CrystalHalberd._test.onHitResolved({ attacker: p, target: {}, hit: { isAccurate: () => true, getTotalDamage: () => 5 } });
      }
      assert.equal(CrystalHalberd.charges(halberd), on ? 100 : 97, `${id} charges after three hits`);
    }
    setSwitch(undefined);
  });
}

// ---------- crystal shield ----------

test("crystal shield: this build has no shield charge code, so it is unchanged either way", (t) => {
  for (const on of [true, false]) {
    setSwitch(on);
    const p = wp(t);
    const shield = new core.Item(I.CRYSTAL_SHIELD_FULL, 1);
    p.getEquipment().setItem(E.SHIELD_SLOT, shield);
    CrystalArmour._test.onIncomingDamage(p, { getDamage: () => 5 }, () => 1);
    assert.equal(shield.getId(), I.CRYSTAL_SHIELD_FULL);
  }
  setSwitch(undefined);
});

// ---------- charged endgame gear ----------

test("charged endgame gear: Scythe of Vitur keeps charges when ON and spends when OFF", (t) => {
  const Scythe = require("../plugins/items/ScytheOfVitur.plugin");
  setSwitch(true);
  const p = wp(t);
  const scythe = new core.Item(I.SCYTHE_OF_VITUR, 1);
  scythe.setMetaValue(Scythe._test.CHARGE_META_KEY, 5);
  p.getEquipment().setItem(E.WEAPON_SLOT, scythe);
  Scythe._test.consumeSwingCharge(p, [{ getTotalDamage: () => 5 }]);
  assert.equal(Scythe._test.charges(scythe), 5, "ON: scythe keeps its charge");

  setSwitch(false);
  Scythe._test.consumeSwingCharge(p, [{ getTotalDamage: () => 5 }]);
  assert.equal(Scythe._test.charges(scythe), 4, "OFF: scythe spends a charge");
  setSwitch(undefined);
});

test("charged endgame gear: all approved endgame items are spared when ON and unspared when OFF", () => {
  const sparedEndgameIds = [
    I.BLADE_OF_SAELDOR,
    I.CRYSTAL_BOW_FULL,
    I.SCYTHE_OF_VITUR,
    I.HOLY_SCYTHE_OF_VITUR,
    I.SANGUINE_SCYTHE_OF_VITUR,
    I.TUMEKENS_SHADOW,
    I.SANGUINESTI_STAFF,
    I.HOLY_SANGUINESTI_STAFF,
    I.VENATOR_BOW,
    I.ECHO_VENATOR_BOW,
    I.WEBWEAVER_BOW,
    I.URSINE_CHAINMACE,
    I.ACCURSED_SCEPTRE,
    I.ACCURSED_SCEPTRE_A_,
    I.CRAWS_BOW,
    I.VIGGORAS_CHAINMACE,
    I.THAMMARONS_SCEPTRE,
    I.THAMMARONS_SCEPTRE_A_,
    I.AMULET_OF_BLOOD_FURY,
    I.DIZANAS_QUIVER,
    I.DIZANAS_QUIVER_L_,
  ];
  setSwitch(true);
  for (const id of sparedEndgameIds) {
    assert.ok(Number.isInteger(id), `expected valid item id: ${id}`);
    const consume = { player: null, itemId: id, skip: false, extra: 0 };
    Val._test.keepCharge(consume);
    assert.equal(consume.skip, true, `ON: ${id} should be spared`);
  }

  for (const id of [12006, I.TOXIC_BLOWPIPE ?? -1]) {
    const consume = { player: null, itemId: id, skip: false, extra: 0 };
    Val._test.keepCharge(consume);
    assert.equal(consume.skip, false, `ON: unrelated ${id} not spared`);
  }

  setSwitch(false);
  for (const id of sparedEndgameIds) {
    const consume = { player: null, itemId: id, skip: false, extra: 0 };
    Val._test.keepCharge(consume);
    assert.equal(consume.skip, false, `OFF: ${id} not spared`);
  }
  setSwitch(undefined);
});
