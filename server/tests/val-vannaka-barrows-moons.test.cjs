// Run after a build: node --test tests/val-vannaka-barrows-moons.test.cjs
// Val (MAR-77): Vannaka's Edgeville Melee Shop (40) sells all 24 undegraded Barrows pieces and all 12 undegraded
// Perilous Moons pieces at Val's OSRS-like prices and the Abyssal tentacle (12006) at 5m, every weapon unlimited;
// buys Barrows (undegraded, 100/75/50/25, broken 0, noted) and Moons (undegraded, used, broken, noted) back at
// 50% of the sell price, every Moon buyback above the best Barrows buyback, never stocking sold gear.
// Abyssal tentacles never lose charges.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const AbyssalTentacle = require("../plugins/items/AbyssalTentacle.plugin");

const SHOP = 40, COINS = 995, UNLIMITED = 2_000_000_000, TENTACLE = 12006;
const BARROWS = [
  [4708, 1000000], [4710, 1000000], [4712, 4000000], [4714, 3500000],
  [4716, 1500000], [4718, 2500000], [4720, 2500000], [4722, 2500000],
  [4724, 1500000], [4726, 2500000], [4728, 1500000], [4730, 1500000],
  [4732, 1000000], [4734, 1500000], [4736, 4000000], [4738, 2500000],
  [4745, 1000000], [4747, 1000000], [4749, 1000000], [4751, 1000000],
  [4753, 1500000], [4755, 1500000], [4757, 1500000], [4759, 2000000],
];
const MOONS = [
  [29028, 6000000], [29022, 9000000], [29025, 10000000], [29019, 5000000], [29013, 8000000], [29016, 7000000],
  [29010, 5000000], [29004, 8000000], [29007, 7000000], [28997, 12000000], [28988, 6000000], [29000, 6000000],
];
const MOONS_USED = new Map([[29031, 29004], [29033, 29007], [29035, 29010], [29037, 29013], [29039, 29016],
  [29041, 29019], [29043, 29022], [29045, 29025], [29047, 29028]]);
const MOONS_BROKEN = new Map([[29049, 29004], [29052, 29007], [29055, 29010], [29058, 29013], [29061, 29016],
  [29064, 29019], [29067, 29022], [29070, 29025], [29073, 29028]]);
const WEAPONS = [1293, 1295, 1299, 1301, 1303, 1319, 1323, 1325, 1329, 1331, 1333, 4587, 1215, 1211, 1213, 1203,
  1207, 1209, 1305, 1434, 1377, 7158, 3204, 1249, 4153, 4151];

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PluginManager.emitServerStartup({});
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername(`vannaka${Math.floor(Math.random() * 1e6)}`);
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  if (coins) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}
const shop = () => ShopManager.shopsById.get(SHOP);
const stockOf = (itemId) => shop().stock.get(itemId) ?? 0;
const display = (p) => ShopManager.getOpenShop(p).stock;
const coinsOf = (p) => p.getInventory().getAmount(COINS);
const countOf = (p, ids) => p.getInventory().getItems().filter((i) => i && ids.includes(i.getId()))
  .reduce((sum, i) => sum + i.getAmount(), 0);
const name = (id) => ItemDefinition.forId(id).getName();
function notedId(itemId) {
  const noteId = ItemDefinition.forId(itemId).getNoteId?.();
  if (!Number.isInteger(noteId) || noteId <= 0) return -1;
  const note = ItemDefinition.forId(noteId);
  return note && note.isNoted() && note.unNote() === itemId ? noteId : -1;
}

function buyX(p, itemId, amount) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display in shop 40");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId,
  });
  assert.equal(p.prompts.at(-1), "How many would you like to buy?");
  p.getEnteredAmountAction().execute(amount);
}

function sell(p, itemId, option = "Sell 50") {
  const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === itemId);
  assert.ok(slot >= 0, "holding " + itemId);
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option, slot, itemId,
  });
}

// Buyback is 50% of Vannaka's sell price, for Barrows and Moons alike.
const buyback = (sell) => Math.floor(sell * 0.5);
const MAX_BARROWS_BUY = Math.max(...BARROWS.map(([, sell]) => buyback(sell)));

test("shop 40 is Vannaka's Edgeville Melee Shop", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const s = data.find((entry) => entry.id === SHOP);
  assert.equal(s.name, "Edgeville Melee Shop");
  assert.deepEqual(s.npcInteractions[0].npcIds, [403]);
});

test("Vannaka sells all 24 Barrows pieces, all 12 Moons pieces and the Abyssal tentacle, unlimited, at the right prices", () => {
  assert.equal(BARROWS.length, 24);
  assert.equal(MOONS.length, 12);
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const shown = new Map(display(p).map((entry) => [entry.itemId, entry]));
  for (const [id, value] of BARROWS) {
    const row = shown.get(id);
    assert.ok(row, name(id) + " on display");
    assert.equal(row.price, value, name(id) + " price");
    assert.ok(stockOf(id) >= UNLIMITED, name(id) + " unlimited");
  }
  for (const [id, value] of MOONS) {
    const row = shown.get(id);
    assert.ok(row, name(id) + " on display");
    assert.equal(row.price, value, name(id) + " price");
    assert.ok(stockOf(id) >= UNLIMITED, name(id) + " unlimited");
  }
  const tentacle = shown.get(TENTACLE);
  assert.ok(tentacle, "Abyssal tentacle on display");
  assert.equal(tentacle.price, 5_000_000);
  assert.ok(stockOf(TENTACLE) >= UNLIMITED, "tentacle unlimited");
  for (let i = 0; i < 24; i++) for (let s = 0; s < 6; s++) assert.ok(!shown.has(4856 + 6 * i + s), "degraded Barrows hidden");
  for (const id of [...MOONS_USED.keys(), ...MOONS_BROKEN.keys()]) assert.ok(!shown.has(id), "degraded Moons hidden");
});

test("every weapon in Vannaka's shop has unlimited stock and stays unlimited when bought", () => {
  const p = player(2_000_000_000);
  ShopManager.open(p, SHOP, true);
  const ids = new Set(display(p).map((entry) => entry.itemId));
  for (const id of WEAPONS) {
    assert.ok(ids.has(id), name(id) + " on display");
    assert.ok(stockOf(id) >= UNLIMITED, name(id) + " unlimited");
  }
  for (const id of [4151, 4587, ...BARROWS.filter(([id]) => ItemDefinition.forId(id).getEquipmentType()?.getSlot() === 3).map(([id]) => id),
    28997, 28988, 29000, TENTACLE]) {
    const buyer = player(2_000_000_000);
    ShopManager.open(buyer, SHOP, true);
    buyX(buyer, id, 3);
    assert.equal(countOf(buyer, [id, notedId(id)].filter((x) => x > 0)), 3, "bought 3 " + name(id));
    assert.ok(stockOf(id) >= UNLIMITED, name(id) + " still unlimited after purchases");
  }
});

test("every Moon piece pays strictly more than the best Barrows piece, and every sell price is above its buyback", () => {
  assert.equal(MAX_BARROWS_BUY, 2000000);
  for (const [id, value] of MOONS) {
    assert.ok(buyback(value) > MAX_BARROWS_BUY, name(id) + " buyback above best Barrows");
    assert.ok(value > buyback(value), name(id) + " sell above buyback");
  }
  for (const [id, value] of BARROWS) assert.ok(value > buyback(value), name(id));
});

function sellAndCheck(soldId, expectEach, label) {
  const p = player();
  p.getInventory().add(new Item(soldId, 3), false);
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const before = coinsOf(p);
  sell(p, soldId);
  assert.equal(countOf(p, [soldId]), 0, label + ": all sold");
  return { p, paid: coinsOf(p) - before, expect: 3 * expectEach };
}

for (const [index, [base, value]] of BARROWS.entries()) {
  test(`${name(base)}: every Barrows form sells to Vannaka at 50% of its price (${buyback(value)}) and is not stocked`, () => {
    const forms = [[base, "undegraded"], [notedId(base), "undegraded noted"]];
    for (let s = 0; s < 5; s++) forms.push([4856 + 6 * index + s, ["100", "75", "50", "25", "0 broken"][s]]);
    forms.push([4856 + 6 * index + 5, "broken noted"]);
    const stockBefore = stockOf(base);
    for (const [id, label] of forms) {
      if (id <= 0) continue;
      const { p, paid, expect } = sellAndCheck(id, buyback(value), label);
      assert.equal(paid, expect, `${name(base)} ${label} (${id}) paid ${buyback(value)} each`);
      assert.equal(stockOf(base), stockBefore, "undegraded stock unchanged");
      if (id !== base && id !== notedId(base)) {
        assert.equal(stockOf(ItemDefinition.forId(id).unNote()), 0, "degraded form not stocked");
        assert.ok(!display(p).some((e) => e.itemId === ItemDefinition.forId(id).unNote()), "degraded form hidden");
      }
    }
  });
}

for (const [base, value] of MOONS) {
  test(`${name(base)}: every Moons form sells to Vannaka at ${buyback(value)} and is not stocked`, () => {
    const forms = [[base, "undegraded"], [notedId(base), "undegraded noted"]];
    for (const [id, b] of MOONS_USED) if (b === base) forms.push([id, "used"]);
    for (const [id, b] of MOONS_BROKEN) if (b === base) forms.push([id, "broken"], [notedId(id), "broken noted"]);
    const stockBefore = stockOf(base);
    for (const [id, label] of forms) {
      if (id <= 0) continue;
      const { p, paid, expect } = sellAndCheck(id, buyback(value), label);
      assert.equal(paid, expect, `${name(base)} ${label} (${id}) paid ${buyback(value)} each`);
      assert.ok(paid / 3 > MAX_BARROWS_BUY, "pays more than the best Barrows piece");
      assert.equal(stockOf(base), stockBefore, "undegraded stock unchanged");
      if (id !== base && id !== notedId(base)) {
        assert.equal(stockOf(id), 0, "degraded form not stocked");
        assert.ok(!display(p).some((e) => e.itemId === id), "degraded form hidden");
      }
    }
  });
}

test("buying a Barrows piece, a Moons piece and the tentacle charges Vannaka's price", () => {
  for (const [id, price] of [[4720, 2500000], [29022, 9000000], [29028, 6000000], [TENTACLE, 5_000_000]]) {
    const p = player(20_000_000);
    ShopManager.open(p, SHOP, true);
    buyX(p, id, 1);
    assert.equal(countOf(p, [id]), 1, "bought " + name(id));
    assert.equal(20_000_000 - coinsOf(p), price, name(id) + " cost");
  }
});

test("Abyssal tentacles never lose charges or revert on attacks", () => {
  for (const id of [TENTACLE, 26484]) {
    const tentacle = new Item(id, 1);
    tentacle.setMetaValue("abyssal-tentacle", 1);
    const p = player();
    p.getEquipment().set(Equipment.WEAPON_SLOT ?? 3, tentacle, false);
    for (let i = 0; i < 5; i++) {
      const event = { attacker: p, target: {}, method: { type: () => "melee" } };
      AbyssalTentacle._test.onAttackStarted(event);
      AbyssalTentacle._test.onAttackFinished(event);
    }
    const worn = p.getEquipment().getItems()[Equipment.WEAPON_SLOT ?? 3];
    assert.equal(worn.getId(), id, "still the tentacle");
    assert.equal(AbyssalTentacle._test.charges(worn), 1, "charges unchanged");
  }
});

test("::shops 7 and 9 sell Ahrim's staff and Karil's crossbow at Vannaka's price, not below his buyback", () => {
  for (const [shopId, id, price] of [[7, 4710, 1000000], [9, 4734, 1500000]]) {
    const p = player(20_000_000);
    assert.equal(ShopManager.open(p, shopId, true), true, "shop " + shopId);
    const shown = ShopManager.getOpenShop(p).stock.find((entry) => entry.itemId === id);
    assert.ok(shown, name(id) + " on display in shop " + shopId);
    assert.equal(shown.price, price, name(id) + " price in shop " + shopId);
    const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === id);
    ShopManager.handleWidgetAction(p, {
      groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId: id,
    });
    p.getEnteredAmountAction().execute(1);
    assert.equal(countOf(p, [id]), 1, "bought " + name(id));
    assert.equal(20_000_000 - coinsOf(p), price, name(id) + " cost in shop " + shopId);
    const vannakaBuyback = buyback(BARROWS.find(([b]) => b === id)[1]);
    assert.ok(price > vannakaBuyback, name(id) + " costs more in shop " + shopId + " than Vannaka pays");
  }
});
