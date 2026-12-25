"use strict";

/**
 * Val (MAR-212): Searchable In-Game Adventurer's Guide Book (::guide [search]).
 *
 * - Command ::guide (and alias ::kirkguide) opens an interactive category + keyword search menu,
 *   or with arguments (::guide <term>) jumps straight to matching entries or a matching category.
 * - Also hooks the classic Guide book item (1856, "Guide book", Read) so players can open the
 *   same interactive guide from their inventory.
 * - Renders cleanly in the native scrollable Journal interface (group 119, same as ::drops).
 * - Content is 100% verified against live Kirk Scape plugins (Dec 22-25); no unmerged future
 *   features or owner-only commands are listed.
 *
 * Switch "Val:adventurersGuide": unset in world.json; ON live outside node --test, OFF under node --test.
 */

const SWITCH = "Val:adventurersGuide";
const COMMAND = "guide";
const ALIAS_COMMAND = "kirkguide";
const GUIDE_BOOK_NAME = "Guide book";

// Native journal interface (group 119, matching ValDropTableViewer).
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
const WRAP = 54;

const CATEGORIES = Object.freeze([
  {
    id: "whats-new",
    title: "What's New (Dec 22-25)",
    aliases: ["new", "whatsnew", "whats-new", "updates", "changelog", "recent"],
    entries: [
      {
        title: "Open All for Mystery Boxes & Clue Caskets",
        keywords: ["openall", "open all", "mystery box", "casket", "slayer casket", "superior", "loot"],
        lines: [
          "Click Open on 2+ Boss mystery boxes, Slayer caskets, Superior slayer boxes, or Clue reward caskets (beginner-master) to choose Open 1 or Open All (up to 100 at once).",
          "Or run ::openall [type] anytime. Overflow goes safely to your bank, and opening stops before losing any box if both inventory and bank are full.",
        ],
      },
      {
        title: "Searchable In-Game Adventurer's Guide",
        keywords: ["guide", "book", "help", "search", "wiki"],
        lines: [
          "Type ::guide to browse categories or search interactively, or ::guide <keyword> (e.g. ::guide buyback, ::guide wheel, ::guide clues) for instant answers.",
        ],
      },
      {
        title: "Boss Rush Mode & Escape Rope",
        keywords: ["bossrush", "br", "boss rush", "cashout", "escape rope", "party"],
        lines: [
          "Type ::bossrush (or ::br) to enter the Boss Rush Hub solo or with a party. Chain boss waves for rising multipliers and use ::cashout or the Escape Rope to bank your streak safely.",
        ],
      },
      {
        title: "Daily Wheel of Fortune",
        keywords: ["wheel", "fortune", "spins", "daily", "1200"],
        lines: [
          "Type ::wheel (requires 1,200+ total level to spin). Get 1 free spin every day (America/New_York) plus up to 7 extra paid spins/day at 10m gp each.",
        ],
      },
      {
        title: "Hourly World Boss & Top-3 Recap",
        keywords: ["world boss", "hourly", "wilderness", "safespot", "top 3", "recap"],
        lines: [
          "Spawns at :00 every hour (ET) for 25 minutes. Even hours: safe multi-combat south of Barbarian Village. Odd hours: Wilderness double-loot variant (lvl 2 Wildy).",
          "Now fires ranged/magic projectiles at distant attackers (no safespotting) and broadcasts a Top-3 damage recap on defeat.",
        ],
      },
      {
        title: "Barrows Pets Item Sink",
        keywords: ["barrows", "pet", "slime", "barrowspets", "item sink", "metamorphosis"],
        lines: [
          "Every Barrows brother killed rolls 1/3,000 for the Barrows slime at the chest (~1/500 for 6 brothers). Sacrifice 3 full sets of a brother's armour on the slime or Strange Old Man to unlock <Brother> jr. Use ::barrowspets.",
        ],
      },
      {
        title: "Edgeville Safe Death Retrieval Chest",
        keywords: ["death", "deathchest", "safe death", "gravestone", "chest", "retrieval"],
        lines: [
          "Located on Edgeville Bank's west wall (or ::deathchest). PvM deaths store lost items safely (25k/death, capped at 100k; free for items under 100k). PvP and UIM rules stay standard.",
        ],
      },
      {
        title: "Shop Buyback & Gear Additions",
        keywords: ["buyback", "toxic staff", "dfs", "dragonfire", "ward", "zenyte", "zaryte", "confliction", "shayzien"],
        lines: [
          "Added Zaryte vambraces & Confliction gauntlets (75m), DFS (3m), Dragonfire ward (11m), Zenytes (14m), Toxic staff uncharged buyback (11.9m), and Shayzien tier 5 in Untradeables Shop (1k each, 0 Def req; Slayer helm counts as Shayzien helm 5).",
        ],
      },
      {
        title: "Combat Timing & Client Load Polish",
        keywords: ["archaeologist", "crazy", "deranged", "chaos fanatic", "timing", "preload", "edgeville", "fps", "login"],
        lines: [
          "Crazy & Deranged Archaeologist books and Chaos Fanatic bombs now appear immediately and land on the exact tick they explode. Main game preload starts sooner and Edgeville draws cleanly once on login.",
        ],
      },
    ],
  },
  {
    id: "qol",
    title: "Custom Features & QoL",
    aliases: ["qol", "features", "custom", "clues", "prestige", "clog", "autoloot"],
    entries: [
      {
        title: "Shorter Stackable Clues & 2x Casket Rares",
        keywords: ["clue", "clues", "scroll box", "stackable", "casket", "2x", "steps"],
        lines: [
          "Clue scroll boxes stack with no cap across all 6 tiers. Step counts are shortened to: Beginner 1, Easy 1, Medium 2, Hard 3, Elite 4, Master 5.",
          "Clue drop rates are 2x and reward casket unique/rare odds are 2x across every tier.",
        ],
      },
      {
        title: "Skill Prestige & Cosmetic Rewards",
        keywords: ["prestige", "prestigelb", "titles", "cape", "glow", "stars"],
        lines: [
          "Reset a 99 skill via ::prestige to earn Stars 1-5: GP payouts (up to 50m), Boss mystery boxes, cosmetic Prestige capes (I-V), recolored outfits, Cape Glow, and Skill Titles (::titles, ::prestigelb).",
        ],
      },
      {
        title: "Collection Log Milestones & Ranks",
        keywords: ["collection log", "clog", "milestones", "logranks", "ranks", "uniques"],
        lines: [
          "Earn Boss mystery boxes, GP, broadcasts, and titles at 25, 50, 100, and 250 unique Collection Log entries. Check ::milestones and ::logranks for cosmetic ranks and auras.",
        ],
      },
      {
        title: "Auto-Looter, Auto-Note & Never-Degrade",
        keywords: ["autoloot", "autonote", "degrade", "never degrade", "cannon", "bones"],
        lines: [
          "::autoloot toggles the Boss & Slayer Auto-Looter (including bones option). ::autonote toggles Auto-Note Gathering. Barrows, crystal, and other degradable gear never degrades.",
        ],
      },
      {
        title: "Faster Respawns, Quick Re-Enter & Instant Home",
        keywords: ["fastrespawn", "reenter", "refight", "home", "teleport", "quests", "diaries"],
        lines: [
          "Use ::reenter (or ::refight) to return to your last boss entrance/raid lobby, ::fastrespawn for fast boss respawns, and ::home for instant Edgeville teleport. Quests and Achievement Diaries are auto-completed.",
        ],
      },
      {
        title: "Well of Goodwill, Weekend Events & Bingo",
        keywords: ["well", "goodwill", "weekend", "events", "bounties", "bingo", "drops"],
        lines: [
          "Donate GP to the Well of Goodwill (::well) for server-wide boosts. Check ::weekend for active Weekend Bonus Events, ::bounties for Daily Bounties, ::bingo for PvM/Skilling Bingo, and ::drops <npc> for live drop rates.",
        ],
      },
    ],
  },
  {
    id: "bosses",
    title: "Bosses & Minigames",
    aliases: ["boss", "bosses", "pvm", "raids", "minigames", "slayer", "speedruns"],
    entries: [
      {
        title: "Boss Mystery Boxes & Slayer Caskets",
        keywords: ["boss mystery box", "slayer casket", "superior", "barrows", "1/750", "1/100"],
        lines: [
          "Boss mystery box (50007): 1/750 from all bosses (except Brutus) and the Barrows chest.",
          "Slayer casket: 1/100 on-task kills. Superior slayer box: 100% drop from every Superior slayer monster. Both award Slayer points, noted supplies, and a bonus shot at Boss mystery boxes or rare Slayer uniques.",
        ],
      },
      {
        title: "Boss Rush & Speedrun Records",
        keywords: ["bossrush", "speedrun", "speedruns", "pb", "records", "timer"],
        lines: [
          "Queue solo or party waves with ::bossrush (::br). Track your personal best boss kill times with ::pb [boss] and server records with ::speedruns [boss] (or ::records).",
        ],
      },
      {
        title: "Hourly World Boss Schedule",
        keywords: ["world boss", "schedule", "barbarian", "wildy", "double loot"],
        lines: [
          "Top of every hour (:00 ET) for 25 minutes. Even hours: safe multi-combat south of Barbarian Village (3068, 3397). Odd hours: Wilderness double-loot variant (3229, 3529, lvl 2).",
        ],
      },
      {
        title: "Raids (CoX, ToB, ToA) & Wildy Bosses",
        keywords: ["cox", "tob", "toa", "raids", "shamans", "wildy", "chaos fanatic", "archaeologist"],
        lines: [
          "Chambers of Xeric, Theatre of Blood, and Tombs of Amascut are live (with CoX farming/resource rooms and Slayer helm working as Shayzien helm 5 at Shamans). Wilderness bosses include synced Crazy Archaeologist and Chaos Fanatic specials.",
        ],
      },
    ],
  },
  {
    id: "economy",
    title: "Money Makers & Shops",
    aliases: ["money", "shops", "shop", "economy", "buyback", "gp", "gold", "partyhat"],
    entries: [
      {
        title: "Universal Drop Buyback Ladder",
        keywords: ["buyback", "sell", "ladder", "general store", "home shops", "85%", "gp"],
        lines: [
          "Edgeville home shops (40-46) and general stores buy any tradeable NPC drop (no runes) using the universal buyback ladder:",
          "Ref >= 500k: ref - 100k | 10k < ref < 500k: ref - 10k | Ref <= 10k: 85% of ref.",
          "Named overrides: Zenytes 14m (13.9m back), Toxic staff uncharged 12m (11.9m back), DFS 3m (2.9m), Dragonfire ward 11m (10.9m), Zaryte vambs & Confliction gauntlets 75m (74.9m).",
        ],
      },
      {
        title: "Edgeville Gear, Untradeables & Partyhat Shops",
        keywords: ["endgame", "untradeables", "partyhat", "platinum", "nox", "venator", "dwh", "aranea"],
        lines: [
          "Endgame Armour Shop (48): Noxious halberd 50m, DWH 30m, charged Venator bow 100m, Aranea boots 15m.",
          "Untradeables Shop (45): Book of the Dead 1m, Shayzien tier 5 pieces 1k each (no Def req). Partyhat Shop (47) accepts Platinum tokens.",
        ],
      },
      {
        title: "Skilling Shops, Herblore & 5x Resource Buyer",
        keywords: ["skilling", "herblore", "resource buyer", "5x", "skillpoints", "grinder", "duplicate"],
        lines: [
          "Edgeville Skilling Supplies (44) & Herblore Shop stock bars, logs, raw fish, felling axes, and herbs/secondaries. Unlimited gathering + 5x Resource Buyer make skilling profitable.",
          "Check ::skillpoints for Skilling Reward Shop outfits, and ::grinder to recycle duplicate uniques.",
        ],
      },
    ],
  },
  {
    id: "commands",
    title: "Commands & Teleports",
    aliases: ["commands", "cmds", "teleports", "tp", "help"],
    entries: [
      {
        title: "Core Guide, Drops & Loot Commands",
        keywords: ["guide", "drops", "openall", "autoloot", "autonote", "grinder", "deathchest"],
        lines: [
          "::guide [term] - Open or search this Adventurer's Guide",
          "::drops <npc> - View live NPC drop tables & boosted rates",
          "::openall [type] - Open all mystery boxes / clue caskets",
          "::autoloot / ::autonote - Toggle Auto-Looter & Auto-Note",
          "::deathchest - Check or claim your Safe Death Chest",
          "::grinder - Duplicate Unique Grinder info",
        ],
      },
      {
        title: "PvM, Bosses & Events Commands",
        keywords: ["bossrush", "br", "cashout", "wheel", "reenter", "fastrespawn", "pb", "speedruns", "barrowspets"],
        lines: [
          "::bossrush / ::br / ::cashout - Boss Rush Hub & cashout",
          "::wheel - Daily Wheel of Fortune (1,200+ total)",
          "::reenter / ::refight - Return to last boss/raid lobby",
          "::fastrespawn - Toggle fast boss respawns",
          "::pb [boss] / ::speedruns [boss] - Boss speedrun records",
          "::barrowspets - Barrows pets status, morph & reclaim",
        ],
      },
      {
        title: "Progression, Economy & Utility Commands",
        keywords: ["home", "prestige", "milestones", "logranks", "well", "weekend", "bounties", "bingo", "yell", "players"],
        lines: [
          "::home - Instant Edgeville teleport | ::yell <msg> - Server chat",
          "::prestige / ::prestigelb / ::titles - Skill Prestige",
          "::milestones / ::logranks - Collection Log rewards & ranks",
          "::well / ::weekend / ::bounties / ::bingo / ::skillpoints",
          "::players / ::staff / ::timeplayed / ::lockxp",
        ],
      },
    ],
  },
]);

let api = null;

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

function isPlayer(p) {
  return Boolean(p) && (p.isPlayer?.() ?? true);
}

function normalise(text) {
  return String(text ?? "").toLowerCase().replace(/[^a-z0-9' :/+-]+/g, " ").replace(/\s+/g, " ").trim();
}

function wrapLine(text, width = WRAP) {
  const str = String(text ?? "");
  if (str.length <= width) return [str];
  const words = str.split(" ");
  const out = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= width) cur += " " + w;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function findCategory(query) {
  const q = normalise(query);
  if (!q) return null;
  for (const cat of CATEGORIES) {
    if (cat.id === q || normalise(cat.title) === q || cat.aliases.includes(q)) return cat;
  }
  return null;
}

/**
 * Case-insensitive multi-word search across all categories and entries.
 * Returns [{ category, entry }].
 */
function searchEntries(query) {
  const q = normalise(query);
  if (!q) return [];
  const words = q.split(" ").filter(Boolean);
  const results = [];
  for (const category of CATEGORIES) {
    const catText = normalise(`${category.title} ${category.aliases.join(" ")}`);
    for (const entry of category.entries) {
      const hay = normalise(`${catText} ${entry.title} ${entry.keywords.join(" ")} ${entry.lines.join(" ")}`);
      if (words.every((w) => hay.includes(w))) {
        results.push({ category, entry });
      }
    }
  }
  return results;
}

function formatCategoryLines(category) {
  const lines = [
    `<col=ff981f>${category.title}</col>`,
    "<col=888888>Tip: Type ::guide <keyword> anytime to search instantly.</col>",
    "",
  ];
  for (const entry of category.entries) {
    lines.push(`<col=0055aa>${entry.title}</col>`);
    for (const paragraph of entry.lines) {
      for (const wrapped of wrapLine(paragraph)) lines.push(wrapped);
    }
    lines.push("");
  }
  return lines;
}

function formatSearchLines(query, matches) {
  if (matches.length === 0) {
    return [
      `<col=ef1020>No guide entries matched "${query}".</col>`,
      "",
      "Try keywords like: bossrush, wheel, world boss, barrows, deathchest,",
      "buyback, openall, clues, prestige, clog, shops, or commands.",
      "",
      "Or type ::guide with no arguments to browse all 5 categories.",
    ];
  }
  const lines = [
    `<col=ff981f>Search results for "${query}" (${matches.length} match${matches.length === 1 ? "" : "es"})</col>`,
    "",
  ];
  for (const { category, entry } of matches) {
    lines.push(`<col=0055aa>${entry.title}</col> <col=666666>[${category.title}]</col>`);
    for (const paragraph of entry.lines) {
      for (const wrapped of wrapLine(paragraph)) lines.push(wrapped);
    }
    lines.push("");
  }
  return lines;
}

function showJournal(player, title, lines) {
  const sender = player.getPacketSender?.();
  const capped = lines.slice(0, JOURNAL_LINE_COUNT);
  if (sender?.sendSubInterface && sender?.sendString && sender?.sendInterfaceScript) {
    try {
      sender.sendConfig?.(JOURNAL_LINES_VARP, capped.length);
      sender.sendSubInterface(FLOATER_OVERLAY, JOURNAL_GROUP, 0);
      sender.sendInterfaceFlagsRange?.(JOURNAL_CLOSE, -1, -1, 1 << 1);
      sender.sendInterfaceScript(JOURNAL_RESET_SCRIPT, []);
      sender.sendInterfaceDisplayState?.(JOURNAL_SWITCH, true);
      sender.sendInterfaceDisplayState?.(JOURNAL_BACK, true);
      sender.sendString(`<col=ff981f>${title}</col>`, JOURNAL_TITLE);
      capped.forEach((line, index) => sender.sendString(line, (JOURNAL_GROUP << 16) | (JOURNAL_FIRST_LINE + index)));
      sender.sendInterfaceScript(JOURNAL_SCROLL_SCRIPT, [0, capped.length]);
      return "interface";
    } catch { /* fallback to chat */ }
  }
  player.sendMessage?.(`<col=ff981f>=== ${title} ===</col>`);
  for (const line of capped.slice(0, 30)) player.sendMessage?.(line);
  return "chat";
}

function showCategory(player, category) {
  return showJournal(player, `Kirk Scape Guide: ${category.title}`, formatCategoryLines(category));
}

function showSearch(player, query) {
  const trimmed = String(query ?? "").trim();
  const matches = searchEntries(trimmed);
  const mode = showJournal(player, `Guide Search: ${trimmed}`, formatSearchLines(trimmed, matches));
  if (matches.length === 0) {
    player.sendMessage?.(`<col=ef1020>[Guide]</col> No matches for "${trimmed}". Try ::guide to browse categories.`);
  }
  return { mode, matches };
}

function promptSearchInput(player) {
  const sender = player.getPacketSender?.();
  if (typeof player.setEnteredSyntaxAction === "function" && typeof sender?.sendEnterInputPrompt === "function") {
    player.setEnteredSyntaxAction({
      execute: (term) => {
        const clean = String(term ?? "").trim();
        if (!clean) {
          openMainMenu(player);
          return;
        }
        const cat = findCategory(clean);
        if (cat) showCategory(player, cat);
        else showSearch(player, clean);
      },
    });
    sender.sendEnterInputPrompt("Enter a keyword to search the Kirk Scape Guide:");
    return true;
  }
  player.sendMessage?.("Type ::guide <keyword> to search the Kirk Scape Guide.");
  return false;
}

function openMoreMenu(player) {
  const c = api?.core;
  if (!player.getDialogueManager?.() || !c?.DialogueChainBuilder || !c?.OptionDialogue) {
    showCategory(player, CATEGORIES[3]);
    return true;
  }
  const chain = new c.DialogueChainBuilder().add(
    new c.OptionDialogue(
      0,
      {
        executeOption(option) {
          player.getPacketSender?.()?.sendInterfaceRemoval?.();
          const pick = Number(option);
          if (pick === 1) showCategory(player, CATEGORIES[3]); // Money Makers & Shops
          else if (pick === 2) showCategory(player, CATEGORIES[4]); // Commands & Teleports
          else if (pick === 3) promptSearchInput(player);
          else if (pick === 4) openMainMenu(player);
        },
      },
      "Money Makers & Shops",
      "Commands & Teleports",
      "Search by Keyword",
      "Back"
    ).setTitle("Kirk Scape Guide — More Categories")
  );
  player.getDialogueManager().startDialogues(chain);
  return true;
}

function openMainMenu(player) {
  const c = api?.core;
  if (!player.getDialogueManager?.() || !c?.DialogueChainBuilder || !c?.OptionDialogue) {
    showCategory(player, CATEGORIES[0]);
    return true;
  }
  const chain = new c.DialogueChainBuilder().add(
    new c.OptionDialogue(
      0,
      {
        executeOption(option) {
          player.getPacketSender?.()?.sendInterfaceRemoval?.();
          const pick = Number(option);
          if (pick === 1) promptSearchInput(player);
          else if (pick === 2) showCategory(player, CATEGORIES[0]); // What's New
          else if (pick === 3) showCategory(player, CATEGORIES[1]); // Custom Features & QoL
          else if (pick === 4) showCategory(player, CATEGORIES[2]); // Bosses & Minigames
          else if (pick === 5) openMoreMenu(player);
        },
      },
      "Search the Guide (type keyword)",
      "What's New (Dec 22-25)",
      "Custom Features & QoL",
      "Bosses & Minigames",
      "More: Shops & Commands"
    ).setTitle("Kirk Scape Adventurer's Guide")
  );
  player.getDialogueManager().startDialogues(chain);
  return true;
}

function commandTail(event) {
  if (Array.isArray(event?.parts) && event.parts.length) return event.parts.slice(1).join(" ").trim();
  return String(event?.raw ?? "").replace(/^\S+\s*/, "").trim();
}

function command(event) {
  const { player } = event ?? {};
  if (!isPlayer(player) || !isEnabled()) return false;
  const tail = commandTail(event);
  if (!tail) {
    openMainMenu(player);
    return true;
  }
  const cat = findCategory(tail);
  if (cat) {
    showCategory(player, cat);
    return true;
  }
  showSearch(player, tail);
  return true;
}

function onGuideBookRead(event) {
  if (!isEnabled() || !isPlayer(event?.player)) return false;
  openMainMenu(event.player);
  return true;
}

function closeJournal({ player } = {}) {
  player?.getPacketSender?.()?.closeSubInterface?.(FLOATER_OVERLAY);
}

module.exports = {
  name: "ValAdventurersGuide",
  description: "Val: searchable in-game Kirk Scape Adventurer's Guide (::guide [search] and Guide book item).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "In-game Adventurer's Guide (::guide)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds ::guide [search] and hooks the Guide book item with searchable categories for Kirk Scape features, bosses, shops, and commands.",
    },
  },
  SWITCH,
  COMMAND,
  ALIAS_COMMAND,
  CATEGORIES,
  isEnabled,
  findCategory,
  searchEntries,
  formatCategoryLines,
  formatSearchLines,
  showCategory,
  showSearch,
  openMainMenu,
  promptSearchInput,
  command,
  onGuideBookRead,
  register(pluginApi) {
    api = pluginApi;
    pluginApi.registerCommand(COMMAND, command, pluginApi.core?.PlayerRights?.NONE, "Open or search the Kirk Scape Guide (::guide [keyword])");
    pluginApi.registerCommand(ALIAS_COMMAND, command, pluginApi.core?.PlayerRights?.NONE, "Alias for ::guide");
    pluginApi.onItemAction(GUIDE_BOOK_NAME, { Read: onGuideBookRead });
    pluginApi.onInterfaceActionButton?.(JOURNAL_CLOSE, closeJournal);
  },
  _test: {
    init: (pluginApi) => { api = pluginApi; },
    SWITCH,
    CATEGORIES,
    JOURNAL_GROUP,
    isEnabled,
    findCategory,
    searchEntries,
    formatCategoryLines,
    formatSearchLines,
    showCategory,
    showSearch,
    openMainMenu,
    openMoreMenu,
    promptSearchInput,
    command,
    onGuideBookRead,
  },
};
