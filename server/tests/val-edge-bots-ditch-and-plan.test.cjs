"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-edge-bots-ditch-and-plan");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));

const PK_PLAN = JSON.parse(
  fs.readFileSync(path.join(ROOT, "plugins/bots/plans/val-wilderness-pk.json"), "utf8")
);
const PVM_PLAN = JSON.parse(
  fs.readFileSync(path.join(ROOT, "plugins/bots/plans/val-wilderness-pvm.json"), "utf8")
);

test("val-wilderness-pk & val-wilderness-pvm plans: 48 PK + 6 PvM bots, clean unique OSRS usernames, Edgeville layout", () => {
  assert.equal(PK_PLAN.rows.length, 14, "PK plan has 12 ordinary rows and two combat-120 rows");
  const pkTotal = PK_PLAN.rows.reduce((s, r) => s + r.count, 0);
  assert.equal(pkTotal, 48, "48 PK bots total");

  const byHotspot = { edge_low: 0, edge_mid: 0, edge_mains: 0, roaming: 0 };
  const byTier = { novice: 0, standard: 0, veteran: 0, elite: 0 };
  const allNames = new Set();

  const assertCleanName = (name) => {
    assert.equal(typeof name, "string");
    assert.ok(name.length >= 3 && name.length <= 12, "OSRS username length 3-12: " + name);
    assert.ok(!/\s/.test(name), "no spaces so ::bot remove <name> works directly: " + name);
    assert.ok(!/\bbot\b|pker|pvmer|\d+$/i.test(name), "clean OSRS name without bot/pker/number suffix: " + name);
    const lower = name.toLowerCase();
    assert.ok(!allNames.has(lower), "duplicate bot name: " + name);
    allNames.add(lower);
  };

  for (const row of PK_PLAN.rows) {
    assert.notEqual(row.params.hotspot, "varrock_ditch", "varrock_ditch bot moved to Edgeville");
    assert.equal(row.keep, true);
    assert.ok(Array.isArray(row.names) && row.names.length >= row.count, "explicit names for row " + row.prefix);
    for (const n of row.names) assertCleanName(n);
    byHotspot[row.params.hotspot] = (byHotspot[row.params.hotspot] ?? 0) + row.count;
    byTier[row.params.profile] = (byTier[row.params.profile] ?? 0) + row.count;
    if (row.params.hotspot !== "roaming") {
      assert.equal(row.params.chatter, "normal", "Edgeville hotspot rows use normal chatter");
    }
  }

  assert.deepEqual(byHotspot, { edge_low: 10, edge_mid: 9, edge_mains: 22, roaming: 7 });
  assert.deepEqual(byTier, { novice: 14, standard: 15, veteran: 10, elite: 9 });

  for (const row of PVM_PLAN.rows) {
    assert.ok(Array.isArray(row.names) && row.names.length >= row.count, "explicit names for PvM row " + row.prefix);
    for (const n of row.names) assertCleanName(n);
  }
  assert.equal(allNames.size, 54, "54 unique clean usernames across PK + PvM plans");
});

test("Real headless server: Edgeville spawns walkable, ditch recrossing from south, death recovery, keep:true replacement & real-player name collision guard", async () => {
  delete process.env.DISABLE_PLAYER_BOTS;
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");

  PM.pluginConfigCache = {
    "Bots:allowedActivities": ["bounty-hunter", "last-man-standing", "castle-wars", "soul-wars", "pest-control", "developer"],
    "Val:edgevillePracticeRing": true,
    "Val:pkCombatLevels": true,
    "Val:wildernessStartsAt7": true,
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
        RegionManager.loadMapFiles(3090 + dx, 3520 + dy);
      }
    }
    PM.emitServerStartup({});

    const core = PM.getCoreApi();
    const { World, Location, Skill, GameConstants } = core;
    const Host = req("plugins/bots/Host.Bots");
    const Plan = req("plugins/player-sdk/plan/Plans.PlayerSdk");
    const { worldServer } = req("plugins/player-sdk/Server.PlayerSdk");
    const { getWildernessHotspot, usesSmiteOnlyPrayers } = req("plugins/bots/bot-scripts/pvp/WildernessHotspotRegistry.BotScripts");
    const { tieredKits } = req("plugins/bots/bot-scripts/pvp/PvpKits.BotScripts");
    const { getPvpProfile } = req("plugins/bots/bot-scripts/pvp/PvpProfileRegistry.BotScripts");

    const tickServer = (ticks) => {
      for (let i = 0; i < ticks; i++) {
        World.process();
      }
    };

    // 1. Verify every Edgeville spawn tile is walkable and in Wilderness (y >= 3525)
    for (const row of PK_PLAN.rows) {
      if (row.params.hotspot === "roaming") continue;
      const loc = new Location(row.location.x, row.location.y, row.location.z ?? 0);
      assert.equal(RegionManager.blocked(loc, null), false, "spawn tile must be walkable: " + JSON.stringify(row.location));
      assert.ok(row.location.y >= 3525, "Edgeville PK spawn must be north of ditch strip: " + JSON.stringify(row.location));
    }

    // 2. Verify hotspot caps & Elite edge_mains top-end kits + Edgeville prayer rule
    assert.equal(getWildernessHotspot("edge_low").fightsPerHour, 36);
    assert.equal(getWildernessHotspot("edge_low").maxSimultaneousFights, 3);
    assert.equal(getWildernessHotspot("edge_mid").fightsPerHour, 36);
    assert.equal(getWildernessHotspot("edge_mid").maxSimultaneousFights, 3);
    assert.equal(getWildernessHotspot("edge_mains").fightsPerHour, 36);
    assert.equal(getWildernessHotspot("edge_mains").maxSimultaneousFights, 4);

    const eliteMainKits = tieredKits({
      f2p: false,
      band: getWildernessHotspot("edge_mains").combatLevelRange,
      profile: getPvpProfile("elite"),
    });
    assert.ok(eliteMainKits.some((k) => k.id === "elite_nh_ags"), "edge_mains elite includes elite_nh_ags");
    assert.ok(eliteMainKits.some((k) => k.id === "elite_nh_claws"), "edge_mains elite includes elite_nh_claws");
    assert.ok(eliteMainKits.some((k) => k.id === "tribrid_main"), "edge_mains elite includes tribrid_main");
    assert.equal(usesSmiteOnlyPrayers(null, { pvp: { hotspotId: "edge_mains", kitId: "max_melee_main" } }), true, "Edgeville melee/veng stays Smite-only");
    assert.equal(usesSmiteOnlyPrayers(null, { pvp: { hotspotId: "edge_mains", kitId: "elite_nh_ags" } }), false, "Edgeville tribrid/NH uses full overheads");

    // 3. Real-player saved account collision protection
    const origExists = GameConstants.PLAYER_PERSISTENCE?.exists;
    if (GameConstants.PLAYER_PERSISTENCE) {
      GameConstants.PLAYER_PERSISTENCE.exists = (name) => String(name).toLowerCase() === "barrageben";
    }
    try {
      const deployed = Host.deploy({
        script: "pvp_fighter",
        count: 1,
        params: { profile: "elite", hotspot: "edge_mains", chatter: "off" },
        at: { x: 3111, y: 3531, z: 0 },
        names: ["BarrageBen", "TribridTy"],
        prefix: "EdgeElite",
      });
      assert.deepEqual(deployed, ["TribridTy"], "skips saved real-player username and picks next clean name");
      Host.remove("TribridTy");
      tickServer(2);
    } finally {
      if (GameConstants.PLAYER_PERSISTENCE && origExists) {
        GameConstants.PLAYER_PERSISTENCE.exists = origExists;
      }
    }

    // 4. Bot placed south of the ditch at Edgeville bank (3094, 3494) walks north, crosses ditch (23271), and enters Wildy
    const [southName] = Host.deploy({
      script: "pvp_fighter",
      count: 1,
      params: { profile: "standard", hotspot: "edge_mid", chatter: "off" },
      at: { x: 3094, y: 3494, z: 0 },
      names: ["ZerkZach"],
      prefix: "EdgeHybrid",
    });
    assert.equal(southName, "ZerkZach");
    tickServer(3);
    const southEntry = Host.entryOf(southName);
    assert.ok(southEntry.player.getLocation().getY() <= 3520, "starts south of ditch");

    let crossed = false;
    for (let step = 0; step < 60; step++) {
      tickServer(2);
      const y = southEntry.player.getLocation().getY();
      if (y >= 3525) {
        crossed = true;
        break;
      }
    }
    assert.equal(crossed, true, "bot placed south of ditch must cross Wilderness Ditch and reach y >= 3525 (ended at " + southEntry.player.getLocation().toString() + ")");
    assert.ok(southEntry.player.getEquipment().get(3)?.getId() > 0, "bot is geared with weapon north of ditch");

    // 5. Kill that standalone bot -> PlayerDeathTask respawns it at Edgeville spawn (3089, 3502) -> proves it re-gears and recrosses ditch!
    southEntry.player.setHitpoints(0);
    southEntry.player.getSkillManager().setCurrentLevel(Skill.HITPOINTS, 0);
    tickServer(12); // PlayerDeathTask completes respawn (~4-6 ticks)
    const respawnLoc = southEntry.player.getLocation();
    assert.ok(respawnLoc.getY() <= 3520, "after death, bot respawns south of ditch at Edgeville (" + respawnLoc.toString() + ")");

    let returnedAfterDeath = false;
    for (let step = 0; step < 70; step++) {
      tickServer(2);
      if (southEntry.player.getLocation().getY() >= 3525 && southEntry.player.getEquipment().get(3)?.getId() > 0) {
        returnedAfterDeath = true;
        break;
      }
    }
    assert.equal(returnedAfterDeath, true, "killed bot must re-gear, walk north, cross Edgeville ditch, and reach Wildy (ended at " + southEntry.player.getLocation().toString() + ")");
    Host.remove(southName);
    tickServer(2);

    // 6. Test keep:true plan replacement: deploy a 3-bot Edgeville row, kill the 2nd bot ("PureKaleb"), and confirm keepPlans replaces it with a clean name north of the ditch!
    const Control = req("plugins/bots/Control.Bots");
    const run = Control.actions["plan-deploy"]({ id: "val-wilderness-pk", source: "control" });
    tickServer(4);
    assert.equal(run.bots.length, 48, "val-wilderness-pk deploys all 48 bots");
    assert.ok(run.bots.includes("PureKaleb"), "2nd bot in edge_low row got its clean OSRS name");
    assert.ok(run.bots.includes("BarrageBen"), "edge_mains Elite bot got its clean OSRS name");
    assert.ok(run.bots.every((n) => !/\bbot\b|\d+$/i.test(n)), "all 48 deployed bots have clean OSRS names: " + run.bots.join(", "));
    assert.deepEqual([...run.bots].sort(), PK_PLAN.rows.flatMap((r) => r.names).sort(), "every planned PK bot logs in with its own name");
    {
      const DeployedSeasons = req("plugins/world/ValMonthlySeasons.plugin");
      const { hotspotContainsLocation } = req("plugins/bots/bot-scripts/pvp/WildernessHotspotRegistry.BotScripts");
      for (const row of PK_PLAN.rows) {
        for (const name of row.names) {
          const e = Host.entryOf(name);
          assert.ok(e, "deployed bot exists: " + name);
          assert.equal(e.state.pvp.profileId, row.params.profile, "correct tier: " + name);
          assert.equal(e.player.isPlayerBot(), true, name);
          assert.equal(e.player.getAttribute("bot-skip-persistence"), true, name);
          if (typeof DeployedSeasons._test?.isBot === "function") assert.equal(DeployedSeasons._test.isBot(e.player), true, name);
          if (row.params.hotspot !== "roaming") {
            assert.equal(e.state.pvp.hotspotId, row.params.hotspot, "correct hotspot: " + name);
            assert.ok(hotspotContainsLocation(getWildernessHotspot(row.params.hotspot), new Location(row.location.x, row.location.y, row.location.z)), "spawn inside assigned hotspot: " + name);
            assert.ok(e.player.getLocation().getY() >= 3525, "deployed north of ditch: " + name);
            assert.equal(RegionManager.blocked(e.player.getLocation(), null), false, "deployed on walkable tile: " + name);
            assert.ok(e.player.getEquipment().get(3)?.getId() > 0, "deployed bot is geared: " + name);
          }
        }
      }
    }
    {
      const Kits = req("plugins/bots/bot-scripts/pvp/PvpKits.BotScripts");
      const { getPvpProfile: profileOf } = req("plugins/bots/bot-scripts/pvp/PvpProfileRegistry.BotScripts");
      const { ItemDefinition } = req("dist/game/definition/ItemDefinition");
      const Levels = req("plugins/bots/ValPkCombatLevels.plugin");
      const snapshot = [];
      const edge = { novice: 0, standard: 0, veteran: 0, elite: 0 };
      for (const row of PK_PLAN.rows) {
        const hard = ["veteran", "elite"].includes(row.params.profile);
        if (hard) assert.equal(row.params.combatLevels, "120-126");
        if (row.params.hotspot !== "roaming") edge[row.params.profile] += row.count;
        for (const name of row.names) {
          const e = Host.entryOf(name);
          const level = e.player.getSkillManager().getCombatLevel();
          const kit = Kits.getKit(e.state.pvp.kitId);
          assert.ok(kit, name);
          if (row.params.combatLevels === "120") {
            assert.equal(level, 120, name + " is combat 120");
            assert.equal(kit.gearTier, Kits.PROFILE_GEAR_TIERS[row.params.profile], name + " wears its own tier's kit");
          } else if (hard) {
            assert.ok(level >= 120 && level <= 126, name + " Hard/Elite combat " + level);
          } else {
            assert.equal(e.state.pvp.valCombatLevels, undefined, name + " keeps its usual combat level");
          }
          const stats = [0, 1, 2, 3, 4, 5, 6].map((i) => e.player.getSkillManager().getMaxLevels(i));
          if (row.params.combatLevels) {
            const original = Kits.kitStats(kit, profileOf(row.params.profile));
            stats.forEach((v, i) => assert.ok(v >= original[i] && v <= 99, name + " stat " + i + ": " + v + " from " + original[i]));
          }
          const gear = [];
          for (const item of e.player.getEquipment().getItems()) {
            if (!item || item.getId() <= 0) continue;
            const def = ItemDefinition.forId(item.getId());
            gear.push(def.getName());
            if (row.params.combatLevels) {
              (def.getRequirements() ?? []).forEach((required, skill) => {
                if (required > 0 && skill < 7) assert.ok(stats[skill] >= required, name + " can wear " + def.getName());
              });
              if (def.getCombatRequirement?.()) assert.ok(level >= def.getCombatRequirement(), name + " combat requirement for " + def.getName());
            }
          }
          const loc = e.player.getLocation();
          snapshot.push({ name, profile: e.state.pvp.profileId, hotspot: e.state.pvp.hotspotId, combat: level, kit: kit.id, gearTier: kit.gearTier, stats, gear, x: loc.getX(), y: loc.getY() });
        }
      }
      assert.deepEqual(edge, { novice: 13, standard: 13, veteran: 8, elite: 7 });
      // Repeated draws: every tier remains in its requested band with legal, non-decreasing stats.
      for (const profile of ["novice", "standard", "veteran", "elite"]) {
        const mode = ["novice", "standard"].includes(profile) ? "120" : "120-126";
        for (let i = 0; i < 30; i++) {
          const state = { pvp: {} };
          Levels.assign(state, { profile, hotspot: "edge_mains", combatLevels: mode });
          const setup = req("plugins/bots/bot-scripts/pvp/PvpLoadoutPolicy.BotScripts").stateKitSetup(state);
          const level = req("plugins/bots/bot-scripts/pvp/Game.BotScripts").data().combatLevel(["attack", "defence", "strength", "hitpoints", "ranged", "prayer", "magic"].map((k) => setup.skills[k]));
          assert.ok(mode === "120" ? level === 120 : level >= 120 && level <= 126, profile + " drew " + state.pvp.kitId + " combat " + level);
        }
      }
      const normal = Host.deploy({ script: "pvp_fighter", count: 1, params: { profile: "novice", hotspot: "edge_low", chatter: "off" }, at: { x: 3071, y: 3532, z: 0 }, names: ["PlainPerks"], prefix: "Plain" });
      tickServer(2);
      assert.equal(Host.entryOf(normal[0]).state.pvp.valCombatLevels, undefined, "bots outside the plan rows are unchanged");
      Host.remove(normal[0]);
      tickServer(2);
      assert.throws(() => Plan.normalize({ ...PK_PLAN, id: "another-plan" }), /needs 1-12 rows/);
      Plan.normalize(PK_PLAN);

      const { Wilderness } = req("dist/game/content/wilderness/Wilderness");
      const Wild = req("plugins/areas/Wilderness.plugin");
      const wildSwitch = req("plugins/areas/ValWildernessStart.plugin");
      assert.equal(Wilderness.getLevelOffset(), 6);
      assert.equal(Wilderness.levelAt(3090, 3502), 0);
      assert.equal(Wilderness.levelAt(3090, 3525), 7);
      assert.equal(Wilderness.levelAt(3090, 9920), 7);
      const high = Host.entryOf("RuneRowan").player;
      const other = Host.entryOf("BarrageBen").player;
      for (const [x, y] of [[3108, 3531], [3110, 3531]]) assert.equal(Wilderness.levelAt(x, y), 8);
      assert.equal(Wild.canAttackByWildernessLevel(high, other), true, "combat 120 can fight the Elite bot at Edgeville");
      const sent = [];
      wildSwitch._test.sync({ isPlayerBot: () => false, getPacketSender: () => ({ sendConfig: (id, value) => sent.push([id, value]) }) });
      assert.deepEqual(sent, [[6249, 1]]);
      if (process.env.EDGE_BOTS_PREVIEW_JSON) fs.writeFileSync(process.env.EDGE_BOTS_PREVIEW_JSON, JSON.stringify(snapshot, null, 2));
    }
    // Confirm real deployed bot with player-like OSRS name stays excluded from Monthly Seasons & persistence (hiscores)
    const Seasons = req("plugins/world/ValMonthlySeasons.plugin");
    const sampleBot = Host.entryOf("BarrageBen").player;
    assert.equal(sampleBot.isPlayerBot(), true);
    assert.equal(sampleBot.getAttribute("bots:bot"), true);
    assert.equal(sampleBot.getAttribute("bot-skip-persistence"), true);
    if (typeof Seasons._test?.isBot === "function") {
      assert.equal(Seasons._test.isBot(sampleBot), true, "ValMonthlySeasons excludes real Player bot with OSRS name");
    }

    // Kill the 2nd bot ("PureKaleb") and let the keeper replace it
    const victimEntry = Host.entryOf("PureKaleb");
    victimEntry.player.setHitpoints(0);
    victimEntry.player.getSkillManager().setCurrentLevel(Skill.HITPOINTS, 0);
    tickServer(10); // death completes and emits player:defeated -> keeper.died has "pure kaleb"

        // Run keeper pass (KEEP_EVERY_TICKS = 15, so 25 ticks triggers it and logs in replacement)
    tickServer(25);
    const afterList = Host.entryList();
    assert.equal(afterList.length, 48, "keep:true kept all 48 PK bots alive after death");
    const edgeLowBots = afterList.filter((e) => e.state?.pvp?.hotspotId === "edge_low");
    assert.equal(edgeLowBots.length, 10, "all 10 edge_low bots present after death replacement");
    for (const e of edgeLowBots) {
      assert.ok(!/\s|\bbot\b|\d+$/i.test(e.username), "replacement has clean OSRS name: " + e.username);
      assert.ok(e.player.getLocation().getY() >= 3525, "edge_low bot is north of ditch: " + e.username + " at " + e.player.getLocation().toString());
      assert.ok(e.player.getEquipment().get(3)?.getId() > 0, "edge_low bot is geared: " + e.username);
    }

    Control.actions["plan-stop"]({ id: "val-wilderness-pk" });
    tickServer(2);

    // 7. Test short admin command `::bot pk <easy|medium|hard|elite> [count]` + `::bot remove <name>`
    const messages = [];
    const fakeAdmin = {
      getLocation: () => new Location(3090, 3532, 0),
      getUsername: () => "ValAdmin",
      sendMessage: (msg) => messages.push(msg),
    };
    Control.command({ player: fakeAdmin, parts: ["bot", "help"] });
    assert.ok(messages.at(-1).includes("pk <easy|medium|hard|elite> [count]"), "help lists ::bot pk");

    Control.command({ player: fakeAdmin, parts: ["bot", "pk", "invalid"] });
    assert.ok(messages.at(-1).includes("Usage: ::bot pk"), "invalid tier prints usage");

    Control.command({ player: fakeAdmin, parts: ["bot", "pk", "elite", "2"] });
    tickServer(3);
    const spawnedMsg = messages.at(-1);
    assert.ok(spawnedMsg.startsWith("Spawned 2 elite PK bot(s): "), "spawned 2 elite bots: " + spawnedMsg);
    const spawnedNames = spawnedMsg.split(": ")[1].split(", ");
    assert.equal(spawnedNames.length, 2);
    for (const name of spawnedNames) {
      assert.ok(!/\s/.test(name) && name.length <= 12 && !/\d+$/.test(name), "clean space-free OSRS name: " + name);
      const e = Host.entryOf(name);
      assert.equal(e.script.id, "pvp_fighter");
      assert.equal(e.state.pvp.profileId, "elite");
      assert.equal(e.state.pvp.hotspotId, null, "roaming hotspot");
      assert.equal(e.state.pvp.fightsPerHour, 3600);
      Control.command({ player: fakeAdmin, parts: ["bot", "remove", name] });
      assert.equal(messages.at(-1), "Removed " + name);
    }
    tickServer(2);

    // 8. The admin commands start PK and PvM plans separately.
    const admin = { ...fakeAdmin };
    Control.command({ player: admin, parts: ["bot", "plan", "run", "val-wilderness-pvm"] });
    tickServer(3);
    const pvmNames = Host.entryList().map((e) => e.username);
    assert.equal(pvmNames.length, 6, "separate command starts the 6 PvM bots: " + messages.at(-1));
    for (const row of PVM_PLAN.rows) for (const name of row.names.slice(0, row.count)) assert.ok(Host.entryOf(name), name);
    Control.command({ player: admin, parts: ["bot", "plan", "stop", "val-wilderness-pvm"] });
    tickServer(2);

    // 9. Both switches off: the additional combat-120 rows stay out and other bots use normal levels.
    PM.pluginConfigCache["Val:pkCombatLevels"] = false;
    PM.pluginConfigCache["Val:wildernessStartsAt7"] = false;
    try {
      Control.command({ player: admin, parts: ["bot", "plan", "run", "val-wilderness-pk"] });
      tickServer(4);
      const disabled = Host.entryList();
      assert.equal(disabled.length, 41, "disabled high-combat switch still deploys 41 bots: " + messages.at(-1));
      for (const e of disabled) assert.equal(e.state.pvp.valCombatLevels ?? null, null, e.username);
      Control.command({ player: admin, parts: ["bot", "plan", "stop", "val-wilderness-pk"] });
      tickServer(2);
    } finally {
      PM.pluginConfigCache["Val:pkCombatLevels"] = true;
      PM.pluginConfigCache["Val:wildernessStartsAt7"] = true;
    }
  } finally {
    Object.assign(console, savedConsole);
  }
});
