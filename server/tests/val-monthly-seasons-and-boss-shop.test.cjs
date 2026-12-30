"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const Seasons = require("../plugins/world/ValMonthlySeasons.plugin");
const BossShop = require("../plugins/world/ValBossRewardShop.plugin");
const ornData = require("../plugins/items/data/ornament-kits.json");
const bmbSrc = fs.readFileSync(path.resolve(__dirname, "../plugins/items/ValBossMysteryBox.plugin.js"), "utf8");

function makePlayer(name, bot = false) {
  const inv = new Map();
  const bank = new Map();
  const msgs = [];
  return {
    isBot: bot,
    getUsername: () => name,
    sendMessage: (m) => msgs.push(m),
    getInventory: () => ({
      contains: (id) => (inv.get(id) || 0) > 0,
      getAmount: (id) => inv.get(id) || 0,
      getFreeSlots: () => 28 - inv.size,
      add: (id, amt = 1) => inv.set(id, (inv.get(id) || 0) + amt),
      delete: (id, amt = 1) => inv.set(id, Math.max(0, (inv.get(id) || 0) - amt)),
    }),
    getBank: () => ({
      add: (id, amt = 1) => bank.set(id, (bank.get(id) || 0) + amt),
    }),
    _inv: inv,
    _bank: bank,
    _msgs: msgs,
  };
}

function makeApi(switches) {
  return {
    getPluginConfig: (k, d) => (k in switches ? switches[k] : d),
    core: {
      ItemDefinition: {
        forId: (id) => ({
          isStackable: () => id === 995 || id === 50052,
        }),
      },
    },
  };
}

test("Monthly Seasons: starts Jan 1, 2027 ET, excludes bots, survives restart, pays offline winners exactly once", () => {
  const tmpFile = path.join(os.tmpdir(), "val-seasons-test-" + Date.now() + ".json");
  Seasons._test.setSavePath(tmpFile);
  Seasons._test.setApi(makeApi({ [Seasons.SWITCH]: true }));

  const val = makePlayer("Val");
  const hizzi = makePlayer("Hizzi");
  const bot = makePlayer("WildyBot", true);

  // Dec 30, 2026 ET -> before Season 1, no points recorded
  const dec30 = new Date("2026-12-30T17:00:00Z"); // noon ET
  assert.equal(Seasons.addPoints(val, "bossKills", 50, 0, dec30), false);

  // Jan 15, 2027 ET -> Season 1 active
  const jan15 = new Date("2027-01-15T17:00:00Z");
  assert.equal(Seasons.addPoints(val, "bossKills", 300, 0, jan15), true);
  assert.equal(Seasons.addPoints(val, "clues", 100, 2, jan15), true);
  assert.equal(Seasons.addPoints(hizzi, "bossKills", 150, 0, jan15), true);
  assert.equal(Seasons.addPoints(bot, "bossKills", 9999, 0, jan15), false, "Bots strictly excluded");

  // Feb 1, 2027 ET -> rollover finalizes January 2027
  const feb1 = new Date("2027-02-01T06:00:00Z"); // 1 AM ET
  assert.equal(Seasons.checkRollover(feb1), true);
  // Second rollover check is idempotent
  assert.equal(Seasons.checkRollover(feb1), false);

  // Simulate server restart by clearing in-memory store and reloading from disk
  Seasons._test.reset();
  Seasons._test.setSavePath(tmpFile);
  Seasons._test.setApi(makeApi({ [Seasons.SWITCH]: true }));

  // Offline winner logs in -> paid ONCE (Rank #1 + Top Clue Hunter)
  const paid1 = Seasons.claimPendingPayouts(val);
  assert.equal(paid1, 2);
  assert.equal(val._inv.get(995), 100_000_000);
  assert.equal(val._inv.get(50007), 5);
  assert.equal(val._inv.get(50053), 4); // 3 from #1 + 1 from Top Clue Hunter

  // Second login does NOT double-pay
  assert.equal(Seasons.claimPendingPayouts(val), 0);
  assert.equal(val._inv.get(995), 100_000_000);

  // Permanent titles unlocked
  const titles = Seasons.getUnlockedSeasonTitles(val).map((t) => t.plain);
  assert.ok(titles.includes("Champion of January"));
  assert.ok(titles.includes("Master Sleuth (January)"));

  try { fs.unlinkSync(tmpFile); } catch {}
});

test("Boss Token Shop: exact earn rates, exact prices, zero forbidden kits, Cosmetic Kit Box opens cleanly", () => {
  BossShop._test.setApi(makeApi({ [BossShop.SWITCH]: true }));

  // Forbidden items never in shop or Cosmetic Kit Box
  for (const row of BossShop.SHOP_STOCK) {
    assert.equal(BossShop.FORBIDDEN_IDS.has(row.id), false, "Forbidden item in Boss Shop: " + row.id);
  }
  for (const [id] of BossShop.COSMETIC_BOX_POOL) {
    assert.equal(BossShop.FORBIDDEN_IDS.has(id), false, "Forbidden item in Cosmetic Kit Box: " + id);
  }

  // Exact BMB = 150 and Cosmetic Kit Box in 125-150
  const bmbRow = BossShop.SHOP_STOCK.find((s) => s.id === 50007);
  const cosRow = BossShop.SHOP_STOCK.find((s) => s.id === 50053);
  assert.equal(bmbRow.price, 150);
  assert.ok(cosRow.price >= 125 && cosRow.price <= 150);

  // Token earn rates & bot exclusion
  const p = makePlayer("Val");
  const bot = makePlayer("PvpBot", true);
  assert.equal(BossShop.awardTokens(bot, "raid_echo_wb", "Raid", () => 0.5), 0);
  const std = BossShop.awardTokens(p, "standard", "KBD", () => 0);
  const endg = BossShop.awardTokens(p, "endgame", "Nex", () => 0.99);
  const raid = BossShop.awardTokens(p, "raid_echo_wb", "ToB", () => 0.5);
  assert.ok(std >= 1 && std <= 2);
  assert.ok(endg >= 3 && endg <= 5);
  assert.ok(raid >= 8 && raid <= 15);

  // Open Cosmetic Ornament Kit Mystery Box (50053)
  p.getInventory().add(50053, 1);
  const won = BossShop.openCosmeticKitBox(p, () => 0);
  assert.ok(won && won.itemId === BossShop.COSMETIC_BOX_POOL[0][0]);
  assert.equal(p._inv.get(50053), 0);
  assert.equal(p._inv.get(won.itemId), 1);
});

test("Boss Mystery Box has all 6 necklace kits + Coagulated venom (29781), and Coagulated venom -> Amulet of rancour (s) is wired", () => {
  for (const id of [20062, 22246, 23348, 20065, 12526, 23237, 29781]) {
    assert.ok(bmbSrc.includes(String(id)), "Boss Mystery Box missing item " + id);
  }
  const rancourKit = ornData.kits.find((k) => k.kit === 29781 && k.base === 29801 && k.result === 29804);
  assert.ok(rancourKit, "Coagulated venom + Amulet of rancour -> Amulet of rancour (s) must be in ornament-kits.json");
  assert.equal(rancourKit.refund, true, "Dismantle must refund Coagulated venom");
});
