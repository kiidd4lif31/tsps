// Verification for plugins/minigames/ValBarrowsChestSpawn.plugin.js (Val's Barrows chest-room climb down).
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, afterEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Location } = require("../dist/game/model/Location");
const { AreaManager } = require("../dist/game/model/areas/AreaManager");

let core, Barrows, Val, Tunnels, deathHook, objectHook;
const CHEST_ROOM = new Location(3551, 9694, 0);
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

function setSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === Val.SWITCH ? value : readConfig(key, fallback)));
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PluginManager.getCoreApi();
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(3551, 9694);
  Barrows = require("../plugins/minigames/Barrows.plugin");
  Tunnels = require("../plugins/minigames/ValBarrowsTunnels.plugin");
  Val = require("../plugins/minigames/ValBarrowsChestSpawn.plugin");
  const api = PluginManager.createApi("barrows-chest-spawn-native-test");
  Barrows.register(new Proxy({
    core,
    getWorld: () => core.World,
    getRegionManager: () => core.RegionManager,
    getTaskManager: () => core.TaskManager,
    emitCustomEvent: (name, request) => api.emitCustomEvent(name, request),
    onNpcDeath: (fn) => { deathHook = fn; },
    onObjectInteraction: (fn) => { objectHook = fn; },
    sendMultiChatboxPrompt: (subject, title, ...rest) => (subject.prompts ??= []).push([title, ...rest.filter((e) => typeof e !== "function")]),
  }, { get: (target, key) => (key in target ? target[key] : () => {}) }));
  Tunnels.register(PluginManager.createApi("ValBarrowsTunnels"));
  Val.register(PluginManager.createApi("ValBarrowsChestSpawn"));
});

afterEach(() => {
  for (const npc of core.World.getAddNPCQueue()) npc.setOwner?.(null);
  core.World.getAddNPCQueue().length = 0;
});

function player() {
  const subject = new Player(null);
  subject.setUsername("val-barrows-chest");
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

function tick(subject) {
  AreaManager.process(subject);
  Barrows._test.processPlayer({ player: subject });
  PluginManager.emitPlayerProcess({ player: subject });
}

/** Stands in the tunnel brother's crypt, searches his sarcophagus and climbs down. */
function climbDown(subject, prepare = () => {}) {
  const run = Barrows._test.getRun(subject);
  prepare(run);
  const crypt = Barrows._test.BROTHERS[run.tunnel];
  subject.setLocation(crypt.crypt.clone());
  tick(subject);
  Barrows._test.enterTunnel(subject, run, crypt);
  tick(subject);
  return { run, crypt };
}

const at = (l) => [l.getX(), l.getY(), l.getZ()];
const cornerTiles = () => Barrows._test.getTunnelMap().ladders.map((l) => `${l.x},${l.y - 1},0`);
const brothers = (subject) => [...Barrows._test.session(subject).npcs].filter((n) =>
  Barrows._test.BROTHERS.some((b) => b.npcId === n.getId()));

test("the switch is off under node --test unless set", () => {
  assert.equal(Val.SWITCH, "Val:barrowsDirectChest");
  assert.equal(Val._test.isEnabled(), false);
});

test("switch off: climbing down still lands by a corner ladder, with no brother", (t) => {
  setSwitch(t, undefined);
  const subject = player();
  climbDown(subject);
  assert.ok(cornerTiles().includes(at(subject.getLocation()).join(",")), `corner spawn (${subject.getLocation()})`);
  assert.equal(brothers(subject).length, 0);
});

test("switch on: climbing down lands south of the chest, and the tunnel brother rises in the chest room", (t) => {
  setSwitch(t, true);
  const subject = player();
  const { run } = climbDown(subject, (r) => { r.killed = [0, 1, 2, 3, 4, 5].filter((i) => i !== r.tunnel); });
  assert.deepEqual(at(subject.getLocation()), [3551, 9694, 0]);
  assert.equal(Barrows._test.roomAt(subject.getLocation()), 4, "the chest room");
  assert.equal(core.RegionManager.blocked(subject.getLocation(), null), false, "a walkable tile");
  assert.equal(Barrows._test.phaseOf(subject), "tunnels");
  const risen = brothers(subject);
  assert.equal(risen.length, 1, "the tunnel brother rises with the player");
  const brother = risen[0];
  assert.equal(brother.getId(), Barrows._test.BROTHERS[run.tunnel].npcId);
  assert.equal(Barrows._test.session(subject).brother, brother, "he is the session's brother");
  assert.equal(Barrows._test.roomAt(brother.getLocation()), 4, "in the chest room");
  assert.equal(core.RegionManager.blocked(brother.getLocation(), null), false, "on a walkable tile");
  assert.ok(!brother.getLocation().equals(subject.getLocation()));
  assert.ok(core.World.getAddNPCQueue().includes(brother), "queued to appear");
  brother.onAdd();
  assert.equal(brother.getCombat().getTarget(), subject, "he targets the player");

  // Opening the chest does not raise a second brother.
  Barrows._test.searchChest(subject, 1);
  assert.equal(run.chestOpen, true);
  assert.equal(brothers(subject).length, 1, "no double spawn from the chest");
});

test("switch on: after killing the tunnel brother, the chest gives rewards, and looting teleports to the entrance", (t) => {
  setSwitch(t, true);
  const subject = player();
  const { run } = climbDown(subject);
  const brother = Barrows._test.session(subject).brother;
  assert.ok(brother);
  brother.onAdd();
  brother.setHitpoints(0);
  deathHook({ npc: brother, killer: subject });
  assert.ok(run.killed.includes(run.tunnel), "the tunnel brother counts as killed");
  assert.equal(Barrows._test.session(subject).brother, null);
  Barrows._test.searchChest(subject, 1);
  assert.equal(run.chestOpen, true);
  assert.equal(brothers(subject).length, 0, "he does not rise again");
  const chests = run.chests;
  Barrows._test.searchChest(subject, 1);
  assert.equal(run.looted, true, "rewards given");
  assert.equal(run.chests, chests + 1);
  assert.deepEqual(at(subject.getLocation()), [3565, 3315, 0], "ValBarrowsTunnels' teleport after looting");
});

test("switch on: the tunnel brother already killed, nobody rises in the chest room", (t) => {
  setSwitch(t, true);
  const subject = player();
  climbDown(subject, (r) => { r.killed = [r.tunnel]; });
  assert.deepEqual(at(subject.getLocation()), [3551, 9694, 0]);
  assert.equal(brothers(subject).length, 0);
});

test("switch on: the exit ladder still climbs back to the tunnel brother's crypt", (t) => {
  setSwitch(t, true);
  const subject = player();
  const { run, crypt } = climbDown(subject);
  const ladder = Barrows._test.getTunnelMap().ladders.find((l) => Barrows._test.roomAt(new Location(l.x, l.y)) === run.exitRoom);
  subject.setLocation(new Location(ladder.x, ladder.y - 1, 0));
  tick(subject);
  const { GameObject } = require("../dist/game/entity/impl/object/GameObject");
  const object = new GameObject(ladder.id, new Location(ladder.x, ladder.y, ladder.z), ladder.type, ladder.orientation, null);
  objectHook({ player: subject, object, objectId: ladder.id, clickType: 1 });
  assert.deepEqual(at(subject.getLocation()), at(crypt.crypt));
});
