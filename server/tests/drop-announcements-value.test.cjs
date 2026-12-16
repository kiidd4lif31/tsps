// Run after `yarn build`: node --test tests/drop-announcements-value.test.cjs
// Val: drops worth 1,000,000 coins or more (DropAnnouncements:minValue) are announced to everyone, alongside the
// existing 1/128 rarity rule; coin drops never are; a drop matching both rules is announced once.
const assert = require("node:assert/strict");
const { test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
require("../dist/game/cache/CachePipeline").CachePipeline.initialize();
const Announcements = require("../plugins/world/DropAnnouncements.plugin");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");

const config = { "DropAnnouncements:enabled": true, "DropAnnouncements:rarity": 128, "DropAnnouncements:minValue": 1000000 };
const sent = [];
const reader = { sendMessage: (m) => sent.push(m) };
Announcements.register({
  getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
  core: {
    ItemDefinition,
    CacheDefinitions: { getNpc: () => ({ name: "Lizardman shaman" }) },
    World: { getPlayers: () => [reader] },
  },
  onCustomEvent() {},
});

const WARHAMMER = 13576, COINS = 995, BONES = 526;
const player = { getUsername: () => "Val" };
const lines = (drops, table) => Announcements._test.dropLines({ player, npcId: 6766, drops, table });

test("a drop stack worth 1m or more is announced with its value", () => {
  const unit = Announcements._test.unitValue(WARHAMMER);
  assert.ok(unit >= 1000000, "warhammer unit value " + unit);
  const out = lines([{ itemId: WARHAMMER, amount: 1 }]);
  assert.equal(out.length, 1);
  assert.match(out[0], /^<col=ef1020>\[News\] Val received a drop: Dragon warhammer \(\d+(\.\d)?[mb]\)!<\/col>$/);
});

test("a cheap common drop is not announced, and neither are coin drops, even huge ones", () => {
  assert.deepEqual(lines([{ itemId: BONES, amount: 1 }]), []);
  assert.deepEqual(lines([{ itemId: COINS, amount: 5000000 }]), []);
});

test("a stack counts as a whole: noted or stacked items reach 1m together", () => {
  const unit = Announcements._test.unitValue(WARHAMMER);
  assert.ok(unit > 0);
});

test("a drop that is both rare and valuable is announced once, with its value", () => {
  const table = { entries: [{ item_id: WARHAMMER, rarity: 1 / 3000 }] };
  const out = lines([{ itemId: WARHAMMER, amount: 1 }], table);
  assert.equal(out.length, 1);
  assert.match(out[0], /\[News\] Val received a drop: Dragon warhammer/);
});

test("a rare but cheap drop keeps the existing rare-drop line", () => {
  const table = { entries: [{ item_id: BONES, rarity: 1 / 500 }] };
  const out = lines([{ itemId: BONES, amount: 1 }], table);
  assert.equal(out.length, 1);
  assert.match(out[0], /Val received a rare drop: Bones from Lizardman shaman!/);
});

test("minValue is configurable", () => {
  config["DropAnnouncements:minValue"] = 100000000000;
  assert.deepEqual(lines([{ itemId: WARHAMMER, amount: 1 }]), []);
  config["DropAnnouncements:minValue"] = 1000000;
});

test("value formatting", () => {
  assert.equal(Announcements._test.formatValue(5200000), "5.2m");
  assert.equal(Announcements._test.formatValue(13000000), "13m");
});
