"use strict";

/**
 * Val (MAR-101): Hourly World Boss.
 *
 * At the top of every hour (:00 America/New_York) a World Boss rises, announced server-wide, and stays
 * for 25 minutes (gone well before the :30 hourly skilling events). Even ET hours send it to the safe
 * multi-combat field south of Barbarian Village (3068, 3397, 0); odd ET hours send the Wilderness
 * double-loot variant to the open multi-combat Wilderness (3229, 3529, 0; level 2). Only one World Boss
 * exists at a time.
 *
 * Roster: custom copies of real bosses (custom npc definitions 50020-50024, each cloned from the boss's
 * cache definition with a "World Boss: ..." name), so the bosses' own scripts (God Wars, King Black
 * Dragon, Chaos Elemental...) never run for the copy and their normal spawns are untouched. The copy
 * stands still (no wandering), is always multi-combat, never respawns, drops nothing of its own, and
 * fights back with its own scripted attack: melee on players beside it, and a themed ranged/magic
 * projectile on players 2-16 tiles away, so it cannot be safespotted (MAR-195).
 *
 * HP: 1,500 for the first attacker, +700 for each further unique attacker, capped at 6,400 (8 attackers);
 * the added HP is added to both maximum and current HP, so earlier damage is never undone.
 *
 * Rewards (per spawn damage map, cleared on kill/despawn/shutdown): a player qualifies with at least
 * min(150, 5% of the boss's maximum HP) damage. Each qualifying player gets a World Boss loot bundle
 * (coins + noted supplies), doubled on the Wilderness variant, and Boss mystery box (50007) rolls at
 * 1/8 (12.5%) each: 1 roll safe, 2 rolls Wilderness. The top damage dealer (MVP) gets +250,000 coins
 * (+500,000 Wilderness). Full inventories send rewards to the bank; offline qualifiers get them on login.
 *
 * Commands: ::wb / ::worldboss (status), ::wb tp / ::worldboss tp (teleport; the Wilderness variant asks
 * for a Wilderness confirmation first), ::wb spawn [safe|wildy] and ::wb despawn (administrators).
 *
 * Top-3 recap (MAR-188): when the boss is defeated, every participant (anyone who dealt damage > 0) who is
 * online gets one line with the top 3 damage dealers, e.g.
 * "[World Boss] Top damage: 1. Alice (1,240), 2. Bob (980), 3. Carol (615)." Participants only, never a
 * server-wide broadcast. Disconnected participants stay listed by the name saved when they hit the boss.
 *
 * Switch "Val:hourlyWorldBoss": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 */

const SWITCH = "Val:hourlyWorldBoss";
const TIME_ZONE = "America/New_York";
const DEFINITION_SOURCE = "ValHourlyWorldBoss";
const TASK_KEY = "val-hourly-world-boss:tick";
const TICK_MS = 600;
const HOUR_MS = 60 * 60 * 1000;

const LIFETIME_MS = 25 * 60 * 1000;
const WARNING_MS = 5 * 60 * 1000;

const BASE_HP = 1500;
const HP_PER_EXTRA_ATTACKER = 700;
const MAX_SCALED_ATTACKERS = 8;
const MAX_HP = BASE_HP + HP_PER_EXTRA_ATTACKER * (MAX_SCALED_ATTACKERS - 1); // 6,400
const THRESHOLD_FLAT = 150;
const THRESHOLD_FRACTION = 0.05;

const BOSS_MYSTERY_BOX = 50007;
const BOX_CHANCE = 1 / 8;
const COINS = 995;
const MVP_BONUS_COINS = 250000;

/**
 * size: the boss's tile size; attackAnim: its own attack animation from npc-combat-defs / captures.
 * range: the boss's themed ranged/magic attack used on targets 2-16 tiles away (MAR-195): style, the
 * attack animation, and the projectile (graphic id, start delay, flight heights) as the boss's own
 * combat script sends it (KingBlackDragon, GodWars Bandos/Armadyl/Saradomin, ChaosElemental).
 */
const ROSTER = [
  { id: 50020, baseId: 239, name: "World Boss: King Black Dragon", short: "King Black Dragon", size: 5, attackAnim: 91,
    range: { style: "magic", anim: 84, projectile: 393, delay: 40, startHeight: 43, endHeight: 31 } }, // dragonfire
  { id: 50021, baseId: 2215, name: "World Boss: General Graardor", short: "General Graardor", size: 4, attackAnim: 7018,
    range: { style: "ranged", anim: 7021, projectile: 1202, delay: 31, startHeight: 0, endHeight: 0 } }, // boulder slam
  { id: 50022, baseId: 3162, name: "World Boss: Kree'arra", short: "Kree'arra", size: 5, attackAnim: 6980,
    range: { style: "ranged", anim: 6980, projectile: 1199, delay: 51, startHeight: 172, endHeight: 124 } }, // tornado
  { id: 50023, baseId: 2205, name: "World Boss: Commander Zilyana", short: "Commander Zilyana", size: 2, attackAnim: 6967,
    range: { style: "magic", anim: 6967, projectile: 1183, delay: 35, startHeight: 50, endHeight: 70 } }, // Saradomin magic bolt
  { id: 50024, baseId: 2054, name: "World Boss: Chaos Elemental", short: "Chaos Elemental", size: 3, attackAnim: 3146,
    range: { style: "magic", anim: 3146, projectile: 558, delay: 40, startHeight: 31, endHeight: 43 } }, // discord orb
];
const ROSTER_IDS = new Set(ROSTER.map((boss) => boss.id));

/**
 * Verified open, walkable, multi-combat tiles (clipping 0 on the whole 5x5 footprint and its ring).
 * Wilderness (MAR-195): moved off the mound at 3206, 3536 (terrain height varied 29 units across the
 * footprint and its ring) to flat ground at 3229, 3529 (5 units across the footprint, 7 with the ring;
 * the flattest open multi-combat level 2-5 tile within ~40 tiles of the old spot).
 */
const SPOTS = {
  safe: { key: "safe", x: 3068, y: 3397, z: 0, label: "south of Barbarian Village", wildy: false },
  wildy: { key: "wildy", x: 3229, y: 3529, z: 0, label: "the Wilderness (level 2)", wildy: true },
};

/** Noted supplies (stackable), so a bundle takes few inventory slots. */
const LOOT_BUNDLE = [
  { id: COINS, name: "Coins", min: 150000, max: 300000 },
  { id: 386, name: "Shark", min: 20, max: 40 },
  { id: 2435, name: "Prayer potion(4)", min: 4, max: 8 },
  { id: 3025, name: "Super restore(4)", min: 3, max: 6 },
  { id: 12696, name: "Super combat potion(4)", min: 2, max: 4 },
];

const ATTACK_EVERY_TICKS = 4;
const ATTACK_REACH = 1;
/** Ranged/magic reach (MAR-195): past the 10-tile maximum of player bows and spells, so no safespot. */
const RANGE_ATTACK_REACH = 16;
const ATTACK_MAX_HIT = 18;
const PENDING_TTL_MS = 7 * 24 * HOUR_MS;

const etFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

let api = null;
let clock = null;
let rng = Math.random;
let tickTask = null;
let started = false;
/** The live boss spawn, or null. */
let active = null;
let spawnCounter = 0;
/** ET hour key of the last scheduled spawn, so each :00 spawns once. */
let lastScheduledHour = null;
/** username (lower case) -> { items: [{id, amount}], messages: [], at } owed to an offline qualifier. */
const pendingRewards = new Map();
/** Test hooks. */
let hooks = {};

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
  if (api?.core) return api.core;
  const pm = pluginManager();
  return pm?.getCoreApi?.() ?? null;
}

function now() {
  return clock ?? Date.now();
}

function etParts(ms) {
  const parts = {};
  for (const part of etFormat.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second),
  };
}

function hourKey(ms) {
  const p = etParts(ms);
  return p.year + "-" + p.month + "-" + p.day + " " + p.hour;
}

/** Milliseconds until the next :00 (a full hour when it is exactly :00). */
function msUntilNextHour(ms = now()) {
  const p = etParts(ms);
  const into = (p.minute * 60 + p.second) * 1000 + (ms % 1000 + 1000) % 1000;
  return HOUR_MS - into;
}

/** Even ET hours: safe spot; odd ET hours: Wilderness double-loot variant. */
function variantForHour(ms = now()) {
  return etParts(ms).hour % 2 === 0 ? "safe" : "wildy";
}

/** Roster rotates one boss per hour. */
function rosterForHour(ms = now()) {
  const p = etParts(ms);
  const dayNumber = Math.floor(Date.UTC(p.year, p.month - 1, p.day) / (24 * HOUR_MS));
  return ROSTER[((dayNumber * 24 + p.hour) % ROSTER.length + ROSTER.length) % ROSTER.length];
}

function isWorldBossNpc(npc) {
  if (!npc) return false;
  const id = npc.getId?.() ?? npc.id;
  return ROSTER_IDS.has(Number(id)) || npc.__valWorldBoss === true;
}

// ---- Definitions ---------------------------------------------------------------------------------

function customRows() {
  return ROSTER.map((boss) => ({ kind: "npc", id: boss.id, baseId: boss.baseId, fields: { name: boss.name } }));
}

function copyBaseNpcCombatAnims(customId, baseId) {
  const NpcDefinition = core()?.NpcDefinition;
  if (!NpcDefinition?.forId) return false;
  const baseDef = NpcDefinition.forId(baseId);
  const customDef = NpcDefinition.forId(customId);
  if (!baseDef || !customDef || baseDef === NpcDefinition.DEFAULT || customDef === NpcDefinition.DEFAULT) return false;
  if (typeof baseDef.getDeathAnim === "function") customDef.deathAnim = baseDef.getDeathAnim();
  if (typeof baseDef.getDefenceAnim === "function") customDef.defenceAnim = baseDef.getDefenceAnim();
  if (typeof baseDef.getDeathTicks === "function") customDef.deathTicks = baseDef.getDeathTicks();
  if (typeof baseDef.getDeathSound === "function") customDef.deathSound = baseDef.getDeathSound();
  if (typeof baseDef.getHitSound === "function") customDef.hitSound = baseDef.getHitSound();
  return true;
}

function syncBossCombatAnimations() {
  for (const boss of ROSTER) copyBaseNpcCombatAnims(boss.id, boss.baseId);
}

function registerDefinitions() {
  const CD = core()?.CacheDefinitions;
  if (!CD?.registerCustomDefinitions) return false;
  try {
    const missing = customRows().filter((row) => {
      const owner = CD.getCustomDefinitionOwner?.("npc", row.id);
      return owner !== DEFINITION_SOURCE;
    });
    if (missing.length === ROSTER.length) {
      CD.registerCustomDefinitions(customRows(), DEFINITION_SOURCE);
      for (const boss of ROSTER) core()?.NpcDefinition?.invalidateCache?.(boss.id);
    }
    syncBossCombatAnimations();
    return true;
  } catch (error) {
    console.error("[ValHourlyWorldBoss] could not register world boss definitions:", error?.message ?? error);
    return false;
  }
}

// ---- Helpers -------------------------------------------------------------------------------------

function broadcast(text) {
  try {
    core()?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(text));
  } catch { /* no world */ }
}

function tell(player, text) {
  try { player?.sendMessage?.(text); } catch { /* mock */ }
}

function usernameOf(player) {
  return String(player?.getUsername?.() ?? player?.username ?? "");
}

function onlinePlayer(name) {
  const World = core()?.World;
  try {
    const p = World?.getPlayerByName?.(name);
    if (p && p.isRegistered?.() !== false) return p;
  } catch { /* mock */ }
  try {
    for (const p of World?.getPlayers?.() ?? []) {
      if (p && usernameOf(p).toLowerCase() === String(name).toLowerCase() && p.isRegistered?.() !== false) return p;
    }
  } catch { /* mock */ }
  return null;
}

function randInt(min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function formatDuration(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m <= 0) return s + "s";
  return m + "m " + String(s).padStart(2, "0") + "s";
}

function location(x, y, z) {
  const Location = core()?.Location;
  return Location ? new Location(x, y, z) : { x, y, z, getX: () => x, getY: () => y, getZ: () => z };
}

function hpFor(attackers) {
  const n = Math.max(1, Math.min(MAX_SCALED_ATTACKERS, attackers));
  return BASE_HP + HP_PER_EXTRA_ATTACKER * (n - 1);
}

function thresholdFor(spawn) {
  return Math.min(THRESHOLD_FLAT, Math.floor(spawn.maxHp * THRESHOLD_FRACTION));
}

function bossAlive(spawn) {
  if (!spawn?.npc) return false;
  const npc = spawn.npc;
  if (typeof npc.isRegistered === "function" && !npc.isRegistered() && !spawn.queuedOk) return false;
  return (npc.getHitpoints?.() ?? 1) > 0;
}

// ---- Lifecycle -----------------------------------------------------------------------------------

function spawnBoss(variant, options = {}) {
  if (!isEnabled() && !options.force) return { ok: false, reason: "disabled" };
  if (active) return { ok: false, reason: "active", active };
  const spot = SPOTS[variant === "wildy" ? "wildy" : "safe"];
  const boss = options.boss ?? rosterForHour(options.at ?? now());
  registerDefinitions();
  let npc = null;
  try {
    npc = hooks.spawnNpc
      ? hooks.spawnNpc({ id: boss.id, x: spot.x, y: spot.y, z: spot.z, wanderRadius: 0 })
      : api?.spawnNpc?.({ id: boss.id, x: spot.x, y: spot.y, z: spot.z, wanderRadius: 0, unique: "val-hourly-world-boss" });
  } catch (error) {
    console.error("[ValHourlyWorldBoss] spawn failed:", error?.message ?? error);
  }
  if (!npc) return { ok: false, reason: "spawn-failed" };
  npc.__valWorldBoss = true;
  npc.__skipDefaultRespawn = true;
  try { npc.setRespawn?.(0); } catch { /* mock */ }
  try { npc.getMovementCoordinator?.()?.setRadius?.(0); } catch { /* mock */ }
  try { npc.setScriptedMovement?.(true); } catch { /* mock */ }
  try { npc.setMultiCombat?.(true); } catch { /* mock */ }
  try { npc.setMaxHitpoints?.(BASE_HP); npc.setHitpoints?.(BASE_HP); } catch { /* mock */ }
  const at = now();
  active = {
    serial: ++spawnCounter,
    npc, boss, spot, wildy: spot.wildy,
    spawnedAt: at, expiresAt: at + LIFETIME_MS, warned: false,
    damage: new Map(), players: new Map(),
    maxHp: BASE_HP, attackTick: 0, scheduled: options.scheduled === true,
  };
  const mult = spot.wildy ? " <col=ff0000>WILDERNESS DOUBLE-LOOT variant</col> - double loot and double Boss mystery box rolls!" : "";
  broadcast("<col=ff0000>[World Boss]</col> " + boss.name + " has appeared " + spot.label + " (" + spot.x + ", " + spot.y + ")!" + mult +
    " It leaves in 25 minutes. Use ::wb to see it, ::wb tp to teleport there.");
  return { ok: true, spawn: active };
}

/**
 * A boss that died in combat is removed by the engine's own NPCDeathTask, which queues it for removal once its death
 * animation ends. Removing it here as well (the death hook runs just before that) left the queued removal to find an
 * unregistered NPC and log remove_queue_unregistered (npcId 50021, Graardor). So on the death path a dying, already
 * queued or already unregistered boss is left to the engine; a live boss (timeout, admin despawn, shutdown) is removed.
 */
function deathPathOwnsRemoval(npc) {
  try {
    if (typeof npc.isRegistered === "function" && !npc.isRegistered()) return true;
    if (typeof npc.isDyingFunction === "function" && npc.isDyingFunction()) return true;
    const queue = core()?.World?.getRemoveNPCQueue?.();
    if (Array.isArray(queue) && queue.includes(npc)) return true;
  } catch { /* treat as ours to remove */ }
  return false;
}

function removeBossNpc(spawn, { deathPath = false } = {}) {
  const npc = spawn?.npc;
  if (!npc) return;
  if (deathPath && deathPathOwnsRemoval(npc)) {
    spawn.npc = null;
    return;
  }
  try {
    npc.__skipDefaultRespawn = true;
    if (hooks.removeNpc) hooks.removeNpc(npc);
    else if (api?.removeNpc) api.removeNpc(npc);
    else core()?.World?.getNpcs?.()?.remove?.(npc);
  } catch { /* already gone */ }
  spawn.npc = null;
}

function despawnBoss(reason = "timeout") {
  if (!active) return false;
  const spawn = active;
  active = null;
  removeBossNpc(spawn);
  spawn.damage.clear();
  spawn.players.clear();
  if (reason === "timeout") {
    broadcast("<col=ff0000>[World Boss]</col> " + spawn.boss.name + " has left " + spawn.spot.label + " undefeated. The next World Boss arrives at the top of the hour.");
  }
  return true;
}

/** Called when the boss dies (death hook) or is found dead. */
function bossKilled(spawn = active, killer = null) {
  if (!spawn || spawn !== active || spawn.settled) return false;
  spawn.settled = true;
  active = null;
  const result = rewardSpawn(spawn, killer);
  removeBossNpc(spawn, { deathPath: true });
  spawn.damage.clear();
  spawn.players.clear();
  return result;
}

// ---- Damage & scaling ----------------------------------------------------------------------------

function recordDamage({ player, target, hit } = {}) {
  if (!active || !player || !target) return;
  if (target !== active.npc && !(isWorldBossNpc(target) && target.__valWorldBoss && target === active.npc)) return;
  const damage = Number(hit?.getTotalDamage?.() ?? hit?.getDamage?.() ?? hit?.damage ?? 0);
  if (!(damage > 0)) return;
  const name = usernameOf(player);
  if (!name) return;
  const key = name.toLowerCase();
  const before = active.damage.get(key) ?? 0;
  active.damage.set(key, before + damage);
  active.players.set(key, { name, player });
  scaleHp(active);
}

function scaleHp(spawn) {
  const unique = spawn.damage.size;
  const target = hpFor(unique);
  if (target <= spawn.maxHp) return 0;
  const delta = target - spawn.maxHp;
  spawn.maxHp = target;
  const npc = spawn.npc;
  try {
    const current = Number(npc.getHitpoints?.() ?? 0);
    npc.setMaxHitpoints?.(target);
    if (current > 0) npc.setHitpoints?.(current + delta);
  } catch { /* mock */ }
  return delta;
}

// ---- Rewards -------------------------------------------------------------------------------------

function itemStackable(id) {
  try {
    const def = core()?.ItemDefinition?.forId?.(id);
    if (def && typeof def.isStackable === "function") return def.isStackable() === true;
  } catch { /* mock */ }
  return true;
}

/** Inventory first, bank when it does not fit. Returns where it went. */
function deliver(player, id, amount) {
  if (hooks.deliver) return hooks.deliver(player, id, amount);
  const Item = core()?.Item;
  const inventory = player.getInventory?.();
  if (!Item || !inventory) return "none";
  const item = new Item(id, amount);
  const stackable = itemStackable(id);
  const fits = (inventory.getFreeSlots?.() ?? 0) > 0 || (stackable && inventory.containsNumber?.(id));
  if (fits) {
    inventory.addItem ? inventory.addItem(item) : inventory.add(item, false);
    try { inventory.refreshItems?.(); } catch { /* mock */ }
    return "inventory";
  }
  try {
    player.getBank?.(0)?.add?.(item, false);
    try { player.getBank?.(0)?.refreshItems?.(); } catch { /* mock */ }
    return "bank";
  } catch {
    try { inventory.forceAdd?.(player, item); return "ground"; } catch { return "none"; }
  }
}

function rollBundle(multiplier) {
  return LOOT_BUNDLE.map((row) => ({ id: row.id, name: row.name, amount: randInt(row.min, row.max) * multiplier }));
}

function itemName(id) {
  try { return core()?.ItemDefinition?.forId?.(id)?.getName?.() ?? String(id); } catch { return String(id); }
}

function giveRewards(player, rewards, header) {
  let banked = false;
  for (const item of rewards.items) {
    const where = deliver(player, item.id, item.amount);
    if (where === "bank" || where === "ground") banked = true;
  }
  tell(player, header + " " + rewards.items.map((i) => i.amount.toLocaleString("en-US") + " x " + i.name).join(", ") + "." +
    (banked ? " Some rewards did not fit in your inventory, so they were sent to your bank." : ""));
  for (const line of rewards.messages) tell(player, line);
  try { api?.emitCustomEvent?.("persistence:save", { player, reason: "world-boss" }); } catch { /* mock */ }
}

// ---- Top-3 damage recap --------------------------------------------------------------------------

const TOP_RECAP_SIZE = 3;

/**
 * Top damage dealers of a spawn: damage > 0 only, highest first; ties go to whoever dealt damage first
 * (Map insertion order, kept by the stable sort, the same rule the MVP uses), then username A-Z.
 */
/** Bots may fight the World Boss and keep loot, but never appear in its top-damage ranking or as MVP (Val). */
function isBotKey(spawn, key) {
  return spawn.players.get(key)?.player?.isPlayerBot?.() === true;
}

function topDamageRanking(spawn) {
  return [...spawn.damage.entries()]
    .map(([key, dmg], order) => ({ key, dmg: Number(dmg), order }))
    .filter((e) => e.dmg > 0 && !isBotKey(spawn, e.key))
    .sort((a, b) => b.dmg - a.dmg || a.order - b.order || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ key, dmg }) => ({ key, dmg, name: String(spawn.players.get(key)?.name || key) }));
}

/** "[World Boss] Top damage: 1. Alice (1,240), 2. Bob (980), 3. Carol (615)." or null with no damage. */
function topDamageRecapLine(spawn) {
  const top = topDamageRanking(spawn).slice(0, TOP_RECAP_SIZE);
  if (!top.length) return null;
  return "<col=ff0000>[World Boss]</col> Top damage: " +
    top.map((e, i) => (i + 1) + ". " + e.name + " (" + Math.floor(e.dmg).toLocaleString("en-US") + ")").join(", ") + ".";
}

/** Sends the recap to online participants only (never broadcast). Returns the line, or null. */
function sendTopDamageRecap(spawn) {
  try {
    const line = topDamageRecapLine(spawn);
    if (!line) return null;
    for (const { key, name } of topDamageRanking(spawn)) {
      try {
        // Same lookup the reward payout uses for qualifiers.
        const stored = spawn.players.get(key)?.player;
        const p = onlinePlayer(name) ?? (stored?.isRegistered?.() !== false ? stored : null);
        if (p) tell(p, line);
      } catch { /* one bad participant never blocks the others */ }
    }
    return line;
  } catch (error) {
    console.error("[ValHourlyWorldBoss] top damage recap failed:", error?.message ?? error);
    return null;
  }
}

function rewardSpawn(spawn, killer) {
  const multiplier = spawn.wildy ? 2 : 1;
  const rolls = spawn.wildy ? 2 : 1;
  const threshold = thresholdFor(spawn);
  const ranked = [...spawn.damage.entries()].filter(([, dmg]) => dmg > 0).sort((a, b) => b[1] - a[1]);
  const rankedPlayers = ranked.filter(([key]) => !isBotKey(spawn, key));
  const mvpKey = rankedPlayers.length ? rankedPlayers[0][0] : null;
  const qualifiers = ranked.filter(([, dmg]) => dmg >= threshold);
  const boxWinners = [];
  for (const [key, dmg] of qualifiers) {
    const name = spawn.players.get(key)?.name ?? key;
    const items = rollBundle(multiplier);
    const messages = [];
    let boxes = 0;
    for (let i = 0; i < rolls; i++) if (rng() < BOX_CHANCE) boxes++;
    if (boxes > 0) {
      items.push({ id: BOSS_MYSTERY_BOX, name: "Boss mystery box", amount: boxes });
      boxWinners.push(name + (boxes > 1 ? " (x" + boxes + ")" : ""));
    }
    const isMvp = key === mvpKey;
    if (isMvp) items.push({ id: COINS, name: "Coins", amount: MVP_BONUS_COINS * multiplier });
    messages.push("<col=ff0000>[World Boss]</col> You dealt " + Math.floor(dmg).toLocaleString("en-US") + " damage" +
      (boxes > 0 ? " and won " + (boxes > 1 ? boxes + " Boss mystery boxes" : "a Boss mystery box") + "!" : "."));
    if (isMvp) messages.push("<col=ff0000>[World Boss]</col> You were the MVP (top damage) and received a bonus " + (MVP_BONUS_COINS * multiplier).toLocaleString("en-US") + " coins!");
    const rewards = { items, messages, at: now() };
    const online = onlinePlayer(name) ?? (spawn.players.get(key)?.player?.isRegistered?.() !== false ? spawn.players.get(key)?.player : null);
    if (online) giveRewards(online, rewards, "<col=ff0000>[World Boss]</col> Your World Boss loot:");
    else {
      const prev = pendingRewards.get(key);
      if (prev) { prev.items.push(...items); prev.messages.push(...messages); }
      else pendingRewards.set(key, rewards);
    }
  }
  for (const [key, dmg] of ranked) {
    if (dmg >= threshold) continue;
    const p = onlinePlayer(spawn.players.get(key)?.name ?? key);
    if (p) tell(p, "<col=ff0000>[World Boss]</col> You dealt " + Math.floor(dmg) + " damage; " + threshold + " is needed to earn World Boss loot.");
  }
  const mvpName = mvpKey ? (spawn.players.get(mvpKey)?.name ?? mvpKey) : (killer ? usernameOf(killer) : "nobody");
  broadcast("<col=ff0000>[World Boss]</col> " + spawn.boss.name + (spawn.wildy ? " (Wilderness double-loot)" : "") + " has been defeated! MVP: " + mvpName +
    " with " + Math.floor(ranked[0]?.[1] ?? 0).toLocaleString("en-US") + " damage. " + qualifiers.length + " of " + ranked.length + " participants earned loot." +
    (boxWinners.length ? " Boss mystery box winners: " + boxWinners.join(", ") + "!" : ""));
  const topRecap = sendTopDamageRecap(spawn);
  return { threshold, qualifiers: qualifiers.map(([k]) => k), mvp: mvpKey, participants: ranked.length, boxWinners, topRecap };
}

function login({ player } = {}) {
  if (!player) return;
  const key = usernameOf(player).toLowerCase();
  const owed = pendingRewards.get(key);
  if (!owed) return;
  pendingRewards.delete(key);
  giveRewards(player, owed, "<col=ff0000>[World Boss]</col> Your World Boss loot from earlier:");
}

// ---- Combat --------------------------------------------------------------------------------------

function bossCentre(spawn) {
  const half = Math.floor(spawn.boss.size / 2);
  return { x: spawn.spot.x + half, y: spawn.spot.y + half, z: spawn.spot.z };
}

function inReach(spawn, player, reach = ATTACK_REACH) {
  return tileDistance(spawn, player) <= reach;
}

/** Chebyshev distance from the player to the boss's footprint, or Infinity on another plane. */
function tileDistance(spawn, player) {
  const loc = player?.getLocation?.();
  if (!loc) return Infinity;
  const px = loc.getX(), py = loc.getY(), pz = loc.getZ?.() ?? 0;
  if (pz !== spawn.spot.z) return Infinity;
  const s = spawn.boss.size;
  const dx = px < spawn.spot.x ? spawn.spot.x - px : px > spawn.spot.x + s - 1 ? px - (spawn.spot.x + s - 1) : 0;
  const dy = py < spawn.spot.y ? spawn.spot.y - py : py > spawn.spot.y + s - 1 ? py - (spawn.spot.y + s - 1) : 0;
  return Math.max(dx, dy);
}

function eligiblePlayer(player) {
  if (!player || player.isRegistered?.() === false) return false;
  return (player.getHitpoints?.() ?? 1) > 0;
}

/**
 * Everyone the boss may hit (MAR-195): players who damaged it, plus any other online player within
 * 16 tiles of its footprint (someone shooting it who has not landed a hit yet). No line-of-sight
 * check: whatever a player can hit the boss from, the boss hits back.
 */
function attackCandidates(spawn) {
  const seen = new Set();
  const out = [];
  const add = (player, attacker) => {
    const p = onlinePlayer(usernameOf(player)) ?? player;
    if (!eligiblePlayer(p)) return;
    const key = usernameOf(p).toLowerCase();
    if (seen.has(key)) return;
    const dist = tileDistance(spawn, p);
    if (!(dist <= RANGE_ATTACK_REACH)) return;
    seen.add(key);
    out.push({ key, player: p, dist, attacker });
  };
  for (const { player } of spawn.players.values()) add(player, true);
  try {
    for (const p of core()?.World?.getPlayers?.() ?? []) if (p) add(p, false);
  } catch { /* no world */ }
  return out;
}

/** Round-robin over the pool so every player in reach takes a turn being hit. */
function rotateTarget(spawn, pool) {
  pool.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const last = spawn.lastTargetKey;
  let pick = pool.find((c) => last == null || c.key > last);
  if (!pick) pick = pool[0];
  spawn.lastTargetKey = pick.key;
  return pick;
}

function sendRangeProjectile(spawn, target) {
  const range = spawn.boss.range;
  const delay = range?.delay ?? 40;
  const Projectile = core()?.Projectile;
  let end = delay + 30;
  let delayTicks = Math.max(1, Math.ceil(end / 30));
  try {
    if (Projectile?.arrivalCycles) {
      end = Projectile.arrivalCycles(spawn.npc, target, delay);
      delayTicks = Projectile.ticksToLand ? Projectile.ticksToLand(end) : Math.max(1, Math.ceil(end / 30));
    }
  } catch { /* mock entity without full Location */ }
  try {
    if (hooks.projectile) { hooks.projectile(spawn.npc, target, range, { end, delayTicks }); return delayTicks; }
    if (!Projectile?.createProjectile || !range) return delayTicks;
    Projectile.createProjectile(spawn.npc, target, range.projectile, delay, end, range.startHeight, range.endHeight)
      .sendProjectile();
  } catch { /* visuals only */ }
  return delayTicks;
}

function attack(spawn) {
  const all = attackCandidates(spawn);
  if (!all.length) return null;
  // Players who damaged it come first; bystanders only when no attacker is in reach.
  const attackers = all.filter((c) => c.attacker);
  const pick = rotateTarget(spawn, attackers.length ? attackers : all);
  const target = pick.player;
  const melee = pick.dist <= ATTACK_REACH;
  const npc = spawn.npc;
  try { npc.setPositionToFace?.(target.getLocation()); } catch { /* mock */ }
  try {
    const Animation = core()?.Animation;
    const anim = melee ? spawn.boss.attackAnim : (spawn.boss.range?.anim ?? spawn.boss.attackAnim);
    if (Animation && anim > 0) npc.performAnimation?.(new Animation(anim));
  } catch { /* mock */ }
  const delayTicks = melee ? 0 : sendRangeProjectile(spawn, target);
  // Same 0-18 roll as before for melee and ranged/magic alike (direct hit, no protection-prayer stage).
  const damage = randInt(0, ATTACK_MAX_HIT);
  try {
    const { HitDamage, HitMask, PendingHit, CombatType, CombatFactory } = core() ?? {};
    if (hooks.hit) {
      hooks.hit(target, damage, delayTicks);
    } else if (!melee && PendingHit && CombatType && CombatFactory?.addPendingHit) {
      const method = spawn.boss.range?.style === "magic" ? CombatFactory.MAGIC_COMBAT : CombatFactory.RANGED_COMBAT;
      const pending = new PendingHit(npc, target, method, {
        damage,
        delay: delayTicks,
        rollAccuracy: false,
        experience: false,
        bypassProtectionPrayer: true,
        handleAfterHitEffects: false,
      });
      CombatFactory.addPendingHit(pending);
    } else if (HitDamage && HitMask) {
      target.getCombat?.()?.getHitQueue?.()?.addPendingDamage?.([new HitDamage(damage, damage > 0 ? HitMask.RED : HitMask.BLUE)]);
    }
  } catch { /* mock */ }
  return { target, damage, style: melee ? "melee" : (spawn.boss.range?.style ?? "ranged"), distance: pick.dist, delayTicks };
}

// ---- Ticking & schedule --------------------------------------------------------------------------

function checkSchedule(ms = now()) {
  const p = etParts(ms);
  if (p.minute !== 0) return false;
  const key = hourKey(ms);
  if (lastScheduledHour === key) return false;
  lastScheduledHour = key;
  if (active) return false;
  return spawnBoss(variantForHour(ms), { scheduled: true, at: ms }).ok;
}

function tick() {
  if (!isEnabled()) return;
  const ms = now();
  checkSchedule(ms);
  if (!active) return;
  const spawn = active;
  if (!bossAlive(spawn)) {
    // Died through combat (death hook normally settles first) or vanished.
    if ((spawn.npc?.getHitpoints?.() ?? 0) <= 0 && spawn.npc) bossKilled(spawn);
    else { active = null; spawn.damage.clear(); spawn.players.clear(); }
    return;
  }
  if (ms >= spawn.expiresAt) {
    despawnBoss("timeout");
    return;
  }
  if (!spawn.warned && spawn.expiresAt - ms <= WARNING_MS) {
    spawn.warned = true;
    broadcast("<col=ff0000>[World Boss]</col> " + spawn.boss.name + " leaves in 5 minutes!");
  }
  spawn.attackTick++;
  if (spawn.attackTick % ATTACK_EVERY_TICKS === 0) attack(spawn);
  for (const [key, owed] of pendingRewards) if (ms - owed.at > PENDING_TTL_MS) pendingRewards.delete(key);
}

function startClock() {
  if (tickTask || !isEnabled()) return;
  const c = core();
  if (!c?.Task || !c?.TaskManager) return;
  const { Task, TaskManager, GameConstants } = c;
  const rate = GameConstants?.GAME_ENGINE_PROCESSING_CYCLE_RATE ?? TICK_MS;
  tickTask = new (class WorldBossClock extends Task {
    constructor() { super(Math.max(1, Math.round(TICK_MS / rate)), TASK_KEY); }
    execute() { try { tick(); } catch (error) { console.error("[ValHourlyWorldBoss] tick failed:", error); } }
  })();
  TaskManager.submit(tickTask);
}

function stopClock() {
  if (tickTask) { try { tickTask.stop(); } catch { /* stopped */ } }
  tickTask = null;
  try { core()?.TaskManager?.cancelTasks?.(TASK_KEY); } catch { /* none */ }
}

function onStartup() {
  started = true;
  registerDefinitions();
  startClock();
}

function onShutdown() {
  stopClock();
  if (active) {
    const spawn = active;
    active = null;
    removeBossNpc(spawn);
    spawn.damage.clear();
    spawn.players.clear();
  }
  started = false;
}

function npcDied({ npc } = {}) {
  if (!active || !npc) return;
  if (npc === active.npc || (npc.__valWorldBoss === true && isWorldBossNpc(npc) && npc.getId?.() === active.npc?.getId?.())) {
    bossKilled(active);
  }
}

/** The world boss drops nothing of its own (bones, contextual drops); rewards are paid by damage. */
function claimDrops(event) {
  if (event?.npc && event.npc.__valWorldBoss === true && isWorldBossNpc(event.npc)) event.handled = true;
}

// ---- Commands ------------------------------------------------------------------------------------

function isAdmin(player) {
  try {
    const PR = core()?.PlayerRights;
    if (PR?.hasAdminRights) return PR.hasAdminRights(player) === true;
  } catch { /* mock */ }
  const rights = player?.getRights?.();
  const id = rights?.getId?.() ?? rights;
  return Number.isInteger(id) && id >= 2;
}

function statusLines() {
  if (!isEnabled()) return ["The Hourly World Boss is currently disabled."];
  const ms = now();
  if (active && bossAlive(active)) {
    const s = active;
    const hp = Math.max(0, Number(s.npc.getHitpoints?.() ?? 0));
    return [
      "<col=ff0000>[World Boss]</col> " + s.boss.name + " is at " + s.spot.label + " (" + s.spot.x + ", " + s.spot.y + ")" +
        (s.wildy ? " - <col=ff0000>WILDERNESS, double loot</col>!" : " - safe multi-combat area."),
      "HP: " + hp.toLocaleString("en-US") + " / " + s.maxHp.toLocaleString("en-US") + ". Leaves in " + formatDuration(s.expiresAt - ms) +
        ". Loot needs " + thresholdFor(s) + " damage. Use ::wb tp to teleport there.",
    ];
  }
  const next = ms + msUntilNextHour(ms);
  const variant = variantForHour(next);
  const boss = rosterForHour(next);
  return [
    "<col=ff0000>[World Boss]</col> No World Boss is active. The next one, " + boss.name + ", arrives in " + formatDuration(next - ms) +
      " (top of the hour) " + (variant === "wildy" ? "in the Wilderness (double loot)." : SPOTS.safe.label + " (safe)."),
    "World Bosses spawn every hour at :00 ET and stay 25 minutes.",
  ];
}

function landingFor(spawn) {
  const half = Math.floor(spawn.boss.size / 2);
  return location(spawn.spot.x + half, spawn.spot.y - 1, spawn.spot.z);
}

function doTeleport(player, spawn) {
  if (!active || active !== spawn) {
    tell(player, "<col=ff0000>[World Boss]</col> That World Boss is no longer there.");
    return;
  }
  const dest = landingFor(spawn);
  const TeleportHandler = core()?.TeleportHandler;
  const TT = core()?.TeleportType;
  if (!TeleportHandler?.teleport) return;
  const go = () => TeleportHandler.teleport(player, dest, TT?.NORMAL ?? TT?.MODERN, false);
  if (TeleportHandler.confirm) TeleportHandler.confirm(player, dest, go);
  else go();
}

function teleportCommand(player) {
  if (!active || !bossAlive(active)) {
    for (const line of statusLines()) tell(player, line);
    return;
  }
  const spawn = active;
  if (!spawn.wildy) {
    doTeleport(player, spawn);
    return;
  }
  const level = (() => { try { return core()?.Wilderness?.levelAt?.(spawn.spot.x, spawn.spot.y) ?? 3; } catch { return 3; } })();
  const title = "Warning: this World Boss is in the Wilderness (level " + level + ")! Other players can attack you there.";
  const yes = () => doTeleport(player, spawn);
  if (api?.sendMultiChatboxPrompt) {
    api.sendMultiChatboxPrompt(player, title, "Yes, teleport me into the Wilderness.", yes, "No, I want to stay here.", () => {});
  } else if (hooks.prompt) {
    hooks.prompt(player, title, yes);
  } else {
    tell(player, title + " Teleport cancelled.");
  }
}

function command({ player, parts } = {}) {
  if (!player) return true;
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub === "spawn" || sub === "despawn") {
    if (!isAdmin(player)) {
      tell(player, "You do not have the rights to use that command.");
      return true;
    }
    if (!isEnabled()) {
      tell(player, "The Hourly World Boss is currently disabled.");
      return true;
    }
    if (sub === "despawn") {
      tell(player, despawnBoss("admin") ? "World Boss despawned." : "No World Boss is active.");
      return true;
    }
    const want = String(parts?.[2] ?? "").toLowerCase();
    if (want && !["safe", "wildy", "wilderness", "wild"].includes(want)) {
      tell(player, "Usage: ::wb spawn [safe|wildy]");
      return true;
    }
    if (active) {
      tell(player, "A World Boss is already active: " + active.boss.name + " at " + active.spot.label + ". Use ::wb despawn first.");
      return true;
    }
    const variant = want ? (want === "safe" ? "safe" : "wildy") : variantForHour();
    const result = spawnBoss(variant);
    tell(player, result.ok ? "Spawned " + result.spawn.boss.name + " at " + result.spawn.spot.label + "." : "Could not spawn the World Boss (" + result.reason + ").");
    return true;
  }
  if (sub === "tp" || sub === "teleport" || sub === "tele") {
    if (!isEnabled()) { tell(player, "The Hourly World Boss is currently disabled."); return true; }
    teleportCommand(player);
    return true;
  }
  for (const line of statusLines()) tell(player, line);
  return true;
}

module.exports = {
  name: "ValHourlyWorldBoss",
  description: "Val: Hourly World Boss at :00 America/New_York - rotating boss, safe or Wilderness double-loot spot, scaled HP, damage-based loot and Boss mystery box rolls. ::wb / ::worldboss.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Hourly World Boss",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Spawns a World Boss every hour at :00 ET for 25 minutes. ::wb shows it, ::wb tp teleports there.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    registerDefinitions();
    pluginApi.onServerStartup?.(onStartup);
    pluginApi.onServerShutdown?.(onShutdown);
    pluginApi.onNpcDeath?.(npcDied);
    pluginApi.onPlayerDealtDamage?.(recordDamage);
    pluginApi.onPlayerLogin?.(login);
    pluginApi.onCustomEvent?.("npc-drops:claim", claimDrops);
    pluginApi.registerCommand?.("wb", command, undefined, "Hourly World Boss status (::wb), teleport (::wb tp); admin: ::wb spawn [safe|wildy], ::wb despawn");
    pluginApi.registerCommand?.("worldboss", command, undefined, "Hourly World Boss status (::worldboss), teleport (::worldboss tp)");
  },
  _test: {
    SWITCH, ROSTER, ROSTER_IDS, SPOTS, BASE_HP, HP_PER_EXTRA_ATTACKER, MAX_HP, LIFETIME_MS, THRESHOLD_FLAT, THRESHOLD_FRACTION,
    BOX_CHANCE, BOSS_MYSTERY_BOX, LOOT_BUNDLE, MVP_BONUS_COINS, ATTACK_MAX_HIT, RANGE_ATTACK_REACH, TOP_RECAP_SIZE,
    isEnabled, etParts, hourKey, msUntilNextHour, variantForHour, rosterForHour, hpFor, thresholdFor, customRows, registerDefinitions,
    spawnBoss, despawnBoss, bossKilled, npcDied, recordDamage, scaleHp, rewardSpawn, tick, checkSchedule, attack, inReach, tileDistance,
    topDamageRanking, topDamageRecapLine, sendTopDamageRecap,
    command, statusLines, teleportCommand, login, claimDrops, onStartup, onShutdown, startClock, stopClock, landingFor, isWorldBossNpc,
    getActive: () => active,
    getPending: () => pendingRewards,
    getTickTask: () => tickTask,
    setApi: (value) => { api = value; },
    setClock: (ms) => { clock = ms; },
    setRng: (fn) => { rng = fn ?? Math.random; },
    setHooks: (value) => { hooks = value ?? {}; },
    reset: () => { active = null; lastScheduledHour = null; pendingRewards.clear(); stopClock(); },
  },
};
