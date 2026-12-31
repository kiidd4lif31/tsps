"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Attacks = require("../plugins/bosses/nightmare/Attacks.Nightmare");
const Claws = require("../plugins/bosses/nightmare/Claws.Nightmare");
const Surge = require("../plugins/bosses/nightmare/Surge.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
const { HitQueue } = require("../dist/game/content/combat/hit/HitQueue");
const { Player } = require("../dist/game/entity/impl/player/Player");

let core, PM, original, PH;
let enabled = true;
let serial = 0;
const PRAYERS = { magic: 16, ranged: 17, melee: 18 };

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  ({ PrayerHandler: PH } = require("../dist/game/content/PrayerHandler"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:nightmareImpactTiming") return enabled;
    if (key === "Val:nightmareFightFixes") return true;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

async function setup(t, phosani, on = true) {
  enabled = on;
  const s = await scenario(t, {
    at: phosani ? [3808, 9779, 1] : [3808, 9756, 1],
    name: "Impact" + (++serial),
    skills: { hitpoints: 99, attack: 99, strength: 99, defence: 99, ranged: 99, magic: 99, prayer: 99 },
    equipment: ["Torva full helm", "Abyssal whip", "Torva platebody", "Avernic defender"],
  });
  const p = s.player;
  p.setPlayerBot(false);
  p.setAttribute(Player.INFINITE_HEALTH_ATTRIBUTE, true);
  for (const k of [Common.SHURA_INTRO_ATTRIBUTE, Common.PHOSANI_INTRO_ATTRIBUTE, Common.SKIP_WARNING_ATTRIBUTE, Common.PHOSANI_SKIP_WARNING_ATTRIBUTE]) p.setAttribute(k, true);

  let d, f, input = null;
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

  const place = ([x, y]) => p.setLocation(d.tile([x, y, 3]));
  place([3872, 9946]);

  const damage = [];
  const apply = HitQueue.prototype.applyDamage;
  t.mock.method(HitQueue.prototype, "applyDamage", function (hit) {
    if (this.character === p) damage.push({ tick: f.tick, amount: hit.getDamage() });
    return apply.call(this, hit);
  });
  // Make every styled attack hit, so a zero can only come from protection.
  const factory = core.CombatFactory;
  const styleDamage = factory.applyStyleDamage;
  t.mock.method(factory, "applyStyleDamage", function (hit, max, options) {
    const result = styleDamage.call(this, hit, max, options);
    if (hit.getTarget() === p) {
      for (const part of hit.getHits()) part.setDamage(20);
      hit.updateTotalDamage();
    }
    return result;
  });

  const strike = Common.strike;
  t.mock.method(Common, "strike", (npc, player, style, maxHit, delay, options = {}) =>
    strike(npc, player, style, maxHit, delay, { ...options, accurate: true }));

  const session = p.getSession();
  const processPackets = session.processPackets;
  session.processPackets = function (...args) {
    const result = processPackets.apply(this, args);
    if (input) { const fn = input; input = null; fn(); }
    return result;
  };
  t.after(() => { session.processPackets = processPackets; });

  const pray = (style) => {
    for (const id of Object.values(PRAYERS)) PH.deactivatePrayer(p, id, false);
    if (style) PH.activatePrayerPrayerId(p, PRAYERS[style]);
    assert.equal(Common.protectedStyle(p), style ?? null);
  };
  const tick = async (fn = null) => {
    f.nextAttackTick = Infinity;
    input = fn;
    await s.ticks(1);
    assert.equal(input, null, "client input was processed");
  };
  const walk = (from, to) => {
    const loc = d.tile([to[0], to[1], 3]);
    p.setRunning(false);
    p.getMovementQueue().addStep(loc.getX(), loc.getY(), loc.getZ());
  };
  const here = () => d.arenaTile(p.getLocation());
  const total = () => damage.reduce((sum, h) => sum + h.amount, 0);
  pray(null);
  return { s, p, d, f, place, damage, pray, tick, walk, here, total };
}

for (const phosani of [true, false]) {
  const name = phosani ? "Phosani" : "Nightmare";
  for (const style of ["magic", "ranged", "melee"]) {
    for (const cursed of [false, true]) {
      test(name + ": " + style + " reads protection on impact" + (cursed ? " while cursed" : ""), async (t) => {
        const x = await setup(t, phosani);
        const { p, f } = x;
        if (style === "melee") {
          const b = Attacks.bodyBounds(f.boss);
          p.setLocation(new core.Location(b.minX, b.minY - 1, p.getLocation().getZ()));
        }
        const protect = () => {
          const prayer = Object.keys(PRAYERS).find((key) => Specials.blockedBy(f, p, key) === style);
          x.pray(prayer);
        };
        const launch = () => {
          const run = (fn) => {
            const saved = Math.random;
            const rolls = style === "melee" ? [0] : style === "magic" ? [0.99, 0.1] : [0.99, 0.9];
            // When out of melee reach the attack goes directly to the magic/ranged roll.
            const near = Attacks.inMeleeReach(f.boss, p, p.getLocation());
            if (style !== "melee" && !near) rolls.shift();
            let i = 0;
            Math.random = () => i < rolls.length ? rolls[i++] : saved();
            try { fn(); } finally { Math.random = saved; }
          };
          const animations = [];
          const original = f.boss.performAnimation;
          f.boss.performAnimation = function (a, ...rest) {
            animations.push(a?.id ?? a?.getId?.());
            return original.call(this, a, ...rest);
          };
          try { run(() => Attacks.attack(f, p)); }
          finally { f.boss.performAnimation = original; }
          assert.deepEqual(animations, [Common.data.attacks[style].anim], "the requested attack style was used");
        };
        const ticks = Common.data.attacks[style].hitTicks;

        if (cursed) f.curse.set(p, { actions: 5, ending: false });
        const start = f.tick;
        launch();
        for (let i = 1; i < ticks; i++) await x.tick();
        assert.equal(x.damage.length, 0, "no damage before impact");
        await x.tick(protect);
        const blocked = x.damage.map((h) => h.amount);
        assert.deepEqual(blocked, [phosani ? 0 : 4]);
        assert.equal(x.damage[0].tick, start + ticks);

        // Removing protection on the impact tick means the hit lands in full (or 120% for Nightmare).
        x.damage.length = 0;
        launch();
        for (let i = 1; i < ticks; i++) await x.tick();
        await x.tick(() => x.pray(null));
        assert.deepEqual(x.damage.map((h) => h.amount), [phosani ? 20 : 20]);

        x.damage.length = 0;
        launch();
        for (let i = 1; i < ticks; i++) await x.tick();
        const wrong = () => x.pray(Object.keys(PRAYERS).find((key) => Specials.blockedBy(f, p, key) !== style));
        await x.tick(wrong);
        assert.deepEqual(x.damage.map((h) => h.amount), [phosani ? 20 : 24]);
      });
    }
  }

  test(name + ": curse ending before impact restores normal protection", async (t) => {
    const x = await setup(t, phosani);
    const { p, f } = x;
    f.curse.set(p, { actions: 5, ending: false });
    // Cursed: Protect from Magic stops ranged.
    x.pray("magic");
    const hit = Common.strike(f.boss, p, "ranged", 30, 1, { accurate: true, prayed: (s, prayer) => Attacks.prayerFactor(f, p, s, prayer) });
    assert.ok(hit);
    await x.tick();
    assert.equal(x.total(), phosani ? 0 : 4);

    x.damage.length = 0;
    Common.strike(f.boss, p, "ranged", 30, 1, { accurate: true, prayed: (s, prayer) => Attacks.prayerFactor(f, p, s, prayer) });
    Specials.liftCurse ? Specials.liftCurse(f, p, false) : f.curse.delete(p);
    await x.tick();
    assert.equal(x.total(), phosani ? 20 : 24);
  });

  for (const move of ["stay", "leave"]) {
    test(name + ": Corpse Flower flies recheck position on impact (" + move + ")", async (t) => {
      const x = await setup(t, phosani);
      const { f } = x;
      const Flowers = require("../plugins/bosses/nightmare/Flowers.Nightmare");
      Flowers.start(f);
      f.flowers.safe = "sw";
      for (let i = 0; i < 30 && !f.flowers.active; i++) {
        x.place([3876, 9946]);
        await x.tick();
      }
      assert.equal(f.flowers.active, true);
      assert.equal(f.flowers.safe, "sw");
      await x.tick();
      x.p.getCombat().getHitQueue().clear();
      f.events = [];
      x.damage.length = 0;

      // The southwest quadrant is safe; the tile just south-east of the cross is not.
      const danger = [3873, 9946], safe = [3871, 9946];
      x.place(danger);
      Flowers.processPlayer(f, x.p);
      assert.equal(x.damage.length, 0);
      x.place([3872, 9946]);
      if (move === "stay") x.place(danger);
      await x.tick(move === "leave" ? () => x.walk([3872, 9946], safe) : null);
      // Further flies launched by this tick's area processing have not landed yet.
      if (move === "leave") assert.equal(x.total(), 0);
      else assert.ok(x.total() > 0, JSON.stringify(x.damage));
    });
  }

  test(name + ": melee misses a player who steps out of reach on impact", async (t) => {
    const x = await setup(t, phosani);
    const { f, p } = x;
    const b = Attacks.bodyBounds(f.boss);
    f.boss.getMovementQueue().setBlockMovement(true).reset();
    f.boss.getCombat().reset();
    const start = f.dream.arenaTile(new core.Location(b.minX, b.minY - 1, p.getLocation().getZ()));
    const away = [start[0], start[1] - 1];
    x.place(start);
    const saved = Math.random;
    Math.random = () => 0;
    try { Attacks.attack(f, p); } finally { Math.random = saved; }
    await x.tick();
    assert.deepEqual(x.here(), start);
    await x.tick(() => x.walk(start, away));
    assert.deepEqual(x.here(), away);
    assert.equal(x.total(), 0);
  });

  test(name + ": claws cancelled by the end of the fight deal no delayed damage", async (t) => {
    const x = await setup(t, phosani);
    const { f, p } = x;
    x.place([3872, 9946]);
    Claws.start(f);
    f.claws[0].tiles = new Set(["3872,9946"]);
    for (let i = 1; i < Common.data.claws.hitTicks; i++) await x.tick();
    await x.tick(() => f.stop());
    assert.equal(x.total(), 0);
    assert.equal(p.getHitpoints(), 99);
    assert.ok(Common.impactTiming());
  });

  test(name + ": disabling impact timing retains the original prayer check", async (t) => {
    const x = await setup(t, phosani, false);
    const { f, p } = x;
    assert.equal(Common.impactTiming(), false);
    Common.strike(f.boss, p, "magic", 30, 1, { prayed: (s, prayer) => Attacks.prayerFactor(f, p, s, prayer) });
    await x.tick(() => x.pray("magic"));
    assert.equal(x.total(), 20);
  });

  for (const move of ["stay", "leave", "enter"]) {
    test(name + ": claws check the player's position after movement on eruption (" + move + ")", async (t) => {
      const x = await setup(t, phosani);
      const { f } = x;
      const shadow = [3872, 9946], safe = [3873, 9946];
      const start = move === "enter" ? safe : shadow;
      x.place(start);
      Claws.start(f);
      f.claws[0].tiles = new Set([shadow.join(",")]);
      const began = f.tick;
      for (let i = 1; i < Common.data.claws.hitTicks; i++) {
        await x.tick();
        assert.equal(x.damage.length, 0, "warning tiles deal no damage before the claws erupt");
      }
      const dest = move === "leave" ? safe : move === "enter" ? shadow : null;
      await x.tick(dest ? () => x.walk(start, dest) : null);
      assert.deepEqual(x.here(), dest ?? start);
      if (move === "leave") assert.equal(x.total(), 0);
      else {
        assert.equal(x.damage.length, 1, JSON.stringify(x.damage));
        assert.ok(x.total() > 0);
        assert.equal(x.damage[0].tick, began + Common.data.claws.hitTicks);
      }
    });
  }

  for (const leave of [false, true]) {
    test(name + ": surge " + (leave ? "misses a player who leaves the lane on impact" : "hits a player who stays in the lane"), async (t) => {
      const x = await setup(t, phosani);
      const { f } = x;
      // First lane: x 3866..3870, y 9942..9960.
      const lane = Common.data.surge.lanes[0];
      t.mock.method(Common, "pick", (list) => Array.isArray(list) && list === Common.data.surge.lanes ? lane : list[Math.floor(Math.random() * list.length)]);
      const inside = [3870, 9946], outside = [3871, 9946];
      x.place(inside);
      Surge.start(f);
      for (let i = 1; i < Common.data.surge.surgeTicks; i++) {
        await x.tick();
        assert.equal(x.damage.length, 0);
      }
      await x.tick(leave ? () => x.walk(inside, outside) : null);
      if (leave) {
        assert.deepEqual(x.here(), outside);
        assert.equal(x.total(), 0);
      } else {
        assert.equal(x.damage.length, 1, JSON.stringify(x.damage));
        assert.ok(x.total() > 0);
      }
    });
  }
}

for (const file of ["ValNightmareImpactTiming", "ValPhosaniShield200"]) {
  test(file + ": unset is off under tests and on outside tests; explicit booleans win", async () => {
    const plugin = require("../plugins/bosses/" + file + ".plugin.js");
    const saved = PM.getPluginConfig;
    const context = process.env.NODE_TEST_CONTEXT;
    const argv = process.argv;
    let value;
    PM.getPluginConfig = function (key, fallback) {
      return key === plugin.SWITCH ? value : saved.call(this, key, fallback);
    };
    try {
      // Register only against a minimal API, restoring the real one afterwards.
      plugin.register({
        getPluginConfig: (key, fallback) => PM.getPluginConfig(key, fallback),
        onCustomEvent() {},
      });
      assert.equal(plugin.isEnabled(), false);
      delete process.env.NODE_TEST_CONTEXT;
      process.argv = argv.filter((arg) => arg !== "--test");
      assert.equal(plugin.isEnabled(), true);
      value = false;
      assert.equal(plugin.isEnabled(), false);
      value = true;
      assert.equal(plugin.isEnabled(), true);
      if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
      assert.equal(plugin.isEnabled(), true);
      const cfg = plugin.config[plugin.SWITCH];
      assert.ok(cfg.label);
      assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
    } finally {
      PM.getPluginConfig = saved;
      process.argv = argv;
      if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
      plugin.register({
        getPluginConfig: (key, fallback) => PM.getPluginConfig(key, fallback),
        onCustomEvent() {},
      });
    }
  });
}
