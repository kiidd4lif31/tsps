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
let two = true;
let keepPrayers = true;

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:phosaniTwoPhases") return two;
    if (key === "Val:nightmareKeepPrayers") return keepPrayers;
    if ([
      "Val:phosaniTotemsReduced", "Val:nightmareImpactTiming", "Val:nightmareFightFixes",
      "Val:phosaniShield200", "Val:phosaniSpecialGap", "Val:phosaniShorterClawChains",
      "Val:phosaniSlowSleepwalkers", "Val:nightmareSporesKeepRun",
    ].includes(key)) return true;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

async function setup(t, phosani) {
  const s = await scenario(t, {
    at: phosani ? [3808, 9779, 1] : [3808, 9756, 1],
    name: "TwoPhase" + (++serial),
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
  const placeFar = () => p.setLocation(d.tile([3872, 9946, 3]));
  return { s, p, d, f, tick, placeFar };
}



const Totems = require("../plugins/bosses/nightmare/Totems.Nightmare");

const fs = require("fs"), os = require("os"), path = require("path");
const Loot = require("../plugins/bosses/nightmare/Loot.Nightmare");
const Attacks = require("../plugins/bosses/nightmare/Attacks.Nightmare");
const Scoreboard = require("../plugins/bosses/nightmare/Scoreboard.Nightmare");

function pending(p, amount) {
  const part = new core.HitDamage(amount, core.HitMask.RED);
  return {
    getHits: () => [part],
    getTotalDamage: () => part.getDamage(),
    getCombatType: () => core.CombatType.MELEE,
    getAttacker: () => p,
    updateTotalDamage() {},
  };
}

test("two-phase switch defaults on live and off under tests; explicit values win", () => {
  const plugin = require("../plugins/bosses/ValPhosaniTwoPhases.plugin.js");
  const cfg = plugin.config[plugin.SWITCH];
  const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
  assert.equal(plugin.SWITCH, "Val:phosaniTwoPhases");
  assert.deepEqual(validateDeclaration(plugin.SWITCH, cfg), []);
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
  two = undefined;
  assert.equal(Common.phosaniTuning({ phosani: true }, "phosaniTwoPhases"), false);
  const context = process.env.NODE_TEST_CONTEXT, argv = process.argv;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((a) => a !== "--test");
    assert.equal(Common.phosaniTuning({ phosani: true }, "phosaniTwoPhases"), true);
    two = false;
    assert.equal(Common.phosaniTuning({ phosani: true }, "phosaniTwoPhases"), false);
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
  two = true;
  assert.equal(Common.phosaniTuning({ phosani: true }, "phosaniTwoPhases"), true);
  assert.equal(Common.phosaniTuning({ phosani: false }, "phosaniTwoPhases"), false);
});

test("every two-phase special pairing includes all six specials", () => {
  for (const first of [1, 2, 3, 4]) {
    const second = Specials.complementarySet(first);
    assert.notEqual(first, second);
    const all = [...Common.data.specials.phosaniOrder[first], ...Common.data.specials.phosaniOrder[second]];
    assert.deepEqual(all.sort(), ["curse", "flowers", "husks", "parasite", "spores", "surge"]);
  }
});

function track(t, x) {
  const { p, f, d } = x;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "two-phase-"));
  Scoreboard._useFile(path.join(dir, "scoreboard.json"));
  const data = { stages: new Set(), messages: [], animations: [], forms: [], events: [], loot: [], score: 0 };
  t.after(() => {
    Scoreboard._useFile(path.resolve("data/saves/nightmare-scoreboard.json"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const message = p.sendMessage;
  t.mock.method(p, "sendMessage", function (m, ...rest) { data.messages.push(m); return message.call(this, m, ...rest); });
  const perform = f.boss.performAnimation;
  t.mock.method(f.boss, "performAnimation", function (a, ...rest) {
    data.animations.push(a?.id ?? a?.getId?.());
    return perform.call(this, a, ...rest);
  });
  const transform = f.boss.setNpcTransformationId;
  t.mock.method(f.boss, "setNpcTransformationId", function (id, ...rest) {
    data.forms.push(id);
    return transform.call(this, id, ...rest);
  });
  data.splats = [];
  const show = f.boss.showHitsplat;
  t.mock.method(f.boss, "showHitsplat", function (damage, splat, health, ...rest) {
    if (splat === Common.data.hud.blastSplat) data.splats.push({ damage, current: health.current, max: health.max });
    return show.call(this, damage, splat, health, ...rest);
  });
  const emit = Common.api.emitCustomEvent.bind(Common.api);
  t.mock.method(Common.api, "emitCustomEvent", function (name, event, ...rest) {
    data.events.push({ name, event });
    return emit(name, event, ...rest);
  });
  const reward = Loot.reward;
  t.mock.method(Loot, "reward", function (...args) { data.loot.push(args[1].length); return reward.apply(this, args); });
  const won = Scoreboard.won;
  t.mock.method(Scoreboard, "won", function (...args) { data.score++; return won.apply(this, args); });

  data.tick = async () => {
    await x.tick();
    data.stages.add(f.stage);
  };
  data.charge = async () => {
    assert.equal(f.stage, "shield");
    f.hitBoss(pending(p, f.shield));
    assert.equal(f.stage, "totems");
    for (const totem of f.totems) Totems.hit(f, totem.npc, pending(p, f.totemMax));
    assert.equal(f.stage, "blast");
    for (let i = 0; i < Common.data.totems.hitTicks; i++) await data.tick();
  };
  data.next = async (phase) => {
    let sawWalkers = false;
    for (let i = 0; i < 80 && !(f.stage === "shield" && f.phase === phase) && f.stage !== "desperate"; i++) {
      await data.tick();
      if (f.walkers.length) {
        sawWalkers = true;
        for (const walker of f.walkers) {
          assert.equal(walker.__nightmareWalker.desperate, false);
          if (phosaniFight(f)) assert.equal(walker.__nightmareWalker.slow, true);
          walker.setHitpoints(0);
        }
      }
    }
    assert.ok(sawWalkers, "sleepwalkers appeared between phases");
  };
  data.coins = () => core.World.getItems()
    .filter((item) => item.getPrivateArea() === d.area && item.getItem?.()?.getId() === 995)
    .reduce((sum, item) => sum + item.getItem().getAmount(), 0);
  return data;
}
const phosaniFight = (f) => Boolean(f.phosani);

test("Phosani dies on the second totem blast and gives all rewards once", async (t) => {
  two = true;
  const x = await setup(t, true);
  const { f, p, d } = x;
  const tr = track(t, x);
  assert.equal(f.twoPhases, true);
  assert.equal(f.phaseCount, 2);
  assert.equal(f.hitpoints, 3200);
  assert.equal(f.shield, 200);

  for (const name of ["phosaniSpecialGap", "phosaniShorterClawChains", "phosaniSlowSleepwalkers", "phosaniTotemsReduced", "phosaniTwoPhases"]) {
    assert.equal(Common.phosaniTuning(f, name), true, name);
  }
  assert.equal(Common.impactTiming(), true);
  assert.equal(Common.sporesKeepRun(), true);
  assert.equal(Common.keepPrayers(), true);

  const checkPhase = (phase) => {
    assert.equal(f.phase, phase);
    assert.equal(f.stage, "shield");
    assert.equal(f.shield, 200);
    assert.deepEqual(f.specials.order.list, Common.data.specials.phosaniOrder[String(f.sets[phase - 1])]);
    assert.ok(f.specials.untilSpecial >= Common.data.specials.gap[0] + 1);
  };
  checkPhase(1);

  await tr.charge();
  assert.equal(f.totemMax, 80);
  assert.equal(f.hitpoints, 1600);
  assert.equal(f.stage, "blast");
  assert.equal(f.hudValues().current / f.hudValues().maximum, 0.5);
  assert.deepEqual(tr.splats, [{ damage: 1600, current: 1600, max: 3200 }]);
  assert.equal(Common.count(p, Common.PHOSANI_KILLS_ATTRIBUTE), 0);

  await tr.next(2);
  checkPhase(2);
  assert.equal(f.hudValues().current, 200);
  assert.equal(f.hudValues().maximum, 200);
  assert.equal(f.healthBar().current, 1600);

  const PH = core.PrayerHandler ?? require("../dist/game/content/PrayerHandler").PrayerHandler;
  p.getSkillManager().setMaxLevel(core.Skill.PRAYER, 99);
  p.getSkillManager().setCurrentLevel(core.Skill.PRAYER, 99, true);
  PH.activatePrayerPrayerId(p, PH.PROTECT_FROM_MAGIC);
  const originalRandom = Math.random;
  try {
    Math.random = () => 0.1;
    x.placeFar();
    Attacks.attack(f, p);
  } finally {
    Math.random = originalRandom;
  }
  assert.equal(Common.protectedStyle(p), "magic", "keep prayers still protects the second phase");

  await tr.charge();
  assert.equal(f.hitpoints, 0);
  assert.equal(f.stage, "dead");
  assert.equal(f.hudValues().current, 0);
  assert.equal(f.hudValues().maximum, 3200);
  assert.deepEqual(tr.splats[1], { damage: 1600, current: 0, max: 3200 });
  f.totemsCharged();
  f.dying();

  for (let i = 0; i < 50; i++) await tr.tick();
  assert.equal(f.state, "slain");
  assert.equal(f.stage, "dead");
  assert.equal(tr.stages.has("desperate"), false);
  assert.equal(tr.forms.includes(Common.data.npcs.phosani.desperation), false);
  assert.equal(tr.messages.includes(Common.data.fight.messages.survives), false);
  assert.equal(tr.messages.includes(Common.data.fight.messages.lashes), false);
  assert.equal(f.walkers.length, 0);
  assert.equal(tr.animations.filter((id) => id === Common.data.kill.deathAnim).length, 1);
  assert.ok(tr.forms.includes(Common.data.npcs.phosani.dying));
  assert.ok(tr.forms.includes(Common.data.npcs.phosani.dead));

  const events = (name) => tr.events.filter((e) => e.name === name);
  assert.deepEqual(tr.loot, [1]);
  const rolls = events("npc-drops:roll").filter((e) => e.event.player === p);
  assert.equal(rolls.length, 1);
  assert.ok(rolls[0].event.drops.length > 0);
  assert.equal(Common.count(p, Common.PHOSANI_KILLS_ATTRIBUTE), 1);
  assert.equal(Common.count(p, Common.KILLS_ATTRIBUTE), 0);
  assert.ok(Common.count(p, Common.PHOSANI_BEST_ATTRIBUTE) > 0);
  assert.equal(events("nightmare:killed").length, 1);
  assert.equal(events("boss:personal-best").length, 1);
  assert.ok(tr.messages.some((m) => String(m).includes("Fight duration:") && String(m).includes("new personal best")));
  assert.equal(tr.coins(), 650000);
  assert.equal(tr.score, 1);
  const hud = events("boss-hud:update").map((e) => e.event);
  assert.ok(hud.some((h) => h.current === 1600 && h.maximum === 3200));
  assert.ok(hud.some((h) => h.current === 0 && h.maximum === 3200));
  assert.equal(f.hudShown.size, 0);

  Dream.leave(p);
  await x.s.ticks(4);
  assert.equal(Dream.dreamOf(p), null);
  assert.equal(d.ended, true);
});

test("with the two-phase switch off, Phosani keeps three blasts and her desperation phase", async (t) => {
  two = false;
  const x = await setup(t, true);
  const { f } = x;
  const tr = track(t, x);
  assert.equal(f.phaseCount, 3);
  assert.equal(f.sets.length, 3);
  await tr.charge();
  assert.equal(f.hitpoints, 3200 - 1066);
  await tr.next(2);
  await tr.charge();
  assert.equal(f.hitpoints, 3200 - 2132);
  await tr.next(3);
  await tr.charge();
  assert.equal(f.hitpoints, 1);
  await tr.next(4);
  assert.equal(f.stage, "desperate");
  assert.equal(f.hitpoints, 150);
  assert.equal(tr.loot.length, 0);
});

test("normal Nightmare still takes three totem blasts with the two-phase switch on", async (t) => {
  two = true;
  const x = await setup(t, false);
  const { f } = x;
  const tr = track(t, x);
  assert.equal(f.twoPhases, false);
  assert.equal(f.phaseCount, 3);
  for (let phase = 1; phase <= 3; phase++) {
    await tr.charge();
    assert.equal(f.hitpoints, 2400 - 800 * phase);
    if (phase < 3) await tr.next(phase + 1);
  }
  assert.equal(f.stage, "dead");
  for (let i = 0; i < 25; i++) await tr.tick();
  assert.equal(f.state, "slain");
  assert.equal(Common.count(x.p, Common.KILLS_ATTRIBUTE), 1);
});

test("pet and unique drops are still delivered after the second blast", async (t) => {
  two = true;
  const x = await setup(t, true);
  const { f, p } = x;
  const ids = core.ItemIdentifiers ?? require("../dist/util/ItemIdentifiers").ItemIdentifiers;
  const original = Common.api.emitCustomEvent.bind(Common.api);
  const PET = 24491;
  let forced = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "two-phase-pet-"));
  Scoreboard._useFile(path.join(dir, "scoreboard.json"));
  t.after(() => {
    Scoreboard._useFile(path.resolve("data/saves/nightmare-scoreboard.json"));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  t.mock.method(Common.api, "emitCustomEvent", function (name, event, ...rest) {
    const result = original(name, event, ...rest);
    if (name === "npc-drops:roll-table" && event.player === p) {
      forced++;
      event.drops.push({ itemId: PET, amount: 1 }, { itemId: ids.NIGHTMARE_STAFF, amount: 1 });
    }
    return result;
  });
  const delivered = [];
  const manager = Common.api.getItemOnGroundManager();
  const register = manager.registerLocation;
  t.mock.method(manager, "registerLocation", function (player, item, ...rest) {
    if (player === p) delivered.push(item.getId());
    return register.call(this, player, item, ...rest);
  });

  f.stage = "totems";
  Loot.credit(f, p, "shield", 200);
  Loot.credit(f, p, "totems", 80);
  f.totemsCharged();
  for (let i = 0; i < 3; i++) await x.tick();
  assert.equal(f.hitpoints, 1600);
  f.events = [];
  Specials.interrupt(f);
  Sleepwalkers.clear(f);
  f.startPhase(2);
  f.shieldBroken();
  for (const totem of f.totems) Totems.hit(f, totem.npc, pending(p, f.totemMax));
  for (let i = 0; i < 25; i++) await x.tick();
  assert.equal(f.state, "slain");
  assert.equal(forced, 1);
  assert.equal(delivered.filter((id) => id === ids.NIGHTMARE_STAFF).length, 1);
  const pets = [...core.World.getNpcsOwnedBy(p)].filter((npc) => npc.getId() === 9399);
  assert.equal(pets.length, 1, "Little Nightmare pet spawned once");
});

test("disabling keep prayers moves Phosani's prayer disable to the second phase", async (t) => {
  two = true;
  keepPrayers = false;
  try {
    const x = await setup(t, true);
    const { f, p } = x;
    const PH = require("../dist/game/content/PrayerHandler").PrayerHandler;
    p.getSkillManager().setMaxLevel(core.Skill.PRAYER, 99);
    p.getSkillManager().setCurrentLevel(core.Skill.PRAYER, 99, true);
    for (const phase of [1, 2]) {
      f.phase = phase;
      PH.activatePrayerPrayerId(p, PH.PROTECT_FROM_MAGIC);
      x.placeFar();
      const originalRandom = Math.random;
      try { Math.random = () => 0.1; Attacks.attack(f, p); } finally { Math.random = originalRandom; }
      assert.equal(Common.protectedStyle(p), phase === 1 ? "magic" : null);
    }
  } finally {
    keepPrayers = true;
  }
});
