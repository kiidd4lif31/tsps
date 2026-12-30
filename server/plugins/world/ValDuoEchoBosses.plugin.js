"use strict";

/**
 * Val (Idea 14): Duo Echo Bosses.
 *
 * - Two players form a Duo Echo party (::echoduo invite <name>, ::echoduo accept, ::echoduo decline, ::echoduo leave).
 * - Host starts a REAL Duo Echo encounter with ::echoduo start <boss> (kbd, cerberus, kq, thermy, gg, dks, amoxliatl, hespori).
 *   (Corrupted Hunllef / The Gauntlet is intentionally excluded because Gauntlet is a solo prep+boss minigame.)
 * - Launches the real Echo boss controller via echo-boss:start so every boss runs its real Echo arena,
 *   Actors.dress visuals/stats, phases, and mechanics — never a plain NPC copy.
 * - Safe orb handling: leader's orb is claimed only by Sessions.EchoBosses on start (and refunded if
 *   released before the boss spawns); partner's orb is consumed only when echo-boss:configure spawns
 *   the real Echo boss and pulls the partner into the leader's PrivateArea.
 * - Scales every configured Echo actor's HP by 1.65x.
 * - On completion (echo-boss:credited for leader), grants the surviving partner their own full Echo
 *   reward roll: Loot.EchoBosses.complete() (real Echo equipment + dry protection) AND echo-boss:credited
 *   (10M GP, 1/10 BMB, 1/50 Echo ornament kit, Blood Torva milestone, Echo titles).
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
  "king-black-dragon": { key: "king-black-dragon", aliases: ["kbd", "king-black-dragon", "dragon"], name: "Echo King Black Dragon" },
  "cerberus": { key: "cerberus", aliases: ["cerb", "cerberus"], name: "Echo Cerberus", requiresWinch: true },
  "kalphite-queen": { key: "kalphite-queen", aliases: ["kq", "kalphite", "kalphite-queen"], name: "Echo Kalphite Queen" },
  "thermonuclear-smoke-devil": { key: "thermonuclear-smoke-devil", aliases: ["thermy", "smoke", "thermonuclear-smoke-devil"], name: "Echo Thermonuclear Smoke Devil" },
  "grotesque-guardians": { key: "grotesque-guardians", aliases: ["gg", "guardians", "grotesque-guardians"], name: "Echo Grotesque Guardians" },
  "dagannoth-kings": { key: "dagannoth-kings", aliases: ["dks", "dk", "dagannoth-kings"], name: "Echo Dagannoth Kings" },
  "amoxliatl": { key: "amoxliatl", aliases: ["amox", "amoxliatl"], name: "Echo Amoxliatl" },
  "hespori": { key: "hespori", aliases: ["hespori"], name: "Echo Hespori" },
});

let api = null;
let core = null;
let sessionSerial = 0;
let nowFn = () => Date.now();

const partiesByUser = new Map();        // lowerName -> { leaderKey, members: [p1, p2] }
const pendingInvites = new Map();       // targetLower -> { fromPlayer, fromKey, fromName, expiresAt }
const activeSessionsByUser = new Map(); // lowerName -> session

const hooks = {
  startEcho: null,
  completeEchoLoot: null,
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
  const L = getCore()?.Location;
  if (L) return new L(x, y, z);
  return { x, y, z, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; }, clone() { return locationOf(this.x, this.y, this.z); } };
}

function resolveBossKey(raw) {
  const q = String(raw ?? "").trim().toLowerCase();
  if (!q) return null;
  if (DUO_ECHO_BOSSES[q]) return DUO_ECHO_BOSSES[q];
  for (const b of Object.values(DUO_ECHO_BOSSES)) {
    if (b.aliases.includes(q)) return b;
  }
  return null;
}

function onlinePlayerByName(name) {
  const targetKey = String(name ?? "").trim().toLowerCase();
  if (!targetKey) return null;
  try {
    const players = getCore()?.World?.getPlayers?.() ?? [];
    for (const p of players) {
      if (p && !isBot(p) && userKeyOf(p) === targetKey) return p;
    }
  } catch { /* ignore */ }
  return null;
}

function partyOf(player) {
  return partiesByUser.get(userKeyOf(player)) ?? null;
}

function activeSessionOf(player) {
  return activeSessionsByUser.get(userKeyOf(player)) ?? null;
}

function leaveParty(player, { silent = false } = {}) {
  const key = userKeyOf(player);
  pendingInvites.delete(key);
  const party = partiesByUser.get(key);
  if (!party) return false;
  for (const m of party.members) {
    partiesByUser.delete(userKeyOf(m));
    if (!silent && m !== player) {
      tell(m, "<col=ff7000>[Echo Duo]</col> " + usernameOf(player) + " left your Duo Echo party.");
    }
  }
  if (!silent) tell(player, "<col=ff7000>[Echo Duo]</col> You left your Duo Echo party.");
  return true;
}

function invitePartner(inviter, target) {
  if (!isEnabled()) {
    tell(inviter, "Duo Echo Bosses are currently disabled.");
    return { ok: false, reason: "disabled" };
  }
  if (!inviter || !target || isBot(inviter) || isBot(target)) return { ok: false, reason: "invalid-player" };
  if (inviter === target || userKeyOf(inviter) === userKeyOf(target)) {
    tell(inviter, "<col=ff0000>[Echo Duo]</col> You cannot invite yourself.");
    return { ok: false, reason: "self" };
  }
  if (partyOf(inviter) || partyOf(target)) {
    tell(inviter, "<col=ff0000>[Echo Duo]</col> Both players must be out of a Duo Echo party first.");
    return { ok: false, reason: "already-in-party" };
  }
  if (activeSessionOf(inviter) || activeSessionOf(target)) {
    tell(inviter, "<col=ff0000>[Echo Duo]</col> Both players must be out of an active Duo Echo fight.");
    return { ok: false, reason: "in-session" };
  }
  const targetKey = userKeyOf(target);
  pendingInvites.set(targetKey, {
    fromPlayer: inviter,
    fromKey: userKeyOf(inviter),
    fromName: usernameOf(inviter),
    expiresAt: nowFn() + INVITE_TTL_MS,
  });
  tell(inviter, "<col=00ffff>[Echo Duo]</col> Sent a Duo Echo invite to " + usernameOf(target) + ".");
  tell(target, "<col=00ffff>[Echo Duo]</col> " + usernameOf(inviter) + " invited you to a Duo Echo Boss fight! Type <col=ffff00>::echoduo accept</col> or <col=ffff00>::echoduo decline</col>.");
  return { ok: true };
}

function acceptInvite(target) {
  const targetKey = userKeyOf(target);
  const inv = pendingInvites.get(targetKey);
  if (!inv) {
    tell(target, "<col=ff0000>[Echo Duo]</col> You have no pending Duo Echo invite.");
    return { ok: false, reason: "no-invite" };
  }
  pendingInvites.delete(targetKey);
  if (nowFn() > inv.expiresAt) {
    tell(target, "<col=ff0000>[Echo Duo]</col> That Duo Echo invite expired.");
    return { ok: false, reason: "expired" };
  }
  const leader = inv.fromPlayer;
  if (!leader || partyOf(leader) || partyOf(target) || activeSessionOf(leader) || activeSessionOf(target)) {
    tell(target, "<col=ff0000>[Echo Duo]</col> That invite is no longer valid.");
    return { ok: false, reason: "invalid" };
  }
  const party = { leaderKey: inv.fromKey, members: [leader, target] };
  partiesByUser.set(inv.fromKey, party);
  partiesByUser.set(targetKey, party);
  tell(leader, "<col=00cc66>[Echo Duo]</col> " + usernameOf(target) + " joined your Duo Echo party! Start with <col=ffff00>::echoduo start <boss></col> (each player spends 1 Echo orb).");
  tell(target, "<col=00cc66>[Echo Duo]</col> Joined " + inv.fromName + "'s Duo Echo party! Waiting for the leader to start.");
  return { ok: true, party };
}

function declineInvite(target) {
  const targetKey = userKeyOf(target);
  const inv = pendingInvites.get(targetKey);
  if (!inv) {
    tell(target, "<col=ff0000>[Echo Duo]</col> You have no pending Duo Echo invite.");
    return { ok: false, reason: "no-invite" };
  }
  pendingInvites.delete(targetKey);
  tell(target, "<col=ff7000>[Echo Duo]</col> Declined " + inv.fromName + "'s Duo Echo invite.");
  tell(inv.fromPlayer, "<col=ff7000>[Echo Duo]</col> " + usernameOf(target) + " declined your Duo Echo invite.");
  return { ok: true };
}

function cleanupSession(session, { refundLeaderOrb = false, movePartnerOut = true } = {}) {
  if (!session || session.ended) return;
  session.ended = true;
  activeSessionsByUser.delete(userKeyOf(session.leader));
  activeSessionsByUser.delete(userKeyOf(session.partner));

  if (refundLeaderOrb && session.leaderOrbClaimed && !session.started) {
    try { session.leader?.getInventory?.()?.add?.(ValEcho.UNIVERSAL_ECHO_ORB_ID, 1); } catch { /* mock */ }
    tell(session.leader, "<col=ff7000>[Echo Duo]</col> Encounter did not start — your Echo orb was refunded.");
  }

  if (movePartnerOut && session.partnerJoined && session.partner) {
    const partner = session.partner;
    const partnerArea = partner.getPrivateArea?.();
    if (!session.area || partnerArea === session.area) {
      const home = locationOf(RETURN_TILE.x, RETURN_TILE.y, RETURN_TILE.z);
      try { session.area?.leave?.(partner, false); } catch { /* mock */ }
      try { session.area?.remove?.(partner); } catch { /* mock */ }
      try { partner.getCombat?.()?.reset?.(); } catch { /* mock */ }
      try { partner.moveTo?.(home); } catch { /* mock */ }
    }
  }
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
    tell(leader, "<col=ff0000>[Echo Duo]</col> Unknown Echo boss. Try: kbd, cerberus, kq, thermy, gg, dks, amoxliatl, hespori (Hunllef/Gauntlet is solo-only).");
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

  const leaderOrbsBefore = Number(p1.getInventory?.()?.getAmount?.(ValEcho.UNIVERSAL_ECHO_ORB_ID) ??
    (p1.getInventory?.()?.contains?.(ValEcho.UNIVERSAL_ECHO_ORB_ID) ? 1 : 0));

  const session = {
    id: ++sessionSerial,
    bossKey: bossDef.key,
    bossDef,
    leader: p1,
    partner: p2,
    players: [p1, p2],
    area: null,
    npcs: new Set(),
    scaledNpcs: new WeakSet(),
    token: null,
    leaderOrbClaimed: false,
    partnerJoined: false,
    partnerCreditedTokens: new Set(),
    started: false,
    ended: false,
    startedAt: nowFn(),
  };

  activeSessionsByUser.set(userKeyOf(p1), session);
  activeSessionsByUser.set(userKeyOf(p2), session);

  const request = { player: p1, boss: bossDef.key, handled: false, direct: true, duo: true };
  try {
    if (hooks.startEcho) {
      hooks.startEcho(request, session);
    } else {
      api?.emitCustomEvent?.("echo-boss:start", request);
    }
  } catch {
    request.handled = false;
  }

  const leaderOrbsAfter = Number(p1.getInventory?.()?.getAmount?.(ValEcho.UNIVERSAL_ECHO_ORB_ID) ??
    (p1.getInventory?.()?.contains?.(ValEcho.UNIVERSAL_ECHO_ORB_ID) ? 1 : 0));
  if (leaderOrbsAfter < leaderOrbsBefore) {
    session.leaderOrbClaimed = true;
  }

  // If the real Echo boss controller did not handle or did not claim/start a session (e.g., Cerberus winch check, Slayer level, quest req),
  // clean up WITHOUT losing any orbs and keep the party intact.
  const claimedOrStarted = session.started || session.leaderOrbClaimed || Boolean(session.token) || Boolean(p1.getPrivateArea?.());
  if (!request.handled || !claimedOrStarted) {
    cleanupSession(session, { refundLeaderOrb: true, movePartnerOut: false });
    if (!request.handled) {
      tell(leader, "<col=ff0000>[Echo Duo]</col> Could not start " + bossDef.name + " (no orbs were consumed).");
    } else if (bossDef.requiresWinch) {
      tell(leader, "<col=ff7000>[Echo Duo]</col> Stand beside a Cerberus Iron Winch to start Duo Echo Cerberus (no orbs were consumed).");
    }
    return { ok: false, reason: "start-failed" };
  }

  // Disband lobby party once the real Echo encounter is underway
  partiesByUser.delete(userKeyOf(p1));
  partiesByUser.delete(userKeyOf(p2));

  return { ok: true, session };
}

function onEchoClaim(event) {
  if (!isEnabled() || !event?.player || !event.token) return;
  const session = activeSessionOf(event.player);
  if (!session || session.ended || session.leader !== event.player || session.bossKey !== event.boss) return;
  session.token = event.token;
  session.leaderOrbClaimed = true;
}

function onEchoConfigure(event) {
  if (!isEnabled() || !event?.configured || !event.npc || !event.player) return;
  const session = activeSessionOf(event.player);
  if (!session || session.ended || session.leader !== event.player || session.bossKey !== event.boss) return;

  // Scale every configured Echo actor's HP by 1.65x (once per NPC instance)
  if (!session.scaledNpcs.has(event.npc)) {
    session.scaledNpcs.add(event.npc);
    session.npcs.add(event.npc);
    const baseHp = Number(event.npc.getMaxHitpoints?.() ?? event.npc.getHitpoints?.() ?? 0);
    if (baseHp > 0) {
      const scaledHp = Math.max(1, Math.round(baseHp * DUO_HP_MULTIPLIER));
      try { event.npc.setMaxHitpoints?.(scaledHp); } catch { /* mock */ }
      try { event.npc.setHitpoints?.(scaledHp); } catch { /* mock */ }
    }
  }

  // Pull partner into the leader's REAL Echo PrivateArea and consume partner's 1 Echo orb
  if (!session.partnerJoined) {
    const p1 = session.leader;
    const p2 = session.partner;
    const area = p1.getPrivateArea?.() ?? event.npc.getPrivateArea?.() ?? null;
    session.area = area;
    session.started = true;
    if (p2 && !isBot(p2) && p2.isRegistered?.() !== false && (p2.getHitpoints?.() ?? 1) > 0) {
      const inv = p2.getInventory?.();
      if (inv?.contains?.(ValEcho.UNIVERSAL_ECHO_ORB_ID)) {
        inv.delete(ValEcho.UNIVERSAL_ECHO_ORB_ID, 1);
        session.partnerJoined = true;
        const dest = p1.getLocation?.()?.clone?.() ?? p1.getLocation?.();
        try {
          if (area) {
            if (typeof area.enter === "function") area.enter(p2);
            else if (typeof area.add === "function") area.add(p2);
          }
        } catch { /* mock */ }
        if (dest) {
          try { p2.moveTo?.(dest); } catch { /* mock */ }
        }
        tell(p1, "<col=00ffff>[Echo Duo]</col> " + usernameOf(p2) + " joined your real " + session.bossDef.name + " encounter (boss HP scaled " + DUO_HP_MULTIPLIER + "x)!");
        tell(p2, "<col=00ffff>[Echo Duo]</col> Joined Duo " + session.bossDef.name + " (1 Echo orb spent, boss HP scaled " + DUO_HP_MULTIPLIER + "x). You will receive your own full Echo reward roll!");
      } else {
        tell(p1, "<col=ff7000>[Echo Duo]</col> " + usernameOf(p2) + " no longer has an Echo orb — continuing solo.");
      }
    }
  }
}

function onEchoCredited(event) {
  if (!isEnabled() || !event?.player || event.duo === true) return;
  const session = activeSessionOf(event.player);
  if (!session || session.ended || session.leader !== event.player || session.bossKey !== event.boss) return;
  if (!session.partnerJoined || !session.partner) return;

  const creditKey = String(event.token ?? session.id);
  if (session.partnerCreditedTokens.has(creditKey)) return;
  session.partnerCreditedTokens.add(creditKey);

  const p2 = session.partner;
  const partnerAlive = p2 && !isBot(p2) && p2.isRegistered?.() !== false && (p2.getHitpoints?.() ?? 1) > 0;
  const sameArea = !session.area || p2.getPrivateArea?.() === session.area;
  if (!partnerAlive || !sameArea) return;

  // Give partner the EXACT same full Echo rewards as solo Echo:
  // 1) Loot.EchoBosses.complete (real Echo equipment + dry-streak protection)
  // 2) echo-boss:credited (10M GP, 1/10 BMB, 1/50 Echo kit, Blood Torva milestone, titles)
  if (hooks.creditPlayer) {
    hooks.creditPlayer(p2, session.bossKey, session);
  } else {
    let killCount = 1;
    try {
      const Loot = hooks.completeEchoLoot
        ? { complete: hooks.completeEchoLoot }
        : require("../modes/echobosses/Loot.EchoBosses");
      const lootRes = Loot.complete({
        player: p2,
        boss: session.bossKey,
        npcs: [...session.npcs],
        location: p2.getLocation?.(),
        privateArea: session.area,
      });
      if (lootRes?.killCount) killCount = lootRes.killCount;
    } catch { /* mock */ }
    api?.emitCustomEvent?.("echo-boss:credited", {
      player: p2,
      boss: session.bossKey,
      token: "duo-" + creditKey + "-" + userKeyOf(p2),
      duo: true,
      killCount,
      ticks: event.ticks ?? Math.max(1, Math.round((nowFn() - session.startedAt) / 600)),
    });
  }
  tell(p2, "<col=00cc66>[Echo Duo]</col> Duo " + session.bossDef.name + " defeated! Your personal Echo equipment & reward rolls have been credited.");
}

function onEchoRelease(event) {
  if (!event?.player) return;
  const session = activeSessionOf(event.player);
  if (!session || session.ended || session.leader !== event.player) return;
  cleanupSession(session, { refundLeaderOrb: !session.started, movePartnerOut: true });
}

function leaveSession(player, reason = "leave") {
  const session = activeSessionOf(player);
  if (!session || session.ended) return false;
  if (player === session.leader) {
    cleanupSession(session, { refundLeaderOrb: false, movePartnerOut: true });
    return true;
  }
  // Partner leaving mid-fight: move partner out safely; leader can finish solo
  activeSessionsByUser.delete(userKeyOf(player));
  session.partnerJoined = false;
  const home = locationOf(RETURN_TILE.x, RETURN_TILE.y, RETURN_TILE.z);
  try { session.area?.leave?.(player, reason === "logout" || reason === "disconnect"); } catch { /* mock */ }
  try { session.area?.remove?.(player); } catch { /* mock */ }
  if (reason === "logout" || reason === "disconnect") {
    try { player.setLocation?.(home); } catch { /* mock */ }
  } else {
    try { player.getCombat?.()?.reset?.(); } catch { /* mock */ }
    try { player.moveTo?.(home); } catch { /* mock */ }
  }
  tell(session.leader, "<col=ff7000>[Echo Duo]</col> " + usernameOf(player) + " left the fight (" + reason + "). You can still finish the boss!");
  return true;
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
    if (!leaveSession(player, "leave")) leaveParty(player);
    return true;
  }
  if (sub === "start") {
    startDuoEcho(player, parts.slice(2).join(" "));
    return true;
  }
  tell(player, "<col=00ffff>=== Duo Echo Bosses (::echoduo) ===</col>");
  tell(player, "Commands: ::echoduo invite <player> | ::echoduo accept | ::echoduo decline | ::echoduo start <boss> | ::echoduo leave");
  tell(player, "Bosses: kbd, cerberus, kq, thermy, gg, dks, amoxliatl, hespori (each player spends 1 Echo orb & gets full solo-equivalent Echo rewards; 1.65x HP; Gauntlet/Hunllef is solo-only).");
  return true;
}

module.exports = {
  name: "ValDuoEchoBosses",
  description: "Duo Echo Bosses (::echoduo) running real Echo boss encounters with 1.65x HP scaling, safe orb handling, and full per-player Echo rewards.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Duo Echo Bosses",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Allows 2 players to fight real Echo boss encounters together via ::echoduo (each spends 1 Echo orb and gets full solo-equivalent Echo equipment & bonus rolls; 1.65x boss HP).",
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
    onEchoClaim,
    onEchoConfigure,
    onEchoCredited,
    onEchoRelease,
    resetState() {
      for (const s of new Set(activeSessionsByUser.values())) cleanupSession(s, { refundLeaderOrb: false, movePartnerOut: false });
      activeSessionsByUser.clear();
      partiesByUser.clear();
      pendingInvites.clear();
      sessionSerial = 0;
      hooks.startEcho = null;
      hooks.completeEchoLoot = null;
      hooks.creditPlayer = null;
      nowFn = () => Date.now();
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi?.core ?? null;
    pluginApi.registerCommand("echoduo", handleCommand, undefined, "Duo Echo Bosses (invite/accept/start/leave)");
    pluginApi.onCustomEvent("echo-boss:claim", onEchoClaim);
    pluginApi.onCustomEvent("echo-boss:configure", onEchoConfigure);
    pluginApi.onCustomEvent("echo-boss:credited", onEchoCredited);
    pluginApi.onCustomEvent("echo-boss:release", onEchoRelease);
    pluginApi.onPlayerDeath(({ player }) => leaveSession(player, "death"));
    pluginApi.onPlayerLogout(({ player }) => { leaveParty(player, { silent: false }); leaveSession(player, "logout"); });
    pluginApi.onPlayerDisconnect(({ player }) => { leaveParty(player, { silent: false }); leaveSession(player, "disconnect"); });
    pluginApi.onServerShutdown(() => {
      for (const s of new Set(activeSessionsByUser.values())) cleanupSession(s, { refundLeaderOrb: false, movePartnerOut: false });
    });
  },
};
