"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const ValClues = require("../plugins/treasuretrails/ValClueUpgrades.plugin");
const BossShop = require("../plugins/world/ValBossRewardShop.plugin");
const TABLES = require("../data/definitions/clue-caskets.json").tables;

function makePlayer(name = "Val") {
  const attrs = new Map();
  const inv = new Map();
  const msgs = [];
  let loc = { getX: () => 3087, getY: () => 3499, getZ: () => 0 };
  return {
    getUsername: () => name,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => msgs.push(m),
    getLocation: () => loc,
    setLoc: (x, y, z = 0) => { loc = { getX: () => x, getY: () => y, getZ: () => z }; },
    getInventory: () => ({
      getFreeSlots: () => 28 - inv.size,
      add: (id, amt = 1) => inv.set(id, (inv.get(id) || 0) + amt),
      getAmount: (id) => inv.get(id) || 0,
    }),
    _inv: inv,
    _msgs: msgs,
  };
}

function makeApi(enabled) {
  return {
    getPluginConfig: (k, d) => (k === ValClues.SWITCH ? enabled : d),
    emitCustomEvent: () => {},
    persistAttribute: () => {},
    onCustomEvent: () => {},
    registerCommand: () => {},
  };
}

test("All 24 3rd Age items are stripped from every clue casket table when Val:clueUpgrades is ON", () => {
  assert.equal(ValClues.THIRD_AGE_SHOP_PRICES.length, 24);
  for (const [tierName, table] of Object.entries(TABLES)) {
    const filtered = ValClues.filterThirdAgeTable(table);
    assert.ok(filtered.entries.length > 0, tierName + " still has entries");
    const sum = filtered.entries.reduce((s, r) => s + r.weight, 0);
    assert.equal(filtered.out_of, sum, tierName + " out_of matches filtered weights");
    for (const row of filtered.entries) {
      const items = Array.isArray(row.items) ? row.items : [row];
      for (const it of items) {
        assert.equal(ValClues.THIRD_AGE_IDS.has(Number(it.item_id ?? it.id)), false, tierName + " must not contain 3rd Age item " + it.item_id);
      }
    }
  }
});

test("3rd Age shop pricing: armour/robes/druidic = 3.5M tokens, weapons/tools/cloaks = 4.0M tokens", () => {
  const byId = new Map(ValClues.THIRD_AGE_SHOP_PRICES.map(([, id, price]) => [id, price]));
  assert.equal(byId.get(10348), 3_500_000, "3rd Age platebody");
  assert.equal(byId.get(23336), 3_500_000, "3rd Age druidic robe top");
  assert.equal(byId.get(12424), 4_000_000, "3rd Age bow");
  assert.equal(byId.get(20014), 4_000_000, "3rd Age pickaxe");
  assert.equal(byId.get(20011), 4_000_000, "3rd Age axe");
  assert.equal(byId.get(12437), 4_000_000, "3rd Age cloak");
});

test("Elite & Master caskets roll BMB (50007) or gifted Wheel of Fortune spins", () => {
  ValClues._test.setApi(makeApi(true));
  const p = makePlayer("Val");

  // Master BMB hit (roll < 0.10)
  const r1 = ValClues.onClueCompleted({ player: p, tier: "master" }, () => 0.05);
  assert.deepEqual(r1, { type: "bmb", amount: 1 });
  assert.equal(p._inv.get(50007), 1);

  // Master Wheel spin hit (0.10 <= roll < 0.25) -> 2 gifted spins
  const r2 = ValClues.onClueCompleted({ player: p, tier: "master" }, () => 0.15);
  assert.deepEqual(r2, { type: "spins", amount: 2 });
  assert.equal(p.getAttribute("val-wheel-of-fortune:state").giftedSpins, 2);

  // Elite Wheel spin hit (0.05 <= roll < 0.15) -> +1 gifted spin
  const r3 = ValClues.onClueCompleted({ player: p, tier: "elite" }, () => 0.10);
  assert.deepEqual(r3, { type: "spins", amount: 1 });
  assert.equal(p.getAttribute("val-wheel-of-fortune:state").giftedSpins, 3);

  // Easy clue gets no bonus
  assert.equal(ValClues.onClueCompleted({ player: p, tier: "easy" }, () => 0.01), null);
});

test("Custom Kirk Scape clue steps (Edgeville Home & Boss Rush Hub) complete and register Boss Shop clue bottles", () => {
  const api = makeApi(true);
  ValClues.register(api);
  // Boss Shop now stocks clue bottles 13648..13651
  for (const id of [13648, 13649, 13650, 13651]) {
    assert.ok(BossShop.SHOP_STOCK.some((s) => s.id === id), "Boss Shop missing clue bottle " + id);
  }

  const p = makePlayer("Val");
  const step = ValClues.assignKirkStep(p, () => 0); // edgeville-dig at (3087, 3499, 0)
  assert.equal(step.id, "edgeville-dig");
  p.setLoc(3087, 3499, 0);
  assert.equal(ValClues.checkKirkStep(p, "dig"), true);
  assert.equal(p._inv.get(13650), 1, "Awarded Hard clue bottle on Kirk Scape custom step completion");
});
