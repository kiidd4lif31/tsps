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
let enabled = true;

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:phosaniTotemsReduced") return enabled;
    if (key === "Val:nightmareImpactTiming") return true;
    if (key === "Val:nightmareFightFixes") return true;
    if (key === "Val:phosaniShield200") return true;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

async function setup(t, phosani, on) {
  enabled = on;
  const s = await scenario(t, {
    at: phosani ? [3808, 9779, 1] : [3808, 9756, 1],
    name: "TotemTune" + (++serial),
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
  const tick = async () => {
    f.nextAttackTick = Infinity;
    if (p.getHitpoints() > 0) p.setHitpoints(99);
    await s.ticks(1);
  };
  return { s, p, d, f, tick };
}



const Totems = require("../plugins/bosses/nightmare/Totems.Nightmare");
const Parasites = require("../plugins/bosses/nightmare/Parasites.Nightmare");

for (const [phosani, on] of [[true, true], [true, false], [false, true], [false, false]]) {
  const expected = phosani ? (on ? 80 : 200) : 300;
  test((phosani ? "Phosani" : "Nightmare") + " totems need " + expected + " charge, reduced switch " + (on ? "on" : "off"), async (t) => {
    const { f, p, d, tick } = await setup(t, phosani, on);
    const sent = [];
    const sender = p.getPacketSender();
    const send = sender.sendClientScript;
    t.mock.method(sender, "sendClientScript", function (id, ...args) {
      if (id === Common.data.hud.totemUpdateScript) sent.push(args.flat());
      return send.call(this, id, ...args);
    });
    const hud = Common.data.hud;
    const checkOverlay = (totem, current) => {
      const index = ["sw", "se", "nw", "ne"].indexOf(totem.spec.corner);
      const matching = sent.filter((args) => args[index * 4 + 2] !== undefined && args[index * 4 + 2] !== -1);
      assert.ok(matching.length > 0, JSON.stringify(sent));
      const last = matching[matching.length - 1];
      assert.equal(last[index * 4 + 2], expected);
      assert.equal(last[index * 4 + 3], current);
      assert.equal(last[index * 4 + 3] / last[index * 4 + 2], current / expected);
    };
    const charge = (index, amount, magic = false) => {
      const part = new core.HitDamage(amount, core.HitMask.RED);
      Totems.hit(f, f.totems[index].npc, {
        getHits: () => [part],
        getCombatType: () => magic ? core.CombatType.MAGIC : core.CombatType.MELEE,
        getAttacker: () => null,
        updateTotalDamage() {},
      });
      return part.getDamage();
    };

    const initial = f.hitpoints;
    const phases = phosani ? 3 : 1;
    for (let phase = 1; phase <= phases; phase++) {
      assert.equal(f.stage, "shield");
      assert.equal(f.phase, phase);
      sent.length = 0;
      f.shieldBroken();
      assert.equal(f.stage, "totems");
      assert.equal(f.totemMax, expected);
      for (const totem of f.totems) {
        assert.equal(totem.charge, 0);
        assert.equal(totem.charged, false);
        checkOverlay(totem, 0);
      }

      const totem = f.totems[0];
      assert.equal(charge(0, 10), 10);
      checkOverlay(totem, 10);
      assert.equal(charge(0, 20, true), 40);
      checkOverlay(totem, 50);
      assert.deepEqual(totem.npc.getDisplayedHealth(), { current: 50, max: expected, bar: hud.totemBar });

      // A parasite drains the least charged, partially filled totem through its normal action.
      const parasiteId = phosani ? Common.data.npcs.phosani.parasite : Common.data.npcs.parasite;
      const parasite = d.spawn(parasiteId, [...d.arenaTile(p.getLocation()), Common.data.arena.plane]);
      assert.ok(parasite);
      parasite.__nightmareFight = f;
      parasite.__nightmareParasite = { weak: false, next: f.tick, ranged: true, player: p };
      f.minions.add(parasite);
      Parasites.process(f);
      f.minions.delete(parasite);
      Common.api.removeNpc(parasite);
      await tick();
      await tick();
      const drained = 50 - totem.charge;
      assert.ok(drained >= 31 && drained <= 50, "parasite drained " + drained);
      assert.equal(totem.charged, false);
      checkOverlay(totem, totem.charge);

      Totems.drain(f, totem, 1000);
      assert.equal(totem.charge, 0);
      checkOverlay(totem, 0);
      assert.equal(charge(0, expected - 1), expected - 1);
      assert.equal(totem.charged, false);
      assert.equal(f.stage, "totems");
      checkOverlay(totem, expected - 1);
      assert.equal(charge(0, 40), 1);
      assert.equal(totem.charged, true);
      checkOverlay(totem, expected);
      assert.deepEqual(totem.npc.getDisplayedHealth(), { current: expected, max: expected, bar: hud.totemBar });

      // Fully charged totems and repeated hits remain unchanged.
      Totems.drain(f, totem, 40);
      assert.equal(totem.charge, expected);
      assert.equal(charge(0, 20), 0);

      sent.length = 0;
      f.showHud(p);
      checkOverlay(totem, expected);
      checkOverlay(f.totems[1], 0);

      for (let i = 1; i < f.totems.length; i++) {
        assert.equal(f.stage, "totems");
        assert.equal(charge(i, expected), expected);
        checkOverlay(f.totems[i], expected);
      }
      assert.equal(f.stage, "blast");
      for (let i = 0; i < Common.data.totems.hitTicks; i++) await tick();

      if (!phosani) {
        assert.equal(f.hitpoints, initial - 800);
        break;
      }
      const after = [3200 - 1066, 3200 - 2 * 1066, 1][phase - 1];
      assert.equal(initial, 3200);
      assert.equal(f.hitpoints, after);
      assert.equal(f.hudValues().current, after);
      assert.equal(f.hudValues().maximum, 3200);
      if (phase < phases) {
        // Start the next phase with the health left by this blast.
        f.events = [];
        Specials.interrupt(f);
        f.startPhase(phase + 1);
      }
    }
  });
}

test("ValPhosaniTotemsReduced: default and explicit switch values", () => {
  const plugin = require("../plugins/bosses/ValPhosaniTotemsReduced.plugin.js");
  const context = process.env.NODE_TEST_CONTEXT;
  const argv = process.argv;
  let value;
  plugin.register({ getPluginConfig: () => value, onCustomEvent() {} });
  try {
    assert.equal(plugin.SWITCH, "Val:phosaniTotemsReduced");
    assert.equal(plugin.isEnabled(), false);
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((arg) => arg !== "--test");
    assert.equal(plugin.isEnabled(), true);
    value = false;
    assert.equal(plugin.isEnabled(), false);
    value = true;
    assert.equal(plugin.isEnabled(), true);
    delete process.env.NODE_TEST_CONTEXT;
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
  const cfg = plugin.config[plugin.SWITCH];
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
});
