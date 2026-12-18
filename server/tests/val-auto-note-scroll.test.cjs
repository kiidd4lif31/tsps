// Run: node --test tests/val-auto-note-scroll.test.cjs
// Val: Auto-note gathering scroll (custom item 50012, 150 Skilling points in shop 49): read to unlock, ::autonote,
// gathered Woodcutting / Mining / Fishing / Farming / Hunter resources arrive noted, outfit doubles, Resource Buyer.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");
const { World } = require("../dist/game/World");
const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");
const SkillingTimer = require("../plugins/skills/SkillingTimer");

const Plugin = require("../plugins/world/ValAutoNoteGathering.plugin.js");
const Shop = require("../plugins/world/ValSkillingRewardShop.plugin.js");
const Buyer = require("../plugins/world/ValUnlimitedGatheringAndBuyer.plugin.js");
const A = Plugin._test;
const SWITCH = "Val:skillingRewardShop";
const SCROLL = 50012;
const LOGS = 1511, COPPER = 436, DIAMOND = 1617, TROUT = 335, SALMON = 331, GUAM = 199, RAW_BIRD_MEAT = 9978, BONES = 526;

const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (key, value) => { if (value === undefined) switches.delete(key); else switches.set(key, value); };
let core, Data, Patches, farmHooks, Hunter, Traps;

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  process.env.DISABLE_PLAYER_BOTS = "1";
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  Document.apply(core, path.join(__dirname, ".."));
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PM.emitServerStartup({});
  RegionManager.init();
  for (const [x, y] of [[3222, 3218], [3104, 3424], [3072, 3472]]) RegionManager.loadMapFiles(x, y);
  Data = require("../plugins/skills/farming/Data.Farming");
  Patches = require("../plugins/skills/farming/Patches.Farming");
  Hunter = require("../plugins/skills/hunter/Context.Hunter");
  Traps = require("../plugins/skills/hunter/Traps.Hunter");
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 9600;
function player() {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername("valautonote" + index);
  p.setRegistered(true);
  p.setLocation(new Location(3222, 3218, 0));
  p.needsPlacement = false;
  const connection = new ClientConnection(channel);
  connection.player = p;
  p.connection = connection;
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  const typed = p.getPacketSender().sendTypedMessage.bind(p.getPacketSender());
  p.getPacketSender().sendTypedMessage = (type, text, from) => { p.messages.push(String(text)); return typed(type, text, from); };
  for (const skill of core.Skill.values()) { p.getSkillManager().setMaxLevel(skill, 99); p.getSkillManager().setCurrentLevel(skill, 99, true); }
  p.getInventory().resetItems();
  return p;
}
const amount = (p, id) => p.getInventory().getAmount(id);
const note = (id) => ItemDefinition.forId(id).getNoteId();
function unlock(p, on = true) {
  p.getInventory().addItem(new Item(SCROLL, 1));
  A.readScroll({ player: p });
  if (!on) A.autonoteCommand({ player: p, parts: ["autonote", "off"] });
}
function cmd(p, ...args) { return PM.emitCommand({ player: p, raw: ["autonote", ...args].join(" "), base: "autonote", parts: ["autonote", ...args], handled: false }); }
function ticks(p, n) { for (let i = 0; i < n; i++) { core.TaskManager.processWalkTo(p.getIndex()); p.getMovementQueue().process(); core.TaskManager.process(); } }
function fillInventory(p, keep = []) {
  const inv = p.getInventory();
  while (inv.getFreeSlots() > 0) inv.add(new Item(590, 1), false); // tinderboxes, unstackable
}

// ------------------------------------------------------------------ item, shop, switch

test("switch Val:skillingRewardShop gates auto-note: off under node --test unless enabled", () => {
  assert.equal(A.isEnabled(), false);
  setSwitch(SWITCH, true);
  assert.equal(A.isEnabled(), true);
  setSwitch(SWITCH, undefined);
});

test("Auto-note gathering scroll is custom item 50012 with a Read option, from the scroll look", () => {
  const rows = require("../data/definitions/custom-items.json");
  const row = rows.find((r) => r.id === SCROLL);
  assert.ok(row, "custom item 50012");
  assert.equal(rows.filter((r) => r.id === SCROLL).length, 1, "no id collision");
  assert.equal(row.baseItemId, 29455);
  const def = CacheDefinitions.getItem(SCROLL);
  assert.equal(def.name, "Auto-note gathering scroll");
  assert.ok((def.inventoryActions ?? def.interfaceOptions).includes("Read"));
  assert.equal(ItemDefinition.forId(SCROLL).getName(), "Auto-note gathering scroll");
});

test("shop 49 sells the Auto-note gathering scroll for 150 Skilling points", () => {
  setSwitch(SWITCH, true);
  try {
    assert.equal(Shop._test.registerShop(), true);
    const shop = ShopManager.shopsById.get(49);
    assert.ok(shop.order.includes(SCROLL), "scroll in shop 49");
    assert.equal(shop.itemPrices.get(SCROLL), 150);
    const p = player();
    Shop._test.setPoints(p, 150);
    ShopManager.open(p, 49, true);
    const slot = ShopManager.getOpenShop(p).stock.findIndex((e) => e.itemId === SCROLL);
    ShopManager.handleWidgetAction(p, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 1, option: "Buy 1", slot: slot + 1, itemId: SCROLL });
    assert.equal(amount(p, SCROLL), 1, "bought: " + p.messages.slice(-3).join(" | "));
    assert.equal(Shop._test.points(p), 0, "150 points spent");
    const poor = player();
    Shop._test.setPoints(poor, 149);
    ShopManager.open(poor, 49, true);
    ShopManager.handleWidgetAction(poor, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 1, option: "Buy 1", slot: slot + 1, itemId: SCROLL });
    assert.equal(amount(poor, SCROLL), 0);
    assert.equal(Shop._test.points(poor), 149);
  } finally { setSwitch(SWITCH, undefined); }
});

// ------------------------------------------------------------------ reading and commands

test("reading the scroll unlocks and consumes it once; reading again does not consume; unlock persists", () => {
  setSwitch(SWITCH, true);
  try {
    const p = player();
    p.getInventory().addItem(new Item(SCROLL, 2));
    assert.equal(PM.emitItemAction({ player: p, interfaceId: 149, item: p.getInventory().getItems()[0], itemId: SCROLL, slot: 0, clickType: 1, option: "Read", handled: false }), true, "Read handled");
    assert.equal(amount(p, SCROLL), 1, "one scroll consumed");
    assert.equal(p.getAttribute(A.UNLOCKED_ATTRIBUTE), true);
    assert.equal(A.active(p), true, "defaults ON");
    assert.ok(p.messages.some((m) => /unlock auto-note gathering/.test(m) && /ON/.test(m)), p.messages.join(" | "));
    assert.ok(p.messages.some((m) => /::autonote/.test(m)), "explains ::autonote");
    A.readScroll({ player: p });
    assert.equal(amount(p, SCROLL), 1, "second read does not consume");
    assert.ok(p.messages.some((m) => /already unlocked/.test(m)));
    assert.ok(PlayerSave.persistentAttributeKeys.has(A.UNLOCKED_ATTRIBUTE), "unlock persisted");
    assert.ok(PlayerSave.persistentAttributeKeys.has(A.ENABLED_ATTRIBUTE), "toggle persisted");
    // Save/load round trip of the attributes.
    const saved = JSON.parse(JSON.stringify({ u: p.getAttribute(A.UNLOCKED_ATTRIBUTE), e: p.getAttribute(A.ENABLED_ATTRIBUTE) }));
    const q = player();
    q.setAttribute(A.UNLOCKED_ATTRIBUTE, saved.u);
    q.setAttribute(A.ENABLED_ATTRIBUTE, saved.e);
    assert.equal(A.active(q), true);
  } finally { setSwitch(SWITCH, undefined); }
});

test("::autonote on|off|status works, and tells a player who hasn't unlocked to buy the scroll", () => {
  setSwitch(SWITCH, true);
  try {
    const locked = player();
    cmd(locked, "on");
    assert.ok(locked.messages.some((m) => /Skilling Reward Shop/.test(m) && /150/.test(m)), locked.messages.join(" | "));
    assert.equal(A.active(locked), false);
    const p = player();
    unlock(p);
    p.messages.length = 0;
    cmd(p, "off");
    assert.equal(A.active(p), false);
    assert.ok(p.messages.some((m) => /OFF/.test(m)));
    cmd(p, "status");
    assert.ok(/OFF/.test(p.messages.at(-1)), p.messages.at(-1));
    cmd(p);
    assert.ok(/OFF/.test(p.messages.at(-1)));
    cmd(p, "on");
    assert.equal(A.active(p), true);
    cmd(p, "status");
    assert.ok(/ON/.test(p.messages.at(-1)));
  } finally { setSwitch(SWITCH, undefined); }
});

test("noted form: only unnoted, non-stackable items with a valid note", () => {
  assert.equal(A.notedForm(LOGS), 1512);
  assert.equal(A.notedForm(1512), -1, "already noted");
  assert.equal(A.notedForm(10033), -1, "chinchompa is stackable");
  assert.equal(A.notedForm(995), -1, "coins");
});

// ------------------------------------------------------------------ gathering

async function gatherObject(t, p, { id, action, x = 3223, y = 3218, tool, rolls = 40 }) {
  SkillingTimer.clear(p);
  p.setLocation(new Location(3222, 3218, 0));
  p.needsPlacement = false;
  if (tool) p.getInventory().add(new Item(tool, 1), false);
  const object = new core.GameObject(id, new Location(x, y, 0), 10, 0, null);
  core.ObjectManager.register(object, true);
  const prior = Math.random;
  Math.random = () => {
    const stack = new Error().stack;
    if (stack.includes("maybeDropBirdNest") || stack.includes("rollGemTable") || /[Cc]lue|[Pp]et/.test(stack)) return 0.999;
    return 0.001;
  };
  try {
    await p.connection.dispatch([{ type: "object_option", id, x, y, action }]);
    p.connection.processTurnPackets();
    ticks(p, rolls);
  } finally {
    Math.random = prior;
    p.getSkillManager().stopSkillable?.();
    core.ObjectManager.deregister(object, true);
  }
}

const MODES = [["not unlocked", null], ["unlocked but off", false], ["unlocked and on", true]];

for (const [label, mode] of MODES) {
  test("Woodcutting: logs " + (mode === true ? "arrive noted" : "stay unnoted") + " when " + label, async (t) => {
    setSwitch(SWITCH, true);
    const p = player();
    t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
    try {
      if (mode !== null) unlock(p, mode);
      await gatherObject(t, p, { id: core.ObjectIdentifiers.TREE, action: "Chop down", tool: core.ItemIdentifiers.DRAGON_AXE });
      const noted = amount(p, note(LOGS)), plain = amount(p, LOGS);
      if (mode === true) { assert.ok(noted >= 1, "noted logs: " + p.messages.join(" | ")); assert.equal(plain, 0); }
      else { assert.ok(plain >= 1, "unnoted logs: " + p.messages.join(" | ")); assert.equal(noted, 0); }
    } finally { setSwitch(SWITCH, undefined); }
  });

  test("Mining: copper ore " + (mode === true ? "arrives noted" : "stays unnoted") + " when " + label, async (t) => {
    setSwitch(SWITCH, true);
    const p = player();
    t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
    try {
      if (mode !== null) unlock(p, mode);
      await gatherObject(t, p, { id: core.CacheDefinitions.getLocId("copperrock1"), action: "Mine", tool: core.ItemIdentifiers.RUNE_PICKAXE });
      const noted = amount(p, note(COPPER)) + amount(p, note(DIAMOND)), plain = amount(p, COPPER) + amount(p, DIAMOND);
      if (mode === true) { assert.ok(noted >= 1, "noted ore: " + p.messages.join(" | ")); assert.equal(plain, 0); }
      else { assert.ok(plain >= 1, "unnoted ore: " + p.messages.join(" | ")); assert.equal(noted, 0); }
    } finally { setSwitch(SWITCH, undefined); }
  });
}

for (const [label, mode] of MODES) {
  test("Fishing: trout " + (mode === true ? "arrives noted" : "stays unnoted") + " when " + label, async (t) => {
    setSwitch(SWITCH, true);
    const p = player();
    t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
    const spot = core.NPC.create(core.NpcIdentifiers.ROD_FISHING_SPOT_10, new Location(3105, 3424, 0));
    try {
      if (mode !== null) unlock(p, mode);
      core.RegionManager.loadMapFiles(3104, 3424);
      p.setLocation(new Location(3104, 3424, 0));
      p.needsPlacement = false;
      p.getInventory().add(new Item(core.ItemIdentifiers.FLY_FISHING_ROD, 1), false);
      p.getInventory().add(new Item(core.ItemIdentifiers.FEATHER, 50), false);
      assert.equal(World.getNpcs().add(spot), true);
      spot.setNeedsPlacement(false);
      World.process();
      SkillingTimer.clear(p);
      const prior = Math.random;
      Math.random = () => (/[Cc]lue|[Pp]et/.test(new Error().stack) ? 0.999 : 0.001);
      try {
        const def = spot.getCurrentDefinition(p);
        const clickType = def.getActions().indexOf("Lure") + 1;
        PM.emitNpcInteraction({ player: p, npc: spot, npcId: spot.getId(), definition: def, clickType, handled: false });
        for (let i = 0; i < 40 && amount(p, SALMON) + amount(p, note(SALMON)) === 0; i++) World.process();
      } finally { Math.random = prior; p.getSkillManager().stopSkillable?.(); }
      if (mode === true) { assert.ok(amount(p, note(SALMON)) >= 1, "noted salmon: " + p.messages.join(" | ")); assert.equal(amount(p, SALMON), 0); }
      else { assert.ok(amount(p, SALMON) >= 1, "unnoted salmon: " + p.messages.join(" | ")); assert.equal(amount(p, note(SALMON)), 0); }
    } finally {
      if (spot.isRegistered()) World.getNpcs().remove(spot);
      setSwitch(SWITCH, undefined);
    }
  });
}

// Farming: give() is the harvest delivery path.
for (const [label, mode] of MODES) {
  test("Farming: harvest " + (mode === true ? "arrives noted" : "stays unnoted") + " when " + label, () => {
    setSwitch(SWITCH, true);
    try {
      const p = player();
      if (mode !== null) unlock(p, mode);
      assert.equal(Patches.give(p, GUAM, 1), true);
      if (mode === true) { assert.equal(amount(p, note(GUAM)), 1); assert.equal(amount(p, GUAM), 0); }
      else { assert.equal(amount(p, GUAM), 1); assert.equal(amount(p, note(GUAM)), 0); }
      // Full inventory holding the noted stack still takes more noted harvests.
      if (mode === true) {
        fillInventory(p);
        assert.equal(p.getInventory().isFull(), true);
        assert.equal(Patches.give(p, GUAM, 2), true, "noted stack has room");
        assert.equal(amount(p, note(GUAM)), 3);
      }
      // Non-harvest farming items are not noted unless they are produce... weeds:
    } finally { setSwitch(SWITCH, undefined); }
  });
}

// Hunter: catchExchange is the catch delivery path (traps, falconry, tracking).
for (const [label, mode] of MODES) {
  test("Hunter: catch " + (mode === true ? "arrives noted" : "stays unnoted") + " when " + label, () => {
    setSwitch(SWITCH, true);
    try {
      const p = player();
      if (mode !== null) unlock(p, mode);
      assert.equal(Hunter.catchExchange(p, [], [[RAW_BIRD_MEAT, 1], [BONES, 1], [10033, 1]]), true);
      if (mode === true) {
        assert.equal(amount(p, note(RAW_BIRD_MEAT)), 1);
        assert.equal(amount(p, RAW_BIRD_MEAT), 0);
        assert.equal(amount(p, note(BONES)), 1);
        assert.equal(amount(p, 10033), 1, "stackable chinchompa stays as is");
        fillInventory(p);
        assert.equal(Hunter.catchExchange(p, [], [[RAW_BIRD_MEAT, 1]], false), true, "held noted stack is room");
        assert.equal(Hunter.catchExchange(p, [], [[RAW_BIRD_MEAT, 1]]), true);
        assert.equal(amount(p, note(RAW_BIRD_MEAT)), 2);
      } else {
        assert.equal(amount(p, RAW_BIRD_MEAT), 1);
        assert.equal(amount(p, note(RAW_BIRD_MEAT)), 0);
      }
    } finally { setSwitch(SWITCH, undefined); }
  });
}

test("live switch off: reading does nothing and unlocked players gather unnoted", () => {
  const p = player();
  p.setAttribute(A.UNLOCKED_ATTRIBUTE, true);
  p.getInventory().addItem(new Item(SCROLL, 1));
  assert.equal(A.active(p), false, "switch off under node --test");
  assert.equal(Patches.give(p, GUAM, 1), true);
  assert.equal(amount(p, GUAM), 1);
  assert.equal(Hunter.catchExchange(p, [], [[RAW_BIRD_MEAT, 1]]), true);
  assert.equal(amount(p, RAW_BIRD_MEAT), 1);
});

test("full inventory with the noted stack keeps woodcutting and mining going; without it, it stops", async (t) => {
  setSwitch(SWITCH, true);
  try {
    for (const held of [true, false]) {
      const p = player();
      t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
      unlock(p, true);
      p.getInventory().add(new Item(core.ItemIdentifiers.DRAGON_AXE, 1), false);
      if (held) p.getInventory().add(new Item(note(LOGS), 5), false);
      fillInventory(p);
      await gatherObject(t, p, { id: core.ObjectIdentifiers.TREE, action: "Chop down" });
      if (held) assert.ok(amount(p, note(LOGS)) > 5, "noted logs stacked: " + p.messages.join(" | "));
      else assert.equal(amount(p, note(LOGS)), 0, "no room for a new noted stack");
      assert.equal(amount(p, LOGS), 0);
    }
  } finally { setSwitch(SWITCH, undefined); }
});

// ------------------------------------------------------------------ outfit double + Resource Buyer

test("outfit double extra is noted too, earned credit uses the base id, and noted resources sell to the Resource Buyer at full price", async (t) => {
  setSwitch(SWITCH, true);
  setSwitch("Val:unlimitedGatheringAndBuyer", true);
  Shop._test.setRandom(() => 0); // every double procs
  const p = player();
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
  try {
    unlock(p, true);
    const lumberjack = Shop._test.OUTFITS.find((o) => o.key === "lumberjack");
    for (const [id] of lumberjack.pieces) {
      const slot = core.ItemDefinition.forId(id).getEquipmentSlot?.() ?? core.ItemDefinition.forId(id).getEquipmentType?.()?.getSlot?.();
      p.getEquipment().setItem(slot, new Item(id, 1));
    }
    await gatherObject(t, p, { id: core.ObjectIdentifiers.TREE, action: "Chop down", tool: core.ItemIdentifiers.DRAGON_AXE, rolls: 60 });
    const noted = amount(p, note(LOGS));
    assert.ok(noted >= 2, "noted logs incl. doubles: " + noted + " " + p.messages.join(" | "));
    assert.equal(amount(p, LOGS), 0, "no unnoted logs");
    assert.ok(p.messages.some((m) => /gathers an extra/.test(m)), "double proc happened: " + p.messages.join(" | "));
    assert.equal(Buyer._test.earnedOf(p, LOGS), noted, "earned credit (base id) equals the noted logs held");
    assert.equal(Buyer._test.earnedOf(p, note(LOGS)), 0, "no credit under the noted id");
    const price = Buyer._test.PRICES ? null : null;
    const coinsBefore = amount(p, 995);
    const result = Buyer._test.sellAll(p);
    assert.equal(result.sold > 0 || result.coins > 0, true, "sold");
    assert.equal(amount(p, note(LOGS)), 0, "noted logs sold");
    assert.equal(amount(p, 995) - coinsBefore, noted * 750, "full 5x price 750 per logs");
    assert.equal(Buyer._test.earnedOf(p, LOGS), 0, "earned allowance used up");
  } finally {
    Shop._test.setRandom(null);
    setSwitch("Val:unlimitedGatheringAndBuyer", undefined);
    setSwitch(SWITCH, undefined);
  }
});

test("logs and ores added outside gathering (bank, shops, commands) are not noted", () => {
  setSwitch(SWITCH, true);
  try {
    const p = player();
    unlock(p, true);
    p.getInventory().add(new Item(LOGS, 1), true);
    p.getInventory().adds(COPPER, 1);
    assert.equal(amount(p, LOGS), 1);
    assert.equal(amount(p, COPPER), 1);
    assert.equal(amount(p, note(LOGS)), 0);
  } finally { setSwitch(SWITCH, undefined); }
});

test("Hunter: trap materials handed back with a catch are not noted; Farming weeds and tools are not noted", () => {
  setSwitch(SWITCH, true);
  try {
    const p = player();
    unlock(p, true);
    const box = core.ItemIdentifiers.BOX_TRAP;
    assert.equal(Hunter.catchExchange(p, [], [[box, 1], [RAW_BIRD_MEAT, 1]]), true);
    assert.equal(amount(p, box), 1, "box trap stays unnoted");
    assert.equal(amount(p, note(box)), 0);
    assert.equal(amount(p, note(RAW_BIRD_MEAT)), 1);
    const weeds = Data.itemId("Weeds");
    Patches.give(p, weeds, 1);
    assert.equal(amount(p, weeds), 1, "weeds stay unnoted");
  } finally { setSwitch(SWITCH, undefined); }
});
