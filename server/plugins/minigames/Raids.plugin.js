/**
 * Settings the raids share (docs/boss-only-raids.md). `Raids:bossOnly` makes every raid just its
 * bosses: Tombs of Amascut's paths start at their boss (Kephri, Akkha, Zebak, Ba-Ba) with the puzzle
 * skipped, and Chambers of Xeric is laid out with only its combat rooms before the Great Olm. The
 * points a skipped room would have paid are given instead, so loot keeps up. Theatre of Blood is
 * all bosses already, and the Fractured Archive's rooms are its fights. Each raid reads the
 * setting itself; this plugin only declares it.
 */
module.exports = {
  name: "Raids",
  description: "Shared raid settings: boss-only raids (puzzle, resource and scavenger rooms skipped).",
  config: {
    "Raids:bossOnly": {
      type: "boolean", label: "Boss-only raids", default: true,
      help: "Raids skip their puzzle and resource rooms: Tombs of Amascut paths go straight to their boss, Chambers of Xeric has only combat rooms and the Great Olm. Skipped rooms still give their usual points. Off is the OSRS layout. Applies to raids started after the change.",
    },
  },
  register() {},
};
