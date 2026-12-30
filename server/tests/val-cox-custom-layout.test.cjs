"use strict";
const assert = require("node:assert/strict");
const { test, beforeEach, afterEach } = require("node:test");

const ValCox = require("../plugins/world/ValCoxCustomLayout.plugin");
const Layout = require("../plugins/minigames/cox/Layout.ChambersOfXeric");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

function makePlayer(name) {
  const attrs = {};
  const msgs = [];
  return {
    username: name,
    messages: msgs,
    getUsername: () => name,
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    getInventory: () => ({ getFreeSlots: () => 28, add() {} }),
    sendMessage: (m) => msgs.push(String(m)),
  };
}

beforeEach(() => { ValCox._test.resetState(); });
afterEach(() => {
  ValCox._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

test("Val:coxCustomLayout config declaration passes with zero warnings and switch defaults OFF under node --test", () => {
  assert.deepEqual(validateDeclaration(ValCox.SWITCH, ValCox.config[ValCox.SWITCH]), []);
  PluginManager.getPluginConfig = () => undefined;
  assert.equal(ValCox.isEnabled(), false);
  PluginManager.getPluginConfig = (k) => (k === ValCox.SWITCH ? true : undefined);
  assert.equal(ValCox.isEnabled(), true);
});

test("Leader picks 2-6 combat rooms via ::coxrooms and builds a valid 2-floor CoX layout; CM unaffected", () => {
  PluginManager.getPluginConfig = (k) => (k === ValCox.SWITCH ? true : undefined);
  const leader = makePlayer("Val");
  ValCox.handleRoomsCommand({ player: leader, parts: ["coxrooms", "tekton,muttadiles,mystics,shamans"] });
  assert.deepEqual(ValCox.getChosenRooms(leader), ["TEKTON", "MUTTADILES", "DARK_ALTAR_ROOM", "LIZARDMEN_SHAMAN"]);

  const layout = ValCox.resolveCustomLayout({ challenge: false, party: { leader } }, Layout, true);
  assert.ok(layout);
  assert.equal(layout.floors.length, 2);
  const allRooms = layout.floors.flat().map((c) => c.room);
  assert.ok(allRooms.includes("TEKTON"));
  assert.ok(allRooms.includes("MUTTADILES"));
  assert.ok(allRooms.includes("DARK_ALTAR_ROOM"));
  assert.ok(allRooms.includes("LIZARDMEN_SHAMAN"));
  assert.ok(allRooms.includes("RESOURCES_A"), "keeps resource rooms when requested");

  // Challenge Mode returns null (keeps CM fixed layout)
  assert.equal(ValCox.resolveCustomLayout({ challenge: true, party: { leader } }, Layout, true), null);
});

test("::coxsupplies grants limited starter kit once per normal CoX raid and blocks Challenge Mode / duplicates", () => {
  PluginManager.getPluginConfig = (k) => (k === ValCox.SWITCH ? true : undefined);
  const p = makePlayer("Val");
  const raid = { challenge: false, destroyed: false };
  const given = [];
  ValCox._test.setHooks({
    getCoxRaidOf: () => raid,
    giveSupplyItem: (_pl, id, amt) => given.push({ id, amt }),
  });

  const first = ValCox.claimStarterSupplies(p);
  assert.equal(first.ok, true);
  assert.equal(given.length, ValCox.STARTER_SUPPLIES.length);

  // Second claim in same raid rejected
  const second = ValCox.claimStarterSupplies(p);
  assert.equal(second.ok, false);
  assert.equal(second.reason, "already-claimed");

  // Challenge Mode rejected
  ValCox._test.setHooks({ getCoxRaidOf: () => ({ challenge: true, destroyed: false }) });
  const cm = ValCox.claimStarterSupplies(p);
  assert.equal(cm.ok, false);
  assert.equal(cm.reason, "challenge-mode");
});
