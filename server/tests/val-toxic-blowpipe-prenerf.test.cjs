"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { BonusManager } = require("../dist/game/model/equipment/BonusManager");
const { ItemIdentifiers } = require("../dist/util/ItemIdentifiers");
const Blowpipe = require("../plugins/items/ToxicBlowpipe.plugin");

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
});

function makePlayer(weaponId) {
  const p = new Player(null);
  p.setUsername("bp" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.getEquipment().setItem(Equipment.WEAPON_SLOT, new Item(weaponId, 1));
  BonusManager.update(p);
  return p;
}

test("Toxic blowpipe has pre-nerf +60 ranged attack, +40 ranged strength (+35 dragon dart = +75), and +3% accuracy/damage", () => {
  const p = makePlayer(ItemIdentifiers.TOXIC_BLOWPIPE);
  const attackBonuses = p.getBonusManager().getAttackBonus();
  const otherBonuses = p.getBonusManager().getOtherBonus();
  assert.equal(attackBonuses[BonusManager.ATTACK_RANGE], 60, "pre-nerf +60 ranged attack");
  assert.equal(otherBonuses[BonusManager.RANGED_STRENGTH], 40 + 35, "pre-nerf +40 ranged str + 35 dragon dart = 75");

  assert.equal(Blowpipe._test.hasToxicBlowpipeEquipped(p), true);
  assert.equal(Blowpipe._test.toxicBlowpipeAccuracyBoost(p, null, 1000), 1030, "+3% ranged accuracy");
  assert.equal(Blowpipe._test.toxicBlowpipeDamageBoost(p, null, 100), 103, "+3% ranged damage");
});

test("Drygore blowpipe is unchanged (+50 ranged attack, +10 ranged strength + dart, no +3% boost)", () => {
  const p = makePlayer(ItemIdentifiers.DRYGORE_BLOWPIPE);
  const weapon = p.getEquipment().get(Equipment.WEAPON_SLOT);
  Blowpipe._test.BlowpipeState.write(weapon, { scales: 0, dartId: ItemIdentifiers.DRAGON_DART, dartAmount: 100 });
  BonusManager.update(p);
  const attackBonuses = p.getBonusManager().getAttackBonus();
  const otherBonuses = p.getBonusManager().getOtherBonus();
  assert.equal(attackBonuses[BonusManager.ATTACK_RANGE], 50, "Drygore stays +50 ranged attack");
  assert.equal(otherBonuses[BonusManager.RANGED_STRENGTH], 10 + 35, "Drygore stays +10 ranged str + 35 dragon dart");

  assert.equal(Blowpipe._test.hasToxicBlowpipeEquipped(p), false);
  assert.equal(Blowpipe._test.toxicBlowpipeAccuracyBoost(p, null, 1000), 1000, "Drygore gets no +3% accuracy");
  assert.equal(Blowpipe._test.toxicBlowpipeDamageBoost(p, null, 100), 100, "Drygore gets no +3% damage");
});
