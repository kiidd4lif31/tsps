"use strict";
const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const SlayerAuto = require("../plugins/skills/ValSlayerAutoAttack.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

function makeLoc(x, y, z = 0) {
  return { x, y, z, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
}

function makeNpc(name, x, y, hp = 85, opts = {}) {
  const id = opts.id ?? 415;
  return {
    name,
    getId: () => id,
    isDying: () => false,
    isDyingReturn: () => false,
    isDyingFunction: () => false,
    isRegistered: () => true,
    getHitpoints: () => hp,
    getMaxHitpoints: () => hp,
    getName: () => name,
    getLocation: () => makeLoc(x, y, 0),
    getCombat: () => ({ getTarget: () => null }),
    getDefinition: () => ({ getId: () => id, getName: () => name, getHitpoints: () => hp, isBoss: () => Boolean(opts.isBoss) }),
  };
}

function makePlayer(opts = {}) {
  const attrs = {};
  const attacked = [];
  const msgs = [];
  return {
    attacked,
    messages: msgs,
    isPlayer: () => true,
    isDying: () => false,
    isDyingReturn: () => false,
    isDyingFunction: () => false,
    getHitpoints: () => 99,
    getWildernessLevel: () => opts.wildy ?? 0,
    getPrivateArea: () => opts.privateArea ?? null,
    getArea: () => ({ getName: () => opts.areaName ?? "Catacombs of Kourend", isMulti: () => true }),
    getLocation: () => makeLoc(1660, 10040, 0),
    getCombat: () => ({ attack: (t) => attacked.push(t), getTarget: () => null }),
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    sendMessage: (m) => msgs.push(String(m)),
  };
}

beforeEach(() => { SlayerAuto._test.resetState(); });
afterEach(() => {
  SlayerAuto._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

test("Val:slayerAutoAttack config declaration passes with zero warnings and defaults OFF per player", () => {
  assert.deepEqual(validateDeclaration(SlayerAuto.SWITCH, SlayerAuto.config[SlayerAuto.SWITCH]), []);
  PluginManager.getPluginConfig = () => undefined;
  assert.equal(SlayerAuto.isEnabled(), false);
  PluginManager.getPluginConfig = (k) => (k === SlayerAuto.SWITCH ? true : undefined);
  assert.equal(SlayerAuto.isEnabled(), true);

  const p = makePlayer();
  assert.equal(SlayerAuto.isToggleOn(p), false, "OFF by default per player");
  SlayerAuto.handleCommand({ player: p, parts: ["slayerauto"] });
  assert.equal(SlayerAuto.isToggleOn(p), true, "toggles ON via ::slayerauto");
});

test("Attacks nearest same-type on-task Slayer monster within 6 tiles and stops when task ends", () => {
  PluginManager.getPluginConfig = (k) => (k === SlayerAuto.SWITCH ? true : undefined);
  const p = makePlayer();
  SlayerAuto.setToggle(p, true);

  const killed = makeNpc("Abyssal demon", 1661, 10040, 120);
  const near = makeNpc("Abyssal demon", 1663, 10040, 120);
  const far = makeNpc("Abyssal demon", 1665, 10040, 120);
  const other = makeNpc("Nechryael", 1661, 10041, 105);

  let remaining = 5;
  SlayerAuto._test.setHooks({
    getSlayerTask: () => (remaining > 0 ? { remaining } : null),
    countsForTask: (_t, n) => n.name === "Abyssal demon",
    getWorldNpcs: () => [killed, far, other, near],
  });

  SlayerAuto._test.onNpcDeath({ killer: p, npc: killed });
  assert.equal(p.attacked.length, 1);
  assert.equal(p.attacked[0], near, "picked nearest same-type monster");

  // Task ended -> does NOT attack
  remaining = 0;
  SlayerAuto._test.onNpcDeath({ killer: p, npc: killed });
  assert.equal(p.attacked.length, 1, "stopped when task finished");
});

test("Never fires for bosses, raids, private instances, or Wilderness", () => {
  PluginManager.getPluginConfig = (k) => (k === SlayerAuto.SWITCH ? true : undefined);
  const near = makeNpc("Abyssal demon", 1662, 10040, 120);
  SlayerAuto._test.setHooks({
    getSlayerTask: () => ({ remaining: 10 }),
    countsForTask: () => true,
    getWorldNpcs: () => [near],
  });

  // Wilderness blocked
  const pWildy = makePlayer({ wildy: 5 });
  SlayerAuto.setToggle(pWildy, true);
  SlayerAuto._test.onNpcDeath({ killer: pWildy, npc: makeNpc("Abyssal demon", 1661, 10040, 120) });
  assert.equal(pWildy.attacked.length, 0, "blocked in Wilderness");

  // Real boss (isBoss / bossNpcs override) blocked
  const pBoss = makePlayer();
  SlayerAuto.setToggle(pBoss, true);
  SlayerAuto._test.onNpcDeath({ killer: pBoss, npc: makeNpc("Abyssal Sire", 1661, 10040, 400, { id: 5886, isBoss: true }) });
  assert.equal(pBoss.attacked.length, 0, "blocked for bosses");

  // Boss Slayer task (taskId === 98) blocked even for non-boss-flagged NPC
  const pBossTask = makePlayer();
  SlayerAuto.setToggle(pBossTask, true);
  SlayerAuto._test.setHooks({
    getSlayerTask: () => ({ taskId: SlayerAuto.BOSS_TASK_ID, bossId: 12, count: 15 }),
    countsForTask: () => true,
    getWorldNpcs: () => [near],
  });
  SlayerAuto._test.onNpcDeath({ killer: pBossTask, npc: makeNpc("Vorkath", 1661, 10040, 750, { id: 8061 }) });
  assert.equal(pBossTask.attacked.length, 0, "blocked for boss Slayer tasks");

  // Raid / private instance blocked
  const pRaid = makePlayer({ privateArea: { id: 1 }, areaName: "Chambers of Xeric" });
  SlayerAuto.setToggle(pRaid, true);
  SlayerAuto._test.onNpcDeath({ killer: pRaid, npc: makeNpc("Abyssal demon", 1661, 10040, 120) });
  assert.equal(pRaid.attacked.length, 0, "blocked in raids/private areas");
});

test("Allows high-HP normal Slayer tasks (150-220 HP like abyssal demons, bloodvelds, nechryaels) using real task.count", () => {
  PluginManager.getPluginConfig = (k) => (k === SlayerAuto.SWITCH ? true : undefined);
  const p = makePlayer();
  SlayerAuto.setToggle(p, true);

  for (const [name, id, hp] of [
    ["Abyssal demon", 415, 150],
    ["Mutated Bloodveld", 7397, 170],
    ["Greater Nechryael", 7278, 205],
    ["Gargoyle", 412, 105],
  ]) {
    p.attacked.length = 0;
    const killed = makeNpc(name, 1661, 10040, hp, { id });
    const next = makeNpc(name, 1662, 10040, hp, { id });
    SlayerAuto._test.setHooks({
      getSlayerTask: () => ({ taskId: 42, bossId: 0, count: 12 }),
      countsForTask: (_t, n) => n.name === name,
      getWorldNpcs: () => [killed, next],
    });
    SlayerAuto._test.onNpcDeath({ killer: p, npc: killed });
    assert.equal(p.attacked.length, 1, name + " (" + hp + " HP) should auto-attack");
    assert.equal(p.attacked[0], next);
  }
});
