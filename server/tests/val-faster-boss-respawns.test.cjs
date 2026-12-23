// Val: faster boss respawns (ValFasterBossRespawns.plugin.js, switch "Val:fasterBossRespawns": unset in
// world.json, on live outside node --test, off under node --test, explicit boolean wins).
// Run after build: node --test tests/val-faster-boss-respawns.test.cjs
// Real engine: every plugin loaded, real NPC definitions (real init order), real NPC deaths through
// CombatFactory / NPCDeathTask, real respawn tasks.
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { NPCDeathTask } = require("../dist/game/task/impl/NPCDeathTask");
const { NPCRespawnTask } = require("../dist/game/task/impl/NPCRespawnTask");
const { TaskManager } = require("../dist/game/task/TaskManager");
const { Task } = require("../dist/game/task/Task");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { World } = require("../dist/game/World");

const SWITCH = "Val:fasterBossRespawns";
const QUICK = "Val:bossRaidQuickReenter";
const Val = require("../plugins/world/ValFasterBossRespawns.plugin.js");
const Quick = require("../plugins/world/ValBossRaidQuickReenter.plugin.js");
const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
const FAST = 8;

const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (key, value) => { if (value === undefined) switches.delete(key); else switches.set(key, value); };

let core;
before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  // The server's order: NPC definitions first, then the plugins (which set boss respawns such as KQ 50).
  new NpcDefinitionLoader().load();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.ObjectDefinition.init();
  PM.emitServerStartup({});
  Val._test.setApi({ core });
  Val._test.installHooks();
});
after(() => { switches.clear(); PM.emitServerShutdown({}); setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref(); });

/** Our switch as given; the older quick re-enter fast respawn off unless said otherwise. */
function mode({ faster, quick = false }) {
  setSwitch(SWITCH, faster);
  setSwitch(QUICK, quick);
}

// ---------- respawn capture ----------
function captureRespawns(run) {
  const queued = [];
  const submit = TaskManager.submit;
  TaskManager.submit = function (task) { if (task instanceof NPCRespawnTask) queued.push(task); return submit.call(this, task); };
  try { run(); } finally { TaskManager.submit = submit; }
  const delays = queued.map((task) => task.getDelay());
  for (const task of queued) task.stop();
  return delays;
}

/** Engine respawn delays queued when a stand-in NPC with definition id `id` is removed after dying. */
function engineRespawn(id, extra = {}) {
  const npc = {
    isRegistered: () => true,
    getMovementQueue: () => ({ setBlockMovement() { return { reset() {} }; }, getLastMoveCycle: () => -1 }),
    getCombat: () => ({ getKiller: () => null, getLastDamager: () => null, getRecentDamagers: () => [], reset() {}, setUnderAttack() {} }),
    performAnimation() {},
    getCurrentDefinition: () => NpcDefinition.forId(id),
    getDefinition: () => NpcDefinition.forId(id),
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
    ...extra,
  };
  return captureRespawns(() => new NPCDeathTask(npc).remove());
}

const ENGINE_CASES = [
  ["Kree'arra", 3162, 150], ["Commander Zilyana", 2205, 150], ["General Graardor", 2215, 150], ["K'ril Tsutsaroth", 3129, 150],
  ["Dagannoth Supreme", 2265, 150], ["Dagannoth Prime", 2266, 150], ["Dagannoth Rex", 2267, 150],
  ["Corporeal Beast", 319, 50], ["Kalphite Queen", 963, 50],
  ["King Black Dragon", 239, 25], ["Chaos Elemental", 2054, 25], ["Chaos Fanatic", 6619, 25], ["Deranged archaeologist", 7806, 25],
  ["Cerberus", 5862, 25],
  ["Giant Mole", 5779, 16], ["Sarachnis", 8713, 16],
  ["Crazy archaeologist", 6618, 15], ["Thermonuclear smoke devil", 499, 15], ["Vet'ion", 6611, 15],
  ["Scorpia", 6615, 14], ["Calvar'ion", 11993, 14], ["Callisto", 6609, 11], ["Artio", 11992, 11],
  ["Venenatis", 6610, 10], ["Spindel", 11998, 10],
];

const UNCHANGED = [
  ["Goblin", 3029], ["Guard", 3254],
  ["Starlight (Zilyana bodyguard)", 2206], ["Growler", 2207], ["Bree", 2208],
  ["Sergeant Strongstack (Graardor bodyguard)", 2216], ["Sergeant Steelwill", 2217], ["Sergeant Grimspike", 2218],
  ["Tstanon Karlak (K'ril bodyguard)", 3130], ["Zakl'n Gritch", 3131], ["Balfrug Kreeyath", 3132],
  ["Wingman Skree (Kree'arra bodyguard)", 3163], ["Flockleader Geerin", 3164], ["Flight Kilisa", 3165],
  ["Demonic gorilla", 7144], ["Lizardman shaman", 6766], ["Cave kraken", 492], ["Spinolyp", 5947],
  ["Ahrim the Blighted (Barrows)", 1672], ["TzTok-Jad (Fight Caves)", 3127],
];

// ---------- switch ----------

test("switch Val:fasterBossRespawns: declared, unset in world.json, off under node --test, on live, explicit boolean wins", () => {
  assert.equal(Val.config[SWITCH].type, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false);
  setSwitch(SWITCH, undefined);
  assert.equal(Val.isEnabled(), false, "off under node --test when unset");
  setSwitch(SWITCH, true);
  assert.equal(Val.isEnabled(), true);
  setSwitch(SWITCH, false);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(Val.isEnabled(), false, "explicit false wins live");
    setSwitch(SWITCH, undefined);
    assert.equal(Val.isEnabled(), true, "on live when unset");
    setSwitch(SWITCH, true);
    assert.equal(Val.isEnabled(), true);
  } finally { process.env.NODE_TEST_CONTEXT = saved; }
  setSwitch(SWITCH, undefined);
});

test("the covered bosses really have the respawn timers this feature expects", () => {
  for (const [name, id, ticks] of ENGINE_CASES) assert.equal(NpcDefinition.forId(id).getRespawn(), ticks, name + " " + id);
});

// ---------- engine respawns ----------

test("switch off: every covered boss keeps its own respawn", () => {
  mode({ faster: false });
  for (const [name, id, ticks] of ENGINE_CASES) assert.deepEqual(engineRespawn(id), [ticks], name);
});

test("switch on: covered bosses respawn after 8 ticks (never 0), bosses already at 10 or less too", () => {
  mode({ faster: true });
  for (const [name, id, ticks] of ENGINE_CASES) {
    const want = ticks > FAST ? FAST : ticks;
    const got = engineRespawn(id);
    assert.deepEqual(got, [want], name + " " + ticks + " -> " + want);
    assert.ok(got[0] >= FAST || got[0] === ticks, name + " never below 8");
  }
});

test("regular monsters, GWD bodyguards, Demonic gorillas, shamans, Cave krakens, Barrows and Fight Caves keep their timers", () => {
  for (const faster of [false, true]) {
    mode({ faster });
    for (const [name, id] of UNCHANGED) {
      const ticks = NpcDefinition.forId(id).getRespawn();
      assert.deepEqual(engineRespawn(id), ticks > 0 ? [ticks] : [], name + " (switch " + (faster ? "on" : "off") + ")");
    }
  }
  assert.equal(NpcDefinition.forId(2216).getRespawn(), 150, "bodyguards keep 150");
  assert.equal(NpcDefinition.forId(7144).getRespawn(), 100, "Demonic gorillas keep 100");
});

test("a plugin-managed death (skipDefaultRespawn) queues no engine respawn either way", () => {
  for (const faster of [false, true]) {
    mode({ faster });
    assert.deepEqual(engineRespawn(2215, { __skipDefaultRespawn: true }), []);
  }
});

test("the older quick re-enter feature keeps priority while enabled: bosses come back in its 5 ticks, not 8", () => {
  mode({ faster: true, quick: true });
  Quick._test.setFast(true);
  assert.deepEqual(engineRespawn(2215), [5]);
  assert.deepEqual(engineRespawn(319), [5]);
  Quick._test.setFast(false);
  assert.deepEqual(engineRespawn(2215), [150], "::fastrespawn off still restores the normal timer");
  Quick._test.setFast(true);
});

// ---------- real kills: death animation, removal timing, loot, respawn ----------

let nextPlayer = 7700;
let spot = 0;
function player(t) {
  const p = new Player(null);
  p.setIndex(nextPlayer++); p.setUsername("fbr" + p.getIndex()); p.setRegistered(true);
  p.getSession = () => ({ sendClientPacket: () => true, write() {} });
  p.setAttribute("bot-skip-persistence", true);
  t.after(() => { p.setRegistered(false); });
  return p;
}

/** A real NPC killed by a real player, followed tick by tick through its death task. */
function realKill(t, id, killer) {
  const x = 3150 + (spot++ % 12) * 4, y = 3480;
  const npc = PM.spawnNpc({ id, x, y, z: 0, wanderRadius: 0 }, "ValFasterBossRespawnsTest");
  assert.ok(npc, "spawned " + id);
  t.after(() => { try { core.World.getNpcs().remove(npc); } catch {} });
  const deathAnim = npc.getCurrentDefinition().getDeathAnim();
  const anims = [];
  const perform = npc.performAnimation.bind(npc);
  npc.performAnimation = (a) => { anims.push(a?.getId?.() ?? a?.id); return perform(a); };
  const near = () => new Set([...core.World.getItems()].filter((g) => Math.abs(g.getPosition().getX() - x) <= 6 && Math.abs(g.getPosition().getY() - y) <= 6));
  const before = near();
  npc.getCombat().addDamage(killer, npc.getCurrentDefinition().getHitpoints());
  npc.setHitpoints(0);
  const respawns = [];
  const submit = TaskManager.submit;
  TaskManager.submit = function (task) { if (task instanceof NPCRespawnTask && task.npc === npc) respawns.push(task); return submit.call(this, task); };
  let animTick = -1, removedTick = -1, dropsAtRemoval = -1;
  try {
    npc.appendDeath();
    for (let i = 0; i < 40; i++) {
      World.process();
      if (animTick < 0 && anims.includes(deathAnim)) animTick = i;
      if (!npc.isRegistered()) { removedTick = i; dropsAtRemoval = [...near()].filter((g) => !before.has(g)).length; break; }
    }
  } finally {
    TaskManager.submit = submit;
  }
  const delays = respawns.map((r) => r.getDelay());
  for (const r of respawns) r.stop();
  return { animTick, removedTick, delays, drops: dropsAtRemoval, deathAnim };
}

for (const [name, id, ticks] of [["General Graardor", 2215, 150], ["King Black Dragon", 239, 25], ["Corporeal Beast", 319, 50], ["Dagannoth Rex", 2267, 150]]) {
  test("real kill of " + name + ": death animation and loot unchanged, respawn " + ticks + " off / " + FAST + " on", (t) => {
    const killer = player(t);
    mode({ faster: false });
    const off = realKill(t, id, killer);
    mode({ faster: true });
    const on = realKill(t, id, killer);
    assert.ok(off.animTick >= 0, "death animation played (off)");
    assert.equal(on.animTick, off.animTick, "death animation on the same tick");
    assert.ok(off.removedTick >= off.animTick, "removed after the animation");
    assert.equal(on.removedTick, off.removedTick, "removed on the same tick (death ticks unchanged)");
    assert.ok(off.drops > 0, "loot dropped (off): " + off.drops);
    assert.ok(on.drops > 0, "loot dropped (on): " + on.drops);
    assert.deepEqual(off.delays, [ticks]);
    assert.deepEqual(on.delays, [FAST]);
  });
}

test("real kill of a GWD bodyguard: respawn stays 150 with the switch on", (t) => {
  const killer = player(t);
  mode({ faster: true });
  const r = realKill(t, 2216, killer);
  assert.deepEqual(r.delays, [150]);
});

// ---------- plugin-managed respawns ----------

/** Submit a delayed task from a function named like a boss respawn site, in a copy of that boss file's path. */
function submitFromSite(file, fnName, ticks, callerName) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "val-fbr-"));
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tm = JSON.stringify(path.resolve(__dirname, "../dist/game/task/TaskManager"));
  const tk = JSON.stringify(path.resolve(__dirname, "../dist/game/task/Task"));
  const caller = callerName ?? "elsewhere";
  fs.writeFileSync(full, [
    "const { TaskManager } = require(" + tm + ");",
    "const { Task } = require(" + tk + ");",
    "function make(ticks) { const t = new Task(ticks, null, false); t.execute = () => t.stop(); return t; }",
    "function " + fnName + "(ticks) { const t = make(ticks); TaskManager.submit(t); return t; }",
    "function " + caller + "(ticks) { return " + fnName + "(ticks); }",
    "module.exports = { " + fnName + ", " + caller + " };",
  ].join("\n"));
  const mod = require(full);
  const task = callerName ? mod[callerName](ticks) : mod[fnName](ticks);
  const delay = task.getDelay();
  task.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  return delay;
}

const SITE_CASES = [
  ["GWD private chamber", "bosses/godwars/Chambers.GodWars.js", "respawnInChamber", 150],
  ["Kraken public", "bosses/kraken/Respawn.Kraken.js", "bossDied", 14],
  ["Kraken private", "bosses/kraken/Respawn.Kraken.js", "schedulePrivate", 14],
  ["Scurrius", "bosses/scurrius/Lair.Scurrius.js", "onBossDeath", 29],
  ["Sarachnis instance", "bosses/sarachnis/Lair.Sarachnis.js", "onBossDeath", 16],
  ["Giant Mole instance", "bosses/GiantMole.plugin.js", "respawnInstanceMole", 16],
  ["Nex public chamber", "bosses/nex/Chamber.Nex.js", "scheduleSpawn", 37],
  ["Nex private instance", "bosses/nex/Instance.Nex.js", "scheduleSpawn", 37],
  ["Alchemical Hydra", "bosses/alchemicalhydra/Lair.AlchemicalHydra.js", "respawnLater", 43],
  ["Phantom Muspah", "bosses/phantommuspah/Lair.PhantomMuspah.js", "spawnMuspah", 40],
  ["Shellbane Gryphon", "bosses/shellbane/Cave.ShellbaneGryphon.js", "bossDied", 20],
  ["The Leviathan", "bosses/leviathan/Site.Leviathan.js", "scheduleRespawn", 30],
  ["The Whisperer", "bosses/whisperer/Fight.Whisperer.js", "leaveArenaOpen", 30],
  ["Vardorvis", "bosses/vardorvis/Fight.Vardorvis.js", "won", 15],
  ["Mad Angel", "bosses/madangel/Kills.MadAngel.js", "onAngelDeath", 27],
  ["Amoxliatl", "bosses/amoxliatl/Kills.Amoxliatl.js", "bossDeath", 28],
];

test("plugin-managed boss respawns: unchanged off, 8 ticks on", () => {
  for (const [name, file, fn, ticks] of SITE_CASES) {
    mode({ faster: false });
    assert.equal(submitFromSite(file, fn, ticks), ticks, name + " off");
    mode({ faster: true });
    assert.equal(submitFromSite(file, fn, ticks), ticks > FAST ? FAST : ticks, name + " on");
  }
});

test("Obor / Bryophyta lairs: the chest respawn is shortened, other uses of session.schedule are not", () => {
  mode({ faster: true });
  assert.equal(submitFromSite("bosses/giantlairs/Lair.GiantLairs.js", "schedule", 15, "openChest"), FAST);
  assert.equal(submitFromSite("bosses/giantlairs/Lair.GiantLairs.js", "schedule", 15, "travel"), 15);
});

test("delayed tasks from other functions in the same boss files, and from other files, are untouched", () => {
  mode({ faster: true });
  assert.equal(submitFromSite("bosses/godwars/Chambers.GodWars.js", "spawnChamber", 150), 150);
  assert.equal(submitFromSite("bosses/godwars/Common.GodWars.js", "respawnInChamber", 150), 150, "same name, other file");
  assert.equal(submitFromSite("bosses/alchemicalhydra/Lair.AlchemicalHydra.js", "respawnLater", 5), 5, "short tasks stay");
});

test("every respawn site still exists in its boss file under the expected function", () => {
  for (const [file, fns] of Val._test.RESPAWN_SITES) {
    const src = fs.readFileSync(path.join(__dirname, "..", "plugins", file), "utf8");
    for (const fn of fns) assert.match(src, new RegExp("(function\\s+" + fn + "\\b|\\b" + fn + "\\s*\\()"), file + " " + fn);
  }
});
