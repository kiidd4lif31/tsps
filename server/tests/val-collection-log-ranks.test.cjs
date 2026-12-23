// Run: node --test tests/val-collection-log-ranks.test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const RealItem = require("../dist/game/model/Item").Item;
const RealGraphic = require("../dist/game/model/Graphic").Graphic;

const Milestones = require("../plugins/achievements/ValCollectionLogMilestones.plugin");
const HiscoresCmd = require("../plugins/commands/HiscoresCommand.plugin");
const customItems = require("../data/definitions/custom-items.json");

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function mockSwitches(t, { milestones, ranks }) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => {
    if (key === Milestones.SWITCH) return milestones;
    if (key === Milestones.RANKS_SWITCH) return ranks;
    return readConfig(key, fallback);
  });
}

function makeMockPlayer(name = "Val") {
  const attrs = new Map();
  const messages = [];
  const graphics = [];
  const journalStrings = [];
  const items = new Array(28).fill(null);
  const bankItems = [];
  const equipItems = new Array(14).fill(null);

  const countIn = (arr, id) => arr.reduce((sum, x) => sum + (x && x.getId() === id ? x.getAmount() : 0), 0);

  const inventory = {
    getItems: () => items,
    getFreeSlots: () => items.filter((x) => !x).length,
    containsNumber: (id) => items.some((x) => x?.getId() === id),
    getAmount: (id) => countIn(items, id),
    addItem(item) {
      if (item.getId() === 995 || item.getId() === 13204) {
        const existing = items.findIndex((x) => x?.getId() === item.getId());
        if (existing >= 0) {
          const prev = items[existing].getAmount();
          items[existing] = new RealItem(item.getId(), prev + item.getAmount());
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

  const bank0 = {
    getAmount: (id) => countIn(bankItems, id),
    canTake: () => true,
    add(item) {
      if (item.getId() === 995 || item.getId() === 13204) {
        const existing = bankItems.findIndex((x) => x?.getId() === item.getId());
        if (existing >= 0) {
          bankItems[existing] = new RealItem(item.getId(), bankItems[existing].getAmount() + item.getAmount());
          return;
        }
      }
      bankItems.push(item);
    },
  };

  const equipment = {
    getItems: () => equipItems,
    contains: (id) => equipItems.some((x) => x?.getId() === id),
  };

  return {
    attrs,
    messages,
    graphics,
    journalStrings,
    items,
    bankItems,
    equipItems,
    getUsername: () => name,
    getDisplayName: () => name,
    isPlayerBot: () => false,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => messages.push(String(m)),
    performGraphic: (g) => graphics.push(g?.getId?.() ?? g),
    getInventory: () => inventory,
    getEquipment: () => equipment,
    getBank: (tab) => (tab === 0 ? bank0 : null),
    getSkillManager: () => ({ getTotalLevel: () => 1500 }),
    getPacketSender: () => ({
      sendConfig() {},
      sendSubInterface() {},
      sendInterfaceFlagsRange() {},
      sendInterfaceScript() {},
      sendInterfaceDisplayState() {},
      sendString(s) { journalStrings.push(String(s)); },
    }),
  };
}

function heldAmount(player, itemId) {
  return (
    player.getInventory().getAmount(itemId) +
    player.getBank(0).getAmount(itemId) +
    player.equipItems.filter((x) => x?.getId() === itemId).length
  );
}

function registerMockPlugin(getSlotsFn, { onlinePlayers = [], broadcasts = [] } = {}) {
  const handlers = new Map();
  const commands = new Map();
  const persisted = [];
  let scheduledFn = null;
  let stopped = false;

  Milestones.register({
    core: {
      Item: RealItem,
      Graphic: RealGraphic,
      Bank: { BANK_SEARCH_TAB_INDEX: 1 },
      World: {
        getPlayers: () =>
          onlinePlayers.length > 0
            ? onlinePlayers
            : [{ sendMessage: (m) => broadcasts.push(m), isPlayerBot: () => true }],
      },
    },
    persistAttribute: (k, d) => persisted.push([k, d]),
    onCustomEvent: (name, fn) => handlers.set(name, fn),
    onPlayerLogin: (fn) => handlers.set("login", fn),
    onPlayerLogout: (fn) => handlers.set("logout", fn),
    onServerShutdown: (fn) => handlers.set("shutdown", fn),
    schedule: (_key, _ticks, fn) => {
      scheduledFn = fn;
      return { stop() { stopped = true; } };
    },
    registerCommand: (name, fn) => commands.set(name, fn),
    emitCustomEvent(name, payload) {
      if (name === "collection-log:slots") payload.count = getSlotsFn(payload.player);
    },
  });

  return {
    handlers,
    commands,
    persisted,
    tickAura: () => scheduledFn?.(),
    isTaskStopped: () => stopped,
  };
}

test("Val:collectionLogRanks switch defaults OFF under node --test and respects explicit booleans", (t) => {
  mockSwitches(t, { milestones: undefined, ranks: undefined });
  assert.equal(Milestones.isEnabled(), false);
  assert.equal(Milestones.isRanksEnabled(), false);

  mockSwitches(t, { milestones: true, ranks: false });
  assert.equal(Milestones.isEnabled(), true);
  assert.equal(Milestones.isRanksEnabled(), false);

  mockSwitches(t, { milestones: false, ranks: true });
  assert.equal(Milestones.isEnabled(), false);
  assert.equal(Milestones.isRanksEnabled(), true);
});

test("all 13 custom cosmetic items (50032..50044) are strictly statless, untradeable, 0 value, and collision-free", () => {
  const allIds = customItems.map((x) => x.id);
  assert.equal(new Set(allIds).size, allIds.length, "no duplicate custom item IDs");

  assert.equal(Milestones.ALL_COSMETIC_ITEM_IDS.length, 13);
  for (const id of Milestones.ALL_COSMETIC_ITEM_IDS) {
    assert.ok(id >= 50032 && id <= 50044, "ID in reserved 50032..50044 range: " + id);
    const def = customItems.find((x) => x.id === id);
    assert.ok(def, "custom item defined: " + id);
    assert.equal(def.objType.isTradable, false);
    assert.equal(def.objType.isUntradable, true);
    assert.equal(def.itemDef.tradeable, false);
    assert.equal(def.itemDef.sellable, false);
    assert.equal(def.itemDef.value, 0);
    assert.equal(def.itemDef.highAlch, 0);
    assert.equal(def.itemDef.lowAlch, 0);
    assert.equal(def.itemDef.dropValue, 0);
    assert.deepEqual(def.itemDef.bonuses, new Array(14).fill(0));
    assert.deepEqual(def.itemDef.requirements, new Array(23).fill(0));
  }
});

test("all 7 rank tiers (10/25/50/100/250/500/1000) award exact gp, boxes, ranks, cosmetics, aura, and broadcasts", (t) => {
  mockSwitches(t, { milestones: true, ranks: true });
  Milestones._test.clearCache();
  let slotCount = 9;
  const broadcasts = [];
  const { handlers } = registerMockPlugin(() => slotCount, { broadcasts });
  const player = makeMockPlayer("RankTester");

  // 9 uniques -> Unranked, nothing claimed
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(9), "Unranked");
  assert.deepEqual(Milestones.getRankRewardsClaimed(player), []);
  assert.equal(heldAmount(player, 995), 0);

  // 10 uniques -> Bronze + 100k gp, no broadcast
  slotCount = 10;
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(10), "Bronze");
  assert.deepEqual(Milestones.getRankRewardsClaimed(player), [10]);
  assert.equal(heldAmount(player, 995), 100_000);
  assert.equal(broadcasts.length, 0);

  // 25 uniques -> Iron + existing 1 box, 1m gp, title, 1 broadcast
  slotCount = 25;
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(25), "Iron");
  assert.equal(heldAmount(player, 50007), 1);
  assert.equal(heldAmount(player, 995), 1_100_000);
  assert.equal(broadcasts.length, 1);

  // 50 uniques -> Steel + Steel cape (50032) + existing 2 boxes, 2.5m gp
  slotCount = 50;
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(50), "Steel");
  assert.equal(heldAmount(player, 50032), 1);
  assert.equal(heldAmount(player, 50007), 3);
  assert.equal(heldAmount(player, 995), 3_600_000);

  // 100 uniques -> Mithril + Mithril outfit (50033..50035) + existing 4 boxes, 5m gp
  slotCount = 100;
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(100), "Mithril");
  for (const id of [50033, 50034, 50035]) assert.equal(heldAmount(player, id), 1);
  assert.equal(heldAmount(player, 50007), 7);
  assert.equal(heldAmount(player, 995), 8_600_000);

  // 250 uniques -> Adamant + Adamant set (50036..50039) + existing 8 boxes, 15m gp
  slotCount = 250;
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(250), "Adamant");
  for (const id of [50036, 50037, 50038, 50039]) assert.equal(heldAmount(player, id), 1);
  assert.equal(heldAmount(player, 50007), 15);
  assert.equal(heldAmount(player, 995), 23_600_000);

  // 500 uniques -> Rune + 50m gp + Glowing Aura ON + broadcast
  const before500Broadcasts = broadcasts.length;
  slotCount = 500;
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(500), "Rune");
  assert.equal(heldAmount(player, 995), 73_600_000);
  assert.equal(Milestones.isAuraEnabled(player), true);
  assert.equal(broadcasts.length, before500Broadcasts + 1);
  assert.match(broadcasts[broadcasts.length - 1], /Rune Rank/);

  // 1000 uniques -> Dragon + 150m gp + Dragon full set (50040..50044) + broadcast
  const before1000Broadcasts = broadcasts.length;
  slotCount = 1000;
  handlers.get("collection-log:slot-filled")({ player });
  assert.equal(Milestones.getRankNameForCount(1000), "Dragon");
  assert.equal(heldAmount(player, 995), 223_600_000);
  for (const id of [50040, 50041, 50042, 50043, 50044]) assert.equal(heldAmount(player, id), 1);
  assert.equal(broadcasts.length, before1000Broadcasts + 1);
  assert.match(broadcasts[broadcasts.length - 1], /Dragon Rank/);
});

test("existing-player migration: [25, 50, 100] already claimed receives Bronze 100k + Steel/Mithril cosmetics and ZERO duplicate gp/boxes", (t) => {
  mockSwitches(t, { milestones: true, ranks: true });
  Milestones._test.clearCache();
  const broadcasts = [];
  const { handlers } = registerMockPlugin(() => 112, { broadcasts });
  const player = makeMockPlayer("ExistingPlayer");

  // Simulate existing player who already claimed 25/50/100 before MAR-169 deployed
  player.setAttribute(Milestones.CLAIMED_ATTRIBUTE, [25, 50, 100]);

  // Next login
  handlers.get("login")({ player });

  // Received Bronze 100k gp ONLY (NO duplicate 1m + 2.5m + 5m gp, NO duplicate boxes!)
  assert.equal(heldAmount(player, 995), 100_000);
  assert.equal(heldAmount(player, 50007), 0);
  assert.equal(broadcasts.length, 0);

  // Received Steel cape (50032) and Mithril outfit (50033..50035)
  assert.equal(heldAmount(player, 50032), 1);
  for (const id of [50033, 50034, 50035]) assert.equal(heldAmount(player, id), 1);
  assert.deepEqual(Milestones.getRankRewardsClaimed(player), [10, 25, 50, 100]);

  // Re-login does NOT double-pay Bronze 100k or cosmetics
  handlers.get("login")({ player });
  assert.equal(heldAmount(player, 995), 100_000);
  assert.equal(heldAmount(player, 50032), 1);
});

test("Platinum token (13204) overflow when inventory and bank coin stacks are at MAX_STACK", (t) => {
  mockSwitches(t, { milestones: true, ranks: true });
  registerMockPlugin(() => 500);
  const player = makeMockPlayer("RichCollector");
  player.getInventory().addItem(new RealItem(995, 2_147_483_647));
  player.getBank(0).add(new RealItem(995, 2_147_483_647));

  const res = Milestones._test.deliverCoins(player, 50_000_000);
  assert.equal(res.tokens, 50_000);
  assert.equal(heldAmount(player, 13204), 50_000);
});

test("reclaim command restores missing unlocked cosmetics without duplicating owned ones", (t) => {
  mockSwitches(t, { milestones: true, ranks: true });
  const { handlers, commands } = registerMockPlugin(() => 100);
  const player = makeMockPlayer("Reclaimer");
  handlers.get("login")({ player });
  assert.equal(heldAmount(player, 50032), 1);
  assert.equal(heldAmount(player, 50033), 1);

  // Simulate destroying Steel cape (50032) and Mithril mitre (50033)
  for (let i = 0; i < player.items.length; i++) {
    if (player.items[i]?.getId() === 50032 || player.items[i]?.getId() === 50033) {
      player.items[i] = null;
    }
  }
  assert.equal(heldAmount(player, 50032), 0);
  assert.equal(heldAmount(player, 50033), 0);

  commands.get("logranks")({ player, parts: ["logranks", "claim"] });
  assert.equal(heldAmount(player, 50032), 1);
  assert.equal(heldAmount(player, 50033), 1);
  assert.equal(heldAmount(player, 50034), 1); // not duplicated!
  assert.equal(heldAmount(player, 50035), 1); // not duplicated!
});

test("Rune (500+) glowing aura pulses graphic 1176, toggles on/off, and cleans up on logout and shutdown", (t) => {
  mockSwitches(t, { milestones: true, ranks: true });
  Milestones._test.clearCache();
  const player = makeMockPlayer("AuraPlayer");
  const { handlers, commands, tickAura, isTaskStopped } = registerMockPlugin(() => 500, { onlinePlayers: [player] });

  // Unlock 500 -> aura auto-enabled
  handlers.get("login")({ player });
  assert.equal(Milestones.isAuraEnabled(player), true);

  // 6 ticks -> pulses graphic 1176 once
  for (let i = 0; i < 6; i++) tickAura();
  assert.ok(player.graphics.includes(Milestones.AURA_GRAPHIC_ID));

  // Toggle off -> clears graphic (-1) and stops pulsing
  const beforeOff = player.graphics.length;
  commands.get("logranks")({ player, parts: ["logranks", "aura", "off"] });
  assert.equal(Milestones.isAuraEnabled(player), false);
  assert.equal(player.graphics[beforeOff], -1);

  const countAfterOff = player.graphics.length;
  for (let i = 0; i < 6; i++) tickAura();
  assert.equal(player.graphics.length, countAfterOff);

  // Toggle on -> resumes pulsing; logout clears graphic (-1); shutdown stops task
  commands.get("logranks")({ player, parts: ["logranks", "aura", "on"] });
  assert.equal(Milestones.isAuraEnabled(player), true);
  handlers.get("logout")({ player });
  assert.equal(player.graphics[player.graphics.length - 1], -1);

  handlers.get("shutdown")();
  assert.equal(isTaskStopped(), true);
});

test("coexistence with ValSkillPrestige titles: existing Prestige title is NOT stomped on clog milestone", (t) => {
  mockSwitches(t, { milestones: true, ranks: true });
  const { handlers } = registerMockPlugin(() => 25);
  const player = makeMockPlayer("PrestigedCollector");
  player.setAttribute(Milestones.LOYALTY_TITLE_ATTRIBUTE, "@or1@the Reborn");

  handlers.get("collection-log:slot-filled")({ player });
  assert.deepEqual(Milestones.getClaimed(player), [25]);
  assert.equal(player.getAttribute(Milestones.LOYALTY_TITLE_ATTRIBUTE), "@or1@the Reborn");
});

test("in-game highscores merges online + offline SQLite saves, sorts by uniques DESC, and displays rank names in Journal 119", (t) => {
  mockSwitches(t, { milestones: true, ranks: true });
  Milestones._test.clearCache();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-clog-lb-"));
  const dbPath = path.join(tmpDir, "players.sqlite");
  try {
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const ins = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const makeItems = (n, qty = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(1000 + i), qty]));
    ins.run("offline_rune", JSON.stringify({ displayName: "OfflineRune", attributes: { "clog.items": makeItems(520, 2) }, skills: { maxLevel: [99] } }), "2026-12-23T05:00:00Z");
    ins.run("offline_steel", JSON.stringify({ displayName: "OfflineSteel", attributes: { "clog.items": makeItems(55, 1) }, skills: { maxLevel: [70] } }), "2026-12-23T05:00:00Z");
    db.close();

    Milestones._test.setDbPath(dbPath);
    const onlineDragon = makeMockPlayer("OnlineDragon");
    onlineDragon.setAttribute("clog.items", makeItems(1005, 1));
    const { commands } = registerMockPlugin((p) => (p === onlineDragon ? 1005 : 0), { onlinePlayers: [onlineDragon] });

    const entries = Milestones.getLeaderboardEntries(10);
    assert.deepEqual(entries.map((e) => [e.name, e.rankName, e.uniqueCount]), [
      ["OnlineDragon", "Dragon", 1005],
      ["OfflineRune", "Rune", 520],
      ["OfflineSteel", "Steel", 55],
    ]);

    commands.get("logranks")({ player: onlineDragon, parts: ["logranks", "top"] });
    const joined = onlineDragon.journalStrings.join("\n");
    assert.match(joined, /Collection Log Highscores/);
    assert.match(joined, /OnlineDragon/);
    assert.match(joined, /Dragon/);
    assert.match(joined, /OfflineRune/);
    assert.match(joined, /Rune/);
  } finally {
    Milestones._test.setDbPath(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("::hiscores clog sends url_open /hiscores/#view=collection-log", () => {
  const opened = [];
  const player = { getPacketSender: () => ({ sendUrlOpen: (u) => opened.push(u) }), sendMessage() {} };
  assert.equal(HiscoresCmd._test.hiscores({ player, parts: ["hiscores", "clog"] }), true);
  assert.deepEqual(opened, ["/hiscores/#view=collection-log"]);
});
