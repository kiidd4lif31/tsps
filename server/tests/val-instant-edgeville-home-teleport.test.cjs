// Run: node --test tests/val-instant-edgeville-home-teleport.test.cjs
// Val: Lumbridge Home Teleport is instant and lands at Edgeville home (3089, 3502, 0) when Val:instantEdgevilleHomeTeleport is on.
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
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");

const Val = require("../plugins/world/ValInstantEdgevilleHomeTeleport.plugin.js");
const V = Val._test;
const SWITCH = "Val:instantEdgevilleHomeTeleport";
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

let index = 9000;
function player(at = [3222, 3218, 0]) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername("valhome" + index);
  p.setRegistered(true);
  p.setLocation(new Location(...at));
  p.needsPlacement = false;
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  return p;
}
const at = (p) => [p.getLocation().getX(), p.getLocation().getY(), p.getLocation().getZ()];
function cast(p, name, opId = 1) {
  const spell = CacheDefinitions.getSpellByName(name);
  assert.ok(spell, name + " spell exists");
  const event = { player: p, buttonId: spell.widgetId, itemId: spell.itemId, opId, action: opId, handled: false };
  PM.emitInterfaceActionClick(event);
  return event;
}
function ticks(n) { for (let i = 0; i < n; i++) PM.getCoreApi().TaskManager.process(); }

test("switch Val:instantEdgevilleHomeTeleport: declared, unset in world.json, off under node --test, on live", () => {
  assert.equal(Val.config[SWITCH].type, "boolean");
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false);
  setSwitch(undefined);
  assert.equal(V.isEnabled(), false);
  setSwitch(true);
  assert.equal(V.isEnabled(), true);
  setSwitch(undefined);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(V.isEnabled(), true, "on live when unset"); } finally { process.env.NODE_TEST_CONTEXT = saved; }
});

test("our click hook runs before HomeTeleports' hook", () => {
  const hooks = PM.interfaceActionClickHooks;
  const ours = hooks.findIndex((h) => h.pluginName === "ValInstantEdgevilleHomeTeleport");
  const home = hooks.findIndex((h) => h.pluginName === "HomeTeleports");
  assert.ok(home > ours, "before HomeTeleports");
  assert.ok(ours >= 0, "registered");
  assert.equal(ours, 0, "first");
});

test("switch on: Lumbridge Home Teleport is instant, ignores the cooldown and lands at Edgeville home", () => {
  setSwitch(true);
  const p = player();
  p.setAttribute("home-teleport:last-minute", Math.floor(Date.now() / 60000)); // on the 30-minute cooldown
  const event = cast(p, "Lumbridge Home Teleport");
  assert.equal(event.handled, true);
  assert.deepEqual(at(p), [world.spawn.x, world.spawn.y, world.spawn.z]);
  assert.deepEqual(at(p), [3089, 3502, 0]);
  assert.ok(!p.messages.some((m) => /wait another/.test(m)), "no cooldown block: " + p.messages.join(" | "));

  // Cast again straight away: still instant, no cooldown.
  p.moveTo(new Location(3200, 3200, 0));
  p.needsPlacement = false;
  ticks(2);
  cast(p, "Lumbridge Home Teleport");
  assert.deepEqual(at(p), [3089, 3502, 0], "second cast right after the first");
  setSwitch(undefined);
});

test("switch off: Lumbridge Home Teleport keeps its vanilla cast and cooldown", () => {
  setSwitch(undefined);
  const p = player();
  cast(p, "Lumbridge Home Teleport");
  ticks(3);
  assert.deepEqual(at(p), [3222, 3218, 0], "still casting after 3 ticks");
  ticks(30);
  assert.deepEqual(at(p), [3222, 3218, 0], "lands in Lumbridge");
});

test("switch on: the other spellbooks' home teleports are untouched", () => {
  setSwitch(true);
  const p = player();
  cast(p, "Edgeville Home Teleport");
  ticks(3);
  assert.deepEqual(at(p), [3222, 3218, 0], "Ancient home teleport still uses the long cast");
  setSwitch(undefined);
});
