"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const Seasons = require("../plugins/world/ValMonthlySeasons.plugin");
const BossRush = require("../plugins/world/ValBossRush.plugin");
const Prestige = require("../plugins/world/ValSkillPrestige.plugin");
const BossShop = require("../plugins/world/ValBossRewardShop.plugin");
const Data = require("../plugins/achievements/collectionlog/Data.CollectionLog");
const Progress = require("../plugins/achievements/collectionlog/Progress.CollectionLog");
const Toa = require("../plugins/minigames/toa/RaidState.TombsOfAmascut");
const ToaShared = require("../plugins/minigames/toa/Shared.TombsOfAmascut");
const Nex = require("../plugins/bosses/nex/CombatAchievements.Nex");
const NexCommon = require("../plugins/bosses/nex/Common.Nex");

// Reuse the existing prestige fixtures without registering that file's tests a second time.
function prestigeFixtures(t) {
  const filename = path.join(__dirname, "val-skill-prestige.test.cjs");
  const source = fs.readFileSync(filename, "utf8");
  const end = source.indexOf('test("switch defaults');
  assert.ok(end > 0, "prestige fixture boundary exists");
  const context = {
    module: { exports: {} },
    exports: {},
    require: createRequire(filename),
    __dirname: path.dirname(filename),
    __filename: filename,
    process, console, Buffer, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, clearImmediate,
  };
  vm.runInNewContext(source.slice(0, end) + "\nmodule.exports = { makeMockPlayer, setupPlugin, Skill };", context, { filename });
  const fixtures = context.module.exports;
  const register = Prestige.register;
  let attached;
  Prestige.register = (pluginApi) => {
    attached = pluginApi;
    pluginApi.emitCustomEvent = (name, payload) => h.emit(name, payload);
    return register(pluginApi);
  };
  try {
    fixtures.setupPlugin([]);
  } finally {
    Prestige.register = register;
  }
  Prestige._test.setDbPath(path.join(tmp, "prestige.sqlite"));
  const original = PluginManager.getPluginConfig;
  t.mock.method(PluginManager, "getPluginConfig", function (key, fallback) {
    if (key === Prestige.SWITCH) return true;
    return original.call(this, key, fallback);
  });
  assert.ok(attached);
  return fixtures;
}

let h, tmp;
test.beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "val-seasons-scoring-"));
  Seasons._test.setSavePath(path.join(tmp, "seasons.json"));
  Seasons._test.setClock(() => Date.parse("2027-01-15T17:00:00Z"));
  const events = new Map();
  const switches = {
    [Seasons.SWITCH]: true,
    [Seasons.WINDOW_SWITCH]: true,
    [Seasons.SCORING_SWITCH]: true,
  };
  const target = {
    core: {
      Skill: {},
      PlayerRights: { NONE: 0 },
      World: { getPlayers: () => [], getProcessCycle: () => 0 },
      Task: class {},
      Sounds: { sendSound() {} },
      Sound: {},
      CacheDefinitions: { getItem: (id) => ({ name: "Item " + id }) },
    },
    getPluginConfig: (key, fallback) => Object.prototype.hasOwnProperty.call(switches, key) ? switches[key] : fallback,
    getWorld: () => ({ getPlayers: () => [] }),
    onCustomEvent: (name, fn) => {
      if (!events.has(name)) events.set(name, []);
      events.get(name).push(fn);
    },
    emitCustomEvent: (name, payload) => { for (const fn of events.get(name) || []) fn(payload); },
    getTaskManager: () => ({ submit() {} }),
  };
  const api = new Proxy(target, {
    get(obj, key) {
      if (key in obj) return obj[key];
      if (key === "then") return undefined;
      return () => {};
    },
  });
  Seasons.register(api);
  h = { api, switches, emit: target.emitCustomEvent };
});

test.afterEach(() => {
  BossRush._test.attach(null);
  Seasons._test.reset();
  Seasons._test.setApi(null);
  fs.rmSync(tmp, { recursive: true, force: true });
});

function player(name = "Val", bot = false) {
  const attrs = new Map();
  attrs.set(Progress.NOTIFY_ATTRIBUTE, 0);
  const sender = new Proxy({}, { get: () => () => {} });
  return {
    isBot: bot,
    area: null,
    isPlayer: () => true,
    isPlayerBot: () => bot,
    isRegistered: () => true,
    getUsername: () => name,
    getDisplayName: () => name,
    sendMessage() {},
    getAttribute: (key) => attrs.get(key),
    setAttribute: (key, value) => attrs.set(key, value),
    getPrivateArea() { return this.area; },
    getPacketSender: () => sender,
  };
}

function npc(name, hp = 1000, extra = {}) {
  const attrs = new Map();
  return Object.assign({
    attrs,
    getDefinition: () => ({ getName: () => name, getHitpoints: () => hp }),
    getAttribute: (key) => attrs.get(key),
    getPrivateArea: () => null,
  }, extra);
}

function row(p) {
  return Seasons._test.getStore().seasons?.["2027-01"]?.players?.[p.getUsername().toLowerCase()] || null;
}
const points = (p) => row(p)?.points || 0;

function clearWave(players, hardMode = false, wave = 1) {
  BossRush._test.attach(h.api);
  const boss = npc(hardMode ? "Boss Rush (Hard): Vorkath" : "Boss Rush: Giant Mole", 1000);
  boss.__valBossRush = { runId: "test-run", wave };
  const run = {
    id: "test-run", phase: "fighting", bossNpc: boss, currentWave: wave,
    waveStartedAt: 0, elapsedCombatMs: 0, players, hardMode, readyUsers: new Set(),
    potsByUser: new Map(),
  };
  h.emit("npc-drops:roll", { player: players[0], npc: boss, drops: [] });
  assert.equal(BossRush._test.onBossKilled(run, boss), true);
  assert.equal(BossRush._test.onBossKilled(run, boss), false);
  clearTimeout(run.intermissionTimer);
}

function mockCollection(t) {
  const logged = (id) => [101, 102, 103, 104, 105].includes(Number(id));
  t.mock.method(Data, "logItemId", (id) => logged(id) ? Number(id) : null);
  t.mock.method(Data, "isLogged", logged);
  Data(h.api);
  Progress(h.api);
}

test("Boss Rush clears award each human once and add 50 for every hard-mode wave", () => {
  const val = player("Val"), friend = player("Friend"), bot = player("Bot", true);
  clearWave([val, friend, bot], false);
  assert.equal(points(val), 10);
  assert.equal(points(friend), 10);
  assert.equal(row(val).bossRush, 1);

  clearWave([val, friend, bot, val], true, 1);
  assert.equal(points(val), 70);
  assert.equal(points(friend), 70);
  assert.equal(row(val).bossRush, 2);
  assert.equal(row(bot), null);

  const endgame = npc("Nex", 3400, { __valBossRush: { runId: "test-run", wave: 9 } });
  h.emit("npc-drops:roll", { player: val, npc: endgame, drops: [] });
  assert.equal(points(val), 70);
});

test("new Collection Log unlocks award 25 once, including new pets but not repeats or silent syncs", async (t) => {
  mockCollection(t);
  const val = player("Val"), bot = player("Bot", true);
  for (const p of [val, bot]) {
    assert.equal(Progress.obtain(p, 101, 1), true);
    assert.equal(Progress.obtain(p, 101, 3), false);
    assert.equal(Progress.obtain(p, 102, 1, { ensure: true, silent: false }), true);
    assert.equal(Progress.obtain(p, 102, 1, { ensure: true, silent: false }), false);
    assert.equal(Progress.obtain(p, 103, 1, { ensure: true, silent: true }), true);
    assert.equal(Progress.obtain(p, 999, 1), false);
  }
  assert.equal(points(val), 50);
  assert.equal(row(val).clog, 2);
  assert.equal(row(bot), null);

  // A normal endgame kill that also drops a new log item earns each activity's points once.
  const other = player("Loot");
  h.emit("npc-drops:roll", { player: other, npc: npc("Corporeal Beast", 2000), drops: [{ itemId: 104, amount: 1 }] });
  await Promise.resolve();
  Progress.obtain(other, 104, 1);
  assert.equal(points(other), 15 + 25);
});

test("completed skill prestige awards 100; failed and repeated confirmations award nothing", (t) => {
  const f = prestigeFixtures(t);
  const val = f.makeMockPlayer("Val");
  const bot = f.makeMockPlayer("Bot");
  const skill = f.Skill.WOODCUTTING;

  assert.equal(Prestige.executePrestige(val, skill), false);
  assert.equal(points(val), 0);

  for (const p of [val, bot]) {
    const sm = p.getSkillManager();
    sm.setMaxLevels(skill, 99, false);
    sm.setExperiences(skill, 13034431, false);
    if (p === bot) {
      p.isBot = true;
    }
    if (Prestige.promptPrestige(p, skill)) {
      assert.equal(Prestige.executePrestige(p, skill), true);
    }
    assert.equal(Prestige.executePrestige(p, skill), false);
  }
  assert.equal(points(val), 100);
  assert.equal(row(val).prestiges, 1);
  h.emit("val:season:skill-prestige", { player: bot, skill: "woodcutting", stars: 1 });
  assert.equal(row(bot), null);
});

function toaRaid(players) {
  const noop = () => {};
  return {
    players, results: [], stage: 0,
    setCompletion: noop, completeRoomPoints: noop, sendContributions: noop,
    revive: noop, restoreBetweenRooms: noop, sendCompletionMessages: noop,
  };
}

function completeToa(raid, key = "WARDENS_P3") {
  ToaShared.bind(h.api);
  const noop = () => {};
  const room = Object.assign(Object.create(Toa.Room.prototype), {
    raid, stage: Toa.STAGE.STARTED, def: { key },
    isCompleted() { return this.stage === Toa.STAGE.COMPLETED; },
    cancelTasks: noop, closeBossHud: noop,
    challengeName: () => "Wardens",
    roomPlayers: () => raid.players,
    onComplete: noop, dropBossLoot: noop,
  });
  Toa.Room.prototype.complete.call(room);
  Toa.Room.prototype.complete.call(room);
}

test("actual ToA completion awards 30 to every human raider once", (t) => {
  const val = player("Val"), friend = player("Friend"), bot = player("Bot", true);
  const raid = toaRaid([val, friend, bot, val]);
  completeToa(raid, "KEPHRI");
  assert.equal(points(val), 0);

  for (const p of [val, friend]) {
    class TombsOfAmascutArea {}
    p.area = new TombsOfAmascutArea();
    h.emit("npc-drops:roll", { player: p, npc: npc("Zebak", 1000, { __toaRoom: { raid } }), drops: [] });
    p.area = null;
  }
  completeToa(raid);
  assert.equal(points(val), 30);
  assert.equal(points(friend), 30);
  assert.equal(row(bot), null);

  // Preserve compatibility with callers that supply players directly, without paying both lists.
  h.emit("toa:raid-won", { players: [val], raid, player: friend });
  assert.equal(points(val), 60);
  assert.equal(points(friend), 30);
  h.emit("toa:raid-won", {});
});

test("endgame bosses award 15 instead of 5, and standard bosses still award 5", (t) => {
  const val = player("Val"), bot = player("Bot", true);
  const special = new Set(["nex", "the nightmare", "nightmare", "phosani's nightmare"]);
  const normalPath = [...new Set([...BossShop.ENDGAME_BOSS_NAMES, "zulrah", "vorkath"])].filter((n) => !special.has(n));
  let expected = 0;
  for (const name of normalPath) {
    h.emit("npc-drops:roll", { player: val, npc: npc(name), drops: [] });
    // The same boss also reports its kill to combat achievements; that must not pay again.
    h.emit("combat-achievements:kill", { player: val, monster: name });
    expected += 15;
    assert.equal(points(val), expected, name);

    h.emit("npc-drops:roll", { player: bot, npc: npc(name), drops: [] });
  }

  NexCommon.init(h.api);
  for (const monster of ["Nex", "The Nightmare", "Phosani's Nightmare"]) {
    const boss = npc(monster, 3400);
    h.emit("npc-drops:roll", { player: val, npc: boss, drops: [], countKill: false });
    h.emit("npc-drops:roll", { player: val, npc: boss, drops: [] });
    for (const p of [val, bot]) {
      if (monster === "Nex") Nex.killed(p, 1, () => {});
      else h.emit("combat-achievements:kill", { player: p, monster });
    }
    expected += 15;
    assert.equal(points(val), expected, monster);
  }

  h.emit("npc-drops:roll", { player: val, npc: npc("Araxxor"), drops: [], countKill: false });
  assert.equal(points(val), expected, "harvesting Araxxor does not award a second kill");

  h.emit("npc-drops:roll", { player: val, npc: npc("General Graardor", 255), drops: [] });
  expected += 5;
  h.emit("npc-drops:roll", { player: val, npc: npc("Cow", 8), drops: [] });
  h.emit("npc-drops:roll", { player: val, drops: [] });
  assert.equal(points(val), expected);
  assert.equal(row(bot), null);
});

test("ToB, ToA and Echo encounters award only their completion points", () => {
  const val = player("Val"), bot = player("Bot", true);
  class TheatreOfBloodArea {}
  class TheatreArea {}
  class TombsOfAmascutArea {}

  const raidNpcs = [
    npc("Verzik Vitur", 3000, { __tobRoom: {} }),
    npc("Verzik Vitur", 3000, { __valRaidNpc: true }),
    npc("Verzik Vitur", 3000, { getPrivateArea: () => new TheatreOfBloodArea() }),
    npc("Verzik Vitur", 3000, { getPrivateArea: () => new TheatreArea() }),
  ];
  for (const n of raidNpcs) h.emit("npc-drops:roll", { player: val, npc: n, drops: [] });
  val.area = new TheatreOfBloodArea();
  h.emit("npc-drops:roll", { player: val, npc: npc("Theatre monster"), drops: [] });
  val.area = null;
  h.emit("tob:completed", { player: val });
  h.emit("tob:completed", { player: bot });
  assert.equal(points(val), 30);

  h.emit("npc-drops:roll", { player: val, npc: npc("Zulrah", 500, { getArea: () => new TombsOfAmascutArea() }), drops: [] });
  h.emit("toa:raid-won", { raid: { players: [val, bot] } });
  h.emit("npc-drops:roll", { player: val, drops: [{ itemId: 1, amount: 1 }] });
  assert.equal(points(val), 60);

  const echo = npc("Vorkath", 750);
  echo.attrs.set("echo-boss:encounter", { token: 1 });
  h.emit("npc-drops:roll", { player: val, npc: echo, drops: [], countKill: false, echo: true });
  h.emit("npc-drops:roll", { player: val, npc: echo, drops: [] });
  h.emit("npc-drops:roll", { player: val, npc: npc("Echo monster"), drops: [], echo: true });
  h.emit("npc-drops:roll", { player: val, npc: npc("Dusk", 500, { __ggRoof: { echo: true } }), drops: [] });
  h.emit("echo-boss:credited", { player: val });
  h.emit("echo-boss:credited", { player: bot });
  assert.equal(points(val), 90);

  h.emit("npc-drops:roll", { player: val, npc: npc("Vorkath", 750), drops: [] });
  assert.equal(points(val), 105, "later kills outside those activities still count");
  assert.equal(row(bot), null);
});

test("scoring switch defaults on live and off in tests, and explicit settings win", (t) => {
  const decl = Seasons.config[Seasons.SCORING_SWITCH];
  assert.equal(Seasons.SCORING_SWITCH, "Val:seasonsScoringFixes");
  assert.deepEqual(validateDeclaration(Seasons.SCORING_SWITCH, decl), []);
  assert.ok(decl.label);
  assert.equal(Number("default" in decl) + Number("defaultText" in decl), 1);

  delete h.switches[Seasons.SCORING_SWITCH];
  assert.equal(Seasons.isScoringFixesEnabled(), false);
  const prev = process.env.NODE_TEST_CONTEXT;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    const live = !process.argv.includes("--test");
    assert.equal(Seasons.isScoringFixesEnabled(), live);
    h.switches[Seasons.SCORING_SWITCH] = false;
    assert.equal(Seasons.isScoringFixesEnabled(), false);
  } finally {
    if (prev !== undefined) process.env.NODE_TEST_CONTEXT = prev;
  }
  h.switches[Seasons.SCORING_SWITCH] = true;
  assert.equal(Seasons.isScoringFixesEnabled(), true);

  const val = player("Val");
  const text = () => Seasons.buildSeasonWindow(val).lines.map((s) => s.replace(/<[^>]*>/g, "")).join("\n");
  assert.match(text(), /Endgame boss kill: 15 points/);
  for (const line of Seasons.buildSeasonWindow(val).lines) assert.ok(line.replace(/<[^>]*>/g, "").length <= 52);

  h.switches[Seasons.SCORING_SWITCH] = false;
  assert.doesNotMatch(text(), /Endgame boss kill/);
  mockCollection(t);
  clearWave([val], true);
  Progress.obtain(val, 101, 1);
  h.emit("val:season:skill-prestige", { player: val });
  h.emit("toa:raid-won", { raid: { players: [val] } });
  h.emit("combat-achievements:kill", { player: val, monster: "Nex" });
  assert.equal(points(val), 5, "disabled switch keeps the previous generic Boss Rush kill scoring");
  assert.equal(row(val).bossRush, 0);
  assert.equal(row(val).clog, 0);
  assert.equal(row(val).prestiges, 0);
  h.emit("npc-drops:roll", { player: val, npc: npc("Corporeal Beast", 2000), drops: [] });
  assert.equal(points(val), 10, "disabled switch keeps the previous generic scoring");

  h.switches[Seasons.SCORING_SWITCH] = true;
  h.switches[Seasons.SWITCH] = false;
  h.emit("toa:raid-won", { raid: { players: [val] } });
  h.emit("boss-rush:wave-cleared", { players: [val], hardMode: true });
  h.emit("collection-log:slot-filled", { player: val, itemId: 102 });
  h.emit("val:season:skill-prestige", { player: val });
  h.emit("combat-achievements:kill", { player: val, monster: "Nex" });
  assert.equal(points(val), 10, "the main Seasons switch still disables all scoring");
});
