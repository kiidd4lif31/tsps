"use strict";

const { dying: valEntityIsDying } = require("./ValDyingCheckFix.plugin");

/**
 * Val: Boss & Raid Quick Re-enter / Fast Respawn.
 *
 * Fast boss respawn (world-level, ON by default; ::fastrespawn [on|off|status]):
 * - Engine respawns: when a boss NPC dies and the engine queues its respawn (NPCDeathTask.remove ->
 *   NPCRespawnTask), a respawn longer than 5 ticks is shortened to 5 ticks (~3 s). Only boss NPCs (cache
 *   param 1361 or the npc-drop-overrides bossNpcs list) are touched; every other NPC keeps its own timer.
 *   Phase changes are transformations or plugin-managed spawns, which never go through this path.
 * - Plugin-managed boss respawns: boss plugins that skip the engine respawn and bring the boss back with
 *   their own delayed task (Hydra, Muspah, GWD chambers, Scurrius, Sarachnis, Nex, DT2 bosses, Kraken,
 *   Mad Angel, Shellbane Gryphon, Giant Mole instances, ...) are shortened the same way: a delayed task
 *   submitted from one of the known boss respawn sites (RESPAWN_SITES, matched on the call stack) that
 *   waits longer than 5 ticks is shortened to 5. Nothing else those plugins schedule is touched, so
 *   fight mechanics, minions and phase timers keep their timing. Bosses that wait on a corpse the player
 *   harvests (Araxxor, Royal Titans, Maggot King, Duke Sucellus) keep their corpse timers.
 *
 * ::reenter (alias ::refight) remembers the player's last boss or raid and teleports them to its entrance
 * or lobby. It is recorded when they kill a boss (instanced bosses included: the entrance is saved, never
 * the instance tile), when they use a ::teleports Bosses destination, when they start a raid, and when
 * they stand at a boss entrance or raid lobby. The destination is saved with the player.
 * ::reenter status shows the saved destination and the fast respawn state.
 * Guards: refused while in combat, while busy, while dying, deep in the Wilderness / teleblocked (the
 * usual teleport rules, TeleportHandler.checkReqs), and while inside an active raid or Gauntlet run.
 *
 * Switch "Val:bossRaidQuickReenter": unset in world.json; ON live outside node --test, OFF under
 * node --test; an explicit world.json / world.local.json value wins.
 */

const fs = require("fs");
const path = require("path");

const SWITCH = "Val:bossRaidQuickReenter";
const LAST_ATTRIBUTE = "val-quick-reenter:last";
const FAST_TICKS = 5;
const NPC_BOSS_PARAM = 1361;
const ENTRY_RADIUS = 12;
const TAG = "<col=0088cc>[Quick Re-enter]</col> ";

/**
 * Boss respawn sites: a delayed task whose call stack passes through one of these file:line pairs is a
 * boss coming back after a kill. Verified against the boss plugins' sources.
 */
const RESPAWN_SITES = [
  ["bosses/alchemicalhydra/Lair.AlchemicalHydra.js", 105],
  ["bosses/phantommuspah/Lair.PhantomMuspah.js", 119],
  ["bosses/godwars/Chambers.GodWars.js", 307],
  ["bosses/scurrius/Lair.Scurrius.js", 196],
  ["bosses/scurrius/Lair.Scurrius.js", 203],
  ["bosses/sarachnis/Lair.Sarachnis.js", 106],
  ["bosses/nex/Chamber.Nex.js", 138],
  ["bosses/shellbane/Cave.ShellbaneGryphon.js", 71],
  ["bosses/leviathan/Site.Leviathan.js", 93],
  ["bosses/whisperer/Fight.Whisperer.js", 607],
  ["bosses/vardorvis/Fight.Vardorvis.js", 329],
  ["bosses/madangel/Kills.MadAngel.js", 52],
  ["bosses/amoxliatl/Kills.Amoxliatl.js", 100],
  ["bosses/amoxliatl/Kills.Amoxliatl.js", 129],
  ["bosses/kraken/Respawn.Kraken.js", 51],
  ["bosses/kraken/Respawn.Kraken.js", 185],
  ["bosses/GiantMole.plugin.js", 379],
  ];

/** Destinations: key, name, tile, and the boss NPC names (lower case) whose kills record it. */
const DESTINATIONS = [
  { key: "abyssal-sire", name: "Abyssal Sire", tile: [3039, 4800, 0], bosses: ["abyssal sire"] },
  { key: "amoxliatl", name: "Amoxliatl", tile: [1602, 9631, 0], bosses: ["amoxliatl"] },
  { key: "araxxor", name: "Araxxor", tile: [3658, 9816, 0], bosses: ["araxxor"] },
  { key: "bryophyta", name: "Bryophyta", tile: [3174, 9900, 0], bosses: ["bryophyta"] },
  { key: "corporeal-beast", name: "Corporeal Beast", tile: [3201, 3678, 0], bosses: ["corporeal beast"] },
  { key: "count-draynor", name: "Count Draynor", tile: [3077, 9771, 0], bosses: [] },
  { key: "dagannoth-kings", name: "Dagannoth Kings", tile: [1908, 4367, 0], bosses: ["dagannoth rex", "dagannoth prime", "dagannoth supreme"] },
  { key: "doom-of-mokhaiotl", name: "Doom of Mokhaiotl", tile: [1311, 9531, 1], bosses: ["doom of mokhaiotl"] },
  { key: "elvarg", name: "Elvarg", tile: [2834, 3258, 0], bosses: [] },
  { key: "giant-mole", name: "Giant Mole", tile: [3026, 3378, 0], bosses: ["giant mole"] },
  { key: "hueycoatl", name: "Hueycoatl", tile: [1524, 3290, 0], bosses: ["the hueycoatl"] },
  { key: "kalphite-queen", name: "Kalphite Queen", tile: [3321, 3122, 0], bosses: ["kalphite queen"] },
  { key: "kraken", name: "Kraken", tile: [2276, 3610, 0], bosses: ["kraken"] },
  { key: "mad-angel", name: "Mad Angel", tile: [2539, 2216, 0], bosses: ["mad angel"] },
  { key: "moons-of-peril", name: "Moons of Peril", tile: [1441, 9637, 1], bosses: [] },
  { key: "nightmare", name: "Nightmare", tile: [3726, 3357, 0], bosses: ["the nightmare"] },
  { key: "phosanis-nightmare", name: "Phosani's Nightmare", tile: [3726, 3357, 0], bosses: ["phosani's nightmare"] },
  { key: "obor", name: "Obor", tile: [3095, 9833, 0], bosses: ["obor"] },
  { key: "phantom-muspah", name: "Phantom Muspah", tile: [2909, 10317, 0], bosses: ["phantom muspah"] },
  { key: "royal-titans", name: "Royal Titans", tile: [2950, 9574, 0], bosses: [] },
  { key: "sarachnis", name: "Sarachnis", tile: [1842, 9913, 0], bosses: ["sarachnis"] },
  { key: "scurrius", name: "Scurrius", tile: [3279, 9869, 0], bosses: ["scurrius"] },
  { key: "skotizo", name: "Skotizo", tile: [1662, 10049, 0], bosses: ["skotizo"] },
  { key: "thermonuclear-smoke-devil", name: "Thermonuclear Smoke Devil", tile: [2412, 3060, 0], bosses: ["thermonuclear smoke devil"] },
  { key: "tormented-demons", name: "Tormented Demons", tile: [4063, 4557, 0], bosses: [] },
  { key: "vardorvis", name: "Vardorvis", tile: [1117, 3428, 0], bosses: ["vardorvis"] },
  { key: "duke-sucellus", name: "Duke Sucellus", tile: [3039, 6432, 0], bosses: ["duke sucellus"] },
  { key: "leviathan", name: "The Leviathan", tile: [2063, 6435, 0], bosses: ["the leviathan"] },
  { key: "whisperer", name: "The Whisperer", tile: [2656, 6393, 0], bosses: ["the whisperer"] },
  { key: "vorkath", name: "Vorkath", tile: [2272, 4052, 0], bosses: ["vorkath"] },
  { key: "yama", name: "Yama", tile: [1439, 10076, 0], bosses: ["yama"] },
  { key: "zulrah", name: "Zulrah", tile: [2196, 3056, 0], bosses: ["zulrah"] },
  { key: "grotesque-guardians", name: "Grotesque Guardians", tile: [3426, 3541, 2], bosses: ["dusk", "dawn"] },
  { key: "cerberus", name: "Cerberus", tile: [2873, 9847, 0], bosses: ["cerberus"] },
  { key: "alchemical-hydra", name: "Alchemical Hydra", tile: [1311, 3808, 0], bosses: ["alchemical hydra"] },
  { key: "zalcano", name: "Zalcano", tile: [3283, 6058, 0], bosses: ["zalcano"] },
  { key: "shellbane-gryphon", name: "Shellbane Gryphon", tile: [3176, 2476, 0], bosses: ["shellbane gryphon"] },
  { key: "maggot-king", name: "Maggot King", tile: [2678, 7850, 0], bosses: ["maggot king"] },
  { key: "barrows", name: "Barrows", tile: [3565, 3315, 0], bosses: ["ahrim the blighted", "dharok the wretched", "guthan the infested", "karil the tainted", "torag the corrupted", "verac the defiled"] },
  { key: "gwd-entrance", name: "God Wars Dungeon", tile: [2916, 3745, 0], bosses: [] },
  { key: "gwd-bandos", name: "General Graardor", tile: [2862, 5354, 2], bosses: ["general graardor"] },
  { key: "gwd-saradomin", name: "Commander Zilyana", tile: [2909, 5265, 0], bosses: ["commander zilyana"] },
  { key: "gwd-zamorak", name: "K'ril Tsutsaroth", tile: [2925, 5333, 2], bosses: ["k'ril tsutsaroth"] },
  { key: "gwd-armadyl", name: "Kree'arra", tile: [2839, 5294, 2], bosses: ["kree'arra"] },
  { key: "gwd-nex", name: "Nex", tile: [2883, 5280, 2], bosses: ["nex"] },
  { key: "artio", name: "Artio", tile: [3116, 3675, 0], bosses: ["artio"] },
  { key: "callisto", name: "Callisto", tile: [3292, 3848, 0], bosses: ["callisto"] },
  { key: "calvarion", name: "Calvar'ion", tile: [3180, 3682, 0], bosses: ["calvar'ion"] },
  { key: "chaos-elemental", name: "Chaos Elemental", tile: [3261, 3927, 0], bosses: ["chaos elemental"] },
  { key: "chaos-fanatic", name: "Chaos Fanatic", tile: [2979, 3846, 0], bosses: ["chaos fanatic"] },
  { key: "crazy-archaeologist", name: "Crazy Archaeologist", tile: [2977, 3702, 0], bosses: ["crazy archaeologist"] },
  { key: "king-black-dragon", name: "King Black Dragon", tile: [3010, 3849, 0], bosses: ["king black dragon"] },
  { key: "scorpia", name: "Scorpia", tile: [3233, 10341, 0], bosses: ["scorpia"] },
  { key: "spindel", name: "Spindel", tile: [3182, 3745, 0], bosses: ["spindel"] },
  { key: "venenatis", name: "Venenatis", tile: [3320, 3796, 0], bosses: ["venenatis"] },
  { key: "vetion", name: "Vet'ion", tile: [3222, 3786, 0], bosses: ["vet'ion"] },
  { key: "mimic", name: "The Mimic", tile: null, bosses: ["the mimic"] },
  // Raids and wave content: the lobby / entrance.
  { key: "chambers-of-xeric", name: "Chambers of Xeric", tile: [1234, 3566, 0], raid: true,
    bosses: ["great olm", "tekton", "muttadile", "vasa nistirio", "vespula", "vanguard"],
    zones: [{ minX: 1200, maxX: 1280, minY: 3540, maxY: 3600, z: 0 }] },
  { key: "theatre-of-blood", name: "Theatre of Blood", tile: [3670, 3219, 0], raid: true,
    bosses: ["the maiden of sugadinti", "pestilent bloat", "nylocas vasilias", "sotetseg", "xarpus", "verzik vitur"],
    zones: [{ minX: 3631, maxX: 3699, minY: 3198, maxY: 3239, z: 0 }] },
  { key: "tombs-of-amascut", name: "Tombs of Amascut", tile: [3358, 9113, 0], raid: true,
    bosses: ["akkha", "ba-ba", "kephri", "zebak", "elidinis' warden", "tumeken's warden"],
    zones: [{ minX: 3340, maxX: 3377, minY: 9100, maxY: 9132, z: 0 }, { minX: 3345, maxX: 3370, minY: 2700, maxY: 2725, z: 0 }] },
  { key: "gauntlet", name: "The Gauntlet", tile: [3032, 6127, 1], raid: true,
    bosses: ["crystalline hunllef", "corrupted hunllef"],
    zones: [{ minX: 3016, maxX: 3047, minY: 6112, maxY: 6143, z: 1 }] },
  { key: "fortis-colosseum", name: "Fortis Colosseum", tile: [1799, 9506, 0], raid: true, bosses: ["sol heredit"],
    zones: [{ minX: 1785, maxX: 1815, minY: 9495, maxY: 9520, z: 0 }] },
  { key: "fight-caves", name: "TzHaar Fight Caves", tile: [2438, 5168, 0], bosses: ["tztok-jad"] },
  { key: "inferno", name: "The Inferno", tile: [2495, 5111, 0], bosses: ["tzkal-zuk"] },
];

const RAID_ACTIVITIES = new Map([
  ["the chambers of xeric", "chambers-of-xeric"],
  ["the theatre of blood", "theatre-of-blood"],
  ["the tombs of amascut", "tombs-of-amascut"],
]);

let api = null;
let overrideBossIds = null;
let fastState = null;
let stateFilePath = path.resolve(__dirname, "..", "..", "data", "saves", "val-boss-raid-quick-reenter.json");
const byKey = new Map(DESTINATIONS.map((d) => [d.key, d]));
const byBossName = new Map();
for (const d of DESTINATIONS) for (const n of d.bosses) if (!byBossName.has(n)) byBossName.set(n, d);
const installed = { submit: null, remove: null };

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

function core() {
  return api?.core;
}

// --- World-level fast respawn toggle (saved across restarts) ---
function loadFast() {
  fastState = true;
  try {
    if (fs.existsSync(stateFilePath)) {
      const raw = JSON.parse(fs.readFileSync(stateFilePath, "utf8"));
      if (raw && typeof raw.fastRespawn === "boolean") fastState = raw.fastRespawn;
    }
  } catch {
    fastState = true;
  }
}

function saveFast() {
  try {
    fs.mkdirSync(path.dirname(stateFilePath), { recursive: true });
    const tmp = stateFilePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ fastRespawn: fastState !== false }, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, stateFilePath);
  } catch {
    // Ignore disk write failures.
  }
}

function fastOn() {
  if (fastState === null) loadFast();
  return isEnabled() && fastState !== false;
}

// --- Boss detection ---
function overrideBosses() {
  if (overrideBossIds) return overrideBossIds;
  overrideBossIds = new Set([124, 13668, 14860]);
  try {
    const overrides = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-drop-overrides.json"), "utf8"));
    for (const id of Object.keys(overrides.bossNpcs ?? {}).map(Number)) if (Number.isInteger(id)) overrideBossIds.add(id);
  } catch {
    // Defaults above.
  }
  return overrideBossIds;
}

function isBossId(id) {
  id = Number(id);
  if (!Number.isInteger(id) || id < 0) return false;
  if (overrideBosses().has(id)) return true;
  return Number.isInteger(core()?.CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM));
}

function isBossNpc(npc) {
  if (!npc) return false;
  const ids = [npc.getId?.(), npc.getDefinition?.()?.getId?.(), npc.getCurrentDefinition?.()?.getId?.()];
  return ids.some((id) => id !== undefined && id !== null && isBossId(id));
}

function npcName(npc, npcId) {
  const names = [
    npc?.getCurrentDefinition?.()?.getName?.(),
    core()?.CacheDefinitions?.getNpc?.(npcId)?.name,
    npc?.getDefinition?.()?.getName?.(),
    core()?.CacheDefinitions?.getNpc?.(npc?.getId?.())?.name,
  ];
  for (const n of names) if (typeof n === "string" && n && n !== "null") return n;
  return null;
}

// --- Fast respawn hooks ---
function shortenTask(task) {
  const delay = task.getDelay?.() ?? task.delay;
  if (!(delay > FAST_TICKS)) return false;
  task.delay = FAST_TICKS;
  task.countdown = FAST_TICKS;
  return true;
}

function stackIsRespawnSite(stack) {
  if (typeof stack !== "string") return false;
  for (const [file, line] of RESPAWN_SITES) {
    if (stack.includes(file + ":" + line + ":")) return true;
  }
  return false;
}

function installHooks() {
  const c = core();
  if (!c) return false;
  const { TaskManager, NPCDeathTask, NPCRespawnTask } = c;
  if (TaskManager && !TaskManager.__valQuickReenterWrapped) {
    const originalSubmit = TaskManager.submit;
    TaskManager.submit = function (task) {
      try {
        if (task && !(NPCRespawnTask && task instanceof NPCRespawnTask) && fastOn()) {
          const delay = task.getDelay?.() ?? task.delay;
          if (delay > FAST_TICKS && stackIsRespawnSite(new Error().stack)) shortenTask(task);
        }
      } catch {
        // Never break task submission.
      }
      return originalSubmit.call(this, task);
    };
    TaskManager.__valQuickReenterWrapped = true;
    installed.submit = originalSubmit;
  }
  if (NPCDeathTask && !NPCDeathTask.prototype.__valQuickReenterWrapped) {
    const originalRemove = NPCDeathTask.prototype.remove;
    NPCDeathTask.prototype.remove = function (respawnTicks) {
      try {
        const npc = this.npc;
        if (fastOn() && npc && npc.__skipDefaultRespawn !== true && isBossNpc(npc)) {
          const respawn = respawnTicks ?? npc.getDefinition?.()?.getRespawn?.();
          if (respawn > FAST_TICKS) return originalRemove.call(this, FAST_TICKS);
        }
      } catch {
        // Fall through to the vanilla removal.
      }
      return originalRemove.call(this, respawnTicks);
    };
    NPCDeathTask.prototype.__valQuickReenterWrapped = true;
    installed.remove = originalRemove;
  }
  return true;
}

// --- Last destination ---
function record(player, dest) {
  if (!isEnabled() || !player?.setAttribute || !dest || !dest.tile) return false;
  const current = player.getAttribute?.(LAST_ATTRIBUTE);
  if (current && current.key === dest.key) return true;
  player.setAttribute(LAST_ATTRIBUTE, { key: dest.key, name: dest.name, x: dest.tile[0], y: dest.tile[1], z: dest.tile[2] });
  return true;
}

function destinationTile(dest) {
  if (dest?.key === "nightmare" || dest?.key === "phosanis-nightmare") {
    const pm = pluginManager();
    const request = { key: dest.key };
    if (api?.emitCustomEvent) api.emitCustomEvent("val:nightmare-teleport-to-entrance", request);
    else pm?.emitCustomEvent?.("val:nightmare-teleport-to-entrance", request);
    if (Array.isArray(request.tile)) return request.tile;
  }
  return dest?.tile;
}

function saved(player) {
  const raw = player?.getAttribute?.(LAST_ATTRIBUTE);
  if (!raw || typeof raw !== "object") return null;
  const known = byKey.get(raw.key);
  if (known?.tile) {
    const tile = destinationTile(known);
    return { key: known.key, name: known.name, x: tile[0], y: tile[1], z: tile[2] };
  }
  if ([raw.x, raw.y, raw.z].every((n) => Number.isInteger(n))) return raw;
  return null;
}

function destinationForKill(npc, npcId) {
  const name = npcName(npc, npcId);
  if (!name) return null;
  const lower = name.toLowerCase();
  if (byBossName.has(lower)) return byBossName.get(lower);
  for (const [bossName, dest] of byBossName) if (lower.startsWith(bossName + " ")) return dest;
  return null;
}

function onNpcDeath(event) {
  if (!isEnabled() || !event?.npc) return;
  const npcId = event.npcId ?? event.npc.getId?.();
  const dest = destinationForKill(event.npc, npcId);
  if (!dest) return;
  const players = new Set([event.killer, ...(Array.isArray(event.damagers) ? event.damagers : [])].filter(Boolean));
  for (const p of players) if (typeof p.getInventory === "function") record(p, dest);
}

function coords(loc) {
  if (!loc) return null;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y, z: z ?? 0 } : null;
}

function destinationNear(at) {
  if (!at) return null;
  for (const d of DESTINATIONS) {
    for (const zn of d.zones ?? []) {
      if (at.z === zn.z && at.x >= zn.minX && at.x <= zn.maxX && at.y >= zn.minY && at.y <= zn.maxY) return d;
    }
  }
  let best = null;
  let bestDist = Infinity;
  let nearby = DESTINATIONS;
  // Only the sanctuary's first floor holds the alternate Nightmare landings.
  if (at.z === 1 && at.x >= 3776 && at.x <= 3839 && at.y >= 9728 && at.y <= 9791) {
    nearby = [...DESTINATIONS];
    for (const key of ["nightmare", "phosanis-nightmare"]) {
      const d = byKey.get(key);
      const tile = destinationTile(d);
      if (tile !== d.tile) nearby.push({ key: d.key, name: d.name, bosses: d.bosses, tile });
    }
  }
  for (const d of nearby) {
    if (!d.tile || d.zones || d.tile[2] !== at.z) continue;
    const dist = Math.max(Math.abs(d.tile[0] - at.x), Math.abs(d.tile[1] - at.y));
    if (dist <= ENTRY_RADIUS && dist < bestDist) {
      best = d;
      bestDist = dist;
    }
  }
  return best;
}

function checkLocation(player) {
  if (!isEnabled() || !player) return;
  const dest = destinationNear(coords(player.getLocation?.()));
  if (dest) record(player, dest);
}

function onLocationChange(event) {
  checkLocation(event?.player);
}

function onLogin(event) {
  checkLocation(event?.player);
}

function onTeleportLanded(event) {
  checkLocation(event?.player);
}

function onRaidStarted(event) {
  if (!isEnabled() || !Array.isArray(event?.players)) return;
  const key = RAID_ACTIVITIES.get(String(event.activity ?? "").trim().toLowerCase());
  const dest = key && byKey.get(key);
  if (!dest) return;
  for (const p of event.players) record(p, dest);
}

// --- Guards ---
function loadRaid(rel) {
  try {
    return require(rel);
  } catch {
    return null;
  }
}

/** The active raid / run the player is inside, or null. */
function activeRaid(player) {
  const cox = loadRaid("../minigames/cox/RaidState.ChambersOfXeric");
  try {
    const raid = cox?.raidOf?.(player);
    if (raid && raid.map?.contains?.(player.getLocation())) return "the Chambers of Xeric";
  } catch { /* ignore */ }
  const tob = loadRaid("../minigames/tob/RaidState.TheatreOfBlood");
  try {
    const raid = tob?.raidOf?.(player);
    if (raid && raid.stage !== "idle" && Array.isArray(raid.players) && raid.players.includes(player)
      && (!raid.area || player.getPrivateArea?.() === raid.area)) return "the Theatre of Blood";
  } catch { /* ignore */ }
  const toa = loadRaid("../minigames/toa/RaidState.TombsOfAmascut");
  try {
    const raid = toa?.raidOf?.(player);
    const inTombs = loadRaid("../minigames/toa/Shared.TombsOfAmascut")?.inTombs;
    if (raid && raid.stage !== "idle" && (typeof inTombs !== "function" || inTombs(player.getLocation()))) return "the Tombs of Amascut";
  } catch { /* ignore */ }
  const gauntlet = loadRaid("../minigames/gauntlet/RunState.Gauntlet");
  try {
    if (gauntlet?.runInside?.(player)) return "the Gauntlet";
  } catch { /* ignore */ }
  return null;
}

function inCombat(player) {
  try {
    return core()?.CombatFactory?.inCombat?.(player) === true;
  } catch {
    return false;
  }
}

// --- Commands ---
function statusLines(player) {
  const lines = [];
  const last = saved(player);
  lines.push(TAG + (last
    ? "Last boss / raid: <col=0000ff>" + last.name + "</col> (" + last.x + ", " + last.y + ", " + last.z + "). Use ::reenter or ::refight to go back."
    : "No boss or raid recorded yet. Kill a boss, visit a boss entrance or raid lobby, and it will be remembered."));
  if (fastState === null) loadFast();
  lines.push("Fast boss respawn is " + (fastState !== false ? "<col=00aa00>ON</col>" : "<col=aa0000>OFF</col>") + " (bosses come back in about 5 ticks / 3 seconds). Toggle with ::fastrespawn.");
  return lines;
}

function reenterCommand({ player, parts } = {}) {
  if (!player?.sendMessage) return true;
  if (!isEnabled()) {
    player.sendMessage("Boss & Raid Quick Re-enter is currently disabled on this server.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub === "status" || sub === "info") {
    for (const line of statusLines(player)) player.sendMessage(line);
    return true;
  }
  if (sub !== "") {
    player.sendMessage("Usage: ::reenter to go back to your last boss or raid, or ::reenter status.");
    return true;
  }
  const last = saved(player);
  if (!last) {
    player.sendMessage(TAG + "No boss or raid recorded yet. Kill a boss, or visit a boss entrance or raid lobby, first.");
    return true;
  }
  if (valEntityIsDying(player) === true || (player.getHitpoints?.() ?? 1) <= 0) {
    player.sendMessage("You can't do that right now.");
    return true;
  }
  const raid = activeRaid(player);
  if (raid) {
    player.sendMessage(TAG + "You can't use ::reenter while inside " + raid + ". Leave it first.");
    return true;
  }
  if (inCombat(player)) {
    player.sendMessage(TAG + "You can't use ::reenter while you're in combat.");
    return true;
  }
  const c = core();
  const target = new c.Location(last.x, last.y, last.z);
  if (!c.TeleportHandler.checkReqs(player, target)) return true;
  c.TeleportHandler.teleport(player, target, c.TeleportType.NORMAL, false);
  player.sendMessage(TAG + "Returning to <col=0000ff>" + last.name + "</col>.");
  return true;
}

function fastRespawnCommand({ player, parts } = {}) {
  if (!player?.sendMessage) return true;
  if (!isEnabled()) {
    player.sendMessage("Boss & Raid Quick Re-enter is currently disabled on this server.");
    return true;
  }
  if (fastState === null) loadFast();
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub === "on" || sub === "off" || sub === "toggle" || sub === "") {
    fastState = sub === "on" ? true : sub === "off" ? false : fastState === false;
    saveFast();
    player.sendMessage(TAG + "Fast boss respawn is now " + (fastState ? "<col=00aa00>ON</col> for the server: bosses come back in about 5 ticks (3 seconds)." : "<col=aa0000>OFF</col> for the server: bosses use their normal respawn timers."));
    return true;
  }
  if (sub === "status") {
    for (const line of statusLines(player)) player.sendMessage(line);
    return true;
  }
  player.sendMessage("Usage: ::fastrespawn [on|off|status]");
  return true;
}

module.exports = {
  name: "ValBossRaidQuickReenter",
  description: "Boss & Raid Quick Re-enter: fast boss respawns (~5 ticks) and ::reenter / ::refight back to the last boss entrance or raid lobby.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Boss & Raid Quick Re-enter",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Shortens boss respawns to about 5 ticks (3 seconds; ::fastrespawn toggles it for the server) and adds ::reenter / ::refight, which returns a player to the entrance or lobby of their last boss or raid (::reenter status shows it).",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    loadFast();
    installHooks();
    pluginApi.persistAttribute?.(LAST_ATTRIBUTE, null);
    pluginApi.onServerStartup(() => { loadFast(); installHooks(); });
    pluginApi.onNpcDeath(onNpcDeath);
    pluginApi.onPlayerLocationChange?.(onLocationChange);
    pluginApi.onPlayerLogin(onLogin);
    pluginApi.onCustomEvent("teleport:landed", onTeleportLanded);
    pluginApi.onCustomEvent("group-pvm:started", onRaidStarted);
    pluginApi.registerCommand("reenter", reenterCommand, undefined, "Return to your last boss entrance or raid lobby (::reenter status)");
    pluginApi.registerCommand("refight", reenterCommand, undefined, "Return to your last boss entrance or raid lobby (::refight status)");
    pluginApi.registerCommand("fastrespawn", fastRespawnCommand, undefined, "Toggle fast boss respawns for the server (::fastrespawn on|off|status)");
  },
  _test: {
    SWITCH, LAST_ATTRIBUTE, FAST_TICKS, RESPAWN_SITES, DESTINATIONS,
    isEnabled, fastOn, loadFast, isBossId, isBossNpc, stackIsRespawnSite, installHooks, record, saved,
    destinationForKill, destinationNear, onNpcDeath, onLocationChange, onRaidStarted, activeRaid,
    reenterCommand, fastRespawnCommand, statusLines,
    getFast: () => fastState,
    setFast: (v) => { fastState = v; },
    setApi: (value) => { api = value; },
    setStateFile: (file) => { stateFilePath = file; fastState = null; },
  },
};
