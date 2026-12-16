// Run after yarn build: node --test tests/canifis-rooftops.test.cjs
const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { RsmodRouteFinding } = require("../dist/game/model/movement/path/RsmodRouteFinding");
const { readTemplateRegion } = require("../dist/game/collision/TemplateRegionData");

const plugin = require("../plugins/areas/CanifisRooftops.plugin");
const { clipRoofAir, isRoofTile, REGION_ID } = plugin._test;

let settings;
const finder = new RsmodRouteFinding();
const route = ([x, y, z], [dx, dy], moveNear = true) => finder.findRoute({
  level: z, srcX: x, srcY: y, srcSize: 1, destX: dx, destY: dy, moveNear, privateArea: null,
});
const walks = (from, to) => {
  const result = route(from, to);
  return result.success && !result.alternative;
};

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  settings = readTemplateRegion(REGION_ID).settings;
  RegionManager.init();
  RegionManager.loadMapFiles(3500, 3490);
  clipRoofAir(RegionManager);
});

// Level-2 roofs: the food shop (the tree's landing), the clothes shop, the tannery, the roof the
// pole vault starts on, and the last one. Off any of them is air.
const ROOFS = {
  "food shop": [3506, 3492, 2], "clothes shop": [3502, 3504, 2], tannery: [3492, 3504, 2],
  "pole vault roof": [3478, 3486, 2], "last roof": [3510, 3476, 2],
};
const AIR = [[3500, 3490], [3490, 3492], [3484, 3492], [3495, 3482], [3470, 3486], [3480, 3478], [3505, 3470], [3515, 3490], [3500, 3510]];

// A player's report (Dec 2026): the server walked them off a Canifis roof while the client drew them
// running in mid-air. The roof the pole vault starts on had no clipped edge on level 2.
test("no Canifis level-2 roof walks off into the air", () => {
  for (const [name, roof] of Object.entries(ROOFS)) {
    for (const air of AIR) {
      const result = route(roof, air, false);
      assert.ok(!(result.success && !result.alternative), name + " walks to the air at " + air);
    }
  }
  // The pole vault roof's misclick on the next gap stays on the roof.
  const misclick = route(ROOFS["pole vault roof"], [3502, 3476]);
  for (const step of misclick.waypoints) assert.ok(isRoofTile(settings, step.x, step.y), "stays on the roof: " + step.x + "," + step.y);
});

test("every Canifis route, landing and mark tile on level 2 is a roof, and the walks between them still work", () => {
  const legs = [
    [[3506, 3492, 2], [3505, 3497]], // the tree's landing to the first gap
    [[3502, 3504, 2], [3498, 3504]], // to the second gap
    [[3493, 3504, 2], [3487, 3499]], // to the wall gap
    [[3479, 3499, 3], [3478, 3493]], // level 3, to the gap down
    [[3510, 3476, 2], [3510, 3482]], // to the last gap
    [[3506, 3492, 2], [3506, 3495]], // marks of grace
    [[3502, 3504, 2], [3501, 3505]],
    [[3493, 3504, 2], [3490, 3501]],
    [[3478, 3486, 2], [3478, 3483]],
    [[3478, 3483, 2], [3478, 3486]],
  ];
  for (const [from, to] of legs) {
    assert.ok(walks(from, to), from + " walks to " + to);
    if (from[2] === 2) {
      assert.ok(isRoofTile(settings, from[0], from[1]), from + " is a roof");
      assert.ok(isRoofTile(settings, to[0], to[1]), to + " is a roof");
    }
  }
});
