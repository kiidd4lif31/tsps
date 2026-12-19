/**
 * Val (MAR-136): the Farming pendant, which teleports to every tree patch.
 * Val: "actually just put one pendant lettting you teleport to every tree patch".
 *
 * Item: custom item 50013 "Farming pendant" (data/definitions/custom-items.json), the Amulet of glory's look, neck
 * slot, inventory Wear / Rub / Drop and worn Rub (the glory's worn option). It has no noted form and never uses
 * charges: it is never consumed or degraded.
 *
 * Shop: stocked in the Edgeville Skilling Supplies Shop (44, Farmer Bea) at 50,000 coins, unlimited
 * (2,000,000,000), added to the live shop on server startup and on the first "shop:opened" of shop 44, so
 * custom-shops.json stays as it is.
 *
 * Menu: Rub from the inventory or while worn opens "Farming pendant: teleport to a tree patch" with
 *   Regular Tree Patches, Fruit Tree Patches, Hardwood & Special Trees.
 * Each category lists its patches, paging with "More..." when a page would hold more than five rows, and "Back".
 * The destinations are every tree-type patch in the Farming data (plugins/skills/data/farming-data.json):
 * regular tree, fruit tree, hardwood, calquat, spirit tree, redwood, celastrus and crystal tree patches, except
 * the copy of the Varrock tree patch in the Defender of Varrock invaded-Varrock map (3932, 4930) and a stray
 * calquat patch in an unused map (1963, 5340), neither of which is a real patch location.
 * Each landing tile is walkable and beside its patch, on the same side as the path to it.
 *
 * Teleport: the standard jewellery rules, TeleportHandler.checkReqs (busy, Wilderness above level 20, teleblock)
 * then TeleportHandler.confirm (a boat-at-sea warning asks first) then a normal teleport.
 *
 * Switch "Val:farmingPendant" (unset in world.json): on for the live server, off under node --test; an explicit
 * world.json / world.local.json value wins.
 */
const SWITCH = "Val:farmingPendant";
const PENDANT = 50013;
const PENDANT_NAME = "Farming pendant";
const SHOP_ID = 44;
const PRICE = 50_000;
const UNLIMITED = 2_000_000_000;
const WILDERNESS_LEVEL = 20;
const PAGE_SIZE = 5;

/** category -> [{ name, tile: [x, y, z], patch: [x, y] }] */
const CATEGORIES = [
  { key: "regular", label: "Regular Tree Patches", destinations: [
    { name: "Lumbridge", tile: [3191, 3233, 0], patch: [3192, 3230] },
    { name: "Varrock", tile: [3227, 3457, 0], patch: [3228, 3458] },
    { name: "Falador Park", tile: [3002, 3371, 0], patch: [3003, 3372] },
    { name: "Taverley", tile: [2934, 3436, 0], patch: [2935, 3437] },
    { name: "Gnome Stronghold", tile: [2434, 3413, 0], patch: [2435, 3414] },
    { name: "Farming Guild", tile: [1230, 3734, 0], patch: [1231, 3735] },
    { name: "Auburn Valley", tile: [1364, 3319, 0], patch: [1365, 3320] },
  ] },
  { key: "fruit", label: "Fruit Tree Patches", destinations: [
    { name: "Gnome Stronghold", tile: [2474, 3444, 0], patch: [2475, 3445] },
    { name: "Gnome Village", tile: [2488, 3178, 0], patch: [2489, 3179] },
    { name: "Brimhaven", tile: [2763, 3214, 0], patch: [2764, 3212] },
    { name: "Catherby", tile: [2859, 3432, 0], patch: [2860, 3433] },
    { name: "Lletya", tile: [2345, 3163, 0], patch: [2346, 3161] },
    { name: "Farming Guild", tile: [1241, 3757, 0], patch: [1242, 3758] },
    { name: "Prifddinas", tile: [2793, 6107, 0], patch: [2794, 6105] },
    { name: "Kastori", tile: [1348, 3058, 0], patch: [1349, 3056] },
  ] },
  { key: "special", label: "Hardwood & Special Trees", destinations: [
    { name: "Fossil Island hardwood (east)", tile: [3706, 3835, 0], patch: [3707, 3832] },
    { name: "Fossil Island hardwood (middle)", tile: [3713, 3833, 0], patch: [3714, 3834] },
    { name: "Fossil Island hardwood (west)", tile: [3700, 3839, 0], patch: [3701, 3836] },
    { name: "Locus Oasis hardwood", tile: [1685, 2970, 0], patch: [1686, 2971] },
    { name: "Anglers' Retreat hardwood", tile: [2469, 2701, 0], patch: [2470, 2702] },
    { name: "Tai Bwo Wannai calquat", tile: [2794, 3099, 0], patch: [2795, 3100] },
    { name: "Kastori calquat", tile: [1365, 3030, 0], patch: [1366, 3031] },
    { name: "Great Conch calquat", tile: [3126, 2403, 0], patch: [3127, 2404] },
    { name: "Port Sarim spirit tree", tile: [3058, 3257, 0], patch: [3059, 3257] },
    { name: "Brimhaven spirit tree", tile: [2800, 3205, 0], patch: [2801, 3202] },
    { name: "Etceteria spirit tree", tile: [2611, 3856, 0], patch: [2612, 3857] },
    { name: "Hosidius spirit tree", tile: [1691, 3540, 0], patch: [1692, 3541] },
    { name: "Farming Guild spirit tree", tile: [1251, 3748, 0], patch: [1252, 3749] },
    { name: "Farming Guild redwood", tile: [1229, 3759, 0], patch: [1228, 3754] },
    { name: "Farming Guild celastrus", tile: [1242, 3752, 0], patch: [1243, 3749] },
    { name: "Prifddinas crystal tree", tile: [3290, 6117, 0], patch: [3291, 6118] },
  ] },
];

/** Patch copies that are not real patch locations: [x, y] -> why. */
const EXCLUDED_PATCHES = [
  { patch: [3932, 4930], why: "copy of the Varrock tree patch in the Defender of Varrock invaded Varrock map" },
  { patch: [1963, 5340], why: "stray calquat patch in an unused map, not one of the three real calquat patches" },
];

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

// ---------------------------------------------------------------- shop

function shop() {
  return core?.ShopManager?.shopsById?.get?.(SHOP_ID) ?? null;
}

/** Add the Farming pendant to the live shop 44 once. */
function addStock() {
  if (!isEnabled()) return false;
  const s = shop();
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  if (s.originalAmounts.has(PENDANT)) return false;
  s.originalAmounts.set(PENDANT, UNLIMITED);
  s.stock.set(PENDANT, Math.max(UNLIMITED, s.stock.get(PENDANT) ?? 0));
  s.itemPrices.set(PENDANT, PRICE);
  if (!s.order.includes(PENDANT)) s.order.push(PENDANT);
  return true;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

// ---------------------------------------------------------------- menu

function prompt(player, title, options) {
  return api.sendMultiChatboxPrompt(player, title, ...options.flat());
}

function carries(player) {
  const has = (c) => (c?.getItems?.() ?? []).some((it) => it && it.getId() === PENDANT);
  return has(player.getInventory?.()) || has(player.getEquipment?.());
}

/** Top menu: the three categories. */
function openMenu(player) {
  if (!isEnabled()) return false;
  const options = CATEGORIES.map((c) => [c.label, () => openCategory(player, c, 0)]);
  options.push(["Nowhere", () => {}]);
  prompt(player, "Farming pendant: teleport to a tree patch", options);
  return true;
}

/**
 * One page of a category. Rows: up to four patches then "More..." when more follow, else the rest; the last row
 * of every page is "Back".
 */
function openCategory(player, category, start) {
  if (!isEnabled()) return false;
  const list = category.destinations;
  const remaining = list.length - start;
  const fits = remaining + 1 <= PAGE_SIZE;
  const shown = fits ? list.slice(start) : list.slice(start, start + PAGE_SIZE - 2);
  const options = shown.map((d) => [d.name, () => teleport(player, d)]);
  if (!fits) options.push(["More...", () => openCategory(player, category, start + shown.length)]);
  options.push(["Back", () => openMenu(player)]);
  prompt(player, category.label, options);
  return true;
}

function rub(event) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!player) return false;
  if (Number.isInteger(event.itemId) && event.itemId !== PENDANT) return false;
  openMenu(player);
  return true;
}

// ---------------------------------------------------------------- teleport

function teleport(player, destination) {
  if (!isEnabled() || !player) return false;
  if (!carries(player)) {
    player.sendMessage("You need the Farming pendant to teleport there.");
    return false;
  }
  const { Location, TeleportHandler, TeleportType } = core;
  const target = new Location(...destination.tile);
  if (!TeleportHandler.checkReqs(player, target, WILDERNESS_LEVEL)) return false;
  TeleportHandler.confirm(player, target, () => {
    if (!carries(player)) return;
    TeleportHandler.teleport(player, target, TeleportType.NORMAL, false);
  }, WILDERNESS_LEVEL, { item: PENDANT });
  return true;
}

module.exports = {
  name: "ValFarmingPendant",
  description: "Farming pendant (custom item 50013) sold by the Edgeville Skilling Supplies Shop (44) for 50,000 coins; Rub in the inventory or worn teleports to every tree patch (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Farming pendant that teleports to every tree patch",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Stocks the Farming pendant in shop 44 for 50,000 coins and lets Rub (inventory or worn) teleport to every regular tree, fruit tree, hardwood, calquat, spirit tree, redwood, celastrus and crystal tree patch.",
    },
  },
  _test: {
    isEnabled, addStock, onShopOpened, openMenu, openCategory, rub, teleport, carries,
    CATEGORIES, EXCLUDED_PATCHES, SWITCH, PENDANT, PENDANT_NAME, SHOP_ID, PRICE, UNLIMITED, WILDERNESS_LEVEL, PAGE_SIZE,
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => addStock());
    pluginApi.onCustomEvent("shop:opened", onShopOpened);
    pluginApi.onItemAction(PENDANT_NAME, { Rub: rub, Teleport: rub });
  },
};
