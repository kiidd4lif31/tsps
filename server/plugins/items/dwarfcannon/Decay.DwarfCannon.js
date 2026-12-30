/**
 * A cannon's lifetime (Wiki): after 25 minutes set up it breaks and needs repairing; ten more
 * minutes unrepaired and it is gone, to be reclaimed from Nulodion. It stays up while its owner
 * is logged out. "Pick-up" takes it back, parts and balls, as captured.
 */
const Cannon = require("./Common.DwarfCannon");
const Data = require("./Data.DwarfCannon");
const Ammo = require("./Ammo.DwarfCannon");

/** Ours, or unverified (docs/dwarf-cannon.md). */
const MESSAGE = {
  BROKEN: "Your cannon has broken!",
  REPAIRED: "You repair your cannon, restoring it to working order.",
  NO_SPACE: "You need more inventory space to pick up your cannon.",
};
/** Captured: the pick-up line is spam; the decay line is red, on the tick it goes or at login (rsprox 1511, 1512). */
const PICKED_UP = "You pick up the cannon. It's really heavy.";
const LOST = "<col=ef1020>Your cannon has decayed. Speak to Nulodion to get a new one!";

/** Every tick the cannon stands. */
/** Val: while Val:cannonNeverDecays is on, a cannon never breaks or decays (ValCannonQol). */
function valNeverDecays() {
  try {
    return require("../ValCannonQol.plugin").neverDecays?.() === true;
  } catch {
    return false;
  }
}

/** A cannon broken by decay before the switch was on goes back to working order. */
function restoreBroken(cannon) {
  if (!cannon.broken || cannon.stage !== 4) return;
  cannon.broken = false;
  Cannon.setLoc(cannon, Cannon.KINDS[cannon.kind].locs[3]);
}

function tick(cannon) {
  if (valNeverDecays()) {
    cannon.age = 0;
    restoreBroken(cannon);
    return;
  }
  cannon.age++;
  if (cannon.age >= Data.LOSE_TICKS) lose(cannon);
  else if (!cannon.broken && cannon.age >= Data.BREAK_TICKS && cannon.stage === 4) breakDown(cannon);
}

function breakDown(cannon) {
  cannon.broken = true;
  if (cannon.firing) Ammo.stopFiring(cannon);
  Cannon.setLoc(cannon, Cannon.KINDS[cannon.kind].broken);
  cannon.player?.sendMessage(MESSAGE.BROKEN);
}

/** Gone: parts and loaded ammunition wait at Nulodion (Wiki). */
function lose(cannon) {
  Cannon.forget(cannon);
  const { player } = cannon;
  if (player) markLost(player, cannon.kind, cannon.stage, cannon.steel, cannon.granite);
}

function markLost(player, kind, stage, steel = 0, granite = 0) {
  player.setAttribute(Cannon.LOST_ATTRIBUTE, steel || granite ? { kind, stage, steel, granite } : { kind, stage });
  player.setAttribute(Cannon.STATE_ATTRIBUTE, null);
  Cannon.clearVars(player);
  player.sendMessage(LOST);
}

/** "Repair" on the owner's broken cannon. */
function repair({ player, object }) {
  const cannon = Ammo.ownCannon(player, object);
  if (cannon === null) return false;
  if (!cannon) return true;
  cannon.broken = false;
  cannon.age = 0;
  Cannon.setLoc(cannon, Cannon.KINDS[cannon.kind].locs[3]);
  player.sendMessage(MESSAGE.REPAIRED);
  return true;
}

/** "Pick-up": the parts added so far and every ball, in the same tick (captured). */
function pickUp({ player, object }) {
  const cannon = Ammo.ownCannon(player, object);
  if (cannon === null) return false;
  if (!cannon) return true;
  const Items = Cannon.core.ItemIdentifiers;
  const inventory = player.getInventory();
  const balls = [[Items.STEEL_CANNONBALL, cannon.steel], [Items.GRANITE_CANNONBALL, cannon.granite]].filter(([, amount]) => amount > 0);
  const returns = [
    ...Cannon.KINDS[cannon.kind].parts.slice(0, cannon.stage).map((id) => new Cannon.core.Item(id, 1)),
    ...balls.map(([id, amount]) => new Cannon.core.Item(id, amount)),
  ];
  const preview = new Cannon.core.Inventory(player).setItems(inventory.getCopiedItems());
  for (const item of returns) {
    if (preview.getAddableAmount(item) < item.getAmount()) {
      player.sendMessage(MESSAGE.NO_SPACE);
      return true;
    }
    preview.add(item, false);
  }
  player.getPacketSender().sendTypedMessage(Cannon.core.ChatType.SPAM, PICKED_UP);
  Cannon.forget(cannon);
  player.setAttribute(Cannon.STATE_ATTRIBUTE, null);
  Cannon.clearVars(player);
  for (const item of returns) inventory.add(item, true);
  player.getPacketSender().sendSound(Data.SOUND.PICK_UP, 1, 0);
  return true;
}

/** Back on: the cannon is still up (re-attach it), or it went with the server (lost). */
function reattach({ player }) {
  const loadX = Number(player.getAttribute(Cannon.LOAD_X_ATTRIBUTE) ?? 0);
  if (loadX > 0) player.getPacketSender().sendVarbit(Data.VARBIT.LOAD_X, loadX);
  const cannon = Cannon.cannonOf(player);
  if (cannon) {
    if (valNeverDecays()) {
      cannon.age = 0;
      restoreBroken(cannon);
    }
    cannon.player = player;
    Cannon.resendVars(cannon);
    return;
  }
  const saved = player.getAttribute(Cannon.STATE_ATTRIBUTE);
  // Val: a restart returns the cannon to its owner instead of losing it (ValCannonRestartRecovery).
  if (saved && Cannon.KINDS[saved.kind] && typeof Cannon.restartRecovery === "function" && Cannon.restartRecovery(player, saved)) return;
  if (saved && Cannon.KINDS[saved.kind]) markLost(player, saved.kind, saved.stage ?? 4, saved.steel ?? 0, saved.granite ?? 0);
}

/** Logged out: the cannon stays up, but stops firing (nobody to fire for). */
function detach({ player }) {
  const cannon = Cannon.cannonOf(player);
  if (!cannon) return;
  if (cannon.firing) cannon.firing = false;
  cannon.player = null;
}

/** ::cannondecay - the next decay step for your cannon: broken, then gone (testing). */
function fastForwardDecay({ player }) {
  const cannon = Cannon.cannonOf(player);
  if (!cannon) {
    player.sendMessage("You have no cannon set up.");
    return;
  }
  cannon.age = cannon.broken ? Data.LOSE_TICKS - 1 : Data.BREAK_TICKS - 1;
  player.sendMessage(cannon.broken ? "Your cannon will be gone next tick." : "Your cannon will break next tick.");
}

module.exports = function attachDecay(api) {
  api.persistAttribute(Cannon.STATE_ATTRIBUTE);
  api.persistAttribute(Cannon.LOST_ATTRIBUTE);
  api.persistAttribute(Cannon.RECOVERED_AMMO_ATTRIBUTE);
  api.onObjectInteraction("Dwarf multicannon", { "Pick-up": pickUp });
  api.onObjectInteraction("Broken multicannon", { Repair: repair, "Pick-up": pickUp });
  api.onObjectInteraction("Cannon base", { "Pick-up": pickUp });
  api.onObjectInteraction("Cannon stand", { "Pick-up": pickUp });
  api.onObjectInteraction("Cannon barrels", { "Pick-up": pickUp });
  api.onPlayerLogin(reattach);
  api.onPlayerLogout(detach);
  api.registerCommand("cannondecay", fastForwardDecay, api.core.PlayerRights.DEVELOPER, "Break your cannon, or make a broken one disappear");
};

Object.assign(module.exports, { tick, breakDown, lose, repair, pickUp, reattach, detach, fastForwardDecay, MESSAGE, PICKED_UP, LOST });
