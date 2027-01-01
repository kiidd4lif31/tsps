"use strict";

/**
 * Val (MAR-173): Skill Prestige & Titles.
 *
 * Strictly statless prestige system: NO combat or skilling perks, NO XP/drop boosts.
 * Any skill at level 99 can be prestiged (opt-in with explicit confirmation) for +1 star,
 * up to 5 stars per skill, resetting that skill to level 1 (0 XP) — or Hitpoints to level 10
 * (1,154 XP). Equipped gear whose requirement is no longer met is unequipped to inventory
 * (overflow to bank); if neither has space, the reset aborts cleanly before touching XP.
 * Quests, diaries, collection log, and unlocks are never wiped.
 *
 * Rewards (Non-combat / Combat):
 *   Star 1: 10m /  5m gp, 0 / 0 Boss mystery boxes, Prestige cape (I) (50014), "the Reborn" title (1st prestige)
 *   Star 2: 20m / 10m gp, 1 / 1 Boss mystery boxes, Prestige cape (II) (50015)
 *   Star 3: 30m / 15m gp, 2 / 1 Boss mystery boxes, Prestige cape (III) (50016), Recolored statless Prestige outfit
 *   Star 4: 40m / 20m gp, 3 / 2 Boss mystery boxes, Prestige cape (IV) (50017), Cape Glow unlock (::prestige glow)
 *   Star 5: 50m / 25m gp, 5 / 3 Boss mystery boxes, Prestige cape (V) (50018), Skill Title + server-wide broadcast
 *   All skills 5★: "the Eternal" title + server-wide broadcast
 *   (Combat boxes use Math.ceil(boxes / 2) so Star 2 still awards 1 box.)
 *
 * Commands:
 *   ::prestige                 - Overview & status (skills at 99, stars, cosmetics, titles)
 *   ::prestige <skill>         - Start opt-in confirmation to prestige a level-99 skill
 *   ::prestige confirm <skill> - Confirm a pending prestige request
 *   ::prestige claim           - Re-claim missing unlocked Prestige capes & outfits
 *   ::prestige glow [on|off]   - Toggle Star-4+ cape glow while wearing a Prestige cape
 *   ::prestige top / ::prestigelb - In-game Prestige leaderboard (journal 119)
 *   ::prestige title [name|off] / ::titles - View/equip/clear unlocked Prestige & Collection Log titles
 *
 * Switch "Val:skillPrestige": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json wins.
 */

const fs = require("node:fs");
const path = require("node:path");

const SWITCH = "Val:skillPrestige";
const PRESTIGE_ATTRIBUTE = "val:skillPrestige";
const LOYALTY_TITLE_ATTRIBUTE = "loyalty:title";
const COINS_ID = 995;
const PLATINUM_TOKEN_ID = 13204;
const BOSS_MYSTERY_BOX_ID = 50007;
const MAX_STACK = 2_147_483_647;
const MAX_STARS = 5;
const REQUIRED_LEVEL = 99;
const HITPOINTS_FLOOR = 10;
const HITPOINTS_FLOOR_XP = 1154;
const CONFIRM_TTL_MS = 60_000;
const GLOW_TASK_KEY = "val-skill-prestige:glow";
const GLOW_INTERVAL_TICKS = 6;
const GLOW_GRAPHIC_ID = 1177;

// Native journal interface 119 (shared with ::staff and ::drops)
const JOURNAL_GROUP = 119;
const JOURNAL_TITLE = (JOURNAL_GROUP << 16) | 5;
const JOURNAL_CLOSE = (JOURNAL_GROUP << 16) | 8;
const JOURNAL_SWITCH = (JOURNAL_GROUP << 16) | 9;
const JOURNAL_BACK = (JOURNAL_GROUP << 16) | 10;
const JOURNAL_FIRST_LINE = 11;
const JOURNAL_LINE_COUNT = 210;
const JOURNAL_LINES_VARP = 4398;
const JOURNAL_RESET_SCRIPT = 5240;
const JOURNAL_SCROLL_SCRIPT = 2523;
const FLOATER_OVERLAY = (161 << 16) | 18;

const COMBAT_SKILLS = new Set([
  "attack",
  "defence",
  "strength",
  "hitpoints",
  "ranged",
  "prayer",
  "magic",
]);

const PRESTIGE_CAPES = Object.freeze([
  { tier: 1, id: 50014, name: "Prestige cape (I)", color: "Bronze" },
  { tier: 2, id: 50015, name: "Prestige cape (II)", color: "Silver" },
  { tier: 3, id: 50016, name: "Prestige cape (III)", color: "Gold" },
  { tier: 4, id: 50017, name: "Prestige cape (IV)", color: "Diamond" },
  { tier: 5, id: 50018, name: "Prestige cape (V)", color: "Crimson" },
]);
const PRESTIGE_CAPE_IDS = new Set(PRESTIGE_CAPES.map((c) => c.id));

const PRESTIGE_OUTFITS = Object.freeze({
  agile: {
    key: "agile",
    name: "Prestige Agile outfit",
    items: [50019, 50020, 50021, 50022, 50023],
    skills: new Set(["agility", "thieving", "slayer", "hunter", "sailing"]),
  },
  prospector: {
    key: "prospector",
    name: "Prestige Prospector outfit",
    items: [50024, 50025, 50026, 50027],
    skills: new Set([
      "mining", "woodcutting", "fishing", "farming", "smithing",
      "crafting", "fletching", "cooking", "firemaking", "construction",
    ]),
  },
  mystic: {
    key: "mystic",
    name: "Prestige Mystic outfit",
    items: [50028, 50029, 50030, 50031],
    skills: new Set([
      "attack", "defence", "strength", "hitpoints", "ranged",
      "prayer", "magic", "runecrafting", "herblore",
    ]),
  },
});

const ALL_PRESTIGE_COSMETIC_IDS = new Set([
  ...PRESTIGE_CAPES.map((c) => c.id),
  ...Object.values(PRESTIGE_OUTFITS).flatMap((o) => o.items),
]);

const REBORN_TITLE = Object.freeze({
  key: "reborn",
  plain: "the Reborn",
  formatted: "@yel@the Reborn",
  source: "Prestige",
});

const ETERNAL_TITLE = Object.freeze({
  key: "eternal",
  plain: "the Eternal",
  formatted: "@red@the Eternal",
  source: "Prestige",
});

const SKILL_TITLES = Object.freeze({
  attack: { plain: "Blade Sovereign", formatted: "@red@Blade Sovereign" },
  defence: { plain: "Iron Bulwark", formatted: "@cya@Iron Bulwark" },
  strength: { plain: "Titan of Might", formatted: "@or2@Titan of Might" },
  hitpoints: { plain: "Undying", formatted: "@red@Undying" },
  ranged: { plain: "Deadeye Legend", formatted: "@gre@Deadeye Legend" },
  prayer: { plain: "High Zealot", formatted: "@yel@High Zealot" },
  magic: { plain: "Archmage", formatted: "@mag@Archmage" },
  cooking: { plain: "Master Chef", formatted: "@or2@Master Chef" },
  woodcutting: { plain: "Timberlord", formatted: "@gre@Timberlord" },
  fletching: { plain: "Master Bowyer", formatted: "@gre@Master Bowyer" },
  fishing: { plain: "Leviathan Angler", formatted: "@cya@Leviathan Angler" },
  firemaking: { plain: "Pyrelord", formatted: "@or2@Pyrelord" },
  crafting: { plain: "Grand Artisan", formatted: "@yel@Grand Artisan" },
  smithing: { plain: "Master Forger", formatted: "@or2@Master Forger" },
  mining: { plain: "Grandmaster Miner", formatted: "@yel@Grandmaster Miner" },
  herblore: { plain: "Grand Alchemist", formatted: "@gre@Grand Alchemist" },
  agility: { plain: "Shadowrunner", formatted: "@cya@Shadowrunner" },
  thieving: { plain: "Master Phantom", formatted: "@mag@Master Phantom" },
  slayer: { plain: "Grand Slayer", formatted: "@red@Grand Slayer" },
  farming: { plain: "Grovekeeper", formatted: "@gre@Grovekeeper" },
  runecrafting: { plain: "Runelord", formatted: "@mag@Runelord" },
  construction: { plain: "Grand Architect", formatted: "@yel@Grand Architect" },
  hunter: { plain: "Apex Tracker", formatted: "@gre@Apex Tracker" },
  sailing: { plain: "Admiral of the Seas", formatted: "@cya@Admiral of the Seas" },
});

const NON_COMBAT_REWARDS = Object.freeze([
  null,
  { star: 1, coins: 10_000_000, boxes: 0, capeTier: 1, outfit: false, glow: false, skillTitle: false, broadcast: false },
  { star: 2, coins: 20_000_000, boxes: 1, capeTier: 2, outfit: false, glow: false, skillTitle: false, broadcast: false },
  { star: 3, coins: 30_000_000, boxes: 2, capeTier: 3, outfit: true,  glow: false, skillTitle: false, broadcast: false },
  { star: 4, coins: 40_000_000, boxes: 3, capeTier: 4, outfit: false, glow: true,  skillTitle: false, broadcast: false },
  { star: 5, coins: 50_000_000, boxes: 5, capeTier: 5, outfit: false, glow: false, skillTitle: true,  broadcast: true },
]);

const COLOR_TAG_MAP = Object.freeze({
  "@red@": "<col=ef1020>",
  "@gre@": "<col=006600>",
  "@blu@": "<col=0033cc>",
  "@yel@": "<col=ffff00>",
  "@cya@": "<col=00ffff>",
  "@mag@": "<col=ff00ff>",
  "@whi@": "<col=ffffff>",
  "@bla@": "<col=000000>",
  "@or1@": "<col=ffb000>",
  "@or2@": "<col=ff7000>",
  "@or3@": "<col=ff3000>",
});

let api = null;
let core = null;
let glowTask = null;
let glowTickCounter = 0;
const pendingConfirm = new WeakMap();
const leaderboardCache = new Map();
let dbPathOverride = null;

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

function getCore() {
  if (core) return core;
  if (api?.core) return api.core;
  const pm = pluginManager();
  return pm?.getCoreApi?.() ?? null;
}

function optional(modulePath) {
  try {
    return require(modulePath);
  } catch {
    return null;
  }
}

function isPlayer(p) {
  return Boolean(p) && (p.isPlayer?.() ?? true);
}

function skillKeyOf(skill) {
  return String(skill?.getName?.() ?? skill ?? "").trim().toLowerCase();
}

function skillDisplayName(skill) {
  const raw = String(skill?.getName?.() ?? skill ?? "").trim();
  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
}

function isCombatSkill(skillOrKey) {
  return COMBAT_SKILLS.has(skillKeyOf(skillOrKey));
}

function getAllSkills() {
  const c = getCore();
  if (c?.Skill?.values) return c.Skill.values();
  return [];
}

function resolveSkill(input) {
  const needle = String(input ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!needle) return null;
  const aliases = {
    att: "attack", atk: "attack",
    def: "defence", defense: "defence",
    str: "strength",
    hp: "hitpoints", constitution: "hitpoints",
    range: "ranged", ranging: "ranged",
    pray: "prayer",
    mage: "magic",
    cook: "cooking",
    wc: "woodcutting", woodcut: "woodcutting",
    fletch: "fletching",
    fish: "fishing",
    fm: "firemaking", fire: "firemaking",
    craft: "crafting",
    smith: "smithing",
    mine: "mining",
    herb: "herblore",
    agil: "agility",
    thief: "thieving", thiev: "thieving",
    slay: "slayer",
    farm: "farming",
    rc: "runecrafting", runecraft: "runecrafting",
    con: "construction", cons: "construction",
    hunt: "hunter",
    sail: "sailing",
  };
  const target = aliases[needle] ?? needle;
  for (const skill of getAllSkills()) {
    if (skillKeyOf(skill) === target) return skill;
  }
  return null;
}

function outfitForSkill(skillOrKey) {
  const key = skillKeyOf(skillOrKey);
  for (const outfit of Object.values(PRESTIGE_OUTFITS)) {
    if (outfit.skills.has(key)) return outfit;
  }
  return PRESTIGE_OUTFITS.prospector;
}

function rewardForStar(skillOrKey, star) {
  const base = NON_COMBAT_REWARDS[star];
  if (!base) return null;
  const combat = isCombatSkill(skillOrKey);
  return {
    star,
    combat,
    coins: combat ? Math.floor(base.coins / 2) : base.coins,
    boxes: combat ? Math.ceil(base.boxes / 2) : base.boxes,
    capeTier: base.capeTier,
    cape: PRESTIGE_CAPES[base.capeTier - 1] ?? null,
    outfit: base.outfit ? outfitForSkill(skillOrKey) : null,
    glow: base.glow,
    skillTitle: base.skillTitle ? (SKILL_TITLES[skillKeyOf(skillOrKey)] ?? null) : null,
    broadcast: base.broadcast,
  };
}

function emptyState() {
  return {
    stars: {},
    totalStars: 0,
    fiveStarCount: 0,
    lifetimeXp: {},
    totalLifetimeXp: 0,
    lastPrestigeAt: 0,
    unlockedTitles: [],
    unlockedOutfits: [],
    highestStar: 0,
    glowEnabled: true,
  };
}

function normalizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== "object") return state;
  const stars = {};
  let totalStars = 0;
  let fiveStarCount = 0;
  let highestStar = 0;
  if (raw.stars && typeof raw.stars === "object") {
    for (const [k, v] of Object.entries(raw.stars)) {
      const n = Math.max(0, Math.min(MAX_STARS, Math.floor(Number(v) || 0)));
      if (n > 0) {
        stars[k.toLowerCase()] = n;
        totalStars += n;
        if (n >= MAX_STARS) fiveStarCount++;
        if (n > highestStar) highestStar = n;
      }
    }
  }
  const lifetimeXp = {};
  let totalLifetimeXp = 0;
  if (raw.lifetimeXp && typeof raw.lifetimeXp === "object") {
    for (const [k, v] of Object.entries(raw.lifetimeXp)) {
      const n = Math.max(0, Math.floor(Number(v) || 0));
      if (n > 0) {
        lifetimeXp[k.toLowerCase()] = n;
        totalLifetimeXp += n;
      }
    }
  }
  state.stars = stars;
  state.totalStars = totalStars;
  state.fiveStarCount = fiveStarCount;
  state.highestStar = highestStar;
  state.lifetimeXp = lifetimeXp;
  state.totalLifetimeXp = totalLifetimeXp;
  state.lastPrestigeAt = Number.isFinite(Number(raw.lastPrestigeAt)) ? Math.floor(Number(raw.lastPrestigeAt)) : 0;
  state.unlockedTitles = Array.isArray(raw.unlockedTitles)
    ? [...new Set(raw.unlockedTitles.map(String).filter(Boolean))]
    : [];
  state.unlockedOutfits = Array.isArray(raw.unlockedOutfits)
    ? [...new Set(raw.unlockedOutfits.map(String).filter((k) => Boolean(PRESTIGE_OUTFITS[k])))]
    : [];
  state.glowEnabled = raw.glowEnabled !== false;
  return state;
}

function getState(player) {
  return normalizeState(player?.getAttribute?.(PRESTIGE_ATTRIBUTE));
}

function saveState(player, state) {
  player.setAttribute(PRESTIGE_ATTRIBUTE, state);
  const username = String(player.getUsername?.() ?? "").trim();
  if (username && state.totalStars > 0) {
    leaderboardCache.set(username.toLowerCase(), {
      name: player.getDisplayName?.() ?? username,
      key: username.toLowerCase(),
      totalStars: state.totalStars,
      fiveStarCount: state.fiveStarCount,
      totalLifetimeXp: state.totalLifetimeXp,
      lastPrestigeAt: state.lastPrestigeAt,
    });
  }
}

function getSkillStars(player, skillOrKey) {
  const state = getState(player);
  return state.stars[skillKeyOf(skillOrKey)] ?? 0;
}

function getTotalStars(player) {
  return getState(player).totalStars;
}

// --- Title Integration (Prestige + ValCollectionLogMilestones) --------------------------------

function stripColorTags(text) {
  return String(text ?? "")
    .replace(/@[a-z0-9]{3}@/gi, "")
    .replace(/<col=[^>]*>|<\/col>/gi, "")
    .trim();
}

function toClientColorTags(text) {
  let out = String(text ?? "");
  let hasOpen = false;
  for (const [token, html] of Object.entries(COLOR_TAG_MAP)) {
    if (out.includes(token)) {
      out = out.split(token).join(hasOpen ? "</col>" + html : html);
      hasOpen = true;
    }
  }
  if (hasOpen && !out.endsWith("</col>")) out += "</col>";
  return out;
}

function getUnlockedTitles(player) {
  const list = [];
  const seen = new Set();
  const push = (entry) => {
    const id = entry.plain.toLowerCase();
    if (seen.has(id)) return;
    seen.add(id);
    list.push(entry);
  };

  const state = getState(player);
  if (state.totalStars >= 1 || state.unlockedTitles.includes(REBORN_TITLE.plain)) {
    push({ ...REBORN_TITLE });
  }
  for (const [skillKey, stars] of Object.entries(state.stars)) {
    if (stars >= MAX_STARS && SKILL_TITLES[skillKey]) {
      push({
        key: skillKey,
        plain: SKILL_TITLES[skillKey].plain,
        formatted: SKILL_TITLES[skillKey].formatted,
        source: "Prestige (" + skillDisplayName(skillKey) + " 5★)",
      });
    }
  }
  const allSkillsCount = Math.max(getAllSkills().length, Object.keys(SKILL_TITLES).length);
  if (state.fiveStarCount >= allSkillsCount || state.unlockedTitles.includes(ETERNAL_TITLE.plain)) {
    push({ ...ETERNAL_TITLE });
  }

  const clog = optional("../achievements/ValCollectionLogMilestones.plugin");
  if (clog && Array.isArray(clog.MILESTONES)) {
    const claimed = new Set(
      typeof clog.getClaimed === "function"
        ? clog.getClaimed(player)
        : (Array.isArray(player?.getAttribute?.(clog.CLAIMED_ATTRIBUTE)) ? player.getAttribute(clog.CLAIMED_ATTRIBUTE) : [])
    );
    for (const m of clog.MILESTONES) {
      if (claimed.has(m.count)) {
        push({
          key: "clog-" + m.count,
          plain: m.titlePlain,
          formatted: m.title,
          source: "Collection Log (" + m.count + ")",
        });
      }
    }
  }

  if (api?.emitCustomEvent) {
    const ev = { player, titles: [] };
    api.emitCustomEvent("val:titles:collect", ev);
    for (const t of ev.titles) {
      if (t && t.plain) push(t);
    }
  }
  return list;
}

function equipTitle(player, rawInput) {
  const input = String(rawInput ?? "").trim();
  if (!input) {
    listTitles(player);
    return true;
  }
  const lower = input.toLowerCase();
  if (lower === "off" || lower === "clear" || lower === "none" || lower === "remove") {
    player.setAttribute(LOYALTY_TITLE_ATTRIBUTE, "");
    player.sendMessage("<col=006600>[Titles]</col> Cleared your active title.");
    api?.emitCustomEvent?.("persistence:save", { player, reason: "prestige-title-clear" });
    return true;
  }
  const unlocked = getUnlockedTitles(player);
  const match = unlocked.find(
    (t) => t.plain.toLowerCase() === lower || t.key.toLowerCase() === lower
  );
  if (!match) {
    player.sendMessage("You haven't unlocked the title \"" + input + "\". Use ::titles to see unlocked titles.");
    return false;
  }
  player.setAttribute(LOYALTY_TITLE_ATTRIBUTE, match.formatted);
  player.sendMessage("<col=006600>[Titles]</col> Equipped title: " + toClientColorTags(match.formatted) + " (" + match.source + ").");
  api?.emitCustomEvent?.("persistence:save", { player, reason: "prestige-title-equip" });
  return true;
}

function listTitles(player) {
  const unlocked = getUnlockedTitles(player);
  const current = stripColorTags(player?.getAttribute?.(LOYALTY_TITLE_ATTRIBUTE) ?? "");
  player.sendMessage("<col=006600>[Titles]</col> Active title: " + (current ? "<col=ff981f>" + current + "</col>" : "None") + ".");
  if (!unlocked.length) {
    player.sendMessage("You have no unlocked titles yet. Prestige a 99 skill (::prestige) or hit Collection Log milestones (::milestones)!");
    return;
  }
  player.sendMessage("Unlocked titles (" + unlocked.length + "):");
  for (const t of unlocked) {
    const active = current.toLowerCase() === t.plain.toLowerCase() ? " <col=006600>[ACTIVE]</col>" : "";
    player.sendMessage(" - " + toClientColorTags(t.formatted) + " (" + t.source + ")" + active);
  }
  player.sendMessage("Equip with ::title <name> or ::prestige title <name>. Clear with ::title off.");
}

function formatChatDisplayName(player) {
  const baseName = String(player?.getDisplayName?.() ?? player?.getUsername?.() ?? "");
  if (!isEnabled() || !player) return baseName;
  const totalStars = getTotalStars(player);
  const rawTitle = String(player.getAttribute?.(LOYALTY_TITLE_ATTRIBUTE) ?? "").trim();
  const parts = [];
  if (totalStars > 0) parts.push("<col=ff981f>[★" + totalStars + "]</col>");
  if (rawTitle) parts.push(toClientColorTags(rawTitle));
  if (!parts.length) return baseName;
  return parts.join(" ") + " " + baseName;
}

// --- Bank / Inventory / Overflow Delivery -----------------------------------------------------

function bankTabs(player) {
  const c = getCore();
  const maxTabs = c?.Bank?.BANK_SEARCH_TAB_INDEX ?? 9;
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

function deliverCoins(player, amount) {
  const { Item } = getCore();
  let remaining = Math.max(0, Math.floor(Number(amount) || 0));
  if (remaining <= 0) return { inventory: 0, bank: 0, tokens: 0 };

  const inv = player.getInventory();
  let toInv = 0;
  let toBank = 0;
  let tokens = 0;

  const invCoins = Number(inv.getAmount?.(COINS_ID) ?? 0);
  const hasInvCoinSlot = invCoins > 0 || (inv.getFreeSlots?.() ?? 0) > 0;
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
        bank.add(coinItem, false);
        toBank += take;
        remaining -= take;
      }
    }
  }

  if (remaining >= 1000) {
    const tokenCount = Math.floor(remaining / 1000);
    const tokenItem = new Item(PLATINUM_TOKEN_ID, tokenCount);
    const invTokens = Number(inv.getAmount?.(PLATINUM_TOKEN_ID) ?? 0);
    if ((invTokens > 0 || (inv.getFreeSlots?.() ?? 0) > 0) && invTokens + tokenCount <= MAX_STACK) {
      if (typeof inv.addItem === "function") inv.addItem(tokenItem);
      else inv.add(tokenItem, false);
    } else {
      addToBank(player, tokenItem);
    }
    tokens = tokenCount;
    remaining -= tokenCount * 1000;
  }

  try { inv.refreshItems?.(); } catch { /* mock */ }
  return { inventory: toInv, bank: toBank, tokens };
}

function deliverItems(player, itemId, amount) {
  const { Item } = getCore();
  const count = Math.max(0, Math.floor(Number(amount) || 0));
  if (count <= 0) return { inventory: 0, bank: 0 };
  const inv = player.getInventory();
  let toInv = 0;
  let toBank = 0;

  for (let i = 0; i < count; i++) {
    const item = new Item(itemId, 1);
    if ((inv.getFreeSlots?.() ?? 0) > 0) {
      if (typeof inv.addItem === "function") inv.addItem(item);
      else inv.add(item, false);
      toInv++;
    } else if (addToBank(player, item)) {
      toBank++;
    } else if (typeof inv.forceAdd === "function") {
      inv.forceAdd(player, item);
      toBank++;
    }
  }
  try { inv.refreshItems?.(); } catch { /* mock */ }
  return { inventory: toInv, bank: toBank };
}

function playerOwnsItem(player, itemId) {
  const inv = player.getInventory?.();
  if (inv?.containsNumber?.(itemId) || (inv?.getAmount?.(itemId) ?? 0) > 0) return true;
  const eq = player.getEquipment?.();
  if (eq?.contains?.(itemId) || eq?.getItems?.()?.some((it) => it && it.getId?.() === itemId)) return true;
  for (const bank of bankTabs(player)) {
    if ((bank.getAmount?.(itemId) ?? 0) > 0) return true;
  }
  return false;
}

// --- Gear Unequip Safety (mirrors StatReset.plugin.js) ----------------------------------------

function wornItems(player) {
  const equipment = player.getEquipment?.();
  if (!equipment) return [];
  const worn = [];
  const items = equipment.getItems?.() ?? [];
  const cap = typeof equipment.capacity === "function" ? equipment.capacity() : items.length;
  for (let slot = 0; slot < cap; slot++) {
    const item = items[slot];
    if (item && item.getId?.() > 0) worn.push({ slot, item });
  }
  return worn;
}

function gearAfterReset(player, skill, targetLevel) {
  const c = getCore();
  const skills = player.getSkillManager();
  const allSkills = getAllSkills();
  const levels = [];
  for (const other of allSkills) {
    levels[other.getIndex()] = other === skill ? targetLevel : skills.getMaxLevel(other);
  }
  const view = {
    getSkillManager: () => ({
      getMaxLevel: (other) => (other === skill ? targetLevel : skills.getMaxLevel(other)),
      getCombatLevel: () => c.SkillManager.calculateCombatLevel(levels),
    }),
  };
  return wornItems(player).filter(({ item }) => !c.EquipmentRequirements.meets(view, item.getDefinition()));
}

function gearFits(player, worn) {
  const inv = player.getInventory();
  let freeInventory = inv.getFreeSlots();
  for (const { item } of worn) {
    const def = item.getDefinition?.();
    const stacks = Boolean(def?.isStackable?.()) && inv.getItems().some((held) => held && held.getId() === item.getId());
    if (stacks && (inv.getAddableAmount?.(item) ?? 0) >= item.getAmount()) continue;
    if (!stacks && freeInventory > 0) {
      freeInventory -= 1;
      continue;
    }
    if (bankTabs(player).some((bank) => typeof bank.canTake === "function" ? bank.canTake(item) : true)) continue;
    return false;
  }
  return true;
}

function destinationFor(player, item) {
  const inv = player.getInventory();
  const def = item.getDefinition?.();
  const stacks = Boolean(def?.isStackable?.()) && inv.getItems().some((held) => held && held.getId() === item.getId());
  if (stacks ? (inv.getAddableAmount?.(item) ?? 0) >= item.getAmount() : inv.getFreeSlots() > 0) {
    return { where: "inventory" };
  }
  const tab = bankTabs(player).find((bank) => typeof bank.canTake === "function" ? bank.canTake(item) : true);
  return tab ? { where: "bank", tab } : null;
}

function unequipWorn(player, worn) {
  const c = getCore();
  const { Item, PluginManager, Equipment, BonusManager, WeaponInterfaceManager, Flag } = c;
  const removed = [];
  for (const { slot, item } of worn) {
    if (player.getEquipment().getItems()[slot] !== item) continue;
    if (PluginManager?.emitCanUnequip?.(player, slot, item) === false) continue;
    const destination = destinationFor(player, item);
    if (!destination) continue;
    player.getEquipment().setItem(slot, new Item(-1, 0));
    if (destination.where === "inventory") {
      if (typeof player.getInventory().add === "function") player.getInventory().add(item, false);
      else player.getInventory().addItem(item);
    } else {
      destination.tab.add(item, false);
    }
    if (Equipment && slot === Equipment.WEAPON_SLOT) {
      player.setSpecialActivated?.(false);
      WeaponInterfaceManager?.assign?.(player);
    }
    removed.push({ name: item.getDefinition?.()?.getName?.() ?? ("Item " + item.getId()), where: destination.where });
  }
  if (removed.length) {
    player.getEquipment().refreshItems?.();
    player.getInventory().refreshItems?.();
    BonusManager?.update?.(player);
    player.getUpdateFlag?.()?.flag?.(Flag.APPEARANCE);
  }
  return removed;
}

function blockReason(player) {
  const c = getCore();
  if (player.getCombat?.()?.inCombat?.()) {
    return "You can't prestige a skill while in combat.";
  }
  if (c?.AreaManager?.inWilderness?.(player) || player.getWildernessLevel?.() > 0) {
    return "You can't prestige a skill inside the Wilderness.";
  }
  return null;
}

// --- Core Prestige Flow -----------------------------------------------------------------------

function broadcast(msg) {
  try {
    getCore()?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(msg));
  } catch { /* test mock */ }
}

function floorLevelFor(skill) {
  const c = getCore();
  return skill === c?.Skill?.HITPOINTS || skillKeyOf(skill) === "hitpoints" ? HITPOINTS_FLOOR : 1;
}

function floorXpFor(skill) {
  const c = getCore();
  const target = floorLevelFor(skill);
  if (c?.SkillManager?.getExperienceForLevel) {
    return c.SkillManager.getExperienceForLevel(target);
  }
  return target === HITPOINTS_FLOOR ? HITPOINTS_FLOOR_XP : 0;
}

function checkEligibility(player, skill) {
  const blocked = blockReason(player);
  if (blocked) return { ok: false, reason: blocked };

  const name = skillDisplayName(skill);
  const currentMax = player.getSkillManager().getMaxLevel(skill);
  if (currentMax < REQUIRED_LEVEL) {
    return { ok: false, reason: "You need level " + REQUIRED_LEVEL + " " + name + " to prestige it (currently level " + currentMax + ")." };
  }
  const currentStars = getSkillStars(player, skill);
  if (currentStars >= MAX_STARS) {
    return { ok: false, reason: "Your " + name + " is already at the maximum " + MAX_STARS + " prestige stars!" };
  }

  const targetLevel = floorLevelFor(skill);
  const gear = gearAfterReset(player, skill, targetLevel);
  const c = getCore();
  const stuck = gear.find(({ slot, item }) => c?.PluginManager?.emitCanUnequip?.(player, slot, item) === false);
  if (stuck) {
    return { ok: false, reason: "You can't take off your " + (stuck.item.getDefinition?.()?.getName?.() ?? "equipped item") + " right now, so " + name + " can't be prestiged." };
  }
  if (!gearFits(player, gear)) {
    return { ok: false, reason: "Your inventory and bank are full, so equipment that requires this skill has nowhere to go. Make some room first." };
  }

  return { ok: true, currentStars, nextStar: currentStars + 1, targetLevel, gear };
}

function promptPrestige(player, skill) {
  const check = checkEligibility(player, skill);
  if (!check.ok) {
    player.sendMessage(check.reason);
    return false;
  }

  const name = skillDisplayName(skill);
  const skillKey = skillKeyOf(skill);
  const reward = rewardForStar(skill, check.nextStar);
  const xpText = check.targetLevel === HITPOINTS_FLOOR
    ? "level 10 (" + HITPOINTS_FLOOR_XP.toLocaleString() + " XP)"
    : "level 1 (0 XP)";

  pendingConfirm.set(player, { skillKey, at: Date.now() });

  const rewardParts = [reward.coins.toLocaleString() + " gp"];
  if (reward.boxes > 0) rewardParts.push(reward.boxes + "x Boss mystery box");
  if (reward.cape) rewardParts.push(reward.cape.name);
  if (reward.outfit) rewardParts.push(reward.outfit.name + " (cosmetic)");
  if (reward.glow) rewardParts.push("Cape Glow");
  if (reward.skillTitle) rewardParts.push("'" + reward.skillTitle.plain + "' title + broadcast");

  player.sendMessage(
    "<col=ef1020>[Prestige Warning]</col> Prestiging <col=ff981f>" + name + "</col> to <col=ff981f>★" + check.nextStar + "</col> " +
    "will reset " + name + " to " + xpText + ". Rewards: " + rewardParts.join(", ") + "."
  );
  if (check.gear.length > 0) {
    const names = check.gear.map(({ item }) => item.getDefinition?.()?.getName?.() ?? ("Item " + item.getId())).join(", ");
    player.sendMessage("<col=ff981f>[Prestige]</col> Equipped gear that will be unequipped: " + names + ".");
  }
  player.sendMessage("Confirm in the dialogue or type <col=ff981f>::prestige confirm " + skillKey + "</col> within 60 seconds.");

  const c = getCore();
  if (player.getDialogueManager?.() && c?.DialogueChainBuilder && c?.OptionDialogue) {
    try {
      const chain = new c.DialogueChainBuilder().add(
        new c.OptionDialogue(0, {
          executeOption(option) {
            player.getPacketSender?.()?.sendInterfaceRemoval?.();
            if (Number(option) === 1) {
              executePrestige(player, skill);
            } else {
              pendingConfirm.delete(player);
              player.sendMessage("Skill prestige cancelled.");
            }
          },
        },
        "Yes, reset " + name + " to Lv." + check.targetLevel + " (★" + check.nextStar + ")",
        "No, keep my level 99"
        ).setTitle("Prestige " + name + " to ★" + check.nextStar + "?")
      );
      player.getDialogueManager().startDialogues(chain);
    } catch { /* fallback to ::prestige confirm */ }
  }

  return true;
}

function executePrestige(player, skill) {
  const skillKey = skillKeyOf(skill);
  const pending = pendingConfirm.get(player);
  if (!pending || pending.skillKey !== skillKey || Date.now() - pending.at > CONFIRM_TTL_MS) {
    player.sendMessage("No pending prestige confirmation for " + skillDisplayName(skill) + ". Run ::prestige " + skillKey + " first.");
    return false;
  }

  const check = checkEligibility(player, skill);
  if (!check.ok) {
    pendingConfirm.delete(player);
    player.sendMessage(check.reason);
    return false;
  }

  pendingConfirm.delete(player);

  const c = getCore();
  const skills = player.getSkillManager();
  const name = skillDisplayName(skill);
  const beforeXp = Math.max(0, Math.floor(Number(skills.getExperience(skill)) || 0));
  const targetLevel = check.targetLevel;
  const targetXp = floorXpFor(skill);
  const nextStar = check.nextStar;
  const reward = rewardForStar(skill, nextStar);

  const state = getState(player);
  const isFirstPrestigeEver = state.totalStars === 0;
  state.stars[skillKey] = nextStar;
  state.lifetimeXp[skillKey] = (state.lifetimeXp[skillKey] ?? 0) + beforeXp;
  state.lastPrestigeAt = Date.now();
  if (reward.outfit && !state.unlockedOutfits.includes(reward.outfit.key)) {
    state.unlockedOutfits.push(reward.outfit.key);
  }
  if (isFirstPrestigeEver && !state.unlockedTitles.includes(REBORN_TITLE.plain)) {
    state.unlockedTitles.push(REBORN_TITLE.plain);
  }
  if (reward.skillTitle && !state.unlockedTitles.includes(reward.skillTitle.plain)) {
    state.unlockedTitles.push(reward.skillTitle.plain);
  }

  const normalized = normalizeState(state);
  const totalSkillCount = Math.max(getAllSkills().length, Object.keys(SKILL_TITLES).length);
  const unlockedEternalNow =
    normalized.fiveStarCount >= totalSkillCount &&
    !normalized.unlockedTitles.includes(ETERNAL_TITLE.plain);
  if (unlockedEternalNow) {
    normalized.unlockedTitles.push(ETERNAL_TITLE.plain);
  }

  skills.setExperiences(skill, targetXp, false)
    .setMaxLevels(skill, targetLevel, false)
    .setCurrentLevel(skill, targetLevel, false);

  if (skill === c?.Skill?.HITPOINTS || skillKey === "hitpoints") {
    player.setHitpoints?.(targetLevel);
  }
  if (skill === c?.Skill?.PRAYER || skillKey === "prayer") {
    c?.PrayerHandler?.deactivatePrayers?.(player);
  }
  skills.updateSkill?.(skill);
  player.getPacketSender?.()?.sendSkillsSnapshot?.();

  const unmet = wornItems(player).filter(({ item }) => !c.EquipmentRequirements.meets(player, item.getDefinition()));
  const removed = unequipWorn(player, unmet);
  c?.BonusManager?.update?.(player);
  c?.WeaponInterfaceManager?.assign?.(player);
  player.getUpdateFlag?.()?.flag?.(c?.Flag?.APPEARANCE);

  saveState(player, normalized);

  const coinDelivery = deliverCoins(player, reward.coins);
  const boxDelivery = reward.boxes > 0 ? deliverItems(player, BOSS_MYSTERY_BOX_ID, reward.boxes) : { inventory: 0, bank: 0 };

  let capeDelivery = { inventory: 0, bank: 0 };
  if (reward.cape && !playerOwnsItem(player, reward.cape.id)) {
    capeDelivery = deliverItems(player, reward.cape.id, 1);
  }

  let outfitBanked = 0;
  if (reward.outfit) {
    for (const itemId of reward.outfit.items) {
      if (!playerOwnsItem(player, itemId)) {
        const res = deliverItems(player, itemId, 1);
        outfitBanked += res.bank;
      }
    }
  }

  const overflowNotes = [];
  if (coinDelivery.bank > 0) overflowNotes.push(coinDelivery.bank.toLocaleString() + " gp sent to bank");
  if (coinDelivery.tokens > 0) overflowNotes.push(coinDelivery.tokens.toLocaleString() + " Platinum tokens (overflow)");
  if (boxDelivery.bank > 0) overflowNotes.push(boxDelivery.bank + " box(es) sent to bank");
  if (capeDelivery.bank > 0 || outfitBanked > 0) overflowNotes.push("cosmetic overflow sent to bank");

  player.sendMessage(
    "<col=006600>[Prestige]</col> You prestiged <col=ff981f>" + name + "</col> to <col=ff981f>★" + nextStar + "</col>! " +
    "(" + name + " reset to level " + targetLevel + ". Total stars: ★" + normalized.totalStars + ")"
  );
  player.sendMessage(
    "<col=006600>[Prestige Rewards]</col> +" + reward.coins.toLocaleString() + " gp" +
    (reward.boxes > 0 ? ", +" + reward.boxes + "x Boss mystery box" : "") +
    (reward.cape ? ", " + reward.cape.name : "") +
    (reward.outfit ? ", " + reward.outfit.name : "") +
    (reward.glow ? ", Cape Glow unlocked (::prestige glow)" : "") +
    "." +
    (overflowNotes.length ? " (" + overflowNotes.join("; ") + ")" : "")
  );
  for (const entry of removed) {
    player.sendMessage("Your " + entry.name + " was unequipped to your " + entry.where + ".");
  }

  const displayName = player.getDisplayName?.() ?? player.getUsername?.() ?? "A player";
  if (isFirstPrestigeEver) {
    player.sendMessage("<col=006600>[Titles]</col> Unlocked prestige title: <col=ffff00>" + REBORN_TITLE.plain + "</col>! Equip with ::title " + REBORN_TITLE.plain + ".");
  }
  if (reward.skillTitle) {
    player.sendMessage("<col=006600>[Titles]</col> Unlocked 5★ " + name + " title: " + toClientColorTags(reward.skillTitle.formatted) + "! Equip with ::title " + reward.skillTitle.plain + ".");
  }
  if (reward.broadcast) {
    broadcast(
      "<col=ef1020>[Prestige]</col> <col=ff981f>" + displayName + "</col> has reached <col=ff981f>★5 " + name + "</col> " +
      "and unlocked the '" + (reward.skillTitle?.plain ?? name) + "' title! (Total: ★" + normalized.totalStars + ")"
    );
  }
  if (unlockedEternalNow) {
    player.sendMessage("<col=ef1020>[Titles]</col> You have reached 5★ in EVERY skill and unlocked the ultimate title: <col=ef1020>" + ETERNAL_TITLE.plain + "</col>!");
    broadcast(
      "<col=ef1020>[Prestige]</col> <col=ff981f>" + displayName + "</col> has achieved 5★ Prestige in EVERY skill and earned the '" + ETERNAL_TITLE.plain + "' title!"
    );
  }

  try {
    if (c?.Graphic) player.performGraphic?.(new c.Graphic(199));
  } catch { /* mock */ }

  api?.emitCustomEvent?.("persistence:save", { player, reason: "skill-prestige" });
  api?.emitCustomEvent?.("val:season:skill-prestige", { player, skill: skillKey, stars: nextStar });
  return true;
}

// --- Claim Lost Cosmetics ---------------------------------------------------------------------

function claimCosmetics(player) {
  const state = getState(player);
  if (state.totalStars <= 0) {
    player.sendMessage("You haven't prestiged any skills yet. Reach level 99 in a skill and run ::prestige <skill>.");
    return 0;
  }
  let claimed = 0;
  for (let tier = 1; tier <= state.highestStar; tier++) {
    const cape = PRESTIGE_CAPES[tier - 1];
    if (cape && !playerOwnsItem(player, cape.id)) {
      deliverItems(player, cape.id, 1);
      claimed++;
    }
  }
  for (const outfitKey of state.unlockedOutfits) {
    const outfit = PRESTIGE_OUTFITS[outfitKey];
    if (!outfit) continue;
    for (const itemId of outfit.items) {
      if (!playerOwnsItem(player, itemId)) {
        deliverItems(player, itemId, 1);
        claimed++;
      }
    }
  }
  if (claimed > 0) {
    player.sendMessage("<col=006600>[Prestige]</col> Re-claimed " + claimed + " missing Prestige cosmetic item(s) to your inventory/bank.");
  } else {
    player.sendMessage("<col=006600>[Prestige]</col> You already own all of your unlocked Prestige capes and outfits.");
  }
  return claimed;
}

// --- Star 4+ Cape Glow ------------------------------------------------------------------------

function isWearingPrestigeCape(player) {
  const c = getCore();
  const slot = c?.Equipment?.CAPE_SLOT ?? 1;
  const worn = player?.getEquipment?.()?.getItems?.()?.[slot];
  return Boolean(worn && PRESTIGE_CAPE_IDS.has(worn.getId?.()));
}

function clearGlow(player) {
  try {
    const c = getCore();
    if (c?.Graphic) player?.performGraphic?.(new c.Graphic(-1));
  } catch { /* mock */ }
}

function toggleGlow(player, rawArg) {
  const state = getState(player);
  if (state.highestStar < 4) {
    player.sendMessage("Cape Glow unlocks at Prestige ★4 in any skill.");
    return false;
  }
  const arg = String(rawArg ?? "").trim().toLowerCase();
  if (arg === "on" || arg === "enable") state.glowEnabled = true;
  else if (arg === "off" || arg === "disable") state.glowEnabled = false;
  else state.glowEnabled = !state.glowEnabled;

  saveState(player, state);
  if (!state.glowEnabled) clearGlow(player);
  player.sendMessage(
    "<col=006600>[Prestige]</col> Cape Glow is now <col=ff981f>" + (state.glowEnabled ? "ON" : "OFF") + "</col>" +
    (state.glowEnabled ? " (active while wearing any Prestige cape)." : ".")
  );
  api?.emitCustomEvent?.("persistence:save", { player, reason: "prestige-glow-toggle" });
  return true;
}

function pulseGlowForOnlinePlayers() {
  if (!isEnabled()) return;
  glowTickCounter++;
  if (glowTickCounter % GLOW_INTERVAL_TICKS !== 0) return;
  const c = getCore();
  if (!c?.World?.getPlayers || !c?.Graphic) return;
  const graphic = new c.Graphic(GLOW_GRAPHIC_ID);
  c.World.getPlayers().forEach((player) => {
    if (!player || player.isPlayerBot?.()) return;
    const state = getState(player);
    if (state.highestStar < 4 || !state.glowEnabled) return;
    if (!isWearingPrestigeCape(player)) return;
    try {
      player.performGraphic(graphic);
    } catch { /* mock */ }
  });
}

function startGlowTask() {
  if (glowTask || !api?.schedule) return;
  glowTask = api.schedule(GLOW_TASK_KEY, 1, () => {
    pulseGlowForOnlinePlayers();
  });
}

function stopGlowTask() {
  if (glowTask) {
    try { glowTask.stop?.(); } catch { /* ignore */ }
    glowTask = null;
  }
}

// --- In-Game Journal 119 Viewer & Prestige Leaderboard ----------------------------------------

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

function readOfflinePrestigeEntries(dbPath = defaultSavesDbPath()) {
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
        const raw = save.attributes?.[PRESTIGE_ATTRIBUTE];
        const state = normalizeState(raw);
        if (state.totalStars <= 0) continue;
        const name = (typeof save.displayName === "string" && save.displayName.trim()) ? save.displayName.trim() : row.username;
        entries.push({
          name,
          key: String(row.username).toLowerCase(),
          totalStars: state.totalStars,
          fiveStarCount: state.fiveStarCount,
          totalLifetimeXp: state.totalLifetimeXp,
          lastPrestigeAt: state.lastPrestigeAt,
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
      b.totalStars - a.totalStars ||
      b.fiveStarCount - a.fiveStarCount ||
      b.totalLifetimeXp - a.totalLifetimeXp ||
      (a.lastPrestigeAt || Number.MAX_SAFE_INTEGER) - (b.lastPrestigeAt || Number.MAX_SAFE_INTEGER) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

function getLeaderboardEntries(limit = 50) {
  const merged = new Map();
  for (const entry of readOfflinePrestigeEntries()) {
    merged.set(entry.key, entry);
  }
  for (const [k, entry] of leaderboardCache.entries()) {
    if (entry.totalStars > 0) merged.set(k, entry);
  }
  try {
    getCore()?.World?.getPlayers?.()?.forEach?.((p) => {
      if (!p || p.isPlayerBot?.()) return;
      const state = getState(p);
      if (state.totalStars <= 0) return;
      const username = String(p.getUsername?.() ?? "").trim();
      if (!username) return;
      merged.set(username.toLowerCase(), {
        name: p.getDisplayName?.() ?? username,
        key: username.toLowerCase(),
        totalStars: state.totalStars,
        fiveStarCount: state.fiveStarCount,
        totalLifetimeXp: state.totalLifetimeXp,
        lastPrestigeAt: state.lastPrestigeAt,
      });
    });
  } catch { /* test mock */ }

  return sortLeaderboard([...merged.values()]).slice(0, limit);
}

function showLeaderboard(player) {
  const entries = getLeaderboardEntries(50);
  const lines = [];
  if (!entries.length) {
    lines.push("<col=d8d8d8>No players have prestiged a skill yet.</col>");
    lines.push("");
    lines.push("<col=d8d8d8>Reach level 99 in any skill and use ::prestige (skill) to claim #1!</col>");
  } else {
    lines.push("<col=ff981f>Rank  Player             Stars   5★   Lifetime XP</col>");
    lines.push("");
    entries.forEach((e, idx) => {
      const rank = String(idx + 1).padStart(2, " ");
      const name = e.name.slice(0, 16).padEnd(16, " ");
      const stars = ("★" + e.totalStars).padEnd(5, " ");
      const fives = String(e.fiveStarCount).padStart(2, " ");
      const xp = e.totalLifetimeXp.toLocaleString("en-US");
      lines.push("<col=d8d8d8>#" + rank + "  " + name + "  " + stars + "  " + fives + "   " + xp + "</col>");
    });
  }
  const seasonLink = { player };
  api?.emitCustomEvent?.("val:season:hiscores-link", seasonLink);
  if (Array.isArray(seasonLink.lines)) lines.unshift(...seasonLink.lines);
  const result = showJournal(player, "Prestige Leaderboard", lines);
  if (result === "interface" && Array.isArray(seasonLink.lines)) {
    api.emitCustomEvent("val:season:hiscores-link-open", {
      player,
      component: (JOURNAL_GROUP << 16) | JOURNAL_FIRST_LINE,
      line: seasonLink.lines[0],
    });
  }
  return result;
}

function showOverview(player) {
  const state = getState(player);
  const skills = getAllSkills();
  const ready = [];
  const prestiged = [];

  for (const skill of skills) {
    const key = skillKeyOf(skill);
    const name = skillDisplayName(skill);
    const stars = state.stars[key] ?? 0;
    const lvl = player.getSkillManager().getMaxLevel(skill);
    if (stars > 0) prestiged.push(name + ": ★" + stars + "/" + MAX_STARS + " (Lv." + lvl + ")");
    if (lvl >= REQUIRED_LEVEL && stars < MAX_STARS) {
      ready.push(name + " (→ ★" + (stars + 1) + (isCombatSkill(skill) ? ", combat half-gp" : "") + ")");
    }
  }

  const unlockedTitles = getUnlockedTitles(player);
  const lines = [
    "<col=ff981f>Total Prestige Stars: ★" + state.totalStars + "  |  5★ Skills: " + state.fiveStarCount + "/" + (skills.length || 24) + "</col>",
    "<col=d8d8d8>Lifetime Prestiged XP: " + state.totalLifetimeXp.toLocaleString("en-US") + "</col>",
    "<col=d8d8d8>Cape Glow (★4+): " + (state.highestStar >= 4 ? (state.glowEnabled ? "ON" : "OFF") : "Locked") + "</col>",
    "",
    "<col=ff981f>Skills Ready to Prestige (Level 99):</col>",
    ...(ready.length ? ready.map((r) => "<col=00c853> - " + r + "</col>") : ["<col=d8d8d8> - None yet. Train any skill to 99!</col>"]),
    "",
    "<col=ff981f>Prestiged Skills:</col>",
    ...(prestiged.length ? prestiged.map((p) => "<col=d8d8d8> - " + p + "</col>") : ["<col=d8d8d8> - None yet.</col>"]),
    "",
    "<col=ff981f>Unlocked Titles (" + unlockedTitles.length + "):</col>",
    ...(unlockedTitles.length ? unlockedTitles.map((t) => "<col=d8d8d8> - " + t.plain + " (" + t.source + ")</col>") : ["<col=d8d8d8> - None yet.</col>"]),
    "",
    "<col=ff981f>Commands (all rewards strictly statless):</col>",
    "<col=d8d8d8> ::prestige (skill) - Prestige a 99 skill (asks confirmation)</col>",
    "<col=d8d8d8> ::prestige claim - Re-claim lost Prestige capes/outfits</col>",
    "<col=d8d8d8> ::prestige glow [on|off] - Toggle ★4+ cape glow</col>",
    "<col=d8d8d8> ::prestige top - View Prestige Leaderboard</col>",
    "<col=d8d8d8> ::titles / ::title (name|off) - Manage titles</col>",
  ];

  return showJournal(player, "Skill Prestige", lines);
}

// --- Command Dispatch -------------------------------------------------------------------------

function handlePrestigeCommand({ player, parts }) {
  if (!isEnabled()) {
    player.sendMessage("Skill Prestige is currently disabled.");
    return true;
  }
  const sub = String(parts[1] ?? "").trim().toLowerCase();
  if (!sub || sub === "status" || sub === "help") {
    showOverview(player);
    return true;
  }
  if (sub === "top" || sub === "lb" || sub === "leaderboard" || sub === "hiscores") {
    showLeaderboard(player);
    return true;
  }
  if (sub === "claim" || sub === "reclaim") {
    claimCosmetics(player);
    return true;
  }
  if (sub === "glow") {
    toggleGlow(player, parts[2]);
    return true;
  }
  if (sub === "title" || sub === "titles") {
    const rest = parts.slice(2).join(" ").trim();
    if (!rest) listTitles(player);
    else equipTitle(player, rest);
    return true;
  }
  if (sub === "confirm") {
    const skillArg = parts.slice(2).join(" ").trim();
    const skill = resolveSkill(skillArg);
    if (!skill) {
      player.sendMessage("Unknown skill \"" + skillArg + "\". Usage: ::prestige confirm <skill>");
      return true;
    }
    executePrestige(player, skill);
    return true;
  }

  const skillArg = parts.slice(1).join(" ").trim();
  const skill = resolveSkill(skillArg);
  if (!skill) {
    player.sendMessage("Unknown skill or subcommand \"" + skillArg + "\". Try ::prestige for help.");
    return true;
  }
  promptPrestige(player, skill);
  return true;
}

module.exports = {
  name: "ValSkillPrestige",
  description: "Statless Skill Prestige (up to 5 stars per skill) with gold, Boss mystery boxes, Prestige capes, recolored outfits, cape glow, titles, and leaderboard.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Skill Prestige & Titles",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Opt-in level-99 skill prestige (up to 5★ per skill) with strictly statless cosmetic rewards, coins, Boss mystery boxes, titles, and Prestige leaderboard.",
    },
  },
  SWITCH,
  PRESTIGE_ATTRIBUTE,
  LOYALTY_TITLE_ATTRIBUTE,
  COINS_ID,
  PLATINUM_TOKEN_ID,
  BOSS_MYSTERY_BOX_ID,
  MAX_STARS,
  REQUIRED_LEVEL,
  HITPOINTS_FLOOR,
  HITPOINTS_FLOOR_XP,
  GLOW_GRAPHIC_ID,
  COMBAT_SKILLS,
  PRESTIGE_CAPES,
  PRESTIGE_CAPE_IDS,
  PRESTIGE_OUTFITS,
  ALL_PRESTIGE_COSMETIC_IDS,
  REBORN_TITLE,
  ETERNAL_TITLE,
  SKILL_TITLES,
  NON_COMBAT_REWARDS,
  isEnabled,
  isCombatSkill,
  resolveSkill,
  outfitForSkill,
  rewardForStar,
  getState,
  getSkillStars,
  getTotalStars,
  getUnlockedTitles,
  equipTitle,
  listTitles,
  formatChatDisplayName,
  stripColorTags,
  toClientColorTags,
  promptPrestige,
  executePrestige,
  claimCosmetics,
  toggleGlow,
  showLeaderboard,
  getLeaderboardEntries,
  showOverview,
  _test: {
    attach(pluginApi) { api = pluginApi; core = pluginApi?.core ?? null; },
    setDbPath(p) { dbPathOverride = p; },
    clearCache() { leaderboardCache.clear(); glowTickCounter = 0; },
    pulseGlowForOnlinePlayers,
    isWearingPrestigeCape,
    deliverCoins,
    deliverItems,
    checkEligibility,
    handlePrestigeCommand,
    sortLeaderboard,
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.persistAttribute(PRESTIGE_ATTRIBUTE, {});
    stopGlowTask();
    startGlowTask();

    api.onPlayerLogin(({ player }) => {
      if (!isPlayer(player)) return;
      const state = getState(player);
      if (state.totalStars > 0) saveState(player, state);
    });

    api.onPlayerLogout(({ player }) => {
      pendingConfirm.delete(player);
      clearGlow(player);
    });

    api.onItemUnequipped?.(({ player, itemId }) => {
      if (PRESTIGE_CAPE_IDS.has(itemId)) clearGlow(player);
    });

    api.onServerShutdown?.(() => {
      stopGlowTask();
    });

    api.registerCommand("prestige", handlePrestigeCommand, undefined, "Skill Prestige overview, reset, cosmetics, glow, titles, and leaderboard");
    api.registerCommand("prestigelb", ({ player }) => {
      if (!isEnabled()) {
        player.sendMessage("Skill Prestige is currently disabled.");
        return true;
      }
      showLeaderboard(player);
      return true;
    }, undefined, "View the Prestige Leaderboard");
    api.registerCommand("titles", ({ player }) => {
      if (!isEnabled()) {
        player.sendMessage("Skill Prestige titles are currently disabled.");
        return true;
      }
      listTitles(player);
      return true;
    }, undefined, "List your unlocked Prestige and Collection Log titles");
  },
};
