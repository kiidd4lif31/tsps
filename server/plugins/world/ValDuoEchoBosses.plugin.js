"use strict";

/**
 * Val (Idea 14): Duo Echo Bosses.
 *
 * - Two players form a Duo Echo party (::echoduo invite <name>, ::echoduo accept, ::echoduo decline, ::echoduo leave).
 * - Host starts a Duo Echo encounter with ::echoduo start <boss> (e.g. ::echoduo start kbd, cerberus, kq, thermy, gg, dks, amoxliatl, hespori).
 * - Default orb rule: EACH player spends 1 Universal Echo Orb (50051) and EACH surviving player gets their own full Echo reward roll.
 * - Boss HP scales by 1.65x, targets switch between both players, and Echo KBD's special breaths target each player independently.
 * - Bots are excluded from Duo Echo parties and rewards.
 *
 * Switch "Val:duoEchoBosses": unset in world.json; ON live outside node --test, OFF under node --test;
 * explicit boolean wins.
 */

const ValEcho = require("./ValEchoBosses.plugin");

const SWITCH = "Val:duoEchoBosses";
const DUO_HP_MULTIPLIER = 1.65;
const INVITE_TTL_MS = 60_000;
const RETURN_TILE = Object.freeze({ x: 3089, y: 3502, z: 0 }); // Edgeville

const DUO_ECHO_BOSSES = Object.freeze({
  "king-black-dragon": { key: "king-black-dragon", aliases: ["kbd", "king-black-dragon", "dragon"], npcId: 239, name: "Echo King Black Dragon", baseHp: 600 },
  "cerberus": { key: "cerberus", aliases: ["cerb", "cerberus"], npcId: 5862, name: "Echo Cerberus", baseHp: 900 },
  "kalphite-queen": { key: "kalphite-queen", aliases: ["kq", "kalphite", "kalphite-queen"], npcId: 963, name: "Echo Kalphite Queen", baseHp: 750 },
  "thermonuclear-smoke-devil": { key: "thermonuclear-smoke-devil", aliases: ["thermy", "smoke", "thermonuclear-smoke-devil"], npcId: 499, name: "Echo Thermonuclear Smoke Devil", baseHp: 650 },
  "grotesque-guardians": { key: "grotesque-guardians", aliases: ["gg", "guardians", "grotesque-guardians"], npcId: 7851, name: "Echo Grotesque Guardians", baseHp: 800 },
  "dagannoth-kings": { key: "dagannoth-kings", aliases: ["dks", "dk", "dagannoth-kings"], npcId: 2265, name: "Echo Dagannoth King", baseHp: 700 },
  "amoxliatl": { key: "amoxliatl", aliases: ["amox", "amoxliatl"], npcId: 13685, name: "Echo Amoxliatl", baseHp: 720 },
  "hespori": { key: "hespori", aliases: ["hespori"], npcId: 8583, name: "Echo Hespori", baseHp: 650 },
});

const ARENA_TEMPLATE = Object.freeze({
  sourceChunkX: 280,
  sourceChunkY: 584,
  widthChunks: 8,
  heightChunks: 8,
  plane: 0,
  p1Local: { x: 36, y: 8 },
  p2Local: { x: 35, y: 8 },
  bossLocal: { x: 36, y: 20 },
});

let api = null;
let core = null;
let sessionSerial = 0;
let nowFn = () => Date.now();

const partiesByUser = new Map();       // lowerName -> { leaderKey, members: [p1, p2] }
const pendingInvites = new Map();      // targetLower -> { fromPlayer, fromKey, fromName, expiresAt }
const activeSessionsByUser = new Map();// lowerName -> session

const hooks = {
  createArea: null,
  spawnNpc: null,
  creditPlayer: null,
};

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
    const cfg = pm.getPluginConfig(SWITCH, undefined);
    if (typeof cfg === "boolean") return cfg;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function getCore() {
  if (core) return core;
  if (api?.core) return api.core;
  return pluginManager()?.getCoreApi?.() ?? null;
}

function isBot(player) {
  return !player || player.isBot === true || player.isPlayerBot === true ||
    (typeof player.isPlayerBot === "function" && player.isPlayerBot()) ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function usernameOf(p) {
  return String(p?.getUsername?.() ?? p?.username ?? "").trim();
}

function userKeyOf(p) {
  return usernameOf(p).toLowerCase();
}

function tell(p, msg) {
  try { p?.sendMessage?.(msg); } catch { /* mock */ }
}

function locationOf(x, y, z = 0) {
  const Location = getCore()?.Location;
  return Location ? new Location(x, y, z) : { x, y, z, getX: () => x, getY: () => y, getZ: () => z };
}

function resolveBossKey(raw) {
  const q = String(raw ?? "").trim().toLowerCase();
  if (!q) return null;
  for (const def of Object.values(DUO_ECHO_BOSSES)) {
    if (def.key === q || def.aliases.includes(q)) return def;
  }
  return null;
}

function onlinePlayerByName(name) {
  const target = String(name ?? "").trim().toLowerCase();
  if (!target) return null;
  const World = getCore()?.World;
  try {
    const direct = World?.getPlayerByName?.(name);
    if (direct && direct.isRegistered?.() !== false) return direct;
  } catch { /* mock */ }
  try {
    for (const p of World?.getPlayers?.() ?? []) {
      if (p && userKeyOf(p) === target && p.isRegistered?.() !== false) return p;
    }
  } catch { /* mock */ }
  return null;
}

function partyOf(player) {
  const k = userKeyOf(player);
  return k ? (partiesByUser.get(k) ?? null) : null;
}

function activeSessionOf(player) {
  const k = userKeyOf(player);
  const s = k ? (activeSessionsByUser.get(k) ?? null) : null;
  return s && !s.ended ? s : null;
}

function leaveParty(player, { silent = false } = {}) {
  const k = userKeyOf(player);
  if (!k) return false;
  pendingInvites.delete(k);
  const party = partiesByUser.get(k);
  if (!party) return false;
  for (const m of party.members) {
    partiesByUser.delete(userKeyOf(m));
    if (!silent && m !== player) {
      tell(m, "<col=ff7000>[Echo Duo]</col> " + usernameOf(player) + " left your Echo Duo party.");
    }
  }
  if (!silent) tell(player, "<col=ff7000>[Echo Duo]</col> You left your Echo Duo party.");
  return true;
}

function invitePartner(inviter, target) {
  if (!isEnabled()) return { ok: false, reason: "disabled" };
  if (!inviter || !target || isBot(inviter) || isBot(target)) return { ok: false, reason: "invalid-player" };
  if (inviter === target || userKeyOf(inviter) === userKeyOf(target)) {
    tell(inviter, "<col=ff0000>[Echo Duo]</col> You cannot invite yourself.");
    return { ok: false, reason: "self" };
  }
  if (activeSessionOf(inviter) || activeSessionOf(target)) {
    tell(inviter, "<col=ff0000>[Echo Duo]</col> Both players must be out of an active Echo Duo fight.");
    return { ok: false, reason: "in-session" };
  }
  if (partyOf(inviter) || partyOf(target)) {
    tell(inviter, "<col=ff0000>[Echo Duo]</col> One of you is already in an Echo Duo party.");
    return { ok: false, reason: "in-party" };
  }

  const tk = userKeyOf(target);
  pendingInvites.set(tk, {
    fromPlayer: inviter,
    fromKey: userKeyOf(inviter),
    fromName: usernameOf(inviter),
    expiresAt: nowFn() + INVITE_TTL_MS,
  });

  tell(inviter, "<col=00cc66>[Echo Duo]</col> Sent an Echo Duo invite to " + usernameOf(target) + ".");
  tell(target, "<col=00ffff>[Echo Duo]</col> " + usernameOf(inviter) + " invited you to Duo Echo Bosses! Type <col=ffff00>::echoduo accept</col> or <col=ffff00>::echoduo decline</col>.");
  return { ok: true };
}

function acceptInvite(target) {
  const tk = userKeyOf(target);
  const inv = pendingInvites.get(tk);
  if (!inv) {
    tell(target, "<col=ff0000>[Echo Duo]</col> You have no pending Echo Duo invite.");
    return { ok: false, reason: "no-invite" };
  }
  pendingInvites.delete(tk);
  if (nowFn() > inv.expiresAt) {
    tell(target, "<col=ff0000>[Echo Duo]</col> That invite expired.");
    return { ok: false, reason: "expired" };
  }
  if (partyOf(inv.fromPlayer) || partyOf(target)) {
    tell(target, "<col=ff0000>[Echo Duo]</col> One of you is already in an Echo Duo party.");
    return { ok: false, reason: "already-in-party" };
  }
  const party = { leaderKey: inv.fromKey, members: [inv.fromPlayer, target] };
  partiesByUser.set(inv.fromKey, party);
  partiesByUser.set(tk, party);
  tell(inv.fromPlayer, "<col=00cc66>[Echo Duo]</col> " + usernameOf(target) + " joined your Echo Duo! Start with <col=ffff00>::echoduo start kbd</col> (each player spends 1 Echo orb).");
  tell(target, "<col=00cc66>[Echo Duo]</col> Joined " + inv.fromName + "'s Echo Duo! Waiting for the leader to start.");
  return { ok: true, party };
}

function declineInvite(target) {
  const tk = userKeyOf(target);
  const inv = pendingInvites.get(tk);
  if (!inv) return { ok: false, reason: "no-invite" };
  pendingInvites.delete(tk);
  tell(target, "<col=ff7000>[Echo Duo]</col> Declined " + inv.fromName + "'s invite.");
  tell(inv.fromPlayer, "<col=ff7000>[Echo Duo]</col> " + usernameOf(target) + " declined your Echo Duo invite.");
  return { ok: true };
}

function createArenaInstance(session) {
  if (hooks.createArea) return hooks.createArea(session);
  const c = getCore();
  if (!c?.TemplatedInstanceArea) return null;
  const Area = class extends c.TemplatedInstanceArea {
    constructor() {
      super(ARENA_TEMPLATE.widthChunks, ARENA_TEMPLATE.heightChunks);
      for (let x = 0; x < ARENA_TEMPLATE.widthChunks; x++) {
        for (let y = 0; y < ARENA_TEMPLATE.heightChunks; y++) {
          this.setChunk(ARENA_TEMPLATE.plane, x, y, {
            sourceChunkX: ARENA_TEMPLATE.sourceChunkX + x,
            sourceChunkY: ARENA_TEMPLATE.sourceChunkY + y,
            sourcePlane: ARENA_TEMPLATE.plane,
            rotation: 0,
          });
        }
      }
    }
    getName() { return "Duo Echo Arena"; }
    isMulti() { return true; }
    playerTile(idx) {
      const p = idx === 1 ? ARENA_TEMPLATE.p2Local : ARENA_TEMPLATE.p1Local;
      return this.tile(p.x, p.y, ARENA_TEMPLATE.plane);
    }
    bossTile() {
      return this.tile(ARENA_TEMPLATE.bossLocal.x, ARENA_TEMPLATE.bossLocal.y, ARENA_TEMPLATE.plane);
    }
    postLeave(mobile, logout) {
      super.postLeave(mobile, logout);
      if (mobile?.isPlayer?.() && logout) {
        leaveSession(mobile.getAsPlayer?.() ?? mobile, "logout");
      }
    }
  };
  return new Area();
}

function startDuoEcho(leader, bossArg) {
  if (!isEnabled()) {
    tell(leader, "Duo Echo Bosses are currently disabled.");
    return { ok: false, reason: "disabled" };
  }
  const party = partyOf(leader);
  if (!party || party.members.length !== 2) {
    tell(leader, "<col=ff0000>[Echo Duo]</col> Form a 2-player party first with ::echoduo invite <player>.");
    return { ok: false, reason: "no-party" };
  }
  if (party.leaderKey !== userKeyOf(leader)) {
    tell(leader, "<col=ff0000>[Echo Duo]</col> Only the party leader can start the Duo Echo fight.");
    return { ok: false, reason: "not-leader" };
  }
  const bossDef = resolveBossKey(bossArg);
  if (!bossDef) {
    tell(leader, "<col=ff0000>[Echo Duo]</col> Unknown Echo boss. Try: kbd, cerberus, kq, thermy, gg, dks, amoxliatl, hespori.");
    return { ok: false, reason: "unknown-boss" };
  }

  const [p1, p2] = party.members;
  for (const p of [p1, p2]) {
    if (isBot(p)) return { ok: false, reason: "bot-excluded" };
    if (activeSessionOf(p)) {
      tell(leader, "<col=ff0000>[Echo Duo]</col> " + usernameOf(p) + " is already in a Duo Echo fight.");
      return { ok: false, reason: "already-in-session" };
    }
    if ((p.getWildernessLevel?.() ?? 0) > 0 || p.getPrivateArea?.()) {
      tell(leader, "<col=ff0000>[Echo Duo]</col> " + usernameOf(p) + " must leave the Wilderness/instance first.");
      return { ok: false, reason: "bad-location" };
    }
    if (!p.getInventory?.()?.contains?.(ValEcho.UNIVERSAL_ECHO_ORB_ID)) {
      tell(leader, "<col=ff0000>[Echo Duo]</col> Both players need 1 Universal Echo orb (" + usernameOf(p) + " is missing one).");
      return { ok: false, reason: "missing-orb" };
    }
  }

  // Consume 1 Universal Echo Orb from EACH player
  for (const p of [p1, p2]) {
    p.getInventory().delete(ValEcho.UNIVERSAL_ECHO_ORB_ID, 1);
  }
  // Disband lobby party
  partiesByUser.delete(userKeyOf(p1));
  partiesByUser.delete(userKeyOf(p2));

  const session = {
    id: ++sessionSerial,
    bossKey: bossDef.key,
    bossDef,
    player: p1,
    players: [p1, p2],
    area: null,
    npc: null,
    adds: [],
    ended: false,
    completed: false,
    startedAt: nowFn(),
  };

  session.area = createArenaInstance(session);
  if (!session.area) {
    // Refund orbs if instance allocation failed
    for (const p of [p1, p2]) p.getInventory().add(ValEcho.UNIVERSAL_ECHO_ORB_ID, 1);
    tell(leader, "<col=ff0000>[Echo Duo]</col> Could not create Echo Duo arena.");
    return { ok: false, reason: "no-area" };
  }

  const bossTile = session.area.bossTile?.() ?? locationOf(ARENA_TEMPLATE.bossLocal.x, ARENA_TEMPLATE.bossLocal.y, 0);
  const scaledHp = Math.max(1, Math.round(bossDef.baseHp * DUO_HP_MULTIPLIER));
  const npc = hooks.spawnNpc
    ? hooks.spawnNpc({ id: bossDef.npcId, x: bossTile.getX(), y: bossTile.getY(), z: bossTile.getZ?.() ?? 0, scaledHp, bossDef, session })
    : api?.spawnNpc?.({ id: bossDef.npcId, x: bossTile.getX(), y: bossTile.getY(), z: bossTile.getZ?.() ?? 0, wanderRadius: 2 });

  if (!npc) {
    try { session.area.destroy?.(); } catch { /* mock */ }
    for (const p of [p1, p2]) p.getInventory().add(ValEcho.UNIVERSAL_ECHO_ORB_ID, 1);
    tell(leader, "<col=ff0000>[Echo Duo]</col> Could not spawn " + bossDef.name + ".");
    return { ok: false, reason: "spawn-failed" };
  }

  npc.__skipDefaultRespawn = true;
  npc.__valDuoEchoSession = session;
  if (bossDef.key === "king-black-dragon") {
    npc.__kbdEchoSession = session;
  }
  try { npc.setMaxHitpoints?.(scaledHp); } catch { /* mock */ }
  try { npc.setHitpoints?.(scaledHp); } catch { /* mock */ }
  try { npc.setAttribute?.("echo-boss:encounter", { boss: bossDef.key, duo: true, sessionId: session.id }); } catch { /* mock */ }
  try { session.area.add?.(npc); } catch { /* mock */ }
  session.npc = npc;

  [p1, p2].forEach((p, idx) => {
    activeSessionsByUser.set(userKeyOf(p), session);
    const tile = session.area.playerTile?.(idx) ?? locationOf(ARENA_TEMPLATE.p1Local.x - idx, ARENA_TEMPLATE.p1Local.y, 0);
    try { session.area.add?.(p); } catch { /* mock */ }
    try { p.moveTo?.(tile); } catch { /* mock */ }
    tell(p, "<col=00ffff>[Echo Duo]</col> Entered Duo " + bossDef.name + " (HP: " + scaledHp + " [" + DUO_HP_MULTIPLIER + "x]). Each player spent 1 Echo orb and receives their own reward roll!");
  });

  try { npc.getCombat?.()?.attack?.(p1); } catch { /* mock */ }
  return { ok: true, session };
}

function destroySession(session) {
  if (!session || session.ended) return;
  session.ended = true;
  for (const p of [...session.players]) {
    activeSessionsByUser.delete(userKeyOf(p));
  }
  try {
    session.npc?.getCombat?.()?.reset?.();
    session.area?.remove?.(session.npc);
    getCore()?.World?.getRemoveNPCQueue?.()?.push?.(session.npc);
  } catch { /* mock */ }
  if (Array.isArray(session.adds)) {
    for (const add of session.adds) {
      try {
        add?.getCombat?.()?.reset?.();
        session.area?.remove?.(add);
        getCore()?.World?.getRemoveNPCQueue?.()?.push?.(add);
      } catch { /* mock */ }
    }
    session.adds = [];
  }
  try { session.area?.destroy?.(); } catch { /* mock */ }
}

function leaveSession(player, reason = "leave") {
  const session = activeSessionOf(player);
  if (!session) return false;
  const k = userKeyOf(player);
  activeSessionsByUser.delete(k);
  session.players = session.players.filter((p) => p !== player && userKeyOf(p) !== k);
  try { session.area?.remove?.(player); } catch { /* mock */ }
  const home = locationOf(RETURN_TILE.x, RETURN_TILE.y, RETURN_TILE.z);
  if (reason === "logout" || reason === "disconnect") {
    try { player.setLocation?.(home); } catch { /* mock */ }
  } else {
    try { player.getCombat?.()?.reset?.(); } catch { /* mock */ }
    try { player.moveTo?.(home); } catch { /* mock */ }
  }
  if (session.players.length === 0) {
    destroySession(session);
  } else {
    const survivor = session.players[0];
    tell(survivor, "<col=ff7000>[Echo Duo]</col> " + usernameOf(player) + " left the fight (" + reason + "). You can still finish the boss!");
    if (session.npc) {
      try { session.npc.getCombat?.()?.attack?.(survivor); } catch { /* mock */ }
    }
  }
  return true;
}

function onNpcDeath({ npc }) {
  const session = npc?.__valDuoEchoSession;
  if (!session || session.ended || session.completed) return;
  session.completed = true;

  const survivors = [...session.players].filter((p) => p && !isBot(p) && p.isRegistered?.() !== false && (p.getHitpoints?.() ?? 1) > 0);
  for (const p of survivors) {
    if (hooks.creditPlayer) {
      hooks.creditPlayer(p, session.bossKey, session);
    } else {
      api?.emitCustomEvent?.("echo-boss:credited", {
        player: p,
        boss: session.bossKey,
        token: "duo-" + session.id + "-" + userKeyOf(p),
        duo: true,
        killCount: 1,
        ticks: Math.max(1, Math.round((nowFn() - session.startedAt) / 600)),
      });
    }
    tell(p, "<col=00cc66>[Echo Duo]</col> Duo " + session.bossDef.name + " defeated! Your personal Echo reward roll has been credited.");
  }

  // Return survivors to Edgeville cleanly
  const home = locationOf(RETURN_TILE.x, RETURN_TILE.y, RETURN_TILE.z);
  for (const p of [...session.players]) {
    try { p.getCombat?.()?.reset?.(); } catch { /* mock */ }
    try { p.moveTo?.(home); } catch { /* mock */ }
  }
  destroySession(session);
}

function handleCommand(event) {
  const { player, parts } = event ?? {};
  if (event && typeof event === "object") event.handled = true;
  if (!isEnabled()) {
    tell(player, "Duo Echo Bosses are currently disabled.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").trim().toLowerCase();
  if (sub === "invite") {
    const targetName = parts.slice(2).join(" ").trim();
    const target = onlinePlayerByName(targetName);
    if (!target) {
      tell(player, "<col=ff0000>[Echo Duo]</col> Player '" + targetName + "' is not online.");
      return true;
    }
    invitePartner(player, target);
    return true;
  }
  if (sub === "accept") { acceptInvite(player); return true; }
  if (sub === "decline") { declineInvite(player); return true; }
  if (sub === "leave") {
    if (!leaveSession(player, "leave") && !leaveParty(player)) {
      tell(player, "<col=ff7000>[Echo Duo]</col> You are not in an Echo Duo party or fight.");
    }
    return true;
  }
  if (sub === "start") {
    startDuoEcho(player, parts?.[2]);
    return true;
  }
  tell(player, "<col=00ffff>[Echo Duo]</col> Commands: ::echoduo invite <name> | accept | decline | start <kbd|cerberus|kq|thermy|gg|dks|amoxliatl|hespori> | leave");
  return true;
}

module.exports = {
  name: "ValDuoEchoBosses",
  description: "Duo Echo Bosses (::echoduo): 2 players each spend 1 Universal Echo orb, fight a 1.65x HP Echo boss together, and each gets their own full Echo reward roll.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Duo Echo Bosses",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Allows 2 players to fight Echo bosses together via ::echoduo (each spends 1 Echo orb and gets their own reward roll; 1.65x boss HP).",
    },
  },
  SWITCH,
  DUO_HP_MULTIPLIER,
  DUO_ECHO_BOSSES,
  isEnabled,
  partyOf,
  activeSessionOf,
  invitePartner,
  acceptInvite,
  declineInvite,
  leaveParty,
  startDuoEcho,
  leaveSession,
  _test: {
    attach(pluginApi) { api = pluginApi; core = pluginApi?.core ?? null; },
    setNow(fn) { nowFn = fn || (() => Date.now()); },
    setHooks(next) { Object.assign(hooks, next); },
    onNpcDeath,
    resetState() {
      for (const s of new Set(activeSessionsByUser.values())) destroySession(s);
      activeSessionsByUser.clear();
      partiesByUser.clear();
      pendingInvites.clear();
      sessionSerial = 0;
      hooks.createArea = null;
      hooks.spawnNpc = null;
      hooks.creditPlayer = null;
      nowFn = () => Date.now();
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi?.core ?? null;
    pluginApi.registerCommand("echoduo", handleCommand, undefined, "Duo Echo Bosses (invite/accept/start/leave)");
    pluginApi.onNpcDeath(onNpcDeath);
    pluginApi.onPlayerDeath(({ player }) => leaveSession(player, "death"));
    pluginApi.onPlayerLogout(({ player }) => { leaveParty(player, { silent: false }); leaveSession(player, "logout"); });
    pluginApi.onPlayerDisconnect(({ player }) => { leaveParty(player, { silent: false }); leaveSession(player, "disconnect"); });
    pluginApi.onServerShutdown(() => {
      for (const s of new Set(activeSessionsByUser.values())) destroySession(s);
    });
  },
};
