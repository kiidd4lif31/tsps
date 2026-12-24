/**
 * Val: standalone Edgeville Herblore Shop, and a minimum Herblore level of 3.
 *
 * Switch "Val:herbloreShop": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit world.json / world.local.json value wins.
 *
 * - "Herblore Shop" (custom NPC 50012, shop keeper look) stands at (3103, 3506, 0), the east end of the Edgeville
 *   north shop row beside the Skilling Reward Shop (3102), facing South. Talk-to / Trade open shop 50
 *   "Herblore Shop" (coins).
 * - Shop 50 sells only every unfinished potion the Herblore recipes make (ordered by Herblore level, the Guthix
 *   balance (unf) dose variants together) and then every second / third / upgrade ingredient those recipes use
 *   (ordered by the level of the first recipe that uses it), unlimited stock, priced at the GE guide price
 *   (or a sensible fixed price where the item has none). It buys nothing back, so there is no sell-back flip.
 * - Purchases from shop 50 come noted ("shop:delivery", same rule as the Edgeville skilling supply shops): every
 *   unstackable item with a valid noted form is handed over as its note, even on Buy 1, so bulk buys (Buy 5 / 10 / 50 / X,
 *   including 1,000+) need one free slot, or none when that note is already held. Stackable ingredients (Volcanic ash,
 *   Yellow fin, Crab paste, Crystal dust, Amylase crystal, Lava scale shard, Marlin scales, Nihil dust, Zulrah's scales,
 *   Rainbow crab paste, Ancient essence, Araxyte venom sac) and items with no noted form (Antidote+ / Antidote++ (unf),
 *   Weapon poison+ / Weapon poison++ (unf), Snake weed) come as they are. Prices and stock use the shop's own item id.
 * - The grimy and clean herbs that shop 44 (Edgeville Skilling Supplies) sold are removed from custom-shops.json.
 * - On login (and for everyone online at startup), a player whose Herblore level is below 3 is raised to level 3
 *   (174 XP). Anyone at 3 or higher is never touched.
 * - Herblore needs Druidic Ritual; while the switch is on, Druidic Ritual counts as complete for the Herblore
 *   checks only (cleaning, mixing, tars), so level-3 players can mix potions. The quest itself is unchanged.
 */

const SWITCH = "Val:herbloreShop";

const NPC_ID = 50012;
const NPC_NAME = "Herblore Shop";
const NPC_POS_NORTH_ROW = { x: 3103, y: 3506, z: 0 };
const NPC_POS_SKILL_ROW = { x: 3097, y: 3487, z: 0 }; // MAR-166: south of Edgeville Bank, facing South (while Val:edgevilleLayout is on)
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
const SHOP_ID = 50;
const SHOP_NAME = "Herblore Shop";
const UNLIMITED = 2_000_000_000;

const MIN_HERBLORE_LEVEL = 3;
const MIN_HERBLORE_XP = 174; // SkillManager.getExperienceForLevel(3)

/** Unfinished potions, by Herblore level. */
const UNFINISHED = [
  [91, "Guam potion (unf)", 3, 513],
  [93, "Marrentill potion (unf)", 5, 192],
  [4840, "Unfinished potion", 8, 50],
  [95, "Tarromin potion (unf)", 12, 357],
  [97, "Harralander potion (unf)", 22, 460],
  [7652, "Guthix balance (unf)", 22, 250],
  [7654, "Guthix balance (unf)", 22, 200],
  [7656, "Guthix balance (unf)", 22, 150],
  [7658, "Guthix balance (unf)", 22, 100],
  [99, "Ranarr potion (unf)", 30, 5222],
  [3002, "Toadflax potion (unf)", 34, 2037],
  [101, "Irit potion (unf)", 45, 1479],
  [103, "Avantoe potion (unf)", 50, 1705],
  [105, "Kwuarm potion (unf)", 55, 2373],
  [31662, "Elkhorn potion (unf)", 56, 1178],
  [30100, "Huasca potion (unf)", 58, 7689],
  [31665, "Pillar potion (unf)", 62, 2138],
  [3004, "Snapdragon potion (unf)", 63, 6837],
  [107, "Cadantine potion (unf)", 66, 2188],
  [5942, "Antidote+ (unf)", 68, 500],
  [2483, "Lantadyme potion (unf)", 69, 1341],
  [109, "Dwarf weed potion (unf)", 72, 1527],
  [5936, "Weapon poison+ (unf)", 73, 200],
  [111, "Torstol potion (unf)", 78, 3805],
  [5951, "Antidote++ (unf)", 79, 800],
  [22443, "Cadantine blood potion (unf)", 80, 10719],
  [5939, "Weapon poison++ (unf)", 82, 800],
  [31668, "Umbral potion (unf)", 89, 2474],
];

/** Second, third and upgrade ingredients, by the level of the first recipe that uses them. */
const INGREDIENTS = [
  [221, "Eye of newt", 3, 5],
  [235, "Unicorn horn dust", 5, 1342],
  [1526, "Snake weed", 8, 50],
  [225, "Limpwurt root", 12, 141],
  [223, "Red spiders' eggs", 22, 137],
  [7650, "Silver dust", 22, 968],
  [21622, "Volcanic ash", 22, 151],
  [1975, "Chocolate dust", 26, 60],
  [239, "White berries", 30, 792],
  [2152, "Toad's legs", 34, 214],
  [9736, "Goat horn dust", 36, 99],
  [231, "Snape grass", 38, 902],
  [11324, "Roe", 47, 33],
  [11326, "Caviar", 47, 61],
  [2970, "Mort myre fungus", 52, 119],
  [10111, "Kebbit teeth dust", 53, 453],
  [29993, "Aldarium", 54, 48888],
  [31569, "Squid paste", 56, 641],
  [31469, "Cotton yarn", 56, 885],
  [241, "Dragon scale dust", 60, 68],
  [32357, "Haddock eye", 62, 150],
  [10937, "Nail beast nails", 65, 878],
  [32360, "Yellow fin", 66, 177],
  [31708, "Crab paste", 67, 65],
  [6049, "Yew roots", 68, 41],
  [23964, "Crystal dust", 70, 1000],
  [245, "Wine of Zamorak", 72, 981],
  [3138, "Potato cactus", 76, 51],
  [12640, "Amylase crystal", 77, 395],
  [247, "Jangerberries", 78, 477],
  [6051, "Magic roots", 79, 7157],
  [6693, "Crushed nest", 81, 3460],
  [30800, "Demonic tallow", 81, 154],
  [6018, "Poison ivy berries", 82, 173],
  [11994, "Lava scale shard", 84, 73],
  [32362, "Marlin scales", 85, 1086],
  [26368, "Nihil dust", 85, 5867],
  [12934, "Zulrah's scales", 87, 2501],
  [27272, "Lily of the sands", 88, 1805],
  [31710, "Rainbow crab paste", 89, 972],
  [269, "Torstol", 90, 3484],
  [27616, "Ancient essence", 91, 13],
  [21975, "Crushed superior dragon bones", 92, 20611],
  [29784, "Araxyte venom sac", 94, 939],
];

const STOCK = [...UNFINISHED, ...INGREDIENTS].map(([id, name, level, price]) => ({ id, name, level, price }));

let api = null;
let core = null;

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

// ---------------------------------------------------------------- NPC and shop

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

function registerShop() {
  if (!isEnabled() || !core?.ShopManager || !core?.ShopDefinition) return false;
  if (core.ShopManager.hasShop?.(SHOP_ID) || core.ShopDefinition.forId?.(SHOP_ID)) return true;
  const stock = STOCK.map((row) => ({ id: row.id, amount: UNLIMITED, restockTicks: 100, price: row.price }));
  core.ShopManager.registerShop(new core.ShopDefinition(SHOP_ID, SHOP_NAME, "COINS", stock, 100, 100, 100,
    "val-herblore-shop", { buysNothing: true }));
  return true;
}

function openShop(event) {
  if (!isEnabled() || !event?.player) return false;
  registerShop();
  core.ShopManager.open(event.player, SHOP_ID, true);
  return true;
}

// ---------------------------------------------------------------- noted purchases

/** The note id for an unstackable item with a valid, stackable noted form, or -1. */
function noteFor(itemId) {
  const ItemDefinition = core?.ItemDefinition;
  if (!ItemDefinition) return -1;
  const definition = ItemDefinition.forId(itemId);
  if (!definition || definition.isStackable() || definition.isNoted()) return -1;
  const noteId = definition.getNoteId();
  if (!Number.isInteger(noteId) || noteId <= 0 || noteId === itemId) return -1;
  const note = ItemDefinition.forId(noteId);
  return note && note.isNoted() && note.isStackable() && note.unNote() === itemId ? noteId : -1;
}

/** `shop:delivery`: hand Herblore Shop (50) purchases over as notes. */
function deliverNoted(request) {
  if (!request || Number(request.shopId) !== SHOP_ID) return;
  if (request.deliverId !== request.itemId) return; // content already changed the delivery
  if (!isEnabled()) return;
  const noteId = noteFor(Number(request.itemId));
  if (noteId > 0) request.deliverId = noteId;
}

// ---------------------------------------------------------------- minimum Herblore level 3

function ensureHerbloreLevel(player) {
  if (!isEnabled() || !player?.getSkillManager || !core?.Skill) return false;
  const sm = player.getSkillManager();
  const skill = core.Skill.HERBLORE;
  if (sm.getMaxLevel(skill) >= MIN_HERBLORE_LEVEL) return false;
  const xp = core.SkillManager?.getExperienceForLevel?.(MIN_HERBLORE_LEVEL) ?? MIN_HERBLORE_XP;
  sm.setMaxLevels(skill, MIN_HERBLORE_LEVEL, false);
  sm.setExperience(skill, xp);
  if (sm.getCurrentLevel(skill) < MIN_HERBLORE_LEVEL) sm.setCurrentLevel(skill, MIN_HERBLORE_LEVEL, false);
  sm.updateSkill(skill);
  return true;
}

function onPlayerLogin(event) {
  const player = event?.player ?? event;
  try {
    ensureHerbloreLevel(player);
  } catch (error) {
    console.error("[val-herblore-shop] Herblore level floor failed", error);
  }
}

function forEachOnline(fn) {
  const players = core?.World?.getPlayers?.();
  if (!players) return;
  for (const player of players) if (player) fn(player);
}

// ---------------------------------------------------------------- Druidic Ritual for Herblore only

let herbloreDepth = 0;

function isHerbloreCaller() {
  const stack = new Error().stack ?? "";
  return /[\\/]skills[\\/]herblore[\\/]|Zahur\.plugin\.js|Wintertodt/.test(stack);
}

function wrapHerbloreCheck(fn) {
  if (typeof fn !== "function" || fn.__valHerbloreWrapped) return fn;
  const wrapped = function (...args) {
    herbloreDepth++;
    try {
      return fn.apply(this, args);
    } finally {
      herbloreDepth--;
    }
  };
  wrapped.__valHerbloreWrapped = true;
  return wrapped;
}

/** Wrap the Herblore plugin's exported Druidic Ritual gate so quest answers inside it can be told apart. */
function installHerbloreGate() {
  try {
    const Common = require("../skills/herblore/Common.Herblore");
    if (Common && typeof Common.canUseHerblore === "function") {
      Common.canUseHerblore = wrapHerbloreCheck(Common.canUseHerblore);
      return true;
    }
  } catch (error) {
    console.error("[val-herblore-shop] Could not hook the Herblore Druidic Ritual check", error);
  }
  return false;
}

function answerDruidicRitual(request) {
  if (!isEnabled() || !request || herbloreDepth <= 0) return;
  const key = String(request.key ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (key === "druidic_ritual" || key === "druidic ritual") request.complete = true;
}

function onStartup() {
  core = api.core ?? core;
  registerShop();
  spawnNpc();
  installHerbloreGate();
  forEachOnline((player) => ensureHerbloreLevel(player));
}

module.exports = {
  name: "ValHerbloreShop",
  description: "Standalone Edgeville Herblore Shop (NPC 50012 at (3103, 3506), shop 50) selling every unfinished potion and their second/third ingredients; Herblore is at least level 3 for everyone (Val).",
  members: true,
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Val's Herblore Shop and level 3 floor",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Spawns the Herblore Shop NPC at (3103, 3506) in Edgeville (shop 50: unfinished potions and their ingredients), raises Herblore below 3 to level 3 on login, and lets Herblore be trained without Druidic Ritual.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.onServerStartup(onStartup);
    api.onPlayerLogin(onPlayerLogin);
    api.onNpcInteraction(NPC_NAME, { "Talk-to": openShop, Trade: openShop });
    api.onCustomEvent("quest:is-complete", answerDruidicRitual);
    api.onCustomEvent("shop:delivery", deliverNoted);
  },
  _test: {
    SWITCH, NPC_ID, NPC_NAME, NPC_POS, SHOP_ID, SHOP_NAME, UNFINISHED, INGREDIENTS, STOCK,
    MIN_HERBLORE_LEVEL, MIN_HERBLORE_XP,
    isEnabled, isOurNpc, spawnNpc, registerShop, openShop, ensureHerbloreLevel, onPlayerLogin, onStartup,
    installHerbloreGate, answerDruidicRitual, noteFor, deliverNoted, isHerbloreCaller,
  },
};
