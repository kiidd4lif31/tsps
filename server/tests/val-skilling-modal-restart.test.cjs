// Val:skillingModalRestart. A busy modal closed during the player's turn is seen by the
// gathering task on the next tick, one tick after live's busy-0 tick (docs/busy-modals.md).
// With the switch on, woodcutting and fishing restart on the close tick. Mining is unchanged:
// its restart swing is the tick after the restart and lands two ticks after busy-0
// (rsprox 227/00562 t177-179).
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { SkillManager } = require("../dist/game/content/skill/SkillManager");
const ValSwitch = require("../plugins/skills/ValSkillingModalRestart.plugin");

const DIARY_PACKET = { type: "widget_action", widgetId: (259 << 16) | 2, groupId: 259, childId: 2, slot: 1, buttonNum: 1, opId: 1, itemId: -1 };
const CLOSE_PACKET = { type: "interface_close" };
let core, next = 7200;
const previousBots = process.env.DISABLE_PLAYER_BOTS;

before(async () => {
  process.env.DISABLE_PLAYER_BOTS = "1";
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(3105, 3424);
  core.RegionManager.loadMapFiles(3222, 3218);
  PM.emitServerStartup({});
});
after(() => {
  try { PM.emitServerShutdown({}); } finally {
    if (previousBots === undefined) delete process.env.DISABLE_PLAYER_BOTS;
    else process.env.DISABLE_PLAYER_BOTS = previousBots;
  }
});

function setSwitch(value) {
  ValSwitch.register({ getConfig: () => value });
}

function actor(t, at, skill) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setUsername("valmodal" + next++);
  p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(at.x, at.y, 0));
  assert.equal(core.World.getPlayers().add(p), true);
  p.needsPlacement = false;
  const c = new ClientConnection(channel);
  c.player = p;
  t.after(() => {
    core.TaskManager.cancelTasks(p.getIndex());
    if (p.isRegistered()) core.World.getPlayers().removes(p);
  });
  const skills = p.getSkillManager();
  skills.setExperience(skill, SkillManager.getExperienceForLevel(40));
  skills.setMaxLevel(skill, 40);
  skills.setCurrentLevel(skill, 40, true);
  return { p, c };
}

async function send(f, packet) {
  await f.c.dispatch([packet]);
  f.c.processTurnPackets();
}

/** Queue a packet so the player's turn processes it, after this tick's gathering task. */
async function queueForTurn(f, packet) {
  await f.c.dispatch([packet]);
  const orig = f.p.process.bind(f.p);
  let done = false;
  f.p.process = () => {
    if (!done) {
      done = true;
      f.p.process = orig;
      f.c.processTurnPackets();
    }
    return orig();
  };
}

function ticks(n) {
  for (let i = 0; i < n; i++) core.World.process();
}
const now = () => core.World.getProcessCycle();

function watchAnimations(f) {
  const anims = [];
  const perf = f.p.performAnimation.bind(f.p);
  f.p.performAnimation = (a) => { anims.push([now(), a?.getId?.()]); return perf(a); };
  return anims;
}

async function woodScene(t) {
  const origRandom = Math.random;
  Math.random = () => 0.999999;
  t.after(() => { Math.random = origRandom; });
  const f = actor(t, { x: 3222, y: 3218 }, core.Skill.WOODCUTTING);
  f.p.getInventory().add(new core.Item(core.ItemIdentifiers.BRONZE_AXE), true);
  const tree = new core.GameObject(core.ObjectIdentifiers.TREE, new core.Location(3223, 3218, 0), 10, 0, null);
  core.ObjectManager.register(tree, true);
  t.after(() => core.ObjectManager.deregister(tree, true));
  await send(f, { type: "object_option", id: tree.getId(), x: 3223, y: 3218, action: "Chop down" });
  ticks(8);
  await send(f, DIARY_PACKET);
  assert.equal(f.p.getInterfaceId(), 741);
  ticks(8);
  return f;
}

async function fishScene(t) {
  const { ItemIdentifiers: I, NpcIdentifiers: N, NPC, Location, World } = core;
  const f = actor(t, { x: 3104, y: 3424 }, core.Skill.FISHING);
  f.p.getInventory().add(new core.Item(I.FLY_FISHING_ROD), true);
  f.p.getInventory().add(new core.Item(I.FEATHER, 200), true);
  const spot = NPC.create(N.ROD_FISHING_SPOT_10, new Location(3105, 3424, 0));
  spot.setScriptedMovement(true);
  assert.equal(World.getNpcs().add(spot), true);
  spot.needsPlacement = false;
  ticks(1);
  f.p.needsPlacement = false;
  spot.needsPlacement = false;
  const definition = spot.getCurrentDefinition(f.p);
  const clickType = definition.getActions().indexOf("Lure") + 1;
  assert.equal(PM.emitNpcInteraction({ player: f.p, npc: spot, npcId: spot.getId(), definition, clickType, handled: false }), true);
  ticks(8);
  await send(f, DIARY_PACKET);
  assert.equal(f.p.getInterfaceId(), 741);
  ticks(8);
  return f;
}

async function mineScene(t) {
  const origRandom = Math.random;
  Math.random = () => 0.999999;
  t.after(() => { Math.random = origRandom; });
  const { ItemIdentifiers: I, CacheDefinitions, GameObject, Location, ObjectManager } = core;
  const f = actor(t, { x: 3109, y: 3424 }, core.Skill.MINING);
  f.p.getInventory().add(new core.Item(I.BRONZE_PICKAXE), true);
  const rock = new GameObject(CacheDefinitions.getLocId("copperrock1"), new Location(3110, 3424, 0), 10, 0, null);
  ObjectManager.register(rock, true);
  t.after(() => ObjectManager.deregister(rock, true));
  await send(f, { type: "object_option", id: rock.getId(), x: 3110, y: 3424, action: "Mine" });
  ticks(3);
  await send(f, DIARY_PACKET);
  assert.equal(f.p.getInterfaceId(), 741);
  ticks(8);
  return f;
}

async function closeDuringTurn(f) {
  await queueForTurn(f, CLOSE_PACKET);
  ticks(1);
  assert.equal(f.p.inBusyModal(), false);
  return now();
}

test("switch is declared and defaults off under node --test", () => {
  assert.equal(ValSwitch.config[ValSwitch.SWITCH].type, "boolean");
  ValSwitch.register({ getConfig: () => undefined });
  assert.equal(ValSwitch.isEnabled(), false);
  setSwitch(true);
  assert.equal(ValSwitch.isEnabled(), true);
  setSwitch(false);
  assert.equal(ValSwitch.isEnabled(), false);
});

test("woodcutting restarts on the busy-0 tick when the switch is on", async (t) => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = await woodScene(t);
  const anims = watchAnimations(f);
  const closed = await closeDuringTurn(f);
  assert.ok(anims.some(([tick, id]) => tick === closed && id === 879), "the swing plays on the close tick");
});

test("woodcutting keeps the old next-tick restart when the switch is off", async (t) => {
  setSwitch(false);
  t.after(() => setSwitch(undefined));
  const f = await woodScene(t);
  const anims = watchAnimations(f);
  const closed = await closeDuringTurn(f);
  assert.equal(anims.some(([tick, id]) => tick === closed && id === 879), false);
  ticks(1);
  assert.ok(anims.some(([tick, id]) => tick === closed + 1 && id === 879), "the swing plays on the next task tick");
});

test("fishing restarts on the busy-0 tick when the switch is on", async (t) => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = await fishScene(t);
  const anims = watchAnimations(f);
  const closed = await closeDuringTurn(f);
  assert.ok(anims.some(([tick, id]) => tick === closed && id === 622), "the fishing start animation plays on the close tick");
});

test("fishing keeps the old next-tick restart when the switch is off", async (t) => {
  setSwitch(false);
  t.after(() => setSwitch(undefined));
  const f = await fishScene(t);
  const anims = watchAnimations(f);
  const closed = await closeDuringTurn(f);
  assert.equal(anims.some(([tick, id]) => tick === closed && id === 622), false);
  ticks(1);
  assert.ok(anims.some(([tick, id]) => tick === closed + 1 && id === 622));
});

test("mining restart swing stays two ticks after busy-0 with the switch on", async (t) => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = await mineScene(t);
  const anims = watchAnimations(f);
  const closed = await closeDuringTurn(f);
  ticks(3);
  const swing = anims.find(([, id]) => id === 625);
  assert.ok(swing, "the restart swing plays");
  assert.equal(swing[0], closed + 2);
});

test("opening and closing the journal does not make woodcutting roll faster", async (t) => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = await woodScene(t);
  await send(f, CLOSE_PACKET);
  ticks(6);
  const attempts = [];
  const observer = "ValToggle" + f.p.getIndex();
  PM.createApi(observer).onCustomEvent("woodcutting:attempt", (e) => { if (e.player === f.p) attempts.push(now()); });
  t.after(() => {
    const hooks = PM.customEventHooks.get("woodcutting:attempt") ?? [];
    PM.customEventHooks.set("woodcutting:attempt", hooks.filter((h) => h.pluginName !== observer));
  });
  const fail = Math.random;
  Math.random = () => (new Error().stack.includes("rollLog") ? 0.999999 : fail());
  t.after(() => { Math.random = fail; });
  const start = now();
  for (let i = 0; i < 6; i++) {
    await queueForTurn(f, DIARY_PACKET);
    ticks(1);
    await queueForTurn(f, CLOSE_PACKET);
    ticks(1);
  }
  const span = now() - start;
  for (let i = 1; i < attempts.length; i++) {
    assert.ok(attempts[i] - attempts[i - 1] >= 4, "rolls stay at least 4 ticks apart");
  }
  assert.ok(attempts.length <= Math.floor(span / 4) + 1, "toggles do not add rolls");
});
