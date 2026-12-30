"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const Chest = require("../plugins/world/ValEdgevilleCrystalChest.plugin");
const T = Chest._test;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
});

function makePlayer(keys = 0) {
  const p = new Player(null);
  p.setUsername("cchest_" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  if (keys > 0) p.getInventory().adds(T.CRYSTAL_KEY, keys);
  return p;
}

test("ValEdgevilleCrystalChest config validates cleanly and switch defaults OFF under node --test, ON live", () => {
  for (const [k, decl] of Object.entries(Chest.config)) {
    assert.deepEqual(validateDeclaration(k, decl), [], k);
  }
  assert.equal(T.isEnabled(), false, "off under node --test");
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(T.isEnabled(), true, "on live when unset");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});

test("Crystal chest loot table items all exist in cache and do not undercut Boss Mystery Box megas", () => {
  const MEGA_IDS = new Set([20997, 22325, 27275, 26382, 26384, 26386, 12817]);
  for (const entry of T.LOOT_TABLE) {
    assert.ok(ItemDefinition.forId(entry.id)?.getName(), `item ${entry.id} exists`);
    assert.equal(MEGA_IDS.has(entry.id), false, `no mega rare ${entry.id}`);
  }
  assert.ok(Math.abs(T.TOTAL_WEIGHT - 100) < 0.01, "weights sum to 100");
});

test("Opening the Edgeville Crystal Chest consumes a key and awards coins + uncut dragonstone + bonus loot", () => {
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const noKey = makePlayer(0);
    assert.equal(T.openChest(noKey), false);
    assert.match(noKey.messages[0], /Crystal key/);

    const p = makePlayer(2);
    const loot = T.openChest(p, () => 0.01);
    assert.ok(loot && loot.coins >= 100_000 && loot.coins <= 350_000);
    assert.equal(p.getInventory().getAmount(T.CRYSTAL_KEY), 1, "consumed 1 key");
    assert.equal(p.getInventory().getAmount(995), loot.coins);
    assert.equal(p.getInventory().getAmount(1631), 1, "guaranteed uncut dragonstone");
    assert.equal(p.getAttribute("val:crystalChestOpened"), 1);

    // Boss kills >= 150 HP can drop a crystal key (bots excluded)
    const drops = [];
    T.onBossDropRoll({ player: p, npc: { getMaxHitpoints: () => 500 }, drops }, () => 0);
    assert.equal(drops.length, 1);
    assert.equal(drops[0].itemId, T.CRYSTAL_KEY);

    const lowDrops = [];
    T.onBossDropRoll({ player: p, npc: { getMaxHitpoints: () => 50 }, drops: lowDrops }, () => 0);
    assert.equal(lowDrops.length, 0, "non-bosses do not get boss key drop");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});
