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
    if (["Val:phosaniSpecialGap", "Val:phosaniShorterClawChains", "Val:phosaniSlowSleepwalkers"].includes(key)) return enabled;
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
    name: "Tuning" + (++serial),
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


function recordChains(t, x) {
  const sets = [];
  const sender = x.p.getPacketSender();
  const send = sender.sendGraphic;
  t.mock.method(sender, "sendGraphic", function (graphic, location, ...rest) {
    if ((graphic.id ?? graphic.getId?.()) === Common.data.claws.spot && sets[sets.length - 1] !== x.f.tick) sets.push(x.f.tick);
    return send.call(this, graphic, location, ...rest);
  });
  return sets;
}

const keys = ["Val:phosaniSpecialGap", "Val:phosaniShorterClawChains", "Val:phosaniSlowSleepwalkers"];

for (const [phosani, on] of [[true, true], [true, false], [false, true]]) {
  const name = phosani ? "Phosani" : "Nightmare";
  const active = phosani && on;
  const label = name + " with Phosani tuning " + (on ? "on" : "off");

  test(label + ": standard attacks between specials", async (t) => {
    const x = await setup(t, phosani, on);
    const { f } = x;
    if (!phosani) {
      // Normal Nightmare uses its own fixed sequence of turns.
      const first = [];
      for (let n = 0; n < 10; n++) {
        Specials.startPhase(f);
        const turns = f.specials.turns;
        first.push(turns.indexOf("claws") >= 0 ? turns.indexOf("claws") : turns.indexOf("phase"));
        assert.ok(turns.length > 0);
      }
      for (const gap of first) assert.ok(gap >= 1 && gap <= 6, String(gap));
      const seq = ["attack", "attack", "phase"];
      f.specials.turns = [...seq];
      assert.equal(Specials.maybeSpecial(f, x.p), null);
      assert.equal(Specials.maybeSpecial(f, x.p), null);
      assert.notEqual(Specials.maybeSpecial(f, x.p), null);
      return;
    }
    for (const [roll, edge] of [[0, 0], [0.999999, 1]]) {
      const saved = Math.random;
      const randomInt = Common.randomInt;
      Common.randomInt = (min, max) => edge === 0 ? min : max;
      try {
        Specials.startPhase(f);
      } finally {
        Common.randomInt = randomInt;
      }
      try {
        for (let round = 0; round < 3; round++) {
          Specials.interrupt(f);
          let attacks = 0;
          let special = false;
          Common.randomInt = (min, max) => edge === 0 ? min : max;
          try {
            for (let turn = 0; turn < 15; turn++) {
              // Force each chosen special to be a simple claw attack.
              Math.random = () => 0;
              const hold = Specials.maybeSpecial(f, x.p);
              Math.random = saved;
              if (hold != null) { special = true; break; }
              attacks++;
            }
          } finally {
            Common.randomInt = randomInt;
            Math.random = saved;
          }
          assert.ok(special);
          const expected = (round === 0 ? (edge === 0 ? 0 : 4) : (edge === 0 ? 1 : 5)) + (active ? 1 : 0);
          assert.equal(attacks, expected, "round " + round + ", edge " + edge);
        }
      } finally {
        Math.random = saved;
        Common.randomInt = randomInt;
      }
    }
  });

  for (const kind of ["Flowers", "Spores"]) {
    test(label + ": " + kind + " claw chain", async (t) => {
      const x = await setup(t, phosani, on);
      const { f } = x;
      const sets = recordChains(t, x);
      require("../plugins/bosses/nightmare/" + kind + ".Nightmare").start(f);
      for (let i = 0; i < 60; i++) await x.tick();
      const expected = !phosani ? 0 : active ? 3 : kind === "Flowers" ? 5 : 6;
      assert.equal(sets.length, expected, JSON.stringify(sets));
      for (let i = 1; i < sets.length; i++) assert.equal(sets[i] - sets[i - 1], 5);
    });
  }

  for (const mode of ["absorbed", "killed", "stuck", "desperation"]) {
    if (!phosani && mode === "desperation") continue;
    test(label + ": sleepwalkers " + mode, async (t) => {
      const x = await setup(t, phosani, on);
      const { f, d } = x;
      let done = false;
      if (mode === "desperation") {
        f.stage = "desperate";
        Sleepwalkers.desperation(f);
      } else {
        f.stage = "sleepwalkers";
        Sleepwalkers.summon(f, () => { done = true; });
      }
      let spawned = null;
      let npc = null;
      let state = null;
      const moves = [];
      let absorbed = null;
      let blasted = null;
      for (let i = 0; i < 65; i++) {
        const before = npc ? d.arenaTile(npc.getLocation()) : null;
        await x.tick();
        if (!state && f.sleepwalkState) state = f.sleepwalkState;
        if (!npc && f.walkers.length) {
          npc = f.walkers[0];
          spawned = f.tick;
          if (mode === "stuck") {
            for (const w of f.walkers) w.getMovementQueue().setBlockMovement(true).reset();
          }
          continue;
        }
        if (!npc) continue;
        if (mode === "killed" && f.tick === spawned + 5) {
          for (const w of f.walkers) Common.api.removeNpc(w);
        }
        if (npc.isRegistered() && before) {
          const at = d.arenaTile(npc.getLocation());
          const dist = Math.max(Math.abs(at[0] - before[0]), Math.abs(at[1] - before[1]));
          assert.ok(dist <= 1);
          if (dist > 0) moves.push(f.tick - spawned);
        }
        if (mode !== "desperation" && absorbed == null && state?.absorbed > 0) absorbed = f.tick - spawned;
        if (state?.blasted && blasted == null) blasted = f.tick - spawned;
        if (mode === "desperation" && !f.walkers.includes(npc)) {
          absorbed = f.tick - spawned;
          break;
        }
        if (done) break;
      }
      assert.ok(npc, "sleepwalker rose");
      if (mode === "absorbed" || mode === "desperation") {
        const expected = active ? [4, 6, 8, 10, 12, 14] : [4, 5, 6, 7, 8, 9];
        assert.deepEqual(moves, expected);
        assert.equal(absorbed, active ? 15 : 10);
      }
      if (mode === "absorbed") {
        assert.equal(state.absorbed, state.spawned);
        assert.equal(blasted, absorbed + Common.data.sleepwalkers.absorbBlastTicks);
        assert.ok(done, "next phase started");
      }
      if (mode === "killed") {
        assert.equal(state.absorbed, 0);
        assert.ok(blasted != null && blasted <= 8, "blast after killing: " + blasted);
        assert.ok(done, "next phase started");
      }
      if (mode === "stuck") {
        assert.equal(absorbed, active ? 32 : 16);
        assert.equal(state.absorbed, state.spawned);
        assert.equal(blasted, absorbed + Common.data.sleepwalkers.absorbBlastTicks);
        assert.ok(done, "next phase started");
      }
    });
  }
}

test("Phosani desperation claws keep their original five-set chains", async (t) => {
  const x = await setup(t, true, true);
  const { f } = x;
  f.stage = "desperate";
  const sets = recordChains(t, x);
  Specials.maybeSpecial(f, x.p);
  assert.equal(f.clawChain.count, 5);
  assert.equal(f.clawChain.again, true);
  for (let i = 0; i < 55; i++) await x.tick();
  assert.ok(sets.length >= 10, JSON.stringify(sets));
  for (let i = 1; i < 5; i++) assert.equal(sets[i] - sets[i - 1], 5);
});

for (const [file, key] of [
  ["ValPhosaniSpecialGap", keys[0]],
  ["ValPhosaniShorterClawChains", keys[1]],
  ["ValPhosaniSlowSleepwalkers", keys[2]],
]) {
  test(file + ": default and explicit switch values", () => {
    const plugin = require("../plugins/bosses/" + file + ".plugin.js");
    const context = process.env.NODE_TEST_CONTEXT;
    const argv = process.argv;
    let value;
    const api = { getPluginConfig: () => value, onCustomEvent() {} };
    plugin.register(api);
    try {
      assert.equal(plugin.SWITCH, key);
      assert.equal(plugin.isEnabled(), false);
      delete process.env.NODE_TEST_CONTEXT;
      process.argv = argv.filter((arg) => arg !== "--test");
      assert.equal(plugin.isEnabled(), true);
      value = false;
      assert.equal(plugin.isEnabled(), false);
      value = true;
      assert.equal(plugin.isEnabled(), true);
    } finally {
      process.argv = argv;
      if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
    }
    const cfg = plugin.config[key];
    assert.ok(cfg.label);
    assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
  });
}
