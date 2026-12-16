// Val: no item is locked behind a quest, so the quest equipment check is off for good.
// Run after `yarn build`: node --test tests/quest-equipment.test.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");

const { ItemIdentifiers: Items } = require("../dist/util/ItemIdentifiers");
const attachEquipment = require("../plugins/quests/Equipment.Quests");

const WIELD = new Set([Items.DRAGON_SCIMITAR, Items.DRAGON_HALBERD]);
const world = { pluginConfig: {}, pvpMode: false, complete: new Map(), canEquip: null };

attachEquipment({
  core: {
    ItemIdentifiers: Items,
    CacheDefinitions: { getItem: (id) => ({ inventoryActions: [null, WIELD.has(id) ? "Wield" : "Wear"] }) },
  },
  onCanEquip: (handler) => { world.canEquip = handler; },
  onCustomEvent: (_name, handler) => { world.checkEquipment = handler; },
  getPluginConfig: (key, fallback) => world.pluginConfig[key] ?? fallback,
  emitCustomEvent(name, request) {
    if (name === "pvp-mode:is-enabled" && world.pvpMode) request.enabled = true;
    if (name === "quest:is-complete" && world.complete.has(request.name)) request.complete = world.complete.get(request.name);
  },
});

function equip(itemId, { bot = false } = {}) {
  const messages = [];
  const player = { sendMessage: (text) => messages.push(text), isPlayerBot: () => bot };
  const event = { player, slot: 3, item: { getId: () => itemId }, allow: null };
  world.canEquip(event);
  return { allow: event.allow, messages };
}

function reset({ equipmentRequirements, pvpMode = false, complete = {} } = {}) {
  world.pluginConfig = equipmentRequirements === undefined ? {} : { "quests:equipment-requirements": equipmentRequirements };
  world.pvpMode = pvpMode;
  world.complete = new Map(Object.entries(complete));
}

test("every listed item resolves to an id", () => {
  assert.ok(attachEquipment._test.requirements().size > 90);
});

test("quest equipment requirements are removed (Val): a dragon dagger goes on without Lost City", () => {
  for (const pvpMode of [false, true]) {
    reset({ pvpMode, complete: { "Lost City": false } });
    assert.deepEqual(equip(Items.DRAGON_DAGGER), { allow: null, messages: [] });
  }
});

test("a rune platebody goes on without Dragon Slayer I (Val: no quest equipment locks)", () => {
  reset({ complete: { "Dragon Slayer I": false } });
  assert.deepEqual(equip(Items.RUNE_PLATEBODY), { allow: null, messages: [] });
});

test("a rune platebody goes on once Dragon Slayer I is complete", () => {
  reset({ complete: { "Dragon Slayer I": true } });
  assert.deepEqual(equip(Items.RUNE_PLATEBODY), { allow: null, messages: [] });
});

test("even with the config on, quest equipment locks stay removed, independently of PvP mode", () => {
  for (const pvpMode of [false, true]) {
    reset({ equipmentRequirements: true, pvpMode, complete: { "Lost City": false } });
    assert.deepEqual(equip(Items.DRAGON_DAGGER), { allow: null, messages: [] });
  }
});

test("explicit false still turns requirements off independently of PvP mode", () => {
  for (const pvpMode of [false, true]) {
    reset({ equipmentRequirements: false, pvpMode, complete: { "Lost City": false } });
    assert.deepEqual(equip(Items.DRAGON_DAGGER), { allow: null, messages: [] });
  }
});

test("a weapon such as the dragon scimitar goes on without Monkey Madness I", () => {
  reset({ equipmentRequirements: true, complete: { "Monkey Madness I": false } });
  assert.deepEqual(equip(Items.DRAGON_SCIMITAR), { allow: null, messages: [] });
});

test("the quest done, the item goes on", () => {
  reset({ equipmentRequirements: true, complete: { "Monkey Madness I": true } });
  assert.deepEqual(equip(Items.DRAGON_SCIMITAR), { allow: null, messages: [] });
});

test("the inoculation bracelet goes on without Zogre Flesh Eaters", () => {
  reset({ equipmentRequirements: true, complete: { "Zogre Flesh Eaters": false } });
  assert.deepEqual(equip(Items.INOCULATION_BRACELET), { allow: null, messages: [] });
});

test("the heavy ballista goes on without Monkey Madness II", () => {
  reset({ equipmentRequirements: true, complete: { "Monkey Madness II": false } });
  for (const id of [Items.HEAVY_BALLISTA, Items.HEAVY_BALLISTA_OR_]) {
    assert.deepEqual(equip(id), { allow: null, messages: [] });
  }
});

test("ungated items are left alone, and bots get quest gear like any player", () => {
  reset({ equipmentRequirements: true, complete: { "Lost City": false } });
  assert.equal(equip(Items.DRAGON_DAGGER, { bot: true }).allow, null);
  assert.equal(equip(Items.DRAGON_DAGGER_3).allow, null);
  assert.equal(equip(Items.RUNE_CHAINBODY).allow, null);
});

test("disabled or missing quests leave equipment wearable with requirements enabled", () => {
  reset({ equipmentRequirements: true });
  assert.deepEqual(equip(Items.DRAGON_DAGGER), { allow: null, messages: [] });
});

test("quest eligibility queries return refusal text without messaging or equipping the player", () => {
  reset({ equipmentRequirements: true, complete: { "Lost City": false } });
  const request = {
    player: { sendMessage: () => assert.fail("a query must not send messages") },
    item: { getId: () => Items.DRAGON_DAGGER }, allow: true, messages: [],
  };
  world.checkEquipment(request);
  assert.equal(request.allow, true);
  assert.deepEqual(request.messages, []);
  reset({ equipmentRequirements: false, complete: { "Lost City": false } });
  request.allow = true;
  request.messages = [];
  world.checkEquipment(request);
  assert.equal(request.allow, true);
  assert.deepEqual(request.messages, []);
});
