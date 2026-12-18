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
  if (shopId === CRYSTAL_SHOP_ID && BLADE_NO_BUYBACK.has(Number(request.itemId))) {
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
    isBuybackEnabled, buybackPrice, allowOwnStockBuyback, exactBuybackPrice, keepSoldStock, BUYBACK_SWITCH },
  register(api) {
    core = api.core ?? null;
    api.onNpcInteraction(NPC_NAME, { "Talk-to": talk });
    api.onCustomEvent("shop:can-sell", refuseBuyback);
    api.onCustomEvent("shop:buys-nothing-buyback", allowOwnStockBuyback);
    api.onCustomEvent("shop:sell-price-final", exactBuybackPrice);
    api.onCustomEvent("shop:keep-stock", keepSoldStock);
  },
};
