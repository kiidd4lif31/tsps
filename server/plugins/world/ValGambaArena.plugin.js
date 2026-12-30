"use strict";

/**
 * Val (Dec 30, 2026 Gamba Update): Emir's Arena Casino
 *
 * Switch "Val:gambaArena": unset in world.json; ON live outside node --test, OFF under node --test;
 * explicit boolean in world.json / world.local.json wins.
 *
 * Layout in Emir's Arena lobby (viewed from south, entrance at bottom):
 * - Right (east) wing (x=3374..3379, y=3267..3280): beds & clutter removed; Poker Table (65010),
 *   Blackjack Table (65002), Roulette Table (65003).
 * - Left (west) wing (x=3355..3360, y=3267..3279): hospital shelves, operating tables, chairs & clutter
 *   removed; Dice Table (65011) and Casino Cashier NPC (50060, GP <-> Platinum tokens + Mithril seeds).
 * - Front courtyard (x=3353..3386, y=3256..3270): yellow banner stands (44827) removed; Wheel of Fortune
 *   centerpiece (65012) at (3367, 3265, 0); Flower Poker & arena-only right-click "Challenge" zone
 *   (open sand outside south entrance is overflow for Flower Poker).
 * - Center hall (x=3361..3373, y=3267..3280): two small objects beside the fountain (44929 Supplies) +
 *   recruitment boards (44918/44919) & stray chairs removed; fountain & statue preserved; center hall clear.
 * - Lobby bank: existing Emir's Arena Open chest (3194) at (3381, 3269) & (3382, 3270) works via
 *   ObjectActionPacketListener (option === "bank").
 * - Teleports: ::casino command, Edgeville Casino Portal (65013) at (3080, 3498, 0), and
 *   "Emir's Arena Casino" entry in ::teleports / Spiritual Fairy Tree (Minigames tab).
 */

const Currency = require("./gamba/CasinoCurrency");
const Poker = require("./gamba/PokerEngine");
const SoloHoldem = require("./gamba/SoloHoldemEngine");
const DiceFlower = require("./gamba/DiceAndFlowerEngine");
const EscrowLedger = require("./gamba/EscrowLedger");
const Stats = require("./gamba/CasinoStatsStore");

const SWITCH = "Val:gambaArena";
const CHANNEL = "val-gamba";
const CHALLENGE_OPTION_SLOT = 1;
const CHALLENGE_OPTION_LABEL = "Challenge";

// Emir's Arena lobby & sub-zones (z=0)
const CASINO_LANDING = Object.freeze({ x: 3367, y: 3268, z: 0 });
const CASINO_BOUNDS = Object.freeze({ minX: 3350, maxX: 3390, minY: 3255, maxY: 3288, z: 0 });
const RIGHT_WING = Object.freeze({ minX: 3374, maxX: 3379, minY: 3267, maxY: 3280, z: 0 });
const LEFT_WING = Object.freeze({ minX: 3355, maxX: 3360, minY: 3267, maxY: 3279, z: 0 });
const CENTER_HALL = Object.freeze({ minX: 3361, maxX: 3373, minY: 3267, maxY: 3280, z: 0 });
const CHALLENGE_ZONE = Object.freeze({ minX: 3353, maxX: 3386, minY: 3256, maxY: 3270, z: 0 });

// Specific center-hall clutter IDs to remove (preserving Statue 44829, fountain 44846/44849, candles 12301/12302, steps 44924/44925)
const CENTER_HALL_REMOVE_IDS = new Set([44929, 44918, 44919, 3182, 39740, 41335]);
// Casino interior cleanup across ALL object types (0..22):
// - 44852: white privacy screens (type 0/9)
// - 44853: red curtains on west wall (type 0)
// - 3119: vertical poles clipping through tables & stray left-wing poles (type 3)
// - 652, 653, 44842, 44844, 44845: all bloodstains & unnamed blood floor/wall decors (type 22/4)
const INTERIOR_CLEANUP_IDS = new Set([44852, 44853, 3119, 652, 653, 44842, 44844, 44845]);
const INTERIOR_CLEANUP_BOX = Object.freeze({ minX: 3353, maxX: 3380, minY: 3266, maxY: 3280, z: 0 });

// Yellow banner stands in front courtyard just outside entrance
const COURTYARD_BANNER_SPOTS = Object.freeze([
  { id: 44827, x: 3353, y: 3267, z: 0 },
  { id: 44827, x: 3385, y: 3266, z: 0 },
]);

// Hospital / Duel lobby NPCs cleared from the casino interior
const CLEARED_NPC_IDS = new Set([3341, 3342, 3343, 3344, 3345, 11672, 11673]);

// Custom Loc & NPC IDs (new NPCs use 50200+)
const POKER_TABLE_ID = 65010;
const BLACKJACK_TABLE_ID = 65002;
const ROULETTE_TABLE_ID = 65003;
const DICE_TABLE_ID = 65011;
const WHEEL_OBJECT_ID = 65012;
const EDGEVILLE_PORTAL_ID = 65013;
const CASHIER_NPC_ID = 50060;
const POKER_DEALER_NPC_ID = 50200;
const BLACKJACK_DEALER_NPC_ID = 50201;
const ROULETTE_CROUPIER_NPC_ID = 50202;
const DICE_HOST_NPC_ID = 50203;
const CASINO_NPC_IDS = new Set([
  CASHIER_NPC_ID,
  POKER_DEALER_NPC_ID,
  BLACKJACK_DEALER_NPC_ID,
  ROULETTE_CROUPIER_NPC_ID,
  DICE_HOST_NPC_ID,
]);

// OSRS rev-243 sound & celebration animation IDs
const SOUND_DICE_ROLL = 1475;
const SOUND_COINS_WIN = 3924;
const SOUND_BIG_WIN = 2396;
const ANIM_CHEER = 862;
const BIG_WIN_GP_THRESHOLD = 25_000_000;

const SPAWN_OBJECTS = Object.freeze([
  // Right (east) wing: Poker, Blackjack, Roulette
  { id: POKER_TABLE_ID,      name: "Poker Table",      x: 3376, y: 3277, z: 0, type: 10, face: 0 },
  { id: BLACKJACK_TABLE_ID,  name: "Blackjack Table",  x: 3376, y: 3273, z: 0, type: 10, face: 0 },
  { id: ROULETTE_TABLE_ID,   name: "Roulette Table",   x: 3376, y: 3269, z: 0, type: 10, face: 0 },
  // Left (west) wing: Dice Table & Wheel of Fortune (2x2 footprint at 3357..3358, 3269..3270)
  { id: DICE_TABLE_ID,       name: "Dice Table",       x: 3357, y: 3274, z: 0, type: 10, face: 0 },
  { id: WHEEL_OBJECT_ID,     name: "Wheel of Fortune", x: 3357, y: 3269, z: 0, type: 10, face: 0 },
  // Edgeville teleporter just outside Doris's house
  { id: EDGEVILLE_PORTAL_ID, name: "Casino Portal",    x: 3080, y: 3498, z: 0, type: 10, face: 0 },
]);

// Cashier centered between the two pillars in front of the fountain (walkway open both sides; landing is 3367,3268)
const CASHIER_SPAWN = Object.freeze({ id: CASHIER_NPC_ID, x: 3367, y: 3275, z: 0 });
const DEALER_SPAWNS = Object.freeze([
  { id: POKER_DEALER_NPC_ID,      name: "Poker Dealer",      x: 3375, y: 3277, z: 0 },
  { id: BLACKJACK_DEALER_NPC_ID,  name: "Blackjack Dealer",  x: 3375, y: 3273, z: 0 },
  { id: ROULETTE_CROUPIER_NPC_ID, name: "Roulette Croupier", x: 3375, y: 3269, z: 0 },
  { id: DICE_HOST_NPC_ID,         name: "Dice Host",         x: 3358, y: 3274, z: 0 },
]);
const SEED_PACK_QTY = 25;
const SEED_PRICE_EACH = 1_000;
const MAX_CUSTOM_SEEDS_PER_BUY = 10_000;

// Bounded live spectate feed (public outcomes only — NEVER hidden cards)
const MAX_SPECTATE_FEED = 25;
const spectateFeed = [];
const spectateViewers = new Map(); // playerKey -> player

const TELEPORT_DESTINATION = Object.freeze({
  key: "emirs-arena-casino",
  name: "Emir's Arena Casino",
  tab: "minigames",
  group: "Minigames",
  tile: [CASINO_LANDING.x, CASINO_LANDING.y, CASINO_LANDING.z],
  icon: "duel_arena",
  description: "Emir's Arena Casino: Poker, Blackjack, Roulette, Dice, Flower Poker, Wheel of Fortune & PvP Challenges.",
  terms: "casino gamba poker blackjack roulette dice flower poker wheel emirs duel arena",
});

let api = null;
let teleportExtra = null;
let wrappedTeleportLookups = false;
const challengeOptionActive = new WeakSet();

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

function getEncodePluginMessage() {
  if (api?.core?.encodePluginMessage) return api.core.encodePluginMessage;
  try {
    return require("../../dist/net/protocol/ClientProtocol").encodePluginMessage;
  } catch {
    try {
      return require("../../src/main/typescript/elvarg/net/protocol/ClientProtocol").encodePluginMessage;
    } catch {
      return null;
    }
  }
}

function playSoundIfUnmuted(player, soundId) {
  if (!player || Stats.isMuted(player)) return;
  try { player.getPacketSender?.()?.sendSound?.(soundId, 1, 0); } catch { /* mock */ }
}

function celebrateWin(player, netProfitGp, wagerGp, overheadText = null) {
  if (!player) return;
  if (overheadText && typeof player.forceChat === "function") {
    try { player.forceChat(String(overheadText).slice(0, 80)); } catch { /* mock */ }
  }
  if (netProfitGp <= 0) return;
  const isBig = netProfitGp >= BIG_WIN_GP_THRESHOLD || (wagerGp > 0 && (netProfitGp + wagerGp) >= wagerGp * 5);
  playSoundIfUnmuted(player, isBig ? SOUND_BIG_WIN : SOUND_COINS_WIN);
  if (isBig && typeof player.performAnimation === "function") {
    try {
      const AnimCtor = api?.core?.Animation;
      player.performAnimation(typeof AnimCtor === "function" ? new AnimCtor(ANIM_CHEER) : { id: ANIM_CHEER });
    } catch { /* mock */ }
  }
}

function pushSpectateEvent(entry) {
  spectateFeed.unshift({ ts: Date.now(), ...entry });
  if (spectateFeed.length > MAX_SPECTATE_FEED) spectateFeed.length = MAX_SPECTATE_FEED;
  for (const [k, viewer] of Array.from(spectateViewers.entries())) {
    if (!viewer || !isInCasino(viewer)) {
      spectateViewers.delete(k);
      continue;
    }
    sendGambaPacket(viewer, {
      type: "state",
      game: "spectate",
      balance: Currency.getBalance(viewer),
      feed: spectateFeed.slice(0, MAX_SPECTATE_FEED),
      holdem: Poker.serializeHoldemFor(viewer),
    });
  }
}

function sendGambaPacket(player, payload) {
  const encode = getEncodePluginMessage();
  const session = player?.getSession?.();
  const enriched = payload && payload.type !== "close" && !payload.profile
    ? { ...payload, profile: Stats.getPlayerProfile(player) }
    : payload;
  if (encode && session?.sendClientPacket) {
    session.sendClientPacket(encode(CHANNEL, enriched));
    return true;
  }
  if (typeof player?._onGambaPacket === "function") {
    player._onGambaPacket(enriched);
    return true;
  }
  return false;
}

function coordsOf(entityOrLoc) {
  const loc = typeof entityOrLoc?.getLocation === "function" ? entityOrLoc.getLocation() : entityOrLoc;
  if (!loc) return null;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : (loc.z ?? 0);
  return { x, y, z };
}

function inBox(pos, box) {
  if (!pos) return false;
  return pos.z === box.z && pos.x >= box.minX && pos.x <= box.maxX && pos.y >= box.minY && pos.y <= box.maxY;
}

function isInCasino(entityOrLoc) {
  return inBox(coordsOf(entityOrLoc), CASINO_BOUNDS);
}

function isInChallengeZone(entityOrLoc) {
  return inBox(coordsOf(entityOrLoc), CHALLENGE_ZONE);
}

// ---- Teleport Menu Registration (::teleports & Spiritual Fairy Tree) ----

function destinationsModule() {
  try {
    return require("../interface/teleportinterface/Destinations.TeleportInterface");
  } catch {
    return null;
  }
}

function syncTeleportDestination() {
  const D = destinationsModule();
  if (!D || !Array.isArray(D.DESTINATIONS)) return false;
  if (!wrappedTeleportLookups) {
    const byId = D.byId;
    const byKey = D.byKey;
    D.byId = (id) => byId(id) ?? (isEnabled() && teleportExtra && teleportExtra.id === id ? teleportExtra : undefined);
    D.byKey = (key) => byKey(key) ?? (isEnabled() && teleportExtra && teleportExtra.key === key ? teleportExtra : undefined);
    wrappedTeleportLookups = true;
  }
  const idx = D.DESTINATIONS.findIndex((d) => d.key === TELEPORT_DESTINATION.key);
  if (isEnabled() && idx < 0) {
    teleportExtra = {
      ...TELEPORT_DESTINATION,
      tile: [...TELEPORT_DESTINATION.tile],
      id: D.DESTINATIONS.length + 1,
      tabs: [TELEPORT_DESTINATION.tab],
      type: "NORMAL",
    };
    D.DESTINATIONS.push(teleportExtra);
  } else if (!isEnabled() && idx >= 0 && D.DESTINATIONS[idx] === teleportExtra) {
    D.DESTINATIONS.splice(idx, 1);
    teleportExtra = null;
  }
  return true;
}

// ---- Map Clearing, Collision Cleanup & Object/NPC Spawning ----

function canSpawnNpc(event) {
  if (!isEnabled()) return true;
  const npc = event?.npc ?? event;
  const id = event?.npcId ?? (typeof npc?.getId === "function" ? npc.getId() : npc?.id);
  if (CASINO_NPC_IDS.has(id)) return true;
  const pos = coordsOf(event?.location ?? npc?.getSpawnPosition?.() ?? npc?.getLocation?.());
  if (!pos) return true;
  if ((CLEARED_NPC_IDS.has(id) && isInCasino(pos)) || inBox(pos, LEFT_WING) || inBox(pos, RIGHT_WING)) {
    if (event && typeof event === "object" && "allow" in event) {
      event.allow = false;
    }
    return false;
  }
  return true;
}

function removeObjectCleanly(core, obj) {
  const { ObjectManager, RegionManager } = core;
  if (ObjectManager?.deregister) {
    ObjectManager.deregister(obj, true);
  }
  // Ensure no lingering collision remains for removed static cache objects
  if (RegionManager?.removeObjectClipping) {
    try { RegionManager.removeObjectClipping(obj); } catch { /* ignore */ }
  }
}

function clearAreaAndSpawnCasino(core) {
  if (!isEnabled() || !core) return { clearedObjects: 0, clearedNpcs: 0, spawnedObjects: 0, spawnedCashier: false };
  const { GameObject, Location, ObjectManager, RegionManager, MapObjects, World, NPC } = core;

  if (RegionManager?.loadMapFiles) {
    RegionManager.loadMapFiles(3368, 3272);
    RegionManager.loadMapFiles(3384, 3272);
    RegionManager.loadMapFiles(3080, 3498);
  }

  let clearedObjects = 0;
  const ownIds = new Set(SPAWN_OBJECTS.map((o) => o.id));

  if (MapObjects && ObjectManager && Location) {
    // 1. Clear Right (east) wing & Left (west) wing furniture (type 4..21, preserving walls 0..3 and floor decors 22)
    for (const wing of [RIGHT_WING, LEFT_WING]) {
      for (let x = wing.minX; x <= wing.maxX; x++) {
        for (let y = wing.minY; y <= wing.maxY; y++) {
          const list = [...(MapObjects.getObjectsAt(new Location(x, y, wing.z), null) || [])];
          for (const obj of list) {
            if (!obj) continue;
            const id = obj.getId();
            const type = obj.getType();
            if (type < 4 || type >= 22) continue;
            if (ownIds.has(id)) continue;
            removeObjectCleanly(core, obj);
            clearedObjects++;
          }
        }
      }
    }

    // 2. Clear Center Hall clutter beside fountain (keeping Statue 44829, fountain 44846/44849, candles 12301/12302, steps)
    for (let x = CENTER_HALL.minX; x <= CENTER_HALL.maxX; x++) {
      for (let y = CENTER_HALL.minY; y <= CENTER_HALL.maxY; y++) {
        const list = [...(MapObjects.getObjectsAt(new Location(x, y, CENTER_HALL.z), null) || [])];
        for (const obj of list) {
          if (!obj) continue;
          const id = obj.getId();
          if (!CENTER_HALL_REMOVE_IDS.has(id)) continue;
          removeObjectCleanly(core, obj);
          clearedObjects++;
        }
      }
    }

    // 3. Remove ALL curtains (44853), white privacy screens (44852), clipping/stray poles (3119),
    //    and bloodstains (652, 653, 44842, 44844, 44845) across the entire casino interior (all types 0..22) + clipping
    for (let x = INTERIOR_CLEANUP_BOX.minX; x <= INTERIOR_CLEANUP_BOX.maxX; x++) {
      for (let y = INTERIOR_CLEANUP_BOX.minY; y <= INTERIOR_CLEANUP_BOX.maxY; y++) {
        const list = [...(MapObjects.getObjectsAt(new Location(x, y, INTERIOR_CLEANUP_BOX.z), null) || [])];
        for (const obj of list) {
          if (!obj) continue;
          const id = obj.getId();
          if (!INTERIOR_CLEANUP_IDS.has(id)) continue;
          removeObjectCleanly(core, obj);
          clearedObjects++;
        }
      }
    }

    // 4. Remove the two yellow banner stands (44827) in the front courtyard just outside the entrance
    for (const spot of COURTYARD_BANNER_SPOTS) {
      const list = [...(MapObjects.getObjectsAt(new Location(spot.x, spot.y, spot.z), null) || [])];
      for (const obj of list) {
        if (!obj || obj.getId() !== spot.id) continue;
        removeObjectCleanly(core, obj);
        clearedObjects++;
      }
    }
  }

  // Clear hospital/duel lobby NPCs inside casino wings & lobby
  let clearedNpcs = 0;
  const npcs = World?.getNpcs?.();
  if (npcs) {
    for (const npc of Array.from(npcs)) {
      if (!npc) continue;
      const id = npc.getId?.();
      if (CASINO_NPC_IDS.has(id)) continue;
      const pos = coordsOf(npc.getSpawnPosition?.() ?? npc.getLocation?.());
      if (pos && ((CLEARED_NPC_IDS.has(id) && isInCasino(pos)) || inBox(pos, LEFT_WING) || inBox(pos, RIGHT_WING))) {
        const rq = World.getRemoveNPCQueue?.();
        if (typeof rq?.push === "function") rq.push(npc);
        else if (typeof rq?.add === "function") rq.add(npc);
        if (typeof npcs.remove === "function") npcs.remove(npc);
        clearedNpcs++;
      }
    }
  }

  // Spawn casino tables, Wheel of Fortune centerpiece, and Edgeville Casino Portal
  let spawnedObjects = 0;
  if (GameObject && Location && ObjectManager) {
    for (const spec of SPAWN_OBJECTS) {
      const loc = new Location(spec.x, spec.y, spec.z);
      const exists = (MapObjects?.getObjectsAt?.(loc, null) || []).some((o) => o.getId() === spec.id);
      if (!exists) {
        ObjectManager.register(new GameObject(spec.id, loc, spec.type, spec.face, null), true);
        spawnedObjects++;
      }
    }
  }

  // Spawn Casino Cashier NPC (between fountain pillars) + 4 table Dealer NPCs (50200..50203)
  let spawnedCashier = false;
  let spawnedDealers = 0;
  if (NPC && Location && World) {
    const existingNpcs = Array.from(World.getNpcs?.() || []);
    const addNpc = (spec) => {
      if (existingNpcs.some((n) => n && n.getId?.() === spec.id)) return false;
      const npc = new NPC(spec.id, new Location(spec.x, spec.y, spec.z));
      if (npc.getMovementCoordinator?.()?.setRadius) {
        npc.getMovementCoordinator().setRadius(0);
      }
      const q = World.getAddNPCQueue?.();
      if (typeof q?.push === "function") q.push(npc);
      else if (typeof q?.add === "function") q.add(npc);
      else if (typeof World.getNpcs?.()?.add === "function") World.getNpcs().add(npc);
      return true;
    };
    spawnedCashier = addNpc(CASHIER_SPAWN);
    for (const d of DEALER_SPAWNS) {
      if (addNpc(d)) spawnedDealers++;
    }
  }

  return { clearedObjects, clearedNpcs, spawnedObjects, spawnedCashier, spawnedDealers };
}

// ---- Challenge Zone Right-Click Option Gating ----

function setChallengeOption(player, enabled) {
  if (!player) return;
  const active = challengeOptionActive.has(player);
  if (enabled && !active) {
    challengeOptionActive.add(player);
    try { player.getPacketSender?.()?.sendPlayerOption?.(CHALLENGE_OPTION_SLOT, CHALLENGE_OPTION_LABEL, false); } catch { /* mock */ }
  } else if (!enabled && active) {
    challengeOptionActive.delete(player);
    try { player.getPacketSender?.()?.sendPlayerOption?.(CHALLENGE_OPTION_SLOT, "", false); } catch { /* mock */ }
  }
}

function syncChallengeOption(player) {
  if (!player) return;
  const shouldShow = isEnabled() && isInChallengeZone(player);
  const wasActive = challengeOptionActive.has(player);
  setChallengeOption(player, shouldShow);
  if (wasActive && !shouldShow) {
    const cancelled = DiceFlower.cancelChallengesFor(player, "Left the Casino Challenge Zone.");
    for (const c of cancelled) {
      notifyChallengeCancelled(c.challenge, c.reason);
    }
    const boardCancelled = DiceFlower.cancelBoardChallengesFor(player, "Left the Casino Challenge Zone.");
    if (boardCancelled.length > 0) {
      player.sendMessage?.("<col=ff7000>[Casino]</col> Left the Challenge Zone — your open board challenge was cancelled and refunded.");
    }
  }
}

function notifyChallengeCancelled(ch, reason) {
  const payload = {
    type: "challenge_cancelled",
    challengeId: ch.id,
    reason,
  };
  sendGambaPacket(ch.challenger, payload);
  sendGambaPacket(ch.target, payload);
}

function routeChallengeOption(route) {
  if (!isEnabled() || route.handled || route.option !== CHALLENGE_OPTION_SLOT) return;
  const { player, target } = route;
  if (!isInChallengeZone(player)) return;
  route.handled = true;

  if (!isInChallengeZone(target)) {
    player.sendMessage?.("<col=ff0000>[Casino]</col> That player must be inside the Casino Challenge Zone to be challenged.");
    return;
  }

  // Open Challenge setup modal for challenger
  sendGambaPacket(player, {
    type: "open",
    game: "challenge_setup",
    minBet: Currency.MIN_BET,
    maxBet: Currency.MAX_BET,
    balance: Currency.getBalance(player),
    targetName: String(target.getUsername?.() ?? target.getName?.() ?? "Player"),
  });
}

// ---- Teleports (::casino & Edgeville Casino Portal) ----

function teleportToCasino(player) {
  if (!isEnabled() || !player) return false;
  const core = api?.core;
  const dest = core?.Location ? new core.Location(CASINO_LANDING.x, CASINO_LANDING.y, CASINO_LANDING.z) : CASINO_LANDING;
  if (typeof player.busy === "function" && core?.TeleportHandler?.checkReqs && !core.TeleportHandler.checkReqs(player, dest)) {
    return false;
  }
  // Leaving any prior challenge zone safely
  setChallengeOption(player, false);
  const cancelled = DiceFlower.cancelChallengesFor(player, "Teleported.");
  for (const c of cancelled) notifyChallengeCancelled(c.challenge, c.reason);

  if (typeof player.busy === "function" && core?.TeleportHandler?.teleport) {
    core.TeleportHandler.teleport(player, dest, player.getSpellbook?.()?.getTeleportType?.(), false);
  } else if (typeof player.moveTo === "function") {
    player.moveTo(dest);
  }
  player.sendMessage?.("<col=b8860b>[Emir's Arena Casino]</col> Welcome! East wing: Poker (PvP & vs Computer), Blackjack & Roulette. Center hall: Casino Cashier. West wing: Dice Table & Wheel of Fortune. Courtyard: Flower Poker lanes & PvP Challenge Zone.");
  return true;
}

function onCasinoCommand(event) {
  const player = event?.player;
  if (!player) return;
  if (!isEnabled()) {
    player.sendMessage?.("Emir's Arena Casino is currently disabled.");
    return;
  }
  const parts = Array.isArray(event.parts) ? event.parts : String(event.command || "").trim().split(/\s+/);
  const sub = String(parts[1] || "").toLowerCase();

  if (sub === "claim") {
    EscrowLedger.deliverTo(player);
    const res = Currency.claimPendingGp(player);
    if (!res.ok) {
      player.sendMessage?.("<col=ff7000>[Casino]</col> " + res.error);
    } else {
      player.sendMessage?.(`<col=00aa00>[Casino]</col> Claimed ${Currency.fmtGp(res.claimed)} GP!${res.remaining > 0 ? ` (${Currency.fmtGp(res.remaining)} GP still pending)` : ""}`);
    }
    return;
  }

  if (sub === "flower" || sub === "fp" || sub === "flowerpoker") {
    openFlowerPoker(player);
    return;
  }
  if (sub === "solo" || sub === "holdem" || sub === "bot") {
    openSoloHoldem(player);
    return;
  }
  if (sub === "board") {
    openChallengeBoard(player);
    return;
  }
  if (sub === "spectate") {
    openSpectate(player);
    return;
  }

  teleportToCasino(player);
}

// ---- Table & Object Click Handlers ----

function holdemBroadcast(extraByKey = null) {
  EscrowLedger.sync();
  const t = Poker.getHoldemTable();
  for (const v of t.viewers.values()) {
    const payload = {
      type: "state",
      game: "holdem",
      balance: Currency.getBalance(v.player),
      state: Poker.serializeHoldemFor(v.player),
    };
    const extra = extraByKey && extraByKey.get(v.key);
    if (extra) Object.assign(payload, extra);
    sendGambaPacket(v.player, payload);
  }
}

function openHoldem(player) {
  if (!isEnabled() || !player) return false;
  Poker.holdemAddViewer(player);
  sendGambaPacket(player, {
    type: "open",
    game: "holdem",
    minBet: Currency.MIN_BET,
    maxBet: Currency.MAX_BET,
    balance: Currency.getBalance(player),
    state: Poker.serializeHoldemFor(player),
  });
  return true;
}

function soloHoldemBroadcast(ownerKey, extra = null) {
  EscrowLedger.sync();
  const key = String(ownerKey || "").toLowerCase();
  if (!key) return;
  const t = SoloHoldem.getSoloTable({ getUsername: () => key });
  const player = t?.ownerPlayer;
  if (!player) return;
  const payload = {
    type: "state",
    game: "holdem_solo",
    balance: Currency.getBalance(player),
    state: SoloHoldem.serializeSoloHoldemFor(player),
  };
  if (extra) Object.assign(payload, extra);
  sendGambaPacket(player, payload);
}

function openSoloHoldem(player) {
  if (!isEnabled() || !player) return false;
  sendGambaPacket(player, {
    type: "open",
    game: "holdem_solo",
    minBet: Currency.MIN_BET,
    maxBet: Currency.MAX_BET,
    balance: Currency.getBalance(player),
    state: SoloHoldem.serializeSoloHoldemFor(player),
  });
  return true;
}

function openThreeCardPoker(player) {
  if (!isEnabled() || !player) return false;
  sendGambaPacket(player, {
    type: "open",
    game: "threecard",
    minBet: Currency.MIN_BET,
    maxBet: Currency.MAX_BET,
    balance: Currency.getBalance(player),
    state: Poker.serializeTcpSession(Poker.getTcpSession(player)),
  });
  return true;
}

function openDice(player) {
  if (!isEnabled() || !player) return false;
  sendGambaPacket(player, {
    type: "open",
    game: "dice",
    minBet: Currency.MIN_BET,
    maxBet: Currency.MAX_BET,
    balance: Currency.getBalance(player),
    state: {
      lastRoll: null,
      history: DiceFlower.getDiceHistory(player),
      message: "House Dice 55x2: roll 1–100, 55+ doubles your bet! (500K – 1B GP)",
    },
  });
  return true;
}

function openFlowerPoker(player) {
  if (!isEnabled() || !player) return false;
  const inv = player?.getInventory?.();
  const seeds = inv ? Math.max(0, Math.floor(Number(inv.getAmount?.(DiceFlower.MITHRIL_SEEDS_ID)) || 0)) : 0;
  sendGambaPacket(player, {
    type: "open",
    game: "flower_poker",
    minBet: Currency.MIN_BET,
    maxBet: Currency.MAX_BET,
    balance: Currency.getBalance(player),
    seeds,
    state: {
      lastRound: null,
      message: "Flower Poker vs House: 5 Mithril seeds per round. Ties replant automatically! Black/White = auto-win.",
    },
  });
  return true;
}

function openWheelCenterpiece(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!player) return false;
  try {
    const wheel = require("./ValWheelOfFortune.plugin.js");
    if (wheel?._test?.openWheel) {
      wheel._test.openWheel(player);
      return true;
    }
  } catch { /* ignore */ }
  player.sendMessage?.("<col=b8860b>[Wheel of Fortune]</col> Type ::wheel to spin the Daily Wheel of Fortune!");
  return true;
}

function handleCashierExchange(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!player) return false;
  const bal = Currency.getBalance(player);
  let res;
  if (bal.coins >= Currency.GP_PER_TOKEN) {
    res = Currency.exchangeCoinsToTokens(player);
    if (res.ok) {
      player.sendMessage?.(`<col=b8860b>[Casino Cashier]</col> Exchanged ${Currency.fmtGp(res.gpExchanged)} GP into ${res.tokens.toLocaleString("en-US")} Platinum tokens.`);
    } else {
      player.sendMessage?.("<col=ff0000>[Casino Cashier]</col> " + res.error);
    }
  } else {
    res = Currency.exchangeTokensToCoins(player);
    if (res.ok) {
      player.sendMessage?.(`<col=b8860b>[Casino Cashier]</col> Exchanged ${res.tokens.toLocaleString("en-US")} Platinum tokens into ${Currency.fmtGp(res.gpReceived)} GP.`);
    } else {
      player.sendMessage?.("<col=ff0000>[Casino Cashier]</col> " + res.error);
    }
  }
  return true;
}

function handleCashierBuySeeds(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!player) return false;
  const totalCost = SEED_PACK_QTY * SEED_PRICE_EACH;
  const inv = player.getInventory?.();
  if (!inv) return false;
  const hasStack = (Number(inv.getAmount?.(DiceFlower.MITHRIL_SEEDS_ID)) || 0) > 0;
  const freeSlots = typeof inv.getFreeSlots === "function" ? inv.getFreeSlots() : 28;
  if (!hasStack && freeSlots < 1) {
    player.sendMessage?.("<col=ff0000>[Casino Cashier]</col> Free an inventory slot to buy Mithril seeds.");
    return true;
  }
  const spend = Currency.deductBet(player, totalCost);
  if (!spend.ok) {
    player.sendMessage?.("<col=ff0000>[Casino Cashier]</col> " + spend.error);
    return true;
  }
  inv.adds(DiceFlower.MITHRIL_SEEDS_ID, SEED_PACK_QTY);
  player.sendMessage?.(`<col=b8860b>[Casino Cashier]</col> Purchased ${SEED_PACK_QTY} Mithril seeds for ${Currency.fmtGp(totalCost)} GP.`);
  return true;
}

function openCashier(player, extra = {}) {
  if (!isEnabled() || !player) return false;
  const inv = player.getInventory?.();
  const seeds = inv ? Math.max(0, Math.floor(Number(inv.getAmount?.(DiceFlower.MITHRIL_SEEDS_ID)) || 0)) : 0;
  sendGambaPacket(player, {
    type: extra.type || "open",
    game: "cashier",
    balance: Currency.getBalance(player),
    seeds,
    seedPrice: SEED_PRICE_EACH,
    maxSeedsPerBuy: MAX_CUSTOM_SEEDS_PER_BUY,
    ...extra,
  });
  return true;
}

function openChallengeBoard(player, extra = {}) {
  if (!isEnabled() || !player) return false;
  sendGambaPacket(player, {
    type: extra.type || "open",
    game: "challenge_board",
    minBet: Currency.MIN_BET,
    maxBet: Currency.MAX_BET,
    balance: Currency.getBalance(player),
    inZone: isInChallengeZone(player),
    listings: DiceFlower.listBoardChallenges(),
    ...extra,
  });
  return true;
}

function openSpectate(player) {
  if (!isEnabled() || !player) return false;
  spectateViewers.set(Currency.playerKey(player), player);
  Poker.holdemAddViewer(player);
  sendGambaPacket(player, {
    type: "open",
    game: "spectate",
    balance: Currency.getBalance(player),
    feed: spectateFeed.slice(0, MAX_SPECTATE_FEED),
    holdem: Poker.serializeHoldemFor(player),
  });
  return true;
}

function handleCashierCustomCoinsToPlat(player, rawTokens) {
  const tokens = Number(rawTokens);
  if (!Number.isSafeInteger(tokens) || tokens <= 0 || tokens > Currency.MAX_STACK) {
    return { ok: false, error: "Enter a whole positive number of Platinum tokens." };
  }
  const gpNeeded = tokens * Currency.GP_PER_TOKEN;
  if (!Number.isSafeInteger(gpNeeded) || gpNeeded > Currency.MAX_STACK) {
    return { ok: false, error: "Amount exceeds 32-bit coin stack limit (max 2,147,483 tokens at once)." };
  }
  const inv = player.getInventory?.();
  if (!inv) return { ok: false, error: "No inventory." };
  const coins = Number(inv.getAmount?.(Currency.COINS)) || 0;
  const curPlat = Number(inv.getAmount?.(Currency.PLATINUM_TOKEN)) || 0;
  if (coins < gpNeeded) {
    return { ok: false, error: `You need ${Currency.fmtGp(gpNeeded)} GP in coins (you have ${Currency.fmtGp(coins)} GP).` };
  }
  if (curPlat + tokens > Currency.MAX_STACK) {
    return { ok: false, error: "Platinum token stack would overflow 32-bit limit." };
  }
  const freeSlots = typeof inv.getFreeSlots === "function" ? inv.getFreeSlots() : 28;
  if (curPlat === 0 && coins > gpNeeded && freeSlots < 1) {
    return { ok: false, error: "Free 1 inventory slot for Platinum tokens." };
  }
  // Atomic deduct-then-add (no dupes)
  inv.delete(Currency.COINS, gpNeeded);
  inv.adds(Currency.PLATINUM_TOKEN, tokens);
  return { ok: true, message: `Exchanged ${Currency.fmtGp(gpNeeded)} GP into ${tokens.toLocaleString("en-US")} Platinum tokens.` };
}

function handleCashierCustomPlatToCoins(player, rawTokens) {
  const tokens = Number(rawTokens);
  if (!Number.isSafeInteger(tokens) || tokens <= 0 || tokens > Currency.MAX_STACK) {
    return { ok: false, error: "Enter a whole positive number of Platinum tokens." };
  }
  const gpOut = tokens * Currency.GP_PER_TOKEN;
  if (!Number.isSafeInteger(gpOut) || gpOut > Currency.MAX_STACK) {
    return { ok: false, error: "Coin payout would exceed 32-bit stack limit (max 2,147,483 tokens)." };
  }
  const inv = player.getInventory?.();
  if (!inv) return { ok: false, error: "No inventory." };
  const curPlat = Number(inv.getAmount?.(Currency.PLATINUM_TOKEN)) || 0;
  const curCoins = Number(inv.getAmount?.(Currency.COINS)) || 0;
  if (curPlat < tokens) {
    return { ok: false, error: `You only have ${curPlat.toLocaleString("en-US")} Platinum tokens.` };
  }
  if (curCoins + gpOut > Currency.MAX_STACK) {
    const maxTokens = Math.floor((Currency.MAX_STACK - curCoins) / Currency.GP_PER_TOKEN);
    return { ok: false, error: `Coins would exceed 2.14B stack cap (max ${maxTokens.toLocaleString("en-US")} tokens right now).` };
  }
  const freeSlots = typeof inv.getFreeSlots === "function" ? inv.getFreeSlots() : 28;
  if (curCoins === 0 && curPlat > tokens && freeSlots < 1) {
    return { ok: false, error: "Free 1 inventory slot for coins." };
  }
  inv.delete(Currency.PLATINUM_TOKEN, tokens);
  inv.adds(Currency.COINS, gpOut);
  return { ok: true, message: `Exchanged ${tokens.toLocaleString("en-US")} Platinum tokens into ${Currency.fmtGp(gpOut)} GP.` };
}

function handleCashierCustomBuySeeds(player, rawQty) {
  const qty = Number(rawQty);
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty > MAX_CUSTOM_SEEDS_PER_BUY) {
    return { ok: false, error: `Seed quantity must be a whole number between 1 and ${MAX_CUSTOM_SEEDS_PER_BUY.toLocaleString("en-US")}.` };
  }
  const totalCost = qty * SEED_PRICE_EACH;
  const inv = player.getInventory?.();
  if (!inv) return { ok: false, error: "No inventory." };
  const curSeeds = Number(inv.getAmount?.(DiceFlower.MITHRIL_SEEDS_ID)) || 0;
  if (curSeeds + qty > Currency.MAX_STACK) {
    return { ok: false, error: "Mithril seed stack would overflow." };
  }
  const freeSlots = typeof inv.getFreeSlots === "function" ? inv.getFreeSlots() : 28;
  if (curSeeds === 0 && freeSlots < 1) {
    return { ok: false, error: "Free 1 inventory slot to buy Mithril seeds." };
  }
  const spend = Currency.deductBet(player, totalCost);
  if (!spend.ok) return spend;
  inv.adds(DiceFlower.MITHRIL_SEEDS_ID, qty);
  return { ok: true, message: `Purchased ${qty.toLocaleString("en-US")} Mithril seeds for ${Currency.fmtGp(totalCost)} GP.` };
}

function handleCashierTalk(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!player) return false;
  openCashier(player);
  return true;
}

// ---- Plugin Message Handler (channel "val-gamba") ----

function findOnlinePlayerByName(name) {
  const targetLower = String(name || "").trim().toLowerCase();
  if (!targetLower) return null;
  const players = api?.core?.World?.getPlayers?.();
  if (!players) return null;
  for (const p of Array.from(players)) {
    if (!p) continue;
    const u = String(p.getUsername?.() ?? p.getName?.() ?? "").toLowerCase();
    if (u === targetLower) return p;
  }
  return null;
}

function onPluginMessage(event) {
  if (!event || event.channel !== CHANNEL) return;
  event.handled = true;
  const player = event.player;
  if (!player) return;

  if (!isEnabled()) {
    sendGambaPacket(player, { type: "close", error: "Emir's Arena Casino is currently disabled." });
    return;
  }

  const data = event.data || {};
  const action = String(data.action ?? "");

  if (action === "close") {
    const t = Poker.getHoldemTable();
    t.viewers.delete(Currency.playerKey(player));
    spectateViewers.delete(Currency.playerKey(player));
    sendGambaPacket(player, { type: "close" });
    return;
  }

  // --- Shared Stats, History (player/admin), Personal Limits, Pause & Mute ---
  if (action === "set_mute") {
    Stats.setMuted(player, Boolean(data.muted));
    sendGambaPacket(player, { type: "profile", balance: Currency.getBalance(player) });
    return;
  }
  if (action === "set_loss_limit") {
    const res = Stats.setDailyLossLimit(player, data.limitGp);
    sendGambaPacket(player, { type: "profile", balance: Currency.getBalance(player), ...(res.ok ? { notice: res.dailyLossLimitGp > 0 ? `Daily loss limit set to ${Currency.fmtGp(res.dailyLossLimitGp)} GP.` : "Daily loss limit disabled." } : { error: res.error }) });
    return;
  }
  if (action === "set_pause") {
    const res = Stats.setSelfPause(player, data.minutes);
    sendGambaPacket(player, { type: "profile", balance: Currency.getBalance(player), ...(res.ok ? { notice: `Self-pause activated for ${data.minutes} minute(s).` } : { error: res.error }) });
    return;
  }
  if (action === "stats_history") {
    const scope = data.scope === "admin" ? "admin" : "self";
    const res = Stats.getHistoryFor(player, { scope });
    sendGambaPacket(player, {
      type: "history",
      balance: Currency.getBalance(player),
      ...(res.ok ? { history: res } : { error: res.error }),
    });
    return;
  }

  if (!isInCasino(player)) {
    sendGambaPacket(player, { type: "close", error: "You walked too far from Emir's Arena Casino." });
    return;
  }

  // --- Quick mode switchers so solo modes are 1 click away ---
  if (action === "he_open") { openHoldem(player); return; }
  if (action === "hes_open") { openSoloHoldem(player); return; }
  if (action === "tcp_open") { openThreeCardPoker(player); return; }
  if (action === "dice_open") { openDice(player); return; }
  if (action === "fp_open") { openFlowerPoker(player); return; }
  if (action === "cashier_open") { openCashier(player); return; }

  // --- Texas Hold'em vs Computer (Private Solo Table) ---
  if (action.startsWith("hes_")) {
    let res = { ok: true };
    if (action === "hes_sync") res = { ok: true };
    else if (action === "hes_join") res = SoloHoldem.soloJoin(player, data.buyIn, data.botCount);
    else if (action === "hes_leave") res = SoloHoldem.soloLeave(player);
    else if (action === "hes_deal") res = SoloHoldem.soloStartHand(player);
    else if (action === "hes_fold") res = SoloHoldem.soloAction(player, "fold");
    else if (action === "hes_check") res = SoloHoldem.soloAction(player, "check");
    else if (action === "hes_call") res = SoloHoldem.soloAction(player, "call");
    else if (action === "hes_raise") res = SoloHoldem.soloAction(player, "raise", data.amount);
    else if (action === "hes_allin") res = SoloHoldem.soloAction(player, "allin");
    else res = { ok: false, error: "Unknown Solo Hold'em action." };

    sendGambaPacket(player, {
      type: "state",
      game: "holdem_solo",
      balance: Currency.getBalance(player),
      state: SoloHoldem.serializeSoloHoldemFor(player),
      ...(res.ok ? {} : { error: res.error }),
    });
    return;
  }

  // --- Texas Hold'em PvP ---
  if (action.startsWith("he_")) {
    Poker.holdemAddViewer(player);
    let res = { ok: true };
    const prevPhase = Poker.getHoldemTable().phase;
    if (action === "he_sync") res = { ok: true };
    else if (action === "he_join") res = Poker.holdemJoin(player, data.buyIn, data.seat);
    else if (action === "he_leave") res = Poker.holdemLeave(player);
    else if (action === "he_deal") res = Poker.holdemStartHand();
    else if (action === "he_fold") res = Poker.holdemAction(player, "fold");
    else if (action === "he_check") res = Poker.holdemAction(player, "check");
    else if (action === "he_call") res = Poker.holdemAction(player, "call");
    else if (action === "he_raise") res = Poker.holdemAction(player, "raise", data.amount);
    else if (action === "he_allin") res = Poker.holdemAction(player, "allin");
    else res = { ok: false, error: "Unknown Hold'em action." };

    const tAfter = Poker.getHoldemTable();
    // History is recorded inside Hold'em settlement. Spectate feed still follows winners.
    if (prevPhase !== "showdown" && tAfter.phase === "showdown" && Array.isArray(tAfter.winners) && tAfter.winners.length > 0) {
      for (const w of tAfter.winners) {
        const winAmt = Number(w.amount || 0);
        pushSpectateEvent({
          game: "Hold'em",
          winner: w.name,
          amount: winAmt,
          summary: `${w.name} won ${Currency.fmtGp(winAmt)} GP${w.handName ? ` with ${w.handName}` : ""}`,
        });
      }
    }

    const extra = new Map();
    if (!res.ok) extra.set(Currency.playerKey(player), { error: res.error });
    holdemBroadcast(extra);
    return;
  }

  // --- Three Card Poker vs House ---
  if (action.startsWith("tcp_")) {
    let res;
    if (action === "tcp_deal") {
      res = Poker.tcpDeal(player, data.ante, data.pairPlus || 0);
    } else if (action === "tcp_play") {
      res = Poker.tcpPlay(player);
    } else if (action === "tcp_fold") {
      res = Poker.tcpFold(player);
    } else {
      res = { ok: false, error: "Unknown Three Card Poker action." };
    }

    // History is recorded inside Three Card Poker settlement (play, fold, logout).

    sendGambaPacket(player, {
      type: "state",
      game: "threecard",
      balance: Currency.getBalance(player),
      state: res.ok ? res.state : Poker.serializeTcpSession(Poker.getTcpSession(player)),
      ...(res.ok ? {} : { error: res.error }),
    });
    return;
  }

  // --- House Dice 55x2 ---
  if (action === "dice_roll") {
    const res = DiceFlower.playHouseDice(player, data.bet);
    if (res.ok && res.result) {
      playSoundIfUnmuted(player, SOUND_DICE_ROLL);
      Stats.recordRound(player, {
        game: "house_dice",
        wager: res.result.bet,
        payout: res.result.payout,
        summary: `Roll ${res.result.roll} (${res.result.win ? "Win" : "Loss"})`,
      });
      if (res.result.win) {
        celebrateWin(player, res.result.payout - res.result.bet, res.result.bet, `Won ${Currency.fmtGp(res.result.payout)} GP! (Roll ${res.result.roll})`);
      }
      pushSpectateEvent({
        game: "House Dice",
        winner: res.result.win ? String(player.getUsername?.() ?? "Player") : "House",
        amount: res.result.win ? res.result.payout : res.result.bet,
        summary: `${player.getUsername?.() ?? "Player"} rolled ${res.result.roll} (${res.result.win ? `+${Currency.fmtGp(res.result.payout - res.result.bet)} GP` : "Loss"})`,
      });
    }
    sendGambaPacket(player, {
      type: "state",
      game: "dice",
      balance: Currency.getBalance(player),
      state: res.ok
        ? { lastRoll: res.result, history: res.history, message: res.result.message }
        : { lastRoll: null, history: DiceFlower.getDiceHistory(player), message: res.error },
      ...(res.ok ? {} : { error: res.error }),
    });
    return;
  }

  // --- Flower Poker vs House ---
  if (action === "fp_play") {
    const res = DiceFlower.playHouseFlowerPoker(player, data.bet, { core: api?.core });
    if (res.ok && res.result) {
      Stats.recordRound(player, {
        game: "house_flower_poker",
        wager: res.result.bet,
        payout: res.result.payout,
        summary: `${res.result.playerHand?.name || ""} vs ${res.result.houseHand?.name || ""} (${res.result.outcome})`,
      });
      if (res.result.outcome === "win") {
        celebrateWin(player, res.result.payout - res.result.bet, res.result.bet, `Won ${Currency.fmtGp(res.result.payout)} GP! (${res.result.playerHand?.name})`);
      }
      pushSpectateEvent({
        game: "Flower Poker",
        winner: res.result.outcome === "win" ? String(player.getUsername?.() ?? "Player") : "House",
        amount: res.result.outcome === "win" ? res.result.payout : res.result.bet,
        summary: `${player.getUsername?.() ?? "Player"} (${res.result.playerHand?.name}) vs House (${res.result.houseHand?.name})`,
      });
    }
    const inv = player?.getInventory?.();
    const seeds = inv ? Math.max(0, Math.floor(Number(inv.getAmount?.(DiceFlower.MITHRIL_SEEDS_ID)) || 0)) : 0;
    sendGambaPacket(player, {
      type: "state",
      game: "flower_poker",
      balance: Currency.getBalance(player),
      seeds,
      state: res.ok
        ? { lastRound: res.result, message: res.result.message }
        : { lastRound: null, message: res.error },
      ...(res.ok ? {} : { error: res.error }),
    });
    return;
  }

  // --- Better Cashier Actions ---
  if (action === "cashier_open") {
    openCashier(player);
    return;
  }
  if (action === "cashier_coins_to_plat") {
    const res = handleCashierCustomCoinsToPlat(player, data.tokens);
    openCashier(player, { type: "state", ...(res.ok ? { notice: res.message } : { error: res.error }) });
    return;
  }
  if (action === "cashier_plat_to_coins") {
    const res = handleCashierCustomPlatToCoins(player, data.tokens);
    openCashier(player, { type: "state", ...(res.ok ? { notice: res.message } : { error: res.error }) });
    return;
  }
  if (action === "cashier_buy_seeds") {
    const res = handleCashierCustomBuySeeds(player, data.qty);
    openCashier(player, { type: "state", ...(res.ok ? { notice: res.message } : { error: res.error }) });
    return;
  }
  if (action === "cashier_claim_pending") {
    EscrowLedger.deliverTo(player);
    const res = Currency.claimPendingGp(player);
    openCashier(player, {
      type: "state",
      ...(res.ok
        ? { notice: `Claimed ${Currency.fmtGp(res.claimed)} GP!${res.remaining > 0 ? ` (${Currency.fmtGp(res.remaining)} GP still pending)` : ""}` }
        : { error: res.error }),
    });
    return;
  }

  // --- Spectate ---
  if (action === "spectate_open") {
    openSpectate(player);
    return;
  }

  // --- Open Challenge Board ---
  if (action === "board_open") {
    openChallengeBoard(player);
    return;
  }
  if (action === "board_post") {
    const lim = Stats.checkCanWager(player, data.bet);
    const res = lim.ok
      ? DiceFlower.postBoardChallenge(player, { game: data.game, bet: data.bet, inZoneCheck: isInChallengeZone })
      : lim;
    openChallengeBoard(player, { type: "state", ...(res.ok ? { notice: "Open challenge posted!" } : { error: res.error }) });
    return;
  }
  if (action === "board_cancel") {
    const res = DiceFlower.cancelBoardChallenge(player, data.listingId);
    openChallengeBoard(player, { type: "state", ...(res.ok ? { notice: "Open challenge cancelled & refunded." } : { error: res.error }) });
    return;
  }
  if (action === "board_accept") {
    const listing = DiceFlower.listBoardChallenges().find((l) => l.id === Number(data.listingId));
    const lim = listing ? Stats.checkCanWager(player, listing.bet) : { ok: true };
    const res = lim.ok
      ? DiceFlower.acceptBoardChallenge(player, data.listingId, { inZoneCheck: isInChallengeZone, core: api?.core })
      : lim;
    if (!res.ok) {
      openChallengeBoard(player, { type: "state", error: res.error });
      return;
    }
    const ch = res.challenge;
    const serialized = DiceFlower.serializeChallenge(ch);
    const r = ch.result;
    const winner = r.winnerKey === ch.challengerKey ? ch.challenger : ch.target;
    const loser = winner === ch.challenger ? ch.target : ch.challenger;
    if (ch.game === "dice") {
      playSoundIfUnmuted(ch.challenger, SOUND_DICE_ROLL);
      playSoundIfUnmuted(ch.target, SOUND_DICE_ROLL);
    }
    Stats.recordRound(winner, { game: ch.game === "dice" ? "pvp_dice" : "pvp_flower_poker", wager: ch.bet, payout: r.pot, summary: r.message, isPvp: true });
    Stats.recordRound(loser, { game: ch.game === "dice" ? "pvp_dice" : "pvp_flower_poker", wager: ch.bet, payout: 0, summary: r.message, isPvp: true });
    celebrateWin(winner, ch.bet, ch.bet, `Won ${Currency.fmtGp(r.pot)} GP!`);
    pushSpectateEvent({ game: ch.game === "dice" ? "PvP Dice" : "PvP Flower Poker", winner: r.winnerName, amount: r.pot, summary: r.message });
    sendGambaPacket(ch.challenger, { type: "state", game: "challenge_result", balance: Currency.getBalance(ch.challenger), challenge: serialized });
    sendGambaPacket(ch.target, { type: "state", game: "challenge_result", balance: Currency.getBalance(ch.target), challenge: serialized });
    return;
  }

  // --- PvP Challenge (Arena-Only) ---
  if (action === "challenge_create") {
    const target = data._target || findOnlinePlayerByName(data.targetName);
    if (!target) {
      sendGambaPacket(player, { type: "error", error: "Target player not found online." });
      return;
    }
    const lim = Stats.checkCanWager(player, data.bet);
    if (!lim.ok) {
      sendGambaPacket(player, { type: "error", error: lim.error });
      return;
    }
    const res = DiceFlower.createChallenge(player, target, {
      game: data.game,
      bet: data.bet,
      inZoneCheck: isInChallengeZone,
    });
    if (!res.ok) {
      sendGambaPacket(player, { type: "error", error: res.error });
      return;
    }
    const serialized = DiceFlower.serializeChallenge(res.challenge);
    sendGambaPacket(player, {
      type: "open",
      game: "challenge_pending",
      balance: Currency.getBalance(player),
      challenge: serialized,
      role: "challenger",
    });
    sendGambaPacket(target, {
      type: "open",
      game: "challenge_pending",
      balance: Currency.getBalance(target),
      challenge: serialized,
      role: "target",
    });
    return;
  }

  if (action === "challenge_accept") {
    const existingCh = DiceFlower.getActiveChallenges().find((c) => c.id === Number(data.challengeId));
    if (existingCh) {
      const lim = Stats.checkCanWager(player, existingCh.bet);
      if (!lim.ok) {
        sendGambaPacket(player, { type: "error", error: lim.error });
        return;
      }
    }
    const res = DiceFlower.acceptChallenge(player, data.challengeId, {
      inZoneCheck: isInChallengeZone,
      core: api?.core,
    });
    if (!res.ok) {
      sendGambaPacket(player, { type: "error", error: res.error });
      return;
    }
    if (res.resolved) {
      const ch = res.challenge;
      const r = ch.result;
      const winner = r.winnerKey === ch.challengerKey ? ch.challenger : ch.target;
      const loser = winner === ch.challenger ? ch.target : ch.challenger;
      if (ch.game === "dice") {
        playSoundIfUnmuted(ch.challenger, SOUND_DICE_ROLL);
        playSoundIfUnmuted(ch.target, SOUND_DICE_ROLL);
      }
      Stats.recordRound(winner, { game: ch.game === "dice" ? "pvp_dice" : "pvp_flower_poker", wager: ch.bet, payout: r.pot, summary: r.message, isPvp: true });
      Stats.recordRound(loser, { game: ch.game === "dice" ? "pvp_dice" : "pvp_flower_poker", wager: ch.bet, payout: 0, summary: r.message, isPvp: true });
      celebrateWin(winner, ch.bet, ch.bet, `Won ${Currency.fmtGp(r.pot)} GP!`);
      pushSpectateEvent({ game: ch.game === "dice" ? "PvP Dice" : "PvP Flower Poker", winner: r.winnerName, amount: r.pot, summary: r.message });
      const serialized = DiceFlower.serializeChallenge(ch);
      sendGambaPacket(ch.challenger, {
        type: "state",
        game: "challenge_result",
        balance: Currency.getBalance(ch.challenger),
        challenge: serialized,
      });
      sendGambaPacket(ch.target, {
        type: "state",
        game: "challenge_result",
        balance: Currency.getBalance(ch.target),
        challenge: serialized,
      });
    }
    return;
  }

  if (action === "challenge_decline") {
    const res = DiceFlower.declineChallenge(player, data.challengeId);
    if (res.ok && res.challenge) {
      notifyChallengeCancelled(res.challenge, "Challenge declined.");
    }
    return;
  }
}

function onPlayerLogout(event) {
  const player = event?.player ?? event;
  if (!player) return;
  setChallengeOption(player, false);
  spectateViewers.delete(Currency.playerKey(player));
  Stats.clearSession(player);
  const cancelled = DiceFlower.cancelChallengesFor(player, "Opponent logged out.");
  for (const c of cancelled) notifyChallengeCancelled(c.challenge, c.reason);
  DiceFlower.cancelBoardChallengesFor(player, "Poster logged out.");
  Poker.holdemLeave(player, { isLogout: true });
  SoloHoldem.soloLogout(player);
  Poker.tcpLogout(player);
  holdemBroadcast();
}

function onStartup() {
  EscrowLedger.recoverOnStartup();
  syncTeleportDestination();
  clearAreaAndSpawnCasino(api?.core);
}

function onShutdown() {
  Poker.refundAllHoldemEscrow();
  SoloHoldem.refundAllSoloHoldemEscrow();
  DiceFlower.refundAllBoardEscrow();
  DiceFlower.despawnAllFlowers();
  EscrowLedger.sync();
}

module.exports = {
  name: "ValGambaArena",
  description: "Emir's Arena Casino: clears beds/clutter, spawns Poker (Hold'em + Three Card Poker), Blackjack, Roulette, Dice, Flower Poker, Wheel of Fortune centerpiece, Cashier NPC, teleports, and arena-only PvP Challenge zone.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Emir's Arena Casino (Gamba Update)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Moves the casino into Emir's Arena lobby with Poker, Blackjack, Roulette, Dice, Flower Poker, Wheel of Fortune, Cashier NPC, ::casino, Edgeville portal, and Challenge zone.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    Poker.setHoldemBroadcastHook(() => holdemBroadcast());
    SoloHoldem.setSoloBroadcastHook((ownerKey) => soloHoldemBroadcast(ownerKey));
    SoloHoldem.onSettlement((evt) => {
      if (!evt || !evt.player) return;
      const wager = Number(evt.wager) || 0;
      const payout = Number(evt.payout) || 0;
      if (payout > wager) {
        celebrateWin(evt.player, payout - wager, wager, `Won ${Currency.fmtGp(payout - wager)} GP profit!`);
      }
    });
  Poker.onSettlement((evt) => {
    if (!evt || !evt.player) return;
    const wager = Number(evt.wager) || 0;
    const payout = Number(evt.payout) || 0;
    if (payout > wager) {
      celebrateWin(evt.player, payout - wager, wager, `Won ${Currency.fmtGp(payout - wager)} GP profit!`);
    }
  });
    pluginApi.onServerStartup(onStartup);
    if (typeof pluginApi.onServerShutdown === "function") {
      pluginApi.onServerShutdown(onShutdown);
    }
    pluginApi.onCanSpawnNpc(canSpawnNpc);
    pluginApi.onPlayerLogout((e) => { onPlayerLogout(e); EscrowLedger.sync(); });
    if (typeof pluginApi.onPlayerLogin === "function") {
      pluginApi.onPlayerLogin((e) => { const p = e?.player ?? e; EscrowLedger.deliverTo(p); syncChallengeOption(p); });
    }
    if (typeof pluginApi.onPlayerTick === "function") {
      pluginApi.onPlayerTick((e) => syncChallengeOption(e?.player ?? e));
    }
    pluginApi.onCustomEvent("player:option-route", routeChallengeOption);
    pluginApi.onCustomEvent("network:plugin-message", (e) => { onPluginMessage(e); EscrowLedger.sync(); });
    pluginApi.persistAttribute?.(EscrowLedger.RECEIPTS_ATTR, []);
    EscrowLedger.setPlayerLookup((name) => findOnlinePlayerByName(name));

    pluginApi.registerCommand(
      "casino",
      onCasinoCommand,
      pluginApi.core?.PlayerRights?.NONE,
      "Teleport to Emir's Arena Casino (::casino | ::casino claim | ::casino flower)"
    );

    pluginApi.onObjectInteraction("Poker Table", {
      "Play-Holdem": (e) => openHoldem(e?.player),
      "Holdem-vs-Bot": (e) => openSoloHoldem(e?.player),
      "Three-Card-Poker": (e) => openThreeCardPoker(e?.player),
      Rules: (e) => {
        if (!isEnabled()) return false;
        e?.player?.sendMessage?.("<col=b8860b>[Emir's Arena — Poker Table]</col> Hold'em PvP or Solo vs Computer: 500K/1M blinds, 500K–1B buy-in, server escrow & side pots. Three Card Poker: Ante + Pair Plus (500K–1B), Dealer qualifies Q+.");
        return true;
      },
    });

    pluginApi.onObjectInteraction("Dice Table", {
      "Play-Dice": (e) => openDice(e?.player),
      "Flower-Poker": (e) => openFlowerPoker(e?.player),
      Rules: (e) => {
        if (!isEnabled()) return false;
        e?.player?.sendMessage?.("<col=b8860b>[Emir's Arena — Dice Table]</col> House Dice 55x2: roll 1–100, 55+ doubles your bet (500K–1B GP). For PvP Dice, right-click 'Challenge' in the front courtyard!");
        return true;
      },
    });

    pluginApi.onObjectInteraction("Wheel of Fortune", {
      "Spin-Wheel": openWheelCenterpiece,
      Status: openWheelCenterpiece,
    });

    pluginApi.onObjectInteraction("Casino Portal", {
      "Enter-Casino": (e) => teleportToCasino(e?.player),
    });

    pluginApi.onNpcInteraction("Casino Cashier", {
      "Talk-to": handleCashierTalk,
      "Exchange-Tokens": handleCashierExchange,
      "Buy-Seeds": handleCashierBuySeeds,
    });

    const openEdgeville = (game, player) => {
      if (!isEnabled() || !player) return false;
      try {
        const Edge = require("./ValEdgevilleCasino.plugin.js");
        if (game === "blackjack") return Edge._test?.openBlackjack ? Edge._test.openBlackjack(player) : false;
        if (game === "roulette") return Edge._test?.openRoulette ? Edge._test.openRoulette(player) : false;
      } catch { /* ignore */ }
      return false;
    };

    pluginApi.onNpcInteraction("Poker Dealer", {
      "Deal-Holdem": (e) => openHoldem(e?.player),
      "Holdem-vs-Bot": (e) => openSoloHoldem(e?.player),
      "Deal-Three-Card": (e) => openThreeCardPoker(e?.player),
      Spectate: (e) => openSpectate(e?.player),
    });

    pluginApi.onNpcInteraction("Blackjack Dealer", {
      "Play-Blackjack": (e) => openEdgeville("blackjack", e?.player),
    });

    pluginApi.onNpcInteraction("Roulette Croupier", {
      "Play-Roulette": (e) => openEdgeville("roulette", e?.player),
    });

    pluginApi.onNpcInteraction("Dice Host", {
      "Play-Dice": (e) => openDice(e?.player),
      "Play-Flower-Poker": (e) => openFlowerPoker(e?.player),
      "Challenge-Board": (e) => openChallengeBoard(e?.player),
    });
  },
  _test: {
    SWITCH,
    CHANNEL,
    CASINO_LANDING,
    CASINO_BOUNDS,
    RIGHT_WING,
    LEFT_WING,
    CENTER_HALL,
    CHALLENGE_ZONE,
    CENTER_HALL_REMOVE_IDS,
    INTERIOR_CLEANUP_IDS,
    INTERIOR_CLEANUP_BOX,
    COURTYARD_BANNER_SPOTS,
    CLEARED_NPC_IDS,
    CASINO_NPC_IDS,
    POKER_DEALER_NPC_ID,
    BLACKJACK_DEALER_NPC_ID,
    ROULETTE_CROUPIER_NPC_ID,
    DICE_HOST_NPC_ID,
    DEALER_SPAWNS,
    POKER_TABLE_ID,
    BLACKJACK_TABLE_ID,
    ROULETTE_TABLE_ID,
    DICE_TABLE_ID,
    WHEEL_OBJECT_ID,
    EDGEVILLE_PORTAL_ID,
    CASHIER_NPC_ID,
    SPAWN_OBJECTS,
    CASHIER_SPAWN,
    TELEPORT_DESTINATION,
    Currency,
    Poker,
    SoloHoldem,
    DiceFlower,
    Stats,
    openCashier,
    openChallengeBoard,
    openSpectate,
    handleCashierCustomCoinsToPlat,
    handleCashierCustomPlatToCoins,
    handleCashierCustomBuySeeds,
    isEnabled,
    isInCasino,
    isInChallengeZone,
    canSpawnNpc,
    clearAreaAndSpawnCasino,
    syncTeleportDestination,
    syncChallengeOption,
    setChallengeOption,
    routeChallengeOption,
    teleportToCasino,
    onCasinoCommand,
    openHoldem,
    openSoloHoldem,
    openThreeCardPoker,
    openDice,
    openFlowerPoker,
    handleCashierExchange,
    handleCashierBuySeeds,
    onPluginMessage,
    onPlayerLogout,
    onShutdown,
    setApi: (v) => { api = v; },
    isChallengeOptionActive: (p) => challengeOptionActive.has(p),
  },
};
