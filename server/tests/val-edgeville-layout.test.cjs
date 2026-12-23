// Run after build: node --test tests/val-edgeville-layout.test.cjs
// Val (MAR-107): Edgeville home layout polish — moved Ornate pool of Rejuvenation,
// Spiritual Fairy Tree (65000) replacing Teleport Wizard with Teleports + Last-teleport,
// and Emblem Trader moved 2 tiles south.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Location } = require("../dist/game/model/Location");
const { GameObject } = require("../dist/game/entity/impl/object/GameObject");
const { ObjectManager } = require("../dist/game/entity/impl/object/ObjectManager");
const { World } = require("../dist/game/World");

const Layout = require("../plugins/world/ValEdgevilleLayout.plugin");
const TeleportInterface = require("../plugins/interface/TeleportInterface.plugin");

const ROOT = path.resolve(__dirname, "..");
const DEFINITIONS = path.join(ROOT, "data", "definitions");
const worldJson = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "world.json"), "utf8"));
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);

let core;

function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) =>
    key === Layout._test.SWITCH ? value : readConfig(key, fallback)
  );
}

function footprint(pos) {
  const tiles = [];
  for (let dx = 0; dx < (pos.sizeX ?? 1); dx++) {
    for (let dy = 0; dy < (pos.sizeY ?? 1); dy++) {
      tiles.push([pos.x + dx, pos.y + dy, pos.z]);
    }
  }
  return tiles;
}

function makePlayer(name = "valtest") {
  const p = new Player(null);
  p.setUsername(name);
  p.setLocation(new Location(3089, 3502, 0));
  const messages = [];
  const interfacesOpened = [];
  const stringsSent = new Map();
  const sender = {
    sendMessage: (m) => { messages.push(String(m)); return sender; },
    sendInterface: (id) => { interfacesOpened.push(id); p.setInterfaceId?.(id); return sender; },
    sendSubInterface: (_parent, groupId) => { interfacesOpened.push(groupId); p.setInterfaceId?.(groupId); return sender; },
    sendInterfaceRemoval: () => { p.setInterfaceId?.(-1); return sender; },
    sendString: (text, uid) => { stringsSent.set(uid, text); return sender; },
    sendStringColour: () => sender,
    sendInterfaceDisplayState: () => sender,
    clearItemOnInterface: () => sender,
  };
  p.getPacketSender = () => sender;
  p._messages = messages;
  p._interfacesOpened = interfacesOpened;
  return p;
}

before(async () => {
  await CachePipeline.initialize(ROOT);
  await ObjectDefinition.init();
  await RegionManager.init();
  RegionManager.loadMapFiles(3089, 3502);
  PluginManager.loadFromDirectory(path.join(ROOT, "plugins"));
  ObjectDefinition.invalidateCache?.();
  core = PluginManager.getCoreApi();
});

test("custom-definitions.json defines Spiritual Fairy Tree (loc 65000, base 29229) with Teleports and Last-teleport", () => {
  const defs = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "custom-definitions.json"), "utf8"));
  const row = defs.rows.find((r) => r.kind === "loc" && r.id === 65000);
  assert.ok(row, "loc 65000 row exists in custom-definitions.json");
  assert.equal(row.baseId, 29229);
  assert.equal(row.fields.name, "Spiritual Fairy Tree");
  assert.deepEqual(row.fields.actions.slice(0, 2), ["Teleports", "Last-teleport"]);

  const objDef = ObjectDefinition.forId(65000);
  assert.ok(objDef, "ObjectDefinition.forId(65000) resolves via Catalog.CacheEditor");
  assert.equal(objDef.getName?.() ?? objDef.name, "Spiritual Fairy Tree");
  const interactions = objDef.interactions ?? objDef.getInteractions?.();
  assert.equal(interactions[0], "Teleports");
  assert.equal(interactions[1], "Last-teleport");
  assert.equal(objDef.getSizeX?.() ?? objDef.sizeX, 2);
  assert.equal(objDef.getSizeY?.() ?? objDef.sizeY, 2);
});

test("moved Rejuvenation Pool and Spiritual Fairy Tree do not overlap any Edgeville teleport spawn or each other, and sit on open tiles", () => {
  const poolTiles = footprint(Layout._test.NEW_POOL);
  const treeTiles = footprint(Layout._test.TREE_POS);
  const spawnTiles = [
    [worldJson.spawn.x, worldJson.spawn.y, worldJson.spawn.z],
    ...Layout._test.EDGEVILLE_TELEPORT_SPAWNS.map((s) => [s.x, s.y, s.z]),
  ];

  // Zero overlap with any Edgeville teleport landing tile
  for (const [sx, sy, sz] of spawnTiles) {
    for (const [px, py, pz] of poolTiles) {
      assert.ok(!(sx === px && sy === py && sz === pz), `pool tile (${px},${py}) overlaps spawn (${sx},${sy})`);
    }
    for (const [tx, ty, tz] of treeTiles) {
      assert.ok(!(sx === tx && sy === ty && sz === tz), `tree tile (${tx},${ty}) overlaps spawn (${sx},${sy})`);
    }
  }

  // Zero overlap between pool and tree
  for (const [px, py, pz] of poolTiles) {
    for (const [tx, ty, tz] of treeTiles) {
      assert.ok(!(px === tx && py === ty && pz === tz), `pool and tree overlap at (${px},${py})`);
    }
  }

  // Every tile in both footprints (and Emblem Trader's new tile) is unclipped on the base Edgeville map
  for (const [x, y, z] of [...poolTiles, ...treeTiles, [Layout._test.NEW_EMBLEM_TRADER.x, Layout._test.NEW_EMBLEM_TRADER.y, 0]]) {
    assert.equal(RegionManager.getClipping(x, y, z, null), 0, `tile (${x},${y},${z}) must be unclipped`);
  }

  // Emblem Trader is strictly 2 tiles south of his original spawn (3096, 3505) -> (3096, 3503)
  assert.equal(Layout._test.NEW_EMBLEM_TRADER.x, Layout._test.OLD_EMBLEM_TRADER.x);
  assert.equal(Layout._test.NEW_EMBLEM_TRADER.y, Layout._test.OLD_EMBLEM_TRADER.y - 2);
});

test("Val:edgevilleLayout switch defaults OFF under node --test and vetoes old Wizard & Emblem Trader when ON", (t) => {
  assert.equal(Layout._test.isEnabled(), false, "OFF by default under node --test");
  assert.equal(
    PluginManager.emitCanSpawnNpc(Layout._test.WIZARD_ID, new Location(3086, 3501, 0)),
    null,
    "Wizard not vetoed when switch is OFF"
  );

  mockSwitch(t, true);
  assert.equal(Layout._test.isEnabled(), true);
  assert.equal(
    PluginManager.emitCanSpawnNpc(Layout._test.WIZARD_ID, new Location(3086, 3501, 0)),
    false,
    "Edgeville Teleport Wizard vetoed when ON"
  );
  assert.equal(
    PluginManager.emitCanSpawnNpc(Layout._test.EMBLEM_TRADER_ID, new Location(3096, 3505, 0)),
    false,
    "Old Emblem Trader at (3096, 3505) vetoed when ON"
  );
  assert.equal(
    PluginManager.emitCanSpawnNpc(Layout._test.EMBLEM_TRADER_ID, new Location(3096, 3503, 0)),
    null,
    "New Emblem Trader at (3096, 3503) is allowed"
  );
});

test("applyLayout moves pool, spawns Spiritual Fairy Tree, and spawns Emblem Trader 2 tiles south", (t) => {
  mockSwitch(t, true);
  const applied = Layout._test.applyLayout(core);
  assert.equal(applied, true);
  assert.ok(ObjectManager.exists(Layout._test.POOL_ID, new Location(3087, 3504, 0)), "Ornate pool registered at (3087, 3504, 0)");
  assert.ok(ObjectManager.exists(Layout._test.TREE_ID, new Location(3086, 3500, 0)), "Spiritual Fairy Tree registered at (3086, 3500, 0)");

  let foundEmblemTrader = false;
  for (const npc of World.getNpcs()) {
    if (!npc) continue;
    if (npc.getId() === Layout._test.EMBLEM_TRADER_ID) {
      const pos = npc.getSpawnPosition();
      if (pos.getX() === 3096 && pos.getY() === 3503 && pos.getZ() === 0) foundEmblemTrader = true;
    }
  }
  assert.equal(foundEmblemTrader, true, "Emblem Trader spawned at (3096, 3503, 0)");
});

test("Spiritual Fairy Tree left-click opens ::teleports and right-click teleports to last used teleport via real PluginManager dispatch", (t) => {
  mockSwitch(t, true);
  const teleports = [];
  const origTeleport = core.TeleportHandler.teleport;
  core.TeleportHandler.teleport = (player, dest, type) => {
    teleports.push({ player, x: dest.getX(), y: dest.getY(), z: dest.getZ(), type });
  };
  t.after(() => { core.TeleportHandler.teleport = origTeleport; });

  const player = makePlayer("val_tree_tester");
  const treeLoc = new Location(3086, 3500, 0);
  const treeObj = new GameObject(Layout._test.TREE_ID, treeLoc, 10, 0, null);
  const treeDef = ObjectDefinition.forId(Layout._test.TREE_ID);

  // 1. Left-click ("Teleports") via real PluginManager.emitObjectInteraction
  const leftHandled = PluginManager.emitObjectInteraction({
    player,
    object: treeObj,
    definition: treeDef,
    location: treeLoc,
    objectId: Layout._test.TREE_ID,
    clickType: 1,
    option: "Teleports",
    handled: false,
  });
  assert.equal(leftHandled, true, "Left-click Teleports handled");
  assert.ok(
    player._interfacesOpened.includes(TeleportInterface._test.GROUP_ID),
    "TeleportInterface opened on left-click"
  );

  // 2. Right-click ("Last-teleport") with no recent teleport yet -> helpful message
  const rightEmptyHandled = PluginManager.emitObjectInteraction({
    player,
    object: treeObj,
    definition: treeDef,
    location: treeLoc,
    objectId: Layout._test.TREE_ID,
    clickType: 2,
    option: "Last-teleport",
    handled: false,
  });
  assert.equal(rightEmptyHandled, true, "Right-click Last-teleport handled even when empty");
  assert.ok(
    player._messages.some((m) => m.includes("haven't teleported")),
    "Sends helpful message when no recent teleport exists"
  );
  assert.equal(teleports.length, 0);

  // 3. Use TeleportInterface once (Varrock), then right-click ("Last-teleport") on the tree
  const varrock = TeleportInterface._test.Destinations.byKey("glory-edgeville");
  assert.ok(varrock, "Found a non-wilderness teleport destination");
  TeleportInterface._test.teleport(player, varrock);
  assert.equal(teleports.length, 1, "Initial teleport executed");
  const firstDest = teleports[0];

  const rightHandled = PluginManager.emitObjectInteraction({
    player,
    object: treeObj,
    definition: treeDef,
    location: treeLoc,
    objectId: Layout._test.TREE_ID,
    clickType: 2,
    option: "Last-teleport",
    handled: false,
  });
  assert.equal(rightHandled, true, "Right-click Last-teleport handled");
  assert.equal(teleports.length, 2, "Second teleport executed by Last-teleport");
  assert.deepEqual(
    [teleports[1].x, teleports[1].y, teleports[1].z],
    [firstDest.x, firstDest.y, firstDest.z],
    "Last-teleport sent player to the exact last destination"
  );
});

// ---------------------------------------------------------------------------
// MAR-108 / MAR-166: shop-row NPCs leave the north row y=3506. PvM / combat shopkeepers stand on x=3084
// east of the Casino facing East; skilling / untradeables shopkeepers stand on y=3487 south of the bank facing South.
// ---------------------------------------------------------------------------
const { NPC } = require("../dist/game/entity/impl/npc/NPC");
const { Direction } = require("../dist/game/model/Direction");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");

const SHOP_ROW_IDS = [403, 50003, 3247, 50002, 2883, 775, 3218, 50004, 50005, 50006];
const PVM_IDS = [403, 50003, 3247, 2883, 50004, 50005, 50006];
const SKILL_IDS = [50002, 775, 3218];

function liveNpcs() {
  const out = [];
  for (const npc of World.getNpcs()) if (npc) out.push(npc);
  return out;
}

function npcsOf(id, x, y) {
  return liveNpcs().filter((npc) => {
    const pos = npc.getSpawnPosition();
    return npc.getId() === id && pos.getX() === x && pos.getY() === y && pos.getZ() === 0;
  });
}

function removeShopRowNpcs() {
  for (const npc of liveNpcs()) {
    const pos = npc.getSpawnPosition();
    if (!SHOP_ROW_IDS.includes(npc.getId()) || pos.getZ() !== 0) continue;
    const onNorth = (pos.getY() === 3506 || pos.getY() === 3504) && pos.getX() >= 3089 && pos.getX() <= 3103;
    const onPvm = pos.getX() === 3084 && pos.getY() >= 3490 && pos.getY() <= 3496;
    const onSkill = pos.getY() === 3487 && pos.getX() >= 3091 && pos.getX() <= 3093;
    if (onNorth || onPvm || onSkill) World.getNpcs().remove(npc);
  }
}

test("MAR-108/MAR-166: shop row table keeps all 10 NPCs; PvM row on x=3084 facing East, skilling row on y=3487 facing South", () => {
  const row = Layout._test.SHOP_ROW;
  assert.equal(row.length, 10);
  assert.deepEqual(row.map((e) => e.id).slice().sort((a, b) => a - b), SHOP_ROW_IDS.slice().sort((a, b) => a - b));
  assert.deepEqual(row.map((e) => e.oldX).slice().sort((a, b) => a - b), [3093, 3094, 3095, 3096, 3097, 3098, 3099, 3100, 3101, 3102]);
  const at = (id) => { const e = row.find((r) => r.id === id); return [e.newX, e.y]; };
  // PvM / combat, north to south along x=3084, facing East.
  assert.deepEqual(PVM_IDS.map(at), [3496, 3495, 3494, 3493, 3492, 3491, 3490].map((y) => [3084, y]));
  // Skilling / untradeables, west to east along y=3487, facing South.
  assert.deepEqual(SKILL_IDS.map(at), [[3091, 3487], [3092, 3487], [3093, 3487]]);
  for (const e of row) {
    assert.equal(e.z, 0);
    assert.equal(e.face, PVM_IDS.includes(e.id) ? "EAST" : "SOUTH", e.name + " facing");
    assert.equal(e.group, PVM_IDS.includes(e.id) ? "pvm" : "skill", e.name + " group");
  }

  // npc-spawns-custom.json is untouched: it still lists the original row (other tests assert it).
  const spawns = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, "npc-spawns-custom.json"), "utf8"));
  for (const e of row) {
    const spawn = spawns.find((s) => s.id === e.id);
    assert.ok(spawn, `${e.name} (${e.id}) spawn exists`);
    assert.deepEqual([spawn.x, spawn.y, spawn.level], [e.oldX, 3506, 0]);
  }
});

test("MAR-108: old (3093..3102, 3506) shop-row spawns are only vetoed when Val:edgevilleLayout is ON", (t) => {
  const row = Layout._test.SHOP_ROW;
  assert.equal(Layout._test.isEnabled(), false);
  for (const e of row) {
    assert.equal(PluginManager.emitCanSpawnNpc(e.id, new Location(e.oldX, 3506, 0)), null, `${e.name} old spawn not vetoed when OFF`);
  }

  mockSwitch(t, true);
  for (const e of row) {
    assert.equal(PluginManager.emitCanSpawnNpc(e.id, new Location(e.oldX, 3506, 0)), false, `${e.name} old spawn at (${e.oldX}, 3506) vetoed when ON`);
    assert.equal(PluginManager.emitCanSpawnNpc(e.id, new Location(e.newX, e.y, 0)), null, `${e.name} new spawn at (${e.newX}, ${e.y}) allowed`);
  }
  // Same NPC ids elsewhere (other planes / other tiles) are untouched.
  assert.equal(PluginManager.emitCanSpawnNpc(403, new Location(3093, 3506, 1)), null, "other plane not vetoed");
  assert.equal(PluginManager.emitCanSpawnNpc(308, new Location(3096, 3503, 0)), null, "moved Emblem Trader still allowed");
});

test("MAR-108/MAR-166: applyLayout removes already-present old shop-row NPCs and respawns all 10: PvM shopkeepers at (3084, 3490..3496, 0) facing East, Untradeables, Fishmonger and Farmer Bea at (3091..3093, 3487, 0) facing South", (t) => {
  mockSwitch(t, true);
  t.after(removeShopRowNpcs);
  removeShopRowNpcs();

  // Simulate the old row already being live in the world.
  for (const e of Layout._test.SHOP_ROW) {
    World.getNpcs().add(NPC.create(e.id, new Location(e.oldX, 3506, 0)));
  }
  // ...and the previous MAR-108 north row.
  for (const e of Layout._test.SHOP_ROW) {
    World.getNpcs().add(NPC.create(e.id, new Location(Layout._test.PREVIOUS_ROW[e.id], 3506, 0)));
  }

  assert.equal(Layout._test.applyLayout(core), true);

  for (const e of Layout._test.SHOP_ROW) {
    assert.equal(npcsOf(e.id, e.oldX, 3506).length, 0, `${e.name} removed from old (${e.oldX}, 3506)`);
    const moved = npcsOf(e.id, e.newX, e.y);
    assert.equal(moved.length, 1, `${e.name} spawned exactly once at (${e.newX}, ${e.y}, 0)`);
    assert.equal(moved[0].getMovementCoordinator().getRadius(), 0, `${e.name} wanderRadius 0`);
    const face = e.face === "EAST" ? Direction.EAST : Direction.SOUTH;
    assert.equal(moved[0].getFace()?.getDirection?.() ?? moved[0].getFace(), face, `${e.name} faces ${e.face}`);
  }

  // Running the layout again does not duplicate anyone.
  assert.equal(Layout._test.applyLayout(core), true);
  for (const e of Layout._test.SHOP_ROW) {
    assert.equal(npcsOf(e.id, e.newX, e.y).length, 1, `${e.name} still exactly once after a second applyLayout`);
  }

  // Every tile of the PvM row holds exactly one shop NPC (shoulder to shoulder, no shared tiles).
  for (let y = 3490; y <= 3496; y++) {
    const here = liveNpcs().filter((npc) => {
      const pos = npc.getSpawnPosition();
      return pos.getX() === 3084 && pos.getY() === y && pos.getZ() === 0;
    });
    assert.equal(here.length, 1, `exactly one NPC on (3084, ${y})`);
    assert.ok(PVM_IDS.includes(here[0].getId()), `PvM shopkeeper on (3084, ${y})`);
  }
  // The skilling row south of the bank holds exactly Untradeables, Fishmonger and Farmer Bea.
  for (const x of [3091, 3092, 3093]) {
    const here = liveNpcs().filter((npc) => {
      const pos = npc.getSpawnPosition();
      return pos.getX() === x && pos.getY() === 3487 && pos.getZ() === 0;
    });
    assert.equal(here.length, 1, "exactly one NPC on (" + x + ", 3487)");
    assert.ok(SKILL_IDS.includes(here[0].getId()), `skilling shopkeeper on (${x}, 3487)`);
  }
  // Nothing is left on the old rows.
  for (const y of [3504, 3506]) {
    for (let x = 3090; x <= 3103; x++) {
      const here = liveNpcs().filter((npc) => {
        const pos = npc.getSpawnPosition();
        return SHOP_ROW_IDS.includes(npc.getId()) && pos.getX() === x && pos.getY() === y && pos.getZ() === 0;
      });
      assert.equal(here.length, 0, `no shop-row NPC left on (${x}, ${y})`);
    }
  }
});

test("MAR-166: PvM row (3084, 3490..3496) and skilling row (3091..3093, 3487) stand on walkable tiles with open player tiles in front, clear of the Casino, pool, tree, Emblem Trader and teleport spawns", () => {
  const poolTiles = footprint(Layout._test.NEW_POOL);
  const treeTiles = footprint(Layout._test.TREE_POS);
  const emblem = [Layout._test.NEW_EMBLEM_TRADER.x, Layout._test.NEW_EMBLEM_TRADER.y];
  const spawnTiles = [
    [worldJson.spawn.x, worldJson.spawn.y],
    ...Layout._test.EDGEVILLE_TELEPORT_SPAWNS.map((s) => [s.x, s.y]),
  ];
  for (const e of Layout._test.SHOP_ROW) {
    const x = e.newX;
    const y = e.y;
    assert.equal(RegionManager.blocked(new Location(x, y, 0), null), false, `${e.name}'s tile (${x}, ${y}) is walkable`);
    // Players stand in front: east of the PvM row, south of the skilling row.
    const [px, py] = e.group === "pvm" ? [x + 1, y] : [x, y - 1];
    assert.equal(RegionManager.blocked(new Location(px, py, 0), null), false, `player tile (${px}, ${py}) by ${e.name} is walkable`);
    assert.equal(RegionManager.canMove(px, py, x, y, 0, 1, 1, null), true, `players can step from (${px}, ${py}) to ${e.name}`);
    // Not inside the Casino house (x=3077..3081, y=3489..3496) or on its door (3079, 3497).
    assert.ok(!(x >= 3077 && x <= 3081 && y >= 3489 && y <= 3496), `${e.name} inside the Casino`);
    assert.ok(!(x === 3079 && y === 3497), `${e.name} on the Casino door`);
    for (const [qx, qy] of poolTiles) assert.ok(!(qx === x && qy === y), `${e.name} overlaps the pool`);
    for (const [tx, ty] of treeTiles) assert.ok(!(tx === x && ty === y), `${e.name} overlaps the tree`);
    assert.ok(!(emblem[0] === x && emblem[1] === y), `${e.name} overlaps the Emblem Trader`);
    for (const [sx, sy] of spawnTiles) assert.ok(!(sx === x && sy === y), `${e.name} overlaps teleport spawn (${sx}, ${sy})`);
  }
  // Emblem Trader at (3096, 3503) is 3 tiles south of the row, on an open tile.
  assert.equal(RegionManager.blocked(new Location(3096, 3503, 0), null), false);
});
