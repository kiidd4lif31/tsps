/**
 * Val (MAR-119): Runecrafting essence in the skilling shops, and a Runecrafting altar wizard in Edgeville.
 * - Edgeville Skilling Supplies Shop (44, Farmer Bea at home) and the ::shops Skilling Shop (21) also sell,
 *   unlimited stock (2,000,000,000): Rune essence 1436 for 15 coins, Pure essence 7936 for 20 coins and Daeyalt
 *   essence 24704 for 250 coins. Added to the live shops' stock, order and price table at server startup (and when
 *   either shop opens), so custom-shops.json stays as it is.
 * - Bought from those two shops, all three come noted, even one at a time: Rune essence 1437, Pure essence 7937,
 *   Daeyalt essence 34603 (the cache gives Daeyalt essence a noted form). A bulk buy needs one free slot, or none
 *   when the note is already held ("shop:delivery").
 * - Neither shop buys the three essences back (or their notes), so nothing can be flipped through them.
 * - Follow-up: shops 44 and 21 also sell the Small (5509), Medium (5510), Large (5512), Giant (5514) and Colossal
 *   (26784) essence pouches for 1,000,000 coins each, unlimited stock, delivered unnoted (they have no noted form).
 *   Neither shop buys any pouch copy (degraded forms included) back.
 * - Follow-up: shops 44 and 21 also sell Dark essence fragments (7938) for 2,000 coins each, unlimited stock, no
 *   buyback. The fragments are one never-stacking item carrying its count, so a purchase adds the bought number to
 *   the fragments item held (or gives one holding them), up to the 108 cap, charged only for what is delivered.
 * - Follow-up: essence pouches (Medium, Large, Giant, Colossal) never degrade while this switch is on
 *   (Pouches.Runecrafting).
 * - Runecrafting itself already binds Daeyalt essence at every altar that binds pure essence (and at Ourania) for
 *   1.5 times the XP (Runecrafting.plugin.js), so it needs no change.
 * - A "Wizard" (NPC 4399, Talk-to) stands in the Edgeville north shop row at (3101, 3506, 0), shoulder to shoulder with the Resource Buyer next to the Unique Grinder.
 *   Talk-to opens a paginated menu (two altars a page, with Next page / Previous page) of every Runecrafting altar: Air, Mind, Water, Earth, Fire, Body, Cosmic, Chaos,
 *   Astral, Nature, Law, Death, Blood (true Blood Altar), Blood (Kourend), Soul, Wrath and Ourania (ZMI). Each lands
 *   on a walkable tile right beside the altar inside its room, with no talisman, tiara or quest needed.
 * - Quest locks on crafting are lifted while this switch is on, so a player with no quests can craft at every altar:
 *   the Death Altar (Mourning's End Part II) and the Astral Altar (Lunar Diplomacy). Only that one click sees the
 *   quest as complete; the player's saved quest progress is not changed.
 *
 * Switch "Val:rcEssenceAndAltarWizard" (unset in world.json): on for the live server, off under node --test so the
 * base shop and quest tests keep their behaviour; an explicit world.json / world.local.json value wins.
 */
const SWITCH = "Val:rcEssenceAndAltarWizard";
const UNLIMITED = 2_000_000_000;
const SKILLING_SUPPLIES_SHOP = 44;
const CUSTOM_SKILLING_SHOP = 21;
const SHOPS = [SKILLING_SUPPLIES_SHOP, CUSTOM_SKILLING_SHOP];

const RUNE_ESSENCE = 1436;
const PURE_ESSENCE = 7936;
const DAEYALT_ESSENCE = 24704;
/** [item id, coin price] */
const ESSENCE_STOCK = [
  [RUNE_ESSENCE, 15],
  [PURE_ESSENCE, 20],
  [DAEYALT_ESSENCE, 250],
];
const ESSENCE_IDS = new Set(ESSENCE_STOCK.map(([id]) => id));

// Val follow-up: the five essence pouches, 1,000,000 coins each, delivered unnoted (pouches have no noted form).
const POUCH_PRICE = 1_000_000;
const POUCH_STOCK = [
  [5509, POUCH_PRICE], // Small pouch
  [5510, POUCH_PRICE], // Medium pouch
  [5512, POUCH_PRICE], // Large pouch
  [5514, POUCH_PRICE], // Giant pouch
  [26784, POUCH_PRICE], // Colossal pouch
];
const POUCH_IDS = new Set(POUCH_STOCK.map(([id]) => id));
/** Every pouch copy, degraded forms included, so none can be sold back. */
const POUCH_FORMS = new Set([
  ...POUCH_IDS,
  5511, 5513, 5515, // degraded medium, large, giant
  6819, 17178, 19238, 19239, 19240, 19241, // other pouch copies / placeholders
  26785, 26786, 26787, 26906, 26907, // degraded colossal pouch forms
]);
// Val follow-up: Dark essence fragments for Kourend's Blood and Soul altars, 2,000 coins each.
const DARK_ESSENCE_FRAGMENTS = 7938;
const DARK_FRAGMENTS_PRICE = 2_000;
/** DarkEssence.Runecrafting's cap: no more than 108 fragments are held. */
const MAX_FRAGMENTS = 500; // DarkEssence.Runecrafting allows 500 while this switch is on (108 otherwise).
const FRAGMENTS_META = "dark-essence-fragments";
const DARK_STOCK = [[DARK_ESSENCE_FRAGMENTS, DARK_FRAGMENTS_PRICE]];
const SHOP_STOCK = [...ESSENCE_STOCK, ...POUCH_STOCK, ...DARK_STOCK];

const WIZARD_ID = 4399;
const WIZARD_NAME = "Wizard";
// MAR-124: north shop row, shoulder to shoulder with the Resource Buyer (3100, 3506, 0).
const WIZARD_POS_NORTH_ROW = { x: 3101, y: 3506, z: 0 };
const WIZARD_POS_SKILL_ROW = { x: 3095, y: 3487, z: 0 }; // MAR-166: south of Edgeville Bank, facing South (while Val:edgevilleLayout is on)
function edgevilleLayoutOn() {
  let pm = null;
  try { pm = require("../../dist/plugins/PluginManager").PluginManager; } catch {
    try { pm = require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager; } catch { pm = null; }
  }
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig("Val:edgevilleLayout", undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}
const WIZARD_POS = new Proxy(WIZARD_POS_NORTH_ROW, { get: (target, key) => (edgevilleLayoutOn() ? WIZARD_POS_SKILL_ROW : target)[key] });
const PAGE_SIZE = 2; // Last teleport + 2 altars + Next page + Previous page = 5 options

/**
 * Every altar Runecrafting.plugin.js crafts at. `altar` is the craftable altar object and its map tile, `tile` a
 * walkable tile orthogonally beside it (checked against the map collision), `essence` what it binds.
 */
const ALTARS = [
  { key: "air", label: "Air altar", altar: [34760, 2843, 4833], tile: [2844, 4832, 0], essence: "rune" },
  { key: "mind", label: "Mind altar", altar: [34761, 2785, 4840], tile: [2786, 4839, 0], essence: "rune" },
  { key: "water", label: "Water altar", altar: [34762, 2715, 4835], tile: [2716, 4834, 0], essence: "rune" },
  { key: "earth", label: "Earth altar", altar: [34763, 2657, 4840], tile: [2658, 4839, 0], essence: "rune" },
  { key: "fire", label: "Fire altar", altar: [34764, 2584, 4837], tile: [2585, 4836, 0], essence: "rune" },
  { key: "body", label: "Body altar", altar: [34765, 2522, 4839], tile: [2523, 4838, 0], essence: "rune" },
  { key: "cosmic", label: "Cosmic altar", altar: [34766, 2141, 4832], tile: [2142, 4831, 0], essence: "pure" },
  { key: "chaos", label: "Chaos altar", altar: [34769, 2270, 4841], tile: [2271, 4840, 0], essence: "pure" },
  { key: "astral", label: "Astral altar", altar: [34771, 2157, 3863], tile: [2158, 3862, 0], essence: "pure" },
  { key: "nature", label: "Nature altar", altar: [34768, 2399, 4840], tile: [2400, 4839, 0], essence: "pure" },
  { key: "law", label: "Law altar", altar: [34767, 2463, 4831], tile: [2464, 4830, 0], essence: "pure" },
  { key: "death", label: "Death altar", altar: [34770, 2204, 4835], tile: [2205, 4834, 0], essence: "pure" },
  { key: "blood", label: "Blood altar", altar: [43479, 3231, 4831], tile: [3232, 4830, 0], essence: "pure" },
  { key: "blood-kourend", label: "Zeah Blood Altar", altar: [27978, 1715, 3828], tile: [1716, 3827, 0], essence: "dark" },
  { key: "soul", label: "Soul altar", altar: [27980, 1813, 3853], tile: [1814, 3852, 0], essence: "dark" },
  { key: "wrath", label: "Wrath altar", altar: [34772, 2334, 4833], tile: [2335, 4832, 0], essence: "pure" },
  { key: "ourania", label: "Ourania altar (ZMI)", altar: [29631, 3059, 5578], tile: [3060, 5577, 0], essence: "pure" },
];

const DEATH_ALTAR = 34770;
const ASTRAL_ALTAR = 34771;
const MOURNINGS_END_PART_II_STAGE = "quest.mournings_end_part_ii.stage";
const MOURNINGS_END_PART_II_COMPLETE = 60;
const LUNAR_DIPLOMACY_STAGE = "quest.lunar_diplomacy.stage";
const LUNAR_DIPLOMACY_COMPLETE = 190;

let api = null;
let core = null;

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

// ---------------------------------------------------------------- essence shops

function shop(shopId) {
  return core?.ShopManager?.shopsById?.get?.(shopId) ?? null;
}

function addItems(shopId) {
  const s = shop(shopId);
  if (!s?.originalAmounts || !s.stock || !s.order || !s.itemPrices) return false;
  let added = false;
  for (const [id, price] of SHOP_STOCK) {
    if (s.originalAmounts.has(id)) continue;
    s.originalAmounts.set(id, UNLIMITED);
    s.stock.set(id, Math.max(UNLIMITED, s.stock.get(id) ?? 0));
    s.itemPrices.set(id, price);
    if (!s.order.includes(id)) s.order.push(id);
    added = true;
  }
  return added;
}

/** Add the essences to the live shops 44 and 21 once. */
function addStock() {
  if (!isEnabled()) return false;
  let added = false;
  for (const shopId of SHOPS) if (addItems(shopId)) added = true;
  if (added && core?.ShopManager) core.ShopManager.lowestUnlimitedPrices = null;
  return added;
}

function onShopOpened(event) {
  if (!SHOPS.includes(Number(event?.shopId))) return;
  if (addStock()) core?.ShopManager?.refresh?.(Number(event.shopId));
}

/** The note id for an unstackable item with a valid, stackable noted form, or -1. */
function noteFor(itemId) {
  const ItemDefinition = core?.ItemDefinition;
  if (!ItemDefinition) return -1;
  const definition = ItemDefinition.forId(itemId);
  if (!definition || definition.isStackable() || definition.isNoted()) return -1;
  const noteId = definition.getNoteId();
  if (!Number.isInteger(noteId) || noteId <= 0 || noteId === itemId) return -1;
  const note = ItemDefinition.forId(noteId);
  return note && note.isNoted() && note.isStackable() && note.unNote() === itemId ? noteId : -1;
}

/** "shop:delivery": the three essences bought from shops 44 and 21 come noted, even one at a time. */
function deliverNoted(request) {
  if (!request || !SHOPS.includes(Number(request.shopId))) return;
  const itemId = Number(request.itemId);
  if (!ESSENCE_IDS.has(itemId) || request.deliverId !== request.itemId) return;
  if (!isEnabled()) return;
  const noteId = noteFor(itemId);
  if (noteId > 0) request.deliverId = noteId;
}

/** "shop:keep-stock": buying an essence never lowers its stock (shop 44 is kept unlimited by the home hub too). */
function keepStock(request) {
  if (!request || request.selling || !SHOPS.includes(Number(request.shopId)) || !isEnabled()) return;
  const id = Number(request.itemId);
  if (ESSENCE_IDS.has(id) || POUCH_IDS.has(id) || id === DARK_ESSENCE_FRAGMENTS) request.keep = true;
}

/** "shop:can-sell": shops 44 and 21 never buy the essences (or their notes) back. */
function refuseBuyback(request) {
  if (!request || !SHOPS.includes(Number(request.shopId)) || !isEnabled()) return;
  const id = Number(request.itemId);
  const base = core?.ItemDefinition?.forId?.(id)?.unNote?.() ?? id;
  if (ESSENCE_IDS.has(id) || ESSENCE_IDS.has(base) || POUCH_FORMS.has(id) || POUCH_FORMS.has(base)
    || id === DARK_ESSENCE_FRAGMENTS) request.sellable = false;
}

// ---------------------------------------------------------------- dark essence fragments

const DarkEssence = require("../skills/runecrafting/DarkEssence.Runecrafting");

/**
 * Dark essence fragments (7938) are one never-stacking item whose fragment count is its own meta
 * (DarkEssence.Runecrafting). A normal shop purchase would hand over one item per fragment, each
 * counting as one, so buying from shops 44 and 21 instead adds the bought fragments to the single
 * fragments item the player holds (or gives one holding them), up to the 108 cap. Coins are charged
 * only for the fragments delivered. Returns true when handled.
 */
function buyDarkFragments(player, shop, amount) {
  const SM = core.ShopManager;
  const definition = core.ItemDefinition.forId(DARK_ESSENCE_FRAGMENTS);
  if (SM.itemPrice(shop, definition) <= 0 || !SM.stockVisible(player, shop, DARK_ESSENCE_FRAGMENTS)) return false;
  let quantity = Math.min(SM.normalizeAmount(amount), 5000);
  if (quantity <= 0) return true;
  const inventory = player.getInventory();
  const items = inventory.getItems();
  const held = DarkEssence.heldFragments(player);
  const slot = items.findIndex((item) => item && item.getId() === DARK_ESSENCE_FRAGMENTS);
  const room = MAX_FRAGMENTS - held;
  if (room <= 0) {
    player.sendMessage(`You can only hold ${MAX_FRAGMENTS} dark essence fragments.`);
    return true;
  }
  if (slot < 0 && inventory.getFreeSlots() <= 0) {
    inventory.full();
    return true;
  }
  let available = shop.stock.get(DARK_ESSENCE_FRAGMENTS) ?? 0;
  if (available <= 0) {
    player.sendMessage("This item is currently out of stock. Come back later.");
    return true;
  }
  const limit = {
    player, shopId: shop.definition.getId(), itemId: DARK_ESSENCE_FRAGMENTS, available,
    original: shop.originalAmounts.get(DARK_ESSENCE_FRAGMENTS) ?? 0, limit: available, message: null,
  };
  core.PluginManager.emitCustomEvent("shop:buy-limit", limit);
  if (limit.limit < available) {
    available = Math.max(0, limit.limit);
    if (available <= 0) {
      if (limit.message) player.sendMessage(limit.message);
      return true;
    }
  }
  quantity = Math.min(quantity, available, room);
  const price = SM.buyPrice(player, shop, definition);
  const unitPrices = SM.affordablePrices(player, shop, definition, price, quantity);
  if (unitPrices.length <= 0) {
    player.sendMessage("You don't have enough coins.");
    return true;
  }
  quantity = unitPrices.length;
  SM.takeStock(player, shop, DARK_ESSENCE_FRAGMENTS, quantity);
  const due = unitPrices.reduce((total, each) => total + each, 0);
  const payment = {
    player, shopId: shop.definition.getId(), shopName: shop.definition.getName(),
    currency: shop.definition.getCurrency(), amount: due, handled: false,
  };
  core.PluginManager.emitCustomEvent("shop:pay", payment);
  if (payment.handled !== true) SM.removeCurrency(player, shop.definition.getCurrency(), due);

  const total = held + quantity;
  if (slot >= 0) {
    // Merge every fragments item into the first, carrying the new total.
    const first = inventory.getItems()[slot];
    const meta = { ...(first.getMeta?.() ?? {}), [FRAGMENTS_META]: total };
    inventory.getItems().forEach((item, i) => {
      if (i !== slot && item && item.getId() === DARK_ESSENCE_FRAGMENTS) inventory.deleteAtSlot(i, 1, false);
    });
    inventory.setItem(slot, new core.Item(DARK_ESSENCE_FRAGMENTS, 1, meta));
  } else {
    inventory.add(new core.Item(DARK_ESSENCE_FRAGMENTS, 1, { [FRAGMENTS_META]: total }), false);
  }
  inventory.refreshItems();
  if (held + quantity >= MAX_FRAGMENTS && SM.normalizeAmount(amount) > quantity) {
    player.sendMessage(`You can only hold ${MAX_FRAGMENTS} dark essence fragments.`);
  }
  player.sendMessage(`You buy ${quantity} dark essence fragment${quantity === 1 ? "" : "s"} (${DarkEssence.heldFragments(player)} held).`);
  core.PluginManager.emitCustomEvent("shop:purchase", {
    player, shopId: shop.definition.getId(), shopName: shop.definition.getName(),
    itemId: DARK_ESSENCE_FRAGMENTS, amount: quantity, originalStock: (shop.originalAmounts.get(DARK_ESSENCE_FRAGMENTS) ?? 0) > 0,
    currency: shop.definition.getCurrency(),
  });
  try { core.Sounds?.sendSound?.(player, core.Sound?.PICK_UP_ITEM); } catch {}
  SM.refresh(shop.definition.getId());
  SM.ensureRestockTask();
  return true;
}

let wrappedBuyItem = null;
function installDarkFragmentsDelivery() {
  const SM = core?.ShopManager;
  if (!SM || typeof SM.buyItem !== "function" || SM.buyItem === wrappedBuyItem) return;
  const original = SM.buyItem;
  wrappedBuyItem = function buyItem(player, shop, itemId, amount) {
    try {
      if (Number(itemId) === DARK_ESSENCE_FRAGMENTS && SHOPS.includes(Number(shop?.definition?.getId?.()))
        && player && isEnabled()) {
        if (buyDarkFragments(player, shop, amount)) return;
      }
    } catch (error) {
      console.error("[ValRcEssenceAndAltarWizard] dark essence fragments purchase failed, using the normal purchase:", error);
    }
    return original.call(this, player, shop, itemId, amount);
  };
  SM.buyItem = wrappedBuyItem;
}

// ---------------------------------------------------------------- altar wizard

function isOurWizard(npc) {
  if (!npc || npc.getId?.() !== WIZARD_ID) return false;
  const pos = npc.getSpawnPosition?.() ?? npc.getLocation?.();
  return !!pos && pos.getX() === WIZARD_POS.x && pos.getY() === WIZARD_POS.y && pos.getZ() === WIZARD_POS.z;
}

function spawnWizard() {
  if (!isEnabled() || !core?.NPC || !core?.World) return false;
  const npcs = core.World.getNpcs?.();
  if (!npcs) return false;
  for (const npc of npcs) if (isOurWizard(npc)) return true;
  const wizard = core.NPC.create(WIZARD_ID, new core.Location(WIZARD_POS.x, WIZARD_POS.y, WIZARD_POS.z));
  wizard.getMovementCoordinator?.()?.setRadius?.(0);
  if (core.Direction?.SOUTH) wizard.setFace?.(core.Direction.SOUTH);
  npcs.add(wizard);
  return true;
}

/** Persisted per player: the key of the last altar this Wizard teleported the player to. */
const LAST_ATTRIBUTE = "val:altarWizardLastTeleport";

function lastAltar(player) {
  const key = player?.getAttribute?.(LAST_ATTRIBUTE);
  return ALTARS.find((altar) => altar.key === key) ?? null;
}

function teleportToAltar(player, altar) {
  player.getPacketSender?.()?.sendInterfaceRemoval?.();
  const destination = new core.Location(...altar.tile);
  let landed = false;
  const remember = () => { try { player.setAttribute(LAST_ATTRIBUTE, altar.key); } catch { /* optional */ } };
  api.emitCustomEvent("lever:teleport", {
    player, destination: destination.clone(),
    onArrival: () => { landed = true; remember(); player.sendMessage(`You have been teleported to the ${altar.label}.`); },
  });
  if (!landed && player.getLocation().getX() === altar.tile[0] && player.getLocation().getY() === altar.tile[1]) {
    remember();
    player.sendMessage(`You have been teleported to the ${altar.label}.`);
  }
}

/** "Last teleport": back to the last altar this Wizard sent the player to. */
function lastTeleport(player) {
  player.getPacketSender?.()?.sendInterfaceRemoval?.();
  const altar = lastAltar(player);
  if (!altar) {
    player.sendMessage("You haven't used a teleport from me yet.");
    return false;
  }
  teleportToAltar(player, altar);
  return true;
}

/** Chatbox option menus (clientscript 58) draw at most five options; anything past the fifth can't be clicked. */
const MAX_MENU_OPTIONS = 5;
const NEXT_PAGE = "Next page";
const PREVIOUS_PAGE = "Previous page";

/**
 * A page of altars, topped by "Last teleport (<altar>)", then "Next page" and "Previous page". Every page holds at
 * most MAX_MENU_OPTIONS entries, so Next/Previous are always drawn and clickable. Both wrap around.
 */
function showPage(player, page) {
  const { DialogueChainBuilder, OptionDialogue } = api.core;
  const pages = Math.ceil(ALTARS.length / PAGE_SIZE);
  const current = ((page % pages) + pages) % pages;
  const shown = ALTARS.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);
  const last = lastAltar(player);
  const labels = ["Last teleport" + (last ? ` (${last.label})` : ""), ...shown.map((altar) => altar.label)];
  let nextIndex = -1;
  let previousIndex = -1;
  if (pages > 1) {
    nextIndex = labels.length;
    labels.push(NEXT_PAGE);
    previousIndex = labels.length;
    labels.push(PREVIOUS_PAGE);
  }
  player.getDialogueManager().startDialogues(new DialogueChainBuilder().add(
    new OptionDialogue(0, {
      executeOption(option) {
        const index = Number(option) - 1;
        const altarIndex = index - 1; // option 1 is "Last teleport"
        if (index === 0) lastTeleport(player);
        else if (altarIndex >= 0 && altarIndex < shown.length) teleportToAltar(player, shown[altarIndex]);
        // Open the next menu straight away; nothing may close the chatbox after it.
        else if (index === nextIndex) showPage(player, current + 1);
        else if (index === previousIndex) showPage(player, current - 1);
        else player.getPacketSender().sendInterfaceRemoval();
      },
    }, ...labels).setTitle(`Where would you like to go? (${current + 1}/${pages})`),
  ));
}

function talkToWizard(event) {
  if (!isEnabled() || !isOurWizard(event?.npc)) return false;
  showPage(event.player, 0);
  event.handled = true;
  return true;
}

// ---------------------------------------------------------------- quest locks on crafting

let questBypassDepth = 0;

/**
 * Before hooks: the Death Altar (Mourning's End Part II) and the Astral Altar (Lunar Diplomacy) craft for players
 * without those quests. The click is dispatched again while the player's stage for that quest reads complete; the
 * saved stage is put back straight after, so quest progress is not changed.
 */
function liftCraftQuestLock(event) {
  if (!event?.player || questBypassDepth > 0 || !isEnabled()) return;
  if (String(event.option ?? "").toLowerCase() !== "craft-rune") return;
  const objectId = event.objectId ?? event.object?.getId?.();
  const quest = objectId === DEATH_ALTAR ? [MOURNINGS_END_PART_II_STAGE, MOURNINGS_END_PART_II_COMPLETE]
    : objectId === ASTRAL_ALTAR ? [LUNAR_DIPLOMACY_STAGE, LUNAR_DIPLOMACY_COMPLETE] : null;
  if (!quest) return;
  const player = event.player;
  const [attribute, completeStage] = quest;
  const saved = player.getAttribute(attribute);
  const stage = Number(saved);
  if (Number.isFinite(stage) && stage >= completeStage) return; // the quest is done: the normal handlers run
  player.setAttribute(attribute, completeStage);
  questBypassDepth++;
  try {
    pluginManager().emitObjectInteraction(event);
  } finally {
    questBypassDepth--;
    if (saved === undefined || saved === null) player.setAttribute(attribute, 0);
    else player.setAttribute(attribute, saved);
  }
  event.handled = true;
}

module.exports = {
  name: "ValRcEssenceAndAltarWizard",
  description: "Rune, Pure and Daeyalt essence (noted) in the skilling shops 44 and 21, and a Wizard at (3101, 3506) in Edgeville who teleports to every Runecrafting altar (Val).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Runecrafting essence in the skilling shops and the Edgeville altar wizard",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Sells Rune essence (15), Pure essence (20) and Daeyalt essence (250), noted, in shops 44 and 21; spawns a Wizard at (3101, 3506) who teleports beside every Runecrafting altar; lets players without Mourning's End Part II or Lunar Diplomacy craft at the Death and Astral altars.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core ?? null;
    api.onServerStartup?.(() => { addStock(); spawnWizard(); installDarkFragmentsDelivery(); });
    api.onCustomEvent("shop:opened", onShopOpened);
    api.onCustomEvent("shop:delivery", deliverNoted);
    api.onCustomEvent("shop:can-sell", refuseBuyback);
    api.onCustomEvent("shop:keep-stock", keepStock);
    api.persistAttribute?.(LAST_ATTRIBUTE, null);
    api.onNpcInteraction(WIZARD_NAME, { "Talk-to": talkToWizard });
    api.onBeforeObjectInteraction?.(liftCraftQuestLock);
  },
  _test: {
    SWITCH, SHOPS, UNLIMITED, ESSENCE_STOCK, POUCH_STOCK, POUCH_PRICE, POUCH_FORMS, DARK_ESSENCE_FRAGMENTS, DARK_FRAGMENTS_PRICE, MAX_FRAGMENTS, buyDarkFragments, installDarkFragmentsDelivery, RUNE_ESSENCE, PURE_ESSENCE, DAEYALT_ESSENCE,
    WIZARD_ID, WIZARD_NAME, WIZARD_POS, ALTARS, PAGE_SIZE,
    isEnabled, addStock, spawnWizard, isOurWizard, deliverNoted, refuseBuyback, noteFor, talkToWizard, showPage,
    teleportToAltar, liftCraftQuestLock, LAST_ATTRIBUTE, lastAltar, lastTeleport,
  },
};
