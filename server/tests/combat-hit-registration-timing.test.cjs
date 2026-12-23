
// Run after build: node --test tests/combat-hit-registration-timing.test.cjs
// Combat hits register on the OSRS tick (Wiki: Hit delay). Melee lands on the swing's tick, a
// bow 1 + floor((3 + d) / 6) ticks later, a spell 1 + floor((1 + d) / 3); a hit on an NPC shows
// one tick later still, because NPCs are processed before players each tick, while an NPC's
// hit on a player shows on the NPC's swing tick. Driven through real players, a real NPC and
// the world's own tick order, recording the tick each hitsplat appears on.
process.env.DISABLE_PLAYER_BOTS = '1';
process.env.WORLD_ADMIN_PORT = '0';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('path');
require('../dist/Server').Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');
const { Player } = require('../dist/game/entity/impl/player/Player');
const { PlayerSession } = require('../dist/net/PlayerSession');
const { World } = require('../dist/game/World');
const { AreaManager } = require('../dist/game/model/areas/AreaManager');
const { HitQueue } = require('../dist/game/content/combat/hit/HitQueue');

const serverDir = path.resolve(__dirname, '..');
let core;
let cycle = 5000;
let players = 0;

async function boot() {
  if (core) return;
  await CachePipeline.initialize(serverDir);
  PluginManager.loadFromDirectory(path.join(serverDir, 'plugins'));
  core = PluginManager.getCoreApi();
  core.RegionManager.init();
  PluginManager.emitServerStartup({ timestamp: Date.now() });
  World.getProcessCycle = () => cycle;
}

function player(x, y) {
  const channel = { kind: 'test', remoteAddress: '127.0.0.1', isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setUsername('timing' + players++);
  p.setAttribute('bot-skip-persistence', true);
  p.setLocation(new core.Location(x, y, 0));
  for (const s of core.Skill.values()) p.getSkillManager().setMaxLevels(s, 99, false).setCurrentLevels(s, 99, false);
  p.setHitpoints(9999);
  World.getPlayers().add(p);
  p.setRegistered(true);
  p.needsPlacement = false;
  AreaManager.process(p);
  return p;
}

/** Runs world ticks in the world's order; returns the first tick (0 = the attack tick) each side showed a splat. */
function fight(mode) {
  const p = player(3222, 3218);
  const npc = PluginManager.spawnNpc({ id: core.NpcIdentifiers.SAND_CRAB, x: 3223, y: 3218, z: 0, wanderRadius: 0 });
  npc.setNeedsPlacement(false);
  npc.setHitpoints(5000);
  if (mode === 'bow') {
    p.getEquipment().setItem(core.Equipment.WEAPON_SLOT, new core.Item(861, 1));
    p.getEquipment().setItem(core.Equipment.AMMUNITION_SLOT, new core.Item(892, 500));
    core.EquipPacketListener?.resetWeapon?.(p, true);
    p.setWeapon(core.WeaponInterfaces.SHORTBOW);
    p.setFightType(core.WeaponInterfaces.SHORTBOW.getFightType()[0]);
  }
  core.BonusManager.update(p);
  if (mode === 'magic') {
    p.getInventory().adds(556, 1000);
    p.getInventory().adds(558, 1000);
    p.getInventory().adds(554, 1000);
  }
  const attackAt = cycle + 3;
  const seen = { swing: undefined, npcSplat: undefined, playerSplat: undefined };
  for (let i = 0; i < 8; i++) {
    cycle++;
    core.TaskManager.process();
    npc.process();
    if (cycle === attackAt) {
      if (mode === 'npc') npc.getCombat().attack(p);
      else if (mode === 'magic') p.getCombat().castSpellOn(npc, core.CombatSpells.FIRE_STRIKE);
      else p.getCombat().attack(npc);
    }
    p.process();
    HitQueue.processAll(cycle);
    const rel = cycle - attackAt;
    if (rel >= 0) {
      const swung = mode === 'npc' ? npc.getAnimation?.()?.getId?.() : p.getAnimation?.()?.getId?.();
      if (seen.swing === undefined && swung !== undefined && swung !== 65535) seen.swing = rel;
      if (seen.npcSplat === undefined && npc.getTickHits().length > 0) seen.npcSplat = rel;
      if (seen.playerSplat === undefined && p.getTickHits().length > 0) seen.playerSplat = rel;
    }
    npc.resetUpdating();
    p.resetUpdating();
  }
  p.getCombat().reset();
  npc.getCombat()?.reset?.();
  World.getPlayers().remove(p);
  return seen;
}

test('melee, ranged and magic hits register on the OSRS tick', async () => {
  await boot();
  const melee = fight('melee');
  assert.equal(melee.swing, 0, 'the melee swing plays on the attack tick');
  assert.equal(melee.npcSplat, 1, 'melee on an NPC: delay 0 plus the NPC processing-order tick');

  const bow = fight('bow');
  assert.equal(bow.swing, 0, 'the bow shot plays on the attack tick');
  assert.equal(bow.npcSplat, 1 + Math.floor((3 + 1) / 6) + 1, 'a bow at 1 tile: 1 + floor((3 + d) / 6), plus the NPC tick');

  const magic = fight('magic');
  assert.equal(magic.swing, 0, 'Fire Strike is cast on the attack tick');
  assert.equal(magic.npcSplat, 1 + Math.floor((1 + 1) / 3) + 1, 'a spell at 1 tile: 1 + floor((1 + d) / 3), plus the NPC tick');

  const npcMelee = fight('npc');
  // The NPC acts on its own turn, which came before this tick's attack call, so its swing is a tick later.
  assert.equal(npcMelee.swing, 1, "the NPC's swing");
  assert.equal(npcMelee.playerSplat, npcMelee.swing, "an NPC's melee hit on a player shows on the NPC's swing tick");
  process.exit(0);
});
