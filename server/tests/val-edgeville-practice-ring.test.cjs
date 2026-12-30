// Run: node --test tests/val-edgeville-practice-ring.test.cjs
// Val: Edgeville Safe 1v1 PK Practice Ring replacing Doris's house / old Edgeville gambling house.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, beforeEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { Location } = require("../dist/game/model/Location");
const { World } = require("../dist/game/World");
const { ObjectSpawnDefinitionLoader } = require("../dist/game/definition/loader/impl/ObjectSpawnDefinitionLoader");

const Ring = require("../plugins/world/ValEdgevillePracticeRing.plugin.js");
const Casino = require("../plugins/world/ValEdgevilleCasino.plugin.js");
const T = Ring._test;
const CT = Casino._test;

const ROOT = path.resolve(__dirname, "..");
const worldJson = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "definitions", "world.json"), "utf8"));
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

let core;

function mockSwitches(t, overrides) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : readConfig(key, fallback),
  );
}

function makeMockPlayer({ name = "ValTester", x = 3079, y = 3498, z = 0, hp = 99, prayer = 99, spec = 50, run = 40, isBot = false } = {}) {
  let loc = new Location(x, y, z);
  const messages = [];
  const optionsSent = [];
  const varbitsSent = [];
  const levels = new Map();
  let specialPct = spec;
  let runEnergy = run;
  let poison = 6;
  let venom = 0;
  let combatResetCount = 0;
  let hitQueueCleared = 0;
  let registered = true;

  const skillMgr = {
    getMaxLevel: () => 99,
    setCurrentLevel: (skill, lvl) => levels.set(skill, lvl),
  };

  const packetSender = {
    sendPlayerOption: (slot, text, top) => optionsSent.push({ slot, text, top }),
    sendVarbit: (id, val) => varbitsSent.push({ id, val }),
    sendRunEnergy: () => {},
    updateSpecialAttackOrb: () => {},
    sendSpecialAttackState: () => {},
  };

  const hitQueue = {
    clearIncoming: () => { hitQueueCleared++; },
    clear: () => { hitQueueCleared++; },
    releaseIncomingHold: () => {},
  };

  const combat = {
    reset: () => { combatResetCount++; },
    getHitQueue: () => hitQueue,
  };

  const p = {
    isPlayer: () => true,
    isPlayerBot: () => isBot,
    getAsPlayer: () => p,
    getUsername: () => name,
    getName: () => name,
    getDisplayName: () => name,
    isRegistered: () => registered,
    setRegistered: (v) => { registered = v; },
    getLocation: () => loc,
    moveTo: (next) => { loc = next; },
    setPositionToFace: () => {},
    sendMessage: (m) => messages.push(String(m)),
    getPacketSender: () => packetSender,
    getSkillManager: () => skillMgr,
    getCombat: () => combat,
    setSpecialPercentage: (v) => { specialPct = v; },
    getSpecialPercentage: () => specialPct,
    setRunEnergy: (v) => { runEnergy = v; },
    getRunEnergy: () => runEnergy,
    setPoisonDamage: (v) => { poison = v; },
    getPoisonDamage: () => poison,
    setVenomDamage: (v) => { venom = v; },
    getVenomDamage: () => venom,
    _messages: messages,
    _optionsSent: optionsSent,
    _varbitsSent: varbitsSent,
    _levels: levels,
    _getStats: () => ({ specialPct, runEnergy, poison, venom, combatResetCount, hitQueueCleared }),
  };
  return p;
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  await ObjectDefinition.init();
  RegionManager.init();
  core = PluginManager.getCoreApi();
  ObjectDefinition.totalObjects = core.CacheDefinitions.getCounts().objects;
  for (let x = 3072; x <= 3096; x += 8) {
    for (let y = 3480; y <= 3504; y += 8) {
      RegionManager.loadMapFiles(x, y);
    }
  }
  new ObjectSpawnDefinitionLoader().load();
  PluginManager.loadFromDirectory(path.join(ROOT, "plugins"));
  ObjectDefinition.invalidateCache?.();
});

beforeEach(() => {
  T.reset();
});

test("switch Val:edgevillePracticeRing is unset in world.json, OFF under node --test, ON live, and explicit config wins", (t) => {
  assert.equal(Object.prototype.hasOwnProperty.call(worldJson.pluginConfig || {}, T.SWITCH), false);
  assert.equal(T.isEnabled(), false, "default OFF under node --test");

  mockSwitches(t, { [T.SWITCH]: true });
  assert.equal(T.isEnabled(), true);

  mockSwitches(t, { [T.SWITCH]: false });
  assert.equal(T.isEnabled(), false);

  const savedCtx = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    mockSwitches(t, {});
    assert.equal(T.isEnabled(), true, "default ON live outside node --test");
  } finally {
    if (savedCtx !== undefined) process.env.NODE_TEST_CONTEXT = savedCtx;
  }
});

test("Edgeville Casino stops spawning Edgeville tables and rejects Edgeville proximity when Practice Ring is ON, while Emir's Arena stays active", (t) => {
  mockSwitches(t, {
    [T.SWITCH]: true,
    [CT.SWITCH]: true,
    "Val:gambaArena": true,
  });

  const res = CT.clearHouseAndSpawnTables(core);
  assert.equal(res.spawned, false, "Edgeville casino must not spawn tables when Practice Ring is ON");

  const edgevillePlayer = makeMockPlayer({ x: 3079, y: 3492, z: 0 });
  const emirsArenaPlayer = makeMockPlayer({ x: 3368, y: 3272, z: 0 });
  assert.equal(CT.isNearCasino(edgevillePlayer), false, "Edgeville is no longer a casino");
  assert.equal(CT.isNearCasino(emirsArenaPlayer), true, "Emir's Arena gambling remains active");
});

test("clears Doris's house (z=0 walls/door/furniture/rugs and z=1 roof), vetoes Doris, preserves outer courtyard/bank, and builds walkable fenced 5x8 Combat Ring", (t) => {
  mockSwitches(t, { [T.SWITCH]: true });

  // Veto Doris inside footprint, allow bank NPC outside
  assert.equal(T.canSpawnNpc({ id: T.DORIS_NPC_ID, location: new Location(3079, 3492, 0) }), false);
  assert.equal(T.canSpawnNpc({ id: 1613, location: new Location(3096, 3489, 0) }), true);

  const res = T.clearHouseAndBuildRing(core);
  assert.ok(res.clearedGround > 40, "cleared z=0 house walls, door, furniture, and rugs");
  assert.equal(res.clearedRoof, 70, "cleared all 70 z=1 roof objects");
  assert.equal(res.spawnedObjects, 70, "spawned 40 floor mats + 26 straight ropes + 4 corner posts");

  // Confirm z=1 roof is completely gone from MapObjects and recorded in World.getRemovedObjects() for clients
  let remainingRoof = 0;
  for (let x = T.HOUSE_FOOTPRINT.minX; x <= T.HOUSE_FOOTPRINT.maxX; x++) {
    for (let y = T.HOUSE_FOOTPRINT.minY; y <= T.HOUSE_FOOTPRINT.maxY; y++) {
      const list = MapObjects.getObjectsAt(new Location(x, y, 1), null) || [];
      remainingRoof += list.length;
    }
  }
  assert.equal(remainingRoof, 0, "no z=1 roof objects remain");
  const removedRoofCount = World.getRemovedObjects().filter((o) => {
    const l = o.getLocation();
    return l.getZ() === 1 && l.getX() >= T.HOUSE_FOOTPRINT.minX && l.getX() <= T.HOUSE_FOOTPRINT.maxX
      && l.getY() >= T.HOUSE_FOOTPRINT.minY && l.getY() <= T.HOUSE_FOOTPRINT.maxY;
  }).length;
  assert.equal(removedRoofCount, 70, "all 70 z=1 roof removals queued for client LOC_DEL");

  // Confirm house walls (12278), front door (1535), and any casino tables (65002/65003) are gone
  for (let x = T.HOUSE_FOOTPRINT.minX; x <= T.HOUSE_FOOTPRINT.maxX; x++) {
    for (let y = T.HOUSE_FOOTPRINT.minY; y <= T.HOUSE_FOOTPRINT.maxY; y++) {
      const list = MapObjects.getObjectsAt(new Location(x, y, 0), null) || [];
      for (const o of list) {
        assert.notEqual(o.getId(), 12278, "house wall removed");
        assert.notEqual(o.getId(), 1535, "house door removed");
        assert.notEqual(o.getId(), 65002, "Blackjack table removed");
        assert.notEqual(o.getId(), 65003, "Roulette table removed");
      }
    }
  }

  // Confirm outer courtyard fence (979) and north double gate (1560/1558) are preserved
  const westOuter = MapObjects.getObjectsAt(new Location(3075, 3492, 0), null) || [];
  assert.ok(westOuter.some((o) => o.getId() === 979), "outer courtyard wall preserved");
  const northGateW = MapObjects.getObjectsAt(new Location(3079, 3501, 0), null) || [];
  const northGateE = MapObjects.getObjectsAt(new Location(3080, 3501, 0), null) || [];
  assert.ok(northGateW.some((o) => o.getId() === 1560), "north courtyard gate (1560) preserved");
  assert.ok(northGateE.some((o) => o.getId() === 1558), "north courtyard gate (1558) preserved");

  // Confirm all 40 interior tiles have a ring mat and are walkable (no solid/wall clipping inside)
  for (let x = T.RING_INTERIOR.minX; x <= T.RING_INTERIOR.maxX; x++) {
    for (let y = T.RING_INTERIOR.minY; y <= T.RING_INTERIOR.maxY; y++) {
      const list = MapObjects.getObjectsAt(new Location(x, y, 0), null) || [];
      assert.ok(
        list.some((o) => [T.RING_MAT_CORNER_ID, T.RING_MAT_SIDE_ID, T.RING_MAT_MIDDLE_ID].includes(o.getId())),
        "ring mat at (" + x + "," + y + ")",
      );
      const clip = RegionManager.getClipping(x, y, 0, null);
      // Interior tiles must have zero full-tile block (0x20000 / 0x100)
      assert.equal(clip & 0x20100, 0, "interior tile (" + x + "," + y + ") is not blocked (clip=0x" + clip.toString(16) + ")");
    }
  }

  // Confirm ropes block stepping across the north/south/east/west perimeter
  assert.equal(RegionManager.blockedNorth(new Location(3079, 3496, 0), null), true, "north rope blocks walking out north");
  assert.equal(RegionManager.blockedSouth(new Location(3079, 3489, 0), null), true, "south rope blocks walking out south");
  assert.equal(RegionManager.blockedWest(new Location(3077, 3492, 0), null), true, "west rope blocks walking out west");
  assert.equal(RegionManager.blockedEast(new Location(3081, 3492, 0), null), true, "east rope blocks walking out east");
});

test("dialog chooses tier, spawns PK bot, isolates 1v1 combat, rejects 2nd player politely, handles safe win/loss/forfeit/logout/leave", (t) => {
  mockSwitches(t, { [T.SWITCH]: true });

  const prompts = [];
  const botCalls = [];
  const fakeBot = makeMockPlayer({ name: "Practice_Elite_1", x: 3079, y: 3490, z: 0, isBot: true });

  T.setApi({
    core,
    sendMultiChatboxPrompt: (player, title, ...rest) => {
      const options = [];
      for (let i = 0; i < rest.length; i += 2) {
        options.push({ label: rest[i], fn: rest[i + 1] });
      }
      prompts.push({ player, title, options });
    },
    emitCustomEvent: () => {},
  });

  T.setBotControl((payload) => {
    botCalls.push(payload);
    if (payload.action === "deploy") {
      return { result: { ok: true, spawned: ["Practice_Elite_1"], plan: "practice_plan_1" } };
    }
    return { result: { ok: true } };
  });

  const p1 = makeMockPlayer({ name: "Val", x: 3079, y: 3498, z: 0 });
  const p2 = makeMockPlayer({ name: "Spectator", x: 3079, y: 3498, z: 0 });

  // Clicking a POH combat ring far away is ignored
  assert.equal(T.onRingRopeClick({ player: p1, location: new Location(2000, 2000, 0) }), false);

  // Clicking our Edgeville ring rope opens the 4-tier dialog
  assert.equal(T.onRingRopeClick({ player: p1, location: new Location(3079, 3497, 0) }), true);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].options.length, 5, "Easy, Medium, Hard, Elite, Cancel");
  assert.match(prompts[0].options[0].label, /Easy/);
  assert.match(prompts[0].options[1].label, /Medium/);
  assert.match(prompts[0].options[2].label, /Hard/);
  assert.match(prompts[0].options[3].label, /Elite/);

  // Pick Elite
  prompts[0].options[3].fn();
  assert.equal(botCalls.length, 1);
  assert.equal(botCalls[0].action, "deploy");
  assert.equal(botCalls[0].script, "pvp_fighter");
  assert.equal(botCalls[0].params.profile, "elite");
  assert.equal(botCalls[0].params.kit, "elite_nh_ags");
  assert.equal(p1.getLocation().getX(), T.PLAYER_SPAWN.x);
  assert.equal(p1.getLocation().getY(), T.PLAYER_SPAWN.y);
  assert.ok(p1._optionsSent.some((o) => o.text === "Attack" && o.top === true), "Attack player option enabled");

  // Bind fakeBot onto active match (as World lookup would live)
  const match = T.getActiveMatch();
  match.bot = fakeBot;

  // 1v1 combat isolation via Area.canAttack
  const area = T.createPracticeRingArea(core);
  assert.equal(area.canAttack(p1, fakeBot), true, "player can attack their practice bot");
  assert.equal(area.canAttack(fakeBot, p1), true, "practice bot can attack the player");
  const p2Inside = makeMockPlayer({ name: "Intruder", x: 3078, y: 3492, z: 0 });
  assert.equal(area.canAttack(p2Inside, p1), false, "third party cannot attack player");
  assert.equal(area.canAttack(p2Inside, fakeBot), false, "third party cannot attack practice bot");
  assert.equal(area.canAttack(p1, p2Inside), false, "player cannot attack third party");

  // Second player clicking the ring gets a polite busy message
  assert.equal(T.onRingRopeClick({ player: p2, location: new Location(3079, 3497, 0) }), true);
  assert.ok(p2._messages.some((m) => /occupied by Val/i.test(m)), "polite busy message sent");

  // Safe death when player loses: preventDeath=true, full restore, moved out, bot despawned
  p1.setSpecialPercentage(10);
  p1.setRunEnergy(20);
  p1.setPoisonDamage(8);
  const lossEvent = { player: p1, preventDeath: false };
  T.onPlayerBeforeDeath(lossEvent);
  assert.equal(lossEvent.preventDeath, true, "player death prevented (safe ring)");
  assert.equal(T.getActiveMatch(), null, "match cleared after loss");
  assert.equal(p1.getLocation().getX(), T.EXIT_TILE.x);
  assert.equal(p1.getLocation().getY(), T.EXIT_TILE.y);
  assert.equal(p1.getSpecialPercentage(), 100, "special attack restored to 100%");
  assert.equal(p1.getRunEnergy(), 100, "run energy restored to 100%");
  assert.equal(p1.getPoisonDamage(), 0, "poison cured");
  assert.ok(botCalls.some((c) => c.action === "stop" && c.id === "practice_plan_1"), "bot plan stopped");
  assert.ok(botCalls.some((c) => c.action === "remove" && c.username === "Practice_Elite_1"), "bot removed");

  // Start a Medium match and test bot death (player victory)
  T.startPracticeMatch(p1, "medium");
  T.getActiveMatch().bot = fakeBot;
  const winEvent = { player: fakeBot, preventDeath: false };
  T.onPlayerBeforeDeath(winEvent);
  assert.equal(winEvent.preventDeath, true, "bot death prevented (no loot/bones/kill credit)");
  assert.equal(T.getActiveMatch(), null, "match cleared after win");
  assert.ok(p1._messages.some((m) => /Victory/i.test(m)));

  // Start an Easy match and test forfeit via clicking rope while inside
  T.startPracticeMatch(p1, "easy");
  assert.equal(T.onRingRopeClick({ player: p1, location: new Location(3079, 3497, 0) }), true);
  const forfeitPrompt = prompts[prompts.length - 1];
  assert.match(forfeitPrompt.title, /forfeit/i);
  forfeitPrompt.options[0].fn();
  assert.equal(T.getActiveMatch(), null, "match cleared on forfeit");
  assert.equal(p1.getLocation().getY(), T.EXIT_TILE.y);

  // Start a Hard match and test logout cleanup
  T.startPracticeMatch(p1, "hard");
  T.onPlayerLogout({ player: p1 });
  assert.equal(T.getActiveMatch(), null, "match cleared on logout");

  // Start an Easy match and test teleport/leaving ring cleanup via Area.postLeave
  T.startPracticeMatch(p1, "easy");
  area.postLeave(p1, false);
  assert.equal(T.getActiveMatch(), null, "match cleared when player leaves/teleports out");
});

test("logout, re-login safety net, bot teleport veto, and allowed deploy activity", (t) => {
  mockSwitches(t, { [T.SWITCH]: true });
  const { Location } = core;
  T.reset();

  const botCalls = [];
  const fakeBot = makeMockPlayer({ name: "Practice_Easy_1", x: 3079, y: 3490, z: 0 });
  T.setApi({
    core,
    emitCustomEvent() {},
    sendMultiChatboxPrompt() {},
  });
  T.setBotControl((payload) => {
    botCalls.push(payload);
    if (payload.action === "deploy") {
      return { result: { ok: true, spawned: ["Practice_Easy_1"], plan: "practice_plan_2" } };
    }
    return { result: { ok: true } };
  });

  const p1 = makeMockPlayer({ name: "Val", x: 3079, y: 3498, z: 0 });
  const area = T.createPracticeRingArea(core);

  // Deploy must not pass a custom activity that world.json's Bots:allowedActivities rejects
  T.startPracticeMatch(p1, "easy");
  assert.equal(botCalls[0].activity, undefined, "deploy omits custom activity so stock world.json allows it");
  T.getActiveMatch().bot = fakeBot;

  // Practice bot cannot teleport out, while human player is not blocked
  assert.equal(area.canTeleport(fakeBot), false, "practice bot is blocked from teleporting out");
  assert.equal(area.canTeleport(p1), null, "human player is free to teleport out");

  // Area.postLeave(..., true) on logout moves player to EXIT_TILE BEFORE persistence save
  p1.moveTo(new Location(3079, 3495, 0));
  area.postLeave(p1, true);
  assert.equal(T.getActiveMatch(), null, "match ended on logout postLeave");
  assert.equal(p1.getLocation().getX(), T.EXIT_TILE.x, "logged-out player placed at EXIT_TILE.x");
  assert.equal(p1.getLocation().getY(), T.EXIT_TILE.y, "logged-out player placed at EXIT_TILE.y");

  // Re-login safety net: a player logging in inside the ring without an active match is stepped out
  p1.moveTo(new Location(3079, 3493, 0));
  T.onPlayerLogin({ player: p1 });
  assert.equal(p1.getLocation().getX(), T.EXIT_TILE.x, "re-logged player moved out to EXIT_TILE.x");
  assert.equal(p1.getLocation().getY(), T.EXIT_TILE.y, "re-logged player moved out to EXIT_TILE.y");
});

test("missing practice bot and server shutdown end the match safely and free the ring", (t) => {
  mockSwitches(t, { [T.SWITCH]: true });
  T.reset();
  T.setApi({ core, emitCustomEvent() {}, sendMultiChatboxPrompt() {} });
  const spawn = (payload) => payload.action === "deploy"
    ? { result: { ok: true, spawned: ["Practice_Easy_1"], plan: "practice_plan_cleanup" } }
    : { result: { ok: true } };
  const p1 = makeMockPlayer({ name: "Val", x: 3079, y: 3498, z: 0 });
  const area = T.createPracticeRingArea(core);

  for (const cause of ["missing", "outside", "shutdown"]) {
    T.setBotControl(spawn);
    const bot = makeMockPlayer({ name: "Practice_Easy_1", x: 3079, y: 3490, z: 0, isBot: true });
    assert.equal(T.startPracticeMatch(p1, "easy").ok, true);
    const match = T.getActiveMatch();
    match.bot = bot;

    if (cause === "shutdown") {
      T.onShutdown();
    } else {
      T.setBotControl(null);
      match.startedAt = Date.now() - 6000;
      area.process(p1);
      assert.equal(T.getActiveMatch(), match, "healthy match continues");
      if (cause === "missing") bot.setRegistered(false);
      else bot.moveTo(new core.Location(3079, 3498, 0));
      area.process(p1);
    }
    assert.equal(T.getActiveMatch(), null, cause + " frees the ring");
    assert.equal(p1.getLocation().getX(), T.EXIT_TILE.x);
    assert.equal(p1.getLocation().getY(), T.EXIT_TILE.y);
    assert.equal(p1.getSpecialPercentage(), 100);
  }
  T.reset();
});
