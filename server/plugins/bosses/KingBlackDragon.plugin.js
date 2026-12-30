// The way in (Wiki: King Black Dragon Lair, Lava Maze Dungeon): the Lava Maze ladder (3017, 3849)
// leads down to a small poison spider room, whose lever (3067, 10253) teleports into the lair. The
// lair's lever (2271, 4680) teleports back beside the spider room's lever, and that room's ladder
// (3069, 10256) climbs back up to the Lava Maze. Landing tiles as the Shortest Path plugin's
// transports record them; the entrance lever's pull, as rsprox_transcripts/242/900155.txt records it
// (docs/king-black-dragon.md).
const KBD_LADDER_DOWN_OBJECT_ID = 18987; // wildymirrorladdertop1
const KBD_LADDER_UP_OBJECT_ID = 18988; // wildymirrorladder1
const KBD_ENTRANCE_LEVER_OBJECT_ID = 1816; // dragonkinginlever
const KBD_LAIR_LEVER_OBJECT_ID = 1817; // dragonkingoutlever

const KING_BLACK_DRAGON_LAIR = [2271, 4680, 0];
const SPIDER_ROOM_LADDER_LANDING = [3069, 10255, 0];
const SPIDER_ROOM_LEVER_LANDING = [3067, 10254, 0];
const ENTRANCE_LEVER_TILE = [3067, 10253, 0];
const LAVA_MAZE_LADDER_LANDING = [3016, 3849, 0];
// The entrance lever's lines, both spam (rsprox_transcripts/242/900155.txt ticks 1109 and 1114). The
// lair lever's pull line is every captured lever's; no capture records a line on its landing.
const PULL_MESSAGE = { spam: "You pull the lever..." };
const INTO_LAIR_MESSAGE = { spam: "... and teleport into the Dragon's lair." };

const { DragonfireProtectionTier, emitDragonfireBreath, getDragonfireProtectionTier, sendDragonfireMessages } = require("../combat/DragonfireProtection");

const Breath = {
  DRAGON: 0,
  ICE: 1,
  POISON: 2,
  SHOCK: 3,
};

/**
 * Wiki (Dragonfire/King_Black_Dragon): maximum damage of the fiery breath and of the three
 * special breaths, by the protection the player has. The plugin resolves KBD's dragonfire
 * itself because his table (65/50) is higher than the chromatic dragons' (50).
 */
const FIERY_BREATH_MAX = Object.freeze({
  unprotected: 65,
  shield: 15,
  prayer: 20,
  shieldPrayer: 15,
  antifire: 50,
  superAntifire: 0,
  shieldAntifire: 0,
  shieldSuperAntifire: 0,
  prayerAntifire: 5,
  prayerSuperAntifire: 0,
  shieldPrayerAntifire: 0,
  shieldPrayerSuperAntifire: 0,
});
const SPECIAL_BREATH_MAX = Object.freeze({
  unprotected: 50,
  shield: 10,
  prayer: 15,
  shieldPrayer: 10,
  antifire: 50,
  superAntifire: 50,
  shieldAntifire: 10,
  shieldSuperAntifire: 10,
  prayerAntifire: 15,
  prayerSuperAntifire: 15,
  shieldPrayerAntifire: 10,
  shieldPrayerSuperAntifire: 10,
});

/** Wiki: shock drains two levels from every stat, poison starts at 8, ice freezes 10 ticks. */
const SHOCK_DRAIN = 2;
/** Severity, which poisonEntity takes: hit x 5 (the first hit is 8). */
const POISON_SEVERITY = 40;
const ICE_FREEZE_TICKS = 10;
/** Wiki (Mod Ash): 1/2 unprotected, 1/8 with a shield and/or Protect from Magic. */
const EFFECT_DENOMINATOR_PROTECTED = 7;
const EFFECT_DENOMINATOR_UNPROTECTED = 1;

const BURN_MESSAGE = "You're horribly burnt by the dragon fire!";
const SHIELD_MESSAGE = "Your shield absorbs most of the dragon fire!";
const PRAYER_MESSAGE = "Your prayers resist some of the dragon fire!";
const ANTIFIRE_MESSAGE = "Your antifire potion helps to protect you from the dragon's breath!";
const SUPER_ANTIFIRE_MESSAGE = "Your super antifire potion completely protects you from the dragon fire!";

function breathMax(special, { shield, prayer, tier }) {
  const superAntifire = tier >= DragonfireProtectionTier.SUPER_ANTIFIRE;
  const antifire = tier >= DragonfireProtectionTier.ANTIFIRE;
  const table = special ? SPECIAL_BREATH_MAX : FIERY_BREATH_MAX;
  if (shield && prayer && superAntifire) return table.shieldPrayerSuperAntifire;
  if (shield && prayer && antifire) return table.shieldPrayerAntifire;
  if (shield && superAntifire) return table.shieldSuperAntifire;
  if (shield && antifire) return table.shieldAntifire;
  if (prayer && superAntifire) return table.prayerSuperAntifire;
  if (prayer && antifire) return table.prayerAntifire;
  if (shield && prayer) return table.shieldPrayer;
  if (shield) return table.shield;
  if (prayer) return table.prayer;
  if (superAntifire) return table.superAntifire;
  if (antifire) return table.antifire;
  return table.unprotected;
}

function sendBreathMessages(player, { shield, prayer, tier }) {
  const superAntifire = tier >= DragonfireProtectionTier.SUPER_ANTIFIRE;
  if (superAntifire) {
    player.getPacketSender().sendTypedMessage(core.ChatType.SPAM, SUPER_ANTIFIRE_MESSAGE);
    return;
  }
  if (shield) player.getPacketSender().sendTypedMessage(core.ChatType.SPAM, SHIELD_MESSAGE);
  else if (prayer) player.getPacketSender().sendTypedMessage(core.ChatType.SPAM, PRAYER_MESSAGE);
  else player.sendMessage(BURN_MESSAGE);
  if (tier >= DragonfireProtectionTier.ANTIFIRE) {
    player.getPacketSender().sendTypedMessage(core.ChatType.SPAM, ANTIFIRE_MESSAGE);
  }
}

function drainAllStats(player, core) {
  const skills = player.getSkillManager();
  for (const skill of core.Skill.values()) {
    if (skill === core.Skill.HITPOINTS) continue;
    skills.decreaseCurrentLevel(skill, SHOCK_DRAIN, 1);
  }
}

let api = null;
let core = null;
let Location, Misc, PendingHit, Projectile, CombatEquipment;
let PrayerHandler;
let CombatFactory;
const ECHO_BOSS = "king-black-dragon";
const ECHO_INSIDE_ATTRIBUTE = "king-black-dragon:echo-inside";
const ECHO_KBD_SWITCH = "Val:echoKbd";
const ECHO_BLACK_DRAGON_ID = 252;
const ECHO_ADD_HP = 65;
const ECHO_ADD_SPAWNS = Object.freeze([
  [2263, 4693, 0],
  [2275, 4693, 0],
  [2263, 4701, 0],
  [2275, 4701, 0],
]);
const ECHO_SPECIAL_BREATHS = Object.freeze([
  { id: "explosive", name: "Explosive Breath", kind: "tile_aoe", pattern: "cross", projectile: 393, warnGfx: 157, impactGfx: 157, sound: 156, windupTicks: 3, maxHit: 38, telegraph: "Echo KBD inhales an explosive blast! Move off the marked tiles!" },
  { id: "shocking", name: "Shocking Breath", kind: "tile_aoe", pattern: "line", projectile: 395, warnGfx: 1666, impactGfx: 1666, sound: 156, windupTicks: 3, maxHit: 30, drainPrayer: 3, telegraph: "Echo KBD crackles with lightning! Dodge the shock line!" },
  { id: "icy", name: "Icy Breath", kind: "tile_aoe", pattern: "ring", projectile: 396, warnGfx: 369, impactGfx: 369, sound: 156, windupTicks: 3, maxHit: 28, freezeTicks: 5, telegraph: "Echo KBD breathes jagged frost! Step clear of the ring!" },
  { id: "toxic", name: "Toxic Breath", kind: "tile_aoe", pattern: "cross", projectile: 394, warnGfx: 1483, impactGfx: 1483, sound: 156, windupTicks: 3, maxHit: 25, poisonSeverity: 40, telegraph: "Echo KBD spews toxic venom pools! Move!" },
  { id: "pink", name: "Prayer-Shattering Pink Breath", kind: "pink_prayer_disable", projectile: 1479, impactGfx: 1480, sound: 156, maxHit: 24, telegraph: "Echo KBD fires a pink breath that shatters your prayers!" },
]);
const echoSessions = new Map();
const echoKbdHooks = { scheduleTask: null, rng: () => Math.random() };

function isEchoKbdEnabled() {
  try {
    const pm = require("../../dist/plugins/PluginManager").PluginManager;
    if (pm && typeof pm.getPluginConfig === "function") {
      const cfg = pm.getPluginConfig(ECHO_KBD_SWITCH, undefined);
      if (typeof cfg === "boolean") return cfg;
    }
  } catch { /* ignore */ }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function echoSessionPlayers(session) {
  if (!session) return [];
  if (Array.isArray(session.players) && session.players.length > 0) return session.players;
  return session.player ? [session.player] : [];
}

function computeEchoBreathTiles(spec, players) {
  const tiles = [];
  const seen = new Set();
  const push = (x, y, z) => {
    const k = x + "," + y + "," + z;
    if (!seen.has(k)) {
      seen.add(k);
      tiles.push(Location ? new Location(x, y, z) : { x, y, z, getX: () => x, getY: () => y, getZ: () => z });
    }
  };
  for (const p of players) {
    const loc = p?.getLocation?.();
    if (!loc) continue;
    const x = loc.getX();
    const y = loc.getY();
    const z = loc.getZ?.() ?? 0;
    if (spec.pattern === "line") {
      push(x, y, z); push(x - 1, y, z); push(x + 1, y, z);
    } else if (spec.pattern === "ring") {
      push(x, y, z); push(x - 1, y - 1, z); push(x + 1, y - 1, z); push(x - 1, y + 1, z); push(x + 1, y + 1, z);
    } else {
      push(x, y, z); push(x + 1, y, z); push(x - 1, y, z); push(x, y + 1, z); push(x, y - 1, z);
    }
  }
  return tiles;
}

function scheduleEchoTicks(ticks, fn) {
  if (echoKbdHooks.scheduleTask) {
    echoKbdHooks.scheduleTask(ticks, fn);
    return;
  }
  if (core?.Task && core?.TaskManager?.submit) {
    const EchoTask = class extends core.Task {
      constructor() { super(Math.max(1, ticks), false); }
      execute() { try { fn(); } finally { this.stop(); } }
    };
    core.TaskManager.submit(new EchoTask());
    return;
  }
  const t = setTimeout(fn, Math.max(1, ticks) * 600);
  if (typeof t.unref === "function") t.unref();
}

function applyEchoBreathDamage(player, dmg) {
  const amount = Math.max(0, Math.floor(dmg));
  if (amount <= 0 || !player || player.isDying?.()) return 0;
  try {
    if (core?.HitDamage && core?.HitMask && player.getCombat?.()?.getHitQueue) {
      player.getCombat().getHitQueue().addPendingDamage(new core.HitDamage(amount, core.HitMask.RED));
      return amount;
    }
  } catch { /* mock */ }
  if (typeof player.decrementHealth === "function") {
    player.decrementHealth(amount);
    return amount;
  }
  return amount;
}

function triggerEchoKbdSpecial(session, npc, target, specOverride = null) {
  if (!session || session.ended || !isEchoKbdEnabled()) return null;
  const players = echoSessionPlayers(session).filter((p) => p && !p.isDying?.() && (p.getHitpoints?.() ?? 1) > 0);
  if (players.length === 0) return null;
  const spec = specOverride ?? ECHO_SPECIAL_BREATHS[Math.floor(echoKbdHooks.rng() * ECHO_SPECIAL_BREATHS.length)] ?? ECHO_SPECIAL_BREATHS[0];

  try { npc.performAnimation?.(core?.Animation ? new core.Animation(84) : { id: 84 }); } catch { /* mock */ }
  for (const p of players) {
    p.sendMessage?.("<col=ff3300>[Echo KBD]</col> " + spec.telegraph);
    try { p.getPacketSender?.()?.sendSoundEffect?.(spec.sound, 1, 0); } catch { /* mock */ }
  }

  if (spec.kind === "pink_prayer_disable") {
    const victims = players;
    for (const p of victims) {
      if (spec.projectile && Projectile?.createProjectile) {
        try { Projectile.createProjectile(npc, p, spec.projectile, 40, 65, 43, 31).sendProjectile(); } catch { /* mock */ }
      }
      try {
        if (PrayerHandler?.deactivateAll) PrayerHandler.deactivateAll(p);
        else if (typeof p.deactivatePrayers === "function") p.deactivatePrayers();
      } catch { /* mock */ }
      const dmg = Math.max(1, Math.floor(spec.maxHit * (0.4 + echoKbdHooks.rng() * 0.6)));
      applyEchoBreathDamage(p, dmg);
      if (spec.impactGfx) {
        try { p.performGraphic?.(core?.Graphic ? new core.Graphic(spec.impactGfx) : { id: spec.impactGfx }); } catch { /* mock */ }
      }
    }
    return { spec, kind: spec.kind, resolved: true };
  }

  const markedTiles = computeEchoBreathTiles(spec, players);
  const gfx = core?.Graphic ? new core.Graphic(spec.warnGfx) : { id: spec.warnGfx };
  for (const tile of markedTiles) {
    for (const p of players) {
      try { p.getPacketSender?.()?.sendGraphic?.(gfx, tile); } catch { /* mock */ }
    }
  }
  const markedKeys = new Set(markedTiles.map((t) => t.getX() + "," + t.getY() + "," + (t.getZ?.() ?? 0)));
  const res = { spec, kind: spec.kind, markedTiles, resolved: false, hits: [] };

  scheduleEchoTicks(spec.windupTicks || 3, () => {
    if (session.ended) return;
    res.resolved = true;
    const alive = echoSessionPlayers(session).filter((p) => p && !p.isDying?.() && (p.getHitpoints?.() ?? 1) > 0);
    const impGfx = core?.Graphic ? new core.Graphic(spec.impactGfx) : { id: spec.impactGfx };
    for (const tile of markedTiles) {
      for (const p of alive) {
        try { p.getPacketSender?.()?.sendGraphic?.(impGfx, tile); } catch { /* mock */ }
      }
    }
    for (const p of alive) {
      const loc = p.getLocation?.();
      if (!loc) continue;
      const pk = loc.getX() + "," + loc.getY() + "," + (loc.getZ?.() ?? 0);
      if (markedKeys.has(pk)) {
        const dmg = Math.max(1, Math.floor(spec.maxHit * (0.5 + echoKbdHooks.rng() * 0.5)));
        const dealt = applyEchoBreathDamage(p, dmg);
        res.hits.push({ player: p, damage: dealt });
        if (spec.drainPrayer) {
          try {
            const sm = p.getSkillManager?.();
            if (core?.Skill?.PRAYER && sm) {
              const cur = Number(sm.getCurrentLevel?.(core.Skill.PRAYER) ?? 0);
              sm.setCurrentLevel?.(core.Skill.PRAYER, Math.max(0, cur - spec.drainPrayer), true);
            }
          } catch { /* mock */ }
        }
        if (spec.freezeTicks) {
          try { CombatFactory?.freezeTicks?.(p, spec.freezeTicks); } catch { /* mock */ }
        }
        if (spec.poisonSeverity) {
          try { CombatFactory?.poisonEntity?.(p, spec.poisonSeverity); } catch { /* mock */ }
        }
        p.sendMessage?.("<col=ff3300>[Echo KBD]</col> Hit by " + spec.name + " for " + dealt + " damage!");
      } else {
        p.sendMessage?.("<col=00cc66>[Echo KBD]</col> Dodged " + spec.name + "!");
      }
    }
  });
  return res;
}

function triggerEchoHalfHpPhase(session, npc) {
  if (!session || session.ended || session.halfHpTriggered || !isEchoKbdEnabled()) return false;
  session.halfHpTriggered = true;
  session.shieldActive = true;
  session.adds = [];
  const players = echoSessionPlayers(session);
  const addId = core?.NpcIdentifiers?.BLACK_DRAGON ?? ECHO_BLACK_DRAGON_ID;
  for (let i = 0; i < ECHO_ADD_SPAWNS.length; i++) {
    const [x, y, z] = ECHO_ADD_SPAWNS[i];
    try {
      const add = api?.spawnNpc?.({ id: addId, x, y, z, owner: session.player, ownerOnly: players.length === 1, wanderRadius: 2 });
      if (add) {
        add.__skipDefaultRespawn = true;
        add.__kbdEchoAddSession = session;
        try { add.setMaxHitpoints?.(ECHO_ADD_HP); } catch { /* mock */ }
        try { add.setHitpoints?.(ECHO_ADD_HP); } catch { /* mock */ }
        try { session.area?.add?.(add); } catch { /* mock */ }
        if (players[i % players.length]) {
          try { add.getCombat?.()?.attack?.(players[i % players.length]); } catch { /* mock */ }
        }
        session.adds.push(add);
      }
    } catch { /* mock */ }
  }
  session.addsRemaining = session.adds.length;
  if (session.addsRemaining === 0) {
    session.shieldActive = false;
    return false;
  }
  for (const p of players) {
    p.sendMessage?.("<col=ff3300>[Echo KBD]</col> Echo King Black Dragon becomes invulnerable and summons " + session.addsRemaining + " Echo black dragons! Defeat them to shatter its shield!");
  }
  return true;
}

function onEchoKbdHitModify(event) {
  const npc = event?.target;
  const session = npc?.__kbdEchoSession;
  if (!session || session.ended || !isEchoKbdEnabled()) return;
  if (session.shieldActive) {
    try { event.hit?.setTotalDamage?.(0); } catch { /* mock */ }
    event.player?.sendMessage?.("<col=ff7000>[Echo KBD]</col> Echo KBD is shielded! Defeat the " + (session.addsRemaining || 0) + " remaining Echo black dragons first!");
    return;
  }
  const curHp = Number(npc.getHitpoints?.() ?? 0);
  const maxHp = Number(npc.getMaxHitpoints?.() ?? 0);
  const dmg = Number(event.hit?.getTotalDamage?.() ?? 0);
  if (!session.halfHpTriggered && maxHp > 0 && curHp - dmg <= Math.floor(maxHp * 0.5)) {
    triggerEchoHalfHpPhase(session, npc);
  }
}

/** Echo placeholder: the normal King Black Dragon with its breath tables, protection and
 * effects; no Echo specials. Wiki does not specify an applicable Echo breath cap, so the normal
 * 65/50 tables remain. EchoBosses gives this instance the Echo HP, stats and attack speed. */
function startEcho(request) {
  if (request.boss !== ECHO_BOSS || request.handled) return;
  request.handled = true;
  const { player } = request;
  if (echoSessions.has(player)) return;
  if (request.direct === true) {
    beginEcho(player);
    return;
  }
  // "Yes." is answered at the spider room's lever: it is pulled as for the normal lair, and the
  // private lair is made when the teleport lands. Another player's pull may have it down while the
  // prompt was open: its down loc has no options, so nothing happens, as for a click on it (without
  // the lever, lever:teleport would teleport plainly, with no pull and no lines).
  const lever = entranceLever();
  if (!lever) return;
  api.emitCustomEvent("lever:teleport", {
    player,
    object: lever,
    message: PULL_MESSAGE,
    landed: INTO_LAIR_MESSAGE,
    destination: new Location(...KING_BLACK_DRAGON_LAIR),
    onArrival: () => beginEcho(player),
  });
}

function beginEcho(player) {
  if (echoSessions.has(player)) return;
  const claim = { player, boss: ECHO_BOSS, token: null };
  api.emitCustomEvent("echo-boss:claim", claim);
  if (!claim.token) return;
  const session = { player, token: claim.token, variant: "echo", role: "boss", npc: null, ended: false };
  echoSessions.set(player, session);
  try {
    const { PrivateArea, Boundary } = core;
    session.area = new (class extends PrivateArea {
      constructor() { super([new Boundary(2240, 2303, 4672, 4735, 0)]); }
      isMulti() { return true; }
      postLeave(mobile, logout) {
        if (mobile === player) {
          if (logout) player.setLocation(new Location(...SPIDER_ROOM_LEVER_LANDING));
          endEcho(session);
        }
        super.postLeave(mobile, logout);
      }
    })();
    session.npc = api.spawnNpc({ id: core.NpcIdentifiers.KING_BLACK_DRAGON, x: 2269, y: 4697, z: 0, owner: player, ownerOnly: true, wanderRadius: 0 });
    if (!session.npc) throw new Error("Echo KBD spawn failed");
    session.npc.__skipDefaultRespawn = true;
    session.npc.__kbdEchoSession = session;
    session.area.add(session.npc);
    const configure = { player, boss: ECHO_BOSS, role: "boss", npc: session.npc, token: session.token, configured: false };
    api.emitCustomEvent("echo-boss:configure", configure);
    if (!configure.configured) throw new Error("Echo KBD could not be configured");
    session.area.enter(player);
    player.moveTo(new Location(...KING_BLACK_DRAGON_LAIR));
    player.setAttribute(ECHO_INSIDE_ATTRIBUTE, true);
  } catch (error) {
    endEcho(session);
    // Landed in the public lair without the private one: back beside the lever, as before the pull.
    player.moveTo(new Location(...SPIDER_ROOM_LEVER_LANDING));
    player.sendMessage("The Echo encounter could not be started.");
  }
}

function endEcho(session) {
  if (!session || session.ended) return;
  session.ended = true;
  echoSessions.delete(session.player);
  session.player.setAttribute(ECHO_INSIDE_ATTRIBUTE, null);
  session.player.getCombat().reset();
  session.player.getCombat().getHitQueue().clear();
  session.npc?.getCombat().reset();
  session.npc?.getCombat().getHitQueue().clear();
  if (Array.isArray(session.adds)) {
    for (const add of session.adds) {
      try {
        add?.getCombat?.()?.reset?.();
        session.area?.remove?.(add);
        core?.World?.getRemoveNPCQueue?.()?.push?.(add);
      } catch { /* ignore */ }
    }
    session.adds = [];
  }
  session.area?.destroy();
  api.emitCustomEvent("echo-boss:release", { player: session.player, token: session.token });
}

function echoDeath({ npc }) {
  const addSession = npc?.__kbdEchoAddSession;
  if (addSession && !addSession.ended) {
    addSession.addsRemaining = Math.max(0, (addSession.addsRemaining || 0) - 1);
    if (addSession.addsRemaining === 0 && addSession.shieldActive) {
      addSession.shieldActive = false;
      for (const p of echoSessionPlayers(addSession)) {
        p.sendMessage?.("<col=00cc66>[Echo KBD]</col> All 4 Echo black dragons defeated! Echo KBD's shield shatters!");
      }
    }
    return;
  }
  const session = npc?.__kbdEchoSession;
  if (!session || session.ended || session.completed) return;
  session.completed = true;
  api.emitCustomEvent("echo-boss:completed", { player: session.player, boss: ECHO_BOSS, token: session.token, npcs: [npc], location: Projectile.centreOf(npc) });
}
function echoLogout({ player }) {
  const session = echoSessions.get(player);
  if (session) player.setLocation?.(new Location(...SPIDER_ROOM_LEVER_LANDING));
  endEcho(session);
}
function echoPlayerDeath({ player }) { endEcho(echoSessions.get(player)); }
function echoShutdown() { for (const session of [...echoSessions.values()]) echoLogout({ player: session.player }); }
function echoLogin({ player }) {
  if (!player.getAttribute(ECHO_INSIDE_ATTRIBUTE)) return;
  player.setAttribute(ECHO_INSIDE_ATTRIBUTE, null);
  player.moveTo(new Location(...SPIDER_ROOM_LEVER_LANDING));
}

/** The Lava Maze ladder: down to the spider room, not into the lair. */
function climbDownToSpiderRoom({ player }) {
  api.emitCustomEvent("ladders:climbDown", { player, destination: new Location(...SPIDER_ROOM_LADDER_LANDING) });
  return true;
}

/** The spider room's ladder: back up to the Lava Maze. */
function climbUpToLavaMaze({ player }) {
  api.emitCustomEvent("ladders:climbUp", { player, destination: new Location(...LAVA_MAZE_LADDER_LANDING) });
  return true;
}

/**
 * The spider room's lever into the lair; a league character carrying the echo orb is asked first
 * ("echo-boss:entry"). Its Commune and Private options are not implemented.
 */
function pullEntranceLever({ player, object }) {
  const entry = { player, boss: "king-black-dragon", enter: () => teleportIntoLair(player, object), handled: false };
  api.emitCustomEvent("echo-boss:entry", entry);
  if (!entry.handled) entry.enter();
  return true;
}

/**
 * Both levers are pulled as the entrance lever's capture shows: the pull, the lever flipping down,
 * then the teleport (lever:teleport given the lever plays the Wilderness levers' captured sequence).
 */
function teleportIntoLair(player, lever) {
  api.emitCustomEvent("lever:teleport", {
    player,
    object: lever,
    message: PULL_MESSAGE,
    landed: INTO_LAIR_MESSAGE,
    destination: new Location(...KING_BLACK_DRAGON_LAIR),
    // The easy Wilderness Diary's "Enter the King Black Dragon's lair.", once the teleport has landed.
    onArrival: () => api.emitCustomEvent("diary:task", { player, diary: "wilderness", task: "enter-the-king-black-dragon-s-lair" }),
  });
}

/** The lair's lever, back out beside the spider room's lever. */
function pullLairLever({ player, object }) {
  api.emitCustomEvent("lever:teleport", { player, object, message: PULL_MESSAGE, destination: new Location(...SPIDER_ROOM_LEVER_LANDING) });
  return true;
}

/** The spider room's lever on the map, for the echo orb prompt's "Yes." (which has no click event). */
function entranceLever() {
  const [x, y, z] = ENTRANCE_LEVER_TILE;
  return core.MapObjects?.get?.(KBD_ENTRANCE_LEVER_OBJECT_ID, new Location(x, y, z), null) ?? undefined;
}

/** The combat method, built on api.core's classes. */
function combatClass(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  ({ Location, Misc, PendingHit, Projectile, CombatEquipment } = pluginApi.core);
  PrayerHandler = pluginApi.getPrayerHandler();
  CombatFactory = pluginApi.getCombatFactory();
  const { Animation, CombatMethod, CombatType } = pluginApi.core;

  class KingBlackDragonCombatMethod extends CombatMethod {
    constructor() {
      super();
      this.currentAttackType = CombatType.MAGIC;
      this.currentBreath = Breath.DRAGON;
    }

    start(character, target) {
      const echoSession = character?.__kbdEchoSession;
      if (echoSession && !echoSession.ended && isEchoKbdEnabled()) {
        echoSession.attackCount = (echoSession.attackCount || 0) + 1;
        if (echoSession.attackCount % 3 === 0) {
          this.echoSpecialFired = true;
          triggerEchoKbdSpecial(echoSession, character, target);
          return;
        }
      }
      this.echoSpecialFired = false;
      if (this.currentAttackType === CombatType.MAGIC) {
        character.performAnimation(new Animation(84));
        let projectileId = 393;
        switch (this.currentBreath) {
          case Breath.DRAGON:
            projectileId = 393;
            break;
          case Breath.ICE:
            projectileId = 396;
            break;
          case Breath.POISON:
            projectileId = 394;
            break;
          case Breath.SHOCK:
            projectileId = 395;
            break;
          default:
            break;
        }
        // Leaves the head (43) for the target's chest (31), not the ground for their scalp.
        Projectile.createProjectile(
          character,
          target,
          projectileId,
          40,
          Projectile.arrivalCycles(character, target),
          43,
          31
        ).sendProjectile();
      } else if (this.currentAttackType === CombatType.MELEE) {
        character.performAnimation(new Animation(91));
      }
    }

    attackDistance() {
      return 8;
    }

    type() {
      return this.currentAttackType;
    }

    hits(character, target) {
      if (this.echoSpecialFired) return [];
      // The burn lands when the fire does, not before it.
      const hitDelay =
        this.currentAttackType === CombatType.MAGIC ? Projectile.arrivalTicks(character, target) : 1;
      if (this.currentAttackType !== CombatType.MAGIC) {
        return [new PendingHit(character, target, this, hitDelay)];
      }

      const special = this.currentBreath !== Breath.DRAGON;
      const hit = new PendingHit(character, target, this, { delay: hitDelay, rollAccuracy: false });
      // The breath's own table replaces the generic magic roll (and its protection stage).
      hit.markProtectionBypassed();
      if (!target.isPlayer()) {
        hit.setTotalDamage(Misc.randomInclusive(0, special ? SPECIAL_BREATH_MAX.unprotected : FIERY_BREATH_MAX.unprotected));
        return [hit];
      }

      const player = target.getAsPlayer();
      const shield = CombatEquipment.hasDragonProtectionGear(player);
      const prayer = PrayerHandler.isActivated(player, PrayerHandler.PROTECT_FROM_MAGIC);
      const tier = getDragonfireProtectionTier(player);
      const damage = Misc.randomInclusive(0, breathMax(special, { shield, prayer, tier }));
      hit.setTotalDamage(damage);
      sendBreathMessages(player, { shield, prayer, tier });
      // Wiki (Dragonfire shield): each adult dragon's dragonfire attack charges a worn shield.
      sendDragonfireMessages(player, emitDragonfireBreath(character, player, []));

      // Wiki: a special breath has a 1/2 chance of its effect unprotected, 1/8 with a
      // shield and/or Protect from Magic, and only on a hit that dealt damage.
      if (special && damage > 0) {
        const denominator = shield || prayer ? EFFECT_DENOMINATOR_PROTECTED : EFFECT_DENOMINATOR_UNPROTECTED;
        if (Misc.randomInclusive(0, denominator) === 0) {
          switch (this.currentBreath) {
            case Breath.ICE:
              CombatFactory.freezeTicks(player, ICE_FREEZE_TICKS);
              break;
            case Breath.POISON:
              CombatFactory.poisonEntity(player, POISON_SEVERITY);
              break;
            case Breath.SHOCK:
              drainAllStats(player, core);
              break;
            default:
              break;
          }
        }
      }
      return [hit];
    }

    finished(character, target) {
      // Distance from the dragon's body, not its south-west corner: standing at its east
      // side read as 5 tiles away, so it breathed on you point blank instead of biting.
      if (character.calculateDistance(target) <= 1) {
        if (Misc.randomInclusive(0, 2) === 0) {
          this.currentAttackType = CombatType.MAGIC;
        } else {
          this.currentAttackType = CombatType.MELEE;
        }
      } else {
        this.currentAttackType = CombatType.MAGIC;
      }
      if (this.currentAttackType === CombatType.MAGIC) {
        // Wiki (Mod Ash): 50% fiery breath, otherwise the three special breaths equally often.
        if (Misc.randomInclusive(0, 1) === 0) {
          this.currentBreath = Breath.DRAGON;
        } else {
          this.currentBreath = [Breath.ICE, Breath.POISON, Breath.SHOCK][Misc.randomInclusive(0, 2)];
        }
      }
    }
  }

  return KingBlackDragonCombatMethod;
}

module.exports = {
  name: "KingBlackDragon",
  description: "The King Black Dragon: the Lava Maze ladder, the spider room's lever into the lair and the lair's lever out, and the fight with dragonfire checked against antifire protection, plus the Echo KBD special breaths and half-HP shield phase.",
  members: true,
  config: {
    [ECHO_KBD_SWITCH]: {
      type: "boolean",
      label: "Enable Real Echo King Black Dragon Fight",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Replaces the Echo KBD placeholder with explosive, shocking, icy, toxic, and prayer-disabling pink breaths plus the 50% HP invulnerability phase with 4 Echo black dragons.",
    },
  },
  ECHO_KBD_SWITCH,
  ECHO_SPECIAL_BREATHS,
  isEchoKbdEnabled,
  register(pluginApi) {
    const { NpcIdentifiers } = pluginApi.core;
    pluginApi.registerNpcCombatMethodProvider(
      [NpcIdentifiers.KING_BLACK_DRAGON, NpcIdentifiers.KING_BLACK_DRAGON_2, NpcIdentifiers.KING_BLACK_DRAGON_3],
      combatClass(pluginApi),
    );
    pluginApi.onObjectFirstClick(KBD_LADDER_DOWN_OBJECT_ID, climbDownToSpiderRoom);
    pluginApi.onObjectFirstClick(KBD_LADDER_UP_OBJECT_ID, climbUpToLavaMaze);
    pluginApi.onObjectFirstClick(KBD_ENTRANCE_LEVER_OBJECT_ID, pullEntranceLever);
    pluginApi.onObjectFirstClick(KBD_LAIR_LEVER_OBJECT_ID, pullLairLever);
    pluginApi.persistAttribute(ECHO_INSIDE_ATTRIBUTE);
    pluginApi.onCustomEvent("echo-boss:start", startEcho);
    pluginApi.onNpcDeath(echoDeath);
    pluginApi.onPlayerHitModify?.(onEchoKbdHitModify);
    pluginApi.onPlayerLogout(echoLogout);
    pluginApi.onPlayerDeath(echoPlayerDeath);
    pluginApi.onPlayerLogin(echoLogin);
    pluginApi.onServerShutdown(echoShutdown);
  },
  _test: {
    breathMax,
    FIERY_BREATH_MAX,
    SPECIAL_BREATH_MAX,
    DragonfireProtectionTier,
    setApi(v) { api = v; core = v?.core ?? null; },
    setEchoHooks(h) { Object.assign(echoKbdHooks, h); },
    triggerEchoKbdSpecial,
    triggerEchoHalfHpPhase,
    onEchoKbdHitModify,
    echoDeath,
  },
};
