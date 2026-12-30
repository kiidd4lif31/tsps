"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
CachePipeline.initialize();

const { Location } = require("../dist/game/model/Location");
const { Animation } = require("../dist/game/model/Animation");
const { Graphic } = require("../dist/game/model/Graphic");
const { Skill } = require("../dist/game/model/Skill");
const { CombatType } = require("../dist/game/content/combat/CombatType");
const { CombatMethod } = require("../dist/game/content/combat/method/CombatMethod");
const { TaskManager } = require("../dist/game/task/TaskManager");
const ObjectManager = { register: () => {}, deregister: () => {} };
const MapObjects = { getType: () => null };
class GameObject { constructor(id, loc, type, face, area) { this.id = id; this.loc = loc; this.type = type; this.face = face; this.area = area; } getId() { return this.id; } getFace() { return this.face; } getLocation() { return this.loc; } }
const { NpcIdentifiers } = require("../dist/util/NpcIdentifiers");
const { Misc } = require("../dist/util/Misc");
const { ItemIdentifiers } = require("../dist/util/ItemIdentifiers");
const { ObjectIdentifiers } = require("../dist/util/ObjectIdentifiers");
const { PrivateArea } = require("../dist/game/model/areas/impl/PrivateArea");
const { Boundary } = require("../dist/game/model/Boundary");
const { PluginManager } = require("../dist/plugins/PluginManager");

const Shared = require("../plugins/minigames/toa/Shared.TombsOfAmascut");
const Parties = require("../plugins/minigames/toa/Parties.TombsOfAmascut");
const Raid = require("../plugins/minigames/toa/RaidState.TombsOfAmascut");

function makePlayer(name, loc = { x: 3548, y: 5154, z: 0 }) {
  const attrs = new Map();
  let location = new Location(loc.x, loc.y, loc.z);
  let hp = 99;
  let poisonDamage = 0;
  let venomed = false;
  let runEnergy = 100;
  let specPct = 100;
  let specActive = false;
  let area = null;
  const messages = [];
  const levels = new Map();
  const maxLevels = new Map();
  for (const s of Skill.values()) {
    levels.set(s, 99);
    maxLevels.set(s, 99);
  }
  const items = new Array(28).fill(null);

  const inventory = {
    get: (slot) => items[slot] ?? null,
    getSlot: (id) => items.findIndex((it) => it && it.id === id),
    deleteAtSlot: (slot, amt = 1) => {
      const it = items[slot];
      if (!it) return;
      it.amount -= amt;
      if (it.amount <= 0) items[slot] = null;
    },
    adds: (id, amt) => {
      const existing = items.find((it) => it && it.id === id);
      if (existing) {
        existing.amount += amt;
        return;
      }
      const empty = items.findIndex((it) => !it);
      if (empty >= 0) items[empty] = { id, amount: amt, getId: () => id, getAmount: () => amt };
    },
    getAmount: (id) => items.reduce((s, it) => s + (it && it.id === id ? it.amount : 0), 0),
    getFreeSlots: () => items.filter((it) => !it).length,
    contains: (id) => items.some((it) => it && it.id === id),
    refreshItems: () => {},
    getItems: () => items,
  };

  const specMethod = { type: () => CombatType.MELEE };

  const player = {
    isPlayer: () => true,
    getAsPlayer() { return this; },
    isNpc: () => false,
    isRegistered: () => true,
    getUsername: () => name,
    getDisplayName: () => name,
    getAppearance: () => ({ isMale: () => true }),
    getLocation: () => location,
    moveTo: (next) => { location = next.clone ? next.clone() : new Location(next.x, next.y, next.z ?? 0); },
    getArea: () => area,
    setArea: (a) => { area = a; },
    getHitpoints: () => hp,
    setHitpoints: (v) => { hp = v; },
    getPoisonDamage: () => poisonDamage,
    setPoisonDamage: (v) => { poisonDamage = v; },
    isVenomed: () => venomed,
    setVenomed: (v) => { venomed = v; },
    getRunEnergy: () => runEnergy,
    setRunEnergy: (v) => { runEnergy = v; },
    getSpecialPercentage: () => specPct,
    setSpecialPercentage: (v) => { specPct = v; },
    isSpecialActivated: () => specActive,
    setSpecialActivated: (v) => { specActive = v; },
    getCombatSpecial: () => ({ getCombatMethod: () => specMethod }),
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => { if (v === null || v === undefined) attrs.delete(k); else attrs.set(k, v); },
    sendMessage: (m) => messages.push(m),
    messages,
    performAnimation: () => {},
    performGraphic: () => {},
    tint: () => {},
    setUntargetable: () => {},
    getNpcTransformationId: () => -1,
    setNpcTransformationId: () => {},
    setPositionToFace: () => {},
    getInventory: () => inventory,
    getBank: () => ({ contains: () => false }),
    getEquipment: () => ({ refreshItems: () => {}, getItems: () => [] }),
    getMovementQueue: () => ({ reset: () => {}, setBlockMovement: () => {} }),
    getCombat: () => ({
      reset: () => {},
      setAttackDelay: () => {},
      getTarget: () => null,
      getHitQueue: () => ({ addPendingHit: () => {} }),
    }),
    getSkillManager: () => ({
      getMaxLevel: (s) => maxLevels.get(s) ?? 99,
      getCurrentLevel: (s) => levels.get(s) ?? 99,
      setCurrentLevels: (s, v) => { levels.set(s, v); },
      decreaseCurrentLevel: (s, amt, min = 0) => { levels.set(s, Math.max(min, (levels.get(s) ?? 99) - amt)); },
    }),
    getPacketSender: () => new Proxy({}, { get: () => () => {} }),
  };
  return player;
}

function makeNpc(id, x, y, z = 0) {
  let location = new Location(x, y, z);
  let hp = 100;
  let maxHp = 100;
  let registered = true;
  let transformId = -1;
  let untargetable = false;
  let visible = true;
  let target = null;
  const anims = [];
  const flags = new Set();
  return {
    id,
    anims,
    isNpc: () => true,
    getAsNpc() { return this; },
    setArea() {},
    getArea() { return null; },
    isPlayer: () => false,
    getId: () => id,
    getSize: () => 3,
    getLocation: () => location,
    moveTo: (next) => { location = next.clone ? next.clone() : new Location(next.x, next.y, next.z ?? z); },
    getHitpoints: () => hp,
    setHitpoints: (v) => { hp = v; },
    getMaxHitpoints: () => maxHp,
    setMaxHitpoints: (v) => { maxHp = v; },
    getDefinition: () => ({ getHitpoints: () => maxHp }),
    isRegistered: () => registered,
    setRegistered: (v) => { registered = v; },
    setRollFactor: () => {},
    setDefenceRollFactor: () => {},
    setDefenceLevel: () => {},
    getDefenceLevel: () => 120,
    setFlag: (f) => flags.add(f),
    hasFlag: (f) => flags.has(f),
    setNpcTransformationId: (v) => { transformId = v; },
    getNpcTransformationId: () => transformId,
    setUntargetable: (v) => { untargetable = v; },
    isUntargetable: () => untargetable,
    setVisible: (v) => { visible = v; },
    isVisible: () => visible,
    performAnimation: (a) => anims.push(a?.getId?.() ?? a),
    performGraphic: () => {},
    tint: () => {},
    showHeadbar: () => {},
    removeHeadbar: () => {},
    getMovementQueue: () => ({ reset: () => {}, setBlockMovement: () => {}, addStep: () => {} }),
    getCombat: () => ({
      reset: () => { target = null; },
      attack: (t) => { target = t; },
      getTarget: () => target,
    }),
  };
}

function createHarness({ isTileFree = () => true } = {}) {
  let cycle = 1000;
  const hooks = {
    onNpcBeforeDeath: [],
    onNpcHitModify: [],
    onCombatHitRoll: [],
    onItemAction: [],
    combatMethodProviders: [],
  };
  const spawnedNpcs = [];
  const graphics = [];

  const origRegister = ObjectManager.register;
  const origDeregister = ObjectManager.deregister;
  const origGetType = MapObjects.getType;
  ObjectManager.register = () => {};
  ObjectManager.deregister = () => {};
  MapObjects.getType = () => null;

  const core = {
    Location,
    Animation,
    Graphic,
    Skill,
    CombatType,
    CombatMethod,
    TaskManager,
    ObjectManager,
    MapObjects,
    GameObject,
    NpcIdentifiers,
    Misc,
    ItemIdentifiers,
    ObjectIdentifiers,
    PrivateArea,
    Boundary,
    CombatSpecial: { updateBar: () => {} },
    World: {
      getProcessCycle: () => cycle,
      getPlayers: () => [],
      getNpcs: () => spawnedNpcs.filter((n) => n.isRegistered()),
    },
    PrayerHandler: {
      PROTECT_FROM_MELEE: 18,
      PROTECT_FROM_MISSILES: 17,
      PROTECT_FROM_MAGIC: 16,
      isActivated: () => false,
    },
    RegionManager: {
      canMove: () => true,
      getClipping: () => 0,
      blocked: (loc) => !isTileFree(loc),
    },
    CombatFactory: { applyStyleDamage: () => {} },
    PendingHit: class MockPendingHit {
      constructor(attacker, target, method) {
        this._attacker = attacker;
        this._target = target;
        this._method = method;
        this._parts = [{ _d: 5, getDamage() { return this._d; }, setDamage(v) { this._d = v; } }];
      }
      getAttacker() { return this._attacker; }
      getCombatMethod() { return this._method; }
      getCombatType() { return this._method?.type?.() ?? CombatType.MELEE; }
      getHits() { return this._parts; }
      getTotalDamage() { return this._parts.reduce((s, p) => s + p.getDamage(), 0); }
      updateTotalDamage() {}
    },
    ItemDefinition: { forId: () => ({ getName: () => "", isStackable: () => true }) },
    ItemOnGroundManager: { registerLocation: () => {} },
    Bank: { TOTAL_BANK_TABS: 1 },
    Projectile: class MockProjectile { withAngle() { return this; } withCurve() { return this; } sendProjectile() {} },
    Item: class MockItem { constructor(id, amt) { this.id = id; this.amount = amt; } },
    CacheDefinitions,
    Task: class MockTask extends require("../dist/game/task/Task").Task {},
  };

  const api = {
    core,
    spawnNpc: ({ id, x, y, z }) => {
      const n = makeNpc(id, x, y, z ?? 0);
      spawnedNpcs.push(n);
      return n;
    },
    removeNpc: (n) => { n?.setRegistered?.(false); },
    emitCustomEvent: () => {},
    onCustomEvent: () => {},
    onNpcInteraction: () => {},
    onObjectInteraction: () => {},
    onObjectRoute: () => {},
    onPlayerLogin: () => {},
    onPlayerDealtDamage: () => {},
    onCombatHitResolved: () => {},
    onShouldDropItemsOnDeath: () => {},
    onPlayerDeath: () => {},
    onSpellCast: () => {},
    onCanEat: () => {},
    onCanDrink: () => {},
    onCanEquip: () => {},
    onCanUnequip: () => {},
    onItemOnItem: () => {},
    onItemOnNpc: () => {},
    persistAttribute: () => {},
    onNpcBeforeDeath: (fn) => hooks.onNpcBeforeDeath.push(fn),
    onNpcHitModify: (fn) => hooks.onNpcHitModify.push(fn),
    onCombatHitRoll: (fn) => hooks.onCombatHitRoll.push(fn),
    onItemAction: (name, actions) => hooks.onItemAction.push({ name, actions }),
    registerNpcCombatMethodProvider: (ids, ctor) => hooks.combatMethodProviders.push({ ids, ctor }),
  };

  Shared.bind(api);

  const origGfxAt = Shared.graphicAt;
  Shared.graphicAt = (_viewer, id, loc) => { graphics.push({ id, x: loc.getX(), y: loc.getY(), cycle }); };

  return {
    api,
    core,
    hooks,
    spawnedNpcs,
    graphics,
    advance(room, ticks = 1) {
      for (let i = 0; i < ticks; i++) {
        cycle++;
        room?.tick?.();
        TaskManager.process();
      }
    },
    restore() {
      ObjectManager.register = origRegister;
      ObjectManager.deregister = origDeregister;
      MapObjects.getType = origGetType;
      Shared.graphicAt = origGfxAt;
    },
  };
}

test("Bug #1 & #7: group members can all advance between rooms and exit ghost Osmumten stays alive until the last player leaves", () => {
  const h = createHarness();
  try {
    const p1 = makePlayer("ValLeader");
    const p2 = makePlayer("ValTeammate");
    const party = Parties.createParty(p1);
    party.players.push(p2);
    const raid = new Raid.Raid(party, p1);
    try {
      // Both players in completed Ba-Ba boss room (APMEKEN_BOSS)
      const bossRoom = raid.buildRoom("APMEKEN_BOSS");
      raid.member(p1).roomKey = "APMEKEN_BOSS";
      raid.member(p2).roomKey = "APMEKEN_BOSS";
      bossRoom.start();
      bossRoom.complete();

      const osmumten = h.spawnedNpcs.find((n) => n.id === NpcIdentifiers.OSMUMTEN);
      assert.ok(osmumten && osmumten.isRegistered(), "Osmumten spawned on boss completion");

      // Player 1 talks to Osmumten -> returns to MAIN_HALL
      raid.returnToNexus(p1);
      assert.equal(raid.member(p1).roomKey, "MAIN_HALL");
      assert.equal(raid.member(p2).roomKey, "APMEKEN_BOSS");
      assert.equal(bossRoom.destroyed, false, "boss room stays alive while p2 is still inside");
      assert.equal(osmumten.isRegistered(), true, "Osmumten stays alive for p2");

      // Player 2 talks to Osmumten -> also returns to MAIN_HALL cleanly
      raid.returnToNexus(p2);
      assert.equal(raid.member(p2).roomKey, "MAIN_HALL");
      assert.equal(bossRoom.destroyed, true, "boss room destroys once last player leaves");
      assert.equal(osmumten.isRegistered(), false, "Osmumten cleans up once empty");

      // Puzzle -> Boss advance: both players advance cleanly
      const puzzle = raid.buildRoom("CRONDIS_PUZZLE");
      raid.member(p1).roomKey = "CRONDIS_PUZZLE";
      raid.member(p2).roomKey = "CRONDIS_PUZZLE";
      puzzle.start();
      puzzle.complete();

      raid.advance(p1, true);
      assert.equal(raid.member(p1).roomKey, "CRONDIS_BOSS");
      assert.equal(puzzle.destroyed, false, "puzzle room stays alive for p2");

      raid.advance(p2, true);
      assert.equal(raid.member(p2).roomKey, "CRONDIS_BOSS");
      assert.equal(puzzle.destroyed, true, "puzzle room destroys once p2 advances");
    } finally {
      raid.dispose();
      party.disband();
    }
  } finally {
    h.restore();
  }
});

test("Bug #3: completing an encounter cures poison/venom and restores HP, prayer, drained stats, run energy and spec", () => {
  const h = createHarness();
  try {
    const p1 = makePlayer("ValSolo");
    const party = Parties.createParty(p1);
    const raid = new Raid.Raid(party, p1);
    try {
      const room = raid.buildRoom("CRONDIS_BOSS");
      raid.member(p1).roomKey = "CRONDIS_BOSS";
      room.start();

      // Inflict venom/poison + damage + drained prayer/stats + low run/spec
      p1.setPoisonDamage(12);
      p1.setVenomed(true);
      p1.setHitpoints(42);
      p1.getSkillManager().setCurrentLevels(Skill.PRAYER, 15);
      p1.getSkillManager().setCurrentLevels(Skill.ATTACK, 80);
      p1.getSkillManager().setCurrentLevels(Skill.STRENGTH, 118); // boosted (must be preserved!)
      p1.setRunEnergy(20);
      p1.setSpecialPercentage(25);

      room.complete();

      assert.equal(p1.getPoisonDamage(), 0, "poison cured");
      assert.equal(p1.isVenomed(), false, "venom cured");
      assert.equal(p1.getHitpoints(), 99, "HP restored to max");
      assert.equal(p1.getSkillManager().getCurrentLevel(Skill.PRAYER), 99, "Prayer restored to max");
      assert.equal(p1.getSkillManager().getCurrentLevel(Skill.ATTACK), 99, "Drained stat restored");
      assert.equal(p1.getSkillManager().getCurrentLevel(Skill.STRENGTH), 118, "Positive boost preserved");
      assert.equal(p1.getRunEnergy(), 100, "Run energy restored");
      assert.equal(p1.getSpecialPercentage(), 100, "Special energy restored");
    } finally {
      raid.dispose();
      party.disband();
    }
  } finally {
    h.restore();
  }
});

test("Bug #2: Akkha combat method matches phase style, melee reach works on NE side, and Shadows despawn cleanly on death", () => {
  const h = createHarness();
  try {
    require("../plugins/minigames/toa/Akkha.TombsOfAmascut")(h.api);
    const p1 = makePlayer("ValAkkha", { x: 3683, y: 5409, z: 1 });
    const party = Parties.createParty(p1);
    const raid = new Raid.Raid(party, p1);
    try {
      const room = raid.buildRoom("HET_BOSS");
      raid.member(p1).roomKey = "HET_BOSS";
      room.start();

      const MethodCtor = h.hooks.combatMethodProviders[0].ctor;
      const method = new MethodCtor();

      // Phase 0: melee
      assert.equal(method.attackDistance(room.akkha), 1);
      assert.equal(method.type(), CombatType.MELEE);

      const akLoc = room.akkha.getLocation();
      p1.moveTo({ x: akLoc.getX() + 3, y: akLoc.getY() + 2, z: akLoc.getZ() });
      // Melee swing at player on NE edge (withinReach true even though SW-corner distance is 3)
      const beforeAutos = room.autosLeft;
      room.attack(p1);
      assert.equal(room.autosLeft, beforeAutos - 1, "Akkha melee attack fires on NE edge");

      // Phase 1: ranged
      room.changeStyle();
      assert.equal(room.style, "ranged");
      assert.equal(method.attackDistance(room.akkha), 10);
      assert.equal(method.type(), CombatType.RANGED);

      // Phase 2: magic
      room.changeStyle();
      assert.equal(room.style, "magic");
      assert.equal(method.attackDistance(room.akkha), 10);
      assert.equal(method.type(), CombatType.MAGIC);

      // Spawn shadows and kill shadow 0 -> must prevent default death, clear slot immediately, and despawn after 2 ticks
      room.spawnShadows(true);
      const shadow0 = room.shadows[0];
      assert.ok(shadow0 && shadow0.isRegistered(), "Shadow 0 spawned");
      const bar0 = room.bars[0];

      const evt = { npc: shadow0, preventDeath: false };
      for (const fn of h.hooks.onNpcBeforeDeath) fn(evt);
      assert.equal(evt.preventDeath, true, "shadow death handled directly");
      assert.equal(room.shadows[0], null, "shadow slot cleared immediately");
      assert.equal(shadow0.isUntargetable(), true, "shadow untargetable during collapse");
      assert.ok(shadow0.anims.includes(9792), "shadow plays death animation 9792");
      if (bar0) assert.equal(bar0.isRegistered(), false, "hourglass bar despawned");

      h.advance(room, 2);
      assert.equal(shadow0.isRegistered(), false, "Shadow 0 despawned after collapse ticks");
    } finally {
      raid.dispose();
      party.disband();
    }
  } finally {
    h.restore();
  }
});

test("Bug #4: Ba-Ba throws 7 boulder sets in solos (scaling to 10) and special attacks one-hit rolling boulders", () => {
  const h = createHarness();
  try {
    require("../plugins/minigames/toa/BaBa.TombsOfAmascut")(h.api);
    const p1 = makePlayer("ValBaba", { x: 3805, y: 5408, z: 0 });
    const party = Parties.createParty(p1);
    const raid = new Raid.Raid(party, p1);
    try {
      const room = raid.buildRoom("APMEKEN_BOSS");
      raid.member(p1).roomKey = "APMEKEN_BOSS";
      room.start();
      assert.equal(room.teamSize, 1);

      room.boulderPhase();
      // 3 intro steps + 2 steps per wave + 1 end step = 4 + 2 * sets
      const soloWaves = (room.state.script.length - 4) / 2;
      assert.equal(soloWaves, 7, "solo Ba-Ba throws 7 boulder sets");

      // Roll a boulder (25 HP) and hit it with a special attack (only 5 base damage) -> upgraded to 1-hit kill (25)
      room.rollBoulder({ x: 3813, y: 5407 }, false);
      const boulder = [...room.boulders][0];
      assert.equal(boulder.getHitpoints(), 25);

      p1.setSpecialActivated(true);
      const roll = { attacker: p1, target: boulder, combatType: CombatType.MELEE, forceAccurate: false, forceMaxHit: false };
      for (const fn of h.hooks.onCombatHitRoll) fn(roll);
      assert.equal(roll.forceAccurate, true, "special attack on boulder forced accurate");
      assert.equal(roll.forceMaxHit, true, "special attack on boulder forced max hit");

      const hit = new h.core.PendingHit(p1, boulder, p1.getCombatSpecial().getCombatMethod());
      for (const fn of h.hooks.onNpcHitModify) fn({ npc: boulder, hit });
      assert.equal(hit.getTotalDamage(), 25, "special attack one-hits rolling boulder");
    } finally {
      raid.dispose();
      party.disband();
    }
  } finally {
    h.restore();
  }
});

test("Bug #5: Wardens P3 skulls give OSRS-like timer and balanced enrage lightning leaves >=40% of floor clear", () => {
  const h = createHarness({
    isTileFree: (loc) => loc.getY() >= 5157 && loc.getY() <= 5159 && loc.getX() >= 3930 && loc.getX() <= 3939, // 30 walkable tiles
  });
  const origGetCfg = PluginManager.getPluginConfig;
  PluginManager.getPluginConfig = (key, fallback) => key === "Val:toaBalancedEnrageLightning" ? true : origGetCfg.call(PluginManager, key, fallback);
  try {
    require("../plugins/minigames/toa/Wardens.TombsOfAmascut")(h.api);
    const p1 = makePlayer("ValWardens", { x: 3935, y: 5159, z: 1 });
    const party = Parties.createParty(p1);
    const raid = new Raid.Raid(party, p1);
    try {
      const final = raid.buildRoom("WARDENS_P3");
      raid.member(p1).roomKey = "WARDENS_P3";
      final.prepare({ startCycle: 500, wardenId: NpcIdentifiers.TUMEKENS_WARDEN_7, diedBefore: new Set() });

      // Check 5-skull timer normal (20) vs Insanity (15)
      const fiveTiles = Array.from({ length: 5 }, (_, i) => new Location(3931 + i, 5158, 1));
      final.insanity = false;
      final.spawnSiphons(fiveTiles);
      assert.equal(final.skullTimer, 20, "5 skulls normal timer = 20 ticks");

      final.clearSiphons();
      final.insanity = true;
      final.spawnSiphons(fiveTiles);
      assert.equal(final.skullTimer, 15, "5 skulls Insanity timer = 15 ticks");

      // Enrage lightning with 30 walkable tiles: each wave <= 6 tiles (30 / 5), so 3 waves <= 18/30 (leaving 12+ safe!)
      final.startLastPhase();
      final.floorIndex = 16;
      h.graphics.length = 0;
      h.advance(final, 18);

      const warningsByTick = new Map();
      for (const g of h.graphics) {
        if (g.id !== 1446) continue;
        if (!warningsByTick.has(g.cycle)) warningsByTick.set(g.cycle, []);
        warningsByTick.get(g.cycle).push(g);
      }
      assert.ok(warningsByTick.size >= 3, "lightning waves fired");
      for (const [, list] of warningsByTick) {
        assert.ok(list.length <= 6, `balanced wave cap on 30 tiles is <= 6 (got ${list.length})`);
      }
    } finally {
      raid.dispose();
      party.disband();
    }
  } finally {
    PluginManager.getPluginConfig = origGetCfg;
    h.restore();
  }
});

test("Bug #6: Cache of runes (27293) opens and awards OSRS Wiki Death, Blood, or Soul runes", () => {
  const h = createHarness();
  try {
    require("../plugins/minigames/toa/Items.TombsOfAmascut")(h.api);
    const cacheReg = h.hooks.onItemAction.find((e) => e.name === "Cache of runes");
    assert.ok(cacheReg && typeof cacheReg.actions.Open === "function", "Cache of runes Open handler registered");

    const validIds = new Set([ItemIdentifiers.DEATH_RUNE, ItemIdentifiers.BLOOD_RUNE, ItemIdentifiers.SOUL_RUNE]);
    for (let i = 0; i < 30; i++) {
      const p = makePlayer("ValCache" + i);
      p.getInventory().adds(ItemIdentifiers.CACHE_OF_RUNES, 1);
      const handled = cacheReg.actions.Open({ player: p, itemId: ItemIdentifiers.CACHE_OF_RUNES, slot: 0 });
      assert.equal(handled, true);
      assert.equal(p.getInventory().getAmount(ItemIdentifiers.CACHE_OF_RUNES), 0, "cache consumed");
      const totalRunes = [ItemIdentifiers.DEATH_RUNE, ItemIdentifiers.BLOOD_RUNE, ItemIdentifiers.SOUL_RUNE]
        .reduce((sum, id) => sum + p.getInventory().getAmount(id), 0);
      assert.ok((totalRunes >= 500 && totalRunes <= 1500) || totalRunes === 3000, `valid OSRS rune roll: ${totalRunes}`);
      assert.ok(p.messages.some((m) => m.includes("You open the cache of runes and find")), "open message sent");
    }
  } finally {
    h.restore();
  }
});
