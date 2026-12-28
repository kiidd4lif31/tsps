"use strict";

// What a player knows of an opponent's freeze: it sees them frozen (the ice, the stuck feet), and the game's rules say
// how long a freeze lasts and that a thawed player cannot be frozen again for a few ticks. A client does not read the
// opponent's timers, so this remembers what it saw: when they froze, which spell froze them, and when they thawed.

const { server } = require("./Game.BotScripts");

const TICK_MS = 600;
/** After a freeze ends the opponent cannot be frozen again for this long (5 ticks). */
const IMMUNITY_TICKS = 5;
const IMMUNITY_MS = IMMUNITY_TICKS * TICK_MS;
/** Default longest freeze (Ice Barrage), in ticks, when the spell wasn't recorded. */
const FREEZE_TICKS = 32;

const SPELL_FREEZE_TICKS = Object.freeze({
  Bind: 8,
  "Ice Rush": 8,
  Snare: 16,
  "Ice Burst": 16,
  Entangle: 24,
  "Ice Blitz": 24,
  "Ice Barrage": 32,
});

const seen = new Map();

function durationForSpell(spellName) {
  return SPELL_FREEZE_TICKS[spellName] ?? FREEZE_TICKS;
}

/** Record a freeze cast we just made on target so its exact OSRS duration is tracked. */
function recordFreeze(target, spellName, nowMs = Date.now()) {
  if (!target) return null;
  const key = String(server().name(target)).toLowerCase();
  const durationTicks = durationForSpell(spellName);
  const record = seen.get(key) ?? { frozenAt: null, thawedAt: null, durationTicks };
  record.frozenAt = nowMs;
  record.thawedAt = null;
  record.durationTicks = durationTicks;
  seen.set(key, record);
  return record;
}

/** Looks at the opponent now and remembers it; returns its record. */
function observe(target, nowMs = Date.now()) {
  const S = server();
  const key = String(S.name(target)).toLowerCase();
  const record = seen.get(key) ?? { frozenAt: null, thawedAt: null, durationTicks: FREEZE_TICKS };
  if (S.frozen(target)) {
    record.frozenAt ??= nowMs;
    record.durationTicks ??= FREEZE_TICKS;
    record.thawedAt = null;
  } else if (record.frozenAt != null) {
    record.frozenAt = null;
    record.thawedAt = nowMs;
  }
  seen.set(key, record);
  return record;
}

/** Whether the opponent was frozen and thawed a moment ago, so a freeze would not take. */
function freezeImmune(target, nowMs = Date.now()) {
  const record = observe(target, nowMs);
  return record.thawedAt != null && nowMs - record.thawedAt < IMMUNITY_MS;
}

/** The ticks of freeze it still has, judged from when it was frozen and the spell's duration (0 when not frozen). */
function freezeTicksLeft(target, nowMs = Date.now()) {
  const record = observe(target, nowMs);
  if (record.frozenAt == null) return 0;
  const duration = Number(record.durationTicks ?? FREEZE_TICKS);
  return Math.max(0, duration - Math.floor((nowMs - record.frozenAt) / TICK_MS));
}

function reset() {
  seen.clear();
}

module.exports = {
  FREEZE_TICKS,
  IMMUNITY_TICKS,
  SPELL_FREEZE_TICKS,
  durationForSpell,
  freezeImmune,
  freezeTicksLeft,
  observe,
  recordFreeze,
  reset,
};
