"use strict";

/**
 * Val: high-combat PK bots, only for val-wilderness-pk rows that name combatLevels.
 * Switch "Val:pkCombatLevels": on for the live server, off under node --test.
 */
const SWITCH = "Val:pkCombatLevels";
const BANDS = Object.freeze({
  "120": Object.freeze({ min: 120, max: 120 }),
  "120-126": Object.freeze({ min: 120, max: 126 }),
});
let api = null;

function isEnabled() {
  try {
    const pm = api ?? require("../../dist/plugins/PluginManager").PluginManager;
    const configured = api ? api.getPluginConfig?.(SWITCH, undefined) : pm.getPluginConfig?.(SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  } catch {
    // Fall through to the default.
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function combat(stats) {
  return require("./bot-scripts/pvp/Game.BotScripts").data().combatLevel(stats);
}

/** Raises stats only, so every item and spell of the original kit remains legal. Never lowers a skill. */
function scaleStats(kit, profile, target) {
  const { kitStats } = require("./bot-scripts/pvp/PvpKits.BotScripts");
  const stats = [...kitStats(kit, profile)];
  let level = combat(stats);
  if (level === target) return stats;
  if (level > target) return null;

  // Raise the main attacking skills, defence and hitpoints together; leave prayer as the kit has it
  // unless prayer is needed to land on the exact level.
  const main = [0, 1, 2, 3, 4, 6];
  for (let guard = 0; guard < 800; guard++) {
    let best = -1;
    let bestScore = Infinity;
    for (const i of main) {
      if (stats[i] >= 99) continue;
      stats[i]++;
      const next = combat(stats);
      stats[i]--;
      if (next > target) continue;
      // Prefer the lowest skill, with a fixed order for ties.
      const score = stats[i] + main.indexOf(i) / 100 - (next > level ? 0.01 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) {
      for (const i of [5, ...main]) {
        if (stats[i] >= 99) continue;
        stats[i]++;
        const next = combat(stats);
        stats[i]--;
        if (next <= target) {
          best = i;
          break;
        }
      }
    }
    if (best < 0) return null;
    stats[best]++;
    level = combat(stats);
    if (level === target) return stats;
  }
  return null;
}

function draw(state, params) {
  const band = BANDS[params.combatLevels];
  const Kits = require("./bot-scripts/pvp/PvpKits.BotScripts");
  const { getPvpProfile } = require("./bot-scripts/pvp/PvpProfileRegistry.BotScripts");
  const { getWildernessHotspot } = require("./bot-scripts/pvp/WildernessHotspotRegistry.BotScripts");
  const hotspotId = params.hotspot && params.hotspot !== "any"
    ? (params.hotspot === "roaming" ? null : params.hotspot)
    : state.pvp.hotspotId ?? null;
  const { canonicalPvpProfileId } = require("./bot-scripts/pvp/PvpProfileRegistry.BotScripts");
  const profile = getPvpProfile(params.profile && params.profile !== "any"
    ? canonicalPvpProfileId(params.profile)
    : state.pvp.profileId);
  const hotspot = hotspotId ? getWildernessHotspot(hotspotId) : null;
  const style = params.style && params.style !== "any" ? params.style : null;

  const pinned = params.kit && params.kit !== "any" ? Kits.getKit(params.kit) : null;
  let pool = pinned ? [pinned] : Kits.eligibleKits({
    f2p: hotspot ? hotspot.f2p : require("./bot-scripts/pvp/Game.BotScripts").server().membersWorld() ? false : null,
    style,
    profile,
  });
  const own = Kits.PROFILE_GEAR_TIERS[profile.id];
  const feasible = (kit, target) => {
    const level = Kits.kitCombatLevel(kit, profile);
    return level >= band.min && level <= band.max ? true : level < target;
  };

  let target;
  if (band.min === band.max) target = band.min;
  else target = band.min + Math.floor(Math.random() * (band.max - band.min + 1));

  if (!pinned) {
    pool = pool.filter((kit) => {
      if (Kits.kitCombatLevel(kit, profile) > band.max) return false;
      // Avoid unbalanced kits that skip the requested combat level.
      const level = Kits.kitCombatLevel(kit, profile);
      if (level >= band.min) return true;
      return feasible(kit, target) && cachedScale(kit, profile, target) != null;
    });
    if (band.min === band.max) {
      const exactTier = pool.filter((kit) => kit.gearTier === own);
      if (exactTier.length) pool = exactTier;
    } else {
      const nearby = pool.filter((kit) => Kits.gearTierWeight(kit, profile) > 0);
      if (nearby.length) pool = nearby;
    }
  }
  if (!pool.length) throw new Error("No PvP kit fits combat levels " + params.combatLevels + " for " + profile.id);

  const weight = (kit) => Math.max(0, Number(kit.weight ?? 1)) * (band.min === band.max ? 1 : Kits.gearTierWeight(kit, profile));
  const total = pool.reduce((sum, kit) => sum + weight(kit), 0);
  let chosen = pool[pool.length - 1];
  if (total > 0) {
    let roll = Math.random() * total;
    for (const kit of pool) {
      roll -= weight(kit);
      if (roll < 0) {
        chosen = kit;
        break;
      }
    }
  }
  const natural = Kits.kitCombatLevel(chosen, profile);
  if (band.min !== band.max && natural >= band.min && natural <= band.max) target = natural;
  return { chosen, target, profile, hotspotId, style };
}

const cache = new Map();
function cachedScale(kit, profile, target) {
  const key = kit.id + ":" + profile.id + ":" + target;
  if (!cache.has(key)) cache.set(key, scaleStats(kit, profile, target));
  const stats = cache.get(key);
  return stats ? [...stats] : null;
}

/** Assigns an overridden combat level. Returns true when handled by changing the kit too. */
function assign(state, params) {
  const wanted = params?.combatLevels;
  if (!Object.hasOwn(BANDS, wanted ?? "") || !isEnabled()) {
    delete state.pvp.valCombatLevels;
    return null;
  }
  const { canonicalPvpProfileId, getPvpProfile } = require("./bot-scripts/pvp/PvpProfileRegistry.BotScripts");
  const previous = state.pvp.valCombatLevels;
  const profileId = params.profile && params.profile !== "any" ? canonicalPvpProfileId(params.profile) : state.pvp.profileId;
  const hotspotId = params.hotspot && params.hotspot !== "any"
    ? (params.hotspot === "roaming" ? null : params.hotspot)
    : state.pvp.hotspotId ?? null;
  if (previous && state.pvp.kitId === previous.kitId && previous.mode === wanted &&
      previous.profileId === profileId && (state.pvp.hotspotId ?? null) === hotspotId &&
      (!params.kit || params.kit === "any" || params.kit === previous.kitId) &&
      (!params.style || params.style === "any" || previous.style === params.style)) {
    return false;
  }

  const picked = draw(state, params);
  const { buildPvpMetadata, assignPvpMetadata } = require("./bot-scripts/pvp/PvpAssignment.BotScripts");
  const metadata = buildPvpMetadata({
    hotspotId: picked.hotspotId,
    profileId: getPvpProfile(picked.profile.id).id,
    kitId: picked.chosen.id,
    style: picked.style,
    band: BANDS[wanted],
  });
  const changed = metadata.kitId !== state.pvp.kitId || !previous || previous.target !== picked.target;
  assignPvpMetadata(state, { metadata });
  state.pvp.valCombatLevels = {
    mode: wanted,
    target: picked.target,
    kitId: metadata.kitId,
    profileId: metadata.profileId,
    style: picked.style ?? require("./bot-scripts/pvp/PvpKits.BotScripts").kitStyle(picked.chosen),
  };
  return changed;
}

function loadoutStats(definition, profile, state) {
  const override = state?.pvp?.valCombatLevels;
  if (!override || override.kitId !== definition?.id || override.profileId !== profile?.id) return null;
  return cachedScale(definition, profile, override.target);
}

module.exports = {
  name: "ValPkCombatLevels",
  description: "Lets the Wilderness PK plan choose high combat levels while keeping each tier's gear.",
  config: {
    [SWITCH]: { type: "boolean", label: "High-combat Wilderness PK bots", defaultText: "On (off under tests)", help: "Uses the combatLevels parameter of the Wilderness PK plan. When on, that plan may also hold two extra rows for combat-120 bots." },
  },
  register(pluginApi) {
    api = pluginApi;
  },
  assign,
  loadoutStats,
  scaleStats,
  isEnabled,
};
