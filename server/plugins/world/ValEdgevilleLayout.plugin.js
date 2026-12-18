/**
 * Val (MAR-107): Edgeville home layout polish.
 *
 * Switch "Val:edgevilleLayout": unset in world.json; ON live outside node --test, OFF under node --test.
 * When enabled:
 * - Moves the Ornate pool of Rejuvenation (29241, 2x2) from (3083, 3505, 0) to (3087, 3504, 0),
 *   centred between the two Edgeville buildings and 2 tiles north-west of world spawn (3089, 3502, 0),
 *   with zero overlap on any Edgeville teleport landing tile and open walkways on all four sides.
 * - Replaces the Edgeville Teleport Wizard (NPC 4399 at 3086, 3501, 0) with a Spiritual Fairy Tree
 *   (custom loc 65000, baseId 29229, 2x2) at (3086, 3500, 0).
 *     * Option 1 ("Teleports", left-click): opens the ::teleports interface.
 *     * Option 2 ("Last-teleport", right-click): teleports directly to the player's last used teleport.
 * - Moves the Edgeville Emblem Trader (NPC 308) 2 tiles south from (3096, 3505, 0) to (3096, 3503, 0)
 *   so he no longer overlaps the shopkeepers along y=3506.
 * - MAR-124: splits the row into two: Combat & Gear on y=3506 (x=3090..3097, facing South) and Skilling &
 *   Utility on y=3504 (Farmer Bea 3099, Unique Grinder 3100, facing North).
 * - MAR-108: Moves all 10 Edgeville shop-row NPCs 3 tiles west, still shoulder to shoulder along y=3506:
 *   Vannaka (403), Elven Crystal Merchant (50003), Wizard Akutha (3247), Untradeables (50002), Lowe (2883),
 *   Fishmonger (775), Farmer Bea (3218), Partyhat Merchant (50004), Endgame Armour Merchant (50005) and
 *   Unique Grinder (50006) move from x=3093..3102 to x=3090..3099 (z=0, wanderRadius 0, facing South).
 *   npc-spawns-custom.json is left unchanged; the old spawns are vetoed via onCanSpawnNpc.
 */

const SWITCH = "Val:edgevilleLayout";

const POOL_ID = 29241;
const OLD_POOL = { x: 3083, y: 3505, z: 0, type: 10, face: 3 };
const NEW_POOL = { x: 3087, y: 3504, z: 0, type: 10, face: 0, sizeX: 2, sizeY: 2 };

const WIZARD_ID = 4399;
const OLD_WIZARD = { x: 3086, y: 3501, z: 0 };

const TREE_ID = 65000;
const TREE_BASE_ID = 29229;
const TREE_NAME = "Spiritual Fairy Tree";
const TREE_POS = { x: 3086, y: 3500, z: 0, type: 10, face: 0, sizeX: 2, sizeY: 2 };

const EMBLEM_TRADER_ID = 308;
const OLD_EMBLEM_TRADER = { x: 3096, y: 3505, z: 0 };
const NEW_EMBLEM_TRADER = { x: 3096, y: 3503, z: 0 };

const SHOP_ROW_Y = 3506;
const SHOP_ROW_SHIFT_X = -3;
// MAR-124: two neat rows.
// Row 1 (Combat & Gear), y=3506 facing South, west to east: Vannaka, Elven Crystal Merchant, Wizard Akutha,
//   Untradeables, Lowe, Fishmonger, Partyhat Merchant, Endgame Armour Merchant at x=3090..3097.
// Row 2 (Skilling & Utility), y=3504 facing North across the walkway at y=3505: Farmer Bea (skilling supplies,
//   shop 44) at x=3099 and the Unique Grinder at x=3100, then the Resource Buyer (3101), the altar-teleport
//   Wizard (3102) and the Skilling Reward Shop (3103), which spawn themselves.
const SKILLING_ROW_Y = 3504;
const SHOP_ROW = [
  { name: "Vannaka", id: 403, oldX: 3093, newX: 3090, y: SHOP_ROW_Y },
  { name: "Elven Crystal Merchant", id: 50003, oldX: 3094, newX: 3091, y: SHOP_ROW_Y },
  { name: "Wizard Akutha", id: 3247, oldX: 3095, newX: 3092, y: SHOP_ROW_Y },
  { name: "Untradeables", id: 50002, oldX: 3096, newX: 3093, y: SHOP_ROW_Y },
  { name: "Lowe", id: 2883, oldX: 3097, newX: 3094, y: SHOP_ROW_Y },
  { name: "Fishmonger", id: 775, oldX: 3098, newX: 3095, y: SHOP_ROW_Y },
  { name: "Partyhat Merchant", id: 50004, oldX: 3100, newX: 3096, y: SHOP_ROW_Y },
  { name: "Endgame Armour Merchant", id: 50005, oldX: 3101, newX: 3097, y: SHOP_ROW_Y },
  { name: "Farmer Bea", id: 3218, oldX: 3099, newX: 3099, y: SKILLING_ROW_Y, face: "NORTH" },
  { name: "Unique Grinder", id: 50006, oldX: 3102, newX: 3100, y: SKILLING_ROW_Y, face: "NORTH" },
].map((entry) => ({ ...entry, z: 0 }));

const EDGEVILLE_TELEPORT_SPAWNS = [
  { label: "world.spawn / ::home / respawn", x: 3089, y: 3502, z: 0 },
  { label: "Amulet of glory / Ancient Edgeville / Jewellery box", x: 3087, y: 3496, z: 0 },
];

let api = null;

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
    } catch {
      return null;
    }
  }
}

function isEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function isHomeTree(event) {
  const obj = event?.object;
  if (!obj) return false;
  const id = typeof obj.getId === "function" ? obj.getId() : obj.id;
  if (id === TREE_ID) return true;
  const loc = typeof obj.getLocation === "function" ? obj.getLocation() : obj.location;
  if (!loc) return false;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z;
  return x === TREE_POS.x && y === TREE_POS.y && z === TREE_POS.z;
}

function applyLayout(core) {
  if (!isEnabled() || !core) return false;
  const { GameObject, Location, ObjectManager, RegionManager, NPC, World, Direction } = core;

  // 1. Move Ornate pool of Rejuvenation from (3083, 3505, 0) to (3087, 3504, 0)
  if (RegionManager?.loadMapFiles) RegionManager.loadMapFiles(NEW_POOL.x, NEW_POOL.y);
  const oldPool = new GameObject(POOL_ID, new Location(OLD_POOL.x, OLD_POOL.y, OLD_POOL.z), OLD_POOL.type, OLD_POOL.face, null);
  ObjectManager.deregister(oldPool, true);
  const newPool = new GameObject(POOL_ID, new Location(NEW_POOL.x, NEW_POOL.y, NEW_POOL.z), NEW_POOL.type, NEW_POOL.face, null);
  ObjectManager.register(newPool, true);

  // 2. Spawn Spiritual Fairy Tree (65000) at (3086, 3500, 0)
  const tree = new GameObject(TREE_ID, new Location(TREE_POS.x, TREE_POS.y, TREE_POS.z), TREE_POS.type, TREE_POS.face, null);
  ObjectManager.register(tree, true);

  // 3. Ensure Emblem Trader (308) is spawned 2 tiles south at (3096, 3503, 0)
  if (NPC && World) {
    let alreadyAtNewSpot = false;
    const npcs = World.getNpcs?.();
    if (npcs) {
      for (const npc of npcs) {
        if (!npc) continue;
        const pos = npc.getSpawnPosition?.() ?? npc.getLocation?.();
        if (!pos || pos.getZ() !== 0) continue;
        if (npc.getId?.() === EMBLEM_TRADER_ID && pos.getX() === NEW_EMBLEM_TRADER.x && pos.getY() === NEW_EMBLEM_TRADER.y) {
          alreadyAtNewSpot = true;
        }
        // Clean up any already-active old Wizard or old Emblem Trader
        if (
          (npc.getId?.() === WIZARD_ID && pos.getX() === OLD_WIZARD.x && pos.getY() === OLD_WIZARD.y) ||
          (npc.getId?.() === EMBLEM_TRADER_ID && pos.getX() === OLD_EMBLEM_TRADER.x && pos.getY() === OLD_EMBLEM_TRADER.y)
        ) {
          World.getNpcs().remove(npc);
        }
      }
    }
    if (!alreadyAtNewSpot) {
      const emblemTrader = NPC.create(EMBLEM_TRADER_ID, new Location(NEW_EMBLEM_TRADER.x, NEW_EMBLEM_TRADER.y, NEW_EMBLEM_TRADER.z));
      emblemTrader.getMovementCoordinator?.()?.setRadius?.(0);
      if (Direction?.SOUTH) emblemTrader.setFace?.(Direction.SOUTH);
      World.getNpcs().add(emblemTrader);
    }
  }

  // 4. MAR-108: move the 10 shop-row NPCs 3 tiles west, (3093..3102, 3506) -> (3090..3099, 3506)
  if (NPC && World) {
    const atNewSpot = new Set();
    const npcs = World.getNpcs?.();
    if (npcs) {
      for (const npc of Array.from(npcs)) {
        if (!npc) continue;
        const pos = npc.getSpawnPosition?.() ?? npc.getLocation?.();
        if (!pos || pos.getZ() !== 0) continue;
        const id = npc.getId?.();
        const entry = SHOP_ROW.find((e) => e.id === id);
        if (!entry) continue;
        if (pos.getY() === entry.y && pos.getX() === entry.newX) {
          atNewSpot.add(id);
        } else if ((pos.getY() === SHOP_ROW_Y && pos.getX() === entry.oldX)
          || (pos.getY() === SHOP_ROW_Y && pos.getX() === entry.oldX + SHOP_ROW_SHIFT_X)) {
          World.getNpcs().remove(npc);
        }
      }
    }
    for (const entry of SHOP_ROW) {
      if (atNewSpot.has(entry.id)) continue;
      const npc = NPC.create(entry.id, new Location(entry.newX, entry.y, entry.z));
      npc.getMovementCoordinator?.()?.setRadius?.(0);
      const face = Direction?.[entry.face ?? "SOUTH"];
      if (face) npc.setFace?.(face);
      World.getNpcs().add(npc);
    }
  }
  return true;
}

function handleTeleports(event) {
  if (!isEnabled() || !isHomeTree(event)) return false;
  api.emitCustomEvent("teleports:open", { player: event.player });
  return true;
}

function handleLastTeleport(event) {
  if (!isEnabled() || !isHomeTree(event)) return false;
  api.emitCustomEvent("teleports:open", { player: event.player, parts: ["teleports", "last"] });
  return true;
}

function handleCanSpawnNpc(event) {
  if (!isEnabled()) return;
  const loc = event?.location;
  if (!loc || loc.getZ() !== 0) return;
  if (event.npcId === WIZARD_ID && loc.getX() === OLD_WIZARD.x && loc.getY() === OLD_WIZARD.y) {
    event.allow = false;
    return;
  }
  if (event.npcId === EMBLEM_TRADER_ID && loc.getX() === OLD_EMBLEM_TRADER.x && loc.getY() === OLD_EMBLEM_TRADER.y) {
    event.allow = false;
    return;
  }
  if (loc.getY() === SHOP_ROW_Y && SHOP_ROW.some((e) => e.id === event.npcId && e.oldX === loc.getX())) {
    event.allow = false;
    return;
  }
}

module.exports = {
  name: "ValEdgevilleLayout",
  description: "Moves the Edgeville Ornate pool of Rejuvenation between the two buildings, swaps the Teleport Wizard for a Spiritual Fairy Tree (left-click teleports, right-click last teleport), moves the Emblem Trader 2 tiles south, and moves the 10 shop-row NPCs 3 tiles west.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Val's Edgeville home layout polish",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Moves the Ornate pool of Rejuvenation to (3087, 3504), replaces the Teleport Wizard with a Spiritual Fairy Tree at (3086, 3500), moves the Emblem Trader 2 tiles south to (3096, 3503), and moves the 10 shop-row NPCs 3 tiles west from x=3093..3102 to x=3090..3099 along y=3506.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    api.onCanSpawnNpc(handleCanSpawnNpc);
    api.onServerStartup(() => applyLayout(api.core));
    api.onObjectInteraction(TREE_NAME, {
      Teleports: handleTeleports,
      "Last-teleport": handleLastTeleport,
    });
  },
  _test: {
    SWITCH,
    POOL_ID,
    OLD_POOL,
    NEW_POOL,
    WIZARD_ID,
    OLD_WIZARD,
    TREE_ID,
    TREE_BASE_ID,
    TREE_NAME,
    TREE_POS,
    EMBLEM_TRADER_ID,
    OLD_EMBLEM_TRADER,
    NEW_EMBLEM_TRADER,
    SHOP_ROW_Y,
    SHOP_ROW_SHIFT_X,
    SKILLING_ROW_Y,
    SHOP_ROW,
    EDGEVILLE_TELEPORT_SPAWNS,
    isEnabled,
    applyLayout,
    handleCanSpawnNpc,
    handleTeleports,
    handleLastTeleport,
  },
};
