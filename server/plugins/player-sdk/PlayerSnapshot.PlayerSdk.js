"use strict";

// The world's players, listed once per world tick for the SDK's full player scans
// (Server.PlayerSdk realPlayersInWilderness / realPlayers / allPlayers, Scene.PlayerSdk players).
//
// Each scan used to walk the world's player list itself. The list's membership only changes in the
// world's own add/remove phases (queued logins and logouts), which run after the tick's tasks, so
// within one tick every walk sees the same players in the same slot order. The snapshot keeps that
// list of player objects; every scan still applies its own filters and reads each player's live
// state (hitpoints, location, connection, gear...) on every call, so what a scan returns is what
// walking the list would return at that moment.
//
// The snapshot is dropped when the world cycle changes, and also when the list's size or highest
// occupied slot changes, so a list that did change is walked again exactly as before. Callers only
// read the returned array.

let cached = null; // { list, cycle, size, high, players }

function snapshotPlayers(World) {
  const list = World.getPlayers();
  const cycle = typeof World.getProcessCycle === "function" ? World.getProcessCycle() : null;
  // Without a tick counter, or for a list that does not report its size (test doubles), walk it as before.
  if (typeof cycle !== "number" || !list || typeof list.sizeReturn !== "function" || typeof list.highestOccupiedSlot !== "function") return walk(list);
  const size = list.sizeReturn();
  const high = list.highestOccupiedSlot();
  if (cached && cached.list === list && cached.cycle === cycle && cached.size === size && cached.high === high) return cached.players;
  const players = [];
  if (typeof list.forEach === "function") list.forEach((player) => players.push(player));
  else for (const player of list) players.push(player);
  cached = { list, cycle, size, high, players };
  return players;
}

function walk(list) {
  const out = [];
  if (!list) return out;
  if (typeof list.forEach === "function") list.forEach((player) => out.push(player));
  else for (const player of list) out.push(player);
  return out;
}

module.exports = { snapshotPlayers };
