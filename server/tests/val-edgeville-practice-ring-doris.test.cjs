"use strict";

// Val: Doris (and any other stray NPC) must not stand in the Edgeville practice ring,
// including spawns that activate lazily when a player approaches, respawns, and reloads.
require("./helpers/isolated-plugin-runtime.cjs")("val-edgeville-practice-ring-doris");
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));

const inFootprint = (l) => l && l.getZ() === 0 && l.getX() >= 3076 && l.getX() <= 3082 && l.getY() >= 3488 && l.getY() <= 3497;

test("Practice ring: Doris and other stray NPCs never appear inside the ring on the real engine", async () => {
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");
  const { NpcSpawnDefinitionLoader } = req("dist/game/definition/loader/impl/NpcSpawnDefinitionLoader");

  PM.pluginConfigCache = { "Val:edgevillePracticeRing": true };
  const saved = {};
  for (const k of ["log", "info", "warn"]) { saved[k] = console[k]; console[k] = () => {}; }
  try {
    await CachePipeline.initialize(ROOT);
    PM.loadFromDirectory(path.join(ROOT, "plugins"));
    RegionManager.init();
    for (const dx of [-64, 0, 64]) for (const dy of [-64, 0, 64]) RegionManager.loadMapFiles(3079 + dx, 3492 + dy);
    PM.emitServerStartup({});

    const { World, Location, NPC } = PM.getCoreApi();
    const Ring = req("plugins/world/ValEdgevillePracticeRing.plugin");
    const T = Ring._test;

    const inside = () => [...World.getNpcs()].filter((n) => n && (inFootprint(n.getLocation?.()) || inFootprint(n.getSpawnPosition?.())))
      .map((n) => `${n.getId()}@${n.getLocation().getX()},${n.getLocation().getY()}`);

    // Engine-shaped veto event: { npcId, location, allow: null }. The engine honours event.allow only.
    const ev = { npcId: 4808, location: new Location(3079, 3492, 0), allow: null };
    T.canSpawnNpc(ev);
    assert.equal(ev.allow, false, "engine-shaped spawn event for Doris must set allow=false");
    assert.equal(PM.emitCanSpawnNpc(4808, new Location(3079, 3492, 0)), false, "PluginManager vetoes Doris spawn in the ring");
    assert.notEqual(PM.emitCanSpawnNpc(5007, new Location(3078, 3499, 0)), false, "Imp spawn just north of the ring is not vetoed");

    // Lazy activation when a player approaches Edgeville (login / walking / teleport).
    NpcSpawnDefinitionLoader.activateNear(new Location(3079, 3498, 0));
    NpcSpawnDefinitionLoader.activateNear(new Location(3086, 3492, 0));
    assert.deepEqual(inside(), [], "no NPC inside the ring after nearby spawns activate");
    const dorisAnywhere = [...World.getNpcs()].filter((n) => n && n.getId() === 4808);
    assert.equal(dorisAnywhere.length, 0, "Doris is not spawned anywhere near Edgeville");

    // Reload of spawn definitions (e.g. ::reload / definition reload) must stay vetoed.
    NpcSpawnDefinitionLoader.activateNear(new Location(3079, 3492, 0), 127);
    assert.deepEqual(inside(), [], "no NPC inside the ring after wide activation");

    // A stray NPC that ends up inside (wandered in, or spawned by a script) is swept out.
    const stray = NPC.create(5007, new Location(3079, 3493, 0));
    World.getNpcs().add(stray);
    const doris = NPC.create(4808, new Location(3079, 3492, 0));
    World.getNpcs().add(doris);
    assert.equal(inside().length, 2, "stray NPCs were placed inside for the sweep check");
    T.sweepRingNpcs();
    assert.deepEqual(inside(), [], "sweep removes stray NPCs standing inside the ring");

    // Login sweep.
    World.getNpcs().add(NPC.create(4808, new Location(3080, 3494, 0)));
    assert.equal(inside().length, 1, "Doris placed inside before login sweep");
    T.onPlayerLogin({ player: null });
    assert.deepEqual(inside(), [], "login sweep removes Doris from the ring");
  } finally {
    for (const k of Object.keys(saved)) console[k] = saved[k];
  }
});
