"use strict";

/**
 * Val: placed dwarf multicannons survive a server restart.
 *
 * Without this, a restart removes every placed cannon from the world and its owner finds it "lost" on
 * their next login, to be reclaimed from Nulodion. With this:
 * - Clean restart (onServerShutdown, which Server.ts runs right before World.savePlayers("shutdown")):
 *   every placed cannon whose owner is online goes back to its owner - the parts placed so far and any
 *   loaded steel / granite cannonballs - to their inventory, or to their bank if the inventory has no
 *   room. The cannon leaves the world, its saved state is cleared, and a persisted notice is set so the
 *   owner hears about it on their next login.
 * - Crash, power cut, or an owner who was offline at the restart: the owner's saved cannon state is
 *   still there but the cannon is gone from the world. On login, instead of Decay.reattach marking it
 *   lost to Nulodion, the same return happens (hooked through Common.restartRecovery).
 * - If neither the inventory nor the bank can hold everything, nothing is handed out and the cannon is
 *   lost to Nulodion as before, so nothing is ever duplicated or dropped.
 * Natural 25-minute decay (+10 minutes broken) while the server runs is untouched: that still goes to
 * Nulodion.
 *
 * Switch "Val:cannonRestartRecovery": unset in world.json; ON live outside node --test, OFF under
 * node --test; an explicit world.json / world.local.json value wins.
 */

const Cannon = require("../items/dwarfcannon/Common.DwarfCannon");

const SWITCH = "Val:cannonRestartRecovery";
const NOTICE_ATTRIBUTE = "val:cannon-restart-notice";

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

const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

/** The parts placed so far and the loaded balls of a cannon: [{ id, amount }]. */
function returnsOf(kind, stage, steel, granite) {
  const Items = Cannon.core.ItemIdentifiers;
  const parts = Cannon.KINDS[kind].parts.slice(0, stage).map((id) => ({ id, amount: 1 }));
  const balls = [];
  if (count(steel)) balls.push({ id: Items.STEEL_CANNONBALL, amount: steel });
  if (count(granite)) balls.push({ id: Items.GRANITE_CANNONBALL, amount: granite });
  return [...parts, ...balls];
}

/** True when every item fits in the inventory (checked on a copy, parts and balls together). */
function inventoryFits(player, returns) {
  const inventory = player.getInventory();
  const preview = new Cannon.core.Inventory(player).setItems(inventory.getCopiedItems());
  for (const { id, amount } of returns) {
    const item = new Cannon.core.Item(id, amount);
    if (preview.getAddableAmount(item) < amount) return false;
    preview.add(item, false);
  }
  return true;
}

/** The bank tabs that hold items (the search tab is a view and is skipped). */
function bankTabs(player) {
  const Bank = Cannon.core.Bank;
  const tabs = [];
  const total = Bank?.TOTAL_BANK_TABS ?? 11;
  const search = Bank?.BANK_SEARCH_TAB_INDEX ?? total - 1;
  for (let tab = 0; tab < total; tab++) {
    if (tab === search) continue;
    const container = player.getBank?.(tab);
    if (container) tabs.push(container);
  }
  return tabs;
}

/** The tab an item goes to: the one its bank tab setting names, else one already holding it, else one with room. */
function bankTabFor(player, tabs, id) {
  const Bank = Cannon.core.Bank;
  if (typeof Bank?.getTabForItem === "function") {
    try {
      const preferred = player.getBank(Bank.getTabForItem(player, id));
      if (preferred && (preferred.contains(id) || preferred.getFreeSlots() > 0)) return preferred;
    } catch {
      // fall through to the scan
    }
  }
  return tabs.find((tab) => tab.contains(id)) ?? tabs.find((tab) => tab.getFreeSlots() > 0) ?? null;
}

/** True when every item fits in the bank. */
function bankFits(player, returns) {
  const tabs = bankTabs(player);
  if (!tabs.length) return false;
  // Free slots across the bank, spent as new (unstackable or new stackable) items take them.
  let free = tabs.reduce((sum, tab) => sum + tab.getFreeSlots(), 0);
  const held = new Set();
  for (const { id } of returns) {
    if (held.has(id)) continue;
    if (tabs.some((tab) => tab.contains(id))) {
      const stackable = Cannon.core.ItemDefinition?.forId?.(id)?.isStackable?.() ?? true;
      if (stackable) continue;
    }
    if (!bankTabFor(player, tabs, id)) return false;
    held.add(id);
    free--;
    if (free < 0) return false;
  }
  return true;
}

function addToBank(player, returns) {
  const tabs = bankTabs(player);
  for (const { id, amount } of returns) {
    const tab = bankTabFor(player, tabs, id) ?? tabs[0];
    tab.add(new Cannon.core.Item(id, amount), false);
  }
}

/**
 * Hands a cannon's parts and loaded balls back. Returns "inventory", "bank", or null when neither
 * has room (the caller then leaves it lost to Nulodion).
 */
function handBack(player, kind, stage, steel, granite) {
  const returns = returnsOf(kind, stage, steel, granite);
  if (inventoryFits(player, returns)) {
    for (const { id, amount } of returns) player.getInventory().add(new Cannon.core.Item(id, amount), true);
    return "inventory";
  }
  if (bankFits(player, returns)) {
    addToBank(player, returns);
    return "bank";
  }
  return null;
}

function clearCannonAttributes(player) {
  player.setAttribute(Cannon.STATE_ATTRIBUTE, null);
  player.setAttribute(Cannon.LOST_ATTRIBUTE, null);
  player.setAttribute(Cannon.RECOVERED_AMMO_ATTRIBUTE, null);
}

function noticeText(where, steel, granite) {
  const balls = count(steel) + count(granite);
  const ammo = balls > 0 ? ` (and ${balls} cannonball${balls === 1 ? "" : "s"})` : "";
  return `Your dwarf multicannon${ammo} was safely returned to your ${where} during the server restart.`;
}

/** The owner's live player object, if they are online. */
function onlineOwner(cannon) {
  const players = Cannon.core.World.getPlayers();
  for (const player of players) {
    if (player && player.getUsername?.() === cannon.owner) return player;
  }
  return cannon.player && cannon.player.getUsername?.() === cannon.owner ? cannon.player : null;
}

/** Clean restart: returns every placed cannon of an online owner before the shutdown save. */
function onShutdown() {
  if (!isEnabled()) return 0;
  let returned = 0;
  for (const cannon of [...Cannon.cannons.values()]) {
    try {
      if (cannon.gone) continue;
      const owner = onlineOwner(cannon);
      if (!owner) continue; // offline owner: their saved state is recovered on their next login
      const { kind, stage, steel, granite } = cannon;
      if (!Cannon.KINDS[kind]) continue;
      const where = handBack(owner, kind, stage, steel, granite);
      if (!where) continue; // no room anywhere: the next login marks it lost to Nulodion, as before
      Cannon.forget(cannon);
      clearCannonAttributes(owner);
      Cannon.clearVars(owner);
      owner.setAttribute(NOTICE_ATTRIBUTE, { where, steel: count(steel), granite: count(granite) });
      returned++;
    } catch (error) {
      console.error(`[val-cannon-recovery] Could not return ${cannon?.owner ?? "unknown"}'s cannon at shutdown`, error);
    }
  }
  if (returned > 0) console.info(`[val-cannon-recovery] Returned ${returned} placed cannon(s) to their owners before shutdown.`);
  return returned;
}

/**
 * Called by Decay.reattach on login when the player has a saved placed cannon that is not in the
 * world. Returns true when handled (returned, or nothing to do); false lets the cannon be lost to
 * Nulodion as before.
 */
function recoverOnLogin(player, saved) {
  if (!isEnabled() || !player || !saved || !Cannon.KINDS[saved.kind]) return false;
  const stage = Number.isInteger(saved.stage) ? Math.max(0, Math.min(4, saved.stage)) : 4;
  const steel = count(saved.steel);
  const granite = count(saved.granite);
  try {
    const where = handBack(player, saved.kind, stage, steel, granite);
    if (!where) return false;
    clearCannonAttributes(player);
    Cannon.clearVars(player);
    player.sendMessage(noticeText(where, steel, granite));
    return true;
  } catch (error) {
    console.error(`[val-cannon-recovery] Could not return ${player.getUsername?.() ?? "unknown"}'s cannon on login`, error);
    return false;
  }
}

/** The clean-restart notice, once, on the next login. */
function showNotice({ player }) {
  if (!player) return;
  const notice = player.getAttribute(NOTICE_ATTRIBUTE);
  if (!notice) return;
  player.setAttribute(NOTICE_ATTRIBUTE, null);
  if (!isEnabled()) return;
  player.sendMessage(noticeText(notice.where === "bank" ? "bank" : "inventory", notice.steel, notice.granite));
}

module.exports = {
  name: "ValCannonRestartRecovery",
  description: "Returns placed dwarf multicannons (parts and loaded cannonballs) to their owners on a server restart, instead of losing them to Nulodion.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Return placed cannons on server restart",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "On a restart, placed cannons and their loaded cannonballs go back to their owner's inventory (or bank), instead of being lost to Nulodion.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    api.persistAttribute(NOTICE_ATTRIBUTE);
    Cannon.restartRecovery = recoverOnLogin;
    api.onServerShutdown(onShutdown);
    api.onPlayerLogin(showNotice);
  },
  _test: {
    SWITCH, NOTICE_ATTRIBUTE, isEnabled, returnsOf, inventoryFits, bankFits, handBack, onShutdown, recoverOnLogin, showNotice,
  },
};
