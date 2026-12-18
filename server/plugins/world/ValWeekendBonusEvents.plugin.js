"use strict";

/**
 * Val: Weekend Bonus Events.
 *
 * Every weekend, from Friday 00:00 through Sunday 23:59 America/New_York (until Monday 00:00), the
 * whole server gets:
 * - +10% Boss Drop Rate: boss kills (NpcDrops "npc-drops:chance") make rows rarer than 1 in 10 that
 *   many times as likely, and the bosses and raids that roll their own uniques through "drops:chance"
 *   (Barrows, Moons of Peril, Doom of Mokhaiotl, Zalcano, the Gauntlet, Fortis Colosseum, Chambers of
 *   Xeric, Theatre of Blood, Tombs of Amascut) make their uniques that many times as likely. Both
 *   stack on top of the world's boss rare multiplier and any mode boost.
 * - 2x Slayer Points on task completion ("slayer:task-reward", streak milestones included).
 *
 * Players logging in during a weekend event see a banner, and ::weekend (alias ::events) shows
 * whether the event is active, the live perks, and when it ends or the next one starts.
 *
 * The schedule is worked out in America/New_York wall-clock time, so it starts and ends at midnight
 * ET across the daylight-saving changes and does not depend on the machine's zone.
 *
 * Switch "Val:weekendBonusEvents": unset in world.json; ON live outside node --test, OFF under
 * node --test; an explicit world.json / world.local.json value wins.
 */

const fs = require("fs");
const path = require("path");

const SWITCH = "Val:weekendBonusEvents";
const TIME_ZONE = "America/New_York";
const BOSS_DROP_MULTIPLIER = 1.1;
const SLAYER_POINTS_MULTIPLIER = 2;
/** Rows rarer than 1 in 10 take the boss drop boost (as the Realism rare drop bonus). */
const RARE_CHANCE = 1 / 10;
/** NPC param the cache sets on bosses (NpcDrops NPC_BOSS_PARAM). */
const NPC_BOSS_PARAM = 1361;
const DAY_MS = 24 * 60 * 60 * 1000;
const PERKS = [
  "+10% Boss Drop Rate",
  "2x Slayer Points on task completion",
];

/** "drops:chance" sources that are bosses or raids rolling their own uniques. */
const BOSS_DROP_SOURCES = new Set([
  "barrows", "moons of peril", "doom of mokhaiotl", "zalcano", "the gauntlet", "the corrupted gauntlet",
  "fortis colosseum", "chambers of xeric", "theatre of blood", "tombs of amascut",
]);

const etFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

let api = null;
let clock = null;
let overrideBossIds = null;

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

function now() {
  return clock ?? Date.now();
}

/** An instant as New York wall-clock time, counted as if that wall clock were UTC. */
function wallClock(ms) {
  const parts = {};
  for (const part of etFormat.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
}

/**
 * The weekend at an instant: { active, start, end, nextStart }, times as New York wall-clock values.
 * A weekend runs from its Friday 00:00 to the next Monday 00:00.
 */
function schedule(ms = now()) {
  const wall = wallClock(ms);
  const day = new Date(wall);
  const midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  const weekday = day.getUTCDay(); // 0 Sunday .. 5 Friday, 6 Saturday
  if (weekday === 5 || weekday === 6 || weekday === 0) {
    const sinceFriday = weekday === 0 ? 2 : weekday - 5;
    const start = midnight - sinceFriday * DAY_MS;
    return { active: true, start, end: start + 3 * DAY_MS, nextStart: start + 7 * DAY_MS };
  }
  const untilFriday = 5 - weekday;
  return { active: false, start: null, end: null, nextStart: midnight + untilFriday * DAY_MS };
}

/** Whether the weekend perks are live now: the switch is on and it is the weekend. */
function isActive(ms = now()) {
  return isEnabled() && schedule(ms).active;
}

/** A wall-clock value as "Monday Dec 21 12 AM ET". */
function describe(wall) {
  const d = new Date(wall);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const time = (h % 12 === 0 ? 12 : h % 12) + (m ? ":" + String(m).padStart(2, "0") : "") + (h < 12 ? " AM" : " PM");
  return WEEKDAYS[d.getUTCDay()] + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + " " + time + " ET";
}

function perkList() {
  return PERKS.join(", ");
}

function loginNotice({ player } = {}) {
  if (!player?.sendMessage || !isActive()) return;
  const state = schedule();
  player.sendMessage("<col=00aa00>[Weekend Bonus Events]</col> Weekend Bonus Events are active: " + perkList() + "! Ends " + describe(state.end) + ". Type ::weekend for details.");
}

function statusLines() {
  if (!isEnabled()) return ["Weekend Bonus Events are currently disabled."];
  const state = schedule();
  if (state.active) {
    return [
      "<col=00aa00>Weekend Bonus Events are ACTIVE.</col> Live perks: " + perkList() + ".",
      "The current weekend event ends " + describe(state.end) + ". The next one starts " + describe(state.nextStart) + ".",
    ];
  }
  return [
    "Weekend Bonus Events are not active right now. Weekend perks: " + perkList() + ".",
    "The next weekend event starts " + describe(state.nextStart) + " and runs until Monday 12 AM ET.",
  ];
}

function command({ player } = {}) {
  if (!player?.sendMessage) return true;
  for (const line of statusLines()) player.sendMessage(line);
  return true;
}

/** Bosses npc-drop-overrides.json marks as bosses that the cache does not flag (as NpcDrops). */
function overrideBosses() {
  if (overrideBossIds) return overrideBossIds;
  overrideBossIds = new Set();
  try {
    const overrides = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-drop-overrides.json"), "utf8"));
    for (const id of Object.keys(overrides.bossNpcs ?? {}).map(Number)) if (Number.isInteger(id)) overrideBossIds.add(id);
  } catch {
    // No overrides: the cache's boss param decides.
  }
  return overrideBossIds;
}

function isBoss(npcId) {
  if (npcId === null || npcId === undefined || npcId === "") return false;
  const id = Number(npcId);
  if (!Number.isInteger(id) || id < 0) return false;
  if (overrideBosses().has(id)) return true;
  const core = api?.core;
  return Number.isInteger(core?.CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM));
}

/** "npc-drops:chance" { player, npc, npcId, source, rules }: a boss kill's rare rows, +10% on weekends. */
function npcDropChance(request) {
  if (!request?.player || !Array.isArray(request.rules) || !isActive()) return;
  const npcId = request.npcId ?? request.npc?.getId?.();
  if (!isBoss(npcId)) return;
  request.rules.push({ pattern: /.*/, multiplier: BOSS_DROP_MULTIPLIER, rarerThan: RARE_CHANCE });
}

/** "drops:chance" { player, source, rules }: a boss or raid's own unique rolls, +10% on weekends. */
function dropChance(request) {
  if (!request?.player || !Array.isArray(request.rules) || !isActive()) return;
  if (!BOSS_DROP_SOURCES.has(String(request.source ?? "").trim().toLowerCase())) return;
  request.rules.push({ pattern: /.*/, multiplier: BOSS_DROP_MULTIPLIER });
}

/** "slayer:task-reward" { player, master, freeTasks, multiplier }: 2x task points on weekends. */
function slayerTaskReward(request) {
  if (!request || !isActive()) return;
  request.multiplier = (Number(request.multiplier) || 1) * SLAYER_POINTS_MULTIPLIER;
}

module.exports = {
  name: "ValWeekendBonusEvents",
  description: "Weekend Bonus Events: every Friday 00:00 to Sunday 23:59 America/New_York, +10% boss drop rate and 2x Slayer points.",
  config: {
    [SWITCH]: {
      type: "boolean", label: "Weekend Bonus Events", defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Automatic weekend perks every Friday 00:00 to Sunday 23:59 America/New_York: +10% boss drop rate and 2x Slayer points. ::weekend or ::events shows the status.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("npc-drops:chance", npcDropChance);
    pluginApi.onCustomEvent("drops:chance", dropChance);
    pluginApi.onCustomEvent("slayer:task-reward", slayerTaskReward);
    pluginApi.onPlayerLogin(loginNotice);
    pluginApi.registerCommand("weekend", command, undefined, "Show whether Weekend Bonus Events are active and their perks");
    pluginApi.registerCommand("events", command, undefined, "Show whether Weekend Bonus Events are active and their perks");
  },
  _test: {
    SWITCH, BOSS_DROP_MULTIPLIER, SLAYER_POINTS_MULTIPLIER, PERKS, BOSS_DROP_SOURCES,
    isEnabled, schedule, isActive, wallClock, loginNotice, statusLines, command,
    npcDropChance, dropChance, slayerTaskReward, isBoss,
    setApi: (value) => { api = value; },
    setClock: (ms) => { clock = ms; },
  },
};
