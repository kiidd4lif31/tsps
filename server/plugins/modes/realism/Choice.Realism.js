/**
 * Choosing Realism, where the Ironman modes are chosen: the None (standard) button of the Ironman
 * setup screen (`ironman:standard-chosen`, Setup.Ironman) asks "Normal" or "Realism" while the
 * setup still allows any mode (Tutorial Island's Ironman tutor, or the first-login choice on a
 * world without the island). Afterwards, as with the Ironman modes, Adam only lets an account
 * step down: a Realism account may become Normal there, never the other way.
 * `::realism [on|off] [player]` (administrators) shows or sets it.
 */
const Common = require("./Common.Realism");

let api = null;

function becomeRealism(player) {
  Common.setRealism(player, true);
  api.emitCustomEvent("persistence:save", { player, reason: "realism" });
  player.sendMessage(`You are now a ${Common.LABEL} account: ${Common.summary()}.`);
}

function becomeNormal(player, wasRealism) {
  if (!wasRealism) {
    player.sendMessage("You are playing a normal account.");
    return;
  }
  Common.setRealism(player, false);
  api.emitCustomEvent("persistence:save", { player, reason: "realism" });
  player.sendMessage(`Your account is no longer a ${Common.LABEL} account.`);
}

function standardChosen(request) {
  const { player, upgrades } = request;
  if (!player) return;
  const realism = Common.isRealism(player);
  if (upgrades) {
    request.handled = true;
    request.close();
    api.sendMultiChatboxPrompt(player, "Choose your account type",
      `Normal (world XP rate)`, () => becomeNormal(player, realism),
      `${Common.LABEL} (${Common.summary()})`, () => (realism ? player.sendMessage(`Your account is already a ${Common.LABEL} account.`) : becomeRealism(player)));
    return;
  }
  if (!realism) return;
  // Off the island an account only steps down: from Realism to Normal.
  request.handled = true;
  request.close();
  api.sendMultiChatboxPrompt(player, `Stop being a ${Common.LABEL} account?`,
    "Yes, play at the world's XP rate.", () => becomeNormal(player, true),
    `No, stay ${Common.LABEL}.`, () => {});
}

function realismCommand({ player, parts }) {
  const { World } = api.core;
  const setting = String(parts[1] ?? "").toLowerCase();
  const name = parts.slice(2).join(" ").trim();
  const target = name ? World.getPlayerByName(name) : player;
  if (!target) {
    player.sendMessage(`No player called ${name} is online.`);
    return true;
  }
  if (!setting) {
    player.sendMessage(`${target.getDisplayName()}: ${Common.isRealism(target) ? `${Common.LABEL} (${Common.summary()})` : "not Realism"}.`);
    return true;
  }
  if (setting !== "on" && setting !== "off") {
    player.sendMessage("Use ::realism [on|off] [player].");
    return true;
  }
  Common.setRealism(target, setting === "on");
  const line = setting === "on" ? `a ${Common.LABEL} account (${Common.summary()})` : "a normal account";
  player.sendMessage(`${target.getDisplayName()} is now ${line}.`);
  if (target !== player) target.sendMessage(`Your account is now ${line}.`);
  return true;
}

module.exports = function attach(pluginApi) {
  api = pluginApi;
  api.onCustomEvent("ironman:standard-chosen", standardChosen);
  api.registerCommand("realism", realismCommand, api.core.PlayerRights.ADMINISTRATOR, "Show or set an account's Realism mode: ::realism [on|off] [player]");
};

module.exports._test = { standardChosen, realismCommand };
