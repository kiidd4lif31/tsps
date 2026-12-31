"use strict";

const { dying: valEntityIsDying } = require("./ValDyingCheckFix.plugin");

/**
 * Val (Idea 7): One Teammate Revive per Fight in Group Boss Rush & Tombs of Amascut (ToA).
 *
 * - Living teammate stands within 2 tiles of a downed Boss Rush teammate or ToA ghost and uses ::revive.
 * - Plays Heal Other animation (4411) + graphic (736) and channels for 5 ticks (3 seconds).
 * - Revives the fallen teammate at 50% HP (and 50% Prayer in Boss Rush), strictly once per wave/room.
 * - CoX already respawns players inside the raid automatically; ToB jails sit behind room bars and
 *   release() returns non-Verzik players outside the fight barrier, so both are safely skipped.
 *
 * Switch "Val:teammateRevive": unset in world.json; ON live outside node --test, OFF under node --test;
 * explicit boolean wins.
 */

const SWITCH = "Val:teammateRevive";
const REVIVE_ANIM = 4411;   // OSRS Heal Other
const REVIVE_GFX = 736;     // OSRS Heal Other target graphic
const REVIVE_SOUND = 2895;  // Lunar Heal Other sound
const CHANNEL_TICKS = 5;    // 3.0 seconds
const MAX_DISTANCE = 2;
const REVIVE_HP_RATIO = 0.5;

let api = null;
let core = null;
const activeChannels = new Set();

const hooks = {
  scheduleTask: null,
  getToaRaidOf: null,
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
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function getCore() {
  if (core) return core;
  if (api?.core) return api.core;
  return pluginManager()?.getCoreApi?.() ?? null;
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

function tileDistance(a, b) {
  const la = a?.getLocation?.();
  const lb = b?.getLocation?.();
  if (!la || !lb) return Infinity;
  if ((la.getZ?.() ?? 0) !== (lb.getZ?.() ?? 0)) return Infinity;
  return Math.max(Math.abs(la.getX() - lb.getX()), Math.abs(la.getY() - lb.getY()));
}

function scheduleTicks(ticks, fn) {
  if (hooks.scheduleTask) {
    hooks.scheduleTask(ticks, fn);
    return;
  }
  const c = getCore();
  if (c?.Task && c?.TaskManager?.submit) {
    const ReviveTask = class extends c.Task {
      constructor() { super(Math.max(1, ticks), false); }
      execute() {
        try { fn(); } finally { this.stop(); }
      }
    };
    c.TaskManager.submit(new ReviveTask());
    return;
  }
  const t = setTimeout(fn, Math.max(1, ticks) * 600);
  if (typeof t.unref === "function") t.unref();
}

function playReviveVisuals(caster, target) {
  const c = getCore();
  try { caster?.performAnimation?.(c?.Animation ? new c.Animation(REVIVE_ANIM) : { id: REVIVE_ANIM }); } catch { /* mock */ }
  try { target?.performGraphic?.(c?.Graphic ? new c.Graphic(REVIVE_GFX) : { id: REVIVE_GFX }); } catch { /* mock */ }
  try { caster?.getPacketSender?.()?.sendSoundEffect?.(REVIVE_SOUND, 1, 0); } catch { /* mock */ }
  try { target?.getPacketSender?.()?.sendSoundEffect?.(REVIVE_SOUND, 1, 0); } catch { /* mock */ }
}

function findBossRushDownedTarget(caster) {
  let BossRush = null;
  try { BossRush = require("./ValBossRush.plugin"); } catch { return null; }
  const run = BossRush?.activeRunOf?.(caster);
  if (!run || run.ended || run.phase !== "fighting") return null;
  if (run.downedUsers?.has(userKeyOf(caster))) return { error: "You cannot revive while downed." };
  if (run.reviveUsedThisWave) return { error: "Your team already used its 1 revive for this wave." };
  if (!run.downedUsers || run.downedUsers.size === 0) return { error: "No teammate is downed right now." };

  let nearest = null;
  let bestDist = Infinity;
  for (const entry of run.downedUsers.values()) {
    if (!entry?.player || entry.player === caster) continue;
    const d = tileDistance(caster, entry.player);
    if (d < bestDist) {
      bestDist = d;
      nearest = entry.player;
    }
  }
  if (!nearest || bestDist > MAX_DISTANCE) {
    return { error: "Stand within " + MAX_DISTANCE + " tiles of your downed teammate to revive them." };
  }
  return { mode: "boss-rush", BossRush, run, target: nearest };
}

function getToaRaidOf(player) {
  if (hooks.getToaRaidOf) return hooks.getToaRaidOf(player);
  try {
    const ToaState = require("../minigames/toa/RaidState.TombsOfAmascut");
    return ToaState?.raidOf?.(player) ?? null;
  } catch {
    return null;
  }
}

function findToaGhostTarget(caster) {
  const raid = getToaRaidOf(caster);
  if (!raid || raid.over) return null;
  const casterMember = raid.member?.(caster);
  if (!casterMember || casterMember.ghost) return { error: "Ghosts cannot revive teammates." };
  const room = raid.roomFor?.(caster);
  if (!room || !room.isStarted?.()) return { error: "Revive can only be used during an active ToA encounter." };
  if (room.__valReviveUsed) return { error: "Your party already used its 1 revive in this ToA room." };

  const roomPlayers = room.roomPlayers?.() ?? [...(raid.players ?? [])];
  let nearest = null;
  let bestDist = Infinity;
  for (const p of roomPlayers) {
    if (!p || p === caster) continue;
    if (!raid.member?.(p)?.ghost) continue;
    const d = tileDistance(caster, p);
    if (d < bestDist) {
      bestDist = d;
      nearest = p;
    }
  }
  if (!nearest) return { error: "No fallen ghost teammate is nearby in this ToA room." };
  if (bestDist > MAX_DISTANCE) {
    return { error: "Stand within " + MAX_DISTANCE + " tiles of " + usernameOf(nearest) + "'s ghost to revive them." };
  }
  return { mode: "toa", raid, room, target: nearest };
}

function startRevive(caster) {
  if (!isEnabled()) {
    tell(caster, "Teammate revive is currently disabled on this world.");
    return { ok: false, reason: "disabled" };
  }
  if (!caster || valEntityIsDying(caster) || (caster.getHitpoints?.() ?? 1) <= 0) {
    return { ok: false, reason: "caster-dead" };
  }
  const key = userKeyOf(caster);
  if (activeChannels.has(key)) {
    tell(caster, "<col=ff7000>[Revive]</col> You are already channeling a revive.");
    return { ok: false, reason: "already-channeling" };
  }

  const found = findBossRushDownedTarget(caster) ?? findToaGhostTarget(caster);
  if (!found) {
    tell(caster, "<col=ff7000>[Revive]</col> You can only use ::revive beside a fallen teammate in group Boss Rush or ToA.");
    return { ok: false, reason: "no-context" };
  }
  if (found.error) {
    tell(caster, "<col=ff0000>[Revive]</col> " + found.error);
    return { ok: false, reason: "invalid-target", error: found.error };
  }

  const { mode, target } = found;
  activeChannels.add(key);
  playReviveVisuals(caster, target);
  tell(caster, "<col=00ffff>[Revive]</col> Channeling revive on " + usernameOf(target) + " (3s — stay within " + MAX_DISTANCE + " tiles)...");
  tell(target, "<col=00ffff>[Revive]</col> " + usernameOf(caster) + " is reviving you...");

  scheduleTicks(CHANNEL_TICKS, () => {
    activeChannels.delete(key);
    if (!isEnabled() || valEntityIsDying(caster) || (caster.getHitpoints?.() ?? 1) <= 0) return;
    if (tileDistance(caster, target) > MAX_DISTANCE) {
      tell(caster, "<col=ff0000>[Revive]</col> Revive cancelled — moved too far from " + usernameOf(target) + ".");
      return;
    }

    if (mode === "boss-rush") {
      const { BossRush, run } = found;
      if (run.ended || run.phase !== "fighting" || run.reviveUsedThisWave) return;
      if (!run.downedUsers?.has(userKeyOf(target))) return;
      run.reviveUsedThisWave = true;
      BossRush.reviveDownedBossRushPlayer(run, target, REVIVE_HP_RATIO);
      playReviveVisuals(caster, target);
      for (const p of run.players) {
        tell(p, "<col=00cc66>[Boss Rush Revive]</col> " + usernameOf(caster) + " revived " + usernameOf(target) + "! (1/1 wave revive used)");
      }
      return;
    }

    if (mode === "toa") {
      const { raid, room } = found;
      if (raid.over || room.__valReviveUsed || !raid.member?.(target)?.ghost) return;
      room.__valReviveUsed = true;
      raid.revive(target);
      try {
        const Skill = getCore()?.Skill;
        const sm = target.getSkillManager?.();
        if (Skill?.HITPOINTS && sm) {
          const maxHp = Number(sm.getMaxLevel?.(Skill.HITPOINTS) ?? 99);
          const halfHp = Math.max(1, Math.round(maxHp * REVIVE_HP_RATIO));
          if (typeof target.setHitpoints === "function") target.setHitpoints(halfHp);
          sm.setCurrentLevel?.(Skill.HITPOINTS, halfHp, true);
        }
        if (typeof room.inChallenge === "function" && !room.inChallenge(target)) {
          const casterLoc = caster.getLocation?.();
          if (casterLoc) target.moveTo?.(casterLoc.clone?.() ?? casterLoc);
        }
        raid.refreshHudStates?.();
      } catch { /* mock */ }
      playReviveVisuals(caster, target);
      tell(target, "<col=00cc66>[ToA Revive]</col> " + usernameOf(caster) + " revived you at 50% HP!");
      for (const p of room.roomPlayers?.() ?? []) {
        tell(p, "<col=00cc66>[ToA Revive]</col> " + usernameOf(caster) + " revived " + usernameOf(target) + "! (1/1 room revive used)");
      }
    }
  });

  return { ok: true, mode, target };
}

module.exports = {
  name: "ValTeammateRevive",
  description: "Allows one teammate revive per fight (3s channel, 50% HP) in group Boss Rush and Tombs of Amascut (::revive).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Teammate Revive (Group Boss Rush & ToA)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Allows living teammates to revive one fallen player per fight via ::revive (3s channel, 50% HP) in group Boss Rush and ToA.",
    },
  },
  SWITCH,
  REVIVE_ANIM,
  REVIVE_GFX,
  CHANNEL_TICKS,
  MAX_DISTANCE,
  REVIVE_HP_RATIO,
  isEnabled,
  startRevive,
  _test: {
    attach(pluginApi) {
      api = pluginApi;
      core = pluginApi?.core ?? null;
    },
    setHooks(next) { Object.assign(hooks, next); },
    resetState() {
      activeChannels.clear();
      hooks.scheduleTask = null;
      hooks.getToaRaidOf = null;
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi?.core ?? null;
    pluginApi.registerCommand("revive", (event) => {
      if (event && typeof event === "object") event.handled = true;
      startRevive(event?.player);
      return true;
    });
    const clearChannel = ({ player }) => { if (player) activeChannels.delete(userKeyOf(player)); };
    pluginApi.onPlayerLogout?.(clearChannel);
    pluginApi.onPlayerDisconnect?.(clearChannel);
    pluginApi.onPlayerDeath?.(clearChannel);
  },
};
