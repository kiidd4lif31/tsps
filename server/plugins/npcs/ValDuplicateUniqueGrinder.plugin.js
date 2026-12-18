/**
 * Val (MAR-97): Duplicate Unique Grinder (Item Sink).
 *
 * Players trade in duplicate tradeable boss uniques for Grinder Points, and redeem 250 points for a
 * tradeable Boss mystery box (custom item 50007).
 *
 * Access:
 * - Custom NPC 50006 ("Unique Grinder") at Edgeville home (3099, 3506, 0), beside the Endgame Armour
 *   Merchant (3098, 3506): Talk-to / Exchange opens the grinder menu, or use an eligible item directly
 *   on the NPC to grind it.
 * - Command ::grinder (::grinder, ::grinder grind [itemId], ::grinder buy [qty], ::grinder list).
 *
 * Switch "Val:duplicateUniqueGrinder" follows Val's live-server pattern: unset = ON on live server
 * outside node --test, OFF under node --test unless enabled explicitly.
 *
 * Excludes all untradeables and all items sold in coin shops so players cannot buy-and-grind loops.
 */
const SWITCH = "Val:duplicateUniqueGrinder";
const NPC_ID = 50006;
const NPC_NAME = "Unique Grinder";
const BOSS_MYSTERY_BOX_ID = 50007;
const BOX_COST = 250;
const POINTS_ATTRIBUTE = "val:grinderPoints";

/** Curated tradeable boss uniques -> Grinder Points (all excluded from coin shops). */
const GRINDABLE_UNIQUES = new Map([
  // Tier 1: 35 pts (common boss / slayer uniques)
  [11818, { name: "Godsword shard 1", points: 35 }],
  [11820, { name: "Godsword shard 2", points: 35 }],
  [11822, { name: "Godsword shard 3", points: 35 }],
  [11836, { name: "Bandos boots", points: 35 }],
  [12004, { name: "Kraken tentacle", points: 35 }],
  [11908, { name: "Uncharged trident", points: 35 }],
  [12936, { name: "Jar of Swamp", points: 35 }],
  [12829, { name: "Spirit shield", points: 35 }],
  [22988, { name: "Hydra tail", points: 35 }],
  [21730, { name: "Black tourmaline core", points: 35 }],

  // Tier 2: 65 pts (mid boss uniques)
  [12833, { name: "Holy elixir", points: 65 }],
  [13227, { name: "Eternal crystal", points: 65 }],
  [13229, { name: "Pegasian crystal", points: 65 }],
  [13233, { name: "Smouldering stone", points: 65 }],
  [12922, { name: "Tanzanite fang", points: 65 }],
  [12932, { name: "Magic fang", points: 65 }],
  [12927, { name: "Serpentine visage", points: 65 }],
  [11812, { name: "Bandos hilt", points: 65 }],
  [11816, { name: "Zamorak hilt", points: 65 }],
  [22983, { name: "Hydra leather", points: 65 }],
  [28276, { name: "Chromium ingot", points: 65 }],
  [11286, { name: "Draconic visage", points: 65 }],
  [21637, { name: "Wyvern visage", points: 65 }],
  [27614, { name: "Venator shard", points: 65 }],

  // Tier 3: 110 pts (high boss uniques)
  [11810, { name: "Armadyl hilt", points: 110 }],
  [11814, { name: "Saradomin hilt", points: 110 }],
  [11826, { name: "Armadyl helmet", points: 110 }],
  [11828, { name: "Armadyl chestplate", points: 110 }],
  [11830, { name: "Armadyl chainskirt", points: 110 }],
  [13231, { name: "Primordial crystal", points: 110 }],
  [19529, { name: "Zenyte shard", points: 110 }],
  [22006, { name: "Skeletal visage", points: 110 }],
  [29580, { name: "Tormented synapse", points: 110 }],
  [27667, { name: "Claws of Callisto", points: 110 }],
  [27670, { name: "Fangs of Venenatis", points: 110 }],
  [27673, { name: "Skull of Vet'ion", points: 110 }],

  // Tier 4: 180 pts (rare endgame uniques)
  [22966, { name: "Hydra's claw", points: 180 }],
  [26370, { name: "Ancient hilt", points: 180 }],
  [26372, { name: "Nihil horn", points: 180 }],
  [29801, { name: "Amulet of rancour", points: 180 }],
  [12823, { name: "Spectral sigil", points: 180 }],
  [12827, { name: "Arcane sigil", points: 180 }],
  [24511, { name: "Harmonised orb", points: 180 }],
  [24514, { name: "Volatile orb", points: 180 }],
  [24517, { name: "Eldritch orb", points: 180 }],

  // Tier 5: 250 pts (mega-rare sigil -> 1 full Boss mystery box)
  [12819, { name: "Elysian sigil", points: 250 }],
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

function getPoints(player) {
  const raw = Number(player?.getAttribute?.(POINTS_ATTRIBUTE) ?? 0);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

function setPoints(player, points) {
  const clamped = Math.max(0, Math.floor(Number(points) || 0));
  player.setAttribute(POINTS_ATTRIBUTE, clamped);
  api?.emitCustomEvent?.("persistence:save", { player, reason: "unique-grinder" });
  return clamped;
}

function isTradeable(itemId) {
  try {
    const cacheDef = api?.core?.CacheDefinitions?.getItem?.(itemId);
    if (cacheDef && cacheDef.isTradable === false) return false;
    const itemDef = api?.core?.ItemDefinition?.forId?.(itemId);
    if (itemDef && typeof itemDef.isTradeable === "function" && !itemDef.isTradeable()) return false;
  } catch { /* fall through */ }
  return true;
}

function getGrindInfo(itemId) {
  const id = Number(itemId);
  const entry = GRINDABLE_UNIQUES.get(id);
  if (!entry) return null;
  if (!isTradeable(id)) return null;
  return { id, ...entry };
}

function refreshInventory(player) {
  try { player.getInventory().refreshItems(); } catch { /* mock inventory */ }
}

function deleteOneFromSlot(player, slot, itemId) {
  const inv = player.getInventory();
  if (typeof inv.deleteAtSlot === "function") inv.deleteAtSlot(slot, 1);
  else inv.delete(itemId, 1);
}

function grindSlot(player, slot, itemId) {
  const info = getGrindInfo(itemId);
  if (!info) {
    player.sendMessage("That item cannot be ground into Grinder Points.");
    return { ground: 0, points: 0 };
  }
  const inv = player.getInventory();
  const items = inv.getItems();
  const resolvedSlot = Number.isInteger(slot) && items[slot]?.getId?.() === info.id
    ? slot
    : items.findIndex((it) => it?.getId?.() === info.id);
  if (resolvedSlot < 0) {
    player.sendMessage("You do not have a " + info.name + " in your inventory.");
    return { ground: 0, points: 0 };
  }
  deleteOneFromSlot(player, resolvedSlot, info.id);
  refreshInventory(player);
  const total = setPoints(player, getPoints(player) + info.points);
  player.sendMessage(
    "<col=006600>[Unique Grinder]</col> Ground 1x " + info.name + " for <col=ff981f>" + info.points +
    " pts</col>. Total: <col=ff981f>" + total + " pts</col> (Boss mystery box: " + BOX_COST + " pts)."
  );
  return { ground: 1, points: info.points, total };
}

function grindAllInInventory(player) {
  const inv = player.getInventory();
  const items = inv.getItems();
  let count = 0;
  let earned = 0;
  const slotsToRemove = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const id = it.getId?.() ?? -1;
    const info = getGrindInfo(id);
    if (!info) continue;
    const amt = Math.max(1, it.getAmount?.() ?? 1);
    slotsToRemove.push({ slot: i, id, amt, points: info.points });
    count += amt;
    earned += info.points * amt;
  }
  if (count === 0) {
    player.sendMessage("[Unique Grinder] You have no eligible duplicate boss uniques in your inventory.");
    return { ground: 0, points: 0, total: getPoints(player) };
  }
  for (const entry of slotsToRemove) {
    if (typeof inv.deleteAtSlot === "function") inv.deleteAtSlot(entry.slot, entry.amt);
    else inv.delete(entry.id, entry.amt);
  }
  refreshInventory(player);
  const total = setPoints(player, getPoints(player) + earned);
  player.sendMessage(
    "<col=006600>[Unique Grinder]</col> Ground " + count + " duplicate unique" + (count === 1 ? "" : "s") +
    " for <col=ff981f>" + earned + " pts</col>. Total: <col=ff981f>" + total + " pts</col>."
  );
  return { ground: count, points: earned, total };
}

function deliverBoxes(player, qty) {
  const { Item } = api.core;
  const inv = player.getInventory();
  let toInv = 0;
  let toBank = 0;
  for (let i = 0; i < qty; i++) {
    const item = new Item(BOSS_MYSTERY_BOX_ID, 1);
    if (inv.getFreeSlots() > 0) {
      inv.addItem(item);
      toInv++;
    } else {
      try {
        player.getBank(0).add(item, false);
        toBank++;
      } catch {
        inv.forceAdd(player, item);
        toInv++;
      }
    }
  }
  if (toInv > 0) refreshInventory(player);
  return { toInv, toBank };
}

function buyBoxes(player, rawQty = 1) {
  const qty = Math.floor(Number(rawQty));
  if (!Number.isFinite(qty) || qty < 1) {
    player.sendMessage("[Unique Grinder] Enter a valid quantity (at least 1).");
    return { bought: 0, remaining: getPoints(player) };
  }
  const current = getPoints(player);
  const cost = qty * BOX_COST;
  if (current < cost) {
    player.sendMessage(
      "[Unique Grinder] You need " + cost + " pts for " + qty + " Boss mystery box" + (qty === 1 ? "" : "es") +
      " (you have " + current + " pts)."
    );
    return { bought: 0, remaining: current };
  }
  const remaining = setPoints(player, current - cost);
  const { toBank } = deliverBoxes(player, qty);
  player.sendMessage(
    "<col=ef1020>[Unique Grinder]</col> Purchased " + qty + "x Boss mystery box for " + cost + " pts! " +
    "Remaining: " + remaining + " pts." +
    (toBank > 0 ? " (" + toBank + " sent to your bank.)" : "")
  );
  return { bought: qty, remaining };
}

function sendStatus(player) {
  const pts = getPoints(player);
  const affordable = Math.floor(pts / BOX_COST);
  player.sendMessage(
    "<col=006600>[Unique Grinder]</col> Points: <col=ff981f>" + pts + "</col> | " +
    "Boss mystery box: <col=ff981f>" + BOX_COST + " pts</col> (can buy " + affordable + ")."
  );
  player.sendMessage(
    "Use ::grinder grind, ::grinder buy [qty], ::grinder list, or use an eligible unique on the Unique Grinder at Edgeville (3099, 3506)."
  );
}

function sendList(player) {
  player.sendMessage("<col=006600>[Unique Grinder — Point Tiers (" + GRINDABLE_UNIQUES.size + " items)]</col>");
  player.sendMessage("35 pts: Godsword shards, Bandos boots, Kraken tentacle, Uncharged trident, Jar of Swamp, Spirit shield, Hydra tail, Black tourmaline core.");
  player.sendMessage("65 pts: Zulrah fangs/visage, Bandos/Zamorak hilts, Cerb crystals (Eternal/Pegasian/Smouldering), Hydra leather, Visages, Venator shard, Chromium ingot.");
  player.sendMessage("110 pts: Armadyl armour/hilt, Saradomin hilt, Primordial crystal, Zenyte shard, Skeletal visage, Tormented synapse, Wildy boss pieces.");
  player.sendMessage("180 pts: Hydra's claw, Ancient hilt, Nihil horn, Amulet of rancour, Arcane/Spectral sigils, Nightmare orbs. 250 pts: Elysian sigil.");
}

function openMenu(event) {
  if (!isEnabled()) return false;
  const player = event.player;
  if (!player) return false;
  const pts = getPoints(player);
  api.sendMultiChatboxPrompt(
    player,
    "Unique Grinder (" + pts + " pts | Box: " + BOX_COST + " pts)",
    "Grind all eligible uniques in inventory", () => grindAllInInventory(player),
    "Buy 1x Boss mystery box (" + BOX_COST + " pts)", () => buyBoxes(player, 1),
    "View point tiers", () => sendList(player),
    "Cancel", () => {}
  );
  return true;
}

function onUseItemOnNpc(event) {
  if (!isEnabled()) return false;
  // PluginItemOnNpcEvent carries `target` (the NPC) and `npcId`, never `npc`.
  const target = event?.target ?? event?.npc;
  const npcId = event?.npcId ?? target?.getId?.();
  const npcName = (event?.definition ?? target?.getCurrentDefinition?.(event?.player) ?? target?.getDefinition?.())?.getName?.();
  if (npcId !== NPC_ID && npcName !== NPC_NAME) return false;
  const itemId = event?.item?.getId?.() ?? event?.itemId;
  grindSlot(event.player, event.slot, itemId);
  event.handled = true;
  return true;
}

module.exports = {
  name: "ValDuplicateUniqueGrinder",
  description: "Duplicate Unique Grinder item sink: trade duplicate boss uniques for points to buy Boss mystery boxes.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Duplicate Unique Grinder",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Enables the Unique Grinder NPC (50006) at Edgeville (3099, 3506) and ::grinder command.",
    },
  },
  // Exported for targeted tests
  SWITCH,
  NPC_ID,
  NPC_NAME,
  BOSS_MYSTERY_BOX_ID,
  BOX_COST,
  POINTS_ATTRIBUTE,
  GRINDABLE_UNIQUES,
  isEnabled,
  getPoints,
  getGrindInfo,
  grindSlot,
  grindAllInInventory,
  buyBoxes,
  register(pluginApi) {
    api = pluginApi;
    api.persistAttribute(POINTS_ATTRIBUTE, 0);
    // onNpcInteraction(npcName, { Option: handler }): matched by exact NPC name + option label.
    api.onNpcInteraction(NPC_NAME, { "Talk-to": openMenu, Exchange: openMenu });
    api.onItemOnNpc(onUseItemOnNpc);
    api.registerCommand("grinder", ({ player, parts }) => {
      if (!isEnabled()) {
        player.sendMessage("The Unique Grinder is currently disabled.");
        return;
      }
      const sub = (parts[1] || "").toLowerCase();
      if (!sub || sub === "status" || sub === "points") {
        sendStatus(player);
      } else if (sub === "grind") {
        if (parts[2]) {
          grindSlot(player, undefined, Number(parts[2]));
        } else {
          grindAllInInventory(player);
        }
      } else if (sub === "buy") {
        buyBoxes(player, parts[2] ? Number(parts[2]) : 1);
      } else if (sub === "list") {
        sendList(player);
      } else {
        sendStatus(player);
      }
    }, undefined, "Trade duplicate boss uniques for Grinder Points and Boss mystery boxes");
  },
};
