"use strict";

/**
 * Val's Slayer tuning (from the Slayer money-maker research):
 *  - Slayer points per task multiplied by one setting, Slayer:pointsMultiplier (default 3), so the
 *    boosted XP rates (15x skilling on Normal) don't leave players short of points. It rides on
 *    "slayer:task-reward", so streak milestones scale the same way; league passives stack on top.
 *  - A Slayer supplies shop paid in Slayer points: potions, cannonballs, task finishers, bracelets,
 *    and brimstone and Larran's keys. It buys nothing back, so supplies can't be turned into points.
 *    Opened from a Slayer master's Talk-to menu.
 *  - A gold task skip at a Slayer master, Slayer:goldSkipPrice coins (default 250,000), with a
 *    confirmation. Like the points cancel it only clears the task, so the streak stays.
 */
const Data = require("./Data.Slayer");
const State = require("./State.Slayer");
const Tasks = require("./Tasks.Slayer");
const Masters = require("./Masters.Slayer");

const POINTS_MULTIPLIER_CONFIG = "Slayer:pointsMultiplier";
const DEFAULT_POINTS_MULTIPLIER = 3;
const GOLD_SKIP_PRICE_CONFIG = "Slayer:goldSkipPrice";
const DEFAULT_GOLD_SKIP_PRICE = 250000;
const COINS = 995;

/** Plugin-owned shop id, clear of shops.json and custom-shops.json. */
const SUPPLIES_SHOP_ID = 9045;
const SUPPLIES_CURRENCY = "SLAYER POINTS";

/**
 * [item id, stock, price in Slayer points per item, bundle size for the price note].
 * Ids checked against the cache item definitions.
 */
const SUPPLIES = [
  { id: 2434, name: "Prayer potion(4)", stock: 1000, price: 2 },
  { id: 3024, name: "Super restore(4)", stock: 1000, price: 2 },
  { id: 12695, name: "Super combat potion(4)", stock: 1000, price: 3 },
  { id: 22209, name: "Extended super antifire(4)", stock: 1000, price: 3 },
  { id: 2, name: "Steel cannonball", stock: 100000, price: 1, per: 20 },
  { id: 4161, name: "Bag of salt", stock: 1000, price: 1 },
  { id: 6696, name: "Ice cooler", stock: 1000, price: 1 },
  { id: 7421, name: "Fungicide spray 10", stock: 500, price: 2 },
  { id: 4162, name: "Rock hammer", stock: 500, price: 1 },
  { id: 21183, name: "Bracelet of slaughter", stock: 500, price: 10 },
  { id: 21177, name: "Expeditious bracelet", stock: 500, price: 10 },
  { id: 23083, name: "Brimstone key", stock: 500, price: 25 },
  { id: 23490, name: "Larran's key", stock: 500, price: 15 },
];

const SUPPLIES_OPTION = "I'd like to buy Slayer supplies with Slayer points.";
const SKIP_OPTION = "Can I skip my task for {price} coins?";
const NO_TASK = "You don't have a Slayer task to skip.";
const NOT_ENOUGH_COINS = "You need {price} coins to skip your task.";
const SKIPPED = "Your task has been skipped for {price} coins. Your task streak is unaffected.";

let api = null;
let core = null;

function init(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
}

function numberConfig(key, fallback) {
  const value = Number(api?.getPluginConfig?.(key, fallback) ?? fallback);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function pointsMultiplier() {
  return numberConfig(POINTS_MULTIPLIER_CONFIG, DEFAULT_POINTS_MULTIPLIER);
}

function goldSkipPrice() {
  return Math.floor(numberConfig(GOLD_SKIP_PRICE_CONFIG, DEFAULT_GOLD_SKIP_PRICE));
}

const coinsText = (amount) => amount.toLocaleString("en-US");

// --- Points multiplier

/** "slayer:task-reward": scale the completed task's points, streak milestones included. */
function taskReward(reward) {
  if (!reward) return;
  const multiplier = pointsMultiplier();
  reward.multiplier = (Number(reward.multiplier) || 1) * multiplier;
}

// --- Supplies shop (Slayer points)

function points(player) {
  return State.varbit(player, "slayer_points");
}

const pointsCurrency = {
  name: "Slayer points",
  amount: (player) => points(player),
  add: (player, value) => State.setVarbit(player, "slayer_points", points(player) + Math.max(0, Math.floor(value))),
  remove: (player, value) => State.setVarbit(player, "slayer_points", Math.max(0, points(player) - Math.max(0, Math.floor(value)))),
};

function registerSuppliesShop() {
  const { ShopDefinition, ShopManager } = core;
  api.registerShopCurrency?.(SUPPLIES_CURRENCY, pointsCurrency);
  if (ShopManager.hasShop?.(SUPPLIES_SHOP_ID)) return;
  const stock = SUPPLIES.map((entry) => ({ id: entry.id, amount: entry.stock, restockTicks: 100, price: entry.price }));
  ShopManager.registerShop(new ShopDefinition(SUPPLIES_SHOP_ID, "Slayer Supplies", SUPPLIES_CURRENCY, stock, 100, 100, 100,
    "slayer-tuning", { buysNothing: true }));
}

function openSuppliesShop(player) {
  registerSuppliesShop();
  core.ShopManager.open(player, SUPPLIES_SHOP_ID, true);
}

// --- Gold task skip

function coins(player) {
  return Number(player.getInventory()?.getAmount?.(COINS) ?? 0);
}

/** Skips the current task for coins; the streak is kept, as with the points cancel. */
function goldSkip(player) {
  if (!Tasks.current(player)) {
    player.sendMessage(NO_TASK);
    return false;
  }
  const price = goldSkipPrice();
  if (coins(player) < price) {
    player.sendMessage(NOT_ENOUGH_COINS.replace("{price}", coinsText(price)));
    return false;
  }
  if (price > 0) player.getInventory().deleteNumber(COINS, price);
  const task = Tasks.current(player);
  Tasks.clear(player);
  player.sendMessage(SKIPPED.replace("{price}", coinsText(price)));
  console.log("[Slayer] gold skip: " + (player.getUsername?.() ?? "?") + " paid " + price + " coins to skip task "
    + (task?.taskId ?? "?") + " from master " + (task?.masterId ?? "?"));
  return true;
}

function offerGoldSkip(player, master, npc, npcId) {
  if (!Tasks.current(player)) {
    player.sendMessage(NO_TASK);
    return;
  }
  const price = goldSkipPrice();
  if (coins(player) < price) {
    player.sendMessage(NOT_ENOUGH_COINS.replace("{price}", coinsText(price)));
    return;
  }
  const steps = [
    { npc: "I can skip your current task for " + coinsText(price) + " coins. Your task streak will not be affected." },
    { type: "choice", options: [
      { text: "Yes, skip my task for " + coinsText(price) + " coins.", steps: [
        { type: "action", action: GOLD_SKIP_ACTION, target: master?.names?.[0] ?? "" }, { type: "end" }] },
      { text: "No, thanks.", steps: [{ type: "end" }] },
    ] },
  ];
  const request = { player, npc, npcId, select: () => steps, handled: false };
  api.emitCustomEvent("npc-dialogue:start", request);
  if (request.handled !== true) player.sendMessage("The Slayer master can't talk right now.");
}

const GOLD_SKIP_ACTION = "slayer_gold_skip";

function dialogueAction(request) {
  if (request?.action !== GOLD_SKIP_ACTION || !request.player) return;
  request.handled = true;
  goldSkip(request.player);
}

// --- Master's Talk-to menu

function masterOf(definition, player) {
  if (!definition || !Data.masterForNpcName(definition.getName?.())) return null;
  return Masters.masterFor(definition, player);
}

/** Adds the supplies and gold skip options to a master's first Talk-to menu. */
function menu(notice) {
  const master = masterOf(notice?.definition, notice?.player);
  if (!master || !Array.isArray(notice.options)) return;
  if (!notice.options.some((option) => option?.text === "I need another assignment.")) return;
  if (notice.options.some((option) => option?.text === SUPPLIES_OPTION)) return;
  const skip = SKIP_OPTION.replace("{price}", coinsText(goldSkipPrice()));
  notice.options = [...notice.options, { text: SUPPLIES_OPTION, steps: [] }, { text: skip, steps: [] }];
}

function choice(event) {
  if (!event?.player) return;
  const skip = SKIP_OPTION.replace("{price}", coinsText(goldSkipPrice()));
  if (event.option !== SUPPLIES_OPTION && event.option !== skip) return;
  const master = masterOf(event.definition, event.player);
  if (!master) return;
  event.end = true;
  const player = event.player;
  const npc = event.npc;
  const npcId = event.npcId ?? event.definition?.getId?.();
  if (event.option === SUPPLIES_OPTION) queueMicrotask(() => openSuppliesShop(player));
  else queueMicrotask(() => offerGoldSkip(player, master, npc, npcId));
}

function attach(pluginApi) {
  pluginApi.onCustomEvent("slayer:task-reward", taskReward);
  pluginApi.onCustomEvent("npc-dialogue:menu", menu);
  pluginApi.onCustomEvent("npc-dialogue:choice", choice);
  pluginApi.onCustomEvent("npc-dialogue:action", dialogueAction);
  pluginApi.onServerStartup?.(() => registerSuppliesShop());
}

module.exports = {
  init,
  attach,
  SUPPLIES,
  SUPPLIES_SHOP_ID,
  SUPPLIES_CURRENCY,
  SUPPLIES_OPTION,
  SKIP_OPTION,
  GOLD_SKIP_ACTION,
  DEFAULT_POINTS_MULTIPLIER,
  DEFAULT_GOLD_SKIP_PRICE,
  _test: { taskReward, menu, choice, dialogueAction, goldSkip, openSuppliesShop, registerSuppliesShop, pointsCurrency, pointsMultiplier, goldSkipPrice },
};
