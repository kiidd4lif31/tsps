"use strict";
const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const Contracts = require("../plugins/world/ValBossContracts.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

function makePlayer(name) {
  const attrs = {};
  const msgs = [];
  return {
    username: name,
    messages: msgs,
    isDying: () => false,
    isDyingReturn: () => false,
    isDyingFunction: () => false,
    getHitpoints: () => 99,
    getUsername: () => name,
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    getLocation: () => ({ getX: () => 2270, getY: () => 4060, getZ: () => 0 }),
    getPacketSender: () => ({ sendGraphic() {}, sendSoundEffect() {} }),
    sendMessage: (m) => msgs.push(String(m)),
  };
}

beforeEach(() => { Contracts._test.resetState(); });
afterEach(() => {
  Contracts._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

test("Val:bossContracts config declaration passes with zero warnings and covers all 7 bosses + weekly rotation", () => {
  assert.deepEqual(validateDeclaration(Contracts.SWITCH, Contracts.config[Contracts.SWITCH]), []);
  assert.deepEqual(Contracts.CONTRACT_KEYS, ["vorkath", "zulrah", "cerberus", "graardor", "zilyana", "kril", "kreearra"]);

  const wk0 = Contracts.weeklyFeaturedKeys(0);
  const wk1 = Contracts.weeklyFeaturedKeys(7 * 86400_000);
  assert.equal(wk0.length, 3);
  assert.notDeepEqual(wk0, wk1, "weekly rotation rotates across weeks");
});

test("First-clear contract grants title + cosmetic box + Boss Tokens (2x on weekly rotation); two_styles enforces >= 2 styles", () => {
  PluginManager.getPluginConfig = (k) => (k === Contracts.SWITCH ? true : undefined);
  Contracts._test.setNow(() => 0); // Week 0 featured: vorkath, zulrah, cerberus

  const p = makePlayer("Val");
  const rewards = [];
  Contracts._test.setHooks({ giveItem: (_pl, id, amt) => rewards.push({ id, amt }) });

  // Vorkath contract (featured week 0 -> 6 Boss Tokens [3 base x 2] + Cosmetic Box + Dragonbane title)
  assert.equal(Contracts.startContract(p, "vorkath").ok, true);
  const vorkathNpc = { getName: () => "Vorkath" };
  Contracts._test.onNpcDeath({ killer: p, npc: vorkathNpc });

  assert.deepEqual(rewards, [
    { id: Contracts.BOSS_TOKEN_ID, amt: 6 },
    { id: Contracts.COSMETIC_KIT_BOX_ID, amt: 1 },
  ]);
  assert.equal(Contracts.getUnlockedContractTitles(p)[0].plain, "Dragonbane");

  // Repeat Vorkath clear -> Boss Tokens only, no duplicate cosmetic box
  rewards.length = 0;
  Contracts.startContract(p, "vorkath");
  Contracts._test.onNpcDeath({ killer: p, npc: vorkathNpc });
  assert.deepEqual(rewards, [{ id: Contracts.BOSS_TOKEN_ID, amt: 6 }]);

  // Zulrah two_styles contract fails with 1 style, succeeds with 2 styles
  rewards.length = 0;
  const zulrahNpc = { getName: () => "Zulrah" };
  Contracts.startContract(p, "zulrah");
  Contracts._test.onPlayerHitModify({ player: p, target: zulrahNpc, combatType: "RANGED", hit: { getTotalDamage: () => 25 } });
  Contracts._test.onNpcDeath({ killer: p, npc: zulrahNpc });
  assert.equal(rewards.length, 0, "failed with only 1 style");

  Contracts.startContract(p, "zulrah");
  Contracts._test.onPlayerHitModify({ player: p, target: zulrahNpc, combatType: "RANGED", hit: { getTotalDamage: () => 25 } });
  Contracts._test.onPlayerHitModify({ player: p, target: zulrahNpc, combatType: "MAGIC", hit: { getTotalDamage: () => 30 } });
  Contracts._test.onNpcDeath({ killer: p, npc: zulrahNpc });
  assert.equal(rewards.length, 2, "succeeded with 2 styles");
});

test("Real PluginPlayerHitModifyEvent ({ player, hit }) and onNpcHitModify ({ npc, hit }) wire damage amp, floor hazards, and two-style tracking", () => {
  PluginManager.getPluginConfig = (k) => (k === Contracts.SWITCH ? true : undefined);
  Contracts._test.setNow(() => 0);
  const p = makePlayer("Val");
  const rewards = [];
  const scheduled = [];
  Contracts._test.setHooks({
    giveItem: (_pl, id, amt) => rewards.push({ id, amt }),
    scheduleTask: (ticks, fn) => scheduled.push({ ticks, fn }),
  });

  // Real onPlayerHitModify carries { player, hit } with hit.getAttacker()
  Contracts.startContract(p, "vorkath");
  const vorkathNpc = { getName: () => "Vorkath" };
  let lastDmg = 20;
  const bossHit = {
    getAttacker: () => vorkathNpc,
    getTotalDamage: () => lastDmg,
    setTotalDamage: (d) => { lastDmg = d; },
  };
  for (let i = 0; i < 3; i++) {
    lastDmg = 20;
    Contracts._test.onPlayerHitModify({ player: p, hit: bossHit });
  }
  assert.ok(lastDmg > 20, "real onPlayerHitModify amplified boss hit via hit.getAttacker()");
  assert.equal(scheduled.length, 1, "3rd hit scheduled a floor hazard");

  // Real onNpcHitModify tracks combat styles when player damages contracted boss
  Contracts.startContract(p, "zulrah");
  const zulrahNpc = { getName: () => "Zulrah" };
  Contracts._test.onNpcHitModify({
    npc: zulrahNpc,
    hit: { getAttacker: () => p, getTotalDamage: () => 22, getCombatType: () => ({ name: () => "RANGED" }) },
  });
  Contracts._test.onNpcHitModify({
    npc: zulrahNpc,
    hit: { getAttacker: () => p, getTotalDamage: () => 28, getCombatType: () => ({ name: () => "MAGIC" }) },
  });
  Contracts._test.onNpcDeath({ killer: p, npc: zulrahNpc });
  assert.equal(rewards[0].amt, 6, "featured Zulrah pays 6 Boss Tokens (3x2)");
});
