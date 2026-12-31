"use strict";

const { dying: valEntityIsDying } = require("./ValDyingCheckFix.plugin");

/**
 * Val (Idea 9): Optional Boss Challenge Contracts for Vorkath, Zulrah, Cerberus, and the 4 GWD Generals.
 *
 * - Players opt into an optional contract via ::contract start <boss> (::contract to list, ::contract cancel to drop).
 * - Each contract adds a real gameplay rule (dodgeable floor hazard, 2-combat-style requirement, or +20-25% boss damage).
 * - Weekly rotation highlights 3 rotating bosses for 2x Boss Token bonus.
 * - First clear per boss unlocks a unique title (via val:titles:collect) + 1 Cosmetic Ornament Kit Mystery Box (50053).
 * - Repeat clears award a modest Boss Token (50052) bonus (+2 to +3, doubled to +4 to +6 on weekly rotation).
 * - Bots are excluded from contracts and rewards.
 *
 * Switch "Val:bossContracts": unset in world.json; ON live outside node --test, OFF under node --test;
 * explicit boolean wins.
 */

const SWITCH = "Val:bossContracts";
const ATTR = "val:bossContracts";
const BOSS_TOKEN_ID = 50052;
const COSMETIC_KIT_BOX_ID = 50053;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const CONTRACTS = Object.freeze({
  vorkath: Object.freeze({
    key: "vorkath",
    bossName: "Vorkath",
    matchNames: ["vorkath"],
    contractName: "Searing Floor",
    rule: "floor_hazard",
    damageAmp: 1.15,
    baseTokens: 3,
    title: { key: "contract-dragonbane", plain: "Dragonbane", formatted: "<col=ff5500>Dragonbane</col>", source: "Vorkath Contract" },
    desc: "Dodgeable searing floor hazards erupt during the fight (+15% boss dmg).",
  }),
  zulrah: Object.freeze({
    key: "zulrah",
    bossName: "Zulrah",
    matchNames: ["zulrah"],
    contractName: "Twin Styles",
    rule: "two_styles",
    damageAmp: 1.15,
    baseTokens: 3,
    title: { key: "contract-venomweaver", plain: "Venomweaver", formatted: "<col=00cc66>Venomweaver</col>", source: "Zulrah Contract" },
    desc: "Deal damage with at least 2 different combat styles during the kill (+15% boss dmg).",
  }),
  cerberus: Object.freeze({
    key: "cerberus",
    bossName: "Cerberus",
    matchNames: ["cerberus"],
    contractName: "Hellfire Trial",
    rule: "floor_hazard",
    damageAmp: 1.20,
    baseTokens: 3,
    title: { key: "contract-hellhound-bane", plain: "Hellhound's Bane", formatted: "<col=cc2222>Hellhound's Bane</col>", source: "Cerberus Contract" },
    desc: "Boss hits 20% harder and spawns dodgeable lava floor tiles.",
  }),
  graardor: Object.freeze({
    key: "graardor",
    bossName: "General Graardor",
    matchNames: ["general graardor", "graardor"],
    contractName: "Bandosian Might",
    rule: "floor_hazard",
    damageAmp: 1.25,
    baseTokens: 2,
    title: { key: "contract-warlord-equal", plain: "Warlord's Equal", formatted: "<col=aa6622>Warlord's Equal</col>", source: "Graardor Contract" },
    desc: "Graardor hits 25% harder and triggers dodgeable ground tremors.",
  }),
  zilyana: Object.freeze({
    key: "zilyana",
    bossName: "Commander Zilyana",
    matchNames: ["commander zilyana", "zilyana"],
    contractName: "Saradomin's Trial",
    rule: "two_styles",
    damageAmp: 1.20,
    baseTokens: 2,
    title: { key: "contract-lightbreaker", plain: "Lightbreaker", formatted: "<col=00ccff>Lightbreaker</col>", source: "Zilyana Contract" },
    desc: "Must damage Zilyana with at least 2 combat styles (+20% boss dmg).",
  }),
  kril: Object.freeze({
    key: "kril",
    bossName: "K'ril Tsutsaroth",
    matchNames: ["k'ril tsutsaroth", "kril tsutsaroth", "kril"],
    contractName: "Demonic Pact",
    rule: "damage_amp",
    damageAmp: 1.25,
    baseTokens: 2,
    title: { key: "contract-demonbane", plain: "Demonbane", formatted: "<col=dd1144>Demonbane</col>", source: "K'ril Contract" },
    desc: "K'ril deals 25% increased damage throughout the fight.",
  }),
  kreearra: Object.freeze({
    key: "kreearra",
    bossName: "Kree'arra",
    matchNames: ["kree'arra", "kreearra"],
    contractName: "Gale Force",
    rule: "floor_hazard",
    damageAmp: 1.25,
    baseTokens: 2,
    title: { key: "contract-skybreaker", plain: "Skybreaker", formatted: "<col=66aaff>Skybreaker</col>", source: "Kree'arra Contract" },
    desc: "Kree'arra deals 25% increased damage and sends dodgeable wind blasts.",
  }),
});

const CONTRACT_KEYS = Object.freeze(Object.keys(CONTRACTS));

let api = null;
let core = null;
let nowFn = () => Date.now();
const activeContracts = new Map(); // lowerName -> { key, stylesUsed: Set<string>, hitCount: number }

const hooks = {
  scheduleTask: null,
  giveItem: null,
};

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
    const cfg = pm.getPluginConfig(SWITCH, undefined);
    if (typeof cfg === "boolean") return cfg;
  }
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function getCore() {
  if (core) return core;
  if (api?.core) return api.core;
  return pluginManager()?.getCoreApi?.() ?? null;
}

function isBot(player) {
  return !player || player.isBot === true || player.isPlayerBot === true ||
    (typeof player.isPlayerBot === "function" && player.isPlayerBot()) ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function usernameOf(p) {
  return String(p?.getUsername?.() ?? p?.username ?? "").trim();
}

function userKeyOf(p) {
  return usernameOf(p).toLowerCase();
}

function tell(p, msg) {
  try { p?.sendMessage?.(msg); } catch { /* mock */ }
}

function getState(player) {
  const raw = player?.getAttribute?.(ATTR);
  if (raw && typeof raw === "object") {
    return {
      completed: Array.isArray(raw.completed) ? [...raw.completed] : [],
      totalClears: Number.isSafeInteger(raw.totalClears) ? raw.totalClears : 0,
    };
  }
  return { completed: [], totalClears: 0 };
}

function saveState(player, state) {
  player?.setAttribute?.(ATTR, state);
}

function weeklyFeaturedKeys(nowMs = nowFn()) {
  const weekIdx = Math.floor(Math.max(0, Number(nowMs) || 0) / WEEK_MS);
  const out = [];
  for (let i = 0; i < 3; i++) {
    out.push(CONTRACT_KEYS[(weekIdx * 3 + i) % CONTRACT_KEYS.length]);
  }
  return out;
}

function npcMatchesContract(npc, contract) {
  if (!npc || !contract) return false;
  const name = String(npc.getDefinition?.()?.getName?.() ?? npc.getName?.() ?? "").trim().toLowerCase();
  if (!name || name.startsWith("boss rush")) return false;
  return contract.matchNames.some((m) => name.includes(m));
}

function giveItemOrBank(player, itemId, amount, label) {
  if (hooks.giveItem) {
    hooks.giveItem(player, itemId, amount, label);
    return;
  }
  const inv = player?.getInventory?.();
  const def = getCore()?.ItemDefinition?.forId?.(itemId);
  const stackable = Boolean(def?.isStackable?.());
  const fits = inv && (stackable ? (inv.contains?.(itemId) || (inv.getFreeSlots?.() ?? 0) >= 1) : ((inv.getFreeSlots?.() ?? 0) >= amount));
  if (fits && typeof inv.add === "function") {
    inv.add(itemId, amount);
    return;
  }
  const bank = player?.getBank?.(0);
  if (bank && typeof bank.add === "function") {
    bank.add(itemId, amount);
    tell(player, "<col=005f00>[Contract]</col> Your " + label + " was sent to your bank.");
  }
}

function getUnlockedContractTitles(player) {
  const st = getState(player);
  const out = [];
  for (const key of st.completed) {
    const c = CONTRACTS[key];
    if (c?.title) out.push({ ...c.title });
  }
  return out;
}

function startContract(player, rawBoss) {
  if (!isEnabled()) {
    tell(player, "Boss challenge contracts are currently disabled.");
    return { ok: false, reason: "disabled" };
  }
  if (!player || isBot(player)) return { ok: false, reason: "invalid-player" };
  const q = String(rawBoss ?? "").trim().toLowerCase();
  const contract = CONTRACTS[q] ?? Object.values(CONTRACTS).find((c) => c.matchNames.some((m) => m.includes(q) && q.length >= 3));
  if (!contract) {
    tell(player, "<col=ff0000>[Contract]</col> Unknown boss. Available: " + CONTRACT_KEYS.join(", "));
    return { ok: false, reason: "unknown-boss" };
  }
  activeContracts.set(userKeyOf(player), { key: contract.key, stylesUsed: new Set(), hitCount: 0 });
  const featured = weeklyFeaturedKeys().includes(contract.key);
  const tokens = contract.baseTokens * (featured ? 2 : 1);
  tell(
    player,
    "<col=00ffff>[Contract Active]</col> " + contract.bossName + " — <col=ffff00>" + contract.contractName + "</col>: " +
    contract.desc + " Reward: +" + tokens + " Boss Tokens" + (featured ? " (2x Weekly!)" : "") + " (+ Title & Cosmetic Box on first clear)."
  );
  return { ok: true, contract };
}

function cancelContract(player) {
  const k = userKeyOf(player);
  if (!activeContracts.has(k)) {
    tell(player, "<col=ff7000>[Contract]</col> You have no active boss contract.");
    return false;
  }
  activeContracts.delete(k);
  tell(player, "<col=ff7000>[Contract]</col> Active boss contract cancelled.");
  return true;
}

function scheduleHazard(player, tile, maxHit) {
  const run = () => {
    if (!player || valEntityIsDying(player) || (player.getHitpoints?.() ?? 1) <= 0) return;
    const loc = player.getLocation?.();
    if (!loc) return;
    if (loc.getX() === tile.getX() && loc.getY() === tile.getY() && (loc.getZ?.() ?? 0) === (tile.getZ?.() ?? 0)) {
      const dmg = Math.max(5, Math.floor(maxHit));
      try {
        const c = getCore();
        if (c?.HitDamage && c?.HitMask && player.getCombat?.()?.getHitQueue) {
          player.getCombat().getHitQueue().addPendingDamage(new c.HitDamage(dmg, c.HitMask.RED));
        } else if (typeof player.decrementHealth === "function") {
          player.decrementHealth(dmg);
        }
      } catch { /* mock */ }
      tell(player, "<col=ff3300>[Contract Hazard]</col> You were scorched by the floor hazard for " + dmg + " damage!");
    }
  };
  if (hooks.scheduleTask) {
    hooks.scheduleTask(3, run);
    return;
  }
  const c = getCore();
  if (c?.Task && c?.TaskManager?.submit) {
    const HazTask = class extends c.Task {
      constructor() { super(3, false); }
      execute() { try { run(); } finally { this.stop(); } }
    };
    c.TaskManager.submit(new HazTask());
    return;
  }
  const t = setTimeout(run, 1800);
  if (typeof t.unref === "function") t.unref();
}

function combatStyleName(event) {
  const raw = event?.combatType ?? event?.hit?.getCombatType?.();
  if (!raw) return "MELEE";
  if (typeof raw === "string") return raw.toUpperCase();
  if (typeof raw.name === "function") return String(raw.name()).toUpperCase();
  return String(raw).toUpperCase();
}

function recordPlayerStyleHit(player, targetNpc, event) {
  if (!isEnabled() || !player || !targetNpc || isBot(player)) return;
  const active = activeContracts.get(userKeyOf(player));
  if (!active) return;
  const contract = CONTRACTS[active.key];
  if (!contract || !npcMatchesContract(targetNpc, contract)) return;
  const dmg = Number(event?.hit?.getTotalDamage?.() ?? 0);
  if (dmg > 0) {
    active.stylesUsed.add(combatStyleName(event));
  }
}

function onNpcHitModify(event) {
  if (!isEnabled() || !event) return;
  const attacker = event.attacker ?? event.hit?.getAttacker?.();
  const target = event.npc ?? event.target;
  if (!attacker || !target || (typeof attacker.isPlayer === "function" && !attacker.isPlayer())) return;
  recordPlayerStyleHit(attacker, target, event);
}

function onPlayerHitModify(event) {
  if (!isEnabled() || !event) return;
  const player = event.player;
  if (!player || isBot(player)) return;
  const active = activeContracts.get(userKeyOf(player));
  if (!active) return;
  const contract = CONTRACTS[active.key];
  if (!contract) return;

  // Backward-compatible mock path when tests pass event.target directly
  if (event.target && npcMatchesContract(event.target, contract)) {
    recordPlayerStyleHit(player, event.target, event);
    return;
  }

  // Real PluginPlayerHitModifyEvent carries { player, hit }; attacker is hit.getAttacker()
  const attacker = event.attacker ?? event.hit?.getAttacker?.();
  if (attacker && npcMatchesContract(attacker, contract)) {
    const dmg = Number(event.hit?.getTotalDamage?.() ?? 0);
    if (dmg > 0 && contract.damageAmp > 1) {
      try { event.hit.setTotalDamage(Math.max(dmg + 1, Math.round(dmg * contract.damageAmp))); } catch { /* mock */ }
    }
    active.hitCount += 1;
    if (contract.rule === "floor_hazard" && active.hitCount % 3 === 0) {
      const loc = player.getLocation?.();
      if (loc) {
        const x = loc.getX();
        const y = loc.getY();
        const z = loc.getZ?.() ?? 0;
        const Location = getCore()?.Location;
        const tile = Location ? new Location(x, y, z) : { x, y, z, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
        const Graphic = getCore()?.Graphic;
        try { player.getPacketSender?.()?.sendGraphic?.(Graphic ? new Graphic(157) : { id: 157 }, tile); } catch { /* mock */ }
        try { player.getPacketSender?.()?.sendSoundEffect?.(156, 1, 0); } catch { /* mock */ }
        tell(player, "<col=ff3300>[Contract Hazard]</col> The floor ignites beneath you — step off!");
        scheduleHazard(player, tile, 18);
      }
    }
  }
}

function onNpcDeath(event) {
  if (!isEnabled() || !event) return;
  const player = event.killer ?? event.player;
  const npc = event.npc;
  if (!player || !npc || isBot(player)) return;
  const k = userKeyOf(player);
  const active = activeContracts.get(k);
  if (!active) return;
  const contract = CONTRACTS[active.key];
  if (!contract || !npcMatchesContract(npc, contract)) return;

  activeContracts.delete(k);

  if (contract.rule === "two_styles" && active.stylesUsed.size < 2) {
    tell(player, "<col=ff0000>[Contract Failed]</col> " + contract.contractName + " required dealing damage with at least 2 combat styles (used " + active.stylesUsed.size + ").");
    return;
  }

  const state = getState(player);
  const isFirstClear = !state.completed.includes(contract.key);
  if (isFirstClear) state.completed.push(contract.key);
  state.totalClears += 1;
  saveState(player, state);

  const featured = weeklyFeaturedKeys().includes(contract.key);
  const tokens = contract.baseTokens * (featured ? 2 : 1);
  giveItemOrBank(player, BOSS_TOKEN_ID, tokens, tokens + " Boss tokens");
  tell(player, "<col=00cc66>[Contract Completed]</col> Cleared " + contract.bossName + " (" + contract.contractName + ")! Earned +" + tokens + " Boss Tokens" + (featured ? " (2x Weekly Rotation!)" : "") + ".");

  if (isFirstClear) {
    giveItemOrBank(player, COSMETIC_KIT_BOX_ID, 1, "Cosmetic ornament kit mystery box");
    tell(player, "<col=00ffff>[Contract First Clear]</col> Unlocked title <col=ffff00>" + contract.title.plain + "</col> (::title " + contract.title.plain + ") and received 1 Cosmetic ornament kit mystery box!");
  }
}

function handleCommand(event) {
  const { player, parts } = event ?? {};
  if (event && typeof event === "object") event.handled = true;
  if (!isEnabled()) {
    tell(player, "Boss challenge contracts are currently disabled.");
    return true;
  }
  const sub = String(parts?.[1] ?? "").trim().toLowerCase();
  if (sub === "start" || sub === "accept") {
    startContract(player, parts.slice(2).join(" "));
    return true;
  }
  if (sub === "cancel" || sub === "stop") {
    cancelContract(player);
    return true;
  }
  const featured = weeklyFeaturedKeys();
  const state = getState(player);
  const active = activeContracts.get(userKeyOf(player));
  tell(player, "<col=00ffff>=== Boss Challenge Contracts (::contract start <boss>) ===</col>");
  tell(player, "Weekly 2x Token Rotation: <col=ffff00>" + featured.map((k) => CONTRACTS[k].bossName).join(", ") + "</col>");
  if (active) tell(player, "Active Contract: <col=00cc66>" + CONTRACTS[active.key].bossName + " — " + CONTRACTS[active.key].contractName + "</col> (::contract cancel to drop)");
  for (const k of CONTRACT_KEYS) {
    const c = CONTRACTS[k];
    const done = state.completed.includes(k) ? " [Cleared]" : "";
    const wk = featured.includes(k) ? " [2x Weekly]" : "";
    tell(player, "  " + k + ": " + c.contractName + " — " + c.desc + wk + done);
  }
  return true;
}

module.exports = {
  name: "ValBossContracts",
  description: "Optional Boss Challenge Contracts (::contract) for Vorkath, Zulrah, Cerberus, and the 4 GWD generals with weekly 2x rotation, first-clear titles/cosmetic boxes, and Boss Token rewards.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Enable Optional Boss Challenge Contracts (::contract)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Adds optional challenge contracts for Vorkath, Zulrah, Cerberus, Graardor, Zilyana, K'ril, and Kree'arra with weekly 2x rotation, first-clear titles/cosmetics, and Boss Token rewards.",
    },
  },
  SWITCH,
  ATTR,
  BOSS_TOKEN_ID,
  COSMETIC_KIT_BOX_ID,
  CONTRACTS,
  CONTRACT_KEYS,
  isEnabled,
  getState,
  weeklyFeaturedKeys,
  getUnlockedContractTitles,
  startContract,
  cancelContract,
  handleCommand,
  _test: {
    attach(pluginApi) { api = pluginApi; core = pluginApi?.core ?? null; },
    setNow(fn) { nowFn = fn || (() => Date.now()); },
    setHooks(next) { Object.assign(hooks, next); },
    onPlayerHitModify,
    onNpcHitModify,
    onNpcDeath,
    resetState() {
      activeContracts.clear();
      hooks.scheduleTask = null;
      hooks.giveItem = null;
      nowFn = () => Date.now();
    },
  },
  register(pluginApi) {
    api = pluginApi;
    core = pluginApi?.core ?? null;
    pluginApi.persistAttribute?.(ATTR, { completed: [], totalClears: 0 });
    pluginApi.registerCommand("contract", handleCommand, undefined, "Optional Boss Challenge Contracts");
    pluginApi.registerCommand("contracts", handleCommand, undefined, "Optional Boss Challenge Contracts");
    pluginApi.onPlayerHitModify?.(onPlayerHitModify);
    pluginApi.onNpcHitModify?.(onNpcHitModify);
    pluginApi.onNpcDeath?.(onNpcDeath);
    pluginApi.onCustomEvent("val:titles:collect", (ev) => {
      if (!isEnabled() || !ev?.player || !Array.isArray(ev.titles)) return;
      for (const t of getUnlockedContractTitles(ev.player)) ev.titles.push(t);
    });
    pluginApi.onPlayerLogout?.(({ player }) => activeContracts.delete(userKeyOf(player)));
  },
};
