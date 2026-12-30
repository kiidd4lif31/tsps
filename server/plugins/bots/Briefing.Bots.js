"use strict";

// The briefing: what the plan knows and a player could not, handed to a running script as its `briefing`
// parameter (a hidden `json` parameter the script declares with `liveParams: true`). A script never asks the
// server; the plan side (this host, which belongs to sdk.plan's side of the house) works the facts out and
// refreshes them while the script runs.
//
// What it carries is only what no client could see, and only for the scripts that need it:
//   every script:        bots (the plan's bots, lower case), owner, ownerOnline, ownerAt (a companion's owner may be off screen)
//   PvP and minigames:   instance (its own; a client draws only its own instance's players)
// Mahogany Homes, Nex and Sailing read the game as a player does (Amy's chat, the furniture in view, Nex's shouts, the wrecks
// sailed past), so they take no briefing field beyond the owner's.
// Everything a client shows (who attacks whom, prayers, health bars, deaths, the world's type) a script notices itself.

const { planView, handleOf } = require("../player-sdk/Handles.PlayerSdk");
const { PARAMS_ATTRIBUTE } = require("../player-sdk/ScriptRuntime.PlayerSdk");

/**
 * Every briefing field, with the reason no client could see it. **A field is added only with a reason**
 * (tests/briefing.test.cjs): if a client shows it, the script reads it from `sdk` or remembers it itself; if it is a
 * tuning value, it is a plain parameter. Prefer those to a new field.
 */
const FIELDS = Object.freeze({
  bots: "Which players are the plan's bots is the server's record; nothing on a player's screen says it.",
  owner: "A bot's owner is the server's record of who a companion belongs to; it is not shown to anyone.",
  ownerOnline: "Whether the owner is online matters when they are far away; a client does not see a stranger across the world.",
  ownerAt: "Where the owner stands when they are off screen (a teleport away) is not on the companion's screen.",
  instance: "Which private instance the player is in (a minigame's game) is the server's; the client draws only that instance's players.",
});

/**
 * Whether two values give the same JSON text, without building that text: the answer
 * `JSON.stringify(a) !== JSON.stringify(b)` gives, decided by walking the values instead. Briefings are plain
 * JSON (names, flags, tiles, the instance token), so this decides exactly when a briefing is handed out again.
 */
function sameJson(a, b) {
  if (a === b) return true; // identical (NaN is never === itself, and is handled below)
  return jsonEquals(a, b);
}

/** How JSON.stringify treats a value: "omit" (undefined, functions, symbols), or its serialized kind. */
function jsonForm(value) {
  if (value === undefined || typeof value === "function" || typeof value === "symbol") return "omit";
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value; // string, number, boolean, bigint (bigint throws, as stringify does)
  if (typeof value.toJSON === "function") return "toJSON";
  return Array.isArray(value) ? "array" : "object";
}

function jsonEquals(a, b) {
  const form = jsonForm(a);
  if (form === "omit") return jsonForm(b) === "omit";
  if (form === "toJSON" || jsonForm(b) === "toJSON" || typeof a === "bigint" || typeof b === "bigint") return JSON.stringify(a) === JSON.stringify(b);
  const other = jsonForm(b);
  // NaN and Infinity are written as null.
  if (form === "number" && !Number.isFinite(a)) return other === "null" || (other === "number" && !Number.isFinite(b));
  if (other === "number" && !Number.isFinite(b)) return form === "null";
  if (form !== other) return false;
  if (form === "number") return a === b;
  if (form !== "array" && form !== "object") return a === b;
  if (form === "array") {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      // In an array, undefined, functions and symbols are written as null.
      const x = jsonForm(a[i]) === "omit" ? null : a[i];
      const y = jsonForm(b[i]) === "omit" ? null : b[i];
      if (!jsonEquals(x, y)) return false;
    }
    return true;
  }
  const keysA = Object.keys(a).filter((key) => jsonForm(a[key]) !== "omit");
  const keysB = Object.keys(b).filter((key) => jsonForm(b[key]) !== "omit");
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    if (keysA[i] !== keysB[i] || !jsonEquals(a[keysA[i]], b[keysB[i]])) return false;
  }
  return true;
}

const EVERY_TICKS = 2;
let ticks = 0;
const lower = (name) => String(name ?? "").toLowerCase();

/** Builds one bot's briefing from the server's whole picture: only what its script needs. */
function briefingFor(entry, entries, botNames = null) {
  const view = planView();
  const self = handleOf(entry.player);
  const ownerName = view.owner(self);
  const owner = ownerName ? view.playerNamed(ownerName) : null;
  const id = entry.script.id;
  const brief = {
    // The same list for every bot of one refresh; each briefing gets its own copy.
    bots: botNames ? botNames.slice() : entries.map((each) => lower(each.username)),
    owner: ownerName ? lower(ownerName) : null,
    ownerOnline: ownerName ? !!owner : null,
    ownerAt: owner ? view.location(owner) : null,
  };
  if (entry.script.pvpEngine === true) brief.instance = view.instance(self) ?? null;
  return brief;
}

/** Called every game tick: refreshes the briefing of each running bot whose script takes one. */
function refresh(entries, setParams) {
  ticks += 1;
  if (ticks % EVERY_TICKS) return;
  const wanting = entries.filter((entry) => entry.script?.params?.briefing && (entry.script.liveParams === true || entry.script.onParams));
  // Every bot's briefing lists the same bots: work the list out once per refresh, not once per bot.
  const botNames = wanting.length ? entries.map((each) => lower(each.username)) : null;
  for (const entry of wanting) {
    try {
      const briefing = briefingFor(entry, entries, botNames);
      for (const field of Object.keys(briefing)) if (!(field in FIELDS)) throw new Error(`briefing field ${field} has no registered reason`);
      if (!sameJson(briefing, entry.player.getAttribute(PARAMS_ATTRIBUTE)?.briefing)) setParams({ username: entry.username, params: { briefing } });
    } catch (error) {
      console.warn(`[Bots] briefing for ${entry.username}: ${error.message}`);
    }
  }
}

module.exports = { briefingFor, refresh, FIELDS, sameJson };
