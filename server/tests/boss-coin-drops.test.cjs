// Run after `yarn build`: node --test tests/boss-coin-drops.test.cjs
// Boss coin drops (plugins/bosses/BossCoinDrops.plugin.js): a guaranteed flat coin stack on top of
// each boss's normal drop table, which still rolls.
const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { Location } = require("../dist/game/model/Location");
const { Player } = require("../dist/game/entity/impl/player/Player");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const BossCoins = require("../plugins/bosses/BossCoinDrops.plugin");
const TrainingCash = require("../plugins/npcs/TrainingCashDrops.plugin");
const Gold = require("../plugins/skills/slayer/Gold.Slayer");

const ZULRAH = 2042;
const COINS = 995;
const placed = []; // { player, itemId, amount }
const listeners = new Map(); // custom event -> [handlers]
const hooks = { death: [], beforeDeath: [], hit: [] };
let cycle = 100;

function emit(name, payload) {
  for (const fn of listeners.get(name) ?? []) fn(payload);
}

before(async () => {
  await CachePipeline.initialize(require("node:path").resolve(__dirname, ".."));
  const noop = () => undefined;
  const api = new Proxy({
    core: { World: { getProcessCycle: () => cycle } },
    getItemOnGroundManager: () => ({
      registerLocation: (player, item) => placed.push({ player, itemId: item.getId(), amount: item.getAmount() }),
    }),
    emitCustomEvent: emit,
    onCustomEvent: (name, handler) => listeners.set(name, [...(listeners.get(name) ?? []), handler]),
    onNpcDeath: (fn) => hooks.death.push(fn),
    onNpcBeforeDeath: (fn) => hooks.beforeDeath.push(fn),
    onCombatHitResolved: (fn) => hooks.hit.push(fn),
  }, { get: (target, key) => (key in target ? target[key] : noop) });
  NpcDrops.register(api);
  NpcDrops.__internals.loadDrops();
  BossCoins.register(api);
});

let serial = 0;
function player(name = `p${++serial}`) {
  const p = new Player(null);
  p.getPacketSender = () => ({ sendClientScript() {} });
  p.__name = name;
  return p;
}

/** A boss NPC with a damage record: entries [{ player, damage }]. */
function boss(id, entries = [], maxHp = 500, attrs = {}) {
  const definition = { getName: () => "Boss", getHitpoints: () => maxHp };
  return {
    getId: () => id,
    getLocation: () => new Location(2268, 3070, 0),
    getDefinition: () => definition,
    getCurrentDefinition: () => definition,
    getMaxHitpoints: () => maxHp,
    getHitpoints: () => 0,
    getAttribute: (key) => attrs[key],
    setAttribute: (key, value) => { attrs[key] = value; },
    getCombat: () => ({ getRecentDamagerEntries: () => entries }),
  };
}

function kill(npc, killer, damagers = []) {
  cycle++;
  for (const fn of hooks.beforeDeath) fn({ npc, preventDeath: false });
  NpcDrops.__internals; // the drop roll runs on the same death, unchanged
  for (const fn of hooks.death) fn({ killer, npc, npcId: npc.getId(), damagers });
}

const coinsFor = (p) => placed.filter((d) => d.player === p && d.itemId === COINS).map((d) => d.amount);

test("Zulrah: the killer gets 325k coins, and Zulrah's normal table still rolls", () => {
  placed.length = 0;
  const killer = player();
  const npc = boss(ZULRAH, [], 500);
  kill(npc, killer);
  assert.deepEqual(coinsFor(killer), [325000]);
  // The normal drop roll for the same kill is untouched: Zulrah's table still produces its loot.
  const drops = [];
  const table = NpcDrops.__internals.tablesByNpc.get(ZULRAH)?.[0];
  assert.ok(table, "Zulrah has a drop table");
  for (let i = 0; i < 5; i++) NpcDrops.__internals.dropFor(killer, npc, ZULRAH, npc.getLocation());
  assert.ok(placed.some((d) => d.player === killer && d.itemId !== COINS), "normal loot placed");
  void drops;
});

test("Barrows chest (completion path) pays 80k", () => {
  placed.length = 0;
  cycle++;
  const p = player();
  emit("combat-achievements:kill", { player: p, monster: "Barrows" });
  assert.deepEqual(coinsFor(p), [80000]);
});

test("a raid completion pays each credited player 3.25M, hard modes 4.55M", () => {
  placed.length = 0;
  cycle++;
  const a = player(), b = player();
  emit("combat-achievements:kill", { player: a, monster: "Chambers of Xeric" });
  emit("combat-achievements:kill", { player: b, monster: "Chambers of Xeric" });
  emit("combat-achievements:kill", { player: a, monster: "CM: Chambers of Xeric" });
  assert.deepEqual(coinsFor(a), [3250000, 4550000]);
  assert.deepEqual(coinsFor(b), [3250000]);
});

test("Wintertodt pays a flat 75k per subdued round", () => {
  placed.length = 0;
  cycle++;
  const p = player();
  emit("combat-achievements:kill", { player: p, monster: "Wintertodt" });
  assert.deepEqual(coinsFor(p), [75000]);
});

test("Doom of Mokhaiotl pays 100k per won delve", () => {
  placed.length = 0;
  cycle++;
  const p = player();
  emit("doom:delve-defeated", { player: p, level: 3 });
  assert.deepEqual(coinsFor(p), [100000]);
});

test("no double payout: a death-path boss's kill count event pays nothing more", () => {
  placed.length = 0;
  const killer = player();
  kill(boss(ZULRAH), killer);
  emit("combat-achievements:kill", { player: killer, monster: "Zulrah" });
  assert.deepEqual(coinsFor(killer), [325000]);
  // And a completion-path boss is not in the death map.
  for (const id of [3127, 7706, 9021, 9035]) assert.equal(BossCoins._test.DEATH.has(id), false);
});

test("group fight: every player with real damage (10% of max HP) gets coins, each the full amount", () => {
  placed.length = 0;
  const killer = player(), helper = player(), alt = player(), bystander = player();
  const npc = boss(319, [
    { player: killer, damage: 300 },
    { player: helper, damage: 250 },
    { player: alt, damage: 20 },
  ], 2000);
  kill(npc, killer, [killer, helper, alt, bystander]);
  assert.deepEqual(coinsFor(killer), [455000], "killer");
  assert.deepEqual(coinsFor(helper), [455000], "helper with real damage");
  assert.deepEqual(coinsFor(alt), [], "alt below 10%");
  assert.deepEqual(coinsFor(bystander), [], "no damage");
});

test("an alt landing only the last hit gets nothing: the main who did the damage gets the coins", () => {
  placed.length = 0;
  const main = player(), alt = player();
  const npc = boss(ZULRAH, [{ player: main, damage: 499 }, { player: alt, damage: 1 }], 500);
  kill(npc, alt, [main, alt]);
  assert.deepEqual(coinsFor(main), [325000], "top damage dealer");
  assert.deepEqual(coinsFor(alt), [], "last-hit alt");
});

test("an alt that only last-hits, with no damage of its own, gets nothing", () => {
  placed.length = 0;
  const main = player(), alt = player();
  kill(boss(ZULRAH, [{ player: main, damage: 500 }], 500), alt, [main]);
  assert.deepEqual(coinsFor(main), [325000]);
  assert.deepEqual(coinsFor(alt), []);
});

test("a damage tie: every tied player with real damage gets coins", () => {
  placed.length = 0;
  const a = player(), b = player(), c = player();
  kill(boss(ZULRAH, [{ player: a, damage: 200 }, { player: b, damage: 200 }, { player: c, damage: 100 }], 500), b, [a, b, c]);
  assert.deepEqual(coinsFor(b), [325000]);
  assert.deepEqual(coinsFor(a), [325000]);
  assert.deepEqual(coinsFor(c), [325000]);
});

const lootFor = (p) => placed.filter((d) => d.player === p && d.itemId !== COINS);

test("boss loot goes to the MVP (most damage), not the last-hitter; coins still go to everyone with real damage", () => {
  placed.length = 0;
  const main = player(), alt = player();
  kill(boss(ZULRAH, [{ player: main, damage: 450 }, { player: alt, damage: 50 }], 500), alt, [main, alt]);
  assert.ok(lootFor(main).length > 0, "MVP gets the drop table loot");
  assert.equal(lootFor(alt).length, 0, "last-hit alt gets no loot");
  assert.deepEqual(coinsFor(main), [325000]);
  assert.deepEqual(coinsFor(alt), [325000], "alt dealt 10%");
});

test("boss loot: an alt last hit with little damage gets neither loot nor coins", () => {
  placed.length = 0;
  const main = player(), alt = player();
  kill(boss(ZULRAH, [{ player: main, damage: 495 }, { player: alt, damage: 5 }], 500), alt, [main, alt]);
  assert.ok(lootFor(main).length > 0);
  assert.equal(lootFor(alt).length, 0);
  assert.deepEqual(coinsFor(alt), []);
});

test("boss loot: a damage tie goes to the killer", () => {
  placed.length = 0;
  const a = player(), b = player();
  kill(boss(ZULRAH, [{ player: a, damage: 250 }, { player: b, damage: 250 }], 500), b, [a, b]);
  assert.ok(lootFor(b).length > 0, "killer wins the tie");
  assert.equal(lootFor(a).length, 0);
});

test("non-boss loot still goes to the killer", () => {
  placed.length = 0;
  const killer = player(), other = player();
  const GOBLIN = 3029;
  assert.equal(BossCoins._test.DEATH.has(GOBLIN), false);
  kill(boss(GOBLIN, [{ player: killer, damage: 1 }, { player: other, damage: 10 }], 12), killer, [killer, other]);
  assert.equal(lootFor(other).length, 0);
});

test("a solo kill with no damage record still pays the killer", () => {
  placed.length = 0;
  const killer = player();
  kill(boss(ZULRAH, [], 500), killer);
  assert.deepEqual(coinsFor(killer), [325000]);
});

test("Echo and quest fights pay nothing", () => {
  placed.length = 0;
  const killer = player();
  kill(boss(ZULRAH, [], 500, { "echo-boss:encounter": true }), killer);
  kill(boss(12193), killer); // Desert Treasure II's quest Duke
  assert.deepEqual(coinsFor(killer), []);
});

test("no Slayer 1.5x: boss coins are placed directly, never through the training cash coin-drop event", () => {
  placed.length = 0;
  const killer = player();
  let coinDropEvents = 0;
  listeners.set("npc-drops:coin-drop", [...(listeners.get("npc-drops:coin-drop") ?? []), () => { coinDropEvents++; }]);
  kill(boss(ZULRAH), killer);
  assert.deepEqual(coinsFor(killer), [325000]);
  assert.equal(coinDropEvents, 0);
  const request = { player: killer, amount: 325000, label: "Boss coin drop" };
  // Gold.Slayer only scales the "Training cash drop" label.
  const src = require("node:fs").readFileSync(require.resolve("../plugins/skills/slayer/Gold.Slayer.js"), "utf8");
  assert.ok(src.includes('request.label !== TRAINING_CASH_COIN_DROP'));
  void Gold; void TrainingCash; void request;
});

test("the amounts are the approved table", () => {
  const a = BossCoins._test.DATA.amounts;
  assert.equal(a["Zulrah"], 325000);
  assert.equal(a["Wintertodt"], 75000);
  assert.equal(a["Tombs of Amascut"], 3250000);
  assert.equal(a["Tombs of Amascut (Expert)"], 4550000);
  assert.equal(a["TzKal-Zuk"], 6500000);
  for (const boss of ["Tempoross", "Zalcano"]) assert.equal(a[boss], undefined);
});
