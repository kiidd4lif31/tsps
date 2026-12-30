"use strict";
const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const DuoEcho = require("../plugins/world/ValDuoEchoBosses.plugin");
const ValEcho = require("../plugins/world/ValEchoBosses.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

function makeLoc(x, y, z = 0) {
  return {
    x, y, z,
    getX() { return this.x; },
    getY() { return this.y; },
    getZ() { return this.z; },
    clone() { return makeLoc(this.x, this.y, this.z); },
  };
}

function makePlayer(name, orbs = 1) {
  const counts = { [ValEcho.UNIVERSAL_ECHO_ORB_ID]: orbs };
  let pos = makeLoc(3089, 3502, 0);
  let area = null;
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
    getPrivateArea: () => area,
    setPrivateArea: (a) => { area = a; },
    getCombat: () => ({ reset() {} }),
    sendMessage: (m) => msgs.push(String(m)),
    getInventory: () => ({
      contains: (id) => (counts[id] || 0) > 0,
      getAmount: (id) => counts[id] || 0,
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

test("Duo Echo runs real Echo encounter lifecycle (echo-boss:start -> claim -> configure 1.65x HP -> Loot.complete + credited for both)", () => {
  PluginManager.getPluginConfig = (k) => (k === DuoEcho.SWITCH ? true : undefined);
  const p1 = makePlayer("Val", 2);
  const p2 = makePlayer("Friend", 1);
  const emitted = [];
  const lootCompletedFor = [];
  const realEchoArea = {
    entered: [],
    enter(p) { this.entered.push(p); p.setPrivateArea(this); },
    leave(p) { p.setPrivateArea(null); },
    remove(p) { p.setPrivateArea(null); },
  };
  let bossMaxHp = 900;
  let bossHp = 900;
  const echoNpc = {
    getMaxHitpoints: () => bossMaxHp,
    getHitpoints: () => bossHp,
    setMaxHitpoints: (v) => { bossMaxHp = v; },
    setHitpoints: (v) => { bossHp = v; },
    getPrivateArea: () => realEchoArea,
  };

  DuoEcho._test.attach({
    emitCustomEvent: (name, payload) => emitted.push({ name, payload }),
  });
  DuoEcho._test.setHooks({
    startEcho: (req) => {
      req.handled = true;
      // Simulate real Sessions.EchoBosses.claim + real Echo controller creating PrivateArea + configuring Echo actor
      req.player.getInventory().delete(ValEcho.UNIVERSAL_ECHO_ORB_ID, 1);
      DuoEcho._test.onEchoClaim({ player: req.player, boss: req.boss, token: "real-tok-1" });
      realEchoArea.enter(req.player);
      req.player.moveTo(makeLoc(1240, 1250, 0));
      DuoEcho._test.onEchoConfigure({ player: req.player, boss: req.boss, npc: echoNpc, token: "real-tok-1", configured: true });
    },
    completeEchoLoot: (ev) => {
      lootCompletedFor.push({ name: ev.player.username, boss: ev.boss });
      return { success: true, killCount: 3 };
    },
  });

  assert.equal(DuoEcho.invitePartner(p1, p2).ok, true);
  assert.equal(DuoEcho.acceptInvite(p2).ok, true);

  const started = DuoEcho.startDuoEcho(p1, "cerberus");
  assert.equal(started.ok, true);
  assert.equal(p1.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1, "host spent 1 orb via real claim");
  assert.equal(p2.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 0, "partner spent 1 orb when real boss configured");
  assert.equal(p2.getPrivateArea(), realEchoArea, "partner pulled into leader's real Echo PrivateArea");
  assert.equal(bossMaxHp, Math.round(900 * 1.65), "real Echo boss HP scaled 1.65x");

  // Leader's real Echo encounter completes -> partner gets full Loot.EchoBosses.complete + echo-boss:credited
  DuoEcho._test.onEchoCredited({ player: p1, boss: "cerberus", token: "real-tok-1", ticks: 42 });
  assert.deepEqual(lootCompletedFor, [{ name: "Friend", boss: "cerberus" }]);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].name, "echo-boss:credited");
  assert.equal(emitted[0].payload.player, p2);
  assert.equal(emitted[0].payload.duo, true);
  assert.equal(emitted[0].payload.killCount, 3);

  // When leader's Echo session releases, partner is safely moved out of the PrivateArea
  DuoEcho._test.onEchoRelease({ player: p1, token: "real-tok-1" });
  assert.equal(p2.getPrivateArea(), null, "partner removed from PrivateArea on release");
  assert.equal(DuoEcho.activeSessionOf(p1), null);
  assert.equal(DuoEcho.activeSessionOf(p2), null);
});

test("Duo Echo never loses orbs when start fails or releases before boss spawns", () => {
  PluginManager.getPluginConfig = (k) => (k === DuoEcho.SWITCH ? true : undefined);

  // Missing orb -> rejected, 0 orbs lost
  const p1 = makePlayer("Val", 1);
  const p2 = makePlayer("NoOrb", 0);
  DuoEcho.invitePartner(p1, p2);
  DuoEcho.acceptInvite(p2);
  const fail1 = DuoEcho.startDuoEcho(p1, "cerberus");
  assert.equal(fail1.ok, false);
  assert.equal(fail1.reason, "missing-orb");
  assert.equal(p1.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1);

  // Controller rejects start (e.g. not at winch / slayer req) -> 0 orbs lost from either player
  DuoEcho._test.resetState();
  const a1 = makePlayer("Host", 1);
  const a2 = makePlayer("Mate", 1);
  DuoEcho._test.setHooks({ startEcho: (req) => { req.handled = true; /* failed req, no claim */ } });
  DuoEcho.invitePartner(a1, a2);
  DuoEcho.acceptInvite(a2);
  const fail2 = DuoEcho.startDuoEcho(a1, "cerberus");
  assert.equal(fail2.ok, false);
  assert.equal(fail2.reason, "start-failed");
  assert.equal(a1.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1, "host orb untouched");
  assert.equal(a2.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1, "partner orb untouched");

  // Claimed orb, then released before echo-boss:configure (e.g., moved during fade) -> host orb refunded
  DuoEcho._test.resetState();
  const b1 = makePlayer("FadeHost", 1);
  const b2 = makePlayer("FadeMate", 1);
  DuoEcho._test.setHooks({
    startEcho: (req) => {
      req.handled = true;
      req.player.getInventory().delete(ValEcho.UNIVERSAL_ECHO_ORB_ID, 1);
      DuoEcho._test.onEchoClaim({ player: req.player, boss: req.boss, token: "fade-tok" });
    },
  });
  DuoEcho.invitePartner(b1, b2);
  DuoEcho.acceptInvite(b2);
  assert.equal(DuoEcho.startDuoEcho(b1, "hespori").ok, true);
  assert.equal(b1.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 0);
  assert.equal(b2.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1, "partner orb not spent before boss spawns");
  DuoEcho._test.onEchoRelease({ player: b1, token: "fade-tok" });
  assert.equal(b1.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1, "host orb refunded on pre-spawn abort");
  assert.equal(b2.getInventory().amount(ValEcho.UNIVERSAL_ECHO_ORB_ID), 1);
});
