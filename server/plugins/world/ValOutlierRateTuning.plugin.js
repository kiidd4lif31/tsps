"use strict";

/**
 * Val: outlier pet & mega-rare rate tuning for a ~5 player server (9 approved adjustments).
 *
 * Existing live boosts this builds on: world.json "Pets:skillingPetMultiplier": 5 (skilling pets) and
 * "NpcDrops:bossRareMultiplier": 1.5 (a boss's collection-log uniques, pets and jars). Each rule below adds only the
 * extra factor that turns the CURRENT live rate into the approved target, so nothing is boosted twice.
 *
 *  1. Rift guardian: normal altars 1,795,758 - 25*99 = 1,793,283 / 5 = 1/358,657 -> x3 = ~1/119,552 per essence at 99.
 *     Every Rift guardian roll (altars, Ourania, Arceuus blood) gets the same x3.
 *  2. Chambers of Xeric mega-rares (Twisted bow, Elder maul, Kodai insignia): 25k pts = 2.8815% unique, 2/60 each
 *     = 1/1,041 -> ~1/600 (~x1.735). The unique chance rises by F and the three mega-rare weights by k, chosen so
 *     every other unique keeps its chance: k = 1.7352, F = 1.0735 (normal and Challenge Mode).
 *  3. Corporeal Beast sigils (access 1/585, x1.5 live): Spectral & Arcane 3/7 -> 1/910 -> ~1/600 (x1.5167);
 *     Elysian 1/7 -> 1/2,730 -> ~1/1,500 (x1.82).
 *  4. 1/5,000 boss pets (x1.5 live = 1/3,333): GWD generals & Corp Dark core -> 1/2,000 (x5/3);
 *     Dagannoth Kings -> 1/2,500 (x4/3).
 *  5. DT2 Virtus pieces (x1.5 live): Duke 1/1,440, Leviathan 1/1,536 -> ~1/1,000; Whisperer already 1/1,024 (unchanged);
 *     Vardorvis 1/2,176 -> ~1/1,300. Only the Virtus rows are boosted, so the other uniques of the stage keep theirs.
 *  6. Nightmare orbs (x1.5 live): group Nightmare 1/640 -> ~1/450 (x1.4222); Phosani's 1/1,066.7 -> ~1/700 (x1.5238).
 *  7. Motherlode Mine Rock golem: 247,200 - 25*99 = 244,725 / 5 = 1/48,945 -> x2.5 = ~1/19,578 per pay-dirt at 99.
 *     Only pay-dirt rolls (player inside the mine's map square); Nickel rocks share the 247,200 base and are untouched.
 *  8. Zulrah mutagens (two rolls, x1.5 live): each 1/4,369 per kill -> ~1/2,500 per kill (x1.7478 per roll).
 *     Draconic / Skeletal visages -> ~1/2,000: Vorkath & KBD 1/3,333 (x5/3); other dragons get the factor that brings
 *     their base to 1/2,000 (1/10,000 x5, 1/9,000 x4.5, 1/8,000 x4, Wilderness black dragons 1/5,000 x2.5).
 *  9. Pets without the boss boost: Scurry & Moxi 1/3,000 -> 1/2,000; Bran 1/3,000 -> 1/2,000 (sacrifice 1/1,500 ->
 *     1/1,000, still doubled); Smolcano already 1/2,250 x1.5 = 1/1,500 (unchanged); Tiny Tempor 1/8,000 -> 1/4,000;
 *     Abyssal protector 1/4,000 -> 1/2,000 per search.
 *
 * How: NPC tables through "npc-drops:chance" rules matched by row name; Tempoross through "drops:chance"; the
 * skilling pets by turning the roll's denominator into petChance / factor before Pets.plugin.js rolls it (this
 * listener is moved to the front of the hook list, and divides an outfit-boosted petChance too); CoX by a
 * "drops:chance" unique boost plus getters on the mega-rare weights; Abyssal protector by a getter on its search
 * chance; Bran by a getter on the Royal Titans' claim/sacrifice pet rate constants.
 *
 * Switch "Val:outlierRateTuning" (unset in world.json): on for the live server, off under node --test so every base
 * rate test keeps its behaviour; an explicit world.json / world.local.json boolean wins.
 */

const SWITCH = "Val:outlierRateTuning";
const MAX_XP = 200_000_000;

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

// ---------------------------------------------------------------- NPC drop tables

/** Exact per-roll mutagen factor for 1/2,500 per kill over Zulrah's two rolls (live 1.5x included in the target). */
const MUTAGEN_FACTOR = 13107 * (1 - Math.sqrt(1 - 1 / 2500)) / 1.5;

const GWD_PET = /^Pet (General Graardor|Kree'arra|Zilyana|K'ril Tsutsaroth)$/;
const DK_PET = /^Pet Dagannoth (Rex|Prime|Supreme)$/;
const ORB = /^(Eldritch|Harmonised|Volatile) orb$/;
const VIRTUS = /^Virtus (mask|robe top|robe bottom)$/;
const DRAGON_VISAGE_FACTOR = new Map([
  ["black dragon", 5], ["brutal black dragon", 5], ["brutal blue dragon", 5], ["brutal red dragon", 5],
  ["iron dragon", 5], ["steel dragon", 5], ["mithril dragon", 5], ["lava dragon", 5], ["frost dragon", 5],
  ["skeletal wyvern", 5], ["adamant dragon", 4.5], ["rune dragon", 4],
]);

/** The extra rules for one kill, by the kill's source name (the NPC's name). */
function rulesFor(source, npcId = null) {
  const name = String(source ?? "").trim();
  const lower = name.toLowerCase();
  const rules = [];
  const add = (pattern, multiplier) => rules.push({ pattern, multiplier });
  if (GWD_SOURCES.has(lower)) add(GWD_PET, 5 / 3);
  if (lower === "corporeal beast") {
    add(/^Pet dark core$/, 5 / 3);
    add(/^(Spectral|Arcane) sigil$/, 910 / 600);
    add(/^Elysian sigil$/, 2730 / 1500);
  }
  if (/^dagannoth (rex|prime|supreme)$/.test(lower)) add(DK_PET, 4 / 3);
  if (lower === "duke sucellus") add(VIRTUS, 1440 / 1000);
  if (lower === "the leviathan") add(VIRTUS, 1536 / 1000);
  if (lower === "vardorvis") add(VIRTUS, 2176 / 1300);
  if (lower === "the nightmare") add(ORB, 640 / 450);
  if (lower === "phosani's nightmare") add(ORB, (1600 / 1.5) / 700);
  if (lower === "zulrah") add(/^(Tanzanite|Magma) mutagen$/, MUTAGEN_FACTOR);
  if (lower === "vorkath") add(/^(Draconic|Skeletal) visage$/, 5 / 3);
  if (lower === "king black dragon") add(/^Draconic visage$/, 5 / 3);
  if (DRAGON_VISAGE_FACTOR.has(lower)) {
    // Wilderness Black dragons (npc 7861-7863) use the 1/5,000 table; the others 1/10,000.
    const factor = lower === "black dragon" && WILDERNESS_BLACK_DRAGONS.has(npcId) ? 2.5 : DRAGON_VISAGE_FACTOR.get(lower);
    add(/^Draconic visage$/, factor);
  }
  if (lower === "scurrius") add(/^Scurry$/, 1.5);
  if (lower === "amoxliatl") add(/^Moxi$/, 1.5);
  return rules;
}
const WILDERNESS_BLACK_DRAGONS = new Set([7861, 7862, 7863]);
const GWD_SOURCES = new Set(["general graardor", "kree'arra", "commander zilyana", "k'ril tsutsaroth"]);

let core = null;

function npcName(request) {
  if (request?.source) return String(request.source);
  const npc = request?.npc;
  const name = (npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.())?.getName?.();
  if (name) return String(name);
  const id = Number(request?.npcId ?? npc?.getId?.());
  return Number.isInteger(id) ? String(core?.CacheDefinitions?.getNpc?.(id)?.name ?? "") : "";
}

function npcDropChance(request) {
  if (!request?.player || !Array.isArray(request.rules) || !isEnabled()) return;
  try {
    request.rules.push(...rulesFor(npcName(request), Number(request.npcId ?? request.npc?.getId?.())));
  } catch {
    // Never break a drop roll.
  }
}

// ---------------------------------------------------------------- Tempoross / Chambers of Xeric

function dropChance(request) {
  if (!request?.player || !Array.isArray(request.rules) || !isEnabled()) return;
  const source = String(request.source ?? "").trim().toLowerCase();
  if (source === "tempoross") request.rules.push({ pattern: /^Tiny tempor$/i, multiplier: 2 });
  if (source === "chambers of xeric") request.rules.push({ pattern: /^Twisted bow$/, multiplier: COX_UNIQUE_FACTOR });
}

const COX_MEGA_NAMES = new Set(["Twisted bow", "Elder maul", "Kodai insignia"]);
const COX_TARGET_FACTOR = (25000 / 8676 / 100 * 2 / 60) ** -1 / 600;
// The unique-chance factor F cancels out of the mega-rare share, so the mega-rare weight factor k is the target
// factor itself; F = (54 + 6k) / 60 then keeps every other unique's chance exactly as it was.
const COX_WEIGHT_FACTOR = COX_TARGET_FACTOR;
const COX_UNIQUE_FACTOR = (54 + 6 * COX_WEIGHT_FACTOR) / 60;

const coxOriginalWeights = new WeakMap();

function tuneCoxWeights() {
  let Rewards;
  try {
    Rewards = require("../minigames/cox/Rewards.ChambersOfXeric");
  } catch {
    return false;
  }
  if (!Array.isArray(Rewards.UNIQUES)) return false;
  for (const entry of Rewards.UNIQUES) {
    if (!COX_MEGA_NAMES.has(entry.name) || coxOriginalWeights.has(entry)) continue;
    const base = [...entry.weight];
    coxOriginalWeights.set(entry, base);
    const tuned = [];
    for (let mode = 0; mode < base.length; mode++) {
      Object.defineProperty(tuned, mode, {
        enumerable: true,
        configurable: true,
        get: () => (isEnabled() ? base[mode] * COX_WEIGHT_FACTOR : base[mode]),
      });
    }
    entry.weight = tuned;
  }
  return true;
}

// ---------------------------------------------------------------- Abyssal protector

let gotrPet = null;
function tuneGotrPet() {
  let Rewards;
  try {
    Rewards = require("../minigames/guardiansoftherift/RewardsGuardian.GuardiansOfTheRift");
  } catch {
    return false;
  }
  const pet = Rewards.DATA?.search?.pet;
  if (!pet || gotrPet) return !!gotrPet;
  const base = Number(pet.chance);
  gotrPet = { pet, base };
  Object.defineProperty(pet, "chance", {
    enumerable: true,
    configurable: true,
    get: () => (isEnabled() ? base / 2 : base),
  });
  return true;
}

// ---------------------------------------------------------------- Bran (Royal Titans claims)

/** Corpse.RoyalTitans' branPetRate asks this for each claim's rate: 1/3,000 -> 1/2,000, sacrifice 1/1,500 -> 1/1,000. */
function branPetRate(base) {
  return isEnabled() ? base / 1.5 : base;
}

function tuneBran() {
  globalThis.__valBranPetRate = branPetRate;
  return true;
}

// ---------------------------------------------------------------- skilling pets

const ROCK_GOLEM_BASE = 247200;
const MINE = { minX: 3712, maxX: 3775, minY: 5632, maxY: 5695 };
const PET_ROLL_EVENTS = ["runecrafting:success", "pets:skilling-roll"];

function inMotherlodeMine(player) {
  const loc = player?.getLocation?.();
  if (!loc) return false;
  const x = loc.getX(), y = loc.getY();
  return x >= MINE.minX && x <= MINE.maxX && y >= MINE.minY && y <= MINE.maxY;
}

function skillPetFactor(event) {
  const skill = event.skill;
  const Skill = core?.Skill;
  if (Skill && skill === Skill.RUNECRAFTING) return 3;
  if ((!Skill || skill === Skill.MINING) && Number(event.petBase) === ROCK_GOLEM_BASE && inMotherlodeMine(event.player)) return 2.5;
  return 1;
}

function tuneSkillPetRoll(event) {
  if (!event?.player || event.petRolled === true || event.handled === true || !isEnabled()) return;
  try {
    const factor = skillPetFactor(event);
    if (!(factor > 1)) return;
    if (Number.isFinite(event.petChance) && event.petChance > 0) {
      event.petChance = event.petChance / factor;
      return;
    }
    if (Number.isFinite(event.petBase) && event.petBase > 0) {
      const skills = event.player.getSkillManager();
      const denom = (event.petBase - skills.getMaxLevel(event.skill) * 25) / (skills.getExperience(event.skill) >= MAX_XP ? 15 : 1);
      if (denom > 0) event.petChance = denom / factor;
    }
  } catch {
    // Never break a pet roll.
  }
}

function prioritizeHooks() {
  const map = pluginManager()?.customEventHooks;
  if (!map || typeof map.get !== "function") return false;
  let moved = 0;
  for (const name of PET_ROLL_EVENTS) {
    const hooks = map.get(name);
    if (!Array.isArray(hooks)) continue;
    const idx = hooks.findIndex((h) => h?.handler === tuneSkillPetRoll);
    if (idx > 0) hooks.unshift(hooks.splice(idx, 1)[0]);
    if (idx >= 0) moved++;
  }
  return moved > 0;
}

function installAll() {
  tuneCoxWeights();
  tuneGotrPet();
  tuneBran();
  prioritizeHooks();
}

module.exports = {
  name: "ValOutlierRateTuning",
  description: "Tunes 9 outlier pet and mega-rare rates for Val's live server (Val:outlierRateTuning).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Tune outlier pet and mega-rare rates",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Rift guardian x3, CoX mega-rares ~1/600, Corp sigils, 1/5,000 boss pets, Virtus, Nightmare orbs, Motherlode Rock golem x2.5, Zulrah mutagens and visages, Scurry/Bran/Moxi/Tiny Tempor/Abyssal protector.",
    },
  },
  register(api) {
    core = api.core ?? null;
    installAll();
    api.onServerStartup?.(installAll);
    api.onCustomEvent?.("npc-drops:chance", npcDropChance);
    api.onCustomEvent?.("drops:chance", dropChance);
    for (const name of PET_ROLL_EVENTS) api.onCustomEvent?.(name, tuneSkillPetRoll);
  },
};

module.exports._test = {
  SWITCH, isEnabled, rulesFor, npcDropChance, dropChance, tuneSkillPetRoll, skillPetFactor, prioritizeHooks,
  tuneCoxWeights, tuneGotrPet, tuneBran, branPetRate, installAll, MUTAGEN_FACTOR, COX_WEIGHT_FACTOR, COX_UNIQUE_FACTOR, COX_TARGET_FACTOR,
};
