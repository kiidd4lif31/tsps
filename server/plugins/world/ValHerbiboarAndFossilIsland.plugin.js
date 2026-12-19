"use strict";

/**
 * Val (MAR-139): Herbiboar rewards, the Herbi pet rate, a Fossil Island teleport and the Herbiboar helper.
 * Val: "when you track down herbiboar make sure he gives you 50k-100k and make his pet 1/2k",
 *      "add fossil island teleport do hunting herbiboar work? check that too",
 *      "ALSO make it so it shows me with tiles where to search next like the afk herbi plug in on rune lite".
 *
 * - Coins: a finished Herbiboar harvest (hunter:success, method "herbiboar", emitted once the herbs are handed
 *   out) also gives 50,000-100,000 coins (995), a uniform random integer, to the inventory, else the bank, else the
 *   ground under the player, with a game message.
 * - Pet: the harvest's Herbi roll (petChance 6500, OSRS 1/6,500) becomes 1/2,000. The Skilling Reward Shop's full
 *   Guild hunter outfit boost halves whatever denominator it sees, so the two stack: 1/1,000 with the full outfit,
 *   whichever of the two listeners runs first.
 * - Bone Voyage: starting a trail needs Bone Voyage in OSRS, and without it the Inspect click does nothing at all.
 *   While the switch is on, Herbiboar starts no longer need Bone Voyage (80 Hunter and 31 Herblore still apply).
 * - Teleport: "Fossil Island" on the ::teleports Skilling tab (Hunter group; also opened by the Edgeville Spiritual
 *   Fairy Tree), landing at (3676, 3871, 0), the Mushroom Meadow Magic Mushtree landing, by the north-west
 *   herbiboar start (3686, 3870) and the Mushroom Forest bird house space (3677, 3882). Added to the live
 *   destination list at startup so data/teleports.json is unchanged and every existing row keeps its id.
 * - Helper: the cache's own "Herbiboar helper" (clientscript 6434, the setting of that name, varbit 14172) outlines
 *   the next trail object, the end tunnel or the stunned herbiboar from the trail varbits, and the five starts while
 *   there is no trail. Nothing runs it on this server, so while the switch is on it is run (argument 0, the enabled value) for players
 *   on Fossil Island whenever their trail varbits, position region or the setting change, and cleared (argument 1)
 *   when they leave Fossil Island or log out.
 *
 * Switch "Val:herbiboarRewards" (unset in world.json): on for the live server, off under node --test; an explicit
 * world.json / world.local.json value wins.
 */

const SWITCH = "Val:herbiboarRewards";
const COINS = 995;
const COINS_MIN = 50_000;
const COINS_MAX = 100_000;
const OSRS_PET_CHANCE = 6500;
const PET_CHANCE = 2000;
const PET_BOOST = 2;
const HELPER_SCRIPT = 6434;
const HELPER_DISABLED_VARBIT = 14172;
const TRAIL_VARPS = [1617, 1618, 1619, 1620];
const HERBIBOAR_VISIBLE_VARBIT = 5943;
// Marker flag for the client's Herbiboar tile markers: varbit 5945 (FOSSIL_HERBIBOAR varp 1655 bits 21-24), which no
// server code or cache clientscript reads or writes. 1 while the switch is on and the player is on Fossil Island.
const MARKERS_VARBIT = 5945;
// Ammonite Crabs (Fossil Rock 7800 dormant, Ammonite Crab 7799 awake).
const AMMONITE_IDS = new Set([7799, 7800]);
const DESTINATION = Object.freeze({
  key: "fossil-island",
  name: "Fossil Island",
  tab: "skilling",
  group: "Hunter",
  tile: [3676, 3871, 0],
  icon: "hunting_box_trap",
  description: "Mushroom Meadow on Fossil Island, by the Magic Mushtree, the herbiboar trails and a bird house space.",
  terms: "fossil island herbiboar hunter mushroom meadow mushroom forest bird house verdant valley",
});

let api = null;
let core = null;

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

/** Herbiboar.Hunter asks before refusing a trail start for Bone Voyage. */
function skipBoneVoyage() {
  return isEnabled();
}

// ---------------------------------------------------------------- coins

function addTo(container, coins) {
  if (!container || !core?.Item) return false;
  const before = container.getAmount?.(COINS) ?? 0;
  if (typeof container.getFreeSlots === "function" && before === 0 && container.getFreeSlots() <= 0) return false;
  try {
    if (typeof container.adds === "function") container.adds(COINS, coins);
    else if (typeof container.add === "function") container.add(new core.Item(COINS, coins), false);
    else return false;
  } catch {
    return false;
  }
  return (container.getAmount?.(COINS) ?? 0) >= before + coins;
}

/** Puts coins in the inventory, else the bank, else on the ground. Returns where they went. */
function giveCoins(player, coins) {
  if (!(coins > 0)) return "none";
  if (addTo(player.getInventory?.(), coins)) return "inventory";
  try {
    const Bank = core?.Bank;
    const tabs = [];
    const total = Bank?.TOTAL_BANK_TABS ?? 11;
    const search = Bank?.BANK_SEARCH_TAB_INDEX ?? total - 1;
    for (let tab = 0; tab < total; tab++) {
      if (tab !== search && player.getBank?.(tab)) tabs.push(player.getBank(tab));
    }
    const target = tabs.find((t) => t.contains?.(COINS)) ?? tabs.find((t) => t.getFreeSlots?.() > 0);
    if (target && addTo(target, coins)) return "bank";
  } catch {
    // fall through to the ground
  }
  const ground = core?.ItemOnGroundManager;
  if (core?.Item && ground?.registerLocation) {
    ground.registerLocation(player, new core.Item(COINS, coins), player.getLocation().clone(), player.getPrivateArea?.() ?? null);
    return "ground";
  }
  return "none";
}

function rollCoins(random = Math.random) {
  return COINS_MIN + Math.floor(random() * (COINS_MAX - COINS_MIN + 1));
}

function awardCoins(player) {
  const coins = rollCoins();
  const where = giveCoins(player, coins);
  const text = coins.toLocaleString("en-US");
  if (where === "inventory") player.sendMessage(`The herbiboar leaves behind <col=ff0000>${text}</col> coins.`);
  else if (where === "bank") player.sendMessage(`The herbiboar leaves behind <col=ff0000>${text}</col> coins. Your inventory is full, so they go to your bank.`);
  else if (where === "ground") player.sendMessage(`The herbiboar leaves behind <col=ff0000>${text}</col> coins. Your inventory and bank are full, so they drop to the ground.`);
  return { coins, where };
}

// ---------------------------------------------------------------- pet

/**
 * Sets the Herbi roll to 1/2,000, keeping the outfit boost's halving whichever listener ran first:
 * 6500 -> 2000, 3250 (already halved by the boost) -> 1000, 2000 (this ran first) stays for the boost to halve.
 */
function adjustPetChance(event) {
  if (!event || event.method !== "herbiboar" || !isEnabled()) return;
  const c = event.petChance;
  if (c === OSRS_PET_CHANCE) event.petChance = PET_CHANCE;
  else if (c === OSRS_PET_CHANCE / PET_BOOST) event.petChance = PET_CHANCE / PET_BOOST;
}

function onHunterSuccess(event) {
  if (!event?.player || event.method !== "herbiboar" || !isEnabled()) return;
  adjustPetChance(event);
  try {
    awardCoins(event.player);
  } catch {
    // Never break the harvest.
  }
}

/** Our listener goes before Pets.plugin.js rolls, and the outfit boost stays wherever it put itself. */
function prioritize() {
  const map = pluginManager()?.customEventHooks;
  const hooks = map?.get?.("hunter:success");
  if (!Array.isArray(hooks)) return false;
  const idx = hooks.findIndex((h) => h?.handler === onHunterSuccess);
  if (idx < 0) return false;
  const pets = hooks.findIndex((h) => h?.handler !== onHunterSuccess && /Pets|pets/.test(h?.pluginName ?? h?.plugin ?? ""));
  if (pets >= 0 && idx > pets) {
    hooks.splice(idx, 1);
    hooks.splice(pets, 0, { ...hooks[pets], handler: onHunterSuccess });
  }
  return true;
}

// ---------------------------------------------------------------- teleport

function destinationsModule() {
  try {
    return require("../interface/teleportinterface/Destinations.TeleportInterface");
  } catch {
    return null;
  }
}

let wrapped = false;
function addTeleport() {
  const D = destinationsModule();
  if (!D || !Array.isArray(D.DESTINATIONS)) return false;
  if (!wrapped) {
    const byId = D.byId, byKey = D.byKey;
    D.byId = (id) => byId(id) ?? (isEnabled() && extra && extra.id === id ? extra : undefined);
    D.byKey = (key) => byKey(key) ?? (isEnabled() && extra && extra.key === key ? extra : undefined);
    wrapped = true;
  }
  const present = D.DESTINATIONS.some((d) => d.key === DESTINATION.key);
  if (isEnabled() && !present) {
    extra = { ...DESTINATION, id: D.DESTINATIONS.length + 1, tabs: [DESTINATION.tab], type: "NORMAL" };
    D.DESTINATIONS.push(extra);
  } else if (!isEnabled() && present) {
    const i = D.DESTINATIONS.findIndex((d) => d.key === DESTINATION.key);
    if (i >= 0 && D.DESTINATIONS[i] === extra) D.DESTINATIONS.splice(i, 1);
  }
  return true;
}
let extra = null;

// ---------------------------------------------------------------- helper outlines

const helperState = new Map();

function onFossilIsland(player) {
  const at = player.getLocation();
  const x = at.getX(), y = at.getY();
  return at.getZ() <= 1 && x >= 3584 && x <= 3840 && y >= 3712 && y <= 3968;
}

function trailSignature(player) {
  const sender = player.getPacketSender();
  const parts = TRAIL_VARPS.map((v) => Number(sender.getVarp?.(v) ?? 0));
  parts.push(Number(sender.getVarbit?.(HERBIBOAR_VISIBLE_VARBIT) ?? 0));
  parts.push(Number(sender.getVarbit?.(HELPER_DISABLED_VARBIT) ?? 0));
  return parts.join(",");
}

function runHelper(player, on) {
  try {
    // Respect the player's own "Herbiboar helper" setting (varbit 14172, 1 = disabled).
    const disabled = on && Number(player.getPacketSender().getVarbit?.(HELPER_DISABLED_VARBIT) ?? 0) === 1;
    player.getPacketSender().sendClientScript(HELPER_SCRIPT, on && !disabled ? 0 : 1);
    return true;
  } catch {
    return false;
  }
}

function updateHelper(player) {
  if (!player?.getLocation) return;
  const previous = helperState.get(player);
  if (!isEnabled()) {
    if (previous?.on) runHelper(player, false);
    helperState.delete(player);
    return;
  }
  if (!onFossilIsland(player)) {
    if (previous?.on) runHelper(player, false);
    if (previous) helperState.set(player, { on: false, sig: null });
    return;
  }
  const sig = trailSignature(player);
  if (!previous?.on || previous.sig !== sig) {
    runHelper(player, true);
    helperState.set(player, { on: true, sig });
  }
}

// ---------------------------------------------------------------- tile marker flag

const markerFlag = new Map();
function updateMarkerFlag(player) {
  const want = isEnabled() && onFossilIsland(player) ? 1 : 0;
  const previous = markerFlag.get(player);
  if (previous === want) return;
  if (want === 0 && previous === undefined) return;
  try { player.getPacketSender().sendVarbit(MARKERS_VARBIT, want); } catch { return; }
  if (want === 0) markerFlag.delete(player); else markerFlag.set(player, want);
}

// ---------------------------------------------------------------- ammonite crabs

function npcIds(npc) {
  return [Number(npc?.getId?.()), Number(npc?.getOriginalId?.() ?? npc?.getId?.())];
}
function isAmmonite(npc) {
  return npcIds(npc).some((id) => AMMONITE_IDS.has(id));
}

/** Wakes a dormant Fossil Rock as a passive Ammonite Crab, without a target. */
function wakeAmmonite(npc) {
  if (Number(npc.getId()) !== 7800) return false;
  try {
    const definition = core.NpcDefinition.forId(7799);
    npc.setNpcTransformationId(7799);
    if (definition?.getHitpoints) { npc.setMaxHitpoints(definition.getHitpoints()); npc.setHitpoints(definition.getHitpoints()); }
    return true;
  } catch { return false; }
}

function passifyAmmonites() {
  if (!isEnabled()) return 0;
  let woken = 0;
  for (const npc of core?.World?.getNpcs?.() ?? []) {
    if (npc && Number(npc.getId()) === 7800 && npc.getHitpoints?.() > 0 && wakeAmmonite(npc)) woken++;
  }
  return woken;
}

/**
 * An Ammonite Crab never starts a fight with a player; it still fights back once that player attacks it.
 * Also catches a Fossil Rock that respawned dormant.
 */
function ammoniteCanAttack(event) {
  if (!isEnabled() || !event?.attacker?.isNpc?.() || !event?.target?.isPlayer?.() || !isAmmonite(event.attacker)) return;
  const crab = event.attacker, player = event.target;
  if (Number(crab.getId()) === 7800) wakeAmmonite(crab);
  const playerTarget = player.getCombat?.()?.getTarget?.();
  if (playerTarget === crab) return;
  event.allow = false;
}

function forget({ player }) {
  if (!player) return;
  const previous = helperState.get(player);
  if (previous?.on) runHelper(player, false);
  helperState.delete(player);
  if (markerFlag.get(player)) { try { player.getPacketSender().sendVarbit(MARKERS_VARBIT, 0); } catch {} }
  markerFlag.delete(player);
}

let task = null;
function startTask() {
  if (task || !core?.TaskManager) return;
  class HelperTask extends core.Task { execute() { sweep(); } }
  task = new HelperTask(1);
  core.TaskManager.submit(task);
}

function sweep() {
  addTeleport();
  const players = core?.World?.getPlayers?.() ?? [];
  const online = new Set();
  for (const player of players) {
    if (!player || player.isRegistered?.() === false) continue;
    online.add(player);
    updateHelper(player);
    updateMarkerFlag(player);
  }
  for (const player of [...helperState.keys()]) if (!online.has(player)) helperState.delete(player);
  for (const player of [...markerFlag.keys()]) if (!online.has(player)) markerFlag.delete(player);
  passifyAmmonites();
}

module.exports = {
  name: "ValHerbiboarAndFossilIsland",
  description: "Val: Herbiboar harvests give 50,000-100,000 coins, the Herbi pet is 1/2,000, Herbiboar needs no Bone Voyage, a Fossil Island teleport on the ::teleports Skilling tab, and the cache's Herbiboar helper outlines the next trail spot.",
  register(pluginApi) {
    api = pluginApi;
    core = api.core;
    api.registerSetting?.(SWITCH, {
      default: true,
      label: "Herbiboar rewards, Fossil Island teleport and helper",
      help: "Herbiboar harvests give 50,000-100,000 coins, Herbi is 1/2,000, Herbiboar needs no Bone Voyage, ::teleports has Fossil Island, and the Herbiboar helper outlines the next spot.",
    });
    api.onCustomEvent("hunter:success", onHunterSuccess);
    api.onServerStartup(() => { addTeleport(); prioritize(); startTask(); });
    api.onCanAttack?.(ammoniteCanAttack);
    api.onPlayerLogout?.(forget);
    api.onPlayerDisconnect?.(forget);
  },
  _test: {
    SWITCH, COINS, COINS_MIN, COINS_MAX, OSRS_PET_CHANCE, PET_CHANCE, HELPER_SCRIPT, DESTINATION,
    isEnabled, skipBoneVoyage, rollCoins, giveCoins, awardCoins, adjustPetChance, onHunterSuccess, prioritize,
    addTeleport, updateHelper, sweep, onFossilIsland, forget, helperState,
    extra: () => extra, MARKERS_VARBIT, updateMarkerFlag, markerFlag, passifyAmmonites, ammoniteCanAttack, AMMONITE_IDS,
  },
};
