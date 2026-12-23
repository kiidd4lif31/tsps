"use strict";

/**
 * Permanent crystal gear (Val's world): the Elven Crystal Merchant's stock in Edgeville (shop 46).
 *
 * The Song of the Elves crystal armour (helm, body, legs, in every clan colour), the Bow of
 * Faerdhinen and the crystal halberd never lose charges, never go inactive and never need crystal
 * shards: a piece with no charges left counts as fully charged. The crystal bow, shield, tools and
 * the Blade of Saeldor are not affected.
 */

/** Base and every clan colour / Deadman form, by cache gameval. */
const ARMOUR_GAMEVALS = ["crystal_helmet", "crystal_chestplate", "crystal_platelegs"];
const COLOURS = ["hefin", "ithell", "iorwerth", "trahaearn", "cadarn", "crwys", "amlodd", "deadman"];

let permanentIds = null;
let core = null;

/**
 * Built from ItemIdentifiers, so it also works where the cache gameval tables are not loaded.
 * Crystal armour ids: base 23971-23982, clan colours 27697-27780, Deadman 33023-33034
 * (base 23971-23982, clan colours 27697-27780, Deadman 33023-33034).
 */
function build(apiCore) {
  core = apiCore;
  const I = core.ItemIdentifiers;
  const ids = new Set();
  activeByInactive = new Map();
  const add = (id) => { if (Number.isInteger(id) && id > 0) ids.add(id); };
  const blocks = [[I.CRYSTAL_HELM, 12]];
  for (let start = 27697; start <= 27777; start += 12) blocks.push([start, 12]);
  blocks.push([33023, 12]);
  for (const [start, length] of blocks) {
    if (!Number.isInteger(start)) continue;
    for (let id = start; id < start + length; id++) {
      add(id);
      // Each piece: active, active (second form), inactive, inactive (second form).
      if ((id - start) % 4 >= 2) activeByInactive.set(id, id - 2);
    }
  }
  for (const id of [I.BOW_OF_FAERDHINEN, I.CRYSTAL_HALBERD, I.CRYSTAL_HALBERD_3]) add(id);
  for (const [inactive, active] of [[I.BOW_OF_FAERDHINEN_INACTIVE_, I.BOW_OF_FAERDHINEN], [I.CRYSTAL_HALBERD_INACTIVE_, I.CRYSTAL_HALBERD]]) {
    if (inactive != null && active != null) {
      add(inactive);
      activeByInactive.set(inactive, active);
    }
  }
  // Recoloured (corrupted) Bows of Faerdhinen and the Bounty Hunter one are charged bows too.
  try {
    const { BOW_OF_FAERDHINEN_IDS } = require("../../dist/game/content/combat/ranged/CrystalBow");
    for (const id of BOW_OF_FAERDHINEN_IDS) add(id);
  } catch {
    // The list is optional; the base bow is covered above.
  }
  permanentIds = ids;
}

let activeByInactive = new Map();

/** The active form of an inactive permanent piece, or null. */
function activeFormOf(id) {
  return activeByInactive.get(Number(id)) ?? null;
}

/**
 * Turns an inactive permanent piece in `container` back into its active form. Returns true if changed.
 */
function reactivate(item) {
  const active = item ? activeFormOf(item.getId?.()) : null;
  if (active == null) return false;
  item.setId(active);
  return true;
}

function isPermanent(id) {
  if (permanentIds === null || !permanentIds.has(Number(id))) return false;
  // Val: only while Val:neverDegradeGear is on (live default; off under node --test unless set).
  return require("../world/ValNeverDegradeGear.plugin").isEnabled();
}

module.exports = { build, isPermanent, activeFormOf, reactivate, _ids: () => permanentIds };
