"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const ValEcho = require("../plugins/world/ValEchoBosses.plugin");
const EchoItems = require("../plugins/items/EchoItems");
const Loot = require("../plugins/modes/echobosses/Loot.EchoBosses");

function makeMockPlayer(username = "Val") {
  const attrs = new Map();
  const inv = new Map();
  const bank = new Map();
  const msgs = [];
  return {
    isPlayer: () => true,
    isRegistered: () => true,
    getUsername: () => username,
    getHitpoints: () => 99,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => msgs.push(m),
    getInventory: () => ({
      contains: (id) => (inv.get(id) || 0) > 0,
      getAmount: (id) => inv.get(id) || 0,
      getFreeSlots: () => 28 - inv.size,
      add: (id, amt = 1) => inv.set(id, (inv.get(id) || 0) + amt),
      delete: (id, amt = 1) => inv.set(id, Math.max(0, (inv.get(id) || 0) - amt)),
    }),
    getBank: () => ({
      add: (id, amt = 1) => bank.set(id, (bank.get(id) || 0) + amt),
      getAmount: (id) => bank.get(id) || 0,
    }),
    _inv: inv,
    _bank: bank,
    _msgs: msgs,
  };
}

function makeMockApi(enabled) {
  return {
    getPluginConfig: (k, d) => (k === ValEcho.SWITCH ? enabled : k === "NpcDrops:bossRareMultiplier" ? 5 : d),
    emitCustomEvent: () => {},
    persistAttribute: () => {},
    core: {
      ItemIdentifiers: { THE_DOGSWORD: 30367, THUNDER_KHOPESH: 30368, THOUSAND_DRAGON_WARD: 30369 },
      ItemDefinition: {
        forId: (id) => ({
          getName: () => "Item " + id,
          isStackable: () => id === 995 || id === 50051,
          isNoted: () => false,
        }),
      },
      World: { getPlayers: () => [] },
    },
  };
}

test("Val:echoBosses switch defaults OFF under node --test and honors explicit boolean", () => {
  assert.equal(ValEcho.isEnabled(makeMockApi(undefined)), false);
  assert.equal(ValEcho.isEnabled(makeMockApi(true)), true);
  assert.equal(ValEcho.isEnabled(makeMockApi(false)), false);
});

test("Universal Echo orb (50051) drops at 1/75 from bosses and 1/15 from raids, excluding bots", () => {
  const api = makeMockApi(true);
  ValEcho._test.setApi(api);
  const p = makeMockPlayer("Val");
  const bossNpc = { getId: () => 8061, getDefinition: () => ({ getId: () => 8061, getHitpoints: () => 750, isBoss: () => true }), getAttribute: () => null };

  // Hit at 0.01 < 1/75 (0.01333)
  const dropsHit = [];
  ValEcho._test.onNpcDropsRoll({ player: p, npc: bossNpc, drops: dropsHit }, () => 0.01);
  assert.equal(dropsHit.some((d) => d.itemId === 50051 && d.amount === 1), true);

  // Miss at 0.02 >= 1/75
  const dropsMiss = [];
  ValEcho._test.onNpcDropsRoll({ player: p, npc: bossNpc, drops: dropsMiss }, () => 0.02);
  assert.equal(dropsMiss.some((d) => d.itemId === 50051), false);

  // Raid clear 1/15: hit at 0.05 < 1/15 (0.0667), miss at 0.07
  ValEcho._test.awardRaidEchoOrb(p, () => 0.05);
  assert.equal(p._inv.get(50051), 1);
  ValEcho._test.awardRaidEchoOrb(p, () => 0.07);
  assert.equal(p._inv.get(50051), 1);

  // Bot excluded
  const bot = makeMockPlayer("PKBot");
  bot.isBot = true;
  ValEcho._test.awardRaidEchoOrb(bot, () => 0.0001);
  assert.equal(bot._inv.get(50051), undefined);
});

test("Echo kill rewards 10M gp, 1/10 BMB, 1/50 Echo kits, titles, and Blood Torva kit on all 9 bosses", () => {
  const api = makeMockApi(true);
  ValEcho._test.setApi(api);
  const p = makeMockPlayer("Val");

  // 1st kill: 10M gp + BMB + Echo kit (roll = 0.001) + Echo Hunter title
  ValEcho._test.onEchoCredited({ player: p, boss: ValEcho.ALL_ECHO_BOSSES[0] }, () => 0.001);
  assert.equal(p._inv.get(995), 10_000_000);
  assert.equal(p._inv.get(50007), 1);
  const gotKit = ValEcho.ECHO_ORNAMENT_KITS.some((id) => (p._inv.get(id) || 0) >= 1);
  assert.equal(gotKit, true);
  assert.deepEqual(ValEcho.getUnlockedEchoTitles(p).map((t) => t.plain), ["Echo Hunter"]);

  // Kill all remaining Echo bosses -> Echo Slayer + Blood Torva kit (28336) once
  for (let i = 1; i < ValEcho.ALL_ECHO_BOSSES.length; i++) {
    ValEcho._test.onEchoCredited({ player: p, boss: ValEcho.ALL_ECHO_BOSSES[i] }, () => 0.99);
  }
  assert.equal(p._inv.get(28336), 1, "Ancient blood ornament kit granted on defeating all 9 Echo bosses");
  assert.deepEqual(ValEcho.getUnlockedEchoTitles(p).map((t) => t.plain), ["Echo Hunter", "Echo Slayer"]);

  // Reach 100 kills -> "the Awakened", no duplicate Blood Torva kit
  for (let i = ValEcho.ALL_ECHO_BOSSES.length; i < 100; i++) {
    ValEcho._test.onEchoCredited({ player: p, boss: ValEcho.ALL_ECHO_BOSSES[0] }, () => 0.99);
  }
  assert.equal(p._inv.get(28336), 1, "Blood Torva kit only granted once");
  assert.deepEqual(ValEcho.getUnlockedEchoTitles(p).map((t) => t.plain), ["Echo Hunter", "Echo Slayer", "the Awakened"]);
});

test("Echo gear rolls at exact 1/100 for normal accounts (no bossRareMultiplier) and Echo items work outside League", () => {
  const api = makeMockApi(true);
  ValEcho._test.setApi(api);
  Loot.attach(api);
  const p = makeMockPlayer("Val");
  assert.equal(EchoItems.inDemonicPacts(api, p), true);
  assert.equal(EchoItems.inRagingEchoes(api, p), true);

  // Even with bossRareMultiplier=5, roll=0.015 (>= 0.01) must NOT drop Echo gear for normal accounts!
  const miss = Loot.rollUniques("cerberus", 1, {}, () => 0.015, null);
  assert.equal(miss.length, 0);
  // roll=0.005 (< 0.01) MUST drop Echo gear
  const hit = Loot.rollUniques("cerberus", 1, {}, () => 0.005, null);
  assert.ok(hit.length >= 1);
});

test("Echo dry-streak protection: config, 150 boss / 30 raid orb guarantees, 100->150 gear ramp & guarantee, and ::dry", () => {
  const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
  assert.deepEqual(validateDeclaration(ValEcho.DRY_SWITCH, ValEcho.config[ValEcho.DRY_SWITCH]), []);

  const fakeApi = {
    getPluginConfig: (k) => (k === ValEcho.SWITCH || k === ValEcho.DRY_SWITCH ? true : undefined),
    core: { ItemDefinition: { forId: () => ({ isStackable: () => true, getName: () => "Echo orb" }) } },
    emitCustomEvent: () => {},
  };
  ValEcho._test.setApi(fakeApi);
  assert.equal(ValEcho.isDryProtectionEnabled(fakeApi), true);

  const attrs = {};
  const msgs = [];
  const inv = [];
  const player = {
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    getInventory: () => ({ contains: () => true, getFreeSlots: () => 28, add: (id, amt) => inv.push({ id, amt }) }),
    sendMessage: (m) => msgs.push(String(m)),
  };

  // 149 boss kills with bad RNG -> 0 orbs; 150th boss kill -> guaranteed orb and counter resets to 0
  const bossNpc = { getId: () => 8061, getMaxHitpoints: () => 750, getDefinition: () => ({ getId: () => 8061, isBoss: () => true }) };
  for (let i = 1; i <= 149; i++) {
    const drops = [];
    ValEcho._test.onNpcDropsRoll({ player, npc: bossNpc, drops }, () => 0.99);
    assert.equal(drops.length, 0);
  }
  assert.equal(ValEcho.getState(player).dryBossOrbKills, 149);
  const drops150 = [];
  ValEcho._test.onNpcDropsRoll({ player, npc: bossNpc, drops: drops150 }, () => 0.99);
  assert.equal(drops150.length, 1);
  assert.equal(drops150[0].itemId, ValEcho.UNIVERSAL_ECHO_ORB_ID);
  assert.equal(ValEcho.getState(player).dryBossOrbKills, 0, "boss dry streak resets on drop");

  // 29 raids with bad RNG -> 0 orbs; 30th raid -> guaranteed orb and counter resets to 0
  for (let i = 1; i <= 29; i++) ValEcho._test.awardRaidEchoOrb(player, () => 0.99);
  assert.equal(inv.length, 0);
  assert.equal(ValEcho.getState(player).dryRaidOrbClears, 29);
  ValEcho._test.awardRaidEchoOrb(player, () => 0.99);
  assert.equal(inv.length, 1);
  assert.equal(ValEcho.getState(player).dryRaidOrbClears, 0, "raid dry streak resets on drop");

  // Echo gear chance: 1% below 100, rises at 100..149, 100% at 150
  assert.equal(ValEcho.echoGearChanceForDryKills(50), 0.01);
  assert.ok(ValEcho.echoGearChanceForDryKills(100) > 0.01);
  assert.ok(ValEcho.echoGearChanceForDryKills(140) > ValEcho.echoGearChanceForDryKills(110));
  assert.equal(ValEcho.echoGearChanceForDryKills(150), 1);

  // ::dry command outputs all three counters
  msgs.length = 0;
  ValEcho.handleDryCommand({ player });
  assert.ok(msgs.some((m) => m.includes("0/150")));
  assert.ok(msgs.some((m) => m.includes("0/30")));
});

test("Ordinary 150-220 HP monsters (abyssal demons, nechryaels, bloodvelds, gargoyles) do NOT drop Echo orbs or increment dry streak", () => {
  const fakeApi = {
    getPluginConfig: (k) => (k === ValEcho.SWITCH || k === ValEcho.DRY_SWITCH ? true : undefined),
    core: { ItemDefinition: { forId: () => ({ isStackable: () => true, getName: () => "Echo orb" }) } },
    emitCustomEvent: () => {},
  };
  ValEcho._test.setApi(fakeApi);
  const p = makeMockPlayer("Val");
  for (const [id, hp] of [[415, 150], [7397, 170], [7278, 205], [412, 105]]) {
    const mob = { getId: () => id, getMaxHitpoints: () => hp, getDefinition: () => ({ getId: () => id, getHitpoints: () => hp }) };
    const drops = [];
    ValEcho._test.onNpcDropsRoll({ player: p, npc: mob, npcId: id, drops }, () => 0.0001);
    assert.equal(drops.length, 0, "mob " + id + " must not drop Echo orb");
  }
  assert.equal(ValEcho.getState(p).dryBossOrbKills, 0, "ordinary monsters must not increment dryBossOrbKills");
});
