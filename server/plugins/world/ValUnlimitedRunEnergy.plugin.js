/**
 * Val: running never drains run energy outside the Wilderness; inside the Wilderness run energy drains as in
 * OSRS. The switch "RunEnergy:unlimitedOutsideWilderness" (unset: on for the live server, off under node --test;
 * an explicit world.json / world.local.json value wins) is read by core MovementQueue when a run tick is charged.
 */
module.exports = {
  name: "ValUnlimitedRunEnergy",
  description: "Declares Val's RunEnergy:unlimitedOutsideWilderness switch: running never drains run energy outside the Wilderness.",
  config: {
    "RunEnergy:unlimitedOutsideWilderness": {
      type: "boolean", label: "Unlimited run energy outside the Wilderness", defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "Running never drains run energy anywhere except inside the Wilderness, where normal run energy drain applies.",
    },
  },
  register() {},
};
