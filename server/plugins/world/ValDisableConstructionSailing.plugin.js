/**
 * Val: Construction and Sailing disabled, Max Cape without them, and a one-time Construction reset for niggaboy.
 *
 * Switch "Val:disableConstructionAndSailing": unset in world.json; ON live outside node --test, OFF under
 * node --test; an explicit world.json / world.local.json value wins.
 *
 * When ON:
 * - No Construction or Sailing XP (training, lamps, quest rewards): onCanGainExperience refuses it and tells the
 *   player "Construction is currently disabled on this server." / "Sailing is currently disabled on this server."
 * - Player-owned house portals refuse entry with the Construction message; Estate agents refuse Talk-to /
 *   Relocate / Redecorate; Teleport to House (spell and tablet, and the house tablet events) is refused.
 * - Boarding a boat is refused (sailing:can-board), static ships refuse boarding, and Summon boat tablets refuse.
 * - Max Cape: Construction and Sailing are left out of the Max Cape "every skill 99" check (buying from Mac,
 *   dialogue lines, teleports/features), so all other skills at 99 is enough.
 * - One-time: player "niggaboy" has Construction set to level 1 (0 XP) on login or at startup while online, then
 *   the persisted attribute val:constructionResetTo1Done is set and a save is requested. Runs only once.
 */

const SWITCH = "Val:disableConstructionAndSailing";

const CONSTRUCTION_MESSAGE = "Construction is currently disabled on this server.";
const SAILING_MESSAGE = "Sailing is currently disabled on this server.";

const RESET_PLAYER = "niggaboy";
const RESET_ATTRIBUTE = "val:constructionResetTo1Done";

const HOUSE_PORTAL_IDS = new Set([15478, 15477, 15479, 28822, 15480, 55353, 15481, 15482, 34947]);

let api = null;
let core = null;
let diaryPortalId = null;
let maxCapeWrapped = false;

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

function skillIndex(skill) {
  if (typeof skill === "number") return skill;
  if (typeof skill?.index === "number") return skill.index;
  if (typeof skill?.getIndex === "function") return skill.getIndex();
  return -1;
}

function disabledSkillMessage(skill) {
  if (!core?.Skill) return null;
  const index = skillIndex(skill);
  if (index === skillIndex(core.Skill.CONSTRUCTION)) return CONSTRUCTION_MESSAGE;
  if (index === skillIndex(core.Skill.SAILING)) return SAILING_MESSAGE;
  return null;
}

function onCanGainExperience(event) {
  if (!event || !isEnabled()) return;
  const message = disabledSkillMessage(event.skill);
  if (!message) return;
  event.allow = false;
  if (event.preview !== true && event.player?.sendMessage && (Number(event.experience) || 0) > 0) {
    event.player.sendMessage(message);
  }
}

// ---------------------------------------------------------------- Construction entry points

function isHousePortal(objectId) {
  if (HOUSE_PORTAL_IDS.has(objectId)) return true;
  if (diaryPortalId === null) {
    try {
      const id = core?.CacheDefinitions?.getObjectId?.("poh_portal_op");
      diaryPortalId = Number.isInteger(id) ? id : -1;
    } catch {
      diaryPortalId = -1;
    }
  }
  return objectId === diaryPortalId;
}

function beforeObject(event) {
  if (!event || event.handled || !isEnabled()) return;
  if (!isHousePortal(event.objectId ?? event.object?.getId?.())) return;
  event.handled = true;
  event.player?.sendMessage?.(CONSTRUCTION_MESSAGE);
}

function beforeNpc(event) {
  if (!event || event.handled || !isEnabled()) return;
  const name = event.definition?.getName?.() ?? event.npc?.getDefinition?.()?.getName?.() ?? "";
  if (!/^estate agent$/i.test(String(name))) return;
  event.handled = true;
  event.player?.sendMessage?.(CONSTRUCTION_MESSAGE);
}

function refuseHouseTeleportConfirm(request) {
  if (!request || !isEnabled()) return;
  if (String(request.name ?? "").toLowerCase() !== "teleport to house") return;
  request.handled = true;
  request.refused?.();
  request.player?.sendMessage?.(CONSTRUCTION_MESSAGE);
}

function refuseHouseTablet(request) {
  if (!request || !isEnabled()) return;
  request.destination = null;
  request.onArrival = null;
  request.refused = true;
  if (!request.__valDisabledTold) {
    request.__valDisabledTold = true;
    request.player?.sendMessage?.(CONSTRUCTION_MESSAGE);
  }
}

// ---------------------------------------------------------------- Sailing entry points

function refuseBoarding(request) {
  if (!request || !isEnabled()) return;
  request.allow = false;
  request.reason = SAILING_MESSAGE;
}

/** "sailing:static-ship-boarding" { player, ship, cancel }: refuse boarding spawned static ships. */
function refuseStaticShipBoarding(request) {
  if (!request || !isEnabled()) return;
  request.cancel = true;
  request.player?.sendMessage?.(SAILING_MESSAGE);
}

const SUMMON_BOAT_IDS = new Set();
function isSummonBoat(itemId) {
  if (SUMMON_BOAT_IDS.has(itemId)) return true;
  try {
    const name = core?.ItemDefinition?.forId?.(itemId)?.getName?.();
    if (typeof name === "string" && /^summon boat/i.test(name)) { SUMMON_BOAT_IDS.add(itemId); return true; }
  } catch { /* ignore */ }
  return false;
}

/** onCanUseItem runs before any inventory action handler, so the Summon boat tablet never opens its menu. */
function canUseItem(event) {
  if (!event || !isEnabled()) return;
  if (event.action && event.action !== "action") return;
  if (!isSummonBoat(event.itemId)) return;
  event.allow = false;
  event.player?.sendMessage?.(SAILING_MESSAGE);
}

function refuseSummonBoat(event) {
  if (!event || !isEnabled()) return false;
  event.handled = true;
  event.player?.sendMessage?.(SAILING_MESSAGE);
  return true;
}

// ---------------------------------------------------------------- Max Cape

function maxedWithoutConstructionAndSailing(player) {
  const construction = skillIndex(core.Skill.CONSTRUCTION);
  const sailing = skillIndex(core.Skill.SAILING);
  return core.Skill.values().every((skill) => {
    const index = skillIndex(skill);
    if (index === construction || index === sailing) return true;
    return player.getSkillManager().getMaxLevel(skill) >= 99;
  });
}

function installMaxCapeHook() {
  if (maxCapeWrapped) return true;
  try {
    const Capes = require("../items/skillcapes/Common.SkillCapes");
    if (!Capes || typeof Capes.maxed !== "function") return false;
    const original = Capes.maxed;
    Capes.maxed = function (player) {
      if (isEnabled() && core?.Skill) return maxedWithoutConstructionAndSailing(player);
      return original(player);
    };
    maxCapeWrapped = true;
    return true;
  } catch (error) {
    console.error("[val-disable-construction-sailing] Could not hook the Max Cape check", error);
    return false;
  }
}

// Summon boat (tablet and the Summon Boat spell) and shipwright recovery go through Sailing.recoverRefusal /
// Sailing.recover, so wrapping those refuses them with the Sailing message while the switch is on.
let sailingRecoveryWrapped = false;
function installSailingRecoveryHook() {
  if (sailingRecoveryWrapped) return true;
  try {
    const { Sailing } = require("../../dist/game/content/sailing/Sailing");
    if (!Sailing || typeof Sailing.recoverRefusal !== "function") return false;
    const originalRefusal = Sailing.recoverRefusal;
    Sailing.recoverRefusal = function (...args) {
      if (isEnabled()) return SAILING_MESSAGE;
      return originalRefusal.apply(this, args);
    };
    if (typeof Sailing.recover === "function") {
      const originalRecover = Sailing.recover;
      Sailing.recover = function (player, ...rest) {
        if (isEnabled()) {
          player?.sendMessage?.(SAILING_MESSAGE);
          return SAILING_MESSAGE;
        }
        return originalRecover.call(this, player, ...rest);
      };
    }
    sailingRecoveryWrapped = true;
    return true;
  } catch (error) {
    console.error("[val-disable-construction-sailing] Could not hook boat summoning", error);
    return false;
  }
}

// ---------------------------------------------------------------- Max Cape / Max Hood equip requirements

// item-gameplay.json gives Max cape (13280, 13342), Max hood (13281) and the combined Max capes / hoods
// requirements of 99 in every skill, Construction and Sailing included. EquipmentRequirements reads that array
// when an item is worn, so while the switch is on the Construction and Sailing entries are lowered to 1 (the
// level every skill starts at) on those definitions. The originals are kept and put back when it is off.
const RELAXED_REQUIREMENT = 1;
const savedRequirements = new Map();
let requirementsRelaxed = false;

function maxCapeItemIds() {
  const ids = new Set();
  const ItemDefinition = core?.ItemDefinition;
  if (!ItemDefinition || typeof ItemDefinition.forId !== "function") return ids;
  for (let id = 0; id < 65000; id++) {
    let def;
    try { def = ItemDefinition.forId(id); } catch { def = null; }
    if (!def || def.getId?.() !== id) continue;
    const name = String(def.getName?.() ?? "");
    if (/max (cape|hood)/i.test(name) && !/\(broken\)/i.test(name)) ids.add(id);
  }
  try {
    const Capes = require("../items/skillcapes/Common.SkillCapes");
    for (const id of [Capes.MAX?.cape, Capes.MAX?.worn, Capes.MAX?.hood]) if (Number.isInteger(id)) ids.add(id);
    for (const combined of Capes.COMBINED ?? []) {
      if (Number.isInteger(combined.cape)) ids.add(combined.cape);
      if (Number.isInteger(combined.hood)) ids.add(combined.hood);
    }
  } catch {
    // names alone still cover the Max capes
  }
  return ids;
}

/** Lowers Construction / Sailing requirements on every Max cape and Max hood while on; restores them while off. */
function applyMaxCapeEquipRequirements() {
  const ItemDefinition = core?.ItemDefinition;
  if (!ItemDefinition || !core?.Skill) return 0;
  const construction = skillIndex(core.Skill.CONSTRUCTION);
  const sailing = skillIndex(core.Skill.SAILING);
  if (isEnabled()) {
    if (requirementsRelaxed) return savedRequirements.size;
    for (const id of maxCapeItemIds()) {
      const def = ItemDefinition.forId(id);
      const reqs = def?.getRequirements?.();
      if (!Array.isArray(reqs)) continue;
      savedRequirements.set(id, [...reqs]);
      const relaxed = [...reqs];
      for (const index of [construction, sailing]) {
        if (index >= 0 && index < relaxed.length && relaxed[index] > RELAXED_REQUIREMENT) relaxed[index] = RELAXED_REQUIREMENT;
      }
      def.requirements = relaxed;
    }
    requirementsRelaxed = true;
    return savedRequirements.size;
  }
  if (requirementsRelaxed) {
    for (const [id, original] of savedRequirements) {
      const def = ItemDefinition.forId(id);
      if (def) def.requirements = [...original];
    }
    savedRequirements.clear();
    requirementsRelaxed = false;
  }
  return 0;
}

// ---------------------------------------------------------------- niggaboy Construction reset

function requestSave(player) {
  for (const path of ["../../dist/GameConstants", "../../src/main/typescript/elvarg/game/GameConstants"]) {
    try {
      const mod = require(path);
      const constants = mod.GameConstants ?? mod.default ?? mod;
      const persistence = constants?.PLAYER_PERSISTENCE;
      if (persistence?.requestSave) {
        persistence.requestSave(player, "val-construction-reset");
        return true;
      }
      if (persistence?.save) {
        persistence.save(player, "val-construction-reset");
        return true;
      }
    } catch {
      // try the next path
    }
  }
  return false;
}

function resetNiggaboy(player) {
  if (!isEnabled() || !player?.getSkillManager || !core?.Skill) return false;
  const username = String(player.getUsername?.() ?? "").toLowerCase();
  if (username !== RESET_PLAYER) return false;
  if (player.getAttribute?.(RESET_ATTRIBUTE) === true) return false;
  const sm = player.getSkillManager();
  const skill = core.Skill.CONSTRUCTION;
  sm.setMaxLevels(skill, 1, false);
  sm.setExperience(skill, 0);
  sm.setCurrentLevel(skill, 1, false);
  sm.updateSkill(skill);
  player.setAttribute?.(RESET_ATTRIBUTE, true);
  requestSave(player);
  player.sendMessage?.("Your Construction level has been reset to 1.");
  return true;
}

function onPlayerLogin(event) {
  const player = event?.player ?? event;
  try {
    applyMaxCapeEquipRequirements();
  } catch (error) {
    console.error("[val-disable-construction-sailing] Max Cape equip requirements failed", error);
  }
  try {
    resetNiggaboy(player);
  } catch (error) {
    console.error("[val-disable-construction-sailing] niggaboy Construction reset failed", error);
  }
}

function onStartup() {
  core = api.core ?? core;
  installMaxCapeHook();
  installSailingRecoveryHook();
  try {
    applyMaxCapeEquipRequirements();
  } catch (error) {
    console.error("[val-disable-construction-sailing] Max Cape equip requirements failed", error);
  }
  const players = core?.World?.getPlayers?.();
  if (!players) return;
  for (const player of players) {
    if (!player) continue;
    try {
      resetNiggaboy(player);
    } catch (error) {
      console.error("[val-disable-construction-sailing] niggaboy Construction reset failed", error);
    }
  }
}

module.exports = {
  name: "ValDisableConstructionSailing",
  description: "Disables Construction and Sailing (XP, house entry, boat boarding), lets the Max Cape ignore those two skills, and resets niggaboy's Construction to 1 once (Val).",
  members: true,
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Val: disable Construction and Sailing",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Blocks Construction and Sailing XP, house portals, estate agents, Teleport to House and boat boarding; the Max Cape then needs every skill except Construction and Sailing at 99. Also resets niggaboy's Construction to 1 once.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.persistAttribute?.(RESET_ATTRIBUTE, false);
    api.onServerStartup(onStartup);
    api.onPlayerLogin(onPlayerLogin);
    api.onCanGainExperience(onCanGainExperience);
    api.onBeforeObjectInteraction(beforeObject);
    api.onBeforeNpcInteraction(beforeNpc);
    api.onCustomEvent("spell:teleport-confirm", refuseHouseTeleportConfirm);
    api.onCustomEvent("construction:house-tablet", refuseHouseTablet);
    api.onCustomEvent("sailing:can-board", refuseBoarding);
    api.onCustomEvent("sailing:static-ship-boarding", refuseStaticShipBoarding);
    api.onCanUseItem?.(canUseItem);
    api.onItemAction?.("Summon boat", { Break: refuseSummonBoat, "Last boat": refuseSummonBoat });
  },
  _test: {
    SWITCH, CONSTRUCTION_MESSAGE, SAILING_MESSAGE, RESET_PLAYER, RESET_ATTRIBUTE, HOUSE_PORTAL_IDS,
    isEnabled, onCanGainExperience, beforeObject, beforeNpc, refuseHouseTeleportConfirm, refuseHouseTablet,
    refuseBoarding, refuseStaticShipBoarding, refuseSummonBoat, canUseItem, installMaxCapeHook, applyMaxCapeEquipRequirements, maxCapeItemIds, installSailingRecoveryHook, maxedWithoutConstructionAndSailing,
    resetNiggaboy, onPlayerLogin, onStartup, requestSave,
  },
};
