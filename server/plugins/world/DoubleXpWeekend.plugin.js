/**
 * Double XP weekends: every DoubleXpWeekend:periodDays days, from the DoubleXpWeekend:anchorDate
 * (a Friday) at 00:00 America/New_York for DoubleXpWeekend:durationHours (72 = until Monday 00:00),
 * every skill's XP is multiplied by DoubleXpWeekend:multiplier on top of the mode rates (XpRates),
 * for every mode. The schedule is worked out in America/New_York wall-clock time, so it starts and
 * ends at midnight ET across the daylight-saving changes and does not depend on the machine's zone.
 * Players are told at login, and everyone online is told when a weekend starts and ends.
 * ::dxpweekend shows an admin the status.
 */
const ENABLED_CONFIG = "DoubleXpWeekend:enabled";
const MULTIPLIER_CONFIG = "DoubleXpWeekend:multiplier";
const ANCHOR_CONFIG = "DoubleXpWeekend:anchorDate";
const PERIOD_CONFIG = "DoubleXpWeekend:periodDays";
const DURATION_CONFIG = "DoubleXpWeekend:durationHours";

const TIME_ZONE = "America/New_York";
const DEFAULT_MULTIPLIER = 2;
const DEFAULT_ANCHOR = "2026-12-18";
const DEFAULT_PERIOD_DAYS = 14;
const DEFAULT_DURATION_HOURS = 72;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 15 * 1000;

const etFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

let pluginApi = null;
/** The weekend state at the last check, so a change is announced once. */
let lastActive = null;
let lastCheckMs = 0;
/** Test clock: when set, the schedule reads this instant instead of Date.now(). */
let clock = null;

function init(api) {
  pluginApi = api;
  lastActive = null;
  lastCheckMs = 0;
}

function now() {
  return clock ?? Date.now();
}

function numberConfig(key, fallback, min) {
  let raw;
  switch (key) {
    // Written out so the config completeness check sees every key being read.
    case "DoubleXpWeekend:multiplier": raw = pluginApi?.getPluginConfig("DoubleXpWeekend:multiplier", DEFAULT_MULTIPLIER); break;
    case "DoubleXpWeekend:periodDays": raw = pluginApi?.getPluginConfig("DoubleXpWeekend:periodDays", DEFAULT_PERIOD_DAYS); break;
    case "DoubleXpWeekend:durationHours": raw = pluginApi?.getPluginConfig("DoubleXpWeekend:durationHours", DEFAULT_DURATION_HOURS); break;
    default: raw = fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

function enabled() {
  return pluginApi?.getPluginConfig("DoubleXpWeekend:enabled", true) !== false;
}

function multiplier() {
  return numberConfig(MULTIPLIER_CONFIG, DEFAULT_MULTIPLIER, 1);
}

/** An instant as New York wall-clock time, counted as if that wall clock were UTC. */
function wallClock(ms) {
  const parts = {};
  for (const part of etFormat.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
}

/** "YYYY-MM-DD" as a wall-clock midnight, or null when it is not a real date. */
function parseDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const value = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const back = new Date(value);
  if (back.getUTCFullYear() !== Number(m[1]) || back.getUTCMonth() !== Number(m[2]) - 1 || back.getUTCDate() !== Number(m[3])) return null;
  return value;
}

function anchor() {
  const raw = pluginApi?.getPluginConfig("DoubleXpWeekend:anchorDate", "2026-12-18");
  return parseDate(raw) ?? parseDate(DEFAULT_ANCHOR);
}

/**
 * The schedule at an instant: { active, start, end, nextStart }, the times as New York wall-clock
 * values (Date.UTC of the ET fields). Weekends start anchor + k * period days, for every whole k >= 0.
 */
function schedule(ms = now()) {
  const start0 = anchor();
  const period = numberConfig(PERIOD_CONFIG, DEFAULT_PERIOD_DAYS, 1) * DAY_MS;
  const duration = Math.min(numberConfig(DURATION_CONFIG, DEFAULT_DURATION_HOURS, 0), period / HOUR_MS) * HOUR_MS;
  const wall = wallClock(ms);
  if (wall < start0) return { active: false, start: null, end: null, nextStart: start0 };
  const k = Math.floor((wall - start0) / period);
  const start = start0 + k * period;
  const end = start + duration;
  const active = enabled() && duration > 0 && wall < end;
  return { active, start, end, nextStart: start + period };
}

function isActive(ms = now()) {
  return enabled() && schedule(ms).active;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A wall-clock value as "Friday Dec 18". */
function describeDay(wall) {
  const d = new Date(wall);
  return WEEKDAYS[d.getUTCDay()] + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
}

/** A wall-clock value's time as "12 AM" or "11:59 PM". */
function describeTime(wall) {
  const d = new Date(wall);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return (h % 12 === 0 ? 12 : h % 12) + (m ? ":" + String(m).padStart(2, "0") : "") + (h < 12 ? " AM" : " PM");
}

function activeMessage(state = schedule()) {
  return "<col=00ff00>Double XP weekend is active until " + describeDay(state.end) + " " + describeTime(state.end) + " ET!</col>";
}

function nextMessage(state = schedule()) {
  return "Next double XP weekend: " + describeDay(state.nextStart) + " " + describeTime(state.nextStart) + " ET to "
    + describeDay(state.nextStart + durationMs()) + " " + describeTime(state.nextStart + durationMs()) + " ET.";
}

function durationMs() {
  const period = numberConfig(PERIOD_CONFIG, DEFAULT_PERIOD_DAYS, 1) * DAY_MS;
  return Math.min(numberConfig(DURATION_CONFIG, DEFAULT_DURATION_HOURS, 0), period / HOUR_MS) * HOUR_MS;
}

function label() {
  return multiplier() + "x";
}

function experience(event) {
  if (!event?.player || !isActive()) return;
  event.multiplier = (Number(event.multiplier) || 1) * multiplier();
}

function loginNotice({ player }) {
  if (!enabled() || !player?.sendMessage) return;
  const state = schedule();
  if (state.active) {
    player.sendMessage(activeMessage(state) + " (" + label() + " XP on every skill)");
  } else {
    player.sendMessage(nextMessage(state));
  }
}

function broadcast(text) {
  pluginApi?.core?.World?.getPlayers?.().forEach((reader) => reader?.sendMessage?.(text));
}

/** Announces a start or an end once, when the weekend state changes between checks. */
function checkTransitions(ms = now()) {
  const active = isActive(ms);
  if (lastActive === null) {
    lastActive = active;
    return null;
  }
  if (active === lastActive) return null;
  lastActive = active;
  const state = schedule(ms);
  const text = active
    ? "<col=00ff00>Double XP weekend has started!</col> " + label() + " XP on every skill until " + describeDay(state.end) + " " + describeTime(state.end) + " ET."
    : "<col=ff9040>Double XP weekend has ended.</col> " + nextMessage(state);
  if (enabled()) broadcast(text);
  return text;
}

function startup() {
  lastActive = isActive();
}

function process() {
  const ms = now();
  if (ms - lastCheckMs < CHECK_INTERVAL_MS && ms >= lastCheckMs) return;
  lastCheckMs = ms;
  checkTransitions(ms);
}

function status() {
  if (!enabled()) return "Double XP weekends are disabled (DoubleXpWeekend:enabled is false).";
  const state = schedule();
  return state.active
    ? "Double XP weekend is active (" + label() + " XP) until " + describeDay(state.end) + " " + describeTime(state.end) + " ET. " + nextMessage(state)
    : "Double XP weekend is not active. " + nextMessage(state);
}

function command({ player }) {
  player.sendMessage(status());
  return true;
}

module.exports = {
  name: "DoubleXpWeekend",
  description: "Automatic double XP weekends every other weekend, Friday 00:00 to Monday 00:00 America/New_York, starting Dec 18, 2026.",
  config: {
    [ENABLED_CONFIG]: {
      type: "boolean", label: "Double XP weekends", default: true,
      help: "Whether double XP weekends run automatically on their schedule.",
    },
    [MULTIPLIER_CONFIG]: {
      type: "number", label: "Double XP weekend multiplier", default: DEFAULT_MULTIPLIER, min: 1, max: 10,
      help: "The XP multiplier during a double XP weekend, on top of the mode XP rates (XpRates).",
    },
    [ANCHOR_CONFIG]: {
      type: "string", label: "First double XP weekend", default: DEFAULT_ANCHOR,
      help: "The date (YYYY-MM-DD, America/New_York) of the first double XP weekend; it starts at 00:00 that day.",
    },
    [PERIOD_CONFIG]: {
      type: "number", label: "Days between double XP weekends", default: DEFAULT_PERIOD_DAYS, min: 1, max: 366,
      help: "How many days from the start of one double XP weekend to the start of the next (14 = every other weekend).",
    },
    [DURATION_CONFIG]: {
      type: "number", label: "Double XP weekend length (hours)", default: DEFAULT_DURATION_HOURS, min: 1, max: 336,
      help: "How long a double XP weekend lasts, in New York wall-clock hours from 00:00 on its start date (72 = until 00:00 three days later).",
    },
  },
  register(api) {
    init(api);
    api.onCanGainExperience(experience);
    api.onPlayerLogin(loginNotice);
    api.onServerStartup(startup);
    api.onPlayerProcess(process);
    api.registerCommand("dxpweekend", command, api.core.PlayerRights.ADMINISTRATOR, "Show the double XP weekend status and the next one");
  },
  _test: { init, schedule, isActive, experience, loginNotice, checkTransitions, startup, status, wallClock, setClock: (ms) => { clock = ms; } },
};
