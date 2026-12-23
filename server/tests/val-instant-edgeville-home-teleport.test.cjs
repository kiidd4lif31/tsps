// Run: node --test tests/val-instant-edgeville-home-teleport.test.cjs
// Val: the Home Teleport of all four spellbooks is instant and lands at Edgeville home (3089, 3502, 0) when
// Val:instantEdgevilleHomeTeleport is on, with no cooldown, while the usual teleport rules still apply.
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
const HOME = [3089, 3502, 0];
const BOOKS = [
  ["Lumbridge Home Teleport", "Standard"],
  ["Edgeville Home Teleport", "Ancient"],
  ["Lunar Home Teleport", "Lunar"],
  ["Arceuus Home Teleport", "Arceuus"],
];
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
const onCooldown = (p) => p.setAttribute("home-teleport:last-minute", Math.floor(Date.now() / 60000));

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
  onCooldown(p); // on the 30-minute cooldown
  const event = cast(p, "Lumbridge Home Teleport");
  assert.equal(event.handled, true);
  assert.deepEqual(at(p), [world.spawn.x, world.spawn.y, world.spawn.z]);
  assert.deepEqual(at(p), HOME);
  assert.ok(!p.messages.some((m) => /wait another/.test(m)), "no cooldown block: " + p.messages.join(" | "));

  // Cast again straight away: still instant, no cooldown.
  p.moveTo(new Location(3200, 3200, 0));
  p.needsPlacement = false;
  ticks(2);
  cast(p, "Lumbridge Home Teleport");
  assert.deepEqual(at(p), HOME, "second cast right after the first");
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

test("switch on: all four spellbooks' Home Teleports are instant, ignore the cooldown, land at Edgeville home and start no cooldown", () => {
  setSwitch(true);
  try {
    for (const [spell, book] of BOOKS) {
      const p = player([3200, 3400, 0]);
      onCooldown(p);
      const before = p.getAttribute("home-teleport:last-minute");
      const event = cast(p, spell);
      assert.equal(event.handled, true, book + ": handled");
      assert.deepEqual(at(p), HOME, book + ": instant, at Edgeville home on the click's own tick");
      assert.ok(p.messages.includes("You have been teleported to Edgeville."), book + ": " + p.messages.join(" | "));
      assert.ok(!p.messages.some((m) => /wait another/.test(m)), book + ": no cooldown block");
      ticks(3);

      // Back-to-back casts of this and every other spellbook's Home Teleport: no cooldown started.
      for (const [again] of BOOKS) {
        p.moveTo(new Location(3200, 3400, 0));
        p.needsPlacement = false;
        cast(p, again);
        assert.deepEqual(at(p), HOME, book + " then " + again + ": instant again");
      }
      assert.equal(p.getAttribute("home-teleport:last-minute"), before, book + ": cooldown minute untouched");
    }
  } finally { setSwitch(undefined); }
});

test("switch off: the other spellbooks keep their vanilla long cast", () => {
  setSwitch(undefined);
  for (const [spell, book] of BOOKS.slice(1)) {
    const p = player();
    cast(p, spell);
    ticks(3);
    assert.deepEqual(at(p), [3222, 3218, 0], book + ": still casting after 3 ticks");
  }
});

test("switch on: the animation picker (option 10) is left to HomeTeleports", () => {
  setSwitch(true);
  try {
    for (const [spell, book] of BOOKS) {
      const p = player();
      cast(p, spell, 10);
      ticks(2);
      assert.deepEqual(at(p), [3222, 3218, 0], book + ": option 10 does not teleport");
    }
  } finally { setSwitch(undefined); }
});

test("switch on: refused above level 20 Wilderness, for every spellbook", () => {
  setSwitch(true);
  try {
    for (const [spell, book] of BOOKS) {
      const p = player([3060, 3850, 0]);
      p.setWildernessLevel(30);
      cast(p, spell);
      assert.deepEqual(at(p), [3060, 3850, 0], book + ": not moved");
      assert.ok(p.messages.includes("You must be below level 20 of Wilderness to use teleportation."), book + ": " + p.messages.join(" | "));
    }
    // At or below level 20 in the Wilderness it still works.
    const low = player([3093, 3530, 0]);
    low.setWildernessLevel(2);
    cast(low, "Lunar Home Teleport");
    assert.deepEqual(at(low), HOME, "low Wilderness: teleported");
  } finally { setSwitch(undefined); }
});

test("switch on: refused under Tele Block in the Wilderness, for every spellbook", () => {
  setSwitch(true);
  try {
    for (const [spell, book] of BOOKS) {
      const p = player([3093, 3530, 0]);
      p.setWildernessLevel(2);
      p.getCombat().getTeleblockTimer().start(100);
      cast(p, spell);
      assert.deepEqual(at(p), [3093, 3530, 0], book + ": not moved");
      assert.ok(p.messages.some((m) => /tele ?block|teleport block/i.test(m)), book + ": " + p.messages.join(" | "));
    }
  } finally { setSwitch(undefined); }
});

test("switch on: a player still on Tutorial Island is left to HomeTeleports and can't teleport off early", () => {
  setSwitch(true);
  try {
    for (const [spell, book] of BOOKS) {
      const p = player([3094, 3107, 0]);
      p.setAttribute("tutorial-island:progress", 640);
      const event = cast(p, spell);
      ticks(3);
      assert.equal(event.handled, true, book + ": HomeTeleports handled it");
      assert.deepEqual(at(p), [3094, 3107, 0], book + ": still on the island");
      assert.ok(p.messages.includes("You can't leave Tutorial Island yet."), book + ": " + p.messages.join(" | "));
    }
    // A finished tutorial (1000) is a normal player: instant to Edgeville.
    const done = player();
    done.setAttribute("tutorial-island:progress", 1000);
    cast(done, "Arceuus Home Teleport");
    assert.deepEqual(at(done), HOME, "finished tutorial: instant");
  } finally { setSwitch(undefined); }
});
