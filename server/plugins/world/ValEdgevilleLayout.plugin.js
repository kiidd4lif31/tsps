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
 * - MAR-124: the earlier two-row split is reverted; all shop-row NPCs stand on the single north row y=3506,
 *   facing South: Vannaka..Endgame Armour Merchant (3090..3097), Farmer Bea (3098), Unique Grinder (3099).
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
// MAR-124 revision: single north row y=3506, all facing South, west to east: Vannaka, Elven Crystal Merchant,
//   Wizard Akutha, Untradeables, Lowe, Fishmonger, Partyhat Merchant, Endgame Armour Merchant (3090..3097),
//   Farmer Bea (3098), Unique Grinder (3099), then the Resource Buyer (3100), the altar-teleport Wizard (3101)
//   and the Skilling Reward Shop (3102), which spawn themselves.
const SKILLING_ROW_Y = 3504;
// MAR-166: the north row is split in two.
//   PvM / combat shopkeepers stand on x=3084, the open strip east of the Casino's east wall (x=3082) and its
//   fence line (x=3083), facing East toward the road and Edgeville Bank, north to south y=3496..3490.
//   Skilling / resource / untradeables shopkeepers stand on y=3487, directly south of Edgeville Bank's south
//   wall (y=3488), facing South toward the old stall strip, west to east x=3091..3093.
const PVM_ROW_X = 3084;
const SKILL_ROW_Y = 3487;
const SHOP_ROW = [
  { name: "Vannaka", id: 403, oldX: 3093, newX: PVM_ROW_X, y: 3496, face: "EAST", group: "pvm" },
  { name: "Elven Crystal Merchant", id: 50003, oldX: 3094, newX: PVM_ROW_X, y: 3495, face: "EAST", group: "pvm" },
  { name: "Wizard Akutha", id: 3247, oldX: 3095, newX: PVM_ROW_X, y: 3494, face: "EAST", group: "pvm" },
  { name: "Lowe", id: 2883, oldX: 3097, newX: PVM_ROW_X, y: 3493, face: "EAST", group: "pvm" },
  { name: "Partyhat Merchant", id: 50004, oldX: 3100, newX: PVM_ROW_X, y: 3492, face: "EAST", group: "pvm" },
  { name: "Endgame Armour Merchant", id: 50005, oldX: 3101, newX: PVM_ROW_X, y: 3491, face: "EAST", group: "pvm" },
  { name: "Unique Grinder", id: 50006, oldX: 3102, newX: PVM_ROW_X, y: 3490, face: "EAST", group: "pvm" },
  { name: "Untradeables", id: 50002, oldX: 3096, newX: 3091, y: SKILL_ROW_Y, face: "SOUTH", group: "skill" },
  { name: "Fishmonger", id: 775, oldX: 3098, newX: 3092, y: SKILL_ROW_Y, face: "SOUTH", group: "skill" },
  { name: "Farmer Bea", id: 3218, oldX: 3099, newX: 3093, y: SKILL_ROW_Y, face: "SOUTH", group: "skill" },
].map((entry) => ({ ...entry, z: 0 }));
// Previous layout positions (MAR-108/MAR-124 north row), removed if a reload left them live.
const PREVIOUS_ROW = { 403: 3090, 50003: 3091, 3247: 3092, 50002: 3093, 2883: 3094, 775: 3095, 50004: 3096, 50005: 3097, 3218: 3098, 50006: 3099 };

// MAR-166: plaza, well and south hall.
const REGULAR_WELL = { id: 884, x: 3084, y: 3502, z: 0 };
const LONE_TREE = { id: 1276, x: 3090, y: 3503, z: 0 };
const SPIRIT_TREE = { id: 65000, x: 3086, y: 3500, z: 0 };
const DEATHS_DOMAIN_ID = 39547;
const DEATHS_DOMAIN_OLD = { x: 3096, y: 3476, z: 0 };
const DEATHS_DOMAIN_NEW = { x: 3099, y: 3476, z: 0, type: 10, face: 0 };
// South hall interior clutter (screenshot #3): 4 pillars, 3 coffins, 4 standing torches, NE stool, west stool.
const HALL_REMOVALS = [
  { id: 1859, x: 3090, y: 3482, what: "pillar" }, { id: 1859, x: 3092, y: 3482, what: "pillar" },
  { id: 1859, x: 3095, y: 3482, what: "pillar" }, { id: 1859, x: 3097, y: 3482, what: "pillar" },
  { id: 398, x: 3090, y: 3479, what: "coffin" }, { id: 398, x: 3096, y: 3479, what: "coffin" },
  { id: 398, x: 3090, y: 3476, what: "coffin" },
  { id: 724, x: 3092, y: 3480, what: "standing torch" }, { id: 724, x: 3095, y: 3480, what: "standing torch" },
  { id: 724, x: 3092, y: 3477, what: "standing torch" }, { id: 724, x: 3095, y: 3477, what: "standing torch" },
  { id: 1102, x: 3097, y: 3481, what: "NE stool" }, { id: 1102, x: 3091, y: 3478, what: "west stool" },
].map((e) => ({ ...e, z: 0 }));
// The six Edgeville thieving stalls. Old: column x=3099 east of the bank (duplicate gem stall spawned by
// ValEdgevilleDuplicateGemStall). New: inside the cleared south hall, 3 along the west wall (x=3090) facing
// East, 3 along the east wall facing West, the two gem stalls adjacent. face: standard stalls face East at 1,
// West at 3; the Fruit stall (2x1) faces East at 3 (1x2 footprint) and West at 0 (2x1 footprint).
const STALLS = [
  { name: "Baker's stall", id: 11730, old: [3099, 3494], oldFace: 1, x: 3090, y: 3480, face: 1, side: "west" },
  { name: "Fruit Stall", id: 28823, old: [3099, 3492], oldFace: 3, x: 3090, y: 3478, face: 3, side: "west" },
  { name: "Fur stall", id: 11732, old: [3099, 3490], oldFace: 1, x: 3090, y: 3476, face: 1, side: "west" },
  { name: "Silver stall", id: 11734, old: [3099, 3488], oldFace: 1, x: 3096, y: 3480, face: 3, side: "east" },
  { name: "Gem stall", id: 11731, old: [3099, 3486], oldFace: 1, x: 3096, y: 3478, face: 3, side: "east" },
  { name: "Gem stall (duplicate)", id: 11731, old: [3099, 3484], oldFace: 1, x: 3096, y: 3476, face: 3, side: "east", duplicate: true },
].map((e) => ({ ...e, z: 0, type: 10 }));
const STALL_IDS = new Set([11730, 28823, 11732, 11734, 11731]);
const SAFE_DEATH_CHEST_TILE = { x: 3089, y: 3491, z: 0 };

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

  // 4. MAR-108/MAR-166: move the 10 shop-row NPCs off the north row y=3506: PvM row x=3084 (facing East),
  //    skilling row y=3487 (facing South).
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
          || (pos.getY() === SHOP_ROW_Y && pos.getX() === entry.oldX + SHOP_ROW_SHIFT_X)
          || (pos.getY() === SHOP_ROW_Y && pos.getX() === PREVIOUS_ROW[entry.id])
          || (pos.getY() === SKILLING_ROW_Y && (entry.id === 3218 || entry.id === 50006))) {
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

  // 5. MAR-166: tree, hall, stalls, Death's Domain.
  applyHubObjects(core);
  return true;
}

function objectsAt(core, x, y, z) {
  const { Location, MapObjects } = core;
  if (!MapObjects || !Location) return [];
  return [...(MapObjects.getObjectsAt(new Location(x, y, z), null) || [])];
}

function removeObjects(core, id, x, y, z) {
  const { ObjectManager } = core;
  let removed = 0;
  for (const obj of objectsAt(core, x, y, z)) {
    if (!obj || obj.getId() !== id) continue;
    const loc = obj.getLocation();
    if (loc.getX() !== x || loc.getY() !== y) continue; // multi-tile locs are listed on their origin only
    ObjectManager.deregister(obj, true);
    removed++;
  }
  return removed;
}

function hasObject(core, id, x, y, z) {
  return objectsAt(core, x, y, z).some((o) => o && o.getId() === id && o.getLocation().getX() === x && o.getLocation().getY() === y);
}

function duplicateGemStallEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig("Val:edgevilleDuplicateGemStall", undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

// MAR-166: plaza objects, south hall clearing, stall move and Death's Domain move.
function applyHubObjects(core) {
  const { GameObject, Location, ObjectManager, RegionManager } = core;
  if (!ObjectManager || !GameObject || !Location) return false;
  for (const [x, y] of [[3084, 3502], [3090, 3503], [3093, 3479], [3099, 3484], [3099, 3476]]) {
    RegionManager?.loadMapFiles?.(x, y);
  }
  // Lone tree north of the bank's NW corner.
  removeObjects(core, LONE_TREE.id, LONE_TREE.x, LONE_TREE.y, LONE_TREE.z);
  // South hall clutter.
  for (const e of HALL_REMOVALS) removeObjects(core, e.id, e.x, e.y, e.z);
  // Death's Domain (Edgeville Death's Office entrance, the open SE sarcophagus) moves just outside the east wall.
  let domainMoved = false;
  if (!hasObject(core, DEATHS_DOMAIN_ID, DEATHS_DOMAIN_NEW.x, DEATHS_DOMAIN_NEW.y, 0)) {
    domainMoved = true;
    const old = objectsAt(core, DEATHS_DOMAIN_OLD.x, DEATHS_DOMAIN_OLD.y, 0)
      .find((o) => o && o.getId() === DEATHS_DOMAIN_ID && o.getLocation().getX() === DEATHS_DOMAIN_OLD.x && o.getLocation().getY() === DEATHS_DOMAIN_OLD.y);
    const type = old ? old.getType() : DEATHS_DOMAIN_NEW.type;
    const face = old ? old.getFace() : DEATHS_DOMAIN_NEW.face;
    if (old) ObjectManager.deregister(old, true);
    ObjectManager.register(new GameObject(DEATHS_DOMAIN_ID, new Location(DEATHS_DOMAIN_NEW.x, DEATHS_DOMAIN_NEW.y, 0), type, face, null), true);
  }
  // Stalls: clear the old east-bank column (and a duplicate left there), place them inside the hall.
  const withDuplicate = duplicateGemStallEnabled();
  for (let y = 3483; y <= 3496; y++) {
    for (const x of [3099, 3100]) {
      for (const obj of objectsAt(core, x, y, 0)) {
        if (obj && STALL_IDS.has(obj.getId()) && obj.getLocation().getX() === x && obj.getLocation().getY() === y) {
          ObjectManager.deregister(obj, true);
        }
      }
    }
  }
  // Death's Domain used to stand on (3096, 3476), where the south gem stall now goes. If the duplicate gem
  // stall plugin ran first and put its stall there before the Domain moved, the Domain's removal cleared the
  // stall's clipping; re-registering the stall restores it.
  const domainMovedNow = domainMoved;
  for (const stall of STALLS) {
    if (stall.duplicate && !withDuplicate) continue;
    const existing = objectsAt(core, stall.x, stall.y, 0)
      .find((o) => o && o.getId() === stall.id && o.getLocation().getX() === stall.x && o.getLocation().getY() === stall.y);
    if (existing) {
      if (!(domainMovedNow && stall.x === DEATHS_DOMAIN_OLD.x && stall.y === DEATHS_DOMAIN_OLD.y)) continue;
      ObjectManager.deregister(existing, true);
    }
    ObjectManager.register(new GameObject(stall.id, new Location(stall.x, stall.y, 0), stall.type, stall.face, null), true);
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
    PREVIOUS_ROW,
    PVM_ROW_X,
    SKILL_ROW_Y,
    REGULAR_WELL,
    LONE_TREE,
    SPIRIT_TREE,
    DEATHS_DOMAIN_ID,
    DEATHS_DOMAIN_OLD,
    DEATHS_DOMAIN_NEW,
    HALL_REMOVALS,
    STALLS,
    SAFE_DEATH_CHEST_TILE,
    applyHubObjects,
    EDGEVILLE_TELEPORT_SPAWNS,
    isEnabled,
    applyLayout,
    handleCanSpawnNpc,
    handleTeleports,
    handleLastTeleport,
  },
};
