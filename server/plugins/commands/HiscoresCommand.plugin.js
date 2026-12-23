/**
 * ::hiscores (Val): any player can open the hiscores page from in game. Sends the OSRS url_open packet
 * with the site-relative path "/hiscores/" (or "/hiscores/#view=collection-log" for "::hiscores clog");
 * the client resolves it against the address the game is running on (keeping a /play prefix) and opens
 * it in a new tab. A chat line with the link is the fallback if the browser blocks the pop-up.
 */
const HISCORES_PATH = "/hiscores/";
const CLOG_HISCORES_PATH = "/hiscores/#view=collection-log";
const CLOG_ARGS = new Set(["clog", "log", "collectionlog", "collection-log", "logranks"]);

function hiscores({ player, parts }) {
  const arg = String(parts?.[1] ?? "").trim().toLowerCase();
  const target = CLOG_ARGS.has(arg) ? CLOG_HISCORES_PATH : HISCORES_PATH;
  player.getPacketSender().sendUrlOpen(target);
  player.sendMessage("Opening the hiscores in a new tab. If nothing opened, go to " + target + " on this server's website.");
  return true;
}

module.exports = {
  name: "HiscoresCommand",
  description: "Adds ::hiscores (and ::hiscores clog), which opens the hiscores page in a new browser tab.",
  _test: { hiscores, HISCORES_PATH, CLOG_HISCORES_PATH },
  register(api) {
    api.registerCommand("hiscores", hiscores, api.core.PlayerRights.NONE, "Open the hiscores");
  },
};
