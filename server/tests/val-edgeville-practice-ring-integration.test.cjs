"use strict";

require("./helpers/isolated-plugin-runtime.cjs")("val-edgeville-practice-ring-integration");
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));

test("Edgeville Practice Ring end-to-end on real server: map clear, collision, real pvp_fighter combat, safe win/loss/forfeit/logout/teleport", async () => {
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

    // 4. Rope interaction: POH Combat ring is NOT hijacked; Edgeville ring IS handled
    const pohRope = new GameObject(T.RING_ROPE_ID, new Location(1900, 5000, 0), 0, 0, null);
    assert.equal(
      PM.emitObjectInteraction({ player: human, object: pohRope, objectId: T.RING_ROPE_ID, clickType: 1, location: pohRope.getLocation(), handled: false }),
      false,
      "Combat ring outside Edgeville footprint is not hijacked"
    );
    const edgeRope = MapObjects.get(T.RING_ROPE_ID, new Location(3079, 3497, 0), null);
    assert.ok(edgeRope, "Edgeville north rope exists in MapObjects");
    assert.equal(
      PM.emitObjectInteraction({ player: human, object: edgeRope, objectId: T.RING_ROPE_ID, clickType: 1, location: edgeRope.getLocation(), handled: false }),
      true,
      "Edgeville ring rope click is handled"
    );

    // 5. Real spawn & combat for Easy tier (PvpMode OFF, stock Bots:allowedActivities)
    const easyStart = T.startPracticeMatch(human, "easy");
    assert.equal(easyStart.ok, true, "Easy practice bot deploys with stock Bots:allowedActivities");
    await step(4);
    const easyBot = [...World.getPlayers()].find((p) => p && p.getUsername() === easyStart.botUsername);
    assert.ok(easyBot, "Easy bot is online");
    assert.ok(easyBot.getEquipment().getItems().filter((i) => i && i.getId() > 0).length >= 6, "Easy bot equipped kit with PvpMode off");
    assert.equal(easyBot.getInventory().getItems().filter((i) => i && i.getId() > 0).length, 28, "Easy bot has 28-slot inventory");
    assert.equal(human.getArea()?.constructor?.name, "EdgevillePracticeRingArea");
    assert.equal(easyBot.getArea()?.constructor?.name, "EdgevillePracticeRingArea");

    const startHp = human.getHitpoints();
    let botTargeted = false;
    let botDealtDamage = false;
    for (let i = 0; i < 25; i++) {
      await step(1);
      if (easyBot.getCombat().getTarget() === human) botTargeted = true;
      if (human.getHitpoints() < startHp) botDealtDamage = true;
      if (botTargeted && botDealtDamage) break;
    }
    assert.equal(botTargeted, true, "Real pvp_fighter targeted human outside the Wilderness");
    assert.equal(botDealtDamage, true, "Real pvp_fighter dealt damage to human outside the Wilderness");
    assert.equal(Host.entryOf(easyStart.botUsername)?.lastError ?? null, null, "No script errors on practice bot");

    // Human can attack bot without skulling
    human.getCombat().attack(easyBot);
    await step(5);
    assert.equal(human.isSkulled(), false, "Human does not skull in Practice Ring");

    // 6. LOSS: real lethal hit on human with a delayed PendingHit queued
    const groundBefore = ItemOnGroundManager?.getItems?.()?.length ?? 0;
    const delayedOnHuman = new PendingHit(easyBot, human, CombatFactory.MELEE_COMBAT, false, 2);
    delayedOnHuman.setTotalDamage(60);
    human.getCombat().getHitQueue().addPendingHit(delayedOnHuman);
    human.decrementHealth(new HitDamage(human.getHitpoints() + 25, HitMask.RED));
    await step(5);
    assert.equal(T.getActiveMatch(), null, "Match ended on human loss");
    assert.equal(human.getLocation().getX(), T.EXIT_TILE.x, "Human placed outside ring (x) after loss");
    assert.equal(human.getLocation().getY(), T.EXIT_TILE.y, "Human placed outside ring (y) after loss");
    assert.equal(human.getHitpoints(), 99, "Human HP restored to 99 and pending hit cancelled");
    assert.equal(human.getInventory().contains(4151), true, "Human kept Abyssal whip");
    assert.equal(human.getInventory().contains(11802), true, "Human kept Armadyl godsword");
    assert.equal(human.isSkulled(), false, "Human not skulled");
    assert.equal((ItemOnGroundManager?.getItems?.()?.length ?? 0) - groundBefore, 0, "No ground items dropped on loss");
    assert.equal([...World.getPlayers()].some((p) => p && p.getUsername() === easyStart.botUsername), false, "Easy bot despawned after loss");

    // 7. WIN: Medium tier spawns real gear; lethal hit on bot with delayed PendingHit queued
    const medStart = T.startPracticeMatch(human, "medium");
    assert.equal(medStart.ok, true, "Medium bot deployed");
    await step(4);
    const medBot = [...World.getPlayers()].find((p) => p && p.getUsername() === medStart.botUsername);
    assert.ok(medBot, "Medium bot is online");
    assert.ok(medBot.getEquipment().getItems().filter((i) => i && i.getId() > 0).length >= 6, "Medium bot equipped kit");
    const delayedOnHuman2 = new PendingHit(medBot, human, CombatFactory.MELEE_COMBAT, false, 2);
    delayedOnHuman2.setTotalDamage(60);
    human.getCombat().getHitQueue().addPendingHit(delayedOnHuman2);
    medBot.decrementHealth(new HitDamage(medBot.getHitpoints() + 25, HitMask.RED));
    await step(5);
    assert.equal(T.getActiveMatch(), null, "Match ended on bot defeat (win)");
    assert.equal(human.getLocation().getX(), T.EXIT_TILE.x, "Human placed outside ring (x) after win");
    assert.equal(human.getLocation().getY(), T.EXIT_TILE.y, "Human placed outside ring (y) after win");
    assert.equal(human.getHitpoints(), 99, "Human HP restored and pending hit cancelled after win");
    assert.equal((ItemOnGroundManager?.getItems?.()?.length ?? 0) - groundBefore, 0, "No bot loot dropped on win");
    assert.equal([...World.getPlayers()].some((p) => p && p.getUsername() === medStart.botUsername), false, "Medium bot despawned after win");

    // 8. FORFEIT: Hard tier spawns real gear; forfeit ends match and places player outside ring
    const hardStart = T.startPracticeMatch(human, "hard");
    assert.equal(hardStart.ok, true, "Hard bot deployed");
    await step(4);
    const hardBot = [...World.getPlayers()].find((p) => p && p.getUsername() === hardStart.botUsername);
    assert.ok(hardBot && hardBot.getEquipment().getItems().filter((i) => i && i.getId() > 0).length >= 6, "Hard bot equipped kit");
    T.endMatch("forfeit", { movePlayerOut: true, restore: true, message: "Forfeited" });
    await step(3);
    assert.equal(T.getActiveMatch(), null, "Match ended on forfeit");
    assert.equal(human.getLocation().getX(), T.EXIT_TILE.x, "Human placed outside ring (x) after forfeit");
    assert.equal(human.getLocation().getY(), T.EXIT_TILE.y, "Human placed outside ring (y) after forfeit");
    assert.equal([...World.getPlayers()].some((p) => p && p.getUsername() === hardStart.botUsername), false, "Hard bot despawned after forfeit");

    // 9. TELEPORT OUT: Elite tier spawns real gear; teleporting to Lumbridge ends match cleanly
    const eliteStart = T.startPracticeMatch(human, "elite");
    assert.equal(eliteStart.ok, true, "Elite bot deployed");
    await step(4);
    const eliteBot = [...World.getPlayers()].find((p) => p && p.getUsername() === eliteStart.botUsername);
    assert.ok(eliteBot && eliteBot.getEquipment().getItems().filter((i) => i && i.getId() > 0).length >= 6, "Elite bot equipped kit");
    human.moveTo(new Location(3222, 3218, 0));
    await step(3);
    assert.equal(T.getActiveMatch(), null, "Match ended on teleport out");
    assert.equal([...World.getPlayers()].some((p) => p && p.getUsername() === eliteStart.botUsername), false, "Elite bot despawned after teleport");

    // 10. LOGOUT & RE-LOGIN: logging out mid-match places player at EXIT_TILE BEFORE persistence save & despawns bot
    human.moveTo(new Location(T.EXIT_TILE.x, T.EXIT_TILE.y, T.EXIT_TILE.z));
    await step(1);
    const logoutStart = T.startPracticeMatch(human, "easy");
    assert.equal(logoutStart.ok, true, "Bot deployed for logout test");
    await step(3);
    assert.equal(T.isInRing(human.getLocation()), true, "Human is inside ring before logout");
    human.onLogout();
    await step(3);
    assert.equal(T.getActiveMatch(), null, "Match cleared on logout");
    assert.equal(human.getLocation().getX(), T.EXIT_TILE.x, "Human moved to EXIT_TILE.x on logout (before save)");
    assert.equal(human.getLocation().getY(), T.EXIT_TILE.y, "Human moved to EXIT_TILE.y on logout (before save)");
    assert.equal([...World.getPlayers()].some((p) => p && p.getUsername() === logoutStart.botUsername), false, "Bot despawned after human logout");

    // Safety net: if a player ever logs back in inside the ring, onPlayerLogin moves them to EXIT_TILE
    human.moveTo(new Location(3079, 3493, 0));
    T.onPlayerLogin({ player: human });
    assert.equal(human.getLocation().getX(), T.EXIT_TILE.x, "Re-login inside ring moves player to EXIT_TILE.x");
    assert.equal(human.getLocation().getY(), T.EXIT_TILE.y, "Re-login inside ring moves player to EXIT_TILE.y");
  } finally {
    for (const k of Object.keys(savedConsole)) console[k] = savedConsole[k];
  }
});
