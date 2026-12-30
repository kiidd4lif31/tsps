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

// --- Real PluginManager dispatch (regression: Talk-to/Exchange were registered with the wrong onNpcInteraction signature) ---
const { before } = require("node:test");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { NPC } = require("../dist/game/entity/impl/npc/NPC");
const { Location } = require("../dist/game/model/Location");

let pluginsLoaded = null;
before(async () => {
  pluginsLoaded = PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  await pluginsLoaded;
});

function realPlayer(name) {
  const p = new Player(null);
  p.setUsername(name + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => (..._args) => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  const messages = [];
  p.sendMessage = (m) => messages.push(String(m));
  p.messages = messages;
  return p;
}

function grinderNpc() {
  return new NPC(Grinder.NPC_ID, new Location(3102, 3506, 0));
}

function clickNpc(player, npc, option) {
  const definition = npc.getCurrentDefinition?.(player) ?? npc.getDefinition();
  const clickType = definition.getActions().indexOf(option) + 1;
  return PluginManager.emitNpcInteraction({
    player, npc, definition, npcId: Grinder.NPC_ID, npcIndex: 1, clickType, location: { x: 3102, y: 3506, z: 0 }, handled: false,
  });
}

test("Unique Grinder NPC 50006 is named 'Unique Grinder' with Talk-to and Exchange", async () => {
  await pluginsLoaded;
  const def = grinderNpc().getDefinition();
  assert.equal(def.getName(), "Unique Grinder");
  assert.equal(def.getActions()[0], "Talk-to");
  assert.equal(def.getActions()[2], "Exchange");
});

for (const option of ["Talk-to", "Exchange"]) {
  test(`clicking ${option} on the Unique Grinder through real PluginManager dispatch opens the grinder menu`, async (t) => {
    await pluginsLoaded;
    mockSwitch(t, true);
    const p = realPlayer("grinder");
    assert.equal(clickNpc(p, grinderNpc(), option), true, option + " on Unique Grinder must be handled");
    // The mock api installed by registerPlugin() above records the prompt on player.prompt; the real api
    // stores it in MultiChatboxPrompt.pendingPrompts. Accept either.
    const title = p.prompt?.title ?? MultiChatboxPrompt.pendingPrompts?.get(p)?.title ?? null;
    assert.ok(title && String(title).startsWith("Unique Grinder ("), option + " must open the grinder menu, got: " + JSON.stringify(title));
  });
}

test("using a duplicate unique on the Unique Grinder through real PluginManager item-on-NPC dispatch grinds it", async (t) => {
  await pluginsLoaded;
  mockSwitch(t, true);
  const p = realPlayer("grinduse");
  p.getInventory().addItem(new Item(12004, 1)); // Kraken tentacle, 35 pts
  const npc = grinderNpc();
  const item = p.getInventory().getItems()[0];
  const handled = PluginManager.emitItemOnNpc({
    player: p, target: npc, npcId: Grinder.NPC_ID, targetIndex: 1, item, itemId: 12004, slot: 0, interfaceId: 149, handled: false,
  });
  assert.equal(handled, true, "item-on-NPC on the Unique Grinder must be handled");
  assert.equal(p.getInventory().getAmount(12004), 0, "tentacle consumed");
  assert.equal(Grinder.getPoints(p), 35);
});

test("::grinder through real PluginManager command dispatch reports points", async (t) => {
  await pluginsLoaded;
  mockSwitch(t, true);
  const p = realPlayer("grindcmd");
  assert.equal(PluginManager.emitCommand({ player: p, raw: "grinder", base: "grinder", parts: ["grinder"], handled: false }), true);
  assert.ok(p.messages.some((m) => m.includes("[Unique Grinder]") && m.includes("Points:")), p.messages.join(" | "));
});

test("Unique Grinder targeted crafting: config, KC/points/GP gates, untradeable output, cannot sell to shops or re-grind", () => {
  const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
  const { Item } = require("../dist/game/model/Item");
  assert.deepEqual(validateDeclaration(Grinder.CRAFT_SWITCH, Grinder.config[Grinder.CRAFT_SWITCH]), []);

  PluginManager.getPluginConfig = (k) => (k === Grinder.SWITCH || k === Grinder.CRAFT_SWITCH ? true : undefined);
  Grinder._test.attach({ core: { Item }, emitCustomEvent: () => {} });

  const attrs = { "val:grinderPoints": 1500 };
  const msgs = [];
  const items = [new Item(995, 300_000_000)];
  const inv = {
    getItems: () => items,
    getFreeSlots: () => 28 - items.length,
    getAmount: (id) => items.filter((i) => i && i.getId() === id).reduce((s, i) => s + i.getAmount(), 0),
    delete: (id, amt) => {
      const idx = items.findIndex((i) => i && i.getId() === id);
      if (idx >= 0) {
        items[idx] = new Item(id, items[idx].getAmount() - amt);
        if (items[idx].getAmount() <= 0) items.splice(idx, 1);
      }
    },
    add: (id, amt) => items.push(new Item(id, amt)),
    addItem: (it) => items.push(it),
    refreshItems: () => {},
  };
  const player = {
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    getInventory: () => inv,
    sendMessage: (m) => msgs.push(String(m)),
  };

  // Insufficient KC blocked (Elysian sigil requires 200 Corp KC)
  Grinder._test.setCraftHooks({ getBossKc: () => 50 });
  const lowKc = Grinder.craftUnique(player, "Elysian spirit shield");
  assert.equal(lowKc.ok, false);
  assert.equal(lowKc.reason, "insufficient-kc");

  // Meet 200 KC -> crafts untradeable Elysian sigil for 1000 pts + 200M GP
  Grinder._test.setCraftHooks({ getBossKc: () => 200 });
  const craftedRes = Grinder.craftUnique(player, "Elysian spirit shield");
  assert.equal(craftedRes.ok, true);
  assert.equal(attrs["val:grinderPoints"], 500, "spent 1000 pts");
  assert.equal(inv.getAmount(995), 100_000_000, "spent 200M GP gold sink");
  assert.equal(craftedRes.item.isUntradeable(), true, "crafted item is untradeable");
  assert.equal(craftedRes.item.isSellable(), false, "crafted item cannot be sold to any shop");
  assert.equal(craftedRes.item.isTradeable(), false, "crafted item cannot be traded");

  // Metadata survives banking (Bank.ts uses Item.clone())
  const bankedCopy = craftedRes.item.clone();
  assert.equal(bankedCopy.isUntradeable(), true, "UNTRADEABLE_META survives clone/banking");
  assert.equal(bankedCopy.getMetaValue(Grinder.CRAFTED_META_KEY), true, "crafted meta survives clone/banking");
  assert.equal(bankedCopy.isDropable(), false, "crafted item cannot be dropped/laundered");

  // Real combat-achievements:count KC lookup wiring
  Grinder._test.resetCraftHooks();
  let seenMonster = null;
  Grinder._test.attach({
    core: { Item },
    emitCustomEvent: (name, req) => {
      if (name === "combat-achievements:count") {
        seenMonster = req.monster;
        req.total = 120;
      }
    },
  });
  const bgsRes = Grinder.craftUnique(player, "Bandos godsword");
  assert.equal(seenMonster, "General Graardor", "queries real combat-achievements:count monster key");
  assert.equal(bgsRes.ok, true, "crafts finished Bandos godsword with 120 KC");
  assert.equal(bgsRes.item.getId(), 11804);
  assert.equal(bgsRes.item.isUntradeable(), true);

  // Crafted item CANNOT be ground back into Grinder Points
  const regrind = Grinder.grindAllInInventory(player);
  assert.equal(regrind.ground, 0, "crafted item cannot be ground back for profit");
  Grinder._test.resetCraftHooks();
});
