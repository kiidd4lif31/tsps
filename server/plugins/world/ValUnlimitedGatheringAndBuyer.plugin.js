"use strict";

/**
 * Val (MAR-71): unlimited gathering, barbarian fishing without Otto's training, and a Resource Buyer in Edgeville.
 *
 * Switch "Val:unlimitedGatheringAndBuyer": unset in world.json; ON live outside node --test, OFF under node --test.
 * When enabled:
 * - Woodcutting: trees never fall to stumps ("woodcutting:deplete-tree" is answered as kept standing).
 * - Mining: rocks never deplete ("mining:deplete-rock" is answered as kept standing), including ores, clay, gems,
 *   barronite and the timed rocks; the moving Daeyalt / Ancient essence rocks stay on their spot
 *   ("mining:rock-moves").
 * - Fishing: spots never move ("fishing:spot-moves" for Relocation.Fishing and the Minnow platform) and fishing on a
 *   spot that is not on a captured site never stops at random ("fishing:continue").
 * - Barbarian fishing (barbarian rod, leaping fish) works without Otto Godblessed's training ("fishing:unlocked").
 * - Shop 44 (Farmer Bea, Edgeville Skilling Supplies Shop) sells the Barbarian rod (11323) for 5,000 coins, unlimited;
 *   feathers (314) and fishing bait (313) are already stocked there.
 * - A "Resource Buyer" (custom NPC 50010, the Shop keeper 2821 look) stands at (3092, 3502, 0)
 *   in the Edgeville hub. Talk-to opens a menu (sell all, show prices); Trade and Sell-all sell at once. It buys logs,
 *   raw and cooked fish (including leaping trout/salmon/sturgeon), ores and bars, unnoted and noted, for coins by tier
 *   (5x the original tier prices, MAR-71 follow-up).
 */

const SWITCH = "Val:unlimitedGatheringAndBuyer";
const UNLIMITED = 2_000_000_000;
const COINS = 995;
const MAX_STACK = 2_147_483_647;

const SKILLING_SUPPLIES_SHOP = 44;
const BARBARIAN_ROD = 11323;
const BARBARIAN_ROD_PRICE = 5_000;
const FEATHER = 314;
const FISHING_BAIT = 313;

const BUYER_ID = 50010;
const BUYER_NAME = "Resource Buyer";
const BUYER_POS = { x: 3092, y: 3502, z: 0 };

/** Price per item in coins, by category and tier. Noted forms sell for the same price. */
const PRICE_TABLE = [
  { category: "Logs", tiers: [
    { tier: 1, price: 750, items: [[1511, "Logs"], [2862, "Achey tree logs"], [8934, "Scrapey tree logs"]] },
    { tier: 2, price: 1_250, items: [[1521, "Oak logs"]] },
    { tier: 3, price: 2_000, items: [[1519, "Willow logs"], [3239, "Bark"]] },
    { tier: 4, price: 3_000, items: [[6333, "Teak logs"], [10810, "Arctic pine logs"], [32902, "Jatoba logs"]] },
    { tier: 5, price: 4_000, items: [[1517, "Maple logs"], [13355, "Juniper logs"], [24691, "Blisterwood logs"]] },
    { tier: 6, price: 5_500, items: [[6332, "Mahogany logs"]] },
    { tier: 7, price: 7_500, items: [[1515, "Yew logs"], [32904, "Camphor logs"]] },
    { tier: 8, price: 12_500, items: [[1513, "Magic logs"], [32907, "Ironwood logs"]] },
    { tier: 9, price: 17_500, items: [[19669, "Redwood logs"], [32910, "Rosewood logs"]] },
  ] },
  { category: "Raw fish", tiers: [
    { tier: 1, price: 500, items: [[317, "Raw shrimps"], [321, "Raw anchovies"], [3150, "Raw karambwanji"]] },
    { tier: 2, price: 750, items: [[327, "Raw sardine"], [345, "Raw herring"]] },
    { tier: 3, price: 1_250, items: [[335, "Raw trout"], [349, "Raw pike"], [353, "Raw mackerel"], [341, "Raw cod"], [11328, "Leaping trout"]] },
    { tier: 4, price: 1_750, items: [[331, "Raw salmon"], [363, "Raw bass"], [10138, "Raw rainbow fish"], [11330, "Leaping salmon"]] },
    { tier: 5, price: 2_500, items: [[359, "Raw tuna"]] },
    { tier: 6, price: 3_500, items: [[377, "Raw lobster"], [5001, "Raw cave eel"]] },
    { tier: 7, price: 4_500, items: [[371, "Raw swordfish"], [3142, "Raw karambwan"], [3379, "Raw slimy eel"]] },
    { tier: 8, price: 6_000, items: [[7944, "Raw monkfish"], [11332, "Leaping sturgeon"]] },
    { tier: 9, price: 9_000, items: [[383, "Raw shark"]] },
    { tier: 10, price: 11_000, items: [[395, "Raw sea turtle"]] },
    { tier: 11, price: 13_000, items: [[389, "Raw manta ray"], [13439, "Raw anglerfish"], [2148, "Raw lava eel"]] },
    { tier: 12, price: 15_000, items: [[11934, "Raw dark crab"]] },
  ] },
  { category: "Cooked fish", tiers: [
    { tier: 1, price: 750, items: [[315, "Shrimps"], [319, "Anchovies"]] },
    { tier: 2, price: 1_125, items: [[325, "Sardine"], [347, "Herring"]] },
    { tier: 3, price: 1_875, items: [[333, "Trout"], [351, "Pike"], [355, "Mackerel"], [339, "Cod"]] },
    { tier: 4, price: 2_625, items: [[329, "Salmon"], [365, "Bass"], [10136, "Rainbow fish"]] },
    { tier: 5, price: 3_750, items: [[361, "Tuna"]] },
    { tier: 6, price: 5_250, items: [[379, "Lobster"], [5003, "Cave eel"]] },
    { tier: 7, price: 6_750, items: [[373, "Swordfish"], [3144, "Cooked karambwan"]] },
    { tier: 8, price: 9_000, items: [[7946, "Monkfish"]] },
    { tier: 9, price: 13_500, items: [[385, "Shark"]] },
    { tier: 10, price: 16_500, items: [[397, "Sea turtle"]] },
    { tier: 11, price: 19_500, items: [[391, "Manta ray"], [13441, "Anglerfish"], [2149, "Lava eel"]] },
    { tier: 12, price: 22_500, items: [[11936, "Dark crab"]] },
  ] },
  { category: "Ores", tiers: [
    { tier: 1, price: 750, items: [[434, "Clay"], [436, "Copper ore"], [438, "Tin ore"]] },
    { tier: 2, price: 1_250, items: [[668, "Blurite ore"]] },
    { tier: 3, price: 2_000, items: [[440, "Iron ore"]] },
    { tier: 4, price: 3_000, items: [[442, "Silver ore"]] },
    { tier: 5, price: 3_500, items: [[453, "Coal"]] },
    { tier: 6, price: 4_500, items: [[444, "Gold ore"]] },
    { tier: 7, price: 6_500, items: [[447, "Mithril ore"], [13356, "Lovakite ore"]] },
    { tier: 8, price: 11_000, items: [[449, "Adamantite ore"]] },
    { tier: 9, price: 17_500, items: [[21347, "Amethyst"]] },
    { tier: 10, price: 22_500, items: [[451, "Runite ore"]] },
  ] },
  { category: "Bars", tiers: [
    { tier: 1, price: 1_750, items: [[2349, "Bronze bar"]] },
    { tier: 2, price: 3_500, items: [[2351, "Iron bar"]] },
    { tier: 3, price: 5_000, items: [[2355, "Silver bar"]] },
    { tier: 4, price: 7_000, items: [[2353, "Steel bar"]] },
    { tier: 5, price: 9_000, items: [[2357, "Gold bar"], [13354, "Lovakite bar"]] },
    { tier: 6, price: 13_000, items: [[2359, "Mithril bar"]] },
    { tier: 7, price: 21_000, items: [[2361, "Adamantite bar"]] },
    { tier: 8, price: 40_000, items: [[2363, "Runite bar"]] },
  ] },
];

/** unnoted id -> { price, name, category, tier } */
const PRICES = new Map();
for (const { category, tiers } of PRICE_TABLE) {
  for (const { tier, price, items } of tiers) {
    for (const [id, name] of items) PRICES.set(id, { price, name, category, tier });
  }
}

let api = null;
let core = null;
const noteToBase = new Map();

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

// ---------------------------------------------------------------- unlimited gathering

function keepTreeStanding(event) {
  if (event && !event.handled && isEnabled()) event.handled = true;
}

function keepRockStanding(event) {
  if (event && !event.handled && isEnabled()) event.handled = true;
}

function keepSpotStill(event) {
  if (event && !event.handled && isEnabled()) event.handled = true;
}

function keepRockInPlace(event) {
  if (event && !event.handled && isEnabled()) event.handled = true;
}

/** Spots not on a captured site stop fishing at random instead of moving; keep the session going. */
function keepFishing(event) {
  if (event && !event.handled && isEnabled()) event.handled = true;
}

// ---------------------------------------------------------------- barbarian fishing

/**
 * BarbarianTraining answers after this plugin (listener order is not directory order), so while enabled the
 * request's `allowed` is pinned to true: later listeners may write it, but it still reads true.
 */
function unlockBarbarianRod(request) {
  if (!request || request.unlock !== "barbarian_rod" || !isEnabled()) return;
  try {
    Object.defineProperty(request, "allowed", { configurable: true, enumerable: true, get: () => true, set: () => {} });
  } catch {
    request.allowed = true;
  }
}

// ---------------------------------------------------------------- shop 44

function shop(shopId) {
  return core?.ShopManager?.shopsById?.get?.(shopId) ?? null;
}

function addRodToShop() {
  if (!isEnabled()) return false;
  const s = shop(SKILLING_SUPPLIES_SHOP);
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  if (s.originalAmounts.has(BARBARIAN_ROD)) return false;
  s.originalAmounts.set(BARBARIAN_ROD, UNLIMITED);
  s.stock.set(BARBARIAN_ROD, Math.max(UNLIMITED, s.stock.get(BARBARIAN_ROD) ?? 0));
  s.itemPrices.set(BARBARIAN_ROD, BARBARIAN_ROD_PRICE);
  if (!s.order.includes(BARBARIAN_ROD)) s.order.push(BARBARIAN_ROD);
  core.ShopManager.lowestUnlimitedPrices = null;
  return true;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SKILLING_SUPPLIES_SHOP) return;
  if (addRodToShop()) core?.ShopManager?.refresh?.(SKILLING_SUPPLIES_SHOP);
}

function keepRodStock(request) {
  if (request && !request.selling && Number(request.shopId) === SKILLING_SUPPLIES_SHOP
    && Number(request.itemId) === BARBARIAN_ROD && isEnabled()) request.keep = true;
}

/** The unnoted id of a noted item, or the id itself. */
function unnoted(itemId) {
  const id = Number(itemId);
  if (noteToBase.has(id)) return noteToBase.get(id);
  const definition = core?.ItemDefinition?.forId?.(id);
  const base = definition?.isNoted?.() ? definition.unNote() : id;
  noteToBase.set(id, base);
  return base;
}

// ---------------------------------------------------------------- Resource Buyer

function isOurBuyer(npc) {
  if (!npc || npc.getId?.() !== BUYER_ID) return false;
  const pos = npc.getSpawnPosition?.() ?? npc.getLocation?.();
  return !!pos && pos.getX() === BUYER_POS.x && pos.getY() === BUYER_POS.y && pos.getZ() === BUYER_POS.z;
}

function spawnBuyer() {
  if (!isEnabled() || !core?.NPC || !core?.World) return false;
  const npcs = core.World.getNpcs?.();
  if (!npcs) return false;
  for (const npc of npcs) if (isOurBuyer(npc)) return true;
  const buyer = core.NPC.create(BUYER_ID, new core.Location(BUYER_POS.x, BUYER_POS.y, BUYER_POS.z));
  buyer.getMovementCoordinator?.()?.setRadius?.(0);
  if (core.Direction?.NORTH) buyer.setFace?.(core.Direction.NORTH);
  npcs.add(buyer);
  return true;
}

function priceOf(itemId) {
  return PRICES.get(unnoted(itemId)) ?? null;
}

/** What the inventory holds that the buyer takes: [{ id, base, name, amount, noted, price, total }]. */
function sellableIn(player) {
  const items = player.getInventory().getItems() ?? [];
  const lines = new Map();
  for (const item of items) {
    const id = item?.getId?.();
    const amount = item?.getAmount?.() ?? 0;
    if (!Number.isInteger(id) || id <= 0 || amount <= 0) continue;
    const info = priceOf(id);
    if (!info) continue;
    const line = lines.get(id) ?? { id, base: unnoted(id), name: info.name, amount: 0, noted: unnoted(id) !== id, price: info.price, total: 0 };
    line.amount += amount;
    line.total += amount * info.price;
    lines.set(id, line);
  }
  return [...lines.values()];
}

const fmt = (n) => Number(n).toLocaleString("en-US");

/** Sell every log, fish, ore and bar (unnoted or noted) in the inventory for coins. */
function sellAll(player) {
  if (!isEnabled() || !player) return { sold: 0, coins: 0, lines: [] };
  const inventory = player.getInventory();
  const lines = sellableIn(player);
  if (lines.length === 0) {
    player.sendMessage("You have no logs, fish, ores or bars to sell. I buy them noted or unnoted.");
    return { sold: 0, coins: 0, lines };
  }
  const total = lines.reduce((sum, line) => sum + line.total, 0);
  const coins = inventory.getAmount(COINS);
  if (coins + total > MAX_STACK) {
    player.sendMessage("You are carrying too many coins to be paid " + fmt(total) + " more. Bank some coins first.");
    return { sold: 0, coins: 0, lines };
  }
  for (const line of lines) inventory.delete(line.id, line.amount);
  inventory.adds(COINS, total);
  try { inventory.refreshItems?.(); } catch { /* mock inventory */ }
  player.sendMessage("<col=006600>[Resource Buyer]</col> Bought:");
  for (const line of lines) {
    player.sendMessage("  " + fmt(line.amount) + " x " + line.name + (line.noted ? " (noted)" : "")
      + " at " + fmt(line.price) + " = " + fmt(line.total) + " coins");
  }
  const sold = lines.reduce((sum, line) => sum + line.amount, 0);
  player.sendMessage("<col=006600>[Resource Buyer]</col> Paid you <col=ff981f>" + fmt(total) + " coins</col> for " + fmt(sold) + " items.");
  return { sold, coins: total, lines };
}

function showPrices(player) {
  for (const { category, tiers } of PRICE_TABLE) {
    player.sendMessage("<col=006600>[Resource Buyer]</col> " + category + " (coins each, noted or unnoted):");
    for (const { price, items } of tiers) {
      player.sendMessage("  " + items.map(([, name]) => name).join(", ") + ": " + fmt(price));
    }
  }
}

function openMenu(event) {
  if (!isEnabled() || !isOurBuyer(event?.npc)) return false;
  const player = event.player;
  const { DialogueChainBuilder, OptionDialogue } = api.core;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      executeOption(option) {
        const choice = Number(option);
        player.getPacketSender?.()?.sendInterfaceRemoval?.();
        if (choice === 1) sellAll(player);
        else if (choice === 2) showPrices(player);
      },
    }, "Sell all my logs, fish, ores and bars.", "What are your prices?", "Never mind.").setTitle("Resource Buyer"),
  ));
  event.handled = true;
  return true;
}

function sellNow(event) {
  if (!isEnabled() || !isOurBuyer(event?.npc)) return false;
  sellAll(event.player);
  event.handled = true;
  return true;
}

function onStartup() {
  core = api.core;
  addRodToShop();
  spawnBuyer();
}

module.exports = {
  name: "ValUnlimitedGatheringAndBuyer",
  description: "Trees, rocks and fishing spots never deplete or move; barbarian fishing needs no Otto training; the Barbarian rod is sold in shop 44; a Resource Buyer at (3092, 3502) in Edgeville buys logs, fish, ores and bars, noted or unnoted.",
  members: true,
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Val's unlimited gathering and Resource Buyer",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Trees and rocks never deplete, fishing spots never move or stop, barbarian fishing needs no Otto Godblessed training, shop 44 sells the Barbarian rod (11323) for 5,000 coins, and a Resource Buyer at (3092, 3502) in Edgeville buys logs, raw/cooked fish, ores and bars, noted or unnoted.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.onCustomEvent("woodcutting:deplete-tree", keepTreeStanding);
    api.onCustomEvent("mining:deplete-rock", keepRockStanding);
    api.onCustomEvent("mining:rock-moves", keepRockInPlace);
    api.onCustomEvent("fishing:spot-moves", keepSpotStill);
    api.onCustomEvent("fishing:continue", keepFishing);
    api.onCustomEvent("fishing:unlocked", unlockBarbarianRod);
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onCustomEvent("shop:keep-stock", keepRodStock);
    api.onServerStartup(onStartup);
    api.onNpcInteraction(BUYER_NAME, { "Talk-to": openMenu, Trade: sellNow, "Sell-all": sellNow });
  },
  _test: {
    SWITCH, PRICE_TABLE, PRICES, BUYER_ID, BUYER_NAME, BUYER_POS, BARBARIAN_ROD, BARBARIAN_ROD_PRICE, FEATHER, FISHING_BAIT,
    SKILLING_SUPPLIES_SHOP, isEnabled, keepTreeStanding, keepRockStanding, keepSpotStill, keepRockInPlace, keepFishing,
    unlockBarbarianRod, addRodToShop, keepRodStock, spawnBuyer, isOurBuyer, sellAll, sellableIn, showPrices, openMenu,
    sellNow, unnoted, onStartup,
  },
};
