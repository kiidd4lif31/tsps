"use strict";

/**
 * Val: Boss & Slayer Auto-Looter toggle.
 *
 * ::autoloot turns a per-player auto-looter on or off (off by default; saved with the player). While it is
 * on, eligible loot from the player's Boss kills and on-task Slayer kills goes straight into the inventory,
 * or into the bank when the inventory cannot take it, or stays on the ground as usual when both are full:
 * - on every such kill: coins (tokkul, platinum tokens), clue scrolls / bottles / geodes / nests / bottles,
 *   clue scroll boxes and reward caskets, Slayer caskets (50008), Superior slayer boxes (50009) and
 *   Boss mystery boxes (50007);
 * - on Boss kills also: boss uniques (collection log Bosses/Raids tabs and unique drop sections, as
 *   DropAnnouncements counts them), stackable drops and noted drops.
 * ::autoloot bones turns an extra sub-toggle on or off (off by default): bones are buried and ashes
 * scattered from those kills for full Prayer XP.
 *
 * How it hooks in, without touching NpcDrops:
 * - "npc-drops:generated" { player, npc, npcId, drops, handled }: the kill's rolled loot, before it lands.
 *   Eligible drops are taken out of the list (or reduced), so they never reach the floor. A kill whose loot a
 *   corpse holds back (handled) is left alone. The Ring of wealth's coin pickup runs later, inside
 *   NpcDrops.placeDrops, only on what is still in the list, so coins are never given twice.
 * - Loot placed by other paths during the same death (the boss coin drops, revenants, Scurrius shares,
 *   Wilderness boss shares, corpse-less boss loot) lands on the floor through ItemOnGroundManager.registerLocation.
 *   onNpcBeforeDeath notes the floor stacks and their amounts; onNpcDeath (registered last, after every loot
 *   path) collects what this death added for the loot's owner, if that owner has the auto-looter on.
 * Bones the bonecrusher or ash sanctifier already took are gone from the list before this runs.
 *
 * Switch "Val:autoLooter": unset in world.json; ON live outside node --test, OFF under node --test; an
 * explicit world.json / world.local.json value wins.
 */

const fs = require("fs");
const path = require("path");

const SWITCH = "Val:autoLooter";
const ENABLED_ATTRIBUTE = "val-auto-looter:enabled";
const BONES_ATTRIBUTE = "val-auto-looter:bones";
const NPC_BOSS_PARAM = 1361;
const CURRENCY_IDS = new Set([995, 6529, 21555]);
const SPECIAL_IDS = new Set([50007, 50008, 50009]);
const CLUE_NAME = /^(clue scroll|scroll box|reward casket|clue bottle|clue geode|clue nest)/i;

const LOG_TABS = [471, 472]; // Collection log: Bosses, Raids
const PETS_TAB = 475, PETS_CATEGORY = "All Pets";
const LOG_CATEGORIES_PARAM = 683, LOG_ITEMS_PARAM = 690, LOG_NAME_PARAM = 689;
const UNIQUE_SECTION = /^(uniques?|unique table|unique \(on-task\)|sigils|inquisitor's and nightmare staff table)$/i;

let api = null;
let overrideBossIds = null;
let uniqueIds = null;
/** npc -> Map(ground stack -> amount) before this death's loot landed. */
const floorsBeforeDeath = new WeakMap();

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

function isPlayer(player) {
  return Boolean(player) && typeof player.getInventory === "function" && (player.isPlayer?.() ?? true);
}

function autoLootOn(player) {
  return isEnabled() && player?.getAttribute?.(ENABLED_ATTRIBUTE) === true;
}

function bonesOn(player) {
  return player?.getAttribute?.(BONES_ATTRIBUTE) === true;
}

// ---- What counts ------------------------------------------------------------------------------

function overrideBosses() {
  if (overrideBossIds) return overrideBossIds;
  overrideBossIds = new Set();
  try {
    const overrides = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-drop-overrides.json"), "utf8"));
    for (const id of Object.keys(overrides.bossNpcs ?? {}).map(Number)) if (Number.isInteger(id)) overrideBossIds.add(id);
  } catch { /* no overrides */ }
  return overrideBossIds;
}

function isBoss(npcId) {
  if (npcId === null || npcId === undefined || npcId === "") return false;
  const id = Number(npcId);
  if (!Number.isInteger(id) || id < 0) return false;
  if (overrideBosses().has(id)) return true;
  return Number.isInteger(core()?.CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM));
}

function isOnSlayerTask(player, npc, npcId) {
  if (!api?.emitCustomEvent) return false;
  const request = { player, npc, npcId, onTask: false };
  try { api.emitCustomEvent("slayer:on-task", request); } catch { return false; }
  return request.onTask === true;
}

/** { boss, slayer } for a kill, or null when it is neither a boss nor an on-task Slayer kill. */
function killKind(player, npc, npcId) {
  const id = Number.isInteger(npcId) ? npcId : npc?.getId?.();
  const boss = isBoss(id) || (npc && isBoss(npc.getId?.()));
  const slayer = isOnSlayerTask(player, npc, id);
  return boss || slayer ? { boss, slayer } : null;
}

function itemDef(itemId) {
  return core()?.ItemDefinition?.forId?.(itemId);
}

function itemName(itemId) {
  return String(core()?.CacheDefinitions?.getItem?.(itemId)?.name ?? itemDef(itemId)?.getName?.() ?? "");
}

function baseId(itemId) {
  const def = itemDef(itemId);
  return def?.isNoted?.() && def.getNoteId?.() >= 0 ? def.getNoteId() : itemId;
}

function buildUniques() {
  const CacheDefinitions = core()?.CacheDefinitions;
  const ids = new Set();
  const pets = new Set();
  const addTab = (struct, into, onlyCategory = null) => {
    const params = CacheDefinitions.getStructParams(struct);
    for (const categoryStruct of CacheDefinitions.getEnumValues(Number(params.get(LOG_CATEGORIES_PARAM))).values()) {
      const cp = CacheDefinitions.getStructParams(Number(categoryStruct));
      if (onlyCategory && String(cp.get(LOG_NAME_PARAM)) !== onlyCategory) continue;
      for (const item of CacheDefinitions.getEnumValues(Number(cp.get(LOG_ITEMS_PARAM))).values()) into.add(Number(item));
    }
  };
  try {
    for (const tab of LOG_TABS) addTab(tab, ids);
    addTab(PETS_TAB, pets, PETS_CATEGORY);
  } catch { /* no cache log */ }
  try {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-drops.json"), "utf8"));
    const walk = (rows, parent) => {
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const section = row.section || parent;
        if (Number.isInteger(row.item_id) && UNIQUE_SECTION.test(String(section || ""))) ids.add(row.item_id);
        for (const key of ["entries", "tertiary", "tables", "rows"]) walk(row[key], section);
      }
    };
    for (const table of Object.values(data.tables ?? {})) {
      for (const key of Object.keys(table ?? {})) if (Array.isArray(table[key])) walk(table[key], key === "tertiary" ? "Tertiary" : null);
    }
  } catch { /* drop data missing */ }
  const count = Number(CacheDefinitions?.getCounts?.().items) || 0;
  for (let id = 0; id < count; id++) {
    const name = itemName(id);
    if (/^jar of /i.test(name) || /visage$/i.test(name)) ids.add(id);
  }
  for (const id of pets) ids.delete(id);
  ids.delete(995);
  return ids;
}

function isUnique(itemId) {
  if (!uniqueIds) uniqueIds = buildUniques();
  return uniqueIds.has(baseId(itemId));
}

/** Whether a drop is auto-looted on this kind of kill. */
function eligible(drop, kind, itemId = drop.itemId) {
  if (CURRENCY_IDS.has(itemId) || SPECIAL_IDS.has(itemId)) return true;
  const def = itemDef(itemId);
  if (CLUE_NAME.test(itemName(itemId)) || CLUE_NAME.test(itemName(baseId(itemId)))) return true;
  if (!kind.boss) return false;
  if (drop.noted || def?.isNoted?.()) return true;
  if (def?.isStackable?.()) return true;
  return isUnique(itemId);
}

function isBoneOrAsh(itemId) {
  const bone = { itemId, bone: undefined };
  const ash = { itemId, ash: undefined };
  try {
    api.emitCustomEvent("prayer:bone", bone);
    if (bone.bone) return true;
    api.emitCustomEvent("prayer:ash", ash);
    return Boolean(ash.ash);
  } catch {
    return false;
  }
}

// ---- Giving items -----------------------------------------------------------------------------

function bankIdFor(itemId) {
  const def = itemDef(itemId);
  if (def?.isNoted?.()) {
    const unnoted = def.unNote?.();
    if (Number.isInteger(unnoted) && unnoted >= 0) return unnoted;
  }
  return itemId;
}

/**
 * Moves up to "amount" of itemId into the inventory, then the bank. Returns { inventory, bank, left }.
 */
function give(player, itemId, amount) {
  const { Item } = core();
  const result = { inventory: 0, bank: 0, left: amount };
  const inventory = player.getInventory();
  const invTake = Math.min(result.left, Math.max(0, inventory.getAddableAmount?.(new Item(itemId, result.left)) ?? 0));
  if (invTake > 0) {
    inventory.add(new Item(itemId, invTake), true);
    result.inventory += invTake;
    result.left -= invTake;
  }
  if (result.left > 0) {
    try {
      const bank = player.getBank(0);
      const bankId = bankIdFor(itemId);
      const bankTake = Math.min(result.left, Math.max(0, bank.getAddableAmount?.(new Item(bankId, result.left)) ?? 0));
      if (bankTake > 0) {
        bank.add(new Item(bankId, bankTake), false);
        result.bank += bankTake;
        result.left -= bankTake;
      }
    } catch { /* no bank: stays on the ground */ }
  }
  return result;
}

function describe(itemId, amount) {
  const name = itemName(itemId) || "item " + itemId;
  return amount > 1 ? amount.toLocaleString("en-US") + " x " + name : name;
}

function announce(player, lines) {
  if (!lines.length) return;
  player.sendMessage?.("<col=005f00>[Auto-loot]</col> " + lines.join(", "));
}

function tell(given, itemId, lines) {
  if (given.inventory > 0) lines.push(describe(itemId, given.inventory));
  if (given.bank > 0) lines.push(describe(itemId, given.bank) + " (bank)");
}

// ---- The kill's rolled loot, before it lands --------------------------------------------------

function buryFromList(player, drops, lines) {
  for (let i = drops.length - 1; i >= 0; i--) {
    const drop = drops[i];
    if (!drop || drop.noted || !Number.isInteger(drop.itemId) || !(drop.amount > 0)) continue;
    if (!isBoneOrAsh(drop.itemId)) continue;
    let buried = 0;
    while (drop.amount > 0) {
      const request = { player, itemId: drop.itemId, scale: 1, handled: false };
      api.emitCustomEvent("prayer:bury", request);
      if (!request.handled) break;
      drop.amount--;
      buried++;
    }
    if (buried > 0) lines.push("buried/scattered " + describe(drop.itemId, buried));
    if (drop.amount <= 0) drops.splice(i, 1);
  }
}

/** "npc-drops:generated" { player, npc, npcId, drops, handled } */
function onGenerated(event) {
  if (!event || event.handled === true || !Array.isArray(event.drops)) return;
  const player = event.player;
  if (!isPlayer(player) || !autoLootOn(player)) return;
  const kind = killKind(player, event.npc, event.npcId);
  if (!kind) return;
  const drops = event.drops;
  const lines = [];
  if (bonesOn(player)) buryFromList(player, drops, lines);
  for (let i = drops.length - 1; i >= 0; i--) {
    const drop = drops[i];
    if (!drop || !Number.isInteger(drop.itemId) || !Number.isSafeInteger(drop.amount) || drop.amount <= 0) continue;
    // Noted where the table says: the note is what lands.
    let landedId = drop.itemId;
    if (drop.noted) {
      const noteId = itemDef(drop.itemId)?.getNoteId?.();
      if (Number.isInteger(noteId) && noteId >= 0 && itemDef(noteId)?.isNoted?.()) landedId = noteId;
    }
    if (!eligible(drop, kind, drop.itemId)) continue;
    const given = give(player, landedId, drop.amount);
    tell(given, landedId, lines);
    drop.amount = given.left;
    if (drop.amount <= 0) drops.splice(i, 1);
  }
  announce(player, lines.reverse());
}

// ---- Loot other paths put on the floor during the death ---------------------------------------

function worldItems() {
  try { return core()?.World?.getItems?.() ?? []; } catch { return []; }
}

function floorSnapshot() {
  const snapshot = new Map();
  for (const ground of worldItems()) {
    if (!ground || ground.isPendingRemoval?.()) continue;
    snapshot.set(ground, ground.getItem?.()?.getAmount?.() ?? 0);
  }
  return snapshot;
}

function beforeDeath({ npc } = {}) {
  if (!isEnabled() || !npc) return;
  floorsBeforeDeath.set(npc, floorSnapshot());
}

function ownerOf(ground) {
  const owner = ground.getOwner?.();
  if (!owner) return null;
  try { return core()?.World?.getPlayerByName?.(owner) ?? null; } catch { return null; }
}

function sameTile(a, b) {
  return a && b && a.getX() === b.getX() && a.getY() === b.getY() && a.getZ() === b.getZ();
}

/** Takes "amount" off a floor stack (removes it when nothing is left). */
function takeFromFloor(ground, amount) {
  const item = ground.getItem();
  const left = item.getAmount() - amount;
  const manager = core()?.ItemOnGroundManager;
  if (left > 0) {
    // Same stack with less in it: re-laid on its tile so every viewer sees the new amount.
    item.setAmount(left);
    if (typeof manager?.relocate === "function") manager.relocate(ground, ground.getPosition(), ground.getPrivateArea?.() ?? null);
  } else {
    manager?.deregister?.(ground);
  }
}

function afterDeath({ killer, npc, npcId } = {}) {
  const before = npc ? floorsBeforeDeath.get(npc) : undefined;
  if (npc) floorsBeforeDeath.delete(npc);
  if (!isEnabled() || !npc || !before) return;
  const deathTile = npc.getLocation?.();
  const candidates = [];
  for (const ground of worldItems()) {
    if (!ground || ground.isPendingRemoval?.()) continue;
    const amount = ground.getItem?.()?.getAmount?.() ?? 0;
    const had = before.get(ground);
    const added = had === undefined ? amount : amount - had;
    if (added > 0) candidates.push({ ground, added });
  }
  if (!candidates.length) return;
  const lines = new Map();
  for (const { ground, added } of candidates) {
    const owner = ownerOf(ground) ?? (isPlayer(killer) ? killer : null);
    if (!isPlayer(owner) || !autoLootOn(owner)) continue;
    const kind = killKind(owner, npc, npcId);
    if (!kind) continue;
    const item = ground.getItem();
    const itemId = item.getId();
    const tile = ground.getPosition?.();
    // Only loot that landed for this death: on the corpse's tile, the killer's tile or beside them.
    const near = !deathTile || !tile || sameTile(tile, deathTile) || sameTile(tile, killer?.getLocation?.()) || sameTile(tile, owner.getLocation?.())
      || (Math.abs(tile.getX() - deathTile.getX()) <= 12 && Math.abs(tile.getY() - deathTile.getY()) <= 12 && tile.getZ() === deathTile.getZ());
    if (!near) continue;
    const list = lines.get(owner) ?? [];
    lines.set(owner, list);
    let take = Math.min(added, item.getAmount());
    if (bonesOn(owner) && !itemDef(itemId)?.isNoted?.() && isBoneOrAsh(itemId)) {
      let buried = 0;
      while (take > 0) {
        const request = { player: owner, itemId, scale: 1, handled: false };
        api.emitCustomEvent("prayer:bury", request);
        if (!request.handled) break;
        take--;
        buried++;
      }
      if (buried > 0) {
        takeFromFloor(ground, buried);
        list.push("buried/scattered " + describe(itemId, buried));
      }
      continue;
    }
    if (!eligible({ itemId, noted: false }, kind, itemId)) continue;
    const given = give(owner, itemId, take);
    const moved = given.inventory + given.bank;
    if (moved > 0) takeFromFloor(ground, moved);
    tell(given, itemId, list);
  }
  for (const [owner, list] of lines) announce(owner, list);
}

// ---- Commands ---------------------------------------------------------------------------------

function setAttribute(player, key, value) {
  player.setAttribute?.(key, value);
  try { api?.emitCustomEvent?.("persistence:save", { player, reason: "val-auto-looter" }); } catch { /* optional */ }
}

function statusLines(player) {
  if (!isEnabled()) return ["The Auto-Looter is currently disabled on this server."];
  return [
    "Auto-Looter: " + (player.getAttribute?.(ENABLED_ATTRIBUTE) === true ? "<col=00aa00>ON</col>" : "<col=aa0000>OFF</col>")
      + " | Auto-bury bones/scatter ashes: " + (bonesOn(player) ? "<col=00aa00>ON</col>" : "<col=aa0000>OFF</col>"),
    "When on, Boss and on-task Slayer kills put coins, clues, Slayer caskets, Superior slayer boxes and Boss mystery boxes (and on Boss kills also uniques, stackables and noted drops) into your inventory, or your bank if it is full.",
    "Commands: ::autoloot (toggle), ::autoloot on, ::autoloot off, ::autoloot status, ::autoloot bones (toggle burying bones and scattering ashes).",
  ];
}

function command({ player, parts } = {}) {
  if (!player?.sendMessage) return true;
  if (!isEnabled()) {
    player.sendMessage("The Auto-Looter is currently disabled on this server.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").toLowerCase();
  const value = String(parts?.[2] ?? "").toLowerCase();
  const parse = (current) => (value === "on" ? true : value === "off" ? false : !current);
  if (sub === "status") {
    // status only
  } else if (sub === "bones" || sub === "bone") {
    const next = parse(bonesOn(player));
    setAttribute(player, BONES_ATTRIBUTE, next);
    player.sendMessage("Auto-Looter: bones and ashes from Boss and on-task Slayer kills will " + (next ? "now" : "no longer") + " be buried/scattered for Prayer XP." + (next && player.getAttribute?.(ENABLED_ATTRIBUTE) !== true ? " Turn the Auto-Looter on with ::autoloot on." : ""));
  } else if (sub === "" || sub === "on" || sub === "off" || sub === "toggle") {
    const current = player.getAttribute?.(ENABLED_ATTRIBUTE) === true;
    const next = sub === "on" ? true : sub === "off" ? false : !current;
    setAttribute(player, ENABLED_ATTRIBUTE, next);
    player.sendMessage("Auto-Looter is now " + (next ? "<col=00aa00>ON</col>: eligible Boss and on-task Slayer loot goes to your inventory or bank." : "<col=aa0000>OFF</col>."));
  } else {
    player.sendMessage("Usage: ::autoloot [on|off|status|bones]");
    return true;
  }
  if (sub === "status") for (const line of statusLines(player)) player.sendMessage(line);
  return true;
}

module.exports = {
  name: "ValAutoLooter",
  description: "Per-player ::autoloot toggle: eligible Boss and on-task Slayer loot goes straight to the inventory or bank; ::autoloot bones buries bones and scatters ashes.",
  config: {
    [SWITCH]: {
      type: "boolean", label: "Boss & Slayer Auto-Looter", defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Lets players turn on ::autoloot so eligible loot from Boss and on-task Slayer kills goes to their inventory or bank, and ::autoloot bones to bury bones and scatter ashes.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.persistAttribute?.(ENABLED_ATTRIBUTE, false);
    pluginApi.persistAttribute?.(BONES_ATTRIBUTE, false);
    pluginApi.onNpcBeforeDeath?.(beforeDeath);
    pluginApi.onCustomEvent("npc-drops:generated", onGenerated);
    pluginApi.onNpcDeath(afterDeath);
    pluginApi.registerCommand("autoloot", command, undefined, "Toggle the Boss & Slayer Auto-Looter (::autoloot on|off|status|bones)");
  },
  _test: {
    SWITCH, ENABLED_ATTRIBUTE, BONES_ATTRIBUTE,
    isEnabled, isBoss, killKind, eligible, isUnique, give, command, statusLines,
    onGenerated, beforeDeath, afterDeath,
    setApi: (value) => { api = value; },
  },
};
