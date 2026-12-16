/**
 * ::hiscores (Val): any player can open the hiscores page from in game. Sends the OSRS url_open packet
 * with the site-relative path "/hiscores/"; the client resolves it against the address the game is
 * running on (keeping a /play prefix) and opens it in a new tab. A chat line with the link is the
 * fallback if the browser blocks the pop-up.
 */
const HISCORES_PATH = "/hiscores/";

function hiscores({ player }) {
  player.getPacketSender().sendUrlOpen(HISCORES_PATH);
  player.sendMessage("Opening the hiscores in a new tab. If nothing opened, go to " + HISCORES_PATH + " on this server's website.");
  return true;
}

module.exports = {
  name: "HiscoresCommand",
  description: "Adds ::hiscores, which opens the hiscores page in a new browser tab.",
  _test: { hiscores, HISCORES_PATH },
  register(api) {
    api.registerCommand("hiscores", hiscores, api.core.PlayerRights.NONE, "Open the hiscores");
  },
};
