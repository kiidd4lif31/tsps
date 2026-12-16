/**
 * Serpentine helm (https://oldschool.runescape.wiki/w/Serpentine_helm).
 *
 * Charged with Zulrah's scales (11,000 cap). While charged it grants poison and
 * venom immunity (without curing existing effects) and has a chance to envenom
 * monsters on a successful hit: 1/6 with a plain melee weapon, 1/2 with a
 * poisoned weapon, 100% with the toxic blowpipe, trident of the swamp or toxic
 * staff. It spends 10 scales on entering combat and 10 more every 90 ticks.
 */
const MAX_CHARGES = 11000;
const COMBAT_CHARGE = 10;
const COMBAT_CHARGE_TICKS = 90;
const VENOM_SEVERITY = 6;
const CHARGES_META_KEY = "serpentine-helm";

/**
 * Val's server: every Serpentine helm (charged 12931 or uncharged 12929) is permanently charged.
 * It keeps its poison/venom immunity and venom-on-hit and never spends scales. Tanzanite and
 * magma helms are unchanged.
 */
const UNLIMITED_SERPENTINE_HELM = true;
let unlimitedIds = new Set();
let unlimitedUnchargedId = -1;
let unlimitedChargedId = -1;

function isUnlimitedHelm(itemId) {
  return UNLIMITED_SERPENTINE_HELM && unlimitedIds.has(Number(itemId));
}

/** Turns an uncharged unlimited helm into the charged item. */
function makeUnlimitedCharged(item) {
  if (!item || !isUnlimitedHelm(item.getId()) || item.getId() !== unlimitedUnchargedId) return false;
  item.setId(unlimitedChargedId);
  return true;
}
const COMBAT_CHARGE_TICK_ATTRIBUTE = "serpentine:combat-charge-tick";

let core = null;
let chargedIds = new Set();
let chargedByUncharged = new Map();
let chargedFromUncharged = new Map();
const GUARANTEED_WEAPON_NAMES = new Set([
  "toxic blowpipe", "toxic staff of the dead", "trident of the swamp",
  "trident of the swamp (e)", "trident of the swamp (o)", "trident of the swamp (e) (o)",
]);

function charges(item) {
  if (item && isUnlimitedHelm(item.getId())) {
    return MAX_CHARGES;
  }
  const saved = Number(item.getMetaValue?.(CHARGES_META_KEY));
  return Number.isFinite(saved) ? Math.max(0, Math.min(MAX_CHARGES, Math.floor(saved))) : 0;
}

function wornHelm(player) {
  if (!player?.getEquipment) {
    return null;
  }
  const item = player.getEquipment().get(core.Equipment.HEAD_SLOT);
  if (item) makeUnlimitedCharged(item);
  return item && chargedIds.has(item.getId()) ? item : null;
}

/** Observes the existing charged-item owner without upkeep, timer refresh or scale payment. */
function protectionQuery(request) {
  const helm = wornHelm(request.player);
  request.active = !!helm && helm.getAmount() > 0 && charges(helm) > 0;
}

function refresh(player) {
  player.getInventory().refreshItems();
  player.getEquipment().refreshItems();
}

function deactivate(player, item) {
  item.setId(chargedByUncharged.get(item.getId()) ?? item.getId());
  item.setMetaValue(CHARGES_META_KEY, undefined);
  refresh(player);
  player.sendMessage("Your serpentine helm has run out of scales.");
}

function processUpkeep(player) {
  const helm = wornHelm(player);
  if (!helm) {
    player.setAttribute(COMBAT_CHARGE_TICK_ATTRIBUTE, null);
    return;
  }
  // Poison/venom immunity: keep the shared immunity timer alive without curing.
  const immunity = player.getCombat?.()?.getPoisonImmunityTimer?.();
  immunity?.protectBriefly(2, true);
  const combat = player.getCombat();
  const inCombat = combat.getTarget() != null || combat.getAttacker?.() != null;
  if (!inCombat) {
    player.setAttribute(COMBAT_CHARGE_TICK_ATTRIBUTE, null);
    return;
  }
  const cycle = core.World?.getProcessCycle?.() ?? 0;
  const chargedAt = Number(player.getAttribute(COMBAT_CHARGE_TICK_ATTRIBUTE));
  if (Number.isFinite(chargedAt) && chargedAt > 0 && cycle - chargedAt < COMBAT_CHARGE_TICKS) {
    return;
  }
  if (isUnlimitedHelm(helm.getId())) {
    return;
  }
  const left = charges(helm) - COMBAT_CHARGE;
  if (left <= 0) {
    deactivate(player, helm);
  } else {
    helm.setMetaValue(CHARGES_META_KEY, left);
  }
  player.setAttribute(COMBAT_CHARGE_TICK_ATTRIBUTE, cycle);
}

function itemName(itemId) {
  return String(core.ItemDefinition.forId(itemId)?.getName?.() ?? "").toLowerCase();
}

function venomChance(player, combatType, hit = null) {
  const weaponId = Number(player.getEquipment().get(core.Equipment.WEAPON_SLOT)?.getId?.() ?? -1);
  const name = itemName(weaponId);
  // An ornamented copy (the blazing blowpipe, an ItemAliases alias of the toxic blowpipe) counts as its base.
  const baseId = core.ItemAliases?.baseOf?.(weaponId) ?? null;
  if (GUARANTEED_WEAPON_NAMES.has(name) || (baseId !== null && GUARANTEED_WEAPON_NAMES.has(itemName(baseId)))) return 1;
  // The worn projectile: the ammunition slot only when the weapon fires from it (a bow or crossbow,
  // Ammunition.firesFromAmmoSlot); otherwise the weapon itself (a thrown weapon, a chinchompa, a
  // crystal bow or another self-ammo weapon), whatever (p) ammo is left in the slot.
  // Combat.getAmmunition() reports a (p) arrow or bolt as its plain entry, so its id never names the poison.
  if (combatType === core.CombatType.RANGED) {
    // The shot as fired (PendingHit.getFiredRangedShot): its last (p) arrow or knife is paid before it lands.
    const fired = hit?.getFiredRangedShot?.() ?? null;
    const shotId = fired ? Number(fired.projectile?.getId?.() ?? -1) : core.Ammunition.firesFromAmmoSlot(player)
      ? Number(player.getEquipment().get(core.Equipment.AMMUNITION_SLOT)?.getId?.() ?? -1)
      : weaponId;
    const shotName = String(core.ItemDefinition.forId(shotId)?.getName?.() ?? "").toLowerCase();
    return /\(p(?:\+\+?)?\)$/.test(shotName) ? 0.5 : 0;
  }
  if (combatType !== core.CombatType.MELEE) return 0;
  // The halberd's own 1/3 roll (CombatPoisonData) follows this one, so 1/4 here makes the Wiki's 1/2.
  if (name === "noxious halberd") return 0.25;
  if (/^abyssal tentacle(?: \(or\))?$/.test(name) || /\(p(?:\+\+?)?\)$/.test(name)) return 0.5;
  return 1 / 6;
}

function onHitResolved({ attacker, target, hit }) {
  if (!attacker?.isPlayer?.() || !hit?.isAccurate?.() || !(hit?.getTotalDamage?.() > 0)) {
    return;
  }
  const player = attacker.getAsPlayer();
  if (!wornHelm(player) || !target?.isNpc?.() || target.isVenomed?.()) {
    return;
  }
  if (Math.random() >= venomChance(player, hit.getCombatType(), hit)) {
    return;
  }
  core.CombatFactory.poisonEntity(target, VENOM_SEVERITY, 2);
}

function checkCharges({ player, item }) {
  if (item && isUnlimitedHelm(item.getId())) {
    makeUnlimitedCharged(item);
    player.sendMessage("Your serpentine helm has unlimited scales.");
    return true;
  }
  player.sendMessage(`Your serpentine helm has ${charges(item).toLocaleString("en-US")} scales left.`);
}

function chargeHelm(event) {
  const { player, usedItem, usedWithItem, usedItemId, usedWithItemId } = event;
  const helm = chargedIds.has(usedItemId) || chargedFromUncharged.has(usedItemId) ? usedItem : chargedIds.has(usedWithItemId) || chargedFromUncharged.has(usedWithItemId) ? usedWithItem : null;
  const otherId = helm === usedItem ? usedWithItemId : usedItemId;
  if (!helm || Number(otherId) !== core.ItemIdentifiers.ZULRAHS_SCALES) {
    return;
  }
  if (isUnlimitedHelm(helm.getId())) {
    makeUnlimitedCharged(helm);
    refresh(player);
    player.sendMessage("Your serpentine helm already has unlimited scales built in.");
    event.handled = true;
    return;
  }
  const inventory = player.getInventory();
  const available = inventory.getAmount(core.ItemIdentifiers.ZULRAHS_SCALES);
  const room = MAX_CHARGES - charges(helm);
  if (available <= 0 || room <= 0) {
    player.sendMessage("Your serpentine helm cannot hold any more scales.");
    event.handled = true;
    return;
  }
  const used = Math.min(available, room);
  inventory.deleteNumber(core.ItemIdentifiers.ZULRAHS_SCALES, used);
  if (chargedFromUncharged.has(helm.getId())) {
    helm.setId(chargedFromUncharged.get(helm.getId()));
    refresh(player);
  }
  helm.setMetaValue(CHARGES_META_KEY, charges(helm) + used);
  const total = charges(helm);
  player.sendMessage(`Scales: <col=007f00>${total.toLocaleString("en-US")} (${(100 * total / MAX_CHARGES).toFixed(1)}%)</col>`);
  event.handled = true;
}

function uncharge({ player, item }) {
  if (item && isUnlimitedHelm(item.getId())) {
    makeUnlimitedCharged(item);
    player.sendMessage("Your serpentine helm has unlimited scales built in.");
    return true;
  }
  const left = charges(item);
  if (left <= 0) {
    player.sendMessage("Your serpentine helm has no scales to remove.");
    return true;
  }
  const refund = new core.Item(core.ItemIdentifiers.ZULRAHS_SCALES, left);
  if (player.getInventory().getAddableAmount(refund) < left) {
    player.sendMessage("You need a free inventory slot to uncharge your serpentine helm.");
    return true;
  }
  item.setId(chargedByUncharged.get(item.getId()) ?? item.getId());
  item.setMetaValue(CHARGES_META_KEY, undefined);
  player.getInventory().addItem(refund);
  refresh(player);
  player.sendMessage(`You remove ${left} scales from your serpentine helm.`);
  return true;
}

function processPlayer({ player }) {
  processUpkeep(player);
}

function attach(api) {
  core = api.core;
  const I = core.ItemIdentifiers;
  const families = [
    [I.SERPENTINE_HELM, I.SERPENTINE_HELM_2, I.SERPENTINE_HELM_UNCHARGED_],
    [I.TANZANITE_HELM, I.TANZANITE_HELM_2, I.TANZANITE_HELM_UNCHARGED_],
    [I.MAGMA_HELM, I.MAGMA_HELM_2, I.MAGMA_HELM_UNCHARGED_],
  ];
  chargedByUncharged = new Map(families.flatMap(([charged, alternate, empty]) => [[charged, empty], [alternate, empty]]));
  chargedIds = new Set(chargedByUncharged.keys());
  chargedFromUncharged = new Map(families.map(([charged, , empty]) => [empty, charged]));
  unlimitedChargedId = I.SERPENTINE_HELM;
  unlimitedUnchargedId = I.SERPENTINE_HELM_UNCHARGED_;
  unlimitedIds = new Set([I.SERPENTINE_HELM, I.SERPENTINE_HELM_2, I.SERPENTINE_HELM_UNCHARGED_]);
  if (UNLIMITED_SERPENTINE_HELM) {
    // Keep carried Serpentine helms as the charged item (uncharged ones included).
    api.onPlayerProcess(({ player }) => {
      if (!player?.getInventory) return;
      for (const container of [player.getInventory(), player.getEquipment()]) {
        let changed = false;
        for (const held of container?.getItems?.() ?? []) {
          if (held && makeUnlimitedCharged(held)) changed = true;
        }
        if (changed) container.refreshItems();
      }
    });
  }
  api.persistAttribute(COMBAT_CHARGE_TICK_ATTRIBUTE, null);
  for (const name of ["Serpentine helm", "Tanzanite helm", "Magma helm"]) {
    api.onItemAction(name, { Check: checkCharges, Uncharge: uncharge });
    api.onItemOnItem("Zulrah's scales", name, chargeHelm, { noted: false });
    api.onItemOnItem("Zulrah's scales", `${name} (uncharged)`, chargeHelm, { noted: false });
  }
  api.onCombatHitResolved(onHitResolved);
  api.onCustomEvent("serpentine-helm:protection", protectionQuery);
  api.onPlayerProcess(processPlayer);
}

module.exports = {
  name: "SerpentineHelm",
  description: "Charges the serpentine helm with Zulrah's scales for poison and venom immunity and a chance to envenom targets, spending scales in combat.",
  members: true,
  _test: { charges, wornHelm, processUpkeep, venomChance, onHitResolved, chargeHelm, uncharge, MAX_CHARGES },
  register(api) {
    attach(api);
  },
};
