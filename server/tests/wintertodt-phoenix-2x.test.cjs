// Run after a build: node --test tests/wintertodt-phoenix-2x.test.cjs
// Val: the Wintertodt phoenix is twice as common, 1/2500 per reward cart search (was the Wiki 1/5000).
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
require('../dist/Server').Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');
const path = require('node:path');

let Rewards, I;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, '..'));
  PluginManager.loadFromDirectory(path.resolve(__dirname, '../plugins'));
  Rewards = require('../plugins/minigames/wintertodt/Rewards.Wintertodt');
  I = PluginManager.getCoreApi().ItemIdentifiers;
});

/** A player with nothing, so unique misses fall through to the main table. */
function fakePlayer() {
  const empty = { getAmount: () => 0, adds() {}, contains: () => false };
  return { getInventory: () => empty, getEquipment: () => empty, getBanks: () => [], getAttribute: () => undefined };
}
/** Rolls whose first value (the phoenix check) is `first`, and every later one misses the uniques. */
const rolls = (first) => { let used = false; return () => { if (!used) { used = true; return first; } return 0.5; }; };

test('a phoenix roll just under 1/2500 gives the phoenix', () => {
  const reward = Rewards.roll(fakePlayer(), rolls(0.00039), () => 1);
  assert.equal(reward.id, I.PHOENIX);
  assert.equal(reward.pet, true);
});

test('a phoenix roll of 1/3000, which missed at the old 1/5000, now gives the phoenix', () => {
  assert.equal(Rewards.roll(fakePlayer(), rolls(1 / 3000), () => 1).id, I.PHOENIX);
});

test('a phoenix roll at 1/2500 misses, and the next unique (the dragon axe) is tried', () => {
  const values = [0.0004, 0];
  assert.equal(Rewards.roll(fakePlayer(), () => values.shift() ?? 0.5, () => 1).id, I.DRAGON_AXE);
});
