// Run after `yarn build`: node --test tests/crabs-always-aggressive.test.cjs
// Val: sand crabs and rock crabs (and ammonite, swamp, king sand, frost and giant rock crabs) stay aggressive
// forever; other NPCs keep the normal ten-minute tolerance. Real engine with every plugin loaded.
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
});
after(() => PM.emitServerShutdown({}));

const player = {};
const npc = (id) => ({ getId: () => id });

test("crabs ignore the player's aggression tolerance", () => {
  for (const id of [100, 102, 101, 2261, 5940, 5935, 7206, 5936, 7266, 7799, 7800, 8297, 8298, 13789]) {
    assert.equal(PM.emitNpcAggressionTolerance(player, npc(id)), true, "crab " + id);
  }
});

test("other NPCs keep the normal tolerance", () => {
  for (const id of [8611, 1, 3029]) {
    assert.notEqual(PM.emitNpcAggressionTolerance(player, npc(id)), true, "npc " + id);
  }
});
