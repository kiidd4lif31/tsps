"use strict";
// Real-engine regression test for Araxyte training cash drops (all variants).
const assert = require("node:assert/strict");
const { test } = require("node:test");

const TrainingCashDrops = require("../plugins/npcs/TrainingCashDrops.plugin");
const npcDropsData = require("../data/definitions/npc-drops.json");
const bossCoinData = require("../plugins/bosses/data/boss-coin-drops.json");

function runCashDropForNpc(npcId, { onTaskMultiplier = 1, random = () => 0 } = {}) {
  const mapping = npcDropsData.npcs[String(npcId)];
  assert.ok(mapping && mapping.tables?.length > 0, `NPC ${npcId} must have a drop table in npc-drops.json`);
  const tableId = mapping.tables[0];
  const table = npcDropsData.tables[tableId];
  assert.ok(table, `Drop table ${tableId} must exist`);

  const fakeApi = {
    getPluginConfig: (k, d) => d,
    core: { ItemIdentifiers: { COINS: 995 } },
    emitCustomEvent: (name, ev) => {
      if (name === "npc-drops:coin-drop" && onTaskMultiplier !== 1) {
        ev.amount = Math.floor(ev.amount * onTaskMultiplier);
      }
    },
  };
  TrainingCashDrops._test.init(fakeApi);
  const event = {
    player: { getUsername: () => "Val" },
    npc: { getId: () => npcId },
    npcId,
    table,
    drops: [],
  };
  TrainingCashDrops._test.addCash(event, random);
  return { tableId, drops: event.drops };
}

test("All Araxyte variants (lv 96, lv 146, Dreadborn lv 281) receive training cash drops in line with comparable Slayer monsters", () => {
  // Level 96 Araxytes (11175, 13666) -> Tier 11 = 60,000 gp (90,000 on task)
  for (const id of [11175, 13666]) {
    const offTask = runCashDropForNpc(id, { onTaskMultiplier: 1 });
    assert.equal(offTask.tableId, "araxyte_drop_table96");
    assert.deepEqual(offTask.drops, [{ itemId: 995, amount: 60000, noted: false }]);

    const onTask = runCashDropForNpc(id, { onTaskMultiplier: 1.5 });
    assert.deepEqual(onTask.drops, [{ itemId: 995, amount: 90000, noted: false }]);
  }

  // Level 146 Araxytes (11176, 13667 — the 55 spawned Araxytes) -> Tier 12 = 65,000 gp (97,500 on task)
  for (const id of [11176, 13667]) {
    const offTask = runCashDropForNpc(id, { onTaskMultiplier: 1 });
    assert.equal(offTask.tableId, "araxyte_drop_table146");
    assert.deepEqual(offTask.drops, [{ itemId: 995, amount: 65000, noted: false }]);

    const onTask = runCashDropForNpc(id, { onTaskMultiplier: 1.5 });
    assert.deepEqual(onTask.drops, [{ itemId: 995, amount: 97500, noted: false }]);
  }

  // Superior Dreadborn Araxyte (13680, lv 281) -> Tier 14 = 75,000 gp (112,500 on task)
  const supOff = runCashDropForNpc(13680, { onTaskMultiplier: 1 });
  assert.equal(supOff.tableId, "dreadborn_araxyte");
  assert.deepEqual(supOff.drops, [{ itemId: 995, amount: 75000, noted: false }]);

  const supOn = runCashDropForNpc(13680, { onTaskMultiplier: 1.5 });
  assert.deepEqual(supOn.drops, [{ itemId: 995, amount: 112500, noted: false }]);

  // Respects the 45% roll chance (miss when random >= 0.45)
  const miss = runCashDropForNpc(11176, { random: () => 0.99 });
  assert.deepEqual(miss.drops, []);

  // Araxxor itself is NOT in TrainingCashDrops (it stays on BossCoinDrops at 360,000 gp guaranteed)
  assert.equal(TrainingCashDrops._test.amountFor("araxxor"), 0);
  assert.equal(bossCoinData.amounts.Araxxor, 360000);
});
