"use strict";

/**
 * Val: every account gets all quests and all 12 Achievement Diaries completed, automatically, on login.
 *
 * Switch "Val:autoCompleteQuestsAndDiaries": unset in world.json; ON live outside node --test, OFF under node --test.
 * When enabled, once the login bootstrap is done (player:bootstrap-complete, after every login hook):
 *  - Quests: every registered quest not complete yet is completed the way a league's quiet batch does it
 *    (quest.complete with experience: false, scroll: false, announce: false, prompts: false, autoCompleted: true):
 *    stage, varp/varbit, quest points and the quest's own unlocks are set, with no jingle, no completion scroll,
 *    no "Congratulations" line and no music unlock lines. The quests' item rewards are not handed out (the
 *    inventory and bank are put back as they were), so a login never floods the bags or the bank. Recipe for
 *    Disaster's eight rescues (recipe-for-disaster:complete-rescue) and the Barbarian Training miniquest
 *    (quest:complete-all-miniquests) are finished too. Learning the Ropes is only completed once Tutorial Island
 *    is over; while it is running (or a new account's Edgeville start is still pending) it is left alone.
 *  - Diaries: every task of all 12 diaries is marked done silently (Progress.completeTask silent), which only
 *    touches "achievement-diaries:tasks"; claimed tiers live in "achievement-diaries:rewards" and are never
 *    touched, so every tier reward stays claimable from the diary NPCs.
 *  - One summary chat line if anything was newly completed on that login; nothing on later logins, which are a
 *    fast no-op (a few stage/attribute reads).
 * When disabled, nothing happens on login.
 */

const SWITCH = "Val:autoCompleteQuestsAndDiaries";
const ROPES_KEY = "learning_the_ropes";
const TUTORIAL_PROGRESS_ATTRIBUTE = "tutorial-island:progress";
const EDGEVILLE_START_ATTRIBUTE = "tutorial-island:edgeville-start-pending";
const TUTORIAL_COMPLETED = 1000;
// Wiki page names, as recipe-for-disaster:complete-rescue matches them.
const RFD_RESCUES = ["Freeing the Mountain Dwarf", "Freeing the Goblin generals", "Freeing Pirate Pete", "Freeing the Lumbridge Guide",
  "Freeing Evil Dave", "Freeing Skrach Uglogwee", "Freeing Sir Amik Varze", "Freeing King Awowogei"];
const QUIET = Object.freeze({ experience: false, scroll: false, announce: false, prompts: false, autoCompleted: true });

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

function questRuntime() {
  return require("../quests/QuestRuntime");
}

function diaryModules() {
  return {
    Progress: require("../achievements/diaries/Progress.AchievementDiaries"),
    Data: require("../achievements/diaries/Data.AchievementDiaries"),
  };
}

// ---- Tutorial Island ----

/** Tutorial Island running, or a new account whose Edgeville start (skip) is still pending. */
function tutorialPending(player) {
  if (player.getAttribute?.(EDGEVILLE_START_ATTRIBUTE) === true) return true;
  const value = Number(player.getAttribute?.(TUTORIAL_PROGRESS_ATTRIBUTE));
  return Number.isFinite(value) && value >= 1 && value < TUTORIAL_COMPLETED;
}

// ---- Quiet output ----

/**
 * While the batch runs, chat lines and dialogues the completions would send to this player are held back
 * (the summary line is sent afterwards); everything else passes through. Returns the restore function.
 */
function quietOutput(player) {
  const saved = [];
  const hold = (owner, name) => {
    if (!owner || typeof owner[name] !== "function") return;
    const original = owner[name];
    const own = Object.prototype.hasOwnProperty.call(owner, name);
    saved.push([owner, name, original, own]);
    owner[name] = () => owner;
  };
  hold(player, "sendMessage");
  try { hold(player.getDialogueManager?.(), "startDialogues"); } catch { /* no dialogue manager */ }
  return () => {
    for (const [owner, name, original, own] of saved) {
      if (own) owner[name] = original;
      else delete owner[name];
    }
  };
}

/**
 * Runs `fn` with the inventory and banks put back afterwards, so quest reward items handed out by the
 * completions (inventory, or the bank when the inventory is full) are not kept. Experience, levels,
 * unlocks and quest state are untouched by the restore.
 */
function withoutRewardItems(player, fn) {
  const inventory = player.getInventory?.();
  const banks = (player.getBanks?.() ?? []).filter(Boolean);
  const copy = (container) => (typeof container?.getCopiedItems === "function" && typeof container?.setItems === "function"
    ? container.getCopiedItems() : null);
  const inventoryBefore = copy(inventory);
  const banksBefore = banks.map(copy);
  const skills = player.getSkillManager?.();
  const ground = core?.World?.getItems?.();
  const groundBefore = ground ? new Set(ground) : null;
  const followerBefore = player.getAttribute?.("pets:current") ?? null;
  const levelsBefore = skills && typeof skills.getMaxLevels === "function" && core?.Skill?.values
    ? core.Skill.values().map((skill) => [skill, skills.getMaxLevels(skill)]) : null;
  try {
    return fn();
  } finally {
    if (inventoryBefore) inventory.setItems(inventoryBefore);
    banks.forEach((bank, index) => { if (banksBefore[index]) bank.setItems(banksBefore[index]); });
    inventory?.refreshItems?.();
    // A reward dropped at the player's feet (full inventory) is a reward item too.
    if (groundBefore) {
      for (const item of [...ground]) {
        if (groundBefore.has(item)) continue;
        const owner = item.getOwner?.() ?? item.owner;
        const ownerName = typeof owner === "string" ? owner : owner?.getUsername?.();
        if (!ownerName || !player.getUsername || ownerName.toLowerCase() !== String(player.getUsername()).toLowerCase()) continue;
        try { core.ItemOnGroundManager?.deregister?.(item); } catch { /* leave it */ }
      }
    }
    // Gertrude's Cat hands the kitten over as the follower.
    const follower = player.getAttribute?.("pets:current") ?? null;
    if (follower && follower !== followerBefore) api.emitCustomEvent("pets:release", { player, npc: follower, released: false });
    // Val's world gives no quest XP, but keep levels exactly as they were whatever a reward does.
    if (levelsBefore && typeof skills.setMaxLevels === "function") {
      for (const [skill, level] of levelsBefore) {
        if (skills.getMaxLevels(skill) !== level) skills.setMaxLevels(skill, level, false);
      }
    }
  }
}

// ---- Quests ----

function incompleteQuests(player) {
  return questRuntime().getRegisteredQuests().filter((quest) => {
    if (quest.key === ROPES_KEY && tutorialPending(player)) return false;
    try {
      return !quest.isComplete(player);
    } catch {
      return false;
    }
  });
}

function completeQuests(player) {
  const QuestRuntime = questRuntime();
  let completed = 0;
  const errors = [];
  for (const quest of QuestRuntime.getRegisteredQuests()) {
    if (quest.key === ROPES_KEY && tutorialPending(player)) continue;
    try {
      if (quest.isComplete(player)) continue;
      if (quest.complete(player, { ...QUIET })) completed++;
      if (quest.key === ROPES_KEY) {
        // Learning the Ropes' stage is the tutorial varp: left at its endstate 671 the gameframe keeps
        // the island's locked tabs (logout among them); 1000 is the finished island.
        const progress = Number(player.getAttribute(TUTORIAL_PROGRESS_ATTRIBUTE));
        const finished = Number.isFinite(progress) && progress > TUTORIAL_COMPLETED ? progress : TUTORIAL_COMPLETED;
        if (quest.getStage(player) < finished) quest.setStage(player, finished);
      }
    } catch (error) {
      errors.push(quest.name);
      console.error(`[ValAutoCompleteQuestsAndDiaries] completing ${quest.name} (${quest.key}) failed:`, error);
    }
  }
  // Recipe for Disaster's rescues: each missing rescue's flag and quest point, no XP or items.
  for (const name of RFD_RESCUES) {
    const event = { player, name, known: false, completed: false };
    try {
      api.emitCustomEvent("recipe-for-disaster:complete-rescue", event);
      if (event.completed) completed++;
    } catch (error) {
      errors.push(`Recipe for Disaster: ${name}`);
    }
  }
  // Miniquests outside the quest registry (Barbarian Training).
  const miniquests = { player, completed: [] };
  try {
    api.emitCustomEvent("quest:complete-all-miniquests", miniquests);
  } catch (error) {
    errors.push("miniquests");
  }
  completed += miniquests.completed.length;
  if (completed > 0) api.emitCustomEvent("music:sync", { player });
  return { completed, errors };
}

// ---- Diaries ----

function diaryTasksMissing(player) {
  const { Progress, Data } = diaryModules();
  let missing = 0;
  for (const diary of Data.DIARIES) {
    const done = Progress.doneTasks(player, diary);
    for (const tier of Object.values(diary.tiers)) {
      for (const task of tier.tasks) if (!done.has(task.key)) missing++;
    }
  }
  return missing;
}

function completeDiaries(player) {
  const { Progress, Data } = diaryModules();
  let completed = 0;
  for (const diary of Data.DIARIES) {
    const done = Progress.doneTasks(player, diary);
    let changed = false;
    for (const tier of Object.values(diary.tiers)) {
      for (const task of tier.tasks) {
        if (done.has(task.key)) continue;
        if (Progress.completeTask(player, diary, task.key, { silent: true })) {
          completed++;
          changed = true;
        }
      }
    }
    // Silent completions update the counts but not the tier-complete varbits; send the diary whole.
    if (changed) Progress.sendDiary(player, diary);
  }
  return completed;
}

// ---- Login ----

function summary(quests, diaries) {
  const parts = [];
  if (quests > 0) parts.push(`${quests} quest${quests === 1 ? "" : "s"}`);
  if (diaries > 0) parts.push(`${diaries} Achievement Diary task${diaries === 1 ? "" : "s"}`);
  return `<col=0000ff>Auto-completed ${parts.join(" and ")} for you. Diary rewards can be claimed from each diary's NPC.</col>`;
}

/** Completes what is missing; returns { quests, diaries } newly completed (null when disabled). */
function apply(player) {
  if (!player || !isEnabled()) return null;
  // A new account's Edgeville start (the mode choice / skip) is still to come, and dialogs or reward
  // clean-up there could collide; wait for tutorial:completed, which runs this once the start is over.
  if (player.getAttribute?.(EDGEVILLE_START_ATTRIBUTE) === true) return null;
  const questsMissing = incompleteQuests(player).length;
  const diariesMissing = diaryTasksMissing(player);
  // Fast no-op once everything is done (RFD rescues and Barbarian Training are checked below only when needed).
  let quests = 0;
  let diaries = 0;
  const restoreOutput = quietOutput(player);
  try {
    const result = withoutRewardItems(player, () => completeQuests(player));
    quests = result.completed;
    if (diariesMissing > 0) diaries = completeDiaries(player);
  } finally {
    restoreOutput();
  }
  if (quests > 0 || diaries > 0) {
    player.sendMessage(summary(quests, diaries));
    api.emitCustomEvent("persistence:save", { player, reason: "val-auto-complete-quests-diaries" });
  }
  return { quests, diaries, questsMissing, diariesMissing };
}

function onBootstrap({ player } = {}) {
  if (!player || !isEnabled()) return;
  try {
    apply(player);
  } catch (error) {
    console.error("[ValAutoCompleteQuestsAndDiaries] login completion failed:", error);
  }
}

function onTutorialCompleted({ player } = {}) {
  onBootstrap({ player });
}

module.exports = {
  name: "ValAutoCompleteQuestsAndDiaries",
  description: "Completes all quests and all 12 Achievement Diary task lists on login (quietly, diary rewards left claimable, one summary line).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Auto-complete quests and diaries on login",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "On login, completes every quest and every Achievement Diary task the account is missing, without scrolls or reward items; diary tier rewards stay claimable.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.onCustomEvent("player:bootstrap-complete", onBootstrap);
    api.onCustomEvent("tutorial:completed", onTutorialCompleted);
  },
  _test: { SWITCH, isEnabled, apply, onBootstrap, onTutorialCompleted, tutorialPending, incompleteQuests, diaryTasksMissing, summary },
};
