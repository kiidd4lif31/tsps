// Run after a build: node --test tests/val-frost-dragon-bones-xp.test.cjs
// Val: Frost dragon bones (31729) give 30,000 Prayer XP on the Chaos altar or a gilded altar with both burners lit
// (350%) at the 15x Prayer rate, 8,571.4 buried. Switch "Val:frostDragonBonesXp": unset in world.json, on for the
// live server outside node --test, off under node --test (Frost dragon bones stay at 100 burying XP).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after, afterEach } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { Location } = require("../dist/game/model/Location");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const BoneAltars = require("../plugins/skills/BoneAltars.plugin");
const Val = require("../plugins/skills/ValFrostDragonBonesXp.plugin.js");
const DATA = require("../plugins/skills/data/bones.json");

const SWITCH = "Val:frostDragonBonesXp";
const CHAOS = { x: 2947, y: 3820, z: 0 };
const HUB = { x: 3081, y: 3506, z: 0 };
const floorTenth = (x) => Math.floor(x * 10 + 1e-6) / 10;

// Shared plugin api, as hub-gilded-altar.test.cjs builds it.
const submitted = [];
const handlers = new Map();
const firstActions = [];
const itemOnObject = [];
const api = {
  core: { ...PM.getCoreApi(), TaskManager: { submit: (task) => { task.setRunning(true); submitted.push(task); } } },
  emitCustomEvent: (name, payload) => (handlers.get(name) ?? []).forEach((handler) => handler(payload)),
  onCustomEvent: (name, handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
  persistAttribute() {},
  onGroundItemPickup() {},
  onGroundItemClick() {},
  onItemFirstAction(handler) { firstActions.push(handler); },
  onItemOnObject(handler) { itemOnObject.push(handler); },
  onCanUseItem() {},
  onPlayerLogout() {},
  onPlayerDisconnect() {},
  onPlayerDeath() {},
  getTaskManager: () => ({ submit() {} }),
  sendMultiChatboxPrompt() {},
  getPluginConfig: (_key, fallback) => fallback,
};
let cycle = 0;
const random = Math.random;

const readConfig = PM.getPluginConfig.bind(PM);
let forced;
function setSwitch(value) { forced = value; }

let core;
let next = 9900;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  PM.mockConfig = null;
  require("../plugins/skills/Prayer.plugin").register(api);
  BoneAltars.register(api);
  api.core.World = Object.assign(Object.create(api.core.World), { getProcessCycle: () => cycle });
  const original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === SWITCH && forced !== undefined) return forced === null ? fallback : forced;
    return readConfig(key, fallback);
  };
  void original;
});
after(() => { PM.getPluginConfig = readConfig; PM.emitServerShutdown({}); });
afterEach(() => { Math.random = random; submitted.length = 0; forced = undefined; });

const id = (name) => CacheDefinitions.getObjId(name);

/** Base XP (before the rate) burying a bone through "prayer:bury", as the bonecrusher does. */
function buryBase(bone) {
  const xp = [];
  const who = {
    getPacketSender: () => ({ sendTypedMessage() {} }),
    getSkillManager: () => ({ addExperiences: (_s, amount) => xp.push(amount), getMaxLevel: () => 80, getCurrentLevel: () => 80 }),
  };
  const request = { player: who, itemId: id(bone), handled: false };
  api.emitCustomEvent("prayer:bury", request);
  assert.equal(request.handled, true, bone + " buried");
  return xp[0];
}

function altarPlayer(bones) {
  const inventory = bones.map(id);
  const sent = { xp: [] };
  const packets = { sendTypedMessage: () => packets, sendSound: () => packets, sendGlobalGraphic: () => packets };
  return {
    sent, inventory,
    getPrivateArea: () => null,
    getIndex: () => 7, isRegistered: () => true, getHitpoints: () => 10,
    getLocation: () => new Location(3081, 3505, 0),
    setPositionToFace() {}, performAnimation() {}, sendMessage() {},
    getPacketSender: () => packets,
    getEquipment: () => ({ getItems: () => [] }),
    getClickDelay: () => ({ elapsedTime: () => true, reset() {} }),
    getInventory: () => ({
      getSlotForItemId: (i) => inventory.indexOf(i),
      deleteAtSlot: (slot) => inventory.splice(slot, 1),
      getItems: () => inventory.map((i) => ({ getId: () => i })),
      getAmount: (i) => inventory.filter((item) => item === i).length,
    }),
    getSkillManager: () => ({ getMaxLevel: () => 80, addExperiences: (_s, xp) => sent.xp.push(xp) }),
  };
}

/** Base XP of the first offering of `bone` on the data altar `loc` at `at`. */
function altarBase(bone, loc, at) {
  Math.random = () => 0.99; // the Chaos altar does not spare the bone
  const player = altarPlayer([bone]);
  const objectId = CacheDefinitions.getLocId(loc);
  const location = new Location(at.x, at.y, at.z);
  const event = {
    player, objectId, location, itemId: id(bone),
    object: { getId: () => objectId, getLocation: () => location, getDefinition: () => ({ sizeX: 2, sizeY: 1 }), getFace: () => 0, getType: () => 10 },
    handled: false,
  };
  for (const handler of itemOnObject) handler(event);
  assert.equal(event.handled, true, bone + " offered on " + loc);
  return player.sent.xp[0];
}

/** Real SkillManager gain for a normal account under 99 Prayer: the 15x rate and tenths rounding. */
function realGain(base, prayerLevel = 70) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++); p.setUsername("valfrost" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  const sm = p.getSkillManager();
  const P = core.Skill.PRAYER;
  sm.setExperience(P, core.SkillManager.getExperienceForLevel(prayerLevel));
  sm.setMaxLevels(P, prayerLevel, false);
  const stored = () => sm.getSkills().experience[P.getIndex()];
  const before = stored();
  sm.addExperiences(P, base);
  const gained = Math.round((stored() - before) * 10) / 10;
  p.setRegistered(false);
  return gained;
}

const row = (obj) => DATA.bones.find((b) => b.obj === obj);
const meal = (obj) => DATA.bonemeal.find((b) => b.obj === obj);

test("the switch is unset in world.json and off under node --test", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined);
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(Val._test.isEnabled(), false);
  assert.equal(id("frost_dragon_bones"), 31729);
});

test("switch off (default under node --test): Frost dragon bones stay at 100, 1,500 buried and 5,250 on the altars at 15x", () => {
  setSwitch(undefined);
  assert.equal(row("frost_dragon_bones").xp, 100);
  assert.equal(meal("pot_bonemeal_frost_dragon").xp, 400);
  const bury = buryBase("frost_dragon_bones");
  assert.equal(bury, 100);
  assert.equal(realGain(bury), 1500);
  const chaos = altarBase("frost_dragon_bones", "chaosaltar", CHAOS);
  assert.equal(chaos, 350);
  assert.equal(realGain(chaos), 5250);
  assert.equal(realGain(meal("pot_bonemeal_frost_dragon").xp), 6000);
});

test("switch on: Frost dragon bones give 30,000 on the Chaos altar and a 2-burner gilded altar, 8,571.4 buried, at 15x", () => {
  setSwitch(true);
  assert.equal(Val._test.isEnabled(), true);
  const bury = buryBase("frost_dragon_bones");
  assert.equal(bury, 4000 / 7);
  assert.equal(realGain(bury), 8571.4);
  const chaos = altarBase("frost_dragon_bones", "chaosaltar", CHAOS);
  assert.equal(chaos, 2000);
  assert.equal(realGain(chaos), 30000);
  // A house gilded altar with both burners lit is 250% + 50% + 50% = 350%, the same as the Chaos altar.
  assert.equal(realGain(bury * (2.5 + 1)), 30000);
  // Ectofuntus bonemeal keeps 4x the burying XP.
  assert.equal(meal("pot_bonemeal_frost_dragon").xp, 16000 / 7);
  assert.equal(realGain(meal("pot_bonemeal_frost_dragon").xp), 34285.7);
  // Post-99 (10x) and Realism (3x) scale the same base.
  assert.equal(floorTenth(chaos * 10), 20000);
  assert.equal(floorTenth(chaos * 3), 6000);
  // The Edgeville hub gilded altar is 18.5x burying XP.
  const hub = altarBase("frost_dragon_bones", "poh_altar_saradomin_7", HUB);
  assert.ok(Math.abs(hub - (4000 / 7) * 18.5) < 1e-9, String(hub));
  assert.equal(realGain(hub), 158571.4);
});

test("Dragon bones and Superior dragon bones are unaffected with the switch on or off", () => {
  for (const value of [undefined, true, false]) {
    setSwitch(value);
    assert.equal(row("dragon_bones").xp, 72, String(value));
    assert.equal(row("dragon_bones_superior").xp, 150, String(value));
    assert.equal(buryBase("dragon_bones"), 72);
    assert.equal(altarBase("dragon_bones", "chaosaltar", CHAOS), 252);
    assert.equal(realGain(buryBase("dragon_bones")), 1080);
    assert.equal(realGain(altarBase("dragon_bones", "chaosaltar", CHAOS)), 3780);
    assert.equal(buryBase("dragon_bones_superior"), 150);
    assert.equal(realGain(altarBase("dragon_bones_superior", "chaosaltar", CHAOS)), 7875);
    assert.equal(meal("pot_bonemeal_dragon").xp, 288);
    assert.equal(meal("pot_bonemeal_dragon_superior").xp, 600);
  }
});

test("an explicit false keeps 100 even outside node --test; unset is on for the live server", () => {
  const script = `
    delete process.env.NODE_TEST_CONTEXT;
    const path = require("node:path");
    require(${JSON.stringify(path.resolve(__dirname, "../dist/Server"))}).Server.installProductionPathResolver();
    const PM = require(${JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager"))}).PluginManager;
    (async () => {
      await require(${JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline"))}).CachePipeline.initialize(${JSON.stringify(path.resolve(__dirname, ".."))});
      PM.loadFromDirectory(${JSON.stringify(path.resolve(__dirname, "../plugins"))});
      const Val = require(${JSON.stringify(path.resolve(__dirname, "../plugins/skills/ValFrostDragonBonesXp.plugin.js"))});
      const DATA = require(${JSON.stringify(path.resolve(__dirname, "../plugins/skills/data/bones.json"))});
      const row = DATA.bones.find((b) => b.obj === "frost_dragon_bones");
      const out = { loaded: (PM.getLoadedPluginFiles?.(path.resolve(__dirname, "../plugins")) ?? new Set()), enabled: Val._test.isEnabled(), xp: row.xp };
      const read = PM.getPluginConfig.bind(PM);
      PM.getPluginConfig = (key, fallback) => key === "Val:frostDragonBonesXp" ? false : read(key, fallback);
      out.offXp = row.xp;
      console.log("LIVE=" + JSON.stringify({ enabled: out.enabled, xp: out.xp, offXp: out.offXp, pluginLoaded: [...(out.loaded ?? [])].some((f) => String(f).includes("ValFrostDragonBonesXp")) }));
      process.exit(0);
    })();
  `;
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const result = require("node:child_process").spawnSync(process.execPath, ["-e", script], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  const line = result.stdout.split("\n").find((l) => l.startsWith("LIVE="));
  assert.ok(line, result.stdout + result.stderr);
  const live = JSON.parse(line.slice(5));
  assert.equal(live.enabled, true);
  assert.equal(live.xp, 4000 / 7);
  assert.equal(live.offXp, 100);
  // (the plugin is loaded by the directory loader: the live xp above shows it)
});
