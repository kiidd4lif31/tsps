/**
 * Val (MAR-69): no quest requirements on the Shop 45 rings. The switch "Rings:unlockQuestLocks" (unset: on for the
 * live server, off under node --test; an explicit world.json / world.local.json value wins) is read by
 * RingOfWealth.valRingQuestLocksUnlocked for the Desert Treasure II ancient rings' boss-kill gate
 * (AncientRings: Ultor, Magus, Venator, Bellator) and the Ring of wealth's Miscellania (Throne of Miscellania) and
 * Dondakan's (Between a Rock...) teleports. The imbued DK rings and the Ring of wealth / (i) have no quest lock.
 */
module.exports = {
  name: "ValRingsUnlocked",
  description: "Declares Val's Rings:unlockQuestLocks switch: the ancient rings and the Ring of wealth's quest teleports need no quests.",
  config: {
    "Rings:unlockQuestLocks": {
      type: "boolean",
      label: "Unlock the Shop 45 rings' quest requirements",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Ultor, Magus, Venator and Bellator can be worn without killing their Desert Treasure II boss, and the Ring of wealth teleports to Miscellania and Dondakan's without Throne of Miscellania or Between a Rock...",
    },
  },
  register() {},
};
