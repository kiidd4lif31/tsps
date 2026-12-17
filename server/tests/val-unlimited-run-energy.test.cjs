// Run after a build: node --test tests/val-unlimited-run-energy.test.cjs
// Val (MAR-72): "RunEnergy:unlimitedOutsideWilderness" - running never drains run energy outside the Wilderness;
// inside the Wilderness run energy drains as in OSRS. The switch is unset in world.json: Val's live server (not
// under node --test, all plugins loaded including ValUnlimitedRunEnergy) has it on, checked below in a child
// process outside the test runner. Under the base unit tests it is off, so they keep normal OSRS drain.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { unlimitedRunOutsideWilderness } = require("../dist/game/model/movement/MovementQueue");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Location } = require("../dist/game/model/Location");
const { Wilderness } = require("../dist/game/content/wilderness/Wilderness");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");

const EDGEVILLE = [3094, 3491];
const WILDERNESS = [3094, 3530];
const SWITCH = "RunEnergy:unlimitedOutsideWilderness";

const readConfig = PM.getPluginConfig.bind(PM);
/** Behaves as Val's live server: the switch on. */
function liveServer(t) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === SWITCH ? true : readConfig(key, fallback));
}

let next = 9800;
function runner(x, y) {
  const player = new Player(null);
  player.setIndex(next++);
  player.getSession = () => ({ sendClientPacket() {}, write() {}, flush() {} });
  player.setLocation(new Location(x, y, 0));
  player.setRunning(true);
  player.setRunEnergyUnits(5000);
  return player;
}

/** Runs east the given number of tiles, two per tick, and returns the energy left. */
function runEast(player, tiles) {
  const queue = player.getMovementQueue();
  for (let i = 0; i < tiles; i += 2) {
    const from = player.getLocation();
    queue.requestWalk(new Location(from.getX() + 2, from.getY(), from.getZ()));
    queue.process();
    assert.equal(player.getLocation().getX(), from.getX() + 2, "the run tick moved two tiles");
    assert.equal(queue.didRunThisCycle(), true, "the tick was a run tick");
  }
  return player.getRunEnergyUnits();
}

test("the switch is unset in world.json; base tests keep OSRS drain; Val's live server has it on", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined, "unset in world.json, so base tests keep OSRS drain");
  assert.equal(unlimitedRunOutsideWilderness(), false, "under node --test the OSRS drain stays");
  const lines = [
    "delete process.env.NODE_TEST_CONTEXT;",
    'const path = require("node:path");',
    "require(" + JSON.stringify(path.resolve(__dirname, "../dist/Server")) + ").Server.installProductionPathResolver();",
    "const PM = require(" + JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager")) + ").PluginManager;",
    "(async () => {",
    "  await require(" + JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline")) + ").CachePipeline.initialize(" + JSON.stringify(path.resolve(__dirname, "..")) + ");",
    "  PM.loadFromDirectory(" + JSON.stringify(path.resolve(__dirname, "../plugins")) + ");",
    "  const MQ = require(" + JSON.stringify(path.resolve(__dirname, "../dist/game/model/movement/MovementQueue")) + ");",
    '  console.log("LIVE_UNLIMITED=" + MQ.unlimitedRunOutsideWilderness());',
    "  process.exit(0);",
    "})();",
  ];
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", lines.join("\n")], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_UNLIMITED=true/, out.stdout + out.stderr);
});

test("base behaviour (switch off): running in Edgeville drains run energy", () => {
  assert.equal(Wilderness.isInLocation(new Location(...EDGEVILLE, 0)), false);
  assert.ok(runEast(runner(...EDGEVILLE), 10) < 5000);
});

test("Val: running outside the Wilderness (Edgeville) does not drain run energy", (t) => {
  liveServer(t);
  assert.equal(unlimitedRunOutsideWilderness(), true);
  assert.equal(Wilderness.isInLocation(new Location(...EDGEVILLE, 0)), false);
  assert.equal(runEast(runner(...EDGEVILLE), 20), 5000);
});

test("Val: running inside the Wilderness drains run energy normally", (t) => {
  const normal = runEast(runner(...WILDERNESS), 10);
  assert.equal(Wilderness.isInLocation(new Location(...WILDERNESS, 0)), true);
  assert.ok(normal < 5000, "OSRS drain in the Wilderness");
  liveServer(t);
  assert.equal(runEast(runner(...WILDERNESS), 10), normal, "same drain as without the switch");
});

test("Val: an explicit false keeps OSRS drain outside the Wilderness", (t) => {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === SWITCH ? false : readConfig(key, fallback));
  assert.ok(runEast(runner(...EDGEVILLE), 10) < 5000);
});
