/**
 * Boss coin drops: every kill (or completion) of a boss in data/boss-coin-drops.json adds a
 * guaranteed flat coin stack to the loot on the ground, on top of the boss's normal drop table,
 * which still rolls unchanged. Each boss is paid on exactly one path:
 *
 * - Death path: the boss dies as an NPC. onNpcBeforeDeath reads who damaged it and how much
 *   (npc.getCombat().getRecentDamagerEntries(), before the death task clears the record), and
 *   onNpcDeath pays. Wilderness bosses take their kill over ("npc-drops:claim"), but their death
 *   still reaches onNpcDeath, so they are paid here too.
 * - Completion path: content whose boss never dies as an NPC, or that pays through a chest or
 *   reward screen (Barrows, Moons of Peril, Wintertodt, Fight Caves, Inferno, Colosseum, Gauntlet,
 *   the raids), and the group bosses that hold their own death (Nex, the Nightmare, the
 *   Hueycoatl), which report each credited player with "combat-achievements:kill".
 * - Doom of Mokhaiotl reports each won delve with "doom:delve-defeated" (its death is held too).
 *
 * Group fights: every player who did real damage, at least minDamageShare (10%) of the boss's
 * max hitpoints, gets the full amount. The killer counts only if he also dealt that much, so an
 * alt who only lands the last hit gets nothing. If no player damage is recorded at all, the
 * killer is paid (a solo kill).
 * The Nightmare's players must have damaged her shield and her totems, as her own loot needs.
 * The completion path for the waves, chests and raids pays each player the content credits.
 * Echo encounters (npc attribute "echo-boss:encounter", an Echo Gauntlet run) and quest fights
 * (quest-only NPC ids, a quest Amoxliatl session) pay nothing. The coins are not a training cash
 * drop, so the Slayer on-task 1.5x does not apply.
 */
const DATA = require("./data/boss-coin-drops.json");

const COINS = 995;
const ENABLED_CONFIG = "BossCoinDrops:enabled";
const ECHO_ATTRIBUTE = "echo-boss:encounter";
const DAMAGE_ATTRIBUTE = "boss-coin-drops:damage";
const ROYAL_TITANS = new Set([12596, 14147]);
/** Nex holds her own death, so her damage is tracked per player while she is fought. */
const NEX_IDS = new Set([11278, 11279, 11280, 11281, 11282]);
const NEX_MAX_HP = 3400;
/** player -> { damage, cycle } */
const nexDamage = new WeakMap();

const DEATH = new Map(Object.entries(DATA.death).map(([id, boss]) => [Number(id), boss]));
const COMPLETION = new Map(Object.entries(DATA.completion));

let api = null;
/** npc -> [{ player, damage }] read at its before-death. */
const damageAtDeath = new WeakMap();
/** npc -> cycle of the death it was paid for, so one death pays once. */
const paidDeaths = new WeakMap();
/** player -> Map boss -> cycle, so one completion pays once. */
const paidCompletions = new WeakMap();

const enabled = () => api?.getPluginConfig?.(ENABLED_CONFIG, true) !== false;
const amountOf = (boss) => Math.max(0, Math.floor(Number(DATA.amounts[boss]) || 0));
const cycle = () => api?.core?.World?.getProcessCycle?.() ?? 0;

function isPlayer(player) {
  return Boolean(player) && (player.isPlayer?.() ?? true) && player.isRegistered?.() !== false;
}

function isEcho(npc) {
  return Boolean(npc?.getAttribute?.(ECHO_ATTRIBUTE) || npc?.__ggRoof?.echo);
}

/** The boss a dying NPC is, or null. */
function bossOfDeath(npc, npcId) {
  const id = Number.isInteger(npcId) ? npcId : npc?.getId?.();
  return DEATH.get(id) ?? null;
}

function maxHitpoints(npc) {
  const hp = npc?.getMaxHitpoints?.() ?? npc?.getCurrentDefinition?.()?.getHitpoints?.() ?? npc?.getDefinition?.()?.getHitpoints?.();
  return Number(hp) > 0 ? Number(hp) : 0;
}

/** [{ player, damage }] for the players who damaged the npc. */
function damagerEntries(npc) {
  try {
    const entries = npc?.getCombat?.()?.getRecentDamagerEntries?.();
    if (Array.isArray(entries)) return entries;
  } catch {
    // fall through to the tracked damage
  }
  const tracked = npc?.getAttribute?.(DAMAGE_ATTRIBUTE);
  return tracked instanceof Map ? [...tracked].map(([player, damage]) => ({ player, damage })) : [];
}

/** Tracks damage per player on each death-path boss, a fallback when the combat record is gone. */
function hitResolved({ attacker, target, hit }) {
  if (!attacker?.isPlayer?.() || !target?.isNpc?.()) return;
  const npc = target.getAsNpc?.() ?? target;
  const damage = Number(hit?.getTotalDamage?.() ?? 0);
  if (!(damage > 0)) return;
  const player = attacker.getAsPlayer?.() ?? attacker;
  if (NEX_IDS.has(npc.getId?.())) {
    const last = nexDamage.get(player);
    const fresh = last && cycle() - last.cycle < 3000;
    nexDamage.set(player, { damage: (fresh ? last.damage : 0) + damage, cycle: cycle() });
    return;
  }
  if (!DEATH.has(npc.getId?.())) return;
  const dealt = npc.getAttribute?.(DAMAGE_ATTRIBUTE) ?? new Map();
  dealt.set(player, (dealt.get(player) ?? 0) + damage);
  npc.setAttribute?.(DAMAGE_ATTRIBUTE, dealt);
}

function beforeDeath(event) {
  const npc = event?.npc;
  if (!npc || event.preventDeath) return;
  if (!bossOfDeath(npc)) return;
  damageAtDeath.set(npc, damagerEntries(npc));
}

/** The Royal Titans pay once, when the second titan falls. */
function titansBothDown(npc) {
  if (!ROYAL_TITANS.has(npc?.getId?.())) return true;
  let session = null;
  try {
    session = require("./royaltitans/Shared.RoyalTitans").sessionOfNpc(npc);
  } catch {
    session = null;
  }
  if (!session) return true;
  const other = npc === session.branda ? session.eldric : session.branda;
  if (!other) return true;
  if (session.brandaDown === true && session.eldricDown === true) return true;
  return other.getAttribute?.("royal-titans:dying") === true || other.getHitpoints?.() <= 0;
}

/** Players owed coins for a death: every player with real damage, the killer included only if he dealt it too. */
function recipientsForDeath(npc, killer, damagers) {
  const entries = damageAtDeath.get(npc) ?? damagerEntries(npc);
  damageAtDeath.delete(npc);
  const damageOf = new Map();
  for (const { player, damage } of entries) if (isPlayer(player)) damageOf.set(player, (damageOf.get(player) ?? 0) + (Number(damage) || 0));
  if (![...damageOf.values()].some((damage) => damage > 0)) return isPlayer(killer) ? [killer] : [];
  const threshold = maxHitpoints(npc) * (Number(DATA.minDamageShare) || 0);
  const paid = [];
  for (const player of [...damageOf.keys(), ...(isPlayer(killer) ? [killer] : []), ...(damagers ?? [])]) {
    if (!isPlayer(player) || paid.includes(player)) continue;
    const damage = damageOf.get(player) ?? 0;
    if (damage > 0 && damage >= threshold) paid.push(player);
  }
  return paid;
}

/** Puts the coins on the ground for the player, as a kill's loot (the loot tracker hears it). */
function placeCoins(player, amount, location, npcId) {
  if (!(amount > 0) || !location) return false;
  // sameKill: the coins join the kill's loot tracker entry rather than counting as a second kill.
  const request = { player, drops: [{ itemId: COINS, amount, noted: false }], location, npcId, sameKill: true };
  api.emitCustomEvent("npc-drops:place", request);
  return true;
}

function npcDied({ killer, npc, npcId, damagers, location }) {
  if (!enabled() || !npc) return;
  const boss = bossOfDeath(npc, npcId);
  if (!boss) return;
  if (isEcho(npc) || npc.__amoxliatlFight?.session?.quest === true) return;
  if (!titansBothDown(npc)) return;
  const now = cycle();
  if (paidDeaths.get(npc) === now) return;
  paidDeaths.set(npc, now);
  const amount = amountOf(boss);
  const fallback = npc.getLocation?.() ?? location;
  const resolvedNpcId = npcId ?? npc.getId?.();
  for (const player of recipientsForDeath(npc, killer, damagers)) {
    const loc = { player, npc, npcId: resolvedNpcId, location: fallback, public: false };
    api.emitCustomEvent("npc-drops:location", loc);
    placeCoins(player, amount, loc.location ?? fallback, resolvedNpcId);
  }
}

/** One completion payment per player and boss per tick. */
function payCompletion(player, boss, npcId = undefined) {
  if (!enabled() || !isPlayer(player)) return false;
  const amount = amountOf(boss);
  if (!(amount > 0)) return false;
  const now = cycle();
  const paid = paidCompletions.get(player) ?? new Map();
  if (paid.get(boss) === now) return false;
  paid.set(boss, now);
  paidCompletions.set(player, paid);
  return placeCoins(player, amount, player.getLocation?.(), npcId);
}

/** "combat-achievements:kill" { player, monster }: completion-path content only. */
function creditedKill(request) {
  // The Nightmare's fight reports "The Nightmare"; the coin data calls her "Nightmare, The".
  const monster = request?.monster === "The Nightmare" && require("./nightmare/Common.Nightmare").fixes()
    ? "Nightmare, The" : request?.monster;
  const boss = COMPLETION.get(monster);
  if (!boss || !request?.player) return;
  const player = request.player;
  if (boss === "The Nightmare" || boss === "Phosani's Nightmare") {
    if (!nightmareContributed(player, boss === "Phosani's Nightmare")) return;
  }
  if (boss === "Nex" && !nexContributed(player)) return;
  if (boss === "Crystalline Hunllef" || boss === "Corrupted Hunllef") {
    if (gauntletEcho(player)) return;
  }
  payCompletion(player, boss);
}

/** The Nightmare's own loot rule: damage to her shield and to her totems (Phosani's is solo). */
function nightmareContributed(player, phosani) {
  if (phosani) return true;
  try {
    const dream = require("./nightmare/Dream.Nightmare").dreamOf?.(player);
    const fight = dream?.fight;
    if (!fight) return true;
    const entry = fight.contribution?.get?.(player);
    return Boolean(entry && entry.shield > 0 && entry.totems > 0);
  } catch {
    return true;
  }
}

/** Nex counts every player in the arena; only those who dealt 10% of her hitpoints are paid. */
function nexContributed(player) {
  const last = nexDamage.get(player);
  nexDamage.delete(player);
  return Boolean(last && cycle() - last.cycle < 3000 && last.damage >= NEX_MAX_HP * (Number(DATA.minDamageShare) || 0));
}

function gauntletEcho(player) {
  try {
    const run = require("../minigames/gauntlet/RunState.Gauntlet").runOf?.(player);
    return run?.echo === true;
  } catch {
    return false;
  }
}

/** "doom:delve-defeated" { player, level }: each won delve. */
function doomDelve({ player } = {}) {
  payCompletion(player, "Doom of Mokhaiotl");
}

module.exports = {
  name: "BossCoinDrops",
  description: "Every boss kill or completion adds a guaranteed flat coin stack to its loot, on top of the normal drop table.",
  config: {
    [ENABLED_CONFIG]: {
      type: "boolean", label: "Boss coin drops", default: true,
      help: "Boss kills and completions add a guaranteed coin stack (plugins/bosses/data/boss-coin-drops.json) on top of their drops.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    api.onCombatHitResolved?.(hitResolved);
    api.onNpcBeforeDeath(beforeDeath);
    api.onNpcDeath(npcDied);
    api.onCustomEvent("combat-achievements:kill", creditedKill);
    api.onCustomEvent("doom:delve-defeated", doomDelve);
  },
  _test: {
    init: (pluginApi) => { api = pluginApi; },
    bossOfDeath, recipientsForDeath, npcDied, beforeDeath, creditedKill, doomDelve, payCompletion,
    DATA, DEATH, COMPLETION,
  },
};
