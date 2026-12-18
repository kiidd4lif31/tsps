"use strict";

/**
 * Val: Auto-note gathering scroll (Skilling Reward Shop, shop 49, 150 Skilling points).
 *
 * Switch "Val:skillingRewardShop": unset in world.json; ON live outside node --test, OFF under node --test.
 *
 * - "Auto-note gathering scroll" (custom item 50012, Teleport anchoring scroll look, Read) is sold in shop 49.
 *   Reading it consumes one scroll, permanently unlocks auto-note gathering (persisted) and turns it ON.
 *   Reading it again after unlocking does not consume it.
 * - ::autonote [on|off|status] toggles / shows it.
 * - While unlocked and ON, gathered resources that are unnoted, non-stackable and have a valid noted form go
 *   into the inventory noted:
 *     Woodcutting logs, Mining ores/gems/essence..., Fishing raw fish: the inventory add and its capacity check
 *       are converted when the call comes from those gathering plugins, and the Skilling outfit double-resource
 *       extra (added by ValSkillingRewardShop) likewise. A full inventory keeps gathering while the noted stack of
 *       that resource is already held ("storage:room").
 *     Farming harvests: Patches.Farming give() asks "val:autonote" and delivers the noted form.
 *     Hunter catches: Context.Hunter catchExchange (traps, falconry, tracking) asks "val:autonote" for its space
 *       check and delivery; items already stackable or without a noted form (chinchompas, feathers...) stay as is.
 * - The Resource Buyer credits "storage:gather" with the base unnoted id (the skills emit it before delivery), and
 *   already buys noted resources, matching them to the base id in val:earnedResources.
 */

const SWITCH = "Val:skillingRewardShop";

const SCROLL_ID = 50012;
const SCROLL_NAME = "Auto-note gathering scroll";
const SCROLL_PRICE = 150;
const UNLOCKED_ATTRIBUTE = "val:autoNoteUnlocked";
const ENABLED_ATTRIBUTE = "val:autoNoteEnabled";
const NOTE_EVENT = "val:autonote";

/** Callers whose inventory additions are gathered Woodcutting / Mining / Fishing resources (or outfit extras). */
const GATHER_CALLER = /[\\/](?:Woodcutting\.plugin|Mining\.plugin|Fishing\.plugin|ValSkillingRewardShop\.plugin|ShootingStars)\.js/;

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

function unlocked(player) {
  return player?.getAttribute?.(UNLOCKED_ATTRIBUTE) === true;
}

function active(player) {
  return !!player && isEnabled() && unlocked(player) && player.getAttribute?.(ENABLED_ATTRIBUTE) !== false;
}

/** The noted id of an unnoted, non-stackable item with a valid noted form, else -1. */
function notedForm(itemId) {
  const id = Number(itemId);
  if (!Number.isInteger(id) || id <= 0 || !core?.ItemDefinition) return -1;
  const def = core.ItemDefinition.forId(id);
  if (!def || def.isNoted?.() || def.isStackable?.()) return -1;
  const noteId = def.getNoteId?.();
  if (!Number.isInteger(noteId) || noteId <= 0) return -1;
  const note = core.ItemDefinition.forId(noteId);
  return note && note.isNoted?.() && note.unNote?.() === id ? noteId : -1;
}

/** The id itemId is delivered as for this player: its noted form when auto-note applies, else itself. */
function deliveryId(player, itemId) {
  if (!active(player)) return Number(itemId);
  const noted = notedForm(itemId);
  return noted > 0 ? noted : Number(itemId);
}

/** "val:autonote" { player, itemId, notedId }: Farming and Hunter ask for the delivery id. */
function onNoteRequest(request) {
  if (!request || !Number.isInteger(Number(request.itemId))) return;
  request.notedId = deliveryId(request.player, request.itemId);
}

/** "storage:room" { player, itemId, skill, room }: a held noted stack of the resource is room in a full inventory. */
function onStorageRoom(request) {
  if (!request?.player || request.room === true || !active(request.player)) return;
  const noted = notedForm(request.itemId);
  if (noted > 0 && request.player.getInventory?.()?.contains?.(noted)) request.room = true;
}

// ---------------------------------------------------------------- inventory hooks

let installed = false;
function fromGathering() {
  const stack = new Error().stack ?? "";
  // Skip this plugin's own frames.
  return stack.split("\n").slice(2).some((line) => GATHER_CALLER.test(line));
}

function ownInventory(container) {
  const player = container?.getPlayer?.();
  return player && player.getInventory?.() === container ? player : null;
}

function installInventoryHooks() {
  if (installed) return;
  let ItemContainer;
  try {
    ({ ItemContainer } = require("../../dist/game/model/container/ItemContainer"));
  } catch {
    ({ ItemContainer } = require("../../src/main/typescript/elvarg/game/model/container/ItemContainer"));
  }
  const proto = ItemContainer.prototype;
  const originalAdd = proto.add;
  const originalAddable = proto.getAddableAmount;
  proto.add = function add(item, refresh) {
    try {
      const player = item && ownInventory(this);
      if (player && active(player) && fromGathering()) {
        const noted = notedForm(item.getId());
        if (noted > 0) return originalAdd.call(this, item.clone().setId(noted), refresh);
      }
    } catch { /* never break an inventory add */ }
    return originalAdd.call(this, item, refresh);
  };
  proto.getAddableAmount = function getAddableAmount(item) {
    try {
      const player = item && ownInventory(this);
      if (player && active(player) && fromGathering()) {
        const noted = notedForm(item.getId());
        if (noted > 0) return originalAddable.call(this, item.clone().setId(noted));
      }
    } catch { /* fall through */ }
    return originalAddable.call(this, item);
  };
  installed = true;
}

// ---------------------------------------------------------------- scroll and command

function readScroll({ player }) {
  if (!player || !isEnabled()) return false;
  const inventory = player.getInventory();
  if (unlocked(player)) {
    player.sendMessage("<col=006600>[Auto-note gathering]</col> You have already unlocked auto-note gathering. Use ::autonote on|off to toggle it (currently "
      + (player.getAttribute(ENABLED_ATTRIBUTE) !== false ? "on" : "off") + "). The scroll was not consumed.");
    return true;
  }
  if ((inventory.getAmount?.(SCROLL_ID) ?? 0) < 1) return true;
  inventory.delete(SCROLL_ID, 1);
  player.setAttribute(UNLOCKED_ATTRIBUTE, true);
  player.setAttribute(ENABLED_ATTRIBUTE, true);
  player.sendMessage("<col=006600>[Auto-note gathering]</col> You read the scroll and unlock auto-note gathering. It is now ON.");
  player.sendMessage("<col=006600>[Auto-note gathering]</col> Resources you gather (logs, ores, gems, raw fish, farming harvests, hunter catches) now go into your inventory noted.");
  player.sendMessage("<col=006600>[Auto-note gathering]</col> Toggle it anytime with ::autonote on, ::autonote off or ::autonote status.");
  return true;
}

function autonoteCommand({ player, parts }) {
  if (!player || !isEnabled()) return false;
  if (!unlocked(player)) {
    player.sendMessage("<col=006600>[Auto-note gathering]</col> You haven't unlocked auto-note gathering. Buy the " + SCROLL_NAME
      + " from the Skilling Reward Shop in Edgeville for " + SCROLL_PRICE + " Skilling points and read it.");
    return true;
  }
  const arg = String(parts?.[1] ?? "status").toLowerCase();
  if (arg === "on") {
    player.setAttribute(ENABLED_ATTRIBUTE, true);
    player.sendMessage("<col=006600>[Auto-note gathering]</col> Auto-note gathering is now ON. Gathered resources go into your inventory noted.");
  } else if (arg === "off") {
    player.setAttribute(ENABLED_ATTRIBUTE, false);
    player.sendMessage("<col=006600>[Auto-note gathering]</col> Auto-note gathering is now OFF. Gathered resources go into your inventory unnoted.");
  } else {
    player.sendMessage("<col=006600>[Auto-note gathering]</col> Auto-note gathering is " + (player.getAttribute(ENABLED_ATTRIBUTE) !== false ? "ON" : "OFF") + ". Use ::autonote on or ::autonote off.");
  }
  return true;
}

module.exports = {
  name: "ValAutoNoteGathering",
  description: "Auto-note gathering scroll (custom item 50012, 150 Skilling points in shop 49): read it to unlock gathered resources arriving noted; ::autonote on|off|status (Val).",
  members: true,
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    installInventoryHooks();
    api.onItemAction(SCROLL_NAME, { Read: readScroll });
    api.registerCommand("autonote", autonoteCommand, undefined, "Toggle auto-note gathering (::autonote on|off|status)");
    api.onCustomEvent(NOTE_EVENT, onNoteRequest);
    api.onCustomEvent("storage:room", onStorageRoom);
    api.persistAttribute?.(UNLOCKED_ATTRIBUTE, false);
    api.persistAttribute?.(ENABLED_ATTRIBUTE, true);
  },
  _test: {
    SWITCH, SCROLL_ID, SCROLL_NAME, SCROLL_PRICE, UNLOCKED_ATTRIBUTE, ENABLED_ATTRIBUTE, NOTE_EVENT, GATHER_CALLER,
    isEnabled, unlocked, active, notedForm, deliveryId, onNoteRequest, onStorageRoom, readScroll, autonoteCommand,
    installInventoryHooks, fromGathering,
  },
};
