"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Attacks = require("../plugins/bosses/nightmare/Attacks.Nightmare");
const Claws = require("../plugins/bosses/nightmare/Claws.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
const { HitQueue } = require("../dist/game/content/combat/hit/HitQueue");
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
    name: "ClawTile" + (++serial),
    skills: { hitpoints: 99, attack: 99, strength: 99, defence: 99, ranged: 99, magic: 99, prayer: 99 },
  });
  const p = s.player;
  p.setPlayerBot(false);
  p.setAttribute(Player.INFINITE_HEALTH_ATTRIBUTE, true);
  for (const k of [Common.SHURA_INTRO_ATTRIBUTE, Common.PHOSANI_INTRO_ATTRIBUTE, Common.SKIP_WARNING_ATTRIBUTE, Common.PHOSANI_SKIP_WARNING_ATTRIBUTE]) p.setAttribute(k, true);
  let d, f;
  t.after(() => {
    const current = Dream.dreamOf(p) ?? d;
    if (current) { current.removePlayer(p); p.setArea(null); if (!current.ended) current.end(); }
    p.setPlayerBot(true);
  });
  if (phosani) Dream.drinkFromPool(p);
  else {
    const npc = core.NPC.create(9460, new core.Location(3806, 9757, 1));
    PM.emitNpcInteraction({ player: p, npc, npcId: 9460, npcIndex: npc.getIndex(), clickType: 1, handled: false });
  }
  await s.ticks(6);
  d = Dream.dreamOf(p);
  assert.ok(d);
  f = d.fight;
  f.events = [];
  f.awaken(false);
  for (let i = 0; i < 10; i++) { f.nextAttackTick = Infinity; await s.ticks(1); }
  assert.equal(f.stage, "shield");
  f.events = [];
  Specials.interrupt(f);
  p.getCombat().reset();
  p.getCombat().getHitQueue().clearIncoming();

  const damage = [];
  const apply = HitQueue.prototype.applyDamage;
  t.mock.method(HitQueue.prototype, "applyDamage", function (hit) {
    if (this.character === p) damage.push({ tick: f.tick, amount: hit.getDamage() });
    return apply.call(this, hit);
  });
  const graphics = [];
  const sender = p.getPacketSender();
  const sendGraphic = sender.sendGraphic;
  t.mock.method(sender, "sendGraphic", function (graphic, location, ...rest) {
    graphics.push({
      id: graphic.id ?? graphic.getId?.(),
      x: location.getX(),
      y: location.getY(),
      z: location.getZ(),
      height: graphic.height ?? 0,
    });
    return sendGraphic.call(this, graphic, location, ...rest);
  });

  const place = ([x, y]) => p.setLocation(d.tile([x, y, 3]));
  const tick = async () => {
    f.nextAttackTick = Infinity;
    await s.ticks(1);
  };
  const total = () => damage.reduce((sum, h) => sum + h.amount, 0);
  return { s, p, d, f, place, tick, damage, graphics, total };
}

function assertInverse(d) {
  const { sourceChunkX, sourceChunkY } = Common.data.instance;
  const { minX, maxX, minY, maxY, plane } = Common.data.arena;
  let checked = 0;
  for (let x = minX - 2; x <= maxX + 2; x++) {
    for (let y = minY - 2; y <= maxY + 2; y++) {
      const loc = d.tile([x, y, plane]);
      assert.equal(loc.getZ(), plane);
      assert.deepEqual(d.arenaTile(loc), [x, y], "arena tile " + x + "," + y);
      const localX = x - sourceChunkX * 8;
      const localY = y - sourceChunkY * 8;
      assert.equal(loc.getX(), d.area.getBaseX() + localX);
      assert.equal(loc.getY(), d.area.getBaseY() + localY);
      checked++;
    }
  }
  assert.ok(checked > 300);
  assert.equal(d.area.getBaseX() % 8, 0);
  assert.equal(d.area.getBaseY() % 8, 0);
}

for (const phosani of [true, false]) {
  const name = phosani ? "Phosani" : "Nightmare";

  test(name + ": dream tiles and arena tiles are exact inverses", async (t) => {
    const x = await setup(t, phosani);
    assertInverse(x.d);
    const boss = x.f.boss;
    assert.equal(boss.getSize(), 5);
    const sw = x.d.arenaTile(boss.getLocation());
    assert.deepEqual(sw, Common.data.arena.centre.slice(0, 2));
    const body = Attacks.bodyBounds(boss);
    assert.equal(body.maxX - body.minX + 1, 5);
    assert.equal(body.maxY - body.minY + 1, 5);
    assert.deepEqual(x.d.arenaTile(new core.Location(body.minX, body.minY, boss.getLocation().getZ())), sw);
    // The flowers' cross is the middle of that 5x5 body.
    assert.deepEqual(Common.data.flowers.cross, [sw[0] + 2, sw[1] + 2]);
  });

  test(name + ": claws damage the shadow tile and under her, not adjacent tiles", async (t) => {
    const x = await setup(t, phosani);
    const shadow = [3874, 9946];
    const adjacent = [
      [3875, 9946], [3873, 9946], [3874, 9947], [3874, 9945],
      [3875, 9947], [3875, 9945], [3873, 9947], [3873, 9945],
    ];

    const erupt = async (tile) => {
      Specials.interrupt(x.f);
      x.f.claws = [];
      x.damage.length = 0;
      x.graphics.length = 0;
      x.p.getCombat().getHitQueue().clear();
      x.f.boss.moveTo(x.d.tile(Common.data.arena.centre));
      x.f.boss.getMovementQueue().setBlockMovement(true).reset();
      x.place(tile);
      Claws.start(x.f);
      const drawn = x.graphics.filter((g) => g.id === Common.data.claws.spot);
      const generated = [...x.f.claws[0].tiles].map((key) => key.split(",").map(Number));
      assert.equal(drawn.length, generated.length);
      const drawnArena = drawn.map((g) => x.d.arenaTile(new core.Location(g.x, g.y, g.z)).join(",")).sort();
      assert.deepEqual(drawnArena, [...x.f.claws[0].tiles].sort(), "each shadow graphic is on its hit tile");
      for (const g of drawn) {
        assert.equal(g.z, 3);
        assert.equal(g.height, 0);
      }
      x.f.claws[0].tiles = new Set([shadow.join(",")]);
      for (let i = 1; i < Common.data.claws.hitTicks; i++) {
        await x.tick();
        assert.equal(x.damage.length, 0, "no claw damage before eruption");
      }
      await x.tick();
      return x.damage.map((h) => h.amount);
    };

    const onShadow = await erupt(shadow);
    assert.equal(onShadow.length, 1, JSON.stringify(onShadow));
    assert.ok(onShadow[0] > 0);
    if (phosani) assert.ok(onShadow[0] >= 50 && onShadow[0] <= 65);

    for (const tile of adjacent) {
      const hits = await erupt(tile);
      assert.deepEqual(hits, [], "adjacent " + tile.join(",") + " took " + JSON.stringify(hits));
      assert.deepEqual(x.d.arenaTile(x.p.getLocation()), tile);
    }

    const body = Attacks.bodyBounds(x.f.boss);
    const sw = x.d.arenaTile(x.f.boss.getLocation());
    const under = [sw[0] + 2, sw[1] + 2];
    const beside = [
      [sw[0] - 1, sw[1] + 2],
      [sw[0] + 5, sw[1] + 2],
      [sw[0] + 2, sw[1] - 1],
      [sw[0] + 2, sw[1] + 5],
      [sw[0] - 1, sw[1] - 1],
    ];
    const underHits = await erupt(under);
    assert.equal(underHits.length, 1, "under her: " + JSON.stringify(underHits));
    assert.ok(underHits[0] > 0);
    assert.ok(x.p.getLocation().getX() >= body.minX && x.p.getLocation().getX() <= body.maxX);

    for (const tile of beside) {
      const hits = await erupt(tile);
      assert.deepEqual(hits, [], "beside her " + tile.join(",") + " took " + JSON.stringify(hits));
    }
  });
}

test("Phosani special cadence follows the captured gaps", async (t) => {
  const x = await setup(t, true);
  const { f } = x;
  assert.deepEqual(Common.data.specials.gap, [1, 5]);
  assert.equal(Common.data.fight.attackSpeed, 6);
  const samples = [];
  for (let n = 0; n < 40; n++) {
    Specials.interrupt(f);
    f.stage = "shield";
    Specials.startPhase(f);
    let attacks = 0;
    let special = null;
    for (let turn = 0; turn < 12 && !special; turn++) {
      const before = f.clawChain;
      const hold = Specials.maybeSpecial(f, x.p);
      if (hold != null) special = { attacks, hold, chain: Boolean(f.clawChain) && f.clawChain !== before };
      else attacks++;
    }
    assert.ok(special, "a special eventually happens");
    samples.push(special.attacks);
  }
  assert.ok(Math.min(...samples) >= 0);
  assert.ok(Math.max(...samples) <= 5, "attacks before a special: " + samples.join(","));
  console.log("phosani standard attacks before a special", samples.join(","));
});
