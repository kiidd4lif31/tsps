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
    this.items = new Map(); // id -> amount (for stackable) or slots array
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
  let location = { x: 3089, y: 3502, z: 0, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
  let poison = 6;
  let venom = 8;
  let skull = 100;
  let runEnergy = 25;
  let spec = 10;
  let hp = 99;
  let prayer = 99;
  let combatResetCount = 0;

  return {
    username: name,
    messages,
    inv,
    equip,
    bank,
    isPlayer: () => true,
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
      reset: () => { combatResetCount++; },
      getResetCount: () => combatResetCount,
    }),
    getMovementQueue: () => ({ setBlockMovement: () => {} }),
    getSkillManager: () => ({
      getMaxLevel: () => 99,
      getCurrentLevel: (s) => (s === "HP" ? hp : prayer),
      setCurrentLevel: (s, v) => { if (s === "HP") hp = v; else prayer = v; },
    }),
    getPacketSender: () => ({
      sendVarbit: () => {},
      sendInterface: () => {},
      sendString: () => {},
      sendConfig: () => {},
      sendClientScript: () => {},
      sendInterfaceDisplayState: () => {},
      sendUrlOpen: () => {},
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
    onCommand: () => {},
    onCanTeleport: () => {},
    onCanBank: () => {},
    onCanBankItem: () => {},
    onCanTrade: () => {},
    onCanShop: () => {},
    onItemDropPolicy: () => {},
    onGroundItemPickup: () => {},
    onPlayerHitModify: () => {},
    onCanAttack: () => {},
    onNpcDeath: () => {},
    onShouldDropItemsOnDeath: () => {},
    onPlayerDeath: () => {},
    onPlayerLogin: () => {},
    onPlayerLogout: () => {},
    onPlayerDisconnect: () => {},
    onServerShutdown: () => {},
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
      playerSpawnTile: () => ({ getX: () => baseX + 36, getY: () => baseY + 8, getZ: () => 0 }),
      bossSpawnTile: () => ({ getX: () => baseX + 36, getY: () => baseY + 20, getZ: () => 0 }),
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
    const flags = new Set();
    const npc = {
      id,
      x, y, z,
      unique,
      getId: () => id,
      setMaxHitpoints: (v) => { maxHp = v; },
      getMaxHitpoints: () => maxHp,
      setHitpoints: (v) => { hp = v; },
      getHitpoints: () => hp,
      setFlag: (f) => flags.add(f),
      hasFlag: (f) => flags.has(f),
      setArea: () => {},
      getCombat: () => ({ attack: () => {}, reset: () => {} }),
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

test("wave roster has 10 unique custom NPC IDs, monotonic scaling, capped endless rewards & milestone boxes", () => {
  assert.equal(BossRush.WAVE_ROSTER.length, 10);
  const ids = new Set(BossRush.WAVE_ROSTER.map((b) => b.id));
  assert.equal(ids.size, 10, "all 10 custom NPC IDs unique");
  for (const id of ids) {
    assert.ok(id >= 50030 && id <= 50039, "custom NPC IDs in 50030..50039");
  }

  // Monotonic multipliers and capped runaway
  let prevHpMult = 0;
  let prevDmgMult = 0;
  for (let w = 1; w <= 60; w++) {
    const hm = BossRush.hpMultiplierForWave(w);
    const dm = BossRush.damageMultiplierForWave(w);
    assert.ok(hm >= prevHpMult, "HP multiplier monotonic at wave " + w);
    assert.ok(dm >= prevDmgMult, "damage multiplier monotonic at wave " + w);
    assert.ok(hm <= BossRush.MAX_HP_MULTIPLIER, "HP multiplier capped");
    assert.ok(dm <= BossRush.MAX_DAMAGE_MULTIPLIER, "damage multiplier capped");
    prevHpMult = hm;
    prevDmgMult = dm;
  }

  // Wave 1..10 cumulative gp = 11,500,000 gp
  let cumGp = 0;
  for (let w = 1; w <= 10; w++) cumGp += BossRush.gpRewardForWave(w);
  assert.equal(cumGp, 11_500_000);

  // Endless gp caps at ENDLESS_GP_CAP
  assert.equal(BossRush.gpRewardForWave(11), 2_500_000);
  assert.equal(BossRush.gpRewardForWave(50), BossRush.ENDLESS_GP_CAP);

  // Milestone boxes
  assert.deepEqual(BossRush.boxRewardsForWave(3), [{ id: BossRush.SLAYER_CASKET_ID, amount: 1 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(5), [{ id: BossRush.BOSS_MYSTERY_BOX_ID, amount: 1 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(7), [{ id: BossRush.SUPERIOR_SLAYER_BOX_ID, amount: 1 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(10), [{ id: BossRush.BOSS_MYSTERY_BOX_ID, amount: 2 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(15), [{ id: BossRush.BOSS_MYSTERY_BOX_ID, amount: 1 }]);
  assert.deepEqual(BossRush.boxRewardsForWave(12), []);

  // Wave 11 cycles back to Giant Mole (Tier 2) with higher HP than Wave 1
  const w1 = BossRush.bossForWave(1);
  const w11 = BossRush.bossForWave(11);
  assert.equal(w11.id, w1.id);
  assert.equal(w11.cycle, 1);
  assert.ok(w11.scaledHp > w1.scaledHp);
  assert.ok(w11.scaledMaxHit > w1.scaledMaxHit);
});

test("anti-exploit guards block bank, GE, trade, shop, teleport, drop, pickup & commands inside Boss Rush", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const p = makeFakePlayer("Val");
  const fakeApi = makeFakeApi([p]);
  BossRush._test.attach(fakeApi);
  const destroyed = [];
  const spawned = [];
  BossRush._test.setHooks({
    createArea: makeFakeAreaFactory(destroyed),
    spawnNpc: makeFakeNpcSpawner(spawned),
  });

  const started = BossRush.startRun(p);
  assert.equal(started.ok, true);
  assert.equal(BossRush.isInBossRush(p), true);

  const bankEv = { player: p, allow: null };
  BossRush._test.guardBank(bankEv);
  assert.equal(bankEv.allow, false);

  const tradeEv = { player: p, target: makeFakePlayer("Alt"), allow: null };
  BossRush._test.guardTrade(tradeEv);
  assert.equal(tradeEv.allow, false);

  const shopEv = { player: p, shopId: 1, allow: null };
  BossRush._test.guardShop(shopEv);
  assert.equal(shopEv.allow, false);

  const tpEv = { player: p, allow: null };
  BossRush._test.guardTeleport(tpEv);
  assert.equal(tpEv.allow, false);

  const dropEv = { player: p, allow: null, handled: false, suppressDefaultDrop: false };
  BossRush._test.guardDropItem(dropEv);
  assert.equal(dropEv.allow, false);
  assert.equal(dropEv.handled, true);

  assert.equal(BossRush._test.guardGroundPickup({ player: p }), true);

  for (const cmd of ["bank", "ge", "home", "tele", "trade"]) {
    const cmdEv = { player: p, command: cmd, handled: false };
    BossRush._test.guardBlockedCommands(cmdEv);
    assert.equal(cmdEv.handled, true, "::" + cmd + " blocked inside Boss Rush");
  }

  // Cleanup on shutdown
  BossRush._test.onShutdown();
  assert.equal(BossRush.isInBossRush(p), false);
  assert.equal(destroyed.length, 1);
});

test("full progression Wave 1 -> Wave 3 -> Cashout pays 100% pot cleanly and destroys instance", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const p = makeFakePlayer("Val");
  const fakeApi = makeFakeApi([p]);
  BossRush._test.attach(fakeApi);
  let clock = 10_000;
  BossRush._test.setNow(() => clock);
  const destroyed = [];
  const spawned = [];
  BossRush._test.setHooks({
    createArea: makeFakeAreaFactory(destroyed),
    spawnNpc: makeFakeNpcSpawner(spawned),
  });

  const startRes = BossRush.startRun(p);
  assert.equal(startRes.ok, true);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].id, 50030);
  assert.equal(spawned[0].hasFlag("combat:no-retreat"), true);

  // Clear Wave 1 (5s)
  clock += 5_000;
  BossRush._test.onBossKilled(startRes.run, spawned[0]);
  assert.equal(startRes.run.phase, "intermission");
  assert.equal(startRes.run.pot.gp, 250_000);
  assert.equal(fakeApi.prompts.length, 1, "intermission chatbox prompt shown");

  // Intermission invulnerability
  let dmg = 25;
  BossRush._test.guardIntermissionHit({ player: p, hit: { setTotalDamage: (v) => { dmg = v; } } });
  assert.equal(dmg, 0, "intermission zeroes incoming damage");

  // Continue Wave 2
  const next2 = BossRush.continueNextWave(p);
  assert.equal(next2.ok, true);
  assert.equal(next2.wave, 2);
  clock += 7_000;
  BossRush._test.onBossKilled(startRes.run, spawned[1]);

  // Continue Wave 3 (awards 1x Slayer casket 50008)
  const next3 = BossRush.continueNextWave(p);
  assert.equal(next3.ok, true);
  clock += 8_000;
  BossRush._test.onBossKilled(startRes.run, spawned[2]);

  // Cash out for 100%: 250k + 400k + 600k = 1,250,000 gp + 1x Slayer casket (50008)
  const cashRes = BossRush.cashoutRun(p);
  assert.equal(cashRes.ok, true);
  assert.equal(cashRes.wavesCleared, 3);
  assert.equal(cashRes.elapsedMs, 20_000);
  assert.equal(p.inv.getAmount(995), 1_250_000);
  assert.equal(p.inv.getAmount(BossRush.SLAYER_CASKET_ID), 1);
  assert.equal(p.getLocation().getX(), 3089);
  assert.equal(p.getLocation().getY(), 3502);
  assert.equal(destroyed.length, 1, "instance destroyed on cashout");
  assert.equal(BossRush.isInBossRush(p), false);

  const st = BossRush.getState(p);
  assert.equal(st.bestWave, 3);
  assert.equal(st.bestWaveTimeMs, 20_000);
  assert.equal(st.bestCashoutGp, 1_250_000);
  assert.equal(st.totalRuns, 1);
});

test("safe death keeps 100% worn & inventory items, protects HCIM status, restores player to Edgeville, and keeps 50% pot", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const hcim = makeFakePlayer("HardcoreVal", {
    mode: "hardcore",
    initialEquip: [[11832, 1], [11834, 1]], // Bandos chestplate + tassets
    initialInv: [[385, 10]], // Sharks
  });
  const fakeApi = makeFakeApi([hcim]);
  // Wire real Hardcore.Ironman.js listener onto fakeApi to prove HCIM status survives!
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
  });

  const { run } = BossRush.startRun(hcim);
  // Clear Wave 1 (250k) & Wave 2 (400k) -> pot = 650k
  clock += 4_000;
  BossRush._test.onBossKilled(run, spawned[0]);
  BossRush.continueNextWave(hcim);
  clock += 6_000;
  BossRush._test.onBossKilled(run, spawned[1]);
  BossRush.continueNextWave(hcim);

  // Simulate PlayerDeathTask sequence:
  // 1) onShouldDropItemsOnDeath -> shouldDrop = false
  const shouldDropEvent = { player: hcim, killer: null, shouldDrop: null };
  if (BossRush.isInBossRush(shouldDropEvent.player)) shouldDropEvent.shouldDrop = false;
  assert.equal(shouldDropEvent.shouldDrop, false);

  // 2) onPlayerDeath -> Boss Rush safe death handler
  const handled = BossRush.handleSafeDeath(hcim);
  assert.equal(handled, true);

  // 3) player:died fires with itemsLost: false -> Hardcore.Ironman must NOT downgrade HCIM!
  fakeApi.emitCustomEvent("player:died", { player: hcim, killer: null, itemsLost: false });
  assert.equal(hcim.getAttribute("ironman:mode"), "hardcore", "HCIM status 100% preserved!");

  // Verify 100% gear & inventory kept + 50% pot paid (325,000 gp)
  assert.equal(hcim.equip.getAmount(11832), 1, "Bandos chestplate kept");
  assert.equal(hcim.equip.getAmount(11834), 1, "Bandos tassets kept");
  assert.equal(hcim.inv.getAmount(385), 10, "Sharks kept");
  assert.equal(hcim.inv.getAmount(995), 325_000, "50% of 650k pot kept on death");

  // Restored & returned to Edgeville
  assert.equal(hcim.getLocation().getX(), 3089);
  assert.equal(hcim.getLocation().getY(), 3502);
  assert.equal(hcim.getPoisonDamage(), 0);
  assert.equal(hcim.getVenomDamage(), 0);
  assert.equal(hcim.getSkullTimer(), 0);
  assert.equal(hcim.getRunEnergy(), 100);
  assert.equal(destroyed.length, 1);
});

test("logout/disconnect returns player to Edgeville and persists 50% forfeit claim (no combat-log cheese)", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  const p = makeFakePlayer("DCPlayer");
  const fakeApi = makeFakeApi([p]);
  BossRush._test.attach(fakeApi);
  let clock = 100_000;
  BossRush._test.setNow(() => clock);
  const destroyed = [];
  const spawned = [];
  BossRush._test.setHooks({
    createArea: makeFakeAreaFactory(destroyed),
    spawnNpc: makeFakeNpcSpawner(spawned),
  });

  const { run } = BossRush.startRun(p);
  clock += 3_000;
  BossRush._test.onBossKilled(run, spawned[0]); // 250k gp
  BossRush.continueNextWave(p);

  // Disconnect mid-Wave 2
  BossRush.handleDisconnectOrLogout(p, "disconnect");
  assert.equal(BossRush.isInBossRush(p), false);
  assert.equal(destroyed.length, 1);
  assert.equal(p.getLocation().getX(), 3089);
  assert.equal(p.getLocation().getY(), 3502);

  // 50% of 250k = 125k queued in pendingClaim (not lost, and not 100%)
  const st = BossRush.getState(p);
  assert.equal(st.pendingClaim.gp, 125_000);
  assert.equal(p.inv.getAmount(995), 0);

  // Claim on next login via ::bossrush claim
  const claimRes = BossRush.claimPendingRewards(p);
  assert.equal(claimRes.ok, true);
  assert.equal(p.inv.getAmount(995), 125_000);
  assert.equal(BossRush.getState(p).pendingClaim.gp, 0);
});

test("full inventory + bank overflow persists pendingClaim across save/reload and ::bossrush claim delivers later", () => {
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH ? true : undefined);
  // UIM with 0 free inventory slots (cannot use bank either)
  const uim = makeFakePlayer("UimVal", { mode: "ultimate", invSlots: 0 });
  const fakeApi = makeFakeApi([uim]);
  BossRush._test.attach(fakeApi);

  const st = BossRush.getState(uim);
  const payout = BossRush._test.payoutPot(uim, st, {
    gp: 500_000,
    boxes: { [BossRush.BOSS_MYSTERY_BOX_ID]: 2 },
  });
  BossRush.saveState(uim, st);

  assert.equal(payout.hasOverflow, true);
  assert.equal(BossRush.getState(uim).pendingClaim.gp, 500_000);
  assert.equal(BossRush.getState(uim).pendingClaim.boxes[String(BossRush.BOSS_MYSTERY_BOX_ID)], 2);

  // Simulate save/reload into a fresh player with free inventory slots
  const reloaded = makeFakePlayer("UimVal", {
    mode: "ultimate",
    invSlots: 10,
    attributes: uim.getAllAttributes(),
  });
  const claim = BossRush.claimPendingRewards(reloaded);
  assert.equal(claim.ok, true);
  assert.equal(reloaded.inv.getAmount(995), 500_000);
  assert.equal(reloaded.inv.getAmount(BossRush.BOSS_MYSTERY_BOX_ID), 2);
  assert.equal(BossRush.getState(reloaded).pendingClaim.gp, 0);
});

test("leaderboard ranks by bestWave DESC then bestWaveTimeMs ASC across online + offline SQLite saves", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-val-boss-rush-"));
  const dbPath = path.join(tmpDir, "players.sqlite");
  try {
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const ins = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-23T08:00:00.000Z";
    ins.run("slow10", JSON.stringify({
      username: "Slow10",
      attributes: { "val:bossRush": { bestWave: 10, bestWaveTimeMs: 420_000, totalRuns: 2, totalWavesCleared: 18, bestCashoutGp: 11_500_000 } },
    }), at);
    ins.run("fast10", JSON.stringify({
      username: "Fast10",
      attributes: { "val:bossRush": { bestWave: 10, bestWaveTimeMs: 310_000, totalRuns: 3, totalWavesCleared: 25, bestCashoutGp: 11_500_000 } },
    }), at);
    ins.run("zero", JSON.stringify({
      username: "Zero",
      attributes: { "val:bossRush": { bestWave: 0, bestWaveTimeMs: 0, totalRuns: 1, totalWavesCleared: 0, bestCashoutGp: 0 } },
    }), at);
    db.close();

    // Online player with Wave 14 beats offline Wave 10s
    const onlineChamp = makeFakePlayer("Champ14", {
      attributes: { "val:bossRush": { bestWave: 14, bestWaveTimeMs: 600_000, totalRuns: 5, totalWavesCleared: 50, bestCashoutGp: 22_000_000 } },
    });
    const fakeApi = makeFakeApi([onlineChamp]);
    BossRush._test.attach(fakeApi);
    BossRush._test.setDbPath(dbPath);

    const lb = BossRush.getLeaderboardEntries({ limit: 10 });
    assert.deepEqual(lb.map((e) => e.name), ["Champ14", "Fast10", "Slow10"]);
    assert.equal(lb[0].rank, 1);
    assert.equal(lb[1].rank, 2);
    assert.equal(lb[2].rank, 3);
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
