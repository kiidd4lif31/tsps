/**
 * Val (MAR-100): Daily PvM & Slayer Bounties.
 *
 * Players receive 3 rotating daily challenges (1 Boss bounty, 1 Slayer bounty, 1 Monster-type bounty)
 * that reset at 00:00 server local day (YYYY-MM-DD). Progress persists in val:dailyBounties.
 * - Each completed bounty pays its coin reward (400k-900k gp).
 * - Completing all 3 bounties awards 1x Boss mystery box (50007) + 1,000,000 gp bonus + broadcast.
 * - Command: ::bounties
 *
 * Switch "Val:dailyBounties": unset in world.json; ON live outside node --test, OFF under node --test.
 */
const SWITCH = "Val:dailyBounties";
const STATE_ATTRIBUTE = "val:dailyBounties";
const BOSS_MYSTERY_BOX_ID = 50007;
const COINS_ID = 995;
const ALL_COMPLETE_COINS = 1_000_000;
const ALL_COMPLETE_BOXES = 1;

const BOSS_NAMES = [
  "general graardor", "kree'arra", "commander zilyana", "k'ril tsutsaroth", "nex",
  "zulrah", "vorkath", "cerberus", "kraken", "thermonuclear smoke devil", "abyssal sire",
  "alchemical hydra", "dusk", "dawn", "araxxor", "corporeal beast", "kalphite queen",
  "king black dragon", "giant mole", "dagannoth rex", "dagannoth prime", "dagannoth supreme",
  "callisto", "artio", "venenatis", "spindel", "vet'ion", "calvar'ion", "scorpia",
  "chaos elemental", "chaos fanatic", "crazy archaeologist", "sarachnis", "skotizo",
  "phantom muspah", "vardorvis", "duke sucellus", "the leviathan", "the whisperer",
  "nightmare", "phosani's nightmare", "scurrius", "hueycoatl", "amoxliatl", "yama",
];

const GWD_NAMES = ["general graardor", "kree'arra", "commander zilyana", "k'ril tsutsaroth", "nex"];
const SLAYER_BOSS_NAMES = ["cerberus", "kraken", "thermonuclear smoke devil", "abyssal sire", "alchemical hydra", "dusk", "dawn", "araxxor"];
const WILDY_BOSS_NAMES = ["callisto", "artio", "venenatis", "spindel", "vet'ion", "calvar'ion", "scorpia", "chaos elemental", "chaos fanatic", "crazy archaeologist", "king black dragon"];

function nameIncludesAny(name, list) {
  const lower = String(name || "").toLowerCase();
  return list.some((k) => lower.includes(k));
}

const POOL_BOSS = [
  { id: "boss-any-10", label: "Kill 10 Bosses (any boss)", target: 10, coins: 500_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, BOSS_NAMES) },
  { id: "boss-gwd-8", label: "Kill 8 God Wars Dungeon Bosses", target: 8, coins: 750_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, GWD_NAMES) },
  { id: "boss-zulrah-vorkath-8", label: "Kill 8 Zulrah or Vorkath", target: 8, coins: 750_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, ["zulrah", "vorkath"]) },
  { id: "boss-slayer-10", label: "Kill 10 Slayer Bosses", target: 10, coins: 750_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, SLAYER_BOSS_NAMES) },
  { id: "boss-wildy-8", label: "Kill 8 Wilderness Bosses", target: 8, coins: 750_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, WILDY_BOSS_NAMES) },
];

const POOL_SLAYER = [
  { id: "slayer-tasks-2", label: "Complete 2 Slayer Tasks", target: 2, coins: 600_000, kind: "slayer-task" },
  { id: "slayer-tasks-3", label: "Complete 3 Slayer Tasks", target: 3, coins: 900_000, kind: "slayer-task" },
  { id: "slayer-kills-75", label: "Slay 75 Monsters on a Slayer Task", target: 75, coins: 600_000, kind: "slayer-kill" },
  { id: "slayer-kills-120", label: "Slay 120 Monsters on a Slayer Task", target: 120, coins: 900_000, kind: "slayer-kill" },
];

const POOL_MONSTER = [
  { id: "mob-dragons-25", label: "Kill 25 Dragons or Wyverns", target: 25, coins: 450_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, ["dragon", "wyvern", "vorkath"]) },
  { id: "mob-demons-35", label: "Kill 35 Demons", target: 35, coins: 450_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, ["demon", "bloodveld", "nechryael", "cerberus", "k'ril", "abyssal sire", "skotizo"]) },
  { id: "mob-undead-35", label: "Kill 35 Undead Monsters", target: 35, coins: 450_000, kind: "npc-kill", match: (n) => nameIncludesAny(n, ["skeleton", "zombie", "ghost", "ankou", "revenant", "aberrant spectre", "banshee", "mummy", "vorkath", "vet'ion", "calvar'ion", "dharok", "ahrim", "guthan", "karil", "torag", "verac"]) },
  { id: "mob-any-50", label: "Kill 50 Monsters (any NPC)", target: 50, coins: 400_000, kind: "npc-kill", match: (n) => Boolean(n && String(n).trim().length > 0) },
];

const ALL_POOLS = [POOL_BOSS, POOL_SLAYER, POOL_MONSTER];

let api = null;
let nowFn = () => Date.now();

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

/** Local server calendar day key (YYYY-MM-DD), rolling over at 00:00 server time. */
function dayKey(ms = nowFn()) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

function hashDay(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic 3 daily bounties for the given YYYY-MM-DD server day. */
function bountiesForDay(key = dayKey()) {
  const h = hashDay(key);
  return [
    POOL_BOSS[h % POOL_BOSS.length],
    POOL_SLAYER[Math.floor(h / 7) % POOL_SLAYER.length],
    POOL_MONSTER[Math.floor(h / 31) % POOL_MONSTER.length],
  ];
}

function ensureState(player, ms = nowFn()) {
  const today = dayKey(ms);
  const raw = player.getAttribute(STATE_ATTRIBUTE);
  if (raw && typeof raw === "object" && raw.day === today) {
    return {
      day: today,
      progress: { ...(raw.progress || {}) },
      completed: Array.isArray(raw.completed) ? [...raw.completed] : [],
      allBonusClaimed: Boolean(raw.allBonusClaimed),
    };
  }
  const fresh = { day: today, progress: {}, completed: [], allBonusClaimed: false };
  player.setAttribute(STATE_ATTRIBUTE, fresh);
  return fresh;
}

function saveState(player, state) {
  player.setAttribute(STATE_ATTRIBUTE, state);
  api?.emitCustomEvent?.("persistence:save", { player, reason: "daily-bounties" });
}

function broadcast(msg) {
  try {
    api?.core?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(msg));
  } catch { /* test mock */ }
}

function deliverItem(player, itemId, amount) {
  const { Item } = api.core;
  const inv = player.getInventory();
  if (itemId === COINS_ID) {
    const item = new Item(COINS_ID, amount);
    const fits = inv.getFreeSlots() > 0 || inv.containsNumber?.(COINS_ID);
    if (fits) {
      inv.addItem(item);
      try { inv.refreshItems(); } catch { /* mock */ }
      return "inventory";
    }
    try {
      player.getBank(0).add(item, false);
      return "bank";
    } catch {
      inv.forceAdd(player, item);
      return "ground";
    }
  }
  for (let i = 0; i < amount; i++) {
    const item = new Item(itemId, 1);
    if (inv.getFreeSlots() > 0) inv.addItem(item);
    else {
      try { player.getBank(0).add(item, false); } catch { inv.forceAdd(player, item); }
    }
  }
  try { inv.refreshItems(); } catch { /* mock */ }
  return "inventory";
}

function advance(player, kind, npcName = "") {
  if (!isEnabled() || !isPlayer(player)) return false;
  const state = ensureState(player);
  const active = bountiesForDay(state.day);
  let changed = false;

  for (const b of active) {
    if (b.kind !== kind) continue;
    if (state.completed.includes(b.id)) continue;
    if (typeof b.match === "function" && !b.match(npcName)) continue;

    const next = Math.min(b.target, (Number(state.progress[b.id]) || 0) + 1);
    state.progress[b.id] = next;
    changed = true;

    if (next >= b.target) {
      state.completed.push(b.id);
      deliverItem(player, COINS_ID, b.coins);
      player.sendMessage(
        "<col=006600>[Daily Bounty Complete]</col> " + b.label + " — Reward: <col=ff981f>" +
        b.coins.toLocaleString() + " gp</col>! (" + state.completed.length + "/3)"
      );
    }
  }

  if (changed && !state.allBonusClaimed && active.every((b) => state.completed.includes(b.id))) {
    state.allBonusClaimed = true;
    deliverItem(player, BOSS_MYSTERY_BOX_ID, ALL_COMPLETE_BOXES);
    deliverItem(player, COINS_ID, ALL_COMPLETE_COINS);
    player.sendMessage(
      "<col=ef1020>[Daily Bounties Complete!]</col> All 3 daily bounties finished! Bonus: <col=ff981f>" +
      ALL_COMPLETE_BOXES + "x Boss mystery box</col> + <col=ff981f>" + ALL_COMPLETE_COINS.toLocaleString() + " gp</col>!"
    );
    broadcast(
      "<col=ef1020>[News] " + (player.getUsername?.() ?? "A player") +
      " completed all 3 Daily PvM & Slayer Bounties and earned a Boss mystery box!</col>"
    );
  }

  if (changed) saveState(player, state);
  return changed;
}

function sendBounties(player) {
  const state = ensureState(player);
  const active = bountiesForDay(state.day);
  player.sendMessage(
    "<col=006600>[Daily PvM & Slayer Bounties — " + state.day + "]</col> (" +
    state.completed.length + "/3 complete; resets 00:00 server time)"
  );
  for (let i = 0; i < active.length; i++) {
    const b = active[i];
    const done = state.completed.includes(b.id);
    const cur = Math.min(b.target, Number(state.progress[b.id]) || 0);
    const tag = done ? "<col=006600>[DONE]</col>" : "<col=ff981f>[" + cur + "/" + b.target + "]</col>";
    player.sendMessage((i + 1) + ". " + b.label + " " + tag + " — " + b.coins.toLocaleString() + " gp");
  }
  const bonusStatus = state.allBonusClaimed ? "<col=006600>[CLAIMED]</col>" : "<col=ff981f>[LOCKED]</col>";
  player.sendMessage(
    "All 3 complete bonus " + bonusStatus + ": 1x Boss mystery box + " + ALL_COMPLETE_COINS.toLocaleString() + " gp."
  );
}

function npcNameOf(npc) {
  return String((npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.())?.getName?.() ?? npc?.name ?? "");
}

module.exports = {
  name: "ValDailyBounties",
  description: "3 rotating Daily PvM & Slayer Bounties resetting at 00:00 server time, rewarding coins and a Boss mystery box.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Daily PvM & Slayer Bounties",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds 3 rotating daily PvM & Slayer challenges tracked via ::bounties.",
    },
  },
  SWITCH,
  STATE_ATTRIBUTE,
  BOSS_MYSTERY_BOX_ID,
  COINS_ID,
  ALL_COMPLETE_COINS,
  ALL_COMPLETE_BOXES,
  ALL_POOLS,
  isEnabled,
  dayKey,
  bountiesForDay,
  ensureState,
  advance,
  sendBounties,
  setNowProvider(fn) { nowFn = fn || (() => Date.now()); },
  register(pluginApi) {
    api = pluginApi;
    api.persistAttribute(STATE_ATTRIBUTE, null);
    api.onNpcDeath((ev) => {
      const killer = ev?.killer ?? ev?.player;
      if (killer && ev?.npc) advance(killer, "npc-kill", npcNameOf(ev.npc));
    });
    api.onCustomEvent("slayer:on-task-kill", (ev) => {
      if (ev?.player) advance(ev.player, "slayer-kill", ev.npcName || "");
    });
    api.onCustomEvent("slayer:task-completed", (ev) => {
      if (ev?.player) advance(ev.player, "slayer-task", "");
    });
    api.onPlayerLogin(({ player }) => {
      if (!isEnabled() || !isPlayer(player)) return;
      const state = ensureState(player);
      if (!state.allBonusClaimed) {
        player.sendMessage(
          "<col=006600>[Daily Bounties]</col> " + state.completed.length +
          "/3 daily bounties complete today. Type ::bounties to view."
        );
      }
    });
    api.registerCommand("bounties", ({ player }) => {
      if (!isEnabled()) {
        player.sendMessage("Daily PvM & Slayer Bounties are currently disabled.");
        return;
      }
      sendBounties(player);
    }, undefined, "View today's 3 Daily PvM & Slayer Bounties");
  },
};
