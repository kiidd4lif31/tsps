/**
 * Double XP: an admin's ::doublexp on|off turns a world-wide XP boost on or off for everyone
 * online and announces it. Realism accounts keep their own rate. DoubleXp:enabled is the state
 * the world starts in (the toggle lasts until the next restart).
 */
const ENABLED_CONFIG = "DoubleXp:enabled";
const MULTIPLIER_CONFIG = "DoubleXp:multiplier";
const DEFAULT_MULTIPLIER = 2;

let pluginApi = null;
let override = null;

function init(api) {
  pluginApi = api;
  override = null;
}

function active() {
  return override ?? pluginApi?.getPluginConfig(ENABLED_CONFIG, false) === true;
}

function multiplier() {
  const value = Number(pluginApi?.getPluginConfig(MULTIPLIER_CONFIG, DEFAULT_MULTIPLIER));
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_MULTIPLIER;
}

function isRealism(player) {
  const query = { player, realism: false };
  pluginApi.emitCustomEvent("realism:query", query);
  return query.realism === true;
}

function experience(event) {
  if (!active() || !event?.player || isRealism(event.player)) return;
  event.multiplier = (Number(event.multiplier) || 1) * multiplier();
}

function broadcast(text) {
  pluginApi.core.World.getPlayers().forEach((reader) => reader?.sendMessage?.(text));
}

function status() {
  return active() ? "<col=00ff00>Double XP is on!</col> (" + multiplier() + "x XP; Realism accounts keep their rate)" : "Double XP is off.";
}

function toggle({ player, parts = [] }) {
  const wanted = String(parts[1] ?? "").toLowerCase();
  if (wanted !== "on" && wanted !== "off") {
    player.sendMessage(status() + " Use ::doublexp on or ::doublexp off.");
    return true;
  }
  override = wanted === "on";
  broadcast(override ? "<col=00ff00>Double XP has started!</col> Realism accounts keep their own rate." : "<col=ff9040>Double XP has ended.</col>");
  return true;
}

function loginNotice({ player }) {
  if (active()) player.sendMessage(status());
}

module.exports = {
  name: "DoubleXp",
  description: "An admin toggle (::doublexp on|off) for world-wide double XP; Realism accounts are left at their own rate.",
  config: {
    [ENABLED_CONFIG]: {
      type: "boolean", label: "Double XP at startup", default: false,
      help: "Whether double XP is on when the server starts. Admins switch it with ::doublexp on|off until the next restart.",
    },
    [MULTIPLIER_CONFIG]: {
      type: "number", label: "Double XP multiplier", default: DEFAULT_MULTIPLIER, min: 1, max: 10,
      help: "The XP multiplier while double XP is on, on top of the world's experienceMultiplier.",
    },
  },
  register(api) {
    init(api);
    api.onCanGainExperience(experience);
    api.onPlayerLogin(loginNotice);
    api.registerCommand("doublexp", toggle, api.core.PlayerRights.ADMINISTRATOR, "Turn double XP on or off for everyone (::doublexp on|off)");
  },
  _test: { init, experience, toggle, active },
};
