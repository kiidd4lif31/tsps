"use strict";

/**
 * Val: Edgeville Safe 1v1 PK Practice Ring.
 *
 * Replaces Doris's house / the old Edgeville gambling house (west of Edgeville bank:
 * x=3076..3082, y=3488..3497, z=0 and its z=1 roof) with an open-air safe 1v1 Combat Ring
 * where players can practice against Easy, Medium, Hard, or Elite PK bots with zero risk.
 *
 * Switch "Val:edgevillePracticeRing": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean in world.json / world.local.json wins.
 */

const SWITCH = "Val:edgevillePracticeRing";

// Full footprint of Doris's house (exterior walls + interior + z=1 roof).
const HOUSE_FOOTPRINT = Object.freeze({
  minX: 3076,
  maxX: 3082,
  minY: 3488,
  maxY: 3497,
  z: 0,
});

// Walkable 5x8 combat ring interior (40 tiles, surrounded by ropes on the outer cleared ring).
const RING_INTERIOR = Object.freeze({
  minX: 3077,
  maxX: 3081,
  minY: 3489,
  maxY: 3496,
  z: 0,
});

const PLAYER_SPAWN = Object.freeze({ x: 3079, y: 3495, z: 0 });
const BOT_SPAWN = Object.freeze({ x: 3079, y: 3490, z: 0 });
const EXIT_TILE = Object.freeze({ x: 3079, y: 3498, z: 0 });

const DORIS_NPC_ID = 4808;

// Verified OSRS Combat Ring object IDs (no POH "Remove" option).
const RING_ROPE_ID = 46243;       // "Combat ring", ops: ["Climb-over"], type 0 (straight) & type 3 (corner post)
const RING_MAT_CORNER_ID = 46244; // "Combat ring", type 22 (ground mat corner)
const RING_MAT_SIDE_ID = 46245;   // "Combat ring", type 22 (ground mat side)
const RING_MAT_MIDDLE_ID = 46246; // "Combat ring", type 22 (ground mat middle)
const RING_OBJECT_NAME = "Combat ring";

// Client PvP option & varbit (matches FreeForAll.FeroxEnclave.js).
const ATTACK_OPTION_SLOT = 1;
const PVP_AREA_VARBIT = 8121;
const MATCH_DURATION_MS = 30 * 60 * 1000;

const PRACTICE_TIERS = Object.freeze([
  Object.freeze({
    id: "easy",
    label: "Easy (Novice - D Scim / DDS)",
    shortName: "Easy",
    profile: "novice",
    kit: "initiate_dscim_dds",
  }),
  Object.freeze({
    id: "medium",
    label: "Medium (Standard - Whip / AGS)",
    shortName: "Medium",
    profile: "standard",
    kit: "mid_tank_whip_ags",
  }),
  Object.freeze({
    id: "hard",
    label: "Hard (Veteran - Tribrid Barrage)",
    shortName: "Hard",
    profile: "veteran",
    kit: "tribrid_main",
  }),
  Object.freeze({
    id: "elite",
    label: "Elite (Odablock-tier - NH AGS / Gmaul)",
    shortName: "Elite",
    profile: "elite",
    kit: "elite_nh_ags",
  }),
]);

let api = null;
let ringArea = null;
let activeMatch = null; // { player, playerKey, bot, botUsername, planId, tier, startedAt }
let customBotControl = null; // optional override for tests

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

function locCoords(loc) {
  if (!loc) return null;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z;
  return { x, y, z };
}

function isInHouseFootprint(x, y, z) {
  return z === HOUSE_FOOTPRINT.z
    && x >= HOUSE_FOOTPRINT.minX && x <= HOUSE_FOOTPRINT.maxX
    && y >= HOUSE_FOOTPRINT.minY && y <= HOUSE_FOOTPRINT.maxY;
}

function isInRing(loc) {
  const c = locCoords(loc);
  if (!c) return false;
  return c.z === RING_INTERIOR.z
    && c.x >= RING_INTERIOR.minX && c.x <= RING_INTERIOR.maxX
    && c.y >= RING_INTERIOR.minY && c.y <= RING_INTERIOR.maxY;
}

function playerKey(player) {
  const name = player?.getUsername?.() ?? player?.getName?.();
  return name ? String(name).toLowerCase() : null;
}

function playerName(player) {
  return player?.getDisplayName?.() ?? player?.getUsername?.() ?? player?.getName?.() ?? "another player";
}

function isPlayerOnline(player) {
  if (!player) return false;
  if (typeof player.isRegistered === "function" && !player.isRegistered()) return false;
  return true;
}

function requestPracticeBotSpawn(tier) {
  const location = { x: BOT_SPAWN.x, y: BOT_SPAWN.y, z: BOT_SPAWN.z };
  const prefix = "Practice_" + tier.shortName + "_";
  if (typeof customBotControl === "function") {
    return customBotControl({
      action: "deploy",
      script: "pvp_fighter",
      params: { profile: tier.profile, kit: tier.kit, hotspot: "roaming", until: "forever" },
      count: 1,
      location,
      prefix,
      source: "practice-ring",
    });
  }
  const event = { tier, location, prefix };
  api?.emitCustomEvent?.("practice-ring:spawn", event);
  return event;
}

function findOnlinePlayerByUsername(username) {
  if (!username) return null;
  const target = String(username).toLowerCase();
  const World = api?.core?.World;
  if (!World) return null;
  if (typeof World.getPlayerByName === "function") {
    const found = World.getPlayerByName(username);
    if (found && typeof found.isPresent === "function") return found.isPresent() ? found.get() : null;
    if (found) return found;
  }
  const players = World.getPlayers?.();
  if (!players) return null;
  for (const p of players) {
    if (p && String(p.getUsername?.() ?? "").toLowerCase() === target) return p;
  }
  return null;
}

// --- Map clearing & ring construction ---

function buildRingObjectSpecs() {
  const specs = [];
  const z = RING_INTERIOR.z;

  // Floor mats across the 5x8 interior (type 22, unclipped).
  for (let x = RING_INTERIOR.minX; x <= RING_INTERIOR.maxX; x++) {
    for (let y = RING_INTERIOR.minY; y <= RING_INTERIOR.maxY; y++) {
      const west = x === RING_INTERIOR.minX;
      const east = x === RING_INTERIOR.maxX;
      const south = y === RING_INTERIOR.minY;
      const north = y === RING_INTERIOR.maxY;
      if ((west || east) && (south || north)) {
        const face = west && south ? 3 : west && north ? 0 : east && north ? 1 : 2;
        specs.push({ id: RING_MAT_CORNER_ID, x, y, z, type: 22, face });
      } else if (west || east || south || north) {
        const face = west ? 0 : north ? 1 : east ? 2 : 3;
        specs.push({ id: RING_MAT_SIDE_ID, x, y, z, type: 22, face });
      } else {
        specs.push({ id: RING_MAT_MIDDLE_ID, x, y, z, type: 22, face: 0 });
      }
    }
  }

  // Straight ropes (type 0) on the cleared outer border facing inward, so the 5x8 interior is 100% unclipped.
  for (let y = RING_INTERIOR.minY; y <= RING_INTERIOR.maxY; y++) {
    specs.push({ id: RING_ROPE_ID, x: HOUSE_FOOTPRINT.minX, y, z, type: 0, face: 2 }); // West rope (east edge of x=3076)
    specs.push({ id: RING_ROPE_ID, x: HOUSE_FOOTPRINT.maxX, y, z, type: 0, face: 0 }); // East rope (west edge of x=3082)
  }
  for (let x = RING_INTERIOR.minX; x <= RING_INTERIOR.maxX; x++) {
    specs.push({ id: RING_ROPE_ID, x, y: HOUSE_FOOTPRINT.minY, z, type: 0, face: 1 }); // South rope (north edge of y=3488)
    specs.push({ id: RING_ROPE_ID, x, y: HOUSE_FOOTPRINT.maxY, z, type: 0, face: 3 }); // North rope (south edge of y=3497)
  }

  // Four corner posts (type 3) at the cleared outer corners.
  specs.push({ id: RING_ROPE_ID, x: HOUSE_FOOTPRINT.minX, y: HOUSE_FOOTPRINT.minY, z, type: 3, face: 1 }); // SW
  specs.push({ id: RING_ROPE_ID, x: HOUSE_FOOTPRINT.minX, y: HOUSE_FOOTPRINT.maxY, z, type: 3, face: 2 }); // NW
  specs.push({ id: RING_ROPE_ID, x: HOUSE_FOOTPRINT.maxX, y: HOUSE_FOOTPRINT.maxY, z, type: 3, face: 3 }); // NE
  specs.push({ id: RING_ROPE_ID, x: HOUSE_FOOTPRINT.maxX, y: HOUSE_FOOTPRINT.minY, z, type: 3, face: 0 }); // SE

  return specs;
}

function clearHouseAndBuildRing(core) {
  if (!isEnabled() || !core) {
    return { clearedGround: 0, clearedRoof: 0, clearedNpcs: 0, spawnedObjects: 0 };
  }
  const { GameObject, Location, ObjectManager, RegionManager, MapObjects, World } = core;

  if (RegionManager?.loadMapFiles) {
    RegionManager.loadMapFiles(PLAYER_SPAWN.x, PLAYER_SPAWN.y);
  }

  let clearedGround = 0;
  let clearedRoof = 0;

  if (MapObjects && ObjectManager && Location) {
    // Clear z=0 walls, door, wall decorations, furniture, rugs, and any Edgeville casino tables.
    for (let x = HOUSE_FOOTPRINT.minX; x <= HOUSE_FOOTPRINT.maxX; x++) {
      for (let y = HOUSE_FOOTPRINT.minY; y <= HOUSE_FOOTPRINT.maxY; y++) {
        const list = [...(MapObjects.getObjectsAt(new Location(x, y, 0), null) || [])];
        for (const obj of list) {
          if (!obj) continue;
          ObjectManager.deregister(obj, true);
          clearedGround++;
        }
      }
    }
    // Clear z=1 roof objects cleanly for both server and client scenes.
    for (let x = HOUSE_FOOTPRINT.minX; x <= HOUSE_FOOTPRINT.maxX; x++) {
      for (let y = HOUSE_FOOTPRINT.minY; y <= HOUSE_FOOTPRINT.maxY; y++) {
        const list = [...(MapObjects.getObjectsAt(new Location(x, y, 1), null) || [])];
        for (const obj of list) {
          if (!obj) continue;
          ObjectManager.deregister(obj, true);
          clearedRoof++;
        }
      }
    }
  }

  // Remove Doris and any NPCs inside the cleared house footprint.
  let clearedNpcs = 0;
  const npcs = World?.getNpcs?.();
  if (npcs) {
    for (const npc of Array.from(npcs)) {
      if (!npc) continue;
      if (npc.isPet?.() || npc.getOwner?.()) continue;
      const home = locCoords(npc.getSpawnPosition?.());
      const here = locCoords(npc.getLocation?.());
      if ((home && isInHouseFootprint(home.x, home.y, home.z)) || (here && isInHouseFootprint(here.x, here.y, here.z))) {
        npcs.remove(npc);
        clearedNpcs++;
      }
    }
  }

  // Spawn the open-air Combat Ring.
  let spawnedObjects = 0;
  if (GameObject && Location && ObjectManager) {
    for (const spec of buildRingObjectSpecs()) {
      const loc = new Location(spec.x, spec.y, spec.z);
      ObjectManager.register(new GameObject(spec.id, loc, spec.type, spec.face, null), true);
      spawnedObjects++;
    }
  }

  return { clearedGround, clearedRoof, clearedNpcs, spawnedObjects };
}

// The engine calls this as { npcId, location, allow: null } and only honours event.allow;
// its return value is ignored. Direct callers/tests may pass { id, location } and read the return.
function canSpawnNpc(event) {
  if (!isEnabled()) return true;
  const npc = event?.npc ?? null;
  const pos = event?.location ?? npc?.getSpawnPosition?.() ?? npc?.getLocation?.() ?? (event && event.x !== undefined ? event : null);
  const c = locCoords(pos);
  if (!c) return true;
  if (isInHouseFootprint(c.x, c.y, c.z)) {
    if (event && typeof event === "object") event.allow = false;
    return false;
  }
  return true;
}

// Removes any non-pet NPC standing in, or homed in, the ring footprint (Doris 4808 included,
// plus wanderers such as the Imps spawned just north of the house that can walk in).
function sweepRingNpcs() {
  if (!isEnabled()) return 0;
  const npcs = api?.core?.World?.getNpcs?.();
  if (!npcs) return 0;
  let removed = 0;
  for (const npc of Array.from(npcs)) {
    if (!npc) continue;
    if (npc.isPet?.() || npc.getOwner?.()) continue;
    const here = locCoords(npc.getLocation?.());
    const home = locCoords(npc.getSpawnPosition?.());
    const inside = (here && isInHouseFootprint(here.x, here.y, here.z)) || (home && isInHouseFootprint(home.x, home.y, home.z));
    if (inside) {
      npcs.remove(npc);
      removed++;
    }
  }
  return removed;
}

const RING_SWEEP_INTERVAL_MS = 3000;
let ringSweepTimer = null;
function startRingSweep() {
  if (ringSweepTimer || !isEnabled()) return;
  ringSweepTimer = setInterval(() => {
    try { sweepRingNpcs(); } catch { /* never let the sweep break the tick loop */ }
  }, RING_SWEEP_INTERVAL_MS);
  ringSweepTimer.unref?.();
}

// --- Player UI & full stat restoration ---

function showRingAttackOption(player, shown) {
  const sender = player?.getPacketSender?.();
  if (!sender) return;
  sender.sendVarbit?.(PVP_AREA_VARBIT, shown ? 1 : 0);
  sender.sendPlayerOption?.(ATTACK_OPTION_SLOT, shown ? "Attack" : "", shown);
}

function clearCombatAndIncomingHits(mobile) {
  if (!mobile) return;
  const combat = mobile.getCombat?.();
  const hitQueue = combat?.getHitQueue?.();
  hitQueue?.clearIncoming?.();
  hitQueue?.clear?.();
  hitQueue?.releaseIncomingHold?.();
  try { api?.core?.HitQueue?.dropHitsFrom?.(mobile); } catch {}
  try { api?.core?.CombatFactory?.clearHitRollCache?.(mobile); } catch {}
  combat?.reset?.();
}

function restorePlayer(player) {
  if (!player) return;
  clearCombatAndIncomingHits(player);

  const sm = player.getSkillManager?.();
  const Skill = api?.core?.Skill;
  if (sm && Skill) {
    const skills = typeof Skill.values === "function" ? Skill.values() : Object.values(Skill);
    for (const skill of skills) {
      if (!skill || typeof skill !== "object") continue;
      const max = sm.getMaxLevel?.(skill);
      if (typeof max === "number" && max > 0) {
        sm.setCurrentLevel?.(skill, max, true);
      }
    }
  } else if (typeof player.resetAttributes === "function") {
    player.resetAttributes();
  }

  // Restore special attack energy to 100% and run energy to 100%.
  if (typeof player.setSpecialPercentage === "function") {
    player.setSpecialPercentage(100);
  }
  try { api?.core?.CombatSpecial?.updateBar?.(player); } catch {}
  if (typeof player.setRunEnergy === "function") {
    player.setRunEnergy(100);
    player.getPacketSender?.()?.sendRunEnergy?.();
  }

  // Cure poison, venom, freeze, and burn.
  player.setPoisonDamage?.(0);
  player.setVenomDamage?.(0);
  player.setVenomed?.(false);
  player.getTimers?.()?.cancel?.(api?.core?.TimerKey?.FREEZE);
  player.getTimers?.()?.cancel?.(api?.core?.TimerKey?.FREEZE_IMMUNITY);
  api?.emitCustomEvent?.("combat:clear-burn", { target: player });

  // Turn off active prayers cleanly.
  try {
    api?.core?.PrayerHandler?.resetAll?.(player);
  } catch {
    // ignore if unavailable in mock
  }
}

// --- Bot state lock & match lifecycle ---

function syncBotCombatState(match) {
  if (!match || !match.botUsername) return;
  if (!match.bot) {
    match.bot = findOnlinePlayerByUsername(match.botUsername);
  }
  api?.emitCustomEvent?.("practice-ring:sync", {
    botUsername: match.botUsername,
    player: match.player,
    bounds: {
      id: "edgeville_practice_ring",
      minX: RING_INTERIOR.minX,
      maxX: RING_INTERIOR.maxX,
      minY: RING_INTERIOR.minY,
      maxY: RING_INTERIOR.maxY,
      z: RING_INTERIOR.z,
    },
  });
}

function despawnPracticeBot(match) {
  if (!match) return;
  if (!match.bot && match.botUsername) {
    match.bot = findOnlinePlayerByUsername(match.botUsername);
  }
  if (match.bot) {
    rememberPracticeBot(match.bot);
    clearCombatAndIncomingHits(match.bot);
    // Allow immediate despawn instead of holding the practice bot in the ring for the 10s combat logout timer.
    try { match.bot.getForcedLogoutTimer?.()?.start?.(0); } catch {}
  }
  if (typeof customBotControl === "function") {
    if (match.planId) {
      try { customBotControl({ action: "stop", id: match.planId }); } catch {}
    }
    if (match.botUsername) {
      try { customBotControl({ action: "remove", username: match.botUsername }); } catch {}
    }
    return;
  }
  api?.emitCustomEvent?.("practice-ring:despawn", {
    planId: match.planId ?? null,
    botUsername: match.botUsername ?? null,
  });
}

function endMatch(reason, { movePlayerOut = true, restore = true, message = null } = {}) {
  const match = activeMatch;
  if (!match) return false;
  activeMatch = null;

  const player = match.player;
  if (player && match.bot) {
    try { player.getCombat?.()?.removeDamager?.(match.bot); } catch {}
    try { match.bot.getCombat?.()?.removeDamager?.(player); } catch {}
  }
  despawnPracticeBot(match);

  if (player) {
    if (restore) restorePlayer(player);
    else clearCombatAndIncomingHits(player);

    if (movePlayerOut && api?.core?.Location && typeof player.moveTo === "function") {
      player.moveTo(new api.core.Location(EXIT_TILE.x, EXIT_TILE.y, EXIT_TILE.z));
    }
    showRingAttackOption(player, false);
    if (message) player.sendMessage?.(message);
  }
  return true;
}

function getActiveMatch() {
  if (!activeMatch) return null;
  if (!isPlayerOnline(activeMatch.player)) {
    endMatch("offline", { movePlayerOut: false, restore: false });
    return null;
  }
  return activeMatch;
}

// Test-only sparring pair: [nameA, nameB] lowercase, set through _test.setSparPair. Never set live.
let sparPair = null;
function setSparPair(a, b) {
  if (process.env.NODE_TEST_CONTEXT === undefined) return false;
  sparPair = a && b ? [String(a).toLowerCase(), String(b).toLowerCase()] : null;
  return true;
}
function isSparBot(p) {
  if (!sparPair || !p) return false;
  const k = playerKey(p);
  return !!k && sparPair.includes(k);
}
function isSparPair(a, b) {
  return !!sparPair && isSparBot(a) && isSparBot(b) && playerKey(a) !== playerKey(b);
}

function isMatchPair(a, b) {
  const match = activeMatch;
  if (!match || !a || !b) return false;
  if (!match.bot && match.botUsername) {
    match.bot = findOnlinePlayerByUsername(match.botUsername);
  }
  const aIsHuman = a === match.player || (match.playerKey && playerKey(a) === match.playerKey);
  const bIsHuman = b === match.player || (match.playerKey && playerKey(b) === match.playerKey);
  const botKey = match.botUsername ? String(match.botUsername).toLowerCase() : null;
  const aIsBot = a === match.bot || (botKey && playerKey(a) === botKey);
  const bIsBot = b === match.bot || (botKey && playerKey(b) === botKey);
  return (aIsHuman && bIsBot) || (aIsBot && bIsHuman);
}

function startPracticeMatch(player, tierId) {
  if (!isEnabled() || !player) return { ok: false, reason: "disabled" };
  const tier = PRACTICE_TIERS.find((t) => t.id === tierId);
  if (!tier) return { ok: false, reason: "unknown_tier" };

  const current = getActiveMatch();
  if (current) {
    const busyMsg = current.player === player
      ? "You are already in a practice match."
      : "The Practice Ring is currently occupied by " + playerName(current.player) + ". Please wait until their match finishes.";
    player.sendMessage?.(busyMsg);
    return { ok: false, reason: "busy" };
  }

  const Location = api?.core?.Location;
  restorePlayer(player);
  if (Location && typeof player.moveTo === "function") {
    player.moveTo(new Location(PLAYER_SPAWN.x, PLAYER_SPAWN.y, PLAYER_SPAWN.z));
    player.setPositionToFace?.(new Location(BOT_SPAWN.x, BOT_SPAWN.y, BOT_SPAWN.z));
  }

  const deployEvent = requestPracticeBotSpawn(tier);

  if (deployEvent?.error || !deployEvent?.result?.spawned?.length) {
    if (Location && typeof player.moveTo === "function") {
      player.moveTo(new Location(EXIT_TILE.x, EXIT_TILE.y, EXIT_TILE.z));
    }
    player.sendMessage?.("Could not spawn the practice bot right now. Please try again.");
    return { ok: false, reason: "spawn_failed", error: deployEvent?.error ?? null };
  }

  const botUsername = deployEvent.result.spawned[0];
  const planId = deployEvent.result.plan ?? null;
  const bot = findOnlinePlayerByUsername(botUsername);

  activeMatch = {
    player,
    playerKey: playerKey(player),
    bot,
    botUsername,
    planId,
    tier,
    startedAt: Date.now(),
  };

  rememberPracticeBot(bot);
  showRingAttackOption(player, true);
  syncBotCombatState(activeMatch);
  player.sendMessage?.(
    "Practice match started vs " + tier.shortName + " PK Bot (" + botUsername + ")! Safe 1v1 - no XP is gained and you lose nothing on death. Click the ring ropes anytime to forfeit.",
  );
  return { ok: true, botUsername, planId, tier: tier.id };
}

// --- Ring rope interaction & dialogs ---

function onRingRopeClick(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  const loc = event?.location ?? event?.object?.getLocation?.();
  const c = locCoords(loc);
  if (!player || !c || !isInHouseFootprint(c.x, c.y, c.z)) {
    return false; // Not our Edgeville ring (e.g. POH Combat Ring)
  }

  const inside = isInRing(player.getLocation?.());
  const current = getActiveMatch();

  if (inside) {
    if (current && current.player === player) {
      api.sendMultiChatboxPrompt(
        player,
        "Leave the Practice Ring and forfeit?",
        "Yes, forfeit and exit",
        () => {
          if (activeMatch && activeMatch.player === player) {
            endMatch("forfeit", {
              movePlayerOut: true,
              restore: true,
              message: "You forfeited the practice match. Your HP, prayer, stats, and special attack have been restored.",
            });
          }
        },
        "No, keep fighting",
        () => {},
      );
      return true;
    }
    // Player is inside without an active match: step them out cleanly.
    if (api?.core?.Location && typeof player.moveTo === "function") {
      player.moveTo(new api.core.Location(EXIT_TILE.x, EXIT_TILE.y, EXIT_TILE.z));
    }
    showRingAttackOption(player, false);
    return true;
  }

  // Player is outside the ring: check occupancy and open tier picker.
  if (current) {
    player.sendMessage?.(
      "The Practice Ring is currently occupied by " + playerName(current.player) + ". Please wait until their match finishes.",
    );
    return true;
  }

  const args = [];
  for (const tier of PRACTICE_TIERS) {
    args.push(tier.label, () => startPracticeMatch(player, tier.id));
  }
  args.push("Cancel", () => {});
  api.sendMultiChatboxPrompt(player, "Choose a Practice PK Bot (Safe 1v1)", ...args);
  return true;
}

// --- Safe death & logout hooks ---

function onPlayerBeforeDeath(event) {
  if (!isEnabled() || !activeMatch) return;
  const victim = event?.player;
  if (!victim) return;
  if (sparPair && isSparBot(victim)) {
    // Sparring practice bots die like match bots: nothing dropped, no credit.
    event.preventDeath = true;
    return;
  }

  const match = activeMatch;
  if (!match.bot && match.botUsername) {
    match.bot = findOnlinePlayerByUsername(match.botUsername);
  }
  const botKey = match.botUsername ? String(match.botUsername).toLowerCase() : null;
  const isHumanVictim = victim === match.player || (match.playerKey && playerKey(victim) === match.playerKey);
  const isBotVictim = victim === match.bot || (botKey && playerKey(victim) === botKey);
  if (!isHumanVictim && !isBotVictim) return;

  // Cancel death completely: no items dropped, no bones, no bot loot, no kill/death/bounty/streak credit.
  event.preventDeath = true;

  if (isHumanVictim) {
    endMatch("loss", {
      movePlayerOut: true,
      restore: true,
      message: "You were defeated by the " + match.tier.shortName + " PK Bot! Practice Ring is safe - nothing was lost and your stats are restored.",
    });
  } else {
    endMatch("win", {
      movePlayerOut: true,
      restore: true,
      message: "Victory! You defeated the " + match.tier.shortName + " PK Bot in the Edgeville Practice Ring! Your stats are restored.",
    });
  }
}

function onPlayerLogout(event) {
  const player = event?.player ?? event;
  if (!player) return;
  if (activeMatch && (player === activeMatch.player || (activeMatch.playerKey && playerKey(player) === activeMatch.playerKey))) {
    endMatch("logout", { movePlayerOut: true, restore: true });
    return;
  }
  // Safety net: if postLeave already cleared activeMatch, ensure the player isn't saved inside the ring.
  if (isEnabled() && isInRing(player.getLocation?.()) && api?.core?.Location && typeof player.moveTo === "function") {
    player.moveTo(new api.core.Location(EXIT_TILE.x, EXIT_TILE.y, EXIT_TILE.z));
  }
}

function onPlayerLogin(event) {
  if (!isEnabled()) return;
  const player = event?.player ?? event;
  sweepRingNpcs();
  if (!player || player.isPlayerBot?.()) return;
  if (activeMatch && (player === activeMatch.player || (activeMatch.playerKey && playerKey(player) === activeMatch.playerKey))) {
    return;
  }
  // Safety net: if a player ever logs in inside the ring (e.g. after an unclean server restart), step them out.
  if (isInRing(player.getLocation?.()) && api?.core?.Location && typeof player.moveTo === "function") {
    restorePlayer(player);
    player.moveTo(new api.core.Location(EXIT_TILE.x, EXIT_TILE.y, EXIT_TILE.z));
    showRingAttackOption(player, false);
  }
}

// --- Practice Ring Area ---

function createPracticeRingArea(core) {
  const { Area, Boundary } = core;
  class EdgevillePracticeRingArea extends Area {
    constructor() {
      super([new Boundary(RING_INTERIOR.minX, RING_INTERIOR.maxX, RING_INTERIOR.minY, RING_INTERIOR.maxY, RING_INTERIOR.z)]);
    }

    postEnter(mobile) {
      if (!isEnabled() || !mobile?.isPlayer?.()) return;
      const player = mobile.getAsPlayer();
      if (activeMatch && player === activeMatch.player) {
        showRingAttackOption(player, true);
      }
    }

    postLeave(mobile, logout) {
      if (!mobile?.isPlayer?.()) return;
      const player = mobile.getAsPlayer();
      showRingAttackOption(player, false);
      if (activeMatch && (player === activeMatch.player || (activeMatch.playerKey && playerKey(player) === activeMatch.playerKey))) {
        endMatch(logout ? "logout" : "left_ring", {
          movePlayerOut: Boolean(logout),
          restore: true,
          message: logout ? null : "You left the Practice Ring. The practice match has ended and your stats are restored.",
        });
      }
    }

    canTeleport(player) {
      if (!isEnabled() || !activeMatch || !player) return null;
      const botKey = activeMatch.botUsername ? String(activeMatch.botUsername).toLowerCase() : null;
      if (player === activeMatch.bot || (botKey && playerKey(player) === botKey)) {
        return false;
      }
      return null;
    }

    canAttack(attacker, target) {
      if (!isEnabled()) return null;
      if (!attacker?.isPlayer?.() || !target?.isPlayer?.()) return null;
      if (!isInRing(attacker.getLocation?.()) || !isInRing(target.getLocation?.())) return false;
      if (isMatchPair(attacker, target)) return true;
      // Headless bot-vs-bot practice sparring (tests only): two practice bots paired by the test.
      if (isSparPair(attacker, target)) return true;
      return false;
    }

    process(mobile) {
      if (!isEnabled() || !activeMatch || !mobile?.isPlayer?.()) return;
      const player = mobile.getAsPlayer();
      if (player !== activeMatch.player) return;
      if (!isInRing(player.getLocation?.())) {
        endMatch("left_ring", {
          movePlayerOut: false,
          restore: true,
          message: "You left the Practice Ring. The practice match has ended.",
        });
        return;
      }
      if (Date.now() - activeMatch.startedAt > MATCH_DURATION_MS) {
        endMatch("timeout", {
          movePlayerOut: true,
          restore: true,
          message: "Practice match time limit reached. Your stats have been restored.",
        });
        return;
      }
      syncBotCombatState(activeMatch);
      const match = activeMatch;
      if (match && Date.now() - match.startedAt > 5000 && !customBotControl) {
        const bot = match.bot;
        if (!bot || !isPlayerOnline(bot) || !isInRing(bot.getLocation?.())) {
          endMatch("bot_unavailable", {
            movePlayerOut: true,
            restore: true,
            message: "The practice bot is no longer available. The practice match has ended and your stats are restored.",
          });
        }
      }
    }
  }
  return new EdgevillePracticeRingArea();
}

// Practice NPCs/bots and hits remain identifiable after the match, so delayed XP stays blocked.
const practiceBots = new WeakSet();
const practiceHits = new WeakSet();
const blockedExperiencePlayers = [];

function inPracticeMatch(player) {
  if (!player || !activeMatch) return false;
  const match = activeMatch;
  if (player === match.player || player === match.bot) return true;
  if (match.playerKey && playerKey(player) === match.playerKey) return true;
  return Boolean(match.botUsername && playerKey(player) === String(match.botUsername).toLowerCase());
}

function rememberPracticeBot(bot) {
  if (bot && typeof bot === "object") practiceBots.add(bot);
}

function isPracticeBot(target) {
  if (!target || typeof target !== "object") return false;
  if (practiceBots.has(target)) return true;
  if (activeMatch && activeMatch.player !== target && activeMatch.botUsername
      && playerKey(target) === String(activeMatch.botUsername).toLowerCase()) {
    rememberPracticeBot(target);
    return true;
  }
  return false;
}

function onCanGainExperience(event) {
  const player = event?.player;
  if (!player) return;
  if (inPracticeMatch(player) || blockedExperiencePlayers.includes(player)) event.allow = false;
}

function onCombatExperience(event) {
  if (!event) return;
  if (inPracticeMatch(event.player) || isPracticeBot(event.target)
      || blockedExperiencePlayers.includes(event.player)) {
    event.multiplier = 0;
  }
}

function onHitQueued(event) {
  const player = event?.player;
  const hit = event?.hit;
  if (!hit || typeof hit !== "object") return;
  if (inPracticeMatch(player) || isPracticeBot(event.target) || blockedExperiencePlayers.includes(player)) {
    practiceHits.add(hit);
    if (activeMatch && player !== activeMatch.player) rememberPracticeBot(player);
  }
}

function onExecuteHit(event) {
  const hit = event?.hit;
  if (!hit || !practiceHits.has(hit)) return;
  const attacker = hit.getAttacker?.();
  const player = attacker?.isPlayer?.() ? attacker.getAsPlayer() : null;
  if (!player) return;
  event.wrap = (execute) => {
    blockedExperiencePlayers.push(player);
    try {
      return execute();
    } finally {
      const index = blockedExperiencePlayers.lastIndexOf(player);
      if (index >= 0) blockedExperiencePlayers.splice(index, 1);
    }
  };
}

function onStartup() {
  clearHouseAndBuildRing(api?.core);
  sweepRingNpcs();
  startRingSweep();
}

// Shutdown saves players directly afterwards, so restore and move the active player out first.
function onShutdown() {
  if (activeMatch) endMatch("shutdown", { movePlayerOut: true, restore: true });
}

module.exports = {
  name: "ValEdgevillePracticeRing",
  description: "Replaces the old Edgeville gambling house (west of Edgeville bank) with a safe 1v1 PK practice ring against Easy, Medium, Hard, and Elite PK bots.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Edgeville Safe 1v1 PK Practice Ring",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Removes Doris's house and the Edgeville gambling tables west of Edgeville bank and replaces them with a safe 1v1 PK Practice Ring against Easy, Medium, Hard, and Elite bots.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    if (pluginApi.core?.Area && pluginApi.core?.Boundary) {
      ringArea = createPracticeRingArea(pluginApi.core);
      pluginApi.registerArea(ringArea);
    }
    pluginApi.onServerStartup(onStartup);
    pluginApi.onServerShutdown?.(onShutdown);
    pluginApi.onCanSpawnNpc(canSpawnNpc);
    pluginApi.onPlayerBeforeDeath(onPlayerBeforeDeath);
    pluginApi.onCanGainExperience(onCanGainExperience);
    pluginApi.onCustomEvent("combat:experience", onCombatExperience);
    pluginApi.onCustomEvent("combat:hit-queued", onHitQueued);
    pluginApi.onCustomEvent("combat:execute-hit", onExecuteHit);
    pluginApi.onPlayerLogin?.(onPlayerLogin);
    pluginApi.onPlayerLogout(onPlayerLogout);
    pluginApi.onObjectInteraction(RING_OBJECT_NAME, {
      "Climb-over": onRingRopeClick,
    });
  },
  _test: {
    setSparPair,
    SWITCH,
    HOUSE_FOOTPRINT,
    RING_INTERIOR,
    PLAYER_SPAWN,
    BOT_SPAWN,
    EXIT_TILE,
    DORIS_NPC_ID,
    RING_ROPE_ID,
    RING_MAT_CORNER_ID,
    RING_MAT_SIDE_ID,
    RING_MAT_MIDDLE_ID,
    PRACTICE_TIERS,
    isEnabled,
    isInHouseFootprint,
    isInRing,
    buildRingObjectSpecs,
    clearHouseAndBuildRing,
    canSpawnNpc,
    sweepRingNpcs,
    startPracticeMatch,
    endMatch,
    onShutdown,
    onRingRopeClick,
    onPlayerBeforeDeath,
    onPlayerLogin,
    onPlayerLogout,
    createPracticeRingArea,
    getActiveMatch: () => activeMatch,
    getRingArea: () => ringArea,
    setApi: (a) => { api = a; },
    setBotControl: (fn) => { customBotControl = fn; },
    reset: () => { activeMatch = null; customBotControl = null; },
  },
};
