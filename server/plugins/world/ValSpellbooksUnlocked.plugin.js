/**
 * Val: Ancient Magicks, Lunar and Arceuus without quests. The switch "Spellbooks:unlockAll" (unset: on for the live
 * server, off under node --test; an explicit world.json / world.local.json value wins)
 * is read by core SpellbookLocks (every altar, the POH Altar of the Occult, the magic cape, the Arcane Grimoire,
 * Lunar's Spellbook Swap and the house portals), by the Dream Mentor Lunar spells, the A Kingdom Divided Arceuus
 * spells, the quest-locked Arceuus teleports and the client's spell quest check.
 */
module.exports = {
  name: "ValSpellbooksUnlocked",
  description: "Declares Val's Spellbooks:unlockAll switch: Ancient, Lunar and Arceuus spellbooks and spells need no quests.",
  config: {
    "Spellbooks:unlockAll": {
      type: "boolean", label: "Unlock all spellbooks", defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Let every player switch to and cast from Ancient Magicks, Lunar and Arceuus without Desert Treasure I, Lunar Diplomacy, Dream Mentor, Tyss or A Kingdom Divided.",
    },
  },
  register() {},
};
