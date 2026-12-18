/**
 * Val (MAR-117): Kodai wand and the four Ancient sceptres in the Edgeville Magic Shop, Salve amulet(ei) in the
 * Edgeville Untradeables Shop.
 * - Edgeville Magic Shop (41, the magic shopkeeper in the Edgeville shop row) also sells, unlimited stock
 *   (2,000,000,000): Kodai wand 21006 for 30,000,000 coins, and Blood / Ice / Smoke / Shadow ancient sceptre
 *   (28260, 28262, 28264, 28266: the wieldable quartz sceptres that autocast Ancient Magicks, not the older
 *   25489-25492 copies, their placeholders or the locked (l) forms) for 15,000,000 coins each. Added to the live
 *   shop's stock, order and price table at server startup (and when shop 41 opens), so custom-shops.json stays
 *   as it is.
 * - Shop 41 never buys back the Kodai wand (21006, its note 21007, placeholder 21008) or the four sceptres (any
 *   copy: 25489-25492, 28260-28267, the locked (l) 28473-28476, broken and mangled forms), so nothing can be
 *   flipped through it.
 * - Edgeville Untradeables Shop (45, NPC "Untradeables" 50002) also sells Salve amulet(ei) 12018 (the imbued and
 *   enchanted salve, +20% against the undead in every style) for 2,500,000 coins, unlimited stock. Shop 45 never
 *   buys back any Salve amulet(ei) copy (12018, 25278, 26782 or their placeholders).
 * - None of these is quest locked: Val's quest equipment check is always off (Equipment.Quests.js), and the
 *   Desert Treasure II check in QuartzSceptres only applies to combining a quartz with the plain sceptre.
 *
 * Switch "Val:magicShopAndSalve" (unset in world.json): on for the live server, off under node --test so the base
 * shop tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SWITCH = "Val:magicShopAndSalve";
const MAGIC_SHOP_ID = 41;
const UNTRADEABLES_SHOP_ID = 45;
const UNLIMITED = 2_000_000_000;

const KODAI_WAND = 21006;
/** [item id, coin price] for the Edgeville Magic Shop (41). */
const MAGIC_STOCK = [
  [KODAI_WAND, 30_000_000], // Kodai wand
  [28260, 15_000_000], // Blood ancient sceptre
  [28262, 15_000_000], // Ice ancient sceptre
  [28264, 15_000_000], // Smoke ancient sceptre
  [28266, 15_000_000], // Shadow ancient sceptre
];
const MAGIC_NO_BUYBACK = new Set([
  21006, 21007, 21008,
  25489, 25490, 25491, 25492,
  28238, 28239, 28240, 28241, 28242, 28243, 28244, 28245,
  28260, 28261, 28262, 28263, 28264, 28265, 28266, 28267,
  28473, 28474, 28475, 28476,
  33504, 33505, 33506, 33507, 33508, 33509, 33510, 33511, 33512, 33513, 33514, 33515, 33516, 33517, 33518, 33519,
]);

const SALVE_EI = 12018;
const SALVE_PRICE = 2_500_000;
const SALVE_EI_FORMS = new Set([12018, 18816, 25278, 25279, 26782, 27140]);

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

function shop(shopId) {
  return core?.ShopManager?.shopsById?.get?.(shopId) ?? null;
}

function addItems(shopId, stock) {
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

/** Add the new stock to the live shops 41 and 45 once. */
function addStock() {
  if (!isEnabled()) return false;
  let added = addItems(MAGIC_SHOP_ID, MAGIC_STOCK);
  if (addItems(UNTRADEABLES_SHOP_ID, [[SALVE_EI, SALVE_PRICE]])) added = true;
  // ShopManager's unlimited-resale cap remembers the lowest unlimited price; forget it so it sees the new stock.
  if (added && core?.ShopManager) core.ShopManager.lowestUnlimitedPrices = null;
  return added;
}

function onShopOpened(event) {
  const shopId = Number(event?.shopId);
  if (shopId !== MAGIC_SHOP_ID && shopId !== UNTRADEABLES_SHOP_ID) return;
  if (addStock()) core?.ShopManager?.refresh?.(shopId);
}

/** "shop:can-sell": no buyback of the new stock. */
function refuseBuyback(request) {
  if (!request || !isEnabled()) return;
  const shopId = Number(request.shopId);
  const id = Number(request.itemId);
  const base = core?.ItemDefinition?.forId?.(id)?.unNote?.() ?? id;
  if (shopId === MAGIC_SHOP_ID && (MAGIC_NO_BUYBACK.has(id) || MAGIC_NO_BUYBACK.has(base))) request.sellable = false;
  if (shopId === UNTRADEABLES_SHOP_ID && (SALVE_EI_FORMS.has(id) || SALVE_EI_FORMS.has(base))) request.sellable = false;
}

module.exports = {
  name: "ValMagicShopAndSalve",
  description: "Edgeville Magic Shop (41) sells the Kodai wand (30m) and the four Ancient sceptres (15m each); Edgeville Untradeables Shop (45) sells Salve amulet(ei) (2.5m) (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Kodai wand and Ancient sceptres in the Magic shop; Salve amulet(ei) in the Untradeables shop",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds Kodai wand (30,000,000) and Blood/Ice/Smoke/Shadow ancient sceptre (15,000,000 each) to the Edgeville Magic Shop (41), and Salve amulet(ei) (2,500,000) to the Edgeville Untradeables Shop (45).",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, refuseBuyback, SWITCH, MAGIC_SHOP_ID, UNTRADEABLES_SHOP_ID, UNLIMITED, MAGIC_STOCK, MAGIC_NO_BUYBACK, SALVE_EI, SALVE_PRICE },
  register(api) {
    core = api.core ?? null;
    api.onServerStartup?.(addStock);
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onCustomEvent("shop:can-sell", refuseBuyback);
  },
};
