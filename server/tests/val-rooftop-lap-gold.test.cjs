// Run: node --test tests/val-rooftop-lap-gold.test.cjs
// Val: rooftop Agility lap gold, 50,000 (Draynor) scaling up to 450,000 (Ardougne).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { Location } = require("../dist/game/model/Location");
const { Item } = require("../dist/game/model/Item");

const Val = require("../plugins/skills/agility/ValRooftopLapGold.plugin.js");
const V = Val._test;
const SWITCH = "Val:rooftopLapGold";
const COINS = 995;
const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 9500;
function player() {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername("vallap" + index);
  p.setRegistered(true);
  p.setLocation(new Location(3089, 3502, 0));
  p.needsPlacement = false;
  p.getInventory().resetItems();
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  return p;
}
const coins = (p) => p.getInventory().getAmount(COINS);

const TABLE = {
  draynor: 50_000, alkharid: 75_000, varrock: 100_000, canifis: 135_000, falador: 175_000,
  seers: 225_000, pollnivneach: 285_000, prifddinas: 320_000, rellekka: 360_000, ardougne: 450_000,
};

test("switch Val:rooftopLapGold: declared, unset in world.json, off under node --test, on live", () => {
  assert.equal(Val.config[SWITCH].type, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false);
  setSwitch(undefined);
  assert.equal(V.isEnabled(), false);
  setSwitch(true);
  assert.equal(V.isEnabled(), true);
  setSwitch(undefined);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(V.isEnabled(), true); } finally { process.env.NODE_TEST_CONTEXT = saved; }
});

test("the gold table covers every rooftop course in the codebase and scales up with the course level", () => {
  const dir = path.join(__dirname, "..", "plugins", "skills", "agility", "courses");
  const keys = fs.readdirSync(dir).filter((f) => /Rooftop\.Agility\.js$/.test(f))
    .map((f) => /key: "([^"]+)"/.exec(fs.readFileSync(path.join(dir, f), "utf8"))[1]).sort();
  assert.deepEqual([...V.LAP_GOLD.keys()].sort(), keys);
  assert.deepEqual(Object.fromEntries([...V.LAP_GOLD].map(([k, v]) => [k, v.gold])), TABLE);
  const entries = [...V.LAP_GOLD.values()];
  for (let i = 1; i < entries.length; i++) {
    assert.ok(entries[i].level > entries[i - 1].level && entries[i].gold > entries[i - 1].gold, "scales " + entries[i].name);
  }
});

test("switch on: each rooftop lap pays its gold to the inventory with a message; other courses pay nothing", () => {
  setSwitch(true);
  for (const [course, gold] of Object.entries(TABLE)) {
    const p = player();
    PM.emitCustomEvent("agility:lap", { player: p, course, laps: 1, count: 1, ticks: 100 });
    assert.equal(coins(p), gold, course);
    assert.ok(p.messages.some((m) => m.includes("[Rooftop Agility]") && m.includes(gold.toLocaleString("en-US") + " coins")), p.messages.join(" | "));
  }
  for (const course of ["gnome", "barbarian", "wilderness", "ape-atoll", "werewolf", "pyramid"]) {
    const p = player();
    PM.emitCustomEvent("agility:lap", { player: p, course, laps: 1, count: 1, ticks: 100 });
    assert.equal(coins(p), 0, course + " is not a rooftop course");
  }
  setSwitch(undefined);
});

test("switch on: a full inventory without coins sends the gold to the bank", () => {
  setSwitch(true);
  const p = player();
  for (let i = 0; i < 28; i++) p.getInventory().add(new Item(1511, 1), false);
  PM.emitCustomEvent("agility:lap", { player: p, course: "ardougne", laps: 1, count: 1, ticks: 100 });
  assert.equal(coins(p), 0);
  assert.equal(p.getBank(0).getAmount(COINS), 450_000);
  assert.ok(p.messages.some((m) => m.includes("sent to your bank")), p.messages.join(" | "));
  setSwitch(undefined);
});

test("switch off: rooftop laps pay no gold", () => {
  setSwitch(undefined);
  const p = player();
  PM.emitCustomEvent("agility:lap", { player: p, course: "draynor", laps: 1, count: 1, ticks: 100 });
  assert.equal(coins(p), 0);
});
