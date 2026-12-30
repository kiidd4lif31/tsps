/**
 * Val: Boss & Barrows Mystery Box.
 *
 * - A Boss mystery box (custom item 50007, the classic Mystery box 6199's look) drops at 1/750 from every
 *   boss drop table except Brutus, and at 1/750 from the Barrows rewards chest. 6199 itself is left alone:
 *   it is the Quiz Master's random-event Mystery box, whose "Open" belongs to that event.
 * - Boss loot: "npc-drops:roll" is judged a game tick... see considerRoll. The Doom of Mokhaiotl and the
 *   Gauntlet reward chests emit their roll without an npc id, so they are recognised by the
 *   "doom:delve-defeated" / Gauntlet "combat-achievements:kill" that comes right before the chest is opened.
 * - Opening: the box is consumed and the prize pre-rolled at once, then the chatbox object box (group 193,
 *   the interface every item dialogue uses) cycles through prizes, slowing down, and lands on the prize.
 *   Closing the box, walking away or logging out mid-roll still hands over the pre-rolled prize; a prize
 *   still owed at a crash or logout is saved and paid on the next login.
 */
const BOX = 50007;
const DROP_RATE = 750;
const BARROWS_CHEST_SOURCE = 61;
const PENDING_ATTRIBUTE = "val-boss-mystery-box:pending";

/** Object box (chatbox item dialogue), as ItemStatementDialogue and SpiritTrees use it. */
const OBJECTBOX = 193;
const OBJECTBOX_UNIVERSE = OBJECTBOX << 16;
const OBJECTBOX_ITEM = (OBJECTBOX << 16) | 1;
const OBJECTBOX_TEXT = (OBJECTBOX << 16) | 2;
const OBJECTBOX_BUTTONS_SCRIPT = 2868;
const ITEM_ZOOM = 400;
const ROLL_SOUND = 2266;
const REWARD_SOUND = 2396;
/** Ticks each shown prize stays up before the next one; the last step lands on the prize. */
const STEP_DELAYS = [1, 1, 1, 1, 2, 2, 2, 3, 3, 4];

const BRUTUS_IDS = new Set([15625, 15626, 15627, 15628, 15629]);
/** Bosses whose loot rolls through "npc-drops:roll", from BossCoinDrops' death list plus the bosses that
 * hold or re-roll their own loot (Nex, Nightmare, Hueycoatl, Yama, Zalcano, Shellbane gryphon, Mad Angel,
 * Phantom Muspah forms, the Royal Titans' corpses), without Brutus. */
const BOSS_IDS = new Set([
  239, 2642, 319, 494, 496, 499, 965, 4304, 2042, 2043, 2044, 2054, 2205, 2215, 2265, 2266, 2267, 3129, 3162,
  5779, 5862, 5863, 5866, 5886, 5887, 5888, 5889, 5890, 5891, 5908, 6609, 6610, 6611, 6612, 6615, 6618, 6619,
  7221, 7222, 7286, 7416, 7806, 7888, 7889, 7979, 8633, 8059, 8061, 8195, 8583, 11192,
  8615, 8616, 8617, 8618, 8619, 8620, 8621, 8622, 8713, 11992, 11993, 11994, 11995, 11998,
  12073, 12074, 12075, 12076, 12077, 12078, 12079, 12080, 12081, 12082,
  12166, 12167, 12191, 12192, 12196, 12204, 12205, 12214, 12223, 13656, 12596, 14147, 14148, 14149,
  13668, 13669, 13685, 13686, 14176, 14157, 15742, 16305, 16306, 16307, 16308, 16314,
  11278, 11279, 11280, 11281, 11282,
  378, 9425, 9426, 9427, 9428, 9429, 9430, 9431, 9432, 9433, 9460, 377, 9416, 9417, 9418, 9419, 9420, 9421,
  9422, 9423, 9424, 11153, 11154, 11155,
  14009, 14010, 14011, 14012, 14013, 9049, 9050, 14860, 15010, 14707, 14708, 14709,
]);

const BARROWS_PIECES = [
  [4708, "Ahrim's hood"], [4710, "Ahrim's staff"], [4712, "Ahrim's robetop"], [4714, "Ahrim's robeskirt"],
  [4716, "Dharok's helm"], [4718, "Dharok's greataxe"], [4720, "Dharok's platebody"], [4722, "Dharok's platelegs"],
  [4724, "Guthan's helm"], [4726, "Guthan's warspear"], [4728, "Guthan's platebody"], [4730, "Guthan's chainskirt"],
  [4732, "Karil's coif"], [4734, "Karil's crossbow"], [4736, "Karil's leathertop"], [4738, "Karil's leatherskirt"],
  [4745, "Torag's helm"], [4747, "Torag's hammers"], [4749, "Torag's platebody"], [4751, "Torag's platelegs"],
  [4753, "Verac's helm"], [4755, "Verac's flail"], [4757, "Verac's brassard"], [4759, "Verac's plateskirt"],
];

/** Each tier: weight in percent, and its entries; an entry is one item or the Barrows pieces (one picked evenly). */
const TIERS = [
  { name: "Common", weight: 60, entries: [
    [[4151, "Abyssal whip"]], [[12004, "Kraken tentacle"]], BARROWS_PIECES, [[11840, "Dragon boots"]],
    [[12002, "Occult necklace"]], [[6585, "Amulet of fury"]], [[6737, "Berserker ring"]], [[6733, "Archers ring"]],
    [[6731, "Seers ring"]],
  ] },
  { name: "Uncommon", weight: 26, entries: [
    [[11802, "Armadyl godsword"]], [[11804, "Bandos godsword"]], [[11806, "Saradomin godsword"]], [[11808, "Zamorak godsword"]],
    [[11832, "Bandos chestplate"]], [[11834, "Bandos tassets"]], [[11826, "Armadyl helmet"]], [[11828, "Armadyl chestplate"]],
    [[11830, "Armadyl chainskirt"]], [[13239, "Primordial boots"]], [[13237, "Pegasian boots"]], [[13235, "Eternal boots"]],
    [[12902, "Toxic staff (uncharged)"]], [[13576, "Dragon warhammer"]], [[13263, "Abyssal bludgeon"]],
    [[12526, "Fury ornament kit"]], [[23237, "Berserker necklace ornament kit"]],
  ] },
  { name: "Rare", weight: 12, entries: [
    [[12924, "Toxic blowpipe (empty)"]], [[13652, "Dragon claws"]], [[19553, "Amulet of torture"]],
    [[19547, "Necklace of anguish"]], [[19544, "Tormented bracelet"]], [[19550, "Ring of suffering"]],
    [[22477, "Avernic defender hilt"]], [[21006, "Kodai wand"]],
    [[20062, "Torture ornament kit"]], [[22246, "Anguish ornament kit"]], [[23348, "Tormented ornament kit"]],
    [[20065, "Occult ornament kit"]], [[29781, "Coagulated venom"]],
  ] },
  { name: "Mega-rare", weight: 2, entries: [
    [[20997, "Twisted bow"]], [[22486, "Scythe of Vitur (uncharged)"]], [[27277, "Tumeken's shadow (uncharged)"]],
    [[12817, "Elysian spirit shield"]], [[26382, "Torva full helm"]], [[26384, "Torva platebody"]], [[26386, "Torva platelegs"]],
    [[21018, "Ancestral hat"]], [[21021, "Ancestral robe top"]], [[21024, "Ancestral robe bottom"]],
    [[27226, "Masori mask"]], [[27229, "Masori body"]], [[27232, "Masori chaps"]],
  ] },
];
const ALL_PRIZES = TIERS.flatMap((tier) => tier.entries.flat().map(([id]) => id));

let api = null;
const core = () => api.core;
const random = () => Math.random();
/** Players with a roll animation under way: player -> roll state. */
const rolling = new WeakMap();
/** Doom / Gauntlet loot rolls that carry no npc id: player -> source name, set just before the roll. */
const pendingSource = new WeakMap();

function pick(list) {
  return list[Math.floor(random() * list.length)];
}

/** Rolls a tier by weight, then an entry evenly, then a Barrows piece evenly. */
function rollPrize() {
  let roll = random() * TIERS.reduce((sum, tier) => sum + tier.weight, 0);
  const tier = TIERS.find((candidate) => (roll -= candidate.weight) < 0) ?? TIERS[0];
  const [id, name] = pick(pick(tier.entries));
  return { id, name, tier: tier.name };
}

function itemName(itemId) {
  return core().ItemDefinition.forId(itemId)?.getName?.() ?? "an item";
}

function broadcast(text) {
  core().World.getPlayers().forEach((reader) => reader?.sendMessage?.(text));
}

function isPlayer(player) {
  return Boolean(player) && (player.isPlayer?.() ?? true);
}

// ---- Dropping the box -------------------------------------------------------------------------

function bossName(npcId) {
  return core().CacheDefinitions?.getNpc?.(npcId)?.name ?? "a boss";
}

/** Hands a dropped box straight to the player (inventory, else bank, else the floor), so loot a boss holds back
 * or re-logs later can neither lose nor duplicate it. */
function giveBox(player, drops, sourceName, intoLoot) {
  const entry = drops && drops.length > 0 && typeof drops[0] === "object" && drops[0] !== null && "id" in drops[0] && !("itemId" in drops[0])
    ? { id: BOX, amount: 1 } : { itemId: BOX, amount: 1 };
  if (intoLoot && Array.isArray(drops)) drops.push(entry);
  else deliver(player, BOX, 1);
  player.sendMessage("<col=ef1020>You find a Boss mystery box! Open it to roll for a prize.</col>");
  broadcast("<col=ef1020>[News] " + player.getUsername() + " found a Boss mystery box from " + sourceName + "!</col>");
}

/**
 * "npc-drops:roll": decides eligibility and marks the event; the roll itself waits two microtasks, so the
 * "npc-drops:generated" handlers that hold loot back for a corpse (Araxxor, the Royal Titans) have run
 * and recorded it. A held-back death roll gives no chance; the later harvest/claim roll is the real loot.
 */
function considerRoll(event) {
  const player = event?.player;
  if (!isPlayer(player) || !Array.isArray(event.drops)) return;
  const npcId = Number.isInteger(event.npcId) ? event.npcId : event.npc?.getId?.();
  let source = null;
  if (Number.isInteger(npcId)) {
    if (BRUTUS_IDS.has(npcId) || !BOSS_IDS.has(npcId)) return;
    source = bossName(npcId);
  } else {
    source = pendingSource.get(player) ?? null;
    pendingSource.delete(player);
    if (!source) return;
  }
  const won = random() * DROP_RATE < 1;
  queueMicrotask(() => queueMicrotask(() => settleRoll(event, player, source, won)));
}

function settleRoll(event, player, source, won) {
  if (heldBackDrops.has(event.drops)) return;
  if (!won) return;
  giveBox(player, event.drops, source, false);
}

/** Loot arrays a corpse kept back (emptied and handled on "npc-drops:generated"). */
const heldBackDrops = new WeakSet();
function noteGenerated(event) {
  if (!Array.isArray(event?.drops)) return;
  queueMicrotask(() => {
    if (event.handled === true && event.drops.length === 0) heldBackDrops.add(event.drops);
  });
}

function doomDefeated({ player } = {}) {
  if (player) pendingSource.set(player, "the Doom of Mokhaiotl");
}

function gauntletKill({ player, monster } = {}) {
  if (player && (monster === "Crystalline Hunllef" || monster === "Corrupted Hunllef")) {
    pendingSource.set(player, monster === "Corrupted Hunllef" ? "the Corrupted Gauntlet" : "the Gauntlet");
  }
}

/** "barrows:chest-rewards" { player, rewards }: the box joins the chest's loot before it is handed over. */
function barrowsChest({ player, rewards } = {}) {
  if (!isPlayer(player) || !Array.isArray(rewards)) return;
  if (random() * DROP_RATE >= 1) return;
  rewards.push(new (core().Item)(BOX, 1));
  player.sendMessage("<col=ef1020>You find a Boss mystery box! Open it to roll for a prize.</col>");
  broadcast("<col=ef1020>[News] " + player.getUsername() + " found a Boss mystery box from the Barrows chest!</col>");
}

// ---- Opening the box --------------------------------------------------------------------------

function inventorySlotOf(player, slot, itemId) {
  const items = player.getInventory().getItems();
  if (Number.isInteger(slot) && items[slot]?.getId?.() === itemId) return slot;
  return items.findIndex((item) => item?.getId?.() === itemId);
}

function openBox(event) {
  const { player } = event;
  if (!isPlayer(player)) return false;
  if (!event._openSingle && api) {
    const req = { event, handled: false };
    api.emitCustomEvent("val-open-all:before-open", req);
    if (req.handled) return true;
  }
  if (rolling.has(player)) {
    player.sendMessage("You are already opening a Boss mystery box.");
    return true;
  }
  const slot = inventorySlotOf(player, event.slot, BOX);
  if (slot < 0) return false;
  if (typeof player.getInventory().deleteAtSlot === "function") player.getInventory().deleteAtSlot(slot, 1);
  else player.getInventory().delete(BOX, 1);
  refresh(player.getInventory());
  const prize = rollPrize();
  player.setAttribute(PENDING_ATTRIBUTE, prize.id);
  const state = { player, prize, step: 0, finished: false, shown: null };
  rolling.set(player, state);
  showRoll(state, pick(ALL_PRIZES), "The Boss mystery box is rolling...");
  scheduleStep(state);
  return true;
}

function showRoll(state, itemId, text) {
  const sender = state.player.getPacketSender();
  state.shown = itemId;
  sender.sendChatboxInterface(OBJECTBOX);
  sender.sendClientScript(OBJECTBOX_BUTTONS_SCRIPT, "");
  sender.sendInterfaceFlagsRange(OBJECTBOX_UNIVERSE, -1, -1, 0);
  sender.sendItemOnInterfaces(OBJECTBOX_ITEM, itemId, ITEM_ZOOM);
  sender.sendString(text, OBJECTBOX_TEXT);
}

function scheduleStep(state) {
  const delay = STEP_DELAYS[state.step];
  core().TaskManager?.submit?.(new (core().CountdownTask)(state.player, delay, () => advance(state)));
}

function advance(state) {
  if (state.finished) return;
  state.step++;
  const last = state.step >= STEP_DELAYS.length;
  if (last) {
    finish(state, true);
    return;
  }
  if (state.player.isRegistered?.() === false && state.player.getSession?.() != null) {
    // Logged out without the logout hook: still pay the pre-rolled prize.
    finish(state, false);
    return;
  }
  // The last few steps slow down onto prizes; every step but the end shows a random candidate.
  showRoll(state, pick(ALL_PRIZES), "The Boss mystery box is rolling...");
  try { state.player.getPacketSender().sendSoundEffect(ROLL_SOUND, 1, 0); } catch { /* no sound */ }
  scheduleStep(state);
}

/** Awards the pre-rolled prize once: to the inventory, or the bank when the inventory is full. */
function award(player, prizeId) {
  const { Item } = core();
  const item = new Item(prizeId, 1);
  const inventory = player.getInventory();
  const fits = inventory.getFreeSlots() > 0 || (item.getDefinition().isStackable() && inventory.containsNumber(prizeId));
  if (fits) {
    inventory.addItem(item);
    refresh(inventory);
    return "inventory";
  }
  try {
    player.getBank(0).add(item, false);
    return "bank";
  } catch {
    inventory.forceAdd(player, item);
    return "ground";
  }
}

function tierOf(prizeId) {
  return TIERS.find((tier) => tier.entries.flat().some(([id]) => id === prizeId))?.name ?? "Common";
}

function finish(state, animated) {
  if (state.finished) return;
  state.finished = true;
  const { player, prize } = state;
  rolling.delete(player);
  if (player.getAttribute(PENDING_ATTRIBUTE) == null) return;
  player.setAttribute(PENDING_ATTRIBUTE, null);
  const where = award(player, prize.id);
  const name = itemName(prize.id);
  if (animated) {
    try {
      showRoll(state, prize.id, "<col=ff981f>" + prize.tier + "!</col> You won: " + name + ".");
      player.getPacketSender().sendSoundEffect(REWARD_SOUND, 1, 0);
    } catch { /* interface gone */ }
  }
  player.sendMessage("<col=ef1020>Your Boss mystery box lands on a " + prize.tier.toLowerCase() + " prize: " + name + "!" +
    (where === "bank" ? " Your inventory was full, so it was sent to your bank." : where === "ground" ? " It was dropped at your feet." : "") + "</col>");
  if (prize.tier === "Rare" || prize.tier === "Mega-rare") {
    broadcast("<col=ef1020>[News] " + player.getUsername() + " opened a Boss mystery box and won a " + prize.tier.toLowerCase() +
      " prize: " + name + "!</col>");
  }
  api.emitCustomEvent("persistence:save", { player, reason: "boss-mystery-box" });
}

/** Interrupted mid-roll (closed the box, walked away): the pre-rolled prize is still awarded. */
function interrupt(player) {
  const state = rolling.get(player);
  if (state) finish(state, false);
}

function interfaceClosed({ player, interfaceId } = {}) {
  if (interfaceId === OBJECTBOX && player && rolling.has(player)) interrupt(player);
}

function moved({ player } = {}) {
  if (player && rolling.has(player)) interrupt(player);
}

function loggedOut({ player } = {}) {
  if (!player) return;
  const state = rolling.get(player);
  if (state) finish(state, false);
}

/** A prize owed from a roll cut short by a crash or a logout that could not pay it. */
function login({ player } = {}) {
  if (!player) return;
  const owed = player.getAttribute(PENDING_ATTRIBUTE);
  if (!Number.isInteger(owed)) return;
  player.setAttribute(PENDING_ATTRIBUTE, null);
  const where = award(player, owed);
  player.sendMessage("<col=ef1020>Your Boss mystery box prize, " + itemName(owed) + ", has been given to you" +
    (where === "bank" ? " (sent to your bank)" : "") + ".</col>");
}

/** Pays a prize still owed at logout before the player is saved. */
function payOwedOnLogout({ player } = {}) {
  if (!player) return;
  loggedOut({ player });
  const owed = player.getAttribute(PENDING_ATTRIBUTE);
  if (Number.isInteger(owed)) {
    player.setAttribute(PENDING_ATTRIBUTE, null);
    award(player, owed);
  }
}

function refresh(container) {
  try { container.refreshItems?.(); } catch { /* no client session */ }
}

function deliver(player, itemId, amount) {
  const { Item } = core();
  const inventory = player.getInventory();
  const item = new Item(itemId, amount);
  if (inventory.getFreeSlots() > 0) {
    inventory.addItem(item);
    refresh(inventory);
    return;
  }
  try { player.getBank(0).add(item, false); } catch { inventory.forceAdd(player, item); }
}

function init(pluginApi) {
  api = pluginApi;
  api.persistAttribute(PENDING_ATTRIBUTE, null);
}

module.exports = {
  name: "ValBossMysteryBox",
  description: "Val: a Boss mystery box drops at 1/750 from boss drop tables (not Brutus) and the Barrows chest, and opens with a rolling animation.",
  register(pluginApi) {
    init(pluginApi);
    pluginApi.onCustomEvent("npc-drops:roll", considerRoll);
    pluginApi.onCustomEvent("npc-drops:generated", noteGenerated);
    pluginApi.onCustomEvent("doom:delve-defeated", doomDefeated);
    pluginApi.onCustomEvent("combat-achievements:kill", gauntletKill);
    pluginApi.onCustomEvent("barrows:chest-rewards", barrowsChest);
    pluginApi.onItemAction("Boss mystery box", { Open: openBox });
    pluginApi.onCustomEvent("interface:closed", interfaceClosed);
    pluginApi.onPlayerLocationChange(moved);
    pluginApi.onPlayerLogout(payOwedOnLogout);
    pluginApi.onPlayerDisconnect(payOwedOnLogout);
    pluginApi.onPlayerLogin(login);
  },
  _test: { TIERS, ALL_PRIZES, BOSS_IDS, BRUTUS_IDS, BOX, DROP_RATE, STEP_DELAYS, rollPrize, considerRoll, settleRoll, noteGenerated,
    barrowsChest, openBox, finish, interrupt, login, doomDefeated, gauntletKill, rolling, PENDING_ATTRIBUTE, tierOf, init,
    isBoss: (npcId) => !BRUTUS_IDS.has(npcId) && BOSS_IDS.has(npcId) },
};
