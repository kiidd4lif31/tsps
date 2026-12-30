"use strict";

/**
 * Val: DT2 boss teleports without quest walls, Duke Sucellus without the preparation phase, and the
 * Blood Torva (Sanguine torva) unlock at 250 KC on each of the four DT2 bosses.
 *
 * Switch "Val:dt2AndBloodTorva": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in config wins.
 *
 * When enabled:
 *  - ::teleports (and the Edgeville Spiritual Fairy Tree, which opens ::teleports), Bosses tab, has
 *    "Duke Sucellus" (3039, 6432, 0: outside his asylum gate, the tile leaving the asylum puts you on),
 *    "The Leviathan" (2063, 6435, 0: the Scar camp by the rowboat) and "The Whisperer" (2656, 6393, 0:
 *    outside the cathedral doorway). "Vardorvis" (1117, 3428, 0: outside the ritual site rocks) is already
 *    in data/teleports.json.
 *  - The four boss plugins' own Desert Treasure II checks (Duke's asylum gate and prison door, Vardorvis'
 *    rocks, the Leviathan's rowboat / stepping stones / guardian, the Whisperer's cathedral doorway,
 *    Disturb and Ketla) count as complete, so every entrance and fight works without the quest. Each
 *    boss plugin's own api.emitCustomEvent is wrapped; quest scripts keep their own checks.
 *  - Whisperer: disturbing the Odd Figure without a blackstone fragment puts one in the inventory.
 *  - Duke Sucellus: "Feed" on the sleeping Duke wakes him at once, with no mushrooms, grinding, vats or
 *    poison. Every spawn (entry, after each kill's respawn, re-entering) is the same sleeping Duke, so
 *    every kill works the same way. Wake, fight, death, loot, KC and combat achievements are unchanged.
 *  - Blood Torva: a boss's KC is its regular kills plus its Awakened kills (Duke Sucellus:
 *    duke-sucellus:kills + duke-sucellus:awakened-kills, and the same for vardorvis, leviathan and
 *    whisperer). At 250 or more on all four, the player gets the Ancient blood ornament kit (28336) once
 *    (inventory, else bank, else at their feet), a server-wide broadcast goes out, and
 *    "val:blood-torva-awarded" is saved so it is never given twice. Checked a tick after a DT2 boss dies,
 *    on login and when ::bloodtorva is used. ::bloodtorva / ::claimbloodtorva show the KC of all four
 *    bosses and, once unlocked, give another kit when the player has none (the kit is not used up when
 *    applied: ornament-kits.json consumeKit false, but each Torva piece needs 20,000 blood runes).
 * When disabled nothing changes: no extra teleports, quest gates as before, Duke needs his preparation,
 * no kits and the commands say the feature is off.
 */

const SWITCH = "Val:dt2AndBloodTorva";
const QUEST = "desert_treasure_ii";
const KIT = 28336; // Ancient blood ornament kit
const FRAGMENT = 28357; // Blackstone fragment
const FRAGMENT_ACTIVE = 28356;
const AWARDED = "val:blood-torva-awarded";
const REQUIRED_KC = 250;
const DUKE_ASLEEP = 12167;

const BOSSES = Object.freeze([
  { name: "Duke Sucellus", kills: "duke-sucellus:kills", awakened: "duke-sucellus:awakened-kills" },
  { name: "Vardorvis", kills: "vardorvis:kills", awakened: "vardorvis:awakened-kills" },
  { name: "The Leviathan", kills: "leviathan:kills", awakened: "leviathan:awakened-kills" },
  { name: "The Whisperer", kills: "whisperer:kills", awakened: "whisperer:awakened-kills" },
]);

const DESTINATIONS = Object.freeze([
  {
    key: "duke-sucellus", name: "Duke Sucellus", tab: "bosses", group: "Bosses", tile: [3039, 6432, 0],
    icon: "magus_vestige", description: "Ghorrock Prison, outside the asylum gate. No quest needed.", kc: "Duke Sucellus", terms: "dt2 duke sucellus",
  },
  {
    key: "leviathan", name: "The Leviathan", tab: "bosses", group: "Bosses", tile: [2063, 6435, 0],
    icon: "venator_vestige", description: "The Scar, by the rowboat to the Leviathan's island. No quest needed.", kc: "The Leviathan", terms: "dt2 leviathan",
  },
  {
    key: "whisperer", name: "The Whisperer", tab: "bosses", group: "Bosses", tile: [2656, 6393, 0],
    icon: "bellator_vestige", description: "Lassar Undercity, outside the cathedral doorway. No quest needed.", kc: "The Whisperer", terms: "dt2 whisperer",
  },
]);

const BOSS_COMMONS = [
  "../bosses/dukesucellus/Common.DukeSucellus",
  "../bosses/vardorvis/Common.Vardorvis",
  "../bosses/leviathan/Common.Leviathan",
  "../bosses/whisperer/Common.Whisperer",
];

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

// ---------------------------------------------------------------- teleports

function destinationsModule() {
  try {
    return require("../interface/teleportinterface/Destinations.TeleportInterface");
  } catch {
    return null;
  }
}

const extras = [];
let wrappedLookups = false;
function syncTeleports() {
  const D = destinationsModule();
  if (!D || !Array.isArray(D.DESTINATIONS)) return false;
  if (!wrappedLookups) {
    const byId = D.byId, byKey = D.byKey;
    D.byId = (id) => byId(id) ?? (isEnabled() ? extras.find((e) => e.id === id) : undefined);
    D.byKey = (key) => byKey(key) ?? (isEnabled() ? extras.find((e) => e.key === key) : undefined);
    wrappedLookups = true;
  }
  for (const destination of DESTINATIONS) {
    const index = D.DESTINATIONS.findIndex((d) => d.key === destination.key);
    if (isEnabled() && index < 0) {
      const extra = { ...destination, tile: [...destination.tile], id: D.DESTINATIONS.length + 1, tabs: [destination.tab], type: "NORMAL" };
      extras.push(extra);
      D.DESTINATIONS.push(extra);
    } else if (!isEnabled() && index >= 0 && extras.includes(D.DESTINATIONS[index])) {
      const [removed] = D.DESTINATIONS.splice(index, 1);
      extras.splice(extras.indexOf(removed), 1);
    }
  }
  return true;
}

// ---------------------------------------------------------------- quest walls

const wrappedApis = new WeakSet();
/** Makes one boss plugin's Desert Treasure II checks pass while enabled. Returns true when wrapped. */
function wrapQuestChecks(common) {
  const bossApi = common?.api;
  if (!bossApi || typeof bossApi.emitCustomEvent !== "function") return false;
  if (wrappedApis.has(bossApi)) return true;
  const original = bossApi.emitCustomEvent;
  bossApi.emitCustomEvent = function (name, event) {
    const result = original.apply(this, arguments);
    if (name === "quest:is-complete" && event && event.key === QUEST && event.complete !== true && isEnabled()) event.complete = true;
    return result;
  };
  wrappedApis.add(bossApi);
  return true;
}

function wrapAllQuestChecks() {
  let wrapped = 0;
  for (const file of BOSS_COMMONS) {
    try {
      if (wrapQuestChecks(require(file))) wrapped++;
    } catch { /* boss plugin missing */ }
  }
  return wrapped;
}

// ---------------------------------------------------------------- Duke prep skip and Whisperer fragment

function actionOf(event) {
  const definition = event.definition ?? event.npc?.getCurrentDefinition?.(event.player) ?? event.npc?.getDefinition?.();
  const actions = definition?.getActions?.();
  return Array.isArray(actions) ? actions[event.clickType - 1] : undefined;
}

function dukeCommon() {
  try { return require("../bosses/dukesucellus/Common.DukeSucellus"); } catch { return null; }
}

/** "Feed" on the sleeping post-quest Duke wakes him at once. */
function beforeNpcInteraction(event) {
  if (!event || event.handled || !event.player || !event.npc || !isEnabled()) return;
  const action = actionOf(event);
  if (action === "Feed") {
    const Common = dukeCommon();
    const session = Common?.sessionOf?.(event.player);
    if (!session || session.ended || event.npc !== session.boss) return;
    const fight = session.fight;
    if (!fight || fight.active || fight.over || fight.stopped) return;
    event.handled = true;
    core?.TaskManager?.cancelTasks?.(event.player.getIndex?.());
    session.wakeAt = null;
    fight.wake();
    event.player.sendMessage(Common.data.messages.awakens);
    return;
  }
  if (action === "Disturb") {
    const npcId = event.npcId ?? event.npc.getId?.();
    const contentId = event.npc.getContentId?.(event.player);
    if (npcId !== 12203 && contentId !== 12203) return;
    giveFragment(event.player);
  }
}

function giveFragment(player) {
  const inventory = player.getInventory?.();
  if (!inventory) return false;
  if (inventory.getAmount(FRAGMENT) > 0 || inventory.getAmount(FRAGMENT_ACTIVE) > 0) return false;
  if (inventory.getFreeSlots?.() <= 0) {
    player.sendMessage("You need a free inventory space for a blackstone fragment.");
    return false;
  }
  inventory.add(new core.Item(FRAGMENT, 1), false);
  inventory.refreshItems?.();
  player.sendMessage("A blackstone fragment appears in your inventory.");
  return true;
}

// ---------------------------------------------------------------- Blood Torva

const count = (player, key) => Math.max(0, Math.trunc(Number(player.getAttribute?.(key)) || 0));

/** Regular + Awakened kills of one boss. */
function bossKc(player, boss) {
  return count(player, boss.kills) + count(player, boss.awakened);
}

function progress(player) {
  return BOSSES.map((boss) => ({ name: boss.name, kc: bossKc(player, boss) }));
}

function eligible(player) {
  return BOSSES.every((boss) => bossKc(player, boss) >= REQUIRED_KC);
}

function banksOf(player) {
  const banks = [];
  try {
    const searchTab = core?.Bank?.BANK_SEARCH_TAB_INDEX;
    const all = player.getBanks?.() ?? [];
    all.forEach((bank, tab) => { if (bank && tab !== searchTab) banks.push(bank); });
    // Bank tabs are created on first use; tab 0 always exists through getBank.
    if (banks.length === 0 && typeof player.getBank === "function") {
      const bank = player.getBank(0);
      if (bank) banks.push(bank);
    }
  } catch { /* no banks */ }
  return banks;
}

function kitCount(player) {
  let total = player.getInventory?.()?.getAmount?.(KIT) ?? 0;
  for (const bank of banksOf(player)) total += bank.getAmount?.(KIT) ?? 0;
  return total;
}

/** Inventory, else bank, else the ground at the player's feet. Returns where it went. */
function giveKit(player) {
  const Item = core.Item;
  const inventory = player.getInventory();
  if ((inventory.getFreeSlots?.() ?? 0) > 0 || (inventory.getAddableAmount?.(new Item(KIT, 1)) ?? 0) > 0) {
    inventory.add(new Item(KIT, 1), false);
    inventory.refreshItems?.();
    return "inventory";
  }
  for (const bank of banksOf(player)) {
    try {
      const had = bank.getAmount?.(KIT) ?? 0;
      bank.add(new Item(KIT, 1), false);
      if ((bank.getAmount?.(KIT) ?? 0) > had) return "bank";
    } catch { /* try the next tab */ }
  }
  try {
    core.ItemOnGroundManager.registerLocation(player, new Item(KIT, 1), player.getLocation());
    return "ground";
  } catch {
    return "none";
  }
}

const WHERE = { inventory: "It has been placed in your inventory.", bank: "Your inventory was full, so it has been sent to your bank.", ground: "Your inventory and bank were full, so it is at your feet.", none: "" };

function broadcast(text) {
  try { core.World.sendMessage(text); } catch { /* no world */ }
}

/** Awards the kit once when the player has 250+ KC on all four bosses. */
function checkUnlock(player) {
  if (!player || !isEnabled() || !eligible(player)) return false;
  if (player.getAttribute(AWARDED) === true) return false;
  player.setAttribute(AWARDED, true);
  const where = giveKit(player);
  player.sendMessage("<col=ff0000>Congratulations! You have defeated all four Desert Treasure II bosses 250 times and unlocked Blood Torva!</col>");
  if (WHERE[where]) player.sendMessage(`You receive an Ancient blood ornament kit. ${WHERE[where]}`);
  player.sendMessage("Use the Ancient blood ornament kit with your Torva to make Sanguine torva (20,000 blood runes per piece; the kit is not used up). ::bloodtorva gives you another kit if you lose it.");
  const name = player.getDisplayName?.() ?? player.getUsername?.() ?? "A player";
  broadcast(`<shad=15536940><col=ff0000>News: ${name} has unlocked Blood Torva by defeating all four Desert Treasure II bosses 250 times!</col></shad>`);
  return true;
}

function later(ticks, action) {
  const TaskManager = core?.TaskManager, Task = core?.Task;
  if (!TaskManager || !Task) { action(); return; }
  TaskManager.submit(new (class extends Task {
    constructor() { super(Math.max(1, ticks), null, false); }
    execute() { this.stop(); action(); }
  })());
}

function isDt2Boss(npc) {
  const name = String(npc?.getDefinition?.()?.getName?.() ?? "");
  return /^(Duke Sucellus|Vardorvis|The Leviathan|The Whisperer)$/.test(name);
}

function onNpcDeath(event) {
  if (!isEnabled() || !event?.npc || !isDt2Boss(event.npc)) return;
  const players = new Set([event.killer, ...(Array.isArray(event.damagers) ? event.damagers : [])].filter((p) => p && typeof p.getAttribute === "function"));
  if (players.size === 0) return;
  // The kill count is written by the boss plugin's own death handling; check on the next tick.
  later(1, () => { for (const p of players) checkUnlock(p); });
}

function onLogin({ player } = {}) {
  if (player) checkUnlock(player);
}


// ---------------------------------------------------------------- DT2 direct ring drops (MAR-230)
// Replace vestiges with the finished tradeable rings at the exact same rate (regular + awakened).
const VESTIGE_TO_RING = new Map([
  [28281, 28313], // Magus vestige -> Magus ring (Duke Sucellus)
  [28283, 28310], // Venator vestige -> Venator ring (The Leviathan)
  [28279, 28316], // Bellator vestige -> Bellator ring (The Whisperer)
  [28285, 28307], // Ultor vestige -> Ultor ring (Vardorvis)
]);

function replaceVestigeDropsWithRings(event) {
  if (!isEnabled() || !Array.isArray(event?.drops)) return;
  for (const drop of event.drops) {
    if (!drop || typeof drop !== "object") continue;
    const key = Number.isInteger(drop.itemId) ? "itemId" : Number.isInteger(drop.id) ? "id" : null;
    if (!key) continue;
    const ringId = VESTIGE_TO_RING.get(drop[key]);
    if (ringId === undefined) continue;
    drop[key] = ringId;
    drop.amount = 1;
    if (drop.noted) drop.noted = false;
  }
}

function bloodTorvaCommand({ player } = {}) {
  if (!player) return true;
  if (!isEnabled()) {
    player.sendMessage("Blood Torva unlocks are currently disabled.");
    return true;
  }
  checkUnlock(player);
  const rows = progress(player);
  player.sendMessage(`<col=ff0000>Blood Torva progress</col> (${REQUIRED_KC} kills of each Desert Treasure II boss, Awakened kills included):`);
  for (const row of rows) {
    const done = row.kc >= REQUIRED_KC;
    player.sendMessage(`${row.name}: <col=${done ? "229628" : "ff0000"}>${row.kc.toLocaleString("en-US")}/${REQUIRED_KC}</col>${done ? " (done)" : ` (${REQUIRED_KC - row.kc} to go)`}`);
  }
  if (!eligible(player)) {
    player.sendMessage("Reach 250 kills on all four to unlock the Ancient blood ornament kit.");
    return true;
  }
  if (kitCount(player) > 0) {
    player.sendMessage("You have unlocked Blood Torva and already have an Ancient blood ornament kit. It is not used up when applied to Torva.");
    return true;
  }
  const where = giveKit(player);
  player.sendMessage(`You receive an Ancient blood ornament kit. ${WHERE[where] ?? ""}`.trim());
  return true;
}

module.exports = {
  name: "ValDt2AndBloodTorva",
  description: "DT2 boss teleports and entrances without quest walls, Duke Sucellus without preparation, and the Ancient blood ornament kit (Blood Torva) at 250 KC on all four DT2 bosses.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "DT2 boss teleports, Duke prep skip and Blood Torva unlock",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds ::teleports entries for Duke Sucellus, The Leviathan and The Whisperer, opens all four DT2 boss entrances without Desert Treasure II, lets Feed wake Duke Sucellus without preparation, and awards the Ancient blood ornament kit at 250 KC on all four DT2 bosses (::bloodtorva).",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.persistAttribute?.(AWARDED, false);
    syncTeleports();
    wrapAllQuestChecks();
    api.onCustomEvent?.("plugins:loaded", () => { syncTeleports(); wrapAllQuestChecks(); });
    api.onServerStartup?.(() => { syncTeleports(); wrapAllQuestChecks(); });
    api.onBeforeNpcInteraction?.(beforeNpcInteraction);
    api.onNpcDeath?.(onNpcDeath);
    api.onPlayerLogin?.(onLogin);
    api.onCustomEvent?.("player:bootstrap-complete", onLogin);
    api.onCustomEvent?.("npc-drops:roll", replaceVestigeDropsWithRings);
    api.onCustomEvent?.("drops:rolled", replaceVestigeDropsWithRings);
    api.registerCommand?.("bloodtorva", bloodTorvaCommand, undefined, "Show Blood Torva progress and reclaim the Ancient blood ornament kit");
    api.registerCommand?.("claimbloodtorva", bloodTorvaCommand, undefined, "Show Blood Torva progress and reclaim the Ancient blood ornament kit");
  },
  SWITCH,
  isEnabled,
  _test: {
    syncTeleports, wrapQuestChecks, wrapAllQuestChecks, beforeNpcInteraction, onNpcDeath, onLogin, bloodTorvaCommand,
    checkUnlock, progress, eligible, bossKc, giveKit, kitCount, replaceVestigeDropsWithRings, VESTIGE_TO_RING, BOSSES, DESTINATIONS, KIT, AWARDED, REQUIRED_KC, FRAGMENT,
  },
};
