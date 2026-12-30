"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

require("./helpers/sdk-core.cjs");

const Game = require("../plugins/bots/bot-scripts/pvp/Game.BotScripts");
const PvpEffects = require("../plugins/bots/bot-scripts/pvp/PvpEffects.BotScripts");
const FreezeMemory = require("../plugins/bots/bot-scripts/pvp/FreezeMemory.BotScripts");
const { getPvpProfile, PVP_PROFILES } = require("../plugins/bots/bot-scripts/pvp/PvpProfileRegistry.BotScripts");
const {
  PvpCombatExecutionNode,
  observeOpponentHabits,
  predictOpponentCombatStyle,
  observeOpponentVengeance,
  isObservedOpponentVengeanceActive,
} = require("../plugins/bots/bot-scripts/pvp/PvpCombatExecutionNode.BotScripts");
const {
  maybePlanSpecDeception,
  maybeUseSpecialAttack,
} = require("../plugins/bots/bot-scripts/pvp/PvpSpecialAttackPolicy.BotScripts");
const { maybeRunPressureCombatScript, maybeDoBetweenHitActions } = require("../plugins/bots/bot-scripts/pvp/PvpPressureCombatPolicy.BotScripts");
const { equipTankGear } = require("../plugins/bots/bot-scripts/pvp/PvpCombatRuntimeCache.BotScripts");
const { PvpFreezeAndKiteNode } = require("../plugins/bots/bot-scripts/pvp/PvpFreezeAndKiteNode.BotScripts");
const { EatFoodActionNode } = require("../plugins/bots/bot-scripts/pvp/EatFoodActionNode.BotScripts");
const { CLIENT_READS, OWN_ONLY } = require("../plugins/player-sdk/Reads.PlayerSdk");

function withMockEnv({ server = null, dataOverrides = null }, fn) {
  const realServer = Game.server();
  const realData = Game.data();
  const wrappedServer = server
    ? {
        wildernessHotspots: () => realServer.wildernessHotspots(),
        membersWorld: () => true,
        membersArea: () => true,
        spellbook: () => "ancient",
        presetAutocastSpell: () => null,
        canCast: () => false,
        timerActive: () => false,
        specialQueued: () => false,
        target: () => null,
        attacker: () => null,
        prayersOn: () => [],
        busy: () => false,
        teleporting: () => false,
        forceMoving: () => false,
        combatFollowing: () => null,
        following: () => null,
        interacting: () => null,
        ...server,
      }
    : null;
  if (wrappedServer) Game.bindServer(wrappedServer);
  if (dataOverrides) Game.bindData({ ...realData, ...dataOverrides });
  try {
    return fn();
  } finally {
    if (dataOverrides) Game.bindData(null);
    if (server) Game.bindServer(null);
  }
}

test("v3: new profile curves progress monotonically from Easy (novice) to Elite", () => {
  const tiers = [PVP_PROFILES.novice, PVP_PROFILES.standard, PVP_PROFILES.veteran, PVP_PROFILES.elite];
  for (const field of [
    "predictivePrayerChance",
    "specDelayChance",
    "specFakeEatChance",
    "respectVengeanceChance",
    "freezeSpacingChance",
  ]) {
    for (let i = 1; i < tiers.length; i += 1) {
      assert.ok(
        tiers[i][field] >= tiers[i - 1][field],
        `${field} should be monotonic: ${tiers[i - 1].id}=${tiers[i - 1][field]} <= ${tiers[i].id}=${tiers[i][field]}`
      );
    }
  }
  assert.equal(PVP_PROFILES.novice.predictivePrayerChance, 0);
  assert.equal(PVP_PROFILES.standard.predictivePrayerChance, 0);
  assert.ok(PVP_PROFILES.veteran.predictivePrayerChance > 0);
  assert.ok(PVP_PROFILES.elite.predictivePrayerChance > PVP_PROFILES.veteran.predictivePrayerChance);
});

test("v3 Upgrade 1: Predictive prayer learns opponent habits & post-fake patterns, respects Edgeville Smite-only", (t) => {
  const D = Game.data();
  const state = { pvp: { profileId: "elite", hotspotId: "roaming", kitId: "tribrid_main" } };

  // Teach habit: opponent flashes melee for 1 tick (fake) then commits magic twice
  observeOpponentHabits(state, "Opp", "melee", 1);
  observeOpponentHabits(state, "Opp", "magic", 2);
  observeOpponentHabits(state, "Opp", "magic", 3);
  observeOpponentHabits(state, "Opp", "melee", 4);
  observeOpponentHabits(state, "Opp", "magic", 5);
  observeOpponentHabits(state, "Opp", "magic", 6);
  // Now opponent flashes melee for 1 tick again
  observeOpponentHabits(state, "Opp", "melee", 7);

  assert.equal(predictOpponentCombatStyle(state.pvp.opponentHabits), "magic");

  // Verify reviewPrayers pre-switches to Protect from Magic on Elite when predictivePrayerChance hits
  const bot = { id: "bot", name: "Bot_Pred" };
  const target = { id: "target", name: "Opp" };
  const active = {};
  let cycle = 8;
  const mock = {
    self: () => bot,
    name: (p) => p.name,
    equipment: (p) => (p === target ? [{ id: D.items.ABYSSAL_WHIP, amount: 1 }] : []),
    inventory: () => [],
    canWear: () => true,
    canPray: () => true,
    prayerActive: (_p, id) => active[id] === true,
    overheadPrayers: () => [],
    weaponInterface: (p) => (p === target ? "WHIP" : "STAFF"),
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    specialActive: () => false,
    specialEnergy: () => 0,
    attackReadyIn: () => true,
    healthRatio: () => 0.9,
    level: () => 99,
    maxLevel: () => 99,
    location: (p) => (p === bot ? { x: 3090, y: 3525, z: 0 } : { x: 3094, y: 3525, z: 0 }),
    worldCycle: () => cycle,
    measure: (_k, fn) => fn(),
  };
  t.mock.method(PvpEffects, "prayerOn", (_p, id) => { active[id] = true; });
  t.mock.method(PvpEffects, "prayerOff", (_p, id) => { active[id] = false; });
  t.mock.method(Math, "random", () => 0.1); // < 0.35 predictivePrayerChance, >= 0.02 mistakeChance

  withMockEnv({ server: mock }, () => {
    const node = new PvpCombatExecutionNode({ getProfile: () => getPvpProfile("elite") });
    state.pvp.cachedPrayerTargetUsername = "Opp";
    state.pvp.observedPrayerTargetCombatType = "melee";
    node.reviewPrayers(bot, state, target, 5000, getPvpProfile("elite"));
    assert.equal(active[D.protectingPrayer("magic")], true, "Elite pre-switched to predicted Protect from Magic");
    assert.equal(state.pvp.predictedTargetCombatType, "magic");

    // Val's Edgeville rule: melee/veng kit at edge_mains stays Smite-only even with predictive habits
    const edgeState = {
      pvp: {
        profileId: "elite",
        hotspotId: "edge_mains",
        assignedHotspotId: "edge_mains",
        kitId: "zerker_venge_ags",
        opponentHabits: state.pvp.opponentHabits,
      },
    };
    cycle = 9;
    for (const k of Object.keys(active)) active[k] = false;
    node.reviewPrayers(bot, edgeState, target, 5600, getPvpProfile("elite"));
    assert.equal(active[D.prayers.SMITE], true, "Edgeville melee/veng kit stays on Smite");
    assert.notEqual(active[D.protectingPrayer("magic")], true, "Edgeville melee/veng kit never raises overhead protection");
  });
});

test("v3 Upgrade 2: Planned 1-tick KO spec delay and pot-trick fake-eat only trigger when safe and release on next tick", (t) => {
  const D = Game.data();
  const bot = { id: "bot", name: "Bot_Delay" };
  const target = { id: "target", name: "Opp" };
  const restoreId = D.items.SUPER_RESTORE_4_;
  const inv = [{ id: restoreId, amount: 1 }];
  let cycle = 100;
  let botHpRatio = 0.9;
  const itemActions = [];
  const mock = {
    self: () => bot,
    name: (p) => p.name,
    equipment: () => [],
    inventory: () => inv,
    healthRatio: (p) => (p === bot ? botHpRatio : 0.35),
    timerActive: () => false,
    worldCycle: () => cycle,
  };
  t.mock.method(PvpEffects, "itemAction", (_p, id, slot) => { itemActions.push({ id, slot }); });
  t.mock.method(Math, "random", () => 0.05); // triggers fake-eat (< 0.20)

  withMockEnv({
    server: mock,
    dataOverrides: {
      potionName: (id) => (id === restoreId ? "Super restore" : null),
    },
  }, () => {
    const profile = getPvpProfile("elite");

    // Unsafe HP -> never delays or fake-eats
    botHpRatio = 0.5;
    const unsafeState = { pvp: { profileId: "elite" } };
    const unsafeRes = maybePlanSpecDeception(bot, target, unsafeState, profile, 60_000);
    assert.equal(unsafeRes.hold, false, "never delays when own HP is below safeHpRatio");
    assert.equal(itemActions.length, 0);

    // Safe HP -> pot-trick sips safe restore and holds for exactly 1 tick
    botHpRatio = 0.9;
    const safeState = { pvp: { profileId: "elite" } };
    const r1 = maybePlanSpecDeception(bot, target, safeState, profile, 60_000);
    assert.equal(r1.hold, true, "holds KO spec for 1 tick on pot-trick");
    assert.equal(itemActions.length, 1, "sipped safe non-brew potion as fake-eat");
    assert.equal(safeState.pvp.pendingDelayedSpec.kind, "pot_trick");
    assert.ok(safeState.pvp.nextSpecDeceptionCycle >= cycle + 12, "enforces cooldown so it stays rare");

    // Next tick -> releases immediately without chaining
    cycle = 101;
    const r2 = maybePlanSpecDeception(bot, target, safeState, profile, 60_600);
    assert.equal(r2.hold, false);
    assert.equal(r2.releaseNow, true, "releases KO spec on next tick");
    assert.equal(safeState.pvp.pendingDelayedSpec, null);
  });
});

test("v3 Upgrade 3: Respects opponent Vengeance from visible cast animation/graphic only, with capped stall", (t) => {
  // The remembered visible cast tick is a client-visible read (NOT OWN_ONLY), while hasVengeance stays OWN_ONLY
  assert.ok(CLIENT_READS.includes("vengeanceCastCycle"));
  assert.equal(OWN_ONLY.has("vengeanceCastCycle"), false);
  assert.equal(CLIENT_READS.includes("animation"), false, "raw animation polling read removed");
  assert.equal(CLIENT_READS.includes("graphic"), false, "raw graphic polling read removed");
  assert.equal(OWN_ONLY.has("hasVengeance"), true);

  const bot = { id: "bot", name: "Bot_VengRespect" };
  const target = { id: "target", name: "OppVeng" };
  let cycle = 50;
  // The opponent cast on tick 49 (input phase); the bot first observes on tick 50, after resetUpdating cleared it.
  let targetCastCycle = 49;
  let targetHpRatio = 0.9;
  const stands = [];
  const mock = {
    self: () => bot,
    name: (p) => p.name,
    vengeanceCastCycle: (p) => (p === target ? targetCastCycle : -1),
    healthRatio: (p) => (p === target ? targetHpRatio : 0.78),
    hasVengeance: () => { throw new Error("must NEVER call hasVengeance(target)!"); },
    target: () => target,
    attacker: () => target,
    combatFollowing: () => null,
    canAttack: () => true,
    attackReadyIn: () => true,
    level: () => 80,
    maxLevel: () => 99,
    equipment: () => [],
    inventory: () => [],
    canWear: () => true,
    canPray: () => true,
    prayerActive: () => false,
    overheadPrayers: () => [],
    weaponInterface: () => "WHIP",
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    specialActive: () => false,
    specialEnergy: () => 100,
    location: () => ({ x: 3090, y: 3525, z: 0 }),
    worldCycle: () => cycle,
    measure: (_k, fn) => fn(),
  };
  t.mock.method(PvpEffects, "stand", () => { stands.push(cycle); });
  t.mock.method(PvpEffects, "prayerOn", () => {});
  t.mock.method(PvpEffects, "prayerOff", () => {});
  t.mock.method(Math, "random", () => 0.1);

  withMockEnv({ server: mock }, () => {
    const state = { pvp: { profileId: "veteran", hotspotId: "roaming", kitId: "veng_dh" } };
    const node = new PvpCombatExecutionNode({
      getProfile: () => getPvpProfile("veteran"),
      maybeUseSpecialAttack: () => false,
      maybeRunPressureCombatScript: () => ({ handled: false, forcedCombatType: null }),
    });

    // Tick 50: opponent casts Vengeance (visible anim 8316 / gfx 726) -> Hard stalls (1/2) and requests heal
    node.tick({ player: bot, state, target, nowMs: 30_000 });
    assert.equal(isObservedOpponentVengeanceActive(state, "OppVeng", cycle), true);
    assert.equal(stands.length, 1, "stepped/stood off instead of swinging into Vengeance");
    assert.equal(state.pvp.respectVengeanceHealRequested, true, "requested pre-hit heal when HP < 90%");

    // Tick 51: same remembered cast is not re-armed; Vengeance still observed -> stalls (2/2, hits Hard cap of 2)
    cycle = 51;
    node.tick({ player: bot, state, target, nowMs: 30_600 });
    assert.equal(stands.length, 2);

    // Tick 52: cap reached (2/2) -> does NOT stall indefinitely
    cycle = 52;
    node.tick({ player: bot, state, target, nowMs: 31_200 });
    assert.equal(stands.length, 2, "stall is strictly capped at maxStallTicks");

    // Opponent takes damage -> observed Vengeance clears
    cycle = 53;
    targetHpRatio = 0.7;
    observeOpponentVengeance(state, target, "OppVeng", cycle, 3);
    assert.equal(isObservedOpponentVengeanceActive(state, "OppVeng", cycle), false);
  });
});

test("v3 Upgrade 4: Hard/Elite NH bots space 2-5 tiles after a freeze without fleeing", (t) => {
  const bot = { id: "bot", name: "Bot_Space" };
  const target = { id: "target", name: "OppFrozen" };
  const walkedTo = [];
  const mock = {
    self: () => bot,
    name: (p) => p.name,
    location: (p) => (p === bot ? { x: 3090, y: 3525, z: 0 } : { x: 3092, y: 3525, z: 0 }),
    frozen: (p) => p === target,
    target: () => target,
    attacker: () => target,
    attackDelay: () => 3,
    attackReach: (p) => (p === bot ? { style: "magic", distance: 10 } : { style: "melee", distance: 1 }),
    healthRatio: () => 0.85,
    runToggled: () => true,
    specialActive: () => false,
    worldCycle: () => 200,
    tileBlocked: () => false,
    water: () => false,
    projectileClear: () => true,
    equipment: () => [],
    inventory: () => [],
  };
  t.mock.method(PvpEffects, "walkToward", (_p, x, y) => { walkedTo.push({ x, y }); return true; });
  t.mock.method(Math, "random", () => 0.1);

  withMockEnv({ server: mock }, () => {
    FreezeMemory.recordFreeze(target, "Ice Barrage", 120_000);
    const state = { pvp: { profileId: "elite", preferredCombatStyle: "hybrid" } };
    const node = new PvpFreezeAndKiteNode({ getProfile: () => getPvpProfile("elite") });
    const moved = node.maybeMoveBetweenHits(bot, state, target, getPvpProfile("elite"), 120_000);
    assert.equal(moved, true, "Elite NH bot spaced after freeze");
    assert.equal(state.pvp.lastCombatStep.reason, "pvp_freeze_spacing");
    const dest = walkedTo[0];
    const dist = Math.max(Math.abs(dest.x - 3092), Math.abs(dest.y - 3525));
    assert.ok(dist >= 2 && dist <= 5, `expected 2-5 tile spacing, got ${dist}`);
  });
});

test("v3 Upgrade 5: equipTankGear chooses style-matched defensive pieces for magic vs melee", (t) => {
  const D = Game.data();
  const bot = { id: "bot", name: "Bot_Tank" };
  const MAGIC_TOP = 90001; // high magic def (d'hide style)
  const MELEE_TOP = 90002; // high melee def (torag/plate style)
  const eq = new Array(14).fill(null);
  let inv = [{ id: MAGIC_TOP, amount: 1 }, { id: MELEE_TOP, amount: 1 }];

  const mock = {
    self: () => bot,
    equipment: () => eq,
    inventory: () => inv,
    canWear: () => true,
  };
  t.mock.method(PvpEffects, "equip", (_p, id, slot) => {
    const prev = eq[D.slots.body];
    eq[D.slots.body] = { id, amount: 1 };
    inv[slot] = prev;
  });

  withMockEnv({
    server: mock,
    dataOverrides: {
      item: (id) => {
        if (id === MAGIC_TOP) return { id, equipSlot: D.slots.body, bonuses: [0, 0, 0, 0, 0, 40, 35, 45, 70, 40] };
        if (id === MELEE_TOP) return { id, equipSlot: D.slots.body, bonuses: [0, 0, 0, 0, 0, 120, 118, 105, -6, 110] };
        return null;
      },
    },
  }, () => {
    equipTankGear(bot, { maxSwitches: 2, expectedStyle: "magic" });
    assert.equal(eq[D.slots.body]?.id, MAGIC_TOP, "equips high magic-defence top against expected magic");

    equipTankGear(bot, { maxSwitches: 2, expectedStyle: "melee" });
    assert.equal(eq[D.slots.body]?.id, MELEE_TOP, "equips high melee-defence top against expected melee");
  });
});

test("v3 Upgrade 6: Anti-baiting prevents rapid weapon flips from flickering prayers and overhead flicks from stopping attacks", (t) => {
  const D = Game.data();
  const bot = { id: "bot", name: "Bot_AntiBait" };
  const target = { id: "target", name: "Baiter" };
  const active = {};
  let cycle = 10;
  let targetWeapon = "WHIP";
  const prayerSwitches = [];
  const mock = {
    self: () => bot,
    name: (p) => p.name,
    equipment: () => [],
    inventory: () => [],
    canWear: () => true,
    canPray: () => true,
    prayerActive: (_p, id) => active[id] === true,
    overheadPrayers: () => [],
    weaponInterface: (p) => (p === target ? targetWeapon : "WHIP"),
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    specialActive: () => false,
    specialEnergy: () => 0,
    attackReadyIn: () => true,
    healthRatio: () => 0.9,
    level: () => 99,
    maxLevel: () => 99,
    location: (p) => (p === bot ? { x: 3090, y: 3525, z: 0 } : { x: 3094, y: 3525, z: 0 }),
    worldCycle: () => cycle,
    measure: (_k, fn) => fn(),
  };
  t.mock.method(PvpEffects, "prayerOn", (_p, id) => {
    if (!active[id]) prayerSwitches.push({ cycle, id });
    active[id] = true;
  });
  t.mock.method(PvpEffects, "prayerOff", (_p, id) => { active[id] = false; });
  t.mock.method(Math, "random", () => 0.9); // no mistake, no predictive

  withMockEnv({ server: mock }, () => {
    const node = new PvpCombatExecutionNode({ getProfile: () => getPvpProfile("elite") });
    const state = { pvp: { profileId: "elite", hotspotId: "roaming", kitId: "tribrid_main" } };
    // Simulate rapid 1-tick weapon flips every tick for 6 ticks
    const seq = ["WHIP", "CROSSBOW", "WHIP", "CROSSBOW", "WHIP", "CROSSBOW"];
    for (let i = 0; i < seq.length; i += 1) {
      cycle = 10 + i;
      targetWeapon = seq[i];
      node.reviewPrayers(bot, state, target, 6000 + i * 600, getPvpProfile("elite"));
    }
    assert.equal(state.pvp.opponentHabits.rapidWeaponFlips, true, "detected rapid weapon flipping");
    const protSwitches = prayerSwitches.filter((s) =>
      [D.prayers.PROTECT_FROM_MELEE, D.prayers.PROTECT_FROM_MISSILES, D.prayers.PROTECT_FROM_MAGIC].includes(s.id)
    );
    assert.ok(protSwitches.length < seq.length, `anti-baiting damped prayer flickering (${protSwitches.length} < ${seq.length})`);
  });

  // Part B: Rapid overhead flicking never stops the bot from attacking in PvpPressureCombatPolicy
  const whipId = D.items.ABYSSAL_WHIP;
  const bowId = D.items.MAGIC_SHORTBOW;
  const eq = new Array(14).fill(null);
  eq[D.slots.weapon] = { id: whipId, amount: 1 };
  const inv = [{ id: bowId, amount: 1 }];
  const attacks = [];
  let flickCycle = 30;
  let targetOh = [];
  const pressMock = {
    self: () => bot,
    name: (p) => p.name,
    equipment: () => eq,
    inventory: () => inv,
    canWear: () => true,
    overheadPrayers: () => targetOh,
    weaponInterface: () => "WHIP",
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    spellbook: () => "ancient",
    canCast: () => false,
    presetAutocastSpell: () => null,
    specialActive: () => false,
    specialQueued: () => false,
    attackReadyIn: () => true,
    attackDelay: () => 0,
    frozen: () => false,
    healthRatio: () => 0.9,
    location: () => ({ x: 3090, y: 3525, z: 0 }),
    worldCycle: () => flickCycle,
    measure: (_k, fn) => fn(),
    client: () => ({ sendSetAutocast: () => {} }),
  };
  t.mock.method(PvpEffects, "attack", () => { attacks.push(flickCycle); });
  t.mock.method(PvpEffects, "equip", (_p, id, slot) => {
    const prev = eq[D.slots.weapon];
    eq[D.slots.weapon] = { id, amount: 1 };
    inv[slot] = prev;
  });

  withMockEnv({
    server: pressMock,
    dataOverrides: {
      item: (id) => ({ id, equipSlot: D.slots.weapon, twoHanded: id === bowId, bonuses: [] }),
    },
  }, () => {
    const pState = { pvp: { profileId: "standard", preferredCombatStyle: "hybrid" } };
    for (let i = 0; i < 4; i += 1) {
      flickCycle = 30 + i;
      targetOh = [];
      targetOh[i % 2 === 0 ? D.prayers.PROTECT_FROM_MELEE : D.prayers.PROTECT_FROM_MISSILES] = true;
      pState.pvp.pressureAttackReviewed = false;
      pState.pvp.nextPressureCheckAt = 0;
      pState.pvp.lastPressureScriptAt = 0;
      const res = maybeRunPressureCombatScript({
        player: bot,
        state: pState,
        target,
        nowMs: 20_000 + i * 2400,
        profile: getPvpProfile("standard"),
      });
      assert.equal(res.handled, true, `bot still attacked on overhead-flick tick ${i}`);
    }
    assert.equal(attacks.length, 4, "rapid overhead flicking never stopped the bot from attacking");
  });
});

test("v3 Upgrade 7: Spec switch equips weapon & gear before activating spec and issuing attack on same tick", (t) => {
  const D = Game.data();
  const agsId = D.items.ARMADYL_GODSWORD;
  const whipId = D.items.ABYSSAL_WHIP;
  const bot = { id: "bot", name: "Bot_AnimOrder" };
  const target = { id: "target", name: "Opp" };
  const eq = new Array(14).fill(null);
  eq[D.slots.weapon] = { id: whipId, amount: 1 };
  const inv = [{ id: agsId, amount: 1 }];
  let specActive = false;
  const order = [];
  const agsSpec = { style: "melee", drain: 50, strengthMultiplier: 1.375, finisherDamageMultiplier: 1 };
  const mock = {
    self: () => bot,
    name: (p) => p.name,
    equipment: () => eq,
    inventory: () => inv,
    canWear: () => true,
    healthRatio: () => 0.3,
    hitpoints: () => 99,
    level: () => 99,
    maxLevel: () => 99,
    specialEnergy: () => 100,
    specialActive: () => specActive,
    specialQueued: () => false,
    special: () => (eq[D.slots.weapon]?.id === agsId ? agsSpec : null),
    prayerActive: () => false,
    weaponInterface: () => "GODSWORD",
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    spellbook: () => "ancient",
    attackReadyIn: () => true,
    attackDelay: () => 0,
    strengthBonus: () => 100,
    maxHit: () => 40,
    target: () => null, // simulating dropped target after step/stand
    location: (p) => (p === bot ? { x: 3090, y: 3525, z: 0 } : { x: 3091, y: 3525, z: 0 }),
    client: () => ({ sendSetAutocast: () => {}, sendSpecialAttack: () => {} }),
  };
  t.mock.method(PvpEffects, "equip", (_p, id, slot) => {
    order.push("equip");
    const prev = eq[D.slots.weapon];
    eq[D.slots.weapon] = { id, amount: 1 };
    inv[slot] = prev;
  });
  t.mock.method(PvpEffects, "specialAttack", () => {
    order.push("special");
    specActive = true;
  });
  t.mock.method(PvpEffects, "attack", () => {
    order.push("attack");
  });
  t.mock.method(Math, "random", () => 0.01);

  withMockEnv({
    server: mock,
    dataOverrides: {
      special: (id) => (id === agsId ? agsSpec : null),
      item: (id) => ({ id, equipSlot: D.slots.weapon, twoHanded: id === agsId, bonuses: [] }),
    },
  }, () => {
    const state = { pvp: { profileId: "elite", generatedPrimaryWeaponId: whipId } };
    const used = maybeUseSpecialAttack({
      player: bot,
      state,
      target,
      nowMs: 10_000,
      profile: getPvpProfile("elite"),
    });
    assert.equal(used, true);
    assert.deepEqual(order, ["equip", "special", "attack"], "equips spec weapon, activates spec, then attacks in order");
  });
});

test("v3 Upgrade 8: Pot-block awareness skips wasted hard-food clicks and eats karambwan during TimerKey.FOOD delay", (t) => {
  const D = Game.data();
  const sharkId = D.items.SHARK;
  const karamId = D.items.COOKED_KARAMBWAN;
  const bot = { id: "bot", name: "Bot_PotBlock" };
  let hp = 40;
  const inv = [{ id: sharkId, amount: 1 }, { id: karamId, amount: 1 }];
  const clickedIds = [];
  const mock = {
    self: () => bot,
    name: () => bot.name,
    online: () => true,
    level: (_p, s) => (s === "hitpoints" ? hp : 99),
    maxLevel: () => 99,
    inventory: () => inv,
    equipment: () => [],
    attacker: () => null,
    target: () => null,
    // Simulate active 3-tick pot-block: FOOD & POTION timers active, KARAMBWAN timer clear
    timerActive: (_p, name) => name === "food" || name === "potion",
    worldCycle: () => 400,
    log: () => {},
  };
  t.mock.method(PvpEffects, "itemAction", (_p, id, slot) => {
    clickedIds.push(id);
    if (id === karamId) {
      inv[slot] = null;
      hp += 18;
    }
  });
  t.mock.method(Math, "random", () => 0.1);

  withMockEnv({
    server: mock,
    dataOverrides: {
      isFood: (id) => id === sharkId || id === karamId,
      isComboFood: (id) => id === karamId,
      foodBite: (id) =>
        id === sharkId
          ? { food: { heal: 20 }, bite: 0 }
          : id === karamId
            ? { food: { heal: 18, combo: true }, bite: 0 }
            : null,
      eatDelay: () => 3,
      potionName: () => null,
    },
  }, () => {
    const state = { mode: "pvp", pvp: { profileId: "elite", kitId: "tribrid_main" } };
    const node = new EatFoodActionNode(new Map([[bot.name, state], [bot.name.toLowerCase(), state]]));
    const status = node.tick({ player: bot, state, nowMs: 240_000 });
    assert.equal(status, "success");
    assert.deepEqual(clickedIds, [karamId], "skipped blocked hard food and immediately ate karambwan");
    assert.equal(hp, 58);
  });
});
