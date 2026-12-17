// Run after a build: node --test tests/val-rings-wealth-pickup.test.cjs
// Val (MAR-69): a worn Ring of wealth (uncharged, (1)-(5), (i), (i1)-(i5)) picks up an NPC's coin drops into the
// pack, or leaves them on the ground when the pack is full with no coin stack. No quest requirements on equipping
// or using the Shop 45 rings: the Desert Treasure II ancient rings (Ultor, Magus, Venator, Bellator) and the Ring
// of wealth's Miscellania / Dondakan's teleports. "Rings:unlockQuestLocks" (ValRingsUnlocked) is unset in world.json:
// Val's live server (not under node --test, all plugins loaded) has it on, checked below in a child process outside
// the test runner; under node --test with the switch unset the OSRS locks stay, as the ancient-rings tests see them.
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { Item } = require("../dist/game/model/Item");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { TeleportHandler } = require("../dist/game/model/teleportation/TeleportHandler");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const RingOfWealth = require("../plugins/items/RingOfWealth.plugin");

const COINS = 995;
const LOGS = 1511;
let core;
let next = 6900;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); core.ObjectDefinition.init();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const readConfig = PM.getPluginConfig.bind(PM);
function withSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === "Rings:unlockQuestLocks" ? value : readConfig(key, fallback));
}

function player(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const session = new PlayerSession(channel);
  const p = new Player(session);
  p.setIndex(next++); p.setUsername("valring" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0)); p.needsPlacement = false;
  session.setPlayer(p);
  const connection = new ClientConnection(channel); connection.player = p;
  const messages = [];
  t.mock.method(p.getPacketSender(), "sendMessage", (m) => { messages.push(String(m)); return p.getPacketSender(); });
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p.getIndex()); });
  return { p, connection, messages };
}

function groundRecorder(t) {
  const grounded = [];
  t.mock.method(core.ItemOnGroundManager, "registerLocation", (_owner, item) => { grounded.push({ id: item.getId(), amount: item.getAmount() }); });
  return grounded;
}

// Every wearable Ring of wealth in the cache: uncharged, (1)-(5), (i) and (i1)-(i5).
const WEALTH_RINGS = [
  [2572, "Ring of wealth"], [11980, "Ring of wealth (5)"], [11982, "Ring of wealth (4)"], [11984, "Ring of wealth (3)"],
  [11986, "Ring of wealth (2)"], [11988, "Ring of wealth (1)"], [12785, "Ring of wealth (i)"], [20786, "Ring of wealth (i5)"],
  [20787, "Ring of wealth (i4)"], [20788, "Ring of wealth (i3)"], [20789, "Ring of wealth (i2)"], [20790, "Ring of wealth (i1)"],
];

test("the cache names every Ring of wealth variant the pickup covers", () => {
  for (const [id, name] of WEALTH_RINGS) assert.equal(core.ItemDefinition.forId(id).getName(), name, String(id));
  for (const [id] of WEALTH_RINGS) {
    assert.equal(RingOfWealth.isWearingRingOfWealth({ getEquipment: () => ({ get: () => new Item(id, 1) }) }), true, String(id));
  }
});

for (const [id, name] of WEALTH_RINGS) {
  test(`wearing ${name} (${id}) puts an NPC's coin drop straight into the inventory`, (t) => {
    const { p } = player(t);
    p.getEquipment().setItem(Equipment.RING_SLOT, new Item(id, 1));
    const grounded = groundRecorder(t);
    NpcDrops.__internals.placeDrops(p, [{ itemId: COINS, amount: 250 }], p.getLocation().clone());
    assert.equal(p.getInventory().getAmount(COINS), 250);
    assert.deepEqual(grounded, [], "no coins on the ground");
  });
}

test("coins add to an existing coin stack", (t) => {
  const { p } = player(t);
  p.getEquipment().setItem(Equipment.RING_SLOT, new Item(12785, 1));
  p.getInventory().adds(COINS, 1000);
  const grounded = groundRecorder(t);
  NpcDrops.__internals.placeDrops(p, [{ itemId: COINS, amount: 75 }], p.getLocation().clone());
  assert.equal(p.getInventory().getAmount(COINS), 1075);
  assert.deepEqual(grounded, []);
});

for (const [id, name] of [[11984, "Ring of wealth (3)"], [20788, "Ring of wealth (i3)"]]) {
  test(`${name}: a full inventory with no coin stack leaves the coins on the ground`, (t) => {
    const { p } = player(t);
    p.getEquipment().setItem(Equipment.RING_SLOT, new Item(id, 1));
    for (let slot = 0; slot < 28; slot++) p.getInventory().setItem(slot, new Item(LOGS, 1));
    const grounded = groundRecorder(t);
    NpcDrops.__internals.placeDrops(p, [{ itemId: COINS, amount: 40 }], p.getLocation().clone());
    assert.equal(p.getInventory().getAmount(COINS), 0);
    assert.deepEqual(grounded, [{ id: COINS, amount: 40 }]);
  });

  test(`${name}: a full inventory that already holds coins still collects them`, (t) => {
    const { p } = player(t);
    p.getEquipment().setItem(Equipment.RING_SLOT, new Item(id, 1));
    p.getInventory().setItem(0, new Item(COINS, 10));
    for (let slot = 1; slot < 28; slot++) p.getInventory().setItem(slot, new Item(LOGS, 1));
    const grounded = groundRecorder(t);
    NpcDrops.__internals.placeDrops(p, [{ itemId: COINS, amount: 40 }], p.getLocation().clone());
    assert.equal(p.getInventory().getAmount(COINS), 50);
    assert.deepEqual(grounded, []);
  });
}

test("without a Ring of wealth the coin drop stays on the ground", (t) => {
  const { p } = player(t);
  const grounded = groundRecorder(t);
  NpcDrops.__internals.placeDrops(p, [{ itemId: COINS, amount: 40 }], p.getLocation().clone());
  assert.equal(p.getInventory().getAmount(COINS), 0);
  assert.deepEqual(grounded, [{ id: COINS, amount: 40 }]);
});

test("Revenant and Scurrius loot paths share the same pickup (collectCurrencyDrop)", (t) => {
  const { p } = player(t);
  p.getEquipment().setItem(Equipment.RING_SLOT, new Item(20790, 1));
  assert.equal(RingOfWealth.collectCurrencyDrop(p, COINS, 30), 0);
  assert.equal(p.getInventory().getAmount(COINS), 30);
  assert.equal(RingOfWealth.collectCurrencyDrop(p, LOGS, 3), 3, "non-currency drops are untouched");
  for (const file of ["../plugins/npcs/revenants/Loot.Revenants.js", "../plugins/npcs/revenants/Maledictus.Revenants.js", "../plugins/bosses/scurrius/Kills.Scurrius.js"]) {
    assert.match(fs.readFileSync(path.join(__dirname, file), "utf8"), /collectCurrencyDrop\(/, file);
  }
});

// Shop 45 rings (plus the imbued Treasonous, Tyrannical and Ring of the gods, which Shop 45 does not stock).
const SHOP_45_RINGS = [
  [11773, "Berserker ring (i)"], [11771, "Archers ring (i)"], [11770, "Seers ring (i)"], [11772, "Warrior ring (i)"],
  [12692, "Treasonous ring (i)"], [12691, "Tyrannical ring (i)"], [13202, "Ring of the gods (i)"],
  [28307, "Ultor ring"], [28313, "Magus ring"], [28310, "Venator ring"], [28316, "Bellator ring"],
  [2572, "Ring of wealth"], [12785, "Ring of wealth (i)"],
];
const ANCIENT = new Set([28307, 28313, 28310, 28316]);

async function wear(f, id) {
  f.p.getInventory().setItem(0, new Item(id, 1));
  const option = (core.CacheDefinitions.getItem(id)?.inventoryActions ?? []).find((a) => a === "Wear" || a === "Wield") ?? "Wear";
  await f.connection.dispatch([{ type: "inventory_action", widgetId: 149 << 16, slot: 0, itemId: id, option, optionIndex: 2 }]);
  f.connection.processTurnPackets();
}

for (const live of [true, false]) {
  for (const [id, name] of SHOP_45_RINGS) {
    test(`${live ? "Val live (switch on)" : "switch off (OSRS)"}: a new player with no quests wears ${name} (${id})`, async (t) => {
      withSwitch(t, live);
      const f = player(t);
      await wear(f, id);
      const worn = f.p.getEquipment().get(Equipment.RING_SLOT)?.getId?.();
      if (live || !ANCIENT.has(id)) {
        assert.equal(worn, id, `${name}: ${f.messages.join(" | ")}`);
        assert.ok(!f.messages.some((m) => /slips off|quest/i.test(m)), `${name}: ${f.messages.join(" | ")}`);
      } else {
        assert.notEqual(worn, id, `${name} keeps its OSRS boss-kill gate when the switch is off`);
        assert.ok(f.messages.some((m) => /slips off/.test(m)), f.messages.join(" | "));
      }
    });
  }
}

function teleportTo(t, label, ringId = 11980) {
  const f = player(t);
  const ring = new Item(ringId, 1);
  f.p.getInventory().setItem(0, ring);
  const dialogues = [];
  t.mock.method(f.p.getDialogueManager(), "startDialogues", (d) => { dialogues.push(d); });
  const confirmed = [];
  t.mock.method(TeleportHandler, "confirm", (_p, destination) => { confirmed.push(destination); });
  const destination = RingOfWealth._test.TELEPORTS.find((entry) => entry.label === label).destination;
  RingOfWealth._test.teleport(f.p, { interfaceId: -1, slot: 0 }, ring, destination);
  return { confirmed, dialogues };
}

test("Val live: the Ring of wealth teleports to Miscellania and Dondakan's without their quests", (t) => {
  withSwitch(t, true);
  for (const label of ["Miscellania", "Dondakan"]) {
    const { confirmed, dialogues } = teleportTo(t, label);
    assert.equal(confirmed.length, 1, label);
    assert.deepEqual(dialogues, [], label);
  }
});

test("switch off: the Ring of wealth still refuses Miscellania without Throne of Miscellania", (t) => {
  withSwitch(t, false);
  const { confirmed, dialogues } = teleportTo(t, "Miscellania");
  assert.equal(confirmed.length, 0);
  assert.equal(dialogues.length, 1);
});

test("Val's live server unlocks the ring quest locks with the switch unset; base tests keep the OSRS locks", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.["Rings:unlockQuestLocks"], undefined, "unset in world.json");
  assert.equal(RingOfWealth.valRingQuestLocksUnlocked(), false, "under node --test the OSRS locks stay");
  const script = `
    delete process.env.NODE_TEST_CONTEXT;
    const path = require("node:path");
    require(${JSON.stringify(path.resolve(__dirname, "../dist/Server"))}).Server.installProductionPathResolver();
    const PM = require(${JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager"))}).PluginManager;
    (async () => {
      await require(${JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline"))}).CachePipeline.initialize(${JSON.stringify(path.resolve(__dirname, ".."))});
      PM.loadFromDirectory(${JSON.stringify(path.resolve(__dirname, "../plugins"))});
      console.log("LIVE_RINGS=" + require(${JSON.stringify(path.resolve(__dirname, "../plugins/items/RingOfWealth.plugin"))}).valRingQuestLocksUnlocked());
      process.exit(0);
    })();
  `;
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", script], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_RINGS=true/, out.stdout + out.stderr);
});
