// Run after a build: node --test tests/pet-announcements.test.cjs
// Every new pet (boss or skilling) goes out to everyone's chatbox through the central "pets:obtained" event.
const assert = require("node:assert/strict");
const { test, beforeEach } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
require("../dist/game/cache/CachePipeline").CachePipeline.initialize();

const { Skill } = require("../dist/game/model/Skill");
const { Location } = require("../dist/game/model/Location");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ItemIdentifiers } = require("../dist/util/ItemIdentifiers");
const { NpcIdentifiers } = require("../dist/util/NpcIdentifiers");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { Animation } = require("../dist/game/model/Animation");

const events = new Map();
const world = { sendMessage() {}, getNpcs: () => ({}), getAddNPCQueue: () => [], getRemoveNPCQueue: () => [], getProcessCycle: () => 0 };
const online = [];
const config = {};
const api = {
  core: { ItemIdentifiers, NpcIdentifiers, ItemDefinition, CacheDefinitions, Animation,
    PlayerDialogue: class {}, DialogueChainBuilder: class { add() { return this; } },
    World: { getPlayers: () => online }, ItemDefinition },
  getWorld: () => world,
  getRegionManager: () => ({ blocked: () => true }),
  getItemOnGroundManager: () => ({ registerNonGlobal() {}, registerLocation() {} }),
  getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
  persistAttribute() {},
  emitCustomEvent: (name, request) => { for (const handler of events.get(name) ?? []) handler(request); },
  onCustomEvent: (name, handler) => { events.set(name, [...(events.get(name) ?? []), handler]); },
  onItemDropPolicy() {}, onItemOnNpc() {}, onItemOnItem() {}, onItemAction() {}, onAnyNpcInteraction() {},
  onInterfaceActionClick() {}, onNpcClick() {}, onNpcDialogueCondition() {}, onNpcInteraction() {}, onPlayerDeath() {}, onPlayerDisconnect() {}, onPlayerLogin() {}, onPlayerLogout() {}, log() {}, sendMultiChatboxPrompt() {},
};
const Pets = require("../plugins/npcs/Pets.plugin");
const Announcements = require("../plugins/world/DropAnnouncements.plugin");
Pets.register(api);
Announcements.register(api);

const HELLPUPPY = 13247;
const SNAKELING = 12921;
const HERON = 13320;

function createPlayer(name) {
  const attributes = new Map([["pets:current", { isRegistered: () => true, getId: () => -1 }]]);
  const inventory = [];
  const messages = [];
  return {
    messages, inventory,
    getUsername: () => name, getDisplayName: () => name,
    getIndex: () => 1, isPlayerBot: () => false, getHitpoints: () => 99,
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
    getSkillManager: () => ({ getMaxLevel: () => 99, getExperience: () => 13034431 }),
    getInventory: () => ({
      isFull: () => false,
      adds: (itemId) => inventory.push(itemId),
      deleteNumber() {}, contains: (itemId) => inventory.includes(itemId),
    }),
    getBanks: () => [], getBank: () => ({ adds() {}, contains: () => false }),
    getPacketSender: () => ({ sendConfig() {}, sendVarbit() {}, sendSoundEffect() {} }),
    getDialogueManager: () => ({ startDialogues() {} }),
    forceChat() {}, getArea: () => null, getPrivateArea: () => null, outterTiles: () => [],
    getLocation: () => new Location(0, 0, 0), setLocation() {}, setPositionToFace() {}, performAnimation() {},
    getMovementQueue: () => ({ reset() {} }),
    sendMessage: (message) => messages.push(message),
  };
}

let killer, friend;
beforeEach(() => {
  killer = createPlayer("ValsRL");
  friend = createPlayer("Friend");
  online.splice(0, online.length, killer, friend);
  delete config["DropAnnouncements:enabled"];
});
const news = () => friend.messages.filter((m) => m.includes("[News]"));
const petName = (id) => ItemDefinition.forId(id)?.getName?.();

test("a boss pet drop is announced to everyone with the boss kill count", () => {
  killer.setAttribute("combat-achievements:kills", { Cerberus: 312 });
  api.emitCustomEvent("npc-drops:roll", { player: killer, npcId: 5862, drops: [{ itemId: HELLPUPPY, amount: 1 }] });
  assert.deepEqual(news(), ["<col=ef1020>[News] ValsRL has received a pet: " + petName(HELLPUPPY) + "! (KC 312)</col>"]);
  assert.equal(killer.messages.filter((m) => m.includes("[News]")).length, 1, "the owner hears it too");
});

test("a Zulrah snakeling finds the Zulrah kill count", () => {
  killer.setAttribute("combat-achievements:kills", { 71: 1500 });
  api.emitCustomEvent("npc-drops:roll", { player: killer, npcId: 2042, drops: [{ itemId: SNAKELING, amount: 1 }] });
  assert.equal(news().length, 1);
  assert.match(news()[0], /^<col=ef1020>\[News\] ValsRL has received a pet: Pet Snakeling! \(KC 1,500\)<\/col>$/);
});

test("a boss pet without a saved kill count is announced without the KC", () => {
  api.emitCustomEvent("pets:award", { player: killer, itemId: HELLPUPPY, source: "test" });
  assert.deepEqual(news(), ["<col=ef1020>[News] ValsRL has received a pet: " + petName(HELLPUPPY) + "!</col>"]);
});

test("a skilling pet is announced with the skill and level", () => {
  Math.random = () => 0;
  api.emitCustomEvent("fishing:success", { player: killer, skill: Skill.FISHING, petChance: 1 });
  assert.ok(killer.inventory.includes(HERON), "the heron was awarded: " + killer.inventory.join(","));
  assert.deepEqual(news(), ["<col=ef1020>[News] ValsRL has received a pet: " + petName(HERON) + " (Fishing, level 99)</col>"]);
});

test("a duplicate pet (would have been followed) is not announced", () => {
  api.emitCustomEvent("npc-drops:roll", { player: killer, npcId: 5862, drops: [{ itemId: HELLPUPPY, amount: 1 }] });
  api.emitCustomEvent("npc-drops:roll", { player: killer, npcId: 5862, drops: [{ itemId: HELLPUPPY, amount: 1 }] });
  assert.equal(news().length, 1);
  assert.ok(killer.messages.some((m) => m.includes("would have been followed")));
});

test("the announcements switch turns pet news off", () => {
  config["DropAnnouncements:enabled"] = false;
  api.emitCustomEvent("npc-drops:roll", { player: killer, npcId: 5862, drops: [{ itemId: HELLPUPPY, amount: 1 }] });
  assert.deepEqual(news(), []);
});
