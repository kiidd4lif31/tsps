// Run: node --test tests/val-skill-prestige.test.cjs
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { DatabaseSync } = require("node:sqlite");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Skill } = require("../dist/game/model/Skill");
const { SkillManager } = require("../dist/game/content/skill/SkillManager");
const { Item } = require("../dist/game/model/Item");
const { Graphic } = require("../dist/game/model/Graphic");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const { Flag } = require("../dist/game/model/Flag");

const Prestige = require("../plugins/world/ValSkillPrestige.plugin");
const Milestones = require("../plugins/achievements/ValCollectionLogMilestones.plugin");

const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) =>
    key === Prestige.SWITCH ? value : readConfig(key, fallback)
  );
}

function makeMockContainer(capacity = 28, stackableIds = new Set([995, 13204])) {
  const slots = new Array(capacity).fill(null);
  return {
    slots,
    capacity: () => capacity,
    getItems: () => slots,
    getFreeSlots: () => slots.filter((x) => !x).length,
    containsNumber: (id) => slots.some((x) => x && x.getId() === id),
    contains: (id) => slots.some((x) => x && x.getId() === id),
    getAmount: (id) => slots.reduce((sum, x) => sum + (x && x.getId() === id ? x.getAmount() : 0), 0),
    getAddableAmount(item) {
      const id = item.getId();
      if (stackableIds.has(id)) {
        const cur = this.getAmount(id);
        return Math.max(0, 2_147_483_647 - cur);
      }
      return this.getFreeSlots();
    },
    canTake(item) {
      const id = item.getId();
      if (stackableIds.has(id)) {
        const cur = this.getAmount(id);
        if (cur > 0) return cur + item.getAmount() <= 2_147_483_647;
        return this.getFreeSlots() > 0;
      }
      return this.getFreeSlots() > 0;
    },
    add(item) {
      return this.addItem(item);
    },
    addItem(item) {
      const id = item.getId();
      const amt = item.getAmount();
      if (stackableIds.has(id)) {
        const idx = slots.findIndex((x) => x && x.getId() === id);
        if (idx >= 0) {
          slots[idx] = new Item(id, slots[idx].getAmount() + amt);
          return true;
        }
      }
      const empty = slots.findIndex((x) => !x);
      if (empty < 0) return false;
      slots[empty] = new Item(id, amt);
      return true;
    },
    setItem(slot, item) {
      slots[slot] = item && item.getId() > 0 ? item : null;
    },
    refreshItems() {},
  };
}

function makeMockPlayer(username = "Val", opts = {}) {
  const attrs = new Map();
  const messages = [];
  const graphics = [];
  const flags = [];
  let snapshots = 0;
  let hitpoints = 99;
  let prayersDeactivated = false;
  const levels = new Map();
  const maxLevels = new Map();
  const xp = new Map();

  for (const s of Skill.values()) {
    const startLvl = s === Skill.HITPOINTS ? 10 : 1;
    levels.set(s, startLvl);
    maxLevels.set(s, startLvl);
    xp.set(s, SkillManager.getExperienceForLevel(startLvl));
  }

  const inventory = makeMockContainer(opts.invCap ?? 28);
  const bank0 = makeMockContainer(opts.bankCap ?? 400);
  const equipment = makeMockContainer(14, new Set());
  const journalLines = [];

  const skillManager = {
    getMaxLevel: (s) => maxLevels.get(s) ?? 1,
    getCurrentLevel: (s) => levels.get(s) ?? 1,
    getExperience: (s) => xp.get(s) ?? 0,
    setExperiences(s, v) { xp.set(s, v); return this; },
    setMaxLevels(s, v) { maxLevels.set(s, v); return this; },
    setCurrentLevel(s, v) { levels.set(s, v); return this; },
    updateSkill() {},
  };

  let lastDialogue = null;

  const player = {
    attrs,
    messages,
    graphics,
    flags,
    journalLines,
    get snapshots() { return snapshots; },
    get currentHp() { return hitpoints; },
    get prayersDeactivated() { return prayersDeactivated; },
    get lastDialogue() { return lastDialogue; },
    isPlayer: () => true,
    isPlayerBot: () => false,
    getUsername: () => username,
    getDisplayName: () => username,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => messages.push(m),
    getSkillManager: () => skillManager,
    getInventory: () => inventory,
    getEquipment: () => equipment,
    getBank: (tab = 0) => (tab === 0 ? bank0 : null),
    setHitpoints: (hp) => { hitpoints = hp; },
    performGraphic: (g) => graphics.push(g.getId ? g.getId() : g.id),
    getCombat: () => ({ inCombat: () => Boolean(opts.inCombat) }),
    getWildernessLevel: () => Number(opts.wildyLevel ?? 0),
    getUpdateFlag: () => ({ flag: (f) => flags.push(f) }),
    getPacketSender: () => ({
      sendSkillsSnapshot: () => { snapshots++; },
      sendInterfaceRemoval: () => {},
      sendSubInterface: () => {},
      sendConfig: () => {},
      sendInterfaceFlagsRange: () => {},
      sendInterfaceScript: () => {},
      sendInterfaceDisplayState: () => {},
      sendString: (text) => journalLines.push(text),
    }),
    getDialogueManager: () => ({
      startDialogues: (chain) => { lastDialogue = chain; },
    }),
    _setPrayerDeactivated: () => { prayersDeactivated = true; },
  };
  return player;
}

function makeFakeItem(id, name, reqs = {}) {
  return {
    getId: () => id,
    getAmount: () => 1,
    getDefinition: () => ({
      getName: () => name,
      isStackable: () => false,
      _reqs: reqs,
    }),
  };
}

function setupPlugin(onlinePlayers = [], broadcasts = []) {
  Prestige._test.clearCache();
  Prestige._test.setDbPath("");
  const commands = new Map();
  const persisted = [];
  const events = new Map();
  const coreMock = {
    Skill,
    SkillManager,
    Item,
    Graphic,
    Equipment,
    Flag,
    Bank: { BANK_SEARCH_TAB_INDEX: 1 },
    World: {
      getPlayers: () => ({
        forEach(fn) {
          for (const p of onlinePlayers) fn(p);
          if (broadcasts) {
            fn({ sendMessage: (m) => broadcasts.push(m), isPlayerBot: () => true });
          }
        },
      }),
    },
    PrayerHandler: {
      deactivatePrayers: (p) => p._setPrayerDeactivated?.(),
    },
    BonusManager: { update: () => {} },
    WeaponInterfaceManager: { assign: () => {} },
    EquipmentRequirements: {
      meets(view, def) {
        const reqs = def?._reqs;
        if (!reqs) return true;
        for (const [skill, needed] of Object.entries(reqs)) {
          const s = Prestige.resolveSkill(skill);
          if (s && view.getSkillManager().getMaxLevel(s) < needed) return false;
        }
        return true;
      },
    },
    PluginManager: { emitCanUnequip: () => true },
    AreaManager: { inWilderness: (p) => (p.getWildernessLevel?.() ?? 0) > 0 },
  };
  const pluginApi = {
    core: coreMock,
    persistAttribute: (k, d) => persisted.push([k, d]),
    onPlayerLogin: (fn) => events.set("login", fn),
    onPlayerLogout: (fn) => events.set("logout", fn),
    onItemUnequipped: (fn) => events.set("unequip", fn),
    onServerShutdown: (fn) => events.set("shutdown", fn),
    schedule: (_k, _t, fn) => { events.set("glowTick", fn); return { stop() {} }; },
    registerCommand: (name, fn) => commands.set(name, fn),
    emitCustomEvent: () => {},
  };
  Prestige.register(pluginApi);
  return { commands, persisted, events, coreMock };
}

test("switch defaults OFF under node --test, ON outside, explicit boolean override wins", (t) => {
  mockSwitch(t, undefined);
  assert.equal(Prestige.isEnabled(), false);

  const prev = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.equal(Prestige.isEnabled(), true);
  } finally {
    if (prev !== undefined) process.env.NODE_TEST_CONTEXT = prev;
  }

  mockSwitch(t, true);
  assert.equal(Prestige.isEnabled(), true);
  mockSwitch(t, false);
  assert.equal(Prestige.isEnabled(), false);
});

test("custom-items.json Prestige cosmetics (50014..50031) have zero collisions and are strictly statless", () => {
  const rows = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-items.json"), "utf8")
  );
  const seen = new Set();
  for (const row of rows) {
    assert.equal(seen.has(row.id), false, "Duplicate custom item id " + row.id);
    seen.add(row.id);
  }
  for (const id of Prestige.ALL_PRESTIGE_COSMETIC_IDS) {
    const row = rows.find((r) => r.id === id);
    assert.ok(row, "Missing Prestige custom item " + id);
    assert.equal(row.objType.isTradable, false, "Item " + id + " must be untradeable");
    assert.equal(row.itemDef.tradeable, false, "Item " + id + " itemDef.tradeable must be false");
    assert.equal(row.itemDef.sellable, false, "Item " + id + " itemDef.sellable must be false");
    assert.equal(row.itemDef.value, 0, "Item " + id + " value must be 0");
    assert.equal(row.itemDef.highAlch, 0, "Item " + id + " highAlch must be 0");
    assert.equal(row.itemDef.lowAlch, 0, "Item " + id + " lowAlch must be 0");
    assert.ok(row.itemDef.bonuses.every((b) => b === 0), "Item " + id + " must have all-zero bonuses");
    assert.ok(row.itemDef.requirements.every((r) => r === 0), "Item " + id + " must have all-zero requirements");
    if (row.objType.recolorFrom) {
      assert.equal(row.objType.recolorFrom.length, row.objType.recolorTo.length, "recolor lengths must match for " + id);
    }
  }
});

test("rejects below 99, requires explicit confirmation, and blocks above 5 stars", (t) => {
  mockSwitch(t, true);
  const player = makeMockPlayer("Val");
  const { commands } = setupPlugin([player]);

  // Below 99 rejected
  player.getSkillManager().setMaxLevels(Skill.WOODCUTTING, 98, false);
  commands.get("prestige")({ player, parts: ["prestige", "woodcutting"] });
  assert.equal(Prestige.getSkillStars(player, Skill.WOODCUTTING), 0);
  assert.match(player.messages.at(-1), /need level 99/i);

  // Confirm without prior prompt rejected
  player.getSkillManager().setMaxLevels(Skill.WOODCUTTING, 99, false);
  player.getSkillManager().setExperiences(Skill.WOODCUTTING, 13_034_431, false);
  commands.get("prestige")({ player, parts: ["prestige", "confirm", "woodcutting"] });
  assert.equal(Prestige.getSkillStars(player, Skill.WOODCUTTING), 0);
  assert.equal(player.getSkillManager().getMaxLevel(Skill.WOODCUTTING), 99);

  // Prompt alone does NOT reset
  commands.get("prestige")({ player, parts: ["prestige", "woodcutting"] });
  assert.equal(player.getSkillManager().getMaxLevel(Skill.WOODCUTTING), 99);
  assert.equal(Prestige.getSkillStars(player, Skill.WOODCUTTING), 0);

  // Confirm resets to level 1 (0 XP) and grants ★1
  commands.get("prestige")({ player, parts: ["prestige", "confirm", "woodcutting"] });
  assert.equal(Prestige.getSkillStars(player, Skill.WOODCUTTING), 1);
  assert.equal(player.getSkillManager().getMaxLevel(Skill.WOODCUTTING), 1);
  assert.equal(player.getSkillManager().getExperience(Skill.WOODCUTTING), 0);

  // Max 5 stars enforced
  const state = Prestige.getState(player);
  state.stars.woodcutting = 5;
  player.setAttribute(Prestige.PRESTIGE_ATTRIBUTE, state);
  player.getSkillManager().setMaxLevels(Skill.WOODCUTTING, 99, false);
  commands.get("prestige")({ player, parts: ["prestige", "woodcutting"] });
  assert.match(player.messages.at(-1), /maximum 5 prestige stars/i);
});

test("non-combat stars 1..5 pay full gold/boxes, capes I..V, star-3 outfit, star-4 glow, star-5 title + broadcast", (t) => {
  mockSwitch(t, true);
  const broadcasts = [];
  const player = makeMockPlayer("Val");
  const { commands } = setupPlugin([player], broadcasts);

  const expectedCoins = [10_000_000, 20_000_000, 30_000_000, 40_000_000, 50_000_000];
  const expectedBoxes = [0, 1, 2, 3, 5];
  let totalCoins = 0;
  let totalBoxes = 0;

  for (let star = 1; star <= 5; star++) {
    player.getSkillManager().setMaxLevels(Skill.MINING, 99, false);
    player.getSkillManager().setExperiences(Skill.MINING, 13_034_431, false);
    commands.get("prestige")({ player, parts: ["prestige", "mining"] });
    commands.get("prestige")({ player, parts: ["prestige", "confirm", "mining"] });

    totalCoins += expectedCoins[star - 1];
    totalBoxes += expectedBoxes[star - 1];
    assert.equal(Prestige.getSkillStars(player, Skill.MINING), star);
    assert.equal(player.getInventory().getAmount(995) + player.getBank(0).getAmount(995), totalCoins);
    assert.equal(player.getInventory().getAmount(50007) + player.getBank(0).getAmount(50007), totalBoxes);

    const capeId = Prestige.PRESTIGE_CAPES[star - 1].id;
    assert.equal(player.getInventory().getAmount(capeId) + player.getBank(0).getAmount(capeId), 1);

    if (star === 3) {
      for (const pieceId of Prestige.PRESTIGE_OUTFITS.prospector.items) {
        assert.equal(player.getInventory().getAmount(pieceId) + player.getBank(0).getAmount(pieceId), 1);
      }
    }
  }

  // Star 5 broadcast + Grandmaster Miner & the Reborn titles unlocked
  assert.equal(broadcasts.length, 1);
  assert.match(broadcasts[0], /★5 Mining/);
  assert.match(broadcasts[0], /Grandmaster Miner/);
  const titles = Prestige.getUnlockedTitles(player).map((x) => x.plain);
  assert.ok(titles.includes("the Reborn"));
  assert.ok(titles.includes("Grandmaster Miner"));
});

test("combat skills pay HALF gold and HALF boxes (Math.ceil), and Hitpoints resets to level 10 (1,154 XP)", (t) => {
  mockSwitch(t, true);
  const player = makeMockPlayer("Val");
  const { commands } = setupPlugin([player]);

  const expectedCoins = [5_000_000, 10_000_000, 15_000_000, 20_000_000, 25_000_000];
  const expectedBoxes = [0, 1, 1, 2, 3];
  let totalCoins = 0;
  let totalBoxes = 0;

  for (let star = 1; star <= 5; star++) {
    player.getSkillManager().setMaxLevels(Skill.HITPOINTS, 99, false);
    player.getSkillManager().setExperiences(Skill.HITPOINTS, 13_034_431, false);
    commands.get("prestige")({ player, parts: ["prestige", "hp"] });
    commands.get("prestige")({ player, parts: ["prestige", "confirm", "hp"] });

    totalCoins += expectedCoins[star - 1];
    totalBoxes += expectedBoxes[star - 1];
    assert.equal(player.getSkillManager().getMaxLevel(Skill.HITPOINTS), 10);
    assert.equal(player.getSkillManager().getExperience(Skill.HITPOINTS), 1154);
    assert.equal(player.currentHp, 10);
    assert.equal(player.getInventory().getAmount(995) + player.getBank(0).getAmount(995), totalCoins);
    assert.equal(player.getInventory().getAmount(50007) + player.getBank(0).getAmount(50007), totalBoxes);
  }

  // Star 3 combat awards Prestige Mystic outfit
  for (const pieceId of Prestige.PRESTIGE_OUTFITS.mystic.items) {
    assert.equal(player.getInventory().getAmount(pieceId) + player.getBank(0).getAmount(pieceId), 1);
  }
});

test("bank overflow and Platinum token overflow guarantee zero item loss", (t) => {
  mockSwitch(t, true);
  const player = makeMockPlayer("Val");
  setupPlugin([player]);

  // Fill inventory and bank coins to MAX_STACK - 500_000 each
  const nearMax = 2_147_483_647 - 500_000;
  player.getInventory().addItem(new Item(995, nearMax));
  player.getBank(0).addItem(new Item(995, nearMax));

  const res = Prestige._test.deliverCoins(player, 10_000_000);
  assert.equal(res.inventory, 500_000);
  assert.equal(res.bank, 500_000);
  assert.equal(res.tokens, 9_000); // remaining 9,000,000 gp -> 9,000 Platinum tokens (13204)
  assert.equal(player.getInventory().getAmount(13204) + player.getBank(0).getAmount(13204), 9_000);
});

test("equipped gear with lost skill req unequipped to inv/bank; aborts cleanly if both full", (t) => {
  mockSwitch(t, true);
  const player = makeMockPlayer("Val", { invCap: 1, bankCap: 0 });
  const { commands } = setupPlugin([player]);

  player.getSkillManager().setMaxLevels(Skill.ATTACK, 99, false);
  player.getSkillManager().setExperiences(Skill.ATTACK, 13_034_431, false);
  const whip = makeFakeItem(4151, "Abyssal whip", { attack: 70 });
  player.getEquipment().setItem(Equipment.WEAPON_SLOT, whip);

  // Fill the 1 inventory slot (and bank cap is 0) -> must abort cleanly before touching XP
  player.getInventory().addItem(new Item(385, 1));
  commands.get("prestige")({ player, parts: ["prestige", "attack"] });
  assert.match(player.messages.at(-1), /inventory and bank are full/i);
  assert.equal(player.getSkillManager().getMaxLevel(Skill.ATTACK), 99);
  assert.equal(Prestige.getSkillStars(player, Skill.ATTACK), 0);

  // Make room in inventory -> unequip succeeds and resets Attack to 1
  player.getInventory().slots[0] = null;
  commands.get("prestige")({ player, parts: ["prestige", "attack"] });
  commands.get("prestige")({ player, parts: ["prestige", "confirm", "attack"] });
  assert.equal(player.getSkillManager().getMaxLevel(Skill.ATTACK), 1);
  assert.equal(player.getEquipment().getItems()[Equipment.WEAPON_SLOT], null);
  assert.equal(player.getInventory().getAmount(4151), 1);
});

test("preserves quests, diaries, collection log, and coexists cleanly with ValCollectionLogMilestones titles", (t) => {
  mockSwitch(t, true);
  const player = makeMockPlayer("Val");
  const { commands } = setupPlugin([player]);

  // Seed non-prestige history & Collection Log milestones
  player.setAttribute("quests:completed", ["dragon_slayer", "monkey_madness"]);
  player.setAttribute("diaries:completed", ["varrock_elite"]);
  player.setAttribute("clog.items", { 4151: 3, 11832: 1 });
  player.setAttribute(Milestones.CLAIMED_ATTRIBUTE, [25, 50]);

  // Prestige Sailing (verify 24th skill works!)
  player.getSkillManager().setMaxLevels(Skill.SAILING, 99, false);
  player.getSkillManager().setExperiences(Skill.SAILING, 13_034_431, false);
  commands.get("prestige")({ player, parts: ["prestige", "sailing"] });
  commands.get("prestige")({ player, parts: ["prestige", "confirm", "sailing"] });

  assert.deepEqual(player.getAttribute("quests:completed"), ["dragon_slayer", "monkey_madness"]);
  assert.deepEqual(player.getAttribute("diaries:completed"), ["varrock_elite"]);
  assert.deepEqual(player.getAttribute("clog.items"), { 4151: 3, 11832: 1 });
  assert.deepEqual(player.getAttribute(Milestones.CLAIMED_ATTRIBUTE), [25, 50]);

  // Both Prestige ("the Reborn") and Collection Log ("Collector", "Log Hunter") titles appear
  const unlocked = Prestige.getUnlockedTitles(player).map((x) => x.plain);
  assert.ok(unlocked.includes("the Reborn"));
  assert.ok(unlocked.includes("Collector"));
  assert.ok(unlocked.includes("Log Hunter"));

  // Equip Collection Log title, then Prestige title, then clear
  assert.equal(Prestige.equipTitle(player, "Log Hunter"), true);
  assert.equal(player.getAttribute("loyalty:title"), "@cya@Log Hunter");
  assert.match(Prestige.formatChatDisplayName(player), /[★1].*Log Hunter.*Val/);

  assert.equal(Prestige.equipTitle(player, "the Reborn"), true);
  assert.equal(player.getAttribute("loyalty:title"), "@yel@the Reborn");

  assert.equal(Prestige.equipTitle(player, "off"), true);
  assert.equal(player.getAttribute("loyalty:title"), "");
});

test("star-4 cape glow toggles cleanly, pulses only when wearing a Prestige cape, and clears on unequip/off", (t) => {
  mockSwitch(t, true);
  const player = makeMockPlayer("Val");
  const { commands, events } = setupPlugin([player]);

  // Locked before star 4
  assert.equal(Prestige.toggleGlow(player, "on"), false);

  // Grant star 4 state
  player.setAttribute(Prestige.PRESTIGE_ATTRIBUTE, {
    stars: { mining: 4 },
    glowEnabled: true,
  });

  // Not wearing prestige cape -> no glow graphic
  for (let i = 0; i < 6; i++) events.get("glowTick")();
  assert.equal(player.graphics.length, 0);

  // Equip Prestige cape (IV) -> pulses graphic 1177 on 6th tick
  player.getEquipment().setItem(Equipment.CAPE_SLOT, new Item(50017, 1));
  for (let i = 0; i < 6; i++) events.get("glowTick")();
  assert.ok(player.graphics.includes(Prestige.GLOW_GRAPHIC_ID));

  // Toggle off -> clears with Graphic(-1)
  commands.get("prestige")({ player, parts: ["prestige", "glow", "off"] });
  assert.equal(player.graphics.at(-1), -1);

  // Unequip clears graphic too
  commands.get("prestige")({ player, parts: ["prestige", "glow", "on"] });
  events.get("unequip")({ player, itemId: 50017 });
  assert.equal(player.graphics.at(-1), -1);
});

test("::prestige claim re-claims missing cosmetics without duplicating owned ones", (t) => {
  mockSwitch(t, true);
  const player = makeMockPlayer("Val");
  setupPlugin([player]);

  player.setAttribute(Prestige.PRESTIGE_ATTRIBUTE, {
    stars: { agility: 3 },
    unlockedOutfits: ["agile"],
  });

  // Claim all 3 capes + 5 agile pieces = 8 items
  const claimed1 = Prestige.claimCosmetics(player);
  assert.equal(claimed1, 8);
  // Claiming again yields 0 duplicates
  const claimed2 = Prestige.claimCosmetics(player);
  assert.equal(claimed2, 0);
});

test("5 stars in every skill unlocks 'the Eternal' title + broadcast", (t) => {
  mockSwitch(t, true);
  const broadcasts = [];
  const player = makeMockPlayer("Val");
  const { commands } = setupPlugin([player], broadcasts);

  // Pre-seed 23 skills at 5★ and 24th (Sailing) at 4★
  const stars = {};
  for (const s of Skill.values()) {
    const k = s.getName().toLowerCase();
    stars[k] = s === Skill.SAILING ? 4 : 5;
  }
  player.setAttribute(Prestige.PRESTIGE_ATTRIBUTE, { stars });
  player.getSkillManager().setMaxLevels(Skill.SAILING, 99, false);
  player.getSkillManager().setExperiences(Skill.SAILING, 13_034_431, false);

  commands.get("prestige")({ player, parts: ["prestige", "sailing"] });
  commands.get("prestige")({ player, parts: ["prestige", "confirm", "sailing"] });

  const unlocked = Prestige.getUnlockedTitles(player).map((x) => x.plain);
  assert.ok(unlocked.includes("the Eternal"));
  assert.ok(broadcasts.some((b) => b.includes("the Eternal")));
});

test("Prestige Leaderboard handles 0 players gracefully, sorts correctly, and reads persisted SQLite saves", (t) => {
  mockSwitch(t, true);
  const viewer = makeMockPlayer("Viewer");
  const { commands } = setupPlugin([viewer]);

  // Graceful empty state
  commands.get("prestige")({ player: viewer, parts: ["prestige", "top"] });
  assert.ok(viewer.journalLines.some((l) => /No players have prestiged/i.test(l)));

  // Create temp SQLite player_saves DB with 3 offline players
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "val-prestige-lb-"));
  const dbPath = path.join(tmpDir, "players.sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT)");
    const ins = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    ins.run("alice", JSON.stringify({
      displayName: "Alice",
      attributes: {
        "val:skillPrestige": {
          stars: { mining: 5, woodcutting: 5 },
          lifetimeXp: { mining: 65_000_000, woodcutting: 65_000_000 },
          lastPrestigeAt: 2000,
        },
      },
    }), "2026-12-23T01:00:00Z");
    ins.run("bob", JSON.stringify({
      displayName: "Bob",
      attributes: {
        "val:skillPrestige": {
          stars: { mining: 5, fishing: 3, cooking: 2 }, // 10 stars, 1x 5★ (loses tiebreak to Alice's 2x 5★)
          lifetimeXp: { mining: 70_000_000, fishing: 40_000_000, cooking: 26_000_000 },
          lastPrestigeAt: 1000,
        },
      },
    }), "2026-12-23T01:00:00Z");
    ins.run("charlie", JSON.stringify({
      displayName: "Charlie",
      attributes: {
        "val:skillPrestige": {
          stars: { slayer: 5, mining: 5, agility: 5 }, // 15 stars -> #1
          lifetimeXp: { slayer: 65_000_000, mining: 65_000_000, agility: 65_000_000 },
          lastPrestigeAt: 3000,
        },
      },
    }), "2026-12-23T01:00:00Z");
  } finally {
    db.close();
  }

  try {
    Prestige._test.setDbPath(dbPath);
    const entries = Prestige.getLeaderboardEntries(10);
    assert.deepEqual(entries.map((e) => e.name), ["Charlie", "Alice", "Bob"]);
    assert.equal(entries[0].totalStars, 15);
    assert.equal(entries[1].fiveStarCount, 2);
    assert.equal(entries[2].fiveStarCount, 1);

    viewer.journalLines.length = 0;
    commands.get("prestigelb")({ player: viewer, parts: ["prestigelb"] });
    assert.ok(viewer.journalLines.some((l) => l.includes("Charlie") && l.includes("★15")));
  } finally {
    Prestige._test.setDbPath("");
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
