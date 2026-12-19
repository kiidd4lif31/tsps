// Run after the TS build: node --test tests/val-outlier-rate-tuning.test.cjs
// Val: 9 outlier pet & mega-rare rate adjustments behind "Val:outlierRateTuning"
// (off under node --test unless turned on; on for the live server when unset).
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Skill } = require("../dist/game/model/Skill");

const Tuning = require("../plugins/world/ValOutlierRateTuning.plugin");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const Pets = require("../plugins/npcs/Pets.plugin");
const CoxRewards = require("../plugins/minigames/cox/Rewards.ChambersOfXeric");
const GotrRewards = require("../plugins/minigames/guardiansoftherift/RewardsGuardian.GuardiansOfTheRift");

const SWITCH = "Val:outlierRateTuning";
const world = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/world.json"), "utf8"));

let overrides = {};
const realGetPluginConfig = PluginManager.getPluginConfig.bind(PluginManager);

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PluginManager.getPluginConfig = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : realGetPluginConfig(key, fallback);
  NpcDrops._test.loadDrops();
});

function withConfig(values, fn) {
  overrides = values;
  try { return fn(); } finally { overrides = {}; }
}
const ON = { [SWITCH]: true };
const OFF = { [SWITCH]: false };

function player(skillLevels = {}, x = 3094, y = 3502) {
  const p = new Player(null);
  p.setUsername(`ort${Math.floor(Math.random() * 1e6)}`);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  for (const [skill, level] of Object.entries(skillLevels)) {
    p.getSkillManager().setLevel?.(Skill[skill], level);
  }
  p.getSkillManager().getMaxLevel = (skill) => skillLevels[skill === Skill.RUNECRAFTING ? "RUNECRAFTING" : skill === Skill.MINING ? "MINING" : ""] ?? 1;
  p.getSkillManager().getExperience = () => 0;
  p.getLocation = () => ({ getX: () => x, getY: () => y, getZ: () => 0 });
  return p;
}

function tableOf(npcId) {
  return NpcDrops._test.tablesByNpc.get(npcId)[0];
}
function npcIdByName(name, predicate = () => true) {
  for (const [id] of NpcDrops._test.tablesByNpc) {
    if (CacheDefinitions.getNpc(Number(id))?.name === name && predicate(Number(id))) return Number(id);
  }
  throw new Error(`no npc ${name}`);
}

/** Rules NpcDrops collects for a kill of this NPC (world boosts from other plugins included as they are under test). */
function chanceRulesFor(npcId, p) {
  const rules = [];
  PluginManager.emitCustomEvent("npc-drops:chance", { player: p, npc: null, npcId, source: CacheDefinitions.getNpc(npcId)?.name, rules });
  return rules;
}

function rowsOf(table) {
  const out = [];
  for (const e of [...(table.entries || []), ...(table.tertiary || [])]) out.push({ entry: e, stage: null });
  for (const stage of table.reward_chain?.stages || []) for (const e of stage.entries || []) out.push({ entry: e, stage });
  return out;
}

/**
 * Effective 1-in denominator of `itemName` on one kill of npcId (live world config: boss rare x1.5),
 * counting every roll of a multi-roll table (Zulrah rolls twice).
 */
function oneIn(npcId, itemName, cfg, p = player()) {
  return withConfig(cfg, () => {
    const table = tableOf(npcId);
    const rules = chanceRulesFor(npcId, p);
    
    for (const { entry, stage } of rowsOf(table)) {
      if (entry.name !== itemName) continue;
      const w = Number.isFinite(entry.weight) ? entry.weight : 1;
      const rolls = !(table.tertiary || []).includes(entry) && Number.isInteger(table.rolls) && table.rolls > 1 ? table.rolls : 1;
      if (stage) {
        // Ordered chain: stage chance x the row's share of the stage, both scaled by the rules.
        const mult = (rate, st) => stageMultiplier(table, rate, st, rules) * stageRowsMultiplier(st, rules);
        const stageChance = Math.min(1, (stage.weight * mult(stage, stage)) / stage.out_of);
        const weights = stage.entries.map((row) => row.weight * NpcDrops.__internals.rulesMultiplier(row, rules));
        const share = (entry.weight * NpcDrops.__internals.rulesMultiplier(entry, rules)) / weights.reduce((a, b) => a + b, 0);
        return 1 / (stageChance * share);
      }
      let outOf = Number(entry.out_of);
      let probe = entry;
      if (entry.roll_group && entry.group_access_out_of) {
        outOf = (outOf * Number(entry.group_access_out_of)) / Number(entry.group_access_weight);
        probe = { ...entry, out_of: outOf };
      }
      const m = NpcDrops.__internals.rareMultiplier(table, probe) * NpcDrops.__internals.rulesMultiplier(entry, rules);
      const perRoll = Math.min(1, (w * m) / outOf);
      return 1 / (1 - (1 - perRoll) ** rolls);
    }
    throw new Error(`${itemName} not on ${npcId}`);
  });
}

// The stage multiplier NpcDrops passes: boss rare multiplier x rules on the stage key.
function stageMultiplier(table, rate, stage, rules) {
  return NpcDrops.__internals.rareMultiplier(table, { ...stage, ...rate }) * NpcDrops.__internals.rulesMultiplier({ ...stage, ...rate }, rules);
}
function stageRowsMultiplier(stage, rules) {
  if (!rules.length) return 1;
  const total = stage.entries.reduce((s, r) => s + r.weight, 0);
  const boosted = stage.entries.reduce((s, r) => s + r.weight * NpcDrops.__internals.rulesMultiplier(r, rules), 0);
  return total > 0 ? boosted / total : 1;
}

const near = (actual, expected, tol, label) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: 1/${actual.toFixed(1)} vs expected 1/${expected} (+-${tol})`);

// ------------------------------------------------------------------ switch

test("the switch is unset in world.json, off under node --test, and an explicit boolean wins", () => {
  assert.equal(world.pluginConfig?.[SWITCH], undefined);
  assert.equal(typeof process.env.NODE_TEST_CONTEXT, "string");
  assert.equal(withConfig({}, () => Tuning._test.isEnabled()), false);
  assert.equal(withConfig(ON, () => Tuning._test.isEnabled()), true);
  assert.equal(withConfig(OFF, () => Tuning._test.isEnabled()), false);
  assert.equal(world.pluginConfig["Pets:skillingPetMultiplier"], 5);
  assert.equal(world.pluginConfig["NpcDrops:bossRareMultiplier"], 1.5);
});

// ------------------------------------------------------------------ 1 & 7: skilling pets

/** The denominator Pets.plugin.js rolls: (base - 25*level) / skilling multiplier, after the tuning listener ran. */
function skillingOneIn(event, cfg) {
  return withConfig(cfg, () => {
    Tuning._test.tuneSkillPetRoll(event);
    let chance = event.petChance;
    if (!(Number.isFinite(chance) && chance > 0)) {
      const s = event.player.getSkillManager();
      chance = (event.petBase - s.getMaxLevel(event.skill) * 25) / (s.getExperience(event.skill) >= 200000000 ? 15 : 1);
    }
    return Math.max(1, chance / 5); // world.json Pets:skillingPetMultiplier
  });
}

test("1. Rift guardian: ~1/120,000 per essence at 99 live when on; 5x world rate when off", () => {
  const rc = () => player({ RUNECRAFTING: 99 });
  const ev = () => ({ player: rc(), skill: Skill.RUNECRAFTING, petBase: 1795758, rolls: 1, handled: false });
  near(skillingOneIn(ev(), OFF), (1795758 - 99 * 25) / 5, 0.01, "off");
  near(skillingOneIn(ev(), ON), (1795758 - 99 * 25) / 15, 0.01, "on");
  near(skillingOneIn(ev(), ON), 120000, 500, "on target");
  // An outfit-boosted petChance is divided too (stacks, no overwrite).
  const boosted = { ...ev(), petChance: (1795758 - 99 * 25) / 2 };
  near(skillingOneIn(boosted, ON), (1795758 - 99 * 25) / 30, 0.01, "outfit stack");
});

test("7. Motherlode Rock golem: ~1/20,000 per pay-dirt at 99 live when on; Nickel rocks untouched", () => {
  const miner = (x, y) => player({ MINING: 99 }, x, y);
  const ev = (p) => ({ player: p, skill: Skill.MINING, petBase: 247200, handled: false });
  near(skillingOneIn(ev(miner(3730, 5650)), OFF), (247200 - 99 * 25) / 5, 0.01, "off");
  near(skillingOneIn(ev(miner(3730, 5650)), ON), (247200 - 99 * 25) / 12.5, 0.01, "on");
  near(skillingOneIn(ev(miner(3730, 5650)), ON), 20000, 500, "on target");
  near(skillingOneIn(ev(miner(3094, 3502)), ON), (247200 - 99 * 25) / 5, 0.01, "nickel outside the mine");
  // Other skilling pets are not touched.
  near(skillingOneIn({ player: miner(3094, 3502), skill: Skill.MINING, petBase: 741600, handled: false }, ON), (741600 - 99 * 25) / 5, 0.01, "clay");
});

// ------------------------------------------------------------------ 2: Chambers of Xeric

function coxPerMega(points, cfg, mode = 0) {
  return withConfig(cfg, () => {
    const rules = [];
    PluginManager.emitCustomEvent("drops:chance", { player: player(), source: "Chambers of Xeric", rules });
    const boost = rules.reduce((v, r) => (CoxRewards.UNIQUES.some((e) => r.pattern.test(e.name)) ? v * r.multiplier : v), 1);
    const unique = Math.min(1, (points / 8676 / 100) * boost);
    const total = CoxRewards.UNIQUES.reduce((s, e) => s + e.weight[mode], 0);
    const tbow = CoxRewards.UNIQUES.find((e) => e.name === "Twisted bow").weight[mode];
    const other = CoxRewards.UNIQUES.find((e) => e.name === "Dragon claws").weight[mode];
    return { mega: 1 / (unique * tbow / total), claws: 1 / (unique * other / total) };
  });
}

test("2. CoX Twisted bow / Elder maul / Kodai: ~1/600 per raid at 25k points when on; other uniques unchanged", () => {
  const off = coxPerMega(25000, OFF, 0);
  near(off.mega, 1041.12, 0.5, "off normal");
  const on = coxPerMega(25000, ON, 0);
  near(on.mega, 600, 0.5, "on normal");
  near(on.claws, off.claws, 0.01, "dragon claws unchanged");
  // Challenge Mode: same weights for the mega-rares; ~1/607 there, other uniques unchanged.
  const cmOff = coxPerMega(25000, OFF, 1);
  const cmOn = coxPerMega(25000, ON, 1);
  near(cmOn.mega, 600, 40, "on challenge mode (~1/563)");
  near(cmOn.claws, cmOff.claws, cmOff.claws * 0.01, "dragon claws within 1% CM");
  for (const name of ["Elder maul", "Kodai insignia"]) {
    withConfig(ON, () => assert.equal(CoxRewards.UNIQUES.find((e) => e.name === name).weight[0], 2 * Tuning._test.COX_WEIGHT_FACTOR));
  }
});

// ------------------------------------------------------------------ 3, 4, 5, 6, 8, 9: NPC tables

const CORP = 319;

test("3. Corp sigils: Elysian ~1/1,500, Spectral & Arcane ~1/600 live when on", () => {
  near(oneIn(CORP, "Spectral sigil", OFF), 1365 / 1.5, 1, "spectral off");
  near(oneIn(CORP, "Elysian sigil", OFF), 4095 / 1.5, 1, "elysian off");
  near(oneIn(CORP, "Spectral sigil", ON), 600, 0.5, "spectral on");
  near(oneIn(CORP, "Arcane sigil", ON), 600, 0.5, "arcane on");
  near(oneIn(CORP, "Elysian sigil", ON), 1500, 0.5, "elysian on");
});

test("4. 1/5,000 boss pets: GWD & Corp Dark core 1/2,000, Dagannoth Kings 1/2,500 live when on", () => {
  const cases = [
    ["General Graardor", "Pet General Graardor", 2000], ["Kree'arra", "Pet Kree'arra", 2000],
    ["Commander Zilyana", "Pet Zilyana", 2000], ["K'ril Tsutsaroth", "Pet K'ril Tsutsaroth", 2000],
    ["Corporeal Beast", "Pet dark core", 2000],
    ["Dagannoth Rex", "Pet Dagannoth Rex", 2500], ["Dagannoth Prime", "Pet Dagannoth Prime", 2500],
    ["Dagannoth Supreme", "Pet Dagannoth Supreme", 2500],
  ];
  for (const [npc, item, target] of cases) {
    const id = npcIdByName(npc);
    near(oneIn(id, item, OFF), 5000 / 1.5, 1, `${item} off`);
    near(oneIn(id, item, ON), target, 0.5, `${item} on`);
  }
});

test("5. DT2 Virtus pieces: ~1/1,000 (Vardorvis ~1/1,300) live when on; the stage's other uniques unchanged", () => {
  const cases = [
    ["Duke Sucellus", 1000], ["The Leviathan", 1000], ["The Whisperer", 1024], ["Vardorvis", 1300],
  ];
  for (const [npc, target] of cases) {
    const id = npcIdByName(npc);
    for (const piece of ["Virtus mask", "Virtus robe top", "Virtus robe bottom"]) {
      const off = oneIn(id, piece, OFF);
      near(oneIn(id, piece, ON), target, 1, `${npc} ${piece} on`);
      if (npc === "The Whisperer") near(off, 1024, 1, "whisperer off");
    }
  }
  const duke = npcIdByName("Duke Sucellus");
  near(oneIn(duke, "Chromium ingot", ON), oneIn(duke, "Chromium ingot", OFF), 0.01, "chromium unchanged");
  near(oneIn(duke, "Eye of the Duke", ON), oneIn(duke, "Eye of the Duke", OFF), 0.01, "eye unchanged");
});

test("6. Nightmare orbs: ~1/450 (group Nightmare) and ~1/700 (Phosani's) live when on", () => {
  for (const orb of ["Eldritch orb", "Harmonised orb", "Volatile orb"]) {
    const nm = npcIdByName("The Nightmare");
    const ph = npcIdByName("Phosani's Nightmare");
    near(oneIn(nm, orb, OFF), 640, 0.5, `${orb} nm off`);
    near(oneIn(ph, orb, OFF), 1600 / 1.5, 0.5, `${orb} ph off`);
    near(oneIn(nm, orb, ON), 450, 0.5, `${orb} nm on`);
    near(oneIn(ph, orb, ON), 700, 0.5, `${orb} ph on`);
  }
});

test("8. Zulrah mutagens ~1/2,500 per kill and Draconic/Skeletal visages ~1/2,000 live when on", () => {
  const zulrah = npcIdByName("Zulrah");
  for (const m of ["Tanzanite mutagen", "Magma mutagen"]) {
    near(oneIn(zulrah, m, OFF), 4369.25, 1, `${m} off`);
    near(oneIn(zulrah, m, ON), 2500, 0.5, `${m} on`);
  }
  const bosses = [[npcIdByName("Vorkath"), "Draconic visage"], [npcIdByName("Vorkath"), "Skeletal visage"], [npcIdByName("King Black Dragon"), "Draconic visage"]];
  for (const [id, item] of bosses) {
    near(oneIn(id, item, OFF), 5000 / 1.5, 1, `${item} boss off`);
    near(oneIn(id, item, ON), 2000, 0.5, `${item} boss on`);
  }
  const wild = new Set([7861, 7862, 7863]);
  for (const name of ["Black dragon", "Iron dragon", "Steel dragon", "Mithril dragon", "Lava dragon", "Frost dragon",
    "Brutal black dragon", "Brutal blue dragon", "Brutal red dragon", "Skeletal Wyvern", "Adamant dragon", "Rune dragon"]) {
    const id = npcIdByName(name, (i) => !wild.has(i));
    near(oneIn(id, "Draconic visage", ON), 2000, 0.5, `${name} visage on`);
  }
  near(oneIn(7861, "Draconic visage", ON), 2000, 0.5, "wilderness black dragon on");
  near(oneIn(7861, "Draconic visage", OFF), 5000, 0.5, "wilderness black dragon off");
  near(oneIn(npcIdByName("Iron dragon"), "Draconic visage", OFF), 10000, 0.5, "iron dragon off");
});

test("9. Pets missing the server boost: Scurry, Moxi 1/2,000; Smolcano stays 1/1,500; Tiny Tempor 1/4,000; Abyssal protector 1/2,000", () => {
  near(oneIn(npcIdByName("Scurrius"), "Scurry", OFF), 3000, 0.5, "scurry off");
  near(oneIn(npcIdByName("Scurrius"), "Scurry", ON), 2000, 0.5, "scurry on");
  near(oneIn(npcIdByName("Amoxliatl"), "Moxi", OFF), 3000, 0.5, "moxi off");
  near(oneIn(npcIdByName("Amoxliatl"), "Moxi", ON), 2000, 0.5, "moxi on");
  near(oneIn(npcIdByName("Zalcano"), "Smolcano", OFF), 1500, 0.5, "smolcano off");
  near(oneIn(npcIdByName("Zalcano"), "Smolcano", ON), 1500, 0.5, "smolcano on");

  const tempor = (cfg) => withConfig(cfg, () => {
    const rules = [];
    PluginManager.emitCustomEvent("drops:chance", { player: player(), source: "Tempoross", rules });
    return rules.reduce((v, r) => (r.pattern.test("Tiny tempor") ? v * r.multiplier : v), 1);
  });
  assert.equal(tempor(OFF), 1);
  near(8000 / tempor(ON), 4000, 0.01, "tiny tempor on");
  withConfig(ON, () => {
    const rules = [];
    PluginManager.emitCustomEvent("drops:chance", { player: player(), source: "Tempoross", rules });
    assert.ok(!rules.some((r) => r.pattern.test("Dragon harpoon")), "other Tempoross uniques untouched");
  });

  assert.equal(withConfig(OFF, () => GotrRewards.DATA.search.pet.chance), 4000);
  assert.equal(withConfig(ON, () => GotrRewards.DATA.search.pet.chance), 2000);

  assert.equal(typeof globalThis.__valBranPetRate, "function", "Bran's rate hook installed");
  assert.equal(withConfig(OFF, () => globalThis.__valBranPetRate(3000)), 3000);
  assert.equal(withConfig(OFF, () => globalThis.__valBranPetRate(1500)), 1500);
  near(withConfig(ON, () => globalThis.__valBranPetRate(3000)), 2000, 0.01, "bran on");
  near(withConfig(ON, () => globalThis.__valBranPetRate(1500)), 1000, 0.01, "bran sacrifice on");
});

test("with the switch off no tuning rule is added anywhere", () => {
  withConfig(OFF, () => {
    const rules = chanceRulesFor(CORP, player());
    assert.ok(!rules.some((r) => r.pattern.test("Elysian sigil") && r.multiplier === 2730 / 1500));
    assert.equal(CoxRewards.UNIQUES.find((e) => e.name === "Twisted bow").weight[0], 2);
  });
});
