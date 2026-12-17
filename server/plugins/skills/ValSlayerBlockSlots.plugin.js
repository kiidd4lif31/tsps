/**
 * Val (MAR-96): unlocks every Slayer task block slot. The switch "Slayer:unlockAllBlockSlots" (unset: on for the
 * live server, off under node --test; an explicit world.json / world.local.json value wins) is read by
 * slayer/BlockSlots.Slayer.js (used by Rewards.Slayer.js):
 * - All block slots (1-6, normally 50-300 quest points, and the Lumbridge & Draynor elite diary slot) are open
 *   from 0 quest points, so tasks can be blocked, unblocked and swapped in every slot.
 * - The Slayer Rewards block slot list shows every slot as open (proxy varps 6245/6246, sent on login and when
 *   the rewards open).
 */
const BlockSlots = require("./slayer/BlockSlots.Slayer");

module.exports = {
  name: "ValSlayerBlockSlots",
  description: "Declares Val's Slayer:unlockAllBlockSlots switch: every Slayer task block slot is open without quest points or the Lumbridge elite diary.",
  config: {
    "Slayer:unlockAllBlockSlots": {
      type: "boolean",
      label: "Unlock all Slayer task block slots",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Every Slayer task block slot (1-6 and the diary slot) can be used from 0 quest points, and the Slayer Rewards block list shows them all as open.",
    },
  },
  register(api) {
    api.onPlayerLogin(({ player }) => BlockSlots.syncUi(player));
  },
};
