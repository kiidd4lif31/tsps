/**
 * The Wizard at home: Talk-to opens the ::teleports interface. Wizards elsewhere keep their talk.
 */
const Common = require("./Common.HomeHub");

const WIZARD = "Wizard";

function talk(event) {
  if (!Common.npcAtHome(event)) return false;
  Common.api.emitCustomEvent("teleports:open", { player: event.player });
  return true;
}

module.exports = function attach(api) {
  api.onNpcInteraction(WIZARD, { "Talk-to": talk });
};

module.exports._test = { talk };
