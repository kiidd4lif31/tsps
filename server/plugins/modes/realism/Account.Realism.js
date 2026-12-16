/**
 * The Realism attribute is saved (a new account is Normal), a Realism account is reminded of its
 * rates on login, and choosing an Ironman mode makes the account Normal again (Realism is a
 * regular account's mode).
 */
const Common = require("./Common.Realism");

function login({ player }) {
  if (Common.isRealism(player)) player.sendMessage(`You are playing a ${Common.LABEL} account: ${Common.summary()}.`);
}

function ironmanChosen({ player, mode }) {
  if (!mode || mode === "none" || !Common.isRealism(player)) return;
  Common.setRealism(player, false);
  player.sendMessage(`Your account is no longer a ${Common.LABEL} account.`);
}

module.exports = function attach(api) {
  api.persistAttribute(Common.ATTRIBUTE, false);
  api.onPlayerLogin(login);
  api.onCustomEvent("ironman:mode-changed", ironmanChosen);
};
