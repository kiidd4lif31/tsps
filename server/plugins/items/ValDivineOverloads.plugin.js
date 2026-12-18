/**
 * Val (MAR-113): divine super potions and overloads in the ::shops Potion Shop (3), and overloads anywhere.
 * - Potion Shop (3) also sells, unlimited stock (2,000,000,000), at the shop's own price scale (the item's value,
 *   as its other potions): Divine super combat potion(4) 23685 at 250, Divine super attack potion(4) 23697 at 250,
 *   Divine super strength potion(4) 23709 at 250, Divine super defence potion(4) 23721 at 250, Divine ranging
 *   potion(4) 23733 at 250, Divine magic potion(4) 23745 at 250, Divine battlemage potion(4) 24623 at 720, Divine
 *   bastion potion(4) 24635 at 720, Overload (4) 11730 (Nightmare Zone's) at 275 and Overload (+)(4) 20996 at 50.
 *   Added to the live shop's stock, order and price table at server startup (and when shop 3 opens), so
 *   custom-shops.json stays as it is.
 * - The Edgeville Food, Potions & Supplies Shop (43, the Fishmonger) sells the same ten, unlimited stock, in shop
 *   43's price style (GE guide prices): the divines at 3,644-18,490, and the overloads, which have no guide price,
 *   at 11,600, shop 43's Super combat potion(4) price. Shop 43 buys nothing of the ten back, so nothing bought
 *   cheaper in Potion Shop (3) can be sold to it.
 * - Overload (4) 11730-11733 (Nightmare Zone's, normally drunk only in a dream) is registered as a potion drunk
 *   anywhere: more than 50 Hitpoints, 5 hits of 10 damage, Attack/Strength/Defence/Ranged/Magic +5 + 15% of base,
 *   again every 15 seconds for 5 minutes, 50 Hitpoints back at the end (Potions.plugin.js's overload).
 * - Overload (+)(4) 20996-20993 already drinks anywhere.
 * - The Chambers of Xeric gourd overloads (20985-20996) may be sipped outside the raid, and keep running after
 *   leaving it ("potions:area-waived").
 * - Dying ends a running overload.
 *
 * Switch "Val:divineOverloads" (unset in world.json): on for the live server, off under node --test so the base
 * potion, Nightmare Zone and raid tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const { boostSkill } = require("./ConsumableEffects");

const SWITCH = "Val:divineOverloads";
const SHOP_ID = 3;
const UNLIMITED = 2_000_000_000;
const OVERLOAD_STATE = "potions:overload:state";
const OVERLOAD_DURATION_MS = 5 * 60 * 1000;
const OVERLOAD_REFRESH_MS = 15 * 1000;
const OVERLOAD_DAMAGE_INTERVAL_MS = 600;
const NMZ_OVERLOAD = [11730, 11731, 11732, 11733];
const COX_OVERLOAD_FIRST = 20985;
const COX_OVERLOAD_LAST = 20996;

/** [item id, coin price] */
const STOCK = [
  [23685, 250], // Divine super combat potion(4)
  [23697, 250], // Divine super attack potion(4)
  [23709, 250], // Divine super strength potion(4)
  [23721, 250], // Divine super defence potion(4)
  [23733, 250], // Divine ranging potion(4)
  [23745, 250], // Divine magic potion(4)
  [24623, 720], // Divine battlemage potion(4)
  [24635, 720], // Divine bastion potion(4)
  [11730, 275], // Overload (4)
  [20996, 50], // Overload (+)(4)
];

let core = null;
let api = null;
let nmzRegistered = false;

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

const EDGEVILLE_SHOP_ID = 43;

/** [item id, coin price] for the Edgeville Food, Potions & Supplies Shop (43). */
const EDGEVILLE_STOCK = [
  [23685, 17107], // Divine super combat potion(4)
  [23697, 3644], // Divine super attack potion(4)
  [23709, 5034], // Divine super strength potion(4)
  [23721, 5248], // Divine super defence potion(4)
  [23733, 7354], // Divine ranging potion(4)
  [23745, 3815], // Divine magic potion(4)
  [24623, 17968], // Divine battlemage potion(4)
  [24635, 18490], // Divine bastion potion(4)
  [11730, 11600], // Overload (4)
  [20996, 11600], // Overload (+)(4)
];
const SHOPS = [[SHOP_ID, STOCK], [EDGEVILLE_SHOP_ID, EDGEVILLE_STOCK]];
const ADDED_IDS = new Set(STOCK.map(([id]) => id));

function shop(shopId) {
  return core?.ShopManager?.shopsById?.get?.(shopId) ?? null;
}

/** Add the divine potions and overloads to one live shop once. */
function addStockTo(shopId, stock) {
  const s = shop(shopId);
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  let added = false;
  for (const [id, price] of stock) {
    if (s.originalAmounts.has(id)) continue;
    s.originalAmounts.set(id, UNLIMITED);
    s.stock.set(id, Math.max(UNLIMITED, s.stock.get(id) ?? 0));
    s.itemPrices.set(id, price);
    if (!s.order.includes(id)) s.order.push(id);
    added = true;
  }
  return added;
}

/** Add them to the live Potion Shop (3) and Edgeville Food, Potions & Supplies Shop (43) once. */
function addStock() {
  if (!isEnabled()) return false;
  let added = false;
  for (const [shopId, stock] of SHOPS) if (addStockTo(shopId, stock)) added = true;
  // ShopManager's unlimited-resale cap remembers the lowest unlimited price; forget it so it sees the new stock.
  if (added && core?.ShopManager) core.ShopManager.lowestUnlimitedPrices = null;
  return added;
}

function onShopOpened(event) {
  const shopId = Number(event?.shopId);
  if (!SHOPS.some(([id]) => id === shopId)) return;
  if (addStock()) core?.ShopManager?.refresh?.(shopId);
}

/** "shop:can-sell": shop 43 does not buy back any of the ten (or their noted forms). */
function refuseEdgevilleBuyback(request) {
  if (!request || Number(request.shopId) !== EDGEVILLE_SHOP_ID || !isEnabled()) return;
  const ItemDefinition = core?.ItemDefinition;
  const id = Number(request.itemId);
  const base = ItemDefinition?.forId?.(id)?.unNote?.() ?? id;
  if (ADDED_IDS.has(id) || ADDED_IDS.has(base)) request.sellable = false;
}

function hitpoints(player) {
  return player.getSkillManager().getCurrentLevel(core.Skill.HITPOINTS);
}

/** Nightmare Zone's overload, as Potions.plugin.js runs Overload (+): 5 + 15% of base. */
function applyNmzOverload(player) {
  const skills = [core.Skill.ATTACK, core.Skill.STRENGTH, core.Skill.DEFENCE, core.Skill.RANGED, core.Skill.MAGIC];
  for (const skill of skills) boostSkill(player, skill, 5, 0.15);
  const now = Date.now();
  player.setAttribute(OVERLOAD_STATE, {
    endsAt: now + OVERLOAD_DURATION_MS,
    nextBoostAt: now + OVERLOAD_REFRESH_MS,
    nextDamageAt: now + OVERLOAD_DAMAGE_INTERVAL_MS,
    damageHitsRemaining: 5,
    flat: 5,
    percent: 0.15,
  });
}

/** Register NMZ Overload (4)-(1) as a potion with no area, once the switch is on. */
function registerNmzOverload() {
  if (nmzRegistered || !isEnabled() || !api) return false;
  const request = {
    name: "Overload (Nightmare Zone, anywhere)",
    chains: [NMZ_OVERLOAD],
    emptyItemId: null, // the dream's potions leave nothing after the last dose
    canUse: (player) => hitpoints(player) > 50,
    effect: applyNmzOverload,
    registered: false,
  };
  api.emitCustomEvent("potions:register", request);
  nmzRegistered = request.registered === true;
  return nmzRegistered;
}

function startup() {
  registerNmzOverload();
  addStock();
}

function isCoxOverload(itemId) {
  return Number.isInteger(itemId) && itemId >= COX_OVERLOAD_FIRST && itemId <= COX_OVERLOAD_LAST;
}

/** "potions:area-waived": the raid's overloads (the gourd doses, or the effect started by one) work anywhere. */
function waiveArea(request) {
  if (!request || request.area !== "chambers-of-xeric" || !isEnabled()) return;
  const overload = isCoxOverload(request.itemId) || /^Overload/.test(String(request.potion ?? ""));
  if (overload) request.waived = true;
}

/** Dying ends a running overload (its boosts go with the death's stat reset). */
function clearOverloadOnDeath({ player }) {
  if (player?.getAttribute?.(OVERLOAD_STATE) && isEnabled()) player.setAttribute(OVERLOAD_STATE, null);
}

module.exports = {
  name: "ValDivineOverloads",
  description: "Potion Shop (3) and the Edgeville Fishmonger shop (43) sell the divine super potions (4) and Overload (4) / Overload (+)(4); overloads can be drunk anywhere (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Divine potions and overloads in the Potion Shop; overloads anywhere",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds the divine super potions (4) and Overload (4) / Overload (+)(4) to the ::shops Potion Shop (3), and lets Nightmare Zone and Chambers of Xeric overloads be drunk outside.",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, refuseEdgevilleBuyback, EDGEVILLE_STOCK, EDGEVILLE_SHOP_ID, registerNmzOverload, waiveArea, clearOverloadOnDeath, startup, STOCK, SHOP_ID, SWITCH, UNLIMITED, NMZ_OVERLOAD },
  register(pluginApi) {
    api = pluginApi;
    core = api.core ?? null;
    api.onServerStartup?.(startup);
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onCustomEvent("shop:can-sell", refuseEdgevilleBuyback);
    api.onCustomEvent("potions:area-waived", waiveArea);
    api.onCustomEvent("player:died", clearOverloadOnDeath);
  },
};
