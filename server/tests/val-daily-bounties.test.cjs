// Run: node --test tests/val-daily-bounties.test.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");

const Bounties = require("../plugins/achievements/ValDailyBounties.plugin");

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === Bounties.SWITCH ? value : readConfig(key, fallback)));
}

function makeMockPlayer() {
  const attrs = new Map();
  const messages = [];
  const items = new Array(28).fill(null);
  const bankItems = [];
  const inventory = {
    getItems: () => items,
    getFreeSlots: () => items.filter((x) => !x).length,
    containsNumber: (id) => items.some((x) => x?.getId() === id),
    addItem(item) {
      if (item.getId() === 995) {
        const existing = items.findIndex((x) => x?.getId() === 995);
        if (existing >= 0) {
          const prev = items[existing].getAmount();
          items[existing] = { getId: () => 995, getAmount: () => prev + item.getAmount() };
          return true;
        }
      }
      const slot = items.findIndex((x) => !x);
      if (slot < 0) return false;
      items[slot] = item;
      return true;
    },
    refreshItems() {},
    forceAdd(_p, item) { bankItems.push(item); },
  };
  return {
    attrs,
    messages,
    items,
    bankItems,
    getUsername: () => "Val",
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => messages.push(m),
    getInventory: () => inventory,
    getBank: () => ({ add: (item) => bankItems.push(item) }),
  };
}

function registerPlugin(broadcasts = []) {
  const events = new Map();
  const commands = new Map();
  const persisted = [];
  let deathHandler = null;
  Bounties.register({
    core: {
      Item: class { constructor(id, amount) { this._id = id; this._amount = amount; } getId() { return this._id; } getAmount() { return this._amount; } },
      World: { getPlayers: () => [{ sendMessage: (m) => broadcasts.push(m) }] },
    },
    persistAttribute: (k, d) => persisted.push([k, d]),
    onNpcDeath: (fn) => { deathHandler = fn; },
    onCustomEvent: (name, fn) => events.set(name, fn),
    onPlayerLogin: (fn) => events.set("login", fn),
    registerCommand: (name, fn) => commands.set(name, fn),
    emitCustomEvent() {},
  });
  return { events, commands, persisted, deathHandler };
}

test("switch defaults OFF under node --test and ON when explicitly enabled", (t) => {
  mockSwitch(t, undefined);
  assert.equal(Bounties.isEnabled(), false);
  mockSwitch(t, true);
  assert.equal(Bounties.isEnabled(), true);
});

test("completing all 3 daily bounties pays coins + Boss mystery box once, and resets at 00:00 next server day", (t) => {
  mockSwitch(t, true);
  const broadcasts = [];
  const { events, commands, persisted, deathHandler } = registerPlugin(broadcasts);
  assert.ok(persisted.some(([k]) => k === Bounties.STATE_ATTRIBUTE));

  // Day 1: 2026-12-17 23:55 local time
  let fakeNow = new Date(2026, 11, 17, 23, 55, 0).getTime();
  Bounties.setNowProvider(() => fakeNow);
  t.after(() => Bounties.setNowProvider(null));

  const player = makeMockPlayer();
  const day1Key = Bounties.dayKey(fakeNow);
  const [bBoss, bSlayer, bMob] = Bounties.bountiesForDay(day1Key);

  // Pick sample NPC names that satisfy bBoss and bMob
  const bossSample = {
    "boss-any-10": "Zulrah",
    "boss-gwd-8": "General Graardor",
    "boss-zulrah-vorkath-8": "Vorkath",
    "boss-slayer-10": "Cerberus",
    "boss-wildy-8": "Callisto",
  }[bBoss.id];
  const mobSample = {
    "mob-dragons-25": "Black dragon",
    "mob-demons-35": "Greater demon",
    "mob-undead-35": "Skeleton",
    "mob-any-50": "Goblin",
  }[bMob.id];

  // Complete boss bounty
  for (let i = 0; i < bBoss.target; i++) {
    deathHandler({ killer: player, npc: { name: bossSample } });
  }
  assert.ok(Bounties.ensureState(player).completed.includes(bBoss.id));

  // Complete slayer bounty
  const slayerEvent = bSlayer.kind === "slayer-task" ? "slayer:task-completed" : "slayer:on-task-kill";
  for (let i = 0; i < bSlayer.target; i++) {
    events.get(slayerEvent)({ player, npcName: "Abyssal demon" });
  }
  assert.ok(Bounties.ensureState(player).completed.includes(bSlayer.id));

  // Complete monster bounty -> triggers all-3 bonus (1x Boss mystery box + 1m gp + broadcast)
  for (let i = 0; i < bMob.target; i++) {
    deathHandler({ killer: player, npc: { name: mobSample } });
  }
  const st1 = Bounties.ensureState(player);
  assert.equal(st1.completed.length, 3);
  assert.equal(st1.allBonusClaimed, true);
  assert.equal(player.items.filter((x) => x?.getId() === Bounties.BOSS_MYSTERY_BOX_ID).length, 1);
  const expectedCoins = bBoss.coins + bSlayer.coins + bMob.coins + Bounties.ALL_COMPLETE_COINS;
  assert.equal(player.items.find((x) => x?.getId() === 995).getAmount(), expectedCoins);
  assert.equal(broadcasts.length, 1);

  // Extra kills on same day do NOT double-pay
  deathHandler({ killer: player, npc: { name: bossSample } });
  assert.equal(player.items.filter((x) => x?.getId() === Bounties.BOSS_MYSTERY_BOX_ID).length, 1);

  // ::bounties prints progress
  commands.get("bounties")({ player });
  assert.ok(player.messages.some((m) => m.includes("3/3 complete")));

  // Advance past midnight to 2026-12-18 00:05 -> resets cleanly
  fakeNow = new Date(2026, 11, 18, 0, 5, 0).getTime();
  const st2 = Bounties.ensureState(player);
  assert.equal(st2.day, "2026-12-18");
  assert.deepEqual(st2.completed, []);
  assert.equal(st2.allBonusClaimed, false);
});
