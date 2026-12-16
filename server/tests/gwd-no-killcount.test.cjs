// Run after `yarn build`: node --test tests/gwd-no-killcount.test.cjs
// Val: God Wars boss rooms (and Nex's Ancient Prison inner door, which uses the same rule) need no killcount.
// The door opens for everyone and spends no essence and no ecumenical key. Other entry requirements are unchanged.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Rules = require("../plugins/bosses/godwars/Rules.GodWars");

test("a boss door opens with no killcount and spends nothing", () => {
  for (const killCount of [0, 5, 39, 40, 100]) {
    assert.deepEqual(Rules.canOpenBossDoor({ killCount, hasKey: false }), { ok: true, spendsEssence: 0 }, "kc " + killCount);
    assert.deepEqual(Rules.canOpenBossDoor({ killCount, hasKey: true, required: 40 }), { ok: true, spendsEssence: 0 }, "kc " + killCount + " with key");
  }
});

test("the boulder and entrance requirements are unchanged", () => {
  assert.equal(Rules.canMoveBoulder(0, 99, 99).ok, false, "Troll Stronghold still needed");
  assert.equal(Rules.canMoveBoulder(20, 59, 59).ok, false, "60 Strength or Agility still needed");
  assert.equal(Rules.canMoveBoulder(20, 60, 1).ok, true);
  assert.equal(Rules.canClimbEntrance(20, false, false).ok, false, "rope still needed");
});
