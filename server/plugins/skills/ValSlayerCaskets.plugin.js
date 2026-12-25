/**
 * Val (MAR-98): Slayer Caskets & Superior Slayer Boxes.
 *
 * - Slayer casket (custom item 50008): 1/100 drop on any non-superior on-task Slayer kill
 *   ("slayer:on-task-kill").
 * - Superior slayer box (custom item 50009): 1/1 (guaranteed) drop on killing any Superior slayer
 *   monster (names from data/slayer-superiors.json via onNpcDeath).
 * - Opening either awards Slayer points + noted supplies/cannonballs/coins, plus a bonus chance
 *   (3% casket / 12% superior box) at a Boss mystery box (50007) or rare Slayer unique.
 *
 * Switch "Val:slayerCaskets": unset in world.json; ON live outside node --test, OFF under node --test.
 */
const SUPERIORS_DATA = require("./data/slayer-superiors.json");
const State = require("./slayer/State.Slayer");

const SWITCH = "Val:slayerCaskets";
const SLAYER_CASKET_ID = 50008;
const SUPERIOR_BOX_ID = 50009;
const BOSS_MYSTERY_BOX_ID = 50007;
const SLAYER_CASKET_NAME = "Slayer casket";
const SUPERIOR_BOX_NAME = "Superior slayer box";
const CASKET_DROP_RATE = 100; // 1/100 on normal on-task Slayer kills
const SLAYER_POINTS_CAP = 131071; // 17-bit varbit max

const SUPERIOR_NAMES = new Set(
  Object.values(SUPERIORS_DATA.superiors || {}).map((n) => String(n).toLowerCase())
);

const CASKET_SUPPLIES = [
  { id: 2, name: "Steel cannonball", min: 150, max: 350, weight: 25 },
  { id: 30138, name: "Goading potion(4)", min: 4, max: 8, weight: 15 },
  { id: 12696, name: "Super combat potion(4)", min: 6, max: 12, weight: 15 },
  { id: 2435, name: "Prayer potion(4)", min: 10, max: 20, weight: 15 },
  { id: 3025, name: "Super restore(4)", min: 8, max: 15, weight: 10 },
  { id: 13442, name: "Anglerfish", min: 15, max: 30, weight: 10 },
  { id: 995, name: "Coins", min: 150000, max: 400000, weight: 10 },
];

const SUPERIOR_SUPPLIES = [
  { id: 2, name: "Steel cannonball", min: 400, max: 800, weight: 25 },
  { id: 30138, name: "Goading potion(4)", min: 8, max: 16, weight: 15 },
  { id: 12696, name: "Super combat potion(4)", min: 12, max: 24, weight: 15 },
  { id: 2435, name: "Prayer potion(4)", min: 20, max: 35, weight: 15 },
  { id: 3025, name: "Super restore(4)", min: 15, max: 25, weight: 10 },
  { id: 13442, name: "Anglerfish", min: 30, max: 50, weight: 10 },
  { id: 995, name: "Coins", min: 400000, max: 1000000, weight: 10 },
];

const RARE_SLAYER_UNIQUES = [
  { id: 4151, name: "Abyssal whip", broadcast: false },
  { id: 12002, name: "Occult necklace", broadcast: false },
  { id: 11840, name: "Dragon boots", broadcast: false },
  { id: 11235, name: "Dark bow", broadcast: false },
  { id: 20736, name: "Dust battlestaff", broadcast: false },
  { id: 12004, name: "Kraken tentacle", broadcast: false },
  { id: 13265, name: "Abyssal dagger", broadcast: false },
  { id: 20724, name: "Imbued heart", broadcast: true },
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

function isSuperiorName(name) {
  return SUPERIOR_NAMES.has(String(name || "").toLowerCase());
}

function npcNameOf(npc) {
  return String((npc?.getCurrentDefinition?.() ?? npc?.getDefinition?.())?.getName?.() ?? npc?.name ?? "");
}

function randInt(min, max, rng = Math.random) {
  return min + Math.floor(rng() * (max - min + 1));
}

function rollWeighted(table, rng = Math.random) {
  const total = table.reduce((s, e) => s + e.weight, 0);
  let r = rng() * total;
  for (const entry of table) {
    r -= entry.weight;
    if (r < 0) return entry;
  }
  return table[0];
}

function broadcast(msg) {
  try {
    api?.core?.World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(msg));
  } catch { /* test mock */ }
}

function deliverItem(player, itemId, amount) {
  const { Item } = api.core;
  const item = new Item(itemId, amount);
  const inv = player.getInventory();
  const isStackable = item.getDefinition?.()?.isStackable?.() ?? (itemId === 2 || itemId === 995 || itemId === 30138 || itemId === 12696 || itemId === 2435 || itemId === 3025 || itemId === 13442);
  const fits = inv.getFreeSlots() > 0 || (isStackable && inv.containsNumber?.(itemId));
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

function addSlayerPoints(player, delta) {
  const cur = State.varbit(player, "slayer_points") || 0;
  const next = Math.min(SLAYER_POINTS_CAP, cur + delta);
  State.setVarbit(player, "slayer_points", next);
  return next;
}

function handleOnTaskKill(event, rng = Math.random) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!isPlayer(player)) return false;
  if (isSuperiorName(event.npcName)) return false; // Superiors drop Superior slayer box instead
  if (Math.floor(rng() * CASKET_DROP_RATE) !== 0) return false;
  const where = deliverItem(player, SLAYER_CASKET_ID, 1);
  player.sendMessage(
    "<col=ef1020>[Slayer]</col> You found a <col=ff981f>Slayer casket</col>!" +
    (where === "bank" ? " (Sent to your bank.)" : "")
  );
  return true;
}

function handleNpcDeath(event) {
  if (!isEnabled()) return;
  const killer = event?.killer ?? event?.player;
  const npc = event?.npc;
  if (!isPlayer(killer) || !npc) return;
  const name = npcNameOf(npc);
  if (!isSuperiorName(name)) return;
  const where = deliverItem(killer, SUPERIOR_BOX_ID, 1);
  killer.sendMessage(
    "<col=ef1020>[Slayer]</col> The superior " + name + " dropped a <col=ff981f>Superior slayer box</col>!" +
    (where === "bank" ? " (Sent to your bank.)" : "")
  );
}

function consumeOne(player, slot, itemId) {
  const inv = player.getInventory();
  const items = inv.getItems();
  const resolved = Number.isInteger(slot) && items[slot]?.getId?.() === itemId
    ? slot
    : items.findIndex((it) => it?.getId?.() === itemId);
  if (resolved < 0) return false;
  if (typeof inv.deleteAtSlot === "function") inv.deleteAtSlot(resolved, 1);
  else inv.delete(itemId, 1);
  try { inv.refreshItems(); } catch { /* mock */ }
  return true;
}

function openContainer(event, isSuperior, rng = Math.random) {
  if (!isEnabled()) return false;
  const player = event?.player;
  if (!isPlayer(player)) return false;
  if (!event._openSingle && api) {
    const req = { event, handled: false };
    api.emitCustomEvent("val-open-all:before-open", req);
    if (req.handled) return true;
  }
  const containerId = isSuperior ? SUPERIOR_BOX_ID : SLAYER_CASKET_ID;
  if (!consumeOne(player, event.slot, containerId)) return false;

  const pts = isSuperior ? randInt(30, 60, rng) : randInt(10, 25, rng);
  addSlayerPoints(player, pts);

  const table = isSuperior ? SUPERIOR_SUPPLIES : CASKET_SUPPLIES;
  const rolls = isSuperior ? 2 : 1;
  const lootSummary = [];
  for (let i = 0; i < rolls; i++) {
    const entry = rollWeighted(table, rng);
    const amt = randInt(entry.min, entry.max, rng);
    deliverItem(player, entry.id, amt);
    lootSummary.push(amt.toLocaleString() + "x " + entry.name);
  }

  let bonusPrize = null;
  const bonusChance = isSuperior ? 0.12 : 0.03;
  if (rng() < bonusChance) {
    const boxCut = isSuperior ? 0.40 : 0.35;
    if (rng() < boxCut) {
      deliverItem(player, BOSS_MYSTERY_BOX_ID, 1);
      bonusPrize = { id: BOSS_MYSTERY_BOX_ID, name: "Boss mystery box", broadcast: true };
    } else {
      const unique = RARE_SLAYER_UNIQUES[Math.floor(rng() * RARE_SLAYER_UNIQUES.length)];
      deliverItem(player, unique.id, 1);
      bonusPrize = unique;
    }
    lootSummary.push("1x " + bonusPrize.name);
    if (bonusPrize.broadcast) {
      const label = isSuperior ? "Superior slayer box" : "Slayer casket";
      broadcast("<col=ef1020>[News] " + (player.getUsername?.() ?? "A player") + " opened a " + label + " and received a " + bonusPrize.name + "!</col>");
    }
  }

  const label = isSuperior ? "Superior slayer box" : "Slayer casket";
  player.sendMessage(
    "<col=006600>[" + label + "]</col> Received <col=ff981f>+" + pts + " Slayer points</col> and " + lootSummary.join(", ") + "."
  );
  api?.emitCustomEvent?.("persistence:save", { player, reason: "slayer-casket" });
  return { points: pts, lootSummary, bonusPrize };
}

module.exports = {
  name: "ValSlayerCaskets",
  description: "Slayer Caskets (1/100 on-task) and Superior Slayer Boxes (guaranteed on superior slayer kills).",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Slayer Caskets & Superior Slayer Boxes",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds 1/100 Slayer casket drops on-task and guaranteed Superior slayer boxes from superior slayer monsters.",
    },
  },
  SWITCH,
  SLAYER_CASKET_ID,
  SUPERIOR_BOX_ID,
  SLAYER_CASKET_NAME,
  SUPERIOR_BOX_NAME,
  BOSS_MYSTERY_BOX_ID,
  CASKET_DROP_RATE,
  SUPERIOR_NAMES,
  CASKET_SUPPLIES,
  SUPERIOR_SUPPLIES,
  RARE_SLAYER_UNIQUES,
  isEnabled,
  isSuperiorName,
  handleOnTaskKill,
  handleNpcDeath,
  openContainer,
  register(pluginApi) {
    api = pluginApi;
    State.init(pluginApi);
    api.onCustomEvent("slayer:on-task-kill", (ev) => handleOnTaskKill(ev));
    api.onNpcDeath(handleNpcDeath);
    // onItemAction(itemName, { Option: handler }): matched by exact cache item name + inventory option.
    api.onItemAction(SLAYER_CASKET_NAME, { Open: (ev) => openContainer(ev, false) !== false });
    api.onItemAction(SUPERIOR_BOX_NAME, { Open: (ev) => openContainer(ev, true) !== false });
  },
};
