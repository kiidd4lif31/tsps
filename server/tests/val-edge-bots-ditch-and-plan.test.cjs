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

test("val-wilderness-pk & val-wilderness-pvm plans: 29 PK + 6 PvM bots, clean unique OSRS usernames, Edgeville layout", () => {
  assert.ok(PK_PLAN.rows.length <= 12, "PK plan stays within MAX_ROWS (12)");
  const pkTotal = PK_PLAN.rows.reduce((s, r) => s + r.count, 0);
  assert.equal(pkTotal, 29, "29 PK bots total");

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

  assert.deepEqual(byHotspot, { edge_low: 7, edge_mid: 6, edge_mains: 9, roaming: 7 });
  assert.deepEqual(byTier, { novice: 8, standard: 8, veteran: 7, elite: 6 });

  for (const row of PVM_PLAN.rows) {
    assert.ok(Array.isArray(row.names) && row.names.length >= row.count, "explicit names for PvM row " + row.prefix);
    for (const n of row.names) assertCleanName(n);
  }
  assert.equal(allNames.size, 35, "35 unique clean usernames across PK + PvM plans");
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
    assert.equal(run.bots.length, 29, "val-wilderness-pk deploys all 29 bots");
    assert.ok(run.bots.includes("PureKaleb"), "2nd bot in edge_low row got its clean OSRS name");
    assert.ok(run.bots.includes("BarrageBen"), "edge_mains Elite bot got its clean OSRS name");
    assert.ok(run.bots.every((n) => !/\bbot\b|\d+$/i.test(n)), "all 29 deployed bots have clean OSRS names: " + run.bots.join(", "));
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
    assert.equal(afterList.length, 29, "keep:true kept all 29 PK bots alive after death");
    const edgeLowBots = afterList.filter((e) => e.state?.pvp?.hotspotId === "edge_low");
    assert.equal(edgeLowBots.length, 7, "all 7 edge_low bots present after death replacement");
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
  } finally {
    Object.assign(console, savedConsole);
  }
});
