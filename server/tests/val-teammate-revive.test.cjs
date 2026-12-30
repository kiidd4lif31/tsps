"use strict";
const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const Revive = require("../plugins/world/ValTeammateRevive.plugin");
const BossRush = require("../plugins/world/ValBossRush.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

function makeLoc(x, y, z = 0) {
  return { x, y, z, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
}

function makePlayer(name, loc = makeLoc(3327, 4755, 0)) {
  let pos = loc;
  let hp = 99;
  let prayer = 99;
  let untargetable = false;
  const msgs = [];
  const anims = [];
  const gfxs = [];
  return {
    username: name,
    messages: msgs,
    anims,
    gfxs,
    isPlayer: () => true,
    isRegistered: () => true,
    isDying: () => false,
    getUsername: () => name,
    getLocation: () => pos,
    moveTo: (l) => { pos = l; },
    setLocation: (l) => { pos = l; },
    getHitpoints: () => hp,
    setHitpoints: (v) => { hp = v; },
    setUntargetable: (v) => { untargetable = v; },
    isUntargetable: () => untargetable,
    setNpcTransformationId: () => {},
    getCombat: () => ({ reset() {}, inCombat: () => false, attack() {} }),
    getMovementQueue: () => ({ setBlockMovement() {} }),
    getSkillManager: () => ({
      getMaxLevel: () => 99,
      getCurrentLevel: (s) => (s === "PRAYER" ? prayer : hp),
      setCurrentLevel: (s, v) => { if (s === "PRAYER") prayer = v; else hp = v; },
    }),
    getPacketSender: () => ({ sendSoundEffect() {}, sendPlayerOption() {} }),
    performAnimation: (a) => anims.push(a),
    performGraphic: (g) => gfxs.push(g),
    sendMessage: (m) => msgs.push(String(m)),
    getAttribute: () => undefined,
    setAttribute: () => {},
    getPrivateArea: () => null,
    getWildernessLevel: () => 0,
    getInventory: () => ({ getFreeSlots: () => 28, add() {}, refreshItems() {} }),
    getBank: () => ({ getFreeSlots: () => 200, add() {}, refreshItems() {} }),
  };
}

beforeEach(() => {
  Revive._test.resetState();
  BossRush._test.resetState();
});

afterEach(() => {
  Revive._test.resetState();
  BossRush._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

test("Val:teammateRevive config declaration passes with zero warnings and switch defaults OFF under node --test", () => {
  const decl = Revive.config[Revive.SWITCH];
  assert.ok(decl);
  assert.deepEqual(validateDeclaration(Revive.SWITCH, decl), []);

  PluginManager.getPluginConfig = () => undefined;
  assert.equal(Revive.isEnabled(), false);

  PluginManager.getPluginConfig = (k) => (k === Revive.SWITCH ? true : undefined);
  assert.equal(Revive.isEnabled(), true);

  PluginManager.getPluginConfig = (k) => (k === Revive.SWITCH ? false : undefined);
  assert.equal(Revive.isEnabled(), false);
});

test("Group Boss Rush allows 1 teammate revive per wave via ::revive (3s channel, 50% HP), second death exits normally", () => {
  PluginManager.getPluginConfig = (k) => (k === Revive.SWITCH || k === BossRush.SWITCH ? true : undefined);
  const p1 = makePlayer("Reviver");
  const p2 = makePlayer("Fallen");
  const fakeCore = { Skill: { HITPOINTS: "HITPOINTS", PRAYER: "PRAYER" } };
  const fakeApi = { core: fakeCore, World: { getPlayers: () => [p1, p2] } };
  BossRush._test.attach(fakeApi);
  Revive._test.attach(fakeApi);

  const scheduled = [];
  Revive._test.setHooks({ scheduleTask: (ticks, fn) => scheduled.push({ ticks, fn }) });
  BossRush._test.setHooks({
    spawnObject: () => {},
    createArea: () => ({
      add() {}, remove() {}, destroy() {},
      playerSpawnTile: (i) => makeLoc(36 - i, 8, 0),
      bossSpawnTile: () => makeLoc(36, 20, 0),
      ropeTile: () => makeLoc(37, 9, 0),
    }),
    spawnNpc: () => ({ id: 50030, setMaxHitpoints() {}, setHitpoints() {}, setFlag() {}, getCombat: () => ({ attack() {}, reset() {} }) }),
  });

  BossRush.inviteToParty(p1, p2);
  BossRush.acceptInvite(p2);
  const { run } = BossRush.startRun(p1, { hardMode: false });

  // First death -> enters downed state instead of exiting
  assert.equal(BossRush.handleSafeDeath(p2), true);
  assert.equal(BossRush.isInBossRush(p2), true, "downed teammate stays in arena");
  assert.equal(run.downedUsers.has("fallen"), true);
  assert.equal(p2.isUntargetable(), true);

  // Living teammate channels ::revive (5 ticks = 3s)
  const startRes = Revive.startRevive(p1);
  assert.equal(startRes.ok, true);
  assert.equal(startRes.mode, "boss-rush");
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ticks, 5);
  scheduled[0].fn();

  assert.equal(run.reviveUsedThisWave, true);
  assert.equal(run.downedUsers.has("fallen"), false);
  assert.equal(p2.isUntargetable(), false);
  assert.equal(p2.getHitpoints(), 50, "revived at 50% HP");

  // Second death in same wave -> normal safe exit to Hub
  assert.equal(BossRush.handleSafeDeath(p2), true);
  assert.equal(BossRush.isInBossRush(p2), false, "second death exits normally");
});

test("ToA allows 1 teammate revive per room via ::revive on a ghost teammate", () => {
  PluginManager.getPluginConfig = (k) => (k === Revive.SWITCH ? true : undefined);
  const p1 = makePlayer("ToaAlive", makeLoc(3550, 5140, 0));
  const p2 = makePlayer("ToaGhost", makeLoc(3551, 5140, 0));
  const fakeCore = { Skill: { HITPOINTS: "HITPOINTS", PRAYER: "PRAYER" } };
  Revive._test.attach({ core: fakeCore });

  const members = new Map([
    [p1, { ghost: false }],
    [p2, { ghost: true }],
  ]);
  const room = {
    isStarted: () => true,
    roomPlayers: () => [p1, p2],
  };
  let revivedCalled = false;
  const fakeRaid = {
    over: false,
    players: [p1, p2],
    member: (p) => members.get(p),
    roomFor: () => room,
    revive: (p) => {
      revivedCalled = true;
      members.get(p).ghost = false;
    },
  };

  const scheduled = [];
  Revive._test.setHooks({
    scheduleTask: (ticks, fn) => scheduled.push({ ticks, fn }),
    getToaRaidOf: () => fakeRaid,
  });

  const res = Revive.startRevive(p1);
  assert.equal(res.ok, true);
  assert.equal(res.mode, "toa");
  scheduled[0].fn();
  assert.equal(revivedCalled, true);
  assert.equal(room.__valReviveUsed, true);
  assert.equal(p2.getHitpoints(), 50);

  // Second revive in same room is blocked
  members.get(p2).ghost = true;
  const second = Revive.startRevive(p1);
  assert.equal(second.ok, false);
  assert.match(second.error, /already used its 1 revive/);
});
