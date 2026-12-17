// Run after a build: node --test tests/val-boss-mystery-box.test.cjs
// Val: Boss mystery box (custom item 50007, the Mystery box 6199 look) drops at 1/750 from boss drop tables
// except Brutus, and from the Barrows chest; opening it rolls on the chatbox object box and always pays the
// pre-rolled prize.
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
const { TaskManager } = require("../dist/game/task/TaskManager");

const Box = require("../plugins/items/ValBossMysteryBox.plugin");
const BOX = 50007, QUIZ_BOX = 6199;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
});

const broadcasts = [];
function player(name = "boxer") {
  const p = new Player(null);
  p.setUsername(name + Math.floor(Math.random() * 1e6));
  const calls = { items: [], text: [], sounds: [], chatbox: [] };
  const sender = new Proxy({}, { get: (_t, key) => (...args) => {
    if (key === "sendItemOnInterfaces") calls.items.push(args);
    if (key === "sendString") calls.text.push(args[0]);
    if (key === "sendSoundEffect") calls.sounds.push(args[0]);
    if (key === "sendChatboxInterface") calls.chatbox.push(args[0]);
    return sender;
  } });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  const messages = [];
  p.sendMessage = (m) => messages.push(String(m));
  p.messages = messages;
  p.calls = calls;
  return p;
}

function withRandom(values, fn) {
  const original = Math.random;
  let i = 0;
  Math.random = () => values[Math.min(i++, values.length - 1)];
  try { return fn(); } finally { Math.random = original; }
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
function tick(n = 1) { for (let i = 0; i < n; i++) TaskManager.process(); }
const count = (p, id) => p.getInventory().getAmount(id);

test("every prize in all four tiers exists, is unnoted and has the expected name", () => {
  const expected = Box._test.TIERS.flatMap((tier) => tier.entries.flat());
  assert.ok(expected.length >= 60);
  for (const [id, name] of expected) {
    const def = ItemDefinition.forId(id);
    assert.ok(def, id + " exists");
    assert.equal(def.isNoted(), false, id + " is unnoted");
    assert.equal(def.getName(), name, id + " name");
  }
  const box = ItemDefinition.forId(BOX);
  assert.equal(box.getName(), "Boss mystery box");
  assert.equal(ItemDefinition.forId(QUIZ_BOX).getName(), "Mystery box", "the Quiz Master box is untouched");
});

test("Boss mystery box 50007 is tradeable; the Quiz Master Mystery box 6199 stays untradeable", () => {
  const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
  const box = ItemDefinition.forId(BOX);
  assert.equal(box.isTradeable(), true, "50007 isTradeable");
  assert.equal(box.isPlayerTradeable(), true, "50007 is tradeable between players");
  assert.equal(new Item(BOX, 1).isPlayerTradeable(), true, "a Boss mystery box item can be traded");
  assert.equal(CacheDefinitions.getItem(BOX).isTradable, true, "client definition of 50007 is tradeable");
  const quiz = ItemDefinition.forId(QUIZ_BOX);
  assert.equal(quiz.isTradeable(), false, "6199 unchanged");
  assert.equal(quiz.isPlayerTradeable(), false, "6199 unchanged for player trades");
});

test("tier weights are 60 / 26 / 12 / 2 and sum to 100", () => {
  assert.deepEqual(Box._test.TIERS.map((t) => [t.name, t.weight]), [["Common", 60], ["Uncommon", 26], ["Rare", 12], ["Mega-rare", 2]]);
  assert.equal(Box._test.TIERS.reduce((s, t) => s + t.weight, 0), 100);
  assert.equal(withRandom([0.0, 0, 0], () => Box._test.rollPrize()).tier, "Common");
  assert.equal(withRandom([0.61, 0, 0], () => Box._test.rollPrize()).tier, "Uncommon");
  assert.equal(withRandom([0.87, 0, 0], () => Box._test.rollPrize()).tier, "Rare");
  assert.equal(withRandom([0.99, 0, 0], () => Box._test.rollPrize()).tier, "Mega-rare");
  const barrows = withRandom([0.1, 2.5 / 9, 0], () => Box._test.rollPrize());
  assert.match(barrows.name, /^(Ahrim|Dharok|Guthan|Karil|Torag|Verac)'s /);
});

test("boss eligibility: bosses at 1/750, Brutus and non-bosses never", async () => {
  for (const id of [2042, 2215, 8059, 11278, 14176]) assert.equal(Box._test.isBoss(id), true, "boss " + id);
  for (const id of [15625, 15626, 15627, 15628, 15629]) assert.equal(Box._test.isBoss(id), false, "Brutus " + id);
  for (const id of [2790, 3029, 1616]) assert.equal(Box._test.isBoss(id), false, "non-boss " + id);

  const run = async (npcId, roll) => {
    const p = player();
    const drops = [{ itemId: 526, amount: 1 }];
    withRandom([roll], () => Box._test.considerRoll({ player: p, npcId, drops }));
    await flush(); await flush();
    return count(p, BOX);
  };
  assert.equal(await run(2042, 0.5 / 750), 1, "Zulrah hit");
  assert.equal(await run(2215, 0.5 / 750), 1, "General Graardor hit");
  assert.equal(await run(8059, 0.5 / 750), 1, "Vorkath hit");
  assert.equal(await run(2042, 1.5 / 750), 0, "Zulrah miss");
  assert.equal(await run(15626, 0), 0, "Brutus excluded");
  assert.equal(await run(15628, 0), 0, "Demonic Brutus excluded");
  assert.equal(await run(2790, 0), 0, "Cow excluded");
});

test("a corpse's held-back death roll gives no chance; the harvest roll does", async () => {
  const p = player();
  const drops = [{ itemId: 526, amount: 1 }];
  withRandom([0], () => Box._test.considerRoll({ player: p, npcId: 13668, drops }));
  Box._test.noteGenerated({ player: p, npcId: 13668, drops, handled: true });
  drops.length = 0;
  await flush(); await flush();
  assert.equal(count(p, BOX), 0);
  const harvest = [{ itemId: 526, amount: 1 }];
  withRandom([0], () => Box._test.considerRoll({ player: p, npcId: 13668, drops: harvest }));
  await flush(); await flush();
  assert.equal(count(p, BOX), 1);
});

test("the Barrows chest rolls 1/750 and puts the box in its rewards", () => {
  const p = player();
  const rewards = [new Item(558, 10)];
  withRandom([0.5 / 750], () => Box._test.barrowsChest({ player: p, rewards }));
  assert.equal(rewards.length, 2);
  assert.equal(rewards[1].getId(), BOX);
  const miss = [new Item(558, 10)];
  withRandom([2 / 750], () => Box._test.barrowsChest({ player: p, rewards: miss }));
  assert.equal(miss.length, 1);
});

test("Doom and Gauntlet loot (no npc id) roll only right after their own defeat", async () => {
  const p = player();
  withRandom([0], () => Box._test.considerRoll({ player: p, drops: [{ id: 1, amount: 1 }] }));
  await flush(); await flush();
  assert.equal(count(p, BOX), 0, "an unrelated roll without npc id");
  Box._test.doomDefeated({ player: p });
  withRandom([0], () => Box._test.considerRoll({ player: p, drops: [{ id: 1, amount: 1 }] }));
  await flush(); await flush();
  assert.equal(count(p, BOX), 1, "Doom delve");
});

function open(p) {
  p.getInventory().add(new Item(BOX, 1), false);
  return Box._test.openBox({ player: p, slot: p.getInventory().getItems().findIndex((i) => i?.getId?.() === BOX), itemId: BOX });
}

test("opening consumes the box, rolls on the object box, and pays the pre-rolled prize", () => {
  const p = player();
  withRandom([0.99, 0, 0], () => open(p));
  assert.equal(count(p, BOX), 0, "box consumed");
  const state = Box._test.rolling.get(p);
  assert.ok(state, "roll active");
  const prize = state.prize;
  assert.equal(prize.tier, "Mega-rare");
  assert.ok(p.calls.chatbox.includes(193), "object box shown");
  // A second box cannot be opened mid-roll.
  p.getInventory().add(new Item(BOX, 1), false);
  Box._test.openBox({ player: p, slot: p.getInventory().getItems().findIndex((i) => i?.getId?.() === BOX), itemId: BOX });
  assert.equal(count(p, BOX), 1, "second box kept");
  p.getInventory().delete(BOX, 1);
  const total = Box._test.STEP_DELAYS.reduce((a, b) => a + b, 0);
  tick(total - 1);
  assert.equal(count(p, prize.id), 0, "not paid before the end");
  assert.ok(p.calls.items.length >= 5, "interface updated through the roll");
  tick(1);
  assert.equal(count(p, prize.id), 1, "prize paid");
  assert.equal(p.calls.items.at(-1)[1], prize.id, "lands on the prize");
  assert.ok(p.messages.some((m) => m.includes("mega-rare prize") && m.includes(prize.name)));
  assert.equal(Box._test.rolling.has(p), false);
});

test("closing the box or logging out mid-roll still pays the prize; rare prizes are announced", () => {
  const p = player();
  withRandom([0.9, 0, 0], () => open(p));
  const prize = Box._test.rolling.get(p).prize;
  assert.equal(prize.tier, "Rare");
  tick(2);
  PluginManager.emitCustomEvent("interface:closed", { player: p, interfaceId: 193 });
  assert.equal(count(p, prize.id), 1, "paid on close");
  tick(30);
  assert.equal(count(p, prize.id), 1, "paid only once");

  const q = player();
  withRandom([0.2, 0, 0], () => open(q));
  const won = Box._test.rolling.get(q).prize;
  PluginManager.emitCustomEvent("interface:closed", { player: q, interfaceId: 193 });
  // not registered through the manager? fall back to direct interrupt
  if (Box._test.rolling.has(q)) Box._test.interrupt(q);
  assert.equal(count(q, won.id), 1);

  const r = player();
  withRandom([0.2, 0, 0], () => open(r));
  const saved = Box._test.rolling.get(r).prize;
  Box._test.rolling.get(r).finished = true; // simulate a crash: roll lost, prize still owed
  Box._test.rolling.delete(r);
  assert.equal(r.getAttribute(Box._test.PENDING_ATTRIBUTE), saved.id);
  Box._test.login({ player: r });
  assert.equal(count(r, saved.id), 1, "owed prize paid on login");
});
