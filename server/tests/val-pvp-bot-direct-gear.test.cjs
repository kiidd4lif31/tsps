"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-pvp-bot-direct-gear");
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));

test("PvP bot gears directly on spawn, re-gear, and defence setup with PvpMode disabled (real players blocked from ::presets)", async () => {
  delete process.env.DISABLE_PLAYER_BOTS;
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");
  PM.pluginConfigCache = { "Bots:allowedActivities": ["developer"] };

  const logs = [];
  const savedConsole = {};
  for (const k of ["log", "info", "warn", "error"]) {
    savedConsole[k] = console[k];
    console[k] = (...args) => {
      logs.push(k + ": " + args.map((x) => (x && x.stack ? x.stack : typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    };
  }
  try {
    await CachePipeline.initialize(ROOT);
    PM.loadFromDirectory(path.join(ROOT, "plugins"));
    PM.emitServerStartup({});
    RegionManager.init();
    const core = PM.getCoreApi();
    const World = core.World;
    for (let i = 0; i < 3; i++) World.process();
    const [x, y] = [3090, 3525];
    for (const dx of [-64, 0, 64]) for (const dy of [-64, 0, 64]) RegionManager.loadMapFiles(x + dx, y + dy);

    const Presets = req("plugins/modes/pvp/Presets.PvpMode");
    assert.equal(Presets.isEnabled(), false, "PvpMode/presets stays disabled for real players");

    const { stateKitSetup, applyGeneratedPvpLoadout } = req("plugins/bots/bot-scripts/pvp/PvpLoadoutPolicy.BotScripts");
    const state = { pvp: { profileId: "veteran", kitId: "tribrid_main" }, home: { x, y, z: 0 } };
    const plan = stateKitSetup(state);
    assert.deepEqual(plan.replace, ["equipment", "inventory"]);
    assert.equal(plan.heal, true);
    assert.ok(plan.equipment.length > 0);
    assert.ok(plan.inventory.length > 0);

    // 1. Deploy pinned pvp_fighter at Edgeville Wildy (3090, 3525, 0)
    const deployEv = {
      action: "deploy",
      script: "pvp_fighter",
      params: { profile: "veteran", kit: "tribrid_main", hotspot: "roaming", fightsPerHour: 3600 },
      count: 1,
      location: { x, y, z: 0 },
      source: "command",
    };
    PM.emitCustomEvent("bots:control", deployEv);
    assert.equal(deployEv.error, undefined);
    const botName = deployEv.result.spawned[0];
    const Host = req("plugins/bots/Host.Bots");
    const step = async (ticks) => {
      for (let t = 0; t < ticks; t++) {
        World.process();
        await new Promise((r) => setImmediate(r));
      }
    };
    await step(6);

    const bot = [...World.getPlayers()].find((p) => p?.getUsername() === botName);
    assert.ok(bot, "bot logged in");
    const eqIds = () => bot.getEquipment().getItems().map((it) => (it && it.getId() > 0 ? it.getId() : -1)).filter((id) => id > 0);
    const invIds = () => bot.getInventory().getItems().map((it) => (it && it.getId() > 0 ? it.getId() : -1)).filter((id) => id > 0);
    const botState = Host.host.statesByName.get(botName);

    assert.ok(eqIds().length >= 8, "bot wears tribrid_main equipment on spawn (got " + eqIds().length + ")");
    assert.equal(invIds().length, 28, "bot carries full 28-slot inventory");
    assert.ok(!invIds().includes(995), "login reward coins (995) were replaced by kit");
    assert.equal(bot.getSkillManager().getMaxLevel(core.Skill.DEFENCE), 99);
    assert.equal(botState.pvp.kitId, "tribrid_main");
    assert.equal(botState.pvp.loadoutPending, false);

    // 2. Simulate losing gear (post-death / kit change) and verify direct re-gear without ::presets
    bot.getEquipment().resetItems();
    bot.getInventory().resetItems();
    botState.pvp.loadoutPending = true;
    await step(4);
    assert.ok(eqIds().length >= 8, "bot re-geared equipment directly without ::presets");
    assert.equal(invIds().length, 28, "bot re-geared full inventory directly without ::presets");
    assert.equal(botState.pvp.loadoutPending, false);

    // 2b. A real death: the bot respawns having kept only a few items and retreats, which takes every
    // turn until it is home; it still re-gears directly, without ::presets.
    bot.setHitpoints(0);
    let regeared = false;
    for (let t = 0; t < 40 && !regeared; t++) {
      await step(1);
      regeared = bot.getHitpoints() > 0 && eqIds().length >= 8 && invIds().length === 28;
    }
    assert.ok(regeared, "bot re-geared directly after dying and respawning (eq " + eqIds().length + ", inv " + invIds().length + ")");
    assert.ok(!invIds().includes(995), "no stray coins after re-gear");
    assert.equal(botState.pvp.loadoutPending, false);

    // 3. Defence 94 (combat 124) via ::bot setup keeps gear and does not revert Defence to 99
    const setupEv = { action: "setup", username: botName, setup: { skills: { defence: 94 } } };
    PM.emitCustomEvent("bots:control", setupEv);
    assert.equal(setupEv.error, undefined);
    await step(6);
    assert.equal(bot.getSkillManager().getMaxLevel(core.Skill.DEFENCE), 94);
    assert.equal(bot.getSkillManager().getCombatLevel(), 124);
    assert.ok(eqIds().length >= 8, "defence setup preserves worn gear");
    assert.equal(invIds().length, 28, "defence setup preserves inventory");

    // 4. Real-player / ownGear guard refuses direct loadout and ::presets stays unhandled
    assert.equal(applyGeneratedPvpLoadout(null, { pvp: { ownGear: true } }), true);
    const nonBot = new core.Player(new core.BotPlayerSession(), new core.Location(x, y, 0));
    nonBot.setUsername("RealPlayerTest");
    nonBot.setPlayerBot(false);
    const { handleOf } = req("plugins/player-sdk/Handles.PlayerSdk");
    const realState = { pvp: { profileId: "veteran", kitId: "tribrid_main", ownGear: false } };
    assert.equal(applyGeneratedPvpLoadout(handleOf(nonBot), realState), false, "real player refused direct gear");

    const badLogs = logs.filter((l) => /BotScriptsTask.*failed|unhandled_command.*"presets"/i.test(l));
    assert.deepEqual(badLogs, [], "zero BotScriptsTask failures and zero ::presets unhandled_command spam");

    // Cleanly remove the test bot
    PM.emitCustomEvent("bots:control", { action: "remove", username: botName });
    await step(2);
    assert.ok(logs.some((l) => /bot_pvp_loadout_applied.*direct/.test(l)), "logged direct loadout application");
  } finally {
    for (const [k, fn] of Object.entries(savedConsole)) console[k] = fn;
  }
});
