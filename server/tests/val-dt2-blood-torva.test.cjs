// Run after `yarn build`: node --test tests/val-dt2-blood-torva.test.cjs
// Val: DT2 boss teleports without quest walls, Duke Sucellus without preparation, and the Blood Torva
// (Ancient blood ornament kit) unlock at 250 KC on each of the four DT2 bosses.
"use strict";

const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Location } = require("../dist/game/model/Location");
const DukeHarness = require("./helpers/duke-sucellus.cjs");
const TeleportInterface = require("../plugins/interface/TeleportInterface.plugin");
const Val = require("../plugins/world/ValDt2AndBloodTorva.plugin");
const Destinations = require("../plugins/interface/teleportinterface/Destinations.TeleportInterface");

const DukeCommon = require("../plugins/bosses/dukesucellus/Common.DukeSucellus");
const VardCommon = require("../plugins/bosses/vardorvis/Common.Vardorvis");
const VardSite = require("../plugins/bosses/vardorvis/Site.Vardorvis");
const LeviCommon = require("../plugins/bosses/leviathan/Common.Leviathan");
const LeviSite = require("../plugins/bosses/leviathan/Site.Leviathan");
const WhisperCommon = require("../plugins/bosses/whisperer/Common.Whisperer");
const WhisperSite = require("../plugins/bosses/whisperer/Site.Whisperer");

const { ROW_UIDS, OP } = TeleportInterface._test;
const KIT = 28336;
const SWITCH = "Val:dt2AndBloodTorva";

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function setSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === SWITCH ? value : readConfig(key, fallback)));
}

const broadcasts = [];
const sender = new Proxy({}, { get: () => () => sender });
const valRegistrations = { commands: new Map(), beforeNpc: [], deaths: [], logins: [], custom: new Map(), persisted: new Map() };

before(async () => {
  await DukeHarness.initialize();
  RegionManager.init();
  for (const [x, y] of [[3039, 6432], [1117, 3428], [2063, 6435], [2656, 6393]]) RegionManager.loadMapFiles(x, y);
  Val.register({
    core: { ...PluginManager.getCoreApi(), World: { sendMessage: (text) => broadcasts.push(text) } },
    persistAttribute: (key, value) => valRegistrations.persisted.set(key, value),
    registerCommand: (name, handler) => valRegistrations.commands.set(name, handler),
    onBeforeNpcInteraction: (handler) => valRegistrations.beforeNpc.push(handler),
    onNpcDeath: (handler) => valRegistrations.deaths.push(handler),
    onPlayerLogin: (handler) => valRegistrations.logins.push(handler),
    onCustomEvent: (name, handler) => valRegistrations.custom.set(name, handler),
    onServerStartup() {},
  });
});

// ------------------------------------------------------------------ switch

test("switch Val:dt2AndBloodTorva: unset is off under node --test, explicit true/false wins", (t) => {
  assert.equal(Val.SWITCH, SWITCH);
  assert.equal(PluginManager.getPluginConfig(SWITCH, undefined), undefined, "unset in world.json");
  assert.equal(Val.isEnabled(), false, "unset under node --test is off");
  setSwitch(t, true);
  assert.equal(Val.isEnabled(), true);
  setSwitch(t, false);
  assert.equal(Val.isEnabled(), false);
});

test("switch unset is on outside node --test", (t) => {
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(Val.isEnabled(), true);
    setSwitch(t, false);
    assert.equal(Val.isEnabled(), false, "explicit false wins live");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});

// ------------------------------------------------------------------ teleports

const teleports = [];
const buttons = new Map();
const commands = new Map();
TeleportInterface.register({
  core: {
    ...PluginManager.getCoreApi(),
    TeleportHandler: { checkReqs: () => true, teleport: (player, location, type) => teleports.push({ location, type }) },
    DialogueChainBuilder: class { add(step) { return this; } },
    OptionDialogue: class { constructor() {} setTitle() { return this; } },
  },
  registerCustomInterface() {},
  persistAttribute() {},
  registerCommand: (name, handler) => commands.set(name, handler),
  onCustomEvent() {},
  onInterfaceActionButton: (ids, handler) => ids.forEach((id) => buttons.set(id, handler)),
  emitCustomEvent() {},
});

function teleportPlayer() {
  const attributes = new Map();
  const sender = new Proxy({}, { get: () => () => sender });
  let interfaceId = -1;
  return {
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    getInterfaceId: () => interfaceId,
    setInterfaceId: (id) => { interfaceId = id; },
    getPacketSender: () => sender,
    getDialogueManager: () => ({ startDialogues() {} }),
  };
}

function teleportTo(key) {
  const entry = Destinations.byKey(key);
  if (!entry) return null;
  const player = teleportPlayer();
  commands.get("teleports")({ player, parts: ["teleports"] });
  buttons.get(ROW_UIDS[0])({ player, slot: entry.id, opId: OP.TELEPORT });
  const last = teleports[teleports.length - 1];
  return last ? [last.location.getX(), last.location.getY(), last.location.getZ()] : null;
}

test("all four DT2 bosses are in the ::teleports Bosses tab when on, landing at walkable entrance tiles", (t) => {
  setSwitch(t, true);
  Val._test.syncTeleports();
  const expected = {
    "duke-sucellus": [3039, 6432, 0],
    vardorvis: [1117, 3428, 0],
    leviathan: [2063, 6435, 0],
    whisperer: [2656, 6393, 0],
  };
  const bossesTab = Destinations.layouts().flat();
  for (const [key, tile] of Object.entries(expected)) {
    const entry = Destinations.byKey(key);
    assert.ok(entry, key + " is listed");
    assert.ok(entry.tabs.includes("bosses"), key + " is on the Bosses tab");
    assert.ok(bossesTab.includes(entry.id), key + " row is drawn");
    assert.deepEqual(teleportTo(key), tile, key + " lands at its entrance");
    assert.equal(RegionManager.blocked(new Location(...tile), null), false, key + " landing is walkable");
  }
  assert.equal(Destinations.DESTINATIONS.filter((d) => d.key === "duke-sucellus").length, 1, "added once");
  Val._test.syncTeleports();
  assert.equal(Destinations.DESTINATIONS.filter((d) => d.key === "leviathan").length, 1, "still once after a resync");
});

test("with the switch off the added DT2 teleports are gone and Vardorvis stays as before", (t) => {
  setSwitch(t, true);
  Val._test.syncTeleports();
  setSwitch(t, false);
  Val._test.syncTeleports();
  for (const key of ["duke-sucellus", "leviathan", "whisperer"]) {
    assert.equal(Destinations.byKey(key), undefined, key + " not listed when off");
    assert.equal(Destinations.DESTINATIONS.some((d) => d.key === key), false);
  }
  assert.deepEqual(Destinations.byKey("vardorvis").tile, [1117, 3428, 0]);
});

// ------------------------------------------------------------------ quest walls

test("Duke Sucellus: the asylum gate refuses without Desert Treasure II when off, and lets a questless player in when on", (t) => {
  const h = DukeHarness.harness(t);
  Val._test.wrapQuestChecks(DukeCommon);
  const gate = () => h.interact({ player: h.p, objectId: 49138, location: { x: 3039, y: 6433, z: 0 }, handled: false });
  setSwitch(t, false);
  gate();
  assert.equal(DukeCommon.sessionOf(h.p), null, "off: the quest gate stays");
  setSwitch(t, true);
  gate();
  const session = DukeCommon.sessionOf(h.p);
  assert.ok(session, "on: enters without the quest");
  assert.equal(session.boss.getContentId(h.p), 12167, "the sleeping Duke");
  const other = { player: h.p, key: "dragon_slayer", complete: false };
  DukeCommon.api.emitCustomEvent("quest:is-complete", other);
  assert.equal(other.complete, false, "other quests are not touched");
});

function vardorvisHarness(t) {
  const hooks = new Map(), custom = new Map();
  const on = (name) => (ids, handler) => { hooks.set(name, handler); };
  const api = new Proxy({
    core: PluginManager.getCoreApi(),
    persistAttribute() {},
    onCustomEvent(name, fn) { custom.set(name, fn); },
    emitCustomEvent(name, event) { custom.get(name)?.(event); },
  }, { get: (target, name) => target[name] ?? on(name) });
  VardCommon.init(api);
  VardSite.attachSite(api);
  return { hooks };
}

test("Vardorvis: the rocks refuse a questless player when off and start the ritual site when on", (t) => {
  const { hooks } = vardorvisHarness(t);
  Val._test.wrapQuestChecks(VardCommon);
  const { Player } = require("../dist/game/entity/impl/player/Player");
  const make = () => {
    const p = new Player(null);
    p.setUsername("val-vardorvis");
    p.isRegistered = () => true;
    const sender = new Proxy({}, { get: () => () => sender });
    p.getPacketSender = () => sender;
    p.sendMessage = () => {};
    p.moveTo(new Location(1117, 3428, 0));
    return p;
  };
  const climb = hooks.get("onObjectFirstClick");
  assert.equal(typeof climb, "function");
  const off = make();
  setSwitch(t, false);
  assert.equal(climb({ player: off }), false, "off: quest gate");
  assert.equal(VardSite.sessionOf(off), null);
  const on = make();
  setSwitch(t, true);
  assert.equal(climb({ player: on }), true, "on: climbs in without the quest");
  assert.ok(VardSite.sessionOf(on));
  VardSite.sessionOf(on).end();
});

test("The Leviathan: the camp rowboat refuses a questless player when off and rows out when on", async (t) => {
  const H = require("./helpers/leviathan.cjs");
  await H.initialize();
  const h = H.harness(t);
  LeviSite.attach(h.api);
  Val._test.wrapQuestChecks(LeviCommon);
  h.api.onCustomEvent("quest:is-complete", (request) => { request.complete = false; });
  h.p.moveTo(new Location(2063, 6435, 0));
  setSwitch(t, false);
  assert.equal(LeviSite.travel({ player: h.p, objectId: 49212 }), false, "off: quest gate");
  assert.equal(LeviSite.sessionOf(h.p), null);
  setSwitch(t, true);
  assert.equal(LeviSite.travel({ player: h.p, objectId: 49212 }), true, "on: rows out without the quest");
  assert.ok(LeviSite.sessionOf(h.p));
  LeviSite.sessionOf(h.p).end();
});

test("The Whisperer: the cathedral doorway stays shut for a questless player when off and opens when on", (t) => {
  const { Player } = require("../dist/game/entity/impl/player/Player");
  const core = PluginManager.getCoreApi();
  const tasks = [];
  t.mock.method(core.TaskManager, "submit", (task) => tasks.push(task));
  const spawned = [];
  WhisperCommon.init({
    core, emitCustomEvent(name, event) { if (name === "quest:is-complete") event.complete = false; }, removeNpc() {},
    spawnNpc({ id, x, y }) { const npc = core.NPC.create(id, new Location(x, y, 0)); npc.isRegistered = () => true; npc.performAnimation = () => {}; spawned.push(npc); return npc; },
  });
  Val._test.wrapQuestChecks(WhisperCommon);
  const make = () => {
    const player = new Player(null);
    player.setUsername("val-whisperer");
    player.isRegistered = () => true;
    const sender = new Proxy({}, { get: () => () => sender });
    player.getPacketSender = () => sender;
    player.sendMessage = () => {};
    player.moveTo(new Location(2656, 6385, 0));
    return player;
  };
  const step = (player) => {
    const previous = player.getLocation().clone(), location = new Location(2656, 6384, 0);
    player.moveTo(location);
    WhisperSite.doorway({ player, previous, location });
    while (tasks.length) tasks.shift().execute();
  };
  const off = make();
  setSwitch(t, false);
  step(off);
  assert.equal(WhisperSite.sessionOf(off), undefined, "off: quest gate");
  const on = make();
  setSwitch(t, true);
  step(on);
  assert.ok(WhisperSite.sessionOf(on), "on: enters without the quest");
  WhisperSite.sessionOf(on).area.leave?.(on, false);
});

test("The Whisperer: disturbing the Odd Figure without a blackstone fragment gives one while on", (t) => {
  const { Player } = require("../dist/game/entity/impl/player/Player");
  const core = PluginManager.getCoreApi();
  const p = new Player(null);
  p.getPacketSender = () => sender;
  const messages = [];
  p.sendMessage = (text) => messages.push(text);
  const figure = core.NPC.create(12203, new Location(2656, 6368, 0));
  const event = { player: p, npc: figure, npcId: 12203, clickType: 1, definition: { getActions: () => ["Disturb"] }, handled: false };
  setSwitch(t, false);
  Val._test.beforeNpcInteraction({ ...event });
  assert.equal(p.getInventory().getAmount(28357), 0, "off: nothing given");
  setSwitch(t, true);
  Val._test.beforeNpcInteraction(event);
  assert.equal(p.getInventory().getAmount(28357), 1, "on: a fragment is given");
  assert.equal(event.handled, false, "the Whisperer's own Disturb still runs");
  Val._test.beforeNpcInteraction({ ...event });
  assert.equal(p.getInventory().getAmount(28357), 1, "no second fragment");
});

// ------------------------------------------------------------------ Duke preparation skip

function feedDuke(h) {
  const session = h.session;
  const event = {
    player: h.p, npc: session.boss, npcId: session.boss.getId(), clickType: 1,
    definition: { getActions: () => ["Feed"] }, handled: false,
  };
  Val._test.beforeNpcInteraction(event);
  if (!event.handled) h.Prep.feed({ player: h.p, npc: session.boss });
  return event.handled;
}

test("Duke Sucellus: Feed still needs poison when off, and wakes him at once with no preparation when on, every kill", (t) => {
  const h = DukeHarness.harness(t);
  Val._test.wrapQuestChecks(DukeCommon);
  setSwitch(t, true);
  h.Site.enter(h.p);
  const s = h.session;
  assert.ok(s, "entered without the quest");
  h.move([3039, 6451]);

  setSwitch(t, false);
  assert.equal(feedDuke(h), false, "off: Feed is left to the preparation");
  assert.equal(s.fight.active, false, "off: still asleep without poison");
  assert.ok(h.messages.includes("You don't have anything to feed him."));

  setSwitch(t, true);
  assert.equal(h.p.getInventory().getAmount(h.C.data.items.poison), 0);
  assert.equal(feedDuke(h), true, "on: Feed wakes him");
  assert.equal(s.fight.active, true, "on: awake at once");
  assert.equal(s.boss.getContentId(h.p), 12191, "the awake Duke");
  assert.ok(s.boss.getHitpoints() > 0);

  // Kill him: loot, kill count, then the respawn as the sleeping Duke.
  s.fight.nextAttack = Infinity;
  const first = s.fight;
  s.boss.getCombat().addDamage(h.p, 1);
  s.boss.setHitpoints(0);
  h.step(10);
  assert.equal(first.over, true);
  assert.equal(first.wonAlready, true);
  assert.equal(h.p.getAttribute(DukeCommon.KILLS), 1, "kill count still works");
  h.step(15);
  assert.notEqual(s.fight, first, "respawned");
  assert.equal(s.fight.active, false);
  assert.equal(s.boss.getContentId(h.p), 12167, "asleep again after the respawn");

  assert.equal(feedDuke(h), true, "second kill: Feed wakes him again with no preparation");
  assert.equal(s.fight.active, true);
  const second = s.fight;
  second.nextAttack = Infinity;
  s.boss.getCombat().addDamage(h.p, 1);
  s.boss.setHitpoints(0);
  h.step(25);
  assert.equal(h.p.getAttribute(DukeCommon.KILLS), 2);

  // Leave and re-enter: the new asylum's Duke can be woken at once too.
  h.Site.leave(h.p);
  h.Site.enter(h.p);
  assert.ok(h.session && h.session !== s);
  h.move([3039, 6451]);
  assert.equal(feedDuke(h), true);
  assert.equal(h.session.fight.active, true, "after re-entering");
});

test("Duke Sucellus: an awakened Duke is woken by Feed too while on", (t) => {
  const h = DukeHarness.harness(t);
  Val._test.wrapQuestChecks(DukeCommon);
  setSwitch(t, true);
  assert.equal(h.Site.enter(h.p, true), true);
  h.move([3039, 6451]);
  assert.equal(feedDuke(h), true);
  assert.equal(h.session.fight.active, true);
  assert.equal(h.session.boss.getHitpoints(), 1697, "awakened hitpoints");
});

// ------------------------------------------------------------------ Blood Torva

function kcPlayer(kcs = {}) {
  const { Player } = require("../dist/game/entity/impl/player/Player");
  const p = new Player(null);
  p.setUsername("val-bloodtorva");
  p.getPacketSender = () => sender;
  const messages = [];
  p.sendMessage = (text) => messages.push(text);
  for (const [key, value] of Object.entries(kcs)) p.setAttribute(key, value);
  p.messages = messages;
  return p;
}
const all = (n) => ({
  "duke-sucellus:kills": n, "vardorvis:kills": n, "leviathan:kills": n, "whisperer:kills": n,
});
const kitTotal = (p) => p.getInventory().getAmount(KIT) + (p.getBanks?.() ?? []).reduce((sum, b) => sum + (b?.getAmount?.(KIT) ?? 0), 0);

test("Blood Torva: 249 on any one boss does not unlock; regular and Awakened kills count together", (t) => {
  setSwitch(t, true);
  broadcasts.length = 0;
  for (const boss of Val._test.BOSSES) {
    const kcs = all(250);
    kcs[boss.kills] = 249;
    const p = kcPlayer(kcs);
    assert.equal(Val._test.checkUnlock(p), false, boss.name + " at 249");
    assert.equal(kitTotal(p), 0);
  }
  assert.equal(broadcasts.length, 0);
  const split = kcPlayer({ ...all(250), "duke-sucellus:kills": 200, "duke-sucellus:awakened-kills": 50 });
  assert.equal(Val._test.bossKc(split, Val._test.BOSSES[0]), 250);
  assert.equal(Val._test.checkUnlock(split), true, "200 regular + 50 Awakened Duke kills");
});

test("Blood Torva: reaching 250 on the fourth boss awards the kit and broadcasts once", (t) => {
  setSwitch(t, true);
  broadcasts.length = 0;
  const p = kcPlayer({ ...all(250), "whisperer:kills": 249 });
  assert.equal(Val._test.checkUnlock(p), false);
  p.setAttribute("whisperer:kills", 250);
  const boss = { getDefinition: () => ({ getName: () => "The Whisperer" }) };
  Val._test.onNpcDeath({ npc: boss, killer: p });
  Val._test.onLogin({ player: p }); // the deferred check runs the same function
  assert.equal(p.getInventory().getAmount(KIT), 1, "Ancient blood ornament kit awarded");
  assert.equal(p.getAttribute(Val._test.AWARDED), true);
  assert.equal(broadcasts.length, 1, "one global broadcast");
  assert.match(broadcasts[0], /unlocked Blood Torva by defeating all four Desert Treasure II bosses 250 times/);
  for (let i = 0; i < 3; i++) { Val._test.checkUnlock(p); Val._test.onLogin({ player: p }); }
  assert.equal(p.getInventory().getAmount(KIT), 1, "no second kit");
  assert.equal(broadcasts.length, 1, "no second broadcast");
});

test("Blood Torva: a full inventory sends the kit to the bank", (t) => {
  setSwitch(t, true);
  const p = kcPlayer(all(300));
  for (let i = 0; i < 28; i++) p.getInventory().add(new (require('../dist/game/model/Item').Item)(526, 1), false);
  assert.equal(Val._test.checkUnlock(p), true);
  assert.equal(p.getInventory().getAmount(KIT), 0);
  assert.equal(kitTotal(p), 1, "kit in the bank");
});

test("Blood Torva: the login check catches already-eligible accounts without awarding twice; nothing while off", (t) => {
  broadcasts.length = 0;
  const p = kcPlayer(all(400));
  setSwitch(t, false);
  Val._test.onLogin({ player: p });
  assert.equal(kitTotal(p), 0, "off: no kit");
  setSwitch(t, true);
  Val._test.bloodTorvaCommand({ player: p });
  assert.equal(kitTotal(p), 1);
  Val._test.onLogin({ player: p });
  valRegistrations.custom.get("player:bootstrap-complete")?.({ player: p });
  assert.equal(kitTotal(p), 1, "not awarded twice");
  assert.equal(broadcasts.length, 1);
  assert.ok(valRegistrations.persisted.has(Val._test.AWARDED), "award flag is saved");
});

test("::bloodtorva shows progress on all four bosses and lets unlocked players reclaim a lost kit", (t) => {
  setSwitch(t, true);
  assert.ok(valRegistrations.commands.has("bloodtorva"));
  assert.ok(valRegistrations.commands.has("claimbloodtorva"));
  const p = kcPlayer({ "duke-sucellus:kills": 250, "vardorvis:kills": 120, "vardorvis:awakened-kills": 5, "leviathan:kills": 300 });
  valRegistrations.commands.get("bloodtorva")({ player: p });
  const text = p.messages.join("\n");
  assert.match(text, /Duke Sucellus: <col=229628>250\/250<\/col> \(done\)/);
  assert.match(text, /Vardorvis: <col=ff0000>125\/250<\/col> \(125 to go\)/);
  assert.match(text, /The Leviathan: <col=229628>300\/250/);
  assert.match(text, /The Whisperer: <col=ff0000>0\/250<\/col> \(250 to go\)/);
  assert.equal(kitTotal(p), 0, "not unlocked: no kit");

  p.setAttribute("whisperer:awakened-kills", 250);
  p.setAttribute("vardorvis:kills", 250);
  valRegistrations.commands.get("claimbloodtorva")({ player: p });
  assert.equal(kitTotal(p), 1, "unlocked by the command check");
  valRegistrations.commands.get("bloodtorva")({ player: p });
  assert.equal(kitTotal(p), 1, "already has a kit: no extra");
  p.getInventory().deleteNumber(KIT, 1);
  assert.equal(kitTotal(p), 0);
  valRegistrations.commands.get("bloodtorva")({ player: p });
  assert.equal(kitTotal(p), 1, "lost kit reclaimed");

  setSwitch(t, false);
  p.messages.length = 0;
  valRegistrations.commands.get("bloodtorva")({ player: p });
  assert.match(p.messages.join(" "), /disabled/);
});

test("the Ancient blood ornament kit turns Torva 26382/26384/26386 into Sanguine torva 28254/28256/28258 and is not used up", () => {
  const OrnamentKits = require("../plugins/items/OrnamentKits.plugin");
  const entries = OrnamentKits._test.loadKits();
  const list = Array.isArray(entries) ? entries : [...(entries?.values?.() ?? [])].flat();
  for (const [base, result] of [[26382, 28254], [26384, 28256], [26386, 28258]]) {
    const entry = list.find((e) => e.kit === KIT && e.base === base);
    assert.ok(entry, "kit entry for " + base);
    assert.equal(entry.result, result);
    assert.equal(entry.consumeKit, false, "one kit ornaments all three pieces");
  }
});

test("DT2 bosses (regular and awakened) drop finished Magus, Venator, Bellator, and Ultor rings instead of vestiges", (t) => {
  const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
  const Dt2 = require("../plugins/world/ValDt2AndBloodTorva.plugin");
  const expected = [
    [28281, 28313, "Magus ring"],
    [28283, 28310, "Venator ring"],
    [28279, 28316, "Bellator ring"],
    [28285, 28307, "Ultor ring"],
  ];
  setSwitch(t, true);
  for (const [vestigeId, ringId, ringName] of expected) {
    assert.equal(ItemDefinition.forId(ringId)?.getName(), ringName);
    const ev = { drops: [{ itemId: vestigeId, amount: 1, noted: false }, { itemId: 995, amount: 50000 }] };
    Dt2._test.replaceVestigeDropsWithRings(ev);
    assert.equal(ev.drops[0].itemId, ringId, `${vestigeId} -> ${ringId}`);
    assert.equal(ev.drops[0].amount, 1);
    assert.equal(ev.drops[1].itemId, 995, "other drops untouched");
  }
  setSwitch(t, false);
  const offEv = { drops: [{ itemId: 28281, amount: 1 }] };
  Dt2._test.replaceVestigeDropsWithRings(offEv);
  assert.equal(offEv.drops[0].itemId, 28281, "switch off leaves vestige unchanged");
});
