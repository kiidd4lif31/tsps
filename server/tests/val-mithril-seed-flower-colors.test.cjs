// Run after 'yarn build': node --test tests/val-mithril-seed-flower-colors.test.cjs
// Val: mithril seeds roll their flower color at plant time and spawn the matching ground flower.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { ObjectManager } = require("../dist/game/entity/impl/object/ObjectManager");
const { Location } = require("../dist/game/model/Location");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const MithrilSeeds = require("../plugins/items/MithrilSeeds.plugin");

const SWITCH = "Val:mithrilSeedRandomFlowerColors";
// [item key, ground object id, roll value in 0..1000]
const COLORS = [
  ["MIXED_FLOWERS", 2986, 0],
  ["RED_FLOWERS", 2981, 150],
  ["YELLOW_FLOWERS", 2983, 300],
  ["BLUE_FLOWERS", 2982, 450],
  ["ORANGE_FLOWERS", 2985, 600],
  ["PURPLE_FLOWERS", 2984, 750],
  ["ASSORTED_FLOWERS", 2980, 898],
  ["BLACK_FLOWERS", 2988, 998],
  ["WHITE_FLOWERS", 2987, 1000],
];

let core;
let plant;
let pick;
let overrides = {};
const realGetPluginConfig = PluginManager.getPluginConfig.bind(PluginManager);
const realRandom = Math.random;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  RegionManager.init();
  PluginManager.getPluginConfig = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : realGetPluginConfig(key, fallback);
  core = PluginManager.createApi("ValMithrilSeedFlowerColorsTest").core;
  MithrilSeeds.register({
    core: { ...core, TaskManager: { submit() {} } },
    onItemAction(name, actions) { if (name === "Mithril seeds") plant = actions.Plant; },
    onObjectInteraction(name, actions) { if (name === "Flowers") pick = actions.Pick; },
  });
});

after(() => {
  PluginManager.getPluginConfig = realGetPluginConfig;
  Math.random = realRandom;
});

function makePlayer(location) {
  const seed = {
    id: core.ItemIdentifiers.MITHRIL_SEEDS, amount: 1,
    getId() { return this.id; }, getAmount() { return this.amount; },
  };
  const given = [];
  const steps = [];
  let dialogue;
  const player = {
    getInventory: () => ({
      getItems: () => [seed],
      getFreeSlots: () => 1,
      deleteNumber(id, amount) { seed.amount -= amount; },
      adds(id, amount) { given.push([id, amount]); },
    }),
    getLocation: () => location,
    getLocalNpcs: () => [],
    getMovementQueue: () => ({ reset() {}, walkStepIgnoringFreeze(x, y) { steps.push([x, y]); return true; } }),
    getSkillManager: () => ({ stopSkillable() {} }),
    getPrivateArea: () => null,
    setPositionToFace() {},
    sendMessage() {},
    performAnimation() {},
    getDialogueManager: () => ({ reset() {}, startDialogues(d) { dialogue = d; } }),
    getPacketSender: () => ({ sendInterfaceRemoval() {} }),
  };
  return { player, seed, given, steps, dialogue: () => dialogue };
}

function findChoice(node, seen = new Set()) {
  if (!node || typeof node !== "object" || seen.has(node)) return null;
  seen.add(node);
  if (typeof node.executeOption === "function") return node;
  const values = node instanceof Map ? [...node.values()] : Object.values(node);
  for (const value of values) {
    if (Array.isArray(value)) {
      for (const v of value) { const f = findChoice(v, seen); if (f) return f; }
    } else if (value && typeof value === "object") {
      const f = findChoice(value, seen); if (f) return f;
    }
  }
  return null;
}

test("the switch is unset in world.json and defaults off under node --test", () => {
  const world = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[SWITCH], undefined);
  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
});

test("with the switch off, planting still spawns FLOWERS_12 (existing behaviour)", () => {
  overrides = { [SWITCH]: false };
  const tile = new Location(3222, 3218, 0);
  const p = makePlayer(tile);
  assert.equal(plant({ player: p.player, item: p.seed, itemId: p.seed.id, slot: 0 }), true);
  const flower = ObjectManager.objectsAt(tile).find((o) => o.getId() >= 2980 && o.getId() <= 2988);
  assert.ok(flower);
  assert.equal(flower.getId(), core.ObjectIdentifiers.FLOWERS_12);
  ObjectManager.deregister(flower, true);
});

test("with the switch on, each of the 9 colors spawns its matching ground flower and gives that flower on pick", () => {
  overrides = { [SWITCH]: true };
  for (const [key, objectId, roll] of COLORS) {
    const tile = new Location(3222, 3218, 0);
    Math.random = () => (roll + 0.5) / 1001;
    const p = makePlayer(tile);
    assert.equal(plant({ player: p.player, item: p.seed, itemId: p.seed.id, slot: 0 }), true, key);
    assert.equal(p.seed.amount, 0, key);
    const here = ObjectManager.objectsAt(tile).filter((o) => o.getId() >= 2980 && o.getId() <= 2988);
    assert.equal(here.length, 1, key);
    const flower = here[0];
    try {
      assert.equal(flower.getId(), objectId, key + " ground object");
      assert.deepEqual(p.steps, [[-1, 0]], "steps west first");
      assert.equal(pick({ player: p.player, object: flower }), true, key + " pick recognizes the flower");
      const choice = findChoice(p.dialogue());
      assert.ok(choice, "the pick/leave dialogue opened");
      choice.executeOption(1);
      assert.deepEqual(p.given, [[core.ItemIdentifiers[key], 1]], key + " picked item");
      assert.equal(ObjectManager.objectsAt(tile).includes(flower), false, key + " removed after pick");
    } finally {
      if (ObjectManager.objectsAt(tile).includes(flower)) ObjectManager.deregister(flower, true);
    }
  }
  Math.random = realRandom;
});

test("random planting with the switch on produces more than one ground color", () => {
  overrides = { [SWITCH]: true };
  Math.random = realRandom;
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const tile = new Location(3222, 3218, 0);
    const p = makePlayer(tile);
    plant({ player: p.player, item: p.seed, itemId: p.seed.id, slot: 0 });
    const flower = ObjectManager.objectsAt(tile).find((o) => o.getId() >= 2980 && o.getId() <= 2988);
    seen.add(flower.getId());
    ObjectManager.deregister(flower, true);
  }
  assert.ok(seen.size > 1, "colors vary: " + [...seen]);
  for (const id of seen) assert.ok(COLORS.some((c) => c[1] === id));
});
