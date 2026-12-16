// Run after a server build: node --test tests/no-quest-equip-locks.test.cjs
// Val: "make sure no items are locked behind quest and can be equipped". Every item in
// plugins/quests/data/quest-equipment.json, and the Quest point cape, goes on through the real equip
// path for a player who has done no quests. Skill level requirements still apply.
require("./helpers/quest-requirements-on.cjs");
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Skill } = require("../dist/game/model/Skill");
const DATA = require("../plugins/quests/data/quest-equipment.json");

let I;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  I = PluginManager.getCoreApi().ItemIdentifiers;
  PluginManager.getCoreApi().WeaponInterfaceManager.assign = () => {};
});

function player() {
  const p = new Player(null);
  p.setUsername(`noquest${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  for (const skill of Skill.values()) {
    p.getSkillManager().setMaxLevel(skill, 99);
    p.getSkillManager().setCurrentLevel(skill, 99, true);
  }
  return p;
}

function equipFromBag(p, id) {
  p.getInventory().setItem(0, new Item(id, 1));
  EquipPacketListener.equip(p, id, 0, Inventory.INTERFACE_ID);
  const slot = ItemDefinition.forId(id).getEquipmentType().getSlot();
  return p.getEquipment().getItems()[slot]?.getId() === id;
}

test("a rune platebody equips without Dragon Slayer I", () => {
  const p = player();
  assert.equal(equipFromBag(p, I.RUNE_PLATEBODY), true, p.messages.join(" | "));
  assert.ok(!p.messages.some((m) => /earned the right|Dragon Slayer/.test(m)), p.messages.join(" | "));
});

test("every quest-gated item in quest-equipment.json equips with no quests done", () => {
  const refused = [];
  let count = 0;
  for (const entry of DATA.quests) {
    for (const name of entry.items) {
      const id = I[name];
      assert.equal(typeof id, "number", name);
      count++;
      const p = player();
      if (!equipFromBag(p, id)) refused.push(`${name} (${id}, ${entry.quest}): ${p.messages.join(" | ")}`);
    }
  }
  assert.ok(count > 90, `checked ${count}`);
  assert.deepEqual(refused, []);
});

test("the Quest point cape and dragon platebody equip with no quests done", () => {
  for (const id of [I.QUEST_POINT_CAPE, I.DRAGON_PLATEBODY]) {
    const p = player();
    assert.equal(equipFromBag(p, id), true, `${id}: ` + p.messages.join(" | "));
  }
});

test("skill level requirements still apply: a low Defence player cannot wear a rune platebody", () => {
  const p = player();
  p.getSkillManager().setMaxLevel(Skill.DEFENCE, 1);
  p.getSkillManager().setCurrentLevel(Skill.DEFENCE, 1, true);
  assert.equal(p.getSkillManager().getMaxLevel(Skill.DEFENCE), 1);
  assert.equal(equipFromBag(p, I.RUNE_PLATEBODY), false);
  assert.match(p.messages.join(" | "), /Defence level/);
  // At 40 Defence it goes on, still without Dragon Slayer I.
  const ok = player();
  ok.getSkillManager().setMaxLevel(Skill.DEFENCE, 40);
  assert.equal(equipFromBag(ok, I.RUNE_PLATEBODY), true, ok.messages.join(" | "));
});
