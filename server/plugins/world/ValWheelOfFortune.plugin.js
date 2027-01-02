"use strict";

/**
 * Val (MAR-155): Daily Wheel of Fortune (::wheel).
 *
 * Switch "Val:wheelOfFortune": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 *
 * Mechanics:
 * - Command: ::wheel opens the custom Squeal-of-Fortune-inspired "Wheel of Fortune" React overlay via
 *   plugin_message channel "val-wheel-of-fortune" (with ::wheel status / ::wheel spin / ::wheel buy / ::wheel claim
 *   helpers and graceful text fallback).
 * - Requirement: 1,200+ total level to spin or buy paid spins (players below 1,200 can open and inspect odds/UI).
 * - Daily spins (tracked per account per calendar day in America/New_York, persisted in players.sqlite via
 *   persistAttribute("val-wheel-of-fortune:state")):
 *     * 1 free spin/day (resets each day; unspent free spin does not stack past 1).
 *     * Up to 7 extra paid spins/day at 10,000,000 gp (10m) each (deducted safely from inventory first,
 *       then bank coins; unspent paid spins persist across day boundaries and relogs).
 * - Exact server-authoritative tier weights (sum = 100.0%):
 *     * Common:     65.0% (650 / 1000)
 *     * Uncommon:   28.2% (282 / 1000)
 *     * Rare:        6.0% ( 60 / 1000) — global broadcast
 *     * Mega-Rare:   0.8% (  8 / 1000) — global broadcast
 * - Each spin displays a fresh 12-wedge lineup containing 5 Common, 4 Uncommon, 2 Rare, and 1 Mega-Rare
 *   prizes; the server rolls the tier strictly by the exact weights above, then picks uniformly among
 *   the wedges of that tier in the current lineup.
 * - Awards go to inventory if space, auto-bank if full (unnoted in bank, noted in inventory for supply
 *   bundles), handle max-cash coin overflow safely via Platinum tokens (13204), and hold in persisted
 *   pendingRewards if both inventory and bank are completely full.
 * - Owner command ::givespins (MAR-193, registered with PlayerRights.OWNER, so owner/developer only):
 *     * ::givespins <amount> grants <amount> gifted spins to the sender.
 *     * ::givespins <player name> <amount> grants them to a named online player (names may contain spaces).
 *     * 1..1000 spins per command; free (no 10M GP cost) and never counts toward the 7/day paid cap.
 *     * Gifted spins are kept in state.giftedSpins (persisted with the rest of the wheel state), survive day
 *       rollovers and relogs, are shown to the client inside paidSpins/spinsAvailable (no client change), and
 *       may be spun even below 1,200 total level. Free/paid spins and buying stay gated at 1,200+.
 */

const crypto = require("crypto");

const SWITCH = "Val:wheelOfFortune";
const CHANNEL = "val-wheel-of-fortune";
const STATE_ATTRIBUTE = "val-wheel-of-fortune:state";
const TIMEZONE = "America/New_York";

const MIN_TOTAL_LEVEL = 1200;
const FREE_SPINS_PER_DAY = 1;
const MAX_PAID_SPINS_PER_DAY = 7;
const PAID_SPIN_COST = 10_000_000;
const DEFAULT_SPIN_LOCK_MS = 4500;
const MAX_GIFT_SPINS_PER_COMMAND = 1000;
const OWNER_RIGHTS_ID = 3; // PlayerRights.OWNER (developer = 4 also clears it)

const COINS = 995;
const PLATINUM_TOKEN = 13204;
const GP_PER_TOKEN = 1000;
const MAX_STACK = 2_147_483_647;

const TAG = "<col=d4af37>[Wheel of Fortune]</col> ";
const MEGA_TAG = "<col=ff3333>[Wheel of Fortune]</col> ";

// Exact tier weights in basis points out of 1000 (sum === 1000 => 100.0%)
const TIER_WEIGHTS_BPS = Object.freeze({
  common: 650,     // 65.0%
  uncommon: 282,   // 28.2%
  rare: 60,        //  6.0%
  mega_rare: 8,    //  0.8%
});

const TIER_ORDER = Object.freeze(["common", "uncommon", "rare", "mega_rare"]);

const TIER_META = Object.freeze({
  common:    { key: "common",    label: "Common",    percent: 65.0, color: "#e5e7eb" },
  uncommon:  { key: "uncommon",  label: "Uncommon",  percent: 28.2, color: "#cd7f32" },
  rare:      { key: "rare",      label: "Rare",      percent: 6.0,  color: "#f5c542" },
  mega_rare: { key: "mega_rare", label: "Mega-Rare", percent: 0.8,  color: "#dc2626" },
});

// 12-wedge lineup composition (always includes all 4 tiers)
const LINEUP_COUNTS = Object.freeze({
  common: 5,
  uncommon: 4,
  rare: 2,
  mega_rare: 1,
});

// Every itemId & unnotedId verified against server/data/definitions/item-gameplay.json
const REWARD_POOLS = Object.freeze({
  common: Object.freeze([
    Object.freeze({ id: "c_2m",       tier: "common", itemId: 995,   amount: 2_000_000,  name: "2M GP",                     shortName: "2M GP",         noted: false, isCoins: true }),
    Object.freeze({ id: "c_5m",       tier: "common", itemId: 995,   amount: 5_000_000,  name: "5M GP",                     shortName: "5M GP",         noted: false, isCoins: true }),
    Object.freeze({ id: "c_10m",      tier: "common", itemId: 995,   amount: 10_000_000, name: "10M GP",                    shortName: "10M GP",        noted: false, isCoins: true }),
    Object.freeze({ id: "c_angler",   tier: "common", itemId: 13442, unnotedId: 13441, amount: 250,  name: "250x Anglerfish",            shortName: "250 Angler",    noted: true }),
    Object.freeze({ id: "c_scombat",  tier: "common", itemId: 12696, unnotedId: 12695, amount: 100,  name: "100x Super combat(4)",       shortName: "100 S.Combat",  noted: true }),
    Object.freeze({ id: "c_brew",     tier: "common", itemId: 6686,  unnotedId: 6685,  amount: 150,  name: "150x Saradomin brew(4)",     shortName: "150 Brew(4)",   noted: true }),
    Object.freeze({ id: "c_restore",  tier: "common", itemId: 3025,  unnotedId: 3024,  amount: 150,  name: "150x Super restore(4)",      shortName: "150 Restore",   noted: true }),
    Object.freeze({ id: "c_ddarts",   tier: "common", itemId: 11230, amount: 500,        name: "500x Dragon dart",          shortName: "500 D.Darts",   noted: false }),
    Object.freeze({ id: "c_blood",    tier: "common", itemId: 565,   amount: 3_000,      name: "3,000x Blood rune",         shortName: "3k Bloods",     noted: false }),
    Object.freeze({ id: "c_death",    tier: "common", itemId: 560,   amount: 4_000,      name: "4,000x Death rune",         shortName: "4k Deaths",     noted: false }),
  ]),
  uncommon: Object.freeze([
    Object.freeze({ id: "u_20m",      tier: "uncommon", itemId: 995,   amount: 20_000_000, name: "20M GP",                   shortName: "20M GP",        noted: false, isCoins: true }),
    Object.freeze({ id: "u_zenyte",   tier: "uncommon", itemId: 19529, amount: 1,          name: "Zenyte shard",             shortName: "Zenyte",        noted: false }),
    Object.freeze({ id: "u_bcp",      tier: "uncommon", itemId: 11832, amount: 1,          name: "Bandos chestplate",        shortName: "Bandos BCP",    noted: false }),
    Object.freeze({ id: "u_tassets",  tier: "uncommon", itemId: 11834, amount: 1,          name: "Bandos tassets",           shortName: "Tassets",       noted: false }),
    Object.freeze({ id: "u_bboots",   tier: "uncommon", itemId: 11836, amount: 1,          name: "Bandos boots",             shortName: "Bandos Boots",  noted: false }),
    Object.freeze({ id: "u_bhilt",    tier: "uncommon", itemId: 11812, amount: 1,          name: "Bandos hilt",              shortName: "Bandos Hilt",   noted: false }),
    Object.freeze({ id: "u_ahelm",    tier: "uncommon", itemId: 11826, amount: 1,          name: "Armadyl helmet",           shortName: "Arma Helm",     noted: false }),
    Object.freeze({ id: "u_acp",      tier: "uncommon", itemId: 11828, amount: 1,          name: "Armadyl chestplate",       shortName: "Arma Chest",    noted: false }),
    Object.freeze({ id: "u_askirt",   tier: "uncommon", itemId: 11830, amount: 1,          name: "Armadyl chainskirt",       shortName: "Arma Skirt",    noted: false }),
    Object.freeze({ id: "u_prim",     tier: "uncommon", itemId: 13231, amount: 1,          name: "Primordial crystal",       shortName: "Prim Crystal",  noted: false }),
    Object.freeze({ id: "u_peg",      tier: "uncommon", itemId: 13229, amount: 1,          name: "Pegasian crystal",         shortName: "Peg Crystal",   noted: false }),
    Object.freeze({ id: "u_eternal",  tier: "uncommon", itemId: 13227, amount: 1,          name: "Eternal crystal",          shortName: "Eter Crystal",  noted: false }),
    Object.freeze({ id: "u_heart",    tier: "uncommon", itemId: 20724, amount: 1,          name: "Imbued heart",             shortName: "Imbued Heart",  noted: false }),
    Object.freeze({ id: "u_dwh",      tier: "uncommon", itemId: 13576, amount: 1,          name: "Dragon warhammer",         shortName: "DWH",           noted: false }),
  ]),
  rare: Object.freeze([
    Object.freeze({ id: "r_50m",      tier: "rare", itemId: 995,   amount: 50_000_000, name: "50M GP",                       shortName: "50M GP",        noted: false, isCoins: true }),
    Object.freeze({ id: "r_dclaws",   tier: "rare", itemId: 13652, amount: 1,          name: "Dragon claws",                 shortName: "D. Claws",      noted: false }),
    Object.freeze({ id: "r_voidw",    tier: "rare", itemId: 27690, amount: 1,          name: "Voidwaker",                    shortName: "Voidwaker",     noted: false }),
    Object.freeze({ id: "r_anhat",    tier: "rare", itemId: 21018, amount: 1,          name: "Ancestral hat",                shortName: "Anc. Hat",      noted: false }),
    Object.freeze({ id: "r_antop",    tier: "rare", itemId: 21021, amount: 1,          name: "Ancestral robe top",           shortName: "Anc. Top",      noted: false }),
    Object.freeze({ id: "r_anbot",    tier: "rare", itemId: 21024, amount: 1,          name: "Ancestral robe bottom",        shortName: "Anc. Bottom",   noted: false }),
    Object.freeze({ id: "r_mmask",    tier: "rare", itemId: 27226, amount: 1,          name: "Masori mask",                  shortName: "Masori Mask",   noted: false }),
    Object.freeze({ id: "r_mbody",    tier: "rare", itemId: 27229, amount: 1,          name: "Masori body",                  shortName: "Masori Body",   noted: false }),
    Object.freeze({ id: "r_mchaps",   tier: "rare", itemId: 27232, amount: 1,          name: "Masori chaps",                 shortName: "Masori Chaps",  noted: false }),
    Object.freeze({ id: "r_vmask",    tier: "rare", itemId: 26241, amount: 1,          name: "Virtus mask",                  shortName: "Virtus Mask",   noted: false }),
    Object.freeze({ id: "r_vtop",     tier: "rare", itemId: 26243, amount: 1,          name: "Virtus robe top",              shortName: "Virtus Top",    noted: false }),
    Object.freeze({ id: "r_vbot",     tier: "rare", itemId: 26245, amount: 1,          name: "Virtus robe bottom",           shortName: "Virtus Bottom", noted: false }),
    Object.freeze({ id: "r_nox",      tier: "rare", itemId: 29796, amount: 1,          name: "Noxious halberd",              shortName: "Nox Halberd",   noted: false }),
  ]),
  mega_rare: Object.freeze([
    Object.freeze({ id: "m_300m",     tier: "mega_rare", itemId: 995,   amount: 300_000_000, name: "300M GP Jackpot",                shortName: "300M GP",      noted: false, isCoins: true }),
    Object.freeze({ id: "m_tbow",     tier: "mega_rare", itemId: 20997, amount: 1,           name: "Twisted bow",                    shortName: "Twisted Bow",  noted: false }),
    Object.freeze({ id: "m_shadow",   tier: "mega_rare", itemId: 27277, amount: 1,           name: "Tumeken's shadow (uncharged)",   shortName: "Shadow",       noted: false }),
    Object.freeze({ id: "m_scythe",   tier: "mega_rare", itemId: 22486, amount: 1,           name: "Scythe of Vitur (uncharged)",    shortName: "Scythe",       noted: false }),
    Object.freeze({ id: "m_ely",      tier: "mega_rare", itemId: 12817, amount: 1,           name: "Elysian spirit shield",          shortName: "Elysian",      noted: false }),
    Object.freeze({ id: "m_thelm",    tier: "mega_rare", itemId: 26382, amount: 1,           name: "Torva full helm",                shortName: "Torva Helm",   noted: false }),
    Object.freeze({ id: "m_tbody",    tier: "mega_rare", itemId: 26384, amount: 1,           name: "Torva platebody",                shortName: "Torva Body",   noted: false }),
    Object.freeze({ id: "m_tlegs",    tier: "mega_rare", itemId: 26386, amount: 1,           name: "Torva platelegs",                shortName: "Torva Legs",   noted: false }),
  ]),
});

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

let api = null;
let clock = null;
let customFloatRng = null;
let customIntRng = null;
let spinLockMs = DEFAULT_SPIN_LOCK_MS;

const playerLineups = new Map();
const activeSpinLocks = new Map();
const inFlightSpins = new Set();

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

function isEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function nowMs() {
  if (typeof clock === "function") return clock();
  if (typeof clock === "number") return clock;
  return Date.now();
}

function dayKey(ms = nowMs()) {
  return dayFormatter.format(new Date(ms));
}

function randFloat() {
  if (typeof customFloatRng === "function") return customFloatRng();
  return crypto.randomInt(0, 1_000_000_000) / 1_000_000_000;
}

function randInt(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  if (typeof customIntRng === "function") return customIntRng(maxExclusive);
  return crypto.randomInt(maxExclusive);
}

function fmtGp(n) {
  const v = Math.floor(Number(n) || 0);
  if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(v % 1_000_000_000 === 0 ? 0 : 2) + "B";
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 2) + "M";
  if (v >= 1_000) return (v / 1_000).toFixed(v % 1_000 === 0 ? 0 : 1) + "K";
  return v.toLocaleString("en-US");
}

function playerKey(player) {
  const name = player?.getUsername?.() ?? player?.getName?.();
  if (name) return String(name).toLowerCase();
  return player;
}

function displayName(player) {
  return String(player?.getUsername?.() ?? player?.getName?.() ?? "Player");
}

function getTotalLevel(player) {
  const sm = player?.getSkillManager?.();
  if (sm && typeof sm.getTotalLevel === "function") {
    return Math.max(0, Math.floor(Number(sm.getTotalLevel()) || 0));
  }
  return 0;
}

function sendWheelPacket(player, payload) {
  const encode = getEncodePluginMessage();
  const session = player?.getSession?.();
  if (encode && session?.sendClientPacket) {
    session.sendClientPacket(encode(CHANNEL, payload));
    return true;
  }
  if (typeof player?._onWheelPacket === "function") {
    player._onWheelPacket(payload);
    return true;
  }
  return false;
}

function broadcastGlobal(text) {
  if (api?.core?.World?.sendMessage) {
    api.core.World.sendMessage(text);
    return true;
  }
  try {
    const World = require("../../dist/game/World").World;
    if (World?.sendMessage) {
      World.sendMessage(text);
      return true;
    }
  } catch {
    // ignore in unit test without World
  }
  return false;
}

// --- Bank & Inventory Helpers ---
function getBankTabs(player) {
  const searchIdx = api?.core?.Bank?.BANK_SEARCH_TAB_INDEX;
  try {
    const raw = player?.getBanks?.();
    if (Array.isArray(raw)) {
      return raw.filter((b, idx) => b && (searchIdx === undefined || idx !== searchIdx));
    }
  } catch {
    // fallback
  }
  try {
    const b0 = player?.getBank?.(0);
    return b0 ? [b0] : [];
  } catch {
    return [];
  }
}

function getPreferredBankTab(player, itemId) {
  const tabs = getBankTabs(player);
  if (tabs.length === 0) return null;
  try {
    const Bank = api?.core?.Bank;
    if (Bank?.getTabForItem) {
      const idx = Bank.getTabForItem(player, itemId);
      const t = player.getBank?.(idx);
      if (t) return t;
    }
  } catch {
    // fallback
  }
  const existing = tabs.find((t) => (t.getAmount?.(itemId) ?? 0) > 0);
  if (existing) return existing;
  const withSpace = tabs.find((t) => (t.getFreeSlots?.() ?? 0) > 0);
  return withSpace || tabs[0];
}

function getCoinBalance(player) {
  const inv = player?.getInventory?.();
  const invCoins = Math.max(0, Number(inv?.getAmount?.(COINS)) || 0);
  let bankCoins = 0;
  for (const tab of getBankTabs(player)) {
    bankCoins += Math.max(0, Number(tab?.getAmount?.(COINS)) || 0);
  }
  return { inventory: invCoins, bank: bankCoins, total: invCoins + bankCoins };
}

function removeFromContainer(container, itemId, amount) {
  if (!container || amount <= 0) return 0;
  const before = Math.max(0, Number(container.getAmount?.(itemId)) || 0);
  const take = Math.min(before, amount);
  if (take <= 0) return 0;
  // ItemContainer.delete(id, amount) takes numbers; deletes(item) takes an Item object and throws
  // "item.getId is not a function" when handed a raw id (live Add Spins bug).
  if (typeof container.delete === "function") {
    container.delete(itemId, take);
  } else if (typeof container.deletes === "function") {
    const Item = api?.core?.Item;
    container.deletes(Item ? new Item(itemId, take) : { getId: () => itemId, getAmount: () => take });
  } else {
    return 0;
  }
  const after = Math.max(0, Number(container.getAmount?.(itemId)) || 0);
  return Math.max(0, before - after);
}

function addToContainer(container, itemId, amount, refresh = true) {
  if (!container || amount <= 0) return 0;
  const before = Math.max(0, Number(container.getAmount?.(itemId)) || 0);
  if (typeof container.adds === "function") {
    container.adds(itemId, amount);
  } else if (typeof container.add === "function") {
    const Item = api?.core?.Item;
    const itemObj = Item ? new Item(itemId, amount) : { getId: () => itemId, getAmount: () => amount };
    container.add(itemObj, refresh);
  } else {
    return 0;
  }
  const after = Math.max(0, Number(container.getAmount?.(itemId)) || 0);
  return Math.max(0, after - before);
}

function deductCoins(player, totalCost) {
  if (totalCost <= 0) return { ok: true, fromInventory: 0, fromBank: 0 };
  const bal = getCoinBalance(player);
  if (bal.total < totalCost) {
    return {
      ok: false,
      error: "You need " + fmtGp(totalCost) + " GP (you have " + fmtGp(bal.total) + " GP across inventory & bank).",
    };
  }
  let remaining = totalCost;
  const inv = player?.getInventory?.();
  const fromInventory = removeFromContainer(inv, COINS, remaining);
  remaining -= fromInventory;

  let fromBank = 0;
  if (remaining > 0) {
    for (const tab of getBankTabs(player)) {
      if (remaining <= 0) break;
      const taken = removeFromContainer(tab, COINS, remaining);
      fromBank += taken;
      remaining -= taken;
    }
  }

  if (remaining > 0) {
    if (fromInventory > 0) addToContainer(inv, COINS, fromInventory, true);
    if (fromBank > 0) {
      const tab = getPreferredBankTab(player, COINS);
      if (tab) addToContainer(tab, COINS, fromBank, false);
    }
    return { ok: false, error: "Could not deduct coins safely. No GP was charged." };
  }
  return { ok: true, fromInventory, fromBank };
}

function canAcceptStack(container, itemId, amount) {
  if (!container || amount <= 0) return false;
  const cur = Math.max(0, Number(container.getAmount?.(itemId)) || 0);
  if (cur + amount > MAX_STACK) return false;
  if (cur > 0) return true;
  const free = Number(container.getFreeSlots?.() ?? 0);
  return free >= 1;
}

function deliverCoins(player, amount) {
  const inv = player?.getInventory?.();
  if (inv && canAcceptStack(inv, COINS, amount)) {
    const added = addToContainer(inv, COINS, amount, true);
    if (added >= amount) return { delivered: true, destination: "inventory", platinumTokens: 0 };
  }
  const bankTab = getPreferredBankTab(player, COINS);
  if (bankTab && canAcceptStack(bankTab, COINS, amount)) {
    const added = addToContainer(bankTab, COINS, amount, false);
    if (added >= amount) return { delivered: true, destination: "bank", platinumTokens: 0 };
  }
  const tokens = Math.floor(amount / GP_PER_TOKEN);
  const remGp = amount - tokens * GP_PER_TOKEN;
  if (tokens > 0) {
    if (inv && canAcceptStack(inv, PLATINUM_TOKEN, tokens)) {
      const added = addToContainer(inv, PLATINUM_TOKEN, tokens, true);
      if (added >= tokens) {
        if (remGp > 0 && canAcceptStack(inv, COINS, remGp)) addToContainer(inv, COINS, remGp, true);
        return { delivered: true, destination: "inventory", platinumTokens: tokens };
      }
    }
    const platTab = getPreferredBankTab(player, PLATINUM_TOKEN);
    if (platTab && canAcceptStack(platTab, PLATINUM_TOKEN, tokens)) {
      const added = addToContainer(platTab, PLATINUM_TOKEN, tokens, false);
      if (added >= tokens) {
        if (remGp > 0 && bankTab && canAcceptStack(bankTab, COINS, remGp)) addToContainer(bankTab, COINS, remGp, false);
        return { delivered: true, destination: "bank", platinumTokens: tokens };
      }
    }
  }
  return { delivered: false, destination: "pending", platinumTokens: 0 };
}

function deliverItem(player, prize) {
  if (prize.isCoins || prize.itemId === COINS) {
    return deliverCoins(player, prize.amount);
  }
  const inv = player?.getInventory?.();
  const invItemId = prize.itemId;
  const amount = prize.amount;
  const invHasStack = (inv?.getAmount?.(invItemId) ?? 0) > 0;
  const isStackable = prize.noted || amount > 1;

  if (inv) {
    const free = Number(inv.getFreeSlots?.() ?? 0);
    const hasRoom = isStackable
      ? (invHasStack ? (inv.getAmount(invItemId) + amount <= MAX_STACK) : free >= 1)
      : free >= amount;
    if (hasRoom) {
      const added = addToContainer(inv, invItemId, amount, true);
      if (added >= amount) return { delivered: true, destination: "inventory", platinumTokens: 0 };
    }
  }

  const bankItemId = prize.unnotedId ?? prize.itemId;
  const bankTab = getPreferredBankTab(player, bankItemId);
  if (bankTab && canAcceptStack(bankTab, bankItemId, amount)) {
    const added = addToContainer(bankTab, bankItemId, amount, false);
    if (added >= amount) return { delivered: true, destination: "bank", platinumTokens: 0 };
  }

  for (const tab of getBankTabs(player)) {
    if (tab === bankTab) continue;
    if (canAcceptStack(tab, bankItemId, amount)) {
      const added = addToContainer(tab, bankItemId, amount, false);
      if (added >= amount) return { delivered: true, destination: "bank", platinumTokens: 0 };
    }
  }

  return { delivered: false, destination: "pending", platinumTokens: 0 };
}

// --- Persisted Daily State ---
function normalizeState(raw, today) {
  const s = (raw && typeof raw === "object") ? raw : {};
  let lastFreeDay = typeof s.lastFreeDay === "string" ? s.lastFreeDay : null;
  let bonusFreeDay = typeof s.bonusFreeDay === "string" ? s.bonusFreeDay : null;
  let bonusFreeGranted = Number.isFinite(Number(s.bonusFreeGranted)) ? Math.max(0, Math.floor(Number(s.bonusFreeGranted))) : 0;
  if (bonusFreeDay !== today) {
    bonusFreeDay = today;
    bonusFreeGranted = 0;
  }
  const maxFreeToday = FREE_SPINS_PER_DAY + bonusFreeGranted;
  let freeSpins = Number.isFinite(Number(s.freeSpins)) ? Math.max(0, Math.min(maxFreeToday, Math.floor(Number(s.freeSpins)))) : 0;
  let paidSpins = Number.isFinite(Number(s.paidSpins)) ? Math.max(0, Math.floor(Number(s.paidSpins))) : 0;
  const giftedSpins = Number.isFinite(Number(s.giftedSpins)) ? Math.max(0, Math.floor(Number(s.giftedSpins))) : 0;
  let paidBoughtDay = typeof s.paidBoughtDay === "string" ? s.paidBoughtDay : null;
  let paidBoughtToday = Number.isFinite(Number(s.paidBoughtToday)) ? Math.max(0, Math.min(MAX_PAID_SPINS_PER_DAY, Math.floor(Number(s.paidBoughtToday)))) : 0;
  const totalSpins = Number.isFinite(Number(s.totalSpins)) ? Math.max(0, Math.floor(Number(s.totalSpins))) : 0;
  const pendingRewards = Array.isArray(s.pendingRewards)
    ? s.pendingRewards.filter((r) => r && typeof r === "object" && Number.isInteger(r.itemId) && r.amount > 0)
    : [];

  if (lastFreeDay !== today) {
    lastFreeDay = today;
    freeSpins = FREE_SPINS_PER_DAY;
  }
  if (paidBoughtDay !== today) {
    paidBoughtDay = today;
    paidBoughtToday = 0;
  }

  return {
    lastFreeDay,
    freeSpins,
    bonusFreeDay,
    bonusFreeGranted,
    paidSpins,
    giftedSpins,
    paidBoughtDay,
    paidBoughtToday,
    totalSpins,
    pendingRewards,
  };
}

function getAndSyncState(player) {
  const today = dayKey();
  const raw = player?.getAttribute?.(STATE_ATTRIBUTE);
  const state = normalizeState(raw, today);
  if (player && getTotalLevel(player) >= MIN_TOTAL_LEVEL && api?.emitCustomEvent) {
    const req = { player, bonus: 0 };
    try { api.emitCustomEvent("val-wheel:bonus-free-spins", req); } catch { /* ignore */ }
    const desired = Math.max(0, Math.floor(Number(req.bonus) || 0));
    if (desired > state.bonusFreeGranted) {
      const delta = desired - state.bonusFreeGranted;
      state.bonusFreeGranted = desired;
      state.freeSpins += delta;
    }
  }
  player?.setAttribute?.(STATE_ATTRIBUTE, state);
  return state;
}

function saveState(player, state) {
  player?.setAttribute?.(STATE_ATTRIBUTE, state);
}

// --- Lineup & Tier Rolling ---
function sampleWithoutReplacement(pool, count) {
  const copy = pool.slice();
  const out = [];
  const n = Math.min(count, copy.length);
  for (let i = 0; i < n; i++) {
    const idx = randInt(copy.length);
    out.push(copy[idx]);
    copy.splice(idx, 1);
  }
  return out;
}

function generateLineup() {
  const chosen = [
    ...sampleWithoutReplacement(REWARD_POOLS.common, LINEUP_COUNTS.common),
    ...sampleWithoutReplacement(REWARD_POOLS.uncommon, LINEUP_COUNTS.uncommon),
    ...sampleWithoutReplacement(REWARD_POOLS.rare, LINEUP_COUNTS.rare),
    ...sampleWithoutReplacement(REWARD_POOLS.mega_rare, LINEUP_COUNTS.mega_rare),
  ];
  for (let i = chosen.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    const tmp = chosen[i];
    chosen[i] = chosen[j];
    chosen[j] = tmp;
  }
  return chosen;
}

function getOrCreateLineup(player) {
  const key = playerKey(player);
  let lineup = playerLineups.get(key);
  if (!Array.isArray(lineup) || lineup.length !== 12) {
    lineup = generateLineup();
    playerLineups.set(key, lineup);
  }
  return lineup;
}

/**
 * Rolls tier strictly using exact weights:
 *   [0.000, 0.650) -> common    (65.0%)
 *   [0.650, 0.932) -> uncommon  (28.2%)
 *   [0.932, 0.992) -> rare       (6.0%)
 *   [0.992, 1.000) -> mega_rare  (0.8%)
 */
function rollTier(u = randFloat()) {
  const clamped = Math.max(0, Math.min(0.999999999999, Number(u) || 0));
  const scaled = clamped * 1000;
  let acc = 0;
  for (const tier of TIER_ORDER) {
    acc += TIER_WEIGHTS_BPS[tier];
    if (scaled < acc) return tier;
  }
  return "mega_rare";
}

function serializePrize(p) {
  return {
    id: p.id,
    tier: p.tier,
    itemId: p.itemId,
    unnotedId: p.unnotedId ?? p.itemId,
    amount: p.amount,
    name: p.name,
    shortName: p.shortName,
    noted: !!p.noted,
    isCoins: !!p.isCoins,
  };
}

function buildClientPayload(player, type, extra = {}) {
  const state = getAndSyncState(player);
  const lineup = getOrCreateLineup(player);
  const totalLevel = getTotalLevel(player);
  const balance = getCoinBalance(player);
  const paidRemainingToday = Math.max(0, MAX_PAID_SPINS_PER_DAY - state.paidBoughtToday);
  const giftedSpins = state.giftedSpins || 0;

  return {
    type,
    channel: CHANNEL,
    timezone: TIMEZONE,
    day: state.lastFreeDay,
    minTotalLevel: MIN_TOTAL_LEVEL,
    totalLevel,
    // Gifted (::givespins) spins can be used below 1,200 total level, so unlock the UI while any remain.
    eligible: totalLevel >= MIN_TOTAL_LEVEL || giftedSpins > 0,
    freeSpins: state.freeSpins,
    paidSpins: state.paidSpins + giftedSpins,
    spinsAvailable: state.freeSpins + state.paidSpins + giftedSpins,
    paidBoughtToday: state.paidBoughtToday,
    paidRemainingToday,
    maxPaidPerDay: MAX_PAID_SPINS_PER_DAY,
    paidSpinCost: PAID_SPIN_COST,
    totalSpins: state.totalSpins,
    pendingCount: state.pendingRewards.length,
    balance,
    odds: TIER_ORDER.map((t) => TIER_META[t]),
    lineup: lineup.map(serializePrize),
    ...extra,
  };
}

// --- Core Actions ---
function buyPaidSpins(player, rawCount = 1) {
  if (!isEnabled()) return { ok: false, error: "Wheel of Fortune is currently disabled." };
  if (!player) return { ok: false, error: "Invalid player." };

  const totalLevel = getTotalLevel(player);
  if (totalLevel < MIN_TOTAL_LEVEL) {
    return {
      ok: false,
      error: "You need at least " + MIN_TOTAL_LEVEL.toLocaleString("en-US") + " total level to buy Wheel of Fortune spins (yours: " + totalLevel.toLocaleString("en-US") + ").",
    };
  }

  const count = Math.floor(Number(rawCount));
  if (!Number.isInteger(count) || count <= 0) {
    return { ok: false, error: "Specify a positive number of spins to buy." };
  }

  const state = getAndSyncState(player);
  const remaining = MAX_PAID_SPINS_PER_DAY - state.paidBoughtToday;
  if (remaining <= 0) {
    return { ok: false, error: "You have already bought all " + MAX_PAID_SPINS_PER_DAY + " paid spins for today (" + TIMEZONE + ")." };
  }
  if (count > remaining) {
    return { ok: false, error: "You can only buy " + remaining + " more paid spin" + (remaining === 1 ? "" : "s") + " today (" + MAX_PAID_SPINS_PER_DAY + "/day max)." };
  }

  const totalCost = count * PAID_SPIN_COST;
  const charge = deductCoins(player, totalCost);
  if (!charge.ok) return charge;

  state.paidSpins += count;
  state.paidBoughtToday += count;
  saveState(player, state);

  const msg = "Purchased " + count + " Wheel of Fortune spin" + (count === 1 ? "" : "s") + " for " + fmtGp(totalCost) + " GP! (" + (state.freeSpins + state.paidSpins) + " remaining)";
  player.sendMessage?.(TAG + msg);
  return { ok: true, bought: count, cost: totalCost, state, message: msg };
}

function spinWheel(player) {
  if (!isEnabled()) return { ok: false, error: "Wheel of Fortune is currently disabled." };
  if (!player) return { ok: false, error: "Invalid player." };

  const key = playerKey(player);
  if (inFlightSpins.has(key)) {
    return { ok: false, error: "Your wheel is already spinning." };
  }

  const lockUntil = activeSpinLocks.get(key) || 0;
  if (spinLockMs > 0 && nowMs() < lockUntil) {
    return { ok: false, error: "Please wait for your current spin to finish." };
  }

  inFlightSpins.add(key);
  try {
    const totalLevel = getTotalLevel(player);
    const state = getAndSyncState(player);
    const meetsLevel = totalLevel >= MIN_TOTAL_LEVEL;
    // Below 1,200 total level only gifted (::givespins) spins may be used.
    if (!meetsLevel && !(state.giftedSpins > 0)) {
      return {
        ok: false,
        error: "You need at least " + MIN_TOTAL_LEVEL.toLocaleString("en-US") + " total level to spin the Wheel of Fortune (yours: " + totalLevel.toLocaleString("en-US") + ").",
      };
    }

    const available = meetsLevel ? state.freeSpins + state.paidSpins + state.giftedSpins : state.giftedSpins;
    if (available <= 0) {
      const leftToBuy = MAX_PAID_SPINS_PER_DAY - state.paidBoughtToday;
      const hint = leftToBuy > 0
        ? " Buy up to " + leftToBuy + " more today at " + fmtGp(PAID_SPIN_COST) + " GP each."
        : " Come back tomorrow (" + TIMEZONE + ") for your next free spin!";
      return { ok: false, error: "You have no spins remaining." + hint };
    }

    const currentLineup = getOrCreateLineup(player);
    const rolledTier = rollTier();
    const matchingIndices = [];
    for (let i = 0; i < currentLineup.length; i++) {
      if (currentLineup[i].tier === rolledTier) matchingIndices.push(i);
    }
    if (matchingIndices.length === 0) {
      return { ok: false, error: "Could not resolve wheel lineup. Please try again." };
    }

    const winningIndex = matchingIndices[randInt(matchingIndices.length)];
    const prize = currentLineup[winningIndex];

    let usedFree = false;
    if (!meetsLevel) {
      state.giftedSpins -= 1;
    } else if (state.freeSpins > 0) {
      state.freeSpins -= 1;
      usedFree = true;
    } else if (state.giftedSpins > 0) {
      state.giftedSpins -= 1;
    } else {
      state.paidSpins -= 1;
    }
    state.totalSpins += 1;

    const delivery = deliverItem(player, prize);
    if (!delivery.delivered) {
      state.pendingRewards.push({
        itemId: prize.itemId,
        unnotedId: prize.unnotedId ?? prize.itemId,
        amount: prize.amount,
        name: prize.name,
        noted: !!prize.noted,
        isCoins: !!prize.isCoins,
      });
    }

    saveState(player, state);

    if (spinLockMs > 0) {
      activeSpinLocks.set(key, nowMs() + spinLockMs);
    }

    const nextLineup = generateLineup();
    playerLineups.set(key, nextLineup);

    const platSuffix = delivery.platinumTokens > 0
      ? " (paid as " + delivery.platinumTokens.toLocaleString("en-US") + " Platinum tokens)"
      : "";
    const destText = delivery.destination === "inventory"
      ? "Sent to your inventory."
      : delivery.destination === "bank"
        ? "Inventory full — sent to your bank."
        : "Inventory & bank full — held safely! Free a slot and type ::wheel claim.";

    const tierMeta = TIER_META[prize.tier];
    const winMessage = "Won " + prize.name + platSuffix + "! " + destText;
    player.sendMessage?.(TAG + "[" + tierMeta.label + "] " + winMessage);

    let broadcasted = false;
    if (prize.tier === "rare") {
      broadcasted = broadcastGlobal(TAG + displayName(player) + " spun a RARE prize: <col=ffff00>" + prize.name + "</col>!");
    } else if (prize.tier === "mega_rare") {
      broadcasted = broadcastGlobal(MEGA_TAG + "JACKPOT! " + displayName(player) + " spun a MEGA-RARE prize: <col=ff3333>" + prize.name + "</col>!");
    }

    try {
      api?.emitCustomEvent?.("val-wheel:spun", { player, usedFree, tier: prize.tier, prize: serializePrize(prize) });
    } catch { /* never break a spin */ }

    return {
      ok: true,
      tier: prize.tier,
      winningIndex,
      prize: serializePrize(prize),
      spinLineup: currentLineup.map(serializePrize),
      nextLineup: nextLineup.map(serializePrize),
      delivery,
      usedFree,
      broadcasted,
      message: winMessage,
      state,
    };
  } finally {
    inFlightSpins.delete(key);
  }
}

function claimPendingRewards(player) {
  if (!isEnabled()) return { ok: false, error: "Wheel of Fortune is currently disabled." };
  if (!player) return { ok: false, error: "Invalid player." };
  const state = getAndSyncState(player);
  if (state.pendingRewards.length === 0) {
    return { ok: true, claimed: 0, remaining: 0, message: "You have no pending Wheel of Fortune rewards to claim." };
  }
  const stillPending = [];
  let claimed = 0;
  for (const reward of state.pendingRewards) {
    const res = deliverItem(player, reward);
    if (res.delivered) {
      claimed += 1;
      player.sendMessage?.(TAG + "Claimed pending prize: " + reward.name + " (sent to your " + res.destination + ").");
    } else {
      stillPending.push(reward);
    }
  }
  state.pendingRewards = stillPending;
  saveState(player, state);
  const message = stillPending.length === 0
    ? "Claimed " + claimed + " pending reward" + (claimed === 1 ? "" : "s") + "."
    : "Claimed " + claimed + " reward" + (claimed === 1 ? "" : "s") + "; " + stillPending.length + " still pending (free inventory or bank space).";
  return { ok: true, claimed, remaining: stillPending.length, message };
}

function openWheel(player) {
  if (!isEnabled()) {
    player?.sendMessage?.("Wheel of Fortune is currently disabled.");
    return false;
  }
  if (!player) return false;
  const payload = buildClientPayload(player, "open");
  const sent = sendWheelPacket(player, payload);
  if (!sent) {
    printStatus(player);
  }
  return true;
}

function printStatus(player) {
  const state = getAndSyncState(player);
  const totalLevel = getTotalLevel(player);
  const giftedSpins = state.giftedSpins || 0;
  const available = state.freeSpins + state.paidSpins + giftedSpins;
  const paidLeft = MAX_PAID_SPINS_PER_DAY - state.paidBoughtToday;
  player.sendMessage?.(
    TAG +
      "Spins: " + available + " (" + state.freeSpins + " free, " + state.paidSpins + " paid" + (giftedSpins > 0 ? ", " + giftedSpins + " gifted" : "") + ") | Paid left today: " +
      paidLeft + "/" + MAX_PAID_SPINS_PER_DAY + " @ " + fmtGp(PAID_SPIN_COST) + " GP | Reset: midnight " + TIMEZONE + "."
  );
  if (totalLevel < MIN_TOTAL_LEVEL && !(giftedSpins > 0)) {
    player.sendMessage?.(
      TAG + "Requires " + MIN_TOTAL_LEVEL.toLocaleString("en-US") + "+ total level to spin (yours: " + totalLevel.toLocaleString("en-US") + ")."
    );
  } else {
    player.sendMessage?.(
      TAG + "Odds: Common 65% · Uncommon 28.2% · Rare 6% · Mega-Rare 0.8%. Commands: ::wheel, ::wheel spin, ::wheel buy [1-7], ::wheel claim."
    );
  }
}

// --- Owner command: ::givespins ---
function commandArgs(event) {
  if (Array.isArray(event?.args)) return event.args.map(String);
  if (Array.isArray(event?.parts)) return event.parts.slice(1).map(String);
  return [];
}

function isOwnerOrAbove(player) {
  try {
    const id = player?.getRights?.()?.getId?.();
    return Number.isInteger(id) && id >= OWNER_RIGHTS_ID;
  } catch {
    return false;
  }
}

function nameKey(name) {
  return String(name ?? "").trim().replace(/_/g, " ").replace(/\s+/g, " ").toLowerCase();
}

function findOnlinePlayer(name) {
  const key = nameKey(name);
  if (!key) return null;
  const World = api?.core?.World;
  try {
    const direct = World?.getPlayerByName?.(String(name).trim());
    if (direct && direct.isRegistered?.() !== false) return direct;
  } catch { /* fall through to scan */ }
  try {
    for (const p of World?.getPlayers?.() ?? []) {
      if (p && nameKey(p.getUsername?.() ?? p.getName?.()) === key && p.isRegistered?.() !== false) return p;
    }
  } catch { /* ignore */ }
  return null;
}

const GIVESPINS_USAGE = "Usage: ::givespins <amount> (yourself) or ::givespins <player name> <amount>. Amount: 1-" + MAX_GIFT_SPINS_PER_COMMAND + ".";

function onGiveSpinsCommand(event) {
  const sender = event?.player;
  if (!sender) return;
  if (!isOwnerOrAbove(sender)) {
    sender.sendMessage?.("You do not have permission to use this command.");
    return;
  }
  if (!isEnabled()) {
    sender.sendMessage?.("Wheel of Fortune is currently disabled.");
    return;
  }
  const args = commandArgs(event).map((a) => a.trim()).filter((a) => a.length > 0);
  if (args.length === 0) {
    sender.sendMessage?.(TAG + GIVESPINS_USAGE);
    return;
  }
  const amountRaw = args[args.length - 1];
  const targetName = args.slice(0, -1).join(" ");
  if (!/^\d+$/.test(amountRaw)) {
    sender.sendMessage?.(TAG + "Invalid amount \"" + amountRaw + "\". " + GIVESPINS_USAGE);
    return;
  }
  const amount = Number(amountRaw);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_GIFT_SPINS_PER_COMMAND) {
    sender.sendMessage?.(TAG + "Amount must be a whole number from 1 to " + MAX_GIFT_SPINS_PER_COMMAND + " per command.");
    return;
  }

  let target = sender;
  if (targetName) {
    target = findOnlinePlayer(targetName);
    if (!target) {
      sender.sendMessage?.(TAG + "Player \"" + targetName + "\" is not online (or does not exist). No spins were given.");
      return;
    }
  }

  const state = getAndSyncState(target);
  state.giftedSpins = (state.giftedSpins || 0) + amount;
  saveState(target, state);
  const total = state.freeSpins + state.paidSpins + state.giftedSpins;
  const plural = amount === 1 ? "" : "s";
  const self = playerKey(target) === playerKey(sender);

  if (self) {
    sender.sendMessage?.(TAG + "You gave yourself " + amount + " Wheel of Fortune spin" + plural + ". You now have " + total + " spin" + (total === 1 ? "" : "s") + ".");
  } else {
    sender.sendMessage?.(TAG + "Gave " + displayName(target) + " " + amount + " Wheel of Fortune spin" + plural + ". They now have " + total + " spin" + (total === 1 ? "" : "s") + ".");
    target.sendMessage?.(TAG + displayName(sender) + " gave you " + amount + " free Wheel of Fortune spin" + plural + "! You now have " + total + " spin" + (total === 1 ? "" : "s") + ". Type ::wheel to spin.");
    if (getTotalLevel(target) < MIN_TOTAL_LEVEL) {
      target.sendMessage?.(TAG + "Gifted spins can be used even below " + MIN_TOTAL_LEVEL.toLocaleString("en-US") + " total level.");
    }
  }
  sendWheelPacket(target, buildClientPayload(target, "state"));
  if (!self) sendWheelPacket(sender, buildClientPayload(sender, "state"));
}

function onCommand(event) {
  const player = event?.player;
  if (!player) return;
  if (!isEnabled()) {
    player.sendMessage?.("Wheel of Fortune is currently disabled.");
    return;
  }
  const args = Array.isArray(event.args) ? event.args : [];
  const sub = String(args[0] ?? "").trim().toLowerCase();

  if (!sub || sub === "open") {
    openWheel(player);
    return;
  }
  if (sub === "status" || sub === "info" || sub === "odds") {
    printStatus(player);
    return;
  }
  if (sub === "spin") {
    const res = spinWheel(player);
    if (!res.ok) {
      player.sendMessage?.(TAG + res.error);
      sendWheelPacket(player, buildClientPayload(player, "state", { error: res.error }));
      return;
    }
    sendWheelPacket(
      player,
      buildClientPayload(player, "spin_result", {
        spin: {
          tier: res.tier,
          winningIndex: res.winningIndex,
          prize: res.prize,
          lineup: res.spinLineup,
          nextLineup: res.nextLineup,
          delivery: res.delivery,
          message: res.message,
        },
        message: res.message,
      })
    );
    return;
  }
  if (sub === "buy" || sub === "add") {
    const count = args[1] !== undefined ? Number(args[1]) : 1;
    const res = buyPaidSpins(player, count);
    if (!res.ok) {
      player.sendMessage?.(TAG + res.error);
      sendWheelPacket(player, buildClientPayload(player, "state", { error: res.error }));
      return;
    }
    sendWheelPacket(player, buildClientPayload(player, "state", { message: res.message }));
    return;
  }
  if (sub === "claim") {
    const res = claimPendingRewards(player);
    player.sendMessage?.(TAG + (res.ok ? res.message : res.error));
    sendWheelPacket(player, buildClientPayload(player, "state", { message: res.ok ? res.message : undefined, error: res.ok ? undefined : res.error }));
    return;
  }

  player.sendMessage?.(TAG + "Usage: ::wheel | ::wheel spin | ::wheel buy [1-7] | ::wheel status | ::wheel claim");
}

function onPluginMessage(event) {
  if (!event || event.channel !== CHANNEL) return;
  event.handled = true;
  const player = event.player;
  if (!player) return;

  if (!isEnabled()) {
    sendWheelPacket(player, { type: "close", error: "Wheel of Fortune is currently disabled." });
    return;
  }

  const data = event.data || {};
  const action = String(data.action ?? "");

  if (action === "close") {
    activeSpinLocks.delete(playerKey(player));
    sendWheelPacket(player, { type: "close" });
    return;
  }

  if (action === "open" || action === "refresh") {
    sendWheelPacket(player, buildClientPayload(player, "state"));
    return;
  }

  if (action === "ack_spin") {
    activeSpinLocks.delete(playerKey(player));
    sendWheelPacket(player, buildClientPayload(player, "state"));
    return;
  }

  if (action === "buy") {
    const count = data.count !== undefined ? data.count : 1;
    const res = buyPaidSpins(player, count);
    sendWheelPacket(
      player,
      buildClientPayload(player, "state", res.ok ? { message: res.message } : { error: res.error })
    );
    return;
  }

  if (action === "spin") {
    const res = spinWheel(player);
    if (!res.ok) {
      sendWheelPacket(player, buildClientPayload(player, "state", { error: res.error }));
      return;
    }
    sendWheelPacket(
      player,
      buildClientPayload(player, "spin_result", {
        spin: {
          tier: res.tier,
          winningIndex: res.winningIndex,
          prize: res.prize,
          lineup: res.spinLineup,
          nextLineup: res.nextLineup,
          delivery: res.delivery,
          message: res.message,
        },
        message: res.message,
      })
    );
    return;
  }

  if (action === "claim") {
    const res = claimPendingRewards(player);
    sendWheelPacket(
      player,
      buildClientPayload(player, "state", res.ok ? { message: res.message } : { error: res.error })
    );
    return;
  }
}

function onPlayerLogout(event) {
  const player = event?.player ?? event;
  if (!player) return;
  const key = playerKey(player);
  playerLineups.delete(key);
  activeSpinLocks.delete(key);
  inFlightSpins.delete(key);
}

module.exports = {
  name: "ValWheelOfFortune",
  description: "Daily Wheel of Fortune (::wheel): 1,200+ total level, 1 free + up to 7 paid spins/day @ 10m GP, 65% / 28.2% / 6% / 0.8% tier weights, custom React wheel UI.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Daily Wheel of Fortune (::wheel)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds ::wheel (Wheel of Fortune) for players with 1,200+ total level: 1 free spin/day (America/New_York) + up to 7 paid spins/day at 10M GP each, exact 65%/28.2%/6%/0.8% tier weights, auto-bank overflow, and Rare/Mega-Rare global broadcasts.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.persistAttribute?.(STATE_ATTRIBUTE, null);
    pluginApi.registerCommand("givespins", onGiveSpinsCommand, pluginApi.core?.PlayerRights?.OWNER, "Owner: give Wheel of Fortune spins: ::givespins <amount> | ::givespins <player name> <amount>");
    pluginApi.registerCommand("wheel", onCommand, undefined, "Open the Daily Wheel of Fortune (::wheel, ::wheel spin, ::wheel buy, ::wheel status)");
    pluginApi.onCustomEvent("network:plugin-message", onPluginMessage);
    pluginApi.onPlayerLogout(onPlayerLogout);
  },
  _test: {
    SWITCH,
    CHANNEL,
    STATE_ATTRIBUTE,
    TIMEZONE,
    MIN_TOTAL_LEVEL,
    FREE_SPINS_PER_DAY,
    MAX_PAID_SPINS_PER_DAY,
    PAID_SPIN_COST,
    COINS,
    PLATINUM_TOKEN,
    GP_PER_TOKEN,
    MAX_STACK,
    TIER_WEIGHTS_BPS,
    TIER_ORDER,
    TIER_META,
    LINEUP_COUNTS,
    REWARD_POOLS,
    isEnabled,
    dayKey,
    getTotalLevel,
    getCoinBalance,
    deductCoins,
    deliverCoins,
    deliverItem,
    normalizeState,
    getAndSyncState,
    generateLineup,
    getOrCreateLineup,
    rollTier,
    buyPaidSpins,
    spinWheel,
    giveSpins: onGiveSpinsCommand,
    MAX_GIFT_SPINS_PER_COMMAND,
    claimPendingRewards,
    openWheel,
    onCommand,
    onPluginMessage,
    onPlayerLogout,
    buildClientPayload,
    setApi: (v) => { api = v; },
    setClock: (v) => { clock = v; },
    setFloatRng: (fn) => { customFloatRng = fn; },
    setIntRng: (fn) => { customIntRng = fn; },
    setSpinLockMs: (ms) => { spinLockMs = ms; },
    clearRuntime: () => {
      playerLineups.clear();
      activeSpinLocks.clear();
      inFlightSpins.clear();
      customFloatRng = null;
      customIntRng = null;
      clock = null;
      spinLockMs = DEFAULT_SPIN_LOCK_MS;
    },
  },
};
