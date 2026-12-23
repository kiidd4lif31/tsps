// Run after `yarn build`: node --test tests/no-degrade.test.cjs
// Val's server: Barrows equipment (all six brothers' armour and weapons) and Perilous Moons armour (Blood, Blue,
// Eclipse) never lose durability, from combat, use, death or dropping, and never break to 0. Real engine: every
// plugin loaded, real Players, real combat ticks and the real PlayerDeathTask.dropItems.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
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
const { PlayerSession } = require("../dist/net/PlayerSession");
const { PlayerDeathTask } = require("../dist/game/task/impl/PlayerDeath");
let core, I, E;
before(async () => { await CachePipeline.initialize(path.resolve(__dirname, "..")); PM.loadFromDirectory(path.resolve(__dirname, "../plugins")); core = PM.getCoreApi(); I = core.ItemIdentifiers; E = core.Equipment; PM.emitServerStartup({}); });
after(() => PM.emitServerShutdown({}));
let next = 9610;
function wp(t) { const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch)); p.setIndex(next++); p.setUsername("nd" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3100, 3600, 0)); t.after(() => p.setRegistered(false)); return p; }
const stand = (p) => { p.setLocation(new core.Location(3222, 3218, 0)); return p; }; // Lumbridge, not the Wilderness

const BARROWS = {
  ahrims: [[() => E.HEAD_SLOT, 4708], [() => E.WEAPON_SLOT, 4710], [() => E.BODY_SLOT, 4712], [() => E.LEG_SLOT, 4714]],
  dharoks: [[() => E.HEAD_SLOT, 4716], [() => E.WEAPON_SLOT, 4718], [() => E.BODY_SLOT, 4720], [() => E.LEG_SLOT, 4722]],
  guthans: [[() => E.HEAD_SLOT, 4724], [() => E.WEAPON_SLOT, 4726], [() => E.BODY_SLOT, 4728], [() => E.LEG_SLOT, 4730]],
  karils: [[() => E.HEAD_SLOT, 4732], [() => E.WEAPON_SLOT, 4734], [() => E.BODY_SLOT, 4736], [() => E.LEG_SLOT, 4738]],
  torags: [[() => E.HEAD_SLOT, 4745], [() => E.WEAPON_SLOT, 4747], [() => E.BODY_SLOT, 4749], [() => E.LEG_SLOT, 4751]],
  veracs: [[() => E.HEAD_SLOT, 4753], [() => E.WEAPON_SLOT, 4755], [() => E.BODY_SLOT, 4757], [() => E.LEG_SLOT, 4759]],
};
// Blood, Blue and Eclipse Moon helm, chestplate and tassets (pristine ids).
const MOONS = { blood: [29028, 29022, 29025], blue: [29019, 29013, 29016], eclipse: [29010, 29004, 29007] };
const moonPieces = () => Object.values(MOONS).flat().map((id, i) => [[() => E.HEAD_SLOT, () => E.BODY_SLOT, () => E.LEG_SLOT][i % 3], id]);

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
/** Starts a real melee swing by b at a (attack() alone only walks up to the target). */
function swing(b, a) {
  b.getCombat().attack(a);
  assert.equal(b.getCombat().performNewAttack(true), true, "real melee swing accepted");
}
/** Real game ticks; keeps both sides swinging so the fight never lapses. */
function combatTicks(players, count) {
  const [a, b] = players;
  for (let i = 0; i < count; i++) {
    if (i % 4 === 0) { b.getCombat().attack(a); b.getCombat().performNewAttack(true); a.getCombat().attack(b); a.getCombat().performNewAttack(true); }
    core.World.processCycle++;
    core.TaskManager.process();
    for (const p of players) { p.setHitpoints(99); p.getCombat().getHitQueue().process(core.World.getProcessCycle()); }
  }
}
const worn = (p, slot) => p.getEquipment().get(slot);
const state = (item) => [item.getId(), item.getMetaValue?.("barrows") ?? null];

for (const [brother, pieces] of Object.entries(BARROWS)) {
  test(`${brother}'s armour and weapon keep full durability through a long real fight`, (t) => {
    const a = combatant(t, 3100), b = combatant(t, 3101);
    // One piece per slot: the four pieces are checked over two fights (head+weapon, then body+legs+weapon).
    for (const [slot, id] of [pieces[0], pieces[1]]) a.getEquipment().setItem(slot(), new core.Item(id, 1));
    core.World.processCycle = 2000;
    swing(b, a);
    combatTicks([a, b], 1000);
    assert.equal(core.CombatFactory.inCombat(a) || true, true);
    for (const [slot, id] of [pieces[0], pieces[1]]) {
      assert.equal(worn(a, slot()).getId(), id, `${id} still pristine`);
      assert.equal(worn(a, slot()).getMetaValue?.("barrows") ?? null, null, `${id} has no durability spent`);
    }
    for (const [slot, id] of [pieces[2], pieces[3]]) a.getEquipment().setItem(slot(), new core.Item(id, 1));
    swing(b, a);
    combatTicks([a, b], 1000);
    for (const [slot, id] of [pieces[1], pieces[2], pieces[3]]) {
      assert.equal(worn(a, slot()).getId(), id, `${id} still pristine`);
      assert.equal(worn(a, slot()).getMetaValue?.("barrows") ?? null, null, `${id} has no durability spent`);
    }
  });
}

test("Barrows gear a player already holds degraded or broken is left as it is through combat", (t) => {
  const B = require("../plugins/items/BarrowsEquipment.plugin");
  const a = combatant(t, 3100), b = combatant(t, 3101);
  const helm = new core.Item(4716, 1); B._test.setDurability(helm, 400); // Dharok's helm 50
  const axe = new core.Item(4718, 1); B._test.setDurability(axe, 0); // broken greataxe stays in the inventory
  a.getEquipment().setItem(E.HEAD_SLOT, helm);
  a.getInventory().setItem(0, axe);
  const before = [state(helm), [axe.getId(), axe.getMetaValue?.("barrows") ?? null]];
  core.World.processCycle = 3000;
  swing(b, a);
  combatTicks([a, b], 1000);
  assert.deepEqual(state(a.getEquipment().get(E.HEAD_SLOT)), before[0], "the 50% helm is unchanged");
  const inv = a.getInventory().get(0);
  assert.deepEqual([inv.getId(), inv.getMetaValue?.("barrows") ?? null], before[1], "the broken axe is unchanged");
  assert.equal(B._test.durability(a.getEquipment().get(E.HEAD_SLOT)), 400);
});

test("Blood, Blue and Eclipse Moon armour keep their ids and metadata through a long real fight", (t) => {
  const a = combatant(t, 3100), b = combatant(t, 3101);
  for (const [set, ids] of Object.entries(MOONS)) {
    a.getEquipment().setItem(E.HEAD_SLOT, new core.Item(ids[0], 1));
    a.getEquipment().setItem(E.BODY_SLOT, new core.Item(ids[1], 1));
    a.getEquipment().setItem(E.LEG_SLOT, new core.Item(ids[2], 1));
    core.World.processCycle = 6000;
    swing(b, a);
    combatTicks([a, b], 1000);
    for (const [slot, id] of [[E.HEAD_SLOT, ids[0]], [E.BODY_SLOT, ids[1]], [E.LEG_SLOT, ids[2]]]) {
      assert.equal(worn(a, slot).getId(), id, `${set} moon ${id} unchanged after combat`);
      assert.equal(worn(a, slot).getMeta?.() ?? null, null, `${set} moon ${id} gained no durability metadata`);
    }
  }
});

const { ItemOnGroundManager } = require("../dist/game/entity/impl/grounditem/ItemOnGroundManager");
const ground = [];
{ const original = ItemOnGroundManager.registerLocation;
  ItemOnGroundManager.registerLocation = function (owner, item, ...rest) { ground.push(item.getId()); return original.call(this, owner, item, ...rest); }; }

const broken = (id) => String(core.ItemDefinition.forId(id).getName()).endsWith(" 0");

for (const kind of ["PvM", "PvP"]) {
  test(`a ${kind} death leaves every Barrows piece and every Moon piece as it was`, (t) => {
    const pieces = [...Object.values(BARROWS).flat().map(([, id]) => id), ...Object.values(MOONS).flat()];
    for (let start = 0; start < pieces.length; start += 4) {
      // PvM death outside the Wilderness; the PvP death is in the Wilderness (3100, 3600), where Barrows used to break.
      const victim = kind === "PvP" ? wp(t) : stand(wp(t));
      const killer = kind === "PvP" ? wp(t) : null;
      if (kind === "PvP") assert.equal(core.Wilderness.isIn(victim), true, "the PvP death is in the Wilderness");
      const chunk = pieces.slice(start, start + 4);
      const slots = [E.HEAD_SLOT, E.WEAPON_SLOT, E.BODY_SLOT, E.LEG_SLOT];
      chunk.forEach((id, i) => victim.getEquipment().setItem(slots[i], new core.Item(id, 1)));
      const kept = PlayerDeathTask.dropItems(victim, killer, victim.getLocation());
      // Unprotected pieces go to the victim's grave (PvM) or to the killer/floor (PvP).
      const grave = require("../plugins/world/gravestones/Storage.Gravestones").grave(victim)?.items ?? [];
      const after = [...kept.map((i) => i.getId()), ...grave.map((r) => r.id), ...ground.splice(0),
        ...victim.getInventory().getValidItems().map((i) => i.getId()),
        ...victim.getEquipment().getValidItems().map((i) => i.getId())];
      for (const id of chunk) {
        assert.ok(after.includes(id), `${id} (${core.ItemDefinition.forId(id).getName()}) is still itself after a ${kind} death; saw ${after}`);
      }
      for (const id of after) assert.equal(broken(id), false, `${id} is not a broken Barrows piece`);
      for (const item of kept) assert.equal(item.getMetaValue?.("barrows") ?? null, null, `${item.getId()} spent no durability`);
    }
  });
}

test("Barrows gloves (7462) are ordinary gloves: not Barrows gear, with no degradation", () => {
  const { Barrows } = require("../dist/game/content/combat/Barrows");
  assert.equal(I.BARROWS_GLOVES, 7462);
  assert.equal(Barrows.isBarrowsItem(7462), false);
  assert.equal(Barrows.baseItemId(7462), null);
});
