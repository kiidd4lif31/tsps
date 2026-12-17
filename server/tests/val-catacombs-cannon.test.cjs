// Run after a build: node --test tests/val-catacombs-cannon.test.cjs
// Val (MAR-92): "Cannon:allowCatacombsOfKourend" (ValCatacombsCannon) - a dwarf multicannon may be placed, set up
// and fired anywhere in the Catacombs of Kourend. The switch is unset in world.json: Val's live server (not under
// node --test, all plugins loaded including ValCatacombsCannon) has it on, checked below in a child process outside
// the test runner. Under the base unit tests it is off, so dwarf-cannon.test.cjs keeps the OSRS restriction.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, afterEach } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { World } = require("../dist/game/World");
const { HitQueue } = require("../dist/game/content/combat/hit/HitQueue");
const { Player } = require("../dist/game/entity/impl/player/Player");

const Cannon = require("../plugins/items/dwarfcannon/Common.DwarfCannon");
const Setup = require("../plugins/items/dwarfcannon/Setup.DwarfCannon");
const Ammo = require("../plugins/items/dwarfcannon/Ammo.DwarfCannon");
const Firing = require("../plugins/items/dwarfcannon/Firing.DwarfCannon");
const Decay = require("../plugins/items/dwarfcannon/Decay.DwarfCannon");
const Restrictions = require("../plugins/items/dwarfcannon/Restrictions.DwarfCannon");

const SWITCH = "Cannon:allowCatacombsOfKourend";
const CATACOMBS_MESSAGE = "An ancient power won't let you set up a cannon here.";
/** Catacombs of Kourend tiles: Fire giants, Dust devils, Greater Nechryaels, by the Abyssal demons, Warped jellies. */
const CATACOMBS_TILES = [[1630, 10060], [1665, 10048], [1712, 10022], [1698, 10081], [1673, 10090], [1700, 10020]];
const FIRE_GIANT = 7251;

const readConfig = PM.getPluginConfig.bind(PM);
/** Sets the switch: true/false as an explicit value. */
function setSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === SWITCH ? value : readConfig(key, fallback));
}

let core;
let Items;
const npcs = [];

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PM.getCoreApi();
  Items = core.ItemIdentifiers;
  core.RegionManager.init();
  for (const [x, y] of CATACOMBS_TILES) core.RegionManager.loadMapFiles(x, y);
  for (const [x, y] of [[3165, 3490], [3200, 10100], [3359, 10335], [3300, 9865], [2270, 10010]]) core.RegionManager.loadMapFiles(x, y);
  Cannon.init({ core, emitCustomEvent: () => {} });
  PM.createApi("ValCatacombsCannonTest").onCombatHitResolved(Firing.payExperience);
});

afterEach(() => {
  for (const cannon of [...Cannon.cannons.values()]) Cannon.forget(cannon);
  for (const npc of npcs.splice(0)) World.getNpcs().remove(npc);
});

let next = 9700;
function gunner(x, y) {
  const p = new Player(null);
  p.setUsername("catacombsgunner" + next);
  p.setIndex(next++);
  p.setLocation(new core.Location(x, y, 0));
  const messages = [];
  const sender = new Proxy({}, {
    get: (target, key) => {
      if (key === "sendMessage") return (text) => (messages.push(text), sender);
      if (key === "sendTypedMessage") return (type, text) => (messages.push(text), sender);
      return () => sender;
    },
  });
  p.getPacketSender = () => sender;
  p.sendMessage = (text) => messages.push(text);
  p.isRegistered = () => true;
  for (const part of Cannon.KINDS.plain.parts) p.getInventory().add(new core.Item(part, 1), false);
  p.getInventory().add(new core.Item(Items.STEEL_CANNONBALL, 100), false);
  return Object.assign(p, { messages });
}

function runTicks(count) {
  for (let i = 0; i < count; i++) {
    World.processCycle = (World.processCycle + 1) & 0x7fffffff;
    core.TaskManager.process();
    HitQueue.processAll(World.processCycle);
  }
}

/** A tile near [x, y] whose 3x3 cannon footprint is clear, so only the area restriction decides. */
function clearTileNear(x, y) {
  for (let r = 0; r <= 6; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const at = new core.Location(x + dx, y + dy, 0);
      const p = gunner(at.getX(), at.getY());
      const why = Setup.refusal(p, "plain");
      if (why !== Setup.MESSAGE.SPACE) return at;
    }
  }
  throw new Error("no clear cannon tile near " + x + "," + y);
}

test("the switch is unset in world.json; base tests keep the Catacombs restriction; Val's live server allows it", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined, "unset in world.json");
  assert.equal(Restrictions.valCatacombsCannonAllowed(), false, "under node --test the OSRS restriction stays");
  assert.equal(Restrictions.restrictionAt(new core.Location(1630, 10060, 0)), CATACOMBS_MESSAGE);
  const lines = [
    "delete process.env.NODE_TEST_CONTEXT;",
    'const path = require("node:path");',
    "require(" + JSON.stringify(path.resolve(__dirname, "../dist/Server")) + ").Server.installProductionPathResolver();",
    "const PM = require(" + JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager")) + ").PluginManager;",
    "(async () => {",
    "  await require(" + JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline")) + ").CachePipeline.initialize(" + JSON.stringify(path.resolve(__dirname, "..")) + ");",
    "  PM.loadFromDirectory(" + JSON.stringify(path.resolve(__dirname, "../plugins")) + ");",
    "  const R = require(" + JSON.stringify(path.resolve(__dirname, "../plugins/items/dwarfcannon/Restrictions.DwarfCannon")) + ");",
    "  const { Location } = require(" + JSON.stringify(path.resolve(__dirname, "../dist/game/model/Location")) + ");",
    '  console.log("LIVE_ALLOWED=" + R.valCatacombsCannonAllowed());',
    '  console.log("LIVE_CATACOMBS=" + R.restrictionAt(new Location(1630, 10060, 0)));',
    '  console.log("LIVE_GE=" + R.restrictionAt(new Location(3165, 3490, 0)));',
    '  console.log("DECLARED=" + (PM.getPluginConfig !== undefined));',
    "  process.exit(0);",
    "})();",
  ];
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", lines.join("\n")], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_ALLOWED=true/, out.stdout + out.stderr);
  assert.match(out.stdout, /LIVE_CATACOMBS=null/, out.stdout + out.stderr);
  assert.match(out.stdout, /LIVE_GE=The Grand Exchange staff/, out.stdout + out.stderr);
});

test("base behaviour (switch off): setting up in the Catacombs is refused with the ancient power message", () => {
  for (const [x, y] of CATACOMBS_TILES) {
    const at = clearTileNear(x, y);
    const p = gunner(at.getX(), at.getY());
    Setup.setUp({ player: p, itemId: Items.CANNON_BASE });
    assert.ok(p.messages.includes(CATACOMBS_MESSAGE), x + "," + y + ": " + p.messages.join(" | "));
    assert.equal(Cannon.cannonOf(p), null);
  }
});

test("Val (switch on): a cannon can be placed and fully set up on every Catacombs tile", (t) => {
  setSwitch(t, true);
  for (const [x, y] of CATACOMBS_TILES) {
    const at = clearTileNear(x, y);
    assert.equal(Restrictions.restrictionAt(at), null, x + "," + y);
    const p = gunner(at.getX(), at.getY());
    Setup.setUp({ player: p, itemId: Items.CANNON_BASE });
    runTicks(12);
    const cannon = Cannon.cannonOf(p);
    assert.ok(cannon, "cannon placed at " + at.getX() + "," + at.getY());
    assert.equal(cannon.stage, 4, "fully set up at " + at.getX() + "," + at.getY());
    assert.ok(!p.messages.includes(CATACOMBS_MESSAGE));
    Cannon.forget(cannon);
  }
});

test("Val (switch on): a cannon in the Catacombs fires at a Fire giant, and can be picked up", (t) => {
  setSwitch(t, true);
  const at = clearTileNear(1630, 10060);
  const p = gunner(at.getX(), at.getY());
  Setup.setUp({ player: p, itemId: Items.CANNON_BASE });
  runTicks(12);
  const cannon = Cannon.cannonOf(p);
  assert.ok(cannon && cannon.stage === 4, "set up");
  assert.ok(cannon.steel > 0, "loaded from the inventory: " + cannon.steel);
  const giant = new core.NPC(FIRE_GIANT, new core.Location(at.getX(), at.getY() + 3, 0));
  World.getNpcs().add(giant, true);
  npcs.push(giant);
  const before = cannon.steel;
  const hp = giant.getHitpoints();
  const rollAccuracy = core.AccuracyFormulasDpsCalc.rollAccuracy;
  const random = Math.random;
  core.AccuracyFormulasDpsCalc.rollAccuracy = () => true;
  Math.random = () => 0.5;
  try {
    Ammo.fire({ player: p, object: cannon.object });
    runTicks(12);
  } finally {
    core.AccuracyFormulasDpsCalc.rollAccuracy = rollAccuracy;
    Math.random = random;
  }
  assert.ok(cannon.steel < before, "cannonballs fired: " + before + " -> " + cannon.steel);
  assert.ok(giant.getHitpoints() < hp, "the Fire giant took cannon damage: " + hp + " -> " + giant.getHitpoints());
  Decay.pickUp({ player: p, object: cannon.object });
  assert.equal(Cannon.cannonOf(p), null, "picked up");
  for (const part of Cannon.KINDS.plain.parts) assert.ok(p.getInventory().contains(part));
});

test("Val (switch on): other cannon restrictions still apply", (t) => {
  setSwitch(t, true);
  // Every bounded restriction except the Catacombs still refuses on a tile inside it.
  let checked = 0;
  for (const restriction of Restrictions.load().restrictions) {
    if (restriction.name === "Catacombs of Kourend" || restriction.quest || !restriction.areas?.length) continue;
    let found = null;
    for (const area of restriction.areas) {
      const xs = area.points.map((q) => q[0]), ys = area.points.map((q) => q[1]);
      for (let x = Math.min(...xs); x <= Math.max(...xs) && !found; x++) {
        for (let y = Math.min(...ys); y <= Math.max(...ys) && !found; y++) {
          const message = Restrictions.restrictionAt(new core.Location(x, y, area.z ?? 0));
          if (message) found = message;
        }
      }
      if (found) break;
    }
    assert.ok(found, restriction.name + " still refuses a cannon");
    checked++;
  }
  assert.ok(checked >= 45, "checked " + checked + " other restricted areas");
  assert.equal(Restrictions.restrictionAt(new core.Location(3165, 3490, 0)), "The Grand Exchange staff prefer not to have heavy artillery operated around their premises.");
  assert.equal(Restrictions.restrictionAt(new core.Location(3200, 10100, 0)), "You can't set up a cannon here.", "the Revenant Caves");
  assert.equal(Restrictions.restrictionAt(new core.Location(1630, 10060, 0), {}), Restrictions.load().default, "instanced content (Skotizo's lair) stays refused");
  const exchange = gunner(3165, 3490);
  Setup.setUp({ player: exchange, itemId: Items.CANNON_BASE });
  assert.ok(exchange.messages.includes("The Grand Exchange staff prefer not to have heavy artillery operated around their premises."));
});

test("Val: an explicit false keeps the Catacombs restriction", (t) => {
  setSwitch(t, false);
  assert.equal(Restrictions.restrictionAt(new core.Location(1630, 10060, 0)), CATACOMBS_MESSAGE);
});
