"use strict";

/**
 * Val: Buff Bonds (custom tradeable items 50055-50061, based on Old school bond 13190).
 *
 * Seven activity-sourced buff bonds, each redeeming (with confirmation) for a random whole
 * number of real-time days from 3 to 7 (persisted across logout and server restart).
 * Different bond types can be active at once; redeeming an active type stacks days on top.
 *
 * Bonds:
 *  1. Bond of the Clue Hunter (50055): -1 clue step (min 1) & +10% clue drops | 1/150 hard, 1/75 elite, 1/40 master casket
 *  2. Bond of the Boss Hunter (50056): +5% boss unique chance                 | 1/400 regular boss, 1/200 endgame boss
 *  3. Bond of the Slayer      (50057): +10% Slayer pts & +20% superior rate   | 1/100 tasks, 1/150 superior kills
 *  4. Bond of the Raider      (50058): +10% raid pts (ToB +10% purple) & 50% cheaper raid deaths | 1/60 raid completions
 *  5. Bond of the Skiller     (50059): +10% skilling XP                       | ~1 per 10h active skilling (1/600 per active min)
 *  6. Bond of the Gambler     (50060): +3 free Wheel of Fortune spins/day     | 1/250 Wheel spins
 *  7. Bond of the Pet Hunter  (50061): +15% boss & skilling pet chance        | 1/1000 boss/raid, ~1 per 20h skilling (1/1200 per active min)
 *
 * Switch "Val:buffBonds": unset means ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json always wins.
 */

const SWITCH = "Val:buffBonds";
const ACTIVE_ATTRIBUTE = "val-buff-bonds:active";
const PENDING_ATTRIBUTE = "val-buff-bonds:pending";

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_DAYS = 3;
const MAX_DAYS = 7;

const SKILL_TICK_MS = 60_000; // 1 active-skilling minute bucket
const SKILLER_DROP_RATE = 600; // 1/600 per active skilling minute (~10 hours)
const PET_SKILL_DROP_RATE = 1200; // 1/1200 per active skilling minute (~20 hours)

const BOSS_REGULAR_RATE = 400;
const BOSS_ENDGAME_RATE = 200;
const PET_BOSS_OR_RAID_RATE = 1000;
const RAID_BOND_RATE = 60;
const SLAYER_TASK_RATE = 100;
const SLAYER_SUPERIOR_RATE = 150;
const GAMBLER_WHEEL_RATE = 250;

const CASKET_RATES = Object.freeze({
  hard: 150,
  elite: 75,
  master: 40,
});

const CLUE_DROP_MULTIPLIER = 1.1;
const BOSS_UNIQUE_MULTIPLIER = 1.05;
const SLAYER_POINTS_MULTIPLIER = 1.1;
const SLAYER_SUPERIOR_FACTOR = 1.2; // +20% superior spawn chance (denominator / 1.2)
const RAIDER_POINTS_MULTIPLIER = 1.1;
const RAIDER_DEATH_DISCOUNT = 0.5; // 50% cheaper raid deaths
const SKILLER_XP_MULTIPLIER = 1.1;
const GAMBLER_BONUS_FREE_SPINS = 3;
const PET_CHANCE_MULTIPLIER = 1.15;

const RARE_CHANCE = 1 / 10;
const NPC_BOSS_PARAM = 1361;
const MAX_XP = 200_000_000;
const OWNER_RIGHTS_ID = 3; // PlayerRights.OWNER (developer = 4 also clears)

const CLUE_DROP_PATTERN = /^(Clue scroll|Scroll box) \((beginner|easy|medium|hard|elite|master)\)$/i;

const BOSS_DROP_SOURCES = new Set([
  "barrows", "moons of peril", "doom of mokhaiotl", "zalcano",
  "the gauntlet", "the corrupted gauntlet", "fortis colosseum",
  "chambers of xeric", "theatre of blood", "tombs of amascut",
]);

// Nex and both Nightmares report credited players separately on combat-achievements:kill;
// their npc-drops:roll events are not counted kills (same rule as ValMonthlySeasons).
const COMPLETION_ENDGAME_BOSSES = new Set([
  "nex", "the nightmare", "nightmare", "nightmare, the", "phosani's nightmare",
]);

const RAID_AREA_CLASSES = new Set(["TombsOfAmascutArea", "TheatreOfBloodArea", "TheatreArea"]);

const SKILLING_SKILLS = [
  "MINING", "SMITHING", "FISHING", "COOKING", "WOODCUTTING", "FIREMAKING",
  "AGILITY", "HERBLORE", "THIEVING", "CRAFTING", "FLETCHING", "RUNECRAFTING",
  "HUNTER", "FARMING",
];

const PET_ROLL_EVENTS = [
  "fishing:success", "woodcutting:success", "mining:success", "hunter:success",
  "farming:success", "thieving:success", "runecrafting:success", "agility:success",
  "sailing:success", "firemaking:success", "pets:skilling-roll",
];

// Fallback regex for boss/raid/clue pet item names if pets:definitions is unavailable in a minimal test harness.
const FALLBACK_PET_NAME_PATTERN = new RegExp(
  "^(Pet |Baby |Little |Lil'|Tiny |Youngllef|Olmlet|Tzrek-jad|Jal-nib-rek|Vorki|Sraracha|Ikkle hydra|Noon|Midnight|Hellpuppy|Abyssal orphan|Kalphite princess|Prince black dragon|Venenatis spiderling|Callisto cub|Vet'ion jr\.|Scorpia's offspring|Skotos|Chompy chick|Bloodhound|Smolcano|Phoenix|Heron|Rock golem|Beaver|Tangleroot|Rocky|Rift guardian|Giant squirrel|Herbi|Quetzin|Muphin|Wisp|Butch|Baron|Scurry|Smol heredit|Nid|Moxi|Bran|Huberte|Dom|Tumeken's guardian|Abyssal protector)",
  "i"
);

const BONDS = Object.freeze([
  Object.freeze({
    key: "clue",
    id: 50055,
    name: "Bond of the Clue Hunter",
    shortName: "Clue Hunter",
    buff: "-1 clue step (min 1) & +10% clue drops",
    source: "1/150 hard, 1/75 elite, 1/40 master caskets",
  }),
  Object.freeze({
    key: "boss",
    id: 50056,
    name: "Bond of the Boss Hunter",
    shortName: "Boss Hunter",
    buff: "+5% boss unique drop chance",
    source: "1/400 regular bosses, 1/200 endgame bosses",
  }),
  Object.freeze({
    key: "slayer",
    id: 50057,
    name: "Bond of the Slayer",
    shortName: "Slayer",
    buff: "+10% Slayer points & +20% superior chance",
    source: "1/100 Slayer tasks, 1/150 superior kills",
  }),
  Object.freeze({
    key: "raider",
    id: 50058,
    name: "Bond of the Raider",
    shortName: "Raider",
    buff: "+10% raid points (ToB +10% uniques) & 50% cheaper raid deaths",
    source: "1/60 raid completions (CoX, ToB, ToA)",
  }),
  Object.freeze({
    key: "skiller",
    id: 50059,
    name: "Bond of the Skiller",
    shortName: "Skiller",
    buff: "+10% skilling XP",
    source: "~1 per 10h active skilling (1/600 per active min)",
  }),
  Object.freeze({
    key: "gambler",
    id: 50060,
    name: "Bond of the Gambler",
    shortName: "Gambler",
    buff: "+3 free Wheel of Fortune spins per day",
    source: "1/250 Wheel of Fortune spins",
  }),
  Object.freeze({
    key: "pet",
    id: 50061,
    name: "Bond of the Pet Hunter",
    shortName: "Pet Hunter",
    buff: "+15% boss & skilling pet chance",
    source: "1/1,000 bosses/raids, ~1 per 20h skilling",
  }),
]);

const BOND_BY_KEY = new Map(BONDS.map((b) => [b.key, b]));
const BOND_BY_ID = new Map(BONDS.map((b) => [b.id, b]));
const BOND_BY_NAME = new Map(BONDS.map((b) => [b.name.toLowerCase(), b]));

// --- Styled native quest journal (interface 119, same layout as ValMonthlySeasons) ---
const JOURNAL_GROUP = 119;
const journalId = (child) => (JOURNAL_GROUP << 16) | child;
const JOURNAL_TITLE = journalId(5);
const JOURNAL_CLOSE = journalId(8);
const JOURNAL_SWITCH = journalId(9);
const JOURNAL_BACK = journalId(10);
const JOURNAL_FIRST_LINE = 11;
const JOURNAL_LINE_COUNT = 210;
const JOURNAL_LINES_VARP = 4398;
const FLOATER_OVERLAY = (161 << 16) | 18;
const SET_TEXT_ALIGN = 600;
const WC = { head: "000080", title: "800000", section: "000080", text: "000000", active: "006000", sub: "5a5a5a" };
const WINDOW_INDENT = "    ";
const TAG = "<col=b8860b>[Buff Bonds]</col> ";

const bondsAlignment = new WeakMap();
const lastSkillerTick = new WeakMap();
const lastPetSkillTick = new WeakMap();

let api = null;
let core = null;
let clock = null;
let rng = null;
let endgameNames = null;
let skillingIndexes = null;
let cachedPetNames = null;
let cachedPetRegex = null;
let overrideBossIds = null;

function isTestProcess() {
  return process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}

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

function isEnabled(pluginApi = api) {
  let raw;
  try {
    const source = pluginApi?.getPluginConfig ? pluginApi : pluginManager();
    raw = source?.getPluginConfig?.(SWITCH, undefined);
  } catch {
    raw = undefined;
  }
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function now() {
  return clock !== null ? clock : Date.now();
}

function random() {
  return rng !== null ? rng() : Math.random();
}

function isBot(player) {
  return !player || player.isBot?.() === true;
}

function getEndgameNames() {
  if (!endgameNames) {
    try {
      const shop = require("../world/ValBossRewardShop.plugin");
      endgameNames = new Set([...(shop.ENDGAME_BOSS_NAMES || []), "zulrah", "vorkath"]);
    } catch {
      endgameNames = new Set([
        "duke sucellus", "the leviathan", "leviathan", "the whisperer", "whisperer",
        "vardorvis", "nex", "corporeal beast", "the nightmare", "phosani's nightmare",
        "nightmare", "araxxor", "zulrah", "vorkath",
      ]);
    }
  }
  return endgameNames;
}

function npcName(npc) {
  return String(
    npc?.getCurrentDefinition?.()?.getName?.() ??
    npc?.getDefinition?.()?.getName?.() ??
    npc?.getName?.() ??
    ""
  ).trim().toLowerCase().replace(/\u2019/g, "'");
}

function inSeparateActivity(entity) {
  if (!entity) return false;
  if (entity.__toaRoom || entity.__tobRoom || entity.__valRaidNpc || entity.__valBossRush) return true;
  for (const area of [entity.getPrivateArea?.(), entity.getArea?.()]) {
    if (area && (area.isBossRushInstance || RAID_AREA_CLASSES.has(area.constructor?.name))) return true;
  }
  return false;
}

function bossIdOverrides() {
  if (overrideBossIds) return overrideBossIds;
  overrideBossIds = new Set();
  try {
    const fs = require("fs");
    const path = require("path");
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-boss-overrides.json"), "utf8"));
    for (const id of raw.bossNpcIds ?? []) overrideBossIds.add(Number(id));
  } catch {
    // Optional in minimal test harnesses.
  }
  return overrideBossIds;
}

function isBossNpc(npc, explicitNpcId = null) {
  const id = Number(explicitNpcId ?? npc?.getId?.());
  if (Number.isFinite(id)) {
    try {
      const bmb = require("./ValBossMysteryBox.plugin");
      if (bmb?._test?.isBoss?.(id)) return true;
    } catch { /* fallback below */ }
    if (bossIdOverrides().has(id)) return true;
    try {
      const { CacheDefinitions } = require("../../dist/game/cache/CacheDefinitions");
      if (CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM) === 1) return true;
    } catch { /* fallback below */ }
  }
  const name = npcName(npc);
  if (name && (getEndgameNames().has(name) || COMPLETION_ENDGAME_BOSSES.has(name))) return true;
  return false;
}

function isEndgameBoss(npc, explicitName = null) {
  const name = String(explicitName ?? npcName(npc)).trim().toLowerCase().replace(/\u2019/g, "'");
  return Boolean(name) && (getEndgameNames().has(name) || COMPLETION_ENDGAME_BOSSES.has(name));
}

function isSkillingSkill(skill) {
  if (skill == null) return false;
  if (typeof skill === "string") return SKILLING_SKILLS.includes(skill.toUpperCase());
  const Skill = core?.Skill;
  if (Skill) {
    if (!skillingIndexes) {
      skillingIndexes = new Set(
        SKILLING_SKILLS.map((name) => Skill[name]?.index ?? Skill[name]?.getIndex?.()).filter((i) => Number.isInteger(i))
      );
    }
    const index = typeof skill === "number" ? skill : (skill.index ?? skill.getIndex?.());
    if (Number.isInteger(index)) return skillingIndexes.has(index);
  }
  const name = String(skill?.name ?? skill?.getName?.() ?? "").toUpperCase();
  return SKILLING_SKILLS.includes(name);
}

// --- Active bond state (persisted real-time expiry epoch ms per bond key) ---

function getActiveMap(player) {
  if (!player) return {};
  const raw = player.getAttribute?.(ACTIVE_ATTRIBUTE);
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  for (const bond of BONDS) {
    const exp = Number(raw[bond.key]);
    if (Number.isFinite(exp) && exp > 0) out[bond.key] = exp;
  }
  return out;
}

function saveActiveMap(player, map) {
  if (!player?.setAttribute) return;
  const cleaned = {};
  const t = now();
  for (const bond of BONDS) {
    const exp = Number(map[bond.key]);
    if (Number.isFinite(exp) && exp > t) cleaned[bond.key] = exp;
  }
  player.setAttribute(ACTIVE_ATTRIBUTE, cleaned);
}

function getRemainingMs(player, bondKey) {
  if (!player || isBot(player) || !isEnabled()) return 0;
  const map = getActiveMap(player);
  const exp = Number(map[bondKey]);
  if (!Number.isFinite(exp)) return 0;
  const rem = exp - now();
  return rem > 0 ? rem : 0;
}

function hasActiveBond(player, bondKey) {
  return getRemainingMs(player, bondKey) > 0;
}

function getActiveBonds(player) {
  const out = [];
  if (!player || isBot(player)) return out;
  const map = getActiveMap(player);
  const t = now();
  for (const bond of BONDS) {
    const exp = Number(map[bond.key]);
    if (Number.isFinite(exp) && exp > t) {
      out.push({ bond, expiresAt: exp, remainingMs: exp - t });
    }
  }
  return out;
}

function rollDurationDays() {
  return MIN_DAYS + Math.floor(random() * (MAX_DAYS - MIN_DAYS + 1));
}

function activateBond(player, bondKey, days = rollDurationDays()) {
  if (!player || isBot(player)) return null;
  const bond = BOND_BY_KEY.get(bondKey);
  if (!bond) return null;
  const map = getActiveMap(player);
  const t = now();
  const current = Number(map[bond.key]);
  const base = Number.isFinite(current) && current > t ? current : t;
  const expiresAt = base + days * DAY_MS;
  map[bond.key] = expiresAt;
  saveActiveMap(player, map);
  return { bond, days, expiresAt, remainingMs: expiresAt - t, stacked: base > t };
}

function formatDuration(ms) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days > 0) parts.push(days + "d");
  if (hours > 0 || days > 0) parts.push(hours + "h");
  parts.push(minutes + "m");
  return parts.join(" ");
}

// --- Safe bond delivery (inventory -> bank -> pending queue; never loses a bond) ---

function makeItem(id, amount = 1) {
  const Item = core?.Item;
  if (Item) return new Item(id, amount);
  return { id, amount, getId: () => id, getAmount: () => amount };
}

function getPendingBonds(player) {
  const raw = player?.getAttribute?.(PENDING_ATTRIBUTE);
  if (!Array.isArray(raw)) return [];
  return raw.filter((e) => e && Number.isInteger(e.itemId) && e.amount > 0);
}

function setPendingBonds(player, list) {
  player?.setAttribute?.(PENDING_ATTRIBUTE, list);
}

/** Bank tabs that can take items (skips the bank search tab), tab 0 first. */
function bankTabs(player) {
  const tabs = [];
  try {
    const all = player?.getBanks?.();
    if (Array.isArray(all)) {
      const searchIdx = core?.Bank?.BANK_SEARCH_TAB_INDEX;
      all.forEach((tab, idx) => { if (tab && idx !== searchIdx) tabs.push(tab); });
    }
  } catch { /* fall back to tab 0 */ }
  if (tabs.length === 0) {
    try {
      const b0 = player?.getBank?.(0);
      if (b0) tabs.push(b0);
    } catch { /* no bank */ }
  }
  return tabs;
}

/** Puts the bond in the first bank tab with room. Returns true when it was banked. */
function bankBond(player, item) {
  for (const tab of bankTabs(player)) {
    if ((tab.getAddableAmount?.(item) ?? 1) < 1) continue;
    if (tab.addItem) tab.addItem(item);
    else if (tab.add) tab.add(item);
    else continue;
    return true;
  }
  return false;
}

function deliverBond(player, bond, sourceLabel = "") {
  if (!player || isBot(player) || !bond) return { delivered: false, destination: "none" };
  const item = makeItem(bond.id, 1);
  const inventory = player.getInventory?.();

  let destination = null;
  if (inventory && (inventory.getAddableAmount?.(item) ?? (inventory.getFreeSlots?.() ?? 0)) >= 1) {
    inventory.addItem ? inventory.addItem(item) : inventory.add?.(item);
    destination = "inventory";
  } else if (bankBond(player, item)) {
    destination = "bank";
  } else {
    const pending = getPendingBonds(player);
    pending.push({ itemId: bond.id, amount: 1 });
    setPendingBonds(player, pending);
    destination = "pending";
  }

  const fromText = sourceLabel ? " from " + sourceLabel : "";
  if (destination === "inventory") {
    player.sendMessage?.(TAG + "<col=008000>You received a " + bond.name + fromText + "!</col> Redeem it for 3-7 days of buffs, or trade it.");
  } else if (destination === "bank") {
    player.sendMessage?.(TAG + "<col=008000>You received a " + bond.name + fromText + "!</col> Your inventory was full, so it was sent to your bank.");
  } else {
    player.sendMessage?.(TAG + "<col=008000>You received a " + bond.name + fromText + "!</col> Your inventory and bank were full — held safely! Free a slot and type ::bonds claim.");
  }

  return { delivered: true, destination, bond };
}

function claimPendingBonds(player) {
  if (!player || isBot(player)) return 0;
  const pending = getPendingBonds(player);
  if (pending.length === 0) return 0;
  const remaining = [];
  let claimed = 0;
  const inventory = player.getInventory?.();
  for (const entry of pending) {
    const bond = BOND_BY_ID.get(entry.itemId);
    const item = makeItem(entry.itemId, entry.amount);
    if (inventory && (inventory.getAddableAmount?.(item) ?? (inventory.getFreeSlots?.() ?? 0)) >= entry.amount) {
      inventory.addItem ? inventory.addItem(item) : inventory.add?.(item);
      claimed += entry.amount;
      player.sendMessage?.(TAG + "Claimed held " + (bond?.name ?? "Buff bond") + " (sent to your inventory).");
    } else if (bankBond(player, item)) {
      claimed += entry.amount;
      player.sendMessage?.(TAG + "Claimed held " + (bond?.name ?? "Buff bond") + " (sent to your bank).");
    } else {
      remaining.push(entry);
    }
  }
  setPendingBonds(player, remaining);
  return claimed;
}

function rollBondDrop(player, bondKey, denominator, sourceLabel = "") {
  if (!isEnabled() || !player || isBot(player)) return false;
  if (!(denominator > 0)) return false;
  if (random() * denominator >= 1) return false;
  const bond = BOND_BY_KEY.get(bondKey);
  if (!bond) return false;
  deliverBond(player, bond, sourceLabel);
  return true;
}

// --- Redeem action with confirmation ---

function executeRedeem(player, bond, slot) {
  if (!player || isBot(player) || !isEnabled()) return false;
  const inventory = player.getInventory?.();
  if (!inventory) return false;

  const items = inventory.getItems?.() ?? [];
  let targetSlot = Number.isInteger(slot) && items[slot]?.getId?.() === bond.id ? slot : -1;
  if (targetSlot < 0) {
    targetSlot = items.findIndex((it) => it && it.getId?.() === bond.id && (it.getAmount?.() ?? 0) >= 1);
  }
  if (targetSlot < 0) {
    player.sendMessage?.(TAG + "You no longer have a " + bond.name + " in your inventory.");
    return false;
  }

  const before = inventory.getAmount?.(bond.id);
  if (typeof inventory.deleteAtSlot === "function") {
    inventory.deleteAtSlot(targetSlot, 1);
  } else if (typeof inventory.delete === "function") {
    inventory.delete(bond.id, 1);
  } else {
    return false;
  }
  if (typeof before === "number" && inventory.getAmount?.(bond.id) !== before - 1) return false;

  const result = activateBond(player, bond.key);
  if (!result) return false;
  const stackNote = result.stacked
    ? " Added on top of your active timer (" + formatDuration(result.remainingMs) + " total)."
    : " Active for " + result.days + " days (" + formatDuration(result.remainingMs) + ").";
  player.sendMessage?.(
    TAG + "<col=008000>Redeemed " + bond.name + " for " + result.days + " days!</col>" + stackNote + " Buff: " + bond.buff + "."
  );
  return true;
}

function onRedeemAction({ player, itemId, slot }) {
  if (!player || isBot(player) || !isEnabled()) return false;
  const bond = BOND_BY_ID.get(itemId);
  if (!bond) return false;

  const inventory = player.getInventory?.();
  const held = Number.isInteger(slot) ? inventory?.getItems?.()?.[slot] : null;
  if (held && (held.getId?.() !== bond.id || (held.getAmount?.() ?? 0) < 1)) return true;

  const activeRem = getRemainingMs(player, bond.key);
  const title = activeRem > 0
    ? "Redeem " + bond.name + "? (+3-7 days on top of " + formatDuration(activeRem) + ")"
    : "Redeem " + bond.name + " for 3-7 random days?";

  if (typeof api?.sendMultiChatboxPrompt === "function") {
    const shown = api.sendMultiChatboxPrompt(
      player,
      title,
      "Yes, redeem bond (3-7 days)",
      () => executeRedeem(player, bond, slot),
      "No, keep bond",
      () => { player.sendMessage?.(TAG + "Kept your " + bond.name + "."); }
    );
    if (shown !== false) return true;
  }
  // Fallback if no prompt helper is available
  return executeRedeem(player, bond, slot);
}

// --- Styled ::bonds window (native quest journal interface 119) ---

function buildBondsWindow(player) {
  const lines = [];
  const add = (text, color = WC.text, indent = "") => {
    lines.push(indent + "<col=" + color + ">" + text + "</col>");
  };
  const blank = () => lines.push("");
  const section = (label) => {
    if (lines.length > 0) blank();
    add(label, WC.section);
  };

  const active = getActiveBonds(player);
  const pending = getPendingBonds(player);

  section("Active Buff Bonds (" + active.length + "/" + BONDS.length + ")");
  if (active.length === 0) {
    add("No active bonds right now.", WC.sub, WINDOW_INDENT);
    add("Redeem any bond for 3-7 random days of buffs.", WC.sub, WINDOW_INDENT);
  } else {
    for (const entry of active) {
      add(entry.bond.name + " - " + formatDuration(entry.remainingMs) + " left", WC.active, WINDOW_INDENT);
      add(entry.bond.buff, WC.sub, WINDOW_INDENT + "  ");
    }
  }

  if (pending.length > 0) {
    section("Held Bonds (" + pending.length + ")");
    add("Inventory & bank were full when these dropped.", WC.sub, WINDOW_INDENT);
    add("Free a slot and type ::bonds claim to receive them.", WC.text, WINDOW_INDENT);
  }

  section("All 7 Buff Bonds");
  for (const bond of BONDS) {
    const rem = getRemainingMs(player, bond.key);
    const status = rem > 0 ? " [ACTIVE: " + formatDuration(rem) + "]" : "";
    add(bond.name + status, rem > 0 ? WC.active : WC.head);
    add("Buff: " + bond.buff, WC.text, WINDOW_INDENT);
    add("Drop: " + bond.source, WC.sub, WINDOW_INDENT);
  }

  section("Rules");
  add("Tradeable items. Redeem for 3-7 random whole days.", WC.sub, WINDOW_INDENT);
  add("All 7 types can run together; same type stacks days.", WC.sub, WINDOW_INDENT);
  add("Independent drop rolls (not boosted by multipliers).", WC.sub, WINDOW_INDENT);

  return { title: "Buff Bonds", lines: lines.slice(0, JOURNAL_LINE_COUNT) };
}

function restoreJournalAlignment(player) {
  const count = bondsAlignment.get(player);
  if (count === undefined) return;
  bondsAlignment.delete(player);
  const sender = player?.getPacketSender?.();
  if (!sender?.sendInterfaceScript) return;
  sender.sendInterfaceScript(SET_TEXT_ALIGN, [0, 0, 0, JOURNAL_TITLE]);
  for (let i = 0; i < count; i++) sender.sendInterfaceScript(SET_TEXT_ALIGN, [1, 0, 0, journalId(JOURNAL_FIRST_LINE + i)]);
}

function openBondsWindow(player) {
  const sender = player?.getPacketSender?.();
  if (!sender?.sendSubInterface || !sender?.sendString || !sender?.sendInterfaceScript) return false;
  try {
    const view = buildBondsWindow(player);
    const updater = player.getFrameUpdater?.();
    const setText = (uid, text) => {
      updater?.clear?.(uid);
      sender.sendString(text, uid);
    };
    sender.sendConfig?.(JOURNAL_LINES_VARP, view.lines.length);
    sender.sendSubInterface(FLOATER_OVERLAY, JOURNAL_GROUP, 0);
    sender.sendInterfaceFlagsRange?.(JOURNAL_CLOSE, -1, -1, 1 << 1);
    sender.sendInterfaceScript(5240, []);
    sender.sendInterfaceDisplayState?.(JOURNAL_SWITCH, true);
    sender.sendInterfaceDisplayState?.(JOURNAL_BACK, true);
    setText(JOURNAL_TITLE, "<col=" + WC.title + ">" + view.title + "</col>");
    view.lines.forEach((line, i) => setText(journalId(JOURNAL_FIRST_LINE + i), line));
    bondsAlignment.set(player, view.lines.length);
    sender.sendInterfaceScript(SET_TEXT_ALIGN, [1, 1, 0, JOURNAL_TITLE]);
    view.lines.forEach((line, i) => sender.sendInterfaceScript(SET_TEXT_ALIGN, [0, 0, 0, journalId(JOURNAL_FIRST_LINE + i)]));
    sender.sendInterfaceScript(2523, [0, view.lines.length]);
    return true;
  } catch (error) {
    console.warn("[Buff Bonds] Could not open ::bonds window:", error?.message || error);
    return false;
  }
}

function handleBondsCommand({ player, parts }) {
  if (!player) return true;
  if (!isEnabled()) {
    player.sendMessage?.(TAG + "Buff Bonds are currently disabled.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").trim().toLowerCase();
  if (sub === "claim") {
    const claimed = claimPendingBonds(player);
    if (claimed === 0) player.sendMessage?.(TAG + "You have no held Buff Bonds waiting to be claimed.");
    return true;
  }
  if (openBondsWindow(player)) return true;
  // Chat fallback
  const active = getActiveBonds(player);
  if (active.length === 0) {
    player.sendMessage?.(TAG + "No active Buff Bonds. Redeem any bond for 3-7 random days of buffs.");
  } else {
    player.sendMessage?.(TAG + "Active Buff Bonds (" + active.length + "/" + BONDS.length + "):");
    for (const entry of active) {
      player.sendMessage?.("  - " + entry.bond.name + ": " + formatDuration(entry.remainingMs) + " left (" + entry.bond.buff + ")");
    }
  }
  return true;
}

function hasAdminRights(player) {
  const rights = player?.getRights?.();
  if (!rights) return false;
  if (typeof rights === "number") return rights >= OWNER_RIGHTS_ID;
  if (typeof rights.ordinal === "function") return rights.ordinal() >= OWNER_RIGHTS_ID;
  if (typeof rights.getId === "function") return rights.getId() >= OWNER_RIGHTS_ID;
  if (typeof rights.isStaff === "function" && rights.isStaff()) return true;
  const name = String(rights.name?.() ?? rights).toUpperCase();
  return name === "OWNER" || name === "DEVELOPER" || name === "ADMINISTRATOR";
}

function handleGiveBondCommand({ player, parts }) {
  if (!player) return true;
  if (!hasAdminRights(player)) {
    player.sendMessage?.("You do not have permission to use ::givebond.");
    return true;
  }
  const key = String(parts?.[1] ?? "").trim().toLowerCase();
  if (!key) {
    player.sendMessage?.(TAG + "Usage: ::givebond <clue|boss|slayer|raider|skiller|gambler|pet|all> [player]");
    return true;
  }
  const targetName = parts?.slice(2).join(" ").trim();
  let target = player;
  if (targetName) {
    const world = core?.World;
    const found = world?.getPlayerByName?.(targetName)?.orElse?.(null) ?? world?.getPlayerByName?.(targetName) ?? null;
    if (!found) {
      player.sendMessage?.(TAG + "Player not found online: " + targetName);
      return true;
    }
    target = found;
  }
  if (key === "all") {
    for (const bond of BONDS) deliverBond(target, bond, "admin grant");
    if (target !== player) player.sendMessage?.(TAG + "Granted all 7 Buff Bonds to " + (target.getUsername?.() ?? targetName) + ".");
    return true;
  }
  const bond = BOND_BY_KEY.get(key) || BOND_BY_ID.get(Number(key)) || BOND_BY_NAME.get(key);
  if (!bond) {
    player.sendMessage?.(TAG + "Unknown bond '" + key + "'. Choose: clue, boss, slayer, raider, skiller, gambler, pet, or all.");
    return true;
  }
  deliverBond(target, bond, "admin grant");
  if (target !== player) player.sendMessage?.(TAG + "Granted " + bond.name + " to " + (target.getUsername?.() ?? targetName) + ".");
  return true;
}

// --- Pet name pattern helper (uses Pets.plugin.js pets:definitions when available) ---

function escapeRegex(s) {
  return String(s).replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
}

function getPetNameRegex() {
  if (cachedPetRegex) return cachedPetRegex;
  try {
    const req = { pets: null };
    api?.emitCustomEvent?.("pets:definitions", req);
    if (Array.isArray(req.pets) && req.pets.length > 0) {
      const names = [];
      const ItemDef = core?.ItemDefinition;
      for (const pet of req.pets) {
        const name = pet.name || ItemDef?.forId?.(pet.itemId)?.getName?.();
        if (name && name !== "null") names.push(escapeRegex(name));
      }
      if (names.length > 0) {
        cachedPetNames = new Set(names.map((n) => n.toLowerCase()));
        cachedPetRegex = new RegExp("^(" + names.join("|") + ")$", "i");
        return cachedPetRegex;
      }
    }
  } catch { /* fallback */ }
  return FALLBACK_PET_NAME_PATTERN;
}

// --- 1. Clue Hunter hooks ---

function onCasketOpened(event) {
  if (!isEnabled() || !event?.player || isBot(event.player)) return false;
  const tier = String(event.tier ?? "").trim().toLowerCase();
  const rate = CASKET_RATES[tier];
  if (!rate) return false;
  return rollBondDrop(event.player, "clue", rate, "a " + tier + " clue casket");
}

function onTrailLength(request) {
  if (!isEnabled() || !request?.player || !hasActiveBond(request.player, "clue")) return;
  if (!Number.isInteger(request.length)) return;
  const reduced = Math.max(1, request.length - 1);
  request.length = reduced;
  if (Number.isInteger(request.minAllowed) && request.minAllowed > reduced) request.minAllowed = reduced;
  if (Number.isInteger(request.cap) && request.cap > reduced) request.cap = reduced;
}

// --- 2. Boss Hunter + 7. Pet Hunter (boss kills & drop chances) ---

function handleBossKillDrops(player, npc, explicitName = null) {
  if (!isEnabled() || !player || isBot(player)) return;
  const endgame = isEndgameBoss(npc, explicitName);
  const label = explicitName || (npc?.getDefinition?.()?.getName?.() ?? npc?.getName?.() ?? "a boss");
  rollBondDrop(player, "boss", endgame ? BOSS_ENDGAME_RATE : BOSS_REGULAR_RATE, label);
  rollBondDrop(player, "pet", PET_BOSS_OR_RAID_RATE, label);
}

function onNpcDropsRoll(ev) {
  if (!isEnabled() || !ev?.player || isBot(ev.player) || !ev.npc) return;
  if (inSeparateActivity(ev.npc) || inSeparateActivity(ev.player)) return;
  const name = npcName(ev.npc);
  if (COMPLETION_ENDGAME_BOSSES.has(name)) return;
  if (!isBossNpc(ev.npc, ev.npcId)) return;
  handleBossKillDrops(ev.player, ev.npc);
}

function onCombatAchievementsKill(ev) {
  if (!isEnabled() || !ev?.player || isBot(ev.player)) return;
  const name = String(ev.monster ?? "").trim().toLowerCase().replace(/\u2019/g, "'");
  if (!COMPLETION_ENDGAME_BOSSES.has(name)) return;
  handleBossKillDrops(ev.player, null, ev.monster);
}

function onNpcDropChance(request) {
  if (!isEnabled() || !request?.player || !Array.isArray(request.rules)) return;
  const player = request.player;
  if (isBot(player)) return;

  if (hasActiveBond(player, "clue")) {
    request.rules.push({ pattern: CLUE_DROP_PATTERN, multiplier: CLUE_DROP_MULTIPLIER });
  }
  if (hasActiveBond(player, "boss") && isBossNpc(request.npc, request.npcId)) {
    // NpcDrops reads `rarerThan` (not `maxChance`) and calls rule.pattern.test, so both are required.
    request.rules.push({ pattern: /.*/, rarerThan: RARE_CHANCE, multiplier: BOSS_UNIQUE_MULTIPLIER });
  }
  if (hasActiveBond(player, "pet")) {
    request.rules.push({ pattern: getPetNameRegex(), multiplier: PET_CHANCE_MULTIPLIER });
  }
}

function onDropChance(request) {
  if (!isEnabled() || !request?.player || !Array.isArray(request.rules)) return;
  const player = request.player;
  if (isBot(player)) return;
  const source = String(request.source ?? "").trim().toLowerCase();

  if (hasActiveBond(player, "clue") && source !== "treasure-trails:uniques") {
    request.rules.push({ pattern: CLUE_DROP_PATTERN, multiplier: CLUE_DROP_MULTIPLIER });
  }
  if (hasActiveBond(player, "boss") && BOSS_DROP_SOURCES.has(source)) {
    request.rules.push({ pattern: /.*/, multiplier: BOSS_UNIQUE_MULTIPLIER });
  }
  // ToB has no points system; Raider bond grants +10% ToB unique chance as the direct equivalent.
  if (hasActiveBond(player, "raider") && source === "theatre of blood") {
    request.rules.push({ pattern: /.*/, multiplier: RAIDER_POINTS_MULTIPLIER });
  }
  if (hasActiveBond(player, "pet")) {
    request.rules.push({ pattern: getPetNameRegex(), multiplier: PET_CHANCE_MULTIPLIER });
  }
}

// --- 3. Slayer hooks ---

function onSlayerTaskCompleted(ev) {
  if (!isEnabled() || !ev?.player || isBot(ev.player)) return false;
  return rollBondDrop(ev.player, "slayer", SLAYER_TASK_RATE, "completing a Slayer task");
}

function onSlayerSuperiorRewards(ev) {
  if (!isEnabled() || !ev?.player || isBot(ev.player)) return false;
  return rollBondDrop(ev.player, "slayer", SLAYER_SUPERIOR_RATE, "a superior Slayer monster");
}

function onSlayerTaskReward(event) {
  if (!isEnabled() || !event?.player || !hasActiveBond(event.player, "slayer")) return;
  const current = Number(event.multiplier);
  event.multiplier = (Number.isFinite(current) && current > 0 ? current : 1) * SLAYER_POINTS_MULTIPLIER;
}

function onSlayerSuperiorSpawn(rule) {
  if (!isEnabled() || !rule?.player || !hasActiveBond(rule.player, "slayer")) return;
  if (!Number.isFinite(rule.chance) || rule.chance <= 1) return;
  rule.chance = Math.max(1, rule.chance / SLAYER_SUPERIOR_FACTOR);
}

// --- 4. Raider hooks (drops + points + cheaper deaths) ---

function handleRaidCompletion(players, raidLabel) {
  if (!isEnabled()) return;
  const list = Array.isArray(players) ? players : [players];
  const seen = new Set();
  for (const player of list) {
    if (!player || isBot(player)) continue;
    const key = String(player.getUsername?.() || "").trim().toLowerCase() || player;
    if (seen.has(key)) continue;
    seen.add(key);
    rollBondDrop(player, "raider", RAID_BOND_RATE, raidLabel);
    rollBondDrop(player, "pet", PET_BOSS_OR_RAID_RATE, raidLabel);
  }
}

function onTobCompleted(ev) {
  if (!ev?.player) return;
  handleRaidCompletion([ev.player], "Theatre of Blood");
}

function onToaRaidWon(ev) {
  // Tombs of Amascut emits { raid }; the raiders are raid.players.
  const players = ev?.players ?? ev?.raid?.players ?? (ev?.player ? [ev.player] : []);
  handleRaidCompletion(players, "Tombs of Amascut");
}

function onDiaryTask(ev) {
  if (!ev?.player || ev.task !== "complete-a-raid-in-the-chambers-of-xeric") return;
  handleRaidCompletion([ev.player], "Chambers of Xeric");
}

// Retrieval owners as the retrieval plugins set player.__retrievalOwner when they open their chest.
const RAID_RETRIEVAL_OWNERS = new Set(["tob", "tombs-of-amascut"]);
let retrievalInterfaceId = null;

/**
 * __retrievalOwner is never cleared when the chest closes, so it can be stale. The ToB/ToA chest is
 * only the one being paid while the shared gravestone_retrieval interface is still open.
 */
function retrievalChestOpen(player) {
  const sender = player?.getPacketSender?.();
  if (typeof sender?.isSubInterfaceOpen !== "function") return false;
  try {
    if (retrievalInterfaceId === null) {
      const { CacheDefinitions } = require("../../dist/game/cache/CacheDefinitions");
      let comp = null;
      try { comp = CacheDefinitions.getComponentId("gravestone_retrieval:items"); } catch { comp = null; }
      // gravestone_retrieval is interface 602 (cache names unavailable before the cache loads).
      retrievalInterfaceId = Number.isInteger(comp) ? comp >>> 16 : 602;
    }
    return sender.isSubInterfaceOpen(retrievalInterfaceId) === true;
  } catch {
    return false;
  }
}

function onGravestonesPayFee(request) {
  if (!isEnabled() || !request?.player || !hasActiveBond(request.player, "raider")) return;
  if (request.office === true) return; // Death's Office fees are never raid retrieval fees
  const player = request.player;
  if (!RAID_RETRIEVAL_OWNERS.has(player.__retrievalOwner)) return;
  if (!retrievalChestOpen(player)) return;
  const amt = Number(request.amount);
  if (!Number.isFinite(amt) || amt <= 0) return;
  request.amount = Math.floor(amt * RAIDER_DEATH_DISCOUNT);
}

/**
 * Raid addPoints floors what it is given, so a plain x1.1 loses the bonus on small awards
 * (1 -> 1.1 -> 1, 5 -> 5.5 -> 5). Keep each raider's leftover fraction on the raid and add it
 * once it reaches a whole point, so the +10% averages out exactly.
 */
function boostedRaidPoints(raid, player, amount) {
  if (!isEnabled() || !(amount > 0) || !hasActiveBond(player, "raider")) return amount;
  if (!raid.__valBuffBondsCarry) raid.__valBuffBondsCarry = new Map();
  const key = String(player?.getUsername?.() ?? "").toLowerCase() || player;
  const total = amount * RAIDER_POINTS_MULTIPLIER + (raid.__valBuffBondsCarry.get(key) || 0);
  const whole = Math.floor(total + 1e-9);
  raid.__valBuffBondsCarry.set(key, total - whole);
  return whole;
}

function installRaidPointAndDeathWrappers() {
  // CoX: +10% points & 50% less death point loss
  try {
    const CoxState = require("../minigames/cox/RaidState.ChambersOfXeric");
    const CoxRaid = CoxState?.CoxRaid ?? CoxState?.Raid;
    if (CoxRaid?.prototype && !CoxRaid.prototype.__valBuffBondsWrapped) {
      CoxRaid.prototype.__valBuffBondsWrapped = true;
      const origAdd = CoxRaid.prototype.addPoints;
      if (typeof origAdd === "function") {
        CoxRaid.prototype.addPoints = function (player, amount) {
          return origAdd.call(this, player, boostedRaidPoints(this, player, amount));
        };
      }
      const origDeath = CoxRaid.prototype.onDeath;
      if (typeof origDeath === "function") {
        CoxRaid.prototype.onDeath = function (player) {
          if (!isEnabled() || !hasActiveBond(player, "raider")) return origDeath.call(this, player);
          const beforePersonal = typeof this.pointsOf === "function" ? this.pointsOf(player) : 0;
          const beforeTotal = Number(this.totalPoints) || 0;
          const res = origDeath.call(this, player);
          const afterPersonal = typeof this.pointsOf === "function" ? this.pointsOf(player) : beforePersonal;
          const afterTotal = Number(this.totalPoints) || beforeTotal;
          const personalLost = Math.max(0, beforePersonal - afterPersonal);
          const totalLost = Math.max(0, beforeTotal - afterTotal);
          if (personalLost > 0 && this.points?.set) {
            const refund = Math.floor(personalLost * RAIDER_DEATH_DISCOUNT);
            this.points.set(player.getUsername(), afterPersonal + refund);
            this.totalPoints = afterTotal + refund;
            for (const raider of this.players ?? []) this.refreshPoints?.(raider);
          } else if (totalLost > 0) {
            const refund = Math.floor(totalLost * RAIDER_DEATH_DISCOUNT);
            this.totalPoints = afterTotal + refund;
            for (const raider of this.players ?? []) this.refreshPoints?.(raider);
          }
          return res;
        };
      }
    }
  } catch { /* optional in minimal unit tests */ }

  // ToA: +10% raid points
  try {
    const ToaState = require("../minigames/toa/RaidState.TombsOfAmascut");
    const ToaRaid = ToaState?.ToaRaid ?? ToaState?.Raid;
    if (ToaRaid?.prototype && !ToaRaid.prototype.__valBuffBondsWrapped) {
      ToaRaid.prototype.__valBuffBondsWrapped = true;
      const origAdd = ToaRaid.prototype.addPoints;
      if (typeof origAdd === "function") {
        ToaRaid.prototype.addPoints = function (player, amount) {
          return origAdd.call(this, player, boostedRaidPoints(this, player, amount));
        };
      }
    }
  } catch { /* optional in minimal unit tests */ }
}

// --- 5. Skiller + 7. Pet Hunter (skilling XP, drops, & skilling pet rolls) ---

function onCanGainExperience(event) {
  if (!isEnabled() || !event?.player || isBot(event.player)) return;
  if (!isSkillingSkill(event.skill)) return;
  if (!hasActiveBond(event.player, "skiller")) return;
  const current = Number(event.multiplier);
  event.multiplier = (Number.isFinite(current) && current > 0 ? current : 1) * SKILLER_XP_MULTIPLIER;
}

function onExperienceGained(event) {
  if (!isEnabled() || !event?.player || isBot(event.player)) return;
  if (!isSkillingSkill(event.skill)) return;
  const player = event.player;
  const t = now();

  const lastS = lastSkillerTick.get(player);
  if (lastS === undefined || t - lastS >= SKILL_TICK_MS) {
    lastSkillerTick.set(player, t);
    rollBondDrop(player, "skiller", SKILLER_DROP_RATE, "skilling");
  }

  const lastP = lastPetSkillTick.get(player);
  if (lastP === undefined || t - lastP >= SKILL_TICK_MS) {
    lastPetSkillTick.set(player, t);
    rollBondDrop(player, "pet", PET_SKILL_DROP_RATE, "skilling");
  }
}

function boostSkillingPetRoll(event) {
  if (!isEnabled() || !event?.player || event.petRolled === true || event.handled === true) return;
  if (!hasActiveBond(event.player, "pet")) return;
  try {
    if (Number.isFinite(event.petChance) && event.petChance > 0) {
      event.petChance = event.petChance / PET_CHANCE_MULTIPLIER;
      return;
    }
    if (Number.isFinite(event.petBase) && event.petBase > 0) {
      const skills = event.player.getSkillManager?.();
      if (!skills) return;
      const denom = (event.petBase - skills.getMaxLevel(event.skill) * 25) / (skills.getExperience(event.skill) >= MAX_XP ? 15 : 1);
      if (denom > 0) event.petChance = denom / PET_CHANCE_MULTIPLIER;
    }
  } catch { /* never break a pet roll */ }
}

// --- 6. Gambler hooks (Wheel of Fortune) ---

function onWheelSpun(ev) {
  if (!isEnabled() || !ev?.player || isBot(ev.player)) return false;
  return rollBondDrop(ev.player, "gambler", GAMBLER_WHEEL_RATE, "the Wheel of Fortune");
}

function onWheelBonusFreeSpins(ev) {
  if (!isEnabled() || !ev?.player || !hasActiveBond(ev.player, "gambler")) return;
  ev.bonus = Math.max(Number(ev.bonus) || 0, GAMBLER_BONUS_FREE_SPINS);
}

// --- Hook ordering ---

function orderHooks() {
  const map = pluginManager()?.customEventHooks;
  if (!map || typeof map.get !== "function") return false;

  // Run BEFORE Pets.plugin.js on skilling pet rolls
  for (const name of PET_ROLL_EVENTS) {
    const hooks = map.get(name);
    if (!Array.isArray(hooks)) continue;
    const idx = hooks.findIndex((h) => h?.handler === boostSkillingPetRoll);
    if (idx > 0) hooks.unshift(hooks.splice(idx, 1)[0]);
  }

  // Run BEFORE Events.Gravestones.js on gravestones:pay-fee
  const feeHooks = map.get("gravestones:pay-fee");
  if (Array.isArray(feeHooks)) {
    const idx = feeHooks.findIndex((h) => h?.handler === onGravestonesPayFee);
    if (idx > 0) feeHooks.unshift(feeHooks.splice(idx, 1)[0]);
  }

  // Run AFTER ValShorterStackableClues on treasure-trails:trail-length
  const clueHooks = map.get("treasure-trails:trail-length");
  if (Array.isArray(clueHooks)) {
    const idx = clueHooks.findIndex((h) => h?.handler === onTrailLength);
    if (idx >= 0 && idx < clueHooks.length - 1) clueHooks.push(clueHooks.splice(idx, 1)[0]);
  }

  // Run AFTER ValSlayerQol on slayer:superior-spawn
  const supHooks = map.get("slayer:superior-spawn");
  if (Array.isArray(supHooks)) {
    const idx = supHooks.findIndex((h) => h?.handler === onSlayerSuperiorSpawn);
    if (idx >= 0 && idx < supHooks.length - 1) supHooks.push(supHooks.splice(idx, 1)[0]);
  }

  return true;
}

function installAll() {
  installRaidPointAndDeathWrappers();
  orderHooks();
}

module.exports = {
  name: "ValBuffBonds",
  description: "Val: 7 tradeable activity-sourced Buff Bonds (3-7 random days per redeem, stackable, ::bonds window).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Buff Bonds (3-7 day activity buffs)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Enables the 7 tradeable Buff Bonds (Clue Hunter, Boss Hunter, Slayer, Raider, Skiller, Gambler, Pet Hunter), their independent activity drops, timed buffs, and ::bonds window.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core ?? null;

    pluginApi.persistAttribute?.(ACTIVE_ATTRIBUTE, null);
    pluginApi.persistAttribute?.(PENDING_ATTRIBUTE, null);

    for (const bond of BONDS) {
      pluginApi.onItemAction(bond.name, { Redeem: onRedeemAction });
    }

    pluginApi.registerCommand?.("bonds", handleBondsCommand);
    pluginApi.registerCommand?.("givebond", handleGiveBondCommand);

    pluginApi.onPlayerLogin?.(({ player }) => {
      if (!isEnabled() || !player || isBot(player)) return;
      claimPendingBonds(player);
    });

    pluginApi.onCustomEvent?.("interface:closed", (ev) => {
      if (ev?.player) restoreJournalAlignment(ev.player);
    });

    // Clue Hunter
    pluginApi.onCustomEvent?.("treasure-trails:casket-opened", onCasketOpened);
    pluginApi.onCustomEvent?.("treasure-trails:trail-length", onTrailLength);

    // Boss Hunter & Pet Hunter (bosses + drop chances)
    pluginApi.onCustomEvent?.("npc-drops:roll", onNpcDropsRoll);
    pluginApi.onCustomEvent?.("combat-achievements:kill", onCombatAchievementsKill);
    pluginApi.onCustomEvent?.("npc-drops:chance", onNpcDropChance);
    pluginApi.onCustomEvent?.("drops:chance", onDropChance);

    // Slayer
    pluginApi.onCustomEvent?.("slayer:task-completed", onSlayerTaskCompleted);
    pluginApi.onCustomEvent?.("slayer:superior-rewards", onSlayerSuperiorRewards);
    pluginApi.onCustomEvent?.("slayer:task-reward", onSlayerTaskReward);
    pluginApi.onCustomEvent?.("slayer:superior-spawn", onSlayerSuperiorSpawn);

    // Raider
    pluginApi.onCustomEvent?.("tob:completed", onTobCompleted);
    pluginApi.onCustomEvent?.("toa:raid-won", onToaRaidWon);
    pluginApi.onCustomEvent?.("diary:task", onDiaryTask);
    pluginApi.onCustomEvent?.("gravestones:pay-fee", onGravestonesPayFee);

    // Skiller & Pet Hunter (skilling)
    pluginApi.onCanGainExperience?.(onCanGainExperience);
    pluginApi.onCustomEvent?.("skills:experience-gained", onExperienceGained);
    for (const name of PET_ROLL_EVENTS) {
      pluginApi.onCustomEvent?.(name, boostSkillingPetRoll);
    }

    // Gambler (Wheel of Fortune)
    pluginApi.onCustomEvent?.("val-wheel:spun", onWheelSpun);
    pluginApi.onCustomEvent?.("val-wheel:bonus-free-spins", onWheelBonusFreeSpins);

    installAll();
    pluginApi.onServerStartup?.(installAll);
  },

  // Public helpers for ValDropTableViewer and tests
  SWITCH,
  BONDS,
  BOND_BY_KEY,
  BOND_BY_ID,
  BOSS_REGULAR_RATE,
  BOSS_ENDGAME_RATE,
  PET_BOSS_OR_RAID_RATE,
  SLAYER_SUPERIOR_RATE,
  isEnabled,
  isEndgameBoss,
  hasActiveBond,
  getRemainingMs,
  getActiveBonds,
  deliverBond,
  claimPendingBonds,
  activateBond,
  formatDuration,
  _test: {
    ACTIVE_ATTRIBUTE,
    PENDING_ATTRIBUTE,
    DAY_MS,
    MIN_DAYS,
    MAX_DAYS,
    SKILL_TICK_MS,
    SKILLER_DROP_RATE,
    PET_SKILL_DROP_RATE,
    RAID_BOND_RATE,
    SLAYER_TASK_RATE,
    GAMBLER_WHEEL_RATE,
    CASKET_RATES,
    CLUE_DROP_MULTIPLIER,
    BOSS_UNIQUE_MULTIPLIER,
    SLAYER_POINTS_MULTIPLIER,
    SLAYER_SUPERIOR_FACTOR,
    RAIDER_POINTS_MULTIPLIER,
    RAIDER_DEATH_DISCOUNT,
    SKILLER_XP_MULTIPLIER,
    GAMBLER_BONUS_FREE_SPINS,
    PET_CHANCE_MULTIPLIER,
    setClock(ms) { clock = ms; },
    setRandom(fn) { rng = fn; },
    resetState() { clock = null; rng = null; cachedPetRegex = null; cachedPetNames = null; },
    onRedeemAction,
    executeRedeem,
    handleBondsCommand,
    handleGiveBondCommand,
    openBondsWindow,
    buildBondsWindow,
    onCasketOpened,
    onTrailLength,
    onNpcDropsRoll,
    onCombatAchievementsKill,
    onNpcDropChance,
    onDropChance,
    onSlayerTaskCompleted,
    onSlayerSuperiorRewards,
    onSlayerTaskReward,
    onSlayerSuperiorSpawn,
    onTobCompleted,
    onToaRaidWon,
    onDiaryTask,
    onGravestonesPayFee,
    onCanGainExperience,
    onExperienceGained,
    boostSkillingPetRoll,
    onWheelSpun,
    onWheelBonusFreeSpins,
    orderHooks,
    installRaidPointAndDeathWrappers,
    rollDurationDays,
    isBossNpc,
    isEndgameBoss,
    isSkillingSkill,
  },
};
