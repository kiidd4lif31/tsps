"use strict";

/**
 * Val (MAR-164): Edgeville Safe Death Retrieval Chest.
 *
 * A "Safe Death Retrieval Chest" (custom loc 65004, the Tombs of Amascut lobby retrieval chest 46078 model,
 * Claim / Check) stands at (3090, 3489, 0), flush against Edgeville Bank's west wall, one tile south of the
 * west double doors (3091, 3490/3491) and under the southern wall lantern (moved from (3089, 3491, 0)).
 * face 3 = front faces West, toward the street and the players walking up to it.
 *
 * While the switch is on, a PvM death's lost items (everything a death doesn't keep, untradeables, food and
 * potions included) go to the player's own chest storage instead of a timed gravestone or the floor:
 * - the plugin lives in plugins/skills/ so it loads (and its onPlayerDeathDrops hook runs) after the
 *   boss/minigame/quest item-retrieval services and the storage-container hooks, but before Gravestones
 *   (plugins load in path order). It takes what is left in the death-drops lists, so Zulrah, Vorkath,
 *   Nightmare, Nex, Yama, Mimic, ToA, Hallowed Sepulchre, Volcanic Mine and Sins of the Father keep their
 *   own retrieval;
 * - PvP deaths (a player killer: Wilderness PvP, loot keys) are untouched;
 * - safe deaths (safe minigames, raids that keep items) never reach the death-drops hooks;
 * - Ultimate Ironmen keep dropping everything on the floor (as with gravestones);
 * - Hardcore Ironmen still lose their status: the death still loses items (itemsLost stays true).
 * Several deaths before claiming append to the chest; nothing is ever dropped or deleted.
 *
 * Fee (simpler and lower than a gravestone, whose bands charge up to 500,000):
 * - 25,000 coins per stored death, at most 100,000 coins owed in total;
 * - free when the chest holds only low-value items (every item worth under 100,000, valued like
 *   gravestone fees: GE value for tradeables, cache value otherwise);
 * - charged once, when the first item worth 100,000 or more is taken out; after that every further claim
 *   from the same chest is free until the chest is empty. Low-value items can always be taken for free,
 *   so a broke player is never locked out of them;
 * - paid from Death's Coffer, else coins carried, else coins in the bank (one source must cover it);
 * - charged only when an item actually moves; refunded if nothing could move.
 *
 * Claiming: Claim all moves everything into the inventory, then the bank; what fits nowhere stays in the
 * chest. Claim individual items from a paged menu. Items keep their meta (charges).
 *
 * Storage is the saved player attribute "val:edgeville-death-chest"
 * ({ items: [{ id, amount, meta }], deaths, fee, paid }), written with the player's save (players.sqlite).
 *
 * ::deathchest (aliases ::deathchest check | claim | items) shows or claims the chest from anywhere.
 *
 * Switch "Val:edgevilleDeathChest": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json value wins.
 */

const SWITCH = "Val:edgevilleDeathChest";

const CHEST_ID = 65004;
const CHEST_BASE_ID = 46078;
const CHEST_NAME = "Safe Death Retrieval Chest";
// Face 3: the chest front looks East, toward the bank doors.
const CHEST = { x: 3090, y: 3489, z: 0, type: 10, face: 3 };

const STORAGE_ATTRIBUTE = "val:edgeville-death-chest";
const GRAVE_ATTRIBUTE = "gravestones:grave";
const COFFER_ATTRIBUTE = "gravestones:coffer";

const COINS = 995;
const FEE_PER_DEATH = 25_000;
const FEE_CAP = 100_000;
const FREE_UNDER = 100_000;
const MAX_STACK = 2147483647;
const ITEMS_PER_PAGE = 3;
const TAG = "<col=8f0000>[Death Chest]</col> ";

let api = null;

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

const fmt = (n) => Math.floor(Number(n) || 0).toLocaleString("en-US");

// ---------------------------------------------------------------- records

function cloneMeta(meta) {
  return meta == null ? null : JSON.parse(JSON.stringify(meta));
}

/** An item as the chest keeps it: id, amount and meta (charges), as gravestones keep theirs. */
function record(item) {
  return { id: item.getId(), amount: item.getAmount(), meta: cloneMeta(item.getMeta?.()) };
}

function toItem(entry, amount = entry.amount) {
  const { Item } = api.core;
  return new Item(entry.id, amount, entry.meta == null ? undefined : cloneMeta(entry.meta));
}

function sameStack(a, b) {
  return a.id === b.id && JSON.stringify(a.meta ?? null) === JSON.stringify(b.meta ?? null);
}

function definition(id) {
  return api.core.ItemDefinition.forId(id);
}

function itemName(id) {
  try {
    return definition(id).getName() || "Item " + id;
  } catch {
    return "Item " + id;
  }
}

/** Gravestone fee value: the GE value of tradeable items, the cache value otherwise. */
function feeValue(id) {
  try {
    const def = definition(id);
    return def.isTradeable() && def.hasGrandExchangeValue?.()
      ? Math.max(0, def.getGrandExchangeValue()) : Math.max(0, def.getValue());
  } catch {
    return 0;
  }
}

function isPaidItem(entry) {
  return feeValue(entry.id) >= FREE_UNDER;
}

function isStackable(id) {
  try {
    return definition(id).isStackable() === true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- storage

function cleanEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const id = Math.floor(Number(entry.id));
  const amount = Math.floor(Number(entry.amount));
  if (!Number.isFinite(id) || id <= 0 || !Number.isFinite(amount) || amount <= 0) return null;
  return { id, amount, meta: entry.meta && typeof entry.meta === "object" ? cloneMeta(entry.meta) : null };
}

function storage(player) {
  const held = player.getAttribute?.(STORAGE_ATTRIBUTE);
  const items = Array.isArray(held?.items) ? held.items.map(cleanEntry).filter(Boolean) : [];
  const deaths = Math.max(0, Math.floor(Number(held?.deaths) || 0));
  const fee = Math.max(0, Math.min(FEE_CAP, Math.floor(Number(held?.fee) || 0)));
  return { items, deaths, fee, paid: held?.paid === true };
}

function save(player, state) {
  const empty = !state || state.items.length === 0;
  player.setAttribute(STORAGE_ATTRIBUTE, empty ? null : {
    items: state.items.map((e) => ({ id: e.id, amount: e.amount, meta: cloneMeta(e.meta) })),
    deaths: state.deaths,
    fee: state.fee,
    paid: state.paid === true,
  });
  api.emitCustomEvent("persistence:save", { player, reason: "edgeville-death-chest" });
}

/** What the player still owes: nothing once paid, or when only low-value items are left. */
function owedFee(state) {
  if (!state || state.paid || state.items.length === 0) return 0;
  if (!state.items.some(isPaidItem)) return 0;
  return state.fee;
}

function ironmanMode(player) {
  const query = { player, mode: null };
  try {
    api.emitCustomEvent("ironman:mode", query);
  } catch {
    return null;
  }
  return query.mode && query.mode !== "none" ? query.mode : null;
}

// ---------------------------------------------------------------- death hook

function isPvpDeath(killer, player) {
  return !!killer && killer !== player;
}

/**
 * onPlayerDeathDrops, before Gravestones: moves a PvM death's remaining lost items into the chest.
 */
function takeDeathDrops(event) {
  if (!isEnabled() || !event?.player) return;
  const { player, killer } = event;
  if (isPvpDeath(killer, player)) return;
  if (ironmanMode(player) === "ultimate") return;
  const items = Array.isArray(event.items) ? event.items : [];
  const untradeables = Array.isArray(event.untradeables) ? event.untradeables : [];
  const lost = [...items, ...untradeables].filter((item) => item && item.getId() > 0 && item.getAmount() > 0);
  if (lost.length === 0) return;

  const state = storage(player);
  const added = lost.map(record);
  for (const entry of added) {
    const same = state.items.find((held) => sameStack(held, entry));
    if (!same) {
      state.items.push({ ...entry });
      continue;
    }
    const total = same.amount + entry.amount;
    same.amount = Math.min(total, MAX_STACK);
    // Past the stack cap the rest goes into its own stack: never lost.
    if (total > MAX_STACK) state.items.push({ ...entry, amount: total - MAX_STACK });
  }
  state.deaths += 1;
  if (added.some(isPaidItem)) {
    state.fee = Math.min(FEE_CAP, state.fee + FEE_PER_DEATH);
    state.paid = false;
  }
  items.length = 0;
  untradeables.length = 0;
  save(player, state);

  const count = added.reduce((sum, e) => sum + e.amount, 0);
  player.sendMessage(TAG + "Your lost items (" + fmt(count) + ") are safe in the " + CHEST_NAME + " in Edgeville, beside the bank.");
  const owed = owedFee(state);
  player.sendMessage(TAG + "Retrieval fee: " + (owed > 0 ? fmt(owed) + " coins" : "none") + ". Use the chest (Claim / Check) or ::deathchest.");
  if (player.getAttribute?.(GRAVE_ATTRIBUTE)) {
    player.sendMessage(TAG + "Your earlier gravestone is still where it was; loot it as usual.");
  }
}

// ---------------------------------------------------------------- payment

function coffer(player) {
  return Math.max(0, Number(player.getAttribute?.(COFFER_ATTRIBUTE)) || 0);
}

function banksOf(player) {
  const banks = [];
  try {
    const searchTab = api.core.Bank?.BANK_SEARCH_TAB_INDEX;
    (player.getBanks?.() ?? []).forEach((bank, tab) => { if (bank && tab !== searchTab) banks.push(bank); });
    if (banks.length === 0 && typeof player.getBank === "function") {
      const bank = player.getBank(0);
      if (bank) banks.push(bank);
    }
  } catch { /* no banks */ }
  return banks;
}

function bankCoins(player) {
  return banksOf(player).reduce((sum, bank) => sum + (bank.getAmount?.(COINS) ?? 0), 0);
}

/** Takes the fee from one source that covers it. Returns the source, or null when nothing was taken. */
function payFee(player, fee) {
  if (fee <= 0) return "free";
  const held = coffer(player);
  if (held >= fee) {
    player.setAttribute(COFFER_ATTRIBUTE, held - fee || null);
    return "coffer";
  }
  const inventory = player.getInventory();
  if ((inventory.getAmount?.(COINS) ?? 0) >= fee) {
    inventory.deleteNumber(COINS, fee);
    inventory.refreshItems?.();
    return "inventory";
  }
  if (bankCoins(player) >= fee) {
    let left = fee;
    for (const bank of banksOf(player)) {
      if (left <= 0) break;
      const take = Math.min(left, bank.getAmount?.(COINS) ?? 0);
      if (take <= 0) continue;
      bank.deleteNumber(COINS, take);
      bank.refreshItems?.();
      left -= take;
    }
    if (left <= 0) return "bank";
  }
  return null;
}

function refundFee(player, fee, source) {
  if (fee <= 0 || !source || source === "free") return;
  if (source === "coffer") {
    player.setAttribute(COFFER_ATTRIBUTE, coffer(player) + fee);
    return;
  }
  if (source === "bank") {
    const bank = banksOf(player)[0];
    if (bank) {
      bank.add(new api.core.Item(COINS, fee), true);
      return;
    }
  }
  player.getInventory().add(new api.core.Item(COINS, fee), true);
}

const SOURCE_TEXT = { coffer: "Death's Coffer", inventory: "your inventory", bank: "your bank" };

// ---------------------------------------------------------------- transfer

function addable(container, entry, amount) {
  try {
    return Math.max(0, container.getAddableAmount(toItem(entry, amount)) ?? 0);
  } catch {
    return 0;
  }
}

/**
 * Moves up to the whole stack into the inventory, then the bank. Returns how much moved
 * ({ inventory, bank }) and leaves the rest for the chest.
 */
function deliver(player, entry) {
  const moved = { inventory: 0, bank: 0 };
  let left = entry.amount;
  const inventory = player.getInventory();
  const canInv = Math.min(left, addable(inventory, entry, left));
  if (canInv > 0) {
    const before = inventory.getAmount?.(entry.id) ?? 0;
    inventory.add(toItem(entry, canInv), false);
    const gained = Math.max(0, (inventory.getAmount?.(entry.id) ?? 0) - before);
    // Trust the container: never count more than it accepted.
    const accepted = Math.min(canInv, gained || canInv);
    moved.inventory += accepted;
    left -= accepted;
  }
  inventory.refreshItems?.();
  for (const bank of banksOf(player)) {
    if (left <= 0) break;
    const canBank = Math.min(left, addable(bank, entry, left));
    if (canBank <= 0) continue;
    const before = bank.getAmount?.(entry.id) ?? 0;
    bank.add(toItem(entry, canBank), false);
    const gained = Math.max(0, (bank.getAmount?.(entry.id) ?? 0) - before);
    const accepted = Math.min(canBank, gained || canBank);
    moved.bank += accepted;
    left -= accepted;
  }
  return moved;
}

/**
 * Claims stacks by index. Paid items need the fee; low-value items never do.
 * Returns a summary; never removes an item that didn't move.
 */
function claimIndexes(player, indexes) {
  const state = storage(player);
  if (state.items.length === 0) {
    player.sendMessage(TAG + "Your " + CHEST_NAME + " is empty.");
    return { moved: 0 };
  }
  const wanted = [...new Set(indexes)].filter((i) => state.items[i]);
  if (wanted.length === 0) {
    player.sendMessage(TAG + "That item is no longer in your chest.");
    return { moved: 0 };
  }
  const owed = owedFee(state);
  const needsFee = owed > 0 && wanted.some((i) => isPaidItem(state.items[i]));
  let source = null;
  if (needsFee) {
    source = payFee(player, owed);
    if (!source) {
      const free = wanted.filter((i) => !isPaidItem(state.items[i]));
      player.sendMessage(TAG + "You need " + fmt(owed) + " coins to retrieve items worth 100,000 or more (Death's Coffer, inventory or bank).");
      if (free.length === 0) {
        player.sendMessage(TAG + "Nothing was taken and nothing was charged. Low-value items (under 100,000) can be claimed for free.");
        return { moved: 0 };
      }
      player.sendMessage(TAG + "Your low-value items are claimed for free instead.");
      return moveOut(player, state, free, 0, null);
    }
  }
  return moveOut(player, state, needsFee ? wanted : wanted.filter((i) => owed <= 0 || !isPaidItem(state.items[i])), needsFee ? owed : 0, source);
}

function moveOut(player, state, indexes, fee, source) {
  let movedTotal = 0;
  let banked = 0;
  let stuck = 0;
  let paidMoved = false;
  const remaining = state.items.map((e) => ({ ...e }));
  for (const index of indexes) {
    const entry = remaining[index];
    if (!entry) continue;
    const moved = deliver(player, entry);
    const got = moved.inventory + moved.bank;
    if (got <= 0) {
      stuck += entry.amount;
      continue;
    }
    movedTotal += got;
    banked += moved.bank;
    if (isPaidItem(entry)) paidMoved = true;
    entry.amount -= got;
  }
  state.items = remaining.filter((e) => e.amount > 0);

  if (fee > 0) {
    if (paidMoved) {
      state.paid = true;
      player.sendMessage(TAG + "Payment has been taken from " + (SOURCE_TEXT[source] ?? source) + ": " + fmt(fee) + " coins.");
    } else {
      // Nothing that costs a fee moved: give the fee back.
      refundFee(player, fee, source);
      player.sendMessage(TAG + "Nothing was retrieved, so your " + fmt(fee) + " coin fee was refunded.");
    }
  }
  save(player, state);
  if (movedTotal > 0) {
    player.sendMessage(TAG + "You retrieve " + fmt(movedTotal) + " item" + (movedTotal === 1 ? "" : "s") + " from your " + CHEST_NAME + "."
      + (banked > 0 ? " " + fmt(banked) + " went to your bank." : ""));
  }
  if (stuck > 0) {
    player.sendMessage(TAG + fmt(stuck) + " item" + (stuck === 1 ? "" : "s") + " could not fit in your inventory or bank and stay safely in the chest.");
  }
  if (state.items.length === 0 && movedTotal > 0) player.sendMessage(TAG + "Your " + CHEST_NAME + " is now empty.");
  return { moved: movedTotal, banked, stuck };
}

function claimAll(player) {
  const state = storage(player);
  return claimIndexes(player, state.items.map((_, i) => i));
}

// ---------------------------------------------------------------- menus and text

function checkLines(player) {
  const state = storage(player);
  if (state.items.length === 0) return [TAG + "Your " + CHEST_NAME + " is empty."];
  const lines = [TAG + "Your " + CHEST_NAME + " holds " + state.items.length + " stack" + (state.items.length === 1 ? "" : "s")
    + " from " + Math.max(1, state.deaths) + " death" + (state.deaths === 1 ? "" : "s") + ":"];
  state.items.forEach((e, i) => {
    lines.push("  " + (i + 1) + ". " + fmt(e.amount) + " x " + itemName(e.id) + (isPaidItem(e) ? "" : " (free)"));
  });
  const owed = owedFee(state);
  lines.push(TAG + (owed > 0
    ? "Fee to retrieve items worth 100,000 or more: " + fmt(owed) + " coins (paid once, from Death's Coffer, inventory or bank). Items marked free cost nothing."
    : state.paid ? "Fee: already paid; everything can be claimed for free." : "Fee: none; everything can be claimed for free."));
  return lines;
}

function check(player) {
  for (const line of checkLines(player)) player.sendMessage(line);
}

function removal(player) {
  player.getPacketSender?.()?.sendInterfaceRemoval?.();
}

function optionMenu(player, title, labels, onPick) {
  const { DialogueChainBuilder, OptionDialogue } = api.core;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      executeOption(option) {
        removal(player);
        onPick(Number(option) - 1);
      },
    }, ...labels).setTitle(title),
  ));
}

function openMainMenu(player) {
  const state = storage(player);
  if (state.items.length === 0) {
    check(player);
    return;
  }
  const owed = owedFee(state);
  optionMenu(player, CHEST_NAME + (owed > 0 ? " (fee " + fmt(owed) + " coins)" : " (no fee)"),
    ["Check contents and fee", "Claim all", "Claim an item", "Cancel"], (pick) => {
      if (pick === 0) check(player);
      else if (pick === 1) claimAll(player);
      else if (pick === 2) openItemMenu(player, 0);
    });
}

function openItemMenu(player, page) {
  const state = storage(player);
  if (state.items.length === 0) {
    check(player);
    return;
  }
  const pages = Math.max(1, Math.ceil(state.items.length / ITEMS_PER_PAGE));
  const current = ((page % pages) + pages) % pages;
  const start = current * ITEMS_PER_PAGE;
  const shown = state.items.slice(start, start + ITEMS_PER_PAGE);
  const labels = shown.map((e) => fmt(e.amount) + " x " + itemName(e.id) + (isPaidItem(e) ? "" : " (free)"));
  let nextIndex = -1;
  let backIndex = -1;
  if (pages > 1) {
    nextIndex = labels.length;
    labels.push("Next page");
  }
  backIndex = labels.length;
  labels.push("Back");
  optionMenu(player, "Claim an item (" + (current + 1) + "/" + pages + ")", labels, (pick) => {
    if (pick >= 0 && pick < shown.length) {
      claimIndexes(player, [start + pick]);
      if (storage(player).items.length > 0) openItemMenu(player, current);
    } else if (pick === nextIndex) openItemMenu(player, current + 1);
    else if (pick === backIndex) openMainMenu(player);
  });
}

// ---------------------------------------------------------------- chest, interactions, command

function isOurChest(event) {
  const obj = event?.object;
  const id = event?.objectId ?? (typeof obj?.getId === "function" ? obj.getId() : obj?.id);
  if (id !== CHEST_ID) return false;
  const loc = typeof obj?.getLocation === "function" ? obj.getLocation() : obj?.location;
  if (!loc) return true;
  const x = typeof loc.getX === "function" ? loc.getX() : loc.x;
  const y = typeof loc.getY === "function" ? loc.getY() : loc.y;
  const z = typeof loc.getZ === "function" ? loc.getZ() : loc.z;
  return x === CHEST.x && y === CHEST.y && z === CHEST.z;
}

function claimChest(event) {
  if (!isEnabled() || !isOurChest(event)) return false;
  openMainMenu(event.player);
  return true;
}

function checkChest(event) {
  if (!isEnabled() || !isOurChest(event)) return false;
  check(event.player);
  return true;
}

function command({ player, parts } = {}) {
  if (!player?.sendMessage) return true;
  if (!isEnabled()) {
    player.sendMessage("The " + CHEST_NAME + " is currently disabled on this server.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub === "" || sub === "check") {
    check(player);
    if (storage(player).items.length > 0) player.sendMessage(TAG + "Use ::deathchest claim to claim everything, or ::deathchest items to pick items. The chest is beside Edgeville Bank.");
    return true;
  }
  if (sub === "claim" || sub === "all") {
    claimAll(player);
    return true;
  }
  if (sub === "items" || sub === "menu") {
    openMainMenu(player);
    return true;
  }
  player.sendMessage("Usage: ::deathchest (check), ::deathchest claim (claim all), ::deathchest items (menu).");
  return true;
}

function chestsAt(core) {
  const { MapObjects, Location } = core;
  if (!MapObjects || !Location) return [];
  return [...(MapObjects.getObjectsAt(new Location(CHEST.x, CHEST.y, CHEST.z), null) || [])]
    .filter((o) => o && o.getId() === CHEST_ID && o.getLocation().getX() === CHEST.x && o.getLocation().getY() === CHEST.y);
}

function spawnChest(core) {
  if (!isEnabled() || !core) return false;
  const { GameObject, Location, ObjectManager, RegionManager } = core;
  if (!GameObject || !ObjectManager || !Location) return false;
  RegionManager?.loadMapFiles?.(CHEST.x, CHEST.y);
  if (chestsAt(core).length > 0) return true;
  ObjectManager.register(new GameObject(CHEST_ID, new Location(CHEST.x, CHEST.y, CHEST.z), CHEST.type, CHEST.face, null), true);
  return true;
}

function onStartup() {
  spawnChest(api.core);
}

function register(pluginApi) {
  api = pluginApi;
  api.persistAttribute(STORAGE_ATTRIBUTE);
  api.onPlayerDeathDrops(takeDeathDrops);
  api.onServerStartup(onStartup);
  api.onObjectInteraction(CHEST_NAME, { Claim: claimChest, Check: checkChest });
  api.registerCommand("deathchest", command, undefined, "Edgeville Safe Death Retrieval Chest: ::deathchest (check), ::deathchest claim, ::deathchest items");
}

module.exports = {
  name: "ValEdgevilleDeathChest",
  description: "Edgeville Safe Death Retrieval Chest at (3090, 3489, 0): PvM death items are kept there for a small fee (25,000 per death, max 100,000) instead of a gravestone.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Val's Edgeville Safe Death Retrieval Chest",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Spawns the Safe Death Retrieval Chest (65004) at (3090, 3489, 0) and sends PvM death items there instead of a gravestone.",
    },
  },
  register,
  _test: {
    SWITCH, CHEST_ID, CHEST_BASE_ID, CHEST_NAME, CHEST, STORAGE_ATTRIBUTE, FEE_PER_DEATH, FEE_CAP, FREE_UNDER,
    isEnabled, storage, owedFee, takeDeathDrops, claimAll, claimIndexes, check, checkLines, openMainMenu, openItemMenu,
    command, spawnChest, claimChest, checkChest, feeValue, isPaidItem, payFee,
  },
};
