/**
 * Val: Barrows pets, an item sink for Barrows gear (Alora's Aug 2026 "Barrows pets").
 *
 * - Every brother killed in a run rolls 1/3,000 for the Barrows slime when the rewards chest is looted
 *   (six brothers = six rolls, about 1/500 per full chest). The chest's own loot is never touched: the
 *   roll runs on "barrows:chest-looted", after the loot has been handed over.
 * - The slime is a real follower of the Pets plugin (pets:extensions): Drop summons it, Pick-up returns
 *   it, logout/login keep it out, and it is saved like any other pet.
 * - Using 3 of one brother's armour sets (3 boxed sets, or 3 of each of his 4 pieces, unbroken or "100",
 *   noted or not) on the slime item, the slime follower or the Strange Old Man at Barrows unlocks that
 *   brother's jr form. The base slime is needed first. The 12 pieces (or 3 boxes) go for good.
 * - Unlocked forms are switched with Metamorphosis / Talk-to on the follower, or ::barrowspets <brother>.
 * - The unlock is saved on the player (val:barrows-pets). If the slime goes missing (destroyed, lost),
 *   ::barrowspets reclaim gives it back.
 *
 * Visuals: custom definitions cloned from real cache entries, sent to the browser client at login by
 * Catalog.CacheEditor like the World Boss / Boss Rush custom NPCs. Item 50045 "Barrows slime" is the
 * Swamp cave slime (4520); NPC 50045 is the Cave slime (480) at 60% size; NPCs 50046-50051 are the six
 * brothers (1672-1677) at 45% size, named "<Brother> jr".
 *
 * Switch "Val:barrowsPets": unset in world.json; ON live outside node --test, OFF under node --test.
 */
const Barrows = require("./Barrows.plugin");

const SWITCH = "Val:barrowsPets";
const ATTRIBUTE = "val:barrows-pets";
const DEFINITION_SOURCE = "ValBarrowsPets";
const DROP_ODDS = 3000;
const SETS_NEEDED = 3;
const PIECES_PER_SET = 4;

const PET_ITEM = 50045;
const SLIME_NPC = 50045;
const STRANGE_OLD_MAN = 1671;
/** Brother order is Barrows.plugin.js BROTHERS: Ahrim, Dharok, Guthan, Karil, Torag, Verac. */
const BROTHERS = [
  { key: "ahrim", name: "Ahrim", pet: "Ahrim jr", npc: 50046, base: 1672, pieces: [4708, 4712, 4714, 4710], box: 12881 },
  { key: "dharok", name: "Dharok", pet: "Dharok jr", npc: 50047, base: 1673, pieces: [4716, 4720, 4722, 4718], box: 12877 },
  { key: "guthan", name: "Guthan", pet: "Guthan jr", npc: 50049, base: 1674, pieces: [4724, 4728, 4730, 4726], box: 12873 },
  { key: "karil", name: "Karil", pet: "Karil jr", npc: 50050, base: 1675, pieces: [4732, 4736, 4738, 4734], box: 12883 },
  { key: "torag", name: "Torag", pet: "Torag jr", npc: 50051, base: 1676, pieces: [4745, 4749, 4751, 4747], box: 12879 },
  { key: "verac", name: "Verac", pet: "Verac jr", npc: 50052, base: 1677, pieces: [4753, 4757, 4759, 4755], box: 12875 },
];
const BROTHER_NPCS = new Set(BROTHERS.map((b) => b.npc));
const SLIME_SCALE = 77; // 60% of 128
const BROTHER_SCALE = 58; // 45% of 128
const PET_ACTIONS = ["Talk-to", null, "Pick-up", "Metamorphosis", null];
const PREFIX = "<col=006600>[Barrows pets]</col> ";

let api = null;
let random = Math.random;

function core() {
  if (api?.core) return api.core;
  try {
    return require("../../dist/plugins/PluginManager").PluginManager.getCoreApi();
  } catch {
    return null;
  }
}

function pluginManager() {
  try {
    return require("../../dist/plugins/PluginManager").PluginManager;
  } catch {
    return null;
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

// ---- Definitions ---------------------------------------------------------------------------------

function customRows() {
  const rows = [
    { kind: "item", id: PET_ITEM, baseId: 4520, fields: { name: "Barrows slime", isTradable: false } },
    { kind: "npc", id: SLIME_NPC, baseId: 480, fields: { name: "Barrows slime", actions: [...PET_ACTIONS],
      widthScale: SLIME_SCALE, heightScale: SLIME_SCALE, combatLevel: 0, drawMapDot: false, isFollower: true } },
  ];
  for (const b of BROTHERS) {
    rows.push({ kind: "npc", id: b.npc, baseId: b.base, fields: { name: b.pet, actions: [...PET_ACTIONS],
      widthScale: BROTHER_SCALE, heightScale: BROTHER_SCALE, combatLevel: 0, drawMapDot: false, isFollower: true } });
  }
  return rows;
}

function copyBaseNpcCombatAnims(NpcDefinition, customId, baseId) {
  if (!NpcDefinition?.forId) return;
  const baseDef = NpcDefinition.forId(baseId);
  const customDef = NpcDefinition.forId(customId);
  if (!baseDef || !customDef || baseDef === NpcDefinition.DEFAULT || customDef === NpcDefinition.DEFAULT) return;
  if (typeof baseDef.getDeathAnim === "function") customDef.deathAnim = baseDef.getDeathAnim();
  if (typeof baseDef.getDefenceAnim === "function") customDef.defenceAnim = baseDef.getDefenceAnim();
  if (typeof baseDef.getDeathTicks === "function") customDef.deathTicks = baseDef.getDeathTicks();
}

function registerDefinitions() {
  const c = core();
  const CD = c?.CacheDefinitions;
  if (!CD?.registerCustomDefinitions) return false;
  try {
    const rows = customRows();
    if (!rows.every((row) => CD.getCustomDefinitionOwner?.(row.kind, row.id) === DEFINITION_SOURCE)) {
      CD.registerCustomDefinitions(rows, DEFINITION_SOURCE);
      c.ItemDefinition?.invalidateCache?.(PET_ITEM);
      for (const id of [SLIME_NPC, ...BROTHER_NPCS]) c.NpcDefinition?.invalidateCache?.(id);
    }
    copyBaseNpcCombatAnims(c.NpcDefinition, SLIME_NPC, 480);
    for (const b of BROTHERS) copyBaseNpcCombatAnims(c.NpcDefinition, b.npc, b.base);
    return true;
  } catch (error) {
    console.error("[ValBarrowsPets] could not register custom definitions:", error?.message ?? error);
    return false;
  }
}

function onPetExtensions(request) {
  if (!request || !Array.isArray(request.pets)) return;
  registerDefinitions();
  request.pets.push({ petId: SLIME_NPC, itemId: PET_ITEM, enumName: "BARROWS_SLIME", morphId: 0, dialogue: -1 });
}

// ---- Saved state ---------------------------------------------------------------------------------

/** { slime: boolean, brothers: string[], form: "slime" | brother key } */
function state(player) {
  const saved = player?.getAttribute?.(ATTRIBUTE);
  const brothers = Array.isArray(saved?.brothers) ? saved.brothers.filter((k) => BROTHERS.some((b) => b.key === k)) : [];
  const form = saved?.form === "slime" || brothers.includes(saved?.form) ? saved.form : "slime";
  return { slime: saved?.slime === true, brothers, form };
}

function saveState(player, next, reason) {
  player.setAttribute(ATTRIBUTE, { slime: next.slime === true, brothers: [...next.brothers], form: next.form ?? "slime" });
  api?.emitCustomEvent?.("persistence:save", { player, reason });
}

function formNpc(form) {
  return BROTHERS.find((b) => b.key === form)?.npc ?? SLIME_NPC;
}

function formName(form) {
  return BROTHERS.find((b) => b.key === form)?.pet ?? "Barrows slime";
}

// ---- Where the slime is --------------------------------------------------------------------------

function follower(player) {
  const npc = player?.getAttribute?.("pets:current");
  if (!npc || npc.getOwner?.() !== player) return null;
  const id = npc.getRealId?.() ?? npc.getId?.();
  const shown = npc.getId?.();
  if (id !== SLIME_NPC && shown !== SLIME_NPC && !BROTHER_NPCS.has(shown)) return null;
  return npc;
}

function bankTabs(player) {
  const banks = player?.getBanks?.() ?? [];
  const search = core()?.Bank?.BANK_SEARCH_TAB_INDEX ?? -1;
  return banks.map((bank, tab) => ({ bank, tab })).filter(({ bank, tab }) => bank && tab !== search);
}

function slimeLocation(player) {
  if (follower(player)) return "following";
  if (player.getInventory?.()?.contains?.(PET_ITEM)) return "inventory";
  if (bankTabs(player).some(({ bank }) => bank.contains?.(PET_ITEM))) return "bank";
  return null;
}

function ownsSlime(player) {
  return state(player).slime || slimeLocation(player) !== null;
}

function bankItem(player, itemId) {
  for (const { bank } of bankTabs(player)) {
    try {
      if (bank.getFreeSlots() <= 0 && !bank.contains?.(itemId)) continue;
      bank.adds(itemId, 1);
      if (bank.contains?.(itemId)) return true;
    } catch { /* try the next tab */ }
  }
  return false;
}

function say(player, text) {
  player.sendMessage(PREFIX + text);
}

// ---- The chest drop ------------------------------------------------------------------------------

function rollChest({ player } = {}) {
  if (!player?.isPlayer?.() || !isEnabled()) return [];
  const run = Barrows._test.getRun(player);
  const killed = Array.isArray(run?.killed) ? run.killed.length : 0;
  const rolls = [];
  for (let i = 0; i < killed; i++) rolls.push(Math.floor(random() * DROP_ODDS) === 0);
  if (rolls.some(Boolean)) awardSlime(player);
  return rolls;
}

function awardSlime(player) {
  const s = state(player);
  if (ownsSlime(player)) {
    if (!s.slime) saveState(player, { ...s, slime: true }, "barrows-pet-found");
    player.sendMessage("<col=ef1020>You have a funny feeling like you would have been followed...</col>");
    return "duplicate";
  }
  saveState(player, { ...s, slime: true }, "barrows-pet-unlock");
  const request = { player, itemId: PET_ITEM, source: "Barrows" };
  api?.emitCustomEvent?.("pets:award", request);
  if (slimeLocation(player)) return "awarded";
  // The normal award could not place it (full backpack and follower out, Probita only lists cache pets):
  // bank it, so it is never lost.
  if (bankItem(player, PET_ITEM)) {
    say(player, "You receive a Barrows slime! It has been sent to your bank.");
    return "banked";
  }
  say(player, "You unlock the Barrows slime, but have no room for it. Use ::barrowspets reclaim to get it.");
  return "pending";
}

// ---- Counting and taking sets --------------------------------------------------------------------

function itemDef(id) {
  try { return core()?.CacheDefinitions?.getItem?.(id) ?? null; } catch { return null; }
}

/** The unnoted id of a noted item, else the id itself. */
function unnoted(id) {
  const def = itemDef(id);
  if (def && def.noteTemplate === 799 && Number.isInteger(def.note) && def.note >= 0) return def.note;
  return id;
}

function inventoryItems(player) {
  return (player.getInventory?.()?.getItems?.() ?? []).map((item, slot) => ({ slot, id: item?.getId?.() ?? -1, amount: item?.getAmount?.() ?? 0 }))
    .filter((e) => e.id >= 0 && e.amount > 0);
}

/**
 * What the inventory holds for one brother: boxed sets (each counts as a full set), unbroken / "100"
 * pieces per slot, and degraded pieces (75/50/25/0), which are never taken.
 */
function tally(player, brother) {
  const B = core()?.Barrows;
  const boxes = [];
  const pieces = brother.pieces.map(() => []);
  let degraded = 0;
  for (const entry of inventoryItems(player)) {
    const id = unnoted(entry.id);
    if (id === brother.box) { boxes.push(entry); continue; }
    const base = B?.baseItemId?.(id);
    const index = base == null ? -1 : brother.pieces.indexOf(base);
    if (index === -1) continue;
    const stage = B.stageOf(id);
    if (stage === 0) pieces[index].push(entry);
    else degraded += entry.amount;
  }
  const sum = (list) => list.reduce((n, e) => n + e.amount, 0);
  return { boxes, pieces, boxCount: sum(boxes), pieceCounts: pieces.map(sum), degraded };
}

/** How many full sets of the brother the inventory holds (boxes + complete piece sets). */
function setsHeld(t) {
  return t.boxCount + Math.min(...t.pieceCounts);
}

function pieceName(id) {
  return String(itemDef(id)?.name ?? "piece");
}

/**
 * Works out which inventory amounts to take for 3 sets: boxed sets first, then pieces. Returns
 * { ok, take: Map(slot -> amount), missing } without changing anything.
 */
function planTrade(player, brother) {
  const t = tally(player, brother);
  const take = new Map();
  let left = SETS_NEEDED;
  for (const box of t.boxes) {
    if (left <= 0) break;
    const n = Math.min(left, box.amount);
    take.set(box.slot, n);
    left -= n;
  }
  const setsFromPieces = left;
  const missing = [];
  if (setsFromPieces > 0) {
    brother.pieces.forEach((piece, i) => {
      if (t.pieceCounts[i] < setsFromPieces) missing.push((setsFromPieces - t.pieceCounts[i]) + " x " + pieceName(piece));
    });
    if (missing.length === 0) {
      t.pieces.forEach((slots) => {
        let need = setsFromPieces;
        for (const entry of slots) {
          if (need <= 0) break;
          const n = Math.min(need, entry.amount);
          take.set(entry.slot, n);
          need -= n;
        }
      });
    }
  }
  return { ok: missing.length === 0, take, missing, degraded: t.degraded, held: setsHeld(t) };
}

function removePlanned(player, take) {
  const inventory = player.getInventory();
  const items = inventory.getItems();
  // Verify every slot still holds what was planned before removing anything.
  for (const [slot, amount] of take) {
    const item = items[slot];
    if (!item || item.getAmount() < amount) return false;
  }
  for (const [slot, amount] of take) {
    const item = items[slot];
    if (item.getAmount() === amount) {
      if (typeof inventory.deleteSlot === "function") inventory.deleteSlot(slot);
      else { item.setAmount(0); item.setId(-1); item.setMeta?.(null); }
    } else item.setAmount(item.getAmount() - amount);
  }
  inventory.refreshItems();
  return true;
}

function brotherFromWord(word) {
  const w = String(word ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return BROTHERS.find((b) => b.key === w || b.pet.toLowerCase().replace(/[^a-z]/g, "") === w) ?? null;
}

/** Trades 3 sets of the brother for his jr form. Returns true when unlocked. */
function tradeSets(player, brother, { confirm = false } = {}) {
  if (!isEnabled()) return false;
  const s = state(player);
  if (!ownsSlime(player)) {
    say(player, "You need the Barrows slime first: it is a 1/3,000 drop for each Barrows brother killed, rolled when you loot the chest.");
    return false;
  }
  if (s.brothers.includes(brother.key)) {
    say(player, "You have already unlocked " + brother.pet + ". Nothing was taken.");
    return false;
  }
  const plan = planTrade(player, brother);
  if (!plan.ok) {
    say(player, "Unlocking " + brother.pet + " takes 3 " + brother.name + "'s armour sets: 3 boxed sets, or 3 of each of his 4 pieces (unbroken or 100).");
    say(player, "You still need: " + plan.missing.join(", ") + "." + (plan.degraded ? " Degraded Barrows pieces (75, 50, 25 or broken) don't count; repair them first." : ""));
    return false;
  }
  if (!confirm) {
    api?.sendMultiChatboxPrompt?.(player, "Trade 3 " + brother.name + "'s armour sets to unlock " + brother.pet + "?",
      "Yes, trade them (they are gone for good)", () => tradeSets(player, brother, { confirm: true }),
      "No", () => {});
    if (!api?.sendMultiChatboxPrompt) return tradeSets(player, brother, { confirm: true });
    return false;
  }
  // Re-plan right before taking, so nothing changed in between.
  const again = planTrade(player, brother);
  if (!again.ok || !removePlanned(player, again.take)) {
    say(player, "The trade could not be completed; nothing was taken.");
    return false;
  }
  const next = state(player);
  saveState(player, { slime: true, brothers: [...next.brothers, brother.key], form: next.form }, "barrows-pet-brother-unlock");
  say(player, "The slime absorbs the " + brother.name + "'s armour sets. You have unlocked <col=ff0000>" + brother.pet + "</col>!");
  say(player, "Use Metamorphosis on your Barrows slime, or ::barrowspets " + brother.key + ", to change its form.");
  return true;
}

// ---- Forms ---------------------------------------------------------------------------------------

function setForm(player, form, { quiet = false } = {}) {
  const s = state(player);
  if (form !== "slime" && !s.brothers.includes(form)) {
    if (!quiet) say(player, "You haven't unlocked " + formName(form) + " yet.");
    return false;
  }
  saveState(player, { ...s, slime: s.slime || ownsSlime(player), form }, "barrows-pet-form");
  const npc = follower(player);
  if (npc) applyForm(player, npc);
  if (!quiet) say(player, npc ? "Your pet takes the form of " + formName(form) + "." : "Your Barrows slime will follow you as " + formName(form) + ".");
  return true;
}

function applyForm(player, npc) {
  if (!npc) return;
  const want = formNpc(isEnabled() ? state(player).form : "slime");
  if ((npc.getId?.() ?? SLIME_NPC) !== want) npc.setNpcTransformationId?.(want === SLIME_NPC ? -1 : want);
}

function cycleForm(player) {
  const s = state(player);
  const order = ["slime", ...BROTHERS.filter((b) => s.brothers.includes(b.key)).map((b) => b.key)];
  if (order.length < 2) {
    say(player, "Use 3 of one brother's armour sets on the Barrows slime to unlock his jr form.");
    return false;
  }
  const next = order[(order.indexOf(s.form) + 1) % order.length];
  return setForm(player, next);
}

function openFormMenu(player) {
  const s = state(player);
  const options = ["slime", ...BROTHERS.filter((b) => s.brothers.includes(b.key)).map((b) => b.key)];
  if (!api?.sendMultiChatboxPrompt || options.length < 2) return cycleForm(player);
  const args = [player, "Choose your Barrows pet's form"];
  for (const form of options) args.push(formName(form) + (form === s.form ? " (current)" : ""), () => setForm(player, form));
  args.push("Cancel", () => {});
  api.sendMultiChatboxPrompt(...args);
  return true;
}

/** Keeps the follower showing the saved form (login restore always brings back the slime NPC). */
function syncFollower({ player } = {}) {
  if (!player?.isPlayer?.()) return;
  const npc = follower(player);
  if (npc) applyForm(player, npc);
}

// ---- Reclaim -------------------------------------------------------------------------------------

function reclaim(player) {
  if (!isEnabled()) return false;
  if (!state(player).slime) {
    say(player, "You haven't unlocked the Barrows slime yet.");
    return false;
  }
  const where = slimeLocation(player);
  if (where) {
    say(player, "Your Barrows slime is already " + (where === "following" ? "following you." : "in your " + where + "."));
    return false;
  }
  if (!player.getInventory().isFull()) player.getInventory().adds(PET_ITEM, 1);
  else if (!bankItem(player, PET_ITEM)) {
    say(player, "You need inventory or bank space to reclaim your Barrows slime.");
    return false;
  }
  api?.emitCustomEvent?.("persistence:save", { player, reason: "barrows-pet-reclaim" });
  say(player, "Your Barrows slime has been returned to you.");
  return true;
}

// ---- Status and commands -------------------------------------------------------------------------

function status(player) {
  const s = state(player);
  if (!isEnabled()) { player.sendMessage("Barrows pets are currently disabled."); return; }
  const where = slimeLocation(player);
  say(player, "Barrows slime: " + (s.slime || where ? "unlocked" + (where ? " (" + (where === "following" ? "following you" : "in your " + where) + ")" : " (missing: ::barrowspets reclaim)") : "not yet (1/3,000 per brother killed, rolled at the chest)"));
  say(player, "Unlocked forms: " + ["Barrows slime", ...BROTHERS.filter((b) => s.brothers.includes(b.key)).map((b) => b.pet)].join(", ") + ". Current: " + formName(s.form) + ".");
  const locked = BROTHERS.filter((b) => !s.brothers.includes(b.key));
  if (locked.length) say(player, "Locked: " + locked.map((b) => b.pet + " (" + setsHeld(tally(player, b)) + "/3 sets in inventory)").join(", ") + ".");
  player.sendMessage("Unlock a brother: use 3 of his armour sets (boxed, or 3 of each piece) on the slime or the Strange Old Man, or ::barrowspets unlock <brother>.");
  player.sendMessage("Change form: Metamorphosis on the follower, or ::barrowspets slime | ahrim | dharok | guthan | karil | torag | verac.");
}

function command({ player, parts }) {
  const sub = String(parts?.[1] ?? "").toLowerCase();
  if (!sub || sub === "status") return status(player);
  if (!isEnabled()) { player.sendMessage("Barrows pets are currently disabled."); return; }
  if (sub === "reclaim") return reclaim(player);
  if (sub === "unlock" || sub === "trade") {
    const brother = brotherFromWord(parts?.[2]);
    if (!brother) { say(player, "Name a brother: ::barrowspets unlock ahrim | dharok | guthan | karil | torag | verac."); return; }
    return tradeSets(player, brother);
  }
  if (sub === "form" || sub === "morph") {
    const form = String(parts?.[2] ?? "").toLowerCase() === "slime" ? "slime" : brotherFromWord(parts?.[2])?.key;
    if (!form) return openFormMenu(player);
    return setForm(player, form);
  }
  if (sub === "slime") return setForm(player, "slime");
  const brother = brotherFromWord(sub);
  if (brother) return setForm(player, brother.key);
  return status(player);
}

// ---- Interactions --------------------------------------------------------------------------------

function isSlimeItem(id) {
  return id === PET_ITEM;
}

function brotherOfItem(id) {
  const real = unnoted(id);
  const byBox = BROTHERS.find((b) => b.box === real);
  if (byBox) return byBox;
  const base = core()?.Barrows?.baseItemId?.(real);
  return base == null ? null : BROTHERS.find((b) => b.pieces.includes(base)) ?? null;
}

function onItemOnItem(event) {
  if (!isEnabled()) return;
  const a = event?.itemId ?? event?.usedItemId ?? event?.item?.getId?.();
  const b = event?.targetItemId ?? event?.usedWithItemId ?? event?.targetItem?.getId?.();
  let brother = null;
  if (isSlimeItem(a)) brother = brotherOfItem(b);
  else if (isSlimeItem(b)) brother = brotherOfItem(a);
  if (!brother) return;
  event.handled = true;
  tradeSets(event.player, brother);
}

function npcIdOf(event) {
  const target = event?.target ?? event?.npc;
  return event?.npcId ?? target?.getId?.();
}

function onItemOnNpc(event) {
  if (!isEnabled()) return;
  const id = npcIdOf(event);
  const target = event?.target ?? event?.npc;
  const isSlimeFollower = (id === SLIME_NPC || BROTHER_NPCS.has(id)) && target && follower(event.player) === target;
  if (id !== STRANGE_OLD_MAN && !isSlimeFollower) return;
  const itemId = event?.item?.getId?.() ?? event?.itemId;
  const brother = brotherOfItem(itemId);
  if (!brother) return;
  event.handled = true;
  tradeSets(event.player, brother);
}

/** Pick-up / Metamorphosis / Talk-to on a brother-form follower (not a Pets-plugin pet id itself). */
function brotherFollowerClick(event) {
  if (!event?.player || !BROTHER_NPCS.has(event.npcId)) return false;
  const npc = event.npc;
  if (!npc || follower(event.player) !== npc || player(event) !== npc.getOwner?.()) return false;
  const actions = npc.getCurrentDefinition?.(event.player)?.getActions?.() ?? PET_ACTIONS;
  const action = String(actions[event.clickType - 1] ?? "").toLowerCase();
  if (action === "pick-up") {
    npc.setNpcTransformationId?.(-1);
    const Pets = require("../npcs/Pets.plugin");
    return Pets.__internals.pickup(event.player, npc);
  }
  if (action === "metamorphosis") return cycleForm(event.player);
  if (action === "talk-to") return openFormMenu(event.player);
  return true;
}
const player = (event) => event.player;

function slimeMetamorphosis(event) {
  if (event?.handled || event?.pet?.petId !== SLIME_NPC) return;
  const action = String(event.action ?? "").toLowerCase();
  if (action !== "metamorphosis" && action !== "metamorph") return;
  event.handled = true;
  if (isEnabled()) cycleForm(event.player);
}

function slimeTalk(event) {
  if (event?.handled || event?.pet?.petId !== SLIME_NPC) return;
  const action = String(event.action ?? "").toLowerCase();
  if (action !== "talk-to") return;
  event.handled = true;
  if (isEnabled()) openFormMenu(event.player);
}

module.exports = {
  name: "ValBarrowsPets",
  description: "Val: Barrows pets item sink. 1/3,000 Barrows slime per brother killed (rolled at the chest); 3 of a brother's armour sets unlock his jr form.",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "Barrows pets (slime drop and brother set trade-ins)",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Each Barrows brother killed rolls 1/3,000 for the Barrows slime when the chest is looted; 3 of a brother's armour sets unlock his jr pet form.",
    },
  },
  register(pluginApi) {
    api = pluginApi;
    registerDefinitions();
    api.persistAttribute(ATTRIBUTE, { slime: false, brothers: [], form: "slime" });
    api.onCustomEvent("pets:extensions", onPetExtensions);
    api.onServerStartup?.(() => registerDefinitions());
    api.onCustomEvent("barrows:chest-looted", rollChest);
    api.onCustomEvent("pets:interact", slimeMetamorphosis);
    api.onCustomEvent("pets:interact", slimeTalk);
    api.onItemOnItem(onItemOnItem);
    api.onItemOnNpc(onItemOnNpc);
    for (const id of BROTHER_NPCS) for (let click = 1; click <= 5; click++) api.onNpcClick([id], click, brotherFollowerClick);
    api.onPlayerLogin(syncFollower);
    api.onPlayerProcess(syncFollower);
    api.registerCommand("barrowspets", command, undefined, "Barrows pets: status, unlock <brother>, change form, reclaim");
    api.registerCommand("barrowspet", command, undefined, "Barrows pets: status, unlock <brother>, change form, reclaim");
  },
  SWITCH,
  _test: {
    isEnabled, registerDefinitions, customRows, onPetExtensions, rollChest, awardSlime, state, saveState, tally, planTrade,
    tradeSets, setForm, cycleForm, reclaim, command, status, onItemOnItem, onItemOnNpc, brotherFollowerClick, syncFollower,
    slimeLocation, ownsSlime, brotherOfItem, unnoted, follower,
    setRandom: (fn) => { random = typeof fn === "function" ? fn : Math.random; },
    ATTRIBUTE, PET_ITEM, SLIME_NPC, BROTHERS, DROP_ODDS, STRANGE_OLD_MAN,
  },
};
