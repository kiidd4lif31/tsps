// Val: Weekend Bonus Events (+10% boss drop rate and 2x Slayer points, Friday 00:00 - Sunday 23:59 ET).
// Run after build: node --test tests/val-weekend-bonus-events.test.cjs
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
CachePipeline.initialize();
new NpcDefinitionLoader().load();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { PacketSender } = require("../dist/net/packet/PacketSender");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");

const Weekend = require("../plugins/world/ValWeekendBonusEvents.plugin.js");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const Slayer = require("../plugins/skills/Slayer.plugin");
const Tasks = require("../plugins/skills/slayer/Tasks.Slayer");
const Data = require("../plugins/skills/slayer/Data.Slayer");

const core = PluginManager.getCoreApi();
const W = Weekend._test;
const random = Math.random;

// Shared custom-event bus for NpcDrops, Slayer and the weekend plugin.
const listeners = new Map();
const hooks = { login: [], commands: new Map() };
const config = {};
const noop = () => undefined;
const api = new Proxy({
  core,
  persistAttribute() {},
  getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
  spawnNpc: () => ({ getCombat: () => ({ attack() {} }) }),
  onCustomEvent: (name, fn) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
  emitCustomEvent: (name, payload) => { for (const fn of listeners.get(name) ?? []) fn(payload); },
  onPlayerLogin: (fn) => hooks.login.push(fn),
  registerCommand: (name, fn) => hooks.commands.set(name, fn),
}, { get: (target, key) => (key in target ? target[key] : noop) });

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === W.SWITCH ? value : readConfig(key, fallback)));
}

before(() => {
  NpcDrops.register(api);
  NpcDrops._test.loadDrops();
  Slayer.register(api);
  Weekend.register(api);
});

after(() => {
  Math.random = random;
  W.setClock(null);
});

/** An instant from a New York wall-clock time, given its UTC offset that day (-5 EST, -4 EDT). */
const et = (text, offset = -5) => Date.parse(text + (offset === -5 ? "-05:00" : "-04:00"));
const FRIDAY = et("2026-12-18T00:00:00");
const SATURDAY = et("2026-12-19T12:00:00");
const SUNDAY_LATE = et("2026-12-20T23:59:00");
const THURSDAY_LATE = et("2026-12-17T23:59:00");
const MONDAY = et("2026-12-21T00:00:00");
const WEDNESDAY = et("2026-12-23T15:00:00");

function player() {
  const attributes = new Map();
  const messages = [];
  const p = {
    messages,
    isPlayer: () => true, isPlayerBot: () => false,
    getUsername: () => "tester",
    getSession: () => ({ sendClientPacket() {}, write() {} }),
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    sendMessage: (message) => messages.push(String(message)),
    setInterfaceId() {}, getInterfaceId: () => -1,
    getFrameUpdater: () => ({ clear() {}, clearGroup() {} }),
    getSkillManager: () => ({ getMaxLevel: () => 99, getCurrentLevel: () => 99, getCombatLevel: () => 126, addExperiences() {} }),
    getEquipment: () => ({ getItems: () => [] }),
    getInventory: () => ({ getFreeSlots: () => 28, contains: () => false, getAmount: () => 0, adds() {}, deleteNumber() {} }),
  };
  const sender = new PacketSender(p);
  p.getPacketSender = () => sender;
  return p;
}
const varbit = (p, name) => p.getPacketSender().getVarbit(CacheDefinitions.getVarbitId(name));
const setVarbit = (p, name, value) => p.getPacketSender().sendVarbit(CacheDefinitions.getVarbitId(name), value);

test("the switch is off under node --test by default, and an explicit value wins", (t) => {
  mockSwitch(t, undefined);
  assert.equal(W.isEnabled(), false);
  mockSwitch(t, true);
  assert.equal(W.isEnabled(), true);
  mockSwitch(t, false);
  assert.equal(W.isEnabled(), false);
});

test("weekend detection: Friday 00:00 through Sunday 23:59 New York time", () => {
  assert.equal(W.schedule(THURSDAY_LATE).active, false);
  assert.equal(W.schedule(FRIDAY).active, true, "Friday 00:00 starts it");
  assert.equal(W.schedule(SATURDAY).active, true);
  assert.equal(W.schedule(SUNDAY_LATE).active, true, "Sunday 23:59 is still the weekend");
  assert.equal(W.schedule(MONDAY).active, false, "Monday 00:00 ends it");
  assert.equal(W.schedule(WEDNESDAY).active, false);
  const s = W.schedule(SATURDAY);
  assert.equal(s.start, W.wallClock(FRIDAY));
  assert.equal(s.end, W.wallClock(MONDAY));
  assert.equal(W.schedule(WEDNESDAY).nextStart, W.wallClock(et("2026-12-25T00:00:00")));
  assert.equal(W.schedule(THURSDAY_LATE).nextStart, W.wallClock(FRIDAY));
  assert.equal(W.schedule(et("2026-12-20T10:00:00")).start, W.wallClock(FRIDAY), "Sunday belongs to the Friday before");
});

test("the schedule follows New York time, not UTC, and survives daylight saving", () => {
  assert.equal(W.schedule(Date.parse("2026-12-18T00:30:00Z")).active, false, "Thursday 19:30 ET");
  assert.equal(W.schedule(Date.parse("2026-12-21T03:00:00Z")).active, true, "Sunday 22:00 ET");
  assert.equal(W.schedule(et("2027-07-02T00:00:00", -4)).active, true, "summer Friday 00:00 EDT");
  assert.equal(W.schedule(et("2027-07-01T23:59:00", -4)).active, false);
  assert.equal(W.schedule(et("2027-03-14T23:59:00", -4)).active, true, "DST weekend Sunday 23:59 EDT");
  assert.equal(W.schedule(et("2027-03-15T00:00:00", -4)).active, false, "Monday 00:00 EDT");
  assert.equal(W.schedule(et("2027-03-13T12:00:00", -4)).end, W.wallClock(et("2027-03-15T00:00:00", -4)));
});

test("login banner only during an active weekend event", (t) => {
  mockSwitch(t, true);
  const weekend = player();
  W.setClock(SATURDAY);
  W.loginNotice({ player: weekend });
  assert.equal(weekend.messages.length, 1);
  assert.match(weekend.messages[0], /Weekend Bonus Events are active/);
  assert.match(weekend.messages[0], /\+10% Boss Drop Rate/);
  assert.match(weekend.messages[0], /2x Slayer Points/);
  assert.match(weekend.messages[0], /Monday Dec 21 12 AM ET/);

  const weekday = player();
  W.setClock(WEDNESDAY);
  W.loginNotice({ player: weekday });
  assert.deepEqual(weekday.messages, []);

  const off = player();
  mockSwitch(t, false);
  W.setClock(SATURDAY);
  W.loginNotice({ player: off });
  assert.deepEqual(off.messages, []);
});

test("::weekend and ::events report the status, perks and times", (t) => {
  assert.ok(hooks.commands.has("weekend"));
  assert.ok(hooks.commands.has("events"));
  mockSwitch(t, true);

  W.setClock(SATURDAY);
  for (const name of ["weekend", "events"]) {
    const p = player();
    hooks.commands.get(name)({ player: p });
    const text = p.messages.join("\n");
    assert.match(text, /ACTIVE/, name);
    assert.match(text, /\+10% Boss Drop Rate/, name);
    assert.match(text, /2x Slayer Points/, name);
    assert.match(text, /ends Monday Dec 21 12 AM ET/, name);
  }

  W.setClock(WEDNESDAY);
  const weekday = player();
  hooks.commands.get("weekend")({ player: weekday });
  assert.match(weekday.messages.join("\n"), /not active/);
  assert.match(weekday.messages.join("\n"), /next weekend event starts Friday Dec 25 12 AM ET/);

  mockSwitch(t, false);
  W.setClock(SATURDAY);
  const off = player();
  hooks.commands.get("events")({ player: off });
  assert.match(off.messages.join("\n"), /disabled/);
});

// --- Boss drop rate: a real NpcDrops roll of a boss table ------------------------------------

const GRAARDOR = 2215;
const GOBLIN = 3029;
const bossTable = () => ({
  boss: true,
  entries: [
    { item_id: 1, name: "Unique", separate_roll: true, weight: 1, out_of: 400, section: "Uniques" },
    { item_id: 2, name: "Common", separate_roll: true, weight: 1, out_of: 5 },
  ],
  tertiary: [],
});
const npc = (id) => ({ getId: () => id, getDefinition: () => ({ getName: () => "npc" }) });

/** Item ids one kill of the table by the NPC drops, every roll landing at the given roll. */
function dropsAt(table, npcId, roll) {
  Math.random = () => roll;
  try {
    return NpcDrops.__internals.rollTable(table, player(), npc(npcId)).map((drop) => drop.itemId);
  } finally {
    Math.random = random;
  }
}

test("boss detection matches NpcDrops: cache boss param and override bosses", () => {
  assert.equal(W.isBoss(GRAARDOR), true);
  assert.equal(W.isBoss(124), true, "Yama, an override boss");
  assert.equal(W.isBoss(GOBLIN), false);
  assert.equal(W.isBoss(null), false);
});

test("+10% boss drop rate applies to boss kills on weekends only, and not when switched off", (t) => {
  config["NpcDrops:bossRareMultiplier"] = 1;
  mockSwitch(t, true);
  // 1/400 unique: a roll at 1.05/400 misses normally and hits when 10% likelier (1.1/400).
  const boostedRoll = 1.05 / 400;

  W.setClock(SATURDAY);
  assert.equal(dropsAt(bossTable(), GRAARDOR, boostedRoll).includes(1), true, "weekend boss kill");
  W.setClock(SUNDAY_LATE);
  assert.equal(dropsAt(bossTable(), GRAARDOR, boostedRoll).includes(1), true, "Sunday 23:59");
  W.setClock(WEDNESDAY);
  assert.equal(dropsAt(bossTable(), GRAARDOR, boostedRoll).includes(1), false, "weekday");
  W.setClock(THURSDAY_LATE);
  assert.equal(dropsAt(bossTable(), GRAARDOR, boostedRoll).includes(1), false, "Thursday 23:59");
  W.setClock(MONDAY);
  assert.equal(dropsAt(bossTable(), GRAARDOR, boostedRoll).includes(1), false, "Monday 00:00");

  W.setClock(SATURDAY);
  mockSwitch(t, false);
  assert.equal(dropsAt(bossTable(), GRAARDOR, boostedRoll).includes(1), false, "switch off");
  mockSwitch(t, undefined);
  assert.equal(dropsAt(bossTable(), GRAARDOR, boostedRoll).includes(1), false, "switch unset under node --test");
  delete config["NpcDrops:bossRareMultiplier"];
});

test("the weekend boost leaves non-boss kills and common boss drops alone", (t) => {
  config["NpcDrops:bossRareMultiplier"] = 1;
  mockSwitch(t, true);
  W.setClock(SATURDAY);
  const monster = { ...bossTable(), boss: false };
  assert.equal(dropsAt(monster, GOBLIN, 1.05 / 400).includes(1), false, "goblin rare drop unchanged");
  // Common 1/5 row: 1.02/5 would hit if boosted, but rows not rarer than 1/10 are not.
  assert.equal(dropsAt(bossTable(), GRAARDOR, 1.02 / 5).includes(2), false);
  assert.equal(dropsAt(bossTable(), GRAARDOR, 0.5 / 5).includes(2), true);
  delete config["NpcDrops:bossRareMultiplier"];
});

test("boss and raid reward rollers asking drops:chance get +10% on weekends only", (t) => {
  mockSwitch(t, true);
  const ask = (source) => {
    const rules = [];
    api.emitCustomEvent("drops:chance", { player: player(), source, rules });
    return rules;
  };
  W.setClock(SATURDAY);
  for (const source of ["Barrows", "Moons of Peril", "Doom of Mokhaiotl", "Zalcano", "The Gauntlet", "Fortis Colosseum", "Chambers of Xeric", "Theatre of Blood", "Tombs of Amascut"]) {
    const rules = ask(source);
    assert.equal(rules.length, 1, source);
    assert.equal(rules[0].multiplier, 1.1, source);
  }
  assert.deepEqual(ask("Wintertodt"), [], "skilling minigames are not bosses");
  assert.deepEqual(ask("Treasure Trails"), []);
  W.setClock(WEDNESDAY);
  assert.deepEqual(ask("Tombs of Amascut"), [], "weekday");
  mockSwitch(t, false);
  W.setClock(SATURDAY);
  assert.deepEqual(ask("Tombs of Amascut"), [], "switch off");
});

// --- Slayer points: a real task completion ---------------------------------------------------

function completeDuradelTask() {
  const p = player();
  setVarbit(p, "slayer_tasks_completed", 4);
  const result = Tasks.assign(p, Data.get().masters.get(5));
  assert.ok(Tasks.current(p), "a task is assigned: " + JSON.stringify(result));
  Tasks.complete(p, Tasks.current(p));
  return varbit(p, "slayer_points");
}

test("2x Slayer points on task completion during weekends only, and not when switched off", (t) => {
  mockSwitch(t, true);
  W.setClock(WEDNESDAY);
  const weekday = completeDuradelTask();
  assert.ok(weekday > 0, "a completed task pays points");

  W.setClock(SATURDAY);
  assert.equal(completeDuradelTask(), weekday * 2, "weekend: double");
  W.setClock(FRIDAY);
  assert.equal(completeDuradelTask(), weekday * 2, "Friday 00:00");
  W.setClock(SUNDAY_LATE);
  assert.equal(completeDuradelTask(), weekday * 2, "Sunday 23:59");
  W.setClock(MONDAY);
  assert.equal(completeDuradelTask(), weekday, "Monday 00:00");

  W.setClock(SATURDAY);
  mockSwitch(t, false);
  assert.equal(completeDuradelTask(), weekday, "switch off");
  mockSwitch(t, undefined);
  assert.equal(completeDuradelTask(), weekday, "switch unset under node --test");
});
