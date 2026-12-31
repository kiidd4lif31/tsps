/**
 * Val (MAR-154): skilling shop expansions, Endgame / Untradeables shop additions, and universal NPC drop buyback.
 *
 * Switch "Val:shopExpansionsAndBuyback" (unset in world.json): on for the live server, off under node --test so the
 * existing shop tests keep their behaviour; an explicit world.json / world.local.json boolean wins.
 *
 * Stock (runtime only, so custom-shops.json and the tests that assert its exact stock stay unchanged; unlimited
 * 2,000,000,000, added on server startup and when the shop opens):
 * - Edgeville Skilling Supplies Shop (44, Farmer Bea) and the ::shops Skilling Shop (21) gain smithing bars, the
 *   two-handed felling axes (incl. Crystal felling axe), logs, bow string, headless arrows, arrowtips, dart tips,
 *   darts and raw fish for Cooking. Prices are the Grand Exchange guide price (cache value where there is none),
 *   never below 85% of the cache value, so no new item sells below the 85% buyback.
 * - Endgame Armour Shop (48): Noxious halberd (29796) 50,000,000, Dragon warhammer (13576) 30,000,000, Venator bow
 *   (27610, the charged bow) 100,000,000 - one bought there comes with the full 50,000 ancient essence charges
 *   ("shop:purchase" sets the bow's "venator-bow:charges" metadata) - and Aranea boots (29806) 15,000,000.
 * - Edgeville Untradeables Shop (45): Book of the Dead (25818) 1,000,000, the price of the other god books there.
 *
 * Universal drop buyback:
 * - Every general store pays 85% (buysAt 850) instead of the Wiki's 40%; changePer is kept. The sell-back ladder
 *   below then sets the paid price ("shop:sell-price"), so changePer no longer changes what a sale pays:
 *   reference >= 500,000: reference - 100,000; 10,000 < reference < 500,000: reference - 10,000;
 *   reference <= 10,000: 85% of reference. The reference is the lowest price any coin shop charges for the item,
 *   or the cache value when no coin shop stocks it.
 * - The Edgeville home shops 40-46 buy any item, like a general store (they only bought their own stock before).
 * - A tradeable item is bought even when the cache data carries no "sellable" flag (most newer drops: Eye of Ayak
 *   (uncharged), Aranea boots, Noxious halberd, Voidwaker pieces, ...), and so is a charged, untradeable form of a
 *   tradeable weapon/armour whose tradeable base is itself a shop-sellable item priced the same (Eye of Ayak 31113,
 *   Venator bow 27610, Sanguinesti staff, Tumeken's shadow, Scythe of Vitur, ...), paid as its base. Other
 *   untradeables stay refused.
 * - Existing per-shop no-buyback rules stay (Kodai wand / ancient sceptres in shop 41, Eye of Ayak in shop 45, ...).
 * - No rune is bought by the general stores or the home shops ("This item cannot be sold."): some Magic Shop runes
 *   sell below 85% of value.
 */
const SWITCH = "Val:shopExpansionsAndBuyback";
const UNLIMITED = 2_000_000_000;
const RESTOCK_TICKS = 100;
const BUYBACK_RATE = 850;

const SKILLING_SHOPS = [44, 21];
const HOME_SHOPS = [40, 41, 42, 43, 44, 45, 46];
const UNTRADEABLES_SHOP = 45;

/** Val (MAR-229): Dec 30 new shop items batch (buyback = listed price via listedBuybackPrice). */
const DEC30_SHOP_ADDITIONS = [
  // Armadyl armour set (20M each) in Edgeville Ranged Shop (42) and Range Armor Shop (10)
  [42, [
    [11826, 20_000_000], // Armadyl helmet
    [11828, 20_000_000], // Armadyl chestplate
    [11830, 20_000_000], // Armadyl chainskirt
  ]],
  [10, [
    [11826, 20_000_000],
    [11828, 20_000_000],
    [11830, 20_000_000],
  ]],
  // Fang (35M), Lightbearer (15M), Justiciar (15M each), Keris partisan + all variants (5M each) in Edgeville Melee Shop (40)
  [40, [
    [26219, 35_000_000], // Osmumten's fang
    [25975, 15_000_000], // Lightbearer
    [22326, 15_000_000], // Justiciar faceguard
    [22327, 15_000_000], // Justiciar chestguard
    [22328, 15_000_000], // Justiciar legguards
    [25979, 5_000_000],  // Keris partisan
    [25981, 5_000_000],  // Keris partisan of breaching
    [27287, 5_000_000],  // Keris partisan of corruption
    [27291, 5_000_000],  // Keris partisan of the sun
    [30891, 5_000_000],  // Keris partisan of amascut
  ]],
  // Cooked marlin (32352, Sailing update) in Food Shop (2) and Edgeville Food, Potions & Supplies Shop (43)
  [2, [[32352, 3_500]]],
  [43, [[32352, 3_500]]],
];

const ENDGAME_SHOP = 48;

/** [item id, fixed price or null for guide price] */
const SKILLING_STOCK = [
  // Smithing bars
  [2349, null], [2351, null], [2353, null], [2355, null], [2357, null], [2359, null], [2361, null], [2363, null],
  // Two-handed felling axes (bronze - dragon, crystal)
  [28196, null], [28199, null], [28202, null], [28205, null], [28208, null], [28211, null], [28214, null], [28217, null],
  [28220, 520_000], // Crystal felling axe: untradeable, no guide price; the Crystal axe's 520,000
  // Logs
  [1511, null], [1521, null], [1519, null], [6333, null], [1517, null], [6332, null], [1515, null], [1513, null],
  [19669, null], [10810, null],
  // Fletching supplies
  [1777, null], [53, null],
  [39, null], [40, null], [41, null], [42, null], [43, null], [44, null], [11237, null], [21350, null],
  [819, null], [820, null], [821, null], [822, null], [823, null], [824, null], [11232, null], [25853, null],
  [806, null], [807, null], [808, null], [809, null], [810, null], [811, null], [11230, null], [25849, null],
  // Raw fish for Cooking
  [317, null], [321, null], [327, null], [345, null], [335, null], [331, null], [349, null], [353, null], [341, null],
  [359, null], [363, null], [377, null], [371, null], [10138, null], [7944, null], [3142, null], [383, null],
  [395, null], [389, null], [13439, null], [11934, null],
];

const NOXIOUS_HALBERD = 29796;
const DRAGON_WARHAMMER = 13576;
const VENATOR_BOW = 27610;
const VENATOR_BOW_UNCHARGED = 27612;
const VENATOR_MAX_CHARGES = 50_000;
const VENATOR_CHARGE_KEY = "venator-bow:charges";
const ARANEA_BOOTS = 29806;
const BOOK_OF_THE_DEAD = 25818;
const ENDGAME_STOCK = [
  [NOXIOUS_HALBERD, 50_000_000],
  [DRAGON_WARHAMMER, 30_000_000],
  [VENATOR_BOW, 100_000_000],
  [ARANEA_BOOTS, 15_000_000],
];
const UNTRADEABLES_STOCK = [
  [BOOK_OF_THE_DEAD, 1_000_000],
];

/**
 * Val (t1024u): "Also add tormented bracelet to the shop as well". Tormented bracelet (19544) at 14m, unlimited,
 * in the shops that carry its zenyte counterparts: PK Armor Shop 14 (Amulet of torture, Necklace of anguish, Ring of
 * suffering) and the Edgeville Magic Shop 41 (Melee 40 sells Torture, Ranged 42 sells Anguish).
 */
const TORMENTED_BRACELET = 19544;
const TORMENTED_BRACELET_STOCK = [[TORMENTED_BRACELET, 14_000_000]];
const TORMENTED_BRACELET_SHOPS = [14, 41];

/**
 * Val (t1027u): "Also add zaryte vambraces and conflicting gauntlets to the game in the range and mage shop both
 * being 75m". Zaryte vambraces (26235) in the Edgeville Ranged Shop 42 and Confliction gauntlets (31106) in the
 * Edgeville Magic Shop 41, 75,000,000 each, unlimited. Both are also named price overrides (below), so PK Armor Shop 14,
 * which already sells Zaryte vambraces at its 200,000 cache value, is raised to 75m and neither can be flipped.
 */
const ZARYTE_VAMBRACES = 26235;
const CONFLICTION_GAUNTLETS = 31106;
const ENDGAME_GLOVES_PRICE = 75_000_000;
const ENDGAME_GLOVES_STOCK = [
  [42, [[ZARYTE_VAMBRACES, ENDGAME_GLOVES_PRICE]]],
  [41, [[CONFLICTION_GAUNTLETS, ENDGAME_GLOVES_PRICE]]],
];

/**
 * Val (t1060u): "also lets put dragon fire shield in the game as well as dragon fireward". The uncharged,
 * tradeable Dragonfire shield (11284) in the Edgeville Melee Shop 40 at 3,000,000 and the uncharged, tradeable
 * Dragonfire ward (22003) in the Edgeville Ranged Shop 42 at 11,000,000, unlimited. PK Armor Shop 14 already sells
 * the charged forms (Dragonfire shield 11283, Dragonfire ward 22002) for 2,000,000 coins, and Empty turns a charged
 * shield into its uncharged form, so all four ids are named price overrides (below): shop 14 is raised to the
 * Edgeville price and no charged or uncharged shield sells back above it - 100,000.
 */
const DRAGONFIRE_SHIELD_UNCHARGED = 11284;
const DRAGONFIRE_SHIELD_CHARGED = 11283;
const DRAGONFIRE_WARD_UNCHARGED = 22003;
const DRAGONFIRE_WARD_CHARGED = 22002;
const DRAGONFIRE_SHIELD_PRICE = 3_000_000;
const DRAGONFIRE_WARD_PRICE = 11_000_000;
const DRAGONFIRE_SHIELD_STOCK = [
  [40, [[DRAGONFIRE_SHIELD_UNCHARGED, DRAGONFIRE_SHIELD_PRICE]]],
  [42, [[DRAGONFIRE_WARD_UNCHARGED, DRAGONFIRE_WARD_PRICE]]],
];

/** Every rune (normal, combination, wrath, sunfire, aether): never bought by general stores or home shops. */
const RUNES = new Set([
  554, 555, 556, 557, 558, 559, 560, 561, 562, 563, 564, 565, 566,
  4694, 4695, 4696, 4697, 4698, 4699, 9075, 21880, 28929, 30843,
]);

let core = null;
let applied = false;
const savedPolicies = new Map();
const chargedBases = new Map();
let generalStores = null;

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

function itemDef(itemId) {
  return core?.ItemDefinition?.forId?.(Number(itemId)) ?? null;
}

function unNote(itemId) {
  const d = itemDef(itemId);
  return d && typeof d.unNote === "function" ? d.unNote() : Number(itemId);
}

function runtimeShop(shopId) {
  return core?.ShopManager?.shopsById?.get?.(shopId) ?? null;
}

function usable(s) {
  return Boolean(s?.originalAmounts && s.stock && s.order && s.itemPrices);
}

/** Guide price, else cache value; never below 85% of the cache value. */
function skillingPrice(itemId, fixed) {
  const d = itemDef(itemId);
  const value = Number(d?.getValue?.() ?? 0);
  const guide = Number(d?.getGuidePrice?.() ?? 0);
  const base = fixed ?? (guide > 0 ? guide : value);
  // At least one coin above the 85% buyback, so a purchase can never be sold back without a loss.
  return Math.max(1, base, Math.floor(value * BUYBACK_RATE / 1000) + 1);
}

function addStock(shopId, rows, priceOf) {
  const s = runtimeShop(shopId);
  if (!usable(s)) return false;
  let changed = false;
  for (const [id, fixed] of rows) {
    if (s.originalAmounts.has(id)) continue;
    if (!itemDef(id)) continue;
    s.originalAmounts.set(id, UNLIMITED);
    s.stock.set(id, UNLIMITED);
    s.itemPrices.set(id, priceOf(id, fixed));
    s.itemRestockTicks?.set?.(id, RESTOCK_TICKS);
    if (!s.order.includes(id)) s.order.push(id);
    changed = true;
  }
  return changed;
}

function isGeneralStoreShop(shopId) {
  const s = runtimeShop(shopId);
  const d = s?.definition;
  if (!d) return false;
  if (generalStores && generalStores.has(shopId)) return true;
  const policy = d.getSalesPolicy?.() ?? {};
  if (policy.generalStore != null) return policy.generalStore === true;
  return shopId === 0 || /general store/i.test(String(d.getName?.() ?? ""));
}

function findGeneralStores() {
  const set = new Set();
  for (const [id] of core?.ShopManager?.shopsById ?? []) if (isGeneralStoreShop(id)) set.add(id);
  return set;
}

function setPolicy(shopId, changes) {
  const d = runtimeShop(shopId)?.definition;
  const policy = d?.getSalesPolicy?.();
  if (!policy) return;
  if (!savedPolicies.has(shopId)) savedPolicies.set(shopId, { ...policy });
  Object.assign(policy, changes);
}

/** Charged untradeable forms -> their tradeable, shop-sellable base of the same value. */
function buildChargedBases() {
  chargedBases.clear();
  const byName = new Map();
  const all = [];
  for (let id = 0; id < 40_000; id++) {
    const d = itemDef(id);
    const name = d?.getName?.();
    if (!d || !name || name === "Null" || d.isNoted?.()) continue;
    all.push([id, d, name]);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(d);
  }
  for (const [id, d, name] of all) {
    if (d.isPlayerTradeable?.() !== false || !(Number(d.getValue?.()) > 1)) continue;
    for (const suffix of [" (uncharged)", " (empty)"]) {
      const base = (byName.get(name + suffix) ?? []).find((b) => b.isPlayerTradeable?.() === true
        && Number(b.getValue?.()) === Number(d.getValue?.()));
      if (base) { chargedBases.set(id, base.getId()); break; }
    }
  }
}


/**
 * Val (t988u): Edgeville shop gear should sell back at its Edgeville price minus the ladder discount. Older coin
 * shops stock duplicates of Edgeville items far cheaper (PK Armor Shop 14 sells Primordial boots for 75,000 while
 * shop 45 sells them for 15,000,000), and the anti-flip reference is the lowest coin-shop price. So every coin
 * shop outside Edgeville that stocks an Edgeville item cheaper has its price raised to the Edgeville price
 * (runtime itemPrices only; custom-shops.json is untouched). A lower Edgeville shop price for the same item is
 * raised too, so no coin shop sells it below the canonical (highest) Edgeville price.
 */
const EDGEVILLE_PRICE_SHOPS = [40, 41, 42, 43, 44, 45, 46, 48];
const raisedPrices = new Map(); // shop object -> Map(itemId -> previous itemPrices value or undefined)
let lastSyncSignature = "";

function isCoinShop(s) {
  return String(s?.definition?.getCurrency?.() ?? "").toUpperCase() === "COINS";
}

function effectivePrice(s, id) {
  const override = Number(s.itemPrices?.get?.(id) ?? 0);
  return override > 0 ? override : Number(itemDef(id)?.getValue?.() ?? 0);
}

/** item id -> { price, shopId, conflicts: [[shopId, price]] } from Edgeville coin shops 40-46 and 48. */
function edgevillePriceMap() {
  const map = new Map();
  for (const shopId of EDGEVILLE_PRICE_SHOPS) {
    const s = runtimeShop(shopId);
    if (!s?.originalAmounts || !isCoinShop(s)) continue;
    for (const raw of s.originalAmounts.keys()) {
      const id = Number(raw);
      const base = unNote(id);
      const price = effectivePrice(s, id);
      if (!(price > 0) || price > 2_147_483_647) continue;
      const cur = map.get(base);
      if (!cur) map.set(base, { price, shopId, conflicts: [] });
      else if (price !== cur.price) {
        cur.conflicts.push([shopId, price]);
        if (price > cur.price) { cur.conflicts.push([cur.shopId, cur.price]); cur.price = price; cur.shopId = shopId; }
      }
    }
  }
  return map;
}

/**
 * Val (t997u): named items whose buyback should follow a chosen price (the GE price he named) instead of a cheap
 * older-shop price or the cache value. Every coin shop selling the item below the target is raised to it at runtime,
 * so nobody can buy it cheaper and sell it back for more. Add more named items here later.
 */
const NAMED_PRICE_OVERRIDES = new Map([
  // Zenyte jewellery (all aligned to 14m -> buyback 13,900,000)
  [19550, 14_000_000], // Ring of suffering
  [20655, 14_000_000], // Ring of suffering (r)
  [19710, 14_000_000], // Ring of suffering (i), untradeable, sold by PK Armor Shop 14
  [20657, 14_000_000], // Ring of suffering (ri), aligned from 16m to 14m
  [19544, 14_000_000], // Tormented bracelet
  [19553, 14_000_000], // Amulet of torture, aligned from 16m to 14m
  [19547, 14_000_000], // Necklace of anguish, aligned from 16m to 14m
  [19529, 13_000_000], // Zenyte shard -> buyback 12,900,000
  [19496, 13_000_000], // Uncut zenyte -> buyback 12,900,000
  [19493, 13_000_000], // Zenyte -> buyback 12,900,000
  // Existing named overrides
  [26235, 75_000_000], // Zaryte vambraces (Val t1027u: 75m) -> buyback 74,900,000; PK Armor Shop 14 raised from 200,000
  [31106, 75_000_000], // Confliction gauntlets (Val t1027u: 75m) -> buyback 74,900,000
  [11284, 3_000_000], // Dragonfire shield, uncharged (Val t1060u: 3m) -> buyback 2,900,000
  [11283, 3_000_000], // Dragonfire shield, charged: PK Armor Shop 14 raised from 2,000,000; Empty gives 11284
  [22003, 11_000_000], // Dragonfire ward, uncharged (Val t1060u: 11m) -> buyback 10,900,000
  [22002, 11_000_000], // Dragonfire ward, charged: PK Armor Shop 14 raised from 2,000,000; Empty gives 22003
  [12902, 12_000_000], // Toxic staff (uncharged) (Val t1073u: 12m, Vannaka's 12904 price) -> buyback 11,900,000; noted 12903
  // Chambers of Xeric rare drops
  [21043, 25_000_000], // Kodai insignia (Kodai wand is 30m) -> buyback 24,900,000
  [21034, 13_000_000], // Dexterous prayer scroll -> buyback 12,900,000
  [21079, 3_000_000],  // Arcane prayer scroll -> buyback 2,900,000
  [21000, 8_000_000],  // Twisted buckler -> buyback 7,900,000
  // Gauntlet / Crystal seeds
  [25859, 85_000_000], // Enhanced crystal weapon seed (Bowfa 120m / Blade 100m) -> buyback 84,900,000
  [23956, 5_000_000],  // Crystal armour seed -> buyback 4,900,000
  // Superior slayer
  [20724, 50_000_000], // Imbued heart -> buyback 49,900,000
  // Nex rare drops
  [26376, 150_000_000], // Torva full helm (damaged) -> buyback 149,900,000
  [26378, 130_000_000], // Torva platebody (damaged) -> buyback 129,900,000
  [26380, 80_000_000],  // Torva platelegs (damaged) -> buyback 79,900,000
  [26372, 250_000_000], // Nihil horn (Zaryte crossbow is 300m) -> buyback 249,900,000
  // Doom / Delve
  [31088, 140_000_000], // Avernic treads (Avernic treads max is 250m) -> buyback 139,900,000
  // Corporeal Beast sigils
  [12819, 500_000_000], // Elysian sigil -> buyback 499,900,000
  [12827, 95_000_000],  // Arcane sigil -> buyback 94,900,000
  [12823, 15_000_000],  // Spectral sigil -> buyback 14,900,000
  // Hydra & Cerberus
  [22966, 40_000_000], // Hydra's claw (DHL is 75m) -> buyback 39,900,000
  [13231, 14_000_000], // Primordial crystal (Primordial boots are 15m) -> buyback 13,900,000
  [13229, 100_000],    // Pegasian crystal -> buyback 90,000
  [13227, 2_300_000],  // Eternal crystal -> buyback 2,200,000
  // Muspah, Zulrah, Tormented Demons, Wilderness, Colosseum, Dagannoth Kings, Revenants, Dragons
  [27614, 16_000_000], // Venator shard (Venator bow is 100m for 5 shards) -> buyback 15,900,000
  [12924, 7_000_000],  // Toxic blowpipe (empty) -> buyback 6,900,000
  [12926, 7_000_000],  // Toxic blowpipe (charged; PK Weapon Shop 13 raised to 7m) -> buyback 6,900,000
  [12922, 7_000_000],  // Tanzanite fang -> buyback 6,900,000
  [12932, 2_400_000],  // Magic fang -> buyback 2,300,000
  [12927, 2_400_000],  // Serpentine visage -> buyback 2,300,000
  [29580, 30_000_000], // Tormented synapse (Emberlight/Scorching/Purging are 50m) -> buyback 29,900,000
  [27687, 25_000_000], // Voidwaker gem -> buyback 24,900,000
  [27684, 1_000_000],  // Voidwaker blade -> buyback 900,000
  [27681, 1_000_000],  // Voidwaker hilt -> buyback 900,000
  [28919, 150_000_000], // Tonalztics of Ralos (uncharged) -> buyback 149,900,000
  [28922, 150_000_000], // Tonalztics of Ralos (charged) -> buyback 149,900,000
  [6737, 3_000_000],   // Berserker ring (Ring Shop 16 raised from 10k) -> buyback 2,900,000
  [6733, 2_000_000],   // Archers ring (Ring Shop 16 raised from 10k) -> buyback 1,900,000
  [6731, 600_000],     // Seers ring (Ring Shop 16 raised from 10k) -> buyback 500,000
  [6735, 50_000],      // Warrior ring (Ring Shop 16 raised from 10k) -> buyback 40,000
  [22547, 11_000_000], // Craw's bow (u) -> buyback 10,900,000
  [22542, 3_000_000],  // Viggora's chainmace (u) -> buyback 2,900,000
  [22552, 1_600_000],  // Thammaron's sceptre (u) -> buyback 1,500,000
  [11335, 40_000_000], // Dragon full helm -> buyback 39,900,000
  [22100, 50_000_000], // Dragon metal slice -> buyback 49,900,000
]);

/** Items in NAMED_PRICE_OVERRIDES whose coin-shop listings should be set to the exact target (even if higher). */
const EXACT_PRICE_OVERRIDES = new Set([19553, 19547, 20657]);

function namedOverride(id) {
  const t = NAMED_PRICE_OVERRIDES.get(id);
  return t > 0 ? t : null;
}

/** Raise (or, for EXACT_PRICE_OVERRIDES, align) coin-shop listings of named items to their target price. */
function applyNamedOverrides() {
  const shops = core?.ShopManager?.shopsById;
  if (!shops || NAMED_PRICE_OVERRIDES.size === 0) return 0;
  let changed = 0;
  for (const s of shops.values()) {
    if (!s?.originalAmounts || !s.itemPrices || !isCoinShop(s)) continue;
    for (const raw of s.originalAmounts.keys()) {
      const id = Number(raw);
      const base = unNote(id);
      const target = namedOverride(base);
      if (target == null) continue;
      const current = effectivePrice(s, id);
      const shouldSet = EXACT_PRICE_OVERRIDES.has(base) ? current !== target : (current > 0 && current < target);
      if (shouldSet) {
        let saved = raisedPrices.get(s);
        if (!saved) { saved = new Map(); raisedPrices.set(s, saved); }
        if (!saved.has(id)) saved.set(id, s.itemPrices.has(id) ? s.itemPrices.get(id) : undefined);
        s.itemPrices.set(id, target);
        changed++;
      }
    }
  }
  if (changed > 0) core.ShopManager.lowestUnlimitedPrices = null; cachedLowestCoinPrices = null;
  return changed;
}

function syncEdgevillePrices(force = false) {
  if (!applied || !isEnabled()) return 0;
  applyNamedOverrides();
  const map = edgevillePriceMap();
  // Skip when nothing relevant changed since the last sync.
  const shops = core?.ShopManager?.shopsById;
  if (!shops) return 0;
  // Cheap change check: shop count, total stock entries and the Edgeville prices. Other plugins adding stock later
  // changes one of these; otherwise repeated buy/sell price lookups cost almost nothing.
  let sig = shops.size + "/" + map.size;
  for (const s of shops.values()) sig += ":" + (s.originalAmounts?.size ?? 0);
  for (const v of map.values()) sig += "," + v.price;
  if (!force && sig === lastSyncSignature) { applyNamedOverrides(); return 0; }
  let raised = 0;
  for (const s of shops.values()) {
    if (!s?.originalAmounts || !s.itemPrices || !isCoinShop(s)) continue;
    for (const raw of s.originalAmounts.keys()) {
      const id = Number(raw);
      const base = unNote(id);
      const entry = map.get(base) ?? (chargedBases.has(base) ? map.get(chargedBases.get(base)) : undefined);
      if (!entry) continue;
      const current = effectivePrice(s, id);
      if (current > 0 && current < entry.price) {
        let saved = raisedPrices.get(s);
        if (!saved) { saved = new Map(); raisedPrices.set(s, saved); }
        if (!saved.has(id)) saved.set(id, s.itemPrices.has(id) ? s.itemPrices.get(id) : undefined);
        s.itemPrices.set(id, entry.price);
        raised++;
      }
    }
  }
  if (raised > 0) core.ShopManager.lowestUnlimitedPrices = null; cachedLowestCoinPrices = null;
  // Raising only sets prices, never adds stock, so the signature computed above stays valid.
  lastSyncSignature = sig;
  applyNamedOverrides();
  return raised;
}

function restoreRaisedPrices() {
  for (const [s, saved] of raisedPrices) {
    for (const [id, prev] of saved) {
      if (prev === undefined) s.itemPrices.delete(id); else s.itemPrices.set(id, prev);
    }
  }
  raisedPrices.clear();
  lastSyncSignature = "";
  if (core?.ShopManager) core.ShopManager.lowestUnlimitedPrices = null; cachedLowestCoinPrices = null;
}

function apply() {
  if (!core?.ShopManager?.shopsById || core.ShopManager.shopsById.size === 0) return false;
  const enabled = isEnabled();
  if (enabled === applied) return false;
  if (enabled) {
    generalStores = null;
    generalStores = findGeneralStores();
    for (const id of generalStores) setPolicy(id, { buysAt: BUYBACK_RATE });
    for (const id of HOME_SHOPS) setPolicy(id, { generalStore: true, buysAt: BUYBACK_RATE });
    for (const id of SKILLING_SHOPS) addStock(id, SKILLING_STOCK, skillingPrice);
    addStock(ENDGAME_SHOP, ENDGAME_STOCK, (_, fixed) => fixed);
    addStock(UNTRADEABLES_SHOP, UNTRADEABLES_STOCK, (_, fixed) => fixed);
    for (const id of TORMENTED_BRACELET_SHOPS) addStock(id, TORMENTED_BRACELET_STOCK, (_, fixed) => fixed);
    for (const [shopId, rows] of ENDGAME_GLOVES_STOCK) addStock(shopId, rows, (_, fixed) => fixed);
    for (const [shopId, rows] of DRAGONFIRE_SHIELD_STOCK) addStock(shopId, rows, (_, fixed) => fixed);
    for (const [shopId, rows] of DEC30_SHOP_ADDITIONS) addStock(shopId, rows, (_, fixed) => fixed);
    buildChargedBases();
    core.ShopManager.lowestUnlimitedPrices = null; cachedLowestCoinPrices = null;
    applied = true;
    syncEdgevillePrices(true);
  } else {
    for (const [shopId, saved] of savedPolicies) {
      const policy = runtimeShop(shopId)?.definition?.getSalesPolicy?.();
      if (!policy) continue;
      for (const key of Object.keys(policy)) delete policy[key];
      Object.assign(policy, saved);
    }
    savedPolicies.clear();
    applied = false;
    restoreRaisedPrices();
  }
  return true;
}

function onShopOpened(event) {
  const wasApplied = applied;
  apply();
  const shopId = Number(event?.shopId);
  if (!wasApplied && applied && (SKILLING_SHOPS.includes(shopId) || shopId === ENDGAME_SHOP || shopId === UNTRADEABLES_SHOP)) {
    core?.ShopManager?.refresh?.(shopId);
  } else if (applied && isEnabled()) {
    // Other plugins add stock when their shop opens; make sure ours is there too.
    let changed = false;
    if (SKILLING_SHOPS.includes(shopId)) changed = addStock(shopId, SKILLING_STOCK, skillingPrice);
    if (shopId === ENDGAME_SHOP) changed = addStock(shopId, ENDGAME_STOCK, (_, fixed) => fixed);
    if (shopId === UNTRADEABLES_SHOP) changed = addStock(shopId, UNTRADEABLES_STOCK, (_, fixed) => fixed);
    if (TORMENTED_BRACELET_SHOPS.includes(shopId)) changed = addStock(shopId, TORMENTED_BRACELET_STOCK, (_, fixed) => fixed) || changed;
    for (const [glovesShop, rows] of ENDGAME_GLOVES_STOCK) {
      if (glovesShop === shopId) changed = addStock(shopId, rows, (_, fixed) => fixed) || changed;
    }
    for (const [dfsShop, rows] of DRAGONFIRE_SHIELD_STOCK) {
      if (dfsShop === shopId) changed = addStock(shopId, rows, (_, fixed) => fixed) || changed;
    }
    for (const [addShop, rows] of DEC30_SHOP_ADDITIONS) {
      if (addShop === shopId) changed = addStock(shopId, rows, (_, fixed) => fixed) || changed;
    }
    syncEdgevillePrices(false);
    if (changed) {
      core.ShopManager.lowestUnlimitedPrices = null; cachedLowestCoinPrices = null;
      core?.ShopManager?.refresh?.(shopId);
    }
  }
}

function isBuybackShop(shopId) {
  return HOME_SHOPS.includes(shopId) || Boolean(generalStores?.has(shopId)) || isGeneralStoreShop(shopId);
}

/** "shop:can-sell": tradeable drops without the sellable flag, and charged forms of tradeable gear, are bought. */
function allowDropBuyback(request) {
  if (!request || !isEnabled()) return;
  apply();
  const shopId = Number(request.shopId);
  if (!isBuybackShop(shopId)) return;
  const id = unNote(Number(request.itemId));
  // The shop would already take it by default (cache-sellable, or its own stock in a specialist shop) only if no
  // earlier plugin refused it: an explicit no-buyback rule (anti-flip) stays in force.
  if (request.sellable !== true && defaultSellable(shopId, Number(request.itemId))) return;
  // Another plugin's explicit no-buyback rule for this shop (anti-flip) stays in force.
  if (request.sellable !== true && refusedByShopRule(shopId, id, Number(request.itemId))) return;
  if (request.sellable === true) return;
  const d = itemDef(id);
  if (!d) return;
  if (d.isPlayerTradeable?.() === true) {
    // Keep another plugin's explicit refusal of its own stock (anti-flip rules) in place.
    if (refusedByShopRule(shopId, id, Number(request.itemId))) return;
    request.sellable = true;
    return;
  }
  if (chargedBases.has(id) && !refusedByShopRule(shopId, id, Number(request.itemId))) request.sellable = true;
}

/**
 * Last "shop:can-sell" pass (runs after every other plugin's rule): Edgeville shop gear gets a buy back.
 * - Untradeable Edgeville combat gear (EDGEVILLE_UNTRADEABLE_GEAR) becomes sellable.
 * - Tradeable items stocked in Edgeville shops 40-48 that another plugin refused at this shop only because of
 *   the old 85% buyback (Dragon hunter lance/crossbow/wand, Armadyl crossbow, Kodai wand, ancient sceptres,
 *   leaf-bladed weapons, Sunfire fanatic, Burning claws, prim/pegasian/eternal boots at shop 45, ...) become
 *   sellable: the ladder price is based on the lowest coin-shop price, so it is always below that price.
 * Only shops that already buy items for coins are touched (shop 48 keeps its own rules).
 */
function allowEdgevilleGearBuyback(request) {
  if (!request || !isEnabled()) return;
  const shopId = Number(request.shopId);
  if (!isBuybackShop(shopId)) return;
  if (!buysForCoins(shopId)) return;
  const id = unNote(Number(request.itemId));
  if (PARTYHATS.has(id)) {
    // Partyhats are only bought by the Partyhat Shop for tokens; never sold to a coin shop for 0.
    request.sellable = false;
    return;
  }
  if (RUNES.has(id)) {
    // Val (t993u): runes sell back too, on the ladder, below the cheapest coin rune shop.
    if (request.sellable !== true && runeReference(id) > 0) request.sellable = true;
    return;
  }
  if (request.sellable !== true && stockedInEdgeville(id) && referencePrice(id) > 0) {
    // Val (t993u): every item sold by the Edgeville shops, untradeable reward/quest/tool items included.
    request.sellable = true;
    return;
  }
  if (request.sellable === true) return;
  if (EDGEVILLE_UNTRADEABLE_GEAR.has(id)) {
    request.sellable = true;
    return;
  }
  const d = itemDef(id);
  if (!d || d.isPlayerTradeable?.() !== true) return;
  if (stockedInEdgeville(id)) request.sellable = true;
}

function buysForCoins(shopId) {
  const s = runtimeShop(shopId);
  if (!s) return false;
  if (String(s.definition?.getCurrency?.() ?? "").toUpperCase() !== "COINS") return false;
  return s.definition?.getSalesPolicy?.()?.buysNothing !== true;
}

/**
 * Untradeable combat gear sold for coins in Edgeville shops 40-48. Shops only buy tradeable items by default,
 * so these could not be sold back anywhere. They are bought by the buyback shops (general stores and the
 * Edgeville home shops) at the sell-back ladder price of the lowest coin-shop price, which is never above the
 * Edgeville price, so no flip is possible. Noted forms are included through unNote().
 * Left out on purpose: reward/quest/minigame untradeables that shop 45 also sells (Fire/Infernal cape,
 * Dizana's quiver, imbued god capes, Void, Fighter torso, god books, RFD gloves, Ava's devices, quest items,
 * tools such as the infernal pickaxe, bonecrusher, ash sanctifier, divine rune pouch, overloads).
 */
const EDGEVILLE_UNTRADEABLE_GEAR = new Set([
  29589, // Emberlight (shop 40, 50m)
  29591, // Scorching bow (shop 40, 50m)
  29594, // Purging staff (shop 40, 50m)
  12006, 12007, 12008, // Abyssal tentacle (shop 40, 5m)
  20657, 20659, // Ring of suffering (ri) (shop 40, 16m)
  20655, // Ring of suffering (r)
  19710, // Ring of suffering (i), named GE buyback
  25867, 25869, // Bow of Faerdhinen (c) (shop 46, 120m)
  25865, // Bow of Faerdhinen
  25884, 25886, 25888, 25890, 25892, 25894, 25896, // Recoloured Bow of Faerdhinen (c)
  23987, // Crystal halberd (shop 46, 60m)
  23971, 23973, // Crystal helm (shop 46, 10m)
  23975, 23977, // Crystal body (shop 46, 40m)
  23979, 23981, // Crystal legs (shop 46, 30m)
  24551, 24553, // Blade of Saeldor (c) (shop 46, 100m)
  31097, 31099, // Avernic treads (max) (shop 45, 250m)
  24271, 24273, // Neitiznot faceguard (shop 45, 15m)
  11865, // Slayer helmet (i) (shop 45, 35m)
  28260, 28262, 28264, 28266, // Ancient sceptres (shop 41, 15m)
  27251, 27253, // Elidinis' ward (f) (shop 41, 25m)
  12954, // Dragon defender (shop 40, 150k)
  25979, 25981, 27287, 27291, 30891, // Keris partisan & all variants (shop 40, 5m)
]);

/** Edgeville coin shops whose stock "every item should have a buy back" covers. */
const EDGEVILLE_COIN_SHOPS = [40, 41, 42, 43, 44, 45, 46, 48];

let edgevilleStockCache = null;
let edgevilleStockCheckedAt = 0;
/** True when any Edgeville coin shop 40-48 stocks the item (cached briefly; stock is added at runtime). */
function stockedInEdgeville(id) {
  let sig = "";
  for (const shopId of EDGEVILLE_COIN_SHOPS) sig += (runtimeShop(shopId)?.originalAmounts?.size ?? 0) + ",";
  if (!edgevilleStockCache || sig !== edgevilleStockCheckedAt) {
    edgevilleStockCheckedAt = sig;
    const set = new Set();
    for (const shopId of EDGEVILLE_COIN_SHOPS) {
      const s = runtimeShop(shopId);
      if (!s?.originalAmounts) continue;
      for (const stocked of s.originalAmounts.keys()) set.add(unNote(Number(stocked)));
    }
    edgevilleStockCache = set;
  }
  return edgevilleStockCache.has(id);
}

/**
 * Per-shop no-buyback rules other plugins enforce (they set sellable = false on "shop:can-sell"). Asked by
 * re-running nothing: the rules are listed here by shop so an explicit refusal is not undone.
 */
const SHOP_REFUSALS = new Map([
  [41, new Set([21006, 21007, 21008, 25489, 25490, 25491, 25492, 28238, 28239, 28240, 28241, 28242, 28243, 28244, 28245,
    28260, 28261, 28262, 28263, 28264, 28265, 28266, 28267, 28473, 28474, 28475, 28476])],
  [45, new Set([31113, 31115, 31116, 12018, 18816, 25278, 25279, 26782, 27140])],
]);

/** Mirrors ShopManager.canSell's starting value: own stock of a specialist shop, or the cache "sellable" flag. */
function defaultSellable(shopId, rawId) {
  if (itemDef(rawId)?.isSellable?.() === true) return true;
  const s = runtimeShop(shopId);
  const buysAt = Number(s?.definition?.getSalesPolicy?.()?.buysAt ?? 0);
  return buysAt > 0 && Boolean(s?.originalAmounts?.has?.(unNote(rawId)));
}

function refusedByShopRule(shopId, id, rawId) {
  const set = SHOP_REFUSALS.get(shopId);
  return Boolean(set && (set.has(id) || set.has(rawId)));
}

/**
 * Sell-back ladder (Val): reference price >= 500,000 pays reference - 100,000; above 10,000 and below
 * 500,000 pays reference - 10,000; 10,000 or less keeps the 85% rate.
 */
function ladderSellPrice(reference) {
  if (!(reference > 0)) return 0;
  if (reference >= 500_000) return Math.max(1, reference - 100_000);
  if (reference > 10_000) return Math.max(1, reference - 10_000);
  return Math.floor(reference * BUYBACK_RATE / 1000);
}

/**
 * Lowest price any coin shop charges for the item (its stock price, or the cache value where the shop has no
 * price of its own), or null when no coin shop stocks it. Limited stock counts too, so a cheap limited shop
 * can never be a source for a higher buyback.
 */
function lowestShopBuyPrice(itemId) {
  const shops = core?.ShopManager?.shopsById;
  if (!shops) return null;
  let lowest = null;
  for (const s of shops.values()) {
    if (String(s?.definition?.getCurrency?.() ?? "").toUpperCase() !== "COINS") continue;
    if (!s.originalAmounts?.has?.(itemId)) continue;
    const override = Number(s.itemPrices?.get?.(itemId) ?? 0);
    const price = override > 0 ? override : Number(itemDef(itemId)?.getValue?.() ?? 0);
    if (price > 0) lowest = lowest == null ? price : Math.min(lowest, price);
  }
  return lowest;
}

/**
 * Reference price: the lowest coin-shop buy price when any coin shop stocks the item (never above it, so an
 * item bought in the cheapest shop can never be sold back for more), else the cache value.
 */
/** Runes: the lowest coin-shop price (Edgeville-synced), else the cache value. */
function runeReference(id) {
  const lowest = lowestShopBuyPrice(id);
  if (lowest != null) return lowest;
  return Number(itemDef(id)?.getValue?.() ?? 0);
}

function referencePrice(itemId) {
  // The item itself plus any charged form paid as it (e.g. Venator bow 27610 is stocked, its uncharged base 27612 is not).
  let lowest = lowestShopBuyPrice(itemId);
  for (const [charged, base] of chargedBases) {
    if (base !== itemId) continue;
    const p = lowestShopBuyPrice(charged);
    if (p != null) lowest = lowest == null ? p : Math.min(lowest, p);
  }
  const named = namedOverride(itemId);
  if (named != null) return lowest == null ? named : Math.max(lowest, named);
  if (lowest != null) return lowest;
  return Number(itemDef(itemId)?.getValue?.() ?? 0);
}

/**
 * "shop:sell-price": buyback shops pay the sell-back ladder price of the item (a charged form is priced as its
 * tradeable base). Runs before the unlimited-resale cap, which still applies afterwards.
 */
const ZULRAH_SCALES = 12934;
function chargedFormPrice(request) {
  if (!request || !isEnabled()) return;
  // Zulrah's scales (12934) keep ValZulrahScalesBuyback's flat 2,500 coins (set earlier on "shop:sell-price").
  // The Herblore Shop (50) sells them unlimited at 2,501, so the unlimited-resale cap still allows 2,500.
  if (unNote(Number(request.itemId)) === ZULRAH_SCALES) return;
  const shopId = Number(request.shopId);
  if (!isBuybackShop(shopId)) return;
  const id = unNote(Number(request.itemId));
  if (RUNES.has(id)) {
    const runePrice = ladderSellPrice(runeReference(id));
    if (runePrice > 0) request.price = runePrice;
    return;
  }
  if (EDGEVILLE_UNTRADEABLE_GEAR.has(id) || stockedInEdgeville(id)) {

    // Untradeable gear has no tradeable base: price it as itself (lowest coin-shop price, else cache value).
    const gearPrice = ladderSellPrice(referencePrice(id));
    if (gearPrice > 0) request.price = gearPrice;
    return;
  }
  const base = chargedBases.get(id) ?? id;
  const price = sellPriceOfBase(shopId, base, request.player);
  if (price > 0) request.price = price;
}

function sellPriceOfBase(shopId, base, player) {
  return ladderSellPrice(referencePrice(base));
}

/** "shop:purchase": a Venator bow bought from the Endgame shop comes with full charges. */
function chargeVenatorBow(event) {
  if (!event || !isEnabled() || Number(event.shopId) !== ENDGAME_SHOP || Number(event.itemId) !== VENATOR_BOW) return;
  const items = event.player?.getInventory?.()?.getItems?.() ?? [];
  for (const item of items) {
    if (!item || item.getId?.() !== VENATOR_BOW) continue;
    if (Number(item.getMetaValue?.(VENATOR_CHARGE_KEY) ?? 0) >= VENATOR_MAX_CHARGES) continue;
    item.setMetaValue?.(VENATOR_CHARGE_KEY, VENATOR_MAX_CHARGES);
  }
  event.player?.getInventory?.()?.refreshItems?.();
}

/**
 * Val (t991u): the Partyhat Shop (47) buys its six partyhats back in Platinum tokens at its price - 100,000 tokens
 * (3m -> 2.9m tokens). It only buys partyhats, and no other shop buys them for coins in a way that could flip.
 */
const { THIRD_AGE_SHOP_PRICES, THIRD_AGE_IDS } = require("../treasuretrails/ValClueUpgrades.plugin");
const PARTYHAT_SHOP = 47;
const PARTYHATS = new Set([1038, 1040, 1042, 1044, 1046, 1048, ...THIRD_AGE_IDS]);

function partyhatBuyback(request) {
  if (!request || !isEnabled() || Number(request.shopId) !== PARTYHAT_SHOP) return;
  const id = Number(request.itemId);
  if (id === -1 || PARTYHATS.has(unNote(id))) request.buys = true;
}


/**
 * Val (MAR-228): every shop buys back items it (or any coin shop) sells at the listed price.
 * - Coin shops: lowest listed price across all coin shops (including charged/uncharged pairs),
 *   so an item can never be bought cheap in one shop and sold for more in another. If no coin shop
 *   stocks it directly, a named override (e.g. Toxic staff uncharged 12902 -> 12m) applies.
 * - Non-coin shops (except Partyhat Shop 47 which keeps price - 100 tokens): pay their own listed price
 *   when buying back their own stock.
 * - Zulrah's scales (12934) keep their flat 2,500 gp buyback.
 */
let cachedLowestCoinPrices = null;
let cachedLowestCoinSig = "";
function buildLowestCoinPriceMap() {
  const shops = core?.ShopManager?.shopsById;
  if (!shops) return new Map();
  let sig = String(shops.size);
  for (const s of shops.values()) sig += ":" + (s.originalAmounts?.size ?? 0) + "/" + (s.itemPrices?.size ?? 0);
  const ref = core.ShopManager.lowestUnlimitedPrices;
  if (cachedLowestCoinPrices && ref && cachedLowestCoinSig === sig) return cachedLowestCoinPrices;
  const map = new Map();
  for (const s of shops.values()) {
    if (String(s?.definition?.getCurrency?.() ?? "").toUpperCase() !== "COINS") continue;
    if (!s.originalAmounts) continue;
    for (const raw of s.originalAmounts.keys()) {
      const itemId = Number(raw);
      const override = Number(s.itemPrices?.get?.(itemId) ?? 0);
      const price = override > 0 ? override : Number(itemDef(itemId)?.getValue?.() ?? 0);
      if (!(price > 0)) continue;
      const prev = map.get(itemId);
      if (prev === undefined || price < prev) map.set(itemId, price);
    }
  }
  // Propagate lowest price across charged <-> base pairs
  for (const [charged, base] of chargedBases) {
    const cp = map.get(charged);
    const bp = map.get(base);
    const low = cp != null && bp != null ? Math.min(cp, bp) : (cp ?? bp);
    if (low != null) {
      if (cp == null || low < cp) map.set(charged, low);
      if (bp == null || low < bp) map.set(base, low);
    }
  }
  if (ref) {
    cachedLowestCoinPrices = map;
    cachedLowestCoinSig = sig;
  }
  return map;
}

function lowestCoinShopPriceForBuyback(id) {
  return buildLowestCoinPriceMap().get(id) ?? null;
}

function listedBuybackPrice(request) {
  if (!request || !isEnabled()) return;
  const shopId = Number(request.shopId);
  if (shopId === PARTYHAT_SHOP) return; // Partyhat Shop keeps price - 100 tokens
  const id = unNote(Number(request.itemId));
  if (id === ZULRAH_SCALES) return;
  if (PARTYHATS.has(id)) return;
  const currency = String(request.currency ?? "").toUpperCase();
  if (currency === "COINS") {
    const lowest = lowestCoinShopPriceForBuyback(id);
    if (lowest != null && lowest > 0) {
      request.price = lowest;
      return;
    }
    const base = chargedBases.get(id) ?? id;
    const named = namedOverride(id) ?? (base !== id ? namedOverride(base) : null);
    if (named != null && named > 0) {
      request.price = named;
    }
    return;
  }
  // Non-coin specialist shops that buy back their own stock (e.g. Blood Money shops 13/14/27)
  const s = runtimeShop(shopId);
  if (s?.originalAmounts?.has?.(id)) {
    const override = Number(s.itemPrices?.get?.(id) ?? 0);
    const listed = override > 0 ? override : Number(itemDef(id)?.getValue?.() ?? 0);
    if (listed > 0) request.price = listed;
  }
}

function thirdAgeOnlyPartyhatShop(request) {
  if (!request || !isEnabled() || Number(request.shopId) === PARTYHAT_SHOP) return;
  if (THIRD_AGE_IDS.has(unNote(Number(request.itemId))) &&
      require("../treasuretrails/ValClueUpgrades.plugin").isEnabled()) {
    request.sellable = false;
  }
}

function partyhatSellPrice(request) {
  if (!request || !isEnabled() || Number(request.shopId) !== PARTYHAT_SHOP) return;
  const id = unNote(Number(request.itemId));
  if (!PARTYHATS.has(id)) return;
  const s = runtimeShop(PARTYHAT_SHOP);
  const price = Number(s?.itemPrices?.get?.(id) ?? 0);
  // 1 Platinum token = 1,000 gp, so the 100k gp fee is 100 tokens.
  if (price > 0) request.price = Math.max(1, price - 100);
}

/** Asks the bow its charges the way a player does (Check). */
function venatorCharges(item) {
  return Number(item?.getMetaValue?.(VENATOR_CHARGE_KEY) ?? 0);
}

module.exports = {
  name: "ValShopExpansionsAndBuyback",
  description: "Skilling shop bars/axes/logs/fletching/raw fish, Endgame shop weapons and Aranea boots, Book of the Dead, and universal drop buyback (Val): reference price minus 100,000 from 500,000 up, minus 10,000 above 10,000, 85% at 10,000 or less.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Shop expansions and universal drop buyback",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds skilling supplies to shops 44/21, weapons and Aranea boots to shop 48, Book of the Dead to shop 45, and lets general stores and Edgeville home shops buy tradeable drops (no runes) for the lowest shop buy price (cache value if no shop stocks it) minus 100,000 from 500,000 up, minus 10,000 above 10,000, or 85% at 10,000 or less.",
    },
  },
  register(api) {
    core = api.core ?? null;
    api.onServerStartup?.(() => apply());
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onCustomEvent("shop:can-sell", allowDropBuyback);
    api.onCustomEvent("shop:can-sell", allowEdgevilleGearBuyback);
    api.onCustomEvent("shop:can-sell", thirdAgeOnlyPartyhatShop);
    api.onCustomEvent("shop:sell-price", chargedFormPrice);
    api.onCustomEvent("shop:purchase", chargeVenatorBow);
    api.onCustomEvent("shop:buys-nothing-buyback", partyhatBuyback);
    api.onCustomEvent("shop:buys-back", partyhatBuyback);
    api.onCustomEvent("shop:sell-price-final", listedBuybackPrice);
    api.onCustomEvent("shop:sell-price-final", partyhatSellPrice);
  },
};

module.exports._test = {
  SWITCH, isEnabled, apply, onShopOpened, allowDropBuyback, chargedFormPrice, chargeVenatorBow, skillingPrice,
  SKILLING_STOCK, SKILLING_SHOPS, HOME_SHOPS, ENDGAME_STOCK, UNTRADEABLES_STOCK, TORMENTED_BRACELET, TORMENTED_BRACELET_SHOPS, ZARYTE_VAMBRACES, CONFLICTION_GAUNTLETS, ENDGAME_GLOVES_STOCK, DRAGONFIRE_SHIELD_STOCK, DRAGONFIRE_SHIELD_UNCHARGED, DRAGONFIRE_SHIELD_CHARGED, DRAGONFIRE_WARD_UNCHARGED, DRAGONFIRE_WARD_CHARGED, DRAGONFIRE_SHIELD_PRICE, DRAGONFIRE_WARD_PRICE, RUNES, chargedBases, venatorCharges,
  ENDGAME_SHOP, UNTRADEABLES_SHOP, VENATOR_BOW, VENATOR_BOW_UNCHARGED, VENATOR_CHARGE_KEY, VENATOR_MAX_CHARGES,
  NOXIOUS_HALBERD, DRAGON_WARHAMMER, ARANEA_BOOTS, BOOK_OF_THE_DEAD, isBuybackShop, buildChargedBases,
  EDGEVILLE_UNTRADEABLE_GEAR, allowEdgevilleGearBuyback, stockedInEdgeville,
  syncEdgevillePrices, edgevillePriceMap, raisedPrices, EDGEVILLE_PRICE_SHOPS, NAMED_PRICE_OVERRIDES, applyNamedOverrides,
  get applied() { return applied; },
};
Object.assign(module.exports._test, { DEC30_SHOP_ADDITIONS,  ladderSellPrice, lowestShopBuyPrice, lowestCoinShopPriceForBuyback, listedBuybackPrice, referencePrice, sellPriceOfBase });
