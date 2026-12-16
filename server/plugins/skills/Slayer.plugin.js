/**
 * Slayer (docs/slayer.md): tasks, masters, points and rewards from the cache's own Slayer
 * tables, with the player's state in the client's Slayer varps. Units in ./slayer/.
 */
const UNITS = [
  require("./slayer/Data.Slayer"),
  require("./slayer/State.Slayer"),
  require("./slayer/Tasks.Slayer"),
  require("./slayer/Choice.Slayer"),
  require("./slayer/Offer.Slayer"),
  require("./slayer/Masters.Slayer"),
  require("./slayer/Combat.Slayer"),
  require("./slayer/Helper.Slayer"),
  require("./slayer/Checks.Slayer"),
  require("./slayer/Partner.Slayer"),
  require("./slayer/Log.Slayer"),
  require("./slayer/Contact.Slayer"),
  require("./slayer/Storage.Slayer"),
  require("./slayer/Rewards.Slayer"),
  require("./slayer/Equipment.Slayer"),
  require("./slayer/CaveHorror.Slayer"),
  require("./slayer/WallBeast.Slayer"),
  require("./slayer/SlaughterBracelet.Slayer"),
  require("./slayer/ExpeditiousBracelet.Slayer"),
  require("./slayer/Finishers.Slayer"),
  require("./slayer/Superiors.Slayer"),
  require("./slayer/Keys.Slayer"),
  require("./slayer/MorytaniaDiary.Slayer"),
  require("./slayer/Dev.Slayer"),
  require("./slayer/Tuning.Slayer"),
];

module.exports = {
  name: "Slayer",
  description: "Slayer: tasks, masters, points and rewards, the Slayer Kill Log, co-op partners, superiors, finishers, wall beasts' grab, and the slaughter and expeditious bracelets, built on the cache's Slayer tables.",
  members: true,
  config: {
    "Slayer:levelScaledMasters": {
      type: "json", label: "Level-scaled Slayer masters", defaultText: "None (every master gives their own tasks)",
      help: "Masters, by name, who give each player the tasks of the best master they qualify for (Turael below 20 combat, Mazchna 20+, Vannaka 40+, Chaeldar 70+, Nieve 85+, Duradel 100+ combat with 50 Slayer), e.g. [\"Vannaka\"] to make Vannaka the one master for every level.",
    },
    "Slayer:pointsMultiplier": {
      type: "number", label: "Slayer points multiplier", default: 3, min: 0, max: 100,
      help: "Multiplies the Slayer points a completed task gives, streak bonuses included, to make up for boosted XP rates meaning fewer tasks.",
    },
    "Slayer:goldSkipPrice": {
      type: "number", label: "Gold task skip price (coins)", default: 250000, min: 0, max: 2147483647, integer: true,
      help: "Coins a Slayer master charges to skip the current task from the Talk-to menu. The task streak is kept, as with the points cancel.",
    },
  },
  register(api) {
    for (const unit of UNITS) unit.init?.(api);
    for (const unit of UNITS) unit.attach?.(api);
  },
};
