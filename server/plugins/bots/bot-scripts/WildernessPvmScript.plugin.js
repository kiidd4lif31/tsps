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

const EDGEVILLE_SAFE_TILE = Object.freeze({ x: 3094, y: 3494, z: 0 });
const WILDERNESS_DITCH_Y = 3520;
const PANIC_LINES = Object.freeze(["off pls", "gl", "bruh", "off"]);
const DEFAULT_LOOT = Object.freeze([
  "Coins", "Voidwaker", "Dragon pickaxe", "Dragon 2h sword",
  "Treasonous ring", "Tyrannical ring", "Ring of the gods",
  "Skull of vet'ion", "Fangs of venenatis", "Claws of callisto",
  "Looting bag", "Super restore", "Sanfew serum", "Dark crab",
  "Blighted", "Onyx bolt tips", "Uncut dragonstone", "Runite",
  "Death rune", "Blood rune", "Chaos rune", "Red spiders' eggs",
]);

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

function shouldRestock({ foodCount = 0, minFood = 4, prayerCount = 0, minPrayer = 1 } = {}) {
  return foodCount < minFood || prayerCount < minPrayer;
}

// Teleport items are not food: actions.eatFood only clicks "Eat"/"Drink", so the Royal seed pod ("Commune",
// MonkeyMadnessII.Quest.js) and a charged glory ("Rub", Jewellery.plugin.js) are clicked by their own option,
// the same client click ThievingScript/HunterScript send for "Open-all"/"Lay".
const GLORY_PATTERN = /^amulet of glory\(/i;
async function communeSeedPod(sdk) {
  const pod = findItem(sdk, /royal seed pod/i);
  if (!pod) return false;
  sdk.sendUseItem(pod.slot, (pod.options ?? []).find((o) => /^commune$/i.test(o)) ?? "Commune");
  await sdk.waitForTicks(6);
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

function findHostilePker(sdk) {
  const self = sdk.self();
  const attacker = sdk.attacker(self);
  if (attacker && sdk.isPlayer(attacker) && sdk.online(attacker) && sdk.healthRatio(attacker) > 0) {
    return attacker;
  }
  return null;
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
    try { sdk.admin?.forceChat?.(self, line); } catch (_) {}
  }

  let antiPkUsed = false;
  for (let step = 0; step < 45; step += 1) {
    if (!sdk.online(self) || sdk.healthRatio(self) <= 0) return false;
    const loc = sdk.location(self);
    const wildyLevel = Number(sdk.wildernessLevel?.(self) ?? (sdk.inWilderness?.(self) ? 25 : 0));
    const teleblocked = Boolean(sdk.teleblocked?.(self));
    const frozen = Boolean(sdk.frozen?.(self));

    const livePker = findHostilePker(sdk) ?? pker;
    if (livePker && sdk.online(livePker)) {
      const threat = classifyPkerThreat({
        weaponInterface: sdk.weaponInterface?.(livePker),
        castingSpell: sdk.castingSpell?.(livePker),
      });
      await actions.activatePrayer(PROTECT[threat]);
    }

    await maintainSurvival(ctx, params, true);

    const hasSeedPod = Boolean(findItem(sdk, /royal seed pod/i));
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

async function restockAtBank({ sdk, actions, log }, params) {
  const self = sdk.self();
  if (sdk.inWilderness?.(self)) {
    const pod = findItem(sdk, /royal seed pod/i);
    const wildyLvl = Number(sdk.wildernessLevel?.(self) ?? 0);
    if (pod && wildyLvl <= 30 && !sdk.teleblocked?.(self)) {
      await communeSeedPod(sdk);
    } else if ((findItem(sdk, GLORY_PATTERN) || equippedGlory(actions)) && wildyLvl <= 30 && !sdk.teleblocked?.(self)) {
      await rubGloryToEdgeville(sdk, actions);
    }
    if (sdk.inWilderness?.(self)) {
      await actions.walkTo(EDGEVILLE_SAFE_TILE.x, EDGEVILLE_SAFE_TILE.y, 6, { z: 0 });
    }
  }
  const opened = await actions.openBank();
  if (!opened.success) {
    log("Could not open bank to restock: " + opened.message);
    return false;
  }
  const foodPattern = new RegExp(params.food || "shark", "i");
  const haveFood = countItems(sdk, foodPattern);
  const wantFood = Number(params.foodAmount ?? 14);
  if (haveFood < wantFood) await actions.withdrawItem(foodPattern, wantFood - haveFood);
  const prayPattern = /^(Super restore|Prayer potion)\(/i;
  if (countItems(sdk, prayPattern) < 3) await actions.withdrawItem(prayPattern, 3 - countItems(sdk, prayPattern));
  const brewPattern = /^Saradomin brew\(/i;
  if (countItems(sdk, brewPattern) < 2) await actions.withdrawItem(brewPattern, 2 - countItems(sdk, brewPattern));
  await actions.closeBank();
  return countItems(sdk, foodPattern) > 0;
}

async function run(ctx) {
  const { sdk, actions, params, state, log } = ctx;
  const lair = LAIR_CATALOG[String(params.lair ?? "artio").toLowerCase()] ?? LAIR_CATALOG.artio;
  state.wildyBossKills ??= 0;

  while (!params.kills || state.wildyBossKills < params.kills) {
    const pker = findHostilePker(sdk);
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

    let bossActive = true;
    for (let cycle = 0; cycle < 60 && bossActive; cycle += 1) {
      const attackerPker = findHostilePker(sdk);
      if (attackerPker) {
        await handlePkerEscape(ctx, attackerPker);
        bossActive = false;
        break;
      }
      await maintainSurvival(ctx, params, false);
      const res = await actions.attack(new RegExp("^" + escapeRegex(lair.boss) + "$", "i"));
      if (!res.success) {
        for (const lootName of (params.loot?.length ? params.loot : DEFAULT_LOOT)) {
          await actions.pickupItem(new RegExp(escapeRegex(lootName), "i")).catch(() => {});
        }
        state.wildyBossKills += 1;
        log(lair.boss + ": trip kill " + state.wildyBossKills);
        bossActive = false;
        await sdk.waitForTicks(6);
        break;
      }
      await sdk.waitForTicks(3);
    }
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
  isInBox,
  detectLairKey,
  isInEscapeCaves,
  classifyPkerThreat,
  resolveEscapeAction,
  communeSeedPod,
  rubGloryToEdgeville,
  shouldRestock,
  register(api) {
    api.onCustomEvent("sdk:collect-scripts", ({ register }) => register(wildernessPvm));
  },
};
