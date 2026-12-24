"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
require("./helpers/sdk-core.cjs");

const { PVP_PROFILES, getPvpProfile } = require("../plugins/bots/bot-scripts/pvp/PvpProfileRegistry.BotScripts");
const PvpFighterScript = require("../plugins/bots/bot-scripts/PvpFighterScript.plugin");
const WildernessPvm = require("../plugins/bots/bot-scripts/WildernessPvmScript.plugin");

const BOSS_DATA = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "plugins", "bosses", "data", "wilderness-bosses.json"), "utf8")
);
const PK_PLAN = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "plugins", "bots", "plans", "val-wilderness-pk.json"), "utf8")
);
const PVM_PLAN = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "plugins", "bots", "plans", "val-wilderness-pvm.json"), "utf8")
);

test("PK profiles scale humanization and advanced OSRS mechanics monotonically across tiers", () => {
  const tiers = ["novice", "standard", "veteran", "elite"].map((id) => getPvpProfile(id));
  for (let i = 1; i < tiers.length; i += 1) {
    assert.ok(tiers[i].prayerMistakeChance < tiers[i - 1].prayerMistakeChance, "prayerMistakeChance decreases with skill");
    assert.ok(tiers[i].fakeSwitchChance > tiers[i - 1].fakeSwitchChance, "fakeSwitchChance increases with skill");
    assert.ok(tiers[i].tripleEatChance > tiers[i - 1].tripleEatChance, "tripleEatChance increases with skill");
    assert.ok(tiers[i].stepUnderChance > tiers[i - 1].stepUnderChance, "stepUnderChance increases with skill");
    assert.ok(tiers[i].teleblockFleeingChance > tiers[i - 1].teleblockFleeingChance, "teleblockFleeingChance increases with skill");
  }
  assert.equal(PVP_PROFILES.novice.fakeSwitchChance, 0);
  assert.equal(PVP_PROFILES.novice.tripleEatChance, 0);
});

test("PvpFighterScript exposes chatter param with backwards-compatible normal default", () => {
  const chatter = PvpFighterScript.script.params.chatter;
  assert.deepEqual(chatter.choices, ["normal", "minimal", "off"]);
  assert.equal(chatter.default, "normal");
});

test("WildernessPvmScript LAIR_CATALOG matches wilderness-bosses.json exactly", () => {
  assert.equal(Object.keys(WildernessPvm.LAIR_CATALOG).length, BOSS_DATA.lairs.length);
  for (const lair of BOSS_DATA.lairs) {
    const entry = WildernessPvm.LAIR_CATALOG[lair.key];
    assert.ok(entry, "missing lair " + lair.key);
    assert.equal(entry.boss, lair.boss);
    assert.equal(entry.plane, lair.plane);
    assert.deepEqual([...entry.box], lair.box);
    assert.equal(entry.entrance.id, lair.entrance.id);
    assert.deepEqual([...entry.entrance.stand], lair.entrance.stand);
    assert.equal(entry.exit.id, lair.exit.id);
    assert.deepEqual([...entry.exit.at], lair.exit.at);
    assert.equal(entry.exit.toEscapeCaves, lair.exit.to === "escape");
  }
});

test("WildernessPvmScript detects all 6 boss lairs and Escape Caves accurately", () => {
  assert.equal(WildernessPvm.detectLairKey({ x: 1759, y: 11551, z: 0 }), "artio");
  assert.equal(WildernessPvm.detectLairKey({ x: 3359, y: 10335, z: 0 }), "callisto");
  assert.equal(WildernessPvm.detectLairKey({ x: 1887, y: 11546, z: 1 }), "calvarion");
  assert.equal(WildernessPvm.detectLairKey({ x: 3295, y: 10203, z: 1 }), "vetion");
  assert.equal(WildernessPvm.detectLairKey({ x: 1631, y: 11556, z: 2 }), "spindel");
  assert.equal(WildernessPvm.detectLairKey({ x: 3423, y: 10212, z: 2 }), "venenatis");
  assert.equal(WildernessPvm.detectLairKey({ x: 3094, y: 3494, z: 0 }), null);
  assert.equal(WildernessPvm.isInEscapeCaves({ x: 3358, y: 10260, z: 0 }), true);
  assert.equal(WildernessPvm.isInEscapeCaves({ x: 3358, y: 10260, z: 1 }), false);
});

test("WildernessPvmScript classifies PKer threat styles accurately", () => {
  assert.equal(WildernessPvm.classifyPkerThreat({ castingSpell: 12891, weaponInterface: "SWORD" }), "magic");
  assert.equal(WildernessPvm.classifyPkerThreat({ weaponInterface: "STAFF" }), "magic");
  assert.equal(WildernessPvm.classifyPkerThreat({ weaponInterface: "CROSSBOW" }), "ranged");
  assert.equal(WildernessPvm.classifyPkerThreat({ weaponInterface: "HEAVY_BALLISTA" }), "ranged");
  assert.equal(WildernessPvm.classifyPkerThreat({ weaponInterface: "GODSWORD" }), "melee");
});

test("WildernessPvmScript escape state machine handles cave exit, Escape Caves, seed pod, TB, and anti-PK", () => {
  // Inside singles boss lair -> exit lair first
  assert.equal(
    WildernessPvm.resolveEscapeAction({ location: { x: 1759, y: 11551, z: 0 }, wildernessLevel: 21, hasSeedPod: true }).action,
    "exit_lair"
  );
  // Inside Escape Caves -> head to south exit
  assert.equal(
    WildernessPvm.resolveEscapeAction({ location: { x: 3358, y: 10260, z: 0 }, wildernessLevel: 35, hasSeedPod: true }).action,
    "exit_escape_caves"
  );
  // Outside cave at lvl 29, not TB'd, has Royal seed pod -> instant seed pod teleport
  assert.equal(
    WildernessPvm.resolveEscapeAction({ location: { x: 3182, y: 3745, z: 0 }, wildernessLevel: 29, teleblocked: false, hasSeedPod: true }).action,
    "teleport_seed_pod"
  );
  // Outside cave at lvl 29, teleblocked, canAntiPk -> anti_pk first, then run_south
  assert.equal(
    WildernessPvm.resolveEscapeAction({ location: { x: 3182, y: 3745, z: 0 }, wildernessLevel: 29, teleblocked: true, hasSeedPod: true, canAntiPk: true, antiPkActive: false }).action,
    "anti_pk"
  );
  assert.equal(
    WildernessPvm.resolveEscapeAction({ location: { x: 3182, y: 3745, z: 0 }, wildernessLevel: 29, teleblocked: true, hasSeedPod: true, canAntiPk: true, antiPkActive: true }).action,
    "run_south"
  );
  // Deep Wildy lvl 35, not TB'd -> must run south to lvl 30 first
  assert.equal(
    WildernessPvm.resolveEscapeAction({ location: { x: 3292, y: 3848, z: 0 }, wildernessLevel: 35, teleblocked: false, hasSeedPod: true }).action,
    "run_south"
  );
  // Safe out of Wilderness
  assert.equal(
    WildernessPvm.resolveEscapeAction({ location: { x: 3094, y: 3494, z: 0 }, wildernessLevel: 0 }).action,
    "safe"
  );
});

test("Saved Wilderness PK and PvM plans match Val's exact counts, tiers, lairs, and non-persistence", () => {
  const pkTotal = PK_PLAN.rows.reduce((sum, r) => sum + r.count, 0);
  assert.equal(pkTotal, 9, "9 Wilderness PKers");
  const tierCounts = { novice: 0, standard: 0, veteran: 0, elite: 0 };
  const prefixes = new Set();
  for (const row of PK_PLAN.rows) {
    assert.equal(row.script, "pvp_fighter");
    assert.notEqual(row.persistent, true, "PK bots must be non-persistent");
    assert.ok(!prefixes.has(row.prefix), "duplicate prefix " + row.prefix);
    prefixes.add(row.prefix);
    tierCounts[row.params.profile] += row.count;
  }
  assert.deepEqual(tierCounts, { novice: 3, standard: 3, veteran: 2, elite: 1 });

  const pvmTotal = PVM_PLAN.rows.reduce((sum, r) => sum + r.count, 0);
  assert.equal(pvmTotal, 6, "6 Wilderness PvMers");
  const lairs = new Set();
  for (const row of PVM_PLAN.rows) {
    assert.equal(row.script, "wilderness_pvm");
    assert.notEqual(row.persistent, true, "PvM bots must be non-persistent");
    assert.ok(WildernessPvm.LAIR_CATALOG[row.params.lair], "valid lair");
    assert.ok(!lairs.has(row.params.lair), "each lair covered once");
    lairs.add(row.params.lair);
    assert.ok(Array.isArray(row.setup?.inventory) && row.setup.inventory.length > 0, "has budget PvM inventory");
  }
  assert.equal(lairs.size, 6);
});
