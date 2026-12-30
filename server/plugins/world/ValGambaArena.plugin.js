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
 *   removed; Dice Table (65011) and Casino Cashier NPC (50050, GP <-> Platinum tokens + Mithril seeds).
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
const DiceFlower = require("./gamba/DiceAndFlowerEngine");
const EscrowLedger = require("./gamba/EscrowLedger");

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
// Yellow banner stands in front courtyard just outside entrance
const COURTYARD_BANNER_SPOTS = Object.freeze([
  { id: 44827, x: 3353, y: 3267, z: 0 },
  { id: 44827, x: 3385, y: 3266, z: 0 },
]);

// Hospital / Duel lobby NPCs cleared from the casino interior
const CLEARED_NPC_IDS = new Set([3341, 3342, 3343, 3344, 3345, 11672, 11673]);

// Custom Loc & NPC IDs
const POKER_TABLE_ID = 65010;
const BLACKJACK_TABLE_ID = 65002;
const ROULETTE_TABLE_ID = 65003;
const DICE_TABLE_ID = 65011;
const WHEEL_OBJECT_ID = 65012;
const EDGEVILLE_PORTAL_ID = 65013;
const CASHIER_NPC_ID = 50050;

const SPAWN_OBJECTS = Object.freeze([
  // Right (east) wing: Poker, Blackjack, Roulette
  { id: POKER_TABLE_ID,      name: "Poker Table",      x: 3376, y: 3277, z: 0, type: 10, face: 0 },
  { id: BLACKJACK_TABLE_ID,  name: "Blackjack Table",  x: 3376, y: 3273, z: 0, type: 10, face: 0 },
  { id: ROULETTE_TABLE_ID,   name: "Roulette Table",   x: 3376, y: 3269, z: 0, type: 10, face: 0 },
  // Left (west) wing: Dice Table
  { id: DICE_TABLE_ID,       name: "Dice Table",       x: 3357, y: 3274, z: 0, type: 10, face: 0 },
  // Front courtyard centerpiece: Wheel of Fortune
  { id: WHEEL_OBJECT_ID,     name: "Wheel of Fortune", x: 3367, y: 3265, z: 0, type: 10, face: 0 },
  // Edgeville teleporter just outside Doris's house
  { id: EDGEVILLE_PORTAL_ID, name: "Casino Portal",    x: 3080, y: 3498, z: 0, type: 10, face: 0 },
]);

const CASHIER_SPAWN = Object.freeze({ id: CASHIER_NPC_ID, x: 3357, y: 3270, z: 0 });
const SEED_PACK_QTY = 25;
const SEED_PRICE_EACH = 1_000;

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

function sendGambaPacket(player, payload) {
  const encode = getEncodePluginMessage();
  const session = player?.getSession?.();
  if (encode && session?.sendClientPacket) {
    session.sendClientPacket(encode(CHANNEL, payload));
    return true;
  }
  if (typeof player?._onGambaPacket === "function") {
    player._onGambaPacket(payload);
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
  const id = typeof npc?.getId === "function" ? npc.getId() : npc?.id;
  if (id === CASHIER_NPC_ID) return true;
  const pos = coordsOf(npc?.getSpawnPosition?.() ?? npc?.getLocation?.() ?? event?.location);
  if (!pos) return true;
  if (CLEARED_NPC_IDS.has(id) && isInCasino(pos)) return false;
  if (inBox(pos, LEFT_WING) || inBox(pos, RIGHT_WING)) return false;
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

    // 3. Remove the two yellow banner stands (44827) in the front courtyard just outside the entrance
    for (const spot of COURTYARD_BANNER_SPOTS) {
      const list = [...(MapObjects.getObjectsAt(new Location(spot.x, spot.y, spot.z), null) || [])];
      for (const obj of list) {
        if (!obj || obj.getId() !== spot.id) continue;
        removeObjectCleanly(core, obj);
        clearedObjects++;
      }
    }
  }

  // Clear hospital/duel lobby NPCs inside casino wings
  let clearedNpcs = 0;
  const npcs = World?.getNpcs?.();
  if (npcs) {
    for (const npc of Array.from(npcs)) {
      if (!npc) continue;
      const id = npc.getId?.();
      if (id === CASHIER_NPC_ID) continue;
      const pos = coordsOf(npc.getSpawnPosition?.() ?? npc.getLocation?.());
      if (pos && ((CLEARED_NPC_IDS.has(id) && isInCasino(pos)) || inBox(pos, LEFT_WING) || inBox(pos, RIGHT_WING))) {
        npcs.remove(npc);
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

  // Spawn Casino Cashier NPC in Left Wing
  let spawnedCashier = false;
  if (NPC && Location && World) {
    const already = Array.from(World.getNpcs?.() || []).some((n) => n && n.getId?.() === CASHIER_NPC_ID);
    if (!already) {
      const cashier = new NPC(CASHIER_NPC_ID, new Location(CASHIER_SPAWN.x, CASHIER_SPAWN.y, CASHIER_SPAWN.z));
      if (cashier.getMovementCoordinator?.()?.setRadius) {
        cashier.getMovementCoordinator().setRadius(0);
      }
      const q = World.getAddNPCQueue?.();
      if (typeof q?.push === "function") q.push(cashier);
      else if (typeof q?.add === "function") q.add(cashier);
      else if (typeof World.getNpcs?.()?.add === "function") World.getNpcs().add(cashier);
      spawnedCashier = true;
    }
  }

  return { clearedObjects, clearedNpcs, spawnedObjects, spawnedCashier };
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
  player.sendMessage?.("<col=b8860b>[Emir's Arena Casino]</col> Welcome! East wing: Poker, Blackjack & Roulette. West wing: Dice & Cashier. Courtyard: Wheel of Fortune, Flower Poker & PvP Challenge Zone.");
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

function handleCashierTalk(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!player) return false;
  const pending = Currency.getPendingGp(player);
  player.sendMessage?.("<col=b8860b>[Casino Cashier]</col> Right-click 'Exchange-Tokens' to swap Coins <-> Platinum tokens, or 'Buy-Seeds' for 25 Mithril seeds (25K GP).");
  if (pending > 0) {
    player.sendMessage?.(`<col=ff7000>[Casino Cashier]</col> You have ${Currency.fmtGp(pending)} GP waiting to claim! Type ::casino claim.`);
  }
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
    sendGambaPacket(player, { type: "close" });
    return;
  }

  if (!isInCasino(player)) {
    sendGambaPacket(player, { type: "close", error: "You walked too far from Emir's Arena Casino." });
    return;
  }

  // --- Texas Hold'em PvP ---
  if (action.startsWith("he_")) {
    Poker.holdemAddViewer(player);
    let res = { ok: true };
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

    const extra = new Map();
    if (!res.ok) extra.set(Currency.playerKey(player), { error: res.error });
    holdemBroadcast(extra);
    return;
  }

  // --- Three Card Poker vs House ---
  if (action.startsWith("tcp_")) {
    let res;
    if (action === "tcp_deal") res = Poker.tcpDeal(player, data.ante, data.pairPlus || 0);
    else if (action === "tcp_play") res = Poker.tcpPlay(player);
    else if (action === "tcp_fold") res = Poker.tcpFold(player);
    else res = { ok: false, error: "Unknown Three Card Poker action." };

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

  // --- PvP Challenge (Arena-Only) ---
  if (action === "challenge_create") {
    const target = data._target || findOnlinePlayerByName(data.targetName);
    if (!target) {
      sendGambaPacket(player, { type: "error", error: "Target player not found online." });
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
  const cancelled = DiceFlower.cancelChallengesFor(player, "Opponent logged out.");
  for (const c of cancelled) notifyChallengeCancelled(c.challenge, c.reason);
  Poker.holdemLeave(player, { isLogout: true });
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
      "Three-Card-Poker": (e) => openThreeCardPoker(e?.player),
      Rules: (e) => {
        if (!isEnabled()) return false;
        e?.player?.sendMessage?.("<col=b8860b>[Emir's Arena — Poker Table]</col> Hold'em PvP: 500K/1M blinds, 500K–1B buy-in, server escrow & side pots. Three Card Poker: Ante + Pair Plus (500K–1B), Dealer qualifies Q+.");
        return true;
      },
    });

    pluginApi.onObjectInteraction("Dice Table", {
      "Play-Dice": (e) => openDice(e?.player),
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
    COURTYARD_BANNER_SPOTS,
    CLEARED_NPC_IDS,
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
    DiceFlower,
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
