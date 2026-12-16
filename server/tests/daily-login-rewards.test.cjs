// Run: node --test tests/daily-login-rewards.test.cjs
// Daily login rewards (plugins/world/DailyLoginRewards.plugin.js).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Daily = require("../plugins/world/DailyLoginRewards.plugin");

const persisted = [];
const logins = [];
Daily.register({ persistAttribute: (k) => persisted.push(k), onPlayerLogin: (fn) => logins.push(fn), getPluginConfig: (_k, d) => d });

function container() {
  return { coins: 0, full: false, getAmount() { return this.coins; }, adds(_id, n) { if (!this.full) this.coins += n; } };
}
function player() {
  const attrs = new Map();
  const inv = container(), bank = container();
  return {
    inv, bank, messages: [],
    getAttribute: (k) => attrs.get(k), setAttribute: (k, v) => attrs.set(k, v),
    getInventory: () => inv, getBanks: () => [bank],
    sendMessage(m) { this.messages.push(m); },
  };
}
let clock = Date.UTC(2026, 11, 16, 10);
Daily._test.setNow(() => clock);

test("the plugin persists its state and claims on login", () => {
  assert.deepEqual(persisted, [Daily._test.ATTRIBUTE]);
  assert.equal(logins.length, 1);
});

test("rewards by streak day, capped at 1m from day 7, and a missed day resets", () => {
  const p = player();
  const want = [100000, 150000, 200000, 300000, 400000, 500000, 1000000, 1000000];
  let total = 0;
  for (let d = 0; d < want.length; d++) {
    clock = Date.UTC(2026, 11, 16 + d, 3);
    logins[0]({ player: p });
    total += want[d];
    assert.equal(p.inv.coins, total, `day ${d + 1}`);
    assert.ok(p.messages.at(-1).includes(`${want[d].toLocaleString("en-US")} coins (day ${d + 1} streak)`), p.messages.at(-1));
    // A second login the same UTC day pays nothing.
    clock = Date.UTC(2026, 11, 16 + d, 23, 59);
    logins[0]({ player: p });
    assert.equal(p.inv.coins, total, "once per day");
  }
  assert.equal(p.messages.length, want.length);
  // Skip a whole day (the 25th), log in on the 26th: streak back to day 1.
  clock = Date.UTC(2026, 11, 26, 1);
  logins[0]({ player: p });
  assert.equal(p.inv.coins, total + 100000);
  assert.ok(p.messages.at(-1).includes("day 1 streak"));
});

test("full inventory sends the coins to the bank", () => {
  const p = player();
  p.inv.full = true;
  clock = Date.UTC(2027, 0, 5, 12);
  assert.deepEqual(Daily._test.claim(p), { streak: 1, amount: 100000, where: "bank" });
  assert.equal(p.bank.coins, 100000);
  assert.ok(p.messages[0].includes("bank"));
});
