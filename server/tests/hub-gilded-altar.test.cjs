// Run after yarn build: node --test tests/hub-gilded-altar.test.cjs
// Val: the Edgeville hub prayer altar (409) is the POH gilded altar (13197) at (3081, 3506),
// a "maxed" gilded altar: bones used on it give 350% of their burying Prayer experience, as a
// gilded altar with both incense burners lit does, and it keeps offering while bones last.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, afterEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { Location } = require("../dist/game/model/Location");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager } = require("../dist/plugins/PluginManager");
const BoneAltars = require("../plugins/skills/BoneAltars.plugin");

const submitted = [];
const handlers = new Map();
const itemOnObject = [];
const api = {
  core: { ...PluginManager.getCoreApi(), TaskManager: { submit: (task) => { task.setRunning(true); submitted.push(task); } } },
  emitCustomEvent: (name, payload) => (handlers.get(name) ?? []).forEach((handler) => handler(payload)),
  onCustomEvent: (name, handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
  persistAttribute() {},
  onGroundItemPickup() {},
  onGroundItemClick() {},
  onItemFirstAction() {},
  onItemOnObject(handler) { itemOnObject.push(handler); },
  onCanUseItem() {},
  onPlayerLogout() {},
  onPlayerDisconnect() {},
  onPlayerDeath() {},
};
const HUB = { x: 3081, y: 3506, z: 0 };
const GILDED = 13197;
const random = Math.random;

before(async () => {
  await require("../dist/game/cache/CachePipeline").CachePipeline.initialize(path.resolve(__dirname, ".."));
  require("../plugins/skills/Prayer.plugin").register(api);
  BoneAltars.register(api);
});
afterEach(() => { Math.random = random; submitted.length = 0; });

function hubPlayer(bones) {
  const inventory = bones.map((name) => CacheDefinitions.getObjId(name));
  const sent = { xp: [], animations: 0 };
  const packets = { sendTypedMessage: () => packets, sendSound: () => packets, sendGlobalGraphic: () => packets };
  return {
    sent, inventory,
    getPrivateArea: () => null,
    getIndex: () => 7, isRegistered: () => true, getHitpoints: () => 10,
    getLocation: () => new Location(3081, 3505, 0),
    setPositionToFace() {}, performAnimation: () => sent.animations++, sendMessage() {},
    getPacketSender: () => packets,
    getEquipment: () => ({ getItems: () => [] }),
    getClickDelay: () => ({ elapsedTime: () => true, reset() {} }),
    getInventory: () => ({
      getSlotForItemId: (id) => inventory.indexOf(id),
      deleteAtSlot: (slot) => inventory.splice(slot, 1),
      getItems: () => inventory.map((id) => ({ getId: () => id })),
      getAmount: (id) => inventory.filter((item) => item === id).length,
      delete: (id) => inventory.splice(inventory.indexOf(id), 1),
    }),
    getSkillManager: () => ({ getMaxLevel: () => 99, addExperiences: (_skill, xp) => sent.xp.push(xp) }),
  };
}

function useBone(player, bone, objectId = GILDED, at = HUB) {
  const location = new Location(at.x, at.y, at.z);
  const event = {
    player, objectId, location, itemId: CacheDefinitions.getObjId(bone),
    object: { getId: () => objectId, getLocation: () => location, getDefinition: () => ({ sizeX: 2, sizeY: 1 }), getFace: () => 0, getType: () => 10 },
    handled: false,
  };
  for (const handler of itemOnObject) handler(event);
  return event.handled;
}

let cycle = 0;
api.core.World = Object.assign(Object.create(api.core.World), { getProcessCycle: () => cycle });
const runTicks = (ticks) => { for (let i = 0; i < ticks; i++) { cycle++; submitted.forEach((task) => task.tick()); } };

test("the hub spawns the POH gilded altar where the prayer altar stood", () => {
  assert.equal(CacheDefinitions.getLocId("poh_altar_saradomin_7"), GILDED);
  const spawns = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../data/definitions/object-spawns.json"), "utf8"));
  const here = spawns.filter((s) => !s.remove && s.position.x === HUB.x && s.position.y === HUB.y && s.position.z === 0);
  assert.deepEqual(here.map((s) => s.id), [GILDED]);
});

test("a dragon bone used on the hub gilded altar gives 1,332 Prayer XP (1850% of 72; about 20k at the 15x rate), and repeats", () => {
  Math.random = () => 0.99;
  const player = hubPlayer(["dragon_bones", "dragon_bones", "dragon_bones"]);
  assert.equal(useBone(player, "dragon_bones"), true);
  assert.deepEqual(player.sent.xp, [1332]);
  assert.equal(player.inventory.length, 2, "the bone is used up");
  runTicks(4);
  runTicks(4);
  assert.deepEqual(player.sent.xp, [1332, 1332, 1332]);
  assert.equal(player.inventory.length, 0);
  runTicks(4);
  assert.equal(player.sent.xp.length, 3, "stops when the bones run out");
});

test("the hub altar never keeps a bone, unlike the Chaos altar", () => {
  Math.random = () => 0;
  const player = hubPlayer(["dragon_bones"]);
  useBone(player, "dragon_bones");
  assert.equal(player.inventory.length, 0);
});
