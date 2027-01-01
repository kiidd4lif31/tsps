"use strict";

/**
 * Val (MAR-231): Edgeville Crystal Chest.
 *
 * Switch "Val:edgevilleCrystalChest": unset in world.json; ON live outside node --test, OFF under node --test;
 * an explicit boolean in config wins.
 *
 * - Spawns custom loc 65014 ("Crystal chest", cloned from OSRS Crystal chest 172) at (3090, 3492, 0),
 *   flush against Edgeville Bank's west wall just north of the west doors (mirroring the Death Chest at 3090, 3489).
 * - Opens with a Crystal key (989; existing loop half 987 + tooth half 985 joining in CrystalKey.KeyChests.js works
 *   as-is, and hourly skilling events already drop keys; boss kills with >= 150 max HP also have a 1/25 chance
 *   to drop a Crystal key).
 * - Balanced loot table: guaranteed Uncut dragonstone (1631) + 100k-350k coins, plus weighted roll across
 *   supplies, uncut gems, Dragonstone armour, and a rare cosmetic / Boss mystery box wildcard (never undercutting
 *   Boss Mystery Box mega rares).
 */

const SWITCH = "Val:edgevilleCrystalChest";
const CHEST_ID = 65014;
const CHEST_POS = Object.freeze({ x: 3090, y: 3492, z: 0, type: 10, face: 3 });

const CRYSTAL_KEY = 989;
const COINS = 995;
const UNCUT_DRAGONSTONE = 1631;
const BOSS_MYSTERY_BOX = 50007;
const OPEN_ANIM = 536;
const OPEN_SOUND = 51;
const OPENED_ATTR = "val:crystalChestOpened";
const BOSS_KEY_DROP_DENOM = 25;
const BOSS_MIN_HP = 150;
const MAX_STACK_AMOUNT = 2_147_483_647;

const LOOT_TABLE = Object.freeze([
  // Common supplies (total weight 60)
  { tier: "common", weight: 10, id: 386, min: 15, max: 30, name: "Shark (noted)" },
  { tier: "common", weight: 10, id: 13442, min: 12, max: 25, name: "Anglerfish (noted)" },
  { tier: "common", weight: 10, id: 3025, min: 10, max: 20, name: "Super restore(4) (noted)" },
  { tier: "common", weight: 10, id: 6686, min: 10, max: 20, name: "Saradomin brew(4) (noted)" },
  { tier: "common", weight: 10, id: 565, min: 150, max: 300, name: "Blood rune" },
  { tier: "common", weight: 10, id: 560, min: 200, max: 400, name: "Death rune" },
  // Uncommon gems & materials (total weight 28)
  { tier: "uncommon", weight: 7, id: 1618, min: 10, max: 25, name: "Uncut diamond (noted)" },
  { tier: "uncommon", weight: 7, id: 1620, min: 15, max: 30, name: "Uncut ruby (noted)" },
  { tier: "uncommon", weight: 6, id: 1632, min: 3, max: 6, name: "Uncut dragonstone (noted)" },
  { tier: "uncommon", weight: 4, id: 452, min: 15, max: 30, name: "Runite ore (noted)" },
  { tier: "uncommon", weight: 4, id: 11230, min: 150, max: 300, name: "Dragon dart" },
  // Rare Dragonstone armour & useful gear (total weight 10)
  { tier: "rare", weight: 2, id: 24034, min: 1, max: 1, name: "Dragonstone full helm", announce: true },
  { tier: "rare", weight: 2, id: 24037, min: 1, max: 1, name: "Dragonstone platebody", announce: true },
  { tier: "rare", weight: 2, id: 24040, min: 1, max: 1, name: "Dragonstone platelegs", announce: true },
  { tier: "rare", weight: 1.5, id: 24043, min: 1, max: 1, name: "Dragonstone boots", announce: true },
  { tier: "rare", weight: 1.5, id: 24046, min: 1, max: 1, name: "Dragonstone gauntlets", announce: true },
  { tier: "rare", weight: 1, id: 6585, min: 1, max: 1, name: "Amulet of fury", announce: true },
  // Very rare wildcard & cosmetics (total weight 2)
  { tier: "very_rare", weight: 0.8, id: BOSS_MYSTERY_BOX, min: 1, max: 1, name: "Boss mystery box", announce: true },
  { tier: "very_rare", weight: 0.6, id: 22236, min: 1, max: 1, name: "Dragon platebody ornament kit", announce: true },
  { tier: "very_rare", weight: 0.6, id: 12538, min: 1, max: 1, name: "Dragon full helm ornament kit", announce: true },
]);

const TOTAL_WEIGHT = LOOT_TABLE.reduce((sum, e) => sum + e.weight, 0);

let api = null;
let core = null;
let spawned = false;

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

function randInt(min, max, rng = Math.random) {
  return min + Math.floor(rng() * (max - min + 1));
}

function rollLoot(rng = Math.random) {
  const coins = randInt(100_000, 350_000, rng);
  let r = rng() * TOTAL_WEIGHT;
  let picked = LOOT_TABLE[LOOT_TABLE.length - 1];
  for (const entry of LOOT_TABLE) {
    r -= entry.weight;
    if (r <= 0) {
      picked = entry;
      break;
    }
  }
  const amount = randInt(picked.min, picked.max, rng);
  return {
    coins,
    dragonstone: { id: UNCUT_DRAGONSTONE, amount: 1 },
    bonus: { ...picked, amount },
  };
}

/** Simulate taking one key and adding every reward without changing the inventory. */
function checkFit(inv, rewards) {
  const capacity = inv.capacity?.() ?? inv.getItems().length;
  const slots = inv.getItems().slice(0, capacity).map((item) => ({
    id: item ? item.getId() : -1,
    amount: item ? item.getAmount() : 0,
    meta: JSON.stringify(item?.getMeta?.() ?? null),
  }));
  const key = slots.find((slot) => slot.id === CRYSTAL_KEY && slot.amount > 0);
  if (!key) return { fits: false };
  key.amount -= 1;
  if (key.amount <= 0) {
    key.id = -1;
    key.amount = 0;
    key.meta = "null";
  }
  for (const { id, amount } of rewards) {
    const stackable = Boolean(core?.ItemDefinition?.forId?.(id)?.isStackable?.());
    if (stackable) {
      const existing = slots.find((slot) => slot.id === id && slot.meta === "null");
      if (existing || amount > MAX_STACK_AMOUNT) {
        if (!existing || existing.amount + amount > MAX_STACK_AMOUNT) return { fits: false, overflowId: id };
        existing.amount += amount;
        existing.meta = "null";
        continue;
      }
    }
    const needed = stackable ? 1 : amount;
    for (let i = 0; i < needed; i++) {
      const empty = slots.find((slot) => slot.id < 0 || slot.amount <= 0);
      if (!empty) return { fits: false };
      empty.id = id;
      empty.amount = stackable ? amount : 1;
      empty.meta = "null";
    }
  }
  return { fits: true };
}

function openChest(player, rng = Math.random) {
  if (!player || !isEnabled()) return false;
  const inv = player.getInventory?.();
  if (!inv?.contains?.(CRYSTAL_KEY)) {
    player.sendMessage("This chest is securely locked shut. You need a Crystal key to open it.");
    return false;
  }
  const loot = rollLoot(rng);
  const rewards = [
    { id: COINS, amount: loot.coins },
    { id: loot.dragonstone.id, amount: loot.dragonstone.amount },
    { id: loot.bonus.id, amount: loot.bonus.amount },
  ];
  const fit = checkFit(inv, rewards);
  if (!fit.fits) {
    if (fit.overflowId !== undefined) {
      const name = String(core?.ItemDefinition?.forId?.(fit.overflowId)?.getName?.() ?? "items").toLowerCase();
      player.sendMessage(`You can't hold any more ${name}. Bank some before opening the chest. You kept your Crystal key.`);
    } else {
      player.sendMessage("You need more inventory space to open the chest.");
    }
    return false;
  }
  inv.deleteNumber(CRYSTAL_KEY, 1);
  try {
    if (core?.Animation) player.performAnimation?.(new core.Animation(OPEN_ANIM));
    player.getPacketSender?.()?.sendSound?.(OPEN_SOUND, 1, 0);
  } catch { /* ignore in unit tests */ }

  for (const reward of rewards) inv.adds(reward.id, reward.amount);

  const count = Number(player.getAttribute?.(OPENED_ATTR) ?? 0) + 1;
  player.setAttribute?.(OPENED_ATTR, count);

  const qtyText = loot.bonus.amount > 1 ? `${loot.bonus.amount.toLocaleString("en-US")} x ${loot.bonus.name}` : loot.bonus.name;
  player.sendMessage(
    `<col=1f6f3b>[Crystal Chest]</col> You unlock the chest (#${count}) and find ${loot.coins.toLocaleString("en-US")} coins, an uncut dragonstone, and ${qtyText}!`
  );
  if (loot.bonus.announce) {
    core?.World?.sendMessage?.(
      `<col=1f6f3b>[Crystal Chest]</col> ${player.getUsername?.() ?? "A player"} unlocked a rare ${loot.bonus.name} from the Edgeville Crystal Chest!`
    );
  }
  return loot;
}

function checkLoot(player) {
  if (!player || !isEnabled()) return;
  const count = Number(player.getAttribute?.(OPENED_ATTR) ?? 0);
  player.sendMessage(`<col=1f6f3b>[Crystal Chest]</col> Opened: ${count}. Guaranteed: Uncut dragonstone + 100k-350k coins.`);
  player.sendMessage("Possible bonus loot: noted supplies, uncut gems, Dragonstone armour, Amulet of fury, Dragon ornament kits, or a Boss mystery box.");
}

function onOpenClick({ player }) {
  if (!isEnabled()) return false;
  openChest(player);
}

function onCheckLootClick({ player }) {
  if (!isEnabled()) return false;
  checkLoot(player);
}

function onItemOnChest(event) {
  if (event.itemId !== CRYSTAL_KEY || event.objectId !== CHEST_ID || !isEnabled()) return;
  event.handled = true;
  openChest(event.player);
}

function spawnChest() {
  if (spawned || !isEnabled() || !core) return;
  try {
    const loc = new core.Location(CHEST_POS.x, CHEST_POS.y, CHEST_POS.z);
    const obj = new core.GameObject(CHEST_ID, loc, CHEST_POS.type, CHEST_POS.face, null);
    core.ObjectManager?.register?.(obj, true);
    spawned = true;
  } catch { /* non-fatal in headless tests */ }
}

function onBossDropRoll(event, rng = Math.random) {
  if (!isEnabled() || !Array.isArray(event?.drops)) return;
  if (event.player?.isPlayerBot?.()) return;
  const maxHp = Number(event.npc?.getDefinition?.()?.getHitpoints?.() ?? event.npc?.getMaxHitpoints?.() ?? 0);
  if (maxHp < BOSS_MIN_HP) return;
  if (rng() * BOSS_KEY_DROP_DENOM < 1) {
    event.drops.push({ itemId: CRYSTAL_KEY, amount: 1 });
  }
}

module.exports = {
  name: "ValEdgevilleCrystalChest",
  description: "Spawns a Crystal chest in Edgeville by the bank with a balanced loot table and boss Crystal key drops.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Edgeville Crystal Chest",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Spawns a Crystal chest (65014) at Edgeville Bank (3090, 3492, 0) that opens with Crystal keys (989) for coins, supplies, uncut gems, Dragonstone armour, and rare cosmetics/wildcards, plus 1/25 Crystal key drops from bosses.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi.core;
    api.persistAttribute?.(OPENED_ATTR, 0);
    api.onServerStartup?.(() => spawnChest());
    api.onObjectFirstClick(CHEST_ID, onOpenClick);
    api.onObjectSecondClick(CHEST_ID, onCheckLootClick);
    api.onItemOnObject(onItemOnChest);
    api.onCustomEvent?.("npc-drops:roll", onBossDropRoll);
  },
  SWITCH,
  isEnabled,
  _test: {
    SWITCH, CHEST_ID, CHEST_POS, CRYSTAL_KEY, LOOT_TABLE, TOTAL_WEIGHT, BOSS_KEY_DROP_DENOM,
    isEnabled, rollLoot, openChest, checkLoot, onBossDropRoll,
  },
};
