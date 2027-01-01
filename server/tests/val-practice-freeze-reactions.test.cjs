"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-practice-freeze");
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));

test("practice bots react to freezes in both directions", async (t) => {
  delete process.env.DISABLE_PLAYER_BOTS;
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");
  PM.pluginConfigCache = { "Val:edgevillePracticeRing": true, "Val:practiceBotUpgrades": true };
  for (const k of ["log", "info", "warn"]) console[k] = () => {};
  await CachePipeline.initialize(ROOT);
  PM.loadFromDirectory(path.join(ROOT, "plugins"));
  RegionManager.init();
  for (const dx of [-128, -64, 0, 64, 128]) for (const dy of [-128, -64, 0, 64, 128]) RegionManager.loadMapFiles(3090 + dx, 3520 + dy);
  PM.emitServerStartup({});

  const core = PM.getCoreApi();
  const { World, Player, PlayerSession, Location, AreaManager, Skill, TimerKey, CombatFactory, CombatSpells } = core;
  const Factory = CombatFactory ?? req("dist/game/content/combat/CombatFactory").CombatFactory;
  const Spells = CombatSpells ?? req("dist/game/content/combat/magic/CombatSpells").CombatSpells;
  const { PendingHit } = req("dist/game/content/combat/hit/PendingHit");
  const T = req("plugins/world/ValEdgevillePracticeRing.plugin")._test;
  const Host = req("plugins/bots/Host.Bots");
  const Up = req("plugins/bots/ValPracticeBotUpgrades.plugin");
  const E = req("plugins/bots/bot-scripts/pvp/PvpEffects.BotScripts");
  const Game = req("plugins/bots/bot-scripts/pvp/Game.BotScripts");
  const H = req("plugins/player-sdk/Handles.PlayerSdk");
  const I = Up._test.I;
  const step = async (n) => { for (let i = 0; i < n; i++) { World.process(); await new Promise((r) => setImmediate(r)); } };

  const human = new Player(new PlayerSession({ writeAndFlush() {}, disconnect() {}, close() {}, connected: true }));
  human.setUsername("ValFreezeHero");
  human.setAttribute("bot-skip-persistence", true);
  human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
  World.getPlayers().add(human);
  human.setRegistered(true);
  for (const s of Skill.values()) { human.getSkillManager().setMaxLevel(s, 99, false); human.getSkillManager().setCurrentLevel(s, 99, false); }
  AreaManager.process(human);

  const originalTurn = Up.practiceFreezeTurn;
  let job = null;
  Up.practiceFreezeTurn = function (player, state, target, nowMs) {
    if (job && (!job.name || String(Game.server().name(player)) === job.name)) {
      const current = job;
      job = null;
      try { current.fn({ player, state, target, nowMs }); }
      catch (e) { current.error = e; throw e; }
      finally { current.done = true; }
      return;
    }
    return originalTurn.apply(this, arguments);
  };

  const melee = { easy: I.DSCIM, medium: I.WHIP, hard: I.WHIP, elite: I.ABYSSAL_TENTACLE };

  function spellHits(caster, victim, spell, accurate) {
    const combat = caster.getCombat();
    const previous = combat.getCastSpell();
    const prepare = PendingHit.prototype.prepareHits;
    combat.setCastSpell(spell);
    PendingHit.prototype.prepareHits = function (...args) {
      const result = prepare.apply(this, args);
      if (this.attacker === caster && this.target === victim) {
        this.accurate = accurate;
        this.totalDamage = accurate ? 3 : 0;
        if (result?.[0]?.setDamage) result[0].setDamage(this.totalDamage);
      }
      return result;
    };
    try {
      return Factory.MAGIC_COMBAT.hits(caster, victim);
    } finally {
      PendingHit.prototype.prepareHits = prepare;
      combat.setCastSpell(previous);
    }
  }

  try {
    for (const tier of ["easy", "medium", "hard", "elite"]) {
      await t.test(tier, async (st) => {
        const match = T.startPracticeMatch(human, tier);
        assert.equal(match.ok, true);
        await step(5);
        const bot = [...World.getPlayers()].find((p) => p && p.getUsername() === match.botUsername);
        assert.ok(bot);
        const state = Host.entryOf(match.botUsername)?.state;
        assert.equal(state?.pvp?.practiceKitApplied, true);

        const run = async (fn) => {
          const current = { name: bot.getUsername(), done: false };
          current.fn = (ctx) => {
            const S = Game.server();
            const p = ctx.player;
            const target = H.handleOf(human);
            const realCycle = World.getProcessCycle;
            let offset = 0;
            World.getProcessCycle = function () { return realCycle.apply(this, arguments) + offset; };
            const place = (entity, x, y) => { entity.getMovementQueue().reset(); entity.setLocation(new Location(x, y, 0)); };
            const equip = (id) => {
              if (S.equipment(p)[Game.data().slots.weapon]?.id === id) return;
              const slot = S.inventory(p).findIndex((it) => it?.id === id);
              assert.ok(slot >= 0, tier + " has item " + id);
              E.equip(p, id, slot);
              assert.equal(S.equipment(p)[Game.data().slots.weapon]?.id, id);
            };
            const setup = (bx, by, hx, hy) => {
              for (const entity of [bot, human]) {
                entity.getTimers().cancel(TimerKey.FREEZE);
                entity.getTimers().cancel(TimerKey.FREEZE_IMMUNITY);
              }
              bot.getCombat().reset();
              bot.getCombat().setCastSpell(null);
              bot.getCombat().setAutocastSpell?.(null);
              bot.setSpecialActivated(false);
              place(bot, bx, by);
              place(human, hx, hy);
              state.pvp.practiceElitePlan = null;
              state.pvp.practiceFreezeAction = null;
              state.pvp.practiceLastSeedCycle = -99;
              state.pvp.targetUsername = human.getUsername();
              state.pvp.targetPlayer = target;
              Up._test.practiceTargetFrozen(p, state, target);
              // Let any immunity from the preceding scenario expire.
              offset += 10;
              const m = Up._test.attachFreezeObserver(p, state);
              m.characters.clear();
              m.casts.clear();
              m.lastMove = null;
              bot.setSpecialPercentage(100);
              bot.getCombat().setAttackDelay(3);
              equip(melee[tier]);
            };
            const advance = (n) => { offset += n; };
            fn({ ...ctx, S, p, target, setup, equip, place, advance, runTurn: () => originalTurn(p, state, target, ctx.nowMs) });
          };
          job = current;
          for (let i = 0; i < 5 && !current.done; i++) {
            if (human.getHitpoints() < 70) human.getSkillManager().setCurrentLevel(Skill.HITPOINTS, 99, true);
            await step(1);
          }
          job = null;
          if (current.error) throw current.error;
          assert.equal(current.done, true, "bot turn executed");
        };

        try {
          await st.test("is barraged at a distance and switches from melee to a distance attack", async () => {
            await run(({ S, p, target, setup, advance, nowMs, runTurn }) => {
              setup(3079, 3490, 3079, 3493);
              E.attack(p, target);
              const hits = spellHits(human, bot, Spells.ICE_BARRAGE, true);
              assert.ok(hits.length > 0);
              assert.equal(bot.getTimers().has(TimerKey.FREEZE), true, "incoming barrage froze the bot");
              assert.ok(state.pvp.practiceSelfFreeze, "incoming freeze event recorded immediately");
              bot.resetUpdating();
              human.resetUpdating();

              const controller = req("plugins/bots/bot-scripts/pvp/PvpFight.BotScripts").pvpRuntime().controller;
              if (tier === "easy") {
                runTurn();
                assert.equal(bot.getEquipment().getItems()[3].getId(), melee.easy, "easy reacts later");
                advance(3);
              }
              controller.tick({ player: p, state, nowMs });
              const reach = S.attackReach(p);
              assert.ok(["magic", "ranged"].includes(reach.style), tier + " uses a distance attack, got " + JSON.stringify(reach));
              assert.equal(S.target(p), target, tier + " still attacks the opponent");
              if (tier !== "easy") {
                const prayers = tier === "medium" ? null : {
                  magic: Game.data().prayers.AUGURY,
                  ranged: Game.data().prayers.RIGOUR,
                };
assert.equal((reach.style === "magic" ? ["AUGURY", "MYSTIC_MIGHT", "MYSTIC_LORE"] : ["RIGOUR", "EAGLE_EYE", "HAWK_EYE"]).some((n) => S.prayerActive(p, Game.data().prayers[n])), true, tier + " matching offensive prayer");
              }
              if (tier === "hard" || tier === "elite") {
                const protection = Game.data().protectingPrayer("melee");
                assert.equal(S.prayerActive(p, protection), true, tier + " anticipates a melee rush");
              }
            });
          });

          if (tier === "hard" || tier === "elite") {
            await st.test("distinguishes splashed, immune and landed barrages before following up", async () => {
              await run(({ S, p, target, setup, place, advance, runTurn }) => {
                setup(3079, 3491, 3079, 3492);
                let hits = spellHits(bot, human, Spells.ICE_BARRAGE, false);
                assert.equal(state.pvp.practiceFreezeCast.result, "splashed");
                for (const h of hits) Factory.MAGIC_COMBAT.handleAfterHitEffects(h);
                bot.resetUpdating(); human.resetUpdating();
                runTurn();
                assert.equal(S.frozen(target), false);
                assert.equal(state.pvp.practiceFreezeAction, null, "splash does not trigger a freeze follow-up");

                setup(3079, 3492, 3079, 3492);
                hits = spellHits(bot, human, Spells.ICE_BARRAGE, true);
                assert.equal(state.pvp.practiceFreezeCast.result, "landed");
                assert.equal(S.frozen(target), true);
                for (const h of hits) Factory.MAGIC_COMBAT.handleAfterHitEffects(h);
                assert.equal(state.pvp.practiceFreezeCast.result, "landed", "later damage impact keeps the landed result");
                bot.resetUpdating(); human.resetUpdating();
                runTurn();
                assert.ok(["rush", "step-out"].includes(state.pvp.practiceFreezeAction?.action), "steps off a frozen opponent");
                const action = state.pvp.practiceFreezeAction;
                assert.ok(action.x !== 3079 || action.y !== 3492);

                // The target thaws and remains briefly immune.
                human.getTimers().cancel(TimerKey.FREEZE);
                assert.equal(human.getTimers().has(TimerKey.FREEZE_IMMUNITY), true);
                state.pvp.practiceFreezeAction = null;
                place(bot, 3079, 3491);
                place(human, 3079, 3492);
                hits = spellHits(bot, human, Spells.ICE_BARRAGE, true);
                assert.equal(state.pvp.practiceFreezeCast.result, "immune");
                assert.equal(S.frozen(target), false);
                runTurn();
                assert.equal(state.pvp.practiceFreezeAction, null, "immune target does not trigger a freeze follow-up");
                assert.equal(Up._test.practiceTargetImmune(p, state, target), true);

                setup(3079, 3491, 3079, 3492);
                human.getPrayerActive()[Game.data().protectingPrayer("melee")] = true;
                human.getPrayerActive()[Game.data().protectingPrayer("magic")] = true;
                spellHits(bot, human, Spells.ICE_BARRAGE, true);
                runTurn();
assert.equal(state.pvp.practiceFreezeAction?.action, "step-out");
                assert.ok(Math.max(Math.abs(state.pvp.practiceFreezeAction.x - 3079), Math.abs(state.pvp.practiceFreezeAction.y - 3492)) >= 2);

                setup(3079, 3490, 3079, 3492);
                bot.setSpecialPercentage(100);
                const humanPrayers = human.getPrayerActive?.();
                if (Array.isArray(humanPrayers)) humanPrayers.fill(false);
                spellHits(bot, human, Spells.ICE_BARRAGE, true);
                runTurn();
                assert.equal(state.pvp.practiceFreezeAction?.action, "rush");
                assert.equal(Math.abs(state.pvp.practiceFreezeAction.x - 3079) + Math.abs(state.pvp.practiceFreezeAction.y - 3492), 1);

                // Recorded success becomes stale as soon as the target is free.
                human.getTimers().cancel(TimerKey.FREEZE);
                state.pvp.practiceFreezeAction = null;
                advance(1);
                runTurn();
                assert.equal(state.pvp.practiceFreezeAction, null, "thawed target is not still treated as frozen");
              });
            });

            await st.test("uses its own immunity after thawing", async () => {
              await run(({ p, setup, runTurn }) => {
                setup(3079, 3491, 3079, 3492);
                Factory.freezeTicks(bot, 32, null, human, "ice");
                runTurn();
                bot.getTimers().cancel(TimerKey.FREEZE);
                state.pvp.practiceFreezeAction = null;
                runTurn();
                assert.equal(state.pvp.practiceFreezeAction?.action, "step-out");
                assert.equal(state.pvp.practiceFreezeAction?.immunity, true);
                assert.ok(p);
              });
            });
          }

          if (tier === "medium") {
            await st.test("records a standard binding spell when it lands", async () => {
              await run(({ setup, S, target }) => {
                setup(3079, 3490, 3079, 3493);
                let hits = spellHits(bot, human, Spells.SNARE, false);
                for (const h of hits) Factory.MAGIC_COMBAT.handleAfterHitEffects(h);
                assert.equal(state.pvp.practiceFreezeCast?.result, "splashed");
                hits = spellHits(bot, human, Spells.SNARE, true);
                for (const h of hits) Factory.MAGIC_COMBAT.handleAfterHitEffects(h);
                assert.equal(S.frozen(target), true);
                assert.equal(state.pvp.practiceFreezeCast?.result, "landed");
              });
            });
          }

          if (tier === "elite") {
            await st.test("does not change Wilderness bots or practice bots with upgrades off", async () => {
              await run(({ p, setup, runTurn }) => {
                setup(3079, 3490, 3079, 3493);
                Factory.freezeTicks(bot, 32, null, human, "ice");
                const key = bot.getUsername().toLowerCase();
                const hadName = Up._test.practiceNames.delete(key);
                const bounds = state.roaming?.roamBounds;
                state.pvp.practiceRingBot = false;
                if (state.roaming) state.roaming.roamBounds = { id: "wilderness" };
                try {
                  runTurn();
                  assert.equal(bot.getEquipment().getItems()[3].getId(), melee.elite);
                } finally {
                  state.pvp.practiceRingBot = true;
                  if (state.roaming) state.roaming.roamBounds = bounds;
                  if (hadName) Up._test.practiceNames.add(key);
                }
                PM.pluginConfigCache["Val:practiceBotUpgrades"] = false;
                try {
                  runTurn();
                  assert.equal(bot.getEquipment().getItems()[3].getId(), melee.elite);
                } finally {
                  PM.pluginConfigCache["Val:practiceBotUpgrades"] = true;
                }
                assert.ok(p);
              });
            });
          }
        } finally {
          for (const entity of [bot, human]) {
            entity.getTimers().cancel(TimerKey.FREEZE);
            entity.getTimers().cancel(TimerKey.FREEZE_IMMUNITY);
          }
          T.endMatch?.("test");
          await step(3);
          human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
          await step(1);
        }
      });
    }
    await t.test("declares the practice upgrade setting", () => {
      assert.equal(Up.config["Val:practiceBotUpgrades"].type, "boolean");
      assert.equal(Up.config["Val:practiceBotUpgrades"].label, "Edgeville Practice Ring Bot Upgrades");
    });
  } finally {
    Up.practiceFreezeTurn = originalTurn;
  }
});
