/**
 * Val (MAR-99): Collection Log Milestones.
 *
 * Automatically rewards players at 25, 50, 100, and 250 unique Collection Log slots with scaling
 * Boss mystery boxes (50007), coins, a server-wide broadcast, and an unlockable loyalty title
 * (loyalty:title). Each milestone pays out once (persisted in val:clogMilestonesClaimed).
 *
 * Command: ::milestones (progress + rewards) and ::milestones title <25|50|100|250>.
 * Switch "Val:collectionLogMilestones": unset in world.json; ON live outside node --test, OFF under node --test.
 */
const SWITCH = "Val:collectionLogMilestones";
const CLAIMED_ATTRIBUTE = "val:clogMilestonesClaimed";
const LOYALTY_TITLE_ATTRIBUTE = "loyalty:title";
const BOSS_MYSTERY_BOX_ID = 50007;
const COINS_ID = 995;

const MILESTONES = [
  { count: 25, boxes: 1, coins: 1_000_000, title: "@yel@Collector", titlePlain: "Collector" },
  { count: 50, boxes: 2, coins: 2_500_000, title: "@cya@Log Hunter", titlePlain: "Log Hunter" },
  { count: 100, boxes: 4, coins: 5_000_000, title: "@mag@Completionist", titlePlain: "Completionist" },
  { count: 250, boxes: 8, coins: 15_000_000, title: "@red@Grand Collector", titlePlain: "Grand Collector" },
];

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

function getClaimed(player) {
  const raw = player?.getAttribute?.(CLAIMED_ATTRIBUTE);
  if (!Array.isArray(raw)) return [];
  return raw.map(Number).filter((n) => Number.isFinite(n));
}

function getUniqueCount(player) {
  const query = { player, count: null };
  api?.emitCustomEvent?.("collection-log:slots", query);
  if (Number.isFinite(query.count)) return Math.max(0, Math.floor(query.count));
  // Fallback if CollectionLog plugin isn't loaded in an isolated test
  const rawItems = player?.getAttribute?.("clog.items");
  if (rawItems && typeof rawItems === "object") {
    return Object.values(rawItems).filter((v) => Number(v) > 0).length;
  }
  return 0;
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
  let toBank = 0;
  for (let i = 0; i < amount; i++) {
    const item = new Item(itemId, 1);
    if (inv.getFreeSlots() > 0) {
      inv.addItem(item);
    } else {
      try {
        player.getBank(0).add(item, false);
        toBank++;
      } catch {
        inv.forceAdd(player, item);
      }
    }
  }
  try { inv.refreshItems(); } catch { /* mock */ }
  return toBank > 0 ? "bank" : "inventory";
}

function checkMilestones(player) {
  if (!isEnabled() || !isPlayer(player)) return [];
  const uniques = getUniqueCount(player);
  const claimed = new Set(getClaimed(player));
  const newlyAwarded = [];

  for (const m of MILESTONES) {
    if (uniques < m.count || claimed.has(m.count)) continue;
    claimed.add(m.count);
    newlyAwarded.push(m);
  }
  if (newlyAwarded.length === 0) return [];

  player.setAttribute(CLAIMED_ATTRIBUTE, [...claimed].sort((a, b) => a - b));

  for (const m of newlyAwarded) {
    const boxWhere = deliverItem(player, BOSS_MYSTERY_BOX_ID, m.boxes);
    deliverItem(player, COINS_ID, m.coins);
    player.setAttribute(LOYALTY_TITLE_ATTRIBUTE, m.title);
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

  api?.emitCustomEvent?.("persistence:save", { player, reason: "clog-milestones" });
  return newlyAwarded;
}

function sendStatus(player) {
  const uniques = getUniqueCount(player);
  const claimed = new Set(getClaimed(player));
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

function equipTitle(player, rawTier) {
  const tier = Number(rawTier);
  const m = MILESTONES.find((x) => x.count === tier);
  if (!m) {
    player.sendMessage("Usage: ::milestones title <25|50|100|250>");
    return false;
  }
  const claimed = new Set(getClaimed(player));
  if (!claimed.has(m.count)) {
    player.sendMessage("You have not unlocked the " + m.count + "-unique Collection Log milestone yet.");
    return false;
  }
  player.setAttribute(LOYALTY_TITLE_ATTRIBUTE, m.title);
  player.sendMessage("<col=006600>[Collection Log Milestones]</col> Equipped title: '" + m.titlePlain + "'.");
  return true;
}

module.exports = {
  name: "ValCollectionLogMilestones",
  description: "Automatic Collection Log milestone rewards at 25, 50, 100, and 250 unique slots.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Collection Log Milestones",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Awards Boss mystery boxes, coins, broadcasts, and titles at 25, 50, 100, and 250 unique Collection Log entries.",
    },
  },
  SWITCH,
  CLAIMED_ATTRIBUTE,
  LOYALTY_TITLE_ATTRIBUTE,
  BOSS_MYSTERY_BOX_ID,
  COINS_ID,
  MILESTONES,
  isEnabled,
  getClaimed,
  getUniqueCount,
  checkMilestones,
  equipTitle,
  register(pluginApi) {
    api = pluginApi;
    api.persistAttribute(CLAIMED_ATTRIBUTE, []);
    api.onCustomEvent("collection-log:slot-filled", (ev) => checkMilestones(ev?.player));
    api.onCustomEvent("collection-log:new-item", (ev) => checkMilestones(ev?.player));
    api.onPlayerLogin(({ player }) => checkMilestones(player));
    api.registerCommand("milestones", ({ player, parts }) => {
      if (!isEnabled()) {
        player.sendMessage("Collection Log milestones are currently disabled.");
        return;
      }
      if ((parts[1] || "").toLowerCase() === "title") {
        equipTitle(player, parts[2]);
      } else {
        checkMilestones(player);
        sendStatus(player);
      }
    }, undefined, "View Collection Log milestone progress and titles");
  },
};
