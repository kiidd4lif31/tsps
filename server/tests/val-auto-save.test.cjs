// node --test tests/val-auto-save.test.cjs
// Val: 2-minute periodic player autosave (ValAutoSave, "Val:autoSave").
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, afterEach } = require("node:test");
const { spawnSync } = require("node:child_process");

const AutoSave = require("../plugins/world/ValAutoSave.plugin");
const T = AutoSave._test;
const SWITCH = "Val:autoSave";
afterEach(() => T.stop());
const PluginManager = require("../dist/plugins/PluginManager").PluginManager;
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

function setSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === SWITCH ? value : readConfig(key, fallback)));
}

function harness() {
  const hooks = { startup: [], shutdown: [] };
  const online = [];
  const saves = [];
  const api = {
    core: { World: { getPlayers: () => online, savePlayers: (reason) => saves.push(reason) } },
    onServerStartup: (fn) => hooks.startup.push(fn),
    onServerShutdown: (fn) => hooks.shutdown.push(fn),
  };
  T.stop();
  T.setSaveOverride(null);
  AutoSave.register(api);
  return {
    online, saves,
    startup: () => hooks.startup.forEach((fn) => fn()),
    shutdown: () => hooks.shutdown.forEach((fn) => fn()),
  };
}

test("the switch is declared, unset in world.json, OFF under node --test and ON live", () => {
  assert.ok(AutoSave.config[SWITCH]);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined);
  assert.equal(T.isEnabled(), false, "off under node --test");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const script = "process.stdout.write(String(require(" + JSON.stringify(path.join(__dirname, "..", "plugins", "world", "ValAutoSave.plugin.js")) + ")._test.isEnabled()));";
  const run = spawnSync(process.execPath, ["-e", script], { env, encoding: "utf8" });
  assert.equal(run.stdout, "true", run.stderr);
  assert.equal(T.INTERVAL_MS, 120_000);
});

test("switch off: startup starts no timer and a tick saves nothing", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const h = harness();
  h.online.push({ getUsername: () => "Val" });
  h.startup();
  assert.equal(T.isRunning(), false);
  t.mock.timers.tick(10 * T.INTERVAL_MS);
  assert.deepEqual(h.saves, []);
});

test("switch on: every 2 minutes saves all online players with reason autosave; nobody online skips", (t) => {
  setSwitch(t, true);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const h = harness();
  h.startup();
  assert.equal(T.isRunning(), true);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "plugins", "world", "ValAutoSave.plugin.js"), "utf8"), /timer\.unref\?\.\(\)/, "the timer never keeps the process alive");
  t.mock.timers.tick(T.INTERVAL_MS);
  assert.deepEqual(h.saves, [], "nobody online: skipped");
  h.online.push(null, { getUsername: () => "Val" });
  t.mock.timers.tick(T.INTERVAL_MS - 1);
  assert.deepEqual(h.saves, [], "not before 2 minutes");
  t.mock.timers.tick(1);
  assert.deepEqual(h.saves, ["autosave"]);
  h.online.push({ getUsername: () => "Other" });
  t.mock.timers.tick(T.INTERVAL_MS);
  assert.deepEqual(h.saves, ["autosave", "autosave"]);
  h.online.length = 0;
  t.mock.timers.tick(3 * T.INTERVAL_MS);
  assert.deepEqual(h.saves, ["autosave", "autosave"], "empty slots only: skipped");
  h.shutdown();
  assert.equal(T.isRunning(), false);
});

test("switch on: shutdown stops the timer cleanly, and a failing save is logged without throwing", (t) => {
  setSwitch(t, true);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const h = harness();
  h.online.push({ getUsername: () => "Val" });
  h.startup();
  h.startup();
  t.mock.timers.tick(T.INTERVAL_MS);
  assert.deepEqual(h.saves, ["autosave"], "starting twice still runs one timer");
  h.shutdown();
  t.mock.timers.tick(5 * T.INTERVAL_MS);
  assert.deepEqual(h.saves, ["autosave"], "nothing after shutdown");
  h.shutdown();
  const errors = t.mock.method(console, "error", () => {});
  T.setSaveOverride(() => { throw new Error("disk full"); });
  assert.doesNotThrow(() => T.tick());
  assert.equal(errors.mock.callCount(), 1);
  T.setSaveOverride(null);
});

test("an explicit false keeps it off even outside node --test; explicit true turns it on under node --test", (t) => {
  setSwitch(t, false);
  assert.equal(T.isEnabled(), false);
  setSwitch(t, true);
  assert.equal(T.isEnabled(), true);
});

test("::saveall already exists in AdminCommands", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "plugins", "commands", "AdminCommands.plugin.js"), "utf8");
  assert.match(src, /registerCommand\("saveall"/);
});
