/**
 * Val: Barrows tunnels quality-of-life.
 * - Every tunnel door opens straight through: no locked hallways and no chest-room puzzle.
 * - The tunnel monsters that rise at the doors (crypt rats, bloodworms, skeletons, crypt spiders) do not
 *   attack on their own; they fight back only once the player attacks them. The brothers still fight.
 * - No Barrows prayer drain in the tunnels (the crypts keep theirs).
 * - Looting the rewards chest teleports the player to the Barrows entrance (3565, 3315, 0).
 *
 * Kept as its own plugin so plugins/minigames/Barrows.plugin.js and its tests stay as they are.
 */
const Barrows = require("./Barrows.plugin");
const { Location } = require("../../src/main/typescript/elvarg/game/model/Location");
const { Boundary } = require("../../src/main/typescript/elvarg/game/model/Boundary");
const { Area } = require("../../src/main/typescript/elvarg/game/model/areas/Area");
const { NpcIdentifiers: Npcs } = require("../../src/main/typescript/elvarg/util/NpcIdentifiers");

const RUN_ATTRIBUTE = "barrows";
/** The tunnels: BOUNDS[1] of Barrows.plugin.js. */
const TUNNELS = new Boundary(3520, 3583, 9664, 9727, 0);
/** Every tunnel door's varbit (DOOR_LINKS 469-484). */
const ALL_DOORS = Array.from({ length: 16 }, (_, i) => 469 + i);
/** The tunnel monsters (CREATURES of Barrows.plugin.js): bloodworm, crypt rats, crypt spiders, skeletons. */
const CREATURES = new Set([Npcs.BLOODWORM, Npcs.CRYPT_RAT, Npcs.GIANT_CRYPT_RAT, Npcs.GIANT_CRYPT_RAT_2, Npcs.GIANT_CRYPT_RAT_3,
  Npcs.CRYPT_SPIDER, Npcs.GIANT_CRYPT_SPIDER, Npcs.SKELETON_17, Npcs.SKELETON_18, Npcs.SKELETON_19, Npcs.SKELETON_20]);
/** teleports.json: the Barrows minigame teleport and the Arceuus Barrows teleport both land here. */
const GATE = new Location(3565, 3315, 0);
const HELD_TICKS = 1_000_000;
const SAVED_TICKS = "__valBarrowsSavedPrayerTicks";
const PROVOKED = "__valBarrowsProvoked";

function inTunnels(player) {
  return !!player?.getLocation && TUNNELS.inside(player.getLocation());
}

/** Marks every hallway as picked open: Barrows lets a picked door through, locked or puzzle, without a varbit change. */
function openAllDoors(player) {
  if (!player?.isPlayer?.() || !inTunnels(player)) return;
  const run = Barrows._test.getRun(player);
  const picked = run.pickedDoors ?? [];
  if (ALL_DOORS.every((id) => picked.includes(id))) return;
  run.pickedDoors = [...new Set([...picked, ...ALL_DOORS])];
}

function beforeObject(event) {
  if (event?.player) openAllDoors(event.player);
}

/** The door-spawned monsters (owned by their player) and the ambient tunnel spawns (no owner) alike. */
function isTunnelCreature(npc) {
  if (!npc || !CREATURES.has(Number(npc.getId?.()))) return false;
  const owner = npc.getOwner?.();
  if (owner != null) return inTunnels(owner);
  return !!npc.getLocation && TUNNELS.inside(npc.getLocation());
}

/** npc:added fires inside NPC.onAdd, before Barrows' onNpcAdded makes the new monster attack its owner. */
function pacifyAdded({ npc } = {}) {
  if (!isTunnelCreature(npc)) return;
  const combat = npc.getCombat();
  if (combat.__valBarrowsPassive) return;
  const attack = combat.attack.bind(combat);
  combat.__valBarrowsPassive = true;
  combat.attack = (target, autoRetaliation) => {
    if (npc[PROVOKED] !== true) return;
    return attack(target, autoRetaliation);
  };
}

/** A tunnel monster the player hits fights back from then on. */
function noteProvoked({ attacker, target } = {}) {
  if (!attacker?.isPlayer?.() || !target?.isNpc?.()) return;
  if (!isTunnelCreature(target)) return;
  target[PROVOKED] = true;
}

/**
 * Every tick, a passive tunnel monster that ended up targeting a player who never attacked it (aggression,
 * or a brother leaving it to resume) lets go of that player.
 */
function calmUnprovoked({ player } = {}) {
  if (!player?.isPlayer?.() || !inTunnels(player)) return;
  const npcs = player.getLocalNpcs?.() ?? [];
  for (const npc of npcs) {
    if (!isTunnelCreature(npc) || npc[PROVOKED] === true) continue;
    const combat = npc.getCombat?.();
    if (combat?.getTarget?.() !== player) continue;
    combat.reset();
    player.getCombat?.().clearAttackerIf?.(npc);
  }
}

/** Area processing runs before the plugin player-process hooks, so the drain countdown never reaches 0 in the tunnels. */
function holdTunnelDrain(player) {
  if (!player?.isPlayer?.() || !inTunnels(player)) return;
  openAllDoors(player);
  const run = player.getAttribute(RUN_ATTRIBUTE);
  if (!run) return;
  if (typeof run[SAVED_TICKS] !== "number" && !(run.prayerTicks >= HELD_TICKS)) run[SAVED_TICKS] = run.prayerTicks;
  run.prayerTicks = HELD_TICKS;
}

/** Back outside the tunnels, the crypts' own countdown carries on from where it was. */
function releaseDrain({ player }) {
  const run = player?.getAttribute?.(RUN_ATTRIBUTE);
  if (!run || typeof run[SAVED_TICKS] !== "number" || inTunnels(player)) return;
  if (run.prayerTicks >= HELD_TICKS) run.prayerTicks = run[SAVED_TICKS];
  delete run[SAVED_TICKS];
}

function teleportAfterLoot({ player } = {}) {
  if (!player?.isPlayer?.()) return;
  if (!inTunnels(player)) return;
  player.moveTo(GATE.clone());
}

function createArea() {
  return new (class ValBarrowsTunnels extends Area {
    process(mobile) {
      if (mobile?.isPlayer?.()) holdTunnelDrain(mobile.getAsPlayer());
    }
    postEnter(mobile) {
      if (mobile?.isPlayer?.()) holdTunnelDrain(mobile.getAsPlayer());
    }
  })([TUNNELS]);
}

module.exports = {
  name: "ValBarrowsTunnels",
  description: "Val: Barrows tunnels with every door open (no locks, no puzzles), passive tunnel monsters, no tunnel prayer drain, and a teleport to the Barrows entrance after looting the chest.",
  register(api) {
    api.registerArea(createArea());
    api.onBeforeObjectInteraction(beforeObject);
    api.onItemOnObject((event) => { if (event?.player) openAllDoors(event.player); }, { before: true });
    api.onCustomEvent("npc:added", pacifyAdded);
    api.onCombatHitResolved(noteProvoked);
    api.onPlayerProcess(releaseDrain);
    api.onPlayerProcess(calmUnprovoked);
    api.onCustomEvent("barrows:chest-looted", teleportAfterLoot);
  },
  _test: { openAllDoors, beforeObject, pacifyAdded, noteProvoked, calmUnprovoked, holdTunnelDrain, releaseDrain, teleportAfterLoot, createArea,
    inTunnels, ALL_DOORS, CREATURES, GATE, HELD_TICKS, SAVED_TICKS, PROVOKED },
};
