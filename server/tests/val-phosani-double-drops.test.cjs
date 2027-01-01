// Run: node --test tests/val-phosani-double-drops.test.cjs
// Val: Phosani's Nightmare rare drops x2 behind "Val:phosaniDoubleDrops".
process.env.DISABLE_PLAYER_BOTS = "1";
require("./helpers/isolated-plugin-runtime.cjs")("val-phosani-double-drops");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, test } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
CachePipeline.initialize();
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const Double = require("../plugins/bosses/ValPhosaniDoubleDrops.plugin");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const Viewer = require("../plugins/commands/ValDropTableViewer.plugin");
const Nightmare = require("../plugins/bosses/data/nightmare.json");

const SWITCH = "Val:phosaniDoubleDrops";
const PHOSANI = Nightmare.npcs?.phosani?.sets["1"] ?? 9416;
const LIVE = {
  "NpcDrops:bossRareMultiplier": 1.5,
  "Val:outlierRateTuning": true,
  "Val:shorterStackableClues": true,
  "Val:dropTableViewer": true,
  "Val:weekendBonusEvents": false
};
// Previous live denominators, outside temporary weekend and Well of Goodwill bonuses.
const ROWS = [
  [24422, "Nightmare staff", 35000 / 69 / 1.5],
  [24419, "Inquisitor's great helm", 700 / 1.5],
  [24420, "Inquisitor's hauberk", 700 / 1.5],
  [24421, "Inquisitor's plateskirt", 700 / 1.5],
  [24417, "Inquisitor's mace", 35000 / 31 / 1.5],
  [24517, "Eldritch orb", 700],
  [24511, "Harmonised orb", 700],
  [24514, "Volatile orb", 700],
  [24491, "Little Nightmare", 1400 / 1.5],
  [24495, "Jar of Dreams", 4000 / 1.5],
  [25838, "Parasitic egg", 200 / 1.5],
  [25837, "Slepey tablet", 25 / 1.5],
  [12113, "Clue scroll (elite)", 35 / 2],
];

let overrides = {};
let who;

before(async () => {
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  const real = PluginManager.getPluginConfig.bind(PluginManager);
  PluginManager.getPluginConfig = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : real(key, fallback);
  NpcDrops._test.loadDrops();
  who = new Player(null);
  who.setUsername("phosani-drops");
  const sender = new Proxy({}, { get: () => () => sender });
  who.getPacketSender = () => sender;
  who.getSession = () => ({ sendClientPacket: () => true });
  who.sendMessage = () => {};
});

function withConfig(state, fn, extra = {}) {
  overrides = { ...LIVE, ...extra };
  if (state !== undefined) overrides[SWITCH] = state;
  try { return fn(); } finally { overrides = {}; }
}

function npcIdByName(name) {
  for (const [id] of NpcDrops._test.tablesByNpc) {
    if (CacheDefinitions.getNpc(Number(id))?.name === name) return Number(id);
  }
  throw new Error("no npc " + name);
}

function report(npcId, player = who) {
  const result = Viewer._test.resolve(String(npcId));
  assert.equal(result.kind, "one");
  return Viewer._test.buildReport(result.choice, player, 0);
}

function rowOf(rep, id) {
  const row = rep.rows.find((r) => r.itemId === id);
  assert.ok(row, rep.name + " lists item " + id);
  return row;
}

function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= Math.max(1e-12, Math.abs(expected) * 1e-5),
    label + ": " + actual + " vs expected " + expected);
}

/** Rolls through the same event the Nightmare fight uses to give loot. */
function roll(npcId, value, cfgState, filter = null, extra = {}) {
  return withConfig(cfgState, () => {
    const real = Math.random;
    const request = { player: who, npcId, drops: [] };
    if (filter) request.entryFilter = filter;
    Math.random = typeof value === "function" ? value : () => value;
    try {
      PluginManager.emitCustomEvent("npc-drops:roll-table", request);
    } finally {
      Math.random = real;
    }
    return request.drops;
  }, extra);
}

const ids = (drops) => drops.map((d) => d.itemId);

test("switch is declared, unset in world.json, on live and off under node --test, explicit boolean wins", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/world.json"), "utf8"));
  assert.equal(JSON.stringify(world).includes(SWITCH), false);
  const cfg = Double.config[SWITCH];
  assert.equal(cfg.type, "boolean");
  assert.ok(typeof cfg.label === "string" && cfg.label.length > 0);
  assert.equal(("default" in cfg ? 1 : 0) + ("defaultText" in cfg ? 1 : 0), 1);

  withConfig(undefined, () => assert.equal(Double._test.isEnabled(), false));
  withConfig(true, () => assert.equal(Double._test.isEnabled(), true));
  withConfig(false, () => assert.equal(Double._test.isEnabled(), false));
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    withConfig(undefined, () => assert.equal(Double._test.isEnabled(), true));
    withConfig(false, () => assert.equal(Double._test.isEnabled(), false));
    withConfig(true, () => assert.equal(Double._test.isEnabled(), true));
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});

test("::drops phosani shows every listed row at twice its previous live rate, and the old rates when off", () => {
  const id = "phosani";
  const on = withConfig(true, () => report(id));
  const off = withConfig(false, () => report(id));
  const unset = withConfig(undefined, () => report(id));
  for (const [item, name, old] of ROWS) {
    const a = rowOf(on, item), b = rowOf(off, item);
    assert.equal(b.name, name);
    near(b.effective, 1 / old, name + " off");
    near(a.effective, b.effective * 2, name + " on");
    near(rowOf(unset, item).effective, b.effective, name + " unset under test");
  }

  for (const [state, rep] of [[true, on], [false, off]]) {
    const sent = withConfig(state, () => {
      const lines = [];
      const previous = who.getPacketSender;
      const capture = new Proxy({}, { get: (_t, key) => (...args) => {
        if (key === "sendString") lines.push(Viewer._test.plainText(args[0]));
        return capture;
      } });
      who.getPacketSender = () => capture;
      try {
        PluginManager.emitCommand({ player: who, raw: "::drops phosani", base: "drops", parts: ["drops", "phosani"], handled: false });
      } finally {
        who.getPacketSender = previous;
      }
      return lines;
    });
    assert.ok(sent.length > 0, "::drops phosani opens the journal");
    for (const line of Viewer._test.reportLines(rep).map(Viewer._test.plainText)) {
      assert.ok(sent.includes(line), "::drops phosani shows " + line);
    }
  }
});

test("the actual Phosani loot roll gives each row twice as often when on and the old rate when off", () => {
  assert.equal(CacheDefinitions.getNpc(PHOSANI)?.name, "Phosani's Nightmare");
  for (const [item, name, old] of ROWS) {
    const only = (entry) => entry.item_id === item;
    for (const state of [false, true]) {
      const chance = (state ? 2 : 1) / old;
      const hit = roll(PHOSANI, chance * 0.995, state, only);
      const miss = roll(PHOSANI, chance * 1.005, state, only);
      assert.ok(ids(hit).includes(item), name + " drops just inside its rate (" + state + "): " + JSON.stringify(hit));
      assert.ok(!ids(miss).includes(item), name + " misses just outside its rate (" + state + ")");
    }
  }
});

test("normal Nightmare, other bosses and Phosani's ordinary loot keep their rates", () => {
  const others = ["The Nightmare", "Corporeal Beast", "Zulrah", "Vorkath", "King Black Dragon", "Duke Sucellus"];
  for (const name of others) {
    const id = npcIdByName(name);
    const on = withConfig(true, () => report(id).rows);
    const off = withConfig(false, () => report(id).rows);
    assert.deepEqual(on, off, name + " viewer rates unchanged");
    for (const value of [0.0001, 0.001, 0.02, 0.5]) {
      const seed = () => {
        let x = Math.floor(value * 1e9) + 1;
        let first = true;
        return () => {
          if (first) { first = false; return value; }
          x = (x * 1664525 + 1013904223) >>> 0;
          return x / 4294967296;
        };
      };
      assert.deepEqual(roll(id, seed(), true), roll(id, seed(), false), name + " roll " + value);
    }
  }

  const on = withConfig(true, () => report(PHOSANI).rows);
  const off = withConfig(false, () => report(PHOSANI).rows);
  const boosted = new Set(ROWS.map((r) => r[0]));
  const rest = (rows) => rows.filter((r) => !boosted.has(r.itemId));
  assert.deepEqual(rest(on), rest(off));
  for (const value of [0.2, 0.4, 0.6, 0.8, 0.999]) {
    assert.deepEqual(roll(PHOSANI, value, true), roll(PHOSANI, value, false), "ordinary loot roll " + value);
  }
});

test("Phosani's uniques remain independent rolls and temporary bonuses still stack", () => {
  const table = NpcDrops._test.tablesByNpc.get(PHOSANI)[0];
  for (const [item, name] of ROWS) {
    const unique = table.entries.find((e) => e.item_id === item);
    const tertiary = table.tertiary.find((e) => e.item_id === item);
    const entry = unique ?? tertiary;
    assert.ok(entry, name);
    assert.ok(tertiary || unique.separate_roll, name + " is rolled separately");
    assert.equal(entry.roll_group, undefined);
    assert.equal(entry.pre_roll, undefined);
  }

  // A very small draw gives all eight uniques plus one ordinary main-table item and Big bones.
  const all = roll(PHOSANI, 0, true);
  for (const [item, name] of ROWS.slice(0, 8)) assert.ok(ids(all).includes(item), name);
  assert.ok(ids(all).includes(532), "Big bones");
  const mainIds = new Set(table.entries.filter((e) => !e.always && !e.separate_roll).map((e) => e.item_id));
  assert.equal(all.filter((d) => mainIds.has(d.itemId)).length, 1, "one ordinary main-table drop");

  // Temporary bonuses stack on top of the doubled rates.
  const Well = require("../plugins/world/ValWellOfGoodwill.plugin");
  const original = Well._test.boostActive;
  Well._test.boostActive = () => true;
  try {
    const extra = { "Val:weekendBonusEvents": true };
    const on = withConfig(true, () => report(PHOSANI), extra);
    const off = withConfig(false, () => report(PHOSANI), extra);
    let sum = 0;
    for (const [item, name, old] of ROWS) {
      near(rowOf(on, item).effective, 2 * rowOf(off, item).effective, name + " with temporary bonuses");
      assert.ok(rowOf(on, item).effective >= 2 / old - 1e-12, name);
      assert.ok(rowOf(on, item).effective < 1, name);
      if (ROWS.slice(0, 8).some((r) => r[0] === item)) sum += rowOf(on, item).effective;
    }
    assert.ok(sum < 1, "combined unique probability stays below 1");
  } finally {
    Well._test.boostActive = original;
  }
});
