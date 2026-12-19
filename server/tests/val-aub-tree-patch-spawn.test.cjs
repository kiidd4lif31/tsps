// Run after a build: node --test tests/val-aub-tree-patch-spawn.test.cjs
// Val (MAR-140): Aub (14514), the Auburn Valley / Nemus Retreat tree patch gardener, stood in the middle of her
// tree patch at (1366, 3321) with wanderRadius 3. She now spawns on the open tile just east of the patch at
// (1368, 3321) and stands still (wanderRadius 0), so she can never wander back onto the patch.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const { NpcSpawnDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcSpawnDefinitionLoader");
const FarmingData = require("../plugins/skills/data/farming-data.json");
const SPAWNS = require("../data/definitions/npc-spawns.json");

const AUB = 14514;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
  RegionManager.init();
});
after(() => { PM.emitServerShutdown({}); });

/** The Auburn Valley tree patch's tiles, from the farming data's patch loc and the cache object's size. */
function auburnPatchTiles() {
  const patch = FarmingData.patches.find((p) => p.type === "TREE" && p.x === 1365 && p.y === 3320 && p.z === 0);
  assert.ok(patch, "Auburn Valley tree patch is in farming-data.json");
  RegionManager.loadMapFiles(patch.x, patch.y);
  const loc = (MapObjects.getObjectsAt(new Location(patch.x, patch.y, 0)) || []).find((o) => o.getId() === patch.id);
  assert.ok(loc, "tree patch loc " + patch.id + " stands at " + patch.x + "," + patch.y);
  const def = ObjectDefinition.forId(patch.id);
  const turned = (loc.getFace() & 1) === 1;
  const sizeX = turned ? def.getSizeY() : def.getSizeX();
  const sizeY = turned ? def.getSizeX() : def.getSizeY();
  const tiles = [];
  for (let x = patch.x; x < patch.x + sizeX; x++) for (let y = patch.y; y < patch.y + sizeY; y++) tiles.push([x, y]);
  return tiles;
}

test("Aub (14514) spawns on an open walkable tile beside the Auburn Valley tree patch, never on it", () => {
  const rows = SPAWNS.filter((row) => row.id === AUB);
  assert.equal(rows.length, 1, "exactly one Aub spawn");
  const aub = rows[0];
  assert.equal(aub.level || 0, 0);
  const patch = auburnPatchTiles();
  assert.equal(patch.length, 9, "the tree patch is 3x3");
  const onPatch = ([x, y]) => patch.some(([px, py]) => px === x && py === y);

  // The old tile was inside the patch.
  assert.ok(onPatch([1366, 3321]), "(1366, 3321), Aub's old spawn, is inside the patch");
  assert.ok(!onPatch([aub.x, aub.y]), "Aub " + aub.x + "," + aub.y + " is not on the tree patch");

  const tile = new Location(aub.x, aub.y, 0);
  assert.equal(RegionManager.blocked(tile), false, "Aub's tile is walkable");
  assert.equal(RegionManager.isWater(tile), false, "Aub's tile is not water");

  // Right beside the patch: 1-2 tiles outside its border.
  const gap = Math.min(...patch.map(([px, py]) => Math.max(Math.abs(px - aub.x), Math.abs(py - aub.y))));
  assert.ok(gap >= 1 && gap <= 2, "Aub is 1-2 tiles from the patch border (gap " + gap + ")");

  // Reachable on foot from the Tool Leprechaun by the patch.
  const start = [1369, 3318];
  const seen = new Set([start.join(",")]);
  const queue = [start];
  while (queue.length) {
    const [x, y] = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy, key = nx + "," + ny;
      if (seen.has(key) || Math.abs(nx - 1366) > 14 || Math.abs(ny - 3321) > 14) continue;
      if (RegionManager.canMove(x, y, nx, ny, 0, 1, 1)) { seen.add(key); queue.push([nx, ny]); }
    }
  }
  assert.ok(seen.has(aub.x + "," + aub.y), "players can walk to Aub from the Tool Leprechaun");

  // Her whole wander square stays off the patch.
  const radius = aub.wanderRadius ?? 5; // loader default when unset
  for (let x = aub.x - radius; x <= aub.x + radius; x++)
    for (let y = aub.y - radius; y <= aub.y + radius; y++)
      assert.ok(!onPatch([x, y]), "wander tile " + x + "," + y + " (radius " + radius + ") is off the patch");
  assert.equal(radius, 0, "Aub stands still beside the patch");
  assert.deepEqual([aub.x, aub.y], [1368, 3321]);
});

test("the spawn loader registers Aub at (1368, 3321) with wander radius 0", () => {
  const loader = new NpcSpawnDefinitionLoader();
  assert.equal(loader.load(), true);
  const pending = [...NpcSpawnDefinitionLoader.pendingByRegion.values()].flat().filter((d) => d.getId() === AUB);
  assert.equal(pending.length, 1, "the loader holds one Aub spawn");
  const at = pending[0].getPosition();
  assert.deepEqual([at.getX(), at.getY(), at.getZ()], [1368, 3321, 0]);
  assert.equal(pending[0].getRadius(), 0);
});
