// Run: node --test tests/val-disable-construction-sailing-maxcape.test.cjs
// Val: Construction and Sailing disabled, Max Cape without those two skills, one-time niggaboy Construction reset.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { SkillManager } = require("../dist/game/content/skill/SkillManager");
const { Location } = require("../dist/game/model/Location");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");

const Plugin = require("../plugins/world/ValDisableConstructionSailing.plugin.js");
const Capes = require("../plugins/items/skillcapes/Common.SkillCapes");
const V = Plugin._test;
const SWITCH = "Val:disableConstructionAndSailing";
const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8")).pluginConfig ?? {};

const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };
let core;

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  Document.apply(core, path.join(__dirname, ".."));
  PM.emitServerStartup({});
  V.installMaxCapeHook();
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 9700;
function player(name) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername(name ?? ("valconsail" + index));
  p.setRegistered(true);
  p.setLocation(new Location(3089, 3502, 0));
  p.needsPlacement = false;
  const connection = new ClientConnection(channel);
  connection.player = p;
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  return p;
}
function setLevel(p, skill, level) {
  const sm = p.getSkillManager();
  sm.setMaxLevels(skill, level, false);
  sm.setExperience(skill, SkillManager.getExperienceForLevel(level));
  sm.setCurrentLevel(skill, level, false);
}
function maxedExceptConstructionAndSailing(p) {
  for (const skill of core.Skill.values()) {
    const skip = skill === core.Skill.CONSTRUCTION || skill === core.Skill.SAILING;
    setLevel(p, skill, skip ? 1 : 99);
  }
}

test("switch declared, unset in world.json, off under node --test", () => {
  assert.equal(Plugin.config[SWITCH].type, "boolean");
  assert.equal(world[SWITCH], undefined);
  assert.equal(V.isEnabled(), false);
});

test("Construction and Sailing XP are blocked when on, allowed when off; other skills unaffected", () => {
  const p = player();
  setLevel(p, core.Skill.CONSTRUCTION, 1);
  setLevel(p, core.Skill.SAILING, 1);
  p.getSkillManager().addExperience(core.Skill.CONSTRUCTION, 100);
  p.getSkillManager().addExperience(core.Skill.SAILING, 100);
  assert.ok(p.getSkillManager().getExperience(core.Skill.CONSTRUCTION) > 0, "off: construction XP allowed");
  assert.ok(p.getSkillManager().getExperience(core.Skill.SAILING) > 0, "off: sailing XP allowed");

  setSwitch(true);
  try {
    const q = player();
    setLevel(q, core.Skill.CONSTRUCTION, 1);
    setLevel(q, core.Skill.SAILING, 1);
    setLevel(q, core.Skill.HERBLORE, 3);
    q.getSkillManager().addExperience(core.Skill.CONSTRUCTION, 100);
    q.getSkillManager().addExperience(core.Skill.SAILING, 100);
    assert.equal(q.getSkillManager().getExperience(core.Skill.CONSTRUCTION), 0);
    assert.equal(q.getSkillManager().getExperience(core.Skill.SAILING), 0);
    assert.ok(q.messages.includes(V.CONSTRUCTION_MESSAGE));
    assert.ok(q.messages.includes(V.SAILING_MESSAGE));
    const before = q.getSkillManager().getExperience(core.Skill.HERBLORE);
    q.getSkillManager().addExperience(core.Skill.HERBLORE, 100);
    assert.ok(q.getSkillManager().getExperience(core.Skill.HERBLORE) > before, "Herblore XP still allowed");

    // House portal, estate agent, boarding.
    const portal = { player: q, objectId: 15478, handled: false };
    V.beforeObject(portal);
    assert.equal(portal.handled, true);
    const board = { player: q, allow: true, reason: null };
    PM.emitCustomEvent("sailing:can-board", board);
    assert.equal(board.allow, false);
    assert.equal(board.reason, V.SAILING_MESSAGE);
    const tablet = { player: q, destination: new Location(1, 1, 0), onArrival: () => {} };
    PM.emitCustomEvent("construction:house-tablet", tablet);
    assert.equal(tablet.destination, null);
  } finally {
    setSwitch(undefined);
  }
});

test("Max Cape: all skills 99 except Construction 1 and Sailing 1 qualifies only when on", () => {
  const p = player();
  maxedExceptConstructionAndSailing(p);
  assert.equal(Capes.maxed(p), false, "off: needs Construction and Sailing too");
  setSwitch(true);
  try {
    assert.equal(Capes.maxed(p), true, "on: Construction and Sailing ignored");
    setLevel(p, core.Skill.HERBLORE, 98);
    assert.equal(Capes.maxed(p), false, "another skill below 99 still fails");
    setLevel(p, core.Skill.HERBLORE, 99);
    for (const skill of core.Skill.values()) setLevel(p, skill, 99);
    assert.equal(Capes.maxed(p), true);
  } finally {
    setSwitch(undefined);
  }
  for (const skill of core.Skill.values()) setLevel(p, skill, 99);
  assert.equal(Capes.maxed(p), true, "off: fully maxed still qualifies");
});

test("niggaboy's Construction is reset to 1 (0 XP) once; other players untouched", () => {
  setSwitch(true);
  try {
    const nigga = player("NiggaBoy");
    setLevel(nigga, core.Skill.CONSTRUCTION, 45);
    const other = player("someoneelse");
    setLevel(other, core.Skill.CONSTRUCTION, 45);
    V.onPlayerLogin({ player: other });
    assert.equal(other.getSkillManager().getMaxLevel(core.Skill.CONSTRUCTION), 45);
    V.onPlayerLogin({ player: nigga });
    assert.equal(nigga.getSkillManager().getMaxLevel(core.Skill.CONSTRUCTION), 1);
    assert.equal(nigga.getSkillManager().getCurrentLevel(core.Skill.CONSTRUCTION), 1);
    assert.equal(nigga.getSkillManager().getExperience(core.Skill.CONSTRUCTION), 0);
    assert.equal(nigga.getAttribute(V.RESET_ATTRIBUTE), true);
    setLevel(nigga, core.Skill.CONSTRUCTION, 20);
    V.onPlayerLogin({ player: nigga });
    assert.equal(nigga.getSkillManager().getMaxLevel(core.Skill.CONSTRUCTION), 20, "only once");
  } finally {
    setSwitch(undefined);
  }
});

// ---- Max Cape equip requirements (item-gameplay.json: 99 in every skill, Construction and Sailing included)
const { Item } = require("../dist/game/model/Item");
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");

function equipFromInventory(p, id) {
  p.setHitpoints?.(10);
  p.getInventory().resetItems();
  p.getEquipment().resetItems();
  p.getInventory().addItem(new Item(id, 1));
  const slot = p.getInventory().getSlotForItemId(id);
  EquipPacketListener.equip(p, id, slot, Inventory.INTERFACE_ID);
  const worn = p.getEquipment().getItems().filter((it) => it && it.getId() > 0).map((it) => it.getId());
  const forms = new Set([id]);
  const CapesC = require("../plugins/items/skillcapes/Common.SkillCapes");
  if (id === CapesC.MAX?.cape && CapesC.MAX?.worn) forms.add(CapesC.MAX.worn);
  return worn.some((w) => forms.has(w));
}

const MAX_CAPE_IDS = [13280, 13342];
const MAX_HOOD = 13281;
const FIRE_MAX_CAPE = 13329;
const INFERNAL_MAX_CAPE = 21285;

test("Max cape, Max hood and combined Max capes: Construction/Sailing equip requirements are 99 when off", () => {
  setSwitch(undefined);
  V.applyMaxCapeEquipRequirements();
  const c = core.Skill.CONSTRUCTION.getIndex(), s = core.Skill.SAILING.getIndex();
  for (const id of [...MAX_CAPE_IDS, MAX_HOOD, FIRE_MAX_CAPE, INFERNAL_MAX_CAPE]) {
    const reqs = ItemDefinition.forId(id).getRequirements();
    assert.equal(reqs[c], 99, id + " construction 99");
    assert.equal(reqs[s], 99, id + " sailing 99");
  }
  const p = player();
  maxedExceptConstructionAndSailing(p);
  for (const id of [...MAX_CAPE_IDS, MAX_HOOD, FIRE_MAX_CAPE]) {
    assert.equal(equipFromInventory(p, id), false, "off: cannot equip " + id + " without Construction/Sailing 99");
  }
});

test("when on, a player with Construction 1, Sailing 1 and every other skill 99 can equip Max cape, Max hood and combined Max capes", () => {
  setSwitch(true);
  try {
    V.applyMaxCapeEquipRequirements();
    const c = core.Skill.CONSTRUCTION.getIndex(), s = core.Skill.SAILING.getIndex();
    const ids = [...V.maxCapeItemIds()];
    for (const id of [...MAX_CAPE_IDS, MAX_HOOD, FIRE_MAX_CAPE, INFERNAL_MAX_CAPE, 13330, 21282, 24855, 24857]) {
      assert.ok(ids.includes(id), "covered " + id + " " + ItemDefinition.forId(id).getName());
    }
    for (const id of ids) {
      const reqs = ItemDefinition.forId(id).getRequirements();
      if (!reqs) continue;
      if (c < reqs.length) assert.ok(reqs[c] <= 1, id + " construction relaxed");
      if (s < reqs.length) assert.ok(reqs[s] <= 1, id + " sailing relaxed");
      // every other skill still needs 99 where it did
    }
    const p = player();
    maxedExceptConstructionAndSailing(p);
    for (const id of [...MAX_CAPE_IDS, MAX_HOOD, FIRE_MAX_CAPE, INFERNAL_MAX_CAPE, 13331, 20760, 21898, 24855]) {
      p.messages.length = 0;
      assert.equal(equipFromInventory(p, id), true, "on: equip " + id + " " + ItemDefinition.forId(id).getName() + "; " + p.messages.join(" | "));
    }
    // Another skill below 99 still blocks the Max cape.
    setLevel(p, core.Skill.HERBLORE, 98);
    assert.equal(equipFromInventory(p, 13280), false, "Herblore 98 still blocks");
    setLevel(p, core.Skill.HERBLORE, 99);
    // Max Cape features: Mac's maxed check and the cape's Teleports option.
    assert.equal(Capes.maxed(p), true);
    const MaxCape = require("../plugins/items/skillcapes/MaxCape.SkillCapes");
    p.messages.length = 0;
    MaxCape._test.maxCapeOption({ player: p, itemId: 13280, option: "Teleports", clickType: 3 });
    assert.ok(!p.messages.some((m) => /level 99 in all/.test(m)), "features not refused: " + p.messages.join(" | "));
  } finally {
    setSwitch(undefined);
    V.applyMaxCapeEquipRequirements();
  }
  const c = core.Skill.CONSTRUCTION.getIndex();
  assert.equal(ItemDefinition.forId(13280).getRequirements()[c], 99, "restored when off");
});

test("Summon boat tablets are refused when Sailing is disabled", () => {
  let id = -1;
  for (let i = 0; i < 40000; i++) {
    const d = ItemDefinition.forId(i);
    if (d && d.getId?.() === i && /^summon boat/i.test(d.getName() ?? "")) { id = i; break; }
  }
  assert.ok(id > 0, "summon boat tablet exists");
  const p = player();
  const off = { player: p, itemId: id, action: "action", allow: null };
  V.canUseItem(off);
  assert.equal(off.allow, null);
  setSwitch(true);
  try {
    const on = { player: p, itemId: id, action: "action", allow: null };
    V.canUseItem(on);
    assert.equal(on.allow, false);
    assert.ok(p.messages.includes(V.SAILING_MESSAGE));
    V.installSailingRecoveryHook();
    const { Sailing } = require("../dist/game/content/sailing/Sailing");
    assert.equal(Sailing.recoverRefusal(p, 0, "x"), V.SAILING_MESSAGE);
  } finally {
    setSwitch(undefined);
  }
});
