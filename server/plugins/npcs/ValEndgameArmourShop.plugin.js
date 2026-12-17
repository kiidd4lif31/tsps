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
 * - Shop 48 buys nothing back (enforced both by buysNothing in custom-shops.json and here as defense-in-depth).
 * - Shop 46 (Elven Crystal Merchant) does not buy back the Blade of Saeldor (c) (24551) or any Blade of Saeldor
 *   variant/noted form, preventing any buy/sell loop.
 */
const SHOP_ID = 48;
const CRYSTAL_SHOP_ID = 46;
const NPC_ID = 50005;
const NPC_NAME = "Endgame Armour Merchant";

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
      "Everything is priced in coins with unlimited stock, though I don't buy<br>" +
      "anything back. Choose Trade whenever you're ready to gear up."))
    .add(new EndDialogue(2)));
  return true;
}

module.exports = {
  name: "ValEndgameArmourShop",
  description: "Edgeville Endgame Armour Shop (48, NPC 50005) and Shop 46 Blade of Saeldor (c) no-buyback protection.",
  _test: { talk, refuseBuyback, SHOP_ID, CRYSTAL_SHOP_ID, NPC_ID, NPC_NAME, BLADE_NO_BUYBACK },
  register(api) {
    core = api.core ?? null;
    api.onNpcInteraction(NPC_NAME, { "Talk-to": talk });
    api.onCustomEvent("shop:can-sell", refuseBuyback);
  },
};
