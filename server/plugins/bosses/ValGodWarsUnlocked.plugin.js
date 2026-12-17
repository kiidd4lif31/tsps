/**
 * Val (MAR-95): unlocks God Wars Dungeon access. The switch "GodWars:unlockAccess" (unset: on for the live server,
 * off under node --test; an explicit world.json / world.local.json value wins) is read by
 * bosses/godwars/Rules.GodWars.js (and from there by Dungeon.GodWars.js, FireOfEternalLight.plugin.js,
 * Chill.plugin.js and TeleportInterface.plugin.js):
 * - No Troll Stronghold quest requirement to move the boulder, crawl through the little crack, or climb down the hole.
 * - The Fire of Unseasonal Warmth pit (my2arm_fire_gwd) is always lit on login and players never take GWD chill
 *   stat, run energy or special attack drains.
 * - The ::teleports "God Wars Dungeon" (gwd-entrance) teleport lands inside God Wars Dungeon next to the climb-up
 *   rope at (2882, 5311, 2) instead of on the Trollheim surface.
 */
module.exports = {
  name: "ValGodWarsUnlocked",
  description: "Declares Val's GodWars:unlockAccess switch: no quest lock to enter GWD, fire pit lit with no chill drain, and GWD teleport lands inside by the rope.",
  config: {
    "GodWars:unlockAccess": {
      type: "boolean",
      label: "Unlock God Wars Dungeon entry, fire pit, and interior teleport",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Removes the Troll Stronghold quest lock on the GWD boulder, little crack and hole, keeps the GWD fire pit lit with no cold/stamina drain, and lands the God Wars Dungeon teleport inside GWD next to the rope at (2882, 5311, 2).",
    },
  },
  register() {},
};
