/**
 * Val: Vannaka's Edgeville Melee Shop (40, Vannaka 403) buys and sells Barrows and Perilous Moons gear.
 *
 * Selling (custom-shops.json): all 24 undegraded Barrows pieces and all 12 undegraded Perilous Moons pieces at
 * 125% of their value, and the Abyssal tentacle (12006) at 5,000,000; every weapon there, and the new pieces,
 * has unlimited stock (2,000,000,000). A purchase leaves shop 40's own stock as it was ("shop:keep-stock"),
 * so weapons never run down.
 *
 * Buying: shop 40 is not a general store, so it buys only what it stocks. The degraded Barrows pieces
 * (100, 75, 50, 25 and 0/broken, and the noted broken forms) and the degraded (used) and broken Moons pieces
 * (noted too) are listed at 0 in the live shop's own-stock table when shop 40 opens, as the glassblown items
 * are in shop 44 (ValGlassblowingShop), and hidden from display ("shop:stock-visible"). What players sell is
 * paid for but not added to the stock ("shop:keep-stock" with selling).
 * - Barrows: 80% of the undegraded piece's value, whatever its state.
 * - Perilous Moons: 100% of the piece's value, but never less than MOON_FLOOR, which is above the most any
 *   Barrows piece pays (Dharok's platebody and the other 280,000 bodies: 224,000). The helms (103,000), the
 *   Blue Moon spear (100,000) and the Eclipse atlatl (160,000) are raised to the floor; their shop price is
 *   125% of the floor, so selling is always dearer than buying back.
 */
const SHOP_ID = 40;
const UNLIMITED = 2_000_000_000;
const BARROWS_RATE = 0.8;
const MOON_RATE = 1.0;
/** Above the highest Barrows buyback (280,000 x 80% = 224,000), rounded to 50,000. */
const MOON_FLOOR = 250_000;

/** Undegraded Barrows pieces -> cache value. Degraded ids follow: base index i has 4856 + 6i + stage. */
const BARROWS = new Map([
  [4708, 13000], [4710, 85000], [4712, 50000], [4714, 47000],
  [4716, 103000], [4718, 208000], [4720, 280000], [4722, 275000],
  [4724, 103000], [4726, 100000], [4728, 280000], [4730, 275000],
  [4732, 13000], [4734, 160000], [4736, 50000], [4738, 47000],
  [4745, 103000], [4747, 160000], [4749, 280000], [4751, 275000],
  [4753, 103000], [4755, 160000], [4757, 280000], [4759, 275000],
]);
const BARROWS_BASES = [...BARROWS.keys()];

/** Undegraded Perilous Moons pieces -> cache value. */
const MOONS = new Map([
  [29028, 103000], [29022, 290010], [29025, 289910], // Blood Moon helm, chestplate, tassets
  [29019, 103000], [29013, 290010], [29016, 289910], // Blue Moon helm, chestplate, tassets
  [29010, 103000], [29004, 290010], [29007, 289910], // Eclipse Moon helm, chestplate, tassets
  [28997, 290010], [28988, 100000], [29000, 160000], // Dual macuahuitl, Blue Moon spear, Eclipse atlatl
]);
/** Degraded (used, untradeable, with Check) Moons armour -> undegraded piece. */
const MOONS_USED = new Map([
  [29031, 29004], [29033, 29007], [29035, 29010],
  [29037, 29013], [29039, 29016], [29041, 29019],
  [29043, 29022], [29045, 29025], [29047, 29028],
]);
/** Broken Moons armour (noted at id + 1) -> undegraded piece. */
const MOONS_BROKEN = new Map([
  [29049, 29004], [29052, 29007], [29055, 29010],
  [29058, 29013], [29061, 29016], [29064, 29019],
  [29067, 29022], [29070, 29025], [29073, 29028],
]);

/** Any sold id (noted resolved by the caller) -> { kind, base } of the piece it belongs to, or null. */
function classify(itemId) {
  const id = Number(itemId);
  if (BARROWS.has(id)) return { kind: "barrows", base: id, stocked: true };
  if (id >= 4856 && id < 4856 + 6 * BARROWS_BASES.length) {
    const stage = (id - 4856) % 6;
    if (stage === 5) return null; // noted broken: resolved through unNote before
    return { kind: "barrows", base: BARROWS_BASES[Math.floor((id - 4856) / 6)], stocked: false };
  }
  if (MOONS.has(id)) return { kind: "moons", base: id, stocked: true };
  if (MOONS_USED.has(id)) return { kind: "moons", base: MOONS_USED.get(id), stocked: false };
  if (MOONS_BROKEN.has(id)) return { kind: "moons", base: MOONS_BROKEN.get(id), stocked: false };
  return null;
}

let core = null;
function unNote(itemId) {
  try {
    const definition = core?.ItemDefinition?.forId(Number(itemId));
    const unnoted = definition?.unNote?.();
    return Number.isInteger(unnoted) && unnoted > 0 ? unnoted : Number(itemId);
  } catch {
    return Number(itemId);
  }
}
const pieceOf = (itemId) => classify(unNote(itemId));
const inShop = (request) => request && Number(request.shopId) === SHOP_ID;
const coins = (request) => String(request.currency ?? "COINS").toUpperCase() === "COINS";

/** Vannaka's buyback for one of the item, or null when it is not Barrows or Moons gear. */
function buybackPrice(itemId) {
  const piece = pieceOf(itemId);
  if (!piece) return null;
  if (piece.kind === "barrows") return Math.floor(BARROWS.get(piece.base) * BARROWS_RATE);
  return Math.max(Math.floor(MOONS.get(piece.base) * MOON_RATE), MOON_FLOOR);
}

/** Every degraded/broken form (and noted broken form) bought but not sold. */
function buybackOnlyIds() {
  const ids = [];
  for (let i = 0; i < BARROWS_BASES.length; i++) {
    for (let stage = 0; stage < 5; stage++) ids.push(4856 + 6 * i + stage);
    ids.push(4856 + 6 * i + 5); // noted broken
  }
  ids.push(...MOONS_USED.keys(), ...MOONS_BROKEN.keys(), ...[...MOONS_BROKEN.keys()].map((id) => id + 1));
  return ids;
}

let shopsById = null;

/** List the buyback-only forms at 0 in the live shop's own-stock table, so shop 40 buys them. */
function listBuybacks() {
  const shop = shopsById?.get?.(SHOP_ID);
  if (!shop?.originalAmounts) return;
  for (const id of buybackOnlyIds()) {
    if (!shop.originalAmounts.has(id)) shop.originalAmounts.set(id, 0);
  }
}

function hideBuybacks(request) {
  if (!inShop(request)) return;
  const piece = pieceOf(request.itemId);
  if (piece && !piece.stocked) request.visible = false;
}

function buybackSellPrice(request) {
  if (!inShop(request) || !coins(request)) return;
  const price = buybackPrice(request.itemId);
  if (price != null) request.price = price;
}

/** Degraded Barrows 75/50/25 and used Moons armour are not sellable to shops by default; Vannaka takes them. */
function allowGear(request) {
  if (inShop(request) && coins(request) && pieceOf(request.itemId)) request.sellable = true;
}

function keepGearOutOfStock(request) {
  if (!inShop(request)) return;
  if (request.selling === true) {
    if (pieceOf(request.itemId)) request.keep = true;
    return;
  }
  // A purchase: shop 40's own stock (every weapon unlimited) never runs down.
  request.keep = true;
}

module.exports = {
  name: "ValVannakaBarrowsMoons",
  description: "Vannaka's Edgeville Melee Shop (40) sells Barrows and Perilous Moons gear at 125% and the Abyssal tentacle at 5m, unlimited; buys Barrows at 80% and Moons at 100% (floor 250k), never stocking sold gear.",
  _test: {
    classify, pieceOf, buybackPrice, buybackOnlyIds, listBuybacks, hideBuybacks, buybackSellPrice, allowGear,
    keepGearOutOfStock, BARROWS, MOONS, MOONS_USED, MOONS_BROKEN, SHOP_ID, MOON_FLOOR, UNLIMITED,
  },
  register(api) {
    core = api.core ?? null;
    shopsById = core?.ShopManager?.shopsById ?? null;
    api.onCustomEvent("shop:opened", (event) => { if (Number(event?.shopId) === SHOP_ID) listBuybacks(); });
    api.onCustomEvent("shop:stock-visible", hideBuybacks);
    api.onCustomEvent("shop:can-sell", allowGear);
    api.onCustomEvent("shop:sell-price", buybackSellPrice);
    api.onCustomEvent("shop:keep-stock", keepGearOutOfStock);
  },
};
