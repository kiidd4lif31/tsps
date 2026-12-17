// Run after a build: node --test tests/val-gwd-unlocked.test.cjs
// Val (MAR-95): "GodWars:unlockAccess" (ValGodWarsUnlocked) -
// 1) No Troll Stronghold quest requirement to move the boulder, crawl through the little crack, or climb down the hole.
// 2) Fire of Unseasonal Warmth (my2arm_fire_gwd) is always lit on login and players never take GWD chill stat/run/spec drain.
// 3) ::teleports "God Wars Dungeon" (gwd-entrance) lands inside GWD next to the climb-up rope at (2882, 5311, 2).
// The switch is unset in world.json: ON on Val's live server (outside node --test), OFF under node --test so base tests pass unchanged.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");

const Rules = require("../plugins/bosses/godwars/Rules.GodWars");
const Common = require("../plugins/bosses/godwars/Common.GodWars");
const GwdData = require("../plugins/bosses/godwars/data/godwars.json");
const Chill = require("../plugins/areas/Chill.plugin");
const FireOfEternalLight = require("../plugins/world/FireOfEternalLight.plugin");
const TeleportInterface = require("../plugins/interface/TeleportInterface.plugin");
const Destinations = require("../plugins/interface/teleportinterface/Destinations.TeleportInterface");

const SWITCH = "GodWars:unlockAccess";
const GWD_LANDING = GwdData.entrance.landing; // [2882, 5311, 2]
const GWD_SURFACE = GwdData.entrance.surface; // [2916, 3745, 0]

const readConfig = PM.getPluginConfig.bind(PM);
function setSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => (key === SWITCH ? value : readConfig(key, fallback)));
}

let core;
let Skill;
let nextIndex = 9800;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  ObjectDefinition.init();
  core = PM.getCoreApi();
  Skill = core.Skill;
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(GWD_LANDING[0], GWD_LANDING[1]);
  core.RegionManager.loadMapFiles(GWD_SURFACE[0], GWD_SURFACE[1]);
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  PM.emitServerStartup({});
});

after(() => {
  PM.emitServerShutdown({});
});

function makePlayer(t, [x, y, z] = GWD_SURFACE) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(nextIndex++);
  p.setUsername("gwdval" + p.getIndex());
  p.setRegistered(true);
  p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(x, y, z));
  t.after(() => p.setRegistered(false));

  const messages = [];
  const varbits = new Map();
  const sender = p.getPacketSender();
  t.mock.method(sender, "sendMessage", (m) => { messages.push(m); return sender; });
  const origVarbit = sender.sendVarbit.bind(sender);
  t.mock.method(sender, "sendVarbit", (id, val) => { varbits.set(id, val); return origVarbit(id, val); });

  return { p, messages, varbits };
}

test("the switch is unset in world.json; base tests keep OSRS GWD rules; Val's live server unlocks GWD", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined, "unset in world.json");
  assert.equal(Rules.valGodWarsUnlocked(), false, "off under node --test");
  assert.equal(Rules.canMoveBoulder(0, 99, 99).ok, false, "base test keeps Troll Stronghold check on boulder");
  assert.equal(Rules.canClimbEntrance(0, true, false).ok, false, "base test keeps Troll Stronghold check on hole");

  const lines = [
    "delete process.env.NODE_TEST_CONTEXT;",
    "require(" + JSON.stringify(path.resolve(__dirname, "../dist/Server")) + ").Server.installProductionPathResolver();",
    "const PM = require(" + JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager")) + ").PluginManager;",
    "(async () => {",
    "  await require(" + JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline")) + ").CachePipeline.initialize(" + JSON.stringify(path.resolve(__dirname, "..")) + ");",
    "  PM.loadFromDirectory(" + JSON.stringify(path.resolve(__dirname, "../plugins")) + ");",
    "  const R = require(" + JSON.stringify(path.resolve(__dirname, "../plugins/bosses/godwars/Rules.GodWars")) + ");",
    '  console.log("LIVE_UNLOCKED=" + R.valGodWarsUnlocked());',
    '  console.log("LIVE_BOULDER=" + R.canMoveBoulder(0, 60, 1).ok);',
    '  console.log("LIVE_HOLE=" + R.canClimbEntrance(0, true, false).ok);',
    "  const TI = require(" + JSON.stringify(path.resolve(__dirname, "../plugins/interface/TeleportInterface.plugin")) + ");",
    "  const D = require(" + JSON.stringify(path.resolve(__dirname, "../plugins/interface/teleportinterface/Destinations.TeleportInterface")) + ");",
    '  console.log("LIVE_TP=" + JSON.stringify(TI._test.tileOf(null, D.byKey("gwd-entrance"))));',
    "  process.exit(0);",
    "})();",
  ];
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", lines.join("\n")], {
    cwd: path.resolve(__dirname, ".."),
    env,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.match(out.stdout, /LIVE_UNLOCKED=true/, out.stdout + out.stderr);
  assert.match(out.stdout, /LIVE_BOULDER=true/, out.stdout + out.stderr);
  assert.match(out.stdout, /LIVE_HOLE=true/, out.stdout + out.stderr);
  assert.match(out.stdout, /LIVE_TP=\[2882,5311,2\]/, out.stdout + out.stderr);
});

test("Val (switch on): no Troll Stronghold quest lock on boulder, little crack, or entrance hole", (t) => {
  setSwitch(t, true);

  // Boulder: quest stage 0 allowed with 60 Str or 60 Agi; level check still applies
  assert.equal(Rules.canMoveBoulder(0, 60, 1).ok, true);
  assert.equal(Rules.canMoveBoulder(0, 1, 60).ok, true);
  assert.equal(Rules.canMoveBoulder(0, 59, 59).ok, false);

  // Entrance hole: quest stage 0 allowed; rope check still applies
  assert.deepEqual(Rules.canClimbEntrance(0, true, false), { ok: true, tiesRope: true });
  assert.deepEqual(Rules.canClimbEntrance(0, false, true), { ok: true, tiesRope: false });
  assert.equal(Rules.canClimbEntrance(0, false, false).ok, false);

  // Little crack: quest stage 0 with 60 Agility passes without quest refusal message
  const { p, messages } = makePlayer(t, [2900, 3713, 0]);
  p.getSkillManager().setMaxLevels(Skill.AGILITY, 60, false).setCurrentLevels(Skill.AGILITY, 60, false);
  const crackId = GwdData.entrance.crack;
  const crackObj = new core.GameObject(crackId, new core.Location(2900, 3713, 0), 10, 0, null);
  const event = { player: p, object: crackObj, definition: ObjectDefinition.forPlayer(crackId, p), objectId: crackId, clickType: 1, option: "crawl-through", location: { x: 2900, y: 3713, z: 0 }, handled: false };
  PM.emitObjectInteraction(event);
  assert.equal(event.handled, true, "little crack click handled");
  assert.ok(!messages.some((m) => /Troll Stronghold/i.test(m)), "no Troll Stronghold quest refusal: " + messages.join(" | "));
});

test("Val (switch on): GWD fire pit is lit on login and players never take chill stat or run/spec drain", (t) => {
  setSwitch(t, true);
  const warmthVarbitId = core.CacheDefinitions.getVarbitId(FireOfEternalLight._test.WARMTH_PIT.varbit);

  // Login lights the GWD Fire of Unseasonal Warmth varbit with no quest or saved attribute
  const { p, varbits } = makePlayer(t, GWD_SURFACE);
  p.getSkillManager().setMaxLevels(Skill.ATTACK, 99, false).setCurrentLevels(Skill.ATTACK, 99, false);
  p.getSkillManager().setMaxLevels(Skill.STRENGTH, 99, false).setCurrentLevels(Skill.STRENGTH, 99, false);
  p.setRunEnergy(100);
  p.setSpecialPercentage(100);

  FireOfEternalLight._test.restoreFires({ player: p });
  assert.equal(varbits.get(warmthVarbitId), 1, "my2arm_fire_gwd varbit sent as 1 on login");

  // chill:protect answers true at GWD entrance and across the Trollheim snowfield
  for (const [x, y] of [[2916, 3745], [2906, 3735], [2850, 3750]]) {
    p.setLocation(new core.Location(x, y, 0));
    const req = { player: p, protected: false };
    PM.emitCustomEvent(Chill.PROTECT_EVENT, req);
    assert.equal(req.protected, true, "chill:protect true at " + x + "," + y);

    // Run 30 chill ticks (3 drain cycles) — stats, run energy, and special attack stay untouched
    Chill._test.timers.delete(p);
    for (let i = 0; i < 30; i++) Chill._test.chill(p);
    assert.equal(p.getSkillManager().getCurrentLevel(Skill.ATTACK), 99, "Attack not drained at " + x + "," + y);
    assert.equal(p.getSkillManager().getCurrentLevel(Skill.STRENGTH), 99, "Strength not drained at " + x + "," + y);
    assert.equal(p.getRunEnergy(), 100, "Run energy not drained at " + x + "," + y);
    assert.equal(p.getSpecialPercentage(), 100, "Special attack not drained at " + x + "," + y);
  }
});

test("Val (switch off): GWD fire pit is not auto-lit on login and chill drains without the fire", (t) => {
  setSwitch(t, false);
  const warmthVarbitId = core.CacheDefinitions.getVarbitId(FireOfEternalLight._test.WARMTH_PIT.varbit);
  const { p, varbits } = makePlayer(t, GWD_SURFACE);
  p.getSkillManager().setMaxLevels(Skill.ATTACK, 99, false).setCurrentLevels(Skill.ATTACK, 99, false);
  p.setRunEnergy(100);
  p.setSpecialPercentage(100);

  FireOfEternalLight._test.restoreFires({ player: p });
  assert.equal(varbits.get(warmthVarbitId), undefined, "my2arm_fire_gwd not auto-lit when switch is off");

  Chill._test.timers.delete(p);
  for (let i = 0; i < 10; i++) Chill._test.chill(p);
  assert.equal(p.getSkillManager().getCurrentLevel(Skill.ATTACK), 98, "Attack drained by 1 when switch is off");
  assert.equal(p.getRunEnergy(), 0, "Run energy emptied on first drain when switch is off");
  assert.equal(p.getSpecialPercentage(), 0, "Special attack emptied on first drain when switch is off");
});

test("Val (switch on): God Wars Dungeon teleport lands inside GWD next to the climb-up rope at (2882, 5311, 2)", (t) => {
  const entry = Destinations.byKey("gwd-entrance");
  assert.ok(entry, "gwd-entrance exists in teleports.json");

  // Verify the target tile is inside GWD and walkable
  assert.deepEqual(GWD_LANDING, [2882, 5311, 2]);
  assert.equal(Common.inDungeon(new core.Location(...GWD_LANDING)), true, "landing tile is inside God Wars Dungeon");
  assert.equal(core.RegionManager.getClipping(GWD_LANDING[0], GWD_LANDING[1], GWD_LANDING[2]) & 0x200000, 0, "landing tile is not blocked");

  // Capture TeleportHandler.teleport destination with switch ON vs OFF
  const destinations = [];
  t.mock.method(core.TeleportHandler, "checkReqs", () => true);
  t.mock.method(core.TeleportHandler, "teleport", (_player, dest) => {
    destinations.push([dest.getX(), dest.getY(), dest.getZ()]);
  });

  const { p } = makePlayer(t, [3087, 3500, 0]);

  setSwitch(t, true);
  TeleportInterface._test.teleport(p, entry);
  assert.deepEqual(destinations.at(-1), [2882, 5311, 2], "switch ON lands inside GWD by the climb-up rope");

  setSwitch(t, false);
  TeleportInterface._test.teleport(p, entry);
  assert.deepEqual(destinations.at(-1), [2916, 3745, 0], "switch OFF keeps Trollheim surface landing");
});
