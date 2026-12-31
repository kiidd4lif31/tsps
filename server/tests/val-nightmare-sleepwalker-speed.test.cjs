"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
const Sleepwalkers = require("../plugins/bosses/nightmare/Sleepwalkers.Nightmare");
const { Player } = require("../dist/game/entity/impl/player/Player");

let core, PM, original;
let serial = 0;

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:nightmareImpactTiming") return true;
    if (key === "Val:nightmareFightFixes") return true;
    if (key === "Val:phosaniShield200") return true;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

async function setup(t, phosani) {
  const s = await scenario(t, {
    at: phosani ? [3808, 9779, 1] : [3808, 9756, 1],
    name: "Walker" + (++serial),
    skills: { hitpoints: 99 },
  });
  const p = s.player;
  p.setPlayerBot(false);
  p.setAttribute(Player.INFINITE_HEALTH_ATTRIBUTE, true);
  for (const k of [Common.SHURA_INTRO_ATTRIBUTE, Common.PHOSANI_INTRO_ATTRIBUTE, Common.SKIP_WARNING_ATTRIBUTE, Common.PHOSANI_SKIP_WARNING_ATTRIBUTE]) p.setAttribute(k, true);
  t.after(() => {
    const d = Dream.dreamOf(p);
    if (d) { d.removePlayer(p); p.setArea(null); if (!d.ended) d.end(); }
    p.setPlayerBot(true);
  });
  if (phosani) Dream.drinkFromPool(p);
  else {
    const npc = core.NPC.create(9460, new core.Location(3806, 9757, 1));
    PM.emitNpcInteraction({ player: p, npc, npcId: 9460, npcIndex: npc.getIndex(), clickType: 1, handled: false });
  }
  await s.ticks(6);
  const d = Dream.dreamOf(p);
  assert.ok(d);
  const f = d.fight;
  f.events = [];
  f.awaken(false);
  for (let i = 0; i < 10; i++) { f.nextAttackTick = Infinity; await s.ticks(1); }
  Specials.interrupt(f);
  f.boss.moveTo(d.tile(Common.data.arena.centre));
  f.boss.getMovementQueue().setBlockMovement(true).reset();
  return { s, p, d, f };
}

for (const phosani of [true, false]) {
  const name = phosani ? "Phosani" : "Nightmare";
  test(name + ": sleepwalkers wait, then walk one tile per tick", async (t) => {
    const x = await setup(t, phosani);
    const { f, d, s } = x;
    Sleepwalkers.summon(f, () => {});
    let spawnedAt = null;
    const tracks = new Map();
    for (let i = 0; i < 28; i++) {
      f.nextAttackTick = Infinity;
      await s.ticks(1);
      if (spawnedAt == null && f.walkers.length > 0) spawnedAt = f.tick;
      for (const npc of f.walkers) {
        if (!npc.isRegistered()) continue;
        const tile = d.arenaTile(npc.getLocation());
        const list = tracks.get(npc) ?? [];
        list.push({ tick: f.tick, tile, steps: npc.getMovementSteps?.() ?? 1, queued: npc.getMovementQueue().points?.length ?? null });
        tracks.set(npc, list);
      }
    }
    assert.ok(spawnedAt != null, "sleepwalkers rose");
    assert.equal(Common.data.sleepwalkers.walkTicks, 4);
    const summaries = [];
    for (const [, list] of tracks) {
      const moves = [];
      for (let i = 1; i < list.length; i++) {
        const dx = Math.abs(list[i].tile[0] - list[i - 1].tile[0]);
        const dy = Math.abs(list[i].tile[1] - list[i - 1].tile[1]);
        moves.push({ tick: list[i].tick, dist: Math.max(dx, dy), steps: list[i].steps });
      }
      const firstMove = moves.find((m) => m.dist > 0);
      summaries.push({
        start: list[0].tile,
        spawnedAt,
        firstMoveTick: firstMove?.tick ?? null,
        delay: firstMove ? firstMove.tick - spawnedAt : null,
        maxStep: Math.max(0, ...moves.map((m) => m.dist)),
        stepsSetting: list[0].steps,
        moves: moves.map((m) => m.dist).join(""),
      });
      for (const m of moves) {
        assert.ok(m.dist <= 1, name + " sleepwalker moved " + m.dist + " tiles in one tick: " + JSON.stringify(summaries));
        assert.equal(m.steps, 1);
      }
      if (firstMove) {
        assert.ok(firstMove.tick - spawnedAt >= 3, "started too soon: " + JSON.stringify(summaries));
      }
    }
    console.log(name, JSON.stringify(summaries));
    assert.ok(summaries.some((row) => row.maxStep === 1), "at least one sleepwalker walked");
  });
}
