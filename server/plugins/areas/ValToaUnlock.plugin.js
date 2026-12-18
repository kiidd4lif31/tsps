"use strict";

/**
 * Val: Tombs of Amascut without Beneath Cursed Sands.
 * - The pyramid entry at (3357, 2711, 0) in the Necropolis is loc 44596, shown by varbit 13837
 *   (bcs_toa_entrance): 0 = "Blocked Entry" (44008, Inspect; Beneath Cursed Sands plays its blocked-entry
 *   dialogue), 1 = "Entry" (44010, Enter; the Tombs of Amascut lobby takes the player down to the lobby).
 *   Beneath Cursed Sands sets 13837 to 1 only once the quest is complete (stage 108), at login and at the
 *   quest's end, and its before-click hook answers every click on 44596 while the quest is unfinished.
 * - While this switch is on, the entry shows as "Entry" for everyone: 13837 is set to 1 after login (on the next
 *   tick, after Beneath Cursed Sands' own login) and whenever the quest's stage changes.
 * - A click on the entry by a player who has not finished Beneath Cursed Sands is dispatched again with that
 *   quest's stage reading complete for that one click only, so the quest's blocked-entry dialogue is skipped and
 *   the ToA lobby's Enter runs. The saved stage is put back straight after, so quest progress is not changed.
 * - Nothing else on the way in is quest-locked: ::teleports / the Spiritual Fairy Tree land at (3357, 2713, 0),
 *   two tiles north of the entry; the lobby's Grouping Obelisk, party board, invocations, raid Entry (46089)
 *   and reward chest have no quest checks.
 *
 * Switch "Val:toaUnlocked" (unset in world.json): on for the live server, off under node --test so the
 * Beneath Cursed Sands tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SWITCH = "Val:toaUnlocked";

const TOA_ENTRANCE = 44596;
const TOA_ENTRANCE_OPEN_VARBIT = 13837;
const BCS_STAGE_ATTRIBUTE = "quest.beneath_cursed_sands.stage";
const BCS_COMPLETE = 108;
const BCS_KEY = "beneath_cursed_sands";

let core = null;
let bypassDepth = 0;

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    return null;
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

function bcsStage(player) {
  const stage = Number(player.getAttribute(BCS_STAGE_ATTRIBUTE));
  return Number.isFinite(stage) ? stage | 0 : 0;
}

/** Shows the pyramid entry as the open "Entry" (44010) for a player who has not finished Beneath Cursed Sands. */
function openEntrance(player) {
  if (!player || !isEnabled() || bcsStage(player) >= BCS_COMPLETE) return;
  player.getPacketSender().sendVarbit(TOA_ENTRANCE_OPEN_VARBIT, 1);
}

function openEntranceOnLogin({ player }) {
  if (!player || !isEnabled()) return;
  openEntrance(player);
  // Beneath Cursed Sands' login (plugins/quests, loaded after areas) sends 13837 from the quest stage; re-send after it.
  // setImmediate runs once every login hook has returned, before the next tick's packets go out.
  setImmediate(() => { if (player.isRegistered?.() !== false) openEntrance(player); });
}

function openEntranceOnStageChanged(event) {
  if (!event?.player || event.key !== BCS_KEY) return;
  openEntrance(event.player);
}

/**
 * Beneath Cursed Sands answers a click on 44596 while unfinished. Dispatch the click again while the quest reads
 * complete, then put the saved stage back. plugins/areas loads before plugins/quests, so this before-hook runs
 * ahead of the quest's.
 */
function liftEntranceQuestLock(event) {
  if (!event?.player || bypassDepth > 0 || !isEnabled()) return;
  if (event.objectId !== TOA_ENTRANCE) return;
  const player = event.player;
  const saved = player.getAttribute(BCS_STAGE_ATTRIBUTE);
  if (bcsStage(player) >= BCS_COMPLETE) return; // the quest is done: the normal handlers run
  const pm = pluginManager();
  if (!pm || typeof pm.emitObjectInteraction !== "function") return;
  player.setAttribute(BCS_STAGE_ATTRIBUTE, BCS_COMPLETE);
  bypassDepth++;
  try {
    pm.emitObjectInteraction(event);
  } finally {
    bypassDepth--;
    if (saved === undefined || saved === null) player.setAttribute(BCS_STAGE_ATTRIBUTE, 0);
    else player.setAttribute(BCS_STAGE_ATTRIBUTE, saved);
    openEntrance(player);
  }
  event.handled = true;
}

module.exports = {
  name: "ValToaUnlock",
  description: "Opens the Necropolis pyramid entry to the Tombs of Amascut lobby for players who have not finished Beneath Cursed Sands.",
  members: true,
  register(api) {
    core = api.core;
    api.onPlayerLogin(openEntranceOnLogin);
    api.onCustomEvent("quest:stage-changed", openEntranceOnStageChanged);
    api.onBeforeObjectInteraction(liftEntranceQuestLock);
  },
  _test: { SWITCH, isEnabled, openEntrance, TOA_ENTRANCE, TOA_ENTRANCE_OPEN_VARBIT, BCS_STAGE_ATTRIBUTE, BCS_COMPLETE },
};
