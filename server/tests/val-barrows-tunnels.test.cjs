// Verification for plugins/minigames/ValBarrowsTunnels.plugin.js (Val's Barrows tunnels QoL).
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Location } = require("../dist/game/model/Location");
const { GameObject } = require("../dist/game/entity/impl/object/GameObject");
const { AreaManager } = require("../dist/game/model/areas/AreaManager");

let core, Barrows, Val;
const CHEST_ROOM = new Location(3551, 9694, 0);

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PluginManager.getCoreApi();
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(3551, 9694);
  Barrows = require("../plugins/minigames/Barrows.plugin");
  Val = require("../plugins/minigames/ValBarrowsTunnels.plugin");
  const diaryApi = PluginManager.createApi("barrows-diary-native-test");
  Barrows.register(new Proxy({
    core,
    getWorld: () => core.World,
    getRegionManager: () => core.RegionManager,
    getTaskManager: () => core.TaskManager,
    emitCustomEvent: (name, request) => diaryApi.emitCustomEvent(name, request),
    sendMultiChatboxPrompt: () => {},
  }, { get: (target, key) => (key in target ? target[key] : () => {}) }));
  Val.register(PluginManager.createApi("ValBarrowsTunnels"));
});

function player() {
  const subject = new Player(null);
  subject.setUsername("val-barrows");
  subject.setRegistered(true);
  const sent = { messages: [], spam: [], varbits: new Map(), camera: [], mounts: [] };
  const handlers = {
    sendVarbit: (id, value) => sent.varbits.set(id, value),
    sendMessage: (text) => sent.messages.push(text),
    sendTypedMessage: (type, text) => sent.spam.push(text),
    sendSubInterface: (...args) => sent.mounts.push(args),
    sendCameraShake: (...shake) => sent.camera.push(shake),
    sendCameraReset: () => sent.camera.push("reset"),
  };
  const sender = new Proxy({}, {
    get: (target, key) => (key === "getVarbit" ? (id) => sent.varbits.get(id) ?? 0
      : (...args) => (handlers[key]?.(...args), sender)),
  });
  subject.getPacketSender = () => sender;
  subject.sendMessage = (text) => sent.messages.push(text);
  return Object.assign(subject, { sent });
}

function arrive(subject, location) {
  subject.setLocation(location.clone());
  tick(subject);
}
function tick(subject) {
  AreaManager.process(subject);
  Barrows._test.processPlayer({ player: subject });
  Val._test.releaseDrain({ player: subject });
}
const obj = (door) => new GameObject(door.id, new Location(door.x, door.y, door.z), door.type, door.orientation, null);
// Barrows' handleObject is registered on the test proxy, so dispatch as the server does: before-hooks, then Barrows.
function click(subject, door, clickType = 1) {
  const event = { player: subject, object: obj(door), objectId: door.id, clickType };
  Val._test.beforeObject(event);
  Barrows._test.useDoor(subject, Barrows._test.getTunnelMap().doors.find((d) => d.x === door.x && d.y === door.y));
}
function finishCrossing(subject) {
  for (let i = 0; i < 4; i++) { subject.getMovementQueue().process(); tick(subject); }
}

test("every tunnel door, locked hallways and the puzzle door alike, opens straight through", () => {
  const subject = player();
  arrive(subject, CHEST_ROOM);
  const { getTunnelMap, getRun, doorSides, roomAt, session } = Barrows._test;
  const run = getRun(subject);
  const doors = getTunnelMap().doors;
  const locked = doors.map((d) => d.varbit).find((id) => !run.openDoors.includes(id));
  const [lockedDoor] = doors.filter((d) => d.varbit === locked);
  subject.setLocation(doorSides(lockedDoor)[0].clone());
  tick(subject);
  click(subject, lockedDoor);
  assert.ok(!subject.sent.messages.includes("This door is locked."), subject.sent.messages.join(" | "));
  assert.ok(session(subject).crossing, "a locked hallway's door is crossed");
  finishCrossing(subject);

  const [puzzleDoor, outside] = doors.filter((d) => d.varbit === run.puzzleDoor)
    .flatMap((d) => doorSides(d).map((side) => [d, side])).find(([, side]) => roomAt(side) !== 4);
  subject.setLocation(outside.clone());
  tick(subject);
  click(subject, puzzleDoor);
  assert.ok(!subject.sent.spam.includes("The door is locked with a strange puzzle."), subject.sent.spam.join(" | "));
  assert.equal(session(subject).puzzle, null, "no puzzle prompt");
  assert.ok(session(subject).crossing, "the chest-room door is crossed on the first click");
  subject.getMovementQueue().process();
  const far = doorSides(puzzleDoor).find((side) => !side.equals(outside));
  assert.ok(subject.getLocation().equals(far), `walked through to the far side (${subject.getLocation()})`);
});

test("the lockpick on a locked door uses no charge", () => {
  const subject = player();
  arrive(subject, CHEST_ROOM);
  const { getTunnelMap, getRun, doorSides } = Barrows._test;
  const run = getRun(subject);
  const locked = getTunnelMap().doors.map((d) => d.varbit).find((id) => !run.openDoors.includes(id));
  const [door] = getTunnelMap().doors.filter((d) => d.varbit === locked);
  subject.setLocation(doorSides(door)[0].clone());
  tick(subject);
  const item = new core.Item(core.ItemIdentifiers.STRANGE_OLD_LOCKPICK_FULL_, 1);
  subject.getInventory().addItem(item);
  Val._test.openAllDoors(subject);
  Barrows._test.useLockpickOnDoor({ player: subject, object: obj(door), item, itemId: item.getId() });
  assert.equal(item.getId(), core.ItemIdentifiers.STRANGE_OLD_LOCKPICK_FULL_, "still full");
});

test("tunnel monsters do not attack on their own, but fight back once attacked; brothers still attack", () => {
  const subject = player();
  arrive(subject, CHEST_ROOM);
  const queue = core.World.getAddNPCQueue();
  const before = queue.length;
  const rat = new core.NPC(core.NpcIdentifiers.CRYPT_RAT, CHEST_ROOM.clone());
  rat.setOwner(subject);
  rat.onAdd = function () { core.NPC.prototype.onAdd.call(this); this.getCombat().attack(subject); };
  queue.push(rat);
  rat.onAdd();
  Val._test.pacifyAdded({ npc: rat }); // same moment as the live npc:added, if the add path differs
  assert.equal(rat.getCombat().getTarget(), null, "the rat does not attack on rising");
  rat.getCombat().attack(subject);
  assert.equal(rat.getCombat().getTarget(), null, "nor later (brother resume)");
  PluginManager.emitCombatHitResolved({ attacker: subject, target: rat, hit: { getTotalDamage: () => 1 } });
  rat.getCombat().attack(subject);
  assert.equal(rat.getCombat().getTarget(), subject, "attacked, it fights back");

  const brother = new core.NPC(core.NpcIdentifiers.DHAROK_THE_WRETCHED, CHEST_ROOM.clone());
  brother.setOwner(subject);
  PluginManager.emitCustomEvent("npc:added", { npc: brother });
  brother.getCombat().attack(subject);
  assert.equal(brother.getCombat().getTarget(), subject, "a brother still attacks");
  queue.length = before;
});

test("no prayer drain in the tunnels; the crypts keep theirs", () => {
  const subject = player();
  const skills = subject.getSkillManager();
  skills.setMaxLevel(core.Skill.PRAYER, 99).setCurrentLevel(core.Skill.PRAYER, 99);
  arrive(subject, new Location(3557, 9703, 3));
  for (let i = 0; i < 31; i++) tick(subject);
  assert.ok(skills.getCurrentLevel(core.Skill.PRAYER) < 99, "crypt drain still happens");
  const inCrypt = skills.getCurrentLevel(core.Skill.PRAYER);
  arrive(subject, CHEST_ROOM);
  subject.sent.messages.length = 0;
  for (let i = 0; i < 200; i++) tick(subject);
  assert.equal(skills.getCurrentLevel(core.Skill.PRAYER), inCrypt, "no drain in the tunnels");
  assert.ok(!subject.sent.messages.some((m) => /prayers have been drained/.test(m)));
  arrive(subject, new Location(3557, 9703, 3));
  const back = skills.getCurrentLevel(core.Skill.PRAYER);
  for (let i = 0; i < 31; i++) tick(subject);
  assert.ok(skills.getCurrentLevel(core.Skill.PRAYER) < back, "crypt drain resumes after the tunnels");
});

test("looting the chest teleports the player to the Barrows entrance", () => {
  const subject = player();
  arrive(subject, CHEST_ROOM);
  Object.assign(subject.getAttribute("barrows"), { killed: [0, 1, 2, 3, 4, 5], kills: 6, points: 600, chestOpen: true });
  Barrows._test.searchChest(subject, 1);
  assert.equal(subject.getAttribute("barrows").looted, true);
  PluginManager.emitCustomEvent("barrows:chest-looted", { player: subject });
  const at = subject.getLocation();
  assert.deepEqual([at.getX(), at.getY(), at.getZ()], [3565, 3315, 0]);
  tick(subject);
  assert.ok(subject.sent.camera.includes("reset"), "the tunnel shake is reset on leaving");
});

test("an ambient (unowned) tunnel crypt rat is passive too", () => {
  const subject = player();
  arrive(subject, CHEST_ROOM);
  const rat = new core.NPC(core.NpcIdentifiers.GIANT_CRYPT_RAT, new Location(3532, 9696, 0));
  PluginManager.emitCustomEvent("npc:added", { npc: rat });
  rat.getCombat().attack(subject);
  assert.equal(rat.getCombat().getTarget(), null, "ambient rat does not aggro");
  PluginManager.emitCombatHitResolved({ attacker: subject, target: rat, hit: { getTotalDamage: () => 1 } });
  rat.getCombat().attack(subject);
  assert.equal(rat.getCombat().getTarget(), subject, "attacked, it fights back");
});
