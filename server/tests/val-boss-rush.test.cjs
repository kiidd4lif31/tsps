"use strict";
// Run after `yarn build`: node --test tests/val-boss-rush.test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test, beforeEach, afterEach } = require("node:test");

const BossRush = require("../plugins/world/ValBossRush.plugin");
const HiscoresCmd = require("../plugins/commands/HiscoresCommand.plugin");
const HardcoreIronman = require("../plugins/modes/ironman/Hardcore.Ironman");
const CommonIronman = require("../plugins/modes/ironman/Common.Ironman");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

// ---- Test Doubles --------------------------------------------------------------------------------

class FakeItem {
  constructor(id, amount = 1) {
    this.id = id;
    this.amount = amount;
  }
  getId() { return this.id; }
  getAmount() { return this.amount; }
}

class FakeContainer {
  constructor(capacity = 28, stackAll = false) {
    this.capacity = capacity;
    this.stackAll = stackAll;
    this.slots = [];
  }
  getFreeSlots() {
    return Math.max(0, this.capacity - this.slots.length);
  }
  getAmount(id) {
    let total = 0;
    for (const s of this.slots) if (s.id === id) total += s.amount;
    return total;
  }
  containsNumber(id) {
    return this.getAmount(id) > 0;
  }
  addItem(item) {
    return this.add(item);
  }
  add(item) {
    const id = item.getId();
    const amt = item.getAmount();
    const stackable = this.stackAll || id === 995 || id === 13204;
    if (stackable) {
      const existing = this.slots.find((s) => s.id === id);
      if (existing) {
        existing.amount += amt;
        return;
      }
    }
    if (this.getFreeSlots() <= 0) throw new Error("Container full");
    this.slots.push({ id, amount: amt });
  }
  refreshItems() {}
}

function makeFakePlayer(name, opts = {}) {
  const attrs = { ...(opts.attributes ?? {}) };
  if (opts.mode) attrs["ironman:mode"] = opts.mode;
  const inv = new FakeContainer(opts.invSlots ?? 28, false);
  const equip = new FakeContainer(14, false);
  const bank = new FakeContainer(opts.bankSlots ?? 200, true);
  if (opts.initialInv) {
    for (const [id, amt] of opts.initialInv) inv.add(new FakeItem(id, amt));
  }
  if (opts.initialEquip) {
    for (const [id, amt] of opts.initialEquip) equip.add(new FakeItem(id, amt));
  }
  const messages = [];
  const playerOptions = [];
  const urlsOpened = [];
  const startLoc = opts.loc ?? { x: 3089, y: 3502, z: 0 };
  let location = { x: startLoc.x, y: startLoc.y, z: startLoc.z ?? 0, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
  let poison = 6;
  let venom = 8;
  let skull = 100;
  let runEnergy = 25;
  let spec = 10;
  let hp = 99;
  let prayer = 99;

  return {
    username: name,
    messages,
    playerOptions,
    urlsOpened,
    inv,
    equip,
    bank,
    isPlayer: () => true,
    isRegistered: () => true,
    getUsername: () => name,
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    getAllAttributes: () => ({ ...attrs }),
    getInventory: () => inv,
    getEquipment: () => equip,
    getBank: () => bank,
    sendMessage: (m) => messages.push(String(m)),
    moveTo: (loc) => { location = { x: loc.getX(), y: loc.getY(), z: loc.getZ(), getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } }; },
    setLocation: (loc) => { location = { x: loc.getX(), y: loc.getY(), z: loc.getZ(), getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } }; },
    getLocation: () => location,
    isDying: () => false,
    isDyingReturn: () => false,
    isDyingFunction: () => false,
    getHitpoints: () => hp,
    setPoisonDamage: (v) => { poison = v; },
    getPoisonDamage: () => poison,
    setVenomDamage: (v) => { venom = v; },
    getVenomDamage: () => venom,
    setSkullTimer: (v) => { skull = v; },
    getSkullTimer: () => skull,
    setRunEnergy: (v) => { runEnergy = v; },
    getRunEnergy: () => runEnergy,
    setSpecialPercentage: (v) => { spec = v; },
    getSpecialPercentage: () => spec,
    resetAttributes: () => { hp = 99; prayer = 99; },
    setUntargetable: () => {},
    getWildernessLevel: () => opts.wildy ?? 0,
    getPrivateArea: () => opts.privateArea ?? null,
    getCombat: () => ({
      inCombat: () => opts.inCombat ?? false,
      reset: () => {},
    }),
    getMovementQueue: () => ({ setBlockMovement: () => {} }),
    getSkillManager: () => ({
      getMaxLevel: () => 99,
      getCurrentLevel: (s) => (s === "HP" ? hp : prayer),
      setCurrentLevel: (s, v) => { if (s === "HP") hp = v; else prayer = v; },
    }),
    getPacketSender: () => ({
      sendPlayerOption: (slot, opt, prio) => { playerOptions.push({ slot, opt, prio }); },
      sendVarbit: () => {},
      sendInterface: () => {},
      sendString: () => {},
      sendConfig: () => {},
      sendClientScript: () => {},
      sendInterfaceDisplayState: () => {},
      sendUrlOpen: (u) => { urlsOpened.push(u); },
    }),
  };
}

function makeFakeApi(onlinePlayers = []) {
  const customEvents = new Map();
  const prompts = [];
  const removedNpcs = [];
  const savedEvents = [];
  const core = {
    Item: FakeItem,
    Skill: { HITPOINTS: "HP", PRAYER: "PRAYER" },
    PlayerRights: { NONE: 0, ADMINISTRATOR: 3 },
    Location: class FakeLocation {
      constructor(x, y, z = 0) { this.x = x; this.y = y; this.z = z; }
      getX() { return this.x; }
      getY() { return this.y; }
      getZ() { return this.z; }
      clone() { return new core.Location(this.x, this.y, this.z); }
    },
    World: {
      getPlayers: () => onlinePlayers,
      getPlayerByName: (n) => onlinePlayers.find((p) => p.username.toLowerCase() === String(n).toLowerCase()) ?? null,
      getRemoveNPCQueue: () => removedNpcs,
    },
    ItemDefinition: {
      forId: (id) => ({ isStackable: () => id === 995 || id === 13204 }),
    },
  };
  return {
    core,
    prompts,
    removedNpcs,
    savedEvents,
    persistAttribute: () => {},
    registerCommand: () => {},
    registerNpcCombatMethodProvider: () => {},
    onCustomEvent: (name, fn) => {
      if (!customEvents.has(name)) customEvents.set(name, []);
      customEvents.get(name).push(fn);
    },
    emitCustomEvent: (name, payload) => {
      if (name === "persistence:save") savedEvents.push(payload);
      if (name === "ironman:mode" && payload?.player) {
        payload.mode = payload.player.getAttribute("ironman:mode") ?? "none";
      }
      for (const fn of customEvents.get(name) ?? []) fn(payload);
    },
    sendMultiChatboxPrompt: (player, title, ...rest) => {
      prompts.push({ player, title, rest });
      return true;
    },
  };
}

function makeFakeAreaFactory(destroyedAreas) {
  let seq = 0;
  return (run) => {
    const id = ++seq;
    const baseX = 8192 + id * 224;
    const baseY = 1600;
    const npcs = new Set();
    let destroyed = false;
    return {
      id,
      run,
      baseX,
      baseY,
      npcs,
      get destroyed() { return destroyed; },
      isDestroyed: () => destroyed,
      playerSpawnTile: (idx = 0) => ({ getX: () => baseX + (idx === 1 ? 35 : 36), getY: () => baseY + 8, getZ: () => 0 }),
      bossSpawnTile: () => ({ getX: () => baseX + 36, getY: () => baseY + 20, getZ: () => 0 }),
      ropeTile: () => ({ getX: () => baseX + 37, getY: () => baseY + 9, getZ: () => 0 }),
      add: (e) => { if (e && !e.isPlayer?.()) npcs.add(e); },
      remove: (e) => { npcs.delete(e); },
      destroy: () => {
        destroyed = true;
        npcs.clear();
        destroyedAreas.push(id);
      },
    };
  };
}

function makeFakeNpcSpawner(spawned) {
  return ({ id, x, y, z, unique, bossInfo }) => {
    let maxHp = bossInfo.scaledHp;
    let hp = bossInfo.scaledHp;
    let target = null;
    const flags = new Set();
    const npc = {
      id, x, y, z, unique,
      getId: () => id,
      setMaxHitpoints: (v) => { maxHp = v; },
      getMaxHitpoints: () => maxHp,
      setHitpoints: (v) => { hp = v; },
      getHitpoints: () => hp,
      setFlag: (f) => flags.add(f),
      hasFlag: (f) => flags.has(f),
      setArea: () => {},
      getTarget: () => target,
      getCombat: () => ({ attack: (t) => { target = t; }, reset: () => { target = null; } }),
    };
    spawned.push(npc);
    return npc;
  };
}

const origGetPluginConfig = PluginManager.getPluginConfig;

beforeEach(() => {
  BossRush._test.resetState();
  BossRush._test.setDbPath(path.join(os.tmpdir(), "nonexistent-boss-rush-db-" + Date.now() + ".sqlite"));
});

afterEach(() => {
  BossRush._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

// ---- Tests ---------------------------------------------------------------------------------------

test("configDeclaration passes PluginManager validateDeclaration with zero warnings", () => {
  const decl = BossRush.config[BossRush.SWITCH];
  assert.ok(decl, "config declaration exists for Val:bossRush");
  const problems = validateDeclaration(BossRush.SWITCH, decl);
  assert.deepEqual(problems, [], "zero PluginManager config declaration warnings");
});

test("Val:bossRush switch is OFF under node --test when unset, and explicit boolean wins", () => {
  PluginManager.getPluginConfig = () => undefined;
  assert.equal(BossRush.isEnabled(), false, "OFF under node --test when unset");

  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  assert.equal(BossRush.isEnabled(), true, "explicit true turns ON");

  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? false : undefined);
  assert.equal(BossRush.isEnabled(), false, "explicit false turns OFF");
});

test("Wave 5+ gold curve totals 20.3m gp for Waves 1..10, endless caps at 10m/wave, duo HP scales 1.65x", () => {
  assert.deepEqual(BossRush.WAVE_GP_REWARDS, [
    250_000, 400_000, 600_000, 800_000,
    1_500_000, 2_000_000, 2_500_000, 3_250_000, 4_000_000, 5_000_000,
  ]);
  let cumGp = 0;
  for (let w = 1; w <= 10; w++) cumGp += BossRush.gpRewardForWave(w);
  assert.equal(cumGp, 20_300_000, "Waves 1..10 cumulative gp = 20,300,000");

  assert.equal(BossRush.gpRewardForWave(11), 5_500_000);
  assert.equal(BossRush.gpRewardForWave(15), 7_500_000);
  assert.equal(BossRush.gpRewardForWave(20), 10_000_000);
  assert.equal(BossRush.gpRewardForWave(50), 10_000_000, "endless gp caps at 10m/wave");

  // Milestone boxes preserved
  assert.deepEqual(BossRush.boxRewardsForWave(3), [{ id: BossRush.SLAYER_CASKET_ID, amount: 1 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(5), [{ id: BossRush.BOSS_MYSTERY_BOX_ID, amount: 1 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(7), [{ id: BossRush.SUPERIOR_SLAYER_BOX_ID, amount: 1 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(10), [{ id: BossRush.BOSS_MYSTERY_BOX_ID, amount: 2 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(15), [{ id: BossRush.BOSS_MYSTERY_BOX_ID, amount: 1 }]);

  // Duo HP scaling
  const soloW1 = BossRush.bossForWave(1, 1);
  const duoW1 = BossRush.bossForWave(1, 2);
  assert.equal(duoW1.scaledHp, Math.round(soloW1.baseHp * BossRush.DUO_HP_MULTIPLIER));
  assert.equal(duoW1.scaledMaxHit, soloW1.scaledMaxHit);
});

test("Hub teleport, Hub objects, banking ALLOWED in Hub / BLOCKED in arena, right-click option ONLY in Hub", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const p = makeFakePlayer("Val");
  const fakeApi = makeFakeApi([p]);
  BossRush._test.attach(fakeApi);
  const spawnedObjects = [];
  const destroyed = [];
  const spawnedNpcs = [];
  BossRush._test.setHooks({
    spawnObject: (o) => spawnedObjects.push(o),
    createArea: makeFakeAreaFactory(destroyed),
    spawnNpc: makeFakeNpcSpawner(spawnedNpcs),
  });

  // ::bossrush teleports to Hub and spawns Hub objects
  BossRush._test.handleCommand({ player: p, parts: ["bossrush"] });
  assert.equal(p.getLocation().getX(), BossRush.HUB_SPAWN.x);
  assert.equal(p.getLocation().getY(), BossRush.HUB_SPAWN.y);
  assert.equal(BossRush.isInHub(p), true);
  assert.deepEqual(
    spawnedObjects.map((o) => o.id),
    [BossRush.HUB_ENTRY_PORTAL_ID, BossRush.HUB_BANK_CHEST_ID, BossRush.HUB_LEADERBOARD_ID, BossRush.HUB_EXIT_PORTAL_ID]
  );

  // Right-click option set in Hub
  assert.deepEqual(p.playerOptions.at(-1), { slot: 4, opt: "Boss Rush Invite", prio: false });

  // Banking ALLOWED in Hub!
  const hubBankEv = { player: p, allow: null };
  BossRush._test.guardBank(hubBankEv);
  assert.equal(hubBankEv.allow, null, "banking NOT blocked in Hub");

  // Click Entry Portal -> enters arena, clears right-click option, spawns Escape Rope
  BossRush._test.handleObjectInteraction({ player: p, objectId: BossRush.HUB_ENTRY_PORTAL_ID, option: 1 });
  assert.equal(BossRush.isInBossRush(p), true);
  assert.deepEqual(p.playerOptions.at(-1), { slot: 4, opt: "null", prio: false }, "right-click option cleared inside arena");
  assert.equal(spawnedObjects.at(-1).id, BossRush.ARENA_ESCAPE_ROPE_ID, "Escape rope spawned inside arena");

  // Banking & teleports BLOCKED inside arena
  const arenaBankEv = { player: p, allow: null };
  BossRush._test.guardBank(arenaBankEv);
  assert.equal(arenaBankEv.allow, false, "banking blocked inside arena");

  const arenaTpEv = { player: p, allow: null };
  BossRush._test.guardTeleport(arenaTpEv);
  assert.equal(arenaTpEv.allow, false);

  // Leave arena -> returns to Hub & restores right-click option
  BossRush.leaveRun(p);
  assert.equal(p.getLocation().getX(), BossRush.HUB_SPAWN.x);
  assert.equal(p.getLocation().getY(), BossRush.HUB_SPAWN.y);
  assert.deepEqual(p.playerOptions.at(-1), { slot: 4, opt: "Boss Rush Invite", prio: false });

  // Click Edgeville Exit Portal -> returns to Edgeville & clears right-click option
  BossRush._test.handleObjectInteraction({ player: p, objectId: BossRush.HUB_EXIT_PORTAL_ID, option: 1 });
  assert.equal(p.getLocation().getX(), BossRush.EDGEVILLE_HOME.x);
  assert.equal(p.getLocation().getY(), BossRush.EDGEVILLE_HOME.y);
  assert.deepEqual(p.playerOptions.at(-1), { slot: 4, opt: "null", prio: false }, "right-click option cleared leaving Hub");
});

test("Clickable Escape Rope: left-click Cash-out pays 100% in intermission; right-click Leave prompts forfeit (50% pot) mid-wave", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const p = makeFakePlayer("RopeVal", { loc: BossRush.HUB_SPAWN });
  const fakeApi = makeFakeApi([p]);
  BossRush._test.attach(fakeApi);
  let clock = 10_000;
  BossRush._test.setNow(() => clock);
  const destroyed = [];
  const spawned = [];
  BossRush._test.setHooks({
    createArea: makeFakeAreaFactory(destroyed),
    spawnNpc: makeFakeNpcSpawner(spawned),
    spawnObject: () => {},
  });

  const { run } = BossRush.startRun(p);
  clock += 5_000;
  BossRush._test.onBossKilled(run, spawned[0]); // 250k gp in pot, intermission

  // (intermission left-click Cash-out is covered by the Cash-out / Leave test below)

  // Advance to Wave 2 (fighting)
  BossRush.continueNextWave(p);
  BossRush._test.handleObjectInteraction({ player: p, objectId: BossRush.ARENA_ESCAPE_ROPE_ID, clickType: 2, option: "leave" });
  const forfeitPrompt = fakeApi.prompts.at(-1);
  assert.match(forfeitPrompt.title, /Forfeit Boss Rush\? Keep 100% gear & 50% pot/);

  // Confirm "Yes, climb out to Hub" (callback is index 1 of rest)
  forfeitPrompt.rest[1]();
  assert.equal(BossRush.isInBossRush(p), false);
  assert.equal(p.getLocation().getX(), BossRush.HUB_SPAWN.x);
  assert.equal(p.getLocation().getY(), BossRush.HUB_SPAWN.y);
  assert.equal(p.inv.getAmount(995), 125_000, "50% of 250k pot kept on rope forfeit");
  assert.equal(destroyed.length, 1);
});

test("Duo mode: right-click invite -> accept -> shared arena -> independent intermission cashout/continue -> solo continuation", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const p1 = makeFakePlayer("Val", { loc: BossRush.HUB_SPAWN });
  const p2 = makeFakePlayer("Partner", { loc: BossRush.HUB_SPAWN });
  const fakeApi = makeFakeApi([p1, p2]);
  BossRush._test.attach(fakeApi);
  let clock = 20_000;
  BossRush._test.setNow(() => clock);
  const destroyed = [];
  const spawned = [];
  BossRush._test.setHooks({
    createArea: makeFakeAreaFactory(destroyed),
    spawnNpc: makeFakeNpcSpawner(spawned),
    spawnObject: () => {},
  });

  // Right-click invite in Hub (slot 4)
  const rcEv = { player: p1, target: p2, option: 4, handled: false };
  BossRush._test.handleHubRightClickOption(rcEv);
  assert.equal(rcEv.handled, true);
  assert.equal(fakeApi.prompts.length, 1, "partner receives clickable duo invite prompt");

  // Accept invite
  const acc = BossRush.acceptInvite(p2);
  assert.equal(acc.ok, true);
  assert.equal(BossRush.partyOf(p1).members.length, 2);

  // Non-leader cannot start
  assert.equal(BossRush.startRun(p2).ok, false);

  // Leader starts -> BOTH enter the SAME instance with 1.65x Duo HP
  const started = BossRush.startRun(p1);
  assert.equal(started.ok, true);
  assert.equal(BossRush.activeRunOf(p1), BossRush.activeRunOf(p2));
  assert.equal(spawned[0].getMaxHitpoints(), Math.round(220 * 1.65), "Duo boss HP scaled by 1.65x");

  // Clear Wave 1 -> both get 250k in their own independent pots
  clock += 6_000;
  BossRush._test.onBossKilled(started.run, spawned[0]);

  // Partner cashes out 100% to Hub while Val clicks Continue!
  const p1Cont = BossRush.continueNextWave(p1);
  assert.equal(p1Cont.waiting, true, "waits while partner decides");

  const p2Cash = BossRush.cashoutRun(p2);
  assert.equal(p2Cash.ok, true);
  assert.equal(p2.inv.getAmount(995), 250_000, "partner gets 100% of Wave 1 pot");
  assert.equal(p2.getLocation().getX(), BossRush.HUB_SPAWN.x);
  assert.equal(BossRush.isInBossRush(p2), false);

  // Since p1 was already ready, Wave 2 spawns immediately for p1 SOLO (1.0x HP)!
  assert.equal(BossRush.isInBossRush(p1), true);
  assert.equal(started.run.currentWave, 2);
  assert.equal(spawned.length, 2);
  assert.equal(spawned[1].getMaxHitpoints(), BossRush.bossForWave(2, 1).scaledHp, "Wave 2 scales back to solo HP");
  assert.equal(destroyed.length, 0, "instance stays alive while p1 continues");

  // p1 clears Wave 2 and cashes out 100% (250k + 400k = 650k)
  clock += 8_000;
  BossRush._test.onBossKilled(started.run, spawned[1]);
  const p1Cash = BossRush.cashoutRun(p1);
  assert.equal(p1Cash.ok, true);
  assert.equal(p1.inv.getAmount(995), 650_000);
  assert.equal(destroyed.length, 1, "instance destroyed when last player exits");

  // Both players recorded Duo Wave 1 record with each other as partner
  assert.equal(BossRush.getState(p1).duoBestWave, 1);
  assert.equal(BossRush.getState(p1).duoBestPartner, "Partner");
  assert.equal(BossRush.getState(p2).duoBestWave, 1);
  assert.equal(BossRush.getState(p2).duoBestPartner, "Val");
});

test("Duo single-player safe death keeps HCIM status, 100% gear & 50% pot to Hub while partner continues fighting", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const hcim = makeFakePlayer("HardcoreVal", {
    mode: "hardcore",
    loc: BossRush.HUB_SPAWN,
    initialEquip: [[11832, 1], [11834, 1]],
    initialInv: [[385, 10]],
  });
  const partner = makeFakePlayer("DuoMate", { loc: BossRush.HUB_SPAWN });
  const fakeApi = makeFakeApi([hcim, partner]);
  CommonIronman.init(fakeApi);
  HardcoreIronman(fakeApi);
  BossRush._test.attach(fakeApi);
  let clock = 50_000;
  BossRush._test.setNow(() => clock);
  const destroyed = [];
  const spawned = [];
  BossRush._test.setHooks({
    createArea: makeFakeAreaFactory(destroyed),
    spawnNpc: makeFakeNpcSpawner(spawned),
    spawnObject: () => {},
  });

  BossRush.inviteToParty(hcim, partner);
  BossRush.acceptInvite(partner);
  const { run } = BossRush.startRun(hcim);

  // Clear Wave 1 (250k each), both continue to Wave 2
  clock += 5_000;
  BossRush._test.onBossKilled(run, spawned[0]);
  BossRush.continueNextWave(hcim);
  BossRush.continueNextWave(partner);

  // HCIM dies mid-Wave 2
  BossRush.handleSafeDeath(hcim);
  fakeApi.emitCustomEvent("player:died", { player: hcim, killer: null, itemsLost: false });

  // HCIM is safe in Hub with 100% gear, HCIM preserved, 50% of 250k = 125k
  assert.equal(hcim.getAttribute("ironman:mode"), "hardcore", "HCIM status preserved!");
  assert.equal(hcim.equip.getAmount(11832), 1);
  assert.equal(hcim.inv.getAmount(385), 10);
  assert.equal(hcim.inv.getAmount(995), 125_000);
  assert.equal(hcim.getLocation().getX(), BossRush.HUB_SPAWN.x);
  assert.equal(hcim.getPoisonDamage(), 0);

  // Partner stays alive in arena and boss retargets them immediately!
  assert.equal(BossRush.isInBossRush(partner), true);
  assert.equal(spawned[1].getTarget(), partner, "boss retargets surviving partner");
  assert.equal(destroyed.length, 0);

  // Partner disconnects -> instance tears down & 50% (125k) goes to pendingClaim
  BossRush.handleDisconnectOrLogout(partner, "disconnect");
  assert.equal(destroyed.length, 1);
  assert.equal(BossRush.getState(partner).pendingClaim.gp, 125_000);
});

test("full inventory + bank overflow persists pendingClaim across save/reload and ::bossrush claim delivers later", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const uim = makeFakePlayer("UimVal", { mode: "ultimate", invSlots: 0 });
  const fakeApi = makeFakeApi([uim]);
  BossRush._test.attach(fakeApi);

  const st = BossRush.getState(uim);
  const payout = BossRush._test.payoutPot(uim, st, {
    gp: 1_500_000,
    boxes: { [BossRush.BOSS_MYSTERY_BOX_ID]: 2 },
  });
  BossRush.saveState(uim, st);

  assert.equal(payout.hasOverflow, true);
  assert.equal(BossRush.getState(uim).pendingClaim.gp, 1_500_000);

  const reloaded = makeFakePlayer("UimVal", { mode: "ultimate", invSlots: 10, attributes: uim.getAllAttributes() });
  const claim = BossRush.claimPendingRewards(reloaded);
  assert.equal(claim.ok, true);
  assert.equal(reloaded.inv.getAmount(995), 1_500_000);
  assert.equal(reloaded.inv.getAmount(BossRush.BOSS_MYSTERY_BOX_ID), 2);
  assert.equal(BossRush.getState(reloaded).pendingClaim.gp, 0);
});

test("Solo & Duo leaderboards rank by bestWave DESC then bestWaveTimeMs ASC across online + offline SQLite saves", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-val-boss-rush-"));
  const dbPath = path.join(tmpDir, "players.sqlite");
  try {
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const ins = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-23T08:00:00.000Z";
    ins.run("slow10", JSON.stringify({
      username: "Slow10",
      attributes: { "val:bossRush": { bestWave: 10, bestWaveTimeMs: 420_000, duoBestWave: 8, duoBestWaveTimeMs: 300_000, duoBestPartner: "Buddy" } },
    }), at);
    ins.run("fast10", JSON.stringify({
      username: "Fast10",
      attributes: { "val:bossRush": { bestWave: 10, bestWaveTimeMs: 310_000, duoBestWave: 12, duoBestWaveTimeMs: 450_000, duoBestPartner: "Ace" } },
    }), at);
    db.close();

    const onlineChamp = makeFakePlayer("Champ14", {
      attributes: { "val:bossRush": { bestWave: 14, bestWaveTimeMs: 600_000, duoBestWave: 12, duoBestWaveTimeMs: 400_000, duoBestPartner: "Val" } },
    });
    BossRush._test.attach(makeFakeApi([onlineChamp]));
    BossRush._test.setDbPath(dbPath);

    const soloLb = BossRush.getLeaderboardEntries({ limit: 10, type: "solo" });
    assert.deepEqual(soloLb.map((e) => e.name), ["Champ14", "Fast10", "Slow10"]);

    const duoLb = BossRush.getLeaderboardEntries({ limit: 10, type: "duo" });
    assert.deepEqual(duoLb.map((e) => e.name), ["Champ14", "Fast10", "Slow10"]);
    assert.equal(duoLb[0].partner, "Val");
    assert.equal(duoLb[1].partner, "Ace");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("::hiscores bossrush and ::hiscores br open /hiscores/#view=boss-rush", () => {
  const opened = [];
  const player = {
    getPacketSender: () => ({ sendUrlOpen: (u) => opened.push(u) }),
    sendMessage: () => {},
  };
  HiscoresCmd._test.hiscores({ player, parts: ["hiscores", "bossrush"] });
  HiscoresCmd._test.hiscores({ player, parts: ["hiscores", "br"] });
  assert.deepEqual(opened, ["/hiscores/#view=boss-rush", "/hiscores/#view=boss-rush"]);
});

test("Escape Rope 65009 stands inside the KBD lair beside spawn, has Cash-out (left) / Leave (right), and both options behave safely", async () => {
  const { Server } = require("../dist/Server");
  Server.installProductionPathResolver();
  const { CachePipeline } = require("../dist/game/cache/CachePipeline");
  const { RegionManager } = require("../dist/game/collision/RegionManager");
  const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
  const { Location } = require("../dist/game/model/Location");
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  RegionManager.init();

  // --- placement on the real template (source region 280,584: x2240.., y4672..)
  const T = BossRush.ARENA_TEMPLATE ?? BossRush._test.ARENA_TEMPLATE;
  assert.ok(T, "arena template exported");
  assert.deepEqual([T.ropeLocalX, T.ropeLocalY], [37, 9]);
  const world = (lx, ly) => [T.sourceChunkX * 8 + lx, T.sourceChunkY * 8 + ly];
  const open = (lx, ly) => { const [x, y] = world(lx, ly); return !RegionManager.blocked(new Location(x, y, 0), null); };
  assert.equal(open(36, 5), false, "old rope tile local (36, 5) is outside the lair wall");
  for (const [n, lx, ly] of [["rope", 37, 9], ["player", 36, 8], ["partner", 35, 8], ["boss", 36, 20]]) {
    assert.equal(open(lx, ly), true, n + " tile open inside the lair");
  }
  assert.ok(!(T.ropeLocalX === T.playerLocalX && T.ropeLocalY === T.playerLocalY), "rope not on spawn");
  assert.ok(Math.max(Math.abs(T.ropeLocalX - T.playerLocalX), Math.abs(T.ropeLocalY - T.playerLocalY)) <= 2, "rope beside spawn");
  const [px, py] = world(36, 8);
  const [rx, ry] = world(37, 9);
  assert.equal(RegionManager.canMove(px, py, rx, ry, 0, 1, 1, null) || !RegionManager.blocked(new Location(rx, ry, 0), null), true);
  const base = CacheDefinitions.getObject(3832);
  assert.equal(base.clipType, 0, "3832 Rope never blocks its tile");
  assert.equal(base.sizeX, 1);
  assert.equal(base.sizeY, 1);

  // --- behaviour
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  BossRush._test.attach({ core: PluginManager.getCoreApi() });
  BossRush._test.registerDefinitions();
  const def = CacheDefinitions.getObject(BossRush.ARENA_ESCAPE_ROPE_ID);
  assert.deepEqual(def.actions.filter(Boolean), ["Cash-out", "Leave"]);

  const setup = (name) => {
    const p = makeFakePlayer(name, { loc: BossRush.HUB_SPAWN });
    const fakeApi = makeFakeApi([p]);
    BossRush._test.attach(fakeApi);
    let clock = 10_000;
    BossRush._test.setNow(() => clock);
    const spawnedObjects = [];
    const spawned = [];
    BossRush._test.setHooks({ createArea: makeFakeAreaFactory([]), spawnNpc: makeFakeNpcSpawner(spawned), spawnObject: (o) => spawnedObjects.push(o) });
    const { run } = BossRush.startRun(p);
    const rope = spawnedObjects.find((o) => o.id === BossRush.ARENA_ESCAPE_ROPE_ID);
    assert.ok(rope, "rope spawned");
    const area = BossRush._test.activeRunOf?.(p)?.area ?? run.area;
    return { p, fakeApi, run, spawned, rope, tick: () => { clock += 5_000; } };
  };
  const click = (p, ev) => BossRush._test.handleObjectInteraction({ player: p, objectId: BossRush.ARENA_ESCAPE_ROPE_ID, ...ev });

  // Left-click Cash-out mid-wave: never forfeits
  {
    const { p, fakeApi } = setup("CashMid");
    const before = fakeApi.prompts.length;
    click(p, { clickType: 1, option: "cash-out" });
    assert.equal(BossRush.isInBossRush(p), true, "still in run");
    assert.equal(fakeApi.prompts.length, before, "no forfeit prompt");
    assert.match(p.messages.at(-1), /only Cash-out for 100% between waves.*Leave/);
    // Right-click Leave mid-wave: forfeit confirmation, 50% kept
    click(p, { clickType: 2, option: "leave" });
    const fp = fakeApi.prompts.at(-1);
    assert.match(fp.title, /Forfeit Boss Rush\? Keep 100% gear & 50% pot/);
    fp.rest[1]();
    assert.equal(BossRush.isInBossRush(p), false);
    assert.equal(p.getLocation().getX(), BossRush.HUB_SPAWN.x);
  }

  // Intermission: left-click Cash-out pays 100% to Hub
  {
    const { p, run, spawned, tick } = setup("CashInter");
    tick();
    BossRush._test.onBossKilled(run, spawned[0]);
    assert.equal(run.phase, "intermission");
    click(p, { clickType: 1, option: "cash-out" });
    assert.equal(BossRush.isInBossRush(p), false);
    assert.equal(p.getLocation().getX(), BossRush.HUB_SPAWN.x);
    assert.equal(p.inv.getAmount(995), 250_000, "100% of wave 1 pot");
  }

  // Intermission: right-click Leave pays 100% to Hub
  {
    const { p, run, spawned, tick } = setup("LeaveInter");
    tick();
    BossRush._test.onBossKilled(run, spawned[0]);
    click(p, { clickType: 2, option: "leave" });
    assert.equal(BossRush.isInBossRush(p), false);
    assert.equal(p.getLocation().getY(), BossRush.HUB_SPAWN.y);
    assert.equal(p.inv.getAmount(995), 250_000, "100% of wave 1 pot");
  }
});

test("Spiritual Fairy Tree / ::teleports lists Boss Rush Hub (Minigames) only while Val:bossRush is on, lands at (3327, 4755, 0), and updates the Hub right-click option", async () => {
  const { Server } = require("../dist/Server");
  Server.installProductionPathResolver();
  const { CachePipeline } = require("../dist/game/cache/CachePipeline");
  const { RegionManager } = require("../dist/game/collision/RegionManager");
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  RegionManager.init();

  const TeleportInterface = require("../plugins/interface/TeleportInterface.plugin");
  const D = require("../plugins/interface/teleportinterface/Destinations.TeleportInterface");
  const listed = () => D.DESTINATIONS.filter((d) => d.key === "boss-rush-hub");

  const teleports = [];
  const commands = new Map();
  const buttons = new Map();
  const customEvents = new Map();
  TeleportInterface.register({
    core: {
      ...PluginManager.getCoreApi(),
      TeleportHandler: {
        // Mirrors TeleportHandler.checkReqs -> destinationAllowed -> plugin onCanTeleport hooks.
        checkReqs: (player) => {
          const ev = { player, allow: null };
          BossRush._test.guardTeleport(ev);
          return ev.allow !== false;
        },
        teleport: (player, location, type) => { teleports.push({ location, type }); player.moveTo(location); },
      },
      DialogueChainBuilder: class { add() { return this; } },
      OptionDialogue: class { setTitle() { return this; } },
    },
    registerCustomInterface() {},
    persistAttribute() {},
    registerCommand: (name, handler) => commands.set(name, handler),
    onCustomEvent: (name, handler) => customEvents.set(name, handler),
    onInterfaceActionButton: (ids, handler) => ids.forEach((id) => buttons.set(id, handler)),
    emitCustomEvent: () => {},
  });

  const p = makeFakePlayer("TreeVal");
  let interfaceId = -1;
  const attrs = new Map();
  const texts = new Map();
  Object.assign(p, {
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    getInterfaceId: () => interfaceId,
    setInterfaceId: (id) => { interfaceId = id; },
    getDialogueManager: () => ({ startDialogues() {} }),
  });
  const sender = p.getPacketSender();
  p.getPacketSender = () => ({
    ...sender,
    sendSubInterface() { return this; },
    sendString(text, id) { texts.set(id, text); return this; },
    sendItemOnInterface() { return this; },
    clearItemOnInterface() { return this; },
    sendInterfaceDisplayState() { return this; },
    sendInterfaceRemoval() { return this; },
  });
  BossRush._test.attach(makeFakeApi([p]));
  BossRush._test.setHooks({ spawnObject: () => {}, createArea: makeFakeAreaFactory([]), spawnNpc: makeFakeNpcSpawner([]) });

  // Switch OFF (unset under node --test): no Boss Rush Hub destination
  PluginManager.getPluginConfig = () => undefined;
  BossRush.syncTeleportDestination();
  assert.equal(listed().length, 0, "switch off: no Boss Rush Hub destination");
  assert.equal(D.byKey("boss-rush-hub"), undefined);

  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? false : undefined);
  BossRush.syncTeleportDestination();
  assert.equal(listed().length, 0, "explicit false: no Boss Rush Hub destination");

  try {
    PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
    BossRush.syncTeleportDestination();
    BossRush.syncTeleportDestination();
    assert.equal(listed().length, 1, "added once");
    const d = listed()[0];
    assert.equal(d.name, "Boss Rush Hub");
    assert.equal(d.tab, "minigames");
    assert.equal(d.group, "Minigames");
    assert.deepEqual(d.tile, [3327, 4755, 0]);
    assert.equal(D.byKey("boss-rush-hub"), d);
    assert.equal(D.byId(d.id), d, "row click resolves");
    assert.ok((PluginManager.getCoreApi().CacheDefinitions.getObjId(d.icon) ?? -1) >= 0, "icon exists");
    const mini = JSON.stringify(D.layouts()[D.TAB_ORDER.indexOf("minigames")]);
    assert.ok(mini.includes(String(d.id)), "on the Minigames tab");
    const L = new (PluginManager.getCoreApi().Location)(3327, 4755, 0);
    assert.equal(RegionManager.blocked(L, null), false, "Hub landing is walkable");

    // The Spiritual Fairy Tree opens ::teleports through "teleports:open"
    customEvents.get("teleports:open")({ player: p });
    p.setAttribute("teleports:tab", "minigames");
    const { DATA_PART_COMPONENTS } = require("../plugins/interface/teleportinterface/Layout.TeleportInterface");
    const catalog = DATA_PART_COMPONENTS.flatMap((component) => JSON.parse(texts.get(TeleportInterface._test.uid(component)) ?? "[]"));
    assert.ok(catalog.some((row) => row.id === d.id && row.name === "Boss Rush Hub"), "tree/::teleports catalog lists Boss Rush Hub");

    // Click the row to teleport
    const { ROW_UIDS, OP } = TeleportInterface._test;
    buttons.get(ROW_UIDS[0])({ player: p, buttonId: ROW_UIDS[0], slot: d.id, opId: OP.TELEPORT });
    assert.equal(teleports.length, 1, "teleport started");
    assert.deepEqual([teleports[0].location.getX(), teleports[0].location.getY(), teleports[0].location.getZ()], [3327, 4755, 0]);
    assert.equal(BossRush.isInHub(p), true);
    BossRush._test.syncHubOption(p); // onPlayerLocationChange
    assert.deepEqual(p.playerOptions.at(-1), { slot: 4, opt: "Boss Rush Invite", prio: false }, "Hub invite option set on arrival");

    // Inside an active arena the same destination is refused
    const started = BossRush.startRun(p);
    assert.equal(started.ok, true);
    BossRush._test.syncHubOption(p);
    assert.deepEqual(p.playerOptions.at(-1), { slot: 4, opt: "null", prio: false }, "invite option cleared in arena");
    teleports.length = 0;
    buttons.get(ROW_UIDS[0])({ player: p, buttonId: ROW_UIDS[0], slot: d.id, opId: OP.TELEPORT });
    assert.equal(teleports.length, 0, "teleport to Hub refused inside an active Boss Rush arena");
    assert.equal(BossRush.isInBossRush(p), true);
    BossRush.leaveRun(p);
  } finally {
    PluginManager.getPluginConfig = () => undefined;
    BossRush.syncTeleportDestination();
  }
  assert.equal(listed().length, 0, "removed again when switched off");
});

test("WAVE_ROSTER attack animations never use death/fade animations (Sarachnis 8147/4410, Chaos Elemental 3146)", () => {
  const sarachnis = BossRush.WAVE_ROSTER.find((b) => b.id === 50032);
  const chaosEle = BossRush.WAVE_ROSTER.find((b) => b.id === 50033);
  assert.ok(sarachnis, "Sarachnis in WAVE_ROSTER");
  assert.ok(chaosEle, "Chaos Elemental in WAVE_ROSTER");
  assert.deepEqual(
    sarachnis.attacks.map((a) => a.anim),
    [8147, 4410],
    "Sarachnis uses melee 8147 and ranged 4410 (not death fade anim 8318)"
  );
  assert.deepEqual(
    chaosEle.attacks.map((a) => a.anim),
    [3146, 3146],
    "Chaos Elemental uses attack anim 3146 (not 669-tick death fade anim 3147)"
  );
  for (const boss of BossRush.WAVE_ROSTER) {
    for (const atk of boss.attacks) {
      assert.notEqual(atk.anim, 8318, boss.name + " must not use Sarachnis death anim 8318");
      assert.notEqual(atk.anim, 3147, boss.name + " must not use Chaos Elemental death anim 3147");
    }
  }
});

test("::bossrush cash-out / cash_out / cashout variants all cash out 100% during intermission and detach player area", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  for (const sub of ["cashout", "cash-out", "cash_out", "cash"]) {
    const p = makeFakePlayer("Cash_" + sub, { loc: BossRush.HUB_SPAWN });
    const removed = [];
    const fakeApi = makeFakeApi([p]);
    BossRush._test.attach(fakeApi);
    let clock = 10_000;
    BossRush._test.setNow(() => clock);
    const spawned = [];
    const baseFactory = makeFakeAreaFactory([]);
    BossRush._test.setHooks({
      createArea: (run) => {
        const a = baseFactory(run);
        const origRemove = a.remove.bind(a);
        a.remove = (e) => { removed.push(e); return origRemove(e); };
        return a;
      },
      spawnNpc: makeFakeNpcSpawner(spawned),
      spawnObject: () => {},
    });
    const { run } = BossRush.startRun(p);
    clock += 5_000;
    BossRush._test.onBossKilled(run, spawned[0]);
    const ev = { player: p, parts: ["bossrush", sub], handled: false };
    BossRush._test.handleCommand(ev);
    assert.equal(ev.handled, true, "::bossrush " + sub + " sets event.handled");
    assert.equal(BossRush.isInBossRush(p), false, "::bossrush " + sub + " exits run");
    assert.equal(p.inv.getAmount(995), 250_000, "::bossrush " + sub + " pays 100% pot");
    assert.equal(removed.includes(p), true, "detaches player from run.area on exit");
  }
});

test("Boss Rush Hard Mode has Val's approved 10-boss roster (50061..50070) and exact 3x GP & milestone box rewards", () => {
  const T = require("../plugins/world/ValBossRush.plugin");
  const expectedRoster = [
    "Vorkath", "Zulrah", "Cerberus", "Alchemical Hydra", "Phantom Muspah",
    "Araxxor", "Duke Sucellus", "The Leviathan", "Nex", "The Nightmare",
  ];
  assert.equal(T.HARD_WAVE_ROSTER.length, 10);
  assert.deepEqual(T.HARD_WAVE_ROSTER.map((b) => b.short), expectedRoster);
  assert.deepEqual(T.HARD_WAVE_ROSTER.map((b) => b.id), [50061, 50062, 50063, 50064, 50065, 50066, 50067, 50068, 50069, 50070]);

  // Exact 3x wave GP rewards summing to 60.9M
  const expectedGp = [750_000, 1_200_000, 1_800_000, 2_400_000, 4_500_000, 6_000_000, 7_500_000, 9_750_000, 12_000_000, 15_000_000];
  let totalGp = 0;
  for (let w = 1; w <= 10; w++) {
    assert.equal(T.gpRewardForWave(w, false, true), expectedGp[w - 1], `Hard wave ${w} GP`);
    assert.equal(T.gpRewardForWave(w, false, true), T.gpRewardForWave(w, false, false) * 3, `Hard wave ${w} is 3x normal`);
    totalGp += T.gpRewardForWave(w, false, true);
  }
  assert.equal(totalGp, 60_900_000, "full 10-wave hard cash-out is 60.9M");

  // Exact 3x milestone boxes: W3=3 Slayer caskets, W5=3 BMB, W7=3 Superior slayer, W10=6 BMB
  assert.deepEqual(T.boxRewardsForWave(3, true), [{ id: 50008, amount: 3 }]);
  assert.deepEqual(T.boxRewardsForWave(5, true), [{ id: 50007, amount: 3 }]);
  assert.deepEqual(T.boxRewardsForWave(7, true), [{ id: 50009, amount: 3 }]);
  assert.deepEqual(T.boxRewardsForWave(10, true), [{ id: 50007, amount: 6 }]);
  // Normal mode untouched
  assert.equal(T.bossForWave(1, 1, false).short, "Giant Mole");
  assert.equal(T.bossForWave(1, 1, true).short, "Vorkath");
});

test("Boss Rush supports up to 4 players in Normal and Hard mode with scaling, target switching, and resilient member exits", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  assert.equal(BossRush.MAX_PARTY_SIZE, 4);

  // Scaling check for 1..4 players
  const s1 = BossRush.bossForWave(1, 1, false);
  const s2 = BossRush.bossForWave(1, 2, false);
  const s3 = BossRush.bossForWave(1, 3, false);
  const s4 = BossRush.bossForWave(1, 4, false);
  assert.equal(s1.scaledHp, 220);
  assert.equal(s2.scaledHp, Math.round(220 * 1.65));
  assert.equal(s3.scaledHp, Math.round(220 * 2.3));
  assert.equal(s4.scaledHp, Math.round(220 * 2.95));
  assert.equal(s3.scaledMaxHit, Math.round(21 * 1.05));
  assert.equal(s4.scaledMaxHit, Math.round(21 * 1.1));

  // Sensible per-player GP scaling (no exploitable multiplication)
  assert.equal(BossRush.gpRewardForWave(1, 1, true), 750_000);
  assert.equal(BossRush.gpRewardForWave(1, 2, true), 750_000);
  assert.equal(BossRush.gpRewardForWave(1, 3, true), Math.floor(750_000 * 0.85));
  assert.equal(BossRush.gpRewardForWave(1, 4, true), Math.floor(750_000 * 0.75));

  // Form a 4-player party in the Hub; 5th invite rejected
  const hubLoc = { x: BossRush.HUB_SPAWN.x, y: BossRush.HUB_SPAWN.y, z: 0 };
  const p1 = makeFakePlayer("Leader", { loc: hubLoc });
  const p2 = makeFakePlayer("Mate2", { loc: hubLoc });
  const p3 = makeFakePlayer("Mate3", { loc: hubLoc });
  const p4 = makeFakePlayer("Mate4", { loc: hubLoc });
  const p5 = makeFakePlayer("Extra5", { loc: hubLoc });
  const fakeApi = makeFakeApi([p1, p2, p3, p4, p5]);
  const spawned = [];
  const areas = [];
  BossRush._test.attach(fakeApi);
  BossRush._test.setHooks({
    spawnObject: () => {},
    createArea: makeFakeAreaFactory(areas),
    spawnNpc: makeFakeNpcSpawner(spawned),
  });

  assert.equal(BossRush.inviteToParty(p1, p2).ok, true);
  assert.equal(BossRush.acceptInvite(p2).ok, true);
  assert.equal(BossRush.inviteToParty(p1, p3).ok, true);
  assert.equal(BossRush.acceptInvite(p3).ok, true);
  assert.equal(BossRush.inviteToParty(p1, p4).ok, true);
  assert.equal(BossRush.acceptInvite(p4).ok, true);
  assert.equal(BossRush.partyOf(p1).members.length, 4);

  const fifth = BossRush.inviteToParty(p1, p5);
  assert.equal(fifth.ok, false);
  assert.equal(fifth.reason, "party-full");

  // Start Hard Mode 4-player run
  const started = BossRush.startRun(p1, { hardMode: true });
  assert.equal(started.ok, true);
  const run = started.run;
  assert.equal(run.players.length, 4);
  assert.equal(run.hardMode, true);
  assert.equal(spawned[0].id, 50061, "Hard wave 1 Vorkath");
  assert.equal(spawned[0].__valBossRush.scaledHp, Math.round(450 * 2.95));

  // Member 4 dies safely mid-wave: run stays alive for p1, p2, p3
  assert.equal(BossRush.handleSafeDeath(p4), true);
  assert.equal(BossRush.isInBossRush(p4), false);
  assert.equal(run.ended, false);
  assert.equal(run.players.length, 3);

  // Member 3 disconnects mid-wave: run stays alive for p1, p2
  assert.equal(BossRush.handleDisconnectOrLogout(p3, "disconnect"), true);
  assert.equal(BossRush.isInBossRush(p3), false);
  assert.equal(run.ended, false);
  assert.equal(run.players.length, 2);

  // Boss dies -> intermission, p2 cashes out while p1 already marked ready -> auto-advances to wave 2!
  BossRush._test.onBossKilled(run, spawned[0]);
  assert.equal(run.phase, "intermission");
  assert.equal(BossRush.continueNextWave(p1).waiting, true);
  assert.equal(BossRush.cashoutRun(p2).ok, true);
  assert.equal(BossRush.isInBossRush(p2), false);
  assert.equal(run.ended, false);
  assert.equal(run.players.length, 1);
  assert.equal(run.phase, "fighting", "auto-advanced to wave 2 when partner cashed out");
  assert.equal(run.currentWave, 2);
});

test("Boss Rush excludes bots from wave rewards while allowing human teammates to earn normally", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const hubLoc = { x: BossRush.HUB_SPAWN.x, y: BossRush.HUB_SPAWN.y, z: 0 };
  const human = makeFakePlayer("HumanVal", { loc: hubLoc });
  const bot = makeFakePlayer("BotMate", { loc: hubLoc });
  bot.isPlayerBot = () => true;

  const fakeApi = makeFakeApi([human, bot]);
  const spawned = [];
  const areas = [];
  BossRush._test.attach(fakeApi);
  BossRush._test.setHooks({
    spawnObject: () => {},
    createArea: makeFakeAreaFactory(areas),
    spawnNpc: makeFakeNpcSpawner(spawned),
  });

  BossRush.inviteToParty(human, bot);
  BossRush.acceptInvite(bot);
  const { run } = BossRush.startRun(human, { hardMode: false });
  BossRush._test.onBossKilled(run, spawned[0]);
  assert.equal(run.potsByUser.get("humanval").gp, 250_000);
  assert.equal(run.potsByUser.get("botmate").gp, 0, "bot excluded from rewards");
});

test("Boss Rush signature attacks: config declaration, switch gating, all 20 bosses covered, dodgeable tiles & prayer check", () => {
  // Zero PluginManager warnings for Val:bossRushSignatures
  const decl = BossRush.config[BossRush.SIGNATURE_SWITCH];
  assert.ok(decl, "config declaration exists for Val:bossRushSignatures");
  assert.deepEqual(validateDeclaration(BossRush.SIGNATURE_SWITCH, decl), []);

  // Switch gating: OFF under node --test when unset; explicit boolean wins
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  assert.equal(BossRush.isSignaturesEnabled(), false);
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH || k === BossRush.SIGNATURE_SWITCH ? true : undefined);
  assert.equal(BossRush.isSignaturesEnabled(), true);
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : k === BossRush.SIGNATURE_SWITCH ? false : undefined);
  assert.equal(BossRush.isSignaturesEnabled(), false);

  // All 10 Hard bosses (50061..50070) and all 10 Normal bosses (50030..50039) have signature definitions
  for (const boss of [...BossRush.WAVE_ROSTER, ...BossRush.HARD_WAVE_ROSTER]) {
    const list = BossRush.BOSS_SIGNATURE_ATTACKS[boss.id];
    assert.ok(Array.isArray(list) && list.length >= 1, "missing signature for " + boss.name);
    for (const s of list) {
      assert.ok(s.anim > 0, "anim set for " + s.name);
      assert.ok(s.sound > 0, "sound set for " + s.name);
      assert.ok(s.windupTicks >= 2, "windupTicks >= 2 for " + s.name);
    }
  }

  // Test tile_aoe dodge vs hit on Hard Vorkath (50061)
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH || k === BossRush.SIGNATURE_SWITCH ? true : undefined);
  const hubLoc = { x: BossRush.HUB_SPAWN.x, y: BossRush.HUB_SPAWN.y, z: 0 };
  const pStay = makeFakePlayer("Stayer", { loc: hubLoc });
  const pDodge = makeFakePlayer("Dodger", { loc: hubLoc });
  let stayDmg = 0;
  let dodgeDmg = 0;
  pStay.decrementHealth = (d) => { stayDmg += d; };
  pDodge.decrementHealth = (d) => { dodgeDmg += d; };

  const fakeApi = makeFakeApi([pStay, pDodge]);
  const spawned = [];
  const areas = [];
  const scheduled = [];
  BossRush._test.attach(fakeApi);
  BossRush._test.setRng(() => 0); // pick first signature (High-Arc Fireball, cross)
  BossRush._test.setHooks({
    spawnObject: () => {},
    createArea: makeFakeAreaFactory(areas),
    spawnNpc: makeFakeNpcSpawner(spawned),
    scheduleTask: (_ticks, fn) => scheduled.push(fn),
  });

  BossRush.inviteToParty(pStay, pDodge);
  BossRush.acceptInvite(pDodge);
  const { run } = BossRush.startRun(pStay, { hardMode: true });
  const vorkathDef = BossRush.HARD_WAVE_ROSTER[0];
  const res = BossRush.triggerSignatureAttack(run, spawned[0], vorkathDef, pStay);
  assert.equal(res.kind, "tile_aoe");
  assert.ok(res.markedTiles.length >= 5);

  // pDodge steps far away before wind-up resolves; pStay stays on marked tile
  pDodge.moveTo({ getX: () => 50, getY: () => 50, getZ: () => 0 });
  assert.equal(scheduled.length, 1);
  scheduled[0]();
  assert.ok(stayDmg > 0, "player standing on marked tile takes damage");
  assert.equal(dodgeDmg, 0, "player who stepped off marked tile takes 0 damage");

  // Test prayer_check on Hard Cerberus (50063, Summoned Souls -> RANGED)
  BossRush._test.setRng(() => 0.9); // pick second signature (Summoned Souls, prayer_check RANGED)
  scheduled.length = 0;
  let prayDmg = 0;
  pStay.decrementHealth = (d) => { prayDmg += d; };
  pStay.isProtectingStyle = (style) => style === "RANGED";
  const cerbDef = BossRush.HARD_WAVE_ROSTER[2];
  const pRes = BossRush.triggerSignatureAttack(run, spawned[0], cerbDef, pStay);
  assert.equal(pRes.kind, "prayer_check");
  scheduled[0]();
  assert.equal(prayDmg, 0, "correct protection prayer blocks signature damage");

  // Without prayer -> takes damage
  scheduled.length = 0;
  pStay.isProtectingStyle = () => false;
  BossRush.triggerSignatureAttack(run, spawned[0], cerbDef, pStay);
  scheduled[0]();
  assert.ok(prayDmg > 0, "missing protection prayer takes signature damage");
});

test("Boss Rush between-wave upgrades & challenge picks: config, every 2 waves, group vote, timeout default, and Boss Token reward", () => {
  // Zero PluginManager warnings for Val:bossRushModifiers
  const decl = BossRush.config[BossRush.MODIFIER_SWITCH];
  assert.ok(decl, "config declaration exists for Val:bossRushModifiers");
  assert.deepEqual(validateDeclaration(BossRush.MODIFIER_SWITCH, decl), []);

  // Switch gating: OFF under node --test when unset; explicit boolean wins
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  assert.equal(BossRush.isModifiersEnabled(), false);
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH || k === BossRush.MODIFIER_SWITCH ? true : undefined);
  assert.equal(BossRush.isModifiersEnabled(), true);

  const hubLoc = { x: BossRush.HUB_SPAWN.x, y: BossRush.HUB_SPAWN.y, z: 0 };
  const p1 = makeFakePlayer("Vote1", { loc: hubLoc });
  const p2 = makeFakePlayer("Vote2", { loc: hubLoc });
  const fakeApi = makeFakeApi([p1, p2]);
  const spawned = [];
  const areas = [];
  BossRush._test.attach(fakeApi);
  BossRush._test.setRng(() => 0);
  BossRush._test.setHooks({
    spawnObject: () => {},
    createArea: makeFakeAreaFactory(areas),
    spawnNpc: makeFakeNpcSpawner(spawned),
  });

  BossRush.inviteToParty(p1, p2);
  BossRush.acceptInvite(p2);
  const { run } = BossRush.startRun(p1, { hardMode: false });

  // Wave 1 cleared -> NO modifier offer (every 2 waves)
  BossRush._test.onBossKilled(run, spawned[0]);
  assert.equal(run.modifierOffer, null);
  BossRush.continueNextWave(p1);
  BossRush.continueNextWave(p2);

  // Wave 2 cleared -> 3 choices offered (2 upgrades + 1 challenge)
  BossRush._test.onBossKilled(run, spawned[1]);
  assert.ok(run.modifierOffer, "offer opened after Wave 2");
  assert.equal(run.modifierOffer.choices.length, 3);
  assert.equal(run.modifierOffer.choices[2].kind, "challenge");

  // Both players vote for Option 3 (Challenge: Enraged Boss)
  assert.equal(BossRush.pickModifier(p1, 3).waiting, true);
  const voteRes = BossRush.pickModifier(p2, 3);
  assert.equal(voteRes.ok, true);
  assert.equal(voteRes.resolved.kind, "challenge");
  assert.ok(run.pendingChallenge, "challenge queued for Wave 3");

  // Start Wave 3 -> boss gets +25% HP from Enraged Boss challenge
  BossRush.continueNextWave(p1);
  BossRush.continueNextWave(p2);
  const baseW3 = BossRush.bossForWave(3, 2, false);
  assert.equal(spawned[2].__valBossRush.scaledHp, Math.round(baseW3.scaledHp * 1.25));

  // Clear Wave 3 -> human players receive +25 Boss Tokens (50052) in pot, GP stays exact
  const gpBefore = run.potsByUser.get("vote1").gp;
  BossRush._test.onBossKilled(run, spawned[2]);
  assert.equal(run.potsByUser.get("vote1").boxes["50052"], 6, "challenge awards +6 Boss Tokens");
  assert.equal(run.potsByUser.get("vote1").gp - gpBefore, BossRush.gpRewardForWave(3, 2, false), "GP payout unchanged");

  // Wave 4 cleared -> test timeout auto-defaults to Option 1 without stalling
  BossRush.continueNextWave(p1);
  BossRush.continueNextWave(p2);
  BossRush._test.onBossKilled(run, spawned[3]);
  assert.ok(run.modifierOffer, "offer opened after Wave 4");
  const expectedOpt1 = run.modifierOffer.choices[0].id;
  const timedOutChoice = BossRush.resolveModifierOffer(run, { timedOut: true });
  assert.equal(timedOutChoice.id, expectedOpt1, "timeout defaults to Option 1");
  assert.equal(BossRush.hasUpgrade(run, expectedOpt1), true);
  assert.equal(run.modifierOffer, null);
});

test("Boss Rush blocks late-joining an active run for free rewards", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const hubLoc = { x: BossRush.HUB_SPAWN.x, y: BossRush.HUB_SPAWN.y, z: 0 };
  const leader = makeFakePlayer("LateLeader", { loc: hubLoc });
  const late = makeFakePlayer("LateJoiner", { loc: hubLoc });
  const fakeApi = makeFakeApi([leader, late]);
  BossRush._test.attach(fakeApi);
  BossRush._test.setHooks({
    spawnObject: () => {},
    createArea: makeFakeAreaFactory([]),
    spawnNpc: makeFakeNpcSpawner([]),
  });

  // Invite before start, then leader starts solo -> late accept MUST fail
  BossRush.inviteToParty(leader, late);
  const started = BossRush.startRun(leader, { hardMode: false });
  assert.equal(started.ok, true);
  const lateAccept = BossRush.acceptInvite(late);
  assert.equal(lateAccept.ok, false, "cannot accept invite after leader entered active run");
  const lateInvite = BossRush.inviteToParty(leader, late);
  assert.equal(lateInvite.ok, false, "cannot invite while inside an active run");
});
