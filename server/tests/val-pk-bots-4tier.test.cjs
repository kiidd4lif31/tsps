'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

require('./helpers/sdk-core.cjs');

const Game = require('../plugins/bots/bot-scripts/pvp/Game.BotScripts');
const PvpEffects = require('../plugins/bots/bot-scripts/pvp/PvpEffects.BotScripts');
const {
  PVP_PROFILES,
  PVP_PROFILE_IDS,
  PVP_PROFILE_ALIASES,
  canonicalPvpProfileId,
  getPvpProfile,
  listPvpProfiles,
} = require('../plugins/bots/bot-scripts/pvp/PvpProfileRegistry.BotScripts');
const {
  usesSmiteOnlyPrayers,
  isTribridOrNhKit,
} = require('../plugins/bots/bot-scripts/pvp/WildernessHotspotRegistry.BotScripts');
const { PvpCombatExecutionNode } = require('../plugins/bots/bot-scripts/pvp/PvpCombatExecutionNode.BotScripts');
const { PvpJumpKilledTargetNode } = require('../plugins/bots/bot-scripts/pvp/PvpJumpKilledTargetNode.BotScripts');
const { EatFoodActionNode } = require('../plugins/bots/bot-scripts/pvp/EatFoodActionNode.BotScripts');
const { PvpController } = require('../plugins/bots/bot-scripts/pvp/PvpController.BotScripts');
const FreezeMemory = require('../plugins/bots/bot-scripts/pvp/FreezeMemory.BotScripts');
const {
  equipStyleGear,
  equipTankGear,
  COMBAT_ITEM_IDS,
} = require('../plugins/bots/bot-scripts/pvp/PvpCombatRuntimeCache.BotScripts');
const {
  maybeDoBetweenHitActions,
} = require('../plugins/bots/bot-scripts/pvp/PvpPressureCombatPolicy.BotScripts');
const {
  tryGmaulFollowUpStack,
  shouldPressureSpec,
} = require('../plugins/bots/bot-scripts/pvp/PvpSpecialAttackPolicy.BotScripts');
const fighterPlugin = require('../plugins/bots/bot-scripts/PvpFighterScript.plugin');

function withMockEnv({ server = null, dataOverrides = null }, fn) {
  const realData = Game.data();
  if (server) Game.bindServer(server);
  if (dataOverrides) Game.bindData({ ...realData, ...dataOverrides });
  try {
    return fn();
  } finally {
    if (dataOverrides) Game.bindData(null);
    if (server) Game.bindServer(null);
  }
}

test('profiles and easy/medium/hard aliases resolve cleanly without duplicating PVP_PROFILES keys', () => {
  assert.deepEqual(PVP_PROFILE_IDS, ['novice', 'standard', 'veteran', 'elite']);
  assert.equal(listPvpProfiles().length, 4);
  assert.equal(Object.keys(PVP_PROFILES).length, 4);
  assert.equal(PVP_PROFILE_ALIASES.easy, 'novice');
  assert.equal(PVP_PROFILE_ALIASES.medium, 'standard');
  assert.equal(PVP_PROFILE_ALIASES.hard, 'veteran');

  assert.equal(canonicalPvpProfileId('easy'), 'novice');
  assert.equal(canonicalPvpProfileId('MEDIUM'), 'standard');
  assert.equal(canonicalPvpProfileId('Hard'), 'veteran');
  assert.equal(canonicalPvpProfileId('elite'), 'elite');

  assert.equal(getPvpProfile('easy'), PVP_PROFILES.novice);
  assert.equal(getPvpProfile('medium'), PVP_PROFILES.standard);
  assert.equal(getPvpProfile('hard'), PVP_PROFILES.veteran);
  assert.equal(getPvpProfile('elite'), PVP_PROFILES.elite);
  assert.equal(getPvpProfile('unknown_tier'), PVP_PROFILES.standard);

  const profileChoices = fighterPlugin.script.params.profile.choices;
  for (const alias of ['easy', 'medium', 'hard', 'novice', 'standard', 'veteran', 'elite']) {
    assert.ok(profileChoices.includes(alias), `missing profile choice: ${alias}`);
  }
});

test('4-tier profile curves progress monotonically from Easy (novice) to Elite', () => {
  const tiers = [
    getPvpProfile('easy'),
    getPvpProfile('medium'),
    getPvpProfile('hard'),
    getPvpProfile('elite'),
  ];

  assert.equal(tiers[0].fakeSwitchChance, 0);
  assert.equal(tiers[0].tripleEatChance, 0);
  assert.equal(tiers[0].smiteUseChance, 0);

  for (let i = 0; i < tiers.length - 1; i++) {
    const a = tiers[i];
    const b = tiers[i + 1];
    assert.ok(a.prayerMistakeChance > b.prayerMistakeChance, 'prayerMistakeChance must decrease');
    assert.ok(a.targetStyleReactionTicks.max > b.targetStyleReactionTicks.max, 'reaction ticks must decrease');
    assert.ok(a.offPrayerAccuracy < b.offPrayerAccuracy, 'offPrayerAccuracy must increase');
    assert.ok(a.maxGearSwitches < b.maxGearSwitches, 'maxGearSwitches must increase');
    assert.ok(a.fakeSwitchChance < b.fakeSwitchChance, 'fakeSwitchChance must increase');
    assert.ok(a.comboEatChance < b.comboEatChance, 'comboEatChance must increase');
    assert.ok(a.tripleEatChance < b.tripleEatChance, 'tripleEatChance must increase');
    assert.ok(a.specThreatSafeHpRatio < b.specThreatSafeHpRatio, 'specThreatSafeHpRatio must increase');
    assert.ok(a.specKoHpRatio < b.specKoHpRatio, 'specKoHpRatio must increase');
    assert.ok(a.gmaulStackChance < b.gmaulStackChance, 'gmaulStackChance must increase');
    assert.ok(a.stepUnderChance < b.stepUnderChance, 'stepUnderChance must increase');
    assert.ok(a.teleblockFleeingChance < b.teleblockFleeingChance, 'teleblockFleeingChance must increase');
    assert.ok(a.protectItemChance < b.protectItemChance, 'protectItemChance must increase');
    assert.ok(a.smiteUseChance < b.smiteUseChance, 'smiteUseChance must increase');
    assert.ok(a.eatAtHpRatio < b.eatAtHpRatio, 'eatAtHpRatio must increase (Elite no longer lower than Hard)');
  }
});

test('Val Edgeville prayer rule: melee/veng kits stay Smite-only, tribrid/NH kits use full overheads', () => {
  const edgeHotspots = ['edge_low', 'edge_mid', 'edge_mains'];
  const meleeOrVengKits = ['zerker_venge_ags', 'main_whip', 'full_dharok', 'void_pure_claws'];
  const tribridOrNhKits = ['tribrid_main', 'elite_nh_ags', 'med_tribrid_ags', 'nh_pure'];

  for (const hotspotId of edgeHotspots) {
    for (const kitId of meleeOrVengKits) {
      const state = { pvp: { hotspotId, kitId } };
      assert.equal(isTribridOrNhKit(null, state), false, `${kitId} should not be tribrid/NH`);
      assert.equal(usesSmiteOnlyPrayers(null, state), true, `${kitId} at ${hotspotId} must stay Smite-only`);
    }
    for (const kitId of tribridOrNhKits) {
      const state = { pvp: { hotspotId, kitId } };
      assert.equal(isTribridOrNhKit(null, state), true, `${kitId} should be tribrid/NH`);
      assert.equal(usesSmiteOnlyPrayers(null, state), false, `${kitId} at ${hotspotId} must use full overheads`);
    }
  }
});

test('shouldSmite never calls prayerActive(target, PROTECT_ITEM) and flicks Smite only on KO ticks', (t) => {
  const realD = Game.data();
  const agsId = realD.items.ARMADYL_GODSWORD;

  const bot = { id: 'bot', name: 'Bot_Elite' };
  const target = { id: 'target', name: 'RichPlayer' };
  const active = new Set();

  let targetHp = 0.4;
  let botSpecActive = true;
  let cycle = 10;

  const mock = {
    self: () => bot,
    name: (p) => p.name,
    worldCycle: () => cycle,
    equipment: (p) => {
      const arr = new Array(14).fill(null);
      if (p === target) arr[realD.slots.weapon] = { id: agsId, amount: 1 };
      return arr;
    },
    inventory: () => [],
    healthRatio: (p) => (p === target ? targetHp : 1),
    specialActive: (p) => (p === bot ? botSpecActive : false),
    specialQueued: () => false,
    attackReadyIn: () => true,
    weaponInterface: () => 'GODSWORD',
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    spellbook: () => 'ancient',
    target: () => target,
    attacker: () => target,
    canPray: () => true,
    prayerActive: (p, id) => {
      if (p === target) {
        throw new Error('of another player a client sees only the overhead prayer icon');
      }
      return active.has(id);
    },
    prayersOn: () => {
      const arr = [];
      for (const id of active) arr[id] = true;
      return arr;
    },
    wildernessHotspots: () => [],
    membersWorld: () => true,
    membersArea: () => false,
  };

  t.mock.method(PvpEffects, 'prayerOn', (_p, id) => active.add(id));
  t.mock.method(PvpEffects, 'prayerOff', (_p, id) => active.delete(id));
  t.mock.method(Math, 'random', () => 0.01);

  const node = new PvpCombatExecutionNode({ getProfile: (s) => getPvpProfile(s.pvp.profileId) });
  const state = { pvp: { profileId: 'elite', hotspotId: null, kitId: 'tribrid_main' } };

  withMockEnv({
    server: mock,
    dataOverrides: {
      item: (id) => (id === agsId ? { id: agsId, value: 12_000_000 } : { id, value: 0 }),
    },
  }, () => {
    const smiting = node.shouldSmite(bot, state, target, getPvpProfile('elite'), 'RichPlayer', 1000);
    assert.equal(smiting, true);

    targetHp = 0.9;
    botSpecActive = false;
    cycle += 1;
    const smitingHighHp = node.shouldSmite(bot, state, target, getPvpProfile('elite'), 'RichPlayer', 1600);
    assert.equal(smitingHighHp, false);
  });
});

test('Easy (novice) bots use protection prayers instead of returning early', (t) => {
  const D = Game.data();
  const prayers = D.prayers;
  const bot = { id: 'bot', name: 'Bot_Easy' };
  const target = { id: 'target', name: 'Opponent' };
  const active = new Set();

  const mock = {
    self: () => bot,
    name: (p) => p.name,
    worldCycle: () => 5,
    equipment: () => new Array(14).fill(null),
    inventory: () => [],
    healthRatio: () => 1,
    specialActive: () => false,
    specialQueued: () => false,
    attackReadyIn: () => true,
    weaponInterface: (p) => (p === target ? 'SHORTBOW' : 'SCIMITAR'),
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    spellbook: () => 'normal',
    target: () => target,
    attacker: () => target,
    canPray: () => true,
    prayerActive: (_p, id) => active.has(id),
    prayersOn: () => {
      const arr = [];
      for (const id of active) arr[id] = true;
      return arr;
    },
    wildernessHotspots: () => [],
    membersWorld: () => true,
    membersArea: () => false,
  };

  t.mock.method(PvpEffects, 'prayerOn', (_p, id) => active.add(id));
  t.mock.method(PvpEffects, 'prayerOff', (_p, id) => active.delete(id));
  t.mock.method(Math, 'random', () => 0.99);

  const node = new PvpCombatExecutionNode({ getProfile: (s) => getPvpProfile(s.pvp.profileId) });
  const state = { pvp: { profileId: 'novice', hotspotId: null } };

  withMockEnv({ server: mock }, () => {
    const reviewed = node.reviewPrayers(bot, state, target, 1000, getPvpProfile('easy'));
    assert.equal(reviewed, true);
    assert.equal(active.has(prayers.PROTECT_FROM_MISSILES), true, 'Easy bot must pray Protect from Missiles against bow');
  });
});

test('PvpJumpKilledTargetNode never calls teleblocked(target) and tracks TB cooldown safely', (t) => {
  const bot = { id: 'bot', name: 'Bot_Vet' };
  const target = { id: 'target', name: 'Runner' };
  const casts = [];

  const mock = {
    self: () => bot,
    name: (p) => p.name,
    spellbook: () => 'normal',
    canCast: () => true,
    teleblocked: (p) => {
      if (p !== bot) throw new Error('teleblocked is own-player only');
      return false;
    },
  };

  t.mock.method(PvpEffects, 'castOn', (_p, tgt, spell) => casts.push([tgt.name, spell]));

  const node = new PvpJumpKilledTargetNode({});
  const state = { pvp: { profileId: 'veteran' } };

  withMockEnv({ server: mock }, () => {
    const first = node.tryOpenWithTeleblock(bot, state, target, 10_000);
    assert.equal(first, true);
    assert.deepEqual(casts, [['Runner', 'Teleblock']]);

    const second = node.tryOpenWithTeleblock(bot, state, target, 20_000);
    assert.equal(second, false);
    assert.equal(casts.length, 1);
  });
});

test('EatFoodActionNode: triple eat, spec-threat safe HP, and brew restore even after HP recovers', (t) => {
  const D = Game.data();
  const sharkId = D.items.SHARK;
  const brewId = D.items.SARADOMIN_BREW_4_;
  const restoreId = D.items.SUPER_RESTORE_4_;
  const karamId = D.items.COOKED_KARAMBWAN;
  const agsId = D.items.ARMADYL_GODSWORD;

  const bot = { id: 'bot', name: 'Bot_Elite' };
  const opp = { id: 'opp', name: 'Opp' };
  let botHp = 35;
  let botAtt = 99;
  let oppWeaponId = agsId;
  const inv = [
    { id: sharkId, amount: 1 },
    { id: brewId, amount: 1 },
    { id: karamId, amount: 1 },
    { id: restoreId, amount: 1 },
  ];
  const consumed = [];

  const mock = {
    self: () => bot,
    name: (p) => p.name,
    online: () => true,
    busy: () => false,
    dying: () => false,
    worldCycle: () => 20,
    level: (_p, stat) => (stat === 'hitpoints' ? botHp : stat === 'attack' ? botAtt : 99),
    maxLevel: () => 99,
    hitpoints: () => botHp,
    inventory: () => inv,
    equipment: (p) => {
      const eq = new Array(14).fill(null);
      if (p === opp && oppWeaponId > 0) eq[D.slots.weapon] = { id: oppWeaponId, amount: 1 };
      return eq;
    },
    attacker: () => opp,
    target: () => opp,
    timerActive: () => false,
    log: () => {},
  };

  t.mock.method(PvpEffects, 'itemAction', (_p, itemId, slot) => {
    consumed.push(itemId);
    inv[slot] = null;
    if (itemId === sharkId) botHp += 20;
    if (itemId === brewId) { botHp += 16; botAtt = 80; }
    if (itemId === karamId) botHp += 18;
    if (itemId === restoreId) botAtt = 99;
    return true;
  });
  t.mock.method(Math, 'random', () => 0.01);

  const state = { mode: 'pvp', pvp: { profileId: 'elite', kitId: 'tribrid_main', targetPlayer: opp } };
  const statesByName = new Map([['Bot_Elite', state]]);
  const eatNode = new EatFoodActionNode(statesByName, {}, {});

  withMockEnv({
    server: mock,
    dataOverrides: {
      isFood: (id) => id === sharkId || id === karamId,
      isComboFood: (id) => id === karamId,
      foodBite: (id) => (id === sharkId ? { food: { heal: 20 }, bite: 0 } : id === karamId ? { food: { heal: 18 }, bite: 0 } : null),
      eatDelay: () => 3,
      potionName: (id) => (id === brewId ? 'Saradomin brew' : id === restoreId ? 'Super restore' : null),
    },
  }, () => {
    // At 35/99 HP vs AGS, Elite triple eats: Shark -> Saradomin brew -> Karambwan in one tick!
    const res1 = eatNode.tick({ player: bot, state, nowMs: 1000 });
    assert.equal(res1, 'success');
    assert.deepEqual(consumed, [sharkId, brewId, karamId]);
    assert.equal(state.pvp.brewsSinceRestore, 1);
    assert.equal(botHp, 89);

    // HP is 89/99 (safe!), but attack is drained to 80 from the brew -> must still sip Super Restore!
    const res2 = eatNode.tick({ player: bot, state, nowMs: 1600 });
    assert.equal(res2, 'success');
    assert.equal(consumed[3], restoreId);
    assert.equal(state.pvp.brewsSinceRestore, 0);
    assert.equal(botAtt, 99);

    // Spec-threat threshold check: 78/99 HP (78.8%) is safe vs whip (62%) but eats vs AGS (82%)
    botHp = 78;
    inv[0] = { id: sharkId, amount: 1 };
    oppWeaponId = D.items.ABYSSAL_WHIP;
    const resNoThreat = eatNode.tick({ player: bot, state, nowMs: 2200 });
    assert.equal(resNoThreat, 'failure', '78% HP is safe vs whip');

    oppWeaponId = agsId;
    const resSpecThreat = eatNode.tick({ player: bot, state, nowMs: 2800 });
    assert.equal(resSpecThreat, 'success', '78% HP must eat vs AGS spec threat (82% threshold)');
  });
});

test('PvpController.tickSupport reviews overhead prayers on eating ticks', (t) => {
  const bot = { id: 'bot', name: 'Bot_EatPray' };
  const target = { id: 'target', name: 'Opp' };
  const state = { mode: 'pvp', pvp: { profileId: 'elite', targetPlayer: target, targetUsername: 'Opp' } };
  const statesByName = new Map([['Bot_EatPray', state]]);
  const controller = new PvpController(statesByName, {}, { behaviorMode: { PVP: 'pvp', ROAMING: 'roaming' } });

  let prayerReviewed = false;
  t.mock.method(controller.defensiveActionNode, 'tick', () => ({ handled: false }));
  t.mock.method(controller.eatFoodActionNode, 'tick', () => 'success');
  t.mock.method(controller.validateEngagementNode, 'retaliate', () => {});
  t.mock.method(controller.combatExecutionNode, 'reviewPrayers', () => { prayerReviewed = true; return true; });

  const mock = {
    self: () => bot,
    name: (p) => p.name,
    online: () => true,
    healthRatio: () => 1,
    attacker: () => target,
    target: () => target,
    dying: () => false,
    busy: () => false,
  };

  withMockEnv({ server: mock }, () => {
    const out = controller.tickSupport({ player: bot, state, nowMs: 5000 });
    assert.equal(out.skip, true);
    assert.equal(prayerReviewed, true, 'overhead prayers must still be reviewed on eating ticks');
  });
});

test('equipStyleGear respects maxGearSwitches cap, equipTankGear swaps defence, and fake switches do not crash', (t) => {
  const realD = Game.data();
  const slots = realD.slots;
  const rcb = realD.items.RUNE_CROSSBOW;
  const whip = realD.items.ABYSSAL_WHIP;
  const mTop = realD.items.MYSTIC_ROBE_TOP;
  const mBot = realD.items.MYSTIC_ROBE_BOTTOM;
  const book = realD.items.UNHOLY_BOOK;
  const dBody = realD.items.BLACK_D_HIDE_BODY;
  const dChaps = realD.items.BLACK_D_HIDE_CHAPS;

  const itemDefs = new Map([
    [rcb, { id: rcb, equipSlot: slots.weapon, twoHanded: false, weaponInterface: 'CROSSBOW', bonuses: [0,0,0,0,90,0,0,0,0,0,0,0,0] }],
    [whip, { id: whip, equipSlot: slots.weapon, twoHanded: false, weaponInterface: 'WHIP', bonuses: [0,82,0,0,0,0,0,0,0,0,82,0,0] }],
    [mTop, { id: mTop, equipSlot: slots.body, bonuses: [0,0,0,20,0,0,0,0,20,0,0,0,0] }],
    [mBot, { id: mBot, equipSlot: slots.legs, bonuses: [0,0,0,15,0,0,0,0,15,0,0,0,0] }],
    [book, { id: book, equipSlot: slots.shield, bonuses: [8,8,8,8,8,0,0,0,0,0,0,0,0] }],
    [dBody, { id: dBody, equipSlot: slots.body, bonuses: [0,0,0,-15,30,55,47,60,50,55,0,0,0] }],
    [dChaps, { id: dChaps, equipSlot: slots.legs, bonuses: [0,0,0,-10,17,31,25,33,28,31,0,0,0] }],
  ]);

  const bot = { id: 'bot', name: 'Bot_Switch' };
  const target = { id: 'target', name: 'Opp' };

  const eq = new Array(14).fill(null);
  eq[slots.weapon] = { id: rcb, amount: 1 };
  const inv = [
    { id: whip, amount: 1 },
    { id: mTop, amount: 1 },
    { id: mBot, amount: 1 },
    { id: book, amount: 1 },
    { id: dBody, amount: 1 },
    { id: dChaps, amount: 1 },
  ];

  const equippedIds = [];
  const mock = {
    self: () => bot,
    name: (p) => p.name,
    worldCycle: () => 15,
    equipment: () => eq,
    inventory: () => inv,
    canWear: () => true,
    weaponInterface: () => 'CROSSBOW',
    castingSpell: () => null,
    autocastSpell: () => null,
    staffEquipped: () => false,
    specialActive: () => false,
    attackDelay: () => 2,
    spellbook: () => 'ancient',
  };

  t.mock.method(PvpEffects, 'equip', (_p, id, slot) => {
    equippedIds.push(id);
    const itemDef = itemDefs.get(id);
    const eqSlot = itemDef.equipSlot;
    const prev = eq[eqSlot];
    eq[eqSlot] = { id, amount: 1 };
    inv[slot] = prev ?? null;
  });

  withMockEnv({
    server: mock,
    dataOverrides: { item: (id) => itemDefs.get(id) ?? { id, equipSlot: -1, bonuses: [] } },
  }, () => {
    equipStyleGear(bot, 'magic', { maxSwitches: 2, alreadySwitched: 1 });
    assert.equal(equippedIds.length, 1, 'maxGearSwitches=2 with weapon already switched equips at most 1 armor piece');

    const beforeTank = equippedIds.length;
    const tanked = equipTankGear(bot, { maxSwitches: 3 });
    assert.equal(tanked, true);
    assert.ok(equippedIds.length > beforeTank);

    t.mock.method(Math, 'random', () => 0.01);
    const state = { pvp: { profileId: 'elite' } };
    const faked = maybeDoBetweenHitActions(bot, state, target, getPvpProfile('elite'), 5000);
    assert.equal(faked, true);
    assert.equal(state.pvp.fakeSwitchActive, true);
  });
});

test('Gmaul follow-up stack chains after a primary spec and pressure spec tracks damage taken', (t) => {
  const realD = Game.data();
  const gmaulId = COMBAT_ITEM_IDS.oneTickWeapon;
  const agsId = realD.items.ARMADYL_GODSWORD;
  const gmaulSpec = { style: 'melee', drain: 50, strengthMultiplier: 1, finisherDamageMultiplier: 1 };

  const bot = { id: 'bot', name: 'Bot_Oda' };
  const target = { id: 'target', name: 'Opp' };

  const eq = new Array(14).fill(null);
  eq[realD.slots.weapon] = { id: agsId, amount: 1 };
  const inv = [{ id: gmaulId, amount: 1 }];
  let specEnergy = 50;
  let specActive = false;
  const specClicks = [];

  const mock = {
    self: () => bot,
    name: (p) => p.name,
    equipment: () => eq,
    inventory: () => inv,
    canWear: () => true,
    healthRatio: () => 0.4,
    hitpoints: () => 40,
    maxLevel: () => 99,
    specialEnergy: () => specEnergy,
    specialActive: () => specActive,
    specialQueued: () => false,
    special: () => (eq[realD.slots.weapon]?.id === gmaulId ? gmaulSpec : null),
    prayerActive: () => false,
    location: (p) => (p === bot ? { x: 3090, y: 3525, z: 0 } : { x: 3091, y: 3525, z: 0 }),
    client: () => ({ sendSetAutocast: () => {} }),
  };

  t.mock.method(PvpEffects, 'equip', (_p, id, slot) => {
    eq[realD.slots.weapon] = { id, amount: 1 };
    inv[slot] = null;
  });
  t.mock.method(PvpEffects, 'specialAttack', () => {
    specClicks.push(eq[realD.slots.weapon].id);
    specActive = true;
    specEnergy -= 50;
  });
  t.mock.method(Math, 'random', () => 0.01);

  const state = { pvp: { profileId: 'elite', lastDamageTakenAt: 9000 } };

  withMockEnv({
    server: mock,
    dataOverrides: {
      special: (id) => (id === gmaulId ? gmaulSpec : null),
      item: (id) => ({ id, equipSlot: realD.slots.weapon, twoHanded: true, bonuses: [] }),
    },
  }, () => {
    assert.equal(shouldPressureSpec(bot, state, getPvpProfile('elite'), 10_000), true);
    assert.equal(shouldPressureSpec(bot, state, getPvpProfile('elite'), 20_000), false, 'stale damage window expires');

    const stacked = tryGmaulFollowUpStack(bot, state, target, getPvpProfile('elite'), 10_000);
    assert.equal(stacked, true);
    assert.deepEqual(specClicks, [gmaulId]);
    assert.equal(state.pvp.lastGmaulStackAt, 10_000);
  });
});

test('FreezeMemory tracks exact OSRS freeze durations (8 / 16 / 24 / 32 ticks) and 5-tick immunity', () => {
  FreezeMemory.reset();
  const target = { name: 'FrozenTarget' };
  let isFrozen = true;

  const mock = {
    name: (p) => p.name,
    frozen: () => isFrozen,
  };

  withMockEnv({ server: mock }, () => {
    const cases = [
      ['Bind', 8],
      ['Ice Rush', 8],
      ['Snare', 16],
      ['Ice Burst', 16],
      ['Entangle', 24],
      ['Ice Blitz', 24],
      ['Ice Barrage', 32],
    ];
    for (const [spell, ticks] of cases) {
      FreezeMemory.reset();
      isFrozen = true;
      FreezeMemory.recordFreeze(target, spell, 1000);
      assert.equal(FreezeMemory.freezeTicksLeft(target, 1000), ticks, `${spell} should start at ${ticks} ticks`);
      assert.equal(FreezeMemory.freezeTicksLeft(target, 1000 + 3 * 600), ticks - 3);
    }

    isFrozen = false;
    assert.equal(FreezeMemory.freezeImmune(target, 20_000), true);
    assert.equal(FreezeMemory.freezeImmune(target, 20_000 + 4 * 600), true);
    assert.equal(FreezeMemory.freezeImmune(target, 20_000 + 5 * 600), false);
  });
});
