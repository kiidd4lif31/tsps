"use strict";
const assert = require("node:assert/strict"); const os = require("node:os"); const path = require("node:path"); const { test, beforeEach, afterEach } = require("node:test"); const BossRush = require("../plugins/world/ValBossRush.plugin"); const { PluginManager } = require("../dist/plugins/PluginManager");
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

const Vesta = require("../plugins/items/ValEmpoweredVesta.plugin");
const ID = 50062;
const origCfg = PluginManager.getPluginConfig;

function setupDrop(players, { vesta = true, rolls = [] } = {}) {
  PluginManager.getPluginConfig = (k) => {
    if (k === BossRush.SWITCH) return true;
    if (k === Vesta.SWITCH) return vesta;
    return undefined;
  };
  const world = [];
  const api = makeFakeApi(players);
  BossRush._test.attach(api);
  const spawned = [];
  BossRush._test.setHooks({ createArea: makeFakeAreaFactory([]), spawnNpc: makeFakeNpcSpawner(spawned), spawnObject: () => {} });
  const queue = [...rolls];
  BossRush._test.setRng(() => (queue.length ? queue.shift() : 0.99));
  return { spawned, world };
}

function clearWave(run, spawned) {
  BossRush._test.onBossKilled(run, run.bossNpc ?? spawned[spawned.length - 1]);
}

function advance(p) {
  return BossRush.continueNextWave(p);
}

function count(p) {
  return p.inv.getAmount(ID) + p.bank.getAmount(ID);
}

function playTo(run, spawned, players, wave) {
  // clears waves 1..wave-1 and advances to `wave`
  for (let w = 1; w < wave; w++) {
    clearWave(run, spawned);
    for (const p of players) BossRush.continueNextWave(p);
  }
}

beforeEach(() => {
  BossRush._test.resetState();
  BossRush._test.setDbPath(path.join(os.tmpdir(), "vesta-drop-" + Date.now() + Math.random() + ".sqlite"));
});
afterEach(() => {
  BossRush._test.resetState();
  PluginManager.getPluginConfig = origCfg;
});

test("hard mode wave 6 is Araxxor; normal mode wave 6 is not treated as the hard Araxxor wave", () => {
  assert.equal(BossRush._test.isHardAraxxorWave(6, true), true);
  assert.equal(BossRush._test.isHardAraxxorWave(16, true), true);
  assert.equal(BossRush._test.isHardAraxxorWave(5, true), false);
  assert.equal(BossRush._test.isHardAraxxorWave(6, false), false);
});

test("1% roll after hard mode Araxxor gives the empowered sword, announced server-wide", () => {
  const p = makeFakePlayer("Winner", { loc: BossRush.HUB_SPAWN });
  const t = setupDrop([p], { rolls: [0.005] });
  const { run } = BossRush.startRun(p, { hardMode: true });
  playTo(run, t.spawned, [p], 6);
  assert.equal(run.currentWave, 6);
  assert.equal(count(p), 0);
  clearWave(run, t.spawned);
  assert.equal(count(p), 1);
  assert.ok(p.messages.some((m) => m.includes("Vesta's longsword (empowered)")));
});

test("roll of 1% or more gives nothing", () => {
  const p = makeFakePlayer("Loser", { loc: BossRush.HUB_SPAWN });
  const t = setupDrop([p], { rolls: [0.01] });
  const { run } = BossRush.startRun(p, { hardMode: true });
  playTo(run, t.spawned, [p], 6);
  clearWave(run, t.spawned);
  assert.equal(count(p), 0);
});

test("no drop outside hard mode, and none on other hard waves", () => {
  const p = makeFakePlayer("Normal", { loc: BossRush.HUB_SPAWN });
  const t = setupDrop([p], { rolls: Array(20).fill(0) });
  const { run } = BossRush.startRun(p, { hardMode: false });
  for (let w = 1; w <= 8; w++) {
    clearWave(run, t.spawned);
    BossRush.continueNextWave(p);
  }
  assert.equal(count(p), 0, "normal mode never drops it");
  BossRush.cashoutRun(p);

  const q = makeFakePlayer("HardOther", { loc: BossRush.HUB_SPAWN });
  const t2 = setupDrop([q], { rolls: Array(20).fill(0) });
  const { run: r2 } = BossRush.startRun(q, { hardMode: true });
  for (let w = 1; w <= 5; w++) {
    clearWave(r2, t2.spawned);
    BossRush.continueNextWave(q);
  }
  assert.equal(r2.currentWave, 6);
  assert.equal(count(q), 0, "waves 1-5 give nothing");
});

test("once per player per run: repeat clear and later Araxxor waves do not roll again", () => {
  const p = makeFakePlayer("Farmer", { loc: BossRush.HUB_SPAWN });
  const t = setupDrop([p], { rolls: [0.5, 0, 0, 0] });
  const { run } = BossRush.startRun(p, { hardMode: true });
  playTo(run, t.spawned, [p], 6);
  clearWave(run, t.spawned);
  assert.equal(count(p), 0, "first roll lost");
  // Same wave clear processed again (e.g. duplicate death event) must not roll.
  run.phase = "fighting";
  BossRush._test.onBossKilled(run, null);
  assert.equal(count(p), 0, "repeat clear does not roll again");
  BossRush.continueNextWave(p);
  for (let w = 7; w <= 16; w++) {
    clearWave(run, t.spawned);
    if (w < 16) BossRush.continueNextWave(p);
  }
  assert.equal(run.wavesCleared, 16);
  assert.equal(count(p), 0, "wave 16 Araxxor does not roll again in the same run");
});

test("duo: each player rolls separately", () => {
  const p1 = makeFakePlayer("DuoA", { loc: BossRush.HUB_SPAWN });
  const p2 = makeFakePlayer("DuoB", { loc: BossRush.HUB_SPAWN });
  const t = setupDrop([p1, p2], { rolls: [0.5, 0.001] });
  assert.equal(BossRush.inviteToParty(p1, p2).ok, true);
  assert.equal(BossRush.acceptInvite(p2).ok, true);
  const { run } = BossRush.startRun(p1, { hardMode: true });
  assert.equal(run.players.length, 2);
  playTo(run, t.spawned, [p1, p2], 6);
  clearWave(run, t.spawned);
  assert.equal(count(p1), 0);
  assert.equal(count(p2), 1);
});

test("switch off: no drop", () => {
  const p = makeFakePlayer("Off", { loc: BossRush.HUB_SPAWN });
  const t = setupDrop([p], { vesta: false, rolls: [0] });
  const { run } = BossRush.startRun(p, { hardMode: true });
  playTo(run, t.spawned, [p], 6);
  clearWave(run, t.spawned);
  assert.equal(count(p), 0);
});

test("bots never receive it", () => {
  const p = makeFakePlayer("BotGuy", { loc: BossRush.HUB_SPAWN });
  p.isPlayerBot = () => true;
  const t = setupDrop([p], { rolls: [0] });
  const { run } = BossRush.startRun(p, { hardMode: true });
  if (!run) return;
  playTo(run, t.spawned, [p], 6);
  clearWave(run, t.spawned);
  assert.equal(count(p), 0);
});

test("full inventory sends it to the bank", () => {
  const p = makeFakePlayer("FullInv", { loc: BossRush.HUB_SPAWN, invSlots: 0 });
  const t = setupDrop([p], { rolls: [0] });
  const { run } = BossRush.startRun(p, { hardMode: true });
  playTo(run, t.spawned, [p], 6);
  clearWave(run, t.spawned);
  assert.equal(p.bank.getAmount(ID), 1);
});
