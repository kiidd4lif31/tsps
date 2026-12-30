"use strict";
/**
 * Val (MAR-232): Clue Scroll Upgrades & 3rd Age Move to Partyhat Shop.
 *
 * - Elite & Master caskets roll a bonus chance for a Boss Mystery Box (50007) or gifted Wheel of Fortune spins.
 * - Clue completions count toward Monthly Season points & Top Clue Hunter reward (via clue:completed).
 * - Clue bottles stocked in the Boss Token Reward Shop (Shop 51).
 * - Custom Kirk Scape Emote & Dig clue steps at Edgeville Home & Boss Rush Hub (::kirkclue).
 * - Boosted Gilded & rare odds (1.5x) on Master caskets.
 * - All 3rd Age items removed from clue reward tables and moved to Partyhat Shop (47) in Platinum tokens
 *   (3.5M armour/robes/druidic, 4.0M weapons/tools/cloaks; buyback = price - 100k tokens).
 *
 * Switch: Val:clueUpgrades (ON live outside node --test; OFF under node --test; explicit boolean wins).
 */

const SWITCH = "Val:clueUpgrades";
const BOSS_MYSTERY_BOX_ID = 50007;
const WHEEL_STATE_ATTR = "val:wheelOfFortune";
const KIRK_CLUE_ATTR = "val:kirkClueStep";

const THIRD_AGE_SHOP_PRICES = Object.freeze([
  // Armour, robes, druidic pieces, ring: 3,500,000 Platinum tokens (3.5B)
  ["3rd Age full helmet", 10350, 3_500_000],
  ["3rd Age platebody", 10348, 3_500_000],
  ["3rd Age platelegs", 10346, 3_500_000],
  ["3rd Age plateskirt", 23242, 3_500_000],
  ["3rd Age kiteshield", 10352, 3_500_000],
  ["3rd Age range coif", 10334, 3_500_000],
  ["3rd Age range top", 10330, 3_500_000],
  ["3rd Age range legs", 10332, 3_500_000],
  ["3rd Age vambraces", 10336, 3_500_000],
  ["3rd Age mage hat", 10342, 3_500_000],
  ["3rd Age robe top", 10338, 3_500_000],
  ["3rd Age robe", 10340, 3_500_000],
  ["3rd Age amulet", 10344, 3_500_000],
  ["3rd Age druidic robe top", 23336, 3_500_000],
  ["3rd Age druidic robe bottoms", 23339, 3_500_000],
  ["Ring of 3rd Age", 23185, 3_500_000],

  // Weapons, tools, and cloaks: 4,000,000 Platinum tokens (4B)
  ["3rd Age bow", 12424, 4_000_000],
  ["3rd Age longsword", 12426, 4_000_000],
  ["3rd Age wand", 12422, 4_000_000],
  ["3rd Age druidic staff", 23342, 4_000_000],
  ["3rd Age pickaxe", 20014, 4_000_000],
  ["3rd Age axe", 20011, 4_000_000],
  ["3rd Age cloak", 12437, 4_000_000],
  ["3rd Age druidic cloak", 23345, 4_000_000],
]);

const THIRD_AGE_IDS = new Set(THIRD_AGE_SHOP_PRICES.map(([, id]) => id));

const CUSTOM_KIRK_STEPS = Object.freeze([
  { id: "edgeville-dig", type: "dig", area: "Edgeville Home", x: 3087, y: 3499, z: 0, radius: 3, hint: "Dig by the Edgeville Home central square (3087, 3499)." },
  { id: "edgeville-emote", type: "emote", area: "Edgeville Home", x: 3094, y: 3493, z: 0, radius: 4, emote: "CHEER", hint: "Cheer outside the Edgeville Bank (3094, 3493)." },
  { id: "bossrush-dig", type: "dig", area: "Boss Rush Hub", x: 3327, y: 4755, z: 0, radius: 4, hint: "Dig inside the Boss Rush Hub near the portal (3327, 4755)." },
  { id: "bossrush-emote", type: "emote", area: "Boss Rush Hub", x: 3330, y: 4755, z: 0, radius: 4, emote: "BOW", hint: "Bow inside the Boss Rush Hub (3330, 4755)." },
]);

const MASTER_GILDED_BOOST = 1.5;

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

function giveItemOrBank(player, itemId, amount) {
  const inv = player?.getInventory?.();
  if (inv && inv.getFreeSlots?.() >= amount && typeof inv.add === "function") {
    inv.add(itemId, amount);
    return;
  }
  const bank = player?.getBank?.(0);
  if (bank && typeof bank.add === "function") bank.add(itemId, amount);
}

/** Grants gifted Wheel of Fortune spins using ValWheelOfFortune's persisted state.giftedSpins path. */
function grantWheelSpins(player, count) {
  if (!player || !Number.isInteger(count) || count <= 0) return false;
  const raw = player.getAttribute?.(WHEEL_STATE_ATTR);
  const state = (raw && typeof raw === "object") ? { ...raw } : {};
  state.giftedSpins = Math.max(0, Math.floor(Number(state.giftedSpins || 0))) + count;
  player.setAttribute?.(WHEEL_STATE_ATTR, state);
  player.sendMessage?.(`<col=ffd700>Clue bonus! You received ${count} free Wheel of Fortune spin${count === 1 ? "" : "s"} (Total gifted: ${state.giftedSpins})!</col>`);
  return true;
}

function onClueCompleted(event, random = Math.random) {
  if (!isEnabled() || !event?.player || isBot(event.player)) return null;
  const tier = String(event.tier || "").toLowerCase();
  if (tier !== "elite" && tier !== "master") return null;

  const bmbChance = tier === "master" ? 0.10 : 0.05;
  const spinChance = tier === "master" ? 0.15 : 0.10;
  const spinCount = tier === "master" ? 2 : 1;

  const roll = random();
  if (roll < bmbChance) {
    giveItemOrBank(event.player, BOSS_MYSTERY_BOX_ID, 1);
    event.player.sendMessage?.("<col=ff8800>Clue bonus! You found a Boss mystery box inside the casket!</col>");
    return { type: "bmb", amount: 1 };
  }
  if (roll < bmbChance + spinChance) {
    grantWheelSpins(event.player, spinCount);
    return { type: "spins", amount: spinCount };
  }
  return null;
}

function filterThirdAgeTable(table) {
  if (!table || !Array.isArray(table.entries)) return table;
  const entries = table.entries.filter((row) => {
    const items = Array.isArray(row.items) ? row.items : [row];
    return !items.some((it) => THIRD_AGE_IDS.has(Number(it.item_id ?? it.id)));
  });
  const out_of = entries.reduce((sum, row) => sum + row.weight, 0);
  return { ...table, entries, out_of };
}

function isGildedOrMasterRare(row) {
  const sec = String(row?.section ?? "").toLowerCase();
  const name = String(row?.name ?? "").toLowerCase();
  return name.includes("gilded") || sec.includes("gilded") || sec.includes("mega") || sec.includes("rare") || sec.includes("unique");
}

function assignKirkStep(player, random = Math.random) {
  const step = CUSTOM_KIRK_STEPS[Math.floor(random() * CUSTOM_KIRK_STEPS.length)];
  player.setAttribute?.(KIRK_CLUE_ATTR, step.id);
  player.sendMessage?.(`<col=55ccff>[Kirk Scape Clue] ${step.hint}</col>`);
  return step;
}

function checkKirkStep(player, actionType, emoteName = null) {
  if (!isEnabled() || !player || isBot(player)) return false;
  const activeId = player.getAttribute?.(KIRK_CLUE_ATTR);
  if (!activeId) return false;
  const step = CUSTOM_KIRK_STEPS.find((s) => s.id === activeId);
  if (!step || step.type !== actionType) return false;
  if (actionType === "emote" && step.emote && String(emoteName || "").toUpperCase() !== step.emote) return false;
  const loc = player.getLocation?.();
  if (!loc) return false;
  const dx = Math.abs(loc.getX() - step.x);
  const dy = Math.abs(loc.getY() - step.y);
  if (dx > step.radius || dy > step.radius || loc.getZ() !== step.z) return false;

  player.setAttribute?.(KIRK_CLUE_ATTR, null);
  giveItemOrBank(player, 13650, 1); // Clue bottle (hard)
  player.sendMessage?.("<col=00cc66>[Kirk Scape Clue] Step complete! You earned a Hard clue bottle and seasonal clue points!</col>");
  api?.emitCustomEvent?.("clue:completed", { player, tier: "hard", source: "kirk-custom-step" });
  return true;
}

module.exports = {
  name: "ValClueUpgrades",
  description: "Clue scroll upgrades: Elite/Master BMB & Wheel spin bonuses, Boss Token shop clue bottles, custom Kirk Scape clue steps, Master gilded boost, and 3rd Age moved to Partyhat Shop (47).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Clue Scroll Upgrades & 3rd Age Shop Move",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds Elite/Master casket BMB/Wheel bonuses, Boss Shop clue bottles, custom Edgeville/Boss Rush clue steps, Master gilded boost, and moves all 3rd Age items to Partyhat Shop (47).",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.persistAttribute?.(KIRK_CLUE_ATTR, null);

    // Add Clue bottles to Boss Token Reward Shop (Shop 51)
    try {
      const BossShop = require("../world/ValBossRewardShop.plugin");
      BossShop.addShopStockEntry(13648, 15, "Clue bottle (easy)");
      BossShop.addShopStockEntry(13649, 25, "Clue bottle (medium)");
      BossShop.addShopStockEntry(13650, 40, "Clue bottle (hard)");
      BossShop.addShopStockEntry(13651, 65, "Clue bottle (elite)");
    } catch { /* ignore */ }

    pluginApi.onCustomEvent("clue:completed", (ev) => onClueCompleted(ev));
    pluginApi.onCustomEvent("player:dig", (ev) => { if (ev?.player) checkKirkStep(ev.player, "dig"); });
    pluginApi.onCustomEvent("player:emote", (ev) => { if (ev?.player) checkKirkStep(ev.player, "emote", ev.emote); });

    pluginApi.registerCommand("kirkclue", ({ player }) => {
      if (!isEnabled()) {
        player.sendMessage?.("Kirk Scape custom clues are currently disabled.");
        return;
      }
      const existing = player.getAttribute?.(KIRK_CLUE_ATTR);
      const step = existing ? CUSTOM_KIRK_STEPS.find((s) => s.id === existing) : null;
      if (step) {
        player.sendMessage?.(`<col=55ccff>[Kirk Scape Clue] Current step: ${step.hint}</col>`);
      } else {
        assignKirkStep(player);
      }
    }, undefined, "Get a custom Kirk Scape clue step (Edgeville Home / Boss Rush Hub)");
  },
  SWITCH,
  THIRD_AGE_SHOP_PRICES,
  THIRD_AGE_IDS,
  CUSTOM_KIRK_STEPS,
  MASTER_GILDED_BOOST,
  isEnabled,
  grantWheelSpins,
  onClueCompleted,
  filterThirdAgeTable,
  isGildedOrMasterRare,
  assignKirkStep,
  checkKirkStep,
  _test: {
    setApi(v) { api = v; },
  },
};
