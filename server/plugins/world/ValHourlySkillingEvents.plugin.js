"use strict";

/**
 * Val (MAR-165): Hourly Skilling Events - Shooting Stars and Evil Trees.
 *
 * At :30 America/New_York, at most once per hour, a skilling event appears for 25 minutes (gone at :55,
 * before the :00 Hourly World Boss): a Shooting Star on even ET hours, an Evil Tree on odd ET hours.
 * Only one skilling event is active at a time. Everyone online gets a broadcast with the event, its
 * location and the teleport command; a warning goes out 5 minutes before it leaves, and a broadcast
 * when it leaves.
 *
 * Shooting Star: the real OSRS Crashed Star objects, starting at size 6 (41224) and stepping down
 * 41225..41229 (sizes 5..1) as it is mined. Each size has its own HP in "dust" points. Anyone with a
 * usable pickaxe can mine every size (Mining 1); each success gives Stardust (25527) and Mining XP,
 * both growing with the size, and a Mining level of at least size x 10 adds bonus Stardust and XP.
 * Each size mined out gives everyone who mined that size a small reward; mining out size 1 depletes
 * the star and pays everyone who mined at least STAR_THRESHOLD successes.
 *
 * Evil Tree: no Evil Tree exists in OSRS, so it is a custom loc (65005) cloned from the real 2x2 Dead
 * tree 1282, named "Evil Tree" with Chop and Feed options (custom definitions are sent to the client
 * by the server, so no client rebuild). Chop gives Woodcutting XP and Kindling (9094) and takes 1 HP;
 * Feed (or using Kindling or Logs on it) burns kindling, gives Firemaking XP and takes 2 HP. When its
 * HP reaches 0 everyone who helped at least TREE_THRESHOLD times gets the completion bundle.
 *
 * Rewards go to the inventory, then the bank when the inventory is full; offline players get them on
 * login.
 *
 * Commands: ::star / ::tree teleport to that event while it is active, otherwise show status and the
 * countdown; ::skillingevent shows status/countdown, ::skillingevent tp teleports to whichever is
 * active. ::stardust shows your Stardust and redemption options, ::stardust buy <n> redeems.
 * Administrators: ::star spawn|despawn, ::tree spawn|despawn, ::skillingevent spawn [star|tree]|despawn.
 * The natural Shooting Stars keep their owner command as ::star natural [spawn ...].
 * All teleports go through TeleportHandler.confirm; every spot is safe (outside the Wilderness).
 *
 * Switch "Val:hourlySkillingEvents": unset in world.json; ON live outside node --test, OFF under
 * node --test; an explicit boolean in world.json / world.local.json wins.
 */

const SWITCH = "Val:hourlySkillingEvents";
const TIME_ZONE = "America/New_York";
const DEFINITION_SOURCE = "ValHourlySkillingEvents";
const TASK_KEY = "val-hourly-skilling-events:tick";
const TICK_MS = 600;
const HOUR_MS = 60 * 60 * 1000;

const SPAWN_MINUTE = 30;
const LIFETIME_MS = 25 * 60 * 1000;
const WARNING_MS = 5 * 60 * 1000;
const PENDING_TTL_MS = 7 * 24 * HOUR_MS;

const COINS = 995;
const STARDUST = 25527;
const KINDLING = 9094;
const TINDERBOX = 590;
const CRYSTAL_KEY = 989;
const BIRD_NEST = 5070;
const LOGS = 1511;
const NOTED_WILLOW_LOGS = 1520;
const NOTED_YEW_LOGS = 1516;
const NOTED_COAL = 454;
const BAG_FULL_OF_GEMS = 25537;
const SOFT_CLAY_PACK = 25533;

/** Real OSRS Crashed Star locs by size (star_size_<n>_star). */
const STAR_LOCS = { 6: 41224, 5: 41225, 4: 41226, 3: 41227, 2: 41228, 1: 41229 };
const STAR_LOC_IDS = new Set(Object.values(STAR_LOCS));
/** Size -> HP (successful mines needed to step down). Total 170. */
const STAR_TIER_HP = { 6: 30, 5: 30, 4: 30, 3: 28, 2: 26, 1: 26 };
const STAR_START_SIZE = 6;
const STAR_THRESHOLD = 5;

const EVIL_TREE_ID = 65005;
const EVIL_TREE_BASE_ID = 1282;
const TREE_HP = 150;
const TREE_THRESHOLD = 8;
const CHOP_DAMAGE = 1;
const FEED_DAMAGE = 2;

const STAR_ATTEMPT_TICKS = 4;
const TREE_ATTEMPT_TICKS = 4;
const SUCCESS_CHANCE = 0.55;

const LIGHT_ANIM = 733;

/**
 * Verified spots: plane 0, clipping 0 on the 2x2 footprint and the 2-tile ring around it (36 tiles),
 * no water, no objects other than floor decorations, no NPC spawns within 4 tiles, outside the
 * Wilderness and far from the Edgeville hub (x 3075..3105, y 3470..3510).
 */
const STAR_SPOTS = [
  { key: "lumbridge", x: 3218, y: 3245, z: 0, label: "Lumbridge, north-east of the castle" },
  { key: "varrock", x: 3195, y: 3435, z: 0, label: "west Varrock" },
  { key: "falador", x: 2968, y: 3404, z: 0, label: "north Falador" },
];
const TREE_SPOTS = [
  { key: "seers", x: 2749, y: 3476, z: 0, label: "Seers' Village, east of the bank" },
  { key: "yanille", x: 2625, y: 3080, z: 0, label: "Yanille, south of the bank" },
  { key: "ardougne", x: 2674, y: 3290, z: 0, label: "East Ardougne market" },
  { key: "ge", x: 3148, y: 3495, z: 0, label: "west of the Grand Exchange" },
];

/** ::stardust buy <n>: cost in Stardust -> reward. */
const STARDUST_OFFERS = [
  { key: "gems", cost: 40, items: [{ id: BAG_FULL_OF_GEMS, amount: 1 }], label: "Bag full of gems" },
  { key: "clay", cost: 20, items: [{ id: SOFT_CLAY_PACK, amount: 1 }], label: "Soft clay pack" },
  { key: "coal", cost: 15, items: [{ id: NOTED_COAL, amount: 50 }], label: "50 coal (noted)" },
  { key: "coins", cost: 10, items: [{ id: COINS, amount: 20000 }], label: "20,000 coins" },
];

const etFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

let api = null;
let clock = null;
let rng = Math.random;
let tickTask = null;
/** The live event, or null. */
let active = null;
let spawnCounter = 0;
/** ET hour key of the last scheduled spawn, so each :30 spawns once. */
let lastScheduledHour = null;
/** username (lower case) -> { items: [{id, amount, name}], messages: [], at } */
const pendingRewards = new Map();
/** player -> { kind: "mine"|"chop"|"feed", event, nextTick, tool } */
const sessions = new Map();
let hooks = {};

// ---- Switch & time -------------------------------------------------------------------------------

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
  return pluginManager()?.getCoreApi?.() ?? null;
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

function hourNumber(ms) {
  const p = etParts(ms);
  return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / (24 * HOUR_MS)) * 24 + p.hour;
}

/** Even ET hours: Shooting Star; odd ET hours: Evil Tree. */
function typeForHour(ms = now()) {
  return etParts(ms).hour % 2 === 0 ? "star" : "tree";
}

/** Milliseconds until the next :30. */
function msUntilNextHalf(ms = now()) {
  const p = etParts(ms);
  const into = (p.minute * 60 + p.second) * 1000 + ((ms % 1000) + 1000) % 1000;
  const half = 30 * 60 * 1000;
  return into < half ? half - into : HOUR_MS + half - into;
}

/** Type and time of the next scheduled event. */
function nextScheduled(ms = now()) {
  const at = ms + msUntilNextHalf(ms);
  return { at, type: typeForHour(at) };
}

function spotFor(type, ms = now()) {
  const spots = type === "star" ? STAR_SPOTS : TREE_SPOTS;
  const n = Math.floor(hourNumber(ms) / 2);
  return spots[((n % spots.length) + spots.length) % spots.length];
}

// ---- Helpers -------------------------------------------------------------------------------------

function broadcast(text) {
  try { core()?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(text)); } catch { /* no world */ }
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

function itemName(id) {
  try { return core()?.ItemDefinition?.forId?.(id)?.getName?.() ?? String(id); } catch { return String(id); }
}

function skillLevel(player, skill) {
  try { return Number(player.getSkillManager().getCurrentLevel(skill)) || 1; } catch { return 1; }
}

function addXp(player, skill, xp) {
  try { player.getSkillManager().addExperiences(skill, xp); } catch { /* mock */ }
}

function animate(player, anim) {
  try {
    const Animation = core()?.Animation;
    if (!Animation || anim == null) return;
    player.performAnimation?.(anim instanceof Animation ? anim : new Animation(anim));
  } catch { /* mock */ }
}

function resetAnimation(player) {
  try {
    const Animation = core()?.Animation;
    if (Animation?.DEFAULT_RESET_ANIMATION) player.performAnimation?.(Animation.DEFAULT_RESET_ANIMATION);
  } catch { /* mock */ }
}

function eventName(type) {
  return type === "star" ? "Shooting Star" : "Evil Tree";
}

function tag(type) {
  return type === "star" ? "<col=0000ff>[Shooting Star]</col> " : "<col=0a7a0a>[Evil Tree]</col> ";
}

const TAG = "<col=7f00ff>[Skilling Event]</col> ";

/** Is the player on a tile touching the 2x2 footprint (x..x+1, y..y+1)? */
function besideEvent(player, ev) {
  const loc = player?.getLocation?.();
  if (!loc) return false;
  const px = loc.getX(), py = loc.getY(), pz = loc.getZ?.() ?? 0;
  if (pz !== ev.spot.z) return false;
  return px >= ev.spot.x - 1 && px <= ev.spot.x + 2 && py >= ev.spot.y - 1 && py <= ev.spot.y + 2;
}

function contribution(ev, player) {
  const name = usernameOf(player);
  const key = name.toLowerCase();
  let c = ev.contrib.get(key);
  if (!c) {
    c = { name, player, actions: 0, tierActions: 0 };
    ev.contrib.set(key, c);
  }
  c.player = player;
  return c;
}

// ---- Definitions ---------------------------------------------------------------------------------

function customRows() {
  return [{
    kind: "loc", id: EVIL_TREE_ID, baseId: EVIL_TREE_BASE_ID,
    fields: { name: "Evil Tree", actions: ["Chop", "Feed", "Inspect", null, null] },
  }];
}

function registerDefinitions() {
  const CD = core()?.CacheDefinitions;
  if (!CD?.registerCustomDefinitions) return false;
  try {
    if (CD.getCustomDefinitionOwner?.("loc", EVIL_TREE_ID) === DEFINITION_SOURCE) return true;
    CD.registerCustomDefinitions(customRows(), DEFINITION_SOURCE);
    core()?.ObjectDefinition?.invalidateCache?.(EVIL_TREE_ID);
    return true;
  } catch (error) {
    console.error("[ValHourlySkillingEvents] could not register the Evil Tree definition:", error?.message ?? error);
    return false;
  }
}

// ---- Objects -------------------------------------------------------------------------------------

function placeObject(ev, id) {
  removeObject(ev);
  try {
    if (hooks.placeObject) { ev.object = hooks.placeObject(id, ev.spot); return; }
    const c = core();
    if (!c?.GameObject || !c?.ObjectManager) return;
    c.RegionManager?.loadMapFiles?.(ev.spot.x, ev.spot.y);
    const obj = new c.GameObject(id, new c.Location(ev.spot.x, ev.spot.y, ev.spot.z), 10, 0, null);
    c.ObjectManager.register(obj, true);
    ev.object = obj;
  } catch (error) {
    console.error("[ValHourlySkillingEvents] could not place object", id, error?.message ?? error);
  }
}

function removeObject(ev) {
  if (!ev?.object) return;
  try {
    if (hooks.removeObject) hooks.removeObject(ev.object);
    else core()?.ObjectManager?.deregister?.(ev.object, true);
  } catch { /* already gone */ }
  ev.object = null;
}

// ---- Lifecycle -----------------------------------------------------------------------------------

function spawnEvent(type, options = {}) {
  if (!isEnabled() && !options.force) return { ok: false, reason: "disabled" };
  if (active) return { ok: false, reason: "active", active };
  type = type === "tree" ? "tree" : "star";
  const at = now();
  const spot = options.spot ?? spotFor(type, options.at ?? at);
  if (type === "tree") registerDefinitions();
  active = {
    serial: ++spawnCounter, type, spot,
    spawnedAt: at, expiresAt: at + LIFETIME_MS, warned: false,
    object: null, contrib: new Map(), scheduled: options.scheduled === true,
  };
  if (type === "star") {
    active.size = STAR_START_SIZE;
    active.hp = STAR_TIER_HP[STAR_START_SIZE];
    active.maxHp = STAR_TIER_HP[STAR_START_SIZE];
    placeObject(active, STAR_LOCS[STAR_START_SIZE]);
  } else {
    active.hp = TREE_HP;
    active.maxHp = TREE_HP;
    placeObject(active, EVIL_TREE_ID);
  }
  const cmd = type === "star" ? "::star" : "::tree";
  const what = type === "star"
    ? "A <col=0000ff>Shooting Star</col> (size " + STAR_START_SIZE + ") has crashed"
    : "An <col=0a7a0a>Evil Tree</col> has sprouted";
  broadcast(TAG + what + " at " + spot.label + " (" + spot.x + ", " + spot.y + ")! It leaves in 25 minutes. Teleport: " +
    cmd + " or ::skillingevent tp.");
  return { ok: true, event: active };
}

function stopSessionsFor(ev) {
  for (const [player, s] of sessions) if (s.event === ev) { sessions.delete(player); resetAnimation(player); }
}

function despawnEvent(reason = "timeout") {
  if (!active) return false;
  const ev = active;
  active = null;
  stopSessionsFor(ev);
  removeObject(ev);
  if (reason === "timeout") {
    const helpers = [...ev.contrib.values()].filter((c) => c.actions > 0).length;
    broadcast(tag(ev.type) + "The " + eventName(ev.type) + " at " + ev.spot.label + " has " +
      (ev.type === "star" ? "crumbled away" : "withered away") + " before it was finished (" + helpers +
      " player" + (helpers === 1 ? "" : "s") + " helped). " + nextEventText());
  }
  ev.contrib.clear();
  return true;
}

function nextEventText() {
  const next = nextScheduled();
  return "The next skilling event, a " + eventName(next.type) + ", arrives in " + formatDuration(next.at - now()) + ".";
}

function completeEvent(ev) {
  if (!ev || ev !== active || ev.settled) return null;
  ev.settled = true;
  active = null;
  stopSessionsFor(ev);
  removeObject(ev);
  const result = ev.type === "star" ? rewardStar(ev) : rewardTree(ev);
  ev.contrib.clear();
  return result;
}

// ---- Rewards -------------------------------------------------------------------------------------

function itemStackable(id) {
  try {
    const def = core()?.ItemDefinition?.forId?.(id);
    if (def && typeof def.isStackable === "function") return def.isStackable() === true;
    if (def && typeof def.stackable === "boolean") return def.stackable;
  } catch { /* mock */ }
  return id === COINS || id === STARDUST;
}

/** Inventory first, bank when it does not fit. Returns where it went. */
function deliver(player, id, amount) {
  if (hooks.deliver) return hooks.deliver(player, id, amount);
  const Item = core()?.Item;
  const inventory = player.getInventory?.();
  if (!Item || !inventory) return "none";
  const item = new Item(id, amount);
  const stackable = itemStackable(id);
  const fits = (inventory.getFreeSlots?.() ?? 0) > 0 || (stackable && (inventory.getAmount?.(id) ?? 0) > 0);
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

function giveRewards(player, rewards, header) {
  let banked = false;
  for (const item of rewards.items) {
    if (!(item.amount > 0)) continue;
    const where = deliver(player, item.id, item.amount);
    if (where === "bank" || where === "ground") banked = true;
  }
  if (rewards.items.length) {
    tell(player, header + " " + rewards.items.filter((i) => i.amount > 0)
      .map((i) => i.amount.toLocaleString("en-US") + " x " + (i.name ?? itemName(i.id))).join(", ") + "." +
      (banked ? " Some rewards did not fit in your inventory, so they were sent to your bank." : ""));
  }
  for (const line of rewards.messages ?? []) tell(player, line);
  try { api?.emitCustomEvent?.("persistence:save", { player, reason: "hourly-skilling-event" }); } catch { /* mock */ }
}

function payOrOwe(c, rewards, header) {
  const online = onlinePlayer(c.name) ?? (c.player?.isRegistered?.() !== false ? c.player : null);
  if (online) { giveRewards(online, rewards, header); return "online"; }
  const key = c.name.toLowerCase();
  const prev = pendingRewards.get(key);
  if (prev) { prev.items.push(...rewards.items); prev.messages.push(...(rewards.messages ?? [])); prev.header = header; }
  else pendingRewards.set(key, { items: [...rewards.items], messages: [...(rewards.messages ?? [])], header, at: now() });
  return "pending";
}

function item(id, amount, name) {
  return { id, amount, name: name ?? itemName(id) };
}

/** Everyone who mined the size that just stepped down. */
function tierDownBonus(ev, size) {
  for (const c of ev.contrib.values()) {
    if (!(c.tierActions > 0)) continue;
    c.tierActions = 0;
    const rewards = {
      items: [item(COINS, 5000 + 1000 * size), item(STARDUST, 5 + size)],
      messages: [tag("star") + "The star crumbles to size " + (size - 1) + "! Your share for mining size " + size + ":"],
    };
    payOrOwe(c, rewards, tag("star") + "Size " + size + " reward:");
  }
}

function rewardStar(ev) {
  const rewarded = [];
  for (const [key, c] of ev.contrib) {
    if (c.actions < STAR_THRESHOLD) {
      const p = onlinePlayer(c.name);
      if (p) tell(p, tag("star") + "You mined the star " + c.actions + " time" + (c.actions === 1 ? "" : "s") + "; " +
        STAR_THRESHOLD + " is needed to earn the depletion reward.");
      continue;
    }
    const items = [
      item(COINS, 75000 + Math.min(c.actions, 60) * 1000),
      item(STARDUST, 40 + Math.min(c.actions, 60)),
    ];
    if (rng() < 0.5) items.push(item(BAG_FULL_OF_GEMS, 1));
    if (rng() < 0.25) items.push(item(SOFT_CLAY_PACK, 1));
    payOrOwe(c, { items, messages: [tag("star") + "You mined the star " + c.actions + " times."] },
      tag("star") + "The star is depleted! Your reward:");
    rewarded.push(key);
  }
  broadcast(tag("star") + "The Shooting Star at " + ev.spot.label + " has been mined out! " + rewarded.length +
    " player" + (rewarded.length === 1 ? "" : "s") + " earned the depletion reward. " + nextEventText());
  return { rewarded };
}

function rewardTree(ev) {
  const rewarded = [];
  for (const [key, c] of ev.contrib) {
    if (c.actions < TREE_THRESHOLD) {
      const p = onlinePlayer(c.name);
      if (p) tell(p, tag("tree") + "You helped " + c.actions + " time" + (c.actions === 1 ? "" : "s") + "; " +
        TREE_THRESHOLD + " is needed to earn the Evil Tree reward.");
      continue;
    }
    const items = [
      item(COINS, 75000 + Math.min(c.actions, 60) * 1000),
      item(NOTED_WILLOW_LOGS, randInt(30, 50)),
      item(NOTED_YEW_LOGS, randInt(10, 20)),
      item(BIRD_NEST, randInt(1, 3)),
    ];
    if (rng() < 0.35) items.push(item(CRYSTAL_KEY, 1));
    payOrOwe(c, { items, messages: [tag("tree") + "You helped " + c.actions + " times."] },
      tag("tree") + "The Evil Tree is felled! Your reward:");
    rewarded.push(key);
  }
  broadcast(tag("tree") + "The Evil Tree at " + ev.spot.label + " has been felled! " + rewarded.length +
    " player" + (rewarded.length === 1 ? "" : "s") + " earned the reward. " + nextEventText());
  return { rewarded };
}

function login({ player } = {}) {
  if (!player) return;
  const key = usernameOf(player).toLowerCase();
  const owed = pendingRewards.get(key);
  if (!owed) return;
  pendingRewards.delete(key);
  giveRewards(player, owed, owed.header ?? TAG + "Your skilling event reward from earlier:");
}

// ---- Skilling ------------------------------------------------------------------------------------

function bestPickaxe(player) {
  if (hooks.bestPickaxe) return hooks.bestPickaxe(player);
  const request = { player, pickaxe: null };
  try { api?.emitCustomEvent?.("mining:best-pickaxe", request); } catch { /* mock */ }
  return request.pickaxe;
}

function bestAxe(player) {
  if (hooks.bestAxe) return hooks.bestAxe(player);
  const request = { player, axe: null };
  try { api?.emitCustomEvent?.("woodcutting:axe", request); } catch { /* mock */ }
  return request.axe;
}

function invAmount(player, id) {
  try { return Number(player.getInventory().getAmount(id)) || 0; } catch { return 0; }
}

function invRemove(player, id, amount) {
  try {
    const inv = player.getInventory();
    if (inv.deleteNumber) inv.deleteNumber(id, amount);
    else inv.delete?.(id, amount);
    inv.refreshItems?.();
  } catch { /* mock */ }
}

function isOurs(event, id) {
  const loc = event?.location;
  return !!active && !!loc && loc.x === active.spot.x && loc.y === active.spot.y && (loc.z ?? 0) === active.spot.z &&
    (active.type === "star" ? STAR_LOC_IDS.has(id) : id === EVIL_TREE_ID);
}

function objectInteraction(event) {
  if (!event || event.handled || !active) return;
  const id = Number(event.objectId ?? event.object?.getId?.());
  if (!isOurs(event, id)) return;
  event.handled = true;
  const player = event.player;
  if (!player) return;
  const option = String(event.option ?? event.definition?.getInteractions?.()?.[event.clickType - 1] ?? "").toLowerCase();
  if (active.type === "star") {
    if (option === "prospect") { prospect(player); return; }
    startMining(player);
    return;
  }
  if (option === "inspect") { inspectTree(player); return; }
  if (option === "feed") { startFeeding(player); return; }
  startChopping(player);
}

function itemOnObject(event) {
  if (!event || event.handled || !active || active.type !== "tree") return;
  const id = Number(event.objectId ?? event.object?.getId?.());
  if (!isOurs(event, id)) return;
  const itemId = Number(event.itemId ?? event.item?.getId?.());
  if (itemId !== KINDLING && itemId !== LOGS && itemId !== TINDERBOX) return;
  event.handled = true;
  startFeeding(event.player, itemId);
}

function prospect(player) {
  if (!active || active.type !== "star") return;
  tell(player, tag("star") + "A size " + active.size + " crashed star: " + active.hp + " / " + active.maxHp +
    " left in this layer. It leaves in " + formatDuration(active.expiresAt - now()) + ".");
}

function inspectTree(player) {
  if (!active || active.type !== "tree") return;
  tell(player, tag("tree") + "The Evil Tree has " + active.hp + " / " + active.maxHp +
    " HP left. Chop it, or Feed it kindling or logs (Firemaking). It leaves in " + formatDuration(active.expiresAt - now()) + ".");
}

function startMining(player) {
  const pickaxe = bestPickaxe(player);
  if (!pickaxe) { tell(player, "You need a pickaxe to mine this star."); return; }
  const inv = player.getInventory?.();
  if (inv && (inv.getFreeSlots?.() ?? 1) <= 0 && invAmount(player, STARDUST) <= 0) {
    tell(player, "Your inventory is too full to hold any stardust.");
    return;
  }
  tell(player, "You swing your pickaxe at the crashed star.");
  sessions.set(player, { kind: "mine", event: active, nextTick: 1, tool: pickaxe });
  animate(player, pickaxe.animation);
}

function startChopping(player) {
  const axe = bestAxe(player);
  if (!axe) { tell(player, "You need an axe to chop this tree."); return; }
  tell(player, "You swing your axe at the Evil Tree.");
  sessions.set(player, { kind: "chop", event: active, nextTick: 1, tool: axe });
  animate(player, axe.animationId ?? axe.animation);
}

function startFeeding(player) {
  if (invAmount(player, KINDLING) <= 0 && invAmount(player, LOGS) <= 0) {
    tell(player, "You need kindling or logs to feed the Evil Tree. Chop the tree for kindling.");
    return;
  }
  if (invAmount(player, TINDERBOX) <= 0) {
    tell(player, "You need a tinderbox to burn offerings for the Evil Tree.");
    return;
  }
  tell(player, "You feed the Evil Tree.");
  sessions.set(player, { kind: "feed", event: active, nextTick: 1, tool: null });
}

function successChance(level) {
  return Math.min(0.85, SUCCESS_CHANCE + Math.max(0, Math.min(99, level) - 1) * 0.002);
}

function mineSuccess(player, ev) {
  const size = ev.size;
  const Skill = core()?.Skill;
  const level = skillLevel(player, Skill?.MINING);
  const bonus = level >= size * 10;
  const dust = 1 + Math.floor(size / 2) + (bonus ? 1 : 0);
  const xp = 20 + 6 * size + (bonus ? 10 : 0);
  addXp(player, Skill?.MINING, xp);
  const c = contribution(ev, player);
  c.actions++;
  c.tierActions++;
  deliver(player, STARDUST, dust);
  tell(player, "You mine some stardust from the crashed star." + (bonus ? " Your Mining level earns you bonus stardust." : ""));
  ev.hp--;
  if (ev.hp > 0) return;
  if (size <= 1) {
    completeEvent(ev);
    return;
  }
  tierDownBonus(ev, size);
  for (const c2 of ev.contrib.values()) c2.tierActions = 0;
  ev.size = size - 1;
  ev.hp = STAR_TIER_HP[ev.size];
  ev.maxHp = ev.hp;
  placeObject(ev, STAR_LOCS[ev.size]);
  broadcast(tag("star") + "The crashed star at " + ev.spot.label + " crumbles to size " + ev.size + ".");
}

function chopSuccess(player, ev) {
  const Skill = core()?.Skill;
  const level = skillLevel(player, Skill?.WOODCUTTING);
  addXp(player, Skill?.WOODCUTTING, 25 + Math.floor(level * 0.75));
  const c = contribution(ev, player);
  c.actions++;
  const got = rng() < 0.6;
  if (got) deliver(player, KINDLING, 1);
  tell(player, got ? "You chop some kindling from the Evil Tree." : "You chop at the Evil Tree.");
  damageTree(ev, CHOP_DAMAGE);
}

function feedSuccess(player, ev) {
  const useKindling = invAmount(player, KINDLING) > 0;
  if (!useKindling && invAmount(player, LOGS) <= 0) {
    sessions.delete(player);
    tell(player, "You have run out of kindling and logs to feed the Evil Tree.");
    return;
  }
  invRemove(player, useKindling ? KINDLING : LOGS, 1);
  const Skill = core()?.Skill;
  const level = skillLevel(player, Skill?.FIREMAKING);
  addXp(player, Skill?.FIREMAKING, (useKindling ? 30 : 40) + Math.floor(level * 0.5));
  animate(player, LIGHT_ANIM);
  const c = contribution(ev, player);
  c.actions++;
  tell(player, "You burn " + (useKindling ? "kindling" : "logs") + " to feed the Evil Tree.");
  damageTree(ev, FEED_DAMAGE);
}

function damageTree(ev, amount) {
  ev.hp -= amount;
  if (ev.hp <= 0) { ev.hp = 0; completeEvent(ev); }
}

function processSessions() {
  for (const [player, s] of sessions) {
    const ev = s.event;
    if (!active || ev !== active || player?.isRegistered?.() === false || !besideEvent(player, ev)) {
      sessions.delete(player);
      resetAnimation(player);
      continue;
    }
    if (--s.nextTick > 0) continue;
    s.nextTick = s.kind === "mine" ? STAR_ATTEMPT_TICKS : TREE_ATTEMPT_TICKS;
    const Skill = core()?.Skill;
    if (s.kind === "mine") {
      animate(player, s.tool?.animation);
      if (rng() < successChance(skillLevel(player, Skill?.MINING))) mineSuccess(player, ev);
    } else if (s.kind === "chop") {
      animate(player, s.tool?.animationId ?? s.tool?.animation);
      if (rng() < successChance(skillLevel(player, Skill?.WOODCUTTING))) chopSuccess(player, ev);
    } else {
      if (rng() < 0.8) feedSuccess(player, ev);
    }
  }
}

function forget({ player } = {}) {
  if (player && sessions.delete(player)) resetAnimation(player);
}

// ---- Ticking & schedule --------------------------------------------------------------------------

function checkSchedule(ms = now()) {
  const p = etParts(ms);
  if (p.minute !== SPAWN_MINUTE) return false;
  const key = hourKey(ms);
  if (lastScheduledHour === key) return false;
  lastScheduledHour = key;
  if (active) return false;
  return spawnEvent(typeForHour(ms), { scheduled: true, at: ms }).ok;
}

function tick() {
  if (!isEnabled()) return;
  const ms = now();
  checkSchedule(ms);
  if (active) {
    const ev = active;
    if (ms >= ev.expiresAt) {
      despawnEvent("timeout");
    } else {
      if (!ev.warned && ev.expiresAt - ms <= WARNING_MS) {
        ev.warned = true;
        broadcast(tag(ev.type) + "The " + eventName(ev.type) + " at " + ev.spot.label + " leaves in 5 minutes!");
      }
      processSessions();
    }
  } else if (sessions.size) {
    sessions.clear();
  }
  for (const [key, owed] of pendingRewards) if (ms - owed.at > PENDING_TTL_MS) pendingRewards.delete(key);
}

function startClock() {
  if (tickTask || !isEnabled()) return;
  const c = core();
  if (!c?.Task || !c?.TaskManager) return;
  const { Task, TaskManager, GameConstants } = c;
  const rate = GameConstants?.GAME_ENGINE_PROCESSING_CYCLE_RATE ?? TICK_MS;
  tickTask = new (class SkillingEventClock extends Task {
    constructor() { super(Math.max(1, Math.round(TICK_MS / rate)), TASK_KEY); }
    execute() { try { tick(); } catch (error) { console.error("[ValHourlySkillingEvents] tick failed:", error); } }
  })();
  TaskManager.submit(tickTask);
}

function stopClock() {
  if (tickTask) { try { tickTask.stop(); } catch { /* stopped */ } }
  tickTask = null;
  try { core()?.TaskManager?.cancelTasks?.(TASK_KEY); } catch { /* none */ }
}

function onStartup() {
  registerDefinitions();
  startClock();
}

function onShutdown() {
  stopClock();
  if (active) {
    const ev = active;
    active = null;
    stopSessionsFor(ev);
    removeObject(ev);
    ev.contrib.clear();
  }
  sessions.clear();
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
  if (!isEnabled()) return ["Hourly skilling events are currently disabled."];
  const ms = now();
  if (active) {
    const ev = active;
    const cmd = ev.type === "star" ? "::star" : "::tree";
    const progress = ev.type === "star"
      ? "Size " + ev.size + ", " + ev.hp + " / " + ev.maxHp + " left in this layer."
      : "HP " + ev.hp + " / " + ev.maxHp + ".";
    return [
      TAG + "A " + eventName(ev.type) + " is active at " + ev.spot.label + " (" + ev.spot.x + ", " + ev.spot.y + ") - safe area.",
      progress + " Leaves in " + formatDuration(ev.expiresAt - ms) + ". Teleport: " + cmd + " or ::skillingevent tp.",
    ];
  }
  const next = nextScheduled(ms);
  return [
    TAG + "No skilling event is active. The next one, a " + eventName(next.type) + ", arrives in " + formatDuration(next.at - ms) + " (:30 ET).",
    "Shooting Stars come on even ET hours, Evil Trees on odd ET hours; each stays 25 minutes.",
  ];
}

function landingFor(ev) {
  return location(ev.spot.x, ev.spot.y - 1, ev.spot.z);
}

function teleportTo(player, ev) {
  if (!active || active !== ev) { tell(player, TAG + "That skilling event is no longer there."); return; }
  const dest = landingFor(ev);
  const TeleportHandler = core()?.TeleportHandler;
  const TT = core()?.TeleportType;
  if (!TeleportHandler?.teleport) return;
  const go = () => TeleportHandler.teleport(player, dest, TT?.NORMAL ?? TT?.MODERN, false);
  if (TeleportHandler.confirm) TeleportHandler.confirm(player, dest, go);
  else go();
}

function showStatus(player) {
  for (const line of statusLines()) tell(player, line);
}

/** ::star / ::tree */
function typeCommand(type, { player, parts } = {}) {
  if (!player) return true;
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (type === "star" && sub === "natural") {
    if (!isAdminOwner(player)) { tell(player, "You do not have the rights to use that command."); return true; }
    try {
      const Landing = require("../skills/shootingstars/Landing.ShootingStars");
      Landing.starCommand({ player, parts: ["star", ...(parts ?? []).slice(2)] });
    } catch { tell(player, "The natural Shooting Stars are unavailable."); }
    return true;
  }
  if (sub === "spawn" || sub === "despawn") {
    adminSpawnDespawn(player, sub, type);
    return true;
  }
  if (!isEnabled()) { tell(player, "Hourly skilling events are currently disabled."); return true; }
  if (active && active.type === type) {
    if (sub === "status") { showStatus(player); return true; }
    teleportTo(player, active);
    return true;
  }
  if (active) tell(player, TAG + "No " + eventName(type) + " is active right now; an " + eventName(active.type) + " is.");
  showStatus(player);
  return true;
}

function isAdminOwner(player) {
  try {
    const id = player?.getRights?.()?.getId?.();
    return Number.isInteger(id) && id >= 3;
  } catch { return false; }
}

function adminSpawnDespawn(player, sub, type) {
  if (!isAdmin(player)) { tell(player, "You do not have the rights to use that command."); return; }
  if (!isEnabled()) { tell(player, "Hourly skilling events are currently disabled."); return; }
  if (sub === "despawn") {
    if (active && type && active.type !== type) {
      tell(player, "No " + eventName(type) + " is active; an " + eventName(active.type) + " is. Use ::skillingevent despawn.");
      return;
    }
    tell(player, despawnEvent("admin") ? "Skilling event despawned." : "No skilling event is active.");
    return;
  }
  if (active) {
    tell(player, "A " + eventName(active.type) + " is already active at " + active.spot.label + ". Despawn it first.");
    return;
  }
  const want = type ?? typeForHour();
  const result = spawnEvent(want);
  tell(player, result.ok ? "Spawned a " + eventName(want) + " at " + result.event.spot.label + "." :
    "Could not spawn the skilling event (" + result.reason + ").");
}

/** ::skillingevent [tp|status|spawn [star|tree]|despawn] */
function skillingEventCommand(event = {}) {
  const { player, parts } = event;
  if (!player) return true;
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub === "spawn" || sub === "despawn") {
    const want = String(parts?.[2] ?? "").toLowerCase();
    if (sub === "spawn" && want && !["star", "tree"].includes(want)) {
      tell(player, "Usage: ::skillingevent spawn [star|tree]");
      return true;
    }
    adminSpawnDespawn(player, sub, sub === "spawn" && want ? want : null);
    return true;
  }
  if (sub === "tp" || sub === "teleport") {
    if (!isEnabled()) { tell(player, "Hourly skilling events are currently disabled."); return true; }
    if (!active) { showStatus(player); return true; }
    teleportTo(player, active);
    return true;
  }
  showStatus(player);
  return true;
}

/** ::stardust [buy <gems|clay|coal|coins> [amount]] */
function stardustCommand({ player, parts } = {}) {
  if (!player) return true;
  const have = invAmount(player, STARDUST);
  let banked = 0;
  try { banked = Number(player.getBank?.(0)?.getAmount?.(STARDUST)) || 0; } catch { /* mock */ }
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub !== "buy" && sub !== "redeem") {
    tell(player, "You have " + have.toLocaleString("en-US") + " stardust" + (banked ? " (" + banked.toLocaleString("en-US") + " in your bank)" : "") +
      ". Dusuri's Star Shop at the Mining Guild also trades stardust.");
    for (const [i, o] of STARDUST_OFFERS.entries()) tell(player, (i + 1) + ". " + o.label + " - " + o.cost + " stardust (::stardust buy " + o.key + ")");
    return true;
  }
  const want = String(parts?.[2] ?? "").toLowerCase();
  const offer = STARDUST_OFFERS.find((o, i) => o.key === want || String(i + 1) === want);
  if (!offer) { tell(player, "Usage: ::stardust buy <gems|clay|coal|coins> [amount]"); return true; }
  const count = Math.max(1, Math.min(1000, Number.parseInt(parts?.[3], 10) || 1));
  // Spend inventory stardust first, then banked stardust.
  let bought = 0;
  for (let i = 0; i < count; i++) {
    const inInv = invAmount(player, STARDUST);
    let inBank = 0;
    try { inBank = Number(player.getBank?.(0)?.getAmount?.(STARDUST)) || 0; } catch { /* mock */ }
    if (inInv + inBank < offer.cost) break;
    const fromInv = Math.min(inInv, offer.cost);
    if (fromInv > 0) invRemove(player, STARDUST, fromInv);
    if (offer.cost - fromInv > 0) {
      try {
        const bank = player.getBank(0);
        const Item = core()?.Item;
        if (bank?.deleteNumber) bank.deleteNumber(STARDUST, offer.cost - fromInv);
        else if (Item) bank?.delete?.(new Item(STARDUST, offer.cost - fromInv));
        bank?.refreshItems?.();
      } catch { /* mock */ }
    }
    for (const it of offer.items) deliver(player, it.id, it.amount);
    bought++;
  }
  if (bought === 0) tell(player, "You need " + offer.cost + " stardust for " + offer.label + ".");
  else tell(player, "You trade " + (bought * offer.cost).toLocaleString("en-US") + " stardust for " + bought + " x " + offer.label + ".");
  return true;
}

/** Runs before registered command handlers: the natural stars' owner-only ::star would otherwise win. */
function onCommand(event) {
  if (!event || event.handled) return;
  const base = String(event.base ?? "").toLowerCase();
  if (base !== "star") return;
  if (!isEnabled()) return;
  typeCommand("star", event);
  event.handled = true;
}

// ---- Plugin --------------------------------------------------------------------------------------

module.exports = {
  name: "ValHourlySkillingEvents",
  description: "Val: Hourly Skilling Events at :30 America/New_York - Shooting Stars on even ET hours, Evil Trees on odd ET hours, 25 minutes each. ::star, ::tree, ::skillingevent, ::stardust.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Hourly skilling events",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Spawns a Shooting Star (even ET hours) or Evil Tree (odd ET hours) every hour at :30 ET for 25 minutes.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    registerDefinitions();
    pluginApi.onServerStartup?.(onStartup);
    pluginApi.onServerShutdown?.(onShutdown);
    pluginApi.onPlayerLogin?.(login);
    pluginApi.onPlayerDisconnect?.(forget);
    pluginApi.onCustomEvent?.("player:interaction-cleared", forget);
    pluginApi.onObjectInteraction?.(objectInteraction);
    pluginApi.onItemOnObject?.(itemOnObject);
    pluginApi.onCommand?.(onCommand);
    pluginApi.registerCommand?.("tree", (e) => typeCommand("tree", e), undefined, "Hourly Evil Tree: teleport or status; admin: ::tree spawn|despawn");
    pluginApi.registerCommand?.("skillingevent", skillingEventCommand, undefined, "Hourly skilling event status (::skillingevent), teleport (::skillingevent tp)");
    pluginApi.registerCommand?.("skillingevents", skillingEventCommand, undefined, "Hourly skilling event status");
    pluginApi.registerCommand?.("stardust", stardustCommand, undefined, "Show your stardust and redeem it: ::stardust buy <gems|clay|coal|coins> [amount]");
  },
  _test: {
    SWITCH, STAR_LOCS, STAR_TIER_HP, STAR_START_SIZE, STAR_THRESHOLD, EVIL_TREE_ID, EVIL_TREE_BASE_ID, TREE_HP, TREE_THRESHOLD,
    STAR_SPOTS, TREE_SPOTS, STARDUST_OFFERS, LIFETIME_MS, WARNING_MS, STARDUST, KINDLING, CRYSTAL_KEY, COINS,
    isEnabled, etParts, typeForHour, msUntilNextHalf, nextScheduled, spotFor, customRows, registerDefinitions,
    spawnEvent, despawnEvent, completeEvent, tick, checkSchedule, objectInteraction, itemOnObject, processSessions,
    mineSuccess, chopSuccess, feedSuccess, startMining, startChopping, startFeeding, rewardStar, rewardTree,
    onCommand, typeCommand, skillingEventCommand, stardustCommand, statusLines, login, onStartup, onShutdown,
    startClock, stopClock, landingFor, besideEvent,
    getActive: () => active,
    getSessions: () => sessions,
    getPending: () => pendingRewards,
    getTickTask: () => tickTask,
    setApi: (value) => { api = value; },
    setClock: (ms) => { clock = ms; },
    setRng: (fn) => { rng = fn ?? Math.random; },
    setHooks: (value) => { hooks = value ?? {}; },
    reset: () => { active = null; lastScheduledHour = null; pendingRewards.clear(); sessions.clear(); stopClock(); },
  },
};
