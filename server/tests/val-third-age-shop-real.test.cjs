// Run after a server build: node --test tests/val-third-age-shop-real.test.cjs
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { NpcInteractionDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcInteractionDefinitionLoader");
const { NpcInteractionManager } = require("../dist/game/entity/impl/npc/NpcInteractionManager");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");

const Clues = require("../plugins/treasuretrails/ValClueUpgrades.plugin");
const Buyback = require("../plugins/world/ValShopExpansionsAndBuyback.plugin");
const BossShop = require("../plugins/world/ValBossRewardShop.plugin");
const Caskets = require("../plugins/treasuretrails/trails/Caskets.TreasureTrails");
const Runtime = require("../plugins/treasuretrails/trails/Runtime.TreasureTrails");
const { TIERS } = require("../plugins/treasuretrails/trails/Tiers.TreasureTrails");
const Rolls = require("../plugins/treasuretrails/Rolls.RewardCaskets");
const OpenAll = require("../plugins/items/ValOpenAllBoxes.plugin");
const TABLES = require("../data/definitions/clue-caskets.json").tables;

const PT = 13204, COINS = 995, SHOP = 47;
const originalConfig = PM.getPluginConfig;
const config = new Map();

before(async () => {
  PM.getPluginConfig = (key, fallback) => config.has(key) ? config.get(key) : originalConfig.call(PM, key, fallback);
  config.set(Clues.SWITCH, true);
  config.set(Buyback._test.SWITCH, true);
  config.set(BossShop.SWITCH, true);
  config.set(OpenAll.SWITCH, true);
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true);
  new NpcInteractionDefinitionLoader().load();
  ShopManager.initialize();
  RegionManager.init?.();
});
after(() => { PM.getPluginConfig = originalConfig; });

let serial = 0;
function player(tokens = 0, coins = 0) {
  const p = new Player(null);
  p.setUsername("thirdage" + (++serial));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  if (tokens) p.getInventory().adds(PT, tokens);
  if (coins) p.getInventory().adds(COINS, coins);
  return p;
}
function openPete(p) {
  const actions = NpcDefinition.forId(50004).getActions();
  const trade = actions.indexOf("Trade") + 1;
  assert.equal(trade, 3);
  assert.equal(NpcInteractionManager.handle(p, { getContentId: () => 50004, getId: () => 50004 }, 0, trade), true);
  const shop = ShopManager.getOpenShop(p);
  assert.ok(shop, p.messages.join(" | "));
  return shop;
}
function buy(p, id) {
  const stock = ShopManager.getOpenShop(p).stock;
  const slot = stock.findIndex((entry) => entry.itemId === id);
  assert.ok(slot >= 0, "displayed item " + id);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: id,
  });
}
function sell(p, id) {
  const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === id);
  assert.ok(slot >= 0, "held item " + id);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: id,
  });
}
function act(p, id, option) {
  const inv = p.getInventory();
  const slot = inv.getItems().findIndex((item) => item && item.getId() === id && item.getAmount() > 0);
  assert.ok(slot >= 0, "held item " + id);
  const actions = CacheDefinitions.getItem(id)?.inventoryActions ?? [];
  const clickType = actions.indexOf(option) + 1;
  assert.ok(clickType > 0, id + " has " + option + ": " + JSON.stringify(actions));
  return PM.emitItemAction({ player: p, item: inv.getItems()[slot], itemId: id, slot, clickType, option, handled: false });
}
function command(p, name) {
  return PM.emitCommand({ player: p, raw: name, base: name, parts: [name], handled: false });
}
function move(p, x, y, z = 0) {
  const loc = p.getLocation();
  loc.setX(x); loc.setY(y); loc.setZ(z);
}

test("Party Pete's Trade opens shop 47 with all 24 3rd Age items after the six partyhats", () => {
  const p = player();
  const shop = openPete(p);
  assert.equal(shop.name, "Partyhat Shop");
  assert.equal(shop.stock.length, 30);
  assert.deepEqual(shop.stock.slice(0, 6).map((e) => e.itemId), [1044, 1040, 1046, 1038, 1048, 1042]);
  for (const [name, id, price] of Clues.THIRD_AGE_SHOP_PRICES) {
    assert.equal(ItemDefinition.forId(id).getName(), name);
    const row = shop.stock.find((e) => e.itemId === id);
    assert.ok(row, name);
    assert.equal(row.price, price, name);
    assert.equal(row.amount, 2000000000, name);
  }
  assert.equal(Clues.THIRD_AGE_SHOP_PRICES.filter((r) => r[2] === 3500000).length, 16);
  assert.equal(Clues.THIRD_AGE_SHOP_PRICES.filter((r) => r[2] === 4000000).length, 8);
  openPete(p);
  assert.equal(ShopManager.getOpenShop(p).stock.length, 30, "reopening does not duplicate stock");

  ShopManager.reload();
  assert.equal(openPete(p).stock.length, 30, "stock returns after a shop reload");
});

test("every 3rd Age item costs its platinum price and sells back for 100 fewer tokens", () => {
  for (const [name, id, price] of Clues.THIRD_AGE_SHOP_PRICES) {
    const p = player(price + 7, 5000);
    openPete(p);
    buy(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, name + ": " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(PT), 7, name);
    assert.equal(p.getInventory().getAmount(COINS), 5000);

    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 0, "sold " + name + ": " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(PT), 7 + price - 100, name + " buyback");

    const note = ItemDefinition.forId(id).getNoteId();
    if (Number.isInteger(note) && note > 0 && ItemDefinition.forId(note)?.isNoted()) {
      p.getInventory().adds(note, 1);
      sell(p, note);
      assert.equal(p.getInventory().getAmount(note), 0, "noted " + name + ": " + p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(PT), 7 + 2 * (price - 100));
    }

    const poor = player(price - 1, 2000000000);
    openPete(poor);
    buy(poor, id);
    assert.equal(poor.getInventory().getAmount(id), 0, name + " refused");
    assert.equal(poor.getInventory().getAmount(PT), price - 1);
    assert.equal(poor.getInventory().getAmount(COINS), 2000000000);
  }
  const p = player();
  p.getInventory().adds(1044, 1);
  openPete(p);
  sell(p, 1044);
  assert.equal(p.getInventory().getAmount(PT), 2999900, "partyhat buyback unchanged");
});

test("no other shop buys 3rd Age items, so there is no resale profit loop", () => {
  let checked = 0;
  for (const [shopId, shop] of ShopManager.shopsById) {
    if (shopId === SHOP) continue;
    for (const [name, id, price] of Clues.THIRD_AGE_SHOP_PRICES) {
      const p = player();
      p.getInventory().adds(id, 1);
      if (!ShopManager.open(p, shopId, true) || !ShopManager.getOpenShop(p)) break;
      sell(p, id);
      checked++;
      const remaining = p.getInventory().getAmount(id);
      let value = 0;
      for (const held of p.getInventory().getItems()) {
        if (!held || held.getId() < 0 || held.getAmount() <= 0 || held.getId() === id) continue;
        if (held.getId() === COINS) value += held.getAmount();
        else if (held.getId() === PT) value += held.getAmount() * 1000;
        else value += held.getAmount() * Math.max(0, ItemDefinition.forId(held.getId())?.getValue?.() ?? 0);
      }
      assert.ok(value < price * 1000, name + " shop " + shopId + " paid " + value);
      assert.equal(remaining, 1, name + " accepted by shop " + shopId + " " + shop.definition.getName());
      ShopManager.close(p);
      break; // one representative item per other shop; explicit checks below cover all items in key shops
    }
  }
  assert.ok(checked > 0);
  for (const shopId of [0, 1, 40, 41, 42, 43, 44, 45, 46, 48]) {
    if (!ShopManager.hasShop(shopId)) continue;
    const p = player();
    for (const [name, id] of Clues.THIRD_AGE_SHOP_PRICES) {
      p.getInventory().adds(id, 1);
      ShopManager.open(p, shopId, true);
      sell(p, id);
      assert.equal(p.getInventory().getAmount(id), 1, name + " shop " + shopId);
      p.getInventory().deleteAtSlot(p.getInventory().getItems().findIndex((e) => e?.getId() === id), 1);
    }
  }
});

function controlledRandom(value, fn) {
  const original = Math.random;
  Math.random = () => value;
  try { return fn(); } finally { Math.random = original; }
}

test("normal, Entrana and Mimic clue rolls remove 3rd Age and boost Master gilded and rare rewards", () => {
  const p = player();
  for (const [tierName, table] of Object.entries(TABLES)) {
    const tier = TIERS.find((t) => t.name === tierName);
    for (const entrana of [false, true]) {
      const base = entrana ? Caskets.entranaTable(table) : table;
      const prepared = Clues.prepareTable(tierName, base);
      const booster = prepared.multiplier;
      let expectedTotal = 0;
      for (const row of prepared.table.entries) {
        for (const item of Array.isArray(row.items) ? row.items : [row]) {
          assert.equal(Clues.THIRD_AGE_IDS.has(item.item_id), false, tierName);
        }
        const want = tierName === "master" && Clues.isGildedOrMasterRare(row) ? 1.5 : 1;
        assert.equal(booster(row), want, tierName + " " + row.name);
        expectedTotal += row.weight * want;
      }
      // Sweep every expected outcome through the actual casket roll.
      let offset = 0;
      const samples = [];
      for (const row of prepared.table.entries) {
        const weight = row.weight * booster(row);
        samples.push({ at: (offset + weight / 2) / expectedTotal, row });
        offset += weight;
      }
      for (const sample of samples) {
        const drops = Caskets.roll(tier, { entrana, rolls: 1, player: p, random: () => sample.at });
        const first = (Array.isArray(sample.row.items) ? sample.row.items : [sample.row])[0];
        assert.equal(drops[0].itemId, first.item_id, tierName + " outcome");
      }
    }
    // The Mimic uses the shared reward-casket service.
    for (let i = 0; i < 200; i++) {
      const request = { player: p, tier: tierName, rolls: 1, drops: null, handled: false, error: null };
      controlledRandom((i + 0.5) / 200, () => PM.emitCustomEvent("treasure-trails:roll-casket", request));
      assert.equal(request.error, null);
      assert.equal(request.handled, true);
      assert.ok(request.drops.every((d) => !Clues.THIRD_AGE_IDS.has(d.itemId)));
    }
  }
  // Directly select the exact original positions of 3rd Age entries in Mimic rolls too.
  for (const tierName of ["hard", "elite", "master"]) {
    let offset = 0;
    for (const row of TABLES[tierName].entries) {
      const at = (offset + row.weight / 2) / TABLES[tierName].out_of;
      offset += row.weight;
      if (!Clues.THIRD_AGE_IDS.has(row.item_id)) continue;
      const drops = Rolls.roll(tierName, 1, () => at);
      assert.ok(drops.every((d) => !Clues.THIRD_AGE_IDS.has(d.itemId)));
    }
  }
});

test("opening Elite and Master caskets delivers bonus items to real inventory or bank", () => {
  const seasons = require("../plugins/world/ValMonthlySeasons.plugin");
  const fs = require("node:fs");
  const os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "third-age-seasons-"));
  seasons._test.setSavePath(path.join(dir, "seasons.json"));
  seasons._test.setClock(() => new Date("2027-01-05T12:00:00-05:00"));
  config.set(seasons.SWITCH, true);
  try {
    for (const tierName of ["elite", "master"]) {
      const tier = TIERS.find((t) => t.name === tierName);
      const casket = Runtime.data(tier).casket;

      const p = player();
      p.getInventory().adds(casket, 1);
      controlledRandom(0.001, () => act(p, casket, "Open"));
      assert.equal(p.getInventory().getAmount(casket), 0, p.messages.join(" | "));
      assert.equal(p.getInventory().getAmount(50007), 1, p.messages.join(" | "));

      const full = player();
      full.getInventory().adds(casket, 2);
      while (full.getInventory().getFreeSlots() > 0) full.getInventory().adds(1511, 1);
      const stack = full.getInventory().getItems().find((e) => e?.getId() === casket);
      controlledRandom(0.001, () => Caskets.open({ player: full, slot: full.getInventory().getItems().indexOf(stack), item: stack }));
      assert.equal(full.getBank(0).getAmount(50007), 1, full.messages.join(" | "));

      const spin = player();
      spin.getInventory().adds(casket, 1);
      controlledRandom(tierName === "master" ? 0.12 : 0.07, () => act(spin, casket, "Open"));
      assert.equal(spin.getAttribute("val-wheel-of-fortune:state")?.giftedSpins, tierName === "master" ? 2 : 1, spin.messages.join(" | "));
      const wheel = require("../plugins/world/ValWheelOfFortune.plugin")._test;
      assert.equal(wheel.getAndSyncState(spin).giftedSpins, tierName === "master" ? 2 : 1, "Wheel of Fortune sees the gifted spins");

      const batch = player();
      batch.getInventory().adds(casket, 2);
      const container = OpenAll.CONTAINERS.find((c) => c.kind === "clue-tier" && c.tier === tierName);
      assert.ok(container, "Open All container for " + tierName);
      const events = [];
      const emit = PM.emitCustomEvent;
      PM.emitCustomEvent = function (name, ev, ...rest) {
        if (name === "clue:completed") events.push(ev);
        return emit.call(this, name, ev, ...rest);
      };
      try { controlledRandom(0.001, () => OpenAll.openAll(batch, container)); }
      finally { PM.emitCustomEvent = emit; }
      assert.equal(events.filter((e) => e.player === batch).length, 2, batch.messages.join(" | "));
      assert.equal(batch.getInventory().getAmount(50007) + batch.getBank(0).getAmount(50007), 2, batch.messages.join(" | "));

      const store = seasons._test.getStore();
      const rows = [];
      const visit = (v) => {
        if (!v || typeof v !== "object") return;
        if (v.players && typeof v.players === "object") rows.push(v.players);
        for (const child of Object.values(v)) visit(child);
      };
      visit(store);
      for (const [who, count] of [[p, 1], [full, 1], [spin, 1], [batch, 2]]) {
        const row = rows.map((r) => r[who.getUsername().toLowerCase()]).find(Boolean);
        assert.equal(row?.clues, count, who.getUsername());
      }
    }

    const bot = player();
    bot.isPlayerBot = () => true;
    assert.equal(Clues.onClueCompleted({ player: bot, tier: "master" }, () => 0), null);

  } finally {
    config.set(seasons.SWITCH, false);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Boss Token shop sells clue bottles for Boss tokens", () => {
  const p = player();
  p.getInventory().adds(BossShop.BOSS_TOKEN_ID, 1000);
  BossShop._test.ensureShopRegistered();
  assert.equal(BossShop._test.openBossShopForPlayer(p), true);
  let balance = 1000;
  for (const [id, price] of [[13648, 15], [13649, 25], [13650, 40], [13651, 65]]) {
    buy(p, id);
    balance -= price;
    assert.equal(p.getInventory().getAmount(id), 1, ItemDefinition.forId(id).getName() + ": " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(BossShop.BOSS_TOKEN_ID), balance);
  }
  // Re-registering adds stock to an already existing shop as well.
  const runtime = ShopManager.shopsById.get(BossShop.SHOP_ID);
  runtime.originalAmounts.delete(13651);
  runtime.stock.delete(13651);
  runtime.itemPrices.delete(13651);
  runtime.order.splice(runtime.order.indexOf(13651), 1);
  BossShop.addShopStockEntry(13651, 65, "Clue bottle (elite)");
  assert.equal(runtime.itemPrices.get(13651), 65, "late stock also reaches an existing shop");
  assert.ok(runtime.order.includes(13651));
});

test("custom Kirk clues complete through real spade and emote actions", () => {
  const p = player();
  p.getInventory().adds(952, 1);
  command(p, "kirkclue");
  assert.ok(p.getAttribute("val:kirkClueStep"), "::kirkclue assigns a step: " + p.messages.join(" | "));

  for (const step of Clues.CUSTOM_KIRK_STEPS) {
    p.setAttribute("val:kirkClueStep", step.id);
    const beforeCount = p.getInventory().getAmount(13650);
    move(p, step.x, step.y + 20, step.z);
    const perform = (wrong = false) => {
      if (step.type === "dig") return act(p, 952, "Dig");
      const wanted = wrong ? 855 : step.emote === "CHEER" ? 862 : 858;
      const sequences = [855,856,858,859,857,863,2113,862,864];
      const slot = sequences.indexOf(wanted);
      return PM.emitInterfaceActionClick({ player: p, buttonId: (216 << 16) | 2, groupId: 216, childId: 2, slot, action: 1, handled: false });
    };
    perform();
    assert.equal(p.getAttribute("val:kirkClueStep"), step.id, "wrong location: " + p.messages.join(" | "));
    move(p, step.x, step.y, step.z);
    if (step.type === "emote") {
      perform(true);
      assert.equal(p.getAttribute("val:kirkClueStep"), step.id, "wrong emote");
    }
    perform();
    assert.equal(p.getAttribute("val:kirkClueStep"), null, step.id + ": " + p.messages.join(" | "));
    assert.equal(p.getInventory().getAmount(13650), beforeCount + 1, step.id);
  }
});

test("switching clue upgrades off restores the original shop and clue tables", () => {
  const p = player();
  config.set(Clues.SWITCH, false);
  try {
    assert.deepEqual(openPete(p).stock.map((e) => e.itemId), [1044, 1040, 1046, 1038, 1048, 1042]);
    const prepared = Clues.prepareTable("master", TABLES.master);
    assert.equal(prepared.table, TABLES.master);
  } finally {
    config.set(Clues.SWITCH, true);
  }
  assert.equal(openPete(p).stock.length, 30);
});
