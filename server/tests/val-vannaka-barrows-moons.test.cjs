// Run after a build: node --test tests/val-vannaka-barrows-moons.test.cjs
// Val (MAR-77): Vannaka's Edgeville Melee Shop (40) sells all 24 undegraded Barrows pieces and all 12 undegraded
// Perilous Moons pieces at 125% of value and the Abyssal tentacle (12006) at 5m, every weapon unlimited; buys
// Barrows (undegraded, 100/75/50/25, broken 0, noted) at 80% and Moons (undegraded, used, broken, noted) at 100%
// with a floor above the best Barrows payout, never stocking sold gear. Abyssal tentacles never lose charges.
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

const SHOP = 40, COINS = 995, UNLIMITED = 2_000_000_000, TENTACLE = 12006, MOON_FLOOR = 250_000;
const BARROWS = [
  [4708, 13000], [4710, 85000], [4712, 50000], [4714, 47000],
  [4716, 103000], [4718, 208000], [4720, 280000], [4722, 275000],
  [4724, 103000], [4726, 100000], [4728, 280000], [4730, 275000],
  [4732, 13000], [4734, 160000], [4736, 50000], [4738, 47000],
  [4745, 103000], [4747, 160000], [4749, 280000], [4751, 275000],
  [4753, 103000], [4755, 160000], [4757, 280000], [4759, 275000],
];
const MOONS = [
  [29028, 103000], [29022, 290010], [29025, 289910], [29019, 103000], [29013, 290010], [29016, 289910],
  [29010, 103000], [29004, 290010], [29007, 289910], [28997, 290010], [28988, 100000], [29000, 160000],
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

const barrowsBuy = (value) => Math.floor(value * 0.8);
const moonBuy = (value) => Math.max(value, MOON_FLOOR);
const moonSell = (value) => value <= 224000 ? Math.floor(MOON_FLOOR * 1.25) : Math.floor(value * 1.25);
const MAX_BARROWS_BUY = Math.max(...BARROWS.map(([, v]) => barrowsBuy(v)));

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
    assert.equal(row.price, Math.floor(value * 1.25), name(id) + " price");
    assert.ok(stockOf(id) >= UNLIMITED, name(id) + " unlimited");
  }
  for (const [id, value] of MOONS) {
    const row = shown.get(id);
    assert.ok(row, name(id) + " on display");
    assert.equal(row.price, moonSell(value), name(id) + " price");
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
  assert.equal(MAX_BARROWS_BUY, 224000);
  for (const [id, value] of MOONS) {
    assert.ok(moonBuy(value) > MAX_BARROWS_BUY, name(id) + " buyback above best Barrows");
    assert.ok(moonSell(value) > moonBuy(value), name(id) + " sell above buyback");
  }
  for (const [id, value] of BARROWS) assert.ok(Math.floor(value * 1.25) > barrowsBuy(value), name(id));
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
  test(`${name(base)}: every Barrows form sells to Vannaka at 80% (${barrowsBuy(value)}) and is not stocked`, () => {
    const forms = [[base, "undegraded"], [notedId(base), "undegraded noted"]];
    for (let s = 0; s < 5; s++) forms.push([4856 + 6 * index + s, ["100", "75", "50", "25", "0 broken"][s]]);
    forms.push([4856 + 6 * index + 5, "broken noted"]);
    const stockBefore = stockOf(base);
    for (const [id, label] of forms) {
      if (id <= 0) continue;
      const { p, paid, expect } = sellAndCheck(id, barrowsBuy(value), label);
      assert.equal(paid, expect, `${name(base)} ${label} (${id}) paid ${barrowsBuy(value)} each`);
      assert.equal(stockOf(base), stockBefore, "undegraded stock unchanged");
      if (id !== base && id !== notedId(base)) {
        assert.equal(stockOf(ItemDefinition.forId(id).unNote()), 0, "degraded form not stocked");
        assert.ok(!display(p).some((e) => e.itemId === ItemDefinition.forId(id).unNote()), "degraded form hidden");
      }
    }
  });
}

for (const [base, value] of MOONS) {
  test(`${name(base)}: every Moons form sells to Vannaka at ${moonBuy(value)} and is not stocked`, () => {
    const forms = [[base, "undegraded"], [notedId(base), "undegraded noted"]];
    for (const [id, b] of MOONS_USED) if (b === base) forms.push([id, "used"]);
    for (const [id, b] of MOONS_BROKEN) if (b === base) forms.push([id, "broken"], [notedId(id), "broken noted"]);
    const stockBefore = stockOf(base);
    for (const [id, label] of forms) {
      if (id <= 0) continue;
      const { p, paid, expect } = sellAndCheck(id, moonBuy(value), label);
      assert.equal(paid, expect, `${name(base)} ${label} (${id}) paid ${moonBuy(value)} each`);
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
  for (const [id, price] of [[4720, 350000], [29022, 362512], [29028, 312500], [TENTACLE, 5_000_000]]) {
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
