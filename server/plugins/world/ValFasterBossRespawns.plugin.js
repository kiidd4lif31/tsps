"use strict";

/**
 * Val: faster boss respawns.
 *
 * Switch "Val:fasterBossRespawns": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in config wins.
 *
 * While enabled, a covered boss that waits longer than FAST_TICKS (8 ticks, ~4.8 s) to come back after a kill
 * comes back after 8 ticks instead. Only the wait between the dead boss being removed and the next one
 * appearing changes: the death animation, the death ticks, loot, kill counts and room resets all run first,
 * exactly as before. A respawn is never shortened below 8 ticks and never set to 0.
 *
 * - Engine respawns (NPCDeathTask.remove -> NPCRespawnTask): the covered boss ids in ENGINE_BOSSES. The
 *   respawn length is replaced only for that one respawn; no NPC definition is changed, so every other NPC
 *   (GWD bodyguards, Kraken tentacles, Cave krakens, Demonic gorillas, Lizardman shamans, regular monsters,
 *   quest NPCs) keeps its own timer.
 * - Plugin-managed respawns: boss plugins that skip the engine respawn and schedule the next boss with their
 *   own delayed task. The task is recognised from its call stack by file and function (RESPAWN_SITES), not by
 *   line number, so unrelated edits to those files do not silently break it.
 *
 * An earlier Val feature, ValBossRaidQuickReenter ("Val:bossRaidQuickReenter", ::fastrespawn), already brings
 * boss respawns down to 5 ticks (~3 s) live. While that feature is enabled this plugin leaves boss respawns
 * to it, so nothing is ever made slower and ::fastrespawn off still restores the normal timers. This plugin
 * applies when Val:bossRaidQuickReenter is explicitly off.
 */

const SWITCH = "Val:fasterBossRespawns";
const FAST_TICKS = 8;

/**
 * Engine-respawned bosses: id -> name. Static world spawns whose respawn is the definition's timer.
 *   GWD generals 150, Dagannoth Kings 150, Corporeal Beast 50, Kalphite Queen 50 (crawling form; the
 *   airborne form dies and respawns as the crawling one), King Black Dragon / Chaos Elemental /
 *   Chaos Fanatic / Deranged archaeologist / Cerberus 25, Giant Mole 16, Sarachnis (public lair) 16,
 *   Crazy archaeologist / Thermonuclear smoke devil / Vet'ion 15, Scorpia / Calvar'ion 14,
 *   Callisto / Artio 11, Venenatis / Spindel 10.
 */
const ENGINE_BOSSES = new Map([
  [3162, "Kree'arra"], [2205, "Commander Zilyana"], [2215, "General Graardor"], [3129, "K'ril Tsutsaroth"],
  [2265, "Dagannoth Supreme"], [2266, "Dagannoth Prime"], [2267, "Dagannoth Rex"],
  [319, "Corporeal Beast"],
  [963, "Kalphite Queen"], [965, "Kalphite Queen"],
  [239, "King Black Dragon"],
  [2054, "Chaos Elemental"], [6619, "Chaos Fanatic"], [6618, "Crazy archaeologist"], [7806, "Deranged archaeologist"],
  [5862, "Cerberus"], [5863, "Cerberus"], [5866, "Cerberus"],
  [5779, "Giant Mole"],
  [8713, "Sarachnis"],
  [499, "Thermonuclear smoke devil"],
  [6609, "Callisto"], [6610, "Venenatis"], [6611, "Vet'ion"], [6615, "Scorpia"],
  [11992, "Artio"], [11993, "Calvar'ion"], [11998, "Spindel"],
]);

/**
 * Plugin-managed boss respawns: [file under plugins/, function names on the stack, boss].
 * A delayed task submitted while one of these functions runs, waiting longer than FAST_TICKS, is shortened.
 */
const RESPAWN_SITES = [
  ["bosses/godwars/Chambers.GodWars.js", ["respawnInChamber"], "GWD private chambers (general and bodyguards, 150)"],
  ["bosses/kraken/Respawn.Kraken.js", ["bossDied", "schedulePrivate"], "Kraken and its whirlpools (10-14)"],
  ["bosses/scurrius/Lair.Scurrius.js", ["onBossDeath"], "Scurrius, public and instance (29)"],
  ["bosses/sarachnis/Lair.Sarachnis.js", ["onBossDeath"], "Sarachnis instance (16)"],
  ["bosses/GiantMole.plugin.js", ["respawnInstanceMole"], "Giant Mole instance (16)"],
  ["bosses/nex/Chamber.Nex.js", ["scheduleSpawn"], "Nex, public chamber (37)"],
  ["bosses/nex/Instance.Nex.js", ["scheduleSpawn"], "Nex, private instance (37)"],
  ["bosses/alchemicalhydra/Lair.AlchemicalHydra.js", ["respawnLater"], "Alchemical Hydra (43)"],
  ["bosses/phantommuspah/Lair.PhantomMuspah.js", ["spawnMuspah"], "Phantom Muspah"],
  ["bosses/shellbane/Cave.ShellbaneGryphon.js", ["bossDied"], "Shellbane Gryphon"],
  ["bosses/leviathan/Site.Leviathan.js", ["scheduleRespawn"], "The Leviathan"],
  ["bosses/whisperer/Fight.Whisperer.js", ["leaveArenaOpen"], "The Whisperer"],
  ["bosses/vardorvis/Fight.Vardorvis.js", ["won"], "Vardorvis"],
  ["bosses/madangel/Kills.MadAngel.js", ["onAngelDeath"], "Mad Angel"],
  ["bosses/amoxliatl/Kills.Amoxliatl.js", ["bossDeath"], "Amoxliatl"],
  // Session.schedule also times the entry fade and chest animations, so the caller must be the chest kill.
  ["bosses/giantlairs/Lair.GiantLairs.js", ["schedule"], "Obor and Bryophyta lairs (15)", "openChest"],
];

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

/**
 * True while ValBossRaidQuickReenter is enabled. While it is, it owns boss respawn speed: 5 ticks with
 * ::fastrespawn on, or the normal timers when the server turned it off with ::fastrespawn off.
 */
function quickReenterActive() {
  try {
    const quick = require("./ValBossRaidQuickReenter.plugin.js");
    return typeof quick?._test?.isEnabled === "function" && quick._test.isEnabled() === true;
  } catch {
    return false;
  }
}

function active() {
  return isEnabled() && !quickReenterActive();
}

let api = null;
function core() {
  if (api?.core) return api.core;
  try {
    return require("../../dist/plugins/PluginManager").PluginManager.getCoreApi();
  } catch {
    return null;
  }
}

function isCoveredEngineBoss(npc) {
  if (!npc) return false;
  const ids = [npc.getId?.(), npc.getDefinition?.()?.getId?.()];
  return ids.some((id) => Number.isInteger(id) && ENGINE_BOSSES.has(id));
}

/** Whether a stack frame "at fn (file:line:col)" is one of the plugin-managed respawn sites. */
function stackIsRespawnSite(stack) {
  if (typeof stack !== "string") return false;
  for (const line of stack.split("\n")) {
    const m = line.match(/at\s+(?:async\s+)?(.+?)\s+\((.*):(\d+):(\d+)\)\s*$/) || line.match(/at\s+()(.*):(\d+):(\d+)\s*$/);
    if (!m) continue;
    const fn = m[1].replace(/^new\s+/, "");
    const file = m[2].replace(/\\/g, "/");
    for (const [site, fns, , caller] of RESPAWN_SITES) {
      if (!file.endsWith("/" + site) && file !== site) continue;
      const last = fn.split(".").pop();
      if (!(fns.includes(fn) || fns.includes(last))) continue;
      
      if (caller && !stack.split("\n").some((l) => new RegExp("at (?:async )?(?:[\\w$]+\\.)*" + caller + "\\s").test(l))) continue;
      return true;
    }
  }
  return false;
}

function shortenTask(task) {
  const delay = task.getDelay?.() ?? task.delay;
  if (!(delay > FAST_TICKS)) return false;
  task.delay = FAST_TICKS;
  task.countdown = FAST_TICKS;
  return true;
}

const installed = { submit: null, remove: null };

function installHooks() {
  const c = core();
  if (!c) return false;
  const { TaskManager, NPCDeathTask, NPCRespawnTask } = c;
  if (TaskManager && !TaskManager.__valFasterBossRespawnsWrapped) {
    const previousSubmit = TaskManager.submit;
    TaskManager.submit = function (task) {
      try {
        if (task && !(NPCRespawnTask && task instanceof NPCRespawnTask)) {
          const delay = task.getDelay?.() ?? task.delay;
          if (delay > FAST_TICKS && active() && stackIsRespawnSite(new Error().stack)) shortenTask(task);
        }
      } catch {
        // Never break task submission.
      }
      return previousSubmit.call(this, task);
    };
    TaskManager.__valFasterBossRespawnsWrapped = true;
    installed.submit = previousSubmit;
  }
  if (NPCDeathTask && !NPCDeathTask.prototype.__valFasterBossRespawnsWrapped) {
    const previousRemove = NPCDeathTask.prototype.remove;
    NPCDeathTask.prototype.remove = function (respawnTicks) {
      try {
        const npc = this.npc;
        if (npc && npc.__skipDefaultRespawn !== true && isCoveredEngineBoss(npc) && active()) {
          const respawn = respawnTicks ?? npc.getDefinition?.()?.getRespawn?.();
          if (respawn > FAST_TICKS) return previousRemove.call(this, FAST_TICKS);
        }
      } catch {
        // Fall through to the unchanged removal.
      }
      return previousRemove.call(this, respawnTicks);
    };
    NPCDeathTask.prototype.__valFasterBossRespawnsWrapped = true;
    installed.remove = previousRemove;
  }
  return true;
}

module.exports = {
  name: "ValFasterBossRespawns",
  description: "Covered bosses come back 8 ticks (~4.8 s) after a kill instead of waiting out long respawn timers.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Faster boss respawns",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Covered bosses with a respawn longer than 8 ticks come back 8 ticks (~4.8 s) after dying. Death animations, loot and other NPCs are unchanged.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    installHooks();
    pluginApi.onServerStartup(() => installHooks());
  },
  SWITCH,
  FAST_TICKS,
  isEnabled,
  _test: {
    ENGINE_BOSSES, RESPAWN_SITES, active, quickReenterActive, isCoveredEngineBoss, stackIsRespawnSite,
    installHooks, shortenTask, setApi: (value) => { api = value; },
  },
};
