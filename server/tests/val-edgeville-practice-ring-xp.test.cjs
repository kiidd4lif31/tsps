"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-edgeville-practice-ring-xp");
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));

test("Practice Ring gives no melee, ranged, magic, or delayed XP, and normal XP resumes after every exit", async () => {
  delete process.env.DISABLE_PLAYER_BOTS;
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");
  const { ObjectDefinition } = req("dist/game/definition/ObjectDefinition");

  // Use stock world.json Bots:allowedActivities (only "developer" + minigames, NOT a custom string)
  PM.pluginConfigCache = {
    "Bots:allowedActivities": ["bounty-hunter", "last-man-standing", "castle-wars", "soul-wars", "pest-control", "developer"],
    "Val:edgevillePracticeRing": true,
  };

  const savedConsole = {};
  for (const k of ["log", "info", "warn"]) {
    savedConsole[k] = console[k];
    console[k] = () => {};
  }

  try {
    await CachePipeline.initialize(ROOT);
    PM.loadFromDirectory(path.join(ROOT, "plugins"));
    RegionManager.init();
    for (const dx of [-64, 0, 64]) {
      for (const dy of [-64, 0, 64]) {
        RegionManager.loadMapFiles(3079 + dx, 3492 + dy);
      }
    }
    PM.emitServerStartup({});

    const core = PM.getCoreApi();
    const {
      World, Player, PlayerSession, Location, MapObjects, GameObject,
      CombatFactory, AreaManager, Skill, Item, PendingHit, HitDamage, HitMask,
      ItemOnGroundManager,
    } = core;
    const Ring = req("plugins/world/ValEdgevillePracticeRing.plugin");
    const T = Ring._test;
    const Presets = req("plugins/modes/pvp/Presets.PvpMode");
    const Host = req("plugins/bots/Host.Bots");

    assert.equal(Presets.isEnabled(), false, "PvpMode stays disabled");

    // 1. Verify cache object definitions for Combat Ring ropes and mats
    const ropeDef = ObjectDefinition.forId(T.RING_ROPE_ID);
    assert.equal(ropeDef.getName(), "Combat ring");
    assert.equal(ropeDef.getInteractions()[0], "Climb-over");
    for (const matId of [T.RING_MAT_CORNER_ID, T.RING_MAT_SIDE_ID, T.RING_MAT_MIDDLE_ID]) {
      const matDef = ObjectDefinition.forId(matId);
      assert.equal(matDef.getName(), "Combat ring");
      assert.equal(matDef.isSolid(), false);
    }

    // 2. Verify house z=0 walls/furniture and z=1 roof are removed for clients & collision is cleared
    const removedInHouse = World.getRemovedObjects().filter((o) => {
      const l = o.getLocation();
      return l.getX() >= T.HOUSE_FOOTPRINT.minX && l.getX() <= T.HOUSE_FOOTPRINT.maxX
        && l.getY() >= T.HOUSE_FOOTPRINT.minY && l.getY() <= T.HOUSE_FOOTPRINT.maxY;
    });
    assert.ok(removedInHouse.some((o) => o.getLocation().getZ() === 0), "z=0 house objects recorded in World.getRemovedObjects()");
    assert.ok(removedInHouse.some((o) => o.getLocation().getZ() === 1), "z=1 roof objects recorded in World.getRemovedObjects()");

    for (let x = T.RING_INTERIOR.minX; x <= T.RING_INTERIOR.maxX; x++) {
      for (let y = T.RING_INTERIOR.minY; y <= T.RING_INTERIOR.maxY; y++) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < T.RING_INTERIOR.minX || nx > T.RING_INTERIOR.maxX || ny < T.RING_INTERIOR.minY || ny > T.RING_INTERIOR.maxY) continue;
          assert.equal(
            RegionManager.canMove(x, y, nx, ny, 0, 1, 1, null),
            true,
            "interior step (" + x + "," + y + ")->(" + nx + "," + ny + ") must be unclipped"
          );
        }
      }
    }
    assert.equal(RegionManager.canMove(3079, 3496, 3079, 3497, 0, 1, 1, null), false, "north rope blocks walking out");
    assert.equal(RegionManager.canMove(3079, 3489, 3079, 3488, 0, 1, 1, null), false, "south rope blocks walking out");
    assert.equal(RegionManager.canMove(3077, 3492, 3076, 3492, 0, 1, 1, null), false, "west rope blocks walking out");
    assert.equal(RegionManager.canMove(3081, 3492, 3082, 3492, 0, 1, 1, null), false, "east rope blocks walking out");

    // 3. Create real human player outside the ring
    const fakeChannel = { writeAndFlush() {}, disconnect() {}, close() {}, connected: true };
    const human = new Player(new PlayerSession(fakeChannel));
    human.setUsername("ValRingHero");
    human.setAttribute("bot-skip-persistence", true);
    human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
    World.getPlayers().add(human);
    human.setRegistered(true);
    for (const s of Skill.values()) {
      human.getSkillManager().setMaxLevel(s, 99, false);
      human.getSkillManager().setCurrentLevel(s, 99, false);
    }
    human.getInventory().add(new Item(4151, 1));  // Abyssal whip
    human.getInventory().add(new Item(11802, 1)); // Armadyl godsword
    AreaManager.process(human);

    const step = async (ticks) => {
      for (let t = 0; t < ticks; t++) {
        World.process();
        await new Promise((r) => setImmediate(r));
      }
    };
    const sm = human.getSkillManager();
    const skills = Skill.values().filter((s) => s && typeof s === "object");
    for (const s of skills) {
      sm.setMaxLevel(s, 70, false);
      sm.setExperience(s, 829000);
      sm.setCurrentLevel(s, 70, false);
    }
    const other = new Player(new PlayerSession(fakeChannel));
    other.setUsername("ValRingOther");
    other.setAttribute("bot-skip-persistence", true);
    other.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
    World.getPlayers().add(other);
    other.setRegistered(true);

    const snapshot = () => skills.map((s) => sm.getExperience(s));
    const { MagicCombatMethod } = req("dist/game/content/combat/method/impl/MagicCombatMethod");
    const { CombatSpells } = req("dist/game/content/combat/magic/CombatSpells");

    const makeHit = (method, target, damage = 5, delay = 3) => {
      const hit = new PendingHit(human, target, method, {
        delay, damage, rollAccuracy: false,
        experienceSkills: method.type() === req("dist/game/content/combat/CombatType").CombatType.RANGED
          ? [Skill.RANGED.getIndex()]
          : method.type() === req("dist/game/content/combat/CombatType").CombatType.MAGIC
            ? [Skill.MAGIC.getIndex()]
            : [Skill.ATTACK.getIndex()],
      });
      return hit;
    };
    const begin = async () => {
      const start = T.startPracticeMatch(human, "easy");
      assert.equal(start.ok, true);
      await step(3);
      let bot = [...World.getPlayers()].find((p) => p && p.getUsername() === start.botUsername);
      assert.ok(bot, "practice bot online");
      sm.setCurrentLevel(Skill.HITPOINTS, 70, false);
      return bot;
    };
    const keepAlive = (bot) => {
      sm.setCurrentLevel(Skill.HITPOINTS, 70, false);
      bot.getSkillManager().setCurrentLevel(Skill.HITPOINTS, bot.getSkillManager().getMaxLevel(Skill.HITPOINTS), false);
    };

    // Control: normal combat XP is awarded outside a match.
    const outsideBefore = snapshot();
    CombatFactory.rewardExp(human, makeHit(CombatFactory.MELEE_COMBAT, other));
    assert.notDeepEqual(snapshot(), outsideBefore, "combat XP is awarded before entering");

    let bot = await begin();
    const beforeFight = snapshot();
    let dealt = false;
    for (let t = 0; t < 40 && T.getActiveMatch(); t++) {
      const hp = bot.getHitpoints();
      human.getCombat().attack(bot);
      await step(1);
      if (bot.getHitpoints() < hp) dealt = true;
      keepAlive(bot);
    }
    assert.ok(T.getActiveMatch(), "melee practice match still active");
    assert.equal(dealt, true, "real melee fight damaged the practice bot");
    assert.deepEqual(snapshot(), beforeFight, "real melee fight gives 0 XP");

    // Ranged and magic hits through the real hit pipeline.
    for (const method of [CombatFactory.MELEE_COMBAT, CombatFactory.RANGED_COMBAT, CombatFactory.MAGIC_COMBAT]) {
      human.getCombat().setCastSpell(method === CombatFactory.MAGIC_COMBAT ? CombatSpells.WIND_STRIKE : null);
      const hit = makeHit(method, bot, 5, 1);
      CombatFactory.addPendingHit(hit);
      await step(3);
      keepAlive(bot);
      assert.deepEqual(snapshot(), beforeFight, "queued combat hit gives 0 XP");
    }

    // Actual spell casting, forcing one accurate cast and one splash.
    const magic = new MagicCombatMethod();
    const { AccuracyFormulasDpsCalc } = req("dist/game/content/combat/formula/AccuracyFormulasDpsCalc");
    const castSpell = (target, accurate) => {
      const original = AccuracyFormulasDpsCalc.rollAccuracy;
      AccuracyFormulasDpsCalc.rollAccuracy = () => accurate;
      try {
        human.getCombat().setCastSpell(CombatSpells.WIND_STRIKE);
        magic.start(human, target);
        const hits = magic.hits(human, target);
        magic.finished(human, target);
        assert.equal(hits[0].isAccurate(), accurate, accurate ? "accurate spell" : "splashed spell");
        return hits;
      } finally {
        AccuracyFormulasDpsCalc.rollAccuracy = original;
      }
    };
    for (const accurate of [true, false]) {
      for (const hit of castSpell(bot, accurate)) CombatFactory.addPendingHit(hit);
      assert.deepEqual(snapshot(), beforeFight, "magic cast or splash gives 0 XP");
    }
    await step(5);
    assert.deepEqual(snapshot(), beforeFight, "magic casts and splashes give 0 XP");

    for (const s of skills) {
      const b = snapshot();
      sm.addExperiences(s, 10);
      sm.addFixedExperience(s, 10);
      assert.deepEqual(snapshot(), b, "no XP for " + s.getName());
      assert.equal(sm.canGainExperience(s, 10), false);
    }
    const otherBefore = other.getSkillManager().getExperience(Skill.ATTACK);
    other.getSkillManager().addExperiences(Skill.ATTACK, 10);
    assert.ok(other.getSkillManager().getExperience(Skill.ATTACK) > otherBefore, "another player outside the match still gains XP");

    // A delayed hit from this match landing after the match ended must not award XP.
    const delayed = makeHit(CombatFactory.RANGED_COMBAT, bot, 5, 5);
    CombatFactory.addPendingHit(delayed);
    T.endMatch("forfeit");
    await step(2);
    // Controls outside the match: ranged and magic hits and spells still award XP.
    for (const method of [CombatFactory.RANGED_COMBAT, CombatFactory.MAGIC_COMBAT]) {
      human.getCombat().setCastSpell(method === CombatFactory.MAGIC_COMBAT ? CombatSpells.WIND_STRIKE : null);
      const b = snapshot();
      CombatFactory.rewardExp(human, makeHit(method, other, 5));
      assert.notDeepEqual(snapshot(), b, "normal ranged/magic combat XP outside the match");
    }
    for (const accurate of [true, false]) {
      const b = snapshot();
      castSpell(other, accurate);
      assert.notDeepEqual(snapshot(), b, "normal spell cast and splash XP outside the match");
    }
    human.getCombat().reset();
    const afterForfeit = snapshot();
    CombatFactory.rewardExp(human, makeHit(CombatFactory.MELEE_COMBAT, bot, 5));
    CombatFactory.awardCombatExperience(human, bot, Skill.MAGIC, 20);
    assert.deepEqual(snapshot(), afterForfeit, "delayed combat XP against the old practice bot is blocked");

    // Execute a surviving delayed hit to exercise landing effects after the match.
    const exits = [
      ["loss", (b) => human.decrementHealth(new HitDamage(human.getHitpoints() + 25, HitMask.RED))],
      ["win", (b) => b.decrementHealth(new HitDamage(b.getHitpoints() + 25, HitMask.RED))],
      ["forfeit", () => T.endMatch("forfeit")],
      ["teleport", () => human.moveTo(new Location(3222, 3218, 0))],
      ["timeout", () => { const m = T.getActiveMatch(); m.startedAt = Date.now() - 31 * 60 * 1000; }],
      ["shutdown", () => T.onShutdown()],
      ["logout", () => human.onLogout()],
    ];

    let delayedChecked = false;
    let landingEffects = 0;
    for (const [name, exit] of exits) {
      human.setRegistered(true);
      if (![...World.getPlayers()].includes(human)) World.getPlayers().add(human);
      human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, 0));
      await step(2);
      bot = await begin();
      const b0 = snapshot();
      let landing = null;
      if (!delayedChecked && name === "forfeit") {
        // Target another entity only to keep a delayed practice hit executable after the bot despawns.
        landing = makeHit(CombatFactory.MAGIC_COMBAT, other, 5, 5);
        PM.emitCustomEvent("combat:hit-queued", { player: human, target: bot, hit: landing });
        const method = landing.getCombatMethod();
        const originalAfter = method.handleAfterHitEffects;
        method.handleAfterHitEffects = function () { landingEffects++; human.getSkillManager().addExperiences(Skill.MAGIC, 35); };
        landing.__restore = () => { method.handleAfterHitEffects = originalAfter; };
      }
      sm.addExperiences(Skill.ATTACK, 10);
      assert.deepEqual(snapshot(), b0, name + ": XP blocked during match");
      exit(bot);
      await step(3);
      assert.equal(T.getActiveMatch(), null, name + " ends the match");
      assert.deepEqual(snapshot(), b0, name + ": no delayed XP");
      if (landing) {
        try {
          other.getSkillManager().setCurrentLevel(Skill.HITPOINTS, 10, false);
          sm.setCurrentLevel(Skill.HITPOINTS, 70, false);
          CombatFactory.executeHit(landing);
          assert.equal(landingEffects, 1, "late practice hit actually landed");
          assert.deepEqual(snapshot(), b0, "late landing effects from a practice hit give 0 XP");
          other.getSkillManager().setCurrentLevel(Skill.HITPOINTS, 10, false);
          CombatFactory.executeHit(makeHit(CombatFactory.MAGIC_COMBAT, other, 5, 0));
          assert.equal(landingEffects, 2, "normal hit landed");
          assert.notDeepEqual(snapshot(), b0, "normal landing effects outside a match give XP");
        } finally {
          landing.__restore();
        }
        delayedChecked = true;
      }
      const attackBefore = sm.getExperience(Skill.ATTACK);
      sm.addExperiences(Skill.ATTACK, 10);
      assert.ok(sm.getExperience(Skill.ATTACK) > attackBefore, name + ": XP resumes immediately after exit");
      const c0 = snapshot();
      CombatFactory.rewardExp(human, makeHit(CombatFactory.RANGED_COMBAT, other, 5));
      assert.notDeepEqual(snapshot(), c0, name + ": normal combat XP resumes");
    }
  } finally {
    Object.assign(console, savedConsole);
  }
});
