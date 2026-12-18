// Run after `yarn build`: node --test tests/val-tormented-demons-teleport.test.cjs
// Val: the ::teleports "Tormented Demons" destination (and the Spiritual Fairy Tree, which opens
// ::teleports) lands inside the Ancient Guthixian Temple with the switch on, and keeps the
// data/teleports.json tile with the switch off (the default under node --test).
const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const path = require("node:path");
const fs = require("node:fs");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Location } = require("../dist/game/model/Location");
const TeleportInterface = require("../plugins/interface/TeleportInterface.plugin");
const Val = require("../plugins/bosses/ValTormentedDemonsTeleport.plugin");

const { ROW_UIDS, OP, Destinations } = TeleportInterface._test;
const CHASM = [4063, 4557, 0];
const TEMPLE = [4061, 4466, 0];
const teleports = [];
const commands = new Map();
const buttons = new Map();
const valHandlers = [];

class OptionDialogue {
  constructor(_id, handler, ...options) { this.handler = handler; this.options = options; }
  setTitle(title) { this.title = title; return this; }
}

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function setSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === Val.SWITCH ? value : readConfig(key, fallback)));
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  RegionManager.init();
  for (let x = 4032; x <= 4160; x += 64) for (let y = 4352; y <= 4608; y += 64) RegionManager.loadMapFiles(x, y);
  const core = {
    ...PluginManager.getCoreApi(),
    TeleportHandler: { checkReqs: () => true, teleport: (player, location, type) => teleports.push({ location, type }) },
    DialogueChainBuilder: class { add(step) { return this; } },
    OptionDialogue,
  };
  // The Val plugin listens on the server's custom events; route the interface's emits to it.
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
    },
  });
});

function player() {
  const attributes = new Map();
  const sender = {
    sendSubInterface() { return this; }, sendString() { return this; }, sendItemOnInterface() { return this; },
    clearItemOnInterface() { return this; }, sendInterfaceDisplayState() { return this; }, sendInterfaceRemoval() { return this; },
    sendMessage() { return this; },
  };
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
  const p = player();
  teleports.length = 0;
  commands.get("teleports")({ player: p, parts: ["teleports"] });
  buttons.get(ROW_UIDS[0])({ player: p, buttonId: ROW_UIDS[0], slot: Destinations.byKey(key).id, opId: OP.TELEPORT });
  assert.equal(teleports.length, 1, "one teleport");
  const l = teleports[0].location;
  return [l.getX(), l.getY(), l.getZ()];
}

const blocked = ([x, y, z]) => RegionManager.blocked(new Location(x, y, z), null);
const key2 = (x, y) => x + "," + y;

/** Tiles walkable on foot (4 directions) from a start tile, within the temple and chasm squares. */
function reachable(start) {
  const seen = new Set([key2(start[0], start[1])]);
  const queue = [start];
  while (queue.length) {
    const [x, y, z] = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 4032 || nx > 4159 || ny < 4352 || ny > 4607) continue;
      if (seen.has(key2(nx, ny)) || blocked([nx, ny, z])) continue;
      seen.add(key2(nx, ny));
      queue.push([nx, ny, z]);
    }
  }
  return seen;
}

const demons = (() => {
  const data = require("../data/definitions/npc-spawns.json");
  const list = Array.isArray(data) ? data : data.spawns;
  return list.filter((n) => n.name === "Tormented Demon" && [13599, 13600].includes(n.id));
})();

function demonsReachableFrom(seen) {
  return demons.filter((n) => {
    for (let dx = -1; dx <= 3; dx++) for (let dy = -1; dy <= 3; dy++) if (seen.has(key2(n.x + dx, n.y + dy))) return true;
    return false;
  }).length;
}

test("the data still lists the chasm tile, and the temple landing is the temple door's arrival", () => {
  assert.deepEqual(Destinations.byKey("tormented-demons").tile, CHASM);
  assert.deepEqual([...Val._test.TEMPLE_LANDING], TEMPLE);
});

test("switch off (default under node --test): Tormented Demons still lands on the data tile", () => {
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(Val._test.isEnabled(), false);
  assert.deepEqual(teleportTo("tormented-demons"), CHASM);
});

test("switch explicitly off: unchanged", (t) => {
  setSwitch(t, false);
  assert.deepEqual(teleportTo("tormented-demons"), CHASM);
});

test("switch on: lands on a walkable tile inside the temple, on foot from every Tormented Demon", (t) => {
  setSwitch(t, true);
  const landing = teleportTo("tormented-demons");
  assert.deepEqual(landing, TEMPLE);
  assert.equal(blocked(landing), false, "landing is walkable");
  const temple = require("../plugins/bosses/data/tormented-demons.json").temple;
  assert.ok(landing[0] >= temple.minX && landing[0] <= temple.maxX && landing[1] >= temple.minY && landing[1] <= temple.maxY && landing[2] === temple.z,
    "landing is inside the Ancient Guthixian Temple area");

  assert.equal(demons.length, 26, "the temple's 26 Tormented Demon spawns");
  assert.equal(demonsReachableFrom(reachable(landing)), demons.length, "every Tormented Demon can be walked to from the landing");
  const nearest = Math.min(...demons.map((n) => Math.max(Math.abs(n.x - landing[0]), Math.abs(n.y - landing[1]))));
  assert.ok(nearest <= 40, "a Tormented Demon spawn is near the landing (nearest " + nearest + " tiles)");
});

test("the old chasm landing could not walk to any Tormented Demon", () => {
  const fromChasm = reachable(CHASM);
  assert.equal(fromChasm.has(key2(TEMPLE[0], TEMPLE[1])), false);
  assert.equal(demonsReachableFrom(fromChasm), 0);
});

test("switch on: other destinations are unchanged", (t) => {
  setSwitch(t, true);
  assert.deepEqual(teleportTo("vardorvis"), Destinations.byKey("vardorvis").tile);
});

test("the Edgeville Spiritual Fairy Tree opens the same ::teleports list", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../plugins/world/ValEdgevilleLayout.plugin.js"), "utf8");
  assert.match(source, /"teleports:open"/);
});
