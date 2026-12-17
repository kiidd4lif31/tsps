/**
 * Val: the Partyhat flex shop (shop 47, "Partyhat Shop") in the Edgeville home, priced in Platinum tokens
 * (13204, 1 token = 1,000 coins): Green, Yellow and Purple partyhats 3,000,000 tokens (3b), Red and White
 * 4,000,000 (4b), Blue 5,000,000 (5b). All six are stocked unlimited and the shop buys nothing back
 * (buysNothing in custom-shops.json), so there is no buy/sell loop.
 *
 * Platinum token is registered as an item shop currency here, so the shop takes tokens from the inventory
 * like the tokkul or mark of grace shops take theirs. Players get tokens by using coins on a bank booth.
 *
 * The Partyhat Merchant is custom NPC 50004 (Party Pete's model, named "Partyhat Merchant" so the Party Pete
 * in the Party Room keeps his own talk), spawned at (3100, 3506), the east end of the Edgeville shop row.
 * Trade (option 3) opens shop 47 through npcInteractions; Talk-to explains the prices and platinum tokens.
 */
const PLATINUM_TOKEN = 13204;
const CURRENCY_KEY = "PLATINUM TOKEN";
const SHOP_ID = 47;
const NPC_ID = 50004;
const NPC_NAME = "Partyhat Merchant";

const PRICES = [
  ["Green partyhat", 1044, 3000000],
  ["Yellow partyhat", 1040, 3000000],
  ["Purple partyhat", 1046, 3000000],
  ["Red partyhat", 1038, 4000000],
  ["White partyhat", 1048, 4000000],
  ["Blue partyhat", 1042, 5000000],
];

let core = null;

function tokens(amount) {
  return Number(amount).toLocaleString("en-US");
}

function talk(event) {
  const player = event.player;
  if (!player) return false;
  const { DialogueChainBuilder, NpcDialogue, EndDialogue } = core;
  const npcId = event.npc?.getId?.() ?? event.npcId ?? NPC_ID;
  player.getDialogueManager().startDialogues(new DialogueChainBuilder()
    .add(new NpcDialogue(0, npcId,
      "Welcome! I sell the finest partyhats, and I only take Platinum tokens.<br>" +
      `Green, Yellow and Purple cost ${tokens(3000000)} tokens each, Red and White ${tokens(4000000)}, and Blue ${tokens(5000000)}.`))
    .add(new NpcDialogue(1, npcId,
      "Each Platinum token is worth 1,000 coins. Use your coins on a bank booth<br>" +
      "to exchange them for Platinum tokens, then bring them to me and choose Trade."))
    .add(new EndDialogue(2)));
  return true;
}

module.exports = {
  name: "ValPartyhatShop",
  description: "Edgeville Partyhat Shop (47): the Partyhat Merchant (50004) sells the six partyhats for 3m-5m Platinum tokens, with no buyback.",
  _test: { talk, PLATINUM_TOKEN, CURRENCY_KEY, SHOP_ID, NPC_ID, NPC_NAME, PRICES },
  register(api) {
    core = api.core ?? null;
    api.registerItemShopCurrency?.(PLATINUM_TOKEN, {
      name: "Platinum token",
      aliases: [CURRENCY_KEY, "PLATINUM TOKENS"],
      unit: "platinum tokens",
    });
    api.onNpcInteraction(NPC_NAME, { "Talk-to": talk });
  },
};
