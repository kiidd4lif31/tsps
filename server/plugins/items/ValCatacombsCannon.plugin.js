/**
 * Val (MAR-92): a dwarf multicannon may be set up in the Catacombs of Kourend. The switch
 * "Cannon:allowCatacombsOfKourend" (unset: on for the live server, off under node --test; an explicit world.json /
 * world.local.json value wins) is read by dwarfcannon/Restrictions.DwarfCannon.js, which then skips only the
 * "Catacombs of Kourend" entry of cannon-restrictions.json. Every other restricted area is unchanged.
 */
module.exports = {
  name: "ValCatacombsCannon",
  description: "Declares Val's Cannon:allowCatacombsOfKourend switch: a dwarf multicannon may be set up in the Catacombs of Kourend.",
  config: {
    "Cannon:allowCatacombsOfKourend": {
      type: "boolean",
      label: "Allow the dwarf multicannon in the Catacombs of Kourend",
      defaultText: "On for Val's live server when unset; off under the base unit tests",
      help: "A dwarf multicannon can be placed, set up and fired anywhere in the Catacombs of Kourend instead of being refused with 'An ancient power won't let you set up a cannon here.'",
    },
  },
  register() {},
};
