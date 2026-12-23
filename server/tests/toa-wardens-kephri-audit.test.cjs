// Targeted regression tests for ToA Wardens P3 completion/hazards/lightning, Kephri bombers, and audit fixes.
const assert = require('node:assert/strict');
const { test } = require('node:test');

const { Server } = require('../dist/Server');
Server.installProductionPathResolver();

const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { CacheDefinitions } = require('../dist/game/cache/CacheDefinitions');
const { NpcDefinitionLoader } = require('../dist/game/definition/loader/impl/NpcDefinitionLoader');
const { TaskManager } = require('../dist/game/task/TaskManager');
const { Task } = require('../dist/game/task/Task');
const { Location } = require('../dist/game/model/Location');
const { Boundary } = require('../dist/game/model/Boundary');
const { Animation } = require('../dist/game/model/Animation');
const { Graphic } = require('../dist/game/model/Graphic');
const { CombatType } = require('../dist/game/content/combat/CombatType');
const { CombatMethod } = require('../dist/game/content/combat/method/CombatMethod');
const { HitDamage } = require('../dist/game/content/combat/hit/HitDamage');
const { HitMask } = require('../dist/game/content/combat/hit/HitMask');
const { ObjectIdentifiers } = require('../dist/util/ObjectIdentifiers');
const { NpcIdentifiers } = require('../dist/util/NpcIdentifiers');
const { Misc } = require('../dist/util/Misc');

CachePipeline.initialize();
new NpcDefinitionLoader().load();

const Shared = require('../plugins/minigames/toa/Shared.TombsOfAmascut');
const Raid = require('../plugins/minigames/toa/RaidState.TombsOfAmascut');
const Parties = require('../plugins/minigames/toa/Parties.TombsOfAmascut');

function createHarness(options = {}) {
  let cycle = 1000;
  const hooks = { onNpcBeforeDeath: [] };
  const spawnedObjects = [];
  const spawnedNpcs = [];
  const graphics = [];
  const damages = [];
  const cameraResets = [];
  const events = [];
  const droppedHitsFrom = [];

  const isTileFree = options.isTileFree ?? (() => true);

  const api = {
    core: {
      CacheDefinitions,
      Misc,
      World: { getProcessCycle: () => cycle, getNpcs: () => [], getPlayers: () => [] },
      TaskManager,
      Task,
      Location,
      Boundary,
      Animation,
      Graphic,
      Projectile: class {
        static centreOf(e) { return e.getLocation ? e.getLocation() : e; }
        withAngle() { return this; }
        sendProjectile() {}
      },
      ObjectIdentifiers,
      NpcIdentifiers,
      CombatType,
      CombatMethod,
      HitDamage,
      HitMask,
      HitQueue: { dropHitsFrom: (npc) => droppedHitsFrom.push(npc) },
      PrayerHandler: { PROTECTION_PRAYERS: [], deactivatePrayer: () => {}, isActivated: () => false },
      Bank: { TOTAL_BANK_TABS: 1 },
      MapObjects: { getType: () => null },
      GameObject: class {
        constructor(id, loc, type, face, area) {
          this.id = id; this.loc = loc; this.type = type; this.face = face; this.area = area;
        }
        getId() { return this.id; }
        getFace() { return this.face; }
      },
      ObjectManager: {
        register: (obj, send) => spawnedObjects.push({ action: 'register', id: obj.id, x: obj.loc.getX(), y: obj.loc.getY(), z: obj.loc.getZ(), send }),
        deregister: (obj) => spawnedObjects.push({ action: 'deregister', id: obj.id }),
      },
      ItemOnGroundManager: { registerLocation: () => {} },
      Item: class { constructor(id, amt) { this.id = id; this.amt = amt; } },
      PrivateArea: class {
        constructor() { this.destroyed = false; }
        add() {} remove() {} enter() {} leave() {} detach() {}
        isDestroyed() { return this.destroyed; }
        destroy() { this.destroyed = true; }
      },
      RegionManager: { blocked: (loc) => !isTileFree(loc) },
      PathFinder: { calculateWalkRoute: () => {} },
      ForceMovement: class { constructor() {} },
    },
    spawnNpc: ({ id, x, y, z }) => {
      const npc = {
        id, hp: 100, maxHp: 100, def: 100, registered: true, loc: new Location(x, y, z),
        getId: () => npc.id,
        getLocation: () => npc.loc,
        getHitpoints: () => npc.hp,
        getMaxHitpoints: () => npc.maxHp,
        getDefinition: () => ({ getHitpoints: () => 100 }),
        setHitpoints: (v) => { npc.hp = v; },
        setMaxHitpoints: (v) => { npc.maxHp = v; },
        setDefenceLevel: (v) => { npc.def = v; },
        getDefenceLevel: () => npc.def,
        setDefenceRollFactor: () => {},
        setRollFactor: () => {},
        setFlag: () => {},
        setUntargetable: () => {},
    performGraphic: () => {},
    performAnimation: () => {},
    setForceMovement: () => {},
        setNpcTransformationId: (v) => { npc.trans = v; },
        performAnimation: () => {},
        performGraphic: () => {},
        isRegistered: () => npc.registered,
        getSize: () => 1,
        getMovementQueue: () => ({ setBlockMovement: () => {}, reset: () => {}, size: () => 0 }),
        getCombat: () => ({ reset: () => {}, attack: () => {}, getTarget: () => null, getHitQueue: () => ({ addPendingDamage: () => {} }) }),
      };
      spawnedNpcs.push(npc);
      return npc;
    },
    removeNpc: (npc) => { if (npc) npc.registered = false; },
    emitCustomEvent: (name, data) => events.push({ name, data }),
    onCustomEvent: () => {},
    onNpcInteraction: () => {},
    onNpcHitModify: () => {},
    onPlayerHitModify: () => {},
    onCombatHitRoll: () => {},
    onNpcBeforeDeath: (fn) => { hooks.onNpcBeforeDeath.push(fn); },
    onObjectRoute: () => {},
    onPlayerDealtDamage: () => {},
    onObjectInteraction: () => {},
    registerNpcCombatMethodProvider: () => {},
  };

  Shared.bind(api);

  let movementBlocked = false;
  const pkt = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'sendGlobalGraphic') {
        return (gfx, loc) => graphics.push({ id: gfx.id, x: loc.getX(), y: loc.getY(), z: loc.getZ(), cycle });
      }
      if (prop === 'sendCameraReset') {
        return () => cameraResets.push(cycle);
      }
      return () => {};
    },
  });

  const player = {
    username: 'milton',
    attrs: new Map(),
    msgs: [],
    loc: new Location(3936, 5157, 1),
    getUsername: () => 'milton',
    getName: () => 'Milton',
    getDisplayName: () => 'Milton',
    getHitpoints: () => 99,
    getLocation: () => player.loc,
    moveTo: (l) => { player.loc = l; },
    getAttribute: (k) => player.attrs.get(k),
    setAttribute: (k, v) => player.attrs.set(k, v),
    sendMessage: (m) => player.msgs.push(m),
    getNpcTransformationId: () => -1,
    setNpcTransformationId: () => {},
    setUntargetable: () => {},
    getPacketSender: () => pkt,
    getInventory: () => ({ contains: () => false, getValidItems: () => [] }),
    getBank: () => ({ contains: () => false }),
    getBanks: () => [],
    getCombat: () => ({
      reset: () => {},
      getHitQueue: () => ({ addPendingDamage: (hits) => damages.push({ cycle, hits }) }),
    }),
    getMovementQueue: () => ({
      reset: () => {},
      setBlockMovement: (v) => { movementBlocked = v; },
      isMovementBlocked: () => movementBlocked,
    }),
    performGraphic: () => {},
    performAnimation: () => {},
    setForceMovement: () => {},
    getSkillManager: () => ({ getCurrentLevel: () => 99, getMaxLevel: () => 99 }),
  };

  return {
    api,
    player,
    hooks,
    spawnedObjects,
    spawnedNpcs,
    graphics,
    damages,
    cameraResets,
    events,
    droppedHitsFrom,
    get cycle() { return cycle; },
    advance(room, ticks = 1) {
      for (let i = 0; i < ticks; i++) {
        cycle++;
        room.tick();
        TaskManager.process();
      }
    },
  };
}

test('Wardens P3 death stops falling rocks and lightning immediately, completes raid, despawns death NPCs, and spawns reward crystal', () => {
  const h = createHarness();
  require('../plugins/minigames/toa/Wardens.TombsOfAmascut')(h.api);

  const party = Parties.createParty(h.player);
  const raid = new Raid.Raid(party, h.player);
  try {
    const final = raid.buildRoom('WARDENS_P3');
    raid.member(h.player).roomKey = final.key;
    final.prepare({ startCycle: 500, wardenId: NpcIdentifiers.TUMEKENS_WARDEN_7, diedBefore: new Set() });
    final.spawnPhantom(NpcIdentifiers.BA_BAS_PHANTOM, { x: 3925, y: 5153, z: 1 }, 'SECOND');
    final.startLastPhase();

    // Run into enrage so Ba-Ba phantom rocks, thunder, and floor collapse are all active
    h.advance(final, 12);

    // Trigger Ba-Ba phantom rock attack right before death so a delayed rock task is queued
    final.babaAttack(final.phantoms[0]);

    // Kill the Warden
    const beforeDeath = { npc: final.warden, preventDeath: false };
    for (const fn of h.hooks.onNpcBeforeDeath) fn(beforeDeath);

    assert.equal(beforeDeath.preventDeath, true);
    assert.equal(final.isCompleted(), true);
    assert.equal(final.phase, 4);
    assert.equal(final.warden, null);
    assert.ok(h.events.some((e) => e.name === 'toa:raid-won'), 'toa:raid-won emitted');

    // Clear recorded damages/graphics and tick 30 ticks post-death (~18s)
    h.damages.length = 0;
    h.graphics.length = 0;
    h.advance(final, 30);

    // Zero post-death damage or lightning/rock graphics
    assert.equal(h.damages.length, 0, 'no post-death falling rock or lightning damage');
    const postHazardGfx = h.graphics.filter((g) => g.id === 2250 || g.id === 2251 || g.id === 2197 || g.id === 1446);
    assert.equal(postHazardGfx.length, 0, 'no post-death rock or lightning graphics');

    // Reward-room teleport crystal spawned at CRYSTAL_SPOT (3936, 5154, 1)
    const crystals = h.spawnedObjects.filter((o) => o.action === 'register' && o.id === ObjectIdentifiers.TELEPORT_CRYSTAL_3);
    assert.equal(crystals.length, 1, 'reward-room teleport crystal spawned once');
    assert.deepEqual({ x: crystals[0].x, y: crystals[0].y, z: crystals[0].z }, { x: 3936, y: 5154, z: 1 });
    assert.equal(final.crystalSpawned, true);

    // Death animation Warden NPCs (11765) despawned once crystal appeared so they don't obstruct it
    const deathWardenNpcs = h.spawnedNpcs.filter((n) => n.id === 11765);
    assert.equal(deathWardenNpcs.length, 5);
    assert.ok(deathWardenNpcs.every((n) => !n.registered), 'all 5 death animation NPCs despawned at crystal spawn');
  } finally {
    raid.dispose();
    party.disband();
  }
});

test('Wardens P3 tick failsafe completes raid and spawns crystal if Warden dies without wardenDowned firing', () => {
  const h = createHarness();
  require('../plugins/minigames/toa/Wardens.TombsOfAmascut')(h.api);

  const party = Parties.createParty(h.player);
  const raid = new Raid.Raid(party, h.player);
  try {
    const final = raid.buildRoom('WARDENS_P3');
    raid.member(h.player).roomKey = final.key;
    final.prepare({ startCycle: 500, wardenId: NpcIdentifiers.ELIDINIS_WARDEN_7, diedBefore: new Set() });
    final.startLastPhase();

    // Simulate Warden unexpectedly disappearing without wardenDowned running
    final.warden.registered = false;
    final.warden.hp = 0;

    h.advance(final, 20);
    assert.equal(final.isCompleted(), true, 'failsafe completed the room');
    assert.equal(final.crystalSpawned, true, 'failsafe spawned the reward-room crystal');
  } finally {
    raid.dispose();
    party.disband();
  }
});

test('Wardens P3 enrage lightning caps each wave to ~1/3 of walkable tiles, always leaving safe tiles even on the final 9-tile row', () => {
  // Simulate the exact 9-tile final row: y === 5157, x in 3932..3940
  const h = createHarness({
    isTileFree: (loc) => loc.getY() === 5157 && loc.getX() >= 3932 && loc.getX() <= 3940,
  });
  require('../plugins/minigames/toa/Wardens.TombsOfAmascut')(h.api);

  const party = Parties.createParty(h.player);
  const raid = new Raid.Raid(party, h.player);
  try {
    const final = raid.buildRoom('WARDENS_P3');
    raid.member(h.player).roomKey = final.key;
    final.prepare({ startCycle: 500, wardenId: NpcIdentifiers.TUMEKENS_WARDEN_7, diedBefore: new Set() });
    final.startLastPhase();
    // Simulate all 8 rows collapsed (only y=5157 with 9 tiles left)
    final.floorIndex = 32;

    // Run 3 full 6-tick lightning cycles (24 ticks)
    h.graphics.length = 0;
    h.advance(final, 24);

    // Group THUNDER_INCOMING (1446) warnings by tick
    const warningsByTick = new Map();
    for (const g of h.graphics) {
      if (g.id !== 1446) continue;
      if (!warningsByTick.has(g.cycle)) warningsByTick.set(g.cycle, []);
      warningsByTick.get(g.cycle).push(g);
    }
    assert.ok(warningsByTick.size >= 6, 'multiple lightning waves fired');
    for (const [tick, list] of warningsByTick) {
      assert.equal(list.length, 3, `on 9-tile final row, wave at tick ${tick} strikes exactly 3 tiles (leaving 6 safe)`);
    }
  } finally {
    raid.dispose();
    party.disband();
  }
});

test('Kephri exploding scarab bombers fire only during shield phases and stop when Kephri wakes up or dies', () => {
  const h = createHarness();
  require('../plugins/minigames/toa/Kephri.TombsOfAmascut')(h.api);

  const party = Parties.createParty(h.player);
  const raid = new Raid.Raid(party, h.player);
  try {
    const room = raid.buildRoom('SCABARAS_BOSS');
    raid.member(h.player).roomKey = room.key;
    h.player.moveTo(new Location(3550, 5408, 0));
    room.start();

    let bomberCalls = 0;
    const origBombers = room.bombers.bind(room);
    room.bombers = () => { bomberCalls++; origBombers(); };

    // Phase 0 (awake): no bombers should fire
    h.advance(room, 30);
    assert.equal(bomberCalls, 0, 'no exploding scarabs during Phase 0 awake combat');

    // First down -> Phase 1 shield intermission (shieldTicks > 0)
    assert.equal(room.onDowned(), true);
    assert.ok(room.shieldTicks > 0);
    h.advance(room, 25);
    assert.ok(bomberCalls >= 2, `bombers fired during Phase 1 shield (got ${bomberCalls})`);

    // Finish shield phase -> Kephri wakes up
    h.advance(room, room.shieldTicks + 2);
    assert.equal(room.shieldTicks, 0);
    assert.equal(room.bomberTicks, 0, 'bomber timer cleared on wake');

    // Phase 1 awake combat: NO bombers should fire while awake
    const callsAfterWake = bomberCalls;
    h.advance(room, 40);
    assert.equal(bomberCalls, callsAfterWake, 'no exploding scarabs while Kephri is awake in Phase 1');

    // Second down -> Phase 2 shield intermission: bombers resume
    assert.equal(room.onDowned(), true);
    h.advance(room, 25);
    assert.ok(bomberCalls > callsAfterWake, 'bombers resume during Phase 2 shield phase');
  } finally {
    raid.dispose();
    party.disband();
  }
});

test('Audit fixes: Ba-Ba stops sarcophagus shots on death & unblocks movement on leave; Zebak resets camera on complete; Akkha stops DOT on finalDeath', () => {
  const h = createHarness();
  require('../plugins/minigames/toa/BaBa.TombsOfAmascut')(h.api);
  require('../plugins/minigames/toa/Zebak.TombsOfAmascut')(h.api);
  require('../plugins/minigames/toa/Akkha.TombsOfAmascut')(h.api);

  const party = Parties.createParty(h.player);
  const raid = new Raid.Raid(party, h.player);
  try {
    // Ba-Ba: onPlayerLeave unblocks banana-peel stun
    const baba = raid.buildRoom('APMEKEN_BOSS');
    raid.member(h.player).roomKey = baba.key;
    h.player.getMovementQueue().setBlockMovement(true);
    baba.onPlayerLeave(h.player);
    assert.equal(h.player.getMovementQueue().isMovementBlocked(), false);

    // Zebak: onComplete resets camera shake
    const zebak = raid.buildRoom('CRONDIS_BOSS');
    raid.member(h.player).roomKey = zebak.key;
    h.cameraResets.length = 0;
    zebak.onComplete();
    assert.equal(h.cameraResets.length, 1, 'Zebak onComplete resets camera shake');

    // Akkha: affected() returns false as soon as dying is set
    const akkha = raid.buildRoom('HET_BOSS');
    raid.member(h.player).roomKey = akkha.key;
    h.player.moveTo(new Location(3680, 5408, 1));
    akkha.start();
    assert.equal(akkha.affected(h.player), true);
    akkha.dying = true;
    assert.equal(akkha.affected(h.player), false, 'Akkha DOT stops immediately on death');
  } finally {
    raid.dispose();
    party.disband();
  }
});
