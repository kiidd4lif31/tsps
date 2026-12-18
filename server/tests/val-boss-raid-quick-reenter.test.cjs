// Val: Boss & Raid Quick Re-enter / Fast Respawn (::reenter, ::refight, ::fastrespawn).
// Run after build: node --test tests/val-boss-raid-quick-reenter.test.cjs
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { NPCDeathTask } = require("../dist/game/task/impl/NPCDeathTask");
const { NPCRespawnTask } = require("../dist/game/task/impl/NPCRespawnTask");
const { TaskManager } = require("../dist/game/task/TaskManager");
const Quick = require("../plugins/world/ValBossRaidQuickReenter.plugin.js");
const A = Quick._test;
const SWITCH = "Val:bossRaidQuickReenter";
const ZULRAH = 2042;
const GENERAL_GRAARDOR = 2215;
const GOBLIN = 3029;

let core;
let next = 8300;
const readConfig = PM.getPluginConfig.bind(PM);
let switchValue = true;
const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "val-reenter-")), "state.json");

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); core.ObjectDefinition.init(); PM.emitServerStartup({});
  PM.getPluginConfig = (key, fallback) => (key === SWITCH ? switchValue : readConfig(key, fallback));
  A.setApi({ core });
  A.setStateFile(stateFile);
  A.installHooks();
});
after(() => { PM.emitServerShutdown({}); setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref(); });

function player(t, name = "valre") {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const session = new PlayerSession(channel);
  const p = new Player(session);
  p.setIndex(next++); p.setUsername(name + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0)); p.needsPlacement = false;
  session.setPlayer(p);
  const connection = new ClientConnection(channel); connection.player = p;
  const messages = [];
  t.mock.method(p.getPacketSender(), "sendMessage", (m) => { messages.push(String(m)); return p.getPacketSender(); });
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); switchValue = true; A.setFast(true); });
  return { p, messages };
}

/** A dead NPC stand-in whose engine respawn is `respawn` ticks; returns the respawn tasks it queued. */
function deadNpc(id, respawn) {
  return {
    isRegistered: () => true,
    getMovementQueue: () => ({ setBlockMovement() { return { reset() {} }; }, getLastMoveCycle: () => -1 }),
    getCombat: () => ({ getKiller: () => null, getLastDamager: () => null, getRecentDamagers: () => [], reset() {}, setUnderAttack() {} }),
    performAnimation() {},
    getCurrentDefinition: () => ({ getId: () => id, getDeathAnim: () => -1, getDeathSound: () => 0, getDeathTicks: () => 2, getName: () => core.CacheDefinitions.getNpc(id)?.name }),
    getDefinition: () => ({ getRespawn: () => respawn, getId: () => id }),
    setMobileInteraction() {},
    getId: () => id,
    getContentId: () => id,
    getLocation: () => new core.Location(3222, 3218, 0),
    getSpawnPosition: () => new core.Location(3222, 3218, 0),
    getArea: () => null,
    setDying() {},
    setNpcTransformationId() {},
    clone() { return this; },
    getPrivateArea: () => null,
    getOwner: () => null,
    getAttribute: () => undefined,
    setAttribute() {},
    isDyingFunction: () => false,
  };
}

function respawnDelayOf(npc) {
  const queued = [];
  const submit = TaskManager.submit;
  TaskManager.submit = function (task) { if (task instanceof NPCRespawnTask) queued.push(task); return submit.call(this, task); };
  try {
    new NPCDeathTask(npc).remove();
  } finally {
    TaskManager.submit = submit;
  }
  for (const task of queued) task.stop();
  return queued.map((task) => task.getDelay());
}

function run(p, command, ...parts) {
  (command === "fastrespawn" ? A.fastRespawnCommand : A.reenterCommand)({ player: p, parts: [command, ...parts] });
}

test("the switch is off under node --test when unset, declared by the plugin, and unset in world.json", () => {
  assert.equal(readConfig(SWITCH, undefined), undefined);
  switchValue = undefined;
  const savedCtx = process.env.NODE_TEST_CONTEXT;
  assert.equal(A.isEnabled(), false, "off under node --test");
  delete process.env.NODE_TEST_CONTEXT;
  assert.equal(A.isEnabled(), true, "on live outside node --test");
  process.env.NODE_TEST_CONTEXT = savedCtx;
  switchValue = false;
  assert.equal(A.isEnabled(), false, "explicit false wins");
  switchValue = true;
  assert.ok(Quick.config[SWITCH], "declared");
});

test("::reenter, ::refight and ::fastrespawn are registered", (t) => {
  const { p } = player(t);
  const cmds = PM.getRegisteredCommands(p).map((c) => c.command);
  for (const c of ["reenter", "refight", "fastrespawn"]) assert.ok(cmds.includes(c), c + " registered");
});

test("fast respawn: boss engine respawns are shortened to 5 ticks, non-bosses keep theirs", () => {
  switchValue = true; A.setFast(true);
  assert.equal(A.isBossId(ZULRAH), true);
  assert.equal(A.isBossId(GENERAL_GRAARDOR), true);
  assert.equal(A.isBossId(GOBLIN), false);
  assert.deepEqual(respawnDelayOf(deadNpc(GENERAL_GRAARDOR, 150)), [5], "GWD general 150 -> 5");
  assert.deepEqual(respawnDelayOf(deadNpc(GOBLIN, 25)), [25], "goblin unchanged");
  assert.deepEqual(respawnDelayOf(deadNpc(GENERAL_GRAARDOR, 3)), [3], "already short stays");
  const skipped = deadNpc(GENERAL_GRAARDOR, 150); skipped.__skipDefaultRespawn = true;
  assert.deepEqual(respawnDelayOf(skipped), [], "plugin-managed deaths queue no engine respawn");
});

test("fast respawn off (::fastrespawn off) and switch off leave boss respawns vanilla", (t) => {
  const { p } = player(t);
  run(p, "fastrespawn", "off");
  assert.equal(A.getFast(), false);
  assert.deepEqual(respawnDelayOf(deadNpc(GENERAL_GRAARDOR, 150)), [150]);
  run(p, "fastrespawn", "on");
  assert.equal(A.getFast(), true);
  assert.deepEqual(respawnDelayOf(deadNpc(GENERAL_GRAARDOR, 150)), [5]);
  switchValue = false;
  assert.deepEqual(respawnDelayOf(deadNpc(GENERAL_GRAARDOR, 150)), [150], "switch off: vanilla");
});

test("plugin-managed boss respawn sites are recognised by file:line only", () => {
  assert.equal(A.stackIsRespawnSite("Error\n    at later (/x/plugins/bosses/alchemicalhydra/Lair.AlchemicalHydra.js:105:3)"), true);
  assert.equal(A.stackIsRespawnSite("Error\n    at later (/x/plugins/bosses/alchemicalhydra/Lair.AlchemicalHydra.js:106:3)"), false);
  assert.equal(A.stackIsRespawnSite("Error\n    at later (/x/plugins/bosses/vorkath/Wake.Vorkath.js:78:5)"), false);
  for (const [file, line] of A.RESPAWN_SITES) {
    const src = fs.readFileSync(path.resolve(__dirname, "../plugins", file), "utf8").split("\n")[line - 1];
    assert.match(src, /later\(|new .*Task|Task\(/, file + ":" + line + " schedules a delayed task: " + src);
  }
});

test("plugin-managed respawn tasks submitted through TaskManager are shortened only from respawn sites", () => {
  switchValue = true; A.setFast(true);
  const site = require(fakeHydraSite());
  const respawn = new core.Task(43, null, false);
  site(respawn);
  assert.equal(respawn.getDelay(), 5, "Hydra respawn 43 -> 5");
  respawn.stop();
  const other = new core.Task(43, null, false);
  site.other(other);
  assert.equal(other.getDelay(), 43, "same file, other line: unchanged");
  other.stop();
  A.setFast(false);
  const off = new core.Task(43, null, false);
  site(off);
  assert.equal(off.getDelay(), 43, "fast respawn off: unchanged");
  off.stop();
  A.setFast(true);
});

/** A stand-in boss file whose respawn call sits on line 105, like Lair.AlchemicalHydra.js. */
function fakeHydraSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "val-reenter-site-"));
  const sub = path.join(dir, "bosses", "alchemicalhydra");
  fs.mkdirSync(sub, { recursive: true });
  const file = path.join(sub, "Lair.AlchemicalHydra.js");
  const lines = ["const { TaskManager } = require(" + JSON.stringify(path.resolve(__dirname, "../dist/game/task/TaskManager")) + ");",
    "module.exports = function respawnLater(task) {", "  const later = (t) => TaskManager.submit(t);"];
  while (lines.length < 104) lines.push("");
  lines.push("  later(task); // line 105: the respawn site", "};", "module.exports.other = function other(task) { TaskManager.submit(task); };");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

function killBoss(p, id) {
  const npc = deadNpc(id, 25);
  PM.emitNpcDeath({ killer: p, damagers: [p], npc, npcId: id, location: { x: 0, y: 0, z: 0 }, remains: null });
}

function at(p) {
  const l = p.getLocation();
  return [l.getX(), l.getY(), l.getZ()];
}

function teleports(t, p) {
  const calls = [];
  t.mock.method(core.TeleportHandler, "teleport", (pl, target) => { calls.push([target.getX(), target.getY(), target.getZ()]); });
  return calls;
}

test("a boss kill records that boss's entrance; raid bosses record the raid lobby", (t) => {
  const { p } = player(t);
  assert.equal(A.saved(p), null);
  killBoss(p, ZULRAH);
  assert.equal(A.saved(p).key, "zulrah");
  assert.deepEqual([A.saved(p).x, A.saved(p).y], [2196, 3056]);
  killBoss(p, 8061);
  assert.equal(A.saved(p).key, "vorkath");
  killBoss(p, GOBLIN);
  assert.equal(A.saved(p).key, "vorkath", "non-boss kill keeps the last boss");
  killBoss(p, 7551);
  assert.equal(A.saved(p).key, "chambers-of-xeric", "Great Olm -> CoX entrance");
  killBoss(p, 11789);
  assert.equal(A.saved(p).key, "tombs-of-amascut", "Akkha -> ToA lobby");
});

test("standing at a boss entrance or raid lobby records it", (t) => {
  const { p } = player(t);
  p.setLocation(new core.Location(2272, 4052, 0));
  A.onLocationChange({ player: p });
  assert.equal(A.saved(p).key, "vorkath");
  p.setLocation(new core.Location(3358, 9113, 0));
  A.onLocationChange({ player: p });
  assert.equal(A.saved(p).key, "tombs-of-amascut");
  p.setLocation(new core.Location(3222, 3218, 0));
  A.onLocationChange({ player: p });
  assert.equal(A.saved(p).key, "tombs-of-amascut", "Lumbridge records nothing");
  A.onRaidStarted({ players: [p], activity: "the Theatre of Blood" });
  assert.equal(A.saved(p).key, "theatre-of-blood");
});

test("::reenter and ::refight teleport back to the saved entrance; status shows it", (t) => {
  const { p, messages } = player(t);
  const calls = teleports(t, p);
  killBoss(p, ZULRAH);
  run(p, "reenter", "status");
  assert.ok(messages.some((m) => /Last boss \/ raid: .*Zulrah/.test(m)), messages.join(" | "));
  run(p, "reenter");
  assert.deepEqual(calls, [[2196, 3056, 0]]);
  killBoss(p, GENERAL_GRAARDOR);
  run(p, "refight");
  assert.deepEqual(calls[1], [2862, 5354, 2]);
});

test("guards: nothing recorded, in combat, and switch off", (t) => {
  const { p, messages } = player(t);
  const calls = teleports(t, p);
  run(p, "reenter");
  assert.equal(calls.length, 0);
  assert.ok(messages.some((m) => /No boss or raid recorded yet/.test(m)), messages.join(" | "));
  run(p, "reenter", "status");
  assert.ok(messages.some((m) => /No boss or raid recorded yet/.test(m)));
  killBoss(p, ZULRAH);
  t.mock.method(core.CombatFactory, "inCombat", () => true);
  run(p, "reenter");
  assert.equal(calls.length, 0, "refused in combat");
  assert.ok(messages.some((m) => /while you're in combat/.test(m)));
  core.CombatFactory.inCombat.mock?.restore?.();
  switchValue = false;
  run(p, "reenter");
  assert.equal(calls.length, 0, "switch off: no teleport");
  assert.ok(messages.some((m) => /currently disabled/.test(m)));
  const before = A.saved(p);
  killBoss(p, 8061);
  assert.equal(A.saved(p).key, before.key, "switch off records nothing");
});

test("the saved destination is a persisted attribute", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../plugins/world/ValBossRaidQuickReenter.plugin.js"), "utf8");
  assert.match(src, /persistAttribute\?\.\(LAST_ATTRIBUTE, null\)/);
});
