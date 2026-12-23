// Run: node --test tests/val-drop-table-viewer.test.cjs
// Val (MAR-104): in-game drop table viewer, ::drops <npc name or id>.
process.env.DISABLE_PLAYER_BOTS = "1";
require("./helpers/isolated-plugin-runtime.cjs")("val-drop-table-viewer");
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, test } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
CachePipeline.initialize();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");

const Viewer = require("../plugins/commands/ValDropTableViewer.plugin");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const Caskets = require("../plugins/skills/ValSlayerCaskets.plugin");
const Well = require("../plugins/world/ValWellOfGoodwill.plugin");
const T = Viewer._test;

const config = {};
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

before(async () => {
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PluginManager.getPluginConfig = (key, fallback) => (key in config ? config[key] : readConfig(key, fallback));
});

function mockPlayer(name = "viewer") {
  const calls = [];
  const messages = [];
  const sender = new Proxy({}, { get: (_t, key) => (...args) => { calls.push({ key, args }); return sender; } });
  const player = new Player(null);
  player.setUsername(name + Math.floor(Math.random() * 1e6));
  player.getPacketSender = () => sender;
  player.getSession = () => ({ sendClientPacket: () => true });
  player.sendMessage = (m) => messages.push(String(m));
  return { player, calls, messages, lines: () => calls.filter((c) => c.key === "sendString").map((c) => T.plainText(c.args[0])) };
}

/** Runs ::drops through the real command dispatch, as the command packet does. */
function run(text, who = mockPlayer()) {
  const raw = text;
  const parts = raw.trim().split(/\s+/);
  parts[0] = parts[0].replace(/^::/, "").toLowerCase();
  PluginManager.emitCommand({ player: who.player, raw, base: parts[0], parts, handled: false });
  return who;
}

function withConfig(values, fn) {
  const saved = { ...config };
  Object.assign(config, values);
  try {
    return fn();
  } finally {
    for (const key of Object.keys(config)) delete config[key];
    Object.assign(config, saved);
  }
}

const plain = (lines) => lines.map(T.plainText);

function report(query, tableIndex = 0, player = null) {
  const result = T.resolve(query);
  assert.equal(result.kind, "one", `${query} resolves to one NPC`);
  return T.buildReport(result.choice, player, tableIndex);
}

function rowFor(rep, name, group) {
  const row = rep.rows.find((candidate) => candidate.name === name && (!group || candidate.group === group));
  assert.ok(row, `${rep.name} lists ${name}`);
  return row;
}

test("switch: off under node --test by default, on live when unset, explicit boolean wins", () => {
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(T.SWITCH, "Val:dropTableViewer");
  withConfig({}, () => assert.equal(T.isEnabled(), false, "unset is off under node --test"));
  const savedContext = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    withConfig({}, () => assert.equal(T.isEnabled(), true, "unset is on live"));
    withConfig({ "Val:dropTableViewer": false }, () => assert.equal(T.isEnabled(), false, "explicit false wins live"));
  } finally {
    process.env.NODE_TEST_CONTEXT = savedContext;
  }
  withConfig({ "Val:dropTableViewer": true }, () => assert.equal(T.isEnabled(), true, "explicit true wins under node --test"));
  const world = require("../data/definitions/world.json");
  assert.equal(JSON.stringify(world).includes("Val:dropTableViewer"), false, "switch left unset in world.json");
});

test("switch off: ::drops is not handled and nothing is shown", () => {
  withConfig({ "Val:dropTableViewer": false }, () => {
    const who = run("::drops zulrah");
    assert.equal(who.calls.length, 0);
    assert.equal(who.messages.length, 0);
  });
});

test("::drops with no argument shows usage and popular examples", () => {
  withConfig({ "Val:dropTableViewer": true }, () => {
    const who = run("::drops");
    const text = who.lines().join("\n");
    assert.match(text, /Usage: ::drops/);
    for (const example of ["::drops zulrah", "::drops vorkath", "::drops abyssal demon", "::drops bandos"]) assert.ok(text.includes(example), example);
  });
});

test("lookup: exact name, case-insensitive partial match, alias and numeric NPC id", () => {
  const zulrah = T.resolve("ZULRAH");
  assert.equal(zulrah.kind, "one");
  assert.equal(zulrah.choice.name, "Zulrah");
  const partial = T.resolve("vork");
  assert.equal(partial.kind, "one");
  assert.equal(partial.choice.name, "Vorkath");
  const alias = T.resolve("bandos");
  assert.equal(alias.kind, "one");
  assert.equal(alias.choice.name, "General Graardor");
  const byId = T.resolve("2215");
  assert.equal(byId.kind, "one");
  assert.equal(byId.choice.name, "General Graardor");
  assert.equal(T.resolve("graardor").choice.id, 2215);
});

test("multiple matches open a chooser; ::drops <number> picks from it", () => {
  withConfig({ "Val:dropTableViewer": true }, () => {
    const who = run("::drops abyssal demon");
    const text = who.lines().join("\n");
    assert.match(text, /Several NPCs match "abyssal demon"/);
    assert.match(text, /1\. Abyssal demon - Standard and Catacombs of Kourend \(id 415\)/);
    assert.match(text, /2\. Abyssal demon - Wilderness Slayer Cave \(id 11239\)/);
    who.calls.length = 0;
    run("::drops 2", who);
    const picked = who.lines().join("\n");
    assert.match(picked, /id 11239 - Wilderness Slayer Cave/);
    const dragons = run("::drops dragon").lines().join("\n");
    assert.match(dragons, /more matches; type a more specific name/);
  });
});

test("unknown NPC and unknown id are handled with a helpful message", () => {
  withConfig({ "Val:dropTableViewer": true }, () => {
    const unknown = run("::drops xyzzyplugh");
    assert.match(unknown.messages.join("\n"), /No NPC with a drop table matches "xyzzyplugh"/);
    const badId = run("::drops 999999");
    assert.match(badId.messages.join("\n"), /NPC 999999 has no drop table/);
  });
});

test("Zulrah: guaranteed, uniques, tertiaries and the Boss mystery box match the live table", () => {
  const rep = report("zulrah");
  assert.equal(rep.rolls, 2);
  assert.equal(rowFor(rep, "Zulrah's scales", "guaranteed").always, true);
  const fang = rowFor(rep, "Magic fang");
  assert.ok(Math.abs(fang.base - 1 / 1024) < 1e-12, `Magic fang base ${fang.base}`);
  rowFor(rep, "Toxic blowpipe");
  const clue = rep.rows.find((row) => row.group === "tertiary" && /Clue scroll \(elite\)/.test(row.name));
  assert.ok(clue);
  assert.equal(clue.base, 1 / 75);
  const box = rep.custom.find((row) => row.itemId === 50007);
  assert.ok(box, "Boss mystery box 50007 listed on Zulrah");
  assert.equal(box.probability, 1 / 750);
  const lines = plain(T.reportLines(rep)).join("\n");
  assert.match(lines, /Guaranteed drops/);
  assert.match(lines, /Always - Zulrah's scales x100-299/);
  assert.match(lines, /Boss mystery box x1 \(50007\)/);
});

test("Vorkath: guaranteed bones and hide, visages, Vorki and the Boss mystery box", () => {
  const rep = report("vorkath");
  assert.ok(rep.rows.some((row) => row.group === "guaranteed" && row.name === "Superior dragon bones"));
  assert.ok(rep.rows.some((row) => row.group === "guaranteed" && row.name === "Blue dragonhide"));
  assert.equal(rowFor(rep, "Draconic visage", "tertiary").base, 1 / 5000);
  assert.equal(rowFor(rep, "Vorki", "tertiary").base, 1 / 3000);
  assert.ok(rep.custom.some((row) => row.itemId === 50007));
});

test("General Graardor: Bandos uniques at their published 1/381 and 1/508, pet, mystery box", () => {
  const rep = report("bandos");
  for (const piece of ["Bandos chestplate", "Bandos tassets", "Bandos boots"]) {
    const row = rowFor(rep, piece);
    assert.ok(Math.abs(row.base - 1 / 381) < 1e-9, `${piece} ${row.base}`);
  }
  assert.ok(Math.abs(rowFor(rep, "Bandos hilt").base - 1 / 508) < 1e-9);
  assert.equal(rowFor(rep, "Pet General Graardor", "tertiary").base, 1 / 5000);
  assert.ok(rep.rows.some((row) => row.group === "guaranteed" && row.name === "Big bones"));
  assert.ok(rep.custom.some((row) => row.itemId === 50007));
  assert.ok(!rep.custom.some((row) => row.itemId === 50008), "a boss that is not a Slayer task monster has no casket");
});

test("Abyssal demon: whip 1/512, dagger 1/32,000, and the Slayer casket when Slayer caskets are on", () => {
  const rep = withConfig({ "Val:slayerCaskets": true }, () => report("415"));
  assert.equal(rowFor(rep, "Abyssal whip").exact, "1/512");
  assert.equal(rowFor(rep, "Abyssal dagger").exact, "1/32,000");
  assert.ok(rep.rows.some((row) => row.group === "guaranteed" && row.name === "Abyssal ashes"));
  const casket = rep.custom.find((row) => row.itemId === 50008);
  assert.ok(casket, "Slayer casket listed for a Slayer task monster");
  assert.equal(casket.probability, 1 / Caskets.CASKET_DROP_RATE);
  assert.ok(!rep.custom.some((row) => row.itemId === 50007), "no Boss mystery box on a non-boss");
  const off = withConfig({ "Val:slayerCaskets": false }, () => report("415"));
  assert.ok(!off.custom.some((row) => row.itemId === 50008), "casket hidden while Slayer caskets are off");
  const superior = withConfig({ "Val:slayerCaskets": true }, () => report("greater abyssal demon"));
  const box = superior.custom.find((row) => row.itemId === 50009);
  assert.ok(box && box.always, "Superior slayer box guaranteed on superior slayer monsters");
});

test("boss rare multiplier and active boosts are shown as base -> boosted live rates", () => {
  const rep = withConfig({ "NpcDrops:bossRareMultiplier": 1.5 }, () => report("bandos"));
  const chest = rowFor(rep, "Bandos chestplate");
  assert.equal(chest.multiplier, 1.5);
  assert.ok(Math.abs(chest.effective - 1.5 / 381) < 1e-9);
  const lines = plain(T.reportLines(rep)).join("\n");
  assert.match(lines, /1\/381 \(0\.26%\) -> 1\/254 \(0\.39%\) - Bandos chestplate/);
  assert.match(lines, /Boss rare multiplier x1\.5/);
  assert.match(lines, /Well of Goodwill \+10% boss drop rate: off/);
  const base = withConfig({ "NpcDrops:bossRareMultiplier": 1 }, () => report("bandos"));
  assert.equal(rowFor(base, "Bandos chestplate").multiplier, 1);
});

test("Well of Goodwill +10% boss drop rate is labelled and applied while its boost is active", () => {
  const original = Well._test.boostActive;
  Well._test.boostActive = () => true;
  try {
    // The viewer's rates follow the rules the drop roll asks for; ask as NpcDrops does.
    const who = mockPlayer();
    const rep = withConfig({ "Val:dropTableViewer": true, "NpcDrops:bossRareMultiplier": 1 }, () => report("bandos", 0, who.player));
    const chest = rowFor(rep, "Bandos chestplate");
    assert.ok(Math.abs(chest.multiplier - 1.1) < 1e-9, `Well boost applied: x${chest.multiplier}`);
    assert.ok(Math.abs(chest.effective - 1.1 / 381) < 1e-9);
    const lines = plain(T.reportLines(rep)).join("\n");
    assert.match(lines, /Well of Goodwill \+10% boss drop rate is ON/);
  } finally {
    Well._test.boostActive = original;
  }
});

test("display uses the native journal list (interface 119) within its 210 lines, rows never overflow", () => {
  withConfig({ "Val:dropTableViewer": true }, () => {
    for (const query of ["zulrah", "vorkath", "bandos", "415", "11239"]) {
      const who = run(`::drops ${query}`);
      const sub = who.calls.find((c) => c.key === "sendSubInterface");
      assert.ok(sub, `${query} opens the journal list`);
      assert.equal(sub.args[1], 119);
      const lines = who.lines();
      assert.ok(lines.length - 1 <= 210, `${query} fits`);
      for (const line of lines) assert.ok(line.length <= 62, `${query}: "${line}" (${line.length})`);
    }
  });
});

test("building a report never rolls drops", (t) => {
  t.mock.method(Math, "random", () => { throw new Error("viewer must not roll"); });
  const rep = report("zulrah");
  assert.ok(rep.rows.length > 10);
  NpcDrops.__internals.tablesByNpc.size;
});
