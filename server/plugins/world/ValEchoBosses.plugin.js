"use strict";
/**
 * Val (MAR-174): Normal-account Echo Bosses, Universal Echo Orb, Echo Rewards,
 * Echo Cosmetic Ornament Kits, Blood Torva Milestone, and Echo Titles.
 *
 * Switch: Val:echoBosses (ON live outside node --test; OFF under node --test; explicit boolean wins).
 */

const fs = require("node:fs");
const path = require("node:path");
const ORBS_DATA = require("../modes/data/league-echo-orbs.json");

const SWITCH = "Val:echoBosses";
const DRY_SWITCH = "Val:echoDryProtection";
const CHOICE_SWITCH = "Val:echoOrbChoice";
// Fourth inventory option is right-click only; left-click still selects the orb for Use.
const CHOICE_CLICK = 4;
const ORB_BOSS_DRY_CAP = 150;
const ORB_RAID_DRY_CAP = 30;
const ECHO_GEAR_DRY_START = 100;
const ECHO_GEAR_DRY_CAP = 150;
const ATTR = "val:echoBosses";
const UNIVERSAL_ECHO_ORB_ID = 50051;
const COINS_ID = 995;
const BOSS_MYSTERY_BOX_ID = 50007;
const BLOOD_TORVA_KIT_ID = 28336;
const ECHO_ORNAMENT_KITS = Object.freeze([
  30443, // Echo virtus ornament kit
  30432, // Echo venator bow ornament kit
  30451, // Echo ahrim's ornament kit
]);

const ECHO_GP_REWARD = 10_000_000;
const ORB_BOSS_RATE = 75;   // 1/75 from any boss
const ORB_RAID_RATE = 15;   // 1/15 from any raid clear
const BMB_RATE = 10;        // 1/10 Boss Mystery Box per Echo kill
const ECHO_KIT_RATE = 50;   // 1/50 Echo cosmetic ornament kit per Echo kill
const ECHO_GEAR_RATE = 100; // exact 1/100 real Echo equipment per Echo kill
const NPC_BOSS_PARAM = 1361;
let overrideBossIds = null;

const ALL_ECHO_BOSSES = Object.freeze(Object.keys(ORBS_DATA.orbs || {}));

const ECHO_TITLES = Object.freeze({
  hunter: { key: "echo-hunter", plain: "Echo Hunter", formatted: "<col=00cccc>Echo Hunter</col>", source: "Echo Bosses (1st kill)" },
  slayer: { key: "echo-slayer", plain: "Echo Slayer", formatted: "<col=cc2222>Echo Slayer</col>", source: "Echo Bosses (All 9 Echo bosses)" },
  awakened: { key: "echo-awakened", plain: "the Awakened", formatted: "<col=aa44ff>the Awakened</col>", source: "Echo Bosses (100 Echo kills)" },
});

let api = null;

function isTestProcess() {
  return process.argv.includes("--test") || Boolean(process.env.NODE_TEST_CONTEXT);
}

function isEnabled(pluginApi = api) {
  const a = pluginApi || api;
  const raw = a?.getPluginConfig?.(SWITCH, undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function isDryProtectionEnabled(pluginApi = api) {
  if (!isEnabled(pluginApi)) return false;
  const a = pluginApi || api;
  const raw = a?.getPluginConfig?.(DRY_SWITCH, undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function echoGearChanceForDryKills(dryKills) {
  const dry = Math.max(0, Math.floor(Number(dryKills) || 0));
  if (dry >= ECHO_GEAR_DRY_CAP) return 1;
  const base = 1 / ECHO_GEAR_RATE; // 0.01
  if (dry < ECHO_GEAR_DRY_START) return base;
  // Ramps smoothly from 1% at 100 dry kills up to ~10% at 149 dry kills, then 100% at 150
  const steps = dry - ECHO_GEAR_DRY_START + 1; // 1..50
  return Math.min(0.25, base + steps * 0.0018);
}

function overrideBosses() {
  if (overrideBossIds) return overrideBossIds;
  overrideBossIds = new Set();
  try {
    const raw = fs.readFileSync(path.join(__dirname, "../../data/definitions/npc-drop-overrides.json"), "utf8");
    const overrides = JSON.parse(raw);
    for (const id of Object.keys(overrides.bossNpcs ?? {}).map(Number)) {
      if (Number.isInteger(id)) overrideBossIds.add(id);
    }
  } catch { /* no overrides */ }
  return overrideBossIds;
}

function isBossNpc(npc, explicitNpcId) {
  if (npc?.getDefinition?.()?.isBoss?.() === true) return true;
  const id = Number(explicitNpcId ?? npc?.getId?.() ?? npc?.getDefinition?.()?.getId?.());
  if (!Number.isInteger(id) || id < 0) return false;
  if (overrideBosses().has(id)) return true;
  try { return Number.isInteger(api?.core?.CacheDefinitions?.getNpc?.(id)?.params?.get?.(NPC_BOSS_PARAM)); } catch { return false; }
}

function isBot(player) {
  return !player || player.isBot === true || player.isPlayerBot === true ||
    (typeof player.getAttribute === "function" && Boolean(player.getAttribute("bot:isBot")));
}

function getLeagueType(player, pluginApi = api) {
  if (!player) return null;
  const a = pluginApi || api;
  if (!a?.emitCustomEvent) return null;
  const query = { player, league: null };
  a.emitCustomEvent("league:profile", query);
  return Number.isSafeInteger(query.league) ? query.league : null;
}

function getState(player) {
  const raw = player?.getAttribute?.(ATTR);
  if (raw && typeof raw === "object") {
    return {
      kills: raw.kills && typeof raw.kills === "object" ? { ...raw.kills } : {},
      totalKills: Number.isSafeInteger(raw.totalKills) ? raw.totalKills : 0,
      bossesDefeated: Array.isArray(raw.bossesDefeated) ? [...raw.bossesDefeated] : [],
      bloodTorvaClaimed: Boolean(raw.bloodTorvaClaimed),
      dryBossOrbKills: Number.isSafeInteger(raw.dryBossOrbKills) ? raw.dryBossOrbKills : 0,
      dryRaidOrbClears: Number.isSafeInteger(raw.dryRaidOrbClears) ? raw.dryRaidOrbClears : 0,
      dryEchoGearKills: Number.isSafeInteger(raw.dryEchoGearKills) ? raw.dryEchoGearKills : 0,
    };
  }
  return {
    kills: {},
    totalKills: 0,
    bossesDefeated: [],
    bloodTorvaClaimed: false,
    dryBossOrbKills: 0,
    dryRaidOrbClears: 0,
    dryEchoGearKills: 0,
  };
}

function saveState(player, state) {
  player?.setAttribute?.(ATTR, state);
}

function giveItemOrBank(player, itemId, amount, label) {
  if (!player || !amount || amount <= 0) return;
  const inv = player.getInventory?.();
  const def = api?.core?.ItemDefinition?.forId?.(itemId);
  const stackable = Boolean(def?.isStackable?.());
  const fitsInv = inv && (stackable ? (inv.contains?.(itemId) || inv.getFreeSlots?.() >= 1) : (inv.getFreeSlots?.() >= amount));
  if (fitsInv && typeof inv.add === "function") {
    inv.add(itemId, amount);
    return;
  }
  const bank = player.getBank?.(0);
  if (bank && typeof bank.add === "function") {
    bank.add(itemId, amount);
    player.sendMessage?.(`<col=005f00>Your ${label || "reward"} was sent to your bank.</col>`);
  }
}

function getUnlockedEchoTitles(player) {
  const s = getState(player);
  const out = [];
  if (s.totalKills >= 1) out.push({ ...ECHO_TITLES.hunter });
  if (ALL_ECHO_BOSSES.length > 0 && ALL_ECHO_BOSSES.every((b) => s.bossesDefeated.includes(b))) {
    out.push({ ...ECHO_TITLES.slayer });
  }
  if (s.totalKills >= 100) out.push({ ...ECHO_TITLES.awakened });
  return out;
}

function broadcast(msg) {
  try {
    const players = api?.core?.World?.getPlayers?.();
    if (!players) return;
    for (const p of players) {
      if (p && !isBot(p)) p.sendMessage?.(msg);
    }
  } catch { /* ignore */ }
}

const CHOICES = Object.freeze({
  "king-black-dragon": "Echo King Black Dragon",
  "cerberus": "Echo Cerberus",
  "kalphite-queen": "Echo Kalphite Queen",
  "thermonuclear-smoke-devil": "Echo Thermonuclear Smoke Devil",
  "grotesque-guardians": "Echo Grotesque Guardians",
  "dagannoth-kings": "Echo Dagannoth Kings",
  "amoxliatl": "Echo Amoxliatl",
  "hespori": "Echo Hespori",
  "corrupted-hunllef": "Echo Corrupted Hunllef",
});
const CHOICE_PAGES = [
  ["king-black-dragon", "cerberus", "kalphite-queen"],
  ["thermonuclear-smoke-devil", "grotesque-guardians", "dagannoth-kings"],
  ["amoxliatl", "hespori", "corrupted-hunllef"],
];

function isChoiceEnabled(pluginApi = api) {
  const a = pluginApi || api;
  if (!isEnabled(a)) return false;
  const raw = a?.getPluginConfig?.(CHOICE_SWITCH, undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function sessionToken(player) {
  const query = { player, token: null };
  api.emitCustomEvent("echo-boss:session", query);
  return query.token;
}

/** Normal accounts enter through the same boss controllers, paying with the universal orb. */
function startNormalEcho(player, boss, direct = false) {
  if (!isEnabled() || !player || isBot(player)) return false;
  if (getLeagueType(player) !== null) {
    player.sendMessage?.("The universal Echo orb is for normal accounts. League accounts use their regional Echo orbs.");
    return false;
  }
  if (!ORBS_DATA.orbs?.[boss]) return false;
  if (!player.getInventory?.()?.contains?.(UNIVERSAL_ECHO_ORB_ID)) {
    player.sendMessage?.("You need an Echo orb to awaken this Echo boss.");
    return false;
  }
  if (sessionToken(player)) {
    player.sendMessage?.("You are already in an Echo boss fight.");
    return false;
  }
  // The League helper only accepts League accounts carrying a regional orb.
  const request = { player, boss, handled: false };
  if (direct) {
    request.direct = true;
    request.fromEchoOrb = true;
  }
  api.emitCustomEvent("echo-boss:start", request);
  if (sessionToken(player)) return true;
  if (player.getInventory?.()?.contains?.(UNIVERSAL_ECHO_ORB_ID)) {
    player.sendMessage?.(request.handled
      ? "The Echo fight did not start. Check the requirements for this boss."
      : "This Echo fight is currently unavailable.");
  }
  return false;
}

function canChooseDirectly(player) {
  if (!isChoiceEnabled()) {
    player.sendMessage?.("Choosing an Echo fight from the orb is currently disabled.");
    return false;
  }
  if (player.isRegistered?.() === false || player.getHitpoints?.() <= 0) return false;
  if (getLeagueType(player) !== null) {
    player.sendMessage?.("The universal Echo orb is for normal accounts. League accounts use their regional Echo orbs.");
    return false;
  }
  if (!player.getInventory?.()?.contains?.(UNIVERSAL_ECHO_ORB_ID)) {
    player.sendMessage?.("You need an Echo orb in your inventory to choose a fight.");
    return false;
  }
  if (player.getPrivateArea?.() || sessionToken(player)) {
    player.sendMessage?.("Leave your current instance before choosing an Echo fight from your orb.");
    return false;
  }
  if ((player.getWildernessLevel?.() ?? 0) > 0) {
    player.sendMessage?.("Leave the Wilderness before choosing an Echo fight from your orb.");
    return false;
  }
  if (api.core?.CombatFactory?.inCombat?.(player)) {
    player.sendMessage?.("You can't choose an Echo fight during combat.");
    return false;
  }
  if (api.core?.TeleportHandler && !api.core.TeleportHandler.checkReqs(player, player.getLocation())) return false;
  return true;
}

function onChooseFight(event) {
  const { player } = event ?? {};
  if (!player || event.itemId !== UNIVERSAL_ECHO_ORB_ID || event.clickType !== CHOICE_CLICK) return;
  event.handled = true;
  if (player.getInventory?.()?.getItems?.()?.[event.slot]?.getId?.() !== UNIVERSAL_ECHO_ORB_ID) return;
  if (!canChooseDirectly(player)) return;
  const origin = player.getLocation().clone();
  const privateArea = player.getPrivateArea?.();
  let finished = false;

  const valid = () => {
    if (finished) return false;
    const at = player.getLocation?.();
    if (player.isRegistered?.() === false || player.getHitpoints?.() <= 0 ||
        player.getPrivateArea?.() !== privateArea || !at ||
        at.getX() !== origin.getX() || at.getY() !== origin.getY() || at.getZ() !== origin.getZ()) {
      finished = true;
      player.sendMessage?.("The Echo fight selection was cancelled because you moved or are no longer able to enter.");
      return false;
    }
    return true;
  };

  const show = (page) => {
    if (finished) return;
    let selected = false;
    const once = (fn) => () => {
      if (selected || !valid()) return;
      selected = true;
      fn();
    };
    const pairs = [];
    for (const boss of CHOICE_PAGES[page]) {
      pairs.push(CHOICES[boss], once(() => {
        finished = true;
        if (canChooseDirectly(player)) startNormalEcho(player, boss, true);
      }));
    }
    const next = (page + 1) % CHOICE_PAGES.length;
    pairs.push(page === CHOICE_PAGES.length - 1 ? "Back to first page." : "More Echo fights...", once(() => show(next)));
    pairs.push("Cancel", once(() => { finished = true; }));
    api.sendMultiChatboxPrompt(player,
      "Choose an Echo fight (" + (page + 1) + "/" + CHOICE_PAGES.length + "). Costs 1 Echo orb.", ...pairs);
  };
  show(0);
}

function onEntryPrompt(event) {
  if (!isEnabled() || !event || event.handled) return;
  const { player, boss, enter } = event;
  if (!player || typeof enter !== "function" || isBot(player)) return;
  if (getLeagueType(player) !== null) return;
  const orbRow = ORBS_DATA.orbs?.[boss];
  if (!orbRow) return;
  const inv = player.getInventory?.();
  if (!inv?.contains?.(UNIVERSAL_ECHO_ORB_ID)) return;

  const origin = player.getLocation?.()?.clone?.();
  const privateArea = player.getPrivateArea?.();
  let answered = false;
  const canAnswer = () => {
    if (answered || player.isRegistered?.() === false || player.getHitpoints?.() <= 0) return false;
    if (player.getPrivateArea?.() !== privateArea) return false;
    if (!origin) return true;
    const at = player.getLocation?.();
    return at && at.getX() === origin.getX() && at.getY() === origin.getY() && at.getZ() === origin.getZ();
  };

  const title = (orbRow.title || `Fight the Echo of ${boss}?`) + " (Consumes 1 Echo orb)";
  const accept = () => {
    if (!canAnswer()) {
      if (!answered) player.sendMessage?.("The Echo fight was cancelled because you moved or are no longer able to enter.");
      return;
    }
    answered = true;
    if (!player.getInventory?.()?.contains?.(UNIVERSAL_ECHO_ORB_ID)) {
      player.sendMessage?.("You need an Echo orb to awaken this Echo boss.");
      return;
    }
    startNormalEcho(player, boss);
  };
  const decline = () => {
    if (!canAnswer()) return;
    answered = true;
    enter();
  };

  const shown = api.sendMultiChatboxPrompt?.(player, title, "Yes, use 1 Echo orb.", accept, "No, fight normal boss.", decline);
  if (shown !== false) event.handled = true;
}

function onNpcDropsChance(event) {
  if (!isEnabled() || !event) return;
  const npc = event.npc;
  if (!npc?.getAttribute?.("echo-boss:encounter")) return;
  if (getLeagueType(event.player) !== null) return;
  if (typeof event.chance === "number" && event.chance > 0 && event.chance < 1) {
    const isRareOrPet = event.isPet === true || event.rare === true || event.unique === true || event.chance <= 0.05;
    if (isRareOrPet) {
      event.chance = Math.min(1, event.chance * 5);
    }
  }
}

function onNpcDropsRoll(event, random = Math.random) {
  if (!isEnabled() || !event) return;
  const player = event.player;
  if (!player || isBot(player)) return;

  if (!event.echo && event.npc?.getAttribute?.("echo-boss:encounter") && getLeagueType(player) === null) {
    if (Array.isArray(event.drops)) {
      for (const drop of event.drops) {
        if (!drop || !Number.isSafeInteger(drop.amount) || drop.amount <= 0) continue;
        const def = api?.core?.ItemDefinition?.forId?.(drop.itemId);
        const isStackableOrNoted = Boolean(def?.isStackable?.() || def?.isNoted?.());
        if (isStackableOrNoted || drop.amount > 1) {
          drop.amount = Math.min(0x7fffffff, drop.amount * 3);
        }
      }
    }
    return;
  }

  if (event.echo || event.countKill === false) return;
  const src = String(event.source ?? "").toLowerCase();
  const dryOn = isDryProtectionEnabled();
  if (src.includes("chambers") || src.includes("cox") || src.includes("olm")) {
    const state = dryOn ? getState(player) : null;
    if (state) state.dryRaidOrbClears += 1;
    const guaranteed = Boolean(state && state.dryRaidOrbClears >= ORB_RAID_DRY_CAP);
    if (guaranteed || random() * ORB_RAID_RATE < 1) {
      if (state) state.dryRaidOrbClears = 0;
      if (Array.isArray(event.drops)) event.drops.push({ itemId: UNIVERSAL_ECHO_ORB_ID, amount: 1 });
      else giveItemOrBank(player, UNIVERSAL_ECHO_ORB_ID, 1, "Echo orb");
      player.sendMessage?.(guaranteed
        ? "<col=00cccc>Dry-streak protection! You received a guaranteed universal Echo orb from your raid clear!</col>"
        : "<col=005f00>You received a universal Echo orb from your raid clear!</col>");
    }
    if (state) saveState(player, state);
    return;
  }
  if (isBossNpc(event.npc, event.npcId)) {
    const state = dryOn ? getState(player) : null;
    if (state) state.dryBossOrbKills += 1;
    const guaranteed = Boolean(state && state.dryBossOrbKills >= ORB_BOSS_DRY_CAP);
    if (guaranteed || random() * ORB_BOSS_RATE < 1) {
      if (state) state.dryBossOrbKills = 0;
      if (Array.isArray(event.drops)) event.drops.push({ itemId: UNIVERSAL_ECHO_ORB_ID, amount: 1 });
      else giveItemOrBank(player, UNIVERSAL_ECHO_ORB_ID, 1, "Echo orb");
      player.sendMessage?.(guaranteed
        ? "<col=00cccc>Dry-streak protection! You received a guaranteed Echo orb!</col>"
        : "<col=005f00>You received a rare drop: Echo orb!</col>");
    }
    if (state) saveState(player, state);
  }
}

function awardRaidEchoOrb(player, random = Math.random) {
  if (!isEnabled() || !player || isBot(player)) return;
  const dryOn = isDryProtectionEnabled();
  const state = dryOn ? getState(player) : null;
  if (state) state.dryRaidOrbClears += 1;
  const guaranteed = Boolean(state && state.dryRaidOrbClears >= ORB_RAID_DRY_CAP);
  if (guaranteed || random() * ORB_RAID_RATE < 1) {
    if (state) state.dryRaidOrbClears = 0;
    giveItemOrBank(player, UNIVERSAL_ECHO_ORB_ID, 1, "Echo orb");
    player.sendMessage?.(guaranteed
      ? "<col=00cccc>Dry-streak protection! You received a guaranteed universal Echo orb from your raid clear!</col>"
      : "<col=005f00>You received a universal Echo orb from your raid clear!</col>");
  }
  if (state) saveState(player, state);
}

function recordEchoGearRoll(player, gotGear) {
  if (!player || isBot(player) || !isDryProtectionEnabled()) return;
  const state = getState(player);
  state.dryEchoGearKills = gotGear ? 0 : state.dryEchoGearKills + 1;
  saveState(player, state);
}

function handleDryCommand(event) {
  const { player } = event || {};
  if (!player) return;
  // The dry streak tracker owns ::dry; Echo protection stays on ::dry echo while it is on.
  const tail = (Array.isArray(event.parts) && event.parts.length ? event.parts.slice(1).join(" ") : String(event.raw ?? "").replace(/^\S+\s*/, "")).trim().toLowerCase();
  if (tail !== "echo" && dryTrackerOn()) return false;
  if (!isDryProtectionEnabled()) {
    player.sendMessage?.("Echo dry-streak protection is currently disabled.");
    return;
  }
  const s = getState(player);
  const gearPct = (echoGearChanceForDryKills(s.dryEchoGearKills + 1) * 100).toFixed(2);
  player.sendMessage?.("<col=00cccc>=== Echo Dry-Streak Protection (::dry) ===</col>");
  player.sendMessage?.(`Boss Echo Orb dry streak: <col=ffff00>${s.dryBossOrbKills}/${ORB_BOSS_DRY_CAP}</col> eligible boss kills (guaranteed at ${ORB_BOSS_DRY_CAP})`);
  player.sendMessage?.(`Raid Echo Orb dry streak: <col=ffff00>${s.dryRaidOrbClears}/${ORB_RAID_DRY_CAP}</col> raid clears (guaranteed at ${ORB_RAID_DRY_CAP})`);
  player.sendMessage?.(`Echo Gear dry streak: <col=ffff00>${s.dryEchoGearKills}/${ECHO_GEAR_DRY_CAP}</col> Echo kills (next kill chance: ${gearPct}%, guaranteed at ${ECHO_GEAR_DRY_CAP})`);
}

function dryTrackerOn() {
  const raw = api?.getPluginConfig?.("Val:dryStreakTracker", undefined);
  if (typeof raw === "boolean") return raw;
  return !isTestProcess();
}

function onEchoCredited(event, random = Math.random) {
  if (!isEnabled() || !event?.player || isBot(event.player)) return;
  const player = event.player;
  if (getLeagueType(player) !== null) return;
  const boss = String(event.boss || "");
  const state = getState(player);
  const prevTotal = state.totalKills;
  const prevAll = ALL_ECHO_BOSSES.length > 0 && ALL_ECHO_BOSSES.every((b) => state.bossesDefeated.includes(b));

  state.kills[boss] = (state.kills[boss] || 0) + 1;
  state.totalKills = prevTotal + 1;
  if (boss && !state.bossesDefeated.includes(boss)) state.bossesDefeated.push(boss);

  giveItemOrBank(player, COINS_ID, ECHO_GP_REWARD, "10,000,000 coins");
  player.sendMessage?.(`<col=005f00>Echo victory! You receive 10,000,000 gp (Total Echo kills: ${state.totalKills}).</col>`);

  if (random() * BMB_RATE < 1) {
    giveItemOrBank(player, BOSS_MYSTERY_BOX_ID, 1, "Boss mystery box");
    player.sendMessage?.("<col=ff8800>Bonus Echo reward: Boss mystery box!</col>");
  }

  if (random() * ECHO_KIT_RATE < 1) {
    const kitId = ECHO_ORNAMENT_KITS[Math.floor(random() * ECHO_ORNAMENT_KITS.length)];
    const kitName = api?.core?.ItemDefinition?.forId?.(kitId)?.getName?.() || "Echo ornament kit";
    giveItemOrBank(player, kitId, 1, kitName);
    broadcast(`<col=aa44ff>[Echo] ${player.getUsername?.() || "A player"} received a rare ${kitName} from Echo ${boss}!</col>`);
  }

  if (prevTotal === 0 && state.totalKills >= 1) {
    player.sendMessage?.("<col=00cccc>Title unlocked: Echo Hunter! Equip it with ::title Echo Hunter</col>");
  }

  const nowAll = ALL_ECHO_BOSSES.length > 0 && ALL_ECHO_BOSSES.every((b) => state.bossesDefeated.includes(b));
  if (nowAll && !state.bloodTorvaClaimed) {
    state.bloodTorvaClaimed = true;
    giveItemOrBank(player, BLOOD_TORVA_KIT_ID, 1, "Ancient blood ornament kit");
    player.sendMessage?.("<col=cc2222>Echo Slayer unlocked! You defeated every Echo boss and received the Ancient blood ornament kit (Blood Torva)!</col>");
    if (!prevAll) {
      broadcast(`<col=cc2222>[Echo Slayer] ${player.getUsername?.() || "A player"} defeated EVERY Echo boss and earned the Blood Torva ornament kit!</col>`);
    }
  }

  if (prevTotal < 100 && state.totalKills >= 100) {
    player.sendMessage?.("<col=aa44ff>Title unlocked: the Awakened (100 Echo kills)! Equip it with ::title the Awakened</col>");
    broadcast(`<col=aa44ff>[Echo] ${player.getUsername?.() || "A player"} reached 100 Echo boss kills and unlocked "the Awakened"!</col>`);
  }

  saveState(player, state);
}

function handleEchoCommand({ player }) {
  if (!isEnabled()) {
    player.sendMessage?.("Echo Bosses are currently disabled.");
    return;
  }
  const s = getState(player);
  const missing = ALL_ECHO_BOSSES.filter((b) => !s.bossesDefeated.includes(b));
  player.sendMessage?.(`<col=00cccc>=== Echo Bosses (Total Kills: ${s.totalKills}) ===</col>`);
  player.sendMessage?.(`Defeated: ${s.bossesDefeated.length}/${ALL_ECHO_BOSSES.length}${missing.length ? " | Remaining: " + missing.join(", ") : " (ALL DEFEATED — Echo Slayer!)"}`);
  player.sendMessage?.("Bring a universal Echo orb to any Echo boss entrance to awaken its Echo form (1 orb = 1 fight).");
  const titles = getUnlockedEchoTitles(player).map((t) => t.plain);
  player.sendMessage?.("Unlocked Echo titles: " + (titles.length ? titles.join(", ") : "None yet (kill 1 Echo boss for Echo Hunter)"));
}

module.exports = {
  name: "ValEchoBosses",
  description: "Opens Echo Bosses to normal accounts with a universal Echo orb (1/75 bosses, 1/15 raids), 10M gp + 3x loot + 5x uniques/pets + 1/10 BMB + 1/100 Echo gear, Echo ornament kits, Blood Torva milestone, and Echo titles.",
  config: {
    [CHOICE_SWITCH]: {
      type: "boolean",
      label: "Choose Echo Fight from Universal Orb",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Right-click the universal Echo orb and choose any of the nine Echo boss fights to enter directly.",
    },
    [DRY_SWITCH]: {
      type: "boolean",
      label: "Enable Echo Dry-Streak Protection (::dry)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Guarantees a universal Echo orb after 150 eligible boss kills or 30 raids, ramps Echo gear chance after 100 dry kills with a guarantee at 150, and adds ::dry.",
    },
    [SWITCH]: {
      type: "boolean",
      label: "Enable Normal-Account Echo Bosses",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Allows non-league accounts to use universal Echo orbs (50051) to fight harder Echo bosses for 10M gp, 3x normal loot, 5x uniques/pets, 1/10 BMB, 1/100 Echo gear, Echo ornament kits, Blood Torva milestone, and titles.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    pluginApi.persistAttribute?.(ATTR, { kills: {}, totalKills: 0, bossesDefeated: [], bloodTorvaClaimed: false });
    pluginApi.onCustomEvent("echo-boss:entry", onEntryPrompt);
    pluginApi.onItemAction("Echo orb", { "Choose fight": onChooseFight });
    pluginApi.onCustomEvent("echo-boss:credited", (ev) => onEchoCredited(ev));
    pluginApi.onCustomEvent("npc-drops:chance", onNpcDropsChance);
    pluginApi.onCustomEvent("npc-drops:roll", (ev) => onNpcDropsRoll(ev));
    pluginApi.onCustomEvent("tob:completed", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      for (const p of players) awardRaidEchoOrb(p);
    });
    pluginApi.onCustomEvent("toa:raid-won", (ev) => {
      const players = Array.isArray(ev?.players) ? ev.players : (ev?.player ? [ev.player] : []);
      for (const p of players) awardRaidEchoOrb(p);
    });
    pluginApi.onCustomEvent("val:titles:collect", (ev) => {
      if (!isEnabled() || !ev?.player || !Array.isArray(ev.titles)) return;
      for (const t of getUnlockedEchoTitles(ev.player)) ev.titles.push(t);
    });
    pluginApi.registerCommand("echo", handleEchoCommand, undefined, "View your Echo Boss progress and titles");
    pluginApi.registerCommand("echobosses", handleEchoCommand, undefined, "View your Echo Boss progress and titles");
    pluginApi.registerCommand("dry", handleDryCommand, undefined, "View your Echo Orb and Echo Gear dry-streak protection progress");
  },
  SWITCH,
  DRY_SWITCH,
  ORB_BOSS_DRY_CAP,
  ORB_RAID_DRY_CAP,
  ECHO_GEAR_DRY_START,
  ECHO_GEAR_DRY_CAP,
  isDryProtectionEnabled,
  echoGearChanceForDryKills,
  recordEchoGearRoll,
  handleDryCommand,
  ATTR,
  UNIVERSAL_ECHO_ORB_ID,
  ECHO_ORNAMENT_KITS,
  BLOOD_TORVA_KIT_ID,
  ECHO_GP_REWARD,
  ORB_BOSS_RATE,
  ORB_RAID_RATE,
  BMB_RATE,
  ECHO_KIT_RATE,
  ECHO_GEAR_RATE,
  ALL_ECHO_BOSSES,
  ECHO_TITLES,
  isEnabled,
  isBossNpc,
  getState,
  getUnlockedEchoTitles,
  _test: {
    onEntryPrompt,
    isChoiceEnabled,
    onNpcDropsChance,
    onNpcDropsRoll,
    onEchoCredited,
    awardRaidEchoOrb,
    handleEchoCommand,
    setApi(v) { api = v; },
  },
};
