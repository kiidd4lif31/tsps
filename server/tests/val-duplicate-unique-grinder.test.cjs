// Run: node --test tests/val-duplicate-unique-grinder.test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
CachePipeline.initialize();
const { PluginManager } = require("../dist/plugins/PluginManager");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");

const Grinder = require("../plugins/npcs/ValDuplicateUniqueGrinder.plugin");
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
function mockSwitch(t, value) {
  t.mock.method(PluginManager, "getPluginConfig", (key, fallback) => (key === Grinder.SWITCH ? value : readConfig(key, fallback)));
}

function makeMockPlayer() {
  const attrs = new Map();
  const messages = [];
  const items = new Array(28).fill(null);
  const bankItems = [];
  const inventory = {
    getItems: () => items,
    getFreeSlots: () => items.filter((x) => !x).length,
    addItem(item) {
      const slot = items.findIndex((x) => !x);
      if (slot < 0) return false;
      items[slot] = item;
      return true;
    },
    deleteAtSlot(slot, amt) {
      const it = items[slot];
      if (!it) return;
      const left = (it.getAmount?.() ?? 1) - amt;
      if (left <= 0) items[slot] = null;
      else items[slot] = makeItem(it.getId(), left);
    },
    delete(id, amt) {
      let rem = amt;
      for (let i = 0; i < items.length && rem > 0; i++) {
        if (items[i]?.getId() === id) {
          const take = Math.min(rem, items[i].getAmount());
          this.deleteAtSlot(i, take);
          rem -= take;
        }
      }
    },
    refreshItems() {},
    forceAdd(_p, item) { bankItems.push(item); },
  };
  return {
    attrs,
    messages,
    items,
    bankItems,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => messages.push(m),
    getInventory: () => inventory,
    getBank: () => ({ add: (item) => bankItems.push(item) }),
  };
}

function makeItem(id, amount = 1) {
  return { getId: () => id, getAmount: () => amount };
}

function registerPlugin() {
  const commands = new Map();
  const npcHandlers = [];
  let itemOnNpcHandler = null;
  const saved = [];
  const persisted = [];
  Grinder.register({
    core: {
      CacheDefinitions,
      Item: class { constructor(id, amount) { this._id = id; this._amount = amount; } getId() { return this._id; } getAmount() { return this._amount; } },
    },
    persistAttribute: (k, d) => persisted.push([k, d]),
    onNpcInteraction: (id, opt, fn) => npcHandlers.push({ id, opt, fn }),
    onItemOnNpc: (fn) => { itemOnNpcHandler = fn; },
    registerCommand: (name, fn) => commands.set(name, fn),
    emitCustomEvent: (ev, payload) => saved.push([ev, payload]),
    sendMultiChatboxPrompt: (player, title, ...pairs) => { player.prompt = { title, pairs }; },
  });
  return { commands, npcHandlers, itemOnNpcHandler, saved, persisted };
}

test("switch defaults OFF under node --test and ON when explicitly configured", (t) => {
  mockSwitch(t, undefined);
  assert.equal(Grinder.isEnabled(), false);
  mockSwitch(t, true);
  assert.equal(Grinder.isEnabled(), true);
});

test("NPC 50006 definition and Edgeville spawn (3102, 3506) exist", () => {
  const defs = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/custom-definitions.json"), "utf8"));
  const npc = defs.rows.find((r) => r.kind === "npc" && r.id === 50006);
  assert.ok(npc, "NPC 50006 missing from custom-definitions.json");
  assert.equal(npc.fields.name, "Unique Grinder");

  const spawns = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/npc-spawns-custom.json"), "utf8"));
  const spawn = spawns.find((s) => s.id === 50006);
  assert.ok(spawn, "NPC 50006 missing from npc-spawns-custom.json");
  assert.equal(spawn.x, 3102);
  assert.equal(spawn.y, 3506);
  assert.equal(spawn.level, 0);
});

test("every grindable unique is tradeable in cache and not sold in any coin shop", () => {
  const customShops = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/custom-shops.json"), "utf8"));
  const coinShopItems = new Set();
  for (const s of customShops) {
    const cur = String(s.currency ?? s.currencyId ?? "COINS").toUpperCase();
    if (cur === "COINS" || cur === "995" || cur === "GOLD") {
      for (const it of (s.items || s.originalStock || [])) coinShopItems.add(it.id);
    }
  }
  for (const [id, meta] of Grinder.GRINDABLE_UNIQUES.entries()) {
    const def = CacheDefinitions.getItem(id);
    assert.ok(def, "Missing cache item " + id);
    assert.equal(def.isTradable, true, "Grindable item must be tradeable: " + id + " " + meta.name);
    assert.equal(coinShopItems.has(id), false, "Grindable item must not be in a coin shop: " + id + " " + meta.name);
  }
});

test("grinding eligible uniques, rejecting non-eligible/untradeable items, and buying Boss mystery boxes", (t) => {
  mockSwitch(t, true);
  const { commands, itemOnNpcHandler, persisted } = registerPlugin();
  assert.ok(persisted.some(([k]) => k === Grinder.POINTS_ATTRIBUTE));

  const player = makeMockPlayer();
  // Put 2x Kraken tentacle (35 pts each), 1x Hydra's claw (180 pts), and 1x non-eligible Berserker ring (6737, coin shop)
  player.items[0] = makeItem(12004, 1);
  player.items[1] = makeItem(12004, 1);
  player.items[2] = makeItem(22966, 1);
  player.items[3] = makeItem(6737, 1);
  player.items[4] = makeItem(28285, 1); // Ultor vestige (untradeable)

  // Using non-eligible item on NPC does not consume it
  itemOnNpcHandler({ player, npcId: Grinder.NPC_ID, itemId: 6737, slot: 3 });
  assert.equal(player.items[3].getId(), 6737);
  assert.equal(Grinder.getPoints(player), 0);

  // Using Kraken tentacle on NPC grinds 1 for 35 pts
  itemOnNpcHandler({ player, npcId: Grinder.NPC_ID, itemId: 12004, slot: 0 });
  assert.equal(player.items[0], null);
  assert.equal(Grinder.getPoints(player), 35);

  // ::grinder grind grinds remaining eligible items (12004=35 + 22966=180 = 215 -> total 250), keeps 6737 & 28285
  commands.get("grinder")({ player, parts: ["grinder", "grind"] });
  assert.equal(player.items[1], null);
  assert.equal(player.items[2], null);
  assert.equal(player.items[3].getId(), 6737);
  assert.equal(player.items[4].getId(), 28285);
  assert.equal(Grinder.getPoints(player), 250);

  // Buying 2 boxes fails (needs 500 pts)
  commands.get("grinder")({ player, parts: ["grinder", "buy", "2"] });
  assert.equal(Grinder.getPoints(player), 250);

  // Buying 1 box succeeds -> 0 pts left, 50007 in inventory
  commands.get("grinder")({ player, parts: ["grinder", "buy", "1"] });
  assert.equal(Grinder.getPoints(player), 0);
  assert.ok(player.items.some((it) => it?.getId() === Grinder.BOSS_MYSTERY_BOX_ID));
});
