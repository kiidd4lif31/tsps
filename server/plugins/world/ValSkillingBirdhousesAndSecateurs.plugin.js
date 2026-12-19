/**
 * Val (MAR-135): Magic secateurs and every bird house tier in the Edgeville Skilling Supplies Shop, 10-minute
 * bird houses, and bird houses that pay coins instead of bird's nests.
 *
 * Shop: the Edgeville Skilling Supplies Shop (44, Farmer Bea at home) already sells the regular Bird house (21512,
 * 428). These are added to the live shop's stock, order and price table on server startup and on the first
 * "shop:opened" of shop 44 (shops are built after plugins load), so custom-shops.json stays as it is:
 * - Magic secateurs (7409) 40,000,
 * - Oak bird house (21515) 456, Willow bird house (21518) 1,133, Teak bird house (21521) 1,319,
 *   Maple bird house (22192) 1,055, Mahogany bird house (22195) 1,164, Yew bird house (22198) 1,073,
 *   Magic bird house (22201) 1,750, Redwood bird house (22204) 1,961 (their Grand Exchange guide prices, as the
 *   rest of shop 44),
 * all unlimited (2,000,000,000). Bird houses are handed over noted like shop 44's other unstackables
 * (Val:skillingShopsNoted); Magic secateurs have no noted form and come as they are. Magic secateurs have no level
 * or quest requirement to wear, and Farming counts them in the inventory or worn, so no quest is needed.
 *
 * Timer: Birdhouses.Hunter asks duration() for the wait after a bird house is filled with 10 seeds. While on it is
 * 10 minutes (1 minute per seed) instead of 50 (5 minutes per seed). The wait is wall-clock time from the moment
 * the house was filled, so houses filled before a restart, offline time and the seed-level inspection all use it.
 *
 * Rewards: Birdhouses.Hunter passes each emptied house's loot through adjustLoot(). While on, every bird's nest and
 * clue nest is removed (and the empty nest dropped beside a scroll box), and coins are added:
 *   Bird house 20,000, Oak 30,000, Willow 40,000, Teak 55,000, Maple 70,000, Mahogany 90,000, Yew 115,000,
 *   Magic 145,000, Redwood 180,000,
 * scaled by birds caught / 10 (a house can only be emptied for its catch once it is ready, so that is the full
 * amount; 0 caught gives 0). Clockwork, feathers, raw bird meat and Hunter XP are unchanged. The coins go to the
 * inventory, else the bank, else the ground, with a chat line saying how many.
 *
 * Switch "Val:skillingBirdhousesAndSecateurs" (unset in world.json): on for the live server, off under node --test so
 * the base shop and bird house tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SHOP_ID = 44;
const SWITCH = "Val:skillingBirdhousesAndSecateurs";
const UNLIMITED = 2_000_000_000;
const COINS = 995;
const SEEDS = 10;
const DEFAULT_DURATION = 50 * 60 * 1000;
const FAST_DURATION = 10 * 60 * 1000;

const MAGIC_SECATEURS = 7409;

/** [item id, coin price] */
const STOCK = [
  [MAGIC_SECATEURS, 40_000], // Magic secateurs
  [21515, 456], // Oak bird house
  [21518, 1_133], // Willow bird house
  [21521, 1_319], // Teak bird house
  [22192, 1_055], // Maple bird house
  [22195, 1_164], // Mahogany bird house
  [22198, 1_073], // Yew bird house
  [22201, 1_750], // Magic bird house
  [22204, 1_961], // Redwood bird house
];

/** Coins for a full house, by bird house tier index (Bird house .. Redwood bird house). */
const TIER_COINS = [20_000, 30_000, 40_000, 55_000, 70_000, 90_000, 115_000, 145_000, 180_000];

/** Bird nests (egg, ring, seed) and clue nests, with their noted forms. */
const NEST_IDS = new Set([
  5070, 5071, 5072, 5073, 5074, 5075, 7413, 13653, 22798, 22799, 22800, 22801,
  5076, 5077, 5078, 7414, 13654, 20783,
  19712, 19714, 19716, 19718, 23127, 19713, 19715, 19717, 19719, 23128,
]);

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

/** Add Magic secateurs and the eight higher bird house tiers to the live shop 44 once. */
function addStock() {
  if (!isEnabled()) return false;
  const s = shop();
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  let added = false;
  for (const [id, price] of STOCK) {
    if (s.originalAmounts.has(id)) continue;
    s.originalAmounts.set(id, UNLIMITED);
    s.stock.set(id, Math.max(UNLIMITED, s.stock.get(id) ?? 0));
    s.itemPrices.set(id, price);
    if (!s.order.includes(id)) s.order.push(id);
    added = true;
  }
  return added;
}

function onShopOpened(event) {
  if (Number(event?.shopId) !== SHOP_ID) return;
  // The interface is already drawn when "shop:opened" fires, so redraw it with the new stock.
  if (addStock()) core?.ShopManager?.refresh?.(SHOP_ID);
}

// ---------------------------------------------------------------- timer

/** The wait after a bird house is filled with seeds: 10 minutes while on, else the caller's 50 minutes. */
function duration(base = DEFAULT_DURATION) {
  return isEnabled() ? FAST_DURATION : base;
}

// ---------------------------------------------------------------- rewards

/** Birds caught so far: 0 until the house is full of seed, then one per tenth of the wait, up to 10. */
function caught(state, wait = duration()) {
  if (!state || !(state.seeds >= SEEDS) || !Number.isFinite(state.filled)) return 0;
  return Math.max(0, Math.min(SEEDS, Math.floor((Date.now() - state.filled) / (wait / SEEDS))));
}

function coinsFor(state, wait = duration()) {
  const tier = Number.isInteger(state?.tier) ? state.tier : -1;
  const full = TIER_COINS[tier] ?? 0;
  return Math.floor(full * caught(state, wait) / SEEDS);
}

function isNest(id) {
  if (NEST_IDS.has(id)) return true;
  try {
    return /^(Bird|Clue) nest/.test(core?.ItemDefinition?.forId?.(id)?.getName?.() ?? "");
  } catch {
    return false;
  }
}

/**
 * Called by Birdhouses.Hunter with the loot of a house emptied for its catch (not the Dismantle of an empty
 * house, which only returns the clockwork). Returns the loot unchanged while off.
 */
function adjustLoot(player, state, items) {
  if (!isEnabled()) return items;
  const kept = items.filter(([id]) => !isNest(id));
  const coins = coinsFor(state);
  if (coins > 0) kept.push([COINS, coins]);
  return kept;
}

/** Whether the empty nest that falls beside a scroll box should be dropped. */
function dropEmptyNest() {
  return !isEnabled();
}

/** Puts coins in the inventory, else the bank, else on the ground. Returns where they went. */
function giveCoins(player, coins) {
  if (!(coins > 0)) return "none";
  if (addTo(player.getInventory?.(), coins)) return "inventory";
  try {
    const Bank = core?.Bank;
    const tabs = [];
    const total = Bank?.TOTAL_BANK_TABS ?? 11;
    const search = Bank?.BANK_SEARCH_TAB_INDEX ?? total - 1;
    for (let tab = 0; tab < total; tab++) {
      if (tab !== search && player.getBank?.(tab)) tabs.push(player.getBank(tab));
    }
    const target = tabs.find((t) => t.contains?.(COINS)) ?? tabs.find((t) => t.getFreeSlots?.() > 0);
    if (target && addTo(target, coins)) return "bank";
  } catch {
    // fall through to the ground
  }
  const ground = groundManager();
  if (core?.Item && ground?.registerLocation) {
    ground.registerLocation(player, new core.Item(COINS, coins), player.getLocation().clone(), player.getPrivateArea?.() ?? null);
    return "ground";
  }
  return "none";
}

/** The Hunter plugin's ground manager (the one bird house loot drops through), else the core's. */
function groundManager() {
  try {
    const hunter = require("../skills/hunter/Context.Hunter").H?.core?.ItemOnGroundManager;
    if (hunter?.registerLocation) return hunter;
  } catch {
    // Hunter not loaded
  }
  return core?.ItemOnGroundManager;
}

function addTo(container, coins) {
  if (!container || !core?.Item) return false;
  const before = container.getAmount?.(COINS) ?? 0;
  if (typeof container.getFreeSlots === "function" && before === 0 && container.getFreeSlots() <= 0) return false;
  try {
    if (typeof container.adds === "function") container.adds(COINS, coins);
    else if (typeof container.add === "function") container.add(new core.Item(COINS, coins), false);
    else return false;
  } catch {
    return false;
  }
  return (container.getAmount?.(COINS) ?? 0) >= before + coins;
}

/**
 * Called by Birdhouses.Hunter after a house was emptied for its catch and its loot handed out. While on, the
 * coins are taken out of the loot list and put in the inventory / bank / ground with a message.
 */
function deliverCoins(player, items) {
  if (!isEnabled()) return false;
  const index = items.findIndex(([id]) => id === COINS);
  if (index < 0) return false;
  const [[, coins]] = items.splice(index, 1);
  const where = giveCoins(player, coins);
  const amount = coins.toLocaleString("en-US");
  if (where === "inventory") player.sendMessage("Your birdhouse pays you " + amount + " coins.");
  else if (where === "bank") player.sendMessage("Your birdhouse pays you " + amount + " coins, sent to your bank.");
  else if (where === "ground") player.sendMessage("Your birdhouse pays you " + amount + " coins, dropped at your feet.");
  return true;
}

module.exports = {
  name: "ValSkillingBirdhousesAndSecateurs",
  description: "Edgeville Skilling Supplies (44) sells Magic secateurs and every bird house tier; bird houses fill in 10 minutes and pay 20k-180k coins instead of bird's nests (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Magic secateurs and all bird houses in the Skilling Shop, 10-minute bird houses paying coins",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds Magic secateurs and the Oak to Redwood bird houses to shop 44, makes bird houses ready 10 minutes after filling, and replaces bird house nests with coins from 20,000 (Bird house) to 180,000 (Redwood bird house).",
    },
  },
  _test: {
    isEnabled, addStock, onShopOpened, duration, caught, coinsFor, adjustLoot, dropEmptyNest, deliverCoins, giveCoins,
    STOCK, SHOP_ID, SWITCH, UNLIMITED, TIER_COINS, MAGIC_SECATEURS, NEST_IDS, FAST_DURATION, DEFAULT_DURATION, COINS,
  },
  register(pluginApi) {
    core = pluginApi.core ?? null;
    pluginApi.onServerStartup?.(() => addStock());
    pluginApi.onCustomEvent("shop:opened", onShopOpened);
  },
};
