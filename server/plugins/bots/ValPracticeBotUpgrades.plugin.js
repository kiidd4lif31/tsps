"use strict";

/**
 * Val: Edgeville Safe 1v1 PK Practice Ring bot upgrades.
 *
 * Practice-ring bots only (deployed with source "practice-ring", or marked by the ring bounds):
 *  - tiered, strong PvP gear (Easy stays beatable; Hard/Elite wear top NH gear),
 *  - mage swaps: swap into mage gear + staff, cast, swap back (Easy/Medium simple standard spells,
 *    Hard/Elite full NH tribrid with Ice/Blood Barrage, freeze into spec),
 *  - potions: boosts before/during fights, re-pot when boosts drop, hearts, angler overheal,
 *  - mithril seeds to step off a death-dot (DD, standing on the opponent's tile), even while frozen.
 *
 * Switch "Val:practiceBotUpgrades": unset in world.json; ON live outside node --test,
 * OFF under node --test; an explicit boolean in world.json / world.local.json wins.
 * With the switch off every practice bot behaves exactly as before.
 */

const SWITCH = "Val:practiceBotUpgrades";

const PvpEffects = require("./bot-scripts/pvp/PvpEffects.BotScripts");
const FreezeMemory = require("./bot-scripts/pvp/FreezeMemory.BotScripts");
const Game = require("./bot-scripts/pvp/Game.BotScripts");

const SEED_ID = 299;
const FLOWER_IDS = new Set([2980, 2981, 2982, 2983, 2984, 2985, 2986, 2987, 2988]);
const RING = Object.freeze({ minX: 3076, maxX: 3082, minY: 3488, maxY: 3497, z: 0 });

// Item ids (server item definitions).
const I = Object.freeze({
  INITIATE_SALLET: 5574, INITIATE_HAUBERK: 5575, INITIATE_CUISSE: 5576, ADAMANT_GLOVES: 7459,
  MITHRIL_DEFENDER: 8848, CLIMBING_BOOTS: 3105, OBSIDIAN_CAPE: 6568, GLORY: 1704, BERSERKER_RING: 6737,
  DSCIM: 4587, DDS: 5698, MYSTIC_FIRE_STAFF: 1401, MYSTIC_HAT: 4089, MYSTIC_TOP: 4091, MYSTIC_BOTTOM: 4093,
  FIRE_RUNE: 554, AIR_RUNE: 556, BLOOD_RUNE: 565, DEATH_RUNE: 560, WATER_RUNE: 555, SOUL_RUNE: 566,
  SUPER_ATTACK: 2436, SUPER_STRENGTH: 2440, SHARK: 385, KARAMBWAN: 3144,
  NEITIZNOT: 10828, FIRE_CAPE: 6570, FURY: 6585, WHIP: 4151, FIGHTER_TORSO: 10551, DRAGON_DEFENDER: 12954,
  DRAGON_PLATELEGS: 4087, BARROWS_GLOVES: 7462, DRAGON_BOOTS: 11840, BERSERKER_RING_I: 11773,
  AGS: 11802, RCB: 9185, DRAGONSTONE_BOLTS_E: 9244, BLACK_DHIDE_BODY: 2503, BLACK_DHIDE_CHAPS: 2497,
  SUPER_COMBAT: 12695, RANGING: 2444, BREW: 6685, RESTORE: 3024, SEEDS: 299,
  ARMADYL_CROSSBOW: 11785, ZARYTE_CROSSBOW: 26374, DIAMOND_DRAGON_BOLTS_E: 21946, OPAL_DRAGON_BOLTS_E: 21932,
  ARMADYL_HELMET: 11826, ARMADYL_CHESTPLATE: 11828, ARMADYL_CHAINSKIRT: 11830,
  ASSEMBLER: 22109, INFERNAL_CAPE: 21295, ANGUISH: 19547, TORTURE: 19553, OCCULT: 12002,
  IMBUED_SARADOMIN_CAPE: 21791, AHRIMS_HOOD: 4708, AHRIMS_TOP: 4712, AHRIMS_SKIRT: 4714,
  ANCESTRAL_HAT: 21018, ANCESTRAL_TOP: 21021, ANCESTRAL_BOTTOM: 21024, KODAI: 21006, ANCIENT_SCEPTRE: 27624,
  ETERNAL_BOOTS: 13235, PEGASIAN_BOOTS: 13237, PRIMORDIAL_BOOTS: 13239, ZARYTE_VAMBRACES: 26235,
  FEROCIOUS_GLOVES: 22981, DRAGON_CLAWS: 13652, VOIDWAKER: 27690, ABYSSAL_TENTACLE: 12006,
  NEITIZNOT_FACEGUARD: 24271, AVERNIC_DEFENDER: 22322, BANDOS_CHESTPLATE: 11832, BANDOS_TASSETS: 11834,
  ANGLERFISH: 13441, SATURATED_HEART: 27641, IMBUED_HEART: 20724, MAGUS_RING: 25486, VENATOR_RING: 25487,
  ARCHERS_RING_I: 11771, SEERS_RING_I: 11770, GRANITE_MAUL: 4153, MASORI_BODY_F: 27238, MASORI_CHAPS_F: 27241,
  MASORI_MASK_F: 27235,
});

/**
 * Practice kits. equipment: worn at the start. inventory: up to 28 slots.
 * magic: spell plan. style: preferred combat style recorded for the engine.
 */
const PRACTICE_KITS = Object.freeze({
  novice: Object.freeze({
    tier: "easy",
    style: "melee",
    spellbook: "normal",
    magic: Object.freeze({ mode: "simple", spell: "Fire Wave", freeze: null, chance: 0.12, staff: I.MYSTIC_FIRE_STAFF }),
    equipment: Object.freeze([
      [I.INITIATE_SALLET, 1], [I.OBSIDIAN_CAPE, 1], [I.GLORY, 1], [I.DSCIM, 1], [I.INITIATE_HAUBERK, 1],
      [I.MITHRIL_DEFENDER, 1], [I.INITIATE_CUISSE, 1], [I.ADAMANT_GLOVES, 1], [I.CLIMBING_BOOTS, 1], [I.BERSERKER_RING, 1],
    ]),
    inventory: Object.freeze([
      [I.DDS, 1], [I.MYSTIC_FIRE_STAFF, 1], [I.MYSTIC_TOP, 1], [I.MYSTIC_BOTTOM, 1],
      [I.SUPER_ATTACK, 1], [I.SUPER_STRENGTH, 1], [I.AIR_RUNE, 200], [I.BLOOD_RUNE, 60],
      [I.KARAMBWAN, 1], [I.KARAMBWAN, 1], [I.KARAMBWAN, 1],
      ...Array.from({ length: 17 }, () => [I.SHARK, 1]),
    ]),
    seeds: 0,
  }),
  standard: Object.freeze({
    tier: "medium",
    style: "hybrid",
    spellbook: "normal",
    magic: Object.freeze({ mode: "simple", spell: "Earth Wave", freeze: "Snare", chance: 0.4, staff: I.MYSTIC_FIRE_STAFF }),
    equipment: Object.freeze([
      [I.NEITIZNOT, 1], [I.FIRE_CAPE, 1], [I.FURY, 1], [I.WHIP, 1], [I.FIGHTER_TORSO, 1],
      [I.DRAGON_DEFENDER, 1], [I.DRAGON_PLATELEGS, 1], [I.BARROWS_GLOVES, 1], [I.DRAGON_BOOTS, 1], [I.BERSERKER_RING_I, 1],
    ]),
    inventory: Object.freeze([
      [I.AGS, 1], [I.RCB, 1], [I.DRAGONSTONE_BOLTS_E, 100], [I.MYSTIC_FIRE_STAFF, 1],
      [I.MYSTIC_TOP, 1], [I.MYSTIC_BOTTOM, 1], [I.BLACK_DHIDE_BODY, 1], [I.BLACK_DHIDE_CHAPS, 1],
      [I.SUPER_COMBAT, 1], [I.RANGING, 1], [I.BREW, 1], [I.RESTORE, 1], [I.RESTORE, 1],
      [I.AIR_RUNE, 400], [I.BLOOD_RUNE, 120], [I.EARTH_RUNE ?? 557, 200], [I.NATURE_RUNE ?? 561, 100],
      [I.SEEDS, 3], [I.WATER_RUNE, 200],
      [I.KARAMBWAN, 1], [I.KARAMBWAN, 1], [I.KARAMBWAN, 1], [I.KARAMBWAN, 1],
      ...Array.from({ length: 5 }, () => [I.SHARK, 1]),
    ]),
    seeds: 3,
  }),
  veteran: Object.freeze({
    tier: "hard",
    style: "hybrid",
    spellbook: "ancient",
    magic: Object.freeze({ mode: "nh", spell: "Ice Barrage", blood: "Blood Barrage", chance: 0.85, staff: I.ANCIENT_SCEPTRE }),
    equipment: Object.freeze([
      [I.ARMADYL_HELMET, 1], [I.ASSEMBLER, 1], [I.ANGUISH, 1], [I.ARMADYL_CROSSBOW, 1], [I.ARMADYL_CHESTPLATE, 1],
      [I.ARMADYL_CHAINSKIRT, 1], [I.BARROWS_GLOVES, 1], [I.DRAGON_BOOTS, 1], [I.ARCHERS_RING_I, 1],
      [I.DIAMOND_DRAGON_BOLTS_E, 150],
    ]),
    inventory: Object.freeze([
      [I.ANCIENT_SCEPTRE, 1], [I.WHIP, 1], [I.DRAGON_CLAWS, 1], [I.AGS, 1],
      [I.AHRIMS_HOOD, 1], [I.AHRIMS_TOP, 1], [I.AHRIMS_SKIRT, 1], [I.OCCULT, 1], [I.IMBUED_SARADOMIN_CAPE, 1],
      [I.BLACK_DHIDE_BODY, 1], [I.BLACK_DHIDE_CHAPS, 1],
      [I.BLOOD_RUNE, 600], [I.DEATH_RUNE, 800], [I.WATER_RUNE, 1200], [I.SOUL_RUNE, 400],
      [I.SUPER_COMBAT, 1], [I.RANGING, 1], [I.IMBUED_HEART, 1],
      [I.BREW, 1], [I.BREW, 1], [I.RESTORE, 1], [I.RESTORE, 1],
      [I.ANGLERFISH, 1], [I.ANGLERFISH, 1], [I.ANGLERFISH, 1],
      [I.KARAMBWAN, 1], [I.KARAMBWAN, 1],
      [I.SEEDS, 5],
    ]),
    seeds: 5,
  }),
  elite: Object.freeze({
    tier: "elite",
    style: "hybrid",
    spellbook: "ancient",
    magic: Object.freeze({ mode: "nh", spell: "Ice Barrage", blood: "Blood Barrage", chance: 0.97, staff: I.KODAI }),
    equipment: Object.freeze([
      [I.MASORI_MASK_F, 1], [I.INFERNAL_CAPE, 1], [I.ANGUISH, 1], [I.ZARYTE_CROSSBOW, 1], [I.MASORI_BODY_F, 1],
      [I.MASORI_CHAPS_F, 1], [I.ZARYTE_VAMBRACES, 1], [I.PEGASIAN_BOOTS, 1], [I.VENATOR_RING, 1],
      [I.DIAMOND_DRAGON_BOLTS_E, 200],
    ]),
    inventory: Object.freeze([
      [I.KODAI, 1], [I.ABYSSAL_TENTACLE, 1], [I.DRAGON_CLAWS, 1], [I.VOIDWAKER, 1], [I.AGS, 1],
      [I.ANCESTRAL_HAT, 1], [I.ANCESTRAL_TOP, 1], [I.ANCESTRAL_BOTTOM, 1], [I.OCCULT, 1], [I.IMBUED_SARADOMIN_CAPE, 1],
      [I.ETERNAL_BOOTS, 1],
      [I.BLOOD_RUNE, 800], [I.DEATH_RUNE, 1000], [I.SOUL_RUNE, 500],
      [I.SUPER_COMBAT, 1], [I.RANGING, 1], [I.SATURATED_HEART, 1],
      [I.BREW, 1], [I.BREW, 1], [I.RESTORE, 1], [I.RESTORE, 1], [I.RESTORE, 1],
      [I.ANGLERFISH, 1], [I.ANGLERFISH, 1], [I.ANGLERFISH, 1], [I.ANGLERFISH, 1],
      [I.KARAMBWAN, 1], [I.SEEDS, 8],
    ]),
    seeds: 8,
  }),
});

let api = null;
const practiceNames = new Set();
const plantedFlowers = []; // { x, y, z, at }

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    return null;
  }
}

function isEnabled() {
  const pm = api ?? pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function core() {
  return (api && api.core) || pluginManager()?.getCoreApi?.() || null;
}

function playerObject(player) {
  const c = core();
  if (!player || !c) return null;
  if (typeof player.getInventory === "function") return player;
  try {
    const { BotServer } = {};
    void BotServer;
  } catch {}
  // Handles: resolve through the SDK handle table.
  try {
    const Server = require("../player-sdk/Server.PlayerSdk");
    const cls = Server.BotServer ?? Server.Server ?? null;
    const resolved = cls?.playerOf?.(player);
    if (resolved && typeof resolved.getInventory === "function") return resolved;
  } catch {}
  const name = Game.server().name(player);
  const found = name ? c.World.getPlayerByName?.(name) : null;
  if (found && typeof found.getInventory === "function") return found;
  if (found && typeof found.isPresent === "function" && found.isPresent()) return found.get();
  return null;
}

function keyOf(player) {
  try {
    const n = Game.server().name(player);
    return n ? String(n).toLowerCase() : null;
  } catch {
    return null;
  }
}

function rememberSpawn(event) {
  const spawned = event?.result?.spawned;
  if (!Array.isArray(spawned)) return;
  for (const name of spawned) if (name) practiceNames.add(String(name).toLowerCase());
}

function isPracticeBot(player, state) {
  if (state?.roaming?.roamBounds?.id === "edgeville_practice_ring") return true;
  if (state?.pvp?.practiceRingBot === true) return true;
  const key = keyOf(player);
  return !!key && practiceNames.has(key);
}

function active(player, state) {
  return isEnabled() && !!state?.pvp && isPracticeBot(player, state);
}

function kitFor(state) {
  const id = String(state?.pvp?.profileId ?? "standard");
  return PRACTICE_KITS[id] ?? null;
}

function applyPracticeKit(player, state) {
  const kit = kitFor(state);
  if (!kit) return false;
  const p = playerObject(player);
  if (!p) return false;
  const { applySetup, planSetup } = require("../accounts/setup/Setup.AccountSetup");
  const c = core();
  applySetup(p, planSetup({
    replace: ["equipment", "inventory"],
    equipment: kit.equipment.map(([id, amount]) => [id, amount]),
    inventory: kit.inventory.map(([id, amount]) => [id, amount]),
    spellbook: kit.spellbook,
  }, c), c);
  const pvp = state.pvp;
  pvp.practiceRingBot = true;
  pvp.practiceKitApplied = true;
  pvp.preferredCombatStyle = kit.style;
  const slots = Game.data().slots;
  const worn = p.getEquipment().getItems();
  pvp.generatedPrimaryWeaponId = worn[slots.weapon]?.getId?.() ?? null;
  pvp.generatedPrimaryAmmoId = worn[slots.ammunition]?.getId?.() > 0 ? worn[slots.ammunition].getId() : null;
  const inv = p.getInventory().getItems().map((it) => it?.getId?.() ?? -1);
  const specOrder = kit.tier === "elite" ? [I.DRAGON_CLAWS, I.VOIDWAKER, I.AGS] : [I.DRAGON_CLAWS, I.AGS, I.DDS];
  pvp.generatedSpecWeaponId = specOrder.find((id) => inv.includes(id)) ?? null;
  pvp.generatedSpecAmmoId = null;
  pvp.runtimeCombatSnapshot = null;
  return true;
}

function cycleNow(nowMs) {
  const S = Game.server();
  return typeof S.worldCycle === "function" ? Number(S.worldCycle() ?? 0) : Math.floor(nowMs / 600);
}

function inventoryIds(player) {
  return Game.server().inventory(player).map((item, slot) => ({ id: item?.id ?? -1, amount: item?.amount ?? 0, slot }));
}

function findSlot(player, id) {
  return inventoryIds(player).find((e) => e.id === id)?.slot ?? -1;
}

function wornWeapon(player) {
  const slots = Game.data().slots;
  return Game.server().equipment(player)[slots.weapon]?.id ?? -1;
}

function equipFromInventory(player, state, id) {
  if (id <= 0) return false;
  if (wornWeapon(player) === id) return true;
  const slot = findSlot(player, id);
  if (slot < 0) return false;
  PvpEffects.equip(player, id, slot);
  if (state?.pvp) state.pvp.runtimeCombatSnapshot = null;
  return wornWeapon(player) === id;
}

const { equipStyleGear } = require("./bot-scripts/pvp/PvpCombatRuntimeCache.BotScripts");

function equipMageSetup(player, state, kit, profile) {
  equipFromInventory(player, state, kit.magic.staff);
  equipStyleGear(player, "magic", { maxSwitches: Math.max(4, Number(profile?.maxGearSwitches ?? 4)) });
  if (state?.pvp) state.pvp.runtimeCombatSnapshot = null;
}

function targetOverhead(target, style) {
  const prayers = Game.server().overheadPrayers(target) ?? [];
  const id = Game.data().protectingPrayer(style);
  return prayers[id] === true;
}

function distance(player, target) {
  const a = Game.server().location(player);
  const b = Game.server().location(target);
  if (!a || !b || a.z !== b.z) return 99;
  return Game.tileDistance(a, b);
}

function canCast(player, spell) {
  const S = Game.server();
  return typeof S.canCast === "function" ? S.canCast(player, spell) === true : true;
}

function castSpell(player, target, spell, state, nowMs) {
  PvpEffects.castOn(player, target, spell);
  if (/^Ice /.test(spell)) FreezeMemory.recordFreeze(target, spell, nowMs);
  if (state?.pvp) {
    state.pvp.practiceLastCast = { spell, cycle: cycleNow(nowMs) };
    state.pvp.practiceMageSwaps = Number(state.pvp.practiceMageSwaps ?? 0) + 1;
  }
}

/** Pick the melee weapon to rush with (whip/tentacle/scimitar), not a spec weapon. */
function meleeWeaponFor(kit) {
  if (kit.tier === "easy") return I.DSCIM;
  if (kit.tier === "elite") return I.ABYSSAL_TENTACLE;
  return I.WHIP;
}

function rangeWeaponFor(kit) {
  if (kit.tier === "medium") return I.RCB;
  if (kit.tier === "hard") return I.ARMADYL_CROSSBOW;
  if (kit.tier === "elite") return I.ZARYTE_CROSSBOW;
  return -1;
}

function swapBackFromMage(player, state, kit, profile, target) {
  const pvp = state.pvp;
  if (!pvp.practiceMageOut) return false;
  const range = rangeWeaponFor(kit);
  const melee = meleeWeaponFor(kit);
  const d = distance(player, target);
  let weapon = melee;
  let style = "melee";
  if (range > 0 && d > 1 && !targetOverhead(target, "ranged")) {
    weapon = range;
    style = "ranged";
  } else if (targetOverhead(target, "melee") && range > 0 && !targetOverhead(target, "ranged")) {
    weapon = range;
    style = "ranged";
  }
  if (!equipFromInventory(player, state, weapon) && weapon !== melee) {
    equipFromInventory(player, state, melee);
    style = "melee";
  }
  equipStyleGear(player, style, { maxSwitches: Math.max(4, Number(profile?.maxGearSwitches ?? 4)) });
  pvp.runtimeCombatSnapshot = null;
  pvp.practiceMageOut = false;
  pvp.practiceSwappedBack = Number(pvp.practiceSwappedBack ?? 0) + 1;
  return style;
}

// ---------- seeds (death dot) ----------

function sameTile(player, target) {
  return distance(player, target) === 0;
}

function dismissFlowerDialogue(player) {
  try {
    const sdk = PvpEffects.boundSdk(player) ?? Game.server().client(player);
    const dialog = sdk?.getDialog?.();
    if (dialog?.kind === "options") {
      if (typeof sdk.clickDialogByText === "function") sdk.clickDialogByText(/Leave the flowers/i);
      else sdk.sendClickDialog(1);
      return true;
    }
  } catch {}
  return false;
}

function dismissSeedDialogueIfPending(player, pvp) {
  if (pvp.practiceSeedDialoguePending && dismissFlowerDialogue(player)) pvp.practiceSeedDialoguePending = false;
}

function maybePlantSeed(player, state, target, kit, nowMs) {
  const pvp = state.pvp;
  if (pvp.practiceSeedDialoguePending) {
    if (dismissFlowerDialogue(player)) pvp.practiceSeedDialoguePending = false;
  }
  if (!kit.seeds || !target) return false;
  if (!sameTile(player, target)) {
    pvp.practiceStackedSince = null;
    return false;
  }
  const S = Game.server();
  const cycle = cycleNow(nowMs);
  if (pvp.practiceStackedSince == null) pvp.practiceStackedSince = cycle;
  const frozen = S.frozen(player) === true;
  const waited = cycle - pvp.practiceStackedSince;
  // Frozen on the opponent's tile: walking off is impossible, so plant (seeds step through a freeze).
  // Not frozen: Hard/Elite step off with a seed after 1 tick stacked, Medium after 3; otherwise they walk.
  const threshold = frozen ? 0 : kit.tier === "elite" ? 1 : kit.tier === "hard" ? 1 : kit.tier === "medium" ? 3 : Infinity;
  if (waited < threshold) return false;
  if (cycle - Number(pvp.practiceLastSeedCycle ?? -99) < 3) return false;
  const slot = findSlot(player, SEED_ID);
  if (slot < 0) return false;
  const loc = S.location(player);
  const before = S.inventory(player)[slot]?.amount ?? 0;
  const act = PvpEffects.itemAction(player, SEED_ID, slot);
  const after = S.inventory(player)[slot]?.id === SEED_ID ? (S.inventory(player)[slot]?.amount ?? 0) : 0;
  if (after >= before) return false;
  pvp.practiceLastSeedCycle = cycle;
  pvp.practiceSeedsPlanted = Number(pvp.practiceSeedsPlanted ?? 0) + 1;
  pvp.practiceStackedSince = null;
  if (loc) plantedFlowers.push({ x: loc.x, y: loc.y, z: loc.z ?? 0, at: Date.now() });
  pvp.practiceSeedDialoguePending = !dismissFlowerDialogue(player);
  return true;
}

function inRingArea(x, y, z) {
  return z === RING.z && x >= RING.minX && x <= RING.maxX && y >= RING.minY && y <= RING.maxY;
}

/** Remove flowers planted by practice bots (ring tiles), e.g. when a match ends. */
function cleanupFlowers(all = false) {
  const c = core();
  if (!c?.ObjectManager || plantedFlowers.length === 0) return 0;
  let removed = 0;
  const keep = [];
  for (const f of plantedFlowers) {
    if (!all && !inRingArea(f.x, f.y, f.z)) {
      keep.push(f);
      continue;
    }
    try {
      const loc = new c.Location(f.x, f.y, f.z);
      for (const obj of c.ObjectManager.objectsAt(loc) ?? []) {
        if (FLOWER_IDS.has(obj.getId?.())) {
          c.ObjectManager.deregister(obj, true);
          removed += 1;
        }
      }
    } catch {
      keep.push(f);
    }
  }
  plantedFlowers.length = 0;
  plantedFlowers.push(...keep);
  return removed;
}

// ---------- potions ----------

function potionTimerActive(player) {
  const S = Game.server();
  return typeof S.timerActive === "function" ? S.timerActive(player, "potion") === true : false;
}

function drink(player, ids) {
  for (const id of ids) {
    const slot = findSlot(player, id);
    if (slot < 0) continue;
    PvpEffects.itemAction(player, id, slot);
    return true;
  }
  return false;
}

function lvl(player, stat) {
  return Game.server().level(player, stat);
}
function base(player, stat) {
  return Game.server().maxLevel(player, stat);
}

/**
 * Between-hit potion work (never on the attack tick, never while the potion timer runs):
 *  - boost before/during the fight and re-pot when the boost drops,
 *  - heart for Magic,
 *  - restore drained stats after brews,
 *  - angler overheal before/early in the fight (Hard/Elite).
 */
function maybePotions(player, state, kit, nowMs) {
  const pvp = state.pvp;
  const S = Game.server();
  const cycle = cycleNow(nowMs);
  if (pvp.practiceLastPotionCycle === cycle) return false;
  const delay = typeof S.attackDelay === "function" ? Number(S.attackDelay(player) ?? 0) : 0;
  if (delay < 2) return false;
  if (potionTimerActive(player)) return false;

  const hp = lvl(player, "hitpoints");
  const maxHp = base(player, "hitpoints");

  // Angler overheal at the start of a fight while at (near) full HP.
  if ((kit.tier === "hard" || kit.tier === "elite") && !pvp.practiceAnglerOverheal && hp >= maxHp) {
    const slot = findSlot(player, I.ANGLERFISH);
    if (slot >= 0) {
      PvpEffects.itemAction(player, I.ANGLERFISH, slot);
      pvp.practiceAnglerOverheal = true;
      pvp.practiceLastPotionCycle = cycle;
      return true;
    }
    pvp.practiceAnglerOverheal = true;
  }

  const style = pvp.practiceLastStyle ?? null;
  const drained = ["attack", "strength", "defence"].some((s) => lvl(player, s) < base(player, s) - 1) &&
    Number(pvp.brewsSinceRestore ?? 0) > 0;
  if (drained && kit.tier !== "easy") {
    if (drink(player, [3024])) {
      pvp.brewsSinceRestore = 0;
      pvp.practiceLastPotionCycle = cycle;
      return true;
    }
  }

  // Magic boost from a heart (Hard: imbued, Elite: saturated).
  if ((kit.tier === "hard" || kit.tier === "elite") && lvl(player, "magic") <= base(player, "magic")) {
    const heart = kit.tier === "elite" ? I.SATURATED_HEART : I.IMBUED_HEART;
    const slot = findSlot(player, heart);
    if (slot >= 0 && cycle - Number(pvp.practiceLastHeartCycle ?? -10000) > 500) {
      const before = lvl(player, "magic");
      PvpEffects.itemAction(player, heart, slot);
      if (lvl(player, "magic") > before) {
        pvp.practiceLastHeartCycle = cycle;
        pvp.practiceLastPotionCycle = cycle;
        return true;
      }
      pvp.practiceLastHeartCycle = cycle;
    }
  }

  if (kit.tier === "easy") {
    // Simple: super attack + super strength once at the start, no re-pot discipline.
    if (!pvp.practiceEasyPotted) {
      if (lvl(player, "attack") <= base(player, "attack") && drink(player, [I.SUPER_ATTACK])) {
        pvp.practiceLastPotionCycle = cycle;
        return true;
      }
      if (lvl(player, "strength") <= base(player, "strength") && drink(player, [I.SUPER_STRENGTH])) {
        pvp.practiceEasyPotted = true;
        pvp.practiceLastPotionCycle = cycle;
        return true;
      }
      pvp.practiceEasyPotted = true;
    }
    return false;
  }

  // Re-pot melee boosts when they have dropped back to base (or below, after brews).
  const meleeDropped = lvl(player, "strength") <= base(player, "strength") || lvl(player, "attack") <= base(player, "attack");
  if (meleeDropped && drink(player, [I.SUPER_COMBAT, I.SUPER_STRENGTH])) {
    pvp.practiceLastPotionCycle = cycle;
    return true;
  }
  if (lvl(player, "ranged") <= base(player, "ranged") && kit.tier !== "easy" && drink(player, [I.RANGING])) {
    pvp.practiceLastPotionCycle = cycle;
    return true;
  }
  void style;
  return false;
}


// ---------- NH: freeze -> spec KO, same-tick prayers ----------

function prayerId(name) {
  try { return Game.data().prayers?.[name] ?? -1; } catch { return -1; }
}

const OFFENSIVE = {
  melee: ["PIETY", "CHIVALRY", "ULTIMATE_STRENGTH"],
  ranged: ["RIGOUR", "EAGLE_EYE", "HAWK_EYE"],
  magic: ["AUGURY", "MYSTIC_MIGHT", "MYSTIC_LORE"],
};

/** Same-tick offensive prayer for the style being used (Hard/Elite always, Medium usually). */
function setOffensivePrayer(player, kit, style) {
  if (kit.tier === "easy") return;
  if (kit.tier === "medium" && Math.random() < 0.2) return;
  const S = Game.server();
  const names = OFFENSIVE[style] ?? [];
  const want = names.map(prayerId).find((id) => id >= 0 && (typeof S.canPray !== "function" || S.canPray(player, id)));
  if (want == null) return;
  for (const list of Object.values(OFFENSIVE)) {
    for (const n of list) {
      const id = prayerId(n);
      if (id >= 0 && id !== want && S.prayerActive(player, id)) PvpEffects.prayerOff(player, id);
    }
  }
  PvpEffects.prayerOn(player, want);
}

function specEnergy(player) {
  const S = Game.server();
  return typeof S.specialEnergy === "function" ? Number(S.specialEnergy(player) ?? 0) : 0;
}

/**
 * Freeze -> spec KO: the target is frozen (can't step away) and within melee reach.
 * Pick a spec whose damage style the target is not protecting:
 *  - Voidwaker (Elite) deals magic damage: use it when the target prays melee.
 *  - Claws / AGS deal melee damage: use them when the target is not praying melee.
 */
function maybeFreezeSpec(player, state, kit, profile, target, nowMs) {
  const pvp = state.pvp;
  const S = Game.server();
  if (kit.tier === "easy") return null;
  if (S.frozen(target) !== true) return null;
  if (distance(player, target) > 1) return null;
  if (specEnergy(player) < 50) return null;
  const chance = kit.tier === "elite" ? 0.97 : kit.tier === "hard" ? 0.85 : 0.45;
  if (Math.random() > chance) return null;
  const prayMelee = targetOverhead(target, "melee");
  const prayMagic = targetOverhead(target, "magic");
  const order = [];
  if (prayMelee) {
    if (kit.tier === "elite" && !prayMagic) order.push([I.VOIDWAKER, "magic"]);
  } else {
    order.push([I.DRAGON_CLAWS, "melee"], [I.AGS, "melee"]);
    if (kit.tier === "medium") order.length = 0, order.push([I.AGS, "melee"]);
    if (kit.tier === "elite" && !prayMagic) order.push([I.VOIDWAKER, "magic"]);
  }
  for (const [weapon, style] of order) {
    if (findSlot(player, weapon) < 0 && wornWeapon(player) !== weapon) continue;
    if (!equipFromInventory(player, state, weapon)) continue;
    equipStyleGear(player, style === "magic" ? "melee" : "melee", { maxSwitches: Math.max(4, Number(profile?.maxGearSwitches ?? 4)) });
    setOffensivePrayer(player, kit, style);
    PvpEffects.specialAttack(player);
    PvpEffects.attack(player, target);
    pvp.lastSpecAt = nowMs;
    pvp.practiceMageOut = false;
    pvp.practiceLastStyle = style;
    pvp.practiceFreezeSpecs = Number(pvp.practiceFreezeSpecs ?? 0) + 1;
    pvp.practiceLastSpecWeapon = weapon;
    pvp.pressureAttackReviewed = true;
    return { handled: true, forcedCombatType: style };
  }
  return null;
}

// ---------- mage swaps ----------

function chooseSpell(player, kit, target) {
  const m = kit.magic;
  if (m.mode === "nh") {
    const frozen = Game.server().frozen(target) === true;
    const hpRatio = Game.server().healthRatio(player);
    if (m.blood && hpRatio < 0.55 && (frozen || Math.random() < 0.5) && canCast(player, m.blood)) return m.blood;
    if (canCast(player, m.spell)) return m.spell;
    if (canCast(player, "Ice Blitz")) return "Ice Blitz";
    return null;
  }
  if (m.freeze && !Game.server().frozen(target) && !FreezeMemory.freezeImmune(target) && canCast(player, m.freeze)) {
    return m.freeze;
  }
  for (const spell of [m.spell, "Fire Blast", "Fire Bolt"]) {
    if (canCast(player, spell)) return spell;
  }
  return null;
}

function wantsMage(player, state, target, kit) {
  const pvp = state.pvp;
  const S = Game.server();
  const m = kit.magic;
  if (targetOverhead(target, "magic") && Math.random() < (m.mode === "nh" ? 0.85 : 0.6)) return false;
  const frozen = S.frozen(target) === true;
  if (m.mode === "nh") {
    if (!frozen && !FreezeMemory.freezeImmune(target)) return Math.random() < m.chance;
    // Frozen target: occasional blood barrage to heal, otherwise other styles.
    if (S.healthRatio(player) < 0.6 && m.blood) return Math.random() < 0.6;
    return Math.random() < 0.15;
  }
  if (frozen && m.freeze) return false;
  void pvp;
  return Math.random() < m.chance;
}

/**
 * Called from the pressure script. Returns a pressure-style result when it acted.
 * Attack tick: mage swap + cast, or swap back after a mage attack.
 * Between hits: potions, seeds, and (Hard/Elite) swapping back to the next style's gear.
 */
function practicePressure(context, phase) {
  const { player, state, target, nowMs, profile } = context ?? {};
  const pvp = state?.pvp;
  if (!player || !pvp || !target || !active(player, state)) return null;
  const kit = kitFor(state);
  if (!kit) return null;
  if (!pvp.practiceKitApplied) applyPracticeKit(player, state);

  if (phase === "between") {
    // Seeds are planted on the attack tick only: a step queued between hits gets cleared
    // before the next movement pass, so the bot would stay on the opponent's tile.
    dismissSeedDialogueIfPending(player, pvp);
    maybePotions(player, state, kit, nowMs);
    return null;
  }

  // Attack tick.
  if (maybePlantSeed(player, state, target, kit, nowMs)) {
    // Planting steps the bot; attack next tick.
    return { handled: true, forcedCombatType: null };
  }
  if (pvp.lastSpecAt === nowMs) return null;

  pvp.practiceAttackCycle = cycleNow(nowMs);
  // Frozen target in melee reach: spec on an off-prayer hit (same tick gear + prayer + spec).
  const specResult = maybeFreezeSpec(player, state, kit, profile, target, nowMs);
  if (specResult) return specResult;
  if (pvp.practiceMageOut) {
    const back = swapBackFromMage(player, state, kit, profile, target);
    if (back) setOffensivePrayer(player, kit, back);
    return null; // continue with the normal style choice using the swapped-back gear
  }

  // Staff first: a fire staff / Kodai wand supplies runes, and canCast checks the worn staff.
  // If this attack does not become a mage cast, the previous weapon goes back on the same tick.
  const weaponBefore = wornWeapon(player);
  equipFromInventory(player, state, kit.magic.staff);
  const restoreWeapon = () => {
    if (weaponBefore > 0 && weaponBefore !== kit.magic.staff && wornWeapon(player) !== weaponBefore) {
      equipFromInventory(player, state, weaponBefore);
    }
  };
  if (!wantsMage(player, state, target, kit)) {
    restoreWeapon(); return null; }
  const spell = chooseSpell(player, kit, target);
  if (!spell) {
    restoreWeapon(); return null; }
  equipMageSetup(player, state, kit, profile);
  if (wornWeapon(player) !== kit.magic.staff) {
    restoreWeapon();
    return null;
  }
  const hpBefore = Game.server().healthRatio(target);
  castSpell(player, target, spell, state, nowMs);
  pvp.practiceMageOut = true;
  pvp.practiceLastStyle = "magic";
  setOffensivePrayer(player, kit, "magic");
  pvp.lastStyleSwitchAt = nowMs;
  pvp.pressureAttackReviewed = true;
  return { handled: true, forcedCombatType: "magic" };
}

/** Before the bot's first turn / each turn: make sure the practice kit is on. */
function ensurePracticeGear(player, state) {
  if (!state?.pvp || !isEnabled()) return false;
  if (!isPracticeBot(player, state)) return false;
  state.pvp.practiceRingBot = true;
  if (state.pvp.practiceKitApplied) return false;
  return applyPracticeKit(player, state);
}

function onDespawn() {
  cleanupFlowers(false);
}

module.exports = {
  name: "ValPracticeBotUpgrades",
  description: "Edgeville Practice Ring bots: tiered strong PvP gear, mage swaps, potions, and mithril seeds on a death dot.",
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("practice-ring:spawn", rememberSpawn);
    pluginApi.onCustomEvent("practice-ring:despawn", onDespawn);
  },
  ensurePracticeGear,
  practicePressure,
  cleanupFlowers,
  _test: {
    SWITCH,
    PRACTICE_KITS,
    I,
    isEnabled,
    isPracticeBot,
    practiceNames,
    applyPracticeKit,
    plantedFlowers,
    rememberSpawn,
  },
};
