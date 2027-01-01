"use strict";
// Boss Rush Hard Mode records kept separately for the hiscores (Val:bossRushHardModeHiscores).
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");
const BossRush = require("../plugins/world/ValBossRush.plugin");
const { PluginManager } = require("../dist/plugins/PluginManager");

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
  BossRush._test.setDbPath(path.join(os.tmpdir(), "nonexistent-boss-rush-hm-db-" + Date.now() + ".sqlite"));
});
afterEach(() => {
  BossRush._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

function setup(players, hardSwitch) {
  PluginManager.getPluginConfig = (k) => {
    if (k === BossRush.SWITCH) return true;
    if (k === BossRush.HARD_HISCORES_SWITCH) return hardSwitch;
    return undefined;
  };
  BossRush._test.attach(makeFakeApi(players));
  let clock = 10_000;
  BossRush._test.setNow(() => clock);
  const spawned = [];
  BossRush._test.setHooks({ createArea: makeFakeAreaFactory([]), spawnNpc: makeFakeNpcSpawner(spawned), spawnObject: () => {} });
  return { spawned, tick: (ms) => { clock += ms; } };
}

test("Hard Mode hiscores switch: unset is off under node --test, explicit boolean wins, config has label and defaultText", () => {
  PluginManager.getPluginConfig = () => undefined;
  assert.equal(BossRush.HARD_HISCORES_SWITCH, "Val:bossRushHardModeHiscores");
  assert.equal(BossRush.isHardHiscoresEnabled(), false);
  PluginManager.getPluginConfig = (k) => (k === BossRush.HARD_HISCORES_SWITCH ? true : undefined);
  assert.equal(BossRush.isHardHiscoresEnabled(), true);
  PluginManager.getPluginConfig = (k) => (k === BossRush.HARD_HISCORES_SWITCH ? false : undefined);
  assert.equal(BossRush.isHardHiscoresEnabled(), false);
  const cfg = BossRush.config[BossRush.HARD_HISCORES_SWITCH];
  assert.equal(cfg.type, "boolean");
  assert.ok(cfg.label && cfg.label.length > 0);
  assert.equal("default" in cfg, false);
  assert.ok(cfg.defaultText);
});

test("Hard Mode solo run saves its own hard record and leaves the normal Solo best alone", () => {
  const p = makeFakePlayer("HardSolo", { loc: BossRush.HUB_SPAWN, attributes: { "val:bossRush": { bestWave: 4, bestWaveTimeMs: 200_000, totalRuns: 3 } } });
  const t = setup([p], true);
  const { run } = BossRush.startRun(p, { hardMode: true });
  t.tick(60_000);
  BossRush._test.onBossKilled(run, t.spawned[0]);
  assert.equal(BossRush.cashoutRun(p).ok, true);
  const st = p.getAttribute("val:bossRush");
  assert.equal(st.hardBestWave, 1);
  assert.ok(st.hardBestWaveTimeMs > 0);
  assert.equal(st.hardTotalRuns, 1);
  assert.equal(st.hardWavesCleared, 1);
  assert.equal(st.bestWave, 4, "normal solo best unchanged");
  assert.equal(st.totalRuns, 3, "normal solo runs unchanged");
  assert.ok(p.messages.some((m) => m.includes("New Hard Mode Solo personal best")));
  assert.deepEqual(BossRush.getLeaderboardEntries({ type: "hard" }).map((e) => e.name), ["HardSolo"]);
  assert.deepEqual(BossRush.getLeaderboardEntries({ type: "solo" }).map((e) => e.name), ["HardSolo"]);

  // A normal run afterwards still updates the normal record only.
  const { run: normal } = BossRush.startRun(p, { hardMode: false });
  t.tick(30_000);
  BossRush._test.onBossKilled(normal, t.spawned[1]);
  assert.equal(BossRush.cashoutRun(p).ok, true);
  const st2 = p.getAttribute("val:bossRush");
  assert.equal(st2.bestWave, 4);
  assert.equal(st2.totalRuns, 4);
  assert.equal(st2.hardTotalRuns, 1);
});

test("Hard Mode duo run saves a separate Hard Mode Duo record", () => {
  const p1 = makeFakePlayer("HardDuoA", { loc: BossRush.HUB_SPAWN });
  const p2 = makeFakePlayer("HardDuoB", { loc: BossRush.HUB_SPAWN });
  const t = setup([p1, p2], true);
  assert.equal(BossRush.inviteToParty(p1, p2).ok, true);
  assert.equal(BossRush.acceptInvite(p2).ok, true);
  const { run } = BossRush.startRun(p1, { hardMode: true });
  assert.equal(run.hardMode, true);
  t.tick(50_000);
  BossRush._test.onBossKilled(run, t.spawned[0]);
  assert.equal(BossRush.cashoutRun(p1).ok, true);
  assert.equal(BossRush.cashoutRun(p2).ok, true);
  for (const p of [p1, p2]) {
    const st = p.getAttribute("val:bossRush");
    assert.equal(st.hardDuoBestWave, 1, p.username + " hard duo best");
    assert.equal(st.duoBestWave, 0, p.username + " normal duo best untouched");
    assert.equal(st.hardBestWave, 0);
  }
  assert.equal(BossRush.getLeaderboardEntries({ type: "hard-duo" }).length, 2);
});

test("With the switch off, Hard Mode runs count toward the normal Solo record as before", () => {
  const p = makeFakePlayer("LegacyHard", { loc: BossRush.HUB_SPAWN });
  const t = setup([p], false);
  const { run } = BossRush.startRun(p, { hardMode: true });
  t.tick(40_000);
  BossRush._test.onBossKilled(run, t.spawned[0]);
  assert.equal(BossRush.cashoutRun(p).ok, true);
  const st = p.getAttribute("val:bossRush");
  assert.equal(st.bestWave, 1);
  assert.equal(st.hardBestWave, 0);
});

test("Saved hard records survive later saves (normalizeState keeps the hard fields)", () => {
  const p = makeFakePlayer("Keeper", { loc: BossRush.HUB_SPAWN, attributes: { "val:bossRush": { hardBestWave: 7, hardBestWaveTimeMs: 123_000, hardDuoBestWave: 3, hardDuoBestPartner: "Pal" } } });
  setup([p], true);
  const saved = BossRush.saveState(p, BossRush.getState(p), "test");
  assert.equal(saved.hardBestWave, 7);
  assert.equal(saved.hardBestWaveTimeMs, 123_000);
  assert.equal(saved.hardDuoBestWave, 3);
  assert.equal(saved.hardDuoBestPartner, "Pal");
});
