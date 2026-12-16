// Run after `yarn build`: node --test tests/loot-tracker-boss-coins.test.cjs
// Boss coin drops go to the loot tracker under the kill's own key (npc-drops:place `sameKill`), so a boss
// kill is one loot tracker kill with its coins, not two. BossCoinDrops loads before NpcDrops (plugin paths
// sort bosses/ before npcs/), so the coins are normally reported before the kill's loot.
const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { Location } = require("../dist/game/model/Location");
const { Player } = require("../dist/game/entity/impl/player/Player");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const BossCoins = require("../plugins/bosses/BossCoinDrops.plugin");
const LootTracker = require("../plugins/interface/LootTracker.plugin");

const ZULRAH = 2042;
const COINS = 995;
const listeners = new Map();
const hooks = { death: [], beforeDeath: [] };
let cycle = 100;
const emit = (name, payload) => { for (const fn of listeners.get(name) ?? []) fn(payload); };

before(async () => {
  await CachePipeline.initialize(require("node:path").resolve(__dirname, ".."));
  const noop = () => undefined;
  const api = new Proxy({
    core: { World: { getProcessCycle: () => cycle } },
    getItemOnGroundManager: () => ({ registerLocation() {} }),
    emitCustomEvent: emit,
    onCustomEvent: (name, handler) => listeners.set(name, [...(listeners.get(name) ?? []), handler]),
    onNpcDeath: (fn) => hooks.death.push(fn),
    onNpcBeforeDeath: (fn) => hooks.beforeDeath.push(fn),
  }, { get: (target, key) => (key in target ? target[key] : noop) });
  LootTracker.register(api);
  BossCoins.register(api); // load order as the server's: bosses/ before npcs/
  NpcDrops.register(api);
  NpcDrops.__internals.loadDrops();
});

function player() {
  const p = new Player(null);
  p.scripts = [];
  p.getPacketSender = () => ({ sendClientScript: (id, ...args) => p.scripts.push([id, ...args]) });
  return p;
}

function zulrah(entries) {
  const definition = { getName: () => "Zulrah", getHitpoints: () => 500 };
  return {
    getId: () => ZULRAH,
    getLocation: () => new Location(2268, 3070, 0),
    getDefinition: () => definition,
    getCurrentDefinition: () => definition,
    getMaxHitpoints: () => 500,
    getHitpoints: () => 0,
    getAttribute: () => undefined,
    setAttribute() {},
    getCombat: () => ({ getRecentDamagerEntries: () => entries }),
  };
}

function kill(npc, killer) {
  cycle++;
  for (const fn of hooks.beforeDeath) fn({ npc, preventDeath: false });
  for (const fn of hooks.death) fn({ killer, npc, npcId: ZULRAH, damagers: [] });
}

const keysOf = (p) => [...new Set(p.scripts.map((s) => s[2]))];

test("each Zulrah kill is one loot tracker kill, with its boss coins under the same key", () => {
  const p = player();
  kill(zulrah([{ player: p, damage: 500 }]), p);
  const first = keysOf(p);
  assert.equal(first.length, 1, `one key per kill, got ${JSON.stringify(p.scripts)}`);
  assert.ok(p.scripts.some((s) => s[3] === COINS && s[4] === 325000), "the boss coins are tracked");
  assert.ok(p.scripts.some((s) => s[3] !== COINS), "the normal loot is tracked");
  assert.ok(p.scripts.every((s) => s[0] === 7192 && s[1] === ZULRAH));

  p.scripts.length = 0;
  kill(zulrah([{ player: p, damage: 500 }]), p);
  const second = keysOf(p);
  assert.equal(second.length, 1, "the next kill is one kill too");
  assert.ok(second[0] > first[0], "and gets a new key");
});

test("a helper who only gets boss coins sees them as one entry of the boss", () => {
  const killer = player();
  const helper = player();
  kill(zulrah([{ player: killer, damage: 300 }, { player: helper, damage: 200 }]), killer);
  assert.deepEqual(helper.scripts.map((s) => [s[1], s[3], s[4]]), [[ZULRAH, COINS, 325000]]);
  assert.equal(keysOf(killer).length, 1);
});

test("npc-drops:place with sameKill joins the kill's entry when the loot is reported first", () => {
  const p = player();
  const place = listeners.get("npc-drops:place")[0];
  cycle++;
  emit("npc-drops:report", { player: p, npcId: ZULRAH, drops: [{ itemId: 12934, amount: 100 }] });
  place({ player: p, drops: [{ itemId: COINS, amount: 325000 }], location: new Location(2268, 3070, 0), npcId: ZULRAH, sameKill: true });
  assert.equal(keysOf(p).length, 1, JSON.stringify(p.scripts));
  // Without sameKill, loot placed for the NPC is its own kill, as before.
  const joined = p.scripts[0][2];
  p.scripts.length = 0;
  place({ player: p, drops: [{ itemId: 526, amount: 1 }], location: new Location(2268, 3070, 0), npcId: ZULRAH });
  assert.equal(p.scripts.length, 1);
  assert.ok(p.scripts[0][2] > joined, "a plain place is its own loot tracker entry");
});

test("MVP loot: the top damager's boss loot and boss coins share one loot tracker entry", () => {
  const alt = player();
  const main = player();
  kill(zulrah([{ player: main, damage: 450 }, { player: alt, damage: 50 }]), alt);
  assert.ok(main.scripts.some((s) => s[3] !== COINS), "MVP gets the loot");
  assert.ok(main.scripts.some((s) => s[3] === COINS && s[4] === 325000), "and the coins");
  assert.equal(keysOf(main).length, 1, "one key, got " + JSON.stringify(main.scripts));
  assert.equal(alt.scripts.some((s) => s[3] !== COINS), false, "last-hitter gets no loot");
});
