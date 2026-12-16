const { readTemplateRegion } = require("../../src/main/typescript/elvarg/game/collision/TemplateRegionData");

/**
 * Canifis Rooftop course: the open air on level 2 between its roofs is not walkable.
 *
 * The course's level-2 roofs (the food shop, clothes shop, tannery, the roof before the pole vault
 * and the last one) are bridge tiles: level 1 carries the bridge flag, so the floor and blocked
 * edges the cache stores on level 3 apply to level 2. The cache has no level-2 floor anywhere else
 * here, so the rest of level 2 is air, yet nothing clipped it. Most roofs are ringed by their own
 * bridged, blocked edges, but the one the Gap (14846) lands on, where the pole vault starts
 * (3477-3484, 3481-3487), has its edge on unbridged tiles, which stay on level 3. A click off that
 * roof (a mark of grace on another roof, the next gap, the minimap) walked the player off its edge
 * on level 2, and the client drew them running in mid-air (player report, Dec 2026).
 *
 * Clips every level-2 tile around the course that is not a bridged roof tile, as live, where the
 * roofs are islands. Obstacles move the player with forced moves, which ignore clipping.
 */
const REGION_ID = (54 << 8) | 54; // 13878: 3456-3519, 3456-3519
const REGION_BASE = 3456;
const ROOF_LEVEL = 2;
const BRIDGE_FLAG = 2;
/** The course, its roofs and a margin: the tree at 3508,3488 to the pole vault roof's west edge. */
const BOUNDS = Object.freeze({ minX: 3468, maxX: 3518, minY: 3468, maxY: 3512 });

let core = null;
/** The region's tile settings, read once from the cache. */
let regionSettings = null;

/** Whether level 2 at (x, y) is a roof: the tile's level 1 is a bridge, lifting level 3's floor to it. */
function isRoofTile(settings, x, y) {
  const localX = x - REGION_BASE;
  const localY = y - REGION_BASE;
  if (localX < 0 || localX > 63 || localY < 0 || localY > 63) return false;
  return (settings[(1 << 12) | (localX << 6) | localY] & BRIDGE_FLAG) !== 0;
}

/** Clips the air on level 2 around the course: every tile in the bounds that is not a roof. */
function clipRoofAir(regionManager = core.RegionManager) {
  regionSettings ??= readTemplateRegion(REGION_ID)?.settings ?? null;
  if (!regionSettings) return 0;
  let clipped = 0;
  for (let x = BOUNDS.minX; x <= BOUNDS.maxX; x++) {
    for (let y = BOUNDS.minY; y <= BOUNDS.maxY; y++) {
      if (isRoofTile(regionSettings, x, y)) continue;
      regionManager.addClipping(x, y, ROOF_LEVEL, regionManager.BLOCKED_TILE, null);
      clipped++;
    }
  }
  return clipped;
}

/** A region load re-clips the air when it is the course's region (the startup clip covers the first load). */
function clipRoofAirOnLoad({ regionId }) {
  if (regionId === REGION_ID) clipRoofAir();
}

module.exports = {
  name: "CanifisRooftops",
  description: "Canifis Rooftop course: the open air on level 2 between the roofs is clipped, so nobody walks off a roof.",
  _test: { clipRoofAir, isRoofTile, REGION_ID, BOUNDS, ROOF_LEVEL },
  register(pluginApi) {
    core = pluginApi.core;
    // Hooks pass their event first; the clip takes the RegionManager only from tests.
    pluginApi.onServerStartup(() => clipRoofAir());
    pluginApi.onRegionLoaded(clipRoofAirOnLoad);
  },
};
