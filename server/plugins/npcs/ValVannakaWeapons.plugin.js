/**
 * Val (MAR-110): Vannaka's Edgeville Melee Shop (40) sells six more weapons, unlimited stock (2,000,000,000):
 * - Scorching bow (29591), Emberlight (29589) and Purging staff (29594) at 50,000,000 each,
 * - Toxic Staff of the Dead (12904, the charged form) at 12,000,000,
 * - Dragon claws (13652) at 30,000,000 and Burning claws (29577) at 25,000,000.
 * They are added to the live shop's stock, order and price table on the first "shop:opened" of shop 40 (shops are
 * built after plugins load; also at server startup), so custom-shops.json stays as it is and the base shop data tests are untouched.
 *
 * Unlimited charges:
 * - Toxic Staff of the Dead drains 10 Zulrah's scales on entering combat and 10 a minute (ToxicStaffOfTheDead).
 *   That plugin asks "toxic-staff:unlimited-charges"; this one answers unlimited, so the staff never drains, never
 *   runs out (even at 0 stored scales), an uncharged staff (12902) wielded in combat turns charged without scales,
 *   and Check says "unlimited charges". A staff bought from shop 40, and any Toxic staff (charged or uncharged,
 *   12902/14704 too) in the inventory, equipment or bank on login, is made charged and full (11,000).
 * - Emberlight, Scorching bow and Purging staff have no charge mechanic in this server (no charge drain, no
 *   charge requirement, no Check); in OSRS they are not charged either. Nothing to make unlimited.
 *
 * Switch "Val:vannakaWeapons" (unset in world.json): on for the live server, off under node --test so the base
 * shop and Toxic staff tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SHOP_ID = 40;
const SWITCH = "Val:vannakaWeapons";
const UNLIMITED = 2_000_000_000;
const TOXIC_STAFF = 12904;
const TOXIC_STAFF_UNCHARGED = 12902;
const TOXIC_STAFF_DEADMAN = 14704;
const TOXIC_STAFFS = new Set([TOXIC_STAFF, TOXIC_STAFF_UNCHARGED, TOXIC_STAFF_DEADMAN]);
const MAX_TOXIC_CHARGES = 11000;
const TOXIC_CHARGES_KEY = "toxic-staff-charges";

/** [item id, coin price] */
const STOCK = [
  [29591, 50_000_000], // Scorching bow
  [29589, 50_000_000], // Emberlight
  [29594, 50_000_000], // Purging staff
  [TOXIC_STAFF, 12_000_000], // Toxic Staff of the Dead
  [13652, 30_000_000], // Dragon claws
  [29577, 25_000_000], // Burning claws
];

let core = null;
let api = null;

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

function shop() {
  return core?.ShopManager?.shopsById?.get?.(SHOP_ID) ?? null;
}

/** Add the six weapons to the live shop 40 once. */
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

function answerUnlimited(request) {
  if (request && isEnabled()) request.unlimited = true;
}

function makeCharged(item) {
  const id = Number(item.getId?.());
  if (id === TOXIC_STAFF_UNCHARGED) item.setId(TOXIC_STAFF);
  item.setMetaValue?.(TOXIC_CHARGES_KEY, MAX_TOXIC_CHARGES);
}

/** "shop:purchase": a Toxic staff bought from Vannaka comes charged and full. */
function chargeBought(event) {
  if (!event || Number(event.shopId) !== SHOP_ID || Number(event.itemId) !== TOXIC_STAFF || !isEnabled()) return;
  for (const item of event.player?.getInventory?.()?.getItems?.() ?? []) {
    if (item && Number(item.getId?.()) === TOXIC_STAFF) makeCharged(item);
  }
  event.player?.getInventory?.()?.refreshItems?.();
}

function fillOnLogin({ player }) {
  if (!player || !isEnabled()) return;
  const containers = [player.getInventory?.(), player.getEquipment?.()];
  for (let tab = 0; tab < 11; tab++) {
    try { containers.push(player.getBank?.(tab)); } catch { /* no bank */ }
  }
  for (const container of containers) {
    for (const item of container?.getItems?.() ?? []) {
      if (!item || item.getAmount?.() < 1) continue;
      if (TOXIC_STAFFS.has(Number(item.getId?.()))) makeCharged(item);
    }
  }
  player.getInventory?.()?.refreshItems?.();
  player.getEquipment?.()?.refreshItems?.();
}

module.exports = {
  name: "ValVannakaWeapons",
  description: "Vannaka's Edgeville Melee Shop (40) sells the Scorching bow, Emberlight and Purging staff at 50m, the Toxic Staff of the Dead at 12m, Dragon claws at 30m and Burning claws at 25m; the Toxic staff never uses scales (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Vannaka sells the demonbane weapons, claws and Toxic staff; unlimited Toxic staff charges",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Adds the Scorching bow, Emberlight, Purging staff, Toxic Staff of the Dead, Dragon claws and Burning claws to Vannaka's shop and makes the Toxic Staff of the Dead never use scales.",
    },
  },
  _test: { isEnabled, addStock, onShopOpened, answerUnlimited, chargeBought, fillOnLogin, makeCharged, STOCK, SHOP_ID, SWITCH, UNLIMITED },
  register(pluginApi) {
    api = pluginApi;
    core = api.core ?? null;
    api.onServerStartup?.(() => addStock());
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onCustomEvent("toxic-staff:unlimited-charges", answerUnlimited);
    api.onCustomEvent("shop:purchase", chargeBought);
    api.onPlayerLogin?.(fillOnLogin);
  },
};
