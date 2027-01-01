/**
 * Val (MAR-99 & MAR-169): Collection Log Milestones, Ranks, Cosmetics & Highscores.
 *
 * Existing milestones (switch "Val:collectionLogMilestones", persisted in val:clogMilestonesClaimed):
 *   25  uniques: 1x Boss mystery box (50007), 1m gp, title 'Collector', broadcast
 *   50  uniques: 2x Boss mystery box (50007), 2.5m gp, title 'Log Hunter', broadcast
 *   100 uniques: 4x Boss mystery box (50007), 5m gp, title 'Completionist', broadcast
 *   250 uniques: 8x Boss mystery box (50007), 15m gp, title 'Grand Collector', broadcast
 *
 * Ranks, Cosmetics, Aura & Highscores (switch "Val:collectionLogRanks", persisted in val:clogRankRewardsClaimed):
 *   10   uniques: Bronze rank  + 100,000 gp
 *   25   uniques: Iron rank
 *   50   uniques: Steel rank   + Collector's steel cape (50032, statless)
 *   100  uniques: Mithril rank + Mithril matching outfit (50033..50035, statless)
 *   250  uniques: Adamant rank + Adamant recolored set (50036..50039, statless)
 *   500  uniques: Rune rank    + 50,000,000 gp + Glowing Aura (toggleable) + title 'Rune Collector' + broadcast
 *   1000 uniques: Dragon rank  + 150,000,000 gp + Dragon unique full set (50040..50044, statless) + title 'Dragon Collector' + broadcast
 *
 * Both switches are unset in world.json: ON live outside node --test, OFF under node --test, explicit boolean wins.
 *
 * Commands:
 *   ::logranks [top|claim|aura [on|off]|title <tier>]
 *   ::milestones [top|claim|aura [on|off]|title <tier>]
 */
const fs = require("node:fs");
const path = require("node:path");

const SWITCH = "Val:collectionLogMilestones";
const RANKS_SWITCH = "Val:collectionLogRanks";
const CLAIMED_ATTRIBUTE = "val:clogMilestonesClaimed";
const RANK_REWARDS_CLAIMED_ATTRIBUTE = "val:clogRankRewardsClaimed";
const AURA_ENABLED_ATTRIBUTE = "val:clogAuraEnabled";
const LOYALTY_TITLE_ATTRIBUTE = "loyalty:title";

const BOSS_MYSTERY_BOX_ID = 50007;
const COINS_ID = 995;
const PLATINUM_TOKEN_ID = 13204;
const MAX_STACK = 2_147_483_647;

// Subtle pulsing aura graphic for Rune (500+) rank (distinct from Prestige cape glow 1177)
const AURA_TASK_KEY = "val-clog-ranks:aura";
const AURA_INTERVAL_TICKS = 6;
const AURA_GRAPHIC_ID = 1176;
const AURA_UNLOCK_COUNT = 500;

// Native scrollable journal interface 119
const JOURNAL_GROUP = 119;
const JOURNAL_TITLE = (JOURNAL_GROUP << 16) | 5;
const JOURNAL_CLOSE = (JOURNAL_GROUP << 16) | 8;
const JOURNAL_SWITCH = (JOURNAL_GROUP << 16) | 9;
const JOURNAL_BACK = (JOURNAL_GROUP << 16) | 10;
const JOURNAL_FIRST_LINE = 12;
const JOURNAL_LINE_COUNT = 128;
const JOURNAL_LINES_VARP = 287;
const JOURNAL_RESET_SCRIPT = 2523;
const JOURNAL_SCROLL_SCRIPT = 2524;
const FLOATER_OVERLAY = 161 << 16 | 16;

// Existing milestones (kept intact for backwards compatibility and ValSkillPrestige title integration)
const MILESTONES = [
  { count: 25, boxes: 1, coins: 1_000_000, title: "@yel@Collector", titlePlain: "Collector" },
  { count: 50, boxes: 2, coins: 2_500_000, title: "@cya@Log Hunter", titlePlain: "Log Hunter" },
  { count: 100, boxes: 4, coins: 5_000_000, title: "@mag@Completionist", titlePlain: "Completionist" },
  { count: 250, boxes: 8, coins: 15_000_000, title: "@red@Grand Collector", titlePlain: "Grand Collector" },
];

// Custom statless cosmetic item IDs (50032..50044 in server/data/definitions/custom-items.json)
const COSMETIC_SETS = {
  steel: {
    name: "Steel Collector's Cape",
    items: [50032],
  },
  mithril: {
    name: "Mithril Collector's Outfit",
    items: [50033, 50034, 50035],
  },
  adamant: {
    name: "Adamant Collector's Set",
    items: [50036, 50037, 50038, 50039],
  },
  dragon: {
    name: "Dragon Collector's Full Set",
    items: [50040, 50041, 50042, 50043, 50044],
  },
};

const ALL_COSMETIC_ITEM_IDS = Object.values(COSMETIC_SETS).flatMap((s) => s.items);

// Full 7-tier Collection Log Rank table (new rewards only — existing 25/50/100/250 gp/boxes stay in MILESTONES)
const RANK_TIERS = [
  {
    count: 10,
    rank: "Bronze",
    color: "cd7f32",
    extraCoins: 100_000,
    cosmeticKey: null,
    aura: false,
    title: null,
    titlePlain: null,
    broadcast: false,
  },
  {
    count: 25,
    rank: "Iron",
    color: "a8a8a8",
    extraCoins: 0,
    cosmeticKey: null,
    aura: false,
    title: "@yel@Collector",
    titlePlain: "Collector",
    broadcast: false,
  },
  {
    count: 50,
    rank: "Steel",
    color: "c8d0d8",
    extraCoins: 0,
    cosmeticKey: "steel",
    aura: false,
    title: "@cya@Log Hunter",
    titlePlain: "Log Hunter",
    broadcast: false,
  },
  {
    count: 100,
    rank: "Mithril",
    color: "5a78d8",
    extraCoins: 0,
    cosmeticKey: "mithril",
    aura: false,
    title: "@mag@Completionist",
    titlePlain: "Completionist",
    broadcast: false,
  },
  {
    count: 250,
    rank: "Adamant",
    color: "3ca864",
    extraCoins: 0,
    cosmeticKey: "adamant",
    aura: false,
    title: "@red@Grand Collector",
    titlePlain: "Grand Collector",
    broadcast: false,
  },
  {
    count: 500,
    rank: "Rune",
    color: "36c5f0",
    extraCoins: 50_000_000,
    cosmeticKey: null,
    aura: true,
    title: "@cya@Rune Collector",
    titlePlain: "Rune Collector",
    broadcast: true,
  },
  {
    count: 1000,
    rank: "Dragon",
    color: "ef1020",
    extraCoins: 150_000_000,
    cosmeticKey: "dragon",
    aura: false,
    title: "@red@Dragon Collector",
    titlePlain: "Dragon Collector",
    broadcast: true,
  },
];

const CLOG_TITLE_SET = new Set(
  [...MILESTONES, ...RANK_TIERS]
    .map((x) => x.title)
    .filter(Boolean)
);

let api = null;
let auraTask = null;
let auraTickCounter = 0;
let dbPathOverride = null;
const leaderboardCache = new Map();

function optional(relPath) {
  try {
    return require(relPath);
  } catch {
    return null;
  }
}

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

function readSwitch(switchKey) {
  const pm = pluginManager();
  if (pm && typeof pm.getPluginConfig === "function") {
    const configured = pm.getPluginConfig(switchKey, undefined);
    if (typeof configured === "boolean") return configured;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function isEnabled() {
  return readSwitch(SWITCH);
}

function isRanksEnabled() {
  return readSwitch(RANKS_SWITCH);
}

function isPlayer(p) {
  return Boolean(p) && (p.isPlayer?.() ?? true);
}

function getClaimed(player) {
  const raw = player?.getAttribute?.(CLAIMED_ATTRIBUTE);
  if (!Array.isArray(raw)) return [];
  return raw.map(Number).filter((n) => Number.isFinite(n));
}

function getRankRewardsClaimed(player) {
  const raw = player?.getAttribute?.(RANK_REWARDS_CLAIMED_ATTRIBUTE);
  if (!Array.isArray(raw)) return [];
  return raw.map(Number).filter((n) => Number.isFinite(n));
}

function getRankForCount(uniqueCount) {
  const n = Math.max(0, Math.floor(Number(uniqueCount) || 0));
  let current = null;
  for (const tier of RANK_TIERS) {
    if (n >= tier.count) current = tier;
  }
  return current;
}

function getRankNameForCount(uniqueCount) {
  const tier = getRankForCount(uniqueCount);
  return tier ? tier.rank : "Unranked";
}

function getNextRankForCount(uniqueCount) {
  const n = Math.max(0, Math.floor(Number(uniqueCount) || 0));
  for (const tier of RANK_TIERS) {
    if (n < tier.count) return tier;
  }
  return null;
}

function getUniqueCount(player) {
  const query = { player, count: null };
  api?.emitCustomEvent?.("collection-log:slots", query);
  if (Number.isFinite(query.count)) return Math.max(0, Math.floor(query.count));
  const rawItems = player?.getAttribute?.("clog.items");
  if (rawItems && typeof rawItems === "object") {
    return Object.values(rawItems).filter((v) => Number(v) > 0).length;
  }
  return 0;
}

function getTotalObtainedCount(player) {
  const rawItems = player?.getAttribute?.("clog.items");
  if (rawItems && typeof rawItems === "object") {
    let total = 0;
    for (const v of Object.values(rawItems)) {
      const n = Math.floor(Number(v) || 0);
      if (n > 0) total += n;
    }
    return total;
  }
  return getUniqueCount(player);
}

function broadcast(msg) {
  try {
    api?.core?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(msg));
  } catch { /* test mock */ }
}

function bankTabs(player) {
  const maxTabs = api?.core?.Bank?.BANK_SEARCH_TAB_INDEX ?? 9;
  const tabs = [];
  for (let tab = 0; tab < maxTabs; tab++) {
    const bank = player.getBank?.(tab);
    if (bank) tabs.push(bank);
  }
  return tabs;
}

function addToBank(player, item) {
  for (const bank of bankTabs(player)) {
    if (typeof bank.canTake === "function" && !bank.canTake(item)) continue;
    try {
      bank.add(item, false);
      return true;
    } catch { /* try next tab */ }
  }
  try {
    player.getBank?.(0)?.add?.(item, false);
    return true;
  } catch {
    return false;
  }
}

function getInvAmount(inv, itemId) {
  if (typeof inv.getAmount === "function") return Number(inv.getAmount(itemId)) || 0;
  const items = inv.getItems?.() ?? [];
  let sum = 0;
  for (const it of items) {
    if (it && it.getId?.() === itemId) sum += Number(it.getAmount?.() ?? 1) || 0;
  }
  return sum;
}

function deliverCoins(player, amount) {
  const { Item } = api.core;
  let remaining = Math.max(0, Math.floor(Number(amount) || 0));
  if (remaining <= 0) return { inventory: 0, bank: 0, tokens: 0, where: "inventory" };

  const inv = player.getInventory();
  let toInv = 0;
  let toBank = 0;
  let tokens = 0;

  const invCoins = getInvAmount(inv, COINS_ID);
  const hasInvCoinSlot = invCoins > 0 || Boolean(inv.containsNumber?.(COINS_ID)) || (inv.getFreeSlots?.() ?? 0) > 0;
  if (hasInvCoinSlot) {
    const room = Math.max(0, MAX_STACK - invCoins);
    const take = Math.min(remaining, room);
    if (take > 0) {
      if (typeof inv.addItem === "function") inv.addItem(new Item(COINS_ID, take));
      else inv.add(new Item(COINS_ID, take), false);
      toInv += take;
      remaining -= take;
    }
  }

  if (remaining > 0) {
    for (const bank of bankTabs(player)) {
      if (remaining <= 0) break;
      const bankCoins = Number(bank.getAmount?.(COINS_ID) ?? 0);
      const room = Math.max(0, MAX_STACK - bankCoins);
      const take = Math.min(remaining, room);
      if (take > 0) {
        const coinItem = new Item(COINS_ID, take);
        if (typeof bank.canTake === "function" && !bank.canTake(coinItem)) continue;
        try {
          bank.add(coinItem, false);
          toBank += take;
          remaining -= take;
        } catch { /* try next tab */ }
      }
    }
  }

  if (remaining >= 1000) {
    const tokenCount = Math.floor(remaining / 1000);
    const tokenItem = new Item(PLATINUM_TOKEN_ID, tokenCount);
    const invTokens = getInvAmount(inv, PLATINUM_TOKEN_ID);
    if ((invTokens > 0 || (inv.getFreeSlots?.() ?? 0) > 0) && invTokens + tokenCount <= MAX_STACK) {
      if (typeof inv.addItem === "function") inv.addItem(tokenItem);
      else inv.add(tokenItem, false);
    } else if (!addToBank(player, tokenItem) && typeof inv.forceAdd === "function") {
      inv.forceAdd(player, tokenItem);
    }
    tokens = tokenCount;
    remaining -= tokenCount * 1000;
  }

  if (remaining > 0 && typeof inv.forceAdd === "function") {
    inv.forceAdd(player, new Item(COINS_ID, remaining));
    toBank += remaining;
    remaining = 0;
  }

  try { inv.refreshItems?.(); } catch { /* mock */ }
  const where = tokens > 0 ? "tokens" : toBank > 0 ? "bank" : "inventory";
  return { inventory: toInv, bank: toBank, tokens, where };
}

function deliverItem(player, itemId, amount) {
  if (itemId === COINS_ID) {
    return deliverCoins(player, amount).where;
  }
  const { Item } = api.core;
  const inv = player.getInventory();
  let toBank = 0;
  for (let i = 0; i < amount; i++) {
    const item = new Item(itemId, 1);
    if ((inv.getFreeSlots?.() ?? 0) > 0) {
      if (typeof inv.addItem === "function") inv.addItem(item);
      else inv.add(item, false);
    } else if (addToBank(player, item)) {
      toBank++;
    } else if (typeof inv.forceAdd === "function") {
      inv.forceAdd(player, item);
      toBank++;
    }
  }
  try { inv.refreshItems?.(); } catch { /* mock */ }
  return toBank > 0 ? "bank" : "inventory";
}

function playerOwnsItem(player, itemId) {
  const inv = player.getInventory?.();
  if (inv?.containsNumber?.(itemId) || getInvAmount(inv ?? {}, itemId) > 0) return true;
  const eq = player.getEquipment?.();
  if (eq?.contains?.(itemId) || eq?.getItems?.()?.some((it) => it && it.getId?.() === itemId)) return true;
  for (const bank of bankTabs(player)) {
    if ((bank.getAmount?.(itemId) ?? 0) > 0) return true;
  }
  return false;
}

function shouldAutoEquipClogTitle(player) {
  const current = String(player?.getAttribute?.(LOYALTY_TITLE_ATTRIBUTE) ?? "").trim();
  return !current || CLOG_TITLE_SET.has(current);
}

function recordOnlineLeaderboard(player, uniques) {
  const username = String(player?.getUsername?.() ?? "").trim();
  if (!username || player.isPlayerBot?.()) return;
  if (uniques <= 0) return;
  leaderboardCache.set(username.toLowerCase(), {
    name: player.getDisplayName?.() ?? username,
    key: username.toLowerCase(),
    uniqueCount: uniques,
    totalCount: getTotalObtainedCount(player),
    totalLevel: Number(player.getSkillManager?.()?.getTotalLevel?.() ?? 0) || 0,
    rankName: getRankNameForCount(uniques),
  });
}

function checkRankRewards(player, uniques) {
  if (!isRanksEnabled() || !isPlayer(player)) return [];
  const count = Number.isFinite(uniques) ? uniques : getUniqueCount(player);
  const rankClaimed = new Set(getRankRewardsClaimed(player));
  const newlyAwarded = [];

  for (const tier of RANK_TIERS) {
    if (count < tier.count || rankClaimed.has(tier.count)) continue;
    rankClaimed.add(tier.count);
    newlyAwarded.push(tier);
  }
  if (newlyAwarded.length === 0) return [];

  player.setAttribute(RANK_REWARDS_CLAIMED_ATTRIBUTE, [...rankClaimed].sort((a, b) => a - b));

  for (const tier of newlyAwarded) {
    const notes = [];
    if (tier.extraCoins > 0) {
      const coinRes = deliverCoins(player, tier.extraCoins);
      notes.push("<col=ff981f>" + tier.extraCoins.toLocaleString("en-US") + " gp</col>");
      if (coinRes.tokens > 0) notes.push("(" + coinRes.tokens.toLocaleString("en-US") + " Platinum tokens overflow)");
      else if (coinRes.bank > 0) notes.push("(gold overflow sent to bank)");
    }
    if (tier.cosmeticKey && COSMETIC_SETS[tier.cosmeticKey]) {
      const set = COSMETIC_SETS[tier.cosmeticKey];
      let overflowBank = false;
      for (const itemId of set.items) {
        if (!playerOwnsItem(player, itemId)) {
          const where = deliverItem(player, itemId, 1);
          if (where === "bank") overflowBank = true;
        }
      }
      notes.push("<col=ff981f>" + set.name + "</col>" + (overflowBank ? " (overflow sent to bank)" : ""));
    }
    if (tier.aura) {
      player.setAttribute(AURA_ENABLED_ATTRIBUTE, true);
      notes.push("<col=36c5f0>Glowing Aura</col> (toggle with ::logranks aura)");
    }
    if (tier.title && tier.count >= 500 && shouldAutoEquipClogTitle(player)) {
      player.setAttribute(LOYALTY_TITLE_ATTRIBUTE, tier.title);
      notes.push("title '" + tier.titlePlain + "'");
    }

    const rewardSummary = notes.length > 0 ? " Rewarded: " + notes.join(", ") + "!" : "";
    player.sendMessage(
      "<col=ef1020>[Collection Log Rank]</col> Achieved <col=" + tier.color + ">" + tier.rank +
      " Rank</col> (<col=ff981f>" + tier.count + " unique slots</col>)!" + rewardSummary
    );

    if (tier.broadcast) {
      broadcast(
        "<col=ef1020>[News] " + (player.getUsername?.() ?? "A player") +
        " reached " + tier.count + " Collection Log uniques and achieved " + tier.rank + " Rank!</col>"
      );
    }
  }

  return newlyAwarded;
}

function checkMilestones(player) {
  if (!isPlayer(player)) return [];
  const milestonesOn = isEnabled();
  const ranksOn = isRanksEnabled();
  if (!milestonesOn && !ranksOn) return [];

  const uniques = getUniqueCount(player);
  recordOnlineLeaderboard(player, uniques);

  const newlyAwardedMilestones = [];
  if (milestonesOn) {
    const claimed = new Set(getClaimed(player));
    for (const m of MILESTONES) {
      if (uniques < m.count || claimed.has(m.count)) continue;
      claimed.add(m.count);
      newlyAwardedMilestones.push(m);
    }

    if (newlyAwardedMilestones.length > 0) {
      player.setAttribute(CLAIMED_ATTRIBUTE, [...claimed].sort((a, b) => a - b));
      for (const m of newlyAwardedMilestones) {
        const boxWhere = deliverItem(player, BOSS_MYSTERY_BOX_ID, m.boxes);
        deliverItem(player, COINS_ID, m.coins);
        if (shouldAutoEquipClogTitle(player)) {
          player.setAttribute(LOYALTY_TITLE_ATTRIBUTE, m.title);
        }
        player.sendMessage(
          "<col=ef1020>[Collection Log Milestone]</col> Reached <col=ff981f>" + m.count +
          " unique slots</col>! Rewarded <col=ff981f>" + m.boxes + "x Boss mystery box</col>, <col=ff981f>" +
          m.coins.toLocaleString() + " gp</col>, and the title '" + m.titlePlain + "'!" +
          (boxWhere === "bank" ? " (Overflow sent to your bank.)" : "")
        );
        broadcast(
          "<col=ef1020>[News] " + (player.getUsername?.() ?? "A player") +
          " reached " + m.count + " Collection Log uniques and unlocked the '" + m.titlePlain + "' title!</col>"
        );
      }
    }
  }

  const newlyAwardedRanks = ranksOn ? checkRankRewards(player, uniques) : [];

  if (newlyAwardedMilestones.length > 0 || newlyAwardedRanks.length > 0) {
    api?.emitCustomEvent?.("persistence:save", { player, reason: "clog-milestones" });
  }
  return newlyAwardedMilestones;
}

// --- Cosmetic Reclaim -------------------------------------------------------------------------

function reclaimCosmetics(player) {
  if (!isRanksEnabled()) {
    player.sendMessage("Collection Log ranks are currently disabled.");
    return 0;
  }
  const uniques = getUniqueCount(player);
  const rankClaimed = new Set(getRankRewardsClaimed(player));
  let restored = 0;

  for (const tier of RANK_TIERS) {
    if (!tier.cosmeticKey) continue;
    if (uniques < tier.count && !rankClaimed.has(tier.count)) continue;
    const set = COSMETIC_SETS[tier.cosmeticKey];
    if (!set) continue;
    for (const itemId of set.items) {
      if (!playerOwnsItem(player, itemId)) {
        deliverItem(player, itemId, 1);
        restored++;
      }
    }
  }

  if (restored > 0) {
    player.sendMessage(
      "<col=006600>[Collection Log Ranks]</col> Re-claimed <col=ff981f>" + restored +
      "</col> missing Collection Log cosmetic item(s) to your inventory/bank."
    );
    api?.emitCustomEvent?.("persistence:save", { player, reason: "clog-cosmetic-reclaim" });
  } else {
    player.sendMessage("<col=006600>[Collection Log Ranks]</col> You already own all of your unlocked Collection Log cosmetics.");
  }
  return restored;
}

// --- Rune (500+) Glowing Aura -----------------------------------------------------------------

function hasAuraUnlocked(player) {
  if (getUniqueCount(player) >= AURA_UNLOCK_COUNT) return true;
  return getRankRewardsClaimed(player).includes(AURA_UNLOCK_COUNT);
}

function isAuraEnabled(player) {
  return Boolean(player?.getAttribute?.(AURA_ENABLED_ATTRIBUTE));
}

function clearAura(player) {
  try {
    if (api?.core?.Graphic) player?.performGraphic?.(new api.core.Graphic(-1));
  } catch { /* mock */ }
}

function isPrestigeGlowActive(player) {
  try {
    const prestige = optional("../world/ValSkillPrestige.plugin");
    if (!prestige || !prestige.isEnabled?.()) return false;
    const state = prestige.getState?.(player);
    if (!state || state.highestStar < 4 || !state.glowEnabled) return false;
    return Boolean(prestige._test?.isWearingPrestigeCape?.(player));
  } catch {
    return false;
  }
}

function toggleAura(player, rawArg) {
  if (!isRanksEnabled()) {
    player.sendMessage("Collection Log ranks are currently disabled.");
    return false;
  }
  if (!hasAuraUnlocked(player)) {
    player.sendMessage("The Glowing Aura unlocks at Rune Rank (" + AURA_UNLOCK_COUNT + " unique Collection Log slots).");
    return false;
  }
  const arg = String(rawArg ?? "").trim().toLowerCase();
  let next;
  if (arg === "on" || arg === "enable") next = true;
  else if (arg === "off" || arg === "disable") next = false;
  else next = !isAuraEnabled(player);

  player.setAttribute(AURA_ENABLED_ATTRIBUTE, next);
  if (!next) clearAura(player);
  player.sendMessage(
    "<col=006600>[Collection Log Ranks]</col> Rune Glowing Aura is now <col=ff981f>" +
    (next ? "ON" : "OFF") + "</col>."
  );
  api?.emitCustomEvent?.("persistence:save", { player, reason: "clog-aura-toggle" });
  return true;
}

function pulseAuraForOnlinePlayers() {
  if (!isRanksEnabled()) return;
  auraTickCounter++;
  if (auraTickCounter % AURA_INTERVAL_TICKS !== 0) return;
  if (!api?.core?.World?.getPlayers || !api?.core?.Graphic) return;
  const graphic = new api.core.Graphic(AURA_GRAPHIC_ID);
  api.core.World.getPlayers().forEach((player) => {
    if (!player || player.isPlayerBot?.()) return;
    if (!isAuraEnabled(player) || !hasAuraUnlocked(player)) return;
    // Avoid graphic clash if player is actively displaying Skill Prestige Star-4+ cape glow
    if (isPrestigeGlowActive(player)) return;
    try {
      player.performGraphic(graphic);
    } catch { /* mock */ }
  });
}

function startAuraTask() {
  if (auraTask || !api?.schedule) return;
  auraTask = api.schedule(AURA_TASK_KEY, 1, () => {
    pulseAuraForOnlinePlayers();
  });
}

function stopAuraTask() {
  if (auraTask) {
    try { auraTask.stop?.(); } catch { /* ignore */ }
    auraTask = null;
  }
}

// --- Titles -----------------------------------------------------------------------------------

function equipTitle(player, rawTier) {
  const tier = Number(rawTier);
  const m = MILESTONES.find((x) => x.count === tier);
  const r = isRanksEnabled() ? RANK_TIERS.find((x) => x.count === tier && x.title) : null;
  const entry = m || r;
  if (!entry) {
    const usage = isRanksEnabled()
      ? "Usage: ::milestones title <25|50|100|250|500|1000>"
      : "Usage: ::milestones title <25|50|100|250>";
    player.sendMessage(usage);
    return false;
  }
  const claimed = new Set(getClaimed(player));
  const rankClaimed = new Set(getRankRewardsClaimed(player));
  const unlocked = m ? claimed.has(m.count) : rankClaimed.has(entry.count);
  if (!unlocked) {
    player.sendMessage("You have not unlocked the " + entry.count + "-unique Collection Log milestone yet.");
    return false;
  }
  player.setAttribute(LOYALTY_TITLE_ATTRIBUTE, entry.title);
  player.sendMessage("<col=006600>[Collection Log Milestones]</col> Equipped title: '" + entry.titlePlain + "'.");
  return true;
}

// --- Status & Progress ------------------------------------------------------------------------

function sendStatus(player) {
  const uniques = getUniqueCount(player);
  const claimed = new Set(getClaimed(player));
  const rankClaimed = new Set(getRankRewardsClaimed(player));
  const currentRank = getRankForCount(uniques);
  const nextRank = getNextRankForCount(uniques);

  if (isRanksEnabled()) {
    const rankLabel = currentRank
      ? "<col=" + currentRank.color + ">" + currentRank.rank + "</col>"
      : "Unranked";
    const nextLabel = nextRank
      ? " Next: <col=" + nextRank.color + ">" + nextRank.rank + "</col> (" + (nextRank.count - uniques) + " to go)."
      : " <col=ef1020>Maximum Rank!</col>";
    player.sendMessage(
      "<col=006600>[Collection Log Milestones]</col> Unique slots: <col=ff981f>" + uniques +
      "</col> | Rank: " + rankLabel + "." + nextLabel
    );
    for (const tier of RANK_TIERS) {
      const m = MILESTONES.find((x) => x.count === tier.count);
      const isDone = (m ? claimed.has(tier.count) : true) && rankClaimed.has(tier.count);
      const status = isDone
        ? "<col=006600>[CLAIMED]</col>"
        : "<col=ff981f>[" + Math.max(0, tier.count - uniques) + " to go]</col>";
      const parts = [];
      if (m) {
        parts.push(m.boxes + "x Boss mystery box");
        parts.push((m.coins / 1_000_000) + "m gp");
      }
      if (tier.extraCoins > 0) {
        parts.push(tier.extraCoins >= 1_000_000 ? (tier.extraCoins / 1_000_000) + "m gp" : tier.extraCoins.toLocaleString("en-US") + " gp");
      }
      if (tier.cosmeticKey && COSMETIC_SETS[tier.cosmeticKey]) parts.push(COSMETIC_SETS[tier.cosmeticKey].name);
      if (tier.aura) parts.push("Glowing Aura");
      if (tier.titlePlain) parts.push("title '" + tier.titlePlain + "'");
      player.sendMessage(
        tier.count + " (<col=" + tier.color + ">" + tier.rank + "</col>) " + status + " — " + parts.join(", ")
      );
    }
    player.sendMessage("Commands: ::logranks top | ::logranks claim | ::logranks aura [on|off] | ::milestones title <25|50|100|250|500|1000>");
    return;
  }

  player.sendMessage("<col=006600>[Collection Log Milestones]</col> Current unique slots: <col=ff981f>" + uniques + "</col>.");
  for (const m of MILESTONES) {
    const status = claimed.has(m.count)
      ? "<col=006600>[CLAIMED]</col>"
      : "<col=ff981f>[" + Math.max(0, m.count - uniques) + " to go]</col>";
    player.sendMessage(
      m.count + " uniques " + status + " — " + m.boxes + "x Boss mystery box, " +
      (m.coins / 1_000_000) + "m gp, title '" + m.titlePlain + "'"
    );
  }
  player.sendMessage("Equip an unlocked title with ::milestones title <25|50|100|250>.");
}

// --- In-Game Journal 119 Viewer & Collection Log Highscores (Online + Offline SQLite) ---------

function showJournal(player, title, lines) {
  const sender = player.getPacketSender?.();
  if (sender?.sendSubInterface && sender?.sendString && sender?.sendInterfaceScript) {
    try {
      const capped = lines.slice(0, JOURNAL_LINE_COUNT);
      sender.sendConfig?.(JOURNAL_LINES_VARP, capped.length);
      sender.sendSubInterface(FLOATER_OVERLAY, JOURNAL_GROUP, 0);
      sender.sendInterfaceFlagsRange?.(JOURNAL_CLOSE, -1, -1, 1 << 1);
      sender.sendInterfaceScript(JOURNAL_RESET_SCRIPT, []);
      sender.sendInterfaceDisplayState?.(JOURNAL_SWITCH, true);
      sender.sendInterfaceDisplayState?.(JOURNAL_BACK, true);
      sender.sendString("<col=ff981f>" + title + "</col>", JOURNAL_TITLE);
      capped.forEach((line, i) => sender.sendString(line, (JOURNAL_GROUP << 16) | (JOURNAL_FIRST_LINE + i)));
      sender.sendInterfaceScript(JOURNAL_SCROLL_SCRIPT, [0, capped.length]);
      return "interface";
    } catch { /* fall back to chat */ }
  }
  player.sendMessage?.("<col=ff981f>" + title + "</col>");
  for (const line of lines.slice(0, 40)) player.sendMessage?.(line);
  return "chat";
}

function defaultSavesDbPath() {
  if (dbPathOverride !== null) return dbPathOverride;
  return path.resolve(process.cwd(), "data", "saves", "players.sqlite");
}

function clogCountsFromSave(save) {
  const raw = save?.attributes?.["clog.items"];
  if (!raw || typeof raw !== "object") return { uniqueCount: 0, totalCount: 0 };
  let uniqueCount = 0;
  let totalCount = 0;
  for (const v of Object.values(raw)) {
    const n = Math.floor(Number(v) || 0);
    if (n > 0) {
      uniqueCount++;
      totalCount += n;
    }
  }
  return { uniqueCount, totalCount };
}

function totalLevelFromSave(save) {
  const maxArr = save?.skills?.maxLevel;
  if (!Array.isArray(maxArr)) return 0;
  let sum = 0;
  for (const v of maxArr) {
    const n = Math.floor(Number(v) || 0);
    if (n > 0) sum += n;
  }
  return sum;
}

function readOfflineClogEntries(dbPath = defaultSavesDbPath()) {
  if (!dbPath || !fs.existsSync(dbPath)) return [];
  try {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 2000;");
      const rows = db.prepare("SELECT username, save_json FROM player_saves").all();
      const entries = [];
      for (const row of rows) {
        if (!row.username || String(row.username).includes(":")) continue;
        let save;
        try { save = JSON.parse(row.save_json); } catch { continue; }
        if (!save || save.unmade === true) continue;
        const { uniqueCount, totalCount } = clogCountsFromSave(save);
        if (uniqueCount <= 0) continue;
        const name = (typeof save.displayName === "string" && save.displayName.trim()) ? save.displayName.trim() : row.username;
        entries.push({
          name,
          key: String(row.username).toLowerCase(),
          uniqueCount,
          totalCount,
          totalLevel: totalLevelFromSave(save),
          rankName: getRankNameForCount(uniqueCount),
        });
      }
      return entries;
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

function sortLeaderboard(entries) {
  return [...entries].sort(
    (a, b) =>
      b.uniqueCount - a.uniqueCount ||
      b.totalCount - a.totalCount ||
      b.totalLevel - a.totalLevel ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

function getLeaderboardEntries(limit = 50) {
  const merged = new Map();
  for (const entry of readOfflineClogEntries()) {
    merged.set(entry.key, entry);
  }
  for (const [k, entry] of leaderboardCache.entries()) {
    if (entry.uniqueCount > 0) merged.set(k, entry);
  }
  try {
    api?.core?.World?.getPlayers?.()?.forEach?.((p) => {
      if (!p || p.isPlayerBot?.()) return;
      const uniques = getUniqueCount(p);
      if (uniques <= 0) return;
      const username = String(p.getUsername?.() ?? "").trim();
      if (!username) return;
      merged.set(username.toLowerCase(), {
        name: p.getDisplayName?.() ?? username,
        key: username.toLowerCase(),
        uniqueCount: uniques,
        totalCount: getTotalObtainedCount(p),
        totalLevel: Number(p.getSkillManager?.()?.getTotalLevel?.() ?? 0) || 0,
        rankName: getRankNameForCount(uniques),
      });
    });
  } catch { /* test mock */ }

  return sortLeaderboard([...merged.values()]).slice(0, limit);
}

function showLeaderboard(player) {
  const entries = getLeaderboardEntries(50);
  const lines = [];
  if (!entries.length) {
    lines.push("<col=d8d8d8>No players have logged any Collection Log items yet.</col>");
    lines.push("");
    lines.push("<col=d8d8d8>Obtain unique boss, clue, raid, or minigame drops to claim #1!</col>");
  } else {
    lines.push("<col=ff981f>Rank  Player             Tier       Uniques   Total</col>");
    lines.push("");
    entries.forEach((e, idx) => {
      const rank = String(idx + 1).padStart(2, " ");
      const name = e.name.slice(0, 16).padEnd(16, " ");
      const tierObj = getRankForCount(e.uniqueCount);
      const tierPad = e.rankName.padEnd(9, " ");
      const tierColored = tierObj ? "<col=" + tierObj.color + ">" + tierPad + "</col>" : tierPad;
      const uniques = String(e.uniqueCount).padStart(5, " ");
      const total = e.totalCount.toLocaleString("en-US");
      lines.push("<col=d8d8d8>#" + rank + "  " + name + "  " + tierColored + "  " + uniques + "     " + total + "</col>");
    });
  }
  const seasonLink = { player };
  api?.emitCustomEvent?.("val:season:hiscores-link", seasonLink);
  if (Array.isArray(seasonLink.lines)) lines.unshift(...seasonLink.lines);
  const result = showJournal(player, "Collection Log Highscores", lines);
  if (result === "interface" && Array.isArray(seasonLink.lines)) {
    api.emitCustomEvent("val:season:hiscores-link-open", {
      player,
      component: (JOURNAL_GROUP << 16) | JOURNAL_FIRST_LINE,
      line: seasonLink.lines[0],
    });
  }
  return result;
}

function handleCommand({ player, parts }, isLogRanksAlias = false) {
  if (!isEnabled() && !isRanksEnabled()) {
    player.sendMessage("Collection Log milestones are currently disabled.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (sub === "title") {
    equipTitle(player, parts[2]);
    return true;
  }
  if (sub === "claim" || sub === "reclaim" || sub === "cosmetics") {
    checkMilestones(player);
    reclaimCosmetics(player);
    return true;
  }
  if (sub === "aura" || sub === "glow") {
    checkMilestones(player);
    toggleAura(player, parts[2]);
    return true;
  }
  if (sub === "top" || sub === "lb" || sub === "leaderboard" || sub === "hiscores" || sub === "highscores") {
    if (!isRanksEnabled()) {
      player.sendMessage("Collection Log ranks highscores are currently disabled.");
      return true;
    }
    checkMilestones(player);
    showLeaderboard(player);
    return true;
  }
  checkMilestones(player);
  if (isLogRanksAlias && !isRanksEnabled()) {
    player.sendMessage("Collection Log ranks are currently disabled.");
    return true;
  }
  sendStatus(player);
  return true;
}

module.exports = {
  name: "ValCollectionLogMilestones",
  description: "Automatic Collection Log milestone rewards, ranks (Bronze-Dragon), statless cosmetics, Rune aura, and highscores.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Collection Log Milestones",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Awards Boss mystery boxes, coins, broadcasts, and titles at 25, 50, 100, and 250 unique Collection Log entries.",
    },
    [RANKS_SWITCH]: {
      type: "boolean",
      label: "Enable Collection Log Ranks & Cosmetics",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Enables Bronze-Dragon ranks (10/25/50/100/250/500/1000), statless cosmetics, Rune glowing aura, and Collection Log highscores.",
    },
  },
  SWITCH,
  RANKS_SWITCH,
  CLAIMED_ATTRIBUTE,
  RANK_REWARDS_CLAIMED_ATTRIBUTE,
  AURA_ENABLED_ATTRIBUTE,
  LOYALTY_TITLE_ATTRIBUTE,
  BOSS_MYSTERY_BOX_ID,
  COINS_ID,
  PLATINUM_TOKEN_ID,
  AURA_GRAPHIC_ID,
  AURA_UNLOCK_COUNT,
  MILESTONES,
  RANK_TIERS,
  COSMETIC_SETS,
  ALL_COSMETIC_ITEM_IDS,
  isEnabled,
  isRanksEnabled,
  getClaimed,
  getRankRewardsClaimed,
  getRankForCount,
  getRankNameForCount,
  getNextRankForCount,
  getUniqueCount,
  getTotalObtainedCount,
  checkMilestones,
  checkRankRewards,
  reclaimCosmetics,
  hasAuraUnlocked,
  isAuraEnabled,
  toggleAura,
  clearAura,
  equipTitle,
  getLeaderboardEntries,
  showLeaderboard,
  _test: {
    setDbPath(p) { dbPathOverride = p; },
    clearCache() { leaderboardCache.clear(); auraTickCounter = 0; },
    pulseAuraForOnlinePlayers,
    deliverCoins,
    sortLeaderboard,
    clogCountsFromSave,
    isPrestigeGlowActive,
  },
  register(pluginApi) {
    api = pluginApi;
    api.persistAttribute(CLAIMED_ATTRIBUTE, []);
    api.persistAttribute(RANK_REWARDS_CLAIMED_ATTRIBUTE, []);
    api.persistAttribute(AURA_ENABLED_ATTRIBUTE, false);

    stopAuraTask();
    startAuraTask();

    api.onCustomEvent("collection-log:slot-filled", (ev) => checkMilestones(ev?.player));
    api.onCustomEvent("collection-log:new-item", (ev) => checkMilestones(ev?.player));
    api.onPlayerLogin(({ player }) => checkMilestones(player));
    api.onPlayerLogout?.(({ player }) => clearAura(player));
    api.onServerShutdown?.(() => stopAuraTask());

    api.registerCommand("milestones", (ctx) => handleCommand(ctx, false), undefined, "View Collection Log milestone progress, ranks, and titles");
    api.registerCommand("logranks", (ctx) => handleCommand(ctx, true), undefined, "Collection Log ranks, cosmetics reclaim, aura toggle, and highscores");
  },
};
