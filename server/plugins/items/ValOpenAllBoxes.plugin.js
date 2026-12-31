"use strict";

/**
 * Val (MAR-211): "Open all" for mystery boxes and clue reward caskets.
 *
 * Supported containers (9 total):
 *   - 50007: Boss mystery box (ValBossMysteryBox)
 *   - 50008: Slayer casket (ValSlayerCaskets)
 *   - 50009: Superior slayer box (ValSlayerCaskets)
 *   - 23245: Reward casket (beginner) (Rewards.BeginnerTreasureTrails)
 *   - 20546: Reward casket (easy) (Caskets.TreasureTrails)
 *   - 20545: Reward casket (medium) (Caskets.TreasureTrails)
 *   - 20544: Reward casket (hard) (Caskets.TreasureTrails)
 *   - 20543: Reward casket (elite) (Caskets.TreasureTrails)
 *   - 19836: Reward casket (master) (Caskets.TreasureTrails)
 *
 * Triggers:
 *   - Clicking "Open" when holding 2+ of any supported box/casket opens a crisp OptionDialogue:
 *     "Open 1 <Name>", "Open all (<N>x)", or "Cancel". (Holding 1 opens normally with no prompt.)
 *   - Command ::openall [type] opens all (up to MAX_OPEN_PER_ACTION = 100) directly with a single
 *     combined loot reveal.
 *
 * Safety & anti-dupe invariants:
 *   - Reuses each box/casket's exact live loot table, multipliers (including Val's 2x casket rares),
 *     Slayer point caps, collection log hooks, pet hooks, and rare broadcasts.
 *   - Pre-checks inventory + bank space BEFORE consuming each box/casket: overflow goes cleanly to
 *     bank, and if both inventory and bank are full, opening stops immediately with zero consumed
 *     boxes and zero lost items.
 *   - Capped at 100 per Open-All action so it can never lag a server tick.
 *
 * Switch "Val:openAllBoxes": unset in world.json; ON live outside node --test, OFF under node --test.
 */

const SWITCH = "Val:openAllBoxes";
const COMMAND = "openall";
const MAX_OPEN_PER_ACTION = 100;
const OPENING_ATTR = "val-open-all:opening";
const SLAYER_POINTS_CAP = 131071;

// Native journal interface (same as ValDropTableViewer) for combined loot reveal.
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

const CONTAINERS = Object.freeze([
  { id: 50007, key: "boss", kind: "boss-box", name: "Boss mystery box", aliases: ["boss", "mbox", "mystery", "mysterybox", "bossbox"] },
  { id: 50008, key: "slayer", kind: "slayer-casket", name: "Slayer casket", aliases: ["slayer", "slayercasket"] },
  { id: 50009, key: "superior", kind: "superior-box", name: "Superior slayer box", aliases: ["superior", "superiorbox", "superiorslayer"] },
  { id: 23245, key: "beginner", kind: "clue-beginner", tier: "beginner", name: "Reward casket (beginner)", aliases: ["beginner", "beg"] },
  { id: 20546, key: "easy", kind: "clue-tier", tier: "easy", name: "Reward casket (easy)", aliases: ["easy"] },
  { id: 20545, key: "medium", kind: "clue-tier", tier: "medium", name: "Reward casket (medium)", aliases: ["medium", "med"] },
  { id: 20544, key: "hard", kind: "clue-tier", tier: "hard", name: "Reward casket (hard)", aliases: ["hard"] },
  { id: 20543, key: "elite", kind: "clue-tier", tier: "elite", name: "Reward casket (elite)", aliases: ["elite"] },
  { id: 19836, key: "master", kind: "clue-tier", tier: "master", name: "Reward casket (master)", aliases: ["master"] },
]);

const BY_ID = new Map(CONTAINERS.map((c) => [c.id, c]));
const BY_NAME = new Map(CONTAINERS.map((c) => [c.name, c]));

let api = null;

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

function core() {
  return api?.core ?? {};
}

function itemDef(itemId) {
  try {
    return core().ItemDefinition?.forId?.(itemId) ?? null;
  } catch {
    return null;
  }
}

function itemName(itemId, fallback) {
  const name = itemDef(itemId)?.getName?.();
  return name && name !== "null" ? String(name) : (fallback ?? `Item ${itemId}`);
}

function isStackableId(itemId) {
  const def = itemDef(itemId);
  if (def && typeof def.isStackable === "function") return Boolean(def.isStackable());
  return itemId === 995 || itemId === 2 || itemId === 30138 || itemId === 12696 || itemId === 2435 || itemId === 3025 || itemId === 13442;
}

function unnotedId(itemId) {
  const def = itemDef(itemId);
  if (def && def.isNoted?.() && typeof def.getUnnotedId === "function") {
    const u = def.getUnnotedId();
    if (Number.isInteger(u) && u > 0) return u;
  }
  if (def && def.isNoted?.() && typeof def.getNoteId === "function") {
    const u = def.getNoteId();
    if (Number.isInteger(u) && u > 0) return u;
  }
  return itemId;
}

function itemValue(itemId) {
  const def = itemDef(itemId);
  const ge = Number(def?.getGrandExchangeValue?.() ?? 0);
  if (ge > 0) return ge;
  return itemId === 995 ? 1 : Number(def?.getValue?.() ?? 0);
}

function broadcast(msg) {
  try {
    core().World?.getPlayers?.()?.forEach?.((p) => p?.sendMessage?.(msg));
  } catch { /* test mock */ }
}

function refreshInventory(player) {
  try { player.getInventory()?.refreshItems?.(); } catch { /* mock */ }
}

function countInInventory(player, itemId) {
  const items = player.getInventory?.()?.getItems?.() ?? [];
  let total = 0;
  for (const item of items) {
    if (item && item.getId?.() === itemId && item.getAmount?.() > 0) {
      total += item.getAmount();
    }
  }
  return total;
}

function findFirstSlot(player, itemId) {
  const items = player.getInventory?.()?.getItems?.() ?? [];
  return items.findIndex((item) => item && item.getId?.() === itemId && item.getAmount?.() > 0);
}

function consumingFreesSlot(player, itemId) {
  const items = player.getInventory?.()?.getItems?.() ?? [];
  const slot = items.findIndex((item) => item && item.getId?.() === itemId && item.getAmount?.() > 0);
  if (slot < 0) return false;
  return items[slot].getAmount() === 1;
}

function consumeOneFromInventory(player, itemId) {
  const inv = player.getInventory();
  const slot = findFirstSlot(player, itemId);
  if (slot < 0) return false;
  if (typeof inv.deleteAtSlot === "function") inv.deleteAtSlot(slot, 1);
  else inv.delete(itemId, 1);
  return true;
}

function bankContains(player, id) {
  const totalTabs = core().Bank?.TOTAL_BANK_TABS ?? 10;
  const searchTab = core().Bank?.BANK_SEARCH_TAB_INDEX ?? 10;
  for (let tab = 0; tab < totalTabs; tab++) {
    if (tab === searchTab) continue;
    const bank = player.getBank?.(tab);
    if (!bank) continue;
    if (typeof bank.contains === "function" && bank.contains(id)) return true;
    const items = bank.getItems?.() ?? [];
    if (items.some((it) => it && it.getId?.() === id && it.getAmount?.() > 0)) return true;
  }
  return false;
}

function bankFreeSlots(player) {
  const bank = player.getBank?.(0);
  if (!bank || typeof bank.getFreeSlots !== "function") return 0;
  return Math.max(0, Number(bank.getFreeSlots()) || 0);
}

/**
 * Dry-run check: verifies every item in `rewards` ({ creditId, amount, stackable }) can fit into
 * inventory OR bank without dropping anything on the floor.
 */
function canFitAll(player, rewards, freedInvSlot) {
  const inv = player.getInventory();
  let invFree = Math.max(0, Number(inv.getFreeSlots?.() ?? 0)) + (freedInvSlot ? 1 : 0);
  let bFree = bankFreeSlots(player);

  const invStacked = new Set();
  for (const it of inv.getItems?.() ?? []) {
    if (it && it.getId?.() > 0 && it.getAmount?.() > 0) invStacked.add(it.getId());
  }
  const bankStacked = new Set();

  for (const r of rewards) {
    const id = r.creditId;
    const amount = Math.max(1, Number(r.amount) || 1);
    const stackable = typeof r.stackable === "boolean" ? r.stackable : isStackableId(id);

    if (stackable) {
      if (invStacked.has(id)) continue;
      if (invFree > 0) {
        invFree -= 1;
        invStacked.add(id);
        continue;
      }
      const bankId = unnotedId(id);
      if (bankStacked.has(bankId) || bankContains(player, bankId)) {
        bankStacked.add(bankId);
        continue;
      }
      if (bFree > 0) {
        bFree -= 1;
        bankStacked.add(bankId);
        continue;
      }
      return false;
    }

    // Non-stackable: each unit takes 1 inventory slot, or all units collapse into 1 bank slot.
    let remaining = amount;
    if (invFree > 0) {
      const toInv = Math.min(invFree, remaining);
      invFree -= toInv;
      remaining -= toInv;
    }
    if (remaining > 0) {
      const bankId = unnotedId(id);
      if (bankStacked.has(bankId) || bankContains(player, bankId)) {
        bankStacked.add(bankId);
      } else if (bFree > 0) {
        bFree -= 1;
        bankStacked.add(bankId);
      } else {
        return false;
      }
    }
  }
  return true;
}

/**
 * Delivers one reward entry to inventory or bank (only called after canFitAll passed).
 * Returns { invCount, bankCount }.
 */
function deliverSafe(player, creditId, amount, stackable) {
  const { Item } = core();
  const inv = player.getInventory();
  const isStack = typeof stackable === "boolean" ? stackable : isStackableId(creditId);

  if (isStack) {
    const fitsInv = inv.getFreeSlots() > 0 || Boolean(inv.containsNumber?.(creditId));
    if (fitsInv) {
      inv.addItem(new Item(creditId, amount));
      return { invCount: amount, bankCount: 0 };
    }
    player.getBank(0).add(new Item(creditId, amount), false);
    return { invCount: 0, bankCount: amount };
  }

  let invCount = 0;
  let bankCount = 0;
  const free = Math.max(0, Number(inv.getFreeSlots?.() ?? 0));
  const toInv = Math.min(free, amount);
  for (let i = 0; i < toInv; i++) {
    inv.addItem(new Item(creditId, 1));
    invCount++;
  }
  const toBank = amount - toInv;
  if (toBank > 0) {
    player.getBank(0).add(new Item(creditId, toBank), false);
    bankCount += toBank;
  }
  return { invCount, bankCount };
}

function randInt(min, max, rng) {
  return min + Math.floor(rng() * (max - min + 1));
}

function rollWeighted(table, rng) {
  const total = table.reduce((s, e) => s + e.weight, 0);
  let r = rng() * total;
  for (const entry of table) {
    r -= entry.weight;
    if (r < 0) return entry;
  }
  return table[0];
}

function addSlayerPoints(player, delta) {
  const State = optional("../skills/slayer/State.Slayer");
  if (!State) return 0;
  try {
    const cur = State.varbit(player, "slayer_points") || 0;
    const next = Math.min(SLAYER_POINTS_CAP, cur + delta);
    State.setVarbit(player, "slayer_points", next);
    return next;
  } catch {
    return 0;
  }
}

function between([min, max], rng) {
  return min + Math.floor(rng() * (max - min + 1));
}

/**
 * Purely rolls ONE box/casket without mutating inventory, bank, or player attributes.
 * Returns { rewards: [{ itemId, creditId, amount, stackable, name, rare?, tier? }],
 *           slayerPoints?, clueTier?, clueCount?, pets?, mimic?, broadcasts: string[] }
 */
function rollOne(player, container, rng) {
  if (container.kind === "boss-box") {
    const bossPlugin = optional("./ValBossMysteryBox.plugin");
    if (!bossPlugin?._test?.rollPrize) throw new Error("Boss mystery box plugin unavailable");
    const prize = bossPlugin._test.rollPrize(rng);
    const name = itemName(prize.id, prize.name);
    const rare = prize.tier === "Rare" || prize.tier === "Mega-rare";
    const broadcasts = [];
    if (rare) {
      broadcasts.push(
        `<col=ef1020>[News] ${player.getUsername?.() ?? "A player"} opened a Boss mystery box and won a ${prize.tier.toLowerCase()} prize: ${name}!</col>`
      );
    }
    return {
      rewards: [{ itemId: prize.id, creditId: prize.id, amount: 1, stackable: isStackableId(prize.id), name, rare, tier: prize.tier }],
      broadcasts,
    };
  }

  if (container.kind === "slayer-casket" || container.kind === "superior-box") {
    const slayerPlugin = optional("../skills/ValSlayerCaskets.plugin");
    if (!slayerPlugin) throw new Error("Slayer casket plugin unavailable");
    const isSuperior = container.kind === "superior-box";
    const pts = isSuperior ? randInt(30, 60, rng) : randInt(10, 25, rng);
    const table = isSuperior ? slayerPlugin.SUPERIOR_SUPPLIES : slayerPlugin.CASKET_SUPPLIES;
    const rolls = isSuperior ? 2 : 1;
    const rewards = [];
    const broadcasts = [];

    for (let i = 0; i < rolls; i++) {
      const entry = rollWeighted(table, rng);
      const amt = randInt(entry.min, entry.max, rng);
      rewards.push({
        itemId: entry.id,
        creditId: entry.id,
        amount: amt,
        stackable: isStackableId(entry.id),
        name: entry.name,
        rare: false,
      });
    }

    const bonusChance = isSuperior ? 0.12 : 0.03;
    if (rng() < bonusChance) {
      const boxCut = isSuperior ? 0.40 : 0.35;
      let bonusPrize;
      if (rng() < boxCut) {
        bonusPrize = { id: slayerPlugin.BOSS_MYSTERY_BOX_ID, name: "Boss mystery box", broadcast: true };
      } else {
        const uniques = slayerPlugin.RARE_SLAYER_UNIQUES;
        bonusPrize = uniques[Math.floor(rng() * uniques.length)];
      }
      rewards.push({
        itemId: bonusPrize.id,
        creditId: bonusPrize.id,
        amount: 1,
        stackable: isStackableId(bonusPrize.id),
        name: bonusPrize.name,
        rare: true,
      });
      if (bonusPrize.broadcast) {
        broadcasts.push(
          `<col=ef1020>[News] ${player.getUsername?.() ?? "A player"} opened a ${container.name} and received a ${bonusPrize.name}!</col>`
        );
      }
    }

    return { rewards, slayerPoints: pts, broadcasts };
  }

  if (container.kind === "clue-beginner") {
    const BegRewards = optional("../treasuretrails/beginner/Rewards.BeginnerTreasureTrails");
    const BegRuntime = optional("../treasuretrails/beginner/Runtime.BeginnerTreasureTrails");
    if (!BegRewards || !BegRuntime) throw new Error("Beginner treasure trails unavailable");
    if (BegRewards.onEntrana?.(player)) {
      return { blockedReason: "You cannot open this on Entrana, the monks are watching you too closely." };
    }
    const completed = Number(player.getAttribute?.(BegRuntime.COMPLETED_ATTRIBUTE) ?? 0);
    const count = completed + 1;
    const [minimum, maximum] = BegRewards.TABLE.rolls;
    const rollsReq = { player, tier: "beginner", rolls: between([minimum, maximum], rng), minimum, maximum };
    api?.emitCustomEvent?.("treasure-trails:casket-rolls", rollsReq);
    const casketRolls = Number.isInteger(rollsReq.rolls) ? Math.max(minimum, Math.min(maximum, rollsReq.rolls)) : null;
    const request = {
      player,
      tier: "beginner",
      completed: count,
      milestones: BegRewards.TABLE.milestones,
      drops: BegRewards.roll(rng, BegRewards.uniqueEligible(player), casketRolls, player),
      handled: false,
      error: null,
    };
    api?.emitCustomEvent?.("treasure-trails:milestone-rewards", request);
    if (!request.handled || request.error) throw request.error ?? new Error("Beginner milestone service unavailable");
    const prepared = BegRewards.prepareDrops(request.drops);
    return {
      rewards: prepared.map((d) => ({
        itemId: d.itemId,
        creditId: d.creditId,
        amount: d.amount,
        stackable: d.stackable,
        name: itemName(d.itemId),
        rare: itemValue(d.itemId) >= 500000,
      })),
      clueTier: "beginner",
      clueCount: count,
      completedAttr: BegRuntime.COMPLETED_ATTRIBUTE,
      broadcasts: [],
    };
  }

  if (container.kind === "clue-tier") {
    const Caskets = optional("../treasuretrails/trails/Caskets.TreasureTrails");
    const Runtime = optional("../treasuretrails/trails/Runtime.TreasureTrails");
    const { TIERS } = optional("../treasuretrails/trails/Tiers.TreasureTrails") ?? {};
    const TABLES = optional("../../data/definitions/clue-caskets.json")?.tables;
    if (!Caskets || !Runtime || !TIERS || !TABLES) throw new Error("Treasure trails caskets unavailable");
    const tier = TIERS.find((t) => t.name === container.tier);
    if (!tier) throw new Error(`Unknown clue tier ${container.tier}`);

    const completed = Number(player.getAttribute?.(Runtime.completedAttribute(tier)) ?? 0);
    const count = completed + 1;
    let rolls = TABLES[tier.name] ? between(TABLES[tier.name].rolls, rng) : null;
    if (rolls != null) {
      const [minimum, maximum] = TABLES[tier.name].rolls;
      const rollsReq = { player, tier: tier.name, rolls, minimum, maximum };
      api?.emitCustomEvent?.("treasure-trails:casket-rolls", rollsReq);
      if (Number.isInteger(rollsReq.rolls)) rolls = Math.max(minimum, Math.min(maximum, rollsReq.rolls));
    }

    // Check Mimic on elite/master caskets.
    let mimicItem = null;
    const mimicText = TABLES[tier.name]?.mimic_chance;
    const mimicMatch = /^(\d+)\/(\d+)$/.exec(String(mimicText ?? ""));
    if (mimicMatch && Number(mimicMatch[2]) > 0) {
      const chance = Number(mimicMatch[1]) / Number(mimicMatch[2]);
      const mimicReq = { player, tier: tier.name, rolls, rolled: rng() < chance, opened: count, item: null };
      api?.emitCustomEvent?.("treasure-trails:mimic-casket", mimicReq);
      mimicItem = mimicReq.item ?? null;
    }

    if (mimicItem) {
      const mReq = {
        player,
        tier: tier.name,
        completed: count,
        milestones: TABLES[tier.name]?.milestones ?? [],
        drops: Caskets.tertiaries(tier, rng),
        handled: false,
        error: null,
      };
      api?.emitCustomEvent?.("treasure-trails:milestone-rewards", mReq);
      if (!mReq.handled || mReq.error) throw mReq.error ?? new Error("Treasure Trails milestone service unavailable");
      const rawDrops = Caskets.clueRewards(player, [...mReq.drops, ...Caskets.itemMilestones(player, tier, count)]);
      const prepared = rawDrops.length ? Caskets.prepareDrops(rawDrops, tier) : [];
      const { pets, drops } = Caskets.splitPets(prepared);
      return {
        rewards: drops.map((d) => ({
          itemId: d.itemId,
          creditId: d.creditId,
          amount: d.amount,
          stackable: d.stackable,
          name: itemName(d.itemId),
          rare: itemValue(d.itemId) >= 500000,
        })),
        pets,
        mimic: mimicItem,
        clueTier: tier.name,
        clueCount: count,
        completedAttr: Runtime.completedAttribute(tier),
        tierObj: tier,
        broadcasts: [],
      };
    }

    const request = {
      player,
      tier: tier.name,
      completed: count,
      milestones: TABLES[tier.name]?.milestones ?? [],
      drops: Caskets.roll(tier, { entrana: Caskets.onEntrana(player), rolls, player, random: rng }),
      handled: false,
      error: null,
    };
    api?.emitCustomEvent?.("treasure-trails:milestone-rewards", request);
    if (!request.handled || request.error) throw request.error ?? new Error("Treasure Trails milestone service unavailable");
    const prepared = Caskets.prepareDrops(Caskets.clueRewards(player, [...request.drops, ...Caskets.itemMilestones(player, tier, count)]), tier);
    const { pets, drops } = Caskets.splitPets(prepared);
    return {
      rewards: drops.map((d) => ({
        itemId: d.itemId,
        creditId: d.creditId,
        amount: d.amount,
        stackable: d.stackable,
        name: itemName(d.itemId),
        rare: itemValue(d.itemId) >= 500000,
      })),
      pets,
      clueTier: tier.name,
      clueCount: count,
      completedAttr: Runtime.completedAttribute(tier),
      tierObj: tier,
      broadcasts: [],
    };
  }

  throw new Error(`Unsupported container kind: ${container.kind}`);
}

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
      sender.sendString(`<col=ff981f>${title}</col>`, JOURNAL_TITLE);
      capped.forEach((line, index) => sender.sendString(line, (JOURNAL_GROUP << 16) | (JOURNAL_FIRST_LINE + index)));
      sender.sendInterfaceScript(JOURNAL_SCROLL_SCRIPT, [0, capped.length]);
      return "journal";
    } catch { /* fall through */ }
  }
  return "chat";
}

function showCombinedReveal(player, container, result) {
  const entries = [...result.totals.values()].sort((a, b) => {
    if (Boolean(b.rare) !== Boolean(a.rare)) return b.rare ? 1 : -1;
    const valDiff = (b.amount * itemValue(b.itemId)) - (a.amount * itemValue(a.itemId));
    if (valDiff !== 0) return valDiff;
    return b.amount - a.amount;
  });

  // For clue caskets with <= 28 distinct item stacks, use the native Treasure Trails reward screen!
  if ((container.kind === "clue-beginner" || container.kind === "clue-tier") && entries.length > 0 && entries.length <= 28) {
    const sender = player.getPacketSender?.();
    if (sender?.sendInterface && sender?.sendInterfaceScript) {
      try {
        let group = 73;
        let rewardInv = 141;
        try {
          if (container.kind === "clue-beginner") {
            const BegRuntime = optional("../treasuretrails/beginner/Runtime.BeginnerTreasureTrails");
            group = BegRuntime?.data?.()?.rewardInterface ?? 73;
            rewardInv = BegRuntime?.data?.()?.rewardInventory ?? 141;
          } else {
            const Runtime = optional("../treasuretrails/trails/Runtime.TreasureTrails");
            const { TIERS } = optional("../treasuretrails/trails/Tiers.TreasureTrails") ?? {};
            const tier = TIERS?.find((t) => t.name === container.tier);
            if (tier && Runtime?.data) {
              group = Runtime.data(tier).rewardInterface ?? 73;
              rewardInv = Runtime.data(tier).rewardInventory ?? 141;
            }
          }
        } catch { /* default to group 73, rewardInv 141 */ }
        const slots = entries.map((e, slot) => ({ itemId: e.creditId, quantity: e.amount, slot }));
        sender.sendInterface(group);
        sender.sendInterfaceScript(1065, [(group << 16) | 3], undefined, undefined, {
          [rewardInv]: { capacity: Math.max(3, slots.length), slots },
        });
        return "reward-screen";
      } catch { /* fallback to journal */ }
    }
  }

  // Otherwise show the native scrollable Journal with a clean itemized breakdown.
  const lines = [
    `<col=ff981f>Opened ${result.opened}x ${container.name}</col>`,
  ];
  if (result.totalSlayerPoints > 0) {
    lines.push(`<col=006600>Total Slayer points: +${result.totalSlayerPoints.toLocaleString("en-US")}</col>`);
  }
  if (result.totalWorth > 0) {
    lines.push(`<col=ef1020>Estimated value: ${result.totalWorth.toLocaleString("en-US")} gp</col>`);
  }
  if (result.bankedItems > 0) {
    lines.push(`<col=0055aa>Overflow sent to bank: ${result.bankedItems.toLocaleString("en-US")} item(s)</col>`);
  }
  if (result.stoppedReason === "full") {
    lines.push(`<col=ef1020>Stopped early (inventory & bank full) — ${result.remaining} left in inventory.</col>`);
  } else if (result.stoppedReason === "cap") {
    lines.push(`<col=ff981f>Batch limit (${MAX_OPEN_PER_ACTION}) reached — ${result.remaining} left in inventory.</col>`);
  } else if (result.stoppedReason === "mimic") {
    lines.push(`<col=ef1020>A casket turned into the Mimic! ${result.remaining} left in inventory.</col>`);
  }
  lines.push("");
  lines.push("<col=ff981f>Combined Loot:</col>");
  for (const e of entries) {
    const prefix = e.rare ? "<col=ef1020>[RARE]</col> " : "";
    lines.push(`${prefix}${e.amount.toLocaleString("en-US")}x ${e.name}`);
  }
  return showJournal(player, `Open All: ${container.name} (x${result.opened})`, lines);
}

function sendChatSummary(player, container, result) {
  const entries = [...result.totals.values()].sort((a, b) => {
    if (Boolean(b.rare) !== Boolean(a.rare)) return b.rare ? 1 : -1;
    return (b.amount * itemValue(b.itemId)) - (a.amount * itemValue(a.itemId));
  });
  const highlights = entries.slice(0, 5).map((e) => `${e.amount.toLocaleString("en-US")}x ${e.name}`);
  const extra = entries.length > 5 ? ` (+${entries.length - 5} more)` : "";
  const extras = [];
  if (result.totalSlayerPoints > 0) extras.push(`+${result.totalSlayerPoints.toLocaleString("en-US")} Slayer pts`);
  if (result.totalWorth > 0) extras.push(`~${result.totalWorth.toLocaleString("en-US")} gp`);
  const meta = extras.length ? ` [${extras.join(" | ")}]` : "";

  player.sendMessage(
    `<col=006600>[Open All]</col> Opened <col=ff981f>${result.opened}x ${container.name}</col>${meta}: ${highlights.join(", ")}${extra}.`
  );
  if (result.bankedItems > 0) {
    player.sendMessage(
      `<col=006600>[Open All]</col> Your inventory filled up — ${result.bankedItems.toLocaleString("en-US")} overflow item(s) were sent safely to your bank.`
    );
  }
  if (result.stoppedReason === "full") {
    player.sendMessage(
      `<col=ef1020>[Open All]</col> Your inventory and bank are full! Stopped after ${result.opened}x; ${result.remaining}x ${container.name} left safely in your inventory.`
    );
  } else if (result.stoppedReason === "cap") {
    player.sendMessage(
      `<col=ff981f>[Open All]</col> Opened the maximum of ${MAX_OPEN_PER_ACTION} at once; ${result.remaining}x ${container.name} remain in your inventory.`
    );
  }
}

/**
 * Opens up to `maxCount` (capped at MAX_OPEN_PER_ACTION) of `container` for `player`,
 * guaranteeing zero consumed boxes without rewards and safe bank overflow / full-bank stop.
 */
function openAll(player, container, maxCount = MAX_OPEN_PER_ACTION, rng = Math.random) {
  if (!isPlayer(player) || !container) return null;
  if (player.getAttribute?.(OPENING_ATTR)) {
    player.sendMessage("You are already opening boxes.");
    return null;
  }
  const bossPlugin = optional("./ValBossMysteryBox.plugin");
  if (bossPlugin?._test?.rolling?.has?.(player)) {
    player.sendMessage("Finish opening your current Boss mystery box first.");
    return null;
  }
  if (player.getAttribute?.("treasure-trails:opening-casket") || player.getAttribute?.("treasure-trails:opening-beginner")) {
    player.sendMessage("You are already opening a casket.");
    return null;
  }

  const available = countInInventory(player, container.id);
  if (available <= 0) {
    player.sendMessage(`You don't have any ${container.name} in your inventory.`);
    return null;
  }

  const target = Math.min(available, Math.max(1, Math.min(MAX_OPEN_PER_ACTION, Number(maxCount) || MAX_OPEN_PER_ACTION)));
  const hitCap = available > MAX_OPEN_PER_ACTION && target === MAX_OPEN_PER_ACTION;

  player.setAttribute?.(OPENING_ATTR, true);
  const totals = new Map();
  let opened = 0;
  let totalSlayerPoints = 0;
  let totalWorth = 0;
  let bankedItems = 0;
  let stoppedReason = null;
  let lastClueCount = null;
  const allBroadcasts = [];

  try {
    for (let i = 0; i < target; i++) {
      if (countInInventory(player, container.id) <= 0) break;

      let rolled;
      try {
        rolled = rollOne(player, container, rng);
      } catch (err) {
        if (opened === 0) {
          player.sendMessage(`You can't open ${container.name} right now.`);
          return null;
        }
        stoppedReason = "error";
        break;
      }

      if (rolled.blockedReason) {
        if (opened === 0) player.sendMessage(rolled.blockedReason);
        stoppedReason = "blocked";
        break;
      }

      const freesSlot = consumingFreesSlot(player, container.id);
      if (!canFitAll(player, rolled.rewards, freesSlot)) {
        stoppedReason = "full";
        break;
      }

      // Handle Mimic casket cleanly (replaces/consumes this 1 casket and stops batch).
      if (rolled.mimic) {
        const inv = player.getInventory();
        const slot = findFirstSlot(player, container.id);
        if (slot < 0) break;
        const stack = inv.getItems()[slot];
        if (stack.getAmount() === 1) inv.setItem(slot, rolled.mimic);
        else {
          inv.deleteAtSlot(slot, 1);
          inv.forceAdd(player, rolled.mimic);
        }
        if (rolled.completedAttr && rolled.clueCount != null) {
          player.setAttribute?.(rolled.completedAttr, rolled.clueCount);
          lastClueCount = rolled.clueCount;
        }
        for (const r of rolled.rewards) {
          const { bankCount } = deliverSafe(player, r.creditId, r.amount, r.stackable);
          bankedItems += bankCount;
          const prev = totals.get(r.creditId);
          if (prev) {
            prev.amount += r.amount;
            if (r.rare) prev.rare = true;
          } else {
            totals.set(r.creditId, { ...r });
          }
          totalWorth += r.amount * itemValue(r.itemId);
          api?.emitCustomEvent?.("collection-log:obtain", { player, itemId: r.itemId, amount: r.amount });
        }
        for (const pet of rolled.pets ?? []) {
          api?.emitCustomEvent?.("pets:award", { player, itemId: pet.itemId, source: "treasure-trails:casket", awarded: false });
        }
        opened++;
        player.sendMessage("The chest turned out to be the Mimic!");
        stoppedReason = "mimic";
        break;
      }

      // Safe: consume 1 box/casket ONLY after canFitAll succeeded.
      if (!consumeOneFromInventory(player, container.id)) break;
      opened++;

      if (rolled.slayerPoints > 0) {
        addSlayerPoints(player, rolled.slayerPoints);
        totalSlayerPoints += rolled.slayerPoints;
      }
      if (rolled.completedAttr && rolled.clueCount != null) {
        player.setAttribute?.(rolled.completedAttr, rolled.clueCount);
        lastClueCount = rolled.clueCount;
      }

      for (const r of rolled.rewards) {
        const { bankCount } = deliverSafe(player, r.creditId, r.amount, r.stackable);
        bankedItems += bankCount;
        const prev = totals.get(r.creditId);
        if (prev) {
          prev.amount += r.amount;
          if (r.rare) prev.rare = true;
        } else {
          totals.set(r.creditId, { ...r });
        }
        totalWorth += r.amount * itemValue(r.itemId);
        if (container.kind === "clue-beginner" || container.kind === "clue-tier") {
          api?.emitCustomEvent?.("collection-log:obtain", { player, itemId: r.itemId, amount: r.amount });
        }
      }

      for (const pet of rolled.pets ?? []) {
        api?.emitCustomEvent?.("pets:award", { player, itemId: pet.itemId, source: "treasure-trails:casket", awarded: false });
      }
      if (rolled.clueTier) {
        api?.emitCustomEvent?.("clue:completed", { player, tier: rolled.clueTier });
        api?.emitCustomEvent?.("treasure-trails:casket-opened", { player, tier: rolled.clueTier });
      }
      for (const msg of rolled.broadcasts ?? []) allBroadcasts.push(msg);
    }

    refreshInventory(player);

    try {
      if (container.kind === "clue-beginner") {
        optional("../treasuretrails/beginner/Runtime.BeginnerTreasureTrails")?.restore?.({ player });
      } else if (container.kind === "clue-tier") {
        optional("../treasuretrails/trails/Runtime.TreasureTrails")?.restore?.({ player });
      }
    } catch { /* test mock without runtime init */ }
  } finally {
    player.setAttribute?.(OPENING_ATTR, false);
  }

  const remaining = countInInventory(player, container.id);
  if (!stoppedReason && hitCap && remaining > 0) stoppedReason = "cap";

  if (opened === 0) {
    if (stoppedReason === "full") {
      player.sendMessage(
        `<col=ef1020>[Open All]</col> Your inventory and bank are full! Make some space before opening ${container.name}.`
      );
    }
    return { opened: 0, remaining, totals, totalSlayerPoints, totalWorth, bankedItems, stoppedReason, revealMode: null };
  }

  // Broadcast rare drops.
  for (const msg of allBroadcasts) broadcast(msg);

  if (lastClueCount != null && container.tier) {
    player.sendMessage(
      `<col=ef1020>You have completed ${lastClueCount} ${container.tier} Treasure Trail${lastClueCount === 1 ? "" : "s"}.</col>`
    );
  }

  const result = { opened, remaining, totals, totalSlayerPoints, totalWorth, bankedItems, stoppedReason, revealMode: null };
  result.revealMode = showCombinedReveal(player, container, result);
  sendChatSummary(player, container, result);
  api?.emitCustomEvent?.("persistence:save", { player, reason: "val-open-all" });
  return result;
}

function openSingle(event, container) {
  const singleEvent = { ...event, _openSingle: true };
  if (container.kind === "boss-box") {
    return optional("./ValBossMysteryBox.plugin")?._test?.openBox?.(singleEvent) ?? false;
  }
  if (container.kind === "slayer-casket" || container.kind === "superior-box") {
    return optional("../skills/ValSlayerCaskets.plugin")?.openContainer?.(singleEvent, container.kind === "superior-box") ?? false;
  }
  if (container.kind === "clue-beginner") {
    return optional("../treasuretrails/beginner/Rewards.BeginnerTreasureTrails")?.open?.(singleEvent) ?? false;
  }
  if (container.kind === "clue-tier") {
    return optional("../treasuretrails/trails/Caskets.TreasureTrails")?.open?.(singleEvent) ?? false;
  }
  return false;
}

function promptOpenChoice(event, container) {
  const { player } = event;
  const total = countInInventory(player, container.id);
  const batch = Math.min(total, MAX_OPEN_PER_ACTION);
  const c = core();

  if (player.getDialogueManager?.() && c?.DialogueChainBuilder && c?.OptionDialogue) {
    try {
      const chain = new c.DialogueChainBuilder().add(
        new c.OptionDialogue(
          0,
          {
            executeOption(option) {
              player.getPacketSender?.()?.sendInterfaceRemoval?.();
              const choice = Number(option);
              if (choice === 1) {
                openSingle(event, container);
              } else if (choice === 2) {
                openAll(player, container, batch);
              }
            },
          },
          `Open 1 ${container.name}`,
          `Open all (${batch}x)`,
          "Cancel"
        ).setTitle(`${container.name} (x${total})`)
      );
      player.getDialogueManager().startDialogues(chain);
      return true;
    } catch { /* fallback to single open */ }
  }
  return false;
}

function handleItemOpen(event) {
  if (!isEnabled() || !event || event._openSingle) return false;
  const { player } = event;
  if (!isPlayer(player)) return false;
  const container = BY_ID.get(event.itemId ?? event.item?.getId?.());
  if (!container) return false;
  const total = countInInventory(player, container.id);
  if (total < 2) return false; // 1 box/casket opens normally with zero extra clicks!
  return promptOpenChoice(event, container);
}

function handleBeforeOpenEvent(req) {
  if (!req || req.handled || !req.event) return;
  if (handleItemOpen(req.event)) req.handled = true;
}

function resolveContainerQuery(query) {
  const q = String(query ?? "").toLowerCase().trim();
  if (!q) return null;
  for (const c of CONTAINERS) {
    if (c.key === q || c.name.toLowerCase() === q || c.aliases.includes(q)) return c;
  }
  for (const c of CONTAINERS) {
    if (c.name.toLowerCase().includes(q) || c.aliases.some((a) => a.startsWith(q))) return c;
  }
  return null;
}

function command(event) {
  const { player } = event ?? {};
  if (!isPlayer(player) || !isEnabled()) return false;
  const tail = Array.isArray(event.parts) && event.parts.length
    ? event.parts.slice(1).join(" ").trim()
    : String(event.raw ?? "").replace(/^\S+\s*/, "").trim();

  if (tail) {
    const matched = resolveContainerQuery(tail);
    if (!matched) {
      player.sendMessage("Unknown box/casket. Try: ::openall boss, slayer, superior, beginner, easy, medium, hard, elite, or master.");
      return true;
    }
    openAll(player, matched);
    return true;
  }

  const held = CONTAINERS.filter((c) => countInInventory(player, c.id) > 0);
  if (held.length === 0) {
    player.sendMessage("You have no mystery boxes or clue reward caskets in your inventory to open.");
    return true;
  }
  if (held.length === 1) {
    openAll(player, held[0]);
    return true;
  }

  const c = core();
  const choices = held.slice(0, 4);
  if (player.getDialogueManager?.() && c?.DialogueChainBuilder && c?.OptionDialogue) {
    try {
      const labels = choices.map((ct) => `${ct.name} (x${countInInventory(player, ct.id)})`);
      const chain = new c.DialogueChainBuilder().add(
        new c.OptionDialogue(
          0,
          {
            executeOption(option) {
              player.getPacketSender?.()?.sendInterfaceRemoval?.();
              const picked = choices[Number(option) - 1];
              if (picked) openAll(player, picked);
            },
          },
          ...labels
        ).setTitle("Open All — pick a box or casket")
      );
      player.getDialogueManager().startDialogues(chain);
      return true;
    } catch { /* fallback to first */ }
  }
  openAll(player, held[0]);
  return true;
}

function closeJournal({ player } = {}) {
  player?.getPacketSender?.()?.closeSubInterface?.(FLOATER_OVERLAY);
}

module.exports = {
  name: "ValOpenAllBoxes",
  description: "Val: Open All for mystery boxes, Slayer caskets, Superior slayer boxes, and clue reward caskets with a single combined loot reveal.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Open all mystery boxes and clue caskets",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds an Open 1 / Open All prompt when clicking 2+ mystery boxes or clue caskets, plus ::openall for a single combined loot reveal.",
    },
  },
  SWITCH,
  COMMAND,
  MAX_OPEN_PER_ACTION,
  CONTAINERS,
  isEnabled,
  openAll,
  rollOne,
  canFitAll,
  resolveContainerQuery,
  handleItemOpen,
  command,
  register(pluginApi) {
    api = pluginApi;
    pluginApi.onCustomEvent("val-open-all:before-open", handleBeforeOpenEvent);
    for (const c of CONTAINERS) {
      if (c.kind === "clue-beginner" || c.kind === "clue-tier") {
        pluginApi.onItemAction(c.name, { Open: handleItemOpen });
      }
    }
    pluginApi.registerCommand(COMMAND, command, pluginApi.core?.PlayerRights?.NONE, "Open all mystery boxes or clue caskets in inventory (::openall [type])");
    pluginApi.onInterfaceActionButton?.(JOURNAL_CLOSE, closeJournal);
  },
  _test: {
    init: (pluginApi) => { api = pluginApi; },
    SWITCH,
    MAX_OPEN_PER_ACTION,
    CONTAINERS,
    BY_ID,
    BY_NAME,
    isEnabled,
    openAll,
    rollOne,
    canFitAll,
    deliverSafe,
    countInInventory,
    resolveContainerQuery,
    handleItemOpen,
    command,
  },
};
