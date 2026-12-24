"use strict";

// Val (MAR-155): Daily Wheel of Fortune (::wheel) unit tests.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { PluginManager } = require("../dist/plugins/PluginManager");
const Wheel = require("../plugins/world/ValWheelOfFortune.plugin.js");
const W = Wheel._test;

const WORLD_JSON = path.resolve(__dirname, "..", "data", "definitions", "world.json");
const ITEM_DEFS_JSON = path.resolve(__dirname, "..", "data", "definitions", "item-gameplay.json");

const DAY1_MS = Date.parse("2026-12-23T15:00:00-05:00"); // 2026-12-23 in America/New_York
const DAY2_MS = Date.parse("2026-12-24T00:05:00-05:00"); // 2026-12-24 in America/New_York
const DAY4_MS = Date.parse("2026-12-26T12:00:00-05:00"); // 2026-12-26 in America/New_York

function makeContainer(capacity = 28, initial = {}) {
  const items = new Map();
  for (const [k, v] of Object.entries(initial)) {
    if (v > 0) items.set(Number(k), v);
  }
  return {
    items,
    capacity,
    getAmount(id) {
      return items.get(Number(id)) || 0;
    },
    getFreeSlots() {
      return Math.max(0, this.capacity - items.size);
    },
    adds(id, amount) {
      id = Number(id);
      amount = Number(amount);
      if (amount <= 0) return;
      const cur = items.get(id) || 0;
      if (cur === 0 && items.size >= this.capacity) return;
      if (cur + amount > W.MAX_STACK) return;
      items.set(id, cur + amount);
    },
    // Mirrors the real ItemContainer: delete(id, amount) takes numbers, deletes(item) takes an Item.
    delete(id, amount) {
      return this.deletes({ getId: () => id, getAmount: () => amount });
    },
    deletes(item, amount) {
      if (!item || typeof item.getId !== "function") throw new TypeError("item.getId is not a function");
      let id = Number(item.getId());
      amount = Number(item.getAmount());
      amount = Number(amount);
      const cur = items.get(id) || 0;
      const take = Math.min(cur, amount);
      if (take <= 0) return;
      if (cur - take <= 0) items.delete(id);
      else items.set(id, cur - take);
    },
  };
}

function makePlayer(name, { totalLevel = 1500, invCoins = 0, bankCoins = 0, invCapacity = 28, bankCapacity = 100, invInitial = {}, bankInitial = {}, withPackets = true } = {}) {
  const invInit = { ...invInitial };
  if (invCoins > 0) invInit[W.COINS] = (invInit[W.COINS] || 0) + invCoins;
  const bankInit = { ...bankInitial };
  if (bankCoins > 0) bankInit[W.COINS] = (bankInit[W.COINS] || 0) + bankCoins;

  const inv = makeContainer(invCapacity, invInit);
  const bank0 = makeContainer(bankCapacity, bankInit);
  const attrs = new Map();
  const messages = [];
  const packets = [];

  const p = {
    messages,
    packets,
    inv,
    bank0,
    attrs,
    getUsername: () => name,
    getName: () => name,
    getSkillManager: () => ({ getTotalLevel: () => totalLevel }),
    getInventory: () => inv,
    getBank: (tab) => (tab === 0 ? bank0 : null),
    getBanks: () => [bank0],
    getAttribute: (key) => attrs.get(key),
    setAttribute: (key, val) => { attrs.set(key, val); },
    sendMessage: (msg) => { messages.push(String(msg)); },
    ...(withPackets ? { _onWheelPacket: (pkt) => { packets.push(pkt); } } : {}),
  };
  return p;
}

function setupHarness(t, switchValue = true) {
  const broadcasts = [];
  const persisted = [];
  const commands = new Map();
  const customEvents = new Map();

  const origGetConfig = PluginManager.getPluginConfig;
  PluginManager.getPluginConfig = (key, def) => {
    if (key === W.SWITCH) return switchValue;
    return origGetConfig ? origGetConfig.call(PluginManager, key, def) : def;
  };

  const mockApi = {
    core: {
      World: { sendMessage: (m) => { broadcasts.push(String(m)); } },
      Bank: { BANK_SEARCH_TAB_INDEX: 9, getTabForItem: () => 0 },
    },
    persistAttribute: (name, def) => { persisted.push({ name, def }); },
    registerCommand: (name, fn) => { commands.set(name, fn); },
    onCustomEvent: (name, fn) => { customEvents.set(name, fn); },
    onPlayerLogout: () => {},
  };

  W.clearRuntime();
  W.setSpinLockMs(0);
  W.setClock(DAY1_MS);
  Wheel.register(mockApi);

  t.after(() => {
    PluginManager.getPluginConfig = origGetConfig;
    W.clearRuntime();
  });

  return { broadcasts, persisted, commands, customEvents };
}

test("switch is unset in world.json, OFF under node --test by default, and ON when explicitly true", (t) => {
  const worldCfg = JSON.parse(fs.readFileSync(WORLD_JSON, "utf8"));
  assert.equal(W.SWITCH in (worldCfg?.pluginConfig ?? {}), false, "switch must stay unset in world.json");

  const origGetConfig = PluginManager.getPluginConfig;
  t.after(() => { PluginManager.getPluginConfig = origGetConfig; });

  PluginManager.getPluginConfig = () => undefined;
  assert.equal(W.isEnabled(), false, "default OFF under node --test");

  PluginManager.getPluginConfig = (k) => (k === W.SWITCH ? true : undefined);
  assert.equal(W.isEnabled(), true, "explicit true enables switch");

  PluginManager.getPluginConfig = (k) => (k === W.SWITCH ? false : undefined);
  assert.equal(W.isEnabled(), false, "explicit false disables switch");
});

test("every itemId and unnotedId in all 4 reward pools exists in item-gameplay.json", () => {
  const raw = JSON.parse(fs.readFileSync(ITEM_DEFS_JSON, "utf8"));
  const arr = Array.isArray(raw) ? raw : Object.values(raw);
  const byId = new Map();
  for (const it of arr) {
    if (it && it.id != null) byId.set(it.id, it);
  }

  let totalChecked = 0;
  for (const tier of W.TIER_ORDER) {
    const pool = W.REWARD_POOLS[tier];
    assert.ok(Array.isArray(pool) && pool.length > 0, `tier ${tier} has items`);
    for (const prize of pool) {
      const def = byId.get(prize.itemId);
      assert.ok(def, `itemId ${prize.itemId} (${prize.name}) must exist in item-gameplay.json`);
      if (prize.noted) {
        assert.equal(!!def.noted, true, `noted supply ${prize.name} (${prize.itemId}) must be noted`);
        const unDef = byId.get(prize.unnotedId);
        assert.ok(unDef, `unnotedId ${prize.unnotedId} (${prize.name}) must exist in item-gameplay.json`);
        assert.equal(!!unDef.noted, false, `unnotedId ${prize.unnotedId} must be unnoted`);
      }
      assert.ok(prize.amount > 0, `amount > 0 for ${prize.name}`);
      totalChecked++;
    }
  }
  assert.ok(totalChecked >= 40, `expected at least 40 verified rewards, got ${totalChecked}`);
});

test("exact tier weights sum to 100.0% and boundaries match 65% / 28.2% / 6% / 0.8%", () => {
  const sum = Object.values(W.TIER_WEIGHTS_BPS).reduce((a, b) => a + b, 0);
  assert.equal(sum, 1000, "basis points must sum to 1000 (100.0%)");

  assert.equal(W.rollTier(0.0), "common");
  assert.equal(W.rollTier(0.649999), "common");
  assert.equal(W.rollTier(0.65), "uncommon");
  assert.equal(W.rollTier(0.931999), "uncommon");
  assert.equal(W.rollTier(0.932), "rare");
  assert.equal(W.rollTier(0.991999), "rare");
  assert.equal(W.rollTier(0.992), "mega_rare");
  assert.equal(W.rollTier(0.999999), "mega_rare");

  // Exact 10,000-point uniform grid verification
  const counts = { common: 0, uncommon: 0, rare: 0, mega_rare: 0 };
  for (let i = 0; i < 10000; i++) {
    counts[W.rollTier(i / 10000)]++;
  }
  assert.equal(counts.common, 6500);
  assert.equal(counts.uncommon, 2820);
  assert.equal(counts.rare, 600);
  assert.equal(counts.mega_rare, 80);
});

test("total level 1,200 gate: 1,199 can inspect UI but cannot spin or buy; 1,200 is allowed", (t) => {
  setupHarness(t, true);
  const low = makePlayer("LowLvl", { totalLevel: 1199, invCoins: 50_000_000 });
  assert.equal(W.openWheel(low), true);
  assert.equal(low.packets.length, 1);
  assert.equal(low.packets[0].eligible, false);
  assert.equal(low.packets[0].totalLevel, 1199);

  const spinBlocked = W.spinWheel(low);
  assert.equal(spinBlocked.ok, false);
  assert.match(spinBlocked.error, /1,200/);

  const buyBlocked = W.buyPaidSpins(low, 1);
  assert.equal(buyBlocked.ok, false);
  assert.match(buyBlocked.error, /1,200/);
  assert.equal(low.inv.getAmount(W.COINS), 50_000_000, "no coins charged when blocked");

  const okPlayer = makePlayer("Exact1200", { totalLevel: 1200, invCoins: 20_000_000 });
  const buyOk = W.buyPaidSpins(okPlayer, 1);
  assert.equal(buyOk.ok, true);
  assert.equal(okPlayer.inv.getAmount(W.COINS), 10_000_000);

  const spinOk = W.spinWheel(okPlayer);
  assert.equal(spinOk.ok, true);
});

test("daily spins: 1 free/day (no stacking), up to 7 paid/day @ 10m from inv+bank, unspent paid survive rollover", (t) => {
  setupHarness(t, true);
  const p = makePlayer("DailyVal", { totalLevel: 1800, invCoins: 25_000_000, bankCoins: 60_000_000 });

  // Day 1: starts with 1 free spin
  let st = W.getAndSyncState(p);
  assert.equal(st.freeSpins, 1);
  assert.equal(st.paidSpins, 0);
  assert.equal(st.paidBoughtToday, 0);

  // Skip to Day 4 without spending free spin -> still capped at 1 free spin
  W.setClock(DAY4_MS);
  st = W.getAndSyncState(p);
  assert.equal(st.freeSpins, 1, "unspent free spin must not stack past 1");

  // Buy 3 spins -> takes 25m from inv + 5m from bank = 30m total
  const b1 = W.buyPaidSpins(p, 3);
  assert.equal(b1.ok, true);
  assert.equal(p.inv.getAmount(W.COINS), 0);
  assert.equal(p.bank0.getAmount(W.COINS), 55_000_000);
  assert.equal(b1.state.paidSpins, 3);
  assert.equal(b1.state.paidBoughtToday, 3);

  // Buy 4 more -> hits daily max 7
  const b2 = W.buyPaidSpins(p, 4);
  assert.equal(b2.ok, true);
  assert.equal(p.bank0.getAmount(W.COINS), 15_000_000);
  assert.equal(b2.state.paidSpins, 7);
  assert.equal(b2.state.paidBoughtToday, 7);

  // 8th paid spin blocked and no coins deducted
  const b3 = W.buyPaidSpins(p, 1);
  assert.equal(b3.ok, false);
  assert.match(b3.error, /7 paid spins/);
  assert.equal(p.bank0.getAmount(W.COINS), 15_000_000);

  // Spend 1 spin -> consumes free spin first, keeping all 7 paid spins
  W.setFloatRng(() => 0.1); // common
  const sp = W.spinWheel(p);
  assert.equal(sp.ok, true);
  assert.equal(sp.usedFree, true);
  assert.equal(sp.state.freeSpins, 0);
  assert.equal(sp.state.paidSpins, 7);

  // Roll over to next day -> free spin resets to 1, paidBoughtToday resets to 0, all 7 unspent paid spins preserved!
  W.setClock(DAY4_MS + 24 * 60 * 60 * 1000);
  const rolled = W.getAndSyncState(p);
  assert.equal(rolled.freeSpins, 1);
  assert.equal(rolled.paidSpins, 7, "unspent paid spins must survive day rollover");
  assert.equal(rolled.paidBoughtToday, 0);
});

test("persistence round-trip registers persistAttribute and survives JSON serialization", (t) => {
  const { persisted } = setupHarness(t, true);
  assert.ok(
    persisted.some((x) => x.name === W.STATE_ATTRIBUTE),
    "must register STATE_ATTRIBUTE with persistAttribute"
  );

  const p1 = makePlayer("PersistMe", { totalLevel: 1600, invCoins: 20_000_000 });
  W.buyPaidSpins(p1, 2);
  W.setFloatRng(() => 0.2);
  W.spinWheel(p1); // spends free spin, leaves 2 paid spins

  // Simulate players.sqlite JSON round-trip on relog
  const serialized = JSON.stringify(p1.getAttribute(W.STATE_ATTRIBUTE));
  W.onPlayerLogout(p1);

  const p2 = makePlayer("PersistMe", { totalLevel: 1600 });
  p2.setAttribute(W.STATE_ATTRIBUTE, JSON.parse(serialized));
  const restored = W.getAndSyncState(p2);
  assert.equal(restored.freeSpins, 0);
  assert.equal(restored.paidSpins, 2);
  assert.equal(restored.paidBoughtToday, 2);
  assert.equal(restored.totalSpins, 1);
});

test("lineup always contains all 4 tiers (5/4/2/1), refreshes per spin, and matches server roll", (t) => {
  setupHarness(t, true);
  const p = makePlayer("LineupVal", { totalLevel: 2000, invCoins: 30_000_000 });
  W.buyPaidSpins(p, 2);

  for (let i = 0; i < 10; i++) {
    const lu = W.generateLineup();
    assert.equal(lu.length, 12);
    const counts = { common: 0, uncommon: 0, rare: 0, mega_rare: 0 };
    for (const item of lu) counts[item.tier]++;
    assert.deepEqual(counts, { common: 5, uncommon: 4, rare: 2, mega_rare: 1 });
  }

  W.setFloatRng(() => 0.995); // mega_rare
  const r1 = W.spinWheel(p);
  assert.equal(r1.ok, true);
  assert.equal(r1.tier, "mega_rare");
  assert.equal(r1.spinLineup[r1.winningIndex].id, r1.prize.id);
  assert.equal(r1.nextLineup.length, 12);
  assert.notEqual(r1.spinLineup, r1.nextLineup);
});

test("award delivery: inventory, auto-bank when full (unnoted), coin overflow -> platinum tokens, pending fallback, broadcasts ONLY on Rare & Mega-Rare", (t) => {
  const { broadcasts } = setupHarness(t, true);

  // 1. Common & Uncommon -> NO global broadcast
  const p1 = makePlayer("CommonPlayer", { totalLevel: 1500, invCoins: 50_000_000 });
  W.buyPaidSpins(p1, 3);
  W.setFloatRng(() => 0.1); // common
  const cRes = W.spinWheel(p1);
  assert.equal(cRes.ok, true);
  assert.equal(cRes.broadcasted, false);

  W.setFloatRng(() => 0.7); // uncommon
  const uRes = W.spinWheel(p1);
  assert.equal(uRes.ok, true);
  assert.equal(uRes.broadcasted, false);
  assert.equal(broadcasts.length, 0, "Common and Uncommon must NOT broadcast globally");

  // 2. Rare & Mega-Rare -> MUST broadcast globally
  W.setFloatRng(() => 0.95); // rare
  const rRes = W.spinWheel(p1);
  assert.equal(rRes.ok, true);
  assert.equal(rRes.broadcasted, true);
  assert.equal(broadcasts.length, 1);
  assert.match(broadcasts[0], /RARE/);

  W.setFloatRng(() => 0.999); // mega_rare
  const mRes = W.spinWheel(p1);
  assert.equal(mRes.ok, true);
  assert.equal(mRes.broadcasted, true);
  assert.equal(broadcasts.length, 2);
  assert.match(broadcasts[1], /MEGA-RARE/);

  // 3. Full inventory -> auto-bank (and noted supply bundle banked as unnotedId!)
  const pFull = makePlayer("FullInv", { totalLevel: 1500, invCapacity: 0, bankCapacity: 50 });
  const anglerPrize = W.REWARD_POOLS.common.find((x) => x.id === "c_angler");
  const dBank = W.deliverItem(pFull, anglerPrize);
  assert.equal(dBank.delivered, true);
  assert.equal(dBank.destination, "bank");
  assert.equal(pFull.bank0.getAmount(anglerPrize.unnotedId), anglerPrize.amount, "bank should receive unnoted supply ID");

  // 4. Max-cash coin overflow -> Platinum tokens (13204)
  const pMax = makePlayer("MaxCash", {
    totalLevel: 1500,
    invCoins: W.MAX_STACK - 1000,
    bankCoins: W.MAX_STACK - 1000,
  });
  const dCoins = W.deliverCoins(pMax, 300_000_000);
  assert.equal(dCoins.delivered, true);
  assert.equal(dCoins.platinumTokens, 300_000);
  assert.equal(pMax.inv.getAmount(W.PLATINUM_TOKEN), 300_000);

  // 5. Both inventory AND bank completely full -> held in pendingRewards and claimable via ::wheel claim
  const pNoSpace = makePlayer("NoSpace", { totalLevel: 1500, invCapacity: 0, bankCapacity: 0 });
  W.setFloatRng(() => 0.995); // mega_rare
  const held = W.spinWheel(pNoSpace);
  assert.equal(held.ok, true);
  assert.equal(held.delivery.delivered, false);
  assert.equal(held.delivery.destination, "pending");
  assert.equal(W.getAndSyncState(pNoSpace).pendingRewards.length, 1);

  // Free bank space and claim
  pNoSpace.bank0.capacity = 10;
  const claimed = W.claimPendingRewards(pNoSpace);
  assert.equal(claimed.ok, true);
  assert.equal(claimed.claimed, 1);
  assert.equal(claimed.remaining, 0);
  assert.equal(W.getAndSyncState(pNoSpace).pendingRewards.length, 0);
});

test("double-spin lock prevents rapid re-spin until ack_spin or lock expiry, and no negative spins", (t) => {
  const { customEvents } = setupHarness(t, true);
  W.setSpinLockMs(4500);
  const p = makePlayer("LockTest", { totalLevel: 1500, invCoins: 20_000_000 });
  W.buyPaidSpins(p, 1);

  W.setFloatRng(() => 0.1);
  const first = W.spinWheel(p);
  assert.equal(first.ok, true);

  // Immediate second spin blocked by lock
  const second = W.spinWheel(p);
  assert.equal(second.ok, false);
  assert.match(second.error, /wait/i);

  // Client ack_spin clears lock
  const onMsg = customEvents.get("network:plugin-message");
  onMsg({ channel: W.CHANNEL, player: p, data: { action: "ack_spin" } });
  const third = W.spinWheel(p);
  assert.equal(third.ok, true);

  // Now 0 spins left -> cannot go negative
  onMsg({ channel: W.CHANNEL, player: p, data: { action: "ack_spin" } });
  const fourth = W.spinWheel(p);
  assert.equal(fourth.ok, false);
  const st = W.getAndSyncState(p);
  assert.equal(st.freeSpins, 0);
  assert.equal(st.paidSpins, 0);
});

test("text fallback works when ::wheel is invoked without a web-client packet session", (t) => {
  const { commands } = setupHarness(t, true);
  const p = makePlayer("CliOnly", { totalLevel: 1500, withPackets: false });
  commands.get("wheel")({ player: p, args: [] });
  assert.ok(p.messages.some((m) => /Spins: 1/.test(m)), "prints status fallback when no overlay session exists");
});

test("Add Spins deducts 10M coins through the real ItemContainer API (delete(id, amount), not deletes(item))", (t) => {
  const h = setupHarness(t, true);
  const p = makePlayer("buyer", { totalLevel: 1971, invCoins: 33_724_038, bankCoins: 0 });
  const handler = h.customEvents.get("network:plugin-message");
  assert.equal(typeof handler, "function");
  handler({ player: p, channel: W.CHANNEL, data: { action: "buy", count: 1 }, handled: false });
  assert.equal(p.inv.getAmount(W.COINS), 23_724_038, "10M GP charged from inventory");
  const last = p.packets[p.packets.length - 1];
  assert.ok(last, "client gets a reply to the buy");
  const payload = last.data ?? last;
  assert.equal(payload.paidSpins, 1);
  assert.equal(payload.paidBoughtToday, 1);
  assert.equal(payload.error, undefined);

  // Split payment: 4M in inventory, rest from the bank tab.
  const p2 = makePlayer("split", { totalLevel: 1500, invCoins: 4_000_000, bankCoins: 20_000_000 });
  const res = W.buyPaidSpins(p2, 1);
  assert.equal(res.ok, true);
  assert.equal(p2.inv.getAmount(W.COINS), 0);
  assert.equal(p2.bank0.getAmount(W.COINS), 14_000_000);
});

// --- Owner command ::givespins (MAR-193) ---

function withRights(p, rightsId) {
  p.getRights = () => ({ getId: () => rightsId });
  return p;
}

function setupGiftHarness(t, switchValue = true) {
  const h = setupHarness(t, switchValue);
  const players = [];
  h.registrations = [];
  const registered = new Map();
  const mockApi = {
    core: {
      World: {
        sendMessage: (m) => { h.broadcasts.push(String(m)); },
        getPlayerByName: (name) => {
          const key = String(name).trim().replace(/_/g, " ").toLowerCase();
          return players.find((p) => p.getUsername().replace(/_/g, " ").toLowerCase() === key);
        },
        getPlayers: () => players,
      },
      Bank: { BANK_SEARCH_TAB_INDEX: 9, getTabForItem: () => 0 },
      PlayerRights: { OWNER: { getId: () => 3 } },
    },
    persistAttribute: (name, def) => { h.persisted.push({ name, def }); },
    registerCommand: (name, fn, rights, desc) => { registered.set(name, fn); h.registrations.push({ name, rights, desc }); },
    onCustomEvent: () => {},
    onPlayerLogout: () => {},
  };
  Wheel.register(mockApi);
  h.players = players;
  h.give = (sender, ...args) => registered.get("givespins")({ player: sender, parts: ["givespins", ...args] });
  return h;
}

test("::givespins is registered as an owner-only command", (t) => {
  const h = setupGiftHarness(t, true);
  const reg = h.registrations.find((r) => r.name === "givespins");
  assert.ok(reg, "givespins registered");
  assert.equal(reg.rights?.getId?.(), 3, "registered with PlayerRights.OWNER");
});

test("::givespins 5 gives the owner 5 spins for free, no daily-cap count, and refreshes the wheel UI", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000, invCoins: 0 }), 3);
  h.players.push(owner);
  h.give(owner, "5");
  const st = W.getAndSyncState(owner);
  assert.equal(st.giftedSpins, 5);
  assert.equal(st.paidSpins, 0);
  assert.equal(st.paidBoughtToday, 0, "does not count toward the 7/day paid cap");
  assert.equal(owner.inv.getAmount(W.COINS), 0, "no coins charged");
  assert.ok(owner.messages.some((m) => /gave yourself 5/.test(m) && /6 spins/.test(m)), owner.messages.join(" | "));
  const last = owner.packets[owner.packets.length - 1];
  assert.ok(last, "wheel state packet pushed");
  assert.equal(last.type, "state");
  assert.equal(last.spinsAvailable, 6);
  assert.equal(last.paidSpins, 5, "gifted spins are shown inside paidSpins for the existing UI");
});

test("::givespins <player> <amount> gives another online player spins, case-insensitive, and notifies both", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000 }), 4);
  const alice = makePlayer("Alice", { totalLevel: 1500, invCoins: 0 });
  h.players.push(owner, alice);
  h.give(owner, "aLiCe", "3");
  assert.equal(W.getAndSyncState(alice).giftedSpins, 3);
  assert.equal(W.getAndSyncState(owner).giftedSpins, 0, "sender unaffected");
  assert.ok(owner.messages.some((m) => /Gave Alice 3/.test(m) && /4 spins/.test(m)), owner.messages.join(" | "));
  assert.ok(alice.messages.some((m) => /gave you 3/.test(m) && /4 spins/.test(m)), alice.messages.join(" | "));
  assert.equal(alice.packets[alice.packets.length - 1]?.spinsAvailable, 4);
  assert.equal(alice.inv.getAmount(W.COINS), 0);
});

test("::givespins supports multi-word player names", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000 }), 3);
  const bob = makePlayer("Bob Smith Jr", { totalLevel: 1500 });
  h.players.push(owner, bob);
  h.give(owner, "bob", "smith", "jr", "2");
  assert.equal(W.getAndSyncState(bob).giftedSpins, 2);
  h.give(owner, "Bob_Smith_Jr", "1");
  assert.equal(W.getAndSyncState(bob).giftedSpins, 3, "underscores accepted too");
});

test("::givespins to an offline/unknown player reports clearly and changes nothing", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000 }), 3);
  h.players.push(owner);
  h.give(owner, "Ghost", "3");
  assert.ok(owner.messages.some((m) => /"Ghost" is not online/.test(m)), owner.messages.join(" | "));
  assert.equal(W.getAndSyncState(owner).giftedSpins, 0);
});

test("::givespins rejects invalid, non-positive, fractional and over-limit amounts", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000 }), 3);
  const alice = makePlayer("Alice", { totalLevel: 1500 });
  h.players.push(owner, alice);
  for (const bad of [["0"], ["-3"], ["abc"], ["2.5"], ["1e3"], ["1001"], ["99999999999999999999"], ["Alice"], ["Alice", "0"], ["Alice", "1001"], ["Alice", "two"]]) {
    h.give(owner, ...bad);
  }
  h.give(owner);
  assert.equal(W.getAndSyncState(owner).giftedSpins, 0);
  assert.equal(W.getAndSyncState(alice).giftedSpins, 0);
  assert.ok(owner.messages.some((m) => /Usage: ::givespins/.test(m)));
  h.give(owner, "1000");
  assert.equal(W.getAndSyncState(owner).giftedSpins, 1000, "1000 per command is allowed");
});

test("::givespins is denied for non-owners (players, mods, admins)", (t) => {
  const h = setupGiftHarness(t, true);
  const alice = makePlayer("Alice", { totalLevel: 1500 });
  h.players.push(alice);
  for (const rights of [0, 1, 2]) {
    const p = withRights(makePlayer("Staff" + rights, { totalLevel: 2000 }), rights);
    h.players.push(p);
    h.give(p, "5");
    h.give(p, "Alice", "5");
    assert.equal(W.getAndSyncState(p).giftedSpins, 0);
    assert.ok(p.messages.some((m) => /do not have permission/.test(m)));
  }
  const noRights = makePlayer("NoRights", { totalLevel: 2000 });
  h.give(noRights, "5");
  assert.equal(W.getAndSyncState(noRights).giftedSpins, 0);
  assert.equal(W.getAndSyncState(alice).giftedSpins, 0);
});

test("::givespins respects the Wheel of Fortune disabled switch", (t) => {
  const h = setupGiftHarness(t, false);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000 }), 3);
  h.players.push(owner);
  h.give(owner, "5");
  assert.ok(owner.messages.some((m) => /disabled/.test(m)));
  assert.equal(owner.attrs.get(W.STATE_ATTRIBUTE)?.giftedSpins ?? 0, 0);
});

test("gifted spins bypass the 7/day paid cap, survive day rollover, and are kept by normalizeState (relog)", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000, invCoins: 200_000_000 }), 3);
  const alice = makePlayer("Alice", { totalLevel: 1500, invCoins: 200_000_000 });
  h.players.push(owner, alice);
  assert.equal(W.buyPaidSpins(alice, 7).ok, true);
  assert.equal(W.buyPaidSpins(alice, 1).ok, false, "paid cap reached");
  h.give(owner, "Alice", "4");
  let st = W.getAndSyncState(alice);
  assert.equal(st.paidSpins, 7);
  assert.equal(st.giftedSpins, 4);
  assert.equal(st.paidBoughtToday, 7);

  // Simulate save + relog through persisted JSON
  const saved = JSON.parse(JSON.stringify(alice.attrs.get(W.STATE_ATTRIBUTE)));
  W.setClock(DAY4_MS);
  const relogged = makePlayer("Alice", { totalLevel: 1500 });
  relogged.attrs.set(W.STATE_ATTRIBUTE, saved);
  st = W.getAndSyncState(relogged);
  assert.equal(st.giftedSpins, 4, "gifted spins survive rollover + relog");
  assert.equal(st.paidSpins, 7, "unspent paid spins survive too");
  assert.equal(st.paidBoughtToday, 0, "paid cap resets on the new day");
});

test("gifted spins can be spun below 1,200 total level without using the free spin; afterwards the 1,200 gate applies again", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000 }), 3);
  const low = makePlayer("Lowbie", { totalLevel: 500 });
  h.players.push(owner, low);
  assert.equal(W.buildClientPayload(low, "state").eligible, false);
  assert.equal(W.spinWheel(low).ok, false);

  h.give(owner, "Lowbie", "2");
  assert.ok(low.messages.some((m) => /even below 1,200/.test(m)));
  let payload = W.buildClientPayload(low, "state");
  assert.equal(payload.eligible, true, "UI unlocked while gifted spins remain");
  assert.equal(payload.spinsAvailable, 3);

  assert.equal(W.spinWheel(low).ok, true);
  let st = W.getAndSyncState(low);
  assert.equal(st.giftedSpins, 1);
  assert.equal(st.freeSpins, 1, "free spin untouched below 1,200");
  W.setSpinLockMs(0);
  assert.equal(W.spinWheel(low).ok, true);
  st = W.getAndSyncState(low);
  assert.equal(st.giftedSpins, 0);
  assert.equal(st.freeSpins, 1);
  payload = W.buildClientPayload(low, "state");
  assert.equal(payload.eligible, false, "locked again once gifted spins are used");
  const blocked = W.spinWheel(low);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /1,200/);
  assert.equal(W.buyPaidSpins(low, 1).ok, false, "buying still requires 1,200");
});

test("at 1,200+ gifted spins are used after the free spin and before paid spins", (t) => {
  const h = setupGiftHarness(t, true);
  const owner = withRights(makePlayer("Val", { totalLevel: 2000 }), 3);
  const p = makePlayer("Rich", { totalLevel: 1500, invCoins: 10_000_000 });
  h.players.push(owner, p);
  assert.equal(W.buyPaidSpins(p, 1).ok, true);
  h.give(owner, "rich", "1");
  assert.equal(W.spinWheel(p).usedFree, true);
  let st = W.getAndSyncState(p);
  assert.equal(st.giftedSpins, 1);
  assert.equal(W.spinWheel(p).ok, true);
  st = W.getAndSyncState(p);
  assert.equal(st.giftedSpins, 0);
  assert.equal(st.paidSpins, 1);
  assert.equal(W.spinWheel(p).ok, true);
  assert.equal(W.getAndSyncState(p).paidSpins, 0);
});
