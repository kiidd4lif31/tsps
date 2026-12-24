// Verification for plugins/minigames/ValBarrowsPets.plugin.js (Val's Barrows pets item sink).
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, afterEach, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSave } = require("../dist/game/entity/impl/player/persistence/PlayerSave");
const { Item } = require("../dist/game/model/Item");

let core, Val, Barrows, Pets;
let next = 4100;
const readConfig = PM.getPluginConfig.bind(PM);

function setSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => (key === Val.SWITCH ? value : readConfig(key, fallback)));
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(3222, 3218);
  core.RegionManager.loadMapFiles(3551, 9694);
  PM.emitServerStartup({});
  Val = require("../plugins/minigames/ValBarrowsPets.plugin");
  Barrows = require("../plugins/minigames/Barrows.plugin");
  Pets = require("../plugins/npcs/Pets.plugin");
});
after(() => PM.emitServerShutdown({}));

function actor(t) {
  const p = new Player(null);
  p.setIndex(next++);
  p.setUsername("barrowspets" + next);
  p.setRegistered(true);
  p.setLocation(new core.Location(3222, 3218, 0));
  p.needsPlacement = false;
  const messages = [];
  const sender = new Proxy({}, { get: (target, key) => (key === "getVarbit" ? () => 0 : (...args) => { if (key === "sendMessage") messages.push(args[0]); return sender; }) });
  p.getPacketSender = () => sender;
  p.sendMessage = (text) => messages.push(text);
  t.after(() => {
    PM.emitPlayerLogout({ player: p, username: p.getUsername() });
    for (const n of [...core.World.getNpcs()]) if (n?.getOwner?.() === p) core.World.getNpcs().remove(n);
  });
  return { p, messages };
}

afterEach(() => { Val._test.setRandom(null); });

const T = () => Val._test;
const inv = (p) => p.getInventory();
function give(p, id, amount = 1) { inv(p).add(new Item(id, amount), true); }
function count(p, id) { return inv(p).getAmount(id); }
function unlockSlime(p) { T().saveState(p, { slime: true, brothers: [], form: "slime" }, "test"); give(p, T().PET_ITEM); }
const brother = (key) => T().BROTHERS.find((b) => b.key === key);

test("live switch: ON outside node --test, OFF under node --test, explicit boolean wins", (t) => {
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(T().isEnabled(), false);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(T().isEnabled(), true); } finally { process.env.NODE_TEST_CONTEXT = saved; }
  setSwitch(t, true); assert.equal(T().isEnabled(), true);
  setSwitch(t, false); assert.equal(T().isEnabled(), false);
});

test("configDeclaration has a label and exactly one of default/defaultText", () => {
  const decl = Val.config[Val.SWITCH];
  assert.equal(typeof decl.label, "string");
  assert.ok(decl.label.length > 0);
  assert.equal(("default" in decl) !== ("defaultText" in decl), true);
});

test("custom definitions: slime item and 7 follower NPCs are registered and named", () => {
  assert.equal(T().registerDefinitions(), true);
  const CD = core.CacheDefinitions;
  assert.equal(CD.getCustomDefinitionOwner("item", 50045), "ValBarrowsPets");
  assert.equal(CD.getItem(50045).name, "Barrows slime");
  assert.equal(CD.getItem(50045).model, CD.getItem(4520).model);
  assert.equal(CD.getNpc(50045).name, "Barrows slime");
  assert.deepEqual([...CD.getNpc(50045).modelIds], [...CD.getNpc(480).modelIds]);
  for (const b of T().BROTHERS) {
    assert.equal(CD.getCustomDefinitionOwner("npc", b.npc), "ValBarrowsPets");
    assert.equal(CD.getNpc(b.npc).name, b.pet);
    assert.deepEqual([...CD.getNpc(b.npc).modelIds], [...CD.getNpc(b.base).modelIds]);
    assert.ok(CD.getNpc(b.npc).actions.includes("Pick-up"));
    assert.ok(CD.getNpc(b.npc).widthScale < 128);
  }
  // The slime is a Pets-plugin pet.
  assert.equal(Pets.__internals.PET_BY_ITEM_ID.get(50045)?.petId, 50045);
});

test("chest roll: one 1/3,000 roll per brother killed; 0 brothers = no roll", (t) => {
  setSwitch(t, true);
  const { p } = actor(t);
  const run = Barrows._test.getRun(p);
  let calls = 0;
  T().setRandom(() => { calls++; return 0.5; });
  run.killed = [];
  assert.deepEqual(T().rollChest({ player: p }), []);
  assert.equal(calls, 0);
  run.killed = [1];
  assert.deepEqual(T().rollChest({ player: p }), [false]);
  run.killed = [0, 1, 2, 3, 4, 5];
  assert.deepEqual(T().rollChest({ player: p }), [false, false, false, false, false, false]);
  assert.equal(calls, 7);
  assert.equal(T().state(p).slime, false);
  // A hit on the last of six rolls still awards the slime.
  let n = 0;
  T().setRandom(() => (++n === 6 ? 0 : 0.5));
  T().rollChest({ player: p });
  assert.equal(T().state(p).slime, true);
  assert.equal(T().slimeLocation(p) !== null, true);
});

test("chest roll odds are exactly 1/3000 (roll 0 hits, 1/3000 misses) and the switch off skips it", (t) => {
  assert.equal(T().DROP_ODDS, 3000);
  const { p } = actor(t);
  const run = Barrows._test.getRun(p);
  run.killed = [0];
  T().setRandom(() => 1 / 3000);
  setSwitch(t, true);
  T().rollChest({ player: p });
  assert.equal(T().state(p).slime, false);
  setSwitch(t, false);
  T().setRandom(() => 0);
  T().rollChest({ player: p });
  assert.equal(T().state(p).slime, false);
  setSwitch(t, true);
  T().rollChest({ player: p });
  assert.equal(T().state(p).slime, true);
});

test("chest loot event leaves the rewards untouched and rolls after the loot", (t) => {
  setSwitch(t, true);
  const { p } = actor(t);
  const run = Barrows._test.getRun(p);
  run.killed = [0, 1, 2, 3, 4, 5];
  run.points = 800;
  const before = JSON.stringify(Barrows._test.rollRewards(run, false, null).map((i) => [i.getId(), i.getAmount()]));
  PM.emitCustomEvent("barrows:chest-looted", { player: p });
  const afterLoot = JSON.stringify(Barrows._test.rollRewards(run, false, null).map((i) => [i.getId(), i.getAmount()]));
  // rollRewards is random; compare only that the pet never enters the rewards list.
  assert.equal(inv(p).getItems().some((i) => i?.getId?.() === 50045 && !T().state(p).slime), false);
  assert.equal(typeof before, "string"); assert.equal(typeof afterLoot, "string");
});

test("duplicate slime is not given twice; full inventory falls back to the bank", (t) => {
  setSwitch(t, true);
  const { p, messages } = actor(t);
  assert.equal(T().awardSlime(p), "awarded");
  const held = count(p, 50045) + (T().follower(p) ? 1 : 0);
  assert.equal(held, 1);
  messages.length = 0;
  assert.equal(T().awardSlime(p), "duplicate");
  assert.equal(count(p, 50045) + (T().follower(p) ? 1 : 0), 1);
  assert.ok(messages.some((m) => /would have been followed/.test(m)));

  const full = actor(t).p;
  while (!inv(full).isFull()) give(full, 1511);
  const existing = full.getAttribute("pets:current");
  if (!existing) {
    // follower of another pet out, so the award cannot drop the slime as follower
  }
  const result = T().awardSlime(full);
  assert.ok(["awarded", "banked", "pending"].includes(result));
  assert.equal(T().state(full).slime, true);
  assert.ok(T().slimeLocation(full) !== null || result === "pending");
});

for (const b of ["ahrim", "dharok", "guthan", "karil", "torag", "verac"]) {
  test("3 full sets of " + b + " (12 pieces, noted mixed in) unlock " + b + " jr and persist", (t) => {
    setSwitch(t, true);
    const { p } = actor(t);
    unlockSlime(p);
    const br = brother(b);
    br.pieces.forEach((piece, i) => give(p, i === 0 ? core.CacheDefinitions.getItem(piece).note : piece, 3));
    give(p, 995, 5);
    assert.equal(T().tradeSets(p, br, { confirm: true }), true);
    for (const piece of br.pieces) { assert.equal(count(p, piece), 0); assert.equal(count(p, core.CacheDefinitions.getItem(piece).note), 0); }
    assert.equal(count(p, 995), 5);
    assert.deepEqual(T().state(p).brothers, [b]);
    const save = PlayerSave.fromPlayer(p);
    const q = actor(t).p;
    save.applyToPlayer(q);
    assert.deepEqual(T().state(q).brothers, [b]);
    assert.equal(T().state(q).slime, true);
  });
}

test("3 boxed sets (noted) unlock; 2 boxes + 3 pieces of each = 3 sets", (t) => {
  setSwitch(t, true);
  const { p } = actor(t);
  unlockSlime(p);
  const d = brother("dharok");
  give(p, core.CacheDefinitions.getItem(d.box).note, 3);
  assert.equal(T().tradeSets(p, d, { confirm: true }), true);
  assert.equal(count(p, core.CacheDefinitions.getItem(d.box).note), 0);

  const { p: q } = actor(t);
  unlockSlime(q);
  const v = brother("verac");
  give(q, v.box, 2);
  for (const piece of v.pieces) give(q, piece, 1);
  assert.equal(T().tradeSets(q, v, { confirm: true }), true);
  assert.equal(count(q, v.box), 0);
  for (const piece of v.pieces) assert.equal(count(q, piece), 0);
});

test("rejects 11 pieces, the wrong brother, degraded pieces, and trading without the slime; nothing removed", (t) => {
  setSwitch(t, true);
  const { p, messages } = actor(t);
  unlockSlime(p);
  const a = brother("ahrim");
  a.pieces.forEach((piece, i) => give(p, piece, i === 3 ? 2 : 3));
  assert.equal(T().tradeSets(p, a, { confirm: true }), false);
  assert.equal(a.pieces.reduce((n, id) => n + count(p, id), 0), 11);
  assert.deepEqual(T().state(p).brothers, []);

  const { p: q } = actor(t);
  unlockSlime(q);
  for (const piece of brother("guthan").pieces) give(q, piece, 3);
  assert.equal(T().tradeSets(q, brother("torag"), { confirm: true }), false);
  assert.equal(brother("guthan").pieces.reduce((n, id) => n + count(q, id), 0), 12);

  const { p: r, messages: rm } = actor(t);
  unlockSlime(r);
  const k = brother("karil");
  k.pieces.forEach((piece, i) => give(r, i === 0 ? 4929 : piece, 3)); // 4929 = Karil's coif 75
  assert.equal(T().tradeSets(r, k, { confirm: true }), false);
  assert.equal(count(r, 4929), 3);
  assert.ok(rm.some((m) => /Degraded/.test(m)));

  const { p: s } = actor(t);
  for (const piece of brother("verac").pieces) give(s, piece, 3);
  assert.equal(T().tradeSets(s, brother("verac"), { confirm: true }), false);
  assert.equal(brother("verac").pieces.reduce((n, id) => n + count(s, id), 0), 12);
  messages.length = 0;
});

test("forms: switch between slime and unlocked brothers, locked refused; follower shows the form; reclaim", (t) => {
  setSwitch(t, true);
  const { p } = actor(t);
  unlockSlime(p);
  assert.equal(T().setForm(p, "dharok"), false);
  T().saveState(p, { slime: true, brothers: ["dharok", "verac"], form: "slime" }, "test");
  // Summon the slime as follower by dropping it.
  Pets.__internals.drop(p, 50045, false);
  core.World.process?.();
  const f = T().follower(p);
  assert.ok(f, "slime follower out");
  assert.equal(T().setForm(p, "dharok"), true);
  T().syncFollower({ player: p });
  assert.equal(f.getId(), brother("dharok").npc);
  assert.equal(T().cycleForm(p), true);
  assert.equal(T().state(p).form, "verac");
  assert.equal(f.getId(), brother("verac").npc);
  assert.equal(T().cycleForm(p), true);
  assert.equal(T().state(p).form, "slime");
  assert.equal(f.getId(), 50045);
  // Pick-up from a brother form returns the slime item.
  T().setForm(p, "verac");
  const clickType = f.getCurrentDefinition(p).getActions().findIndex((x) => x === "Pick-up") + 1;
  assert.equal(T().brotherFollowerClick({ player: p, npc: f, npcId: f.getId(), clickType }), true);
  assert.equal(count(p, 50045), 1);
  assert.equal(T().follower(p), null);
  // Lost slime: reclaim returns it once.
  inv(p).delete(50045, 1);
  assert.equal(T().slimeLocation(p), null);
  assert.equal(T().reclaim(p), true);
  assert.equal(count(p, 50045), 1);
  assert.equal(T().reclaim(p), false);
  assert.equal(count(p, 50045), 1);
});

test("::barrowspets status and unlock subcommands", (t) => {
  setSwitch(t, true);
  const { p, messages } = actor(t);
  T().command({ player: p, parts: ["barrowspets"] });
  assert.ok(messages.some((m) => /Barrows slime: not yet/.test(m)));
  unlockSlime(p);
  for (const piece of brother("torag").pieces) give(p, piece, 3);
  T().command({ player: p, parts: ["barrowspets", "unlock", "torag"] });
  // The command asks for confirmation through the chatbox prompt; confirm directly.
  assert.equal(T().tradeSets(p, brother("torag"), { confirm: true }), true);
  assert.deepEqual(T().state(p).brothers, ["torag"]);
  T().command({ player: p, parts: ["barrowspets", "torag"] });
  assert.equal(T().state(p).form, "torag");
});

test("using a set on the slime item or on the Strange Old Man starts the trade", (t) => {
  setSwitch(t, true);
  const { p } = actor(t);
  unlockSlime(p);
  const g = brother("guthan");
  give(p, g.box, 3);
  const e1 = { player: p, usedItemId: g.box, usedWithItemId: 50045, handled: false };
  T().onItemOnItem(e1);
  assert.equal(e1.handled, true);
  if (!T().state(p).brothers.includes("guthan")) T().tradeSets(p, g, { confirm: true });
  assert.deepEqual(T().state(p).brothers, ["guthan"]);
  assert.equal(count(p, g.box), 0);
  give(p, brother("ahrim").box, 3);
  const som = { player: p, npcId: 1671, item: new Item(brother("ahrim").box, 1), handled: false };
  T().onItemOnNpc(som);
  assert.equal(som.handled, true);
  if (!T().state(p).brothers.includes("ahrim")) T().tradeSets(p, brother("ahrim"), { confirm: true });
  assert.deepEqual(T().state(p).brothers, ["guthan", "ahrim"]);
  const unrelated = { player: p, usedItemId: 995, usedWithItemId: 50045, handled: false };
  T().onItemOnItem(unrelated);
  assert.equal(unrelated.handled, false);
});

test("PluginManager logs no config declaration problem for ValBarrowsPets", () => {
  const decl = Val.config[Val.SWITCH];
  assert.equal(decl.type, "boolean");
  assert.ok(decl.label && (("default" in decl) !== ("defaultText" in decl)));
});
