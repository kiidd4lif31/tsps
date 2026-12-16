/**
 * The home hub (docs/home-hub.md): services at the world's spawn. Units in ./homehub/:
 *  - Common: the api and whether an NPC stands at home (near the world's spawn)
 *  - Teleporter: the Wizard at home opens ::teleports
 *  - Skillcapes: the Wise Old Man at home sells every skillcape to a player with 99 in it
 *  - SkillingShop: Farmer Bea at home opens the skilling supplies shop (44) with Trade
 * The home's NPCs, objects and shops are data: npc-spawns-custom.json, object-spawns.json and
 * custom-shops.json.
 */
const Common = require("./homehub/Common.HomeHub");

module.exports = {
  name: "HomeHub",
  description: "The home hub at the world's spawn: a Wizard who opens ::teleports and the Wise Old Man selling every skillcape.",
  config: {
    "HomeHub:radius": {
      type: "number", label: "Home radius (tiles)", default: 20, min: 1, max: 200,
      help: "How far from the world's spawn an NPC counts as the home's own: the Wizard there opens ::teleports and the Wise Old Man there sells skillcapes. The same NPCs elsewhere keep their usual talk.",
    },
  },
  register(api) {
    Common.init(api);
    require("./homehub/Teleporter.HomeHub")(api);
    require("./homehub/Skillcapes.HomeHub")(api);
    require("./homehub/SkillingShop.HomeHub")(api);
  },
};
