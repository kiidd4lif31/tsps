"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Attacks = require("../plugins/bosses/nightmare/Attacks.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
const { HitQueue } = require("../dist/game/content/combat/hit/HitQueue");
const { Player } = require("../dist/game/entity/impl/player/Player");

let core, PM, original, PH;
let enabled = true;
let keep = true;
let serial = 0;
const PRAYERS = { magic: 16, ranged: 17, melee: 18 };

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  ({ PrayerHandler: PH } = require("../dist/game/content/PrayerHandler"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:nightmareImpactTiming") return enabled;
    if (key === "Val:nightmareKeepPrayers") return keep;
    if (key === "Val:nightmareFightFixes") return true;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

async function setup(t, phosani, on = true) {
  enabled = on;
  const s = await scenario(t, {
    at: phosani ? [3808, 9779, 1] : [3808, 9756, 1],
    name: "KeepPrayer" + (++serial),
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

const KeepPlugin = require("../plugins/bosses/ValNightmareKeepPrayers.plugin");
const Achievements = require("../plugins/bosses/nightmare/CombatAchievements.Nightmare");

function launch(x, style) {
  const { p, f } = x;
  const saved = Math.random;
  const rolls = style === "melee" ? [0] : style === "magic" ? [0.99, 0.1] : [0.99, 0.9];
  if (style !== "melee" && !Attacks.inMeleeReach(f.boss, p, p.getLocation())) rolls.shift();
  let i = 0;
  Math.random = () => i < rolls.length ? rolls[i++] : saved();
  const animations = [];
  const originalAnimation = f.boss.performAnimation;
  f.boss.performAnimation = function (a, ...rest) {
    animations.push(a?.id ?? a?.getId?.());
    return originalAnimation.call(this, a, ...rest);
  };
  try {
    Attacks.attack(f, p);
  } finally {
    Math.random = saved;
    f.boss.performAnimation = originalAnimation;
  }
  assert.deepEqual(animations, [Common.data.attacks[style].anim], "requested attack style was used");
}

test("keep prayers switch defaults on live and off under tests; explicit values win", () => {
  assert.equal(KeepPlugin.SWITCH, "Val:nightmareKeepPrayers");
  const cfg = KeepPlugin.config[KeepPlugin.SWITCH];
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
  keep = undefined;
  assert.equal(Common.keepPrayers(), false);
  const context = process.env.NODE_TEST_CONTEXT;
  const argv = process.argv;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((a) => a !== "--test");
    assert.equal(Common.keepPrayers(), true);
    keep = false;
    assert.equal(Common.keepPrayers(), false);
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
  keep = true;
  assert.equal(Common.keepPrayers(), true);
});

for (const phosani of [true, false]) {
  const name = phosani ? "Phosani" : "Nightmare";
  for (const on of [true, false]) {
    test(name + ": attacks " + (on ? "keep" : "use original behavior for") + " protection prayers", async (t) => {
      const x = await setup(t, phosani);
      keep = on;
      const { p, f } = x;
      let disabled = 0;
      const report = Achievements.prayerDisabled;
      t.mock.method(Achievements, "prayerDisabled", function (...args) {
        disabled++;
        return report.apply(this, args);
      });
      for (const phase of phosani ? [1, 2, 3, 4] : [1, 2, 3]) {
        f.phase = phase;
        for (const cursed of [false, true]) {
          for (const style of ["magic", "ranged", "melee"]) {
            f.events = [];
            p.getCombat().getHitQueue().clearIncoming();
            x.damage.length = 0;
            x.place([3872, 9946]);
            if (style === "melee") {
              const b = Attacks.bodyBounds(f.boss);
              p.setLocation(new core.Location(b.minX, b.minY - 1, p.getLocation().getZ()));
            }
            if (cursed) f.curse.set(p, { actions: 5, ending: false });
            else f.curse.delete(p);
            p.getSkillManager().setCurrentLevel(core.Skill.PRAYER, 99, true);
            const prayer = Object.keys(PRAYERS).find((key) => Specials.blockedBy(f, p, key) === style);
            x.pray(prayer);
            if (!PH.isActivated(p, PH.THICK_SKIN)) PH.activatePrayerPrayerId(p, PH.THICK_SKIN);
            const beforeDisabled = disabled;
            launch(x, style);
            const breaks = !on && phosani && phase === 3;
            const label = name + " phase " + phase + " " + style + (cursed ? " cursed" : "");
            assert.equal(Common.protectedStyle(p), breaks ? null : prayer, label + " on animation");
            assert.equal(disabled - beforeDisabled, breaks ? 1 : 0, label + " achievement tracking");
            assert.equal(PH.isActivated(p, PH.THICK_SKIN), true, label + " offensive prayer remains");
            for (let i = 0; i < Common.data.attacks[style].hitTicks; i++) await x.tick();
            assert.equal(Common.protectedStyle(p), breaks ? null : prayer, label + " on impact");
            assert.deepEqual(x.damage.map((h) => h.amount), [breaks ? 20 : phosani ? 0 : 4], label + " damage");
          }
        }
      }
      f.curse.delete(p);
      x.pray("magic");
      x.pray(null);
      assert.equal(Common.protectedStyle(p), null, "player can still turn prayers off");
    });

    test(name + ": curse and spore prayer drain remain unchanged with keep prayers " + (on ? "on" : "off"), async (t) => {
      const x = await setup(t, phosani);
      keep = on;
      const { p, f } = x;
      x.pray("melee");
      Specials.curse(f);
      for (let i = 0; i < Common.data.curse.messageTicks; i++) await x.tick();
      assert.ok(f.curse.has(p));
      assert.equal(Common.protectedStyle(p), "melee");
      assert.equal(Specials.blockedBy(f, p, "melee"), "magic");
      f.curse.delete(p);
      assert.equal(Common.protectedStyle(p), "melee");
      assert.equal(Specials.blockedBy(f, p, "melee"), "melee");

      const skills = p.getSkillManager();
      const prayer = core.Skill.PRAYER;
      skills.setCurrentLevel(prayer, 85, true);
      Specials.makeDrowsy(f, p);
      await x.tick();
      await x.tick();
      const lowDrain = 5 + Math.floor(85 / 20);
      const afterYawn = skills.getCurrentLevel(prayer);
      if (phosani) {
        assert.ok(afterYawn <= 85 - lowDrain && afterYawn >= 85 - lowDrain - 2, "yawn drains prayer: " + afterYawn);
      } else {
        assert.ok(afterYawn >= 83 && afterYawn <= 85, "normal Nightmare yawn does not drain prayer: " + afterYawn);
      }
      assert.equal(Common.protectedStyle(p), "melee");

      if (phosani) {
        skills.setCurrentLevel(prayer, 3, true);
        Specials.makeDrowsy(f, p);
        f.drowsy.get(p).nextYawn = f.tick;
        await x.tick();
        assert.equal(skills.getCurrentLevel(prayer), 0, "a low prayer level can still be drained to zero");
        for (let i = 0; i < 10 && Common.protectedStyle(p); i++) await x.tick();
        assert.equal(Common.protectedStyle(p), null, "prayers still end when prayer points run out");
      }
    });
  }
}

test("active prayers still drain prayer points normally", async (t) => {
  const x = await setup(t, true);
  keep = true;
  const { p, f } = x;
  f.phase = 3;
  x.pray("magic");
  const skills = p.getSkillManager();
  const start = skills.getCurrentLevel(core.Skill.PRAYER);
  for (let i = 0; i < 20; i++) await x.tick();
  assert.ok(skills.getCurrentLevel(core.Skill.PRAYER) < start);
  assert.equal(Common.protectedStyle(p), "magic");
});
