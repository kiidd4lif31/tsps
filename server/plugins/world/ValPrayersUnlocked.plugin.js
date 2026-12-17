/**
 * Val: Chivalry, Piety, Rigour and Augury unlock from levels alone. The switch "Prayers:unlockScrollPrayers"
 * (unset: on for the live server, off under node --test; an explicit world.json / world.local.json value wins) is
 * read by plugins/skills/PrayerUnlocks.plugin.js for the activation gates and the prayer-tab unlock varbits.
 */
module.exports = {
  name: "ValPrayersUnlocked",
  description: "Declares Val's Prayers:unlockScrollPrayers switch: Chivalry, Piety, Rigour and Augury need only their Prayer and Defence levels.",
  config: {
    "Prayers:unlockScrollPrayers": {
      type: "boolean", label: "Unlock Chivalry, Piety, Rigour and Augury by level",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Chivalry and Piety need no King's Ransom or Knight Waves, and Rigour and Augury need no Dexterous or Arcane prayer scroll. Prayer and Defence levels still apply.",
    },
  },
  register() {},
};
