"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ValGoldsmith = require("../plugins/items/ValGoldsmithIceGloves.plugin.js");

test("ValGoldsmithIceGloves switch defaults OFF under node --test and honors explicit boolean", () => {
  ValGoldsmith.register({ getConfig: () => undefined });
  assert.equal(ValGoldsmith.isEnabled(), false);
  assert.equal(ValGoldsmith.countsAsIceGloves(776), false);

  ValGoldsmith.register({ getConfig: () => true });
  assert.equal(ValGoldsmith.isEnabled(), true);
  assert.equal(ValGoldsmith.countsAsIceGloves(776), true);
  assert.equal(ValGoldsmith.countsAsIceGloves(1580), false);
  assert.equal(ValGoldsmith.countsAsIceGloves(995), false);

  ValGoldsmith.register({ getConfig: () => false });
  assert.equal(ValGoldsmith.isEnabled(), false);
  assert.equal(ValGoldsmith.countsAsIceGloves(776), false);
});

test("ValGoldsmithIceGloves config metadata satisfies PluginManager rules", () => {
  const decl = ValGoldsmith.config[ValGoldsmith.SWITCH];
  assert.equal(decl.type, "boolean");
  assert.equal(typeof decl.label, "string");
  assert.ok(decl.label.length > 0);
  assert.equal(typeof decl.defaultText, "string");
  assert.equal("default" in decl, false);
});

test("Blast Furnace accepts Goldsmith gauntlets (776) as cold gloves when enabled and preserves gold XP bonus", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../plugins/minigames/blastfurnace/Furnace.BlastFurnace.js"),
    "utf8"
  );
  assert.ok(src.includes("const GOLDSMITH_GAUNTLETS_BONUS_XP = 33.7;"));
  assert.ok(src.includes("Items.GOLDSMITH_GAUNTLETS"));
  assert.ok(src.includes("bar.xp + GOLDSMITH_GAUNTLETS_BONUS_XP"));
  assert.ok(src.includes("ValGoldsmithIceGloves.plugin"));
  assert.ok(src.includes("countsAsIceGloves(id)"));
});

test("All server ice-gloves checks accept Goldsmith gauntlets (776)", () => {
  const files = [
    "../plugins/minigames/blastfurnace/Furnace.BlastFurnace.js",
    "../plugins/minigames/giantsfoundry/Preform.GiantsFoundry.js",
    "../plugins/skills/Fishing.plugin.js",
    "../plugins/quests/dt1/SmokeDungeon.DesertTreasureI.js",
    "../plugins/quests/quests/HeroesQuest.Quest.js",
    "../plugins/quests/quests/ClockTower.Quest.js",
    "../plugins/quests/quests/TheFremennikExiles.Quest.js",
    "../plugins/quests/quests/RecipeForDisaster.Quest.js",
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(__dirname, rel), "utf8");
    assert.ok(src.includes("ValGoldsmithIceGloves.plugin"), "Missing ValGoldsmithIceGloves hook in " + rel);
  }
});
