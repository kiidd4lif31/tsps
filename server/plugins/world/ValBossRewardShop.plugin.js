"use strict";
/**
 * Val (MAR-176): Boss Token (50052), Boss Reward Shop (Shop 51),
 * Boss Token Clerk (NPC 50054, beside the Unique Grinder in Edgeville), and
 * Cosmetic Ornament Kit Mystery Box (50053).
 *
 * Switch: Val:bossRewardShop (ON live outside node --test; OFF under node --test; explicit boolean wins).
 */

const SWITCH = "Val:bossRewardShop";
const SHOP_ID = 51;
const SHOP_NAME = "Boss Token Reward Shop";
const CURRENCY = "BOSS_TOKENS";
const BOSS_TOKEN_ID = 50052;
const BOSS_MYSTERY_BOX_ID = 50007;
const COSMETIC_KIT_BOX_ID = 50053;
const SHOP_NPC_ID = 50054;
const SHOP_NPC_BASE_ID = 308; // Emblem Trader model — distinct hooded clerk look
const SHOP_NPC_NAME = "Boss Token Clerk";
// Immediately south of and side-by-side with the Unique Grinder (50006 at 3084, 3490, 0), facing East.
const SHOP_NPC_POS = Object.freeze({ x: 3084, y: 3489, z: 0 });
const DEFINITION_SOURCE = "val-boss-reward-shop";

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

const SHOP_STOCK_IDS = new Set(SHOP_STOCK.map((s) => s.id));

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
    (typeof player.isPlayerBot === "function" && Boolean(player.isPlayerBot())) ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function randInt(min, max, random = Math.random) {
  return min + Math.floor(random() * (max - min + 1));
}

function addToContainer(container, itemId, amount) {
  if (!container) return false;
  const Item = api?.core?.Item;
  if (typeof container.adds === "function") {
    container.adds(itemId, amount);
    return true;
  }
  if (Item && typeof container.addItem === "function") {
    container.addItem(new Item(itemId, amount));
    return true;
  }
  if (Item && typeof container.add === "function") {
    container.add(new Item(itemId, amount));
    return true;
  }
  if (typeof container.add === "function") {
    // Minimal unit-test mock fallback
    container.add(itemId, amount);
    return true;
  }
  return false;
}

function removeFromInventory(inv, itemId, amount) {
  if (!inv) return false;
  const Item = api?.core?.Item;
  if (typeof inv.deleteNumber === "function") {
    inv.deleteNumber(itemId, amount);
    return true;
  }
  if (Item && typeof inv.delete === "function" && inv.delete.length <= 1) {
    inv.delete(new Item(itemId, amount));
    return true;
  }
  if (typeof inv.delete === "function") {
    inv.delete(itemId, amount);
    return true;
  }
  return false;
}

function invHasItem(inv, itemId) {
  if (!inv) return false;
  if (typeof inv.containsNumber === "function") return Boolean(inv.containsNumber(itemId));
  if (typeof inv.getAmount === "function") return Number(inv.getAmount(itemId) ?? 0) > 0;
  if (typeof inv.contains === "function") return Boolean(inv.contains(itemId));
  return false;
}

function giveItemOrBank(player, itemId, amount, label) {
  if (!player || !amount || amount <= 0) return;
  const inv = player.getInventory?.();
  const def = api?.core?.ItemDefinition?.forId?.(itemId);
  const stackable = Boolean(def?.isStackable?.());
  const fits = inv && (stackable ? (invHasItem(inv, itemId) || (inv.getFreeSlots?.() ?? 0) >= 1) : ((inv.getFreeSlots?.() ?? 0) >= amount));
  if (fits && addToContainer(inv, itemId, amount)) {
    return;
  }
  const bank = player.getBank?.(0);
  if (bank && addToContainer(bank, itemId, amount)) {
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
  if (!invHasItem(inv, COSMETIC_KIT_BOX_ID)) return null;
  removeFromInventory(inv, COSMETIC_KIT_BOX_ID, 1);
  const [itemId, name] = COSMETIC_BOX_POOL[Math.floor(random() * COSMETIC_BOX_POOL.length)];
  giveItemOrBank(player, itemId, 1, name);
  player.sendMessage?.(`<col=aa44ff>You open the Cosmetic ornament kit mystery box and receive: ${name}!</col>`);
  return { itemId, name };
}

function addShopStockEntry(itemId, price, name) {
  if (FORBIDDEN_IDS.has(itemId)) throw new Error("Forbidden item for Boss Reward Shop: " + itemId);
  if (!SHOP_STOCK.some((s) => s.id === itemId)) {
    SHOP_STOCK.push({ id: itemId, price, name });
    SHOP_STOCK_IDS.add(itemId);
  }
  const manager = api?.core?.ShopManager;
  const shop = manager?.shopsById?.get?.(SHOP_ID);
  if (shop && !shop.originalAmounts.has(itemId)) {
    shop.originalAmounts.set(itemId, 10000);
    shop.stock.set(itemId, 10000);
    shop.itemPrices.set(itemId, price);
    shop.itemRestockTicks?.set(itemId, 100);
    if (!shop.order.includes(itemId)) shop.order.push(itemId);
    manager.refresh?.(SHOP_ID);
  }
}

function registerClerkDefinition() {
  const CD = api?.core?.CacheDefinitions;
  if (!CD?.registerCustomDefinitions) return false;
  try {
    if (CD.getCustomDefinitionOwner?.("npc", SHOP_NPC_ID) !== DEFINITION_SOURCE) {
      CD.registerCustomDefinitions(
        [
          {
            kind: "npc",
            id: SHOP_NPC_ID,
            baseId: SHOP_NPC_BASE_ID,
            fields: {
              name: SHOP_NPC_NAME,
              actions: ["Trade", "Talk-to", null, null, null],
            },
          },
        ],
        DEFINITION_SOURCE
      );
      api?.core?.NpcDefinition?.invalidateCache?.(SHOP_NPC_ID);
    }
    return true;
  } catch (error) {
    console.error("[ValBossRewardShop] failed to register clerk NPC definition:", error?.message ?? error);
    return false;
  }
}

function isOurClerk(npc) {
  if (!npc || npc.getId?.() !== SHOP_NPC_ID) return false;
  const pos = npc.getSpawnPosition?.() ?? npc.getLocation?.();
  return !!pos && pos.getX() === SHOP_NPC_POS.x && pos.getY() === SHOP_NPC_POS.y && pos.getZ() === SHOP_NPC_POS.z;
}

function spawnClerkNpc() {
  if (!isEnabled() || !api?.core?.NPC || !api?.core?.World || !api?.core?.Location) return false;
  registerClerkDefinition();
  const npcs = api.core.World.getNpcs?.();
  if (!npcs) return false;
  for (const npc of npcs) if (isOurClerk(npc)) return true;
  const npc = api.core.NPC.create(SHOP_NPC_ID, new api.core.Location(SHOP_NPC_POS.x, SHOP_NPC_POS.y, SHOP_NPC_POS.z));
  npc.getMovementCoordinator?.()?.setRadius?.(0);
  if (api.core.Direction?.EAST) npc.setFace?.(api.core.Direction.EAST);
  npcs.add(npc);
  return true;
}

function ensureShopRegistered() {
  const ShopManager = api?.core?.ShopManager;
  const ShopDefinition = api?.core?.ShopDefinition;
  if (!ShopManager || !ShopDefinition) return false;
  if (typeof ShopManager.registerItemCurrency === "function") {
    ShopManager.registerItemCurrency(BOSS_TOKEN_ID, {
      name: "Boss tokens",
      aliases: [CURRENCY],
      unit: "Boss tokens",
    });
  }
  if (typeof ShopManager.hasShop === "function" && ShopManager.hasShop(SHOP_ID)) return true;
  const stock = SHOP_STOCK.map((e) => ({ id: e.id, amount: 10000, restockTicks: 100, price: e.price }));
  const def = new ShopDefinition(
    SHOP_ID,
    SHOP_NAME,
    CURRENCY,
    stock,
    100,
    100,
    100,
    DEFINITION_SOURCE,
    { buysNothing: true }
  );
  if (typeof ShopManager.registerShop === "function") {
    ShopManager.registerShop(def);
    return true;
  }
  return false;
}

function openBossShopForPlayer(player) {
  if (!player) return false;
  if (!isEnabled()) {
    player.sendMessage?.("The Boss Reward Shop is currently disabled.");
    return false;
  }
  ensureShopRegistered();
  const ShopManager = api?.core?.ShopManager;
  if (typeof ShopManager?.open === "function") {
    ShopManager.open(player, SHOP_ID, true);
    return true;
  }
  player.sendMessage?.("Boss Token Reward Shop (Shop " + SHOP_ID + ") — earn Boss tokens from bosses, raids, Echo bosses, and Hourly World Bosses!");
  return true;
}

function handleBossShopCommand({ player }) {
  return openBossShopForPlayer(player);
}

function handleShopCanSell(ev) {
  if (!isEnabled() || !ev) return;
  if (ev.shopId === SHOP_ID) {
    ev.sellable = false;
    return;
  }
  // Prevent buying Boss Reward Shop stock with Boss tokens and flipping it for GP at coin shops.
  if (ev.currency === "COINS") {
    const rawId = Number(ev.itemId);
    const unnoted = api?.core?.ItemDefinition?.forId?.(rawId)?.unNote?.() ?? rawId;
    if (SHOP_STOCK_IDS.has(rawId) || SHOP_STOCK_IDS.has(unnoted)) {
      ev.sellable = false;
    }
  }
}

module.exports = {
  name: "ValBossRewardShop",
  description: "Boss Token (50052) currency, Boss Token Reward Shop (Shop 51, no GP buying/no buyback flip), Boss Token Clerk NPC (50054) beside Unique Grinder, and Cosmetic Ornament Kit Mystery Box (50053).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Boss Token & Boss Reward Shop",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Awards Boss tokens from bosses, endgame bosses, raids, Echo bosses, and World Bosses; opens the Boss Reward Shop (::bossshop or Boss Token Clerk beside Unique Grinder) and Cosmetic Ornament Kit Mystery Box.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    registerClerkDefinition();

    pluginApi.onServerStartup(() => {
      if (!isEnabled()) return;
      registerClerkDefinition();
      ensureShopRegistered();
      spawnClerkNpc();
    });

    // Price lookup for Shop 51 (Boss tokens) + forbid buyback and GP flipping.
    pluginApi.onCustomEvent("shop:buy-price", (ev) => {
      if (!isEnabled() || !ev || ev.shopId !== SHOP_ID) return;
      const row = SHOP_STOCK.find((s) => s.id === ev.itemId);
      if (row) {
        ev.price = row.price;
      }
    });
    pluginApi.onCustomEvent("shop:can-sell", handleShopCanSell);
    pluginApi.onCustomEvent("shop:sell-price-final", (ev) => {
      if (!isEnabled() || !ev || ev.shopId !== SHOP_ID) return;
      ev.price = 0;
    });

    // Clerk NPC interaction (Trade or Talk-to opens Shop 51)
    const onClerkInteract = (ev) => {
      if (!isEnabled() || !ev?.player) return false;
      const npc = ev.npc;
      if (!isOurClerk(npc) && npc?.getId?.() !== SHOP_NPC_ID) return false;
      ev.handled = true;
      const opt = String(ev.option ?? "").trim().toLowerCase();
      if (opt === "talk-to") {
        ev.player.sendMessage?.("<col=ff9040>[Boss Token Clerk]</col> Earn Boss tokens from bosses, raids, Echo bosses, and Boss Rush — spend them here!");
      }
      return openBossShopForPlayer(ev.player);
    };
    if (typeof pluginApi.onNpcInteraction === "function") {
      pluginApi.onNpcInteraction(SHOP_NPC_NAME, { Trade: onClerkInteract, "Talk-to": onClerkInteract });
    }
    if (typeof pluginApi.onNpcClick === "function") {
      pluginApi.onNpcClick(SHOP_NPC_ID, 1, onClerkInteract);
      pluginApi.onNpcClick(SHOP_NPC_ID, 2, onClerkInteract);
    }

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

    // Open Cosmetic Ornament Kit Mystery Box (50053) via real onItemAction hook
    if (typeof pluginApi.onItemAction === "function") {
      pluginApi.onItemAction((ev) => {
        if (!isEnabled() || !ev?.player || ev.itemId !== COSMETIC_KIT_BOX_ID) return;
        const opt = String(ev.option ?? "").trim().toLowerCase();
        if (ev.clickType === 1 || opt === "open") {
          ev.handled = true;
          openCosmeticKitBox(ev.player);
        }
      });
    }

    pluginApi.registerCommand("bossshop", handleBossShopCommand, undefined, "Open the Boss Token Reward Shop");
    pluginApi.registerCommand("bosstokens", handleBossShopCommand, undefined, "Open the Boss Token Reward Shop");
  },
  SWITCH,
  SHOP_ID,
  SHOP_NAME,
  CURRENCY,
  BOSS_TOKEN_ID,
  COSMETIC_KIT_BOX_ID,
  ENDGAME_BOSS_NAMES,
  SHOP_NPC_ID,
  SHOP_NPC_NAME,
  SHOP_NPC_POS,
  FORBIDDEN_IDS,
  SHOP_STOCK,
  COSMETIC_BOX_POOL,
  isEnabled,
  classifyBossTier,
  awardTokens,
  openCosmeticKitBox,
  addShopStockEntry,
  _test: {
    registerClerkDefinition,
    spawnClerkNpc,
    ensureShopRegistered,
    openBossShopForPlayer,
    handleShopCanSell,
    setApi(v) { api = v; },
  },
};
