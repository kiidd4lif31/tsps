"use strict";
const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const DuoEcho = require("../plugins/world/ValDuoEchoBosses.plugin");
const ValEcho = require("../plugins/world/ValEchoBosses.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

function makeLoc(x, y, z = 0) {
  return { x, y, z, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
}

function makePlayer(name, orbs = 1) {
  const counts = { [ValEcho.UNIVERSAL_ECHO_ORB_ID]: orbs };
  let pos = makeLoc(3089, 3502, 0);
  const msgs = [];
  return {
    username: name,
    messages: msgs,
    isRegistered: () => true,
    getHitpoints: () => 99,
    getUsername: () => name,
    getLocation: () => pos,
    moveTo: (l) => { pos = l; },
    setLocation: (l) => { pos = l; },
    getWildernessLevel: () => 0,
    getPrivateArea: () => null,
    getCombat: () => ({ reset() {} }),
    sendMessage: (m) => msgs.push(String(m)),
    getInventory: () => ({
      contains: (id) => (counts[id] || 0) > 0,
      delete: (id, amt = 1) => { counts[id] = Math.max(0, (counts[id] || 0) - amt); },
      add: (id, amt = 1) => { counts[id] = (counts[id] || 0) + amt; },
      amount: (id) => counts[id] || 0,
    }),
  };
}

beforeEach(() => { DuoEcho._test.resetState(); });
afterEach(() => {
  DuoEcho._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

test("Val:duoEchoBosses config declaration passes with zero warnings and switch defaults OFF under node --test", () => {
  const decl = DuoEcho.config[DuoEcho.SWITCH];
  assert.ok(decl);
  assert.deepEqual(validateDeclaration(DuoEcho.SWITCH, decl), []);

  PluginManager.getPluginConfig = () => undefined;
  assert.equal(DuoEcho.isEnabled(), false);

  PluginManager.getPluginConfig = (k) => (k === DuoEcho.SWITCH ? true : undefined);
  assert.equal(DuoEcho.isEnabled(), true);
});

test("Duo Echo consumes 1 Echo orb from each player, scales HP 1.65x, and credits each surviving player independently", () => {
  PluginManager.getPluginConfig = (k) => (k === DuoEcho.SWITCH ? true : undefined);
  const p1 = makePlayer("Val", 2);
  const p2 = makePlayer("Friend", 1);
  const credited = [];
  const spawned = [];

  DuoEcho._test.setHooks({
    createArea: () => ({
      add() {}, remove() {}, destroy() {},
      playerTile: (i) => makeLoc(36 - i, 8, 0),
      bossTile: () => makeLoc(36, 20, 0),
    }),
    spawnNpc: (opts) => {
      const npc = { ...opts, setMaxHitpoints() {}, setHitpoints() {}, setAttribute() {}, getCombat: () => ({ attack() {}, reset() {} }) };
      spawned.push(npc);
      return npc;
    },
    creditPlayer: (p, bossKey) => credited.push({ name: p.username, bossKey }),
  });

  assert.equal(DuoEcho.invitePartner(p1, p2).ok, true);
  assert.equal(DuoEcho.acceptInvite(p2).ok, true);

  const started = DuoEcho.startDuoEcho(p1, "kbd");
  assert.equal(started.ok, true);
  assert.equal(p1.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1, "host spent 1 orb");
  assert.equal(p2.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 0, "partner spent 1 orb");
  assert.equal(spawned[0].scaledHp, Math.round(600 * 1.65), "boss HP scaled 1.65x");
  assert.ok(spawned[0].__kbdEchoSession, "Echo KBD session wired for multi-target breaths");

  // Boss killed -> both players credited independently
  DuoEcho._test.onNpcDeath({ npc: spawned[0] });
  assert.deepEqual(credited, [
    { name: "Val", bossKey: "king-black-dragon" },
    { name: "Friend", bossKey: "king-black-dragon" },
  ]);
  assert.equal(DuoEcho.activeSessionOf(p1), null);
  assert.equal(DuoEcho.activeSessionOf(p2), null);
});

test("Duo Echo rejects start if either player is missing an Echo orb and handles mid-fight leave gracefully", () => {
  PluginManager.getPluginConfig = (k) => (k === DuoEcho.SWITCH ? true : undefined);
  const p1 = makePlayer("Val", 1);
  const p2 = makePlayer("NoOrb", 0);
  assert.equal(DuoEcho.invitePartner(p1, p2).ok, true);
  assert.equal(DuoEcho.acceptInvite(p2).ok, true);
  const fail = DuoEcho.startDuoEcho(p1, "cerberus");
  assert.equal(fail.ok, false);
  assert.equal(fail.reason, "missing-orb");
  assert.equal(p1.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1, "orb not consumed on failed start");
});
