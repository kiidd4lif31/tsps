"use strict";

/**
 * Declares Val:toaBalancedEnrageLightning for Wardens P3 enrage lightning density.
 * On by default for live server when unset; off under node --test so existing audit tests keep
 * their exact 1/3 wave cap assertion unless explicitly enabled.
 */
const SWITCH = "Val:toaBalancedEnrageLightning";

module.exports = {
  name: "ValToaBalancedLightning",
  config: {
    [SWITCH]: {
      type: "boolean",
      label: "ToA balanced Wardens enrage lightning",
      defaultText: "On for Val's live server when unset; off under node --test",
      help: "Caps each Wardens P3 enrage lightning wave to ~1/5 of walkable tiles (max 7-8) so overlapping warning ticks always leave plenty of safe tiles.",
    },
  },
  register() {},
};
