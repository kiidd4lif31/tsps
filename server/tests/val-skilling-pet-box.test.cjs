"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const Shop = require("../plugins/world/ValSkillingRewardShop.plugin");
const T = Shop._test;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  new ShopDefinitionLoader().load();
  ShopManager.initialize();
});

function makePlayer() {
  const p = new Player(null);
  p.setUsername("spet_" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.messages = [];
  p.sendMessage = (m) => p.messages.push(m);
  return p;
}

test("Skilling Pet Mystery Box (50050, 1000 pts) and Trailblazer tool ornament kit (25090, 250 pts) are in shop 49", () => {
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    T.registerShop();
    const s = ShopManager.shopsById.get(T.SHOP_ID);
    assert.ok(s.originalAmounts.has(T.SKILLING_PET_BOX_ID), "shop 49 stocks Skilling pet mystery box");
    assert.equal(s.itemPrices.get(T.SKILLING_PET_BOX_ID), 1000);
    assert.ok(s.originalAmounts.has(25090), "shop 49 stocks Trailblazer tool ornament kit");
    assert.equal(s.itemPrices.get(25090), 250);
    assert.equal(ItemDefinition.forId(25090)?.getName(), "Trailblazer tool ornament kit");
    assert.equal(T.SKILLING_PET_POOL.length, 8);
    assert.deepEqual(
      T.SKILLING_PET_POOL.map((p) => p.id),
      [13322, 13320, 13321, 20659, 20663, 20661, 20665, 13323]
    );
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});

test("Opening Skilling Pet Mystery Box awards a new pet, and refunds 200-300 Skilling tokens on a duplicate", () => {
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const p = makePlayer();
    p.getInventory().adds(T.SKILLING_PET_BOX_ID, 2);

    // First roll (rng=0 -> Beaver 13322): new pet!
    const r1 = T.openSkillingPetBox(p, () => 0);
    assert.equal(r1.duplicate, false);
    assert.equal(r1.pet.id, 13322);
    assert.equal(r1.refund, 0);
    assert.equal(T.playerOwnsSkillingPet(p, 13322), true, "player now owns Beaver");

    // Second roll (rng=0 -> Beaver 13322 again): duplicate -> 200-300 Skilling tokens (50010)!
    const r2 = T.openSkillingPetBox(p, () => 0);
    assert.equal(r2.duplicate, true);
    assert.equal(r2.pet.id, 13322);
    assert.ok(r2.refund >= 200 && r2.refund <= 300, "refund between 200 and 300");
    assert.equal(p.getInventory().getAmount(T.TOKEN_ID), r2.refund);
    assert.ok(p.messages.some((m) => /duplicate.*Beaver/i.test(m)), "message names duplicate pet");

    // Collection log ownership also triggers duplicate refund
    const q = makePlayer();
    q.setAttribute("collection-log:obtained", { "13322": 1 });
    assert.equal(T.playerOwnsSkillingPet(q, 13322), true, "collection log counts as owned");
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
});
