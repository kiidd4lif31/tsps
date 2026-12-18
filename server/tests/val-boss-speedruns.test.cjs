// node --test tests/val-boss-speedruns.test.cjs
// Val: Boss Personal Bests & Server Speedrun Board (ValBossSpeedruns, "Val:bossSpeedruns").
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");

const Speedruns = require("../plugins/world/ValBossSpeedruns.plugin");
const T = Speedruns._test;
const SWITCH = "Val:bossSpeedruns";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "val-speedruns-"));
let fileCounter = 0;

function harness({ enabled = true } = {}) {
  const hooks = { events: new Map(), dealt: [], death: [], startup: [], commands: {}, persisted: new Map() };
  const online = [];
  const api = {
    core: { World: { getPlayers: () => online, getProcessCycle: () => 0 } },
    persistAttribute: (key, value) => hooks.persisted.set(key, value),
    onCustomEvent: (name, fn) => hooks.events.set(name, [...(hooks.events.get(name) ?? []), fn]),
    onPlayerDealtDamage: (fn) => hooks.dealt.push(fn),
    onNpcDeath: (fn) => hooks.death.push(fn),
    onServerStartup: (fn) => hooks.startup.push(fn),
    registerCommand: (name, fn) => { hooks.commands[name] = fn; },
  };
  T.setSavePath(path.join(tmpDir, "board-" + (++fileCounter) + ".json"));
  T.reset();
  Speedruns.register(api);
  const config = enabled;
  const PluginManager = require("../dist/plugins/PluginManager").PluginManager;
  const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
  const mock = (t) => t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === SWITCH ? config : readConfig(key, fallback)));
  return {
    hooks, online, mock,
    emit: (name, payload) => { for (const fn of hooks.events.get(name) ?? []) fn(payload); },
    hit: (player, target, damage = 5) => { for (const fn of hooks.dealt) fn({ player, target, hit: { getDamage: () => damage } }); },
    die: (npc) => { for (const fn of hooks.death) fn({ npc, killer: null }); },
    cmd: (name, player, args = "") => hooks.commands[name]({ player, parts: [name, ...(args ? args.split(" ") : [])] }),
  };
}

function player(name) {
  const attributes = new Map();
  const messages = [];
  return {
    messages,
    isPlayer: () => true,
    getUsername: () => name,
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    sendMessage: (text) => messages.push(text),
  };
}

function npc(name) {
  return { isPlayer: () => false, getCurrentDefinition: () => ({ getName: () => name }) };
}

const strip = (text) => String(text).replace(/<[^>]+>/g, "");

test("format: ticks to m:ss.s in 0.6s ticks", () => {
  assert.equal(T.formatTicks(71), "0:42.6");
  assert.equal(T.formatTicks(124), "1:14.4");
  assert.equal(T.formatTicks(81), "0:48.6");
  assert.equal(T.formatTicks(100), "1:00.0");
});

test("the switch is declared, unset in world.json and OFF under node --test", (t) => {
  assert.ok(Speedruns.config[SWITCH]);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined);
  const h = harness();
  assert.equal(T.isEnabled(), false);
  const p = player("Val");
  h.online.push(p);
  h.emit("boss:timed", { player: p, boss: "Zulrah", ticks: 80 });
  assert.equal(p.getAttribute(T.PB_ATTRIBUTE), undefined, "nothing recorded while off");
  assert.deepEqual(p.messages, []);
  const cerb = npc("Cerberus");
  T.setTick(10);
  h.hit(p, cerb);
  T.setTick(50);
  h.die(cerb);
  assert.equal(p.getAttribute(T.PB_ATTRIBUTE), undefined);
  assert.equal(fs.existsSync(T.DEFAULT_SAVE_PATH) && fs.statSync(T.DEFAULT_SAVE_PATH).mtimeMs > Date.now() - 60000, false, "live file untouched");
  void t;
});

test("unset switch is ON outside node --test (live server)", () => {
  const script = "const S = require(" + JSON.stringify(path.join(__dirname, "..", "plugins", "world", "ValBossSpeedruns.plugin.js")) + ");"
    + "process.stdout.write(String(S._test.isEnabled()));";
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ["-e", script], { env, encoding: "utf8" });
  assert.equal(run.stdout, "true", run.stderr);
});

test("fallback timing: first hit on the boss to its death; zero hits don't start; bosses with own timers are skipped", (t) => {
  const h = harness();
  h.mock(t);
  const p = player("Val");
  const cerb = npc("Cerberus");
  T.setTick(100);
  h.hit(p, cerb, 0);
  T.setTick(120);
  h.hit(p, cerb, 7);
  T.setTick(150);
  h.hit(p, cerb, 3);
  T.setTick(191); // 71 ticks = 0:42.6
  h.die(cerb);
  assert.equal(p.getAttribute(T.PB_ATTRIBUTE).Cerberus.ticks, 71);
  assert.match(strip(p.messages[0]), /New Personal Best at Cerberus: 0:42\.6!/);

  const zul = npc("Zulrah");
  T.setTick(300);
  h.hit(p, zul);
  T.setTick(320);
  h.die(zul);
  assert.equal(p.getAttribute(T.PB_ATTRIBUTE).Zulrah, undefined, "Zulrah uses its own timer events");
  const goblin = npc("Goblin");
  h.hit(p, goblin);
  h.die(goblin);
  assert.equal(Object.keys(p.getAttribute(T.PB_ATTRIBUTE)).length, 1);
});

test("PB creation, improvement message with previous time, slower kill keeps the PB; persisted attribute", (t) => {
  const h = harness();
  h.mock(t);
  assert.deepEqual(h.hooks.persisted.get(T.PB_ATTRIBUTE), {}, "val:bossPbs persisted");
  const p = player("Val");
  h.emit("boss:timed", { player: p, boss: "Zulrah", ticks: 90 });
  assert.equal(p.getAttribute(T.PB_ATTRIBUTE).Zulrah.ticks, 90);
  h.emit("boss:timed", { player: p, boss: "Zulrah", ticks: 81 });
  assert.equal(p.getAttribute(T.PB_ATTRIBUTE).Zulrah.ticks, 81);
  assert.match(strip(p.messages.at(-1)), /New Personal Best at Zulrah: 0:48\.6 \(previous: 0:54\.0\)!/);
  const count = p.messages.length;
  h.emit("boss:timed", { player: p, boss: "Zulrah", ticks: 95 });
  assert.equal(p.getAttribute(T.PB_ATTRIBUTE).Zulrah.ticks, 81, "slower kill doesn't overwrite");
  assert.equal(p.messages.length, count, "no PB message for a slower kill");

  // Save/load: the attribute is what the player save stores; a reloaded player keeps it.
  const saved = JSON.parse(JSON.stringify(p.getAttribute(T.PB_ATTRIBUTE)));
  const reloaded = player("Val");
  reloaded.setAttribute(T.PB_ATTRIBUTE, saved);
  h.cmd("pb", reloaded);
  assert.match(strip(reloaded.messages[1]), /Zulrah: 0:48\.6 \(server rank #1\)/);
});

test("boss:personal-best, Gauntlet, Theatre of Blood and Tombs of Amascut events feed the board", (t) => {
  const h = harness();
  h.mock(t);
  const a = player("Ann");
  const b = player("Bob");
  h.emit("boss:personal-best", { player: a, boss: "Nex", ticks: 200 });
  h.emit("gauntlet:timed", { player: a, corrupted: true, echo: false, ticks: 500 });
  h.emit("gauntlet:timed", { player: a, corrupted: false, echo: true, ticks: 10 });
  h.emit("tob:completed", { player: a, mode: "hard", ticks: 2500, size: 3 });
  h.emit("tob:completed", { player: a, mode: "entry", ticks: 100, size: 1 });
  h.emit("toa:raid-won", { raid: { players: [a, b], original: new Set(["Ann", "Bob"]), totalTicks: 3000, raidLevel: 350 } });
  const board = T.board().bosses;
  assert.equal(board.Nex[0].ticks, 200);
  assert.equal(board["Corrupted Gauntlet"][0].ticks, 500);
  assert.equal(board["The Gauntlet"], undefined, "echo runs not counted");
  assert.equal(board["Hard Mode Theatre of Blood (Team Size: 3)"][0].ticks, 2500);
  assert.equal(board["Theatre of Blood (Team Size: 1)"], undefined, "entry mode not counted");
  const toa = board["Tombs of Amascut: Expert Mode (Team Size: 2)"];
  assert.deepEqual(toa.map((row) => row.name).sort(), ["Ann", "Bob"], "every raider gets the raid time");
});

test("server board: top 10 distinct players, sorted, one row per player; JSON save and reload", (t) => {
  const h = harness();
  h.mock(t);
  for (let i = 0; i < 12; i++) h.emit("boss:timed", { player: player("P" + i), boss: "Vorkath", ticks: 300 - i * 10 });
  h.emit("boss:timed", { player: player("p3"), boss: "Vorkath", ticks: 50 }); // same player, faster
  let rows = T.board().bosses.Vorkath;
  assert.equal(rows.length, 10);
  assert.equal(rows[0].name.toLowerCase(), "p3");
  assert.equal(rows[0].ticks, 50);
  assert.equal(new Set(rows.map((r) => r.key)).size, 10, "distinct players");
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].ticks <= rows[i].ticks, "sorted");
  assert.ok(!rows.some((r) => r.name === "P0"), "slowest dropped");

  const file = T.board() && null;
  void file;
  const savedPath = fs.readdirSync(tmpDir);
  assert.ok(savedPath.length > 0);
  const before = JSON.stringify(T.board());
  T.loadBoard();
  assert.equal(JSON.stringify(T.board()), before, "reloaded board matches");
  rows = T.board().bosses.Vorkath;
  assert.equal(rows[0].ticks, 50);
});

test("a new #1 server record is broadcast to online players; tying or slower is not", (t) => {
  const h = harness();
  h.mock(t);
  const a = player("Ann");
  const b = player("Bob");
  const c = player("Cat");
  h.online.push(a, b, c);
  h.emit("boss:timed", { player: a, boss: "Zulrah", ticks: 100 });
  assert.equal(c.messages.filter((m) => /new server record/.test(m)).length, 1, "first record announced");
  c.messages.length = 0;
  h.emit("boss:timed", { player: b, boss: "Zulrah", ticks: 100 });
  assert.equal(c.messages.filter((m) => /new server record/.test(m)).length, 0, "tie is not a new record");
  h.emit("boss:timed", { player: b, boss: "Zulrah", ticks: 80 });
  const msg = c.messages.find((m) => /new server record/.test(m));
  assert.match(strip(msg), /Bob set a new server record for Zulrah: 0:48\.0 \(previous: 1:00\.0 by Ann\)!/);
});

test("::pb and ::speedruns / ::records output", (t) => {
  const h = harness();
  h.mock(t);
  const a = player("Ann");
  const b = player("Bob");
  h.emit("boss:timed", { player: a, boss: "Zulrah", ticks: 81 });
  h.emit("boss:timed", { player: b, boss: "Zulrah", ticks: 90 });
  h.emit("boss:timed", { player: b, boss: "Vorkath", ticks: 150 });
  assert.ok(h.hooks.commands.pb && h.hooks.commands.speedruns && h.hooks.commands.records);

  b.messages.length = 0;
  h.cmd("pb", b);
  const list = b.messages.map(strip);
  assert.match(list[0], /Your Personal Bests \(2\)/);
  assert.ok(list.includes("Vorkath: 1:30.0 (server rank #1)"));
  assert.ok(list.includes("Zulrah: 0:54.0 (server rank #2)"));

  b.messages.length = 0;
  h.cmd("pb", b, "zul");
  const detail = b.messages.map(strip);
  assert.match(detail[0], /Zulrah: your PB 0:54\.0 \(server rank #2\)/);
  assert.match(detail[1], /Server #1: Ann 0:48\.6 \(you are 0:05\.4 behind\)/);

  b.messages.length = 0;
  h.cmd("speedruns", b);
  const all = b.messages.map(strip);
  assert.match(all[0], /Server records/);
  assert.ok(all.includes("Vorkath: Bob 1:30.0"));
  assert.ok(all.includes("Zulrah: Ann 0:48.6"));

  b.messages.length = 0;
  h.cmd("records", b, "zulrah");
  const top = b.messages.map(strip);
  assert.match(top[0], /Top 10 fastest at Zulrah/);
  assert.match(top[1], /^#1 Ann 0:48\.6 on /);
  assert.match(top[2], /^#2 Bob 0:54\.0 on /);

  const d = player("Dan");
  h.cmd("pb", d);
  assert.match(strip(d.messages[0]), /no timed boss kills yet/);
});

test("commands say so when the feature is off", () => {
  const h = harness();
  const p = player("Val");
  h.cmd("pb", p);
  h.cmd("speedruns", p);
  assert.equal(p.messages.length, 2);
  for (const m of p.messages) assert.match(strip(m), /disabled/);
});

test("tests never write the live save file by default", (t) => {
  const h = harness();
  h.mock(t);
  const before = fs.existsSync(T.DEFAULT_SAVE_PATH) ? fs.readFileSync(T.DEFAULT_SAVE_PATH, "utf8") : null;
  T.setSavePath(null);
  h.emit("boss:timed", { player: player("Ann"), boss: "Zulrah", ticks: 81 });
  const after = fs.existsSync(T.DEFAULT_SAVE_PATH) ? fs.readFileSync(T.DEFAULT_SAVE_PATH, "utf8") : null;
  assert.equal(after, before);
  T.setSavePath(path.join(tmpDir, "after.json"));
});
