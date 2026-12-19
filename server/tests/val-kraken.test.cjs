// Run after yarn build: node --test tests/val-kraken.test.cjs
// Val: Kraken unlocked off a Slayer task (public cove and private room), the fishing explosive
// already sold by Slayer Equipment and waking all four tentacles and the Kraken, and the
// ::teleports Kraken destination landing inside the Kraken boss lair.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
process.env.DISABLE_PLAYER_BOTS = "1";

require("../dist/Server").Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const Val = require("../plugins/bosses/ValKrakenUnlocked.plugin");
const TeleportInterface = require("../plugins/interface/TeleportInterface.plugin");

const LAIR = [2280, 10031, 0];
const ENTRANCE = [2276, 3610, 0];

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
let switchValue;
let mocked = false;
function setSwitch(t, value) {
  switchValue = value;
  if (mocked) return;
  mocked = true;
  // One override for the whole file: re-mocking a static method per test can leave an earlier value behind.
  PluginManager.getPluginConfig = (key, fallback) => (key === Val.SWITCH ? switchValue : readConfig(key, fallback));
}

// ---- switch ----

test("switch Val:krakenUnlocked is off under node --test and on live outside it; explicit config wins", () => {
  assert.equal(Val.SWITCH, "Val:krakenUnlocked");
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(Val._test.isEnabled(), false);
  const world = require("../data/definitions/world.json");
  assert.equal(JSON.stringify(world).includes("krakenUnlocked"), false, "unset in world.json");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const out = spawnSync(process.execPath, ["-e",
    "console.log(require(" + JSON.stringify(path.resolve(__dirname, "../plugins/bosses/ValKrakenUnlocked.plugin.js")) + ")._test.isEnabled())"],
    { env, encoding: "utf8" });
  assert.equal(out.stdout.trim(), "true", out.stderr);
});

test("switch explicitly on and off", (t) => {
  setSwitch(t, true);
  assert.equal(Val._test.isEnabled(), true);
  setSwitch(t, false);
  assert.equal(Val._test.isEnabled(), false);
});

// ---- native fixture (same shape as tests/kraken.test.cjs) ----

let native;
async function nativeBootstrap() {
  if (native) return native;
  const { CachePipeline } = require("../dist/game/cache/CachePipeline");
  const { RegionManager } = require("../dist/game/collision/RegionManager");
  const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
  const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  RegionManager.init();
  ObjectDefinition.init();
  new NpcDefinitionLoader().load();
  RegionManager.loadMapFiles(2280, 10017);
  const core = PluginManager.getCoreApi();
  const api = PluginManager.createApi("ValKrakenTest");
  require("../plugins/items/ItemDefinitionLoader.plugin").register(api);
  require("../plugins/interface/BankPin.plugin").register(api);
  const SlayerData = require("../plugins/skills/slayer/Data.Slayer");
  const SlayerState = require("../plugins/skills/slayer/State.Slayer");
  const SlayerTasks = require("../plugins/skills/slayer/Tasks.Slayer");
  SlayerData.init(api);
  SlayerState.init(api);
  SlayerTasks.init(api);
  SlayerTasks.attach(api);
  require("../plugins/skills/slayer/Combat.Slayer").init?.(api);
  require("../plugins/skills/slayer/Combat.Slayer").attach?.(api);
  delete require.cache[require.resolve("../plugins/bosses/kraken/Fight.Kraken")];
  require("../plugins/bosses/Kraken.plugin").register(api);
  Val.register(api);
  native = { core, api };
  return native;
}

let nextActor = 0;
function nativeActor(t, core) {
  const { Player } = require("../dist/game/entity/impl/player/Player");
  const { PlayerSession } = require("../dist/net/PlayerSession");
  const { ClientConnection } = require("../dist/net/NetworkBuilder");
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true,
    send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const player = new Player(new PlayerSession(channel));
  const connection = new ClientConnection(channel);
  const rooms = [];
  const errors = [];
  t.mock.method(console, "error", (...args) => errors.push(args));
  t.after(() => {
    try {
      try { player.closeInterruptibleInterfaces(); }
      finally {
        try {
          const area = player.getPrivateArea();
          if (area?.isKrakenInstance && area.hasMember(player)) area.leave(player, false);
        } finally {
          core.TaskManager.cancelTasks(player);
          core.TaskManager.cancelTasks(player.getIndex());
        }
      }
    } finally {
      if (player.isRegistered()) core.World.getPlayers().remove(player);
      for (const room of rooms) assert.equal(room.isDestroyed(), true);
      assert.deepEqual(errors, [], "no caught native or cleanup errors");
    }
  });
  player.setUsername("valkraken" + (++nextActor));
  player.setLongUsername(core.Misc.stringToLongBigInt(player.getUsername()));
  player.setAttribute("bot-skip-persistence", true);
  connection.player = player;
  assert.equal(core.World.getPlayers().add(player), true);
  player.moveTo(new core.Location(2280, 10016, 0));
  require("../dist/game/model/areas/AreaManager").AreaManager.process(player);
  player.setNeedsPlacement(false);
  const object = core.World.findCacheObject(player, core.ObjectIdentifiers.CREVICE_4, new core.Location(2280, 10017, 0));
  assert.ok(object, "entrance crevice");
  return { player, connection, object, rooms };
}

function clickObject(actor, clickType) {
  return PluginManager.emitObjectInteraction({ player: actor.player, object: actor.object, objectId: actor.object.getId(),
    location: actor.object.getLocation(), clickType, handled: false });
}

async function chooseYes(actor) {
  const { MultiChatboxPrompt } = require("../dist/game/model/menu/MultiChatboxPrompt");
  await actor.connection.dispatch([{ type: "dialogue_continue", widgetId: MultiChatboxPrompt.OPTIONS_WIDGET_ID, childIndex: 1 }]);
  actor.connection.processTurnPackets();
}

/** Puts the actor in the public boss lair or a rented private room and returns the encounter whirlpools. */
async function encounter(t, roomType) {
  const { core, api } = await nativeBootstrap();
  const actor = nativeActor(t, core);
  const { WHIRLPOOL_2, WHIRLPOOL_3 } = core.NpcIdentifiers;
  let room = null;
  if (roomType === "private") {
    actor.player.getInventory().adds(core.ItemIdentifiers.COINS, 25000);
    assert.equal(clickObject(actor, 2), true);
    await chooseYes(actor);
    room = actor.player.getPrivateArea();
    actor.rooms.push(room);
    assert.ok(room?.isKrakenInstance, "private room rented");
  } else {
    assert.equal(clickObject(actor, 1), true, "Enter the crevice");
    assert.deepEqual([actor.player.getLocation().getX(), actor.player.getLocation().getY()], [2280, 10022], "crevice lands in the boss lair");
    const spawns = require("../data/definitions/npc-spawns.json");
    const spawned = [];
    for (const { id, x, y, level } of spawns.filter(s => [WHIRLPOOL_2, WHIRLPOOL_3].includes(s.id))) {
      const existing = [...core.World.getNpcs()].some(n => n.getPrivateArea() === null && n.getRealId() === id
        && n.getLocation().getX() === x && n.getLocation().getY() === y && n.isRegistered());
      if (!existing) spawned.push(api.spawnNpc({ id, x, y, z: level, wanderRadius: 0 }));
    }
    t.after(() => {
      require("../plugins/bosses/kraken/Respawn.Kraken").releaseArea(null);
      for (const npc of spawned) if (npc) api.removeNpc(npc);
    });
  }
  const all = [...core.World.getNpcs()].filter(n => n.getPrivateArea() === room && n.isRegistered());
  const boss = all.find(n => n.getId() === WHIRLPOOL_2);
  const tentacles = all.filter(n => n.getId() === WHIRLPOOL_3);
  assert.ok(boss, "boss whirlpool");
  assert.equal(tentacles.length, 4);
  return { core, actor, player: actor.player, room, boss, tentacles, area: room ?? actor.player.getArea() };
}

// ---- unlock ----

for (const roomType of ["public", "private"]) {
  test(roomType + " cove: off-task attacks refused with the switch off, allowed with it on; 87 Slayer still applies", async t => {
    const { core, player, boss, tentacles, area } = await encounter(t, roomType);
    const State = require("../plugins/skills/slayer/State.Slayer");
    State.setVarp(player, "slayer_count", 0);
    player.getSkillManager().setCurrentLevel(core.Skill.SLAYER, 99);
    boss.setNpcTransformationId(core.NpcIdentifiers.KRAKEN);
    for (const tentacle of tentacles) tentacle.setNpcTransformationId(core.NpcIdentifiers.ENORMOUS_TENTACLE);
    const targets = [boss, ...tentacles];

    setSwitch(t, undefined);
    assert.equal(Val._test.isEnabled(), false);
    for (const target of targets) {
      assert.equal(area.canAttack(player, target), false, "off-task refused by default under node --test");
      assert.equal(area.refusesOffTask(player, target), true);
    }

    setSwitch(t, true);
    for (const target of targets) {
      assert.equal(area.canAttack(player, target), null, "off-task allowed with the switch on");
      assert.equal(area.refusesOffTask(player, target), false);
    }
    player.getSkillManager().setCurrentLevel(core.Skill.SLAYER, 86);
    const refusal = { attacker: player, target: boss, allow: true };
    require("../plugins/skills/slayer/Combat.Slayer").canAttack(refusal);
    assert.equal(refusal.allow, false, "below 87 Slayer the Kraken still cannot be attacked");
  });
}

// ---- fishing explosive ----

test("Slayer Equipment shop 1324 (Nieve/Vannaka Trade) stocks Fishing explosive 6664", async () => {
  await nativeBootstrap();
  const shop = require("../data/definitions/shops.json").find(s => s.id === 1324);
  assert.ok(shop);
  assert.ok(shop.originalStock.some(item => item.id === 6664 && item.amount > 0));
  for (const id of [6797, 403]) assert.ok(shop.npcInteractions.some(b => b.npcIds.includes(id)), "npc " + id + " opens shop 1324");
});

for (const roomType of ["public", "private"]) {
  for (const explosiveId of [6660, 6664]) {
    test(roomType + " lair: fishing explosive " + explosiveId + " on the boss whirlpool spends one and wakes all four tentacles, then the Kraken", async t => {
      const { core, player, boss, tentacles } = await encounter(t, roomType);
      setSwitch(t, true);
      player.moveTo(new core.Location(2280, 10031, 0));
      player.setNeedsPlacement(false);
      player.getInventory().adds(explosiveId, 2);
      const slot = player.getInventory().getSlotForItemId(explosiveId);
      PluginManager.emitItemOnNpc({ player, target: boss, item: player.getInventory().get(slot), slot,
        itemId: explosiveId, npcId: boss.getId(), handled: false });
      assert.equal(player.getInventory().getAmount(explosiveId), 1, "one explosive spent");
      const { KRAKEN, ENORMOUS_TENTACLE } = core.NpcIdentifiers;
      for (let tick = 0; tick < 30 && boss.getId() !== KRAKEN; tick++) core.World.process();
      assert.equal(boss.getId(), KRAKEN, "the Kraken surfaced without disturbing any tentacle");
      assert.deepEqual(tentacles.map(n => n.getId()), Array(4).fill(ENORMOUS_TENTACLE), "all four tentacles surfaced");
    });
  }
}

// ---- teleport ----

const teleports = [];
const commands = new Map();
const buttons = new Map();
const valHandlers = [];
let teleportReady = false;
async function teleportFixture() {
  if (teleportReady) return;
  await nativeBootstrap();
  const core = {
    ...PluginManager.getCoreApi(),
    TeleportHandler: { checkReqs: () => true, teleport: (player, location, type) => teleports.push({ location, type }) },
  };
  Val.register({ onCustomEvent: (name, handler) => valHandlers.push([name, handler]) });
  TeleportInterface.register({
    core,
    registerCustomInterface() {},
    persistAttribute() {},
    registerCommand: (name, handler) => commands.set(name, handler),
    onCustomEvent() {},
    onInterfaceActionButton: (ids, handler) => ids.forEach((id) => buttons.set(id, handler)),
    emitCustomEvent: (name, request) => {
      for (const [event, handler] of valHandlers) if (event === name) handler(request);
      PluginManager.emitCustomEvent(name, request);
    },
  });
  teleportReady = true;
}

function fakePlayer() {
  const attributes = new Map();
  const sender = new Proxy({}, { get: () => () => sender });
  let interfaceId = -1;
  return {
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    getInterfaceId: () => interfaceId,
    setInterfaceId: (id) => { interfaceId = id; },
    getPacketSender: () => sender,
    getDialogueManager: () => ({ startDialogues() {} }),
  };
}

function teleportTo(key) {
  const { ROW_UIDS, OP, Destinations } = TeleportInterface._test;
  const p = fakePlayer();
  teleports.length = 0;
  commands.get("teleports")({ player: p, parts: ["teleports"] });
  buttons.get(ROW_UIDS[0])({ player: p, buttonId: ROW_UIDS[0], slot: Destinations.byKey(key).id, opId: OP.TELEPORT });
  assert.equal(teleports.length, 1, "one teleport");
  const l = teleports[0].location;
  return [l.getX(), l.getY(), l.getZ()];
}

test("::teleports Kraken: data tile unchanged; switch off lands at the cove entrance, switch on lands on the walkable lair shore", async (t) => {
  await teleportFixture();
  const { RegionManager } = require("../dist/game/collision/RegionManager");
  const { Destinations } = TeleportInterface._test;
  const kraken = Destinations.byKey("kraken");
  assert.deepEqual(kraken.tile, ENTRANCE);
  assert.equal([].concat(kraken.tab).includes("bosses"), true);
  setSwitch(t, undefined);
  assert.deepEqual(teleportTo("kraken"), ENTRANCE);
  setSwitch(t, false);
  assert.deepEqual(teleportTo("kraken"), ENTRANCE);
  setSwitch(t, true);
  const landing = teleportTo("kraken");
  assert.deepEqual(landing, LAIR);
  assert.deepEqual([...Val._test.LAIR_LANDING], LAIR);
  assert.equal(RegionManager.blocked(new (PluginManager.getCoreApi().Location)(...landing), null), false, "landing walkable");
  // Three tiles south of the boss whirlpool (2278..2282, 10034..10038), on the lair shore inside the crevice.
  assert.ok(landing[1] > 10021 && landing[1] < 10034);
  assert.deepEqual(teleportTo("tormented-demons"), Destinations.byKey("tormented-demons").tile, "other destinations unchanged");
});
