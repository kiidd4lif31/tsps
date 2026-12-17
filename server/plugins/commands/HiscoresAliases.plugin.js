/**
 * Val: ::highscores, ::highscore, ::hiscore and ::hs open the hiscores page too, the same as ::hiscores
 * (HiscoresCommand.plugin.js), so the spellings players reach for first all work.
 */
const { _test: { hiscores } } = require("./HiscoresCommand.plugin");

const ALIASES = ["highscores", "highscore", "hiscore", "hs"];

module.exports = {
  name: "HiscoresAliases",
  description: "Adds ::highscores, ::highscore, ::hiscore and ::hs for the hiscores page.",
  _test: { ALIASES },
  register(api) {
    for (const alias of ALIASES) {
      api.registerCommand(alias, hiscores, api.core.PlayerRights.NONE, "Open the hiscores");
    }
  },
};
