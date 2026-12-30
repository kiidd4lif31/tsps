/**
 * Val (MAR-124): Skilling Reward Shop.
 *
 * Switch "Val:skillingRewardShop": unset in world.json; ON live outside node --test, OFF under node --test.
 *
 * - Skilling tokens: training any of the 16 non-combat skilling skills (Cooking, Woodcutting, Fletching, Fishing,
 *   Firemaking, Crafting, Smithing, Mining, Herblore, Agility, Thieving, Farming, Runecraft, Prayer, Construction,
 *   Hunter) earns stackable "Skilling token" (custom item 50010, Warrior guild token look). Progress is measured in
 *   base XP (the gain before the world's 15x skilling rate), XP_PER_TOKEN = 600 base XP per token, with at most one
 *   token per TOKEN_COOLDOWN_MS (30 s) per player, so fast or 1-tick methods cannot flood tokens: normal training
 *   earns about 80-120 tokens/hour and nothing earns more than 120/hour. Leftover progress is kept (at most
 *   MAX_BANKED tokens' worth) and paid out on later actions. Tokens go to the inventory, or the bank if it is full.
 * - Skilling Reward Shop NPC (custom NPC 50011, shop keeper look) stands at (3102, 3506, 0), the east end of the
 *   Edgeville north shop row, facing South.
 *     Talk-to: Turn in all Skilling tokens (1 token = 1 persisted Skilling point) / My points & outfit bonuses / Never mind.
 *     Trade: opens shop 49 "Skilling Reward Shop" priced in Skilling points.
 *     ::skillpoints shows the balance.
 * - Outfit bonuses (only while enabled):
 *     XP: +2% per worn piece + 2% for the full set in the outfit's skill (+10% full 4-piece set, +12% full Rogue's).
 *     Gathering (Spirit angler, Prospector, Lumberjack, Farmer's, Guild hunter): 3% per piece (12% full set) chance of
 *       a double resource; the extra is credited to the Resource Buyer's earned allowance when that plugin is on.
 *     Production (Smith's, Pyromancer, Raiments of the Eye, Zealot's, Carpenter's, Rogue's): 2.5% per piece (10% full
 *       set) chance to save a material / get extra output where the skill exposes a hook (see handlers below).
 */

const SWITCH = "Val:skillingRewardShop";

const TOKEN_ID = 50010;
const TOKEN_NAME = "Skilling token";
const POINTS_ATTRIBUTE = "val:skillingPoints";
const PROGRESS_ATTRIBUTE = "val:skillingTokenProgress"; // base XP banked toward the next token
const LAST_TOKEN_ATTRIBUTE = "val:skillingTokenLastAt"; // ms of the last token awarded
const XP_PER_TOKEN = 600;
const TOKEN_COOLDOWN_MS = 30_000;
const MAX_BANKED_TOKENS = 3;

const NPC_ID = 50011;
const NPC_NAME = "Skilling Reward Shop";
const NPC_POS_NORTH_ROW = { x: 3102, y: 3506, z: 0 };
const NPC_POS_SKILL_ROW = { x: 3096, y: 3487, z: 0 }; // MAR-166: south of Edgeville Bank, facing South (while Val:edgevilleLayout is on)
function edgevilleLayoutOn() {
  let pm = null;
  try { pm = require("../../dist/plugins/PluginManager").PluginManager; } catch {
    try { pm = require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager; } catch { pm = null; }
  }
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig("Val:edgevilleLayout", undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}
const NPC_POS = new Proxy(NPC_POS_NORTH_ROW, { get: (target, key) => (edgevilleLayoutOn() ? NPC_POS_SKILL_ROW : target)[key] });
const SHOP_ID = 49;
const SHOP_NAME = "Skilling Reward Shop";
const CURRENCY = "SKILLING POINTS";
const UNLIMITED = 2_000_000_000;

const SKILLING_SKILLS = [
  "COOKING", "WOODCUTTING", "FLETCHING", "FISHING", "FIREMAKING", "CRAFTING", "SMITHING", "MINING",
  "HERBLORE", "AGILITY", "THIEVING", "FARMING", "RUNECRAFTING", "PRAYER", "CONSTRUCTION", "HUNTER",
];

/**
 * Shop stock, grouped outfit by outfit (head, top, legs, boots/gloves), skilling bags last.
 * Every id was checked against the loaded cache.
 */
const OUTFITS = [
  { key: "spiritAngler", name: "Spirit angler outfit", skill: "FISHING", kind: "gather", price: 40,
    pieces: [[25592, "Spirit angler headband"], [25594, "Spirit angler top"], [25596, "Spirit angler waders"], [25598, "Spirit angler boots"]] },
  { key: "prospector", name: "Prospector outfit", skill: "MINING", kind: "gather", price: 40,
    pieces: [[12013, "Prospector helmet"], [12014, "Prospector jacket"], [12015, "Prospector legs"], [12016, "Prospector boots"]],
    alternates: { 12013: [25549, 29472], 12014: [25551, 29474], 12015: [25553, 29476], 12016: [25555, 29478] } },
  { key: "lumberjack", name: "Lumberjack outfit", skill: "WOODCUTTING", kind: "gather", price: 40,
    pieces: [[10941, "Lumberjack hat"], [10939, "Lumberjack top"], [10940, "Lumberjack legs"], [10933, "Lumberjack boots"]],
    alternates: { 10941: [28169, 28173], 10939: [28170, 28174], 10940: [28171, 28175], 10933: [28172, 28176] } },
  { key: "farmer", name: "Farmer's outfit", skill: "FARMING", kind: "gather", price: 40,
    pieces: [[13646, "Farmer's strawhat"], [13642, "Farmer's jacket"], [13640, "Farmer's boro trousers"], [13644, "Farmer's boots"]],
    alternates: { 13642: [13643] } },
  { key: "pyromancer", name: "Pyromancer outfit", skill: "FIREMAKING", kind: "produce", price: 40,
    pieces: [[20708, "Pyromancer hood"], [20704, "Pyromancer garb"], [20706, "Pyromancer robe"], [20710, "Pyromancer boots"]] },
  { key: "rogue", name: "Rogue's outfit", skill: "THIEVING", kind: "produce", price: 35,
    pieces: [[5554, "Rogue mask"], [5553, "Rogue top"], [5555, "Rogue trousers"], [5556, "Rogue gloves"], [5557, "Rogue boots"]] },
  { key: "carpenter", name: "Carpenter's outfit", skill: "CONSTRUCTION", kind: "produce", price: 40,
    pieces: [[24872, "Carpenter's helmet"], [24874, "Carpenter's shirt"], [24876, "Carpenter's trousers"], [24878, "Carpenter's boots"]] },
  { key: "eye", name: "Raiments of the Eye", skill: "RUNECRAFTING", kind: "produce", price: 45,
    pieces: [[26850, "Hat of the Eye"], [26852, "Robe top of the Eye"], [26854, "Robe bottoms of the Eye"], [26856, "Boots of the Eye"]],
    alternates: { 26850: [26858, 26864, 26870], 26852: [26860, 26866, 26872], 26854: [26862, 26868, 26874] } },
  { key: "zealot", name: "Zealot's outfit", skill: "PRAYER", kind: "produce", price: 40,
    pieces: [[25438, "Zealot's helm"], [25434, "Zealot's robe top"], [25436, "Zealot's robe bottom"], [25440, "Zealot's boots"]] },
  { key: "smith", name: "Smiths' outfit", skill: "SMITHING", kind: "produce", price: 40,
    pieces: [[27023, "Smiths tunic"], [27025, "Smiths trousers"], [27029, "Smiths gloves"], [27027, "Smiths boots"]] },
  { key: "hunter", name: "Guild hunter outfit", skill: "HUNTER", kind: "gather", price: 40,
    pieces: [[29263, "Guild hunter headwear"], [29265, "Guild hunter top"], [29267, "Guild hunter legs"], [29269, "Guild hunter boots"]] },
];

const BAGS = [
  [25582, "Fish barrel", 70],
  [28140, "Log basket", 65],
  [12019, "Coal bag", 60],
  [12020, "Gem bag", 55],
  [13226, "Herb sack", 65],
  [24882, "Plank sack", 70],
  [22994, "Bottomless compost bucket", 75],
];

const STOCK = [
  ...OUTFITS.flatMap((o) => o.pieces.map(([id, name]) => ({ id, name, price: o.price, group: o.name }))),
  ...BAGS.map(([id, name, price]) => ({ id, name, price, group: "Skilling bags" })),
  // Auto-note gathering scroll (custom item 50012, ValAutoNoteGathering plugin), last.
  { id: 50012, name: "Auto-note gathering scroll", price: 150, group: "Scrolls" },
  { id: 25090, name: "Trailblazer tool ornament kit", price: 250, group: "Cosmetics" },
  { id: 50050, name: "Skilling pet mystery box", price: 1000, group: "Pets" },
];

const XP_PER_PIECE = 0.02;
const XP_FULL_SET = 0.02;
const GATHER_DOUBLE_PER_PIECE = 0.03;
const PRODUCE_PER_PIECE = 0.025;

let api = null;
let core = null;
let random = Math.random;
let now = () => Date.now();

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

function fmt(n) {
  return Number(n).toLocaleString("en-US");
}

// ---------------------------------------------------------------- points

function points(player) {
  const n = Number(player?.getAttribute?.(POINTS_ATTRIBUTE));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function setPoints(player, value) {
  player.setAttribute(POINTS_ATTRIBUTE, Math.max(0, Math.floor(Number(value) || 0)));
}

function tokenCount(player) {
  return Number(player?.getInventory?.()?.getAmount?.(TOKEN_ID) ?? 0);
}

function turnInTokens(player) {
  if (!isEnabled() || !player) return 0;
  const count = tokenCount(player);
  if (count <= 0) {
    player.sendMessage("<col=006600>[Skilling Reward Shop]</col> You have no Skilling tokens to turn in. Train any skilling skill to earn them.");
    return 0;
  }
  player.getInventory().deleteNumber?.(TOKEN_ID, count) ?? player.getInventory().delete(TOKEN_ID, count);
  setPoints(player, points(player) + count);
  player.sendMessage("<col=006600>[Skilling Reward Shop]</col> You turn in <col=ff981f>" + fmt(count) + "</col> Skilling token"
    + (count === 1 ? "" : "s") + " for <col=ff981f>" + fmt(count) + "</col> Skilling point" + (count === 1 ? "" : "s")
    + ". You now have <col=ff981f>" + fmt(points(player)) + "</col>.");
  return count;
}

// ---------------------------------------------------------------- token drops

let skillingIndexes = null;
function isSkillingSkill(skill) {
  if (!core?.Skill || skill == null) return false;
  if (!skillingIndexes) {
    skillingIndexes = new Set(SKILLING_SKILLS.map((name) => core.Skill[name]?.index).filter((i) => Number.isInteger(i)));
  }
  const index = typeof skill === "number" ? skill : skill.index;
  return skillingIndexes.has(index);
}

function giveTokens(player, amount) {
  if (amount <= 0) return 0;
  const inventory = player.getInventory();
  const item = new core.Item(TOKEN_ID, amount);
  if ((inventory.getAddableAmount?.(item) ?? amount) >= amount) {
    inventory.addItem(item);
    return amount;
  }
  const bank = player.getBank?.();
  if (bank && (bank.getAddableAmount?.(item) ?? 0) >= amount) {
    bank.addItem ? bank.addItem(item) : bank.add(item);
    player.sendMessage("<col=006600>[Skilling token]</col> Your inventory is full, so your Skilling token" + (amount === 1 ? " was" : "s were") + " sent to your bank.");
    return amount;
  }
  return 0;
}

/** "skills:experience-gained" { player, skill, experience, multiplied, rate }: experience is the base gain. */
function onExperienceGained(event) {
  if (!event?.player || !isEnabled() || !core?.Skill) return 0;
  if (!isSkillingSkill(event.skill)) return 0;
  // `experience` is the gain as added, after the world's rate and any skilling outfit bonus.
  // Divide only by the base world rate (excluding the outfit bonus) so wearing a skilling outfit never slows tokens down.
  const outfit = outfitForSkill(event.skill);
  const outfitFactor = outfit ? 1 + xpBonus(event.player, outfit) : 1;
  const rate = Number(event.rate);
  const worldRate = event.multiplied !== false && Number.isFinite(rate) && rate > 0 ? rate / outfitFactor : 1;
  const xp = Number(event.experience) / (worldRate > 0 ? worldRate : 1);
  if (!Number.isFinite(xp) || xp <= 0) return 0;
  const player = event.player;
  let progress = Number(player.getAttribute?.(PROGRESS_ATTRIBUTE)) || 0;
  progress = Math.min(MAX_BANKED_TOKENS * XP_PER_TOKEN, progress + xp);
  let awarded = 0;
  if (progress >= XP_PER_TOKEN) {
    const last = Number(player.getAttribute?.(LAST_TOKEN_ATTRIBUTE)) || 0;
    if (now() - last >= TOKEN_COOLDOWN_MS) {
      if (giveTokens(player, 1) > 0) {
        awarded = 1;
        progress -= XP_PER_TOKEN;
        player.setAttribute(LAST_TOKEN_ATTRIBUTE, now());
        player.sendMessage("<col=006600>You find a Skilling token!</col> Turn it in at the Skilling Reward Shop in Edgeville.");
      }
    }
  }
  player.setAttribute(PROGRESS_ATTRIBUTE, progress);
  return awarded;
}

// ---------------------------------------------------------------- outfits

function wornIds(player) {
  const items = player?.getEquipment?.()?.getItems?.() ?? [];
  const ids = new Set();
  for (const item of items) {
    const id = item?.getId?.();
    if (Number.isInteger(id) && id > 0) ids.add(id);
  }
  return ids;
}

function wornPieces(player, outfit) {
  const worn = wornIds(player);
  let count = 0;
  for (const [id] of outfit.pieces) {
    if (worn.has(id) || (outfit.alternates?.[id] ?? []).some((alt) => worn.has(alt))) count++;
  }
  return count;
}

function outfitForSkill(skill) {
  const index = typeof skill === "number" ? skill : skill?.index;
  return OUTFITS.find((o) => core?.Skill?.[o.skill]?.index === index) ?? null;
}

function xpBonus(player, outfit) {
  const worn = wornPieces(player, outfit);
  if (worn <= 0) return 0;
  return XP_PER_PIECE * worn + (worn === outfit.pieces.length ? XP_FULL_SET : 0);
}

/** onCanGainExperience: outfit XP bonus in the outfit's own skill. */
function onCanGainExperience(event) {
  if (!event?.player || event.preview === true || !isEnabled() || !core?.Skill) return;
  const outfit = outfitForSkill(event.skill);
  if (!outfit) return;
  const bonus = xpBonus(event.player, outfit);
  if (bonus > 0) event.multiplier = (Number(event.multiplier) || 1) * (1 + bonus);
}

function outfitByKey(key) {
  return OUTFITS.find((o) => o.key === key);
}

function procChance(player, key) {
  const outfit = outfitByKey(key);
  const worn = wornPieces(player, outfit);
  return worn * (outfit.kind === "gather" ? GATHER_DOUBLE_PER_PIECE : PRODUCE_PER_PIECE);
}

function roll(player, key) {
  if (!isEnabled() || !player) return false;
  const chance = procChance(player, key);
  return chance > 0 && random() < chance;
}

function creditBuyer(player, itemId, amount) {
  try {
    const buyer = require("./ValUnlimitedGatheringAndBuyer.plugin.js");
    if (buyer?._test?.credit) return buyer._test.credit(player, itemId, amount);
  } catch {
    // Resource Buyer not present.
  }
  return 0;
}

function giveExtra(player, itemId, amount = 1) {
  const inventory = player.getInventory();
  const item = new core.Item(itemId, amount);
  if ((inventory.getAddableAmount?.(item) ?? 0) < amount) return false;
  inventory.addItem(item);
  return true;
}

/**
 * "storage:gather" { player, itemId, amount, stored, skill }: Mining, Woodcutting and Fishing hand every gathered
 * ore, log and raw fish through it before the rest goes to the inventory. The gathering outfits roll their double
 * chance here; the extra goes to the inventory (or stays on the ground rules of a full inventory: skipped) and is
 * credited to the Resource Buyer's earned allowance when that plugin is loaded.
 */
const GATHER_SKILL_OUTFIT = () => new Map([
  [core.Skill.MINING, "prospector"], [core.Skill.WOODCUTTING, "lumberjack"], [core.Skill.FISHING, "spiritAngler"],
]);
const doubling = new WeakSet();
function onStorageGather(request) {
  if (!request?.player || !request.skill || !core?.Skill || !isEnabled()) return;
  const key = GATHER_SKILL_OUTFIT().get(request.skill);
  if (!key || !(Number(request.itemId) > 0)) return;
  const player = request.player;
  if (doubling.has(player)) return;
  if (!roll(player, key)) return;
  const itemId = Number(request.itemId);
  doubling.add(player);
  try {
    const item = new core.Item(itemId, 1);
    const inventory = player.getInventory();
    if ((inventory.getAddableAmount?.(item) ?? 0) < 1) return;
    inventory.addItem(item);
    creditBuyer(player, itemId, 1);
    player.sendMessage("<col=006600>Your " + outfitByKey(key).name + " gathers an extra "
      + (core.ItemDefinition.forId(itemId)?.getName?.() ?? "resource").toLowerCase() + ".</col>");
  } finally {
    doubling.delete(player);
  }
}

/** Farming: "farming:pick" { player, itemId, amount } - a double pick. */
function onFarmingPick(request) {
  if (!request?.player || !roll(request.player, "farmer")) return;
  const amount = Number(request.amount) || 0;
  if (amount <= 0) return;
  request.amount = amount * 2;
  request.player.sendMessage("<col=006600>Your Farmer's outfit yields an extra harvest.</col>");
}

/** Hunter: "hunter:rewards" { player, rewards: [[id, count], ...] } - doubled catch. */
function onHunterRewards(request) {
  if (!request?.player || !Array.isArray(request.rewards) || !roll(request.player, "hunter")) return;
  request.rewards = request.rewards.map(([id, count]) => [id, count * 2]);
  request.player.sendMessage("<col=006600>Your Guild hunter outfit yields an extra catch.</col>");
}

/** Smith's: extra bar from smelting ("smithing:smelt-outcome" { player, recipe, success, bars }). */
function onSmeltOutcome(outcome) {
  if (!outcome?.player || outcome.success === false || !roll(outcome.player, "smith")) return;
  outcome.bars = (Number(outcome.bars) || 1) + 1;
  outcome.player.sendMessage("<col=006600>Your Smiths' outfit smelts an extra bar.</col>");
}

/** Carpenter's: "construction:materials" { player, materials: [[id, amount]] } - saves one material. */
function onConstructionMaterials(request) {
  if (!request?.player || !Array.isArray(request.materials) || !roll(request.player, "carpenter")) return;
  const row = request.materials.find(([, amount]) => Number(amount) > 0);
  if (!row) return;
  row[1] = Number(row[1]) - 1;
  request.player.sendMessage("<col=006600>Your Carpenter's outfit saves you a " + (core.ItemDefinition.forId(row[0])?.getName?.() ?? "material") + ".</col>");
}

/** Zealot's: "prayer:scatter-consumption" { player, itemId, keep } - the ashes are not consumed. */
function onScatterConsumption(request) {
  if (!request?.player || request.keep === true || !roll(request.player, "zealot")) return;
  request.keep = true;
}

/** Rogue's: "thieving:loot" { player, multiplier } - doubled pickpocket loot. */
function onThievingLoot(loot) {
  if (!loot?.player || !roll(loot.player, "rogue")) return;
  loot.multiplier = Math.max(1, Number(loot.multiplier) || 1) * 2;
  loot.player.sendMessage("<col=006600>Your Rogue's outfit doubles your loot.</col>");
}

/** Raiments of the Eye: "runecrafting:success" { player, runeId, runeAmount } - extra runes. */
function onRunecraftSuccess(event) {
  if (!event?.player || !Number.isInteger(event.runeId) || !roll(event.player, "eye")) return;
  const extra = Math.max(1, Math.floor((Number(event.runeAmount) || 1) / 2));
  if (giveExtra(event.player, event.runeId, extra)) {
    event.player.sendMessage("<col=006600>Your Raiments of the Eye craft " + extra + " extra rune" + (extra === 1 ? "" : "s") + ".</col>");
  }
}

/** Pyromancer: "firemaking:logs-per-action" - no material saving hook; the outfit still gives its XP bonus. */

// ---------------------------------------------------------------- MAR-125: full-outfit skilling pet boost
/**
 * Wearing the FULL skilling outfit of a skill (every piece: 4/4, or 5/5 for Rogue's; partial outfits get nothing)
 * doubles that skill's skilling pet chance while Val:skillingRewardShop is on.
 * Pets.plugin.js rolls every skilling pet from "<skill>:success" / "pets:skilling-roll" in registration order, so this
 * plugin moves its own listener to the front of those hook lists (PluginManager.customEventHooks) and, before the roll,
 * halves the roll's 1-in denominator: a petChance is halved, a petBase becomes the exact halved denominator as petChance.
 *   Spirit angler -> Heron, Prospector -> Rock golem, Lumberjack -> Beaver, Farmer's -> Tangleroot, Rogue's -> Rocky,
 *   Raiments of the Eye -> Rift guardian, Guild hunter -> Baby chinchompa / Herbi / Quetzin.
 * Pyromancer -> Phoenix: the Wintertodt reward cart rolls the phoenix first (1/2500); Rewards.roll is wrapped so the
 * first random draw (the phoenix check) hits on twice the range when the full Pyromancer outfit is worn.
 */
const PET_BOOST = 2;
const MAX_XP = 200_000_000;
const PET_ROLL_EVENTS = [
  "fishing:success", "woodcutting:success", "mining:success", "hunter:success", "farming:success", "thieving:success",
  "runecrafting:success", "agility:success", "sailing:success", "firemaking:success", "pets:skilling-roll",
];

function fullOutfitWorn(player, skill) {
  const outfit = outfitForSkill(skill);
  return outfit && wornPieces(player, outfit) === outfit.pieces.length ? outfit : null;
}

/** Runs before Pets.plugin.js on the same event: 2x pet chance for a full outfit of that skill. */
function boostPetRoll(event) {
  if (!event?.player || event.petRolled === true || !isEnabled() || !core?.Skill) return;
  try {
    if (!fullOutfitWorn(event.player, event.skill)) return;
    if (Number.isFinite(event.petChance) && event.petChance > 0) {
      event.petChance = event.petChance / PET_BOOST;
      return;
    }
    if (Number.isFinite(event.petBase) && event.petBase > 0) {
      const skills = event.player.getSkillManager();
      const denom = (event.petBase - skills.getMaxLevel(event.skill) * 25) / (skills.getExperience(event.skill) >= MAX_XP ? 15 : 1);
      if (denom > 0) event.petChance = denom / PET_BOOST;
    }
  } catch {
    // Never break a pet roll.
  }
}

function prioritizePetHooks() {
  const pm = pluginManager();
  const map = pm?.customEventHooks;
  if (!map || typeof map.get !== "function") return false;
  let moved = 0;
  for (const name of PET_ROLL_EVENTS) {
    const hooks = map.get(name);
    if (!Array.isArray(hooks)) continue;
    const idx = hooks.findIndex((h) => h?.handler === boostPetRoll);
    if (idx > 0) hooks.unshift(hooks.splice(idx, 1)[0]);
    if (idx >= 0) moved++;
  }
  return moved > 0;
}

function phoenixBoosted(player) {
  if (!player || !isEnabled()) return false;
  const outfit = outfitByKey("pyromancer");
  return wornPieces(player, outfit) === outfit.pieces.length;
}

function installPhoenixBoost() {
  try {
    const Rewards = require("../minigames/wintertodt/Rewards.Wintertodt");
    if (Rewards.__valPhoenixBoost) return true;
    const original = Rewards.roll;
    Rewards.roll = function (player, random = Math.random, boost) {
      if (!phoenixBoosted(player)) return original.call(this, player, random, boost);
      let first = true;
      const adjusted = () => {
        const v = random();
        if (!first) return v;
        first = false;
        // Phoenix check: hit when floor(v * 2500) === 0. Returning 0 makes it hit; later draws are untouched.
        return v * 2500 < PET_BOOST ? 0 : v;
      };
      return original.call(this, player, adjusted, boost);
    };
    Rewards.__valPhoenixBoost = { original };
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- NPC, shop, dialogues

function isOurNpc(npc) {
  if (!npc || npc.getId?.() !== NPC_ID) return false;
  const pos = npc.getSpawnPosition?.() ?? npc.getLocation?.();
  return !!pos && pos.getX() === NPC_POS.x && pos.getY() === NPC_POS.y && pos.getZ() === NPC_POS.z;
}

function spawnNpc() {
  if (!isEnabled() || !core?.NPC || !core?.World) return false;
  const npcs = core.World.getNpcs?.();
  if (!npcs) return false;
  for (const npc of npcs) if (isOurNpc(npc)) return true;
  const npc = core.NPC.create(NPC_ID, new core.Location(NPC_POS.x, NPC_POS.y, NPC_POS.z));
  npc.getMovementCoordinator?.()?.setRadius?.(0);
  if (core.Direction?.SOUTH) npc.setFace?.(core.Direction.SOUTH);
  npcs.add(npc);
  return true;
}

const pointsCurrency = {
  name: "Skilling points",
  unit: "Skilling points",
  amount: (player) => points(player),
  add: (player, value) => setPoints(player, points(player) + Math.max(0, Math.floor(value))),
  remove: (player, value) => setPoints(player, points(player) - Math.max(0, Math.floor(value))),
};

function registerShop() {
  if (!isEnabled() || !core?.ShopManager || !core?.ShopDefinition) return false;
  api?.registerShopCurrency?.(CURRENCY, pointsCurrency);
  if (core.ShopManager.hasShop?.(SHOP_ID)) return true;
  const stock = STOCK.map((row) => ({ id: row.id, amount: UNLIMITED, restockTicks: 100, price: row.price }));
  core.ShopManager.registerShop(new core.ShopDefinition(SHOP_ID, SHOP_NAME, CURRENCY, stock, 100, 100, 100,
    "val-skilling-reward-shop", { buysNothing: true }));
  return true;
}

function openShop(event) {
  if (!isEnabled()) return false;
  registerShop();
  core.ShopManager.open(event.player, SHOP_ID, true);
  return true;
}

function bonusLines(player) {
  const lines = [];
  for (const outfit of OUTFITS) {
    const worn = wornPieces(player, outfit);
    if (worn <= 0) continue;
    const xp = Math.round(xpBonus(player, outfit) * 1000) / 10;
    const perk = Math.round(procChance(player, outfit.key) * 1000) / 10;
    lines.push(outfit.name + ": " + worn + "/" + outfit.pieces.length + " worn, +" + xp + "% XP, " + perk + "% "
      + (outfit.kind === "gather" ? "double resource" : "save/extra")
      + (worn === outfit.pieces.length ? ", 2x skilling pet chance" : ""));
  }
  return lines;
}

function showStatus(player) {
  player.sendMessage("<col=006600>[Skilling Reward Shop]</col> Skilling points: <col=ff981f>" + fmt(points(player))
    + "</col>. Skilling tokens in your inventory: <col=ff981f>" + fmt(tokenCount(player)) + "</col>.");
  const lines = bonusLines(player);
  if (!lines.length) player.sendMessage("<col=006600>[Skilling Reward Shop]</col> You aren't wearing any skilling outfit pieces.");
  for (const line of lines) player.sendMessage("<col=006600>[Skilling Reward Shop]</col> " + line);
  player.sendMessage("<col=006600>[Skilling Reward Shop]</col> Full 4-piece set: +10% XP, 12% double resource (gathering) or 10% save/extra (production).");
  player.sendMessage("<col=006600>[Skilling Reward Shop]</col> Full outfit (every piece, 5/5 for Rogue's): 2x chance at that skill's skilling pet. Partial outfits get no pet boost.");
}

function talkToWithShop(event) {
  if (!isEnabled() || !isOurNpc(event?.npc)) return false;
  const player = event.player;
  const { DialogueChainBuilder, OptionDialogue } = core;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      executeOption(option) {
        if (Number(option) === 1) turnInTokens(player);
        else if (Number(option) === 2) showStatus(player);
        else if (Number(option) === 3) {
          registerShop();
          core.ShopManager.open(player, SHOP_ID, true);
          return;
        }
        player.getPacketSender().sendInterfaceRemoval();
      },
    }, "Turn in all Skilling tokens (" + fmt(tokenCount(player)) + ")", "My points & outfit bonuses",
      "Open the shop", "Never mind.").setTitle("Skilling Reward Shop (" + fmt(points(player)) + " points)"),
  ));
  return true;
}

function skillpointsCommand({ player }) {
  if (!isEnabled() || !player) return false;
  showStatus(player);
  return true;
}


const SKILLING_PET_BOX_ID = 50050;
const SKILLING_PET_BOX_NAME = "Skilling pet mystery box";
const SKILLING_PET_BOX_PRICE = 1_000;
const TRAILBLAZER_TOOL_KIT_ID = 25090;
const TRAILBLAZER_TOOL_KIT_PRICE = 250;
const DUPE_REFUND_MIN = 200;
const DUPE_REFUND_MAX = 300;

/** Exact 8-pet pool for Skilling pet mystery box (MAR-220). */
const SKILLING_PET_POOL = Object.freeze([
  Object.freeze({ id: 13322, name: "Beaver" }),
  Object.freeze({ id: 13320, name: "Heron" }),
  Object.freeze({ id: 13321, name: "Rock golem" }),
  Object.freeze({ id: 20659, name: "Giant squirrel" }),
  Object.freeze({ id: 20663, name: "Rocky" }),
  Object.freeze({ id: 20661, name: "Tangleroot" }),
  Object.freeze({ id: 20665, name: "Rift guardian" }),
  Object.freeze({ id: 13323, name: "Baby chinchompa" }),
]);

function playerOwnsSkillingPet(player, petId) {
  if (!player) return false;
  // 1. Standard Pets plugin check: follower, inventory, bank, POH menagerie, insured
  const req = { player, itemId: petId, owns: false };
  api?.emitCustomEvent?.("pets:owns", req);
  if (req.owns === true) return true;
  // 2. Direct inventory/bank fallback (in case Pets plugin wasn't loaded in an isolated test)
  if (player.getInventory?.()?.contains?.(petId)) return true;
  const banks = player.getBanks?.() ?? (player.getBank?.() ? [player.getBank()] : []);
  for (const b of banks) {
    if (b?.contains?.(petId)) return true;
  }
  // 3. Collection log check
  const clog = player.getAttribute?.("collection-log:obtained") ?? player.getAttribute?.("collection-log");
  if (clog && typeof clog === "object") {
    if (Array.isArray(clog) && clog.includes(petId)) return true;
    if (clog instanceof Set && clog.has(petId)) return true;
    if (Number(clog[petId] ?? clog[String(petId)] ?? 0) > 0) return true;
    if (clog.items && Number(clog.items[petId] ?? clog.items[String(petId)] ?? 0) > 0) return true;
  }
  return false;
}

function openSkillingPetBox(player, rng = random) {
  if (!isEnabled() || !player) return null;
  const inv = player.getInventory?.();
  if (!inv?.contains?.(SKILLING_PET_BOX_ID)) return null;
  inv.deleteNumber?.(SKILLING_PET_BOX_ID, 1) ?? inv.delete?.(SKILLING_PET_BOX_ID, 1);

  const idx = Math.min(SKILLING_PET_POOL.length - 1, Math.floor(rng() * SKILLING_PET_POOL.length));
  const pet = SKILLING_PET_POOL[idx];

  if (playerOwnsSkillingPet(player, pet.id)) {
    const refund = DUPE_REFUND_MIN + Math.floor(rng() * (DUPE_REFUND_MAX - DUPE_REFUND_MIN + 1));
    giveTokens(player, refund);
    player.sendMessage(
      `<col=006600>[Skilling Pet Box]</col> You rolled a duplicate <col=ff981f>${pet.name}</col>, so you receive <col=ff981f>${refund}</col> Skilling tokens instead!`
    );
    return { duplicate: true, pet, refund };
  }

  const awardReq = { player, itemId: pet.id, source: SKILLING_PET_BOX_NAME, awarded: false };
  api?.emitCustomEvent?.("pets:award", awardReq);
  if (awardReq.awarded !== true) {
    // Fallback if Pets plugin did not handle it: inventory else bank
    const item = new core.Item(pet.id, 1);
    if ((inv.getFreeSlots?.() ?? 0) > 0) {
      inv.addItem ? inv.addItem(item) : inv.adds(pet.id, 1);
    } else {
      const bank = player.getBank?.(0) ?? player.getBank?.();
      bank?.addItem ? bank.addItem(item) : bank?.adds?.(pet.id, 1);
    }
  }
  player.sendMessage(
    `<col=006600>[Skilling Pet Box]</col> Congratulations! You unlocked the <col=ff981f>${pet.name}</col> skilling pet!`
  );
  return { duplicate: false, pet, refund: 0 };
}

function registerPetBoxItem() {
  if (!api?.registerCustomItem) return;
  api.registerCustomItem(SKILLING_PET_BOX_ID, {
    baseId: 6199,
    name: SKILLING_PET_BOX_NAME,
    examine: "A mystery box containing one of the eight classic skilling pets.",
    stackable: false,
    tradeable: false,
    actions: ["Open", null, null, null, "Drop"],
  });
}

function onStartup() {
  core = api.core ?? core;
  registerShop();
  spawnNpc();
}

module.exports = {
  name: "ValSkillingRewardShop",
  description: "Skilling tokens from training skilling skills, turned in for Skilling points at the Skilling Reward Shop (NPC 50011, shop 49) at (3102, 3506) in Edgeville; skilling outfits give +10% XP per full set plus double-resource or save perks (Val).",
  members: true,
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Val's Skilling Reward Shop",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Skilling tokens drop while training skilling skills; the Skilling Reward Shop NPC at (3102, 3506) in Edgeville turns them into Skilling points and sells skilling outfits and bags for points.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    registerPetBoxItem();
    api.onItemAction?.(SKILLING_PET_BOX_NAME, { Open: ({ player }) => { openSkillingPetBox(player); } });
    api.onServerStartup(onStartup);
    api.onCustomEvent("skills:experience-gained", onExperienceGained);
    api.onCanGainExperience(onCanGainExperience);
    api.onCustomEvent("storage:gather", onStorageGather);
    api.onCustomEvent("farming:pick", onFarmingPick);
    api.onCustomEvent("hunter:rewards", onHunterRewards);
    api.onCustomEvent("smithing:smelt-outcome", onSmeltOutcome);
    api.onCustomEvent("construction:materials", onConstructionMaterials);
    api.onCustomEvent("prayer:scatter-consumption", onScatterConsumption);
    api.onCustomEvent("thieving:loot", onThievingLoot);
    api.onCustomEvent("runecrafting:success", onRunecraftSuccess);
    for (const name of PET_ROLL_EVENTS) api.onCustomEvent(name, boostPetRoll);
    api.onServerStartup(() => { prioritizePetHooks(); installPhoenixBoost(); });
    api.onNpcInteraction(NPC_NAME, { "Talk-to": talkToWithShop, Trade: openShop });
    api.registerCommand("skillpoints", skillpointsCommand, undefined, "Show your Skilling points and outfit bonuses");
    api.persistAttribute?.(POINTS_ATTRIBUTE, 0);
    api.persistAttribute?.(PROGRESS_ATTRIBUTE, 0);
    api.persistAttribute?.(LAST_TOKEN_ATTRIBUTE, 0);
  },
  _test: {
    SWITCH, TOKEN_ID, TOKEN_NAME, POINTS_ATTRIBUTE, PROGRESS_ATTRIBUTE, LAST_TOKEN_ATTRIBUTE, XP_PER_TOKEN, TOKEN_COOLDOWN_MS,
    NPC_ID, NPC_NAME, NPC_POS, SHOP_ID, CURRENCY, OUTFITS, BAGS, STOCK, SKILLING_SKILLS,
    isEnabled, points, setPoints, turnInTokens, onExperienceGained, wornPieces, xpBonus, procChance, onCanGainExperience,
    onStorageGather, onFarmingPick, onHunterRewards, onSmeltOutcome, onConstructionMaterials, onScatterConsumption,
    onThievingLoot, onRunecraftSuccess, spawnNpc, isOurNpc, registerShop, openShop, talkToWithShop, showStatus,
    skillpointsCommand, onStartup, creditBuyer,
    SKILLING_PET_BOX_ID, SKILLING_PET_BOX_NAME, SKILLING_PET_BOX_PRICE, TRAILBLAZER_TOOL_KIT_ID, TRAILBLAZER_TOOL_KIT_PRICE,
    SKILLING_PET_POOL, DUPE_REFUND_MIN, DUPE_REFUND_MAX, playerOwnsSkillingPet, openSkillingPetBox,
    PET_BOOST, PET_ROLL_EVENTS, boostPetRoll, prioritizePetHooks, installPhoenixBoost, phoenixBoosted, fullOutfitWorn,
    setRandom: (fn) => { random = fn ?? Math.random; },
    setNow: (fn) => { now = fn ?? (() => Date.now()); },
  },
};
