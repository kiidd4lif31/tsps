const Pickpocket = require("./thieving/Pickpocket.Thieving");
const CoinPouch = require("./thieving/CoinPouch.Thieving");
const Stalls = require("./thieving/Stalls.Thieving");
const ArdougneCastleDoors = require("./thieving/ArdougneCastleDoors.Thieving");

module.exports = {
  name: "Thieving",
  description: "Thieving: pickpocketing NPCs (with the Civitas urchins' distractions of the Wealthy citizens), opening coin pouches, stealing from stalls, blackjacking, the ham trapdoor, the H.A.M. Hideout's concussions and jail door, the Ardougne castle doors, Dorgesh-Kaan's rich and average chests, the Isle of Souls Dungeon chest, the Aldarin villa chests, the Sailing pirate chests, the Lizardman Temple chests, the lock-pick doors of the magic axe hut, Pirates' Hideout, East Ardougne and the Chaos Druid Tower, the Ardougne Sewers gate, the Crumbling Tower's Dark Chest and Civitas illa Fortis's house robbery (stealing valuables).",
  members: true,
  config: {
    "ThievingStalls:coins": {
      type: "boolean", label: "Stalls pay coins", default: true,
      help: "Stalls give coins instead of their usual item loot (Val's world). Thieving XP, guards, stuns and stall respawns are unchanged. Off restores the OSRS item loot.",
    },
    "ThievingStalls:respawnTicks": {
      type: "number", label: "Stall respawn (ticks)", default: 0,
      help: "Ticks before a stolen-from stall restocks, for every stall that depletes. 7 ticks is about 4.2 seconds. 0 keeps each stall's own OSRS time. Port Roberts' stalls never deplete.",
    },
    "ThievingStalls:coinAmounts": {
      type: "json", label: "Coins per stall steal (averages)",
      default: { veg: 1200, bakery: 5000, crafting: 1500, food: 1500, general: 1500, tea: 3000, silk: 3000, wine: 3200, fruit: 12500, seed: 3800, fur: 20000, fish: 6400, crossbow: 7800, silver: 27500, spice: 12000, magic: 12000, scimitar: 12000, gem: 35000, ore: 22200, cannonball: 25200 },
      help: "Average coins per steal for each stall, as an object keyed by veg, bakery, crafting, food, general, tea, silk, wine, fruit, seed, fur, fish, crossbow, silver, spice, magic, scimitar, gem, ore and cannonball. Each steal varies by up to 15% either way. A missing key uses the default above; Port Roberts' and Mor Ul Rek's stalls use their mainland kind's amount.",
    },
  },
  register(api) {
    Pickpocket.register(api);
    require("./thieving/WealthyCitizens.Thieving")(api);
    CoinPouch.register(api);
    require("./thieving/Blackjacking.Thieving")(api);
    Stalls(api);
    require("./thieving/HamTrapdoor.Thieving")(api);
    require("./thieving/HamHideout.Thieving")(api);
    ArdougneCastleDoors.register(api);
    require("./thieving/DorgeshKaanChests.Thieving")(api);
    require("./thieving/SoulChest.Thieving")(api);
    require("./thieving/PicklockChests.Thieving")(api);
    require("./thieving/LockedDoors.Thieving")(api);
    require("./thieving/DarkChest.Thieving")(api);
    require("./thieving/HouseRobbery.Thieving")(api);
    require("./thieving/HouseRobberyCrew.Thieving")(api);
  },
};

module.exports._test = { ...Pickpocket._test, ...Stalls._test, ...ArdougneCastleDoors._test };
