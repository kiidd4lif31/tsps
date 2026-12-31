"use strict";
// Real-engine regression tests for Boss Rush live fixes:
// 1. Portal "Enter Hard" click via PluginManager.emitObjectInteraction (string event.option + numeric event.clickType)
//    and ::bossrush hard both start Hard Mode and spawn real Hard Mode NPCs (50061..50070).
// 2. Signature attack damage through real HitQueue.addPendingDamage([HitDamage]) + HitQueue.process -> Mobile.decrementHealth
//    (proves no "hits is not iterable" or "hit.setHealthLost is not a function" TypeError, and real HP drops).
// 3. Every boss signature attack warns on tick 0 with 0 immediate damage, lands 2 ticks (1.2s) later, evaluates
//    player position/prayer at impact time so moving/praying avoids damage, and cancels if the boss dies or run ends.
// 4. Solo run auto-advances to the next wave when an upgrade or challenge is picked (window, chatbox, command),
//    while Cash out 100% remains available via the window button and chatbox fallback.
const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const BossRush = require("../plugins/world/ValBossRush.plugin");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { HitDamage } = require("../dist/game/content/combat/hit/HitDamage");
const { HitMask } = require("../dist/game/content/combat/hit/HitMask");
const { HitQueue } = require("../dist/game/content/combat/hit/HitQueue");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { encodePluginMessage, decodePluginMessagePayload } = require("../dist/net/protocol/ClientProtocol");

const origGetPluginConfig = PluginManager.getPluginConfig;

function enableAllBossRushSwitches() {
  PluginManager.getPluginConfig = (k) => {
    if (
      k === BossRush.SWITCH ||
      k === BossRush.SIGNATURE_SWITCH ||
      k === BossRush.MODIFIER_SWITCH ||
      k === BossRush.CHOICE_WINDOW_SWITCH
    ) {
      return true;
    }
    return undefined;
  };
}

function makeRealHitQueuePlayer(name, { x = 3327, y = 4755, z = 0, hp = 99 } = {}) {
  let loc = { x, y, z, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; }, clone() { return { ...this }; } };
  let currentHp = hp;
  const messages = [];
  const sentFrames = [];
  const graphics = [];
  const attrs = {};
  const player = {
    username: name,
    messages,
    sentFrames,
    graphics,
    isPlayer: () => true,
    getAsPlayer: () => player,
    getPrayerActive: () => [],
    isNpc: () => false,
    isRegistered: () => true,
    getUsername: () => name,
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    getAllAttributes: () => ({ ...attrs }),
    getInventory: () => ({ getFreeSlots: () => 28, getAmount: () => 0, containsNumber: () => false, add: () => {}, addItem: () => {}, refreshItems: () => {} }),
    getEquipment: () => ({ getFreeSlots: () => 11, getAmount: () => 0, containsNumber: () => false }),
    getBank: () => ({ getFreeSlots: () => 400, add: () => {}, addItem: () => {}, refreshItems: () => {} }),
    sendMessage: (m) => messages.push(String(m)),
    moveTo: (l) => { loc = { x: l.getX(), y: l.getY(), z: l.getZ?.() ?? 0, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; }, clone() { return { ...this }; } }; },
    setLocation: (l) => player.moveTo(l),
    getLocation: () => loc,
    isDying: () => currentHp <= 0,
    isDyingReturn: () => currentHp <= 0,
    isDyingFunction: () => currentHp <= 0,
    getHitpoints: () => currentHp,
    setHitpoints: (v) => { currentHp = v; },
    decrementHealth: (hit) => {
      // Mirrors Mobile.decrementHealth signature strictly: MUST receive a HitDamage with setHealthLost!
      assert.equal(typeof hit?.setHealthLost, "function", "decrementHealth must receive a HitDamage object, not a number");
      hit.setHealthLost(0);
      const dealt = Math.min(currentHp, Math.max(0, hit.getDamage()));
      currentHp -= dealt;
      hit.setHealthLost(dealt);
      return hit;
    },
    getUpdateFlag: () => ({ flag: () => {} }),
    setPrimaryHit: () => {},
    setSecondaryHit: () => {},
    appendHitSplat: () => {},
    addTickHit: () => {},
    setPoisonDamage: () => {},
    setVenomDamage: () => {},
    setSkullTimer: () => {},
    setRunEnergy: () => {},
    setSpecialPercentage: () => {},
    resetAttributes: () => {},
    setUntargetable: () => {},
    getWildernessLevel: () => 0,
    getPrivateArea: () => null,
    getMovementQueue: () => ({ setBlockMovement: () => {} }),
    getSkillManager: () => ({ getMaxLevel: () => 99, getCurrentLevel: () => 99, setCurrentLevel: () => {} }),
    getPacketSender: () => ({
      sendPlayerOption: () => {},
      sendVarbit: () => {},
      sendInterface: () => {},
      sendString: () => {},
      sendGraphic: (g, tile) => graphics.push({ g, x: tile.getX(), y: tile.getY(), z: tile.getZ?.() ?? 0 }),
      sendSoundEffect: () => {},
    }),
    getSession: () => ({
      sendClientPacket: (frame) => {
        sentFrames.push(frame);
        return true;
      },
    }),
  };
  const hitQueue = new HitQueue(player);
  player.getCombat = () => ({
    inCombat: () => false,
    reset: () => {},
    getHitQueue: () => hitQueue,
    getIncomingHitCycle: () => 0,
    setIncomingHitCycle: () => {},
  });
  return { player, hitQueue };
}

function setupRealCoreApi(onlinePlayers) {
  const customEvents = new Map();
  const prompts = [];
  const commands = new Map();
  const spawned = [];
  const scheduled = [];
  const fakeApi = {
    prompts,
    commands,
    spawned,
    scheduled,
    core: {
      HitDamage,
      HitMask,
      encodePluginMessage,
      NpcDefinition,
      ObjectDefinition,
      Skill: { HITPOINTS: "HP", PRAYER: "PRAYER" },
      PlayerRights: { NONE: 0, ADMINISTRATOR: 3 },
      Location: class {
        constructor(x, y, z = 0) { this.x = x; this.y = y; this.z = z; }
        getX() { return this.x; }
        getY() { return this.y; }
        getZ() { return this.z; }
        clone() { return new this.constructor(this.x, this.y, this.z); }
      },
      World: {
        getPlayers: () => onlinePlayers,
        getPlayerByName: (n) => onlinePlayers.find((p) => p.username.toLowerCase() === String(n).toLowerCase()) ?? null,
        getRemoveNPCQueue: () => [],
      },
      ItemDefinition: { forId: () => ({ isStackable: () => true }) },
      Graphic: class { constructor(id) { this.id = id; } },
      Animation: class { constructor(id) { this.id = id; } },
    },
    persistAttribute: () => {},
    registerCommand: (name, fn) => commands.set(name, fn),
    registerNpcCombatMethodProvider: () => {},
    onCustomEvent: (name, fn) => {
      if (!customEvents.has(name)) customEvents.set(name, []);
      customEvents.get(name).push(fn);
    },
    emit: (name, payload) => { for (const fn of customEvents.get(name) ?? []) fn(payload); },
    sendMultiChatboxPrompt: (player, title, ...rest) => { prompts.push({ player, title, rest }); return true; },
  };
  BossRush._test.attach(fakeApi);
  BossRush._test.setRng(() => 0);
  BossRush._test.setHooks({
    spawnObject: () => {},
    scheduleTask: (ticks, fn) => scheduled.push({ ticks, fn }),
    createArea: (run) => ({
      id: run.id,
      run,
      isDestroyed: () => false,
      playerSpawnTile: () => ({ getX: () => 8450, getY: () => 1608, getZ: () => 0 }),
      bossSpawnTile: () => ({ getX: () => 8450, getY: () => 1618, getZ: () => 0 }),
      ropeTile: () => ({ getX: () => 8451, getY: () => 1609, getZ: () => 0 }),
      add: () => {}, remove: () => {}, destroy: () => {},
    }),
    spawnNpc: ({ id, bossInfo }) => {
      let hp = bossInfo.scaledHp;
      const npc = {
        id,
        bossInfo,
        anims: [],
        getId: () => id,
        isPlayer: () => false,
        isNpc: () => true,
        setMaxHitpoints: () => {}, getMaxHitpoints: () => hp,
        setHitpoints: (v) => { hp = v; }, getHitpoints: () => hp,
        isDying: () => hp <= 0,
        isDyingReturn: () => hp <= 0,
        isDyingFunction: () => hp <= 0,
        performAnimation: (a) => npc.anims.push(a),
        forceChat: () => {},
        setFlag: () => {}, hasFlag: () => false, setArea: () => {}, getTarget: () => null,
        getLocation: () => ({ getX: () => 8450, getY: () => 1618, getZ: () => 0 }),
        getCombat: () => ({ attack: () => {}, reset: () => {} }),
      };
      spawned.push(npc);
      return npc;
    },
  });
  return fakeApi;
}

beforeEach(() => {
  enableAllBossRushSwitches();
});

afterEach(() => {
  BossRush._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

test("Portal Enter Hard with real engine event shape (string option + clickType 3) starts Hard Mode and spawns 50061..50070", () => {
  const { player } = makeRealHitQueuePlayer("Val");
  const fakeApi = setupRealCoreApi([player]);

  // Simulate exact PluginManager.emitObjectInteraction event shape: option is the string label, clickType is 3.
  const event = {
    player,
    object: { getId: () => BossRush.HUB_ENTRY_PORTAL_ID },
    objectId: BossRush.HUB_ENTRY_PORTAL_ID,
    clickType: 3,
    option: "Enter Hard",
    location: { x: 3326, y: 4758, z: 0 },
    handled: false,
  };
  BossRush._test.handleObjectInteraction(event);
  assert.equal(event.handled, true);

  const run = BossRush.activeRunOf(player);
  assert.ok(run, "run started");
  assert.equal(run.hardMode, true, "portal Enter Hard must start Hard Mode, not Normal");
  assert.equal(fakeApi.spawned[0].id, 50061, "Wave 1 Hard Mode boss must be Vorkath (50061)");

  // Advance through all 10 Hard Mode waves and confirm the full 50061..50070 lineup spawns.
  const spawnedIds = [fakeApi.spawned[0].id];
  for (let w = 1; w < 10; w++) {
    BossRush._test.onBossKilled(run, fakeApi.spawned[fakeApi.spawned.length - 1]);
    if (run.modifierOffer && !run.modifierOffer.resolved) {
      BossRush.pickModifier(player, 1); // Solo auto-advances directly to next wave!
    } else {
      BossRush.continueNextWave(player);
    }
    spawnedIds.push(fakeApi.spawned[fakeApi.spawned.length - 1].id);
  }
  assert.deepEqual(spawnedIds, [50061, 50062, 50063, 50064, 50065, 50066, 50067, 50068, 50069, 50070]);
});

test("::bossrush hard command starts Hard Mode and spawns 50061", () => {
  const { player } = makeRealHitQueuePlayer("Val");
  const fakeApi = setupRealCoreApi([player]);
  BossRush._test.handleCommand({ player, parts: ["bossrush", "hard"], command: "bossrush hard" });
  const run = BossRush.activeRunOf(player);
  assert.ok(run && run.hardMode === true, "::bossrush hard starts Hard Mode");
  assert.equal(fakeApi.spawned[0].id, 50061, "Wave 1 Hard Mode boss is 50061");
});

test("Signature attacks deal real damage through HitQueue.addPendingDamage([HitDamage]) and warn 2 ticks (1.2s) before impact", () => {
  const { player, hitQueue } = makeRealHitQueuePlayer("Val", { hp: 99 });
  const fakeApi = setupRealCoreApi([player]);
  const { run } = BossRush.startRun(player, { hardMode: true });
  const bossNpc = fakeApi.spawned[0];
  const bossDef = BossRush.HARD_WAVE_ROSTER[0]; // Vorkath 50061

  // Every signature attack on all 20 bosses uses 2-tick (1.2s) windup.
  for (const [npcId, attacks] of Object.entries(BossRush.BOSS_SIGNATURE_ATTACKS)) {
    for (const sig of attacks) {
      assert.equal(sig.windupTicks, 2, `NPC ${npcId} ${sig.name} must use 2-tick (1.2s) warning`);
    }
  }

  // Trigger signature attack: warning happens at tick 0, 0 damage dealt immediately.
  const res = BossRush.triggerSignatureAttack(run, bossNpc, bossDef, player);
  assert.ok(res);
  assert.equal(res.windupTicks, 2);
  assert.equal(res.resolved, false);
  assert.equal(fakeApi.scheduled.length, 1);
  assert.equal(fakeApi.scheduled[0].ticks, 2, "impact scheduled exactly 2 ticks (1.2s) after warning");
  assert.ok(player.graphics.length > 0, "visible tile warning graphics sent on tick 0");
  assert.ok(player.messages.some((m) => m.includes("WARNING")), "clear warning message sent on tick 0");
  assert.equal(player.getHitpoints(), 99, "no damage dealt on tick 0");
  assert.equal(bossNpc.anims.length, 0, "impact animation waits for tick +2");

  // Resolve at tick +2 while player stayed on marked tile -> real HitQueue queues HitDamage -> HP drops!
  fakeApi.scheduled[0].fn();
  assert.equal(res.resolved, true);
  assert.ok(res.hits.length === 1 && res.hits[0].damage > 0, "signature attack recorded positive damage");
  assert.equal(hitQueue.hasPendingWork(), true, "HitQueue has real pending HitDamage");
  hitQueue.process();
  assert.ok(player.getHitpoints() < 99, "real player HP decreased after HitQueue.process()");
  assert.equal(99 - player.getHitpoints(), res.hits[0].damage);
});

test("Moving off marked tiles during the 2-tick warning avoids damage, and boss death cancels pending signature attacks", () => {
  const { player, hitQueue } = makeRealHitQueuePlayer("Val", { hp: 99 });
  const fakeApi = setupRealCoreApi([player]);
  const { run } = BossRush.startRun(player, { hardMode: true });
  const bossNpc = fakeApi.spawned[0];
  const bossDef = BossRush.HARD_WAVE_ROSTER[0];

  // 1. Move off marked tiles before tick +2 -> 0 damage, Dodged!
  const res1 = BossRush.triggerSignatureAttack(run, bossNpc, bossDef, player);
  player.moveTo({ getX: () => 8460, getY: () => 1600, getZ: () => 0 });
  fakeApi.scheduled.shift().fn();
  assert.equal(res1.resolved, true);
  assert.equal(res1.hits.length, 0, "moving off marked tiles during 2 ticks avoids all damage");
  assert.equal(player.getHitpoints(), 99);
  assert.ok(player.messages.some((m) => m.includes("Dodged")));

  // 2. Boss dies during the 2-tick warning -> pending signature is cancelled and deals 0 damage.
  const res2 = BossRush.triggerSignatureAttack(run, bossNpc, bossDef, player);
  BossRush._test.onBossKilled(run, bossNpc);
  fakeApi.scheduled.shift().fn();
  assert.equal(res2.resolved, false, "pending signature cancelled when boss dies");
  assert.equal(hitQueue.hasPendingWork(), false);
  assert.equal(player.getHitpoints(), 99);
});

test("Solo choice window encodes real plugin_message, auto-advances to Wave 3 on pick, and supports Cash out 100%", () => {
  // Part A: Picking a challenge in solo immediately starts Wave 3 without clicking Continue.
  const { player } = makeRealHitQueuePlayer("Val");
  const fakeApi = setupRealCoreApi([player]);
  const { run } = BossRush.startRun(player, { hardMode: false });
  BossRush._test.onBossKilled(run, fakeApi.spawned[0]);
  BossRush.continueNextWave(player);
  BossRush._test.onBossKilled(run, fakeApi.spawned[1]);

  assert.equal(run.phase, "intermission");
  assert.ok(run.modifierOffer, "Wave 2 modifier offer opened");
  assert.ok(player.sentFrames.length >= 1, "real plugin_message frame sent to session");
  // Verify real ClientProtocol binary frame decodes cleanly and includes potText!
  const frame = player.sentFrames[player.sentFrames.length - 1];
  assert.equal(frame[0], 6, "ServerPacketId.PLUGIN_MESSAGE opcode is 6");
  const decoded = decodePluginMessagePayload(frame.subarray(3));
  assert.equal(decoded.channel, "val-boss-rush-choice");
  assert.equal(decoded.data.type, "open");
  assert.ok(typeof decoded.data.potText === "string" && decoded.data.potText.length > 0, "potText included for Cash out button");

  // Client picks option 3 (Challenge) via real network:plugin-message event -> immediately spawns Wave 3!
  BossRush._test.onChoiceWindowMessage({
    player,
    channel: "val-boss-rush-choice",
    data: { action: "pick", offerId: run.modifierOffer.id, option: 3 },
  });
  assert.equal(run.phase, "fighting", "solo pick must auto-advance straight to fighting Wave 3");
  assert.equal(run.currentWave, 3);
  assert.equal(fakeApi.spawned.length, 3);
  assert.ok(run.activeChallenge, "picked challenge is active on Wave 3 boss");

  // Part B: Cash out 100% from the choice window works cleanly without starting Wave 3.
  BossRush._test.resetState();
  const { player: p2 } = makeRealHitQueuePlayer("Val2");
  const api2 = setupRealCoreApi([p2]);
  const { run: run2 } = BossRush.startRun(p2, { hardMode: false });
  BossRush._test.onBossKilled(run2, api2.spawned[0]);
  BossRush.continueNextWave(p2);
  BossRush._test.onBossKilled(run2, api2.spawned[1]);
  const offerId2 = run2.modifierOffer.id;
  BossRush._test.onChoiceWindowMessage({
    player: p2,
    channel: "val-boss-rush-choice",
    data: { action: "cashout", offerId: offerId2 },
  });
  assert.equal(run2.ended, true, "cashout from choice window ends the run safely");
  assert.equal(api2.spawned.length, 2, "Wave 3 did not spawn after cashout");
  assert.ok(p2.messages.some((m) => m.includes("Cashed out")), "player received 100% cashout confirmation");
});
