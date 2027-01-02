"use strict";

/**
 * Val (MAR-104): in-game drop table viewer, ::drops <npc name or id>.
 *
 * Switch "Val:dropTableViewer": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in world.json / world.local.json wins. While off, ::drops is not handled.
 *
 * Data: the live, effective drop tables NpcDrops rolls (npc-drops.json + npc-drops-custom.json +
 * npc-drop-overrides.json + Wiki corrections), read through the read-only "npc-drops:describe" event and
 * turned into rows by the Monster Examine drop display (base chances per roll). On top of the base rows:
 *  - the world's boss rare multiplier ("NpcDrops:bossRareMultiplier", 1.5 live) on boss uniques,
 *  - the chance rules plugins add for this player ("npc-drops:chance": Well of Goodwill, Weekend Bonus
 *    Events, outlier rate tuning, league boosts) and tertiary rules ("npc-drops:tertiary-chance"),
 *  - custom Val drops: the Boss mystery box (50007) on boss kills, Slayer caskets / Superior slayer boxes.
 * Shown in the native journal list (interface 119, 210 scrollable lines) the ::staff list uses, so no
 * client rebuild is needed; chat lines are the fallback.
 */

const NpcDrops = require("../npcs/NpcDrops.plugin");
const { buildDrops } = require("../interface/monsterexamine/Drops.MonsterExamine");

const SWITCH = "Val:dropTableViewer";
const COMMAND = "drops";

// Native journal list (as ::staff in PlayerCommands.plugin.js).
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

const MAX_CHOICES = 12;
const CHOICE_TTL_MS = 120_000;
const WRAP = 52;

/** Community nicknames -> the NPC name they mean. */
const ALIASES = new Map(Object.entries({
  bandos: "general graardor", graardor: "general graardor", bando: "general graardor",
  armadyl: "kree'arra", arma: "kree'arra", kree: "kree'arra", kreearra: "kree'arra",
  saradomin: "commander zilyana", sara: "commander zilyana", zilyana: "commander zilyana",
  zamorak: "k'ril tsutsaroth", zammy: "k'ril tsutsaroth", kril: "k'ril tsutsaroth",
  corp: "corporeal beast", kbd: "king black dragon", jad: "tztok-jad", zuk: "tzkal-zuk",
  sire: "abyssal sire", hydra: "alchemical hydra", mole: "giant mole", kq: "kalphite queen",
  cerb: "cerberus", "chaos ele": "chaos elemental", olm: "great olm", cox: "great olm",
  tob: "verzik vitur", verzik: "verzik vitur", toa: "wardens", dt2: "duke sucellus",
  zul: "zulrah", vork: "vorkath", muspah: "phantom muspah", levi: "the leviathan",
  whisperer: "the whisperer", duke: "duke sucellus", nightmare: "the nightmare",
}));

let api = null;
const pendingChoice = new WeakMap();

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

function pluginConfig(key, fallback) {
  const pm = pluginManager();
  try {
    return pm?.getPluginConfig ? pm.getPluginConfig(key, fallback) : fallback;
  } catch {
    return fallback;
  }
}

function optional(modulePath) {
  try {
    return require(modulePath);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- NPC catalogue

let catalogue = null;

function normalise(text) {
  return String(text ?? "").toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
}

function npcName(npcId, fallback) {
  const cached = api?.core?.CacheDefinitions?.getNpc?.(npcId)?.name;
  const name = cached && cached !== "null" ? cached : fallback;
  return String(name ?? `NPC ${npcId}`);
}

/** npcId -> { id, name, tables: [table objects], key } for every NPC NpcDrops has a table for. */
function buildCatalogue() {
  const tablesByNpc = NpcDrops.__internals.tablesByNpc;
  if (tablesByNpc.size === 0) NpcDrops.__internals.loadDrops();
  const dump = optional("../../data/definitions/npc-drops.json");
  const overrides = optional("../../data/definitions/npc-drop-overrides.json") ?? {};
  const list = [];
  for (const [id, tables] of tablesByNpc) {
    const dumpName = dump?.npcs?.[id]?.name ?? overrides.addNpcs?.[id]?.name;
    const name = npcName(id, dumpName);
    list.push({ id, name, norm: normalise(name), tables, key: tables.map((t) => t.table_id ?? t.label).join(",") });
  }
  list.sort((a, b) => a.id - b.id);
  return list;
}

function getCatalogue() {
  if (!catalogue) catalogue = buildCatalogue();
  return catalogue;
}

/** One choice per distinct (name, tables) pair; keeps every id of the group. */
function groupEntries(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = `${entry.norm}|${entry.key}`;
    if (!groups.has(key)) groups.set(key, { ...entry, ids: [] });
    groups.get(key).ids.push(entry.id);
  }
  return [...groups.values()];
}

/**
 * Resolve a query to drop-table choices.
 * Returns { kind: "one", choice } | { kind: "many", choices, total } | { kind: "none" } | { kind: "notable", id }.
 */
function resolve(query) {
  const list = getCatalogue();
  const raw = String(query ?? "").trim();
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    const found = list.find((entry) => entry.id === id);
    if (found) return { kind: "one", choice: { ...found, ids: [found.id] } };
    return { kind: "notable", id };
  }
  let q = normalise(raw);
  if (!q) return { kind: "none" };
  if (ALIASES.has(q)) q = ALIASES.get(q);
  const exact = list.filter((entry) => entry.norm === q);
  let matches = exact;
  if (matches.length === 0) matches = list.filter((entry) => entry.norm.startsWith(q));
  if (matches.length === 0) {
    const words = q.split(" ");
    matches = list.filter((entry) => words.every((word) => entry.norm.includes(word)));
  }
  const groups = groupEntries(matches);
  if (groups.length === 0) return { kind: "none" };
  if (groups.length === 1) return { kind: "one", choice: groups[0] };
  // Several groups: the shortest names first, so "abyssal demon" lists the plain demon before its variants.
  groups.sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name) || a.id - b.id);
  return { kind: "many", choices: groups.slice(0, MAX_CHOICES), total: groups.length };
}

// ---------------------------------------------------------------- rates

function weightOf(entry) {
  return Number.isFinite(entry.weight) && entry.weight > 0 ? entry.weight : 1;
}

function rateOf(entry) {
  const outOf = Number(entry.out_of);
  return outOf > 0 ? Math.min(1, weightOf(entry) / outOf) : null;
}

function fractionText(weight, outOf) {
  const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString("en-US") : String(Number(n.toFixed(2))));
  return `${fmt(weight)}/${fmt(outOf)}`;
}

/** Exact `w/n` when the row states it, else `1/x`. */
function rateText(probability, exact) {
  if (!(probability > 0)) return "?";
  if (probability >= 1) return "1/1";
  if (exact) return exact;
  const inverse = 1 / probability;
  return `1/${inverse < 100 ? Number(inverse.toFixed(2)).toLocaleString("en-US") : Math.round(inverse).toLocaleString("en-US")}`;
}

function percentText(probability) {
  if (!(probability > 0)) return "";
  const percent = probability * 100;
  if (percent < 0.001) return "under 0.001%";
  if (percent >= 10) return `${Number(percent.toFixed(1))}%`;
  if (percent >= 1) return `${Number(percent.toFixed(2))}%`;
  return `${Number(percent.toPrecision(2))}%`;
}

function quantityText(entry) {
  const alternatives = entry.quantity_alternatives ?? [];
  const values = [entry.quantity, ...alternatives.map((row) => row.quantity)].flat().filter(Number.isFinite);
  if (!values.length) return "";
  const min = Math.min(...values), max = Math.max(...values);
  return ` x${min === max ? min.toLocaleString("en-US") : `${min.toLocaleString("en-US")}-${max.toLocaleString("en-US")}`}`;
}

// ---------------------------------------------------------------- multipliers

function bossRareMultiplier() {
  const value = Number(pluginConfig("NpcDrops:bossRareMultiplier", 1));
  return Number.isFinite(value) && value > 1 ? value : 1;
}

function collectRules(event, player, npcId, source) {
  const rules = [];
  if (!api || !player) return rules;
  try {
    api.emitCustomEvent(event, { player, npc: null, npcId, source, rules });
  } catch {
    // A plugin failing to answer never breaks the viewer.
  }
  return rules.filter((rule) => rule && rule.pattern instanceof RegExp);
}

function rulesMultiplier(entry, rules, internals) {
  try {
    return internals.rulesMultiplier(entry, rules);
  } catch {
    return 1;
  }
}

function wellBoostActive() {
  const well = optional("../world/ValWellOfGoodwill.plugin");
  try {
    return Boolean(well?._test?.boostActive?.());
  } catch {
    return false;
  }
}

function weekendActive() {
  const weekend = optional("../world/ValWeekendBonusEvents.plugin");
  try {
    return Boolean(weekend?._test?.isActive?.() ?? weekend?.isActive?.());
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- custom Val drops

function customRows(choice, player) {
  const rows = [];
  const box = optional("../items/ValBossMysteryBox.plugin");
  if (box?._test?.isBoss && choice.ids.some((id) => box._test.isBoss(id))) {
    const rate = 1 / box._test.DROP_RATE;
    rows.push({ itemId: box._test.BOX, name: "Boss mystery box", quantity: " x1", probability: rate,
      exact: `1/${box._test.DROP_RATE}`, note: "Val custom drop, every boss kill" });
  }
  const caskets = optional("../skills/ValSlayerCaskets.plugin");
  if (caskets && caskets.isEnabled?.()) {
    const superior = caskets.isSuperiorName?.(choice.name);
    if (superior) {
      rows.push({ itemId: caskets.SUPERIOR_BOX_ID, name: caskets.SUPERIOR_BOX_NAME, quantity: " x1", probability: 1,
        always: true, note: "Val custom drop, superior slayer monster" });
    } else if (isSlayerTaskMonster(choice)) {
      const rate = 1 / caskets.CASKET_DROP_RATE;
      rows.push({ itemId: caskets.SLAYER_CASKET_ID, name: caskets.SLAYER_CASKET_NAME, quantity: " x1", probability: rate,
        exact: `1/${caskets.CASKET_DROP_RATE}`, note: "Val custom drop, only on a Slayer task" });
    }
  }
  const bonds = optional("../items/ValBuffBonds.plugin");
  if (bonds && bonds.isEnabled?.()) {
    const isBoss = Boolean(box?._test?.isBoss && choice.ids.some((id) => box._test.isBoss(id)));
    if (isBoss) {
      const endgame = Boolean(bonds.isEndgameBoss?.(null, choice.name));
      const bossRate = endgame ? bonds.BOSS_ENDGAME_RATE : bonds.BOSS_REGULAR_RATE;
      rows.push({
        itemId: 50056, name: "Bond of the Boss Hunter", quantity: " x1", probability: 1 / bossRate,
        exact: `1/${bossRate}`, note: endgame ? "Val custom drop (endgame boss, independent)" : "Val custom drop (boss, independent)",
      });
      rows.push({
        itemId: 50061, name: "Bond of the Pet Hunter", quantity: " x1", probability: 1 / bonds.PET_BOSS_OR_RAID_RATE,
        exact: `1/${bonds.PET_BOSS_OR_RAID_RATE}`, note: "Val custom drop (boss, independent)",
      });
    }
    if (caskets?.isSuperiorName?.(choice.name)) {
      rows.push({
        itemId: 50057, name: "Bond of the Slayer", quantity: " x1", probability: 1 / bonds.SLAYER_SUPERIOR_RATE,
        exact: `1/${bonds.SLAYER_SUPERIOR_RATE}`, note: "Val custom drop (superior slayer, independent)",
      });
    }
  }
  return rows;
}

function isSlayerTaskMonster(choice) {
  const data = optional("../skills/slayer/Data.Slayer");
  if (!data?.isTaskMonster) return false;
  try {
    data.init?.(api);
    return choice.ids.some((id) => data.isTaskMonster(id, choice.name));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- report

const ItemDefinitions = optional("../../dist/game/definition/ItemDefinition") ?? optional("../../src/main/typescript/elvarg/game/definition/ItemDefinition");

function itemName(id) {
  try {
    const name = (api?.core?.ItemDefinition ?? ItemDefinitions?.ItemDefinition)?.forId(id)?.getName?.();
    return name && name !== "null" ? name : `Item ${id}`;
  } catch {
    return `Item ${id}`;
  }
}

/** Whether NpcDrops treats this NPC as a boss (cache param 1361 or the override list), even when it loaded lazily. */
function isBossNpc(npcId, table) {
  if (table?.boss) return true;
  const overrides = optional("../../data/definitions/npc-drop-overrides.json") ?? {};
  if (Object.prototype.hasOwnProperty.call(overrides.bossNpcs ?? {}, String(npcId))) return true;
  try {
    const cache = api?.core?.CacheDefinitions ?? optional("../../dist/game/cache/CacheDefinitions")?.CacheDefinitions;
    return Number.isInteger(cache?.getNpc?.(npcId)?.params?.get?.(1361));
  } catch {
    return false;
  }
}

/** "x25-30 noted | base 1/19" -> { text: " x25-30 noted", range: [25, 30], noted: true } */
function detailQuantity(detail) {
  const match = /^x([^|]*?)\s*\|/.exec(String(detail ?? ""));
  if (!match) return { text: "", range: null, noted: false };
  const body = match[1].trim();
  const noted = / noted$/.test(body);
  const numbers = body.replace(/,/g, "").match(/\d+/g)?.map(Number) ?? [];
  return { text: ` x${body}`, range: numbers.length ? [numbers[0], numbers[numbers.length - 1]] : null, noted };
}

/** Map display rows back to their source entries (for boost checks) by item id + quantity. */
function sourceEntries(table) {
  const all = [];
  const walk = (entries, where) => {
    for (const entry of entries ?? []) {
      all.push({ entry, where });
      if (Array.isArray(entry.entries)) walk(entry.entries, where);
    }
  };
  walk(table?.entries, "main");
  walk(table?.tertiary, "tertiary");
  for (const group of table?.tertiary_groups ?? []) walk(group.entries, "tertiary");
  for (const stage of table?.reward_chain?.stages ?? []) walk(stage.entries, "main");
  return all;
}

/**
 * Build the drop report for one choice. Pure data (no packets), so tests can inspect it.
 */
function buildReport(choice, player = null, tableIndex = 0) {
  const internals = NpcDrops.__internals;
  const tables = choice.tables;
  const index = Math.min(Math.max(0, tableIndex), tables.length - 1);
  let table = tables[index];
  let source = null;
  if (api) {
    const query = { player, npc: null, npcId: choice.id, source: null };
    try {
      api.emitCustomEvent("npc-drops:describe", query);
    } catch { /* fall back to internals */ }
    source = query.source;
  }
  if (!source?.table || index > 0 || tables.length > 1 && source.table !== internals.withoutOtherLocations(tables[0], null)) {
    if (internals.tablesByNpc.size === 0) internals.loadDrops();
    table = tables[index];
    source = { table: internals.withoutOtherLocations(table, null), shared: Object.fromEntries(internals.sharedTables),
      combatLevel: null, categories: {} };
  } else {
    table = tables[0];
  }
  const display = buildDrops(source, itemName);
  const entries = sourceEntries(source.table);
  const boss = choice.ids.some((id) => isBossNpc(id, table)) || Boolean(table.boss);
  const rareMult = boss ? bossRareMultiplier() : 1;
  const rules = collectRules("npc-drops:chance", player, choice.id, choice.name);
  const wellActive = wellBoostActive();
  const weekend = weekendActive();
  // The Well and Weekend bonuses answer only for a real player; a lookup without one still shows them
  // on boss tables (same rule: rows rarer than 1/10, x1.1 each) when the boost is running.
  if (boss && !rules.some((rule) => rule.multiplier === 1.1 && rule.rarerThan === 1 / 10)) {
    for (let i = 0; i < (wellActive ? 1 : 0) + (weekend ? 1 : 0); i++) {
      rules.push({ pattern: /.*/, multiplier: 1.1, rarerThan: 1 / 10 });
    }
  }
  const tertiaryRules = collectRules("npc-drops:tertiary-chance", player, choice.id, choice.name);
  const rolls = Number.isInteger(table.rolls) && table.rolls > 1 ? table.rolls : 1;

  const used = new Set();
  const findEntry = (row, quantity) => {
    const same = entries.filter(({ entry }) => entry.item_id === row.icon);
    const fits = ({ entry }) => {
      if (!quantity.range) return true;
      const values = [entry.quantity, ...(entry.quantity_alternatives ?? []).map((alt) => alt.quantity)].flat().filter(Number.isFinite);
      return values.length === 0 || (Math.min(...values) === quantity.range[0] && Math.max(...values) === quantity.range[1]);
    };
    const pick = same.find((candidate) => !used.has(candidate) && fits(candidate) && Boolean(candidate.entry.noted) === quantity.noted)
      ?? same.find((candidate) => !used.has(candidate) && fits(candidate))
      ?? same.find((candidate) => !used.has(candidate)) ?? same[0];
    if (pick) used.add(pick);
    return pick;
  };

  const rows = display.rows.map((row) => {
    const quantity = detailQuantity(row.detail);
    // Shared-table rewards are rolled inside rollSharedTable, which applies no chance rules or boss
    // rare multiplier; only the table's own rows take them.
    const found = row._path?.length ? undefined : findEntry(row, quantity);
    const entry = found?.entry;
    const group = row.group;
    const always = group === "guaranteed";
    let multiplier = 1;
    const boosts = [];
    if (entry && !always && row._rate > 0 && row._rate < 1) {
      if (rareMult > 1) {
        let unique = false;
        try { unique = internals.isUniqueEntry(entry); } catch { unique = false; }
        if (unique) { multiplier *= rareMult; boosts.push(`boss rare x${rareMult}`); }
      }
      const killRules = group === "tertiary" ? [...rules, ...tertiaryRules] : rules;
      const ruleMult = rulesMultiplier(entry, killRules, internals);
      if (ruleMult !== 1) { multiplier *= ruleMult; boosts.push(`boost x${Number(ruleMult.toFixed(3))}`); }
    }
    const base = row._rate;
    const effective = Number.isFinite(base) ? Math.min(1, base * multiplier) : null;
    const exact = entry && Number(entry.out_of) > 0 && !row._path?.length && found?.where
      ? (found.where === "main" && !entry.always && !entry.pre_roll && !entry.separate_roll && table.main_max_roll > 0
        ? fractionText(weightOf(entry), table.main_max_roll)
        : fractionText(weightOf(entry), Number(entry.out_of)))
      : null;
    return {
      itemId: row.icon, name: row.name, group, always,
      quantity: quantity.text,
      base, effective, multiplier, boosts, exact: multiplier === 1 ? exact : null,
      conditional: /Conditional/.test(row.detail) && !(entry?.notes?.length && entry.notes.every((note) => /drop rate|rolls on/i.test(note))),
      path: (row._path ?? []).map((part) => part.name),
    };
  });

  const custom = customRows(choice, player);
  return {
    id: choice.id, ids: choice.ids, name: choice.name, table, tables, tableIndex: index, rolls, boss,
    rareMult, rules, tertiaryRules, rows, custom, note: display.note,
    wellActive, weekendActive: weekend,
  };
}

// ---------------------------------------------------------------- formatting

const COLOURS = { head: "7f0000", section: "000080", text: "000000", always: "006600", rare: "5f2d91", boost: "9f4f00", custom: "8f1010" };
const col = (colour, text) => `<col=${colour}>${text}</col>`;

function rowLine(row) {
  const qty = row.quantity ?? "";
  if (row.always) return `Always - ${row.name}${qty}`;
  const p = row.effective ?? row.base;
  let rate = row.base === null || row.base === undefined ? "rate unknown" : `${rateText(row.base, row.exact)} (${percentText(row.base)})`;
  if (row.multiplier && row.multiplier !== 1 && p > 0) {
    rate += ` -> ${rateText(p)} (${percentText(p)})`;
  }
  const tag = row.conditional ? "*" : "";
  const boost = row.boosts?.length ? ` [${row.boosts.join(", ")}]` : "";
  const via = row.path?.length ? ` (${row.path.join("/")})` : "";
  return `${rate}${tag} - ${row.name}${qty}${via}${boost}`;
}

function byRarity(a, b) {
  const pa = a.base ?? -1, pb = b.base ?? -1;
  return pb - pa || a.name.localeCompare(b.name);
}

/** Wrap a row line at spaces, indenting continuation lines; colour tags are kept on each piece. */
function wrapRow(text, limit = 58) {
  const plainLength = (value) => value.replace(/<[^>]*>/g, "").length;
  if (plainLength(text) <= limit) return [col(COLOURS.text, text)];
  const out = [];
  let line = "";
  for (const word of text.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && plainLength(candidate) > limit) { out.push(col(COLOURS.text, (out.length ? "   " : "") + line)); line = word; }
    else line = candidate;
  }
  if (line) out.push(col(COLOURS.text, (out.length ? "   " : "") + line));
  return out;
}

function wrap(text, colour = COLOURS.text) {
  const out = [];
  let line = "";
  for (const word of String(text).split(" ")) {
    if (line && line.length + 1 + word.length > WRAP) { out.push(col(colour, line)); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(col(colour, line));
  return out;
}

function reportLines(report) {
  const lines = [];
  const ids = report.ids?.length > 1 ? `ids ${report.ids[0]}-${report.ids[report.ids.length - 1]}` : `id ${report.id}`;
  const label = report.tables.length > 1 || (report.table.label && report.table.label !== "Drops")
    ? ` - ${report.table.label ?? ""}${report.tables.length > 1 ? ` (table ${report.tableIndex + 1}/${report.tables.length})` : ""}` : "";
  lines.push(col(COLOURS.text, `${ids}${label}`));
  if (report.rolls > 1) lines.push(...wrap(`Main table is rolled ${report.rolls} times per kill; rates below are per roll.`));

  const boostNotes = [];
  if (report.boss && report.rareMult > 1) boostNotes.push(`Boss rare multiplier x${report.rareMult} on boss uniques`);
  if (report.wellActive && report.boss) boostNotes.push("Well of Goodwill +10% boss drop rate is ON");
  if (report.weekendActive && report.boss) boostNotes.push("Weekend +10% boss drop rate is ON");
  if (report.rules.length && !(report.wellActive || report.weekendActive)) boostNotes.push("Drop-rate boosts active for you");
  for (const note of boostNotes) lines.push(...wrap(note, COLOURS.boost));
  if (report.boss && !report.wellActive) lines.push(...wrap("Well of Goodwill +10% boss drop rate: off", COLOURS.text));

  const section = (title, rows, colour = COLOURS.section) => {
    if (!rows.length) return;
    lines.push("");
    lines.push(col(colour, `${title} (${rows.length})`));
    for (const row of rows) lines.push(...wrapRow(rowLine(row)));
  };
  const guaranteed = report.rows.filter((row) => row.group === "guaranteed");
  const main = report.rows.filter((row) => row.group === "main" || (row.group === "conditional" && !row.conditional && !row.always)).sort(byRarity);
  const shared = report.rows.filter((row) => row.group === "shared").sort(byRarity);
  const tertiary = report.rows.filter((row) => row.group === "tertiary").sort(byRarity);
  const conditional = report.rows.filter((row) => row.group === "conditional" && (row.conditional || row.always)).sort(byRarity);
  section("Guaranteed drops", guaranteed);
  section("Main table", main);
  section("Shared tables", shared);
  section("Tertiary drops", tertiary);
  section("Conditional rewards", conditional);
  if (report.custom.length) {
    lines.push("");
    lines.push(col(COLOURS.custom, `Val's custom drops (${report.custom.length})`));
    for (const row of report.custom) {
      const rate = row.always ? "Always" : `${row.exact} (${percentText(row.probability)})`;
      lines.push(col(COLOURS.text, `${rate} - ${row.name}${row.quantity} (${row.itemId})`));
      lines.push(...wrap(`   ${row.note}`, COLOURS.custom));
    }
  }
  const dt2 = optional("../world/ValDt2AndBloodTorva.plugin");
  if (dt2?._test?.BOSSES?.some((boss) => normalise(boss.name) === normalise(report.name))) {
    lines.push("");
    lines.push(...wrap(`Blood Torva: the Ancient blood ornament kit is a ${dt2._test.REQUIRED_KC} KC unlock on all four DT2 bosses, not a drop.`, COLOURS.custom));
  }
  if (!report.rows.length && !report.custom.length) lines.push(col(COLOURS.text, "No drops recorded for this NPC."));
  if (conditional.length || report.rows.some((row) => row.conditional)) lines.push(...wrap("* conditional (quest, clue step, location or kill condition)."));
  if (report.tables.length > 1 && report.tableIndex === 0) {
    lines.push(...wrap(`This NPC has ${report.tables.length} tables (${report.tables.map((t) => t.label).join(", ")}); ::drops ${report.id} 2 shows the next.`));
  }
  if (lines.length > JOURNAL_LINE_COUNT) {
    lines.splice(JOURNAL_LINE_COUNT - 1, Infinity, col(COLOURS.text, "More rows than this scroll can display."));
  }
  return lines;
}

function usageLines() {
  return [
    col(COLOURS.section, "Usage: ::drops (npc name or id)"),
    "",
    ...wrap("Shows an NPC's live drop table: guaranteed, main, shared and tertiary drops with exact rates, plus Val's custom drops."),
    "",
    col(COLOURS.section, "Examples"),
    ...[
      "::drops zulrah",
      "::drops vorkath",
      "::drops abyssal demon",
      "::drops bandos   (General Graardor)",
      "::drops 2042     (by NPC id)",
      "::drops 415 2    (another table of that NPC)",
    ].map((text) => col(COLOURS.text, text)),
    "",
    ...wrap("Several matches? Reply ::drops (number) to pick one from the list."),
  ];
}

function plainText(line) {
  return String(line).replace(/<[^>]*>/g, "");
}

function show(player, title, lines) {
  const sender = player.getPacketSender?.();
  if (sender?.sendSubInterface && sender?.sendString && sender?.sendInterfaceScript) {
    try {
      sender.sendConfig?.(JOURNAL_LINES_VARP, lines.length);
      sender.sendSubInterface(FLOATER_OVERLAY, JOURNAL_GROUP, 0);
      sender.sendInterfaceFlagsRange?.(JOURNAL_CLOSE, -1, -1, 1 << 1);
      sender.sendInterfaceScript(JOURNAL_RESET_SCRIPT, []);
      sender.sendInterfaceDisplayState?.(JOURNAL_SWITCH, true);
      sender.sendInterfaceDisplayState?.(JOURNAL_BACK, true);
      sender.sendString(col(COLOURS.head, title), JOURNAL_TITLE);
      lines.forEach((line, index) => sender.sendString(line, (JOURNAL_GROUP << 16) | (JOURNAL_FIRST_LINE + index)));
      sender.sendInterfaceScript(JOURNAL_SCROLL_SCRIPT, [0, lines.length]);
      return "interface";
    } catch {
      // fall through to chat
    }
  }
  player.sendMessage?.(col(COLOURS.head, title));
  for (const line of lines.slice(0, 60)) player.sendMessage?.(line);
  if (lines.length > 60) player.sendMessage?.("... more rows not shown in chat.");
  return "chat";
}

function closeJournal({ player }) {
  player?.getPacketSender?.()?.closeSubInterface?.(FLOATER_OVERLAY);
}

// ---------------------------------------------------------------- command

function commandTail(event) {
  if (Array.isArray(event.parts) && event.parts.length) return event.parts.slice(1).join(" ").trim();
  return String(event.raw ?? "").replace(/^\S+\s*/, "").trim();
}

function command(event) {
  const { player } = event;
  if (!player || !isEnabled()) return false;
  const tail = commandTail(event);
  if (!tail) {
    show(player, "Drop Table Viewer", usageLines());
    return true;
  }
  // A bare number while a chooser is open picks from it.
  const pending = pendingChoice.get(player);
  if (/^\d+$/.test(tail) && pending && Date.now() - pending.at < CHOICE_TTL_MS) {
    const choice = pending.choices[Number(tail) - 1];
    if (choice) {
      pendingChoice.delete(player);
      showReport(player, choice, 0);
      return true;
    }
  }
  const [query, tableArg] = splitTableArg(tail);
  const result = resolve(query);
  if (result.kind === "none") {
    player.sendMessage(`No NPC with a drop table matches "${query}". Try ::drops for examples.`);
    return true;
  }
  if (result.kind === "notable") {
    player.sendMessage(`NPC ${result.id} has no drop table on this server.`);
    return true;
  }
  if (result.kind === "many" && tableArg > 0) {
    const numbered = /^(\d+)\s+\d$/.exec(tail);
    if (numbered) {
      const byId = resolve(numbered[1]);
      if (byId.kind === "one") {
        showReport(player, byId.choice, tableArg);
        return true;
      }
    }
  }
  if (result.kind === "many") {
    pendingChoice.set(player, { choices: result.choices, at: Date.now() });
    const lines = [col(COLOURS.text, `Several NPCs match "${query}". Pick one with ::drops (number):`), ""];
    result.choices.forEach((choice, index) => {
      const variants = choice.tables.length > 1 ? `, ${choice.tables.length} tables` : "";
      const label = choice.tables[0]?.label && choice.tables[0].label !== "Drops" ? ` - ${choice.tables[0].label}` : "";
      lines.push(col(COLOURS.section, `${index + 1}. ${choice.name}${label} (id ${choice.ids[0]}${variants})`));
    });
    if (result.total > result.choices.length) lines.push(...wrap(`${result.total - result.choices.length} more matches; type a more specific name.`));
    show(player, "Drop Table Viewer - pick an NPC", lines);
    return true;
  }
  pendingChoice.delete(player);
  showReport(player, result.choice, tableArg);
  return true;
}

/** "415 2" -> ["415", 1]; a trailing table number only counts after a numeric id or when >1 choices are not pending. */
function splitTableArg(tail) {
  const match = /^(.*\S)\s+(\d)$/.exec(tail);
  if (match && Number(match[2]) >= 1) return [match[1], Number(match[2]) - 1];
  return [tail, 0];
}

function showReport(player, choice, tableIndex = 0) {
  let report;
  try {
    report = buildReport(choice, player, tableIndex);
  } catch (error) {
    console.error("[ValDropTableViewer] failed to build report", error);
    player.sendMessage("Could not read that NPC's drop table right now.");
    return;
  }
  show(player, `Drops: ${report.name}`, reportLines(report));
}

module.exports = {
  name: "ValDropTableViewer",
  description: "Val: ::drops <npc name or id> shows an NPC's live drop table, rates and Val's custom drops.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Drop table viewer (::drops)",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "::drops <npc name or id> shows the NPC's live drop table with exact rates and Val's custom drops.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.registerCommand(COMMAND, command, pluginApi.core?.PlayerRights?.NONE, "Show an NPC's drop table (::drops <name or id>)");
    pluginApi.onInterfaceActionButton?.(JOURNAL_CLOSE, closeJournal);
  },
  SWITCH,
  _test: {
    SWITCH, isEnabled, resolve, buildReport, reportLines, usageLines, command, show, getCatalogue, ALIASES,
    resetCatalogue: () => { catalogue = null; }, plainText, splitTableArg, pendingChoice,
    JOURNAL_GROUP, JOURNAL_FIRST_LINE, JOURNAL_LINE_COUNT,
  },
};
