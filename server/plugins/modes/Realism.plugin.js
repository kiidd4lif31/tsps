/**
 * Realism accounts (docs/realism.md): a regular, non-Ironman account that levels at its own low
 * rate whatever the world's `experienceMultiplier` is, and finds rare drops a little more often.
 * It is chosen where the Ironman modes are (the Ironman tutor's setup screen on Tutorial Island,
 * or the first-login choice on a world without the island) through the Standard (None) button,
 * or set with `::realism`. Units:
 *  - Common: the attribute, the settings and setting the mode
 *  - Account: login line, persistence, leaving Realism when an Ironman mode is chosen
 *  - Experience: the account's own XP rate
 *  - Drops: the rare drop bonus (NpcDrops chance rules, raid and minigame rolls)
 *  - Choice: the Standard button's Normal / Realism question, and `::realism`
 */
const Common = require("./realism/Common.Realism");

module.exports = {
  name: "Realism",
  description: "Realism accounts: a regular account at its own low XP rate (ignoring the world's) with a small rare drop bonus, chosen with the Ironman modes.",
  config: {
    "Realism:experienceRate": {
      type: "number", label: "Realism XP rate", default: 1, min: 0.1, max: 100,
      help: "The XP rate of Realism accounts, used instead of the world's experienceMultiplier. 1 is the OSRS rate.",
    },
    "Realism:dropRateBonus": {
      type: "number", label: "Realism rare drop bonus (%)", default: 15, min: 0, max: 100,
      help: "How much likelier, in percent, drops rarer than 1 in 10 are for Realism accounts (raid uniques and minigame rare finds too). 15 makes a 1/1000 drop 1.15/1000.",
    },
  },
  register(api) {
    Common.init(api);
    api.onCustomEvent("realism:query", Common.answerQuery);
    require("./realism/Account.Realism")(api);
    require("./realism/Experience.Realism")(api);
    require("./realism/Drops.Realism")(api);
    require("./realism/Choice.Realism")(api);
  },
};
