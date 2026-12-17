/**
 * Val: Vannaka's Edgeville Melee Shop (40, Vannaka 403) buys and sells Barrows and Perilous Moons gear.
 *
 * Selling (custom-shops.json): all 24 undegraded Barrows pieces and all 12 undegraded Perilous Moons pieces at
 * Val's prices, close to real OSRS market prices (Barrows 1,000,000-4,000,000, Moons 5,000,000-12,000,000), and the
 * Abyssal tentacle (12006) at 5,000,000; every weapon there, and the new pieces, has unlimited stock
 * (2,000,000,000). A purchase leaves shop 40's own stock as it was ("shop:keep-stock"), so weapons never run down.
 *
 * Buying: shop 40 is not a general store, so it buys only what it stocks. The degraded Barrows pieces
 * (100, 75, 50, 25 and 0/broken, and the noted broken forms) and the degraded (used) and broken Moons pieces
 * (noted too) are listed at 0 in the live shop's own-stock table when shop 40 opens, as the glassblown items
 * are in shop 44 (ValGlassblowingShop), and hidden from display ("shop:stock-visible"). What players sell is
 * paid for but not added to the stock ("shop:keep-stock" with selling).
 * - Barrows and Perilous Moons: 50% of Vannaka's sell price, whatever the piece's state. Every Moon buyback
 *   (2,500,000-6,000,000) is above the best Barrows buyback (2,000,000).
 *
 * The ::shops Magic Weapon Shop (7) sells Ahrim's staff and the Range Weapon Shop (9) sells Karil's crossbow
 * with unlimited stock at their cache value, far below Vannaka's buyback. They charge Vannaka's sell price for
 * them ("shop:buy-price"), so nobody can buy them cheap there and sell them to Vannaka.
 */
const SHOP_ID = 40;
const UNLIMITED = 2_000_000_000;
/** Buyback: half of Vannaka's sell price. */
const BUYBACK_RATE = 0.5;

/** Undegraded Barrows pieces -> Vannaka's sell price. Degraded ids follow: base index i has 4856 + 6i + stage. */
const BARROWS = new Map([
  [4708, 1000000], [4710, 1000000], [4712, 4000000], [4714, 3500000],
  [4716, 1500000], [4718, 2500000], [4720, 2500000], [4722, 2500000],
  [4724, 1500000], [4726, 2500000], [4728, 1500000], [4730, 1500000],
  [4732, 1000000], [4734, 1500000], [4736, 4000000], [4738, 2500000],
  [4745, 1000000], [4747, 1000000], [4749, 1000000], [4751, 1000000],
  [4753, 1500000], [4755, 1500000], [4757, 1500000], [4759, 2000000],
]);
const BARROWS_BASES = [...BARROWS.keys()];

/** Undegraded Perilous Moons pieces -> Vannaka's sell price. */
const MOONS = new Map([
  [29028, 6000000], [29022, 9000000], [29025, 10000000],
  [29019, 5000000], [29013, 8000000], [29016, 7000000],
  [29010, 5000000], [29004, 8000000], [29007, 7000000],
  [28997, 12000000], [28988, 6000000], [29000, 6000000],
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
  const sell = piece.kind === "barrows" ? BARROWS.get(piece.base) : MOONS.get(piece.base);
  return Math.floor(sell * BUYBACK_RATE);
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

/** ::shops shops that also sell a Barrows weapon cheaply -> [item, Vannaka's sell price]. */
const OTHER_SHOP_PRICES = new Map([[7, [4710, BARROWS.get(4710)]], [9, [4734, BARROWS.get(4734)]]]);

/** `shop:buy-price`: shops 7 and 9 charge Vannaka's price for Ahrim's staff and Karil's crossbow. */
function matchVannakaPrice(request) {
  if (!request || String(request.currency ?? "COINS").toUpperCase() !== "COINS") return;
  const entry = OTHER_SHOP_PRICES.get(Number(request.shopId));
  if (entry && unNote(request.itemId) === entry[0]) request.price = entry[1];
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
  description: "Vannaka's Edgeville Melee Shop (40) sells Barrows and Perilous Moons gear at Val's OSRS-like prices and the Abyssal tentacle at 5m, unlimited; buys the gear back at 50% of its sell price, never stocking sold gear.",
  _test: {
    classify, pieceOf, buybackPrice, buybackOnlyIds, listBuybacks, hideBuybacks, buybackSellPrice, allowGear,
    keepGearOutOfStock, matchVannakaPrice, BARROWS, MOONS, MOONS_USED, MOONS_BROKEN, SHOP_ID, BUYBACK_RATE, UNLIMITED,
  },
  register(api) {
    core = api.core ?? null;
    shopsById = core?.ShopManager?.shopsById ?? null;
    api.onCustomEvent("shop:opened", (event) => { if (Number(event?.shopId) === SHOP_ID) listBuybacks(); });
    api.onCustomEvent("shop:stock-visible", hideBuybacks);
    api.onCustomEvent("shop:can-sell", allowGear);
    api.onCustomEvent("shop:sell-price", buybackSellPrice);
    api.onCustomEvent("shop:keep-stock", keepGearOutOfStock);
    api.onCustomEvent("shop:buy-price", matchVannakaPrice);
  },
};
