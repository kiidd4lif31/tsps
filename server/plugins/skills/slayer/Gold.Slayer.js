"use strict";

/**
 * Val's Slayer gold sources (from the Slayer gold research):
 *  - The OSRS on-task drop-rate boosts the drop data notes but never applied (drake claw and
 *    tooth 1/512 on task against 1/2,560 off, basilisk jaw 1/1,000 against 1/5,000, the wyrm and
 *    drake dragon weapons 1/2,000 against 1/10,000, the regular Hydra's pre-roll uniques about
 *    five times as often, and the others listed in ON_TASK_BOOSTS). "npc-drops:chance" rules that
 *    lift each named row to its on-task rate, only while the kill counts for the player's task.
 *  - A coin bonus for each finished task: Slayer:taskCoinBonusPerPoint (default 25,000) coins
 *    times the master's base points, so a Duradel task pays 375,000. Masters with no base points
 *    (Turael, Aya, Spria, and so reset tasks) pay nothing. On "slayer:task-completed".
 *  - Training cash drops pay Slayer:onTaskTrainingCashMultiplier (default 1.5) times the coins
 *    when the kill counts toward the current task.
 *  - The Edgeville hub's Slayer master (Nieve) buys ensouled heads for 10,000 to 50,000 coins
 *    each by reanimation tier, and Larran's keys for Slayer:larransKeyPrice (default 120,000).
 *  - Superiors keep their OSRS uniques and add one roll on the normal monster's drop table.
 */
const Data = require("./Data.Slayer");
const Tasks = require("./Tasks.Slayer");

const COINS = 995;
const KRYSTILIA = 7;
const EDGEVILLE_MASTER_ID = 6797;

const TASK_COIN_BONUS_CONFIG = "Slayer:taskCoinBonusPerPoint";
const DEFAULT_TASK_COIN_BONUS = 25000;
const TRAINING_CASH_MULTIPLIER_CONFIG = "Slayer:onTaskTrainingCashMultiplier";
const DEFAULT_TRAINING_CASH_MULTIPLIER = 1.5;
const LARRANS_KEY_PRICE_CONFIG = "Slayer:larransKeyPrice";
const DEFAULT_LARRANS_KEY_PRICE = 120000;
const TRAINING_CASH_COIN_DROP = "Training cash drop";

const LARRANS_KEY = 23490;
const SUPERIOR_EXTRA_ROLLS = 1;

/**
 * On-task boosts, from the notes in npc-drops.json (and the Wiki's on-task altrarity for the
 * regular Hydra's pre-roll rows and the wyrm's other dragon weapons, which share the shortsword's note).
 * npcs: the killed NPC names (lowercase). items: item name -> on-task chance, 1 in outOf.
 * assigned: the boost needs the task to be assigned, not the kill to count (mossy keys, Wiki:
 * "even if the kill doesn't progress the task"; never from Krystilia).
 */
const ON_TASK_BOOSTS = [
  { npcs: ["drake"], items: { "Drake's claw": 512, "Drake's tooth": 512, "Dragon thrownaxe": 2000, "Dragon knife": 2000 } },
  { npcs: ["basilisk knight"], items: { "Basilisk jaw": 1000 } },
  { npcs: ["wyrm"], items: { "Dragon shortsword": 2000, "Dragon harpoon": 2000, "Dragon knife": 2000, "Dragon thrownaxe": 2000 } },
  { npcs: ["lava strykewyrm"], items: { "Dragon metal sheet": 45 } },
  { npcs: ["hydra"], items: { "Hydra's eye": 360.72, "Hydra's fang": 360.72, "Hydra's heart": 360.72, "Hydra tail": 1001, "Dragon thrownaxe": 2000, "Dragon knife": 2001 } },
  { npcs: ["aquanite"], items: { "Aquanite tendon": 750 } },
  { npcs: ["araxyte"], items: { "Aranea boots": null }, factor: 2.5 },
  { npcs: ["gryphon"], items: { "Horn of Plenty (empty)": 1000 } },
  { npcs: ["frost dragon"], items: { "Dragon metal sheet": 40 } },
  { npcs: ["tzkal-zuk"], items: { "Jal-Nib-Rek": 75 } },
  { npcs: ["moss giant"], items: {}, mossyKey: true, assigned: "moss giants" },
  { npcs: ["bryophyta"], items: { "Mossy key": 8 }, assigned: "moss giants" },
];

/**
 * Ensouled heads by reanimation spell tier (Wiki, Ensouled head): [unnoted id, name, price].
 * Noted forms are the unnoted id + 1.
 */
const HEAD_TIERS = [
  { tier: "Basic", price: 10000, heads: [[13448, "Ensouled goblin head"], [13451, "Ensouled monkey head"], [13454, "Ensouled imp head"], [13457, "Ensouled minotaur head"], [13460, "Ensouled scorpion head"], [13463, "Ensouled bear head"], [13466, "Ensouled unicorn head"]] },
  { tier: "Adept", price: 20000, heads: [[13469, "Ensouled dog head"], [13472, "Ensouled chaos druid head"], [13475, "Ensouled giant head"], [13478, "Ensouled ogre head"], [13481, "Ensouled elf head"], [13484, "Ensouled troll head"], [13487, "Ensouled horror head"]] },
  { tier: "Expert", price: 35000, heads: [[13490, "Ensouled kalphite head"], [13493, "Ensouled dagannoth head"], [13496, "Ensouled bloodveld head"], [13499, "Ensouled tzhaar head"], [13502, "Ensouled demon head"], [26997, "Ensouled hellhound head"]] },
  { tier: "Master", price: 50000, heads: [[13505, "Ensouled aviansie head"], [13508, "Ensouled abyssal head"], [13511, "Ensouled dragon head"]] },
];

const SELL_OPTION = "I'd like to sell you my ensouled heads and Larran's keys.";
const SELL_ACTION = "slayer_sell_heads_keys";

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

const taskCoinBonusPerPoint = () => Math.floor(numberConfig(TASK_COIN_BONUS_CONFIG, DEFAULT_TASK_COIN_BONUS));
const trainingCashMultiplier = () => numberConfig(TRAINING_CASH_MULTIPLIER_CONFIG, DEFAULT_TRAINING_CASH_MULTIPLIER);
const larransKeyPrice = () => Math.floor(numberConfig(LARRANS_KEY_PRICE_CONFIG, DEFAULT_LARRANS_KEY_PRICE));
const coinsText = (amount) => amount.toLocaleString("en-US");

function npcName(npc, npcId) {
  const name = (npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.())?.getName?.();
  if (name) return String(name);
  return Number.isInteger(npcId) ? String(core.NpcDefinition.forId(npcId)?.getName?.() ?? "") : "";
}

/** Whether the kill of npc counts toward the player's current task. */
function countsForTask(player, npc, npcId) {
  if (!player) return false;
  const request = { player, npc: npc ?? null, onTask: false, assignedOnly: true };
  if (!npc && Number.isInteger(npcId)) request.npcId = npcId;
  if (!npc && !Number.isInteger(npcId)) return false;
  api.emitCustomEvent("slayer:on-task", request);
  return request.onTask === true;
}

/** Coins go to the inventory, or to the ground under the player when it has no room for them. */
function giveCoins(player, amount) {
  const inventory = player.getInventory();
  if (typeof inventory.forceAdd === "function") {
    inventory.forceAdd(player, new core.Item(COINS, amount));
    return;
  }
  if (typeof inventory.adds === "function") inventory.adds(COINS, amount);
}

// --- 1. On-task drop-rate boosts

function exact(name) {
  return new RegExp("^" + name.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&") + "$", "i");
}

let dropsNpcs = null;
/** The mossy key's on-task rate depends on where the giant is (Wiki): 1/75, or 1/40 in Iorwerth Dungeon. */
function isIorwerthMossGiant(npcId) {
  if (!dropsNpcs) {
    try {
      dropsNpcs = require("../../../data/definitions/npc-drops.json").npcs;
    } catch {
      dropsNpcs = {};
    }
  }
  return (dropsNpcs[String(npcId)]?.tables ?? []).includes("moss_giant_iorwerth_dungeon");
}

function dropChance(request) {
  if (!request?.player || !Array.isArray(request.rules)) return;
  const npcId = request.npcId ?? request.npc?.getId?.();
  const name = String(request.source ?? npcName(request.npc, npcId)).toLowerCase();
  const boosts = ON_TASK_BOOSTS.filter((boost) => boost.npcs.includes(name));
  if (!boosts.length) return;
  const task = Tasks.current(request.player);
  if (!task) return;
  for (const boost of boosts) {
    if (boost.assigned) {
      if (task.masterId === KRYSTILIA) continue;
      if (String(task.task?.name ?? "").toLowerCase() !== boost.assigned) continue;
    } else if (!countsForTask(request.player, request.npc, npcId)) {
      continue;
    }
    for (const [item, outOf] of Object.entries(boost.items)) {
      if (outOf) request.rules.push({ pattern: exact(item), outOf });
      else if (boost.factor) request.rules.push({ pattern: exact(item), multiplier: boost.factor });
    }
    if (boost.mossyKey) {
      // Moss giants: 1/150 -> 1/75, Iorwerth Dungeon 1/120 -> 1/40; a multiplier keeps each table's own rate.
      request.rules.push({ pattern: exact("Mossy key"), multiplier: isIorwerthMossGiant(npcId) ? 3 : 2 });
    }
  }
}

// --- 2. Coin bonus per finished task

function taskCompleted({ player, master }) {
  if (!player) return;
  const base = Number(Data.get().masters.get(master)?.points ?? 0);
  if (!(base > 0)) return;
  const coins = taskCoinBonusPerPoint() * base;
  if (coins <= 0) return;
  giveCoins(player, coins);
  // No chat line: a task's end is told a tick later (recorded order), and an extra line would shift it.
}

// --- 3. Training cash drops on task

/** "npc-drops:coin-drop" { player, npc, npcId, amount, label }: scales a training cash drop on task. */
function coinDrop(request) {
  if (!request?.player || request.label !== TRAINING_CASH_COIN_DROP) return;
  if (!countsForTask(request.player, request.npc, request.npcId)) return;
  request.amount = Math.floor(Number(request.amount) * trainingCashMultiplier());
}

// --- 5. Superiors: one extra roll on the normal monster's table

function superiorRewards(rewards) {
  if (!rewards) return;
  rewards.extraRolls = (Number(rewards.extraRolls) || 0) + SUPERIOR_EXTRA_ROLLS;
}

// --- 4 and 6. The Edgeville master buys ensouled heads and Larran's keys

const headPrices = new Map();
for (const tier of HEAD_TIERS) {
  for (const [id, name] of tier.heads) {
    headPrices.set(id, { price: tier.price, name, tier: tier.tier });
    headPrices.set(id + 1, { price: tier.price, name, tier: tier.tier });
  }
}

function isEdgevilleMaster(definition, npcId) {
  return npcId === EDGEVILLE_MASTER_ID || definition?.getId?.() === EDGEVILLE_MASTER_ID;
}

function inventoryCount(player, id) {
  return Number(player.getInventory()?.getAmount?.(id) ?? 0);
}

/** What the master would pay for everything sellable in the inventory: [{ ids, name, count, price }]. */
function sellables(player) {
  const rows = [];
  const heads = new Map();
  for (const [id, head] of headPrices) {
    const count = inventoryCount(player, id);
    if (count <= 0) continue;
    let row = heads.get(head.name);
    if (!row) {
      row = { ids: [], name: head.name, count: 0, price: head.price };
      heads.set(head.name, row);
      rows.push(row);
    }
    row.ids.push(id);
    row.count += count;
  }
  const keys = inventoryCount(player, LARRANS_KEY);
  if (keys > 0) rows.push({ ids: [LARRANS_KEY], name: "Larran's key", count: keys, price: larransKeyPrice() });
  return rows;
}

function sell(player) {
  const rows = sellables(player);
  if (!rows.length) {
    player.sendMessage("You have no ensouled heads or Larran's keys to sell.");
    return 0;
  }
  let total = 0;
  const parts = [];
  for (const row of rows) {
    let sold = 0;
    for (const id of row.ids) {
      const have = Math.min(row.count - sold, inventoryCount(player, id));
      if (have > 0) player.getInventory().deleteNumber(id, have);
      sold += have;
    }
    total += sold * row.price;
    parts.push(sold + " x " + row.name);
  }
  if (total > 0) giveCoins(player, total);
  player.sendMessage("You sell " + parts.join(", ") + " for " + coinsText(total) + " coins.");
  console.log("[Slayer] buyback: " + (player.getUsername?.() ?? "?") + " sold " + parts.join(", ") + " for " + total + " coins");
  return total;
}

function menu(notice) {
  if (!isEdgevilleMaster(notice?.definition, notice?.npcId) || !Array.isArray(notice.options)) return;
  if (!notice.options.some((option) => option?.text === "I need another assignment.")) return;
  if (notice.options.some((option) => option?.text === SELL_OPTION)) return;
  notice.options = [...notice.options, { text: SELL_OPTION, steps: [] }];
}

function choice(event) {
  if (!event?.player || event.option !== SELL_OPTION) return;
  if (!isEdgevilleMaster(event.definition, event.npcId)) return;
  event.end = true;
  const player = event.player;
  const rows = sellables(player);
  if (!rows.length) {
    player.sendMessage("You have no ensouled heads or Larran's keys to sell.");
    return;
  }
  const total = rows.reduce((sum, row) => sum + row.count * row.price, 0);
  const list = rows.map((row) => row.count + " x " + row.name + " (" + coinsText(row.price) + " each)").join(", ");
  const steps = [
    { npc: "I'll buy " + list + " for " + coinsText(total) + " coins." },
    { type: "choice", options: [
      { text: "Yes, sell them for " + coinsText(total) + " coins.", steps: [{ type: "action", action: SELL_ACTION }, { type: "end" }] },
      { text: "No, thanks.", steps: [{ type: "end" }] },
    ] },
  ];
  const request = { player, npc: event.npc, npcId: event.npcId ?? event.definition?.getId?.(), select: () => steps, handled: false };
  const start = () => {
    api.emitCustomEvent("npc-dialogue:start", request);
    if (request.handled !== true) player.sendMessage("The Slayer master can't talk right now.");
  };
  if (event.immediate) start();
  else queueMicrotask(start);
}

function dialogueAction(request) {
  if (request?.action !== SELL_ACTION || !request.player) return;
  request.handled = true;
  sell(request.player);
}

/** Using a head or key on the Edgeville master makes the same offer. */
function itemOnNpc(event) {
  if (event?.handled || !event?.player) return;
  if (!isEdgevilleMaster(event.definition, event.npcId)) return;
  const id = event.itemId ?? event.item?.getId?.();
  if (!headPrices.has(id) && id !== LARRANS_KEY) return;
  event.handled = true;
  choice({ player: event.player, option: SELL_OPTION, definition: event.definition, npcId: event.npcId, npc: event.target, immediate: true });
}

function attach(pluginApi) {
  pluginApi.onCustomEvent("npc-drops:chance", dropChance);
  pluginApi.onCustomEvent("slayer:task-completed", taskCompleted);
  pluginApi.onCustomEvent("npc-drops:coin-drop", coinDrop);
  pluginApi.onCustomEvent("slayer:superior-rewards", superiorRewards);
  pluginApi.onCustomEvent("npc-dialogue:menu", menu);
  pluginApi.onCustomEvent("npc-dialogue:choice", choice);
  pluginApi.onCustomEvent("npc-dialogue:action", dialogueAction);
  pluginApi.onItemOnNpc?.(itemOnNpc);
}

module.exports = {
  init,
  attach,
  ON_TASK_BOOSTS,
  HEAD_TIERS,
  SELL_OPTION,
  SELL_ACTION,
  EDGEVILLE_MASTER_ID,
  LARRANS_KEY,
  _test: { dropChance, taskCompleted, coinDrop, superiorRewards, menu, choice, dialogueAction, itemOnNpc, sell, sellables, headPrices },
};
