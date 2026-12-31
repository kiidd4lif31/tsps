"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Fight = require("../plugins/bosses/nightmare/Fight.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
const { Player } = require("../dist/game/entity/impl/player/Player");

let core, PM, original;
let enabled = true;
let serial = 0;

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:phosaniShield200") return enabled;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

for (const on of [true, false]) {
  for (const phosani of [true, false]) {
    const expected = phosani ? (on ? 200 : 400) : 2000;
    test((phosani ? "Phosani" : "Nightmare") + " has " + expected + " shield per phase with the switch " + (on ? "on" : "off"), async (t) => {
      enabled = on;
      const s = await scenario(t, {
        at: phosani ? [3808, 9779, 1] : [3808, 9756, 1],
        name: "Shield" + (++serial),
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

      const hud = {};
      const sender = p.getPacketSender();
      const sendVarbit = sender.sendVarbit;
      t.mock.method(sender, "sendVarbit", function (id, value, ...rest) {
        if (id === 6099) hud.current = value;
        if (id === 6100) hud.maximum = value;
        return sendVarbit.call(this, id, value, ...rest);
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
      assert.equal(f.stage, "shield");
      assert.equal(Fight.shieldFor(phosani, 1), expected);

      const hit = (amount) => {
        const part = new core.HitDamage(amount, core.HitMask.RED);
        f.hitBoss({
          getTotalDamage: () => part.getDamage(),
          getAttacker: () => null,
          getHits: () => [part],
          updateTotalDamage() {},
        });
        return part.getDamage();
      };
      const check = (current) => {
        assert.equal(f.shield, current);
        assert.equal(f.shieldMax, expected);
        assert.deepEqual(hud, { current, maximum: expected });
        if (current < expected) {
          const bar = f.boss.getDisplayedHealth();
          assert.equal(bar.current, current);
          assert.equal(bar.max, expected);
          assert.equal(bar.bar, Common.data.hud.shieldBar);
          assert.equal(bar.current / bar.max, current / expected);
        }
      };

      for (let phase = 1; phase <= 3; phase++) {
        if (phase > 1) {
          Specials.interrupt(f);
          f.startPhase(phase);
        }
        assert.equal(f.phase, phase);
        check(expected);
        assert.equal(hit(50), 50);
        check(expected - 50);
        f.healShield(1000);
        assert.equal(f.shield, expected, "healing cannot exceed the maximum");
        assert.deepEqual(hud, { current: expected, maximum: expected });
        hit(expected / 2);
        check(expected / 2);
        assert.equal(hit(expected), expected / 2);
        assert.equal(f.shield, 0);
        assert.equal(f.stage, "totems");
      }
    });
  }
}
