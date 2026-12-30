"use strict";
/**
 * Val (MAR-176): Boss Token (50052), Boss Reward Shop (Shop 51), and
 * Cosmetic Ornament Kit Mystery Box (50053).
 *
 * Switch: Val:bossRewardShop (ON live outside node --test; OFF under node --test; explicit boolean wins).
 */

const SWITCH = "Val:bossRewardShop";
const SHOP_ID = 51;
const BOSS_TOKEN_ID = 50052;
const BOSS_MYSTERY_BOX_ID = 50007;
const COSMETIC_KIT_BOX_ID = 50053;
const SHOP_NPC_ID = 50054; // Boss Reward Shop clerk in Edgeville

// Forbidden from Boss Token shop & Cosmetic Kit Box: Blood Torva, Echo kits, raid kits (Sanguine/Holy/Twisted/Masori)
const FORBIDDEN_IDS = new Set([
  28336, 28337, // Ancient blood ornament kit (Blood Torva)
  30432, 30433, 30443, 30444, 30451, 30452, // Echo kits
  25742, 25744, 24670, 27255, // Sanguine, Holy, Twisted ancestral, Masori kits
]);

const SHOP_STOCK = [
  // Entry kits: 75 tokens
  { id: 12771, price: 75, name: "Volcanic whip mix" },
  { id: 12769, price: 75, name: "Frozen whip mix" },
  { id: 26807, price: 75, name: "Abyssal green dye" },
  { id: 26809, price: 75, name: "Abyssal blue dye" },
  { id: 26811, price: 75, name: "Abyssal red dye" },
  { id: 12757, price: 75, name: "Blue dark bow paint" },
  { id: 12759, price: 75, name: "Green dark bow paint" },
  { id: 12761, price: 75, name: "Yellow dark bow paint" },
  { id: 12763, price: 75, name: "White dark bow paint" },
  { id: 12538, price: 75, name: "Dragon full helm ornament kit" },
  { id: 12534, price: 75, name: "Dragon chainbody ornament kit" },
  { id: 12536, price: 75, name: "Dragon legs/skirt ornament kit" },
  { id: 12532, price: 75, name: "Dragon sq shield ornament kit" },
  { id: 20002, price: 75, name: "Dragon scimitar ornament kit" },

  // Mid kits: 100-125 tokens
  { id: 12526, price: 100, name: "Fury ornament kit" },
  { id: 23237, price: 100, name: "Berserker necklace ornament kit" },
  { id: 20068, price: 110, name: "Armadyl godsword ornament kit" },
  { id: 20071, price: 110, name: "Bandos godsword ornament kit" },
  { id: 20074, price: 110, name: "Saradomin godsword ornament kit" },
  { id: 20077, price: 110, name: "Zamorak godsword ornament kit" },
  { id: 26711, price: 125, name: "Heavy ballista ornament kit" },
  { id: 27121, price: 125, name: "Dagon'hai robes ornament kit" },
  { id: 27113, price: 125, name: "Elder chaos robes ornament kit" },

  // Top kits: 150-200 tokens
  { id: 22246, price: 150, name: "Anguish ornament kit" },
  { id: 20062, price: 150, name: "Torture ornament kit" },
  { id: 23348, price: 150, name: "Tormented ornament kit" },
  { id: 20065, price: 150, name: "Occult ornament kit" },
  { id: 26707, price: 175, name: "Dragon claws ornament kit" },
  { id: 26709, price: 175, name: "Dragon warhammer ornament kit" },
  { id: 26717, price: 175, name: "Bandos armour ornament kit" },
  { id: 26713, price: 175, name: "Armadyl armour ornament kit" },
  { id: 27098, price: 200, name: "Elder maul ornament kit" },

  // Boxes
  { id: BOSS_MYSTERY_BOX_ID, price: 150, name: "Boss mystery box" },
  { id: COSMETIC_KIT_BOX_ID, price: 135, name: "Cosmetic ornament kit mystery box" },
];

const COSMETIC_BOX_POOL = Object.freeze([
  [28690, "Trailblazer reloaded blowpipe ornament kit"],
  [28684, "Trailblazer reloaded bulwark ornament kit"],
  [26479, "Shattered relics void ornament kit"],
  [26541, "Shattered relics mystic ornament kit"],
  [26421, "Shattered relics variety ornament kit"],
  [26528, "Shattered cannon ornament kit"],
  [12771, "Volcanic whip mix"],
  [12769, "Frozen whip mix"],
  [33305, "Demonic axe ornament kit"],
  [33308, "Demonic staff ornament kit"],
  [33311, "Demonic trident ornament kit"],
  [26807, "Abyssal green dye"],
  [26809, "Abyssal blue dye"],
  [26811, "Abyssal red dye"],
  [12757, "Blue dark bow paint"],
  [12759, "Green dark bow paint"],
  [12761, "Yellow dark bow paint"],
  [12763, "White dark bow paint"],
  [12538, "Dragon full helm ornament kit"],
  [12534, "Dragon chainbody ornament kit"],
  [12536, "Dragon legs/skirt ornament kit"],
  [12532, "Dragon sq shield ornament kit"],
  [20002, "Dragon scimitar ornament kit"],
]);

const ENDGAME_BOSS_NAMES = [
  "duke sucellus", "the leviathan", "leviathan", "the whisperer", "whisperer",
  "vardorvis", "nex", "corporeal beast", "the nightmare", "phosani's nightmare",
  "nightmare", "araxxor",
];

let api = null;

function isTestProcess() {
  return process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}

function isEnabled(pluginApi = api) {
  const a = pluginApi || api;
  const raw = a?.getPluginConfig?.(SWITCH, undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function isBot(player) {
  return !player || player.isBot === true || player.isPlayerBot === true ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function randInt(min, max, random = Math.random) {
  return min + Math.floor(random() * (max - min + 1));
}

function giveItemOrBank(player, itemId, amount, label) {
  if (!player || !amount || amount <= 0) return;
  const inv = player.getInventory?.();
  const def = api?.core?.ItemDefinition?.forId?.(itemId);
  const stackable = Boolean(def?.isStackable?.());
  const fits = inv && (stackable ? (inv.contains?.(itemId) || inv.getFreeSlots?.() >= 1) : (inv.getFreeSlots?.() >= amount));
  if (fits && typeof inv.add === "function") {
    inv.add(itemId, amount);
    return;
  }
  const bank = player.getBank?.(0);
  if (bank && typeof bank.add === "function") {
    bank.add(itemId, amount);
    player.sendMessage?.(`<col=005f00>Your ${label || "reward"} was sent to your bank.</col>`);
  }
}

function classifyBossTier(npc) {
  const name = String(npc?.getDefinition?.()?.getName?.() ?? npc?.getName?.() ?? "").toLowerCase();
  const maxHp = Number(npc?.getDefinition?.()?.getHitpoints?.() ?? npc?.getMaxHitpoints?.() ?? 0);
  if (npc?.getAttribute?.("echo-boss:encounter")) return "raid_echo_wb";
  if (name.includes("world boss")) return "raid_echo_wb";
  if (ENDGAME_BOSS_NAMES.some((n) => name.includes(n))) return "endgame";
  if (maxHp >= 150) return "standard";
  return null;
}

function awardTokens(player, tier, reason, random = Math.random) {
  if (!isEnabled() || !player || isBot(player)) return 0;
  let amount = 0;
  if (tier === "standard") amount = randInt(1, 2, random);
  else if (tier === "endgame") amount = randInt(3, 5, random);
  else if (tier === "raid_echo_wb") amount = randInt(8, 15, random);
  if (amount <= 0) return 0;
  giveItemOrBank(player, BOSS_TOKEN_ID, amount, "Boss tokens");
  player.sendMessage?.(`<col=005f00>You earned ${amount} Boss token${amount === 1 ? "" : "s"}${reason ? " (" + reason + ")" : ""}.</col>`);
  return amount;
}

function openCosmeticKitBox(player, random = Math.random) {
  if (!isEnabled() || !player || isBot(player)) return null;
  const inv = player.getInventory?.();
  if (!inv?.contains?.(COSMETIC_KIT_BOX_ID)) return null;
  inv.delete(COSMETIC_KIT_BOX_ID, 1);
  const [itemId, name] = COSMETIC_BOX_POOL[Math.floor(random() * COSMETIC_BOX_POOL.length)];
  giveItemOrBank(player, itemId, 1, name);
  player.sendMessage?.(`<col=aa44ff>You open the Cosmetic ornament kit mystery box and receive: ${name}!</col>`);
  return { itemId, name };
}

function addShopStockEntry(itemId, price, name) {
  if (FORBIDDEN_IDS.has(itemId)) throw new Error("Forbidden item for Boss Reward Shop: " + itemId);
  if (!SHOP_STOCK.some((s) => s.id === itemId)) {
    SHOP_STOCK.push({ id: itemId, price, name });
  }
}

function ensureShopRegistered() {
  try {
    const ShopManager = api?.core?.ShopManager;
    const Shop = api?.core?.Shop;
    const Item = api?.core?.Item;
    if (!ShopManager?.shops || !Shop || !Item) return;
    const stock = SHOP_STOCK.map((e) => new Item(e.id, 10000));
    const shop = new Shop(SHOP_ID, "Boss Token Reward Shop", stock);
    if (typeof shop.setCurrencyId === "function") shop.setCurrencyId(BOSS_TOKEN_ID);
    ShopManager.shops.set(SHOP_ID, shop);
  } catch { /* ignore in minimal mocks */ }
}

function handleBossShopCommand({ player }) {
  if (!isEnabled()) {
    player.sendMessage?.("The Boss Reward Shop is currently disabled.");
    return;
  }
  ensureShopRegistered();
  const ShopManager = api?.core?.ShopManager;
  if (ShopManager?.open) {
    ShopManager.open(player, SHOP_ID);
  } else {
    player.sendMessage?.("Boss Token Reward Shop (Shop " + SHOP_ID + ") — earn Boss tokens from bosses, raids, Echo bosses, and Hourly World Bosses!");
  }
}

module.exports = {
  name: "ValBossRewardShop",
  description: "Boss Token (50052) currency, Boss Token Reward Shop (Shop 51, no GP buying/no buyback flip), and Cosmetic Ornament Kit Mystery Box (50053).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Boss Token & Boss Reward Shop",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Awards Boss tokens from bosses, endgame bosses, raids, Echo bosses, and World Bosses; opens the Boss Reward Shop (::bossshop) and Cosmetic Ornament Kit Mystery Box.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onServerStartup(() => { if (isEnabled()) ensureShopRegistered(); });

    // Price lookup for Shop 51 (Boss tokens) + forbid buyback flip (never allow selling to shop 51)
    pluginApi.onCustomEvent("shop:buy-price", (ev) => {
      if (!isEnabled() || !ev || ev.shopId !== SHOP_ID) return;
      const row = SHOP_STOCK.find((s) => s.id === ev.itemId);
      if (row) {
        ev.price = row.price;
        ev.currencyId = BOSS_TOKEN_ID;
      }
    });
    pluginApi.onCustomEvent("shop:can-sell", (ev) => {
      if (!isEnabled() || !ev || ev.shopId !== SHOP_ID) return;
      ev.allowed = false;
      ev.reason = "The Boss Reward Shop does not buy items back.";
    });
    pluginApi.onCustomEvent("shop:sell-price-final", (ev) => {
      if (!isEnabled() || !ev || ev.shopId !== SHOP_ID) return;
      ev.price = 0;
    });

    // Boss Token earn hooks
    pluginApi.onCustomEvent("npc-drops:roll", (ev) => {
      if (!isEnabled() || !ev?.player || ev.echo || ev.countKill === false) return;
      const src = String(ev.source ?? "").toLowerCase();
      if (src.includes("chambers") || src.includes("cox") || src.includes("olm")) {
        awardTokens(ev.player, "raid_echo_wb", "Chambers of Xeric");
        return;
      }
      const tier = classifyBossTier(ev.npc);
      if (tier) awardTokens(ev.player, tier, ev.npc?.getDefinition?.()?.getName?.() || "Boss kill");
    });
    pluginApi.onCustomEvent("echo-boss:credited", (ev) => {
      if (ev?.player) awardTokens(ev.player, "raid_echo_wb", "Echo Boss");
    });
    pluginApi.onCustomEvent("tob:completed", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      for (const p of players) awardTokens(p, "raid_echo_wb", "Theatre of Blood");
    });
    pluginApi.onCustomEvent("toa:raid-won", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      for (const p of players) awardTokens(p, "raid_echo_wb", "Tombs of Amascut");
    });

    // Open Cosmetic Ornament Kit Mystery Box (50053)
    pluginApi.onItemFirstClick?.((ev) => {
      if (!isEnabled() || !ev?.player || ev.itemId !== COSMETIC_KIT_BOX_ID) return;
      ev.handled = true;
      openCosmeticKitBox(ev.player);
    });

    pluginApi.registerCommand("bossshop", handleBossShopCommand, undefined, "Open the Boss Token Reward Shop");
    pluginApi.registerCommand("bosstokens", handleBossShopCommand, undefined, "Open the Boss Token Reward Shop");
  },
  SWITCH,
  SHOP_ID,
  BOSS_TOKEN_ID,
  COSMETIC_KIT_BOX_ID,
  SHOP_NPC_ID,
  FORBIDDEN_IDS,
  SHOP_STOCK,
  COSMETIC_BOX_POOL,
  isEnabled,
  classifyBossTier,
  awardTokens,
  openCosmeticKitBox,
  addShopStockEntry,
  _test: {
    ensureShopRegistered,
    setApi(v) { api = v; },
  },
};
