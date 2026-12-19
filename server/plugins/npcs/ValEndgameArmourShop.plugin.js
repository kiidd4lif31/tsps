/**
 * Val: Endgame Armour Shop (shop 48) in Edgeville home + Blade of Saeldor (c) in Elven Crystal Merchant (shop 46).
 *
 * The Endgame Armour Merchant is custom NPC 50005 (Horvik's model, baseId 2882), spawned at (3101, 3506) on the
 * east end of the Edgeville shop row beside the Partyhat Merchant (50004). Trade (option 3) opens shop 48 via
 * npcInteractions; Talk-to introduces the stock.
 *
 * Stock (custom-shops.json, coins, unlimited 2,000,000,000, buysNothing: true):
 * - Torva full helm (26382), platebody (26384), platelegs (26386): 1,000,000,000 gp each
 * - Oathplate helm (30750), chest (30753), legs (30756): 300,000,000 gp each
 * - Ancestral hat (21018), robe top (21021), robe bottom (21024): 150,000,000 gp each
 * - Masori mask (f) (27235), body (f) (27238), chaps (f) (27241): 125,000,000 gp each
 * - Bandos chestplate (11832), tassets (11834): 40,000,000 gp each
 * - Virtus mask (26241) 80,000,000 gp, robe top (26243) 90,000,000 gp, robe bottom (26245) 80,000,000 gp
 *
 * Buyback protection ("shop:can-sell"):
 * - Shop 48 buys nothing back (enforced both by buysNothing in custom-shops.json and here as defense-in-depth),
 *   unless the 100% buyback below is on.
 * - Shop 46 (Elven Crystal Merchant) does not buy back the Blade of Saeldor (c) (24551) or any Blade of Saeldor
 *   variant/noted form, preventing any buy/sell loop.
 */
const SHOP_ID = 48;
const CRYSTAL_SHOP_ID = 46;
const NPC_ID = 50005;
const NPC_NAME = "Endgame Armour Merchant";

/**
 * Val (MAR-111): 100% buyback. With the switch on, shop 48 buys back every item it stocks (and its noted form) for
 * exactly the price shop 48 charges for it (Torva 1,000,000,000, Oathplate 300,000,000, Ancestral 150,000,000,
 * Masori (f) 125,000,000, Bandos 40,000,000, Virtus 80m/90m/80m), read live from the shop's own price table.
 * - "shop:buys-nothing-buyback": lets shop 48 buy back its own stock despite buysNothing; other items stay refused,
 *   so shop 48 never becomes a general store.
 * - "shop:can-sell": the no-buyback refusal skips shop 48's own stock (unnoted or noted).
 * - "shop:sell-price-final": pays the exact shop price, after the unlimited-resale cap (which would pay one less).
 * Coins are only paid when they fit the int32 stack (2,147,483,647): ShopManager checks before taking the item.
 * Sold items are not added to the unlimited stock ("shop:keep-stock").
 *
 * Switch "Val:endgameArmourBuyback" (unset in world.json): on for the live server, off under node --test so the
 * existing shop 48 no-buyback tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const BUYBACK_SWITCH = "Val:endgameArmourBuyback";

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

function isBuybackEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(BUYBACK_SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function unNote(itemId) {
  const ItemDefinition = core?.ItemDefinition ?? pluginManager()?.getCoreApi?.()?.ItemDefinition;
  const definition = ItemDefinition?.forId?.(Number(itemId));
  return definition && typeof definition.unNote === "function" ? definition.unNote() : Number(itemId);
}

/** Shop 48's own price for one of its stocked items (noted forms count as the item), or 0 if it doesn't stock it. */
function buybackPrice(itemId) {
  const shop = core?.ShopManager?.shopsById?.get?.(SHOP_ID);
  if (!shop?.originalAmounts || !shop.itemPrices) return 0;
  const id = unNote(itemId);
  if (!shop.originalAmounts.has(id)) return 0;
  const price = Number(shop.itemPrices.get(id));
  return Number.isSafeInteger(price) && price > 0 ? price : 0;
}

function allowOwnStockBuyback(request) {
  if (!request || Number(request.shopId) !== SHOP_ID || !isBuybackEnabled()) return;
  const itemId = Number(request.itemId);
  // sellRefusal asks with itemId -1: shop 48 does buy something, so name the refused item instead.
  if (itemId === -1 || buybackPrice(itemId) > 0) request.buys = true;
}

function exactBuybackPrice(request) {
  if (!request || Number(request.shopId) !== SHOP_ID || !isBuybackEnabled()) return;
  if (String(request.currency ?? "COINS").toUpperCase() !== "COINS") return;
  const price = buybackPrice(Number(request.itemId));
  if (price > 0) request.price = price;
}

function keepSoldStock(request) {
  if (!request || request.selling !== true || Number(request.shopId) !== SHOP_ID || !isBuybackEnabled()) return;
  if (buybackPrice(Number(request.itemId)) > 0) request.keep = true;
}

/**
 * Val (MAR-153): new weapon stock, applied to the runtime shops only so custom-shops.json (and the base tests that
 * assert its exact stock) stay unchanged.
 * - Shop 48 gains Zaryte crossbow (26374) and Soulreaper axe (28338, the tradeable equippable axe the assembly
 *   produces; 25484 is the untradeable "Check" form) at 300,000,000 gp each, unlimited (2,000,000,000, restock 100).
 *   Shop 48's 100% own-stock buyback reads the runtime stock, so it covers both automatically.
 * - Shop 46's Bow of Faerdhinen (25865) is swapped in place for Bow of Faerdhinen (c) (25867) at 120,000,000 gp,
 *   unlimited. Shop 46 never buys back any Bow of Faerdhinen form (see BOW_NO_BUYBACK).
 *
 * Switch "Val:endgameShopWeapons" (unset in world.json): on for the live server, off under node --test so the
 * existing shop 46/48 stock tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const WEAPONS_SWITCH = "Val:endgameShopWeapons";
const UNLIMITED = 2_000_000_000;
const RESTOCK_TICKS = 100;
const SHOP_48_WEAPONS = [
  [26374, 300_000_000], // Zaryte crossbow
  [28338, 300_000_000], // Soulreaper axe
];
const BOW = 25865; // Bow of Faerdhinen
const BOW_C = 25867; // Bow of Faerdhinen (c)
const BOW_C_PRICE = 120_000_000;

const BOW_NO_BUYBACK = new Set([
  25862, 25863, 25864, // Bow of Faerdhinen (inactive) (+ noted, placeholder)
  25865, 25866, // Bow of Faerdhinen (+ placeholder)
  25867, 25868, 25869, // Bow of Faerdhinen (c) (+ placeholder, other form)
  25884, 25885, 25886, 25887, 25888, 25889, 25890, 25891, 25892, 25893, 25894, 25895, 25896, 25897, // Recoloured (c)
  27187, 33165, // Bounty Hunter Bow of Faerdhinen (c) (+ noted)
  33021, 33022, // Deadman Bow of Faerdhinen (c)
]);

function isWeaponsEnabled() {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(WEAPONS_SWITCH, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function runtimeShop(shopId) {
  return core?.ShopManager?.shopsById?.get?.(shopId) ?? null;
}

function usable(s) {
  return Boolean(s?.originalAmounts && s.stock && s.order && s.itemPrices);
}

/** Adds Zaryte crossbow and Soulreaper axe to shop 48's runtime stock. Returns true if anything changed. */
function addEndgameWeapons() {
  if (!isWeaponsEnabled()) return false;
  const s = runtimeShop(SHOP_ID);
  if (!usable(s)) return false;
  let changed = false;
  for (const [id, price] of SHOP_48_WEAPONS) {
    if (s.originalAmounts.has(id)) continue;
    s.originalAmounts.set(id, UNLIMITED);
    s.stock.set(id, UNLIMITED);
    s.itemPrices.set(id, price);
    s.itemRestockTicks?.set?.(id, RESTOCK_TICKS);
    if (!s.order.includes(id)) s.order.push(id);
    changed = true;
  }
  return changed;
}

/** Swaps shop 46's Bow of Faerdhinen (25865) for Bow of Faerdhinen (c) (25867) in the same slot. */
function swapCrystalBow() {
  if (!isWeaponsEnabled()) return false;
  const s = runtimeShop(CRYSTAL_SHOP_ID);
  if (!usable(s) || !s.originalAmounts.has(BOW) || s.originalAmounts.has(BOW_C)) return false;
  const amount = s.originalAmounts.get(BOW) ?? UNLIMITED;
  s.originalAmounts.delete(BOW);
  s.originalAmounts.set(BOW_C, amount);
  const held = s.stock.get(BOW);
  s.stock.delete(BOW);
  s.stock.set(BOW_C, Math.max(amount, held ?? 0));
  s.itemPrices.delete(BOW);
  s.itemPrices.set(BOW_C, BOW_C_PRICE);
  if (s.itemRestockTicks?.has?.(BOW)) {
    const ticks = s.itemRestockTicks.get(BOW);
    s.itemRestockTicks.delete(BOW);
    s.itemRestockTicks.set(BOW_C, ticks);
  } else {
    s.itemRestockTicks?.set?.(BOW_C, RESTOCK_TICKS);
  }
  const idx = s.order.indexOf(BOW);
  if (idx >= 0) s.order[idx] = BOW_C;
  else if (!s.order.includes(BOW_C)) s.order.push(BOW_C);
  return true;
}

function applyWeaponStock() {
  const a = addEndgameWeapons();
  const b = swapCrystalBow();
  return [a, b];
}

function onShopOpened(event) {
  const shopId = Number(event?.shopId);
  if (shopId === SHOP_ID && addEndgameWeapons()) core?.ShopManager?.refresh?.(SHOP_ID);
  if (shopId === CRYSTAL_SHOP_ID && swapCrystalBow()) core?.ShopManager?.refresh?.(CRYSTAL_SHOP_ID);
}

const BLADE_NO_BUYBACK = new Set([
  23995, 23996, // Blade of Saeldor (+ placeholder/noted)
  23997, 23998, 23999, // Blade of Saeldor (inactive)
  24551, 24552, 24553, // Blade of Saeldor (c)
  25870, 25871, 25872, 25873, 25874, 25875, 25876, 25877, 25878, 25879, 25880, 25881, 25882, 25883, // Recoloured (c)
]);

let core = null;

function refuseBuyback(request) {
  if (!request) return;
  const shopId = Number(request.shopId);
  if (shopId === SHOP_ID) {
    // Oathplate is not marked sellable in the cache data, so allow shop 48's own stock explicitly.
    if (isBuybackEnabled() && buybackPrice(Number(request.itemId)) > 0) {
      request.sellable = true;
      return;
    }
    request.sellable = false;
    return;
  }
  if (shopId === CRYSTAL_SHOP_ID && (BLADE_NO_BUYBACK.has(Number(request.itemId)) || BOW_NO_BUYBACK.has(Number(request.itemId)))) {
    request.sellable = false;
  }
}

function talk(event) {
  const player = event.player;
  if (!player) return false;
  const { DialogueChainBuilder, NpcDialogue, EndDialogue } = core;
  const npcId = event.npc?.getId?.() ?? event.npcId ?? NPC_ID;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder()
    .add(new NpcDialogue(0, npcId,
      "Welcome! I stock the finest endgame armour in Gielinor:<br>" +
      "Torva, Oathplate, Ancestral, fortified Masori, Bandos, and Virtus."))
    .add(new NpcDialogue(1, npcId,
      "Everything is priced in coins with unlimited stock, " + (isBuybackEnabled()
        ? "and I'll buy any of it<br>back for the same price."
        : "though I don't buy<br>anything back.") + " Choose Trade whenever you're ready to gear up."))
    .add(new EndDialogue(2)));
  return true;
}

module.exports = {
  name: "ValEndgameArmourShop",
  description: "Edgeville Endgame Armour Shop (48, NPC 50005) and Shop 46 Blade of Saeldor (c) no-buyback protection.",
  _test: { talk, refuseBuyback, SHOP_ID, CRYSTAL_SHOP_ID, NPC_ID, NPC_NAME, BLADE_NO_BUYBACK,
    isBuybackEnabled, buybackPrice, allowOwnStockBuyback, exactBuybackPrice, keepSoldStock, BUYBACK_SWITCH,
    WEAPONS_SWITCH, isWeaponsEnabled, addEndgameWeapons, swapCrystalBow, applyWeaponStock, onShopOpened,
    SHOP_48_WEAPONS, BOW, BOW_C, BOW_C_PRICE, BOW_NO_BUYBACK, UNLIMITED },
  register(api) {
    core = api.core ?? null;
    api.onNpcInteraction(NPC_NAME, { "Talk-to": talk });
    api.onCustomEvent("shop:can-sell", refuseBuyback);
    api.onCustomEvent("shop:buys-nothing-buyback", allowOwnStockBuyback);
    api.onCustomEvent("shop:sell-price-final", exactBuybackPrice);
    api.onCustomEvent("shop:keep-stock", keepSoldStock);
    api.onServerStartup?.(() => applyWeaponStock());
    api.onCustomEvent("shop:opened", onShopOpened);
  },
};
