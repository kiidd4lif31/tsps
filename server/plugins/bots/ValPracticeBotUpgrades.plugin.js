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
  freezeObservers.delete(p);
  delete pvp.practiceSelfFreeze;
  delete pvp.practiceFreezeCast;
  delete pvp.practiceFreezeAction;
  attachFreezeObserver(player, state);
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
  if (FREEZE_SPELLS.has(spell) && state?.pvp?.practiceKitApplied) {
    const m = attachFreezeObserver(player, state);
    const t = playerObject(target);
    if (m && t) {
      characterObservation(m, t);
      setCastResult(m, t, { spell, result: "pending", cycle: freezeCycle() });
    }
  }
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
  if (!cardinalMelee(player, target)) return null;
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

function chooseSpell(player, kit, target, state = null) {
  const m = kit.magic;
  if (m.mode === "nh") {
    const frozen = Game.server().frozen(target) === true;
    const hpRatio = Game.server().healthRatio(player);
    if (m.blood && hpRatio < 0.55 && (frozen || Math.random() < 0.5) && canCast(player, m.blood)) return m.blood;
    if (state && !frozen && practiceTargetImmune(player, state, target) && m.blood && canCast(player, m.blood)) return m.blood;
    if (canCast(player, m.spell)) return m.spell;
    if (canCast(player, "Ice Blitz")) return "Ice Blitz";
    return null;
  }
  if (m.freeze && !Game.server().frozen(target) &&
      !(state ? practiceTargetImmune(player, state, target) : FreezeMemory.freezeImmune(target)) && canCast(player, m.freeze)) {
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
    if (!frozen && !practiceTargetImmune(player, state, target)) {
      if (!targetOverhead(target, "magic") && (selfFreezeImmunity(player) || frozenNeedsDistance(player, state, target))) return true;
      return Math.random() < m.chance;
    }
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

  if (kit.tier === "elite" && pvp.practiceKitApplied) return elitePressure(context, phase);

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

  if (frozenNeedsDistance(player, state, target)) {
    // Reconsider the off-prayer style on a fresh attack opportunity.
    const choice = availableDistanceAttack(player, state, target, nowMs);
    const reaction = choice ? issuePracticeDistanceAttack(player, state, target, choice, nowMs) : null;
    if (reaction) {
      pvp.practiceAttackCycle = cycleNow(nowMs);
      return reaction;
    }
  }
  if (kit.tier === "hard" && !Game.server().frozen(player) &&
      practiceTargetFrozen(player, state, target) && !cardinalMelee(player, target) &&
      distance(player, target) >= 1 && distance(player, target) <= 3) {
    const spec = freezeSpecChoice(player, kit, target);
    if (spec && equipFromInventory(player, state, spec.weapon)) {
      const S = Game.server();
      clearPracticeSpecial(player);
      if (S.castingSpell(player)) PvpEffects.stand(player);
      equipStyleGear(player, "melee", { maxSwitches: Math.max(4, Number(profile?.maxGearSwitches ?? 4)) });
      setOffensivePrayer(player, kit, spec.style);
      PvpEffects.attack(player, target);
      PvpEffects.specialAttack(player);
      pvp.lastSpecAt = nowMs;
      pvp.practiceMageOut = false;
      pvp.practiceLastStyle = spec.style;
      pvp.practiceFreezeSpecs = Number(pvp.practiceFreezeSpecs ?? 0) + 1;
      pvp.practiceLastSpecWeapon = spec.weapon;
      pvp.pressureAttackReviewed = true;
      pvp.practiceFreezeAction = { action: "rush", cycle: freezeCycle() };
      return { handled: true, forcedCombatType: spec.style };
    }
  }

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
  const spell = chooseSpell(player, kit, target, state);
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


// ---------- practice Elite: one controller for every attack ----------

function isPracticeElite(player, state) {
  return state?.pvp?.profileId === "elite" && active(player, state);
}

const elitePlans = new WeakMap();
let practiceEliteProfile = null;

function profileForState(state) {
  if (state?.pvp?.profileId !== "elite" || state.pvp.practiceRingBot !== true ||
      state.pvp.practiceKitApplied !== true || !isEnabled()) return null;
  if (!practiceEliteProfile) {
    const { PVP_PROFILES } = require("./bot-scripts/pvp/PvpProfileRegistry.BotScripts");
    practiceEliteProfile = Object.freeze({
      ...PVP_PROFILES.elite,
      targetStyleReactionTicks: Object.freeze({ min: 0, max: 0 }),
      prayerMistakeChance: 0,
      predictivePrayerChance: 0,
      eatAtHpRatio: 0.80,
      safeHpRatio: 0.80,
      specThreatSafeHpRatio: 0.87,
      comboEatHpRatio: 0.62,
      tripleEatHpRatio: 0.45,
      comboEatChance: 1,
      tripleEatChance: 1,
      tickEatChance: 1,
      restoreAtPrayerRatio: 0.40,
      brewRestoreAfterDoses: 1,
      combatActionMs: Object.freeze({ min: 100, max: 200 }),
      maxGearSwitches: 12,
      fakeSwitchChance: 0,
      smiteUseChance: 0,
    });
  }
  return practiceEliteProfile;
}

function available(player, id) {
  return wornWeapon(player) === id || findSlot(player, id) >= 0;
}

function cardinalMelee(player, target) {
  const S = Game.server();
  const a = S.location(player);
  const b = S.location(target);
  return !!a && !!b && a.z === b.z && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

function elitePotionSlot(player, names) {
  return inventoryIds(player).find((e) => e.id > 0 && names.includes(Game.data().potionName(e.id))) ?? null;
}

function eliteDrink(player, names) {
  const e = elitePotionSlot(player, names);
  return e ? PvpEffects.itemAction(player, e.id, e.slot) : false;
}

function elitePotions(player, state, kit, nowMs) {
  const pvp = state.pvp;
  const S = Game.server();
  const cycle = cycleNow(nowMs);
  if (pvp.practiceLastPotionCycle === cycle) return false;
  const delay = Number(S.attackDelay(player) ?? 0);
  if (delay < 2) return false;
  const hp = lvl(player, "hitpoints");
  const maxHp = base(player, "hitpoints");

  // Hearts do not use the potion timer.
  if (lvl(player, "magic") <= base(player, "magic") + 1 &&
      cycle - Number(pvp.practiceLastHeartCycle ?? -10000) > 500) {
    const slot = findSlot(player, I.SATURATED_HEART);
    if (slot >= 0) {
      const before = lvl(player, "magic");
      PvpEffects.itemAction(player, I.SATURATED_HEART, slot);
      pvp.practiceLastHeartCycle = lvl(player, "magic") > before ? cycle : cycle - 480;
    }
  }

  if (potionTimerActive(player)) return false;
  // Leave the next bite available when health is low.
  if (hp < maxHp * 0.8) return false;

  if (!pvp.practiceAnglerOverheal && hp >= maxHp) {
    const slot = findSlot(player, I.ANGLERFISH);
    pvp.practiceAnglerOverheal = true;
    if (slot >= 0 && PvpEffects.itemAction(player, I.ANGLERFISH, slot)) {
      pvp.practiceLastPotionCycle = cycle;
      return true;
    }
  }

  const drained = ["attack", "strength", "ranged", "magic"].some((s) => lvl(player, s) < base(player, s));
  let drank = false;
  if ((drained && Number(pvp.brewsSinceRestore ?? 0) > 0) ||
      lvl(player, "prayer") <= base(player, "prayer") * 0.4) {
    drank = eliteDrink(player, ["Super restore", "Prayer potion"]);
    if (drank) pvp.brewsSinceRestore = 0;
  }
  if (!drank && !potionTimerActive(player)) {
    const needMelee = lvl(player, "strength") < base(player, "strength") + 13 ||
      lvl(player, "attack") < base(player, "attack") + 13;
    const needRange = lvl(player, "ranged") < base(player, "ranged") + 7;
    const melee = () => eliteDrink(player, ["Super combat potion"]);
    const range = () => eliteDrink(player, ["Ranging potion"]);
    if (needRange && (!needMelee || pvp.practiceLastStyle === "ranged")) drank = range();
    if (!drank && needMelee) drank = melee();
    if (!drank && needRange) drank = range();
  }
  if (drank) {
    pvp.practiceLastPotionCycle = cycle;
    return true;
  }
  void kit;
  return false;
}

function eliteProtection(player, state, target) {
  if (!isPracticeElite(player, state)) return null;
  if (require("./bot-scripts/pvp/WildernessHotspotRegistry.BotScripts").usesSmiteOnlyPrayers(player, state)) return null;
  const S = Game.server();
  const { resolveCurrentCombatType } = require("./bot-scripts/pvp/PvpCombatRuntimeCache.BotScripts");
  const weapon = wornWeapon(target);
  let style = resolveCurrentCombatType(target, S.weaponInterface(target), weapon);
  // Fall back to visible armour only when the opponent is not holding a weapon.
  if (!style) {
    const worn = S.equipment(target).map((e) => e?.id ?? -1);
    if (worn.includes(I.ANCIENT_SCEPTRE) || worn.includes(I.KODAI)) style = "magic";
  }
  if (!style) return null;
  const id = Game.data().protectingPrayer(style);
  return id != null && (S.prayerActive(player, id) || S.canPray(player, id)) ? id : null;
}

function chooseEliteAttack(player, state, kit, target, nowMs) {
  const S = Game.server();
  const pvp = state.pvp;
  const d = distance(player, target);
  const melee = cardinalMelee(player, target);
  const frozen = S.frozen(target) === true;
  const immune = practiceTargetImmune(player, state, target);
  const hp = S.healthRatio(player);
  const targetHp = S.healthRatio(target);
  const prot = {
    melee: targetOverhead(target, "melee"),
    ranged: targetOverhead(target, "ranged"),
    magic: targetOverhead(target, "magic"),
  };
  const energy = specEnergy(player);
  const selfFrozen = S.frozen(player) === true;
  const ammoId = S.equipment(player)[Game.data().slots.ammunition]?.id ?? -1;
  const hasAmmo = ammoId > 0;
  const canRange = d >= 1 && d <= 7 && hasAmmo && available(player, I.ZARYTE_CROSSBOW);
  const canFreeze = !frozen && !immune;

  // Establish the opening freeze before spending specials, unless the target is already low.
  const openWithFreeze = canFreeze && !prot.magic && targetHp > 0.7 && hp > 0.6 &&
    Number(pvp.practiceMageSwaps ?? 0) === 0;

  const specs = [];
  const addSpec = (weapon, style, cost, score) => {
    if (available(player, weapon) && energy >= cost && !prot[style]) {
      specs.push({ weapon, style, spec: true, cost, score });
    }
  };
  const meleeBoosted = lvl(player, "strength") >= base(player, "strength") - 2;
  if (melee && meleeBoosted) {
    addSpec(I.DRAGON_CLAWS, "melee", 50, 120);
    addSpec(I.AGS, "melee", 50, targetHp <= 0.5 ? 115 : 100);
    addSpec(I.VOIDWAKER, "magic", 50, 118);
  }
  if (!selfFrozen && frozen && d >= 1 && d <= 3 && !melee && meleeBoosted) {
    // The target cannot run away: rush in for an off-prayer special.
    addSpec(I.DRAGON_CLAWS, "melee", 50, 122);
    addSpec(I.AGS, "melee", 50, 112);
    addSpec(I.VOIDWAKER, "magic", 50, 116);
  }
  if (canRange) addSpec(I.ZARYTE_CROSSBOW, "ranged", 75, melee ? 85 : 112);

  const wantsSpec = targetHp <= 0.8 || (frozen && targetHp <= 0.95) || energy >= 100 && targetHp <= 1 && frozen;
  const needHeal = hp < 0.65 && !prot.magic;
  if (!openWithFreeze && specs.length && !needHeal &&
      (wantsSpec || targetHp <= 0.9 || (energy >= 100 && frozen) || energy >= 100)) {
    specs.sort((a, b) => b.score - a.score);
    return specs[0];
  }

  // Inspect spell availability with the staff, restoring the previous weapon if needed.
  const before = wornWeapon(player);
  equipFromInventory(player, state, kit.magic.staff);
  const ice = ["Ice Barrage", "Ice Blitz", "Ice Burst"].find((s) => canCast(player, s));
  const blood = [kit.magic.blood, "Blood Blitz", "Blood Burst"].find((s) => s && canCast(player, s));
  if (before > 0 && before !== kit.magic.staff) equipFromInventory(player, state, before);

  const options = [];
  const add = (style, weapon, score, spell = null) => {
    if (weapon > 0 && available(player, weapon)) options.push({ style, weapon, score, spell, spec: false });
  };
  if (d >= 1 && d <= 10 && (ice || blood)) {
    let spell = ice || blood;
    let score = 50;
    if (blood && (hp < 0.85 || !canFreeze)) {
      spell = blood;
      score = hp < 0.65 ? 140 : hp < 0.85 ? 105 : 58;
    }
    if (canFreeze && ice && !(blood && hp < 0.5 && prot.magic === false)) {
      spell = ice;
      score = selfFrozen ? 132 : selfFreezeImmunity(player) ? 138 : 128;
    }
    if (optsLastSpellIsTwoMagics(pvp) && !canFreeze && hp >= 0.65) score -= 8;
    if (prot.magic) score -= hp < 0.5 && spell === blood ? 80 : 110;
    add("magic", kit.magic.staff, score, spell);
  }
  if (canRange) {
    let score = 70;
    if (d > 1) score += 12;
    if (prot.ranged) score -= 110;
    add("ranged", I.ZARYTE_CROSSBOW, score);
  }
  // Approach a frozen opponent only for a stronger off-prayer melee hit.
  if (melee || (!selfFrozen && frozen && d === 2)) {
    let score = melee ? 62 : 35;
    const strongMelee = lvl(player, "strength") >= base(player, "strength");
    if (!strongMelee) score -= 15;
    if (prot.melee) score -= 110;
    add("melee", I.ABYSSAL_TENTACLE, score);
  }
  // Stacked players: equip a ranged weapon and let normal combat step off.
  if (d === 0) add("ranged", I.ZARYTE_CROSSBOW, 60);
  for (const o of options) {
    if (o.style === pvp.practiceLastStyle) o.score -= 12;
    o.score += Math.random() * 8;
  }
  options.sort((a, b) => b.score - a.score);
  if (options.length) return options[0];
  if (available(player, I.ZARYTE_CROSSBOW)) return { style: "ranged", weapon: I.ZARYTE_CROSSBOW, spec: false };
  return { style: "melee", weapon: I.ABYSSAL_TENTACLE, spec: false };
}

function optsLastSpellIsTwoMagics(pvp) {
  return Number(pvp.practiceEliteMagicStreak ?? 0) >= 2;
}

function eliteGear(player, state, style, weapon) {
  // Voidwaker's magic damage scales with melee strength.
  const gearStyle = weapon === I.VOIDWAKER ? "melee" : style;
  equipStyleGear(player, gearStyle, { maxSwitches: 12 });
  state.pvp.runtimeCombatSnapshot = null;
}

function issueEliteAttack(player, state, target, choice, nowMs, first) {
  const S = Game.server();
  const pvp = state.pvp;
  const kit = kitFor(state);
  if (!first) {
    // Keep a queued attack intact until it actually executes.
    if (wornWeapon(player) !== choice.weapon) equipFromInventory(player, state, choice.weapon);
    eliteGear(player, state, choice.style, choice.weapon);
    setOffensivePrayer(player, kit, choice.style);
    if (choice.spec) {
      if (S.castingSpell(player)) {
        (PvpEffects.boundSdk(player) ?? S.client(player)).sendSetAutocast(null);
      }
      if (!S.specialActive(player)) PvpEffects.specialAttack(player);
    } else if (choice.style === "magic" && !choice.spec) {
      if (S.castingSpell(player) !== choice.spell) PvpEffects.castOn(player, target, choice.spell);
    }
    if (S.target(player) !== target) PvpEffects.attack(player, target);
    return { handled: true, forcedCombatType: choice.style };
  }

  if (S.specialActive(player) || S.specialQueued(player)) PvpEffects.specialAttack(player);
  // Turn off the previous autocast while the staff is still equipped.
  const castsSpell = choice.style === "magic" && !choice.spec;
  if (S.castingSpell(player) && !castsSpell) {
    const here = S.location(player);
    PvpEffects.walkToward(player, here.x, here.y);
  }
  if (S.autocastSpell(player) && (!castsSpell || S.autocastSpell(player) !== choice.spell)) {
    (PvpEffects.boundSdk(player) ?? S.client(player)).sendSetAutocast(null);
  }
  if (!equipFromInventory(player, state, choice.weapon)) return null;
  if (castsSpell) {
    equipMageSetup(player, state, kit, { maxGearSwitches: 12 });
    castSpell(player, target, choice.spell, state, nowMs);
    pvp.practiceMageOut = true;
    pvp.practiceEliteMagicStreak = Number(pvp.practiceEliteMagicStreak ?? 0) + 1;
  } else {
    eliteGear(player, state, choice.style, choice.weapon);
    if (pvp.practiceMageOut) {
      pvp.practiceMageOut = false;
      pvp.practiceSwappedBack = Number(pvp.practiceSwappedBack ?? 0) + 1;
    }
    pvp.practiceEliteMagicStreak = 0;
    PvpEffects.attack(player, target);
    if (choice.spec) {
      PvpEffects.specialAttack(player);
      pvp.practiceFreezeSpecs = Number(pvp.practiceFreezeSpecs ?? 0) + 1;
      pvp.practiceLastSpecWeapon = choice.weapon;
    }
  }
  setOffensivePrayer(player, kit, choice.style);
  pvp.practiceLastStyle = choice.style;
  pvp.lastStyleSwitchAt = nowMs;
  pvp.pressureAttackReviewed = true;
  pvp.fakeSwitchActive = false;
  return { handled: true, forcedCombatType: choice.style };
}

function castSpellForEliteRefresh(player, target, spell) {
  PvpEffects.castOn(player, target, spell);
}

function elitePressure(context, phase) {
  const { player, state, target, nowMs } = context;
  const S = Game.server();
  const pvp = state.pvp;
  const kit = kitFor(state);
  const cycle = cycleNow(nowMs);
  if (phase === "between") {
    pvp.practiceElitePlan = null;
    dismissSeedDialogueIfPending(player, pvp);
    elitePotions(player, state, kit, nowMs);
    const delay = Number(S.attackDelay(player) ?? 0);
    if (delay >= 2 && pvp.practiceEliteTankCycle !== cycle) {
      // Tank in defensive armour after the attack, then make the full offensive switch together.
      if (!pvp.practiceEliteTanked) {
        const { equipTankGear, resolveCurrentCombatType } = require("./bot-scripts/pvp/PvpCombatRuntimeCache.BotScripts");
        const expected = resolveCurrentCombatType(target, S.weaponInterface(target), wornWeapon(target));
        equipTankGear(player, { maxSwitches: 4, expectedStyle: expected });
        pvp.practiceEliteTanked = true;
        pvp.runtimeCombatSnapshot = null;
      }
      pvp.practiceEliteTankCycle = cycle;
    }
    return { handled: true, forcedCombatType: null };
  }

  const targetName = S.name(target);
  let plan = pvp.practiceElitePlan;
  // A short attack can finish between two bot turns; never reuse a stale plan indefinitely.
  if (plan && (plan.targetName !== targetName || plan.fired)) plan = pvp.practiceElitePlan = null;

  pvp.practiceEliteTanked = false;
  if (!plan || cycle !== plan.cycle) {
    if (maybePlantSeed(player, state, target, kit, nowMs)) {
      pvp.practiceElitePlan = null;
      return { handled: true, forcedCombatType: null };
    }
  }

  if (plan) {
    const rushingFrozen = !S.frozen(player) && S.frozen(target) === true &&
      distance(player, target) >= 1 && distance(player, target) <= 3;
    const validRange = plan.choice.spec && plan.choice.style !== "ranged"
      ? cardinalMelee(player, target) || rushingFrozen
      : plan.choice.style === "melee"
        ? (!S.frozen(player) || cardinalMelee(player, target))
        : distance(player, target) >= 1;
    const wastedFreeze = plan.choice.style === "magic" && !plan.choice.spec &&
      FREEZE_SPELLS.has(plan.choice.spell) &&
      (S.frozen(target) === true || practiceTargetImmune(player, state, target));
    const protectedNow = wastedFreeze || targetOverhead(target, plan.choice.style);
    const specLost = plan.choice.spec && specEnergy(player) < plan.choice.cost;
    if (validRange && !protectedNow && !specLost && available(player, plan.choice.weapon)) {
      return issueEliteAttack(player, state, target, plan.choice, nowMs, false);
    }
  }

  const choice = chooseEliteAttack(player, state, kit, target, nowMs);

  const result = issueEliteAttack(player, state, target, choice, nowMs, true);
  if (!result) {
    // A missing item must not leave the practice bot stuck; resume normal combat.
    return null;
  }
  pvp.practiceElitePlan = { choice, cycle, targetName, fired: false };
  const p = playerObject(player);
  if (p) elitePlans.set(p, pvp);
  pvp.practiceAttackCycle = cycle;
  return result;
}

function onEliteAttackFinished(event) {
  const attacker = event?.attacker;
  if (!attacker) return;
  const pvp = elitePlans.get(attacker);
  if (pvp) {
    pvp.practiceElitePlan = null;
    elitePlans.delete(attacker);
  }
}


// ---------- freeze events: both directions, practice bots only ----------
// Persist the server's actual freeze and impact results. Animations and graphics are cleared
// before the bot's next turn, and queueing a spell says nothing about whether it will land.
const FREEZE_SPELLS = new Set(["Ice Rush", "Ice Burst", "Ice Blitz", "Ice Barrage", "Bind", "Snare", "Entangle"]);
const MELEE_SPEC_WEAPONS = new Set([I.DRAGON_CLAWS, I.AGS, I.DDS, I.VOIDWAKER]);
const freezeObservers = new WeakMap();
const liveFreezeObservers = new Set();
let freezeSequence = 0;
let freezeImpactCapture = null;
let freezeImpactInstalled = false;
const earlyIceResults = new WeakMap(); // hit or spell context -> result recorded when ice was calculated

function freezeCycle() {
  return Number(core()?.World?.getProcessCycle?.() ?? 0);
}

function newFreezeRecord(event, kit) {
  const now = freezeCycle();
  let delay = 0;
  if (kit?.tier === "easy") delay = Math.random() < 0.3 ? 3 : 2;
  return {
    id: ++freezeSequence,
    active: true,
    start: now,
    ticks: Number(event?.ticks ?? 32),
    source: event?.source ?? null,
    thawedAt: null,
    reactAt: now + delay,
    followup: null,
    usedImmunity: false,
  };
}

function characterObservation(m, entity) {
  let rec = m.characters.get(entity);
  if (!rec) {
    rec = { id: 0, active: false, start: -99, ticks: 32, source: null, thawedAt: null, reactAt: 0 };
    if (m.characters.size >= 16) m.characters.delete(m.characters.keys().next().value);
    m.characters.set(entity, rec);
  }
  return rec;
}

function setCastResult(m, target, result) {
  if (m.casts.size >= 16 && !m.casts.has(target)) m.casts.delete(m.casts.keys().next().value);
  m.casts.set(target, result);
  m.owner.practiceFreezeCast = { ...result };
}

function recordPracticeFreeze(event) {
  try {
    if (!isEnabled() || !event?.target) return;
    for (const p of liveFreezeObservers) {
      const m = freezeObservers.get(p);
      if (!m) continue;
      if (p !== event.target && p !== event.source) {
        // Other freezes matter only for an opponent this practice bot already observes.
        if (!m.characters.has(event.target)) continue;
      }
      const kit = PRACTICE_KITS[m.owner.profileId];
      const rec = newFreezeRecord(event, kit);
      m.characters.set(event.target, rec);
      if (p === event.target) {
        m.owner.practiceSelfFreeze = { cycle: rec.start, ticks: rec.ticks, kind: event.kind ?? null };
      }
    }
    if (freezeImpactCapture && event.target === freezeImpactCapture.target &&
        event.source === freezeImpactCapture.attacker) {
      freezeImpactCapture.landed = true;
    }
  } catch {
    // Recording must never interrupt the game's freeze.
  }
}

function spellNameForRecorder(spell) {
  return spell ? require("../player-sdk/Data.PlayerSdk").combatSpellNameOf(spell) : null;
}

function recordPracticeCastCommitted(event) {
  try {
    if (!isEnabled() || !event?.player) return;
    const m = freezeObservers.get(event.player);
    if (!m) return;
    const spell = spellNameForRecorder(event.spell);
    if (!FREEZE_SPELLS.has(spell)) return;
    const target = event.player.getCombat?.()?.getTarget?.();
    if (target) {
      characterObservation(m, target);
      setCastResult(m, target, { spell, result: "pending", cycle: freezeCycle() });
    }
  } catch {}
}

function freezeResult(capture, accurate) {
  if (capture.landed) return "landed";
  if (capture.beforeFrozen) return "already-frozen";
  if (capture.beforeImmune) return "immune";
  if (!accurate) return "splashed";
  return "no-effect";
}

function installFreezeImpactRecorder() {
  if (freezeImpactInstalled) return;
  const { MagicCombatMethod } = require("../../dist/game/content/combat/method/impl/MagicCombatMethod");
  const proto = MagicCombatMethod?.prototype;
  if (!proto || typeof proto.handleAfterHitEffects !== "function") return;
  // This server applies Ice spells when the hit is calculated at the cast, before the
  // damage lands. Standard Bind/Snare/Entangle apply later, in handleAfterHitEffects.
  const originalHits = proto.hits;
  proto.hits = function hitsRememberingPracticeIce(character, target) {
    let capture = null;
    try {
      if (isEnabled() && character && typeof character === "object") {
        const m = freezeObservers.get(character);
        const selected = m && character.getCombat?.()?.getSelectedSpell?.();
        const spell = spellNameForRecorder(selected);
        if (m && target && spell && /^Ice /.test(spell) && FREEZE_SPELLS.has(spell)) {
          const c = core();
          capture = {
            attacker: character, target, m, spell,
            beforeFrozen: target.getTimers().has(c.TimerKey.FREEZE),
            beforeImmune: target.getTimers().has(c.TimerKey.FREEZE_IMMUNITY),
            landed: false,
          };
        }
      }
    } catch {}
    if (!capture) return originalHits.apply(this, arguments);
    const previous = freezeImpactCapture;
    freezeImpactCapture = capture;
    let hits;
    try {
      hits = originalHits.apply(this, arguments);
    } finally {
      freezeImpactCapture = previous;
    }
    try {
      const hit = Array.isArray(hits) && hits.find((h) => h && h.getTarget() === target && h.isPrimaryTarget?.() !== false);
      if (hit) {
        const accurate = hit.isAccurate();
        const result = freezeResult(capture, accurate);
        const record = { spell: capture.spell, result, cycle: freezeCycle(), splashed: !accurate };
        setCastResult(capture.m, target, record);
        earlyIceResults.set(hit, record);
        const context = hit.getSpellContext?.();
        if (context && typeof context === "object") earlyIceResults.set(context, record);
        if (result === "immune") {
          const rec = characterObservation(capture.m, target);
          if (rec.thawedAt == null) rec.thawedAt = freezeCycle();
        }
      }
    } catch {}
    return hits;
  };

  const original = proto.handleAfterHitEffects;
  proto.handleAfterHitEffects = function handleAfterHitEffectsRememberingPracticeFreeze(hit) {
    let capture = null;
    try {
      if (isEnabled()) {
        const attacker = hit?.getAttacker?.();
        const m = attacker && typeof attacker === "object" ? freezeObservers.get(attacker) : null;
        if (m) {
          const spell = spellNameForRecorder(hit.getSpell());
          const target = hit.getTarget();
          const early = earlyIceResults.get(hit) ?? (hit.getSpellContext?.() && earlyIceResults.get(hit.getSpellContext()));
            if (target && FREEZE_SPELLS.has(spell) && !early && hit.isPrimaryTarget?.() !== false) {
            const c = core();
            capture = {
              attacker, target, m, spell,
              accurate: hit.isAccurate(),
              beforeFrozen: target.getTimers().has(c.TimerKey.FREEZE),
              beforeImmune: target.getTimers().has(c.TimerKey.FREEZE_IMMUNITY),
              landed: false,
            };
          }
        }
      }
    } catch {}
    if (!capture) return original.apply(this, arguments);
    const previous = freezeImpactCapture;
    freezeImpactCapture = capture;
    try {
      return original.apply(this, arguments);
    } finally {
      freezeImpactCapture = previous;
      try {
        const { target, m, spell } = capture;
        const result = freezeResult(capture, capture.accurate);
        setCastResult(m, target, {
          spell, result, cycle: freezeCycle(), splashed: !capture.accurate,
        });
        if (result === "immune") {
          const rec = characterObservation(m, target);
          if (rec.thawedAt == null) rec.thawedAt = freezeCycle();
        }
      } catch {}
    }
  };
  freezeImpactInstalled = true;
}

function attachFreezeObserver(player, state) {
  if (!state?.pvp?.practiceKitApplied || !active(player, state)) return null;
  const p = playerObject(player);
  if (!p) return null;
  installFreezeImpactRecorder();
  let m = freezeObservers.get(p);
  if (!m || m.owner !== state.pvp) {
    m = { owner: state.pvp, characters: new Map(), casts: new Map(), lastMove: null };
    freezeObservers.set(p, m);
  }
  liveFreezeObservers.add(p);
  for (const other of liveFreezeObservers) {
    if (other !== p && typeof other.isRegistered === "function" && !other.isRegistered()) {
      liveFreezeObservers.delete(other);
      freezeObservers.delete(other);
    }
  }
  return m;
}

function syncFreezeObservation(player, state, entity) {
  const m = attachFreezeObserver(player, state);
  const e = playerObject(entity);
  if (!m || !e) return null;
  const S = Game.server();
  const now = freezeCycle();
  let rec = characterObservation(m, e);
  const frozen = S.frozen(entity) === true;
  if (frozen && !rec.active) {
    // Fallback for a freeze that was already present when the practice kit was applied.
    rec = newFreezeRecord(null, kitFor(state));
    m.characters.set(e, rec);
  } else if (!frozen && rec.active) {
    rec.active = false;
    rec.thawedAt = now;
  }
  return rec;
}

function practiceTargetFrozen(player, state, target) {
  const rec = syncFreezeObservation(player, state, target);
  return !!rec && rec.active && Game.server().frozen(target) === true;
}

function practiceTargetImmune(player, state, target) {
  const rec = syncFreezeObservation(player, state, target);
  if (!rec || rec.active || rec.thawedAt == null) return false;
  return freezeCycle() - rec.thawedAt < 5;
}

function practiceSelfReacting(player, state) {
  if (Game.server().frozen(player) !== true) return false;
  const rec = syncFreezeObservation(player, state, player);
  return !!rec && freezeCycle() >= rec.reactAt;
}

function selfFreezeImmunity(player) {
  const S = Game.server();
  return S.frozen(player) !== true && S.timerActive(player, "freeze_immunity") === true;
}

function availableDistanceAttack(player, state, target, nowMs) {
  const S = Game.server();
  const pvp = state.pvp;
  const kit = kitFor(state);
  const d = distance(player, target);
  const before = wornWeapon(player);
  const options = [];
  let spell = null;

  if (d >= 1 && d <= 10 && equipFromInventory(player, state, kit.magic.staff)) {
    const canFreeze = !practiceTargetFrozen(player, state, target) && !practiceTargetImmune(player, state, target);
    if (kit.magic.mode === "nh") {
      const freeze = [kit.magic.spell, "Ice Blitz", "Ice Burst", "Ice Rush"].find((s) => canCast(player, s));
      const blood = [kit.magic.blood, "Blood Blitz", "Blood Burst"].find((s) => s && canCast(player, s));
      if (blood && S.healthRatio(player) < 0.65) spell = blood;
      else if (canFreeze && freeze) spell = freeze;
      else spell = blood ?? null;
      // Without blood runes, an ice spell still deals damage while the target is immune.
      if (!spell && !canFreeze) {
        const other = ["Fire Wave", "Fire Blast", "Fire Bolt"].find((s) => canCast(player, s));
        spell = other ?? freeze ?? null;
      }
    } else if (kit.magic.freeze && canFreeze && canCast(player, kit.magic.freeze)) {
      spell = kit.magic.freeze;
    } else {
      spell = [kit.magic.spell, "Fire Blast", "Fire Bolt"].find((s) => canCast(player, s)) ?? null;
    }
    if (spell) {
      let score = 70;
      if (FREEZE_SPELLS.has(spell) && canFreeze) score = 135;
      if (/^Blood /.test(spell) && S.healthRatio(player) < 0.65) score = 145;
      options.push({ style: "magic", weapon: kit.magic.staff, spell, spec: false, score });
    }
  }
  if (before > 0 && wornWeapon(player) !== before) equipFromInventory(player, state, before);

  const range = rangeWeaponFor(kit);
  const ammo = S.equipment(player)[Game.data().slots.ammunition]?.id ?? -1;
  if (range > 0 && available(player, range) && ammo > 0 && d >= 1 && d <= 7) {
    let option = { style: "ranged", weapon: range, spell: null, spec: false, score: kit.tier === "medium" ? 100 : 105 };
    if (kit.tier === "elite" && specEnergy(player) >= 75 && S.healthRatio(target) <= 0.8 &&
        !targetOverhead(target, "ranged")) {
      option = { ...option, spec: true, cost: 75, score: 150 };
    }
      if (option.spec && S.frozen(player) !== true) option = { ...option, spec: false, cost: undefined, score: 105 };
    options.push(option);
  }
  if (kit.tier !== "easy") {
    for (const o of options) if (targetOverhead(target, o.style)) o.score -= 160;
  }
  options.sort((a, b) => b.score - a.score);
  pvp.runtimeCombatSnapshot = null;
  return options[0] ?? null;
}

function clearPracticeSpecial(player) {
  const S = Game.server();
  if (S.specialActive(player) || S.specialQueued(player)) PvpEffects.specialAttack(player);
}

function issuePracticeDistanceAttack(player, state, target, choice, nowMs) {
  const S = Game.server();
  const pvp = state.pvp;
  const kit = kitFor(state);
  if (kit.tier === "elite") {
    const result = issueEliteAttack(player, state, target, choice, nowMs, true);
    if (result) {
      pvp.practiceElitePlan = { choice, cycle: cycleNow(nowMs), targetName: S.name(target), fired: false };
      pvp.practiceAttackCycle = cycleNow(nowMs);
      const p = playerObject(player);
      if (p) elitePlans.set(p, pvp);
    }
    return result;
  }
  clearPracticeSpecial(player);
  if (S.castingSpell(player) || S.walkQueue(player).length) PvpEffects.stand(player);
  if (S.autocastSpell(player) && S.autocastSpell(player) !== choice.spell) PvpEffects.autocast(player, null);
  if (!equipFromInventory(player, state, choice.weapon)) return null;
  if (choice.style === "magic") {
    equipMageSetup(player, state, kit, null);
    castSpell(player, target, choice.spell, state, nowMs);
    pvp.practiceMageOut = true;
  } else {
    equipStyleGear(player, choice.style, { maxSwitches: kit.tier === "hard" ? 8 : 4 });
    PvpEffects.attack(player, target);
    if (pvp.practiceMageOut) {
      pvp.practiceSwappedBack = Number(pvp.practiceSwappedBack ?? 0) + 1;
    }
    pvp.practiceMageOut = false;
  }
  setOffensivePrayer(player, kit, choice.style);
  pvp.runtimeCombatSnapshot = null;
  pvp.practiceLastStyle = choice.style;
  pvp.lastStyleSwitchAt = nowMs;
  pvp.pressureAttackReviewed = true;
  return { handled: true, forcedCombatType: choice.style };
}

function frozenNeedsDistance(player, state, target) {
  return practiceSelfReacting(player, state) && distance(player, target) > 0 && !cardinalMelee(player, target);
}

function currentDistanceAttack(player, target, state) {
  const S = Game.server();
  const d = distance(player, target);
  const weapon = wornWeapon(player);
  if ((S.specialActive(player) || S.specialQueued(player)) && MELEE_SPEC_WEAPONS.has(weapon)) return null;
  const reach = S.attackReach(player);
  if (!reach || (reach.style !== "magic" && reach.style !== "ranged")) return null;
  if (d < 1 || d > reach.distance) return null;
  const spell = S.castingSpell(player) || S.autocastSpell(player);
  if (reach.style === "magic" && !spell) return null;
  // A queued freeze should not be wasted after an earlier result revealed immunity.
  const kit = kitFor(state);
  if (kit && ["hard", "elite"].includes(kit.tier) && spell && FREEZE_SPELLS.has(spell) &&
      practiceTargetImmune(player, state, target)) return null;
  return reach.style;
}

function syncCurrentOffensivePrayer(player, state, style) {
  const kit = kitFor(state);
  const S = Game.server();
  if (!kit || kit.tier === "easy") return;
  const want = (OFFENSIVE[style] ?? []).map(prayerId)
    .find((id) => id >= 0 && S.canPray(player, id));
  if (want != null && !S.prayerActive(player, want)) setOffensivePrayer(player, kit, style);
}

function adaptToOwnFreeze(player, state, target, nowMs, force = false) {
  const S = Game.server();
  const pvp = state.pvp;
  if (!frozenNeedsDistance(player, state, target)) return null;
  let style = force ? null : currentDistanceAttack(player, target, state);
  if (style) {
    if (S.target(player) !== target) {
      const spell = S.castingSpell(player);
      if (style === "magic" && spell) PvpEffects.castOn(player, target, spell);
      else PvpEffects.attack(player, target);
    }
    syncCurrentOffensivePrayer(player, state, style);
    return { handled: true, forcedCombatType: style };
  }
  const choice = availableDistanceAttack(player, state, target, nowMs);
  if (!choice) return null;
  const result = issuePracticeDistanceAttack(player, state, target, choice, nowMs);
  if (result) {
    pvp.practiceFrozenReactions = Number(pvp.practiceFrozenReactions ?? 0) + 1;
    pvp.practiceFreezeAction = { action: "self-frozen", style: choice.style, cycle: freezeCycle() };
  }
  return result;
}

function freezeSpecChoice(player, kit, target) {
  if (specEnergy(player) < 50) return null;
  const candidates = [];
  if (kit.tier === "hard" || kit.tier === "elite") {
    candidates.push([I.DRAGON_CLAWS, "melee"], [I.AGS, "melee"]);
  }
  if (kit.tier === "elite") candidates.push([I.VOIDWAKER, "magic"]);
  for (const [weapon, style] of candidates) {
    if (available(player, weapon) && !targetOverhead(target, style)) {
      return { weapon, style, spec: true, cost: 50, spell: null };
    }
  }
  return null;
}

function freezeProtection(player, state, target) {
  if (!player || !target || !state?.pvp?.practiceKitApplied || !active(player, state)) return null;
  const kit = kitFor(state);
  if (!kit || !["hard", "elite"].includes(kit.tier)) return null;
  if (!practiceSelfReacting(player, state)) return null;
  if (require("./bot-scripts/pvp/WildernessHotspotRegistry.BotScripts").usesSmiteOnlyPrayers(player, state)) return null;
  const S = Game.server();
  const { resolveCurrentCombatType } = require("./bot-scripts/pvp/PvpCombatRuntimeCache.BotScripts");
  const weapon = wornWeapon(target);
  let style = resolveCurrentCombatType(target, S.weaponInterface(target), weapon);
  const d = distance(player, target);
  if (weapon === I.VOIDWAKER) {
    style = "magic";
  } else if (MELEE_SPEC_WEAPONS.has(weapon)) {
    style = "melee";
  } else if (S.frozen(target) !== true && d <= 3 &&
             (d === 0 || !cardinalMelee(player, target))) {
    // A mobile opponent close by can run in and special. If it is already adjacent,
    // protect against the weapon it is visibly showing.
    if (kit.tier === "hard" || d <= 2 || !style || style === "melee") style = "melee";
  }
  if (!style) return null;
  const id = Game.data().protectingPrayer(style);
  return id != null && (S.prayerActive(player, id) || S.canPray(player, id)) ? id : null;
}

/** Shortest routes inside the practice ring, avoiding blocked tiles and planted flowers. */
function practiceRingRoutes(player, target) {
  const S = Game.server();
  const start = S.location(player);
  const enemy = S.location(target);
  if (!start || !enemy || start.z !== 0 || enemy.z !== 0) return [];
  const inside = (x, y) => x >= 3077 && x <= 3081 && y >= 3489 && y <= 3496;
  if (!inside(start.x, start.y)) return [];
  const flowers = new Set(plantedFlowers.filter((f) => f.z === start.z).map((f) => f.x + "," + f.y));
  const open = (x, y) => {
    if (!inside(x, y) || flowers.has(x + "," + y)) return false;
    const tile = { x, y, z: start.z };
    return !S.tileBlocked(player, tile) && !S.water(tile);
  };
  const queue = [{ x: start.x, y: start.y, z: start.z, steps: 0 }];
  const seen = new Set([start.x + "," + start.y]);
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = cur.x + dx, y = cur.y + dy, key = x + "," + y;
      if (seen.has(key) || !open(x, y)) continue;
      seen.add(key);
      queue.push({ x, y, z: start.z, steps: cur.steps + 1 });
    }
  }
  return queue.slice(1).map((tile) => ({
    ...tile,
    edge: Math.abs(tile.x - enemy.x) + Math.abs(tile.y - enemy.y),
    distance: Math.max(Math.abs(tile.x - enemy.x), Math.abs(tile.y - enemy.y)),
  }));
}

function practiceFreezeMove(player, state, target, kind, nowMs, prepare = false) {
  const S = Game.server();
  if (S.frozen(player)) return false;
  const m = attachFreezeObserver(player, state);
  if (!m) return false;
  const here = S.location(player);
  const enemy = S.location(target);
  const routes = practiceRingRoutes(player, target);
  let candidates;
  if (kind === "rush") {
    candidates = routes.filter((t) => t.edge === 1);
  } else {
    candidates = routes.filter((t) => t.distance >= 2 && t.distance <= 5 &&
      S.projectileClear(player, t, enemy));
    if (!candidates.length) {
      candidates = routes.filter((t) => t.distance === 1 && t.edge === 2 &&
        S.projectileClear(player, t, enemy));
    }
    // If no safe corner exists, stepping beside a frozen opponent still gets off its tile.
    if (!candidates.length && distance(player, target) === 0) {
      candidates = routes.filter((t) => t.edge === 1);
    }
  }
  candidates.sort((a, b) => a.steps - b.steps || a.x - b.x || a.y - b.y);
  const dest = candidates[0];
  if (!dest) return false;
  const queue = S.walkQueue(player);
  const end = queue[queue.length - 1];
  if (end && end.x === dest.x && end.y === dest.y) return true;

  if (prepare && kind !== "rush") {
    const current = currentDistanceAttack(player, target, state);
    if (!current || distance(player, target) === 0) {
      const d = Math.max(Math.abs(dest.x - enemy.x), Math.abs(dest.y - enemy.y));
      // Equip without casting yet; the next attack chooses its own spell.
      const kit = kitFor(state);
      const range = rangeWeaponFor(kit);
      const ammo = S.equipment(player)[Game.data().slots.ammunition]?.id ?? -1;
      const pvp = state.pvp;
      if (range > 0 && ammo > 0 && available(player, range) && d <= 7) {
        clearPracticeSpecial(player);
        if (S.castingSpell(player)) PvpEffects.stand(player);
        if (equipFromInventory(player, state, range)) {
          if (pvp.practiceMageOut) pvp.practiceSwappedBack = Number(pvp.practiceSwappedBack ?? 0) + 1;
          pvp.practiceMageOut = false;
          pvp.practiceElitePlan = null;
          pvp.practiceLastStyle = "ranged";
          setOffensivePrayer(player, kit, "ranged");
        }
      }
    }
  }
  if (kind === "rush") {
    clearPracticeSpecial(player);
    state.pvp.practiceElitePlan = null;
  }
  PvpEffects.setRunning(player, true);
  PvpEffects.walkToward(player, dest.x, dest.y);
  const pvp = state.pvp;
  pvp.lastCombatStep = null;
  pvp.backstep = null;
  m.lastMove = { cycle: freezeCycle(), x: dest.x, y: dest.y, fromX: here.x, fromY: here.y, kind };
  pvp.practiceFreezeAction = { action: kind, cycle: freezeCycle(), x: dest.x, y: dest.y };
  return true;
}

function practiceFreezeControlsMovement(player, state, target) {
  try {
    if (!player || !target || !state?.pvp?.practiceKitApplied || !active(player, state)) return false;
    const kit = kitFor(state);
    if (!kit || !["hard", "elite"].includes(kit.tier)) return false;
    return practiceTargetFrozen(player, state, target) || selfFreezeImmunity(player);
  } catch {
    return false;
  }
}

function practiceFreezeTurn(player, state, target, nowMs) {
  if (!player || !state?.pvp || !target || !state.pvp.practiceKitApplied || !active(player, state)) return;
  const S = Game.server();
  const pvp = state.pvp;
  const kit = kitFor(state);
  if (!kit || pvp.retreat || !S.online(target) || S.healthRatio(player) <= 0 || S.healthRatio(target) <= 0) return;
  if (!S.canAttack(player, target)) return;

  const self = syncFreezeObservation(player, state, player);
  syncFreezeObservation(player, state, target);
  const now = freezeCycle();
  const d = distance(player, target);
  const advanced = kit.tier === "hard" || kit.tier === "elite";

  if (S.frozen(player)) {
    if (self && now < self.reactAt) return;
    if (d === 0) {
      maybePlantSeed(player, state, target, kit, nowMs);
    } else {
      adaptToOwnFreeze(player, state, target, nowMs);
    }
    const prayer = freezeProtection(player, state, target);
    if (prayer != null) {
      const overheads = Game.data().overheadPrayers ?? [];
      for (const other of overheads) {
        if (other !== prayer && S.prayerActive(player, other)) PvpEffects.prayerOff(player, other);
      }
      PvpEffects.prayerOn(player, prayer);
    }
    return;
  }

  if (!advanced || pvp.practiceLastSeedCycle === cycleNow(nowMs)) return;
  const delay = Number(S.attackDelay(player) ?? 0);

  // Follow up only on a freeze that is actually holding the target now.
  if (practiceTargetFrozen(player, state, target)) {
    const spec = freezeSpecChoice(player, kit, target);
    const within = d <= 5;
    const wantsRush = !!spec && within;

    if (d === 0) {
      practiceFreezeMove(player, state, target, wantsRush ? "rush" : "step-out", nowMs, !wantsRush);
      return;
    }
    // Leave the attack window to the attack itself. If the target is frozen and an
    // off-prayer spec is possible, lower tiers and Elite approach through their attack.
    if (wantsRush) {
      if (!cardinalMelee(player, target)) {
        const steps = d;
        if (delay >= 2 && delay <= Math.max(3, steps)) {
          practiceFreezeMove(player, state, target, "rush", nowMs);
        }
      }
      return;
    }
    if (d <= 1 && delay >= 2) {
      practiceFreezeMove(player, state, target, "step-out", nowMs, true);
    }
    return;
  }

  // The few ticks after thawing are safe from another freeze.
  if (selfFreezeImmunity(player) && self && !self.usedImmunity) {
    if (delay < 2) {
      // Keep this opportunity for the next between-hit turn.
      return;
    }
    self.usedImmunity = true;
    const spec = freezeSpecChoice(player, kit, target);
    if (spec && d > 0 && d <= 3 && S.healthRatio(target) <= 0.65 && !cardinalMelee(player, target)) {
      practiceFreezeMove(player, state, target, "rush", nowMs);
    } else if (d <= 1) {
      practiceFreezeMove(player, state, target, "step-out", nowMs, true);
      pvp.practiceFreezeAction = { ...pvp.practiceFreezeAction, immunity: true };
    }
  }
}

/** Before the bot's first turn / each turn: make sure the practice kit is on. */
function ensurePracticeGear(player, state) {
  if (!state?.pvp || !isEnabled()) return false;
  if (!isPracticeBot(player, state)) return false;
  state.pvp.practiceRingBot = true;
  if (state.pvp.practiceKitApplied) {
    attachFreezeObserver(player, state);
    return false;
  }
  return applyPracticeKit(player, state);
}

function onDespawn() {
  cleanupFlowers(false);
}

module.exports = {
  name: "ValPracticeBotUpgrades",
  description: "Edgeville Practice Ring bots: tiered strong PvP gear, mage swaps, potions, and mithril seeds on a death dot.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Edgeville Practice Ring Bot Upgrades",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Gives Edgeville Practice Ring bots tiered gear, mage swaps, potions, freeze reactions, and mithril seeds for stepping off an opponent. Wilderness bots are unchanged.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("practice-ring:spawn", rememberSpawn);
    pluginApi.onCustomEvent("practice-ring:despawn", onDespawn);
    pluginApi.onCustomEvent("combat:attack-finished", onEliteAttackFinished);
    pluginApi.onCustomEvent("combat:frozen", recordPracticeFreeze);
    pluginApi.onCustomEvent("magic:cast-committed", recordPracticeCastCommitted);
  },
  ensurePracticeGear,
  practiceFreezeTurn,
  freezeProtection,
  practiceFreezeControlsMovement,
  practicePressure,
  cleanupFlowers,
  isPracticeElite,
  profileForState,
  eliteProtection,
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
    attachFreezeObserver,
    practiceTargetFrozen,
    practiceTargetImmune,
  },
};
