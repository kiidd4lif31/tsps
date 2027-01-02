"use strict";

/**
 * Val: dry streak tracker, ::dry and ::dry <boss>.
 *
 * Tracks, per player and persistently (one persisted attribute, "val:dry-streaks"), how many
 * kills/attempts have passed since each collection-log unique or pet last dropped, for:
 *  - bosses whose loot is an "npc-drops:roll" (the kill is counted on the roll the collection log
 *    counts, countKill !== false; later loot rolls with countKill: false, such as Araxxor's harvest
 *    or the Grotesque Guardians' Dusk loot, only report drops),
 *  - Nex, The Nightmare, Phosani's Nightmare and Royal Titans, whose kills are counted with
 *    "collection-log:count" (Phosani told apart by "nightmare:killed"), loot on a countKill: false roll,
 *  - the Maggot King, whose death roll is claimed away: counted on its death, loot on harvest,
 *  - Barrows, Obor, Bryophyta, Moons of Peril, the Gauntlet, Doom, Colosseum, Inferno, Fight Caves,
 *    Wintertodt, Tempoross and the three raids, counted on "combat-achievements:kill"; their loot
 *    arrives through "collection-log:obtain" / "npc-drops:roll" without an NPC,
 *  - clue caskets of every tier ("treasure-trails:casket-opened"), loot through "collection-log:obtain",
 *  - slayer monsters and other NPCs without a collection-log page that drop Slayer log items,
 *  - skilling pets, counted on the pet roll events Pets.plugin.js rolls from.
 * Rates are the live effective rates from the ::drops viewer (boss rare multiplier, outlier tuning,
 * Phosani double drops, per-kill rolls); temporary boosts (Well of Goodwill, Weekend Bonus Events)
 * are left out and noted. Clue rates come from the live casket tables (3rd age removed, master
 * gilded/rare boost).
 *
 * Switch "Val:dryStreakTracker": unset in world.json; ON live outside node --test, OFF under
 * node --test; an explicit boolean wins.
 */

const SWITCH = "Val:dryStreakTracker";
const ATTR = "val:dry-streaks";
const VERSION = 1;

const JOURNAL_GROUP = 119;
const journalId = (child) => (JOURNAL_GROUP << 16) | child;
const JOURNAL_TITLE = journalId(5);
const JOURNAL_CLOSE = journalId(8);
const JOURNAL_SWITCH = journalId(9);
const JOURNAL_BACK = journalId(10);
const JOURNAL_FIRST_LINE = 11;
const JOURNAL_LINE_COUNT = 210;
const JOURNAL_LINES_VARP = 4398;
const FLOATER_OVERLAY = (161 << 16) | 18;
const SET_TEXT_ALIGN = 600;
const WC = { title: "800000", section: "000080", text: "000000", sub: "5a5a5a", got: "006000",
  ok: "006000", warm: "9f4f00", dry: "b03000", verydry: "b00000" };

/** NPCs whose drop table is not keyed by their own name, or whose page is shared. */
const MANUAL_NPC_SOURCES = {
  "dusk": "gg", "dawn": "gg", "artio": "npc:artio", "spindel": "npc:spindel", "calvar'ion": "npc:calvar'ion",
  "thermonuclear smoke devil": "npc:thermonuclear smoke devil",
};

/** Dropped items that fill a differently named collection log slot. */
const DROP_ALIASES = { 12926: 12922, 12924: 12922, 12931: 12927, 12929: 12927 };

const SKILL_PET_EVENTS = [
  "fishing:success", "woodcutting:success", "mining:success", "hunter:success", "farming:success", "thieving:success",
  "runecrafting:success", "agility:success", "sailing:success", "firemaking:success", "pets:skilling-roll",
];
const MAX_XP = 200_000_000;

/** Completion-counted content: Combat Achievements monster -> source. */
const COMPLETION_SOURCES = {
  "Barrows": "barrows", "Obor": "obor", "Bryophyta": "bryophyta", "Moons of Peril": "moons",
  "Crystalline Hunllef": "gauntlet", "Corrupted Hunllef": "gauntlet", "Doom of Mokhaiotl": "doom",
  "Fortis Colosseum": "colosseum", "TzKal-Zuk": "inferno", "TzTok-Jad": "fightcaves",
  "Wintertodt": "wintertodt", "Tempoross": "tempoross",
  "Chambers of Xeric": "cox", "CM: Chambers of Xeric": "cox",
  "Theatre of Blood": "tob", "EM: Theatre of Blood": "tob", "HM: Theatre of Blood": "tob",
  "Tombs of Amascut": "toa", "EM: Tombs of Amascut": "toa", "XM: Tombs of Amascut": "toa",
};
const COMPLETION_PAGES = {
  barrows: "Barrows Chests", obor: "Obor", bryophyta: "Bryophyta", moons: "Moons of Peril", gauntlet: "The Gauntlet",
  doom: "Doom of Mokhaiotl", colosseum: "Fortis Colosseum", inferno: "The Inferno", fightcaves: "The Fight Caves",
  wintertodt: "Wintertodt", tempoross: "Tempoross", cox: "Chambers of Xeric", tob: "Theatre of Blood", toa: "Tombs of Amascut",
};
const COMPLETION_LABELS = {
  barrows: "Barrows chests", obor: "Obor", bryophyta: "Bryophyta", moons: "Moons of Peril", gauntlet: "The Gauntlet",
  doom: "Doom of Mokhaiotl", colosseum: "Fortis Colosseum", inferno: "The Inferno", fightcaves: "The Fight Caves",
  wintertodt: "Wintertodt", tempoross: "Tempoross", cox: "Chambers of Xeric", tob: "Theatre of Blood", toa: "Tombs of Amascut",
};
const COMPLETION_UNITS = {
  barrows: "chests", gauntlet: "completions", doom: "delves", colosseum: "completions", inferno: "completions",
  fightcaves: "completions", wintertodt: "kills", tempoross: "kills", cox: "raids", tob: "raids", toa: "raids",
};
/** Sources whose kills are counted by "collection-log:count". */
const COUNT_CATEGORY_SOURCES = { "Nex": "nex", "The Nightmare": "nightmare", "Royal Titans": "royaltitans" };

const CLUE_TIERS = ["beginner", "easy", "medium", "hard", "elite", "master"];
const CLUE_PAGES = {
  beginner: ["Beginner Treasure Trails"],
  easy: ["Easy Treasure Trails"],
  medium: ["Medium Treasure Trails"],
  hard: ["Hard Treasure Trails", "Hard Treasure Trails (Rare)"],
  elite: ["Elite Treasure Trails", "Elite Treasure Trails (Rare)"],
  master: ["Master Treasure Trails", "Master Treasure Trails (Rare)"],
};
const SHARED_CLUE_PAGE = "Shared Treasure Trail Rewards";

let api = null;

function pluginManager() {
  try { return require("../../dist/plugins/PluginManager").PluginManager; }
  catch { try { return require("../../src/main/typescript/elvarg/plugins/PluginManager").PluginManager; } catch { return null; } }
}

function configValue(key) {
  const pm = pluginManager();
  try { return pm?.getPluginConfig ? pm.getPluginConfig(key, undefined) : undefined; } catch { return undefined; }
}

function isEnabled() {
  const configured = configValue(SWITCH);
  if (typeof configured === "boolean") return configured;
  return process.env.NODE_TEST_CONTEXT === undefined && !process.argv.includes("--test");
}

function optional(modulePath) {
  try { return require(modulePath); } catch { return null; }
}

function isBot(player) {
  return !player || player.isBot === true || player.isPlayerBot === true ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function normalise(text) {
  return String(text ?? "").toLowerCase().replace(/[\u2019\`]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
}

function npcNameOf(event) {
  const npc = event?.npc;
  const current = npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.();
  const name = current?.getName?.() ?? npc?.getName?.();
  if (name && name !== "null") return String(name);
  const id = Number(event?.npcId ?? npc?.getId?.());
  if (!Number.isInteger(id)) return null;
  try {
    const cached = api?.core?.CacheDefinitions?.getNpc?.(id)?.name;
    return cached && cached !== "null" ? String(cached) : null;
  } catch { return null; }
}

function itemName(id) {
  try {
    const name = api?.core?.CacheDefinitions?.getItem?.(id)?.name;
    return name && name !== "null" ? name : "Item " + id;
  } catch { return "Item " + id; }
}

// ---------------------------------------------------------------- catalogue

let cat = null;

function clogData() { return optional("../achievements/collectionlog/Data.CollectionLog"); }

function buildCatalogue() {
  const Data = clogData();
  const pages = new Map();
  for (const tab of Data.tabs()) for (const c of tab.categories) pages.set(c.name, { name: c.name, tab: tab.name, items: c.items.slice() });
  const monsters = optional("../achievements/combatachievements/data/monsters.json") ?? { collectionLog: {}, npcs: {} };
  const sources = new Map();
  const add = (key, info) => { if (!sources.has(key)) sources.set(key, { key, items: new Map(), unit: "kills", ...info }); return sources.get(key); };
  const addItems = (src, ids, page) => { for (const id of ids) if (!src.items.has(id)) src.items.set(id, page); };

  // Completion sources (chests, waves, raids).
  for (const [id, page] of Object.entries(COMPLETION_PAGES)) {
    const src = add(id, { kind: "completion", label: COMPLETION_LABELS[id], page, unit: COMPLETION_UNITS[id] ?? "kills" });
    if (pages.has(page)) addItems(src, pages.get(page).items, page);
  }
  // Counted-by-count bosses.
  add("nex", { kind: "count", label: "Nex", page: "Nex", view: "Nex" });
  add("nightmare", { kind: "count", label: "The Nightmare", page: "The Nightmare", view: "The Nightmare" });
  add("phosani", { kind: "count", label: "Phosani's Nightmare", page: "The Nightmare", view: "Phosani's Nightmare" });
  add("royaltitans", { kind: "count", label: "Royal Titans", page: "Royal Titans", view: null });
  for (const key of ["nex", "nightmare", "phosani", "royaltitans"]) {
    const src = sources.get(key);
    if (pages.has(src.page)) addItems(src, pages.get(src.page).items, src.page);
  }
  add("maggot", { kind: "death", label: "Maggot King", page: "Maggot King", view: "Maggot King" });
  if (pages.has("Maggot King")) addItems(sources.get("maggot"), pages.get("Maggot King").items, "Maggot King");

  add("gg", { kind: "npc", label: "Grotesque Guardians", page: "Grotesque Guardians", view: null, npcName: "Grotesque Guardians" });
  if (pages.has("Grotesque Guardians")) addItems(sources.get("gg"), pages.get("Grotesque Guardians").items, "Grotesque Guardians");
  for (const [norm, key] of Object.entries(MANUAL_NPC_SOURCES)) {
    if (sources.has(key) || !key.startsWith("npc:")) continue;
    const label = key.slice(4).replace(/\b\w/g, (ch) => ch.toUpperCase()).replace("'I", "'i");
    const pageName = [...pages.keys()].find((p) => normalise(p) === norm || normalise(monsters.collectionLog[p] ?? "") === norm);
    const pg = pageName ?? [...pages.keys()].find((p) => normalise(p).includes(norm));
    if (!pg) continue;
    const src = add(key, { kind: "npc", label: label, page: pg, view: label, npcName: label });
    addItems(src, pages.get(pg).items, pg);
  }

  // Clues.
  for (const tier of CLUE_TIERS) {
    const src = add("clue:" + tier, { kind: "clue", tier, label: tier[0].toUpperCase() + tier.slice(1) + " clues", unit: "caskets" });
    for (const page of [...CLUE_PAGES[tier], SHARED_CLUE_PAGE]) if (pages.has(page)) addItems(src, pages.get(page).items, page);
  }

  // NPC names -> source, from the drop tables.
  const npcSource = new Map();
  const NpcDrops = optional("../npcs/NpcDrops.plugin");
  const tables = NpcDrops?.__internals?.tablesByNpc;
  try { if (tables && tables.size === 0) NpcDrops.__internals.loadDrops(); } catch { /* lazy */ }
  const slayerItems = new Set(pages.get("Slayer")?.items ?? []);
  const bossPages = new Set([...pages.values()].filter((p) => p.tab === "Bosses").map((p) => p.name));
  const completionPageSet = new Set(Object.values(COMPLETION_PAGES));
  const viewer = optional("../commands/ValDropTableViewer.plugin")?._test;
  const names = new Map();
  for (const [id, list] of tables ?? []) {
    let name = null;
    try { name = api?.core?.CacheDefinitions?.getNpc?.(id)?.name; } catch { name = null; }
    if (!name || name === "null") continue;
    if (!names.has(name)) names.set(name, { ids: [], tables: list });
    names.get(name).ids.push(id);
  }
  for (const [name, info] of names) {
    const norm = normalise(name);
    if (MANUAL_NPC_SOURCES[norm]) { npcSource.set(norm, MANUAL_NPC_SOURCES[norm]); continue; }
    if (norm === "phosani's nightmare") { npcSource.set(norm, "phosani"); continue; }
    if (norm === "the nightmare" || norm === "nightmare") { npcSource.set(norm, "nightmare"); continue; }
    if (norm === "nex") { npcSource.set(norm, "nex"); continue; }
    if (norm === "maggot king" || norm === "maggot king corpse") { npcSource.set(norm, "maggot"); continue; }
    if (/^(branda|eldric) the fire queen|royal titan/.test(norm)) { npcSource.set(norm, "royaltitans"); continue; }
    const page = monsters.collectionLog[name] ?? name;
    if (pages.has(page)) {
      if (completionPageSet.has(page)) {
        const id = Object.entries(COMPLETION_PAGES).find(([, p]) => p === page)?.[0];
        if (id) npcSource.set(norm, id);
        continue;
      }
      const key = "npc:" + norm;
      const src = add(key, { kind: "npc", label: bossPages.has(page) && page !== name ? name : name, page, view: name, npcName: name, ids: info.ids });
      addItems(src, pages.get(page).items, page);
      npcSource.set(norm, key);
      continue;
    }
    // Slayer monsters and other NPCs without a page: the Slayer log items they drop.
    if (!viewer || slayerItems.size === 0) continue;
    let rows = [];
    try { rows = viewer.buildReport({ id: info.ids[0], ids: info.ids, name, tables: info.tables }, null, 0).rows; } catch { rows = []; }
    const hits = rows.filter((r) => slayerItems.has(Data.logItemId(r.itemId) ?? r.itemId) && (r.effective ?? r.base ?? 0) < 1);
    if (!hits.length) continue;
    const key = "slayer:" + norm;
    const src = add(key, { kind: "slayer", label: name, page: "Slayer", view: name, npcName: name, ids: info.ids });
    addItems(src, hits.map((r) => Data.logItemId(r.itemId) ?? r.itemId), "Slayer");
    npcSource.set(norm, key);
  }
  for (const [norm, key] of Object.entries(MANUAL_NPC_SOURCES)) if (sources.has(key)) npcSource.set(norm, key);
  // Royal titans corpses.
  for (const [name] of names) if (/titan/i.test(name) && !npcSource.has(normalise(name))) npcSource.set(normalise(name), "royaltitans");

  // Item -> sources (for loot reported without an NPC).
  const itemSources = new Map();
  for (const src of sources.values()) {
    for (const id of src.items.keys()) {
      if (!itemSources.has(id)) itemSources.set(id, new Set());
      itemSources.get(id).add(src.key);
    }
  }
  return { sources, npcSource, itemSources, pages };
}

function catalogue() {
  if (!cat) cat = buildCatalogue();
  return cat;
}

function sourceOfNpc(name) {
  if (!name) return null;
  return catalogue().npcSource.get(normalise(name)) ?? null;
}

// ---------------------------------------------------------------- state

function blank() { return { v: VERSION, seeded: false, s: {}, p: {}, k: {} }; }

function stateOf(player) {
  let st = player.getAttribute(ATTR);
  if (!st || typeof st !== "object" || st.v !== VERSION) st = blank();
  st.s ??= {}; st.p ??= {}; st.k ??= {};
  return st;
}
function save(player, st) { player.setAttribute(ATTR, st); }

function clogObtained(player, itemId) {
  const q = { player, itemId, count: 0 };
  try { api?.emitCustomEvent?.("collection-log:obtained", q); } catch { /* ignore */ }
  return Number(q.count) || 0;
}

function caCount(player, monster) {
  const q = { player, monster, total: null };
  try { api?.emitCustomEvent?.("combat-achievements:count", q); } catch { /* ignore */ }
  return Number.isFinite(q.total) ? q.total : null;
}

function clogCategoryCount(player, category) {
  const q = { player, category, count: 0 };
  try { api?.emitCustomEvent?.("collection-log:kill-count", q); } catch { /* ignore */ }
  return Number(q.count) || 0;
}

function clueCompleted(player, tier) {
  try {
    const Tiers = optional("../treasuretrails/trails/Tiers.TreasureTrails");
    const attr = Tiers?.completedAttribute?.({ name: tier });
    return attr ? Number(player.getAttribute(attr)) || 0 : 0;
  } catch { return 0; }
}

/** Existing kill/completion count for a source, or null when none is kept. */
function existingCount(player, src) {
  if (src.kind === "clue") return clueCompleted(player, src.tier);
  if (src.key === "phosani" || src.key === "nightmare") {
    const q = { player, category: "The Nightmare", struct: null, count: null };
    try { api?.emitCustomEvent?.("collection-log:category-count", q); } catch { /* ignore */ }
    if (src.key === "nightmare") return Number(q.count) || 0;
    return Number(q.extraCounts?.[0]) || 0;
  }
  if (src.kind === "count") return clogCategoryCount(player, src.page);
  if (src.kind === "death") {
    const own = Number(player.getAttribute("maggot-king:kills")) || 0;
    return Math.max(own, caCount(player, "Maggot King") ?? 0);
  }
  if (src.kind === "completion") {
    const monsters = Object.entries(COMPLETION_SOURCES).filter(([, id]) => id === src.key).map(([m]) => m);
    let sum = 0, any = false;
    for (const m of monsters) { const c = caCount(player, m); if (c != null) { sum += c; any = true; } }
    if (!any || sum === 0) sum = Math.max(sum, clogCategoryCount(player, src.page));
    return sum;
  }
  // NPC sources: the Combat Achievements count of the monster, else the collection log page count.
  const direct = caCount(player, src.npcName);
  if (direct != null && direct > 0) return direct;
  const page = clogCategoryCount(player, src.page);
  return Math.max(direct ?? 0, page);
}

/**
 * Existing players: the first time the tracker sees them, every tracked source starts from the
 * kill/completion count the game already keeps. Items never obtained are dry for that many
 * attempts; items already obtained are marked obtained at an unknown KC, dry 0.
 */
function seed(player, st, includesCurrent = 0) {
  if (st.seeded) return;
  st.seeded = true;
  for (const src of catalogue().sources.values()) {
    let count = 0;
    try { count = Math.max(0, Math.floor(Number(existingCount(player, src)) || 0)); } catch { count = 0; }
    // Seeded during an attempt whose count is already saved: leave that attempt to be counted below.
    if (includesCurrent && count > 0 && includesCurrent(src)) count -= 1;
    if (count <= 0) continue;
    const rec = st.s[src.key] ??= { n: 0, i: {} };
    rec.n = Math.max(rec.n, count);
    rec.seed = count;
    for (const id of src.items.keys()) {
      if (rec.i[id]) continue;
      rec.i[id] = clogObtained(player, id) > 0 ? { d: 0, g: 1, a: null } : { d: count, g: 0, a: null };
    }
  }
}

function sourceRecord(st, key) { return st.s[key] ??= { n: 0, i: {} }; }

function itemRecord(player, rec, src, id) {
  if (rec.i[id]) return rec.i[id];
  // Not seeded (source had no earlier count): if already owned, it was obtained before tracking.
  const owned = clogObtained(player, id) > 0;
  rec.i[id] = owned ? { d: 0, g: 1, a: null } : { d: Math.max(0, rec.n), g: 0, a: null };
  return rec.i[id];
}

function plural(n, unit) {
  const u = unit ?? "kills";
  if (n === 1) return "1 " + u.replace(/s$/, "").replace(/ches$/, "ch");
  return n.toLocaleString("en-US") + " " + u;
}

/** Chat line only for rare drops: live rate 1/25 or rarer, or unknown rate on raids/chests. */
function notable(src, id, player) {
  try {
    const p = ratesFor(src, player).rates.get(id);
    if (p == null) return src.kind === "completion";
    return p <= 1 / 25;
  } catch { return false; }
}

function recordDrop(player, st, src, id, { announce = true } = {}) {
  const rec = sourceRecord(st, src.key);
  const item = itemRecord(player, rec, src, id);
  const dry = item.d;
  item.d = 0;
  item.g = 1;
  item.a = rec.n;
  if (announce && dry >= 2 && notable(src, id, player)) {
    player.sendMessage?.("<col=b03000>Dry streak:</col> You received " + itemName(id) + " after " + plural(dry, src.unit) + ".");
  }
}

/** One counted attempt at a source. pending drops (loot reported before the count) are applied. */
function countAttempt(player, key, alreadySaved = false) {
  const src = catalogue().sources.get(key);
  if (!src) return;
  const st = stateOf(player);
  seed(player, st, alreadySaved ? (src) => src.key === key : 0);
  const rec = sourceRecord(st, key);
  // Create missing item records before counting, so they start from the attempts so far.
  for (const id of src.items.keys()) itemRecord(player, rec, src, id);
  rec.n += 1;
  const pending = new Set(st.p[key] ?? []);
  delete st.p[key];
  for (const id of src.items.keys()) {
    const item = itemRecord(player, rec, src, id);
    if (pending.has(id)) continue;
    item.d += 1;
  }
  for (const id of pending) if (src.items.has(id)) recordDrop(player, st, src, id);
  save(player, st);
}

/** Loot for a source: mark obtained items. If the attempt is not counted yet, hold it as pending. */
function reportLoot(player, key, itemIds, { beforeCount = false } = {}) {
  const src = catalogue().sources.get(key);
  if (!src || !itemIds.length) return;
  const st = stateOf(player);
  seed(player, st);
  const Data = clogData();
  for (const raw of itemIds) {
    const id = Data.logItemId(Number(raw)) ?? Number(raw);
    if (!src.items.has(id)) continue;
    if (beforeCount) {
      const list = st.p[key] ??= [];
      if (!list.includes(id)) list.push(id);
    } else {
      recordDrop(player, st, src, id);
    }
  }
  save(player, st);
}

function dropIds(drops) {
  return (Array.isArray(drops) ? drops : []).map((d) => Number(d?.itemId ?? d?.id)).filter(Number.isInteger)
    .map((id) => DROP_ALIASES[id] ?? id);
}

// ---------------------------------------------------------------- hooks

function trackable(player) { return isEnabled() && player && !isBot(player); }

function onRoll(event) {
  const player = event?.player;
  if (!trackable(player) || event.echo) return;
  const name = npcNameOf(event);
  const key = name ? sourceOfNpc(name) : null;
  const counted = event.countKill !== false && !event.helperShare;
  const ids = () => dropIds(event.drops);
  if (key) {
    const src = catalogue().sources.get(key);
    if (src.kind === "npc" || src.kind === "slayer") {
      if (counted) countAttempt(player, key);
      queueMicrotask(() => { if (trackable(player)) reportLoot(player, key, ids()); });
      return;
    }
    // Loot of a source counted elsewhere (Nex, Nightmare, Maggot King, Royal Titans...).
    queueMicrotask(() => { if (trackable(player)) reportLoot(player, key, ids()); });
    return;
  }
  if (name) return;
  // No NPC: raid chests, reward chests, pets. Attribute by the item's sources among sources the
  // player has an unclaimed count for, else among completion sources.
  queueMicrotask(() => {
    if (!trackable(player)) return;
    attributeLooseLoot(player, ids());
  });
}

const recentCounts = new WeakMap();
function noteRecent(player, key) {
  const list = recentCounts.get(player) ?? [];
  list.push({ key, at: Date.now() });
  recentCounts.set(player, list.slice(-6));
}

function attributeLooseLoot(player, ids) {
  if (!ids.length) return;
  const c = catalogue();
  const Data = clogData();
  const recent = (recentCounts.get(player) ?? []).filter((r) => Date.now() - r.at < 30 * 60 * 1000).map((r) => r.key);
  const st = stateOf(player);
  const bySource = new Map();
  for (const raw of ids) {
    const id = Data.logItemId(Number(raw)) ?? Number(raw);
    const owners = [...(c.itemSources.get(id) ?? [])];
    if (!owners.length) continue;
    let pick = null;
    if (owners.length === 1) pick = owners[0];
    else {
      const candidates = owners.filter((k) => (st.k[k] ?? 0) > 0);
      if (candidates.length === 1) pick = candidates[0];
      else {
        const rec = [...recent].reverse().find((k) => owners.includes(k));
        if (rec) pick = rec;
        else if (candidates.length > 1) pick = candidates[candidates.length - 1];
      }
    }
    if (!pick) continue;
    if (!bySource.has(pick)) bySource.set(pick, []);
    bySource.get(pick).push(id);
  }
  for (const [key, list] of bySource) {
    // Loot arriving before its attempt is counted waits for that count.
    const counted = (st.k[key] ?? 0) > 0;
    reportLoot(player, key, list, { beforeCount: !counted });
    if (counted) { st.k[key] -= 1; save(player, st); }
  }
}

function onObtain(request) {
  const player = request?.player;
  if (!trackable(player) || request.ensure || request.silent) return;
  const id = Number(request.itemId);
  attributeLooseLoot(player, [DROP_ALIASES[id] ?? id]);
}

function onCount(request) {
  const player = request?.player;
  if (!trackable(player)) return;
  const key = COUNT_CATEGORY_SOURCES[String(request.category ?? "")];
  if (!key) return;
  if (key === "nightmare") {
    // Told apart by "nightmare:killed", which fires just before.
    const last = lastNightmare.get(player);
    const which = last && Date.now() - last.at < 5000 ? last.key : "nightmare";
    countCompletion(player, which);
    return;
  }
  countCompletion(player, key);
}

const lastNightmare = new WeakMap();
function onNightmareKilled(event) {
  if (!event?.player) return;
  lastNightmare.set(event.player, { key: event.phosani ? "phosani" : "nightmare", at: Date.now() });
}

const savedBefore = () => true;
function countCompletion(player, key) {
  countAttempt(player, key, savedBefore);
  noteRecent(player, key);
  const st = stateOf(player);
  st.k[key] = 1;
  save(player, st);
}

function onCombatAchievementKill(event) {
  const player = event?.player;
  if (!trackable(player) || event.echo) return;
  const key = COMPLETION_SOURCES[String(event.monster ?? "")];
  if (!key) return;
  countCompletion(player, key);
}

function onNpcDeath(event) {
  const npc = event?.npc;
  const killer = event?.killer;
  if (!trackable(killer) || !npc) return;
  if (npc.getAttribute?.("echo-boss:encounter")) return;
  const name = npcNameOf({ npc });
  if (normalise(name) !== "maggot king") return;
  countAttempt(killer, "maggot", savedBefore);
}

function onCasketOpened(event) {
  const player = event?.player;
  if (!trackable(player)) return;
  const tier = String(event.tier ?? "").toLowerCase();
  if (!CLUE_TIERS.includes(tier)) return;
  countCompletion(player, "clue:" + tier);
}

// ---------------------------------------------------------------- skilling pets

function skillingPetMultiplier() {
  const m = Number(configValue("Pets:skillingPetMultiplier") ?? 1);
  return Number.isFinite(m) && m > 1 ? m : 1;
}

function outlierOn() {
  const v = configValue("Val:outlierRateTuning");
  if (typeof v === "boolean") return v;
  return process.env.NODE_TEST_CONTEXT === undefined && !process.argv.includes("--test");
}

function skillName(skill) {
  return String(skill?.getName?.() ?? skill?.name ?? skill ?? "").toLowerCase();
}

function onSkillPetRoll(eventName) {
  return (event) => {
    const player = event?.player;
    if (!trackable(player) || event.petRolled) return;
    const skill = skillName(event.skill) || eventName.split(":")[0];
    let pet = skill;
    if (skill === "hunter") {
      if (event.method === "herbiboar") pet = "herbi";
      else if (Number.isInteger(Number(event.npcId)) && /quetzin|rumour/.test(String(event.method ?? ""))) pet = "quetzin";
      else pet = "hunter";
    }
    if (!["fishing", "woodcutting", "mining", "hunter", "farming", "thieving", "runecrafting", "agility", "sailing", "herbi"].includes(pet)) return;
    let chance = null;
    if (Number.isFinite(event.petChance) && event.petChance > 0) chance = event.petChance;
    else if (Number.isFinite(event.petBase) && event.petBase > 0) {
      try {
        const skills = player.getSkillManager();
        const sk = event.skill;
        chance = (event.petBase - skills.getMaxLevel(sk) * 25) / (skills.getExperience(sk) >= MAX_XP ? 15 : 1);
      } catch { chance = null; }
    }
    if (!(chance > 0)) return;
    const st = stateOf(player);
    const rec = st.sp ??= {};
    const row = rec[pet] ??= { n: 0, d: 0, g: 0, a: null, c: null };
    const rolls = Math.max(1, Number(event.rolls) | 0);
    row.n += rolls;
    row.d += rolls;
    let denom = Math.max(1, chance / skillingPetMultiplier());
    if (outlierOn() && pet === "runecrafting") denom /= 3;
    if (outlierOn() && pet === "mining" && event.petBase === 247200) {
      const loc = player.getLocation?.();
      if (loc && loc.getX() >= 3712 && loc.getX() <= 3775 && loc.getY() >= 5632 && loc.getY() <= 5695) denom /= 2.5;
    }
    row.c = Math.round(denom);
    save(player, st);
  };
}

const SKILL_PET_NAMES = {
  fishing: "Heron", mining: "Rock golem", woodcutting: "Beaver", hunter: "Baby chinchompa", farming: "Tangleroot",
  thieving: "Rocky", runecrafting: "Rift guardian", agility: "Giant Squirrel", sailing: "Soup", herbi: "Herbi",
};

function onPetObtained(event) {
  const player = event?.player;
  if (!trackable(player)) return;
  const name = itemName(Number(event.familyItemId ?? event.itemId));
  const st = stateOf(player);
  const rec = st.sp ?? {};
  for (const [pet, label] of Object.entries(SKILL_PET_NAMES)) {
    if (label.toLowerCase() !== String(name).toLowerCase() && !(pet === "hunter" && /chinchompa/i.test(name))) continue;
    const row = rec[pet] ??= { n: 0, d: 0, g: 0, a: null, c: null };
    const dry = row.d;
    row.d = 0; row.g = 1; row.a = row.n;
    st.sp = rec;
    save(player, st);
    if (dry >= 1) player.sendMessage?.("<col=b03000>Dry streak:</col> You received " + label + " after " + plural(dry, "rolls") + ".");
    return;
  }
  // Boss pets delivered by Pets are removed from the drop list; attribute by item.
  attributeLooseLoot(player, [Number(event.familyItemId ?? event.itemId)]);
}

// ---------------------------------------------------------------- rates

const rateCache = new Map();

function temporaryBoostCount(player, npcId, source) {
  const well = optional("../world/ValWellOfGoodwill.plugin");
  const weekend = optional("../world/ValWeekendBonusEvents.plugin");
  let active = [];
  try { if (well?._test?.boostActive?.()) active.push("Well of Goodwill"); } catch { /* ignore */ }
  try { if (weekend?._test?.isActive?.() ?? weekend?.isActive?.()) active.push("Weekend Bonus Events"); } catch { /* ignore */ }
  return active;
}

/** Live effective per-kill rates for an NPC source: itemId -> { p, notes } */
function npcRates(src, player) {
  const viewer = optional("../commands/ValDropTableViewer.plugin")?._test;
  const out = new Map();
  if (!viewer || !src.view) return { rates: out, notes: [] };
  const notes = new Set();
  try {
    const resolved = viewer.resolve(src.view);
    let choice = resolved.kind === "one" ? resolved.choice : null;
    if (!choice && resolved.kind === "many") {
      // Names shared with variants ("Abyssal demon"): use the entry this source was built from.
      const ids = new Set(src.ids ?? []);
      choice = resolved.choices.find((c) => ids.has(c.id) || (c.ids ?? []).some((id) => ids.has(id)))
        ?? resolved.choices.find((c) => String(c.name).toLowerCase() === String(src.view).toLowerCase()) ?? null;
    }
    if (!choice) return { rates: out, notes: [] };
    const rep = viewer.buildReport(choice, player, 0);
    const temp = temporaryBoostCount();
    const Data = clogData();
    for (const row of rep.rows) {
      if (row.always || row.group === "guaranteed") continue;
      let p = row.effective ?? row.base;
      if (!(p > 0)) continue;
      const boosts = row.boosts ?? [];
      const rule = boosts.find((b) => /^boost x/.test(b));
      if (rule && temp.length && rep.boss) {
        // Remove the temporary +10% per active temporary boost (they apply to boss rows rarer than 1/10).
        const total = Number(rule.replace("boost x", ""));
        const base = row.base;
        if (base < 1 / 10) p = p / Math.pow(1.1, temp.length);
        void total;
      }
      if (row.group === "main" && rep.rolls > 1) p = 1 - Math.pow(1 - Math.min(1, p), rep.rolls);
      const id = DROP_ALIASES[row.itemId] ?? Data.logItemId(row.itemId) ?? row.itemId;
      const prev = out.get(id);
      // The same item on several rows: combine as independent chances.
      out.set(id, prev ? 1 - (1 - prev) * (1 - Math.min(1, p)) : Math.min(1, p));
    }
    for (const t of temp) if (rep.boss) notes.add(t + " +10% is on right now and is not included");
  } catch (error) {
    // leave unknown
  }
  return { rates: out, notes: [...notes] };
}

function clueRates(src, player) {
  const out = new Map();
  const notes = [];
  try {
    const tables = optional("../../data/definitions/clue-caskets.json")?.tables;
    const Rolls = optional("../treasuretrails/Rolls.RewardCaskets");
    const Upgrades = optional("../treasuretrails/ValClueUpgrades.plugin");
    const table = tables?.[src.tier];
    if (!table) return { rates: out, notes };
    const prepared = Upgrades?.prepareTable ? Upgrades.prepareTable(src.tier, table, Rolls.uniqueMultiplier(api, player)) : { table, multiplier: () => 1 };
    const t = prepared.table;
    const weights = t.entries.map((row) => {
      const f = Number(prepared.multiplier(row));
      return { row, w: row.weight * (Number.isFinite(f) && f > 1 ? f : 1) };
    });
    const total = weights.reduce((s, r) => s + r.w, 0);
    const [lo, hi] = t.rolls;
    const avgRolls = (lo + hi) / 2;
    const Data = clogData();
    for (const { row, w } of weights) {
      const pRoll = w / total;
      const p = 1 - Math.pow(1 - pRoll, avgRolls);
      for (const it of Array.isArray(row.items) ? row.items : [row]) {
        const id = Data.logItemId(Number(it.item_id)) ?? Number(it.item_id);
        if (!src.items.has(id)) continue;
        const prev = out.get(id);
        out.set(id, prev ? 1 - (1 - prev) * (1 - p) : p);
      }
    }
    for (const ter of t.tertiary ?? []) {
      const m = /^(\d+)\/(\d+)$/.exec(String(ter.probability ?? ""));
      if (!m) continue;
      const id = Data.logItemId(Number(ter.item_id)) ?? Number(ter.item_id);
      if (src.items.has(id)) out.set(id, Number(m[1]) / Number(m[2]));
    }
    if (Upgrades) notes.push("3rd age items are not in clue rewards on this server");
  } catch { /* ignore */ }
  return { rates: out, notes };
}

function ratesFor(src, player) {
  if (src.kind === "clue") return clueRates(src, player);
  if (src.view) return npcRates(src, player);
  return { rates: new Map(), notes: src.kind === "completion" && ["cox", "tob", "toa"].includes(src.key)
    ? ["Raid unique rates depend on points, team and deaths, so no single rate is shown"] : [] };
}

// ---------------------------------------------------------------- window

// Interface 119: 431px container, less the 16px scrollbar = 415px. Keep a small margin.
const JOURNAL_WIDTH = 415;
const JOURNAL_TEXT_WIDTH = JOURNAL_WIDTH - 5;
const INDENT = "   ";
// Advances of the journal font (cache fontmetrics 495, p12_full), ASCII 32-126. Kerning only narrows text.
const P12_ADVANCES = [
  3, 3, 5, 13, 8, 11, 11, 4, 4, 4, 9, 7, 4, 6, 3, 6, 8, 6, 8, 7, 7, 7, 8, 7, 8, 8, 3, 4, 6, 8, 6, 8,
  13, 8, 7, 7, 7, 6, 6, 8, 7, 3, 7, 7, 6, 9, 8, 8, 7, 8, 7, 7, 5, 8, 7, 9, 7, 7, 7, 5, 6, 5, 8, 9,
  4, 7, 7, 6, 7, 7, 6, 7, 7, 3, 6, 6, 3, 9, 7, 7, 7, 7, 5, 7, 5, 7, 7, 7, 7, 7, 7, 5, 3, 5, 11,
];

function journalWidth(text) {
  let width = 0;
  for (const char of String(text).replace(/<\/?col(?:=[0-9a-fA-F]{6})?>/g, "")) {
    const code = char.charCodeAt(0);
    width += code >= 32 && code <= 126 ? P12_ADVANCES[code - 32] : 13;
  }
  return width;
}

const col = (colour, text) => "<col=" + colour + ">" + text + "</col>";

function rateText(p) {
  if (!(p > 0)) return "rate varies";
  if (p >= 1) return "guaranteed";
  const inv = 1 / p;
  return "1/" + Math.max(1, Math.round(inv)).toLocaleString("en-US");
}

function drynessColour(ratio) {
  if (ratio == null) return WC.text;
  if (ratio < 1) return WC.ok;
  if (ratio < 2) return WC.warm;
  if (ratio < 3) return WC.dry;
  return WC.verydry;
}

function pctByNow(p, n) {
  if (!(p > 0) || !(n > 0)) return null;
  return (1 - Math.pow(1 - p, n)) * 100;
}

function pctText(v) {
  if (v == null) return "";
  if (v >= 99.95) return ">99.9%";
  if (v > 0 && v < 0.1) return "under 0.1%";
  return Number(v.toFixed(v < 10 ? 1 : 0)) + "%";
}

/** Live, Val's clue upgrades take every 3rd age item out of the caskets (Partyhat Shop instead). */
function thirdAgeRemoved() {
  const up = optional("../treasuretrails/ValClueUpgrades.plugin");
  if (!up) return false;
  const raw = configValue("Val:clueUpgrades");
  if (typeof raw === "boolean") return raw;
  return process.env.NODE_TEST_CONTEXT === undefined && !process.argv.includes("--test");
}

/** Display-only filter: saved history and the underlying tracking are left intact. */
const COMMON_CHANCE = 1 / 40;
const FILLER_ITEMS = new Set([
  // Guaranteed after a number of kills or for completing the activity.
  "vorkath's head", "kbd heads", "kq head", "alchemical hydra heads",
  "gauntlet cape", "fire cape", "infernal cape",
  // Supplies, currency and teleports, including sources without a single reported rate.
  "nihil shard", "zulrah's scales", "zul-andra teleport", "purple sweets",
  "slepey tablet", "parasitic egg", "bolt rack", "atlatl dart", "mole skin", "mole claw",
  "mokhaiotl waystone", "demon tear", "sunfire splinters", "burnt page",
  "big harpoonfish", "soaked page", "spirit flakes", "cache of runes",
  "desiccated page", "granite dust",
]);
// The drop viewer reports only the conditional share for these rare boss uniques.
const CONDITIONAL_UNIQUES = {
  "npc:corporeal beast": new Set(["arcane sigil", "spectral sigil", "elysian sigil"]),
  "npc:alchemical hydra": new Set(["hydra's eye", "hydra's fang", "hydra's heart"]),
  "slayer:hydra": new Set(["hydra's eye", "hydra's fang", "hydra's heart"]),
};
const DETAIL_NOTE = "Percentage: chance you would have received the item by now.";
const COLOUR_NOTE = "Colours: green under 1x, orange 1-2x, red 2-3x, dark red 3x+.";

function conditionalUnique(src, name) {
  return Boolean(CONDITIONAL_UNIQUES[src.key]?.has(name.toLowerCase()));
}

function isFiller(src, name, p) {
  const n = String(name).toLowerCase();
  if (FILLER_ITEMS.has(n)) return true;
  if (/^(sinhaza shroud tier [1-5]|icthlarin's shroud \(tier [1-5]\))$/.test(n)) return true;
  if (conditionalUnique(src, name)) return false;
  return p > COMMON_CHANCE;
}

function rowsForSource(player, src, st) {
  const rec = st.s[src.key] ?? { n: 0, i: {} };
  const { rates, notes } = ratesFor(src, player);
  const rows = [];
  for (const id of src.items.keys()) {
    const item = rec.i[id] ?? (clogObtained(player, id) > 0 ? { d: 0, g: 1, a: null } : { d: rec.n, g: 0, a: null });
    let p = rates.get(id) ?? null;
    const name = itemName(id);
    if (isFiller(src, name, p)) continue;
    // Keep these uniques, but do not rank them by a conditional chance as if it were the per-kill rate.
    if (p > COMMON_CHANCE && conditionalUnique(src, name)) p = null;
    if (!p && item.d === 0 && !item.g) continue;
    // Clue items no longer in the casket tables (3rd age, moved to the Partyhat Shop) are not tracked.
    if (!p && src.kind === "clue" && rates.size > 0) continue;
    if (src.kind === "clue" && thirdAgeRemoved() && /(^|\s)3rd age\b/i.test(itemName(id))) continue;
    rows.push({ src, id, name, dry: item.d, got: item.g === 1, at: item.a, n: rec.n, p,
      ratio: p ? item.d * p : null });
  }
  return { rows, notes, rec };
}

/** Wrap one coloured journal line to the usable pixel width, preserving indentation. */
function wrapJournal(line) {
  if (!line) return [line];
  const m = /^<col=([0-9a-fA-F]{6})>(.*)<\/col>$/.exec(line);
  const text = m ? m[2] : String(line);
  if (journalWidth(text) <= JOURNAL_TEXT_WIDTH) return [line];
  const indent = (text.match(/^ */) || [""])[0];
  const continuation = indent || INDENT;
  const out = [];
  let prefix = indent;
  let current = prefix;
  const emit = () => { out.push(m ? col(m[1], current) : current); prefix = continuation; current = prefix; };
  for (const word of text.trim().split(/ +/)) {
    const candidate = current === prefix ? current + word : current + " " + word;
    if (journalWidth(candidate) <= JOURNAL_TEXT_WIDTH) { current = candidate; continue; }
    if (current !== prefix) emit();
    for (const char of word) {
      if (journalWidth(current + char) > JOURNAL_TEXT_WIDTH && current !== prefix) emit();
      current += char;
    }
  }
  if (current !== prefix) emit();
  return out;
}

/** Keep logical details together where possible, breaking at separators first. */
function detailLines(parts, colour) {
  const out = [];
  let current = "";
  for (const part of parts) {
    const candidate = current ? current + " | " + part : part;
    if (current && journalWidth(INDENT + candidate) > JOURNAL_TEXT_WIDTH) {
      out.push(...wrapJournal(col(colour, INDENT + current)));
      current = part;
    } else current = candidate;
  }
  if (current) out.push(...wrapJournal(col(colour, INDENT + current)));
  return out;
}

function ratioText(ratio) {
  if (ratio > 0 && ratio < 0.01) return "under 0.01x";
  const digits = ratio >= 10 ? 0 : ratio >= 1 ? 1 : 2;
  return Number(ratio.toFixed(digits)).toLocaleString("en-US") + "x";
}

function rowLines(row, { showSource = true } = {}) {
  const unit = row.src.unit ?? "kills";
  const head = (showSource ? row.src.label + " - " : "") + row.name;
  if (row.got && row.dry === 0 && row.at != null) {
    return [
      ...wrapJournal(col(WC.got, head)),
      ...detailLines(["Obtained at " + plural(row.at, unit), "0 since"], WC.got),
    ];
  }
  const parts = [plural(row.dry, unit) + " since last drop"];
  if (row.p) {
    parts.push(rateText(row.p));
    parts.push(ratioText(row.ratio));
    const pct = pctByNow(row.p, row.dry);
    if (pct != null) parts.push(pctText(pct) + " by now");
  }
  const colour = row.got && row.dry === 0 ? WC.got : drynessColour(row.ratio);
  if (row.got) {
    parts.push(row.at != null ? "last: " + row.at.toLocaleString("en-US") : "owned before tracking");
    // The colour already shows dryness; leave out the multiplier if that keeps this to two lines.
    if (row.p && journalWidth(INDENT + parts.join(" | ")) > JOURNAL_TEXT_WIDTH) {
      const shorter = parts.filter((_, i) => i !== 2);
      if (journalWidth(INDENT + shorter.join(" | ")) <= JOURNAL_TEXT_WIDTH) {
        return [...wrapJournal(col(colour, head)), ...detailLines(shorter, colour)];
      }
    }
  }
  return [...wrapJournal(col(colour, head)), ...detailLines(parts, colour)];
}

/** Assemble complete item entries within the journal's line limit, keeping the footer. */
function assembleWindow(header, rows, footer, showSource, paging = null) {
  const head = header.flatMap(wrapJournal);
  const foot = footer.flatMap(wrapJournal);
  const groups = rows.map((r) => rowLines(r, { showSource }));
  const total = head.length + foot.length + groups.reduce((n, g) => n + g.length, 0);
  if (total <= JOURNAL_LINE_COUNT && (!paging || paging.page <= 1)) return [...head, ...groups.flat(), ...foot];
  const shownByPage = [];
  const notice = (page, pages) => {
    if (!paging) return [col(WC.sub, "Showing " + shownByPage[0] + " of " + rows.length + " items (journal limit).")];
    let text = "Page " + page + " of " + pages + ".";
    if (page < pages) text += " Next: ::dry " + paging.query + " " + (page + 1);
    return wrapJournal(col(WC.sub, text));
  };
  const budget = JOURNAL_LINE_COUNT - head.length - foot.length - 3;
  const pages = [];
  let current = [];
  for (const g of groups) {
    if (current.length && current.length + g.length > budget) { pages.push(current); current = []; }
    if (!current.length) shownByPage.push(0);
    shownByPage[shownByPage.length - 1]++;
    current.push(...g);
  }
  pages.push(current);
  const page = paging ? Math.min(Math.max(1, paging.page), pages.length) : 1;
  const kept = pages[page - 1];
  return [...head, ...notice(page, pages.length), "", ...kept, ...foot].slice(0, JOURNAL_LINE_COUNT);
}

function echoPityLines(player) {
  const echo = optional("../world/ValEchoBosses.plugin");
  try {
    if (!echo?.getState) return [col(WC.text, "Echo dry-streak protection is not available.")];
    if (echo.isDryProtectionEnabled && !echo.isDryProtectionEnabled()) return [col(WC.text, "Echo dry-streak protection is currently disabled.")];
    const s = echo.getState(player) ?? {};
    const gear = Number(s.dryEchoGearKills) || 0;
    const gearPct = (echo.echoGearChanceForDryKills ? echo.echoGearChanceForDryKills(gear + 1) * 100 : 0).toFixed(2);
    return [
      col(WC.text, "Boss Echo Orb dry streak: " + (Number(s.dryBossOrbKills) || 0) + "/150 eligible boss kills (guaranteed at 150)"),
      col(WC.text, "Raid Echo Orb dry streak: " + (Number(s.dryRaidOrbClears) || 0) + "/30 raid clears (guaranteed at 30)"),
      col(WC.text, "Echo Gear dry streak: " + gear + "/150 Echo kills (next kill chance: " + gearPct + "%, guaranteed at 150)"),
    ];
  } catch { return [col(WC.text, "::dry echo shows your Echo orb and Echo gear pity progress.")]; }
}

function overviewLines(player) {
  const st = stateOf(player);
  seed(player, st); save(player, st);
  const lines = [];
  const footer = [];
  const all = [];
  const notes = new Set();
  for (const src of catalogue().sources.values()) {
    const { rows, notes: n } = rowsForSource(player, src, st);
    for (const x of n) notes.add(x);
    for (const r of rows) if (r.dry > 0) all.push(r);
  }
  for (const [pet, row] of Object.entries(st.sp ?? {})) {
    if (row.d <= 0) continue;
    const p = row.c ? 1 / row.c : null;
    all.push({ src: { label: "Skilling", unit: "rolls" }, id: pet, name: SKILL_PET_NAMES[pet] ?? pet, dry: row.d, got: row.g === 1,
      at: row.a, p, ratio: p ? row.d * p : null });
  }
  all.sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1) || b.dry - a.dry);
  lines.push(col(WC.section, "Your driest items"));
  if (!all.length) lines.push(col(WC.text, "Nothing tracked yet. Kill bosses, open caskets or skill to start tracking."));
  footer.push("");
  footer.push(col(WC.section, "Echo dry-streak protection"));
  for (const line of echoPityLines(player)) footer.push(line);
  footer.push(col(WC.text, "::dry echo shows this in chat."));
  footer.push("");
  footer.push(col(WC.sub, DETAIL_NOTE));
  footer.push(col(WC.sub, COLOUR_NOTE));
  footer.push(col(WC.sub, "For one source, add its name, e.g. ::dry zulrah."));
  for (const n of notes) footer.push(col(WC.sub, n));
  footer.push(col(WC.sub, "Existing kill counts were used to seed items you never had; skilling pets count from release."));
  return assembleWindow(lines, all.slice(0, 25), footer, true);
}

function sourceLines(player, src, page = 1, query = null) {
  const st = stateOf(player);
  seed(player, st); save(player, st);
  const { rows, notes, rec } = rowsForSource(player, src, st);
  const lines = [], footer = [];
  lines.push(col(WC.text, plural(rec.n, src.unit) + " tracked" + (rec.seed ? " (including " + rec.seed.toLocaleString("en-US") + " from before tracking)" : "")));
  lines.push("");
  rows.sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1) || b.dry - a.dry);
  if (!rows.length) lines.push(col(WC.text, "No tracked rare collection log items for this source."));
  if (notes.length) footer.push("");
  for (const n of notes) footer.push(col(WC.sub, n));
  footer.push("");
  footer.push(col(WC.sub, DETAIL_NOTE));
  footer.push(col(WC.sub, COLOUR_NOTE));
  return assembleWindow(lines, rows, footer, false, { page, query: query || src.label.toLowerCase() });
}

const aligned = new WeakMap();
function restoreAlignment(player) {
  const count = aligned.get(player);
  if (count === undefined) return;
  aligned.delete(player);
  const sender = player?.getPacketSender?.();
  if (!sender?.sendInterfaceScript) return;
  sender.sendInterfaceScript(SET_TEXT_ALIGN, [0, 0, 0, JOURNAL_TITLE]);
  for (let i = 0; i < count; i++) sender.sendInterfaceScript(SET_TEXT_ALIGN, [1, 0, 0, journalId(JOURNAL_FIRST_LINE + i)]);
}

function show(player, title, lines) {
  lines = lines.flatMap(wrapJournal).slice(0, JOURNAL_LINE_COUNT);
  const sender = player.getPacketSender?.();
  if (sender?.sendSubInterface && sender?.sendString && sender?.sendInterfaceScript) {
    try {
      sender.sendConfig?.(JOURNAL_LINES_VARP, lines.length);
      sender.sendSubInterface(FLOATER_OVERLAY, JOURNAL_GROUP, 0);
      sender.sendInterfaceFlagsRange?.(JOURNAL_CLOSE, -1, -1, 1 << 1);
      sender.sendInterfaceScript(5240, []);
      sender.sendInterfaceDisplayState?.(JOURNAL_SWITCH, true);
      sender.sendInterfaceDisplayState?.(JOURNAL_BACK, true);
      sender.sendString(col(WC.title, title), JOURNAL_TITLE);
      lines.forEach((line, i) => sender.sendString(line, journalId(JOURNAL_FIRST_LINE + i)));
      aligned.set(player, lines.length);
      sender.sendInterfaceScript(SET_TEXT_ALIGN, [1, 1, 0, JOURNAL_TITLE]);
      lines.forEach((line, i) => sender.sendInterfaceScript(SET_TEXT_ALIGN, [0, 0, 0, journalId(JOURNAL_FIRST_LINE + i)]));
      sender.sendInterfaceScript(2523, [0, lines.length]);
      return "interface";
    } catch { /* chat fallback */ }
  }
  player.sendMessage?.(col(WC.title, title));
  for (const line of lines.slice(0, 60)) player.sendMessage?.(line);
  return "chat";
}

// ---------------------------------------------------------------- command

function commandTail(event) {
  if (Array.isArray(event.parts) && event.parts.length) return event.parts.slice(1).join(" ").trim();
  return String(event.raw ?? "").replace(/^\S+\s*/, "").trim();
}

const QUERY_ALIASES = {
  cox: "cox", "chambers of xeric": "cox", chambers: "cox", olm: "cox", raids: "cox",
  tob: "tob", "theatre of blood": "tob", theatre: "tob", verzik: "tob",
  toa: "toa", "tombs of amascut": "toa", tombs: "toa", wardens: "toa",
  barrows: "barrows", obor: "obor", bryophyta: "bryophyta", moons: "moons", "moons of peril": "moons",
  gauntlet: "gauntlet", "the gauntlet": "gauntlet", hunllef: "gauntlet", cg: "gauntlet",
  doom: "doom", colosseum: "colosseum", inferno: "inferno", zuk: "inferno", "fight caves": "fightcaves", jad: "fightcaves",
  wintertodt: "wintertodt", tempoross: "tempoross", nex: "nex", nightmare: "nightmare", "the nightmare": "nightmare",
  phosani: "phosani", "phosani's nightmare": "phosani", "phosanis nightmare": "phosani",
  "royal titans": "royaltitans", titans: "royaltitans", "maggot king": "maggot",
  clues: "clue:hard",
};
for (const tier of CLUE_TIERS) { QUERY_ALIASES[tier + " clues"] = "clue:" + tier; QUERY_ALIASES[tier + " clue"] = "clue:" + tier; QUERY_ALIASES[tier] = "clue:" + tier; }

function findSource(query) {
  const c = catalogue();
  const q = normalise(query);
  if (QUERY_ALIASES[q] && c.sources.has(QUERY_ALIASES[q])) return { kind: "one", src: c.sources.get(QUERY_ALIASES[q]) };
  const direct = sourceOfNpc(q);
  if (direct) return { kind: "one", src: c.sources.get(direct) };
  const viewer = optional("../commands/ValDropTableViewer.plugin")?._test;
  if (viewer) {
    const r = viewer.resolve(query);
    if (r.kind === "one") {
      const key = sourceOfNpc(r.choice.name);
      if (key) return { kind: "one", src: c.sources.get(key) };
    }
    if (r.kind === "many") {
      const keys = [...new Set(r.choices.map((ch) => sourceOfNpc(ch.name)).filter(Boolean))];
      if (keys.length === 1) return { kind: "one", src: c.sources.get(keys[0]) };
      if (keys.length > 1) return { kind: "many", list: keys.map((k) => c.sources.get(k)) };
    }
  }
  const matches = [...c.sources.values()].filter((s) => normalise(s.label).includes(q));
  if (matches.length === 1) return { kind: "one", src: matches[0] };
  if (matches.length > 1) return { kind: "many", list: matches };
  return { kind: "none" };
}

function handleCommand(event) {
  const player = event?.player;
  if (!player || !isEnabled()) return false;
  const tail = commandTail(event);
  if (normalise(tail) === "echo") return false; // Echo dry-streak protection keeps ::dry echo.
  if (isBot(player)) return true;
  if (!tail) {
    show(player, "Dry Streak Tracker", overviewLines(player));
    return true;
  }
  let found = findSource(tail);
  let page = 1;
  let query = tail;
  if (found.kind === "none") {
    const m = /^(.*\S)\s+(?:page\s+)?([1-9][0-9]*)$/i.exec(tail);
    if (m) {
      const paged = findSource(m[1]);
      if (paged.kind === "one") { found = paged; page = Number(m[2]); query = m[1]; }
    }
  }
  if (found.kind === "one") {
    show(player, "Dry Streaks: " + found.src.label, sourceLines(player, found.src, page, query));
    return true;
  }
  if (found.kind === "many") {
    show(player, "Dry Streak Tracker", [col(WC.section, "Which one?"), ...found.list.slice(0, 12).map((s) => col(WC.text, "::dry " + s.label))]);
    return true;
  }
  show(player, "Dry Streak Tracker", [col(WC.text, "Nothing tracked is called \"" + tail.replace(/[<>]/g, "") + "\"."),
    col(WC.text, "Try a boss name or ::drops alias, a raid (cox, tob, toa), or a clue tier (hard clues).")]);
  return true;
}

function onLogin({ player }) {
  if (!trackable(player)) return;
  const st = stateOf(player);
  if (st.seeded) return;
  seed(player, st);
  save(player, st);
}

module.exports = {
  name: "ValDryStreakTracker",
  description: "Val: dry streak tracker. ::dry shows your driest collection log uniques and pets, ::dry <boss> one source.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Dry streak tracker (::dry)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Tracks kills or attempts since each collection log unique or pet last dropped, with the live drop rate, and shows them in ::dry and ::dry <boss>. ::dry echo still shows Echo dry-streak protection.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.persistAttribute?.(ATTR, blank());
    pluginApi.onPlayerLogin?.(onLogin);
    pluginApi.onCustomEvent("npc-drops:roll", onRoll);
    pluginApi.onCustomEvent("collection-log:obtain", onObtain);
    pluginApi.onCustomEvent("collection-log:count", onCount);
    pluginApi.onCustomEvent("nightmare:killed", onNightmareKilled);
    pluginApi.onCustomEvent("combat-achievements:kill", onCombatAchievementKill);
    pluginApi.onNpcDeath?.(onNpcDeath);
    pluginApi.onCustomEvent("treasure-trails:casket-opened", onCasketOpened);
    for (const ev of SKILL_PET_EVENTS) pluginApi.onCustomEvent(ev, onSkillPetRoll(ev));
    pluginApi.onCustomEvent("pets:obtained", onPetObtained);
    pluginApi.onCustomEvent("interface:opened", (ev) => {
      if (ev?.player && ev.groupId === JOURNAL_GROUP) restoreAlignment(ev.player);
    });
    pluginApi.registerCommand("dry", handleCommand, undefined, "Dry streak tracker: ::dry or ::dry <boss>");
    pluginApi.registerCommand("drystreak", handleCommand, undefined, "Dry streak tracker: ::dry or ::dry <boss>");
  },
  SWITCH,
  ATTR,
  _test: {
    rateText, journalWidth, wrapJournal, JOURNAL_WIDTH, JOURNAL_LINE_COUNT,
    SWITCH, ATTR, isEnabled, catalogue, resetCatalogue: () => { cat = null; }, sourceOfNpc, stateOf, overviewLines, sourceLines,
    findSource, handleCommand, show, existingCount, onRoll, onObtain, onCount, onCombatAchievementKill, onCasketOpened,
  },
};
