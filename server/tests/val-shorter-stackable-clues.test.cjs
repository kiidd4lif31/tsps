"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
CachePipeline.initialize();
const { PluginManager } = require("../dist/plugins/PluginManager");
const core = PluginManager.getCoreApi();

const ValClues = require("../plugins/treasuretrails/ValShorterStackableClues.plugin");
const Capacity = require("../plugins/treasuretrails/Capacity.ClueCapacity");
const TreasureTrails = require("../plugins/treasuretrails/TreasureTrails.plugin");
const Runtime = require("../plugins/treasuretrails/trails/Runtime.TreasureTrails");
const { TIERS, byName } = require("../plugins/treasuretrails/trails/Tiers.TreasureTrails");
const Rolls = require("../plugins/treasuretrails/Rolls.RewardCaskets");
const BeginnerRuntime = require("../plugins/treasuretrails/beginner/Runtime.BeginnerTreasureTrails");
const BeginnerRewards = require("../plugins/treasuretrails/beginner/Rewards.BeginnerTreasureTrails");
const CASKET_TABLES = require("../data/definitions/clue-caskets.json").tables;
const BEG_TABLE = require("../data/definitions/reward-caskets.json").beginner;

const I = core.ItemIdentifiers;

function withSwitch(value, fn) {
  const orig = PluginManager.getPluginConfig;
  PluginManager.getPluginConfig = (key, fallback) => (key === ValClues.SWITCH ? value : orig.call(PluginManager, key, fallback));
  try {
    return fn();
  } finally {
    PluginManager.getPluginConfig = orig;
  }
}

function makeFixture() {
  const events = new Map();
  const actions = new Map();
  const attributes = new Map();
  const messages = [];
  const items = Array(28).fill(null);
  const bankItems = Array(100).fill(null);

  const makeContainer = (arr) => ({
    getItems: () => arr,
    getAmount: (id) => arr.reduce((s, it) => s + (it && it.getId() === id ? it.getAmount() : 0), 0),
    getFreeSlots: () => arr.filter((it) => !it || it.getId() < 0 || it.getAmount() <= 0).length,
    isFull() { return this.getFreeSlots() === 0; },
    refreshItems() {},
    setItem(slot, item) { arr[slot] = item && item.getId() >= 0 && item.getAmount() > 0 ? item : null; return this; },
    deleteAtSlot(slot, amount) {
      const it = arr[slot];
      if (!it) return;
      if (it.getAmount() <= amount) arr[slot] = null;
      else it.setAmount(it.getAmount() - amount);
    },
    getAddableAmount(item) {
      const def = core.ItemDefinition.forId(item.getId());
      if (def?.isStackable?.()) {
        const existing = arr.find((it) => it && it.getId() === item.getId());
        if (existing) return Math.max(0, 2147483647 - existing.getAmount());
      }
      return this.getFreeSlots() > 0 ? item.getAmount() : 0;
    },
    adds(id, amount) { this.add(new core.Item(id, amount)); },
    add(item) {
      const def = core.ItemDefinition.forId(item.getId());
      if (def?.isStackable?.()) {
        const existing = arr.find((it) => it && it.getId() === item.getId() && JSON.stringify(it.getMeta?.() ?? null) === JSON.stringify(item.getMeta?.() ?? null));
        if (existing) { existing.setAmount(existing.getAmount() + item.getAmount()); return this; }
      }
      const slot = arr.findIndex((it) => !it);
      if (slot >= 0) arr[slot] = item;
      return this;
    },
    forceAdd(_player, item) { this.add(item); },
    full() { messages.push("Not enough space in your inventory."); },
  });

  const inventory = makeContainer(items);
  const bank0 = makeContainer(bankItems);
  const sender = new Proxy({}, { get: (_, name) => () => sender });
  const player = {
    getUsername: () => "ValClueTester",
    getInventory: () => inventory,
    getBank: (tab) => (tab === 0 ? bank0 : null),
    getEquipment: () => ({ getItems: () => [] }),
    getPacketSender: () => sender,
    getLocation: () => new core.Location(3222, 3218, 0),
    getPrivateArea: () => null,
    getAttribute: (k) => attributes.get(k),
    setAttribute: (k, v) => attributes.set(k, v),
    sendMessage: (m) => messages.push(m),
    getDialogueManager: () => ({ startDialogues() {} }),
  };

  const api = {
    core,
    persistAttribute() {},
    onItemAction: (name, handlers) => actions.set(name, { ...actions.get(name), ...handlers }),
    onBeforeNpcInteraction() {}, onItemOnNpc() {}, onBeforeObjectInteraction() {},
    onObjectInteraction() {}, onCanUseItem() {}, onInterfaceActionButton() {},
    onCustomEvent: (name, fn) => { if (!events.has(name)) events.set(name, []); events.get(name).push(fn); },
    emitCustomEvent: (name, req) => { for (const fn of events.get(name) ?? []) fn(req); },
    onPlayerLogout() {}, onPlayerDisconnect() {}, onPlayerLogin() {}, onPlayerDeath() {}, onNpcDeath() {},
  };

  Capacity(api);
  TreasureTrails.register(api);
  BeginnerRuntime(api);
  BeginnerRewards(api);
  ValClues.register(api);

  return { api, player, items, bankItems, inventory, actions, messages };
}

test("switch Val:shorterStackableClues is unset in world.json, OFF under node --test, ON outside, explicit boolean wins", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/world.json"), "utf8"));
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, ValClues.SWITCH), false, "unset in world.json");

  assert.equal(ValClues.isEnabled(), false, "OFF by default under node --test");
  withSwitch(true, () => assert.equal(ValClues.isEnabled(), true, "explicit true wins"));
  withSwitch(false, () => assert.equal(ValClues.isEnabled(), false, "explicit false wins"));

  const savedCtx = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    withSwitch(undefined, () => assert.equal(ValClues.isEnabled(), true, "ON live outside node --test"));
    withSwitch(false, () => assert.equal(ValClues.isEnabled(), false, "explicit false wins even live"));
  } finally {
    if (savedCtx !== undefined) process.env.NODE_TEST_CONTEXT = savedCtx;
  }
});

test("stackable clues have NO stack cap across all 6 tiers; opening consumes 1, completing consumes 1 and leaves rest intact", () => {
  const f = makeFixture();
  withSwitch(true, () => {
    for (const tier of ["beginner", "easy", "medium", "hard", "elite", "master"]) {
      assert.equal(Capacity.capacity(f.player, tier), Infinity, `${tier} has unlimited capacity`);
    }

    // Player holds 75 hard scroll boxes in bank and 25 in inventory (100 total, no X Marks the Spot!)
    f.bankItems[0] = new core.Item(I.SCROLL_BOX_HARD_, 75);
    f.items[0] = new core.Item(I.SCROLL_BOX_HARD_, 25);

    // Receiving another hard clue drop converts to Scroll box (hard) and is NOT capped
    const drops = [{ itemId: I.CLUE_SCROLL_HARD_, amount: 1 }];
    f.api.emitCustomEvent("npc-drops:roll", { player: f.player, drops });
    assert.equal(drops.length, 1);
    assert.equal(drops[0].itemId, I.SCROLL_BOX_HARD_);
    assert.equal(drops[0].amount, 1);

    // Picking up 10 scroll boxes from the ground has zero discard
    const takeReq = {
      player: f.player,
      groundItem: { getItem: () => new core.Item(I.SCROLL_BOX_HARD_, 10) },
      source: "pickup",
      itemId: I.SCROLL_BOX_HARD_,
      amount: 10,
      discard: 0,
      allow: true,
    };
    f.api.emitCustomEvent("ground-items:take", takeReq);
    assert.equal(takeReq.allow, true);
    assert.equal(takeReq.amount, 10);
    assert.equal(takeReq.discard, 0);

    // Opening 1 hard scroll box from stack of 25 leaves 24 boxes + 1 active clue scroll
    f.actions.get("Scroll box (hard)").Open({ player: f.player, slot: 0, item: f.items[0], itemId: I.SCROLL_BOX_HARD_ });
    assert.equal(f.items[0].getId(), I.SCROLL_BOX_HARD_);
    assert.equal(f.items[0].getAmount(), 24, "consumed exactly 1 box from stack");
    assert.equal(f.items[1].getId(), I.CLUE_SCROLL_HARD_, "received 1 active clue scroll");

    // Trying to open a second scroll box while an active clue is held is refused (no dupes!)
    f.actions.get("Scroll box (hard)").Open({ player: f.player, slot: 0, item: f.items[0], itemId: I.SCROLL_BOX_HARD_ });
    assert.equal(f.items[0].getAmount(), 24, "refused second open; stack unchanged");

    // Initialize and advance the hard clue through its 3 steps -> awards 1 casket, leaves 24 boxes intact
    let trail = Runtime.stateOf(f.player, 1);
    assert.equal(trail.state.length, 3, "hard clue length is 3");
    assert.equal(Runtime.advance(f.player, trail), true);
    trail = Runtime.stateOf(f.player, 1);
    assert.equal(trail.state.completed, 1);
    assert.equal(Runtime.advance(f.player, trail), true);
    trail = Runtime.stateOf(f.player, 1);
    assert.equal(trail.state.completed, 2);
    assert.equal(Runtime.advance(f.player, trail), true);
    assert.equal(f.items[1].getId(), Runtime.data(byName.get("hard")).casket, "3rd step grants hard casket");
    assert.equal(f.items[0].getId(), I.SCROLL_BOX_HARD_);
    assert.equal(f.items[0].getAmount(), 24, "remaining 24 scroll boxes untouched");

    // Now player can open the next scroll box from the remaining 24!
    f.actions.get("Scroll box (hard)").Open({ player: f.player, slot: 0, item: f.items[0], itemId: I.SCROLL_BOX_HARD_ });
    assert.equal(f.items[0].getAmount(), 23, "next box opened cleanly");
    assert.equal(f.items[2].getId(), I.CLUE_SCROLL_HARD_);
  });
});

test("shorter step counts are 1/1/2/3/4/5 and existing longer in-progress clues finish immediately on next step", () => {
  const f = makeFixture();
  withSwitch(true, () => {
    // Beginner: 1 step
    f.items[0] = new core.Item(BeginnerRuntime.data().scroll, 1);
    const begState = BeginnerRuntime.stateOf(f.items[0], f.player);
    assert.equal(begState.length, 1, "beginner length is 1");

    // Existing in-progress beginner clue saved with length 3, completed 0 -> completes immediately on next step!
    f.items[0] = new core.Item(BeginnerRuntime.data().scroll, 1).setMetaValue(BeginnerRuntime.TRAIL_META, {
      version: 1, token: "old-beg", revision: 1, completed: 0, length: 3, row: BeginnerRuntime.data().steps[0].row,
      task: null, hotcold: null, previous: null, uriReady: false,
    });
    const begTrail = BeginnerRuntime.trails(f.player)[0];
    assert.equal(BeginnerRuntime.advance(f.player, begTrail), true);
    assert.equal(f.inventory.getAmount(BeginnerRuntime.data().casket), 1, "old 3-step beginner finishes in 1 step");

    // Easy (1), Medium (2), Hard (3), Elite (4), Master (5)
    const expected = { easy: 1, medium: 2, hard: 3, elite: 4, master: 5 };
    for (const tier of TIERS) {
      f.items.fill(null);
      const step = Runtime.data(tier).rollable[0];
      f.items[0] = new core.Item(step.itemId, 1);
      const started = Runtime.stateOf(f.player, 0);
      assert.equal(started.state.length, expected[tier.name], `${tier.name} length is ${expected[tier.name]}`);
      // Verify relog survival (validState keeps the shorter trail without resetting it)
      const reloaded = Runtime.stateOf(f.player, 0);
      assert.equal(reloaded.state.token, started.state.token, `${tier.name} shorter trail survives reload`);
    }

    // Existing in-progress Master clue saved with length 8, completed 4 -> next step (5 >= 5) grants master casket!
    f.items.fill(null);
    const master = byName.get("master");
    const mStep = Runtime.data(master).rollable[0];
    f.items[0] = new core.Item(mStep.itemId, 1).setMetaValue(Runtime.metaKey(master), {
      version: 1, token: "old-master", revision: 4, completed: 4, length: 8, row: mStep.row,
    });
    const mTrail = Runtime.stateOf(f.player, 0);
    assert.equal(mTrail.state.token, "old-master", "existing in-progress master clue survives");
    assert.equal(Runtime.advance(f.player, mTrail), true);
    assert.equal(f.items[0].getId(), Runtime.data(master).casket, "existing master clue finishes on step 5");
  });
});

test("2x clue drop rate boosts clue entries only and 2x casket rares boosts uniques only (commons unchanged)", () => {
  const f = makeFixture();
  withSwitch(true, () => {
    // 1. NPC drop rules: 2x for clues, 1x for non-clues
    const npcRules = [];
    f.api.emitCustomEvent("npc-drops:chance", { player: f.player, npc: null, npcId: 1, source: "Hellhound", rules: npcRules });
    assert.equal(npcRules.length, 1);
    assert.equal(npcRules[0].multiplier, 2);
    assert.equal(npcRules[0].pattern.test("Clue scroll (hard)"), true);
    assert.equal(npcRules[0].pattern.test("Scroll box (elite)"), true);
    assert.equal(npcRules[0].pattern.test("Clue scroll (beginner)"), true);
    assert.equal(npcRules[0].pattern.test("Clue nest (medium)"), true);
    assert.equal(npcRules[0].pattern.test("Coins"), false);
    assert.equal(npcRules[0].pattern.test("Abyssal whip"), false);

    // 2. Easy..Master casket uniqueMultiplier: 2x for uniques/mega-rares, 1x for commons
    const mult = Rolls.uniqueMultiplier(f.api, f.player);
    for (const tier of ["easy", "medium", "hard", "elite", "master"]) {
      const table = CASKET_TABLES[tier];
      const uniqueRow = table.entries.find((e) => Rolls.UNIQUES_SECTION.test(e.section ?? ""));
      const commonRow = table.entries.find((e) => !Rolls.UNIQUES_SECTION.test(e.section ?? ""));
      assert.ok(uniqueRow && commonRow, `${tier} has both unique and common rows`);
      assert.equal(mult(uniqueRow), 2, `${tier} unique row gets 2x`);
      assert.equal(mult(commonRow), 1, `${tier} common row stays 1x`);
    }

    // 3. Beginner casket: unique weight doubles while common weights stay 1x
    const uniqueWeight = BEG_TABLE.entries.filter((e) => e.unique).reduce((s, e) => s + e.weight, 0);
    const commonWeight = BEG_TABLE.entries.filter((e) => !e.unique).reduce((s, e) => s + e.weight, 0);
    // Deterministic sweep across 1000 evenly spaced points in [0, 1)
    let uniqueHitsOff = 0, uniqueHitsOn = 0;
    const uniqueIds = new Set(BEG_TABLE.entries.filter((e) => e.unique).map((e) => e.item_id));
    for (let i = 0; i < 1000; i++) {
      const r = (i + 0.5) / 1000;
      const dOn = BeginnerRewards.roll(() => r, true, 1, f.player)[0];
      if (uniqueIds.has(dOn.itemId)) uniqueHitsOn++;
    }
    withSwitch(false, () => {
      for (let i = 0; i < 1000; i++) {
        const r = (i + 0.5) / 1000;
        const dOff = BeginnerRewards.roll(() => r, true, 1, f.player)[0];
        if (uniqueIds.has(dOff.itemId)) uniqueHitsOff++;
      }
    });
    const expectedOff = uniqueWeight / (uniqueWeight + commonWeight);
    const expectedOn = (2 * uniqueWeight) / (2 * uniqueWeight + commonWeight);
    assert.ok(Math.abs(uniqueHitsOff / 1000 - expectedOff) < 0.01, `beginner off rate matches base (${uniqueHitsOff}/1000 vs ${expectedOff.toFixed(4)})`);
    assert.ok(Math.abs(uniqueHitsOn / 1000 - expectedOn) < 0.01, `beginner on rate matches 2x unique weight (${uniqueHitsOn}/1000 vs ${expectedOn.toFixed(4)})`);
    assert.ok(uniqueHitsOn > uniqueHitsOff, "2x unique weight strictly increases beginner unique hit rate");
  });
});
