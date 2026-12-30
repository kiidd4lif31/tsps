"use strict";

// Bot script: Wilderness boss PvM with authentic PKer detection, defensive prayer switching,
// cave/Escape-Cave routing, brew-while-running, level-30 Royal seed pod teleporting, and
// optional anti-PK counter-spec. Uses ONLY the player SDK (no server hacks).

const PROTECT = Object.freeze({
  melee: "Protect from Melee",
  ranged: "Protect from Missiles",
  magic: "Protect from Magic",
});

const OFFENSIVE = Object.freeze({
  melee: "Piety",
  ranged: "Rigour",
  magic: "Augury",
});

// Verified directly against server/plugins/bosses/data/wilderness-bosses.json.
const LAIR_CATALOG = Object.freeze({
  artio: Object.freeze({
    key: "artio",
    boss: "Artio",
    multi: false,
    level: 21,
    defaultProtect: "melee",
    box: Object.freeze([1728, 11520, 1791, 11583]),
    plane: 0,
    entrance: Object.freeze({ id: 47141, at: [3115, 3676, 0], stand: [3116, 3675, 0], option: "Enter" }),
    exit: Object.freeze({ id: 47122, at: [1758, 11531, 0], toEscapeCaves: false }),
  }),
  callisto: Object.freeze({
    key: "callisto",
    boss: "Callisto",
    multi: true,
    level: 40,
    defaultProtect: "melee",
    box: Object.freeze([3328, 10304, 3391, 10367]),
    plane: 0,
    entrance: Object.freeze({ id: 47140, at: [3291, 3849, 0], stand: [3292, 3848, 0], option: "Enter" }),
    exit: Object.freeze({ id: 47122, at: [3358, 10315, 0], toEscapeCaves: true }),
  }),
  calvarion: Object.freeze({
    key: "calvarion",
    boss: "Calvar'ion",
    multi: false,
    level: 21,
    defaultProtect: "melee",
    box: Object.freeze([1856, 11520, 1919, 11583]),
    plane: 1,
    entrance: Object.freeze({ id: 46996, at: [3180, 3683, 0], stand: [3180, 3682, 0], option: "Jump-Down" }),
    exit: Object.freeze({ id: 46925, at: [1886, 11534, 1], toEscapeCaves: false }),
  }),
  vetion: Object.freeze({
    key: "vetion",
    boss: "Vet'ion",
    multi: true,
    level: 35,
    defaultProtect: "melee",
    box: Object.freeze([3264, 10176, 3327, 10239]),
    plane: 1,
    entrance: Object.freeze({ id: 46995, at: [3221, 3787, 0], stand: [3222, 3786, 0], option: "Jump-Down" }),
    exit: Object.freeze({ id: 46925, at: [3294, 10190, 1], toEscapeCaves: true }),
  }),
  spindel: Object.freeze({
    key: "spindel",
    boss: "Spindel",
    multi: false,
    level: 29,
    defaultProtect: "ranged",
    box: Object.freeze([1600, 11520, 1663, 11583]),
    plane: 2,
    entrance: Object.freeze({ id: 47078, at: [3183, 3744, 0], stand: [3182, 3745, 0], option: "Enter" }),
    exit: Object.freeze({ id: 47000, at: [1630, 11527, 2], toEscapeCaves: false }),
  }),
  venenatis: Object.freeze({
    key: "venenatis",
    boss: "Venenatis",
    multi: true,
    level: 35,
    defaultProtect: "ranged",
    box: Object.freeze([3392, 10176, 3455, 10239]),
    plane: 2,
    entrance: Object.freeze({ id: 47077, at: [3321, 3794, 0], stand: [3320, 3796, 0], option: "Enter" }),
    exit: Object.freeze({ id: 47000, at: [3422, 10183, 2], toEscapeCaves: true }),
  }),
});

const ESCAPE_CAVES = Object.freeze({
  box: Object.freeze([3328, 10240, 3391, 10303]),
  plane: 0,
  southExit: Object.freeze({ id: 47147, at: [3358, 10244, 0] }),
});

// Verified bank/teleport tiles against the live cache/map:
// - Royal seed pod lands at (2465, 3495, 0), 1 tile from Ladder 4458 (2466, 3495, 0) up to z=1
//   where usable Bank booths (10355) sit at (2450, 3481, 1), (2449, 3481, 1), (2448, 3481, 1).
// - Edgeville Bank booths (10355) sit at (3096, 3493, 0), (3095, 3491, 0), 2-3 tiles from (3094, 3494, 0).
const EDGEVILLE_SAFE_TILE = Object.freeze({ x: 3094, y: 3494, z: 0 });
const GRAND_TREE_LANDING = Object.freeze({ x: 2465, y: 3495, z: 0 });
const GRAND_TREE_BANK_TILE = Object.freeze({ x: 2450, y: 3482, z: 1 });
const WILDERNESS_DITCH_Y = 3520;
const PKER_SCAN_RADIUS = 12;
const LOOT_SCAN_RADIUS = 12;
const MAX_LOOT_PER_KILL = 8;
const PANIC_LINES = Object.freeze(["off pls", "gl", "bruh", "off"]);
const DEFAULT_LOOT = Object.freeze([
  "Coins", "Voidwaker", "Dragon pickaxe", "Dragon 2h sword",
  "Treasonous ring", "Tyrannical ring", "Ring of the gods",
  "Skull of vet'ion", "Fangs of venenatis", "Claws of callisto",
  "Looting bag", "Super restore", "Sanfew serum", "Dark crab",
  "Blighted", "Onyx bolt tips", "Uncut dragonstone", "Runite",
  "Death rune", "Blood rune", "Chaos rune", "Red spiders' eggs",
]);

function chebyshev(a, b) {
  if (!a || !b) return Infinity;
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function isInBox(loc, box, plane) {
  if (!loc || !box) return false;
  if (plane != null && (loc.z ?? 0) !== plane) return false;
  return loc.x >= box[0] && loc.x <= box[2] && loc.y >= box[1] && loc.y <= box[3];
}

function detectLairKey(loc) {
  if (!loc) return null;
  for (const lair of Object.values(LAIR_CATALOG)) {
    if (isInBox(loc, lair.box, lair.plane)) return lair.key;
  }
  return null;
}

function isInEscapeCaves(loc) {
  return isInBox(loc, ESCAPE_CAVES.box, ESCAPE_CAVES.plane);
}

function isNearGrandTree(loc) {
  if (!loc) return false;
  return chebyshev(loc, GRAND_TREE_LANDING) <= 45;
}

function classifyPkerThreat({ weaponInterface = '', castingSpell = null } = {}) {
  if (castingSpell) return "magic";
  const iface = String(weaponInterface ?? "").toUpperCase();
  if (/STAFF|WAND|TRIDENT|SCEPTRE/.test(iface)) return "magic";
  if (/BOW|CROSSBOW|BALLISTA|DART|KNIFE|JAVELIN|THROWN|BLOWPIPE|CHINCHOMPA/.test(iface)) return "ranged";
  return "melee";
}

function resolveEscapeAction({
  location,
  wildernessLevel = 0,
  teleblocked = false,
  frozen = false,
  hasSeedPod = false,
  hasGlory = false,
  hasStandardTeleport = false,
  canAntiPk = false,
  antiPkActive = false,
} = {}) {
  const lairKey = detectLairKey(location);
  if (lairKey) return { action: "exit_lair", lair: LAIR_CATALOG[lairKey] };
  if (isInEscapeCaves(location)) return { action: "exit_escape_caves", exit: ESCAPE_CAVES.southExit };
  if (wildernessLevel <= 0) return { action: "safe" };
  if (!teleblocked) {
    if (wildernessLevel <= 30 && hasSeedPod) return { action: "teleport_seed_pod" };
    if (wildernessLevel <= 30 && hasGlory) return { action: "teleport_glory" };
    if (wildernessLevel <= 20 && hasStandardTeleport) return { action: "teleport_spell" };
  }
  if ((frozen || teleblocked) && canAntiPk && !antiPkActive) return { action: "anti_pk" };
  return {
    action: "run_south",
    target: { x: location?.x ?? 3100, y: Math.max(WILDERNESS_DITCH_Y, (location?.y ?? 3560) - 14), z: 0 },
  };
}

function shouldRestock({
  foodCount = 0,
  minFood = 4,
  prayerCount = 0,
  minPrayer = 1,
  hasSeedPod = true,
  requireSeedPod = false,
} = {}) {
  return foodCount < minFood || prayerCount < minPrayer || (requireSeedPod && !hasSeedPod);
}

// Teleport items are not food: actions.eatFood only clicks "Eat"/"Drink", so the Royal seed pod ("Commune",
// MonkeyMadnessII.Quest.js) and a charged glory ("Rub", Jewellery.plugin.js) are clicked by their own option,
// the same client click ThievingScript/HunterScript send for "Open-all"/"Lay".
const SEED_POD_PATTERN = /royal seed pod/i;
const GLORY_PATTERN = /^amulet of glory\(/i;
async function communeSeedPod(sdk) {
  const pod = findItem(sdk, SEED_POD_PATTERN);
  if (!pod) return false;
  sdk.sendUseItem(pod.slot, (pod.options ?? []).find((o) => /^commune$/i.test(o)) ?? "Commune");
  // MonkeyMadnessII.Quest.js lands on tick 4 and keeps movement blocked (busy=1) until tick 8.
  await sdk.waitForTicks(9);
  return true;
}
async function rubGloryToEdgeville(sdk, actions) {
  let glory = findItem(sdk, GLORY_PATTERN);
  if (!glory) {
    // PvM plans wear the glory: take it off first (Remove), then rub it from the inventory.
    const worn = actions.findEquippedItem?.(GLORY_PATTERN);
    if (!worn) return false;
    const removed = await actions.unequipItem(worn.name ?? worn);
    if (!removed?.success) return false;
    glory = findItem(sdk, GLORY_PATTERN);
    if (!glory) return false;
  }
  sdk.sendUseItem(glory.slot, (glory.options ?? []).find((o) => /^rub$/i.test(o)) ?? "Rub");
  await sdk.waitForTicks(1);
  // Rub opens "Where would you like to teleport to?": Edgeville, Karamja, Draynor Village, Al Kharid, Nowhere.
  await actions.navigateDialog([/^Edgeville/i], { timeoutTicks: 6 });
  await sdk.waitForTicks(4);
  return true;
}
const equippedGlory = (actions) => Boolean(actions.findEquippedItem?.(GLORY_PATTERN));

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const countItems = (sdk, pattern) => sdk.countInventoryItems(pattern);
const findItem = (sdk, pattern) => sdk.findInventoryItem(pattern);

function getHpRatio(sdk) {
  const self = sdk.self();
  const cur = sdk.level(self, "hitpoints");
  const max = sdk.maxLevel(self, "hitpoints");
  return max > 0 ? cur / max : 1;
}

function getPrayerRatio(sdk) {
  const self = sdk.self();
  const cur = sdk.level(self, "prayer");
  const max = sdk.maxLevel(self, "prayer");
  return max > 0 ? cur / max : 1;
}

function isInDangerZone(sdk, self, myLoc) {
  if (sdk.inWilderness?.(self)) return true;
  if (Number(sdk.wildernessLevel?.(self) ?? 0) > 0) return true;
  return Boolean(detectLairKey(myLoc) || isInEscapeCaves(myLoc));
}

function findHostilePker(sdk, state = null) {
  const self = sdk.self();
  const attacker = sdk.attacker?.(self);
  if (attacker && sdk.isPlayer?.(attacker) && sdk.online?.(attacker) && sdk.healthRatio?.(attacker) > 0) {
    return attacker;
  }

  const myLoc = sdk.location?.(self);
  if (!isInDangerZone(sdk, self, myLoc)) {
    if (state?.pkerScanDistances) state.pkerScanDistances.clear();
    return null;
  }

  // Fast path: when no other players are in the update bucket, skip scene player snapshot.
  const handles = typeof sdk.nearbyPlayers === "function" ? sdk.nearbyPlayers(self) : null;
  if (handles && handles.length === 0) {
    if (state?.pkerScanDistances) state.pkerScanDistances.clear();
    return null;
  }

  const scenePlayers = typeof sdk.getNearbyPlayers === "function"
    ? sdk.getNearbyPlayers({ radius: PKER_SCAN_RADIUS })
    : [];
  const byIndex = new Map();
  const byName = new Map();
  for (const sp of scenePlayers) {
    if (sp.index != null) byIndex.set(sp.index, sp);
    if (sp.username) byName.set(String(sp.username).toLowerCase(), sp);
    if (sp.name) byName.set(String(sp.name).toLowerCase(), sp);
  }

  const myIndex = sdk.index?.(self) ?? sdk.getPlayer?.()?.index ?? -1;
  const inEnclosedCave = Boolean(detectLairKey(myLoc) || isInEscapeCaves(myLoc));
  const inMulti = Boolean(sdk.inMulti?.(self));
  const prevDist = state?.pkerScanDistances instanceof Map ? state.pkerScanDistances : null;
  const nextDist = prevDist ? new Map() : null;

  const candidates = handles ?? scenePlayers;
  let bestThreat = null;
  let bestPriority = Infinity; // lower = more urgent

  for (const cand of candidates) {
    if (!cand || cand === self) continue;
    const isHandle = Boolean(handles);
    if (isHandle) {
      if (sdk.isPlayer && !sdk.isPlayer(cand)) continue;
      if (sdk.online && !sdk.online(cand)) continue;
      if (sdk.healthRatio && sdk.healthRatio(cand) <= 0) continue;
      if (sdk.dying?.(cand)) continue;
    }

    const otherLoc = isHandle ? sdk.location?.(cand) : cand;
    if (!otherLoc || !myLoc) continue;
    if ((otherLoc.z ?? 0) !== (myLoc.z ?? 0)) continue;
    const dist = chebyshev(myLoc, otherLoc);
    if (dist > PKER_SCAN_RADIUS) continue;

    if (isHandle && typeof sdk.inLevelRange === "function" && !sdk.inLevelRange(cand, self)) continue;

    const candIndex = isHandle ? sdk.index?.(cand) : cand.index;
    const candName = isHandle ? (sdk.name?.(cand) ?? "") : (cand.username ?? cand.name ?? "");
    const sceneEntry = isHandle
      ? (byIndex.get(candIndex) ?? byName.get(String(candName).toLowerCase()) ?? null)
      : cand;

    const trackKey = candIndex != null ? candIndex : String(candName).toLowerCase();
    const lastDist = prevDist?.get(trackKey);
    if (nextDist) nextDist.set(trackKey, dist);

    // 1. Direct targeting, interacting, or combat-following us: immediate PKer even if unskulled.
    const target = isHandle ? sdk.target?.(cand) : null;
    const interacting = isHandle ? sdk.interacting?.(cand) : null;
    const following = isHandle ? sdk.combatFollowing?.(cand) : null;
    const targetingUs =
      target === self ||
      interacting === self ||
      following === self ||
      (myIndex >= 0 && sceneEntry?.interactingIndex === myIndex);

    if (targetingUs) {
      const score = dist; // highest priority band [0..12]
      if (score < bestPriority) {
        bestPriority = score;
        bestThreat = cand;
      }
      continue;
    }

    const skulled = (sceneEntry?.skull ?? -1) >= 0;
    const castingSpell = isHandle ? sdk.castingSpell?.(cand) : null;
    const fightingPlayer = Boolean(target && sdk.isPlayer?.(target));
    const fightingNpc = Boolean(target && !sdk.isPlayer?.(target));
    const closingIn = lastDist != null && dist < lastDist;

    // 2. Skulled player in combat level range:
    //    - Inside a boss lair or Escape Caves: always treat as PKer (PvMers are unskulled).
    //    - Open Wilderness: treat as PKer if within 8 tiles, closing in, or casting a spell.
    //      A skulled passerby at 9-12 tiles walking away does not trigger panic.
    if (skulled && (inEnclosedCave || dist <= 8 || closingIn || Boolean(castingSpell))) {
      const score = 20 + dist;
      if (score < bestPriority) {
        bestPriority = score;
        bestThreat = cand;
      }
      continue;
    }

    // 3. Unskulled player actively fighting another player nearby or casting a non-PvM spell:
    if (fightingPlayer && dist <= (inMulti ? 8 : 6)) {
      const score = 40 + dist;
      if (score < bestPriority) {
        bestPriority = score;
        bestThreat = cand;
      }
      continue;
    }
    if (castingSpell && !fightingNpc && dist <= 10) {
      const score = 45 + dist;
      if (score < bestPriority) {
        bestPriority = score;
        bestThreat = cand;
      }
    }
  }

  if (state && nextDist) {
    state.pkerScanDistances = nextDist;
  } else if (state && !state.pkerScanDistances && prevDist === null) {
    // Initialize tracking map lazily on first nearby player encounter so closing-in works on next tick.
    const init = new Map();
    for (const cand of candidates) {
      if (!cand || cand === self) continue;
      const isHandle = Boolean(handles);
      const otherLoc = isHandle ? sdk.location?.(cand) : cand;
      if (!otherLoc || !myLoc || (otherLoc.z ?? 0) !== (myLoc.z ?? 0)) continue;
      const dist = chebyshev(myLoc, otherLoc);
      if (dist > PKER_SCAN_RADIUS) continue;
      const key = (isHandle ? sdk.index?.(cand) : cand.index) ?? String(isHandle ? sdk.name?.(cand) : (cand.username ?? cand.name ?? "")).toLowerCase();
      init.set(key, dist);
    }
    if (init.size) state.pkerScanDistances = init;
  }

  return bestThreat;
}

async function maintainSurvival({ sdk, actions }, params, underPkerAttack = false) {
  const hpRatio = getHpRatio(sdk);
  const eatThreshold = underPkerAttack ? 0.68 : 0.55;
  if (hpRatio <= eatThreshold) {
    const foodPattern = new RegExp(params.food || "shark|manta|anglerfish|dark crab|karambwan", "i");
    const food = findItem(sdk, foodPattern);
    if (food) await actions.eatFood(food.name ?? params.food);
    if (underPkerAttack && getHpRatio(sdk) <= 0.55) {
      const brew = findItem(sdk, /^Saradomin brew\(/i);
      if (brew) await actions.eatFood(brew.name);
      const karam = findItem(sdk, /karambwan/i);
      if (karam) await actions.eatFood(karam.name);
    }
  }
  if (getPrayerRatio(sdk) <= (underPkerAttack ? 0.35 : 0.25)) {
    const restore = findItem(sdk, /^(Super restore|Prayer potion|Blighted super restore)\(/i);
    if (restore) await actions.eatFood(restore.name);
  }
}

async function handlePkerEscape(ctx, pker) {
  const { sdk, actions, params, state, log } = ctx;
  const self = sdk.self();
  const delayTicks = Math.max(1, Math.min(3, Number(params.reactionDelayTicks ?? 2)));
  await sdk.waitForTicks(delayTicks);

  if (params.chatter === "minimal" && !state.spokePanicThisFight && Math.random() < 0.35) {
    state.spokePanicThisFight = true;
    const line = PANIC_LINES[Math.floor(Math.random() * PANIC_LINES.length)];
    try { (sdk.sendSay ?? sdk.say)?.call(sdk, line); } catch (_) {}
  }

  let antiPkUsed = false;
  for (let step = 0; step < 45; step += 1) {
    if (!sdk.online(self) || sdk.healthRatio(self) <= 0) return false;
    const loc = sdk.location(self);
    const wildyLevel = Number(sdk.wildernessLevel?.(self) ?? (sdk.inWilderness?.(self) ? 25 : 0));
    const teleblocked = Boolean(sdk.teleblocked?.(self));
    const frozen = Boolean(sdk.frozen?.(self));

    const livePker = findHostilePker(sdk, state) ?? pker;
    if (livePker && (typeof sdk.online !== "function" || sdk.online(livePker))) {
      const threat = classifyPkerThreat({
        weaponInterface: sdk.weaponInterface?.(livePker),
        castingSpell: sdk.castingSpell?.(livePker),
      });
      await actions.activatePrayer(PROTECT[threat]);
    }

    await maintainSurvival(ctx, params, true);

    const hasSeedPod = Boolean(findItem(sdk, SEED_POD_PATTERN));
    const hasGlory = Boolean(findItem(sdk, GLORY_PATTERN)) || equippedGlory(actions);
    const hasSpecWeapon = Boolean(findItem(sdk, /dragon dagger|armadyl godsword|voidwaker|granite maul/i));
    const canAntiPk = !antiPkUsed && hasSpecWeapon &&
      Number(params.antiPkChance ?? 0) > 0 && Math.random() < Number(params.antiPkChance);

    const decision = resolveEscapeAction({
      location: loc,
      wildernessLevel: wildyLevel,
      teleblocked,
      frozen,
      hasSeedPod,
      hasGlory,
      hasStandardTeleport: false,
      canAntiPk,
      antiPkActive: antiPkUsed,
    });

    if (decision.action === "safe") {
      await actions.deactivateAllPrayers();
      state.spokePanicThisFight = false;
      if (state.pkerScanDistances) state.pkerScanDistances.clear();
      log("Escaped PKer safely out of the Wilderness");
      return true;
    }
    if (decision.action === "exit_lair") {
      const [ex, ey, ez] = decision.lair.exit.at;
      await actions.walkTo(ex, ey, 3, { z: ez });
      await actions.interactLoc(decision.lair.exit.id, "Exit");
      await sdk.waitForTicks(2);
      continue;
    }
    if (decision.action === "exit_escape_caves") {
      const [ex, ey, ez] = decision.exit.at;
      await actions.walkTo(ex, ey, 3, { z: ez });
      await actions.interactLoc(decision.exit.id, "Exit");
      await sdk.waitForTicks(2);
      continue;
    }
    if (decision.action === "teleport_seed_pod") {
      await communeSeedPod(sdk);
      continue;
    }
    if (decision.action === "teleport_glory") {
      await rubGloryToEdgeville(sdk, actions);
      continue;
    }
    if (decision.action === "anti_pk" && livePker && sdk.online(livePker)) {
      antiPkUsed = true;
      const specItem = findItem(sdk, /dragon dagger|armadyl godsword|voidwaker|granite maul/i);
      if (specItem) {
        await actions.equipItem(specItem.name);
        await actions.attackPlayer(sdk.name(livePker));
        await sdk.waitForTicks(4);
      }
      continue;
    }
    if (decision.action === "run_south") {
      await actions.walkTo(decision.target.x, decision.target.y, 4, { z: 0 });
      await sdk.waitForTicks(2);
    }
  }
  return false;
}

async function enterBossLair({ sdk, actions, log }, lair) {
  const self = sdk.self();
  if (detectLairKey(sdk.location(self)) === lair.key) return true;
  const [sx, sy, sz] = lair.entrance.stand;
  const walked = await actions.walkTo(sx, sy, 4, { z: sz });
  if (!walked.success) {
    log("Could not reach " + lair.boss + " cave entrance: " + walked.message);
    return false;
  }
  await actions.interactLoc(lair.entrance.id, lair.entrance.option);
  await sdk.waitForTicks(2);
  try {
    await actions.navigateDialog(["Yes", "Pay"]);
    await sdk.waitForTicks(2);
  } catch (_) {}
  return detectLairKey(sdk.location(self)) === lair.key;
}

async function leaveWildernessForBank({ sdk, actions }) {
  const self = sdk.self();
  const loc = sdk.location?.(self);
  const lairKey = detectLairKey(loc);
  const wildyLvl = Number(sdk.wildernessLevel?.(self) ?? (sdk.inWilderness?.(self) ? 25 : 0));

  // If deep inside a multi lair (>30 Wildy) or Escape Caves, exit first so teleports/walking work.
  if (lairKey && wildyLvl > 30) {
    const [ex, ey, ez] = LAIR_CATALOG[lairKey].exit.at;
    await actions.walkTo(ex, ey, 3, { z: ez });
    await actions.interactLoc(LAIR_CATALOG[lairKey].exit.id, "Exit");
    await sdk.waitForTicks(2);
  }
  if (isInEscapeCaves(sdk.location?.(self))) {
    const [ex, ey, ez] = ESCAPE_CAVES.southExit.at;
    await actions.walkTo(ex, ey, 3, { z: ez });
    await actions.interactLoc(ESCAPE_CAVES.southExit.id, "Exit");
    await sdk.waitForTicks(2);
  }

  if (sdk.inWilderness?.(self)) {
    const pod = findItem(sdk, SEED_POD_PATTERN);
    const curLvl = Number(sdk.wildernessLevel?.(self) ?? 0);
    if (pod && curLvl <= 30 && !sdk.teleblocked?.(self)) {
      await communeSeedPod(sdk);
    } else if ((findItem(sdk, GLORY_PATTERN) || equippedGlory(actions)) && curLvl <= 30 && !sdk.teleblocked?.(self)) {
      await rubGloryToEdgeville(sdk, actions);
    }
    if (sdk.inWilderness?.(self)) {
      await actions.walkTo(EDGEVILLE_SAFE_TILE.x, EDGEVILLE_SAFE_TILE.y, 6, { z: 0 });
    }
  }
}

async function reachAndOpenBank({ sdk, actions, log }) {
  if (sdk.isBankOpen?.()) return true;
  const self = sdk.self();
  if (isInDangerZone(sdk, self, sdk.location?.(self))) {
    await leaveWildernessForBank({ sdk, actions });
  }

  // 1. Already within 15 tiles of a usable bank booth/banker (e.g. Edgeville).
  let opened = await actions.openBank();
  if (opened?.success) return true;

  // 2. Walk to the nearest usable bank booth on any floor (covers Grand Tree z=1 booths from (2465,3495,0) via Ladder 4458).
  const me = sdk.location?.(self);
  if (me && typeof sdk.bankBooths === "function") {
    const booths = sdk.bankBooths(self, { regionRadius: 3 }) ?? [];
    const sorted = [...booths].sort((a, b) =>
      (chebyshev(a, me) + Math.abs((a.z ?? 0) - (me.z ?? 0)) * 50) -
      (chebyshev(b, me) + Math.abs((b.z ?? 0) - (me.z ?? 0)) * 50)
    );
    if (sorted[0]) {
      const booth = sorted[0];
      const walked = await actions.walkTo(booth.x, booth.y, 2, { z: booth.z });
      if (walked?.success) {
        opened = await actions.openBank();
        if (opened?.success) return true;
      }
    }
  }

  // 3. Explicit Grand Tree bank route fallback if standing near the seed pod landing.
  const curLoc = sdk.location?.(self);
  if (isNearGrandTree(curLoc)) {
    const walked = await actions.walkTo(GRAND_TREE_BANK_TILE.x, GRAND_TREE_BANK_TILE.y, 2, { z: GRAND_TREE_BANK_TILE.z });
    if (walked?.success) {
      opened = await actions.openBank();
      if (opened?.success) return true;
    }
  }

  // 4. Fallback to Edgeville bank (rubbing Glory if far away to avoid a long walk).
  const afterLoc = sdk.location?.(self);
  if (afterLoc && chebyshev(afterLoc, EDGEVILLE_SAFE_TILE) > 40) {
    if (findItem(sdk, GLORY_PATTERN) || equippedGlory(actions)) {
      await rubGloryToEdgeville(sdk, actions);
    }
  }
  const toEdge = await actions.walkTo(EDGEVILLE_SAFE_TILE.x, EDGEVILLE_SAFE_TILE.y, 3, { z: EDGEVILLE_SAFE_TILE.z });
  if (toEdge?.success) {
    opened = await actions.openBank();
    if (opened?.success) return true;
  }

  log?.("Could not open bank to restock: " + (opened?.message ?? "unreachable"));
  return false;
}

async function restockAtBank({ sdk, actions, log }, params) {
  if (!(await reachAndOpenBank({ sdk, actions, log }))) return false;

  // Withdraw a replacement Royal seed pod first so food cannot crowd it out.
  if (countItems(sdk, SEED_POD_PATTERN) < 1) {
    const bankHasPod = typeof sdk.findBankItem === "function" ? Boolean(sdk.findBankItem(SEED_POD_PATTERN)) : true;
    if (bankHasPod) await actions.withdrawItem(SEED_POD_PATTERN, 1);
  }

  const prayPattern = /^(Super restore|Prayer potion)\(/i;
  if (countItems(sdk, prayPattern) < 3) await actions.withdrawItem(prayPattern, 3 - countItems(sdk, prayPattern));
  const brewPattern = /^Saradomin brew\(/i;
  if (countItems(sdk, brewPattern) < 2) await actions.withdrawItem(brewPattern, 2 - countItems(sdk, brewPattern));
  const foodPattern = new RegExp(params.food || "shark", "i");
  const haveFood = countItems(sdk, foodPattern);
  const wantFood = Number(params.foodAmount ?? 14);
  if (haveFood < wantFood) await actions.withdrawItem(foodPattern, wantFood - haveFood);
  await actions.closeBank();
  return countItems(sdk, foodPattern) > 0;
}

function findVisibleLoot(sdk, lootNames = DEFAULT_LOOT, { radius = LOOT_SCAN_RADIUS } = {}) {
  const ground = typeof sdk.getGroundItems === "function" ? (sdk.getGroundItems({ radius }) ?? []) : [];
  if (!ground.length) return [];
  const names = lootNames?.length ? lootNames : DEFAULT_LOOT;
  const patterns = names.map((n) => (n instanceof RegExp ? n : new RegExp(escapeRegex(String(n)), "i")));
  const me = sdk.location?.(sdk.self());
  const matched = ground.filter((item) => item?.name && patterns.some((re) => re.test(item.name)));
  if (me) matched.sort((a, b) => chebyshev(a, me) - chebyshev(b, me));
  return matched;
}

async function lootVisibleDrops(ctx, lootNames = DEFAULT_LOOT) {
  const { sdk, actions, state } = ctx;
  const self = sdk.self();
  const visible = findVisibleLoot(sdk, lootNames);
  let picked = 0;
  for (const item of visible) {
    if (picked >= MAX_LOOT_PER_KILL) break;
    if (findHostilePker(sdk, state)) break;
    if (sdk.inventoryFull?.(self)) {
      // Allow picking up stackables already in inventory (e.g. Coins, runes, bolt tips).
      const exact = new RegExp("^" + escapeRegex(item.name) + "$", "i");
      if (!findItem(sdk, exact)) continue;
    }
    const res = await actions.pickupItem(item).catch(() => ({ success: false }));
    if (res?.success) picked += 1;
  }
  return picked;
}

function findAliveBoss(sdk, bossPattern, engagedIndex = null) {
  if (engagedIndex != null && typeof sdk.getNearbyNpc === "function") {
    const tracked = sdk.getNearbyNpc(engagedIndex);
    if (tracked && (tracked.hitpoints == null || tracked.hitpoints > 0)) return tracked;
  }
  if (typeof sdk.getNearbyNpcs === "function") {
    const npcs = sdk.getNearbyNpcs({ radius: 15 }) ?? [];
    for (const npc of npcs) {
      if (!npc?.name || !bossPattern.test(npc.name)) continue;
      if (npc.hitpoints == null || npc.hitpoints > 0) return npc;
    }
    return null;
  }
  if (typeof sdk.findNearbyNpc === "function") {
    const npc = sdk.findNearbyNpc(bossPattern, { option: "Attack" });
    if (npc && (npc.hitpoints == null || npc.hitpoints > 0)) return npc;
  }
  return null;
}

function findBossAnyState(sdk, bossPattern, engagedIndex = null) {
  if (engagedIndex != null && typeof sdk.getNearbyNpc === "function") {
    const tracked = sdk.getNearbyNpc(engagedIndex);
    if (tracked) return tracked;
  }
  if (typeof sdk.getNearbyNpcs === "function") {
    const npcs = sdk.getNearbyNpcs({ radius: 15 }) ?? [];
    return npcs.find((npc) => npc?.name && bossPattern.test(npc.name)) ?? null;
  }
  return null;
}

async function fightBossOnce(ctx, lair) {
  const { sdk, actions, params, state, log } = ctx;
  const bossPattern = new RegExp("^" + escapeRegex(lair.boss) + "$", "i");
  const lootNames = params.loot?.length ? params.loot : DEFAULT_LOOT;
  let engagedBossIndex = null;
  let hasSceneNpcApi = typeof sdk.getNearbyNpcs === "function" || typeof sdk.findNearbyNpc === "function";

  for (let cycle = 0; cycle < 60; cycle += 1) {
    const pker = findHostilePker(sdk, state);
    if (pker) {
      await handlePkerEscape(ctx, pker);
      return { outcome: "escaped" };
    }

    await maintainSurvival(ctx, params, false);

    const aliveBoss = hasSceneNpcApi ? findAliveBoss(sdk, bossPattern, engagedBossIndex) : null;

    // Confirmed kill: we previously engaged the boss and now no alive boss remains.
    if (engagedBossIndex != null && hasSceneNpcApi && !aliveBoss) {
      const dyingBoss = findBossAnyState(sdk, bossPattern, engagedBossIndex);
      if (dyingBoss && dyingBoss.hitpoints <= 0) {
        // Wait for the death animation to finish and drops to appear.
        await sdk.waitForTicks(3);
      }
      // Re-verify no alive boss (handles Vet'ion / Calvar'ion phase transitions).
      if (!findAliveBoss(sdk, bossPattern, engagedBossIndex)) {
        state.wildyBossKills = (state.wildyBossKills ?? 0) + 1;
        log?.(lair.boss + ": trip kill " + state.wildyBossKills);
        await lootVisibleDrops(ctx, lootNames);
        await sdk.waitForTicks(4);
        return { outcome: "killed" };
      }
    }

    // If the boss has not spawned yet, wait without counting a fake kill.
    if (hasSceneNpcApi && !aliveBoss && engagedBossIndex == null) {
      await sdk.waitForTicks(3);
      continue;
    }

    const res = await actions.attack(aliveBoss ?? bossPattern);
    if (res?.success) {
      engagedBossIndex = res.target?.index ?? aliveBoss?.index ?? true;
    } else if (engagedBossIndex != null && !hasSceneNpcApi && res?.reason === "npc_not_found") {
      // Minimal SDK fallback (no getNearbyNpcs): only count a kill when a previously engaged boss vanished.
      state.wildyBossKills = (state.wildyBossKills ?? 0) + 1;
      log?.(lair.boss + ": trip kill " + state.wildyBossKills);
      await lootVisibleDrops(ctx, lootNames);
      await sdk.waitForTicks(4);
      return { outcome: "killed" };
    }
    await sdk.waitForTicks(3);
  }
  return { outcome: "timeout" };
}

async function run(ctx) {
  const { sdk, actions, params, state } = ctx;
  const lair = LAIR_CATALOG[String(params.lair ?? "artio").toLowerCase()] ?? LAIR_CATALOG.artio;
  state.wildyBossKills ??= 0;
  state.startedWithSeedPod ??= Boolean(findItem(sdk, SEED_POD_PATTERN));

  while (!params.kills || state.wildyBossKills < params.kills) {
    const pker = findHostilePker(sdk, state);
    if (pker) {
      await handlePkerEscape(ctx, pker);
      await sdk.waitForTicks(10);
      continue;
    }

    const foodPattern = new RegExp(params.food || "shark|manta|dark crab|anglerfish", "i");
    const prayPattern = /^(Super restore|Prayer potion|Blighted super restore)\(/i;
    if (shouldRestock({
      foodCount: countItems(sdk, foodPattern),
      minFood: Math.max(2, Math.floor(Number(params.foodAmount ?? 14) / 4)),
      prayerCount: countItems(sdk, prayPattern),
      minPrayer: 1,
      hasSeedPod: Boolean(findItem(sdk, SEED_POD_PATTERN)),
      requireSeedPod: Boolean(state.startedWithSeedPod),
    })) {
      if (!(await restockAtBank(ctx, params))) {
        await sdk.waitForTicks(40);
        continue;
      }
    }

    if (!(await enterBossLair(ctx, lair))) {
      await sdk.waitForTicks(20);
      continue;
    }

    const protectPrayer = PROTECT[params.protect || lair.defaultProtect] ?? PROTECT.melee;
    await actions.activatePrayer(protectPrayer);
    const offensive = OFFENSIVE[params.style || "melee"];
    if (offensive && getPrayerRatio(sdk) > 0.2) await actions.activatePrayer(offensive);

    await fightBossOnce(ctx, lair);
    await actions.deactivateAllPrayers();
  }
  return "stop";
}

const wildernessPvm = {
  id: "wilderness_pvm",
  name: "Wilderness Boss PvM",
  members: true,
  description:
    "Farms Wilderness boss caves (Artio, Callisto, Calvar'ion, Vet'ion, Spindel, Venenatis), keeps boss drops, " +
    "and reacts realistically when attacked by a PKer (defensive prayers, cave exit, brew-while-running, level-30 seed pod, optional anti-PK).",
  params: {
    lair: { type: "choice", label: "Wilderness boss lair", choices: Object.keys(LAIR_CATALOG), default: "artio" },
    style: { type: "choice", label: "Combat style", choices: ["melee", "ranged", "magic"], default: "melee" },
    protect: { type: "choice", label: "Boss protection prayer", choices: ["melee", "ranged", "magic"], default: "melee" },
    food: { type: "string", label: "Food pattern", default: "shark" },
    foodAmount: { type: "number", label: "Food to carry", default: 14, min: 4, max: 24 },
    reactionDelayTicks: { type: "number", label: "Human reaction delay (ticks) when jumped by a PKer", default: 2, min: 1, max: 4 },
    antiPkChance: { type: "number", label: "Chance (0-1) to anti-PK spec when frozen/TB'd", default: 0.15, min: 0, max: 1, integer: false },
    chatter: { type: "choice", label: "Escape chatter", choices: ["off", "minimal"], default: "minimal" },
    loot: { type: "list", label: "Extra drop names to loot", default: [] },
    kills: { type: "number", label: "Kills before stopping (0 = forever)", default: 0, min: 0 },
  },
  progress: () => true,
  run,
};

module.exports = {
  name: "WildernessPvmScript",
  description: "Bot script: Wilderness boss cave PvM with PKer escape and anti-PK reactions.",
  members: true,
  script: wildernessPvm,
  LAIR_CATALOG,
  ESCAPE_CAVES,
  EDGEVILLE_SAFE_TILE,
  GRAND_TREE_LANDING,
  GRAND_TREE_BANK_TILE,
  isInBox,
  detectLairKey,
  isInEscapeCaves,
  isNearGrandTree,
  classifyPkerThreat,
  resolveEscapeAction,
  communeSeedPod,
  rubGloryToEdgeville,
  shouldRestock,
  findHostilePker,
  reachAndOpenBank,
  restockAtBank,
  findVisibleLoot,
  lootVisibleDrops,
  fightBossOnce,
  register(api) {
    api.onCustomEvent("sdk:collect-scripts", ({ register }) => register(wildernessPvm));
  },
};
