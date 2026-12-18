/**
 * Val: Frost dragon bones give 30,000 Prayer XP on the Chaos altar or a gilded altar with both incense burners lit
 * (350% of the burying XP) for a normal or Ironman account under 99 Prayer, at the 15x skilling rate.
 * - bones.json keeps Frost dragon bones (frost_dragon_bones, 31729) at 100 burying XP and Frost dragon bonemeal
 *   (pot_bonemeal_frost_dragon) at 400. With the switch on, this plugin makes those two rows' `xp` read
 *   2000 / 3.5 (571.428...) and 8000 / 3.5 (2285.714...): 3.5 x 571.428... = 2000, x 15 = 30,000 exactly.
 *   Burying gives 571.428... x 15 = 8,571.4; the Ectofuntus keeps its 4x burying XP, 34,285.7 at 15x.
 * - The rows are the objects Prayer, BoneAltars (through "prayer:bone"), the bonecrusher and the Ectofuntus read,
 *   so every use of the bones follows. The value is read on every access, so the switch applies at once.
 * - Dragon bones (72) and Superior dragon bones (150) and every other bone are untouched.
 * - The Edgeville hub gilded altar gives 18.5x burying XP (bone-altars.json), so Frost dragon bones give
 *   10,571.428... x 15 = 158,571.4 there with the switch on.
 *
 * Switch "Val:frostDragonBonesXp" (unset in world.json): on for the live server, off under node --test so the base
 * Prayer, altar and Ectofuntus tests keep OSRS values; an explicit world.json / world.local.json value wins.
 */
const DATA = require("./data/bones.json");

const SWITCH = "Val:frostDragonBonesXp";
const ALTAR_SCALE = 3.5; // Chaos altar, gilded altar with 2 lit burners
const RATE = 15; // XpRates skilling rate for normal / Ironman accounts under 99
const TARGET_ALTAR_XP = 30_000;
const BOOSTED_BONE_XP = TARGET_ALTAR_XP / RATE / ALTAR_SCALE; // 571.428571...
const BOOSTED_BONEMEAL_XP = BOOSTED_BONE_XP * 4; // the Ectofuntus gives 4x burying XP

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    try {
      return require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager;
    } catch {
      return null;
    }
  }
}

function isEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

/** Makes `row.xp` read `boosted` while the switch is on, and its bones.json value otherwise. */
const gated = new WeakSet();

function gate(row, boosted) {
  if (!row || gated.has(row)) return false;
  const original = row.xp;
  Object.defineProperty(row, "xp", {
    enumerable: true,
    configurable: true,
    get: () => (isEnabled() ? boosted : original),
    set: (value) => { /* bones.json rows are not meant to be rewritten elsewhere */ void value; },
  });
  gated.add(row);
  return true;
}

function install() {
  const bone = DATA.bones.find((row) => row.obj === "frost_dragon_bones");
  const meal = DATA.bonemeal.find((row) => row.obj === "pot_bonemeal_frost_dragon");
  return [gate(bone, BOOSTED_BONE_XP), gate(meal, BOOSTED_BONEMEAL_XP)];
}

install();

module.exports = {
  name: "ValFrostDragonBonesXp",
  description: "Frost dragon bones give 30,000 Prayer XP on the Chaos altar or a 2-burner gilded altar at the 15x rate (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Frost dragon bones 30,000 Prayer XP at the Chaos / gilded altar",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Frost dragon bones give 30,000 Prayer XP offered on the Chaos altar or a gilded altar with both burners lit (8,571.4 buried) at the 15x Prayer rate.",
    },
  },
  _test: { isEnabled, install, SWITCH, BOOSTED_BONE_XP, BOOSTED_BONEMEAL_XP, TARGET_ALTAR_XP },
  register() {},
};
