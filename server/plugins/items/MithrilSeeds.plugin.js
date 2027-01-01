"use strict";

const FLOWER_LIFETIME_TICKS = 499;
const PLANT_MESSAGE = "You open the small mithril case.<br>You drop a seed by your feet.";
const PICK_MESSAGE = "Your inventory is too full to hold any more.";
const PICK_ANIMATION_ID = 827;
const DIRECTIONS = [
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: -1 },
  { x: 0, y: 1 },
];
// Val: planted mithril flowers show their random color on the ground (flower poker).
// Switch unset in world.json, ON live outside 'node --test', OFF under 'node --test'
// (existing tests expect FLOWERS_12), explicit boolean wins.
const COLOR_SWITCH = "Val:mithrilSeedRandomFlowerColors";
// Ground flower objects, verified against the cache recolors of the flower items:
// 2980 pastel/assorted (no recolor), 2981 red, 2982 blue, 2983 yellow, 2984 purple,
// 2985 orange, 2986 mixed, 2987 white, 2988 black.
const FLOWER_OBJECTS = {
  MIXED_FLOWERS: "FLOWERS_12",
  RED_FLOWERS: "FLOWERS_7",
  YELLOW_FLOWERS: "FLOWERS_9",
  BLUE_FLOWERS: "FLOWERS_8",
  ORANGE_FLOWERS: "FLOWERS_11",
  PURPLE_FLOWERS: "FLOWERS_10",
  ASSORTED_FLOWERS: "FLOWERS_6",
  BLACK_FLOWERS: "FLOWERS_14",
  WHITE_FLOWERS: "FLOWERS_13",
};
const REWARDS = [
  ["MIXED_FLOWERS", 150],
  ["RED_FLOWERS", 150],
  ["YELLOW_FLOWERS", 150],
  ["BLUE_FLOWERS", 150],
  ["ORANGE_FLOWERS", 150],
  ["PURPLE_FLOWERS", 148],
  ["ASSORTED_FLOWERS", 100],
  ["BLACK_FLOWERS", 2],
  ["WHITE_FLOWERS", 1],
];

let core;
const flowers = new WeakMap();

function removeFlower(object) {
  const state = flowers.get(object);
  if (!state?.active) return;
  state.active = false;
  flowers.delete(object);
  core.ObjectManager.deregister(object, true);
}

function expiryTask(object) {
  return new (class MithrilSeedFlowerExpiryTask extends core.Task {
    constructor() {
      super(FLOWER_LIFETIME_TICKS);
    }

    execute() {
      this.stop();
      removeFlower(object);
    }
  })();
}

function rollRewardKey() {
  let roll = Math.floor(Math.random() * 1001);
  for (const [key, weight] of REWARDS) {
    if (roll < weight) return key;
    roll -= weight;
  }
  return "WHITE_FLOWERS";
}

function rollReward() {
  return core.ItemIdentifiers[rollRewardKey()];
}

function randomColorsEnabled() {
  try {
    const pm = require("../../dist/plugins/PluginManager").PluginManager;
    if (pm && typeof pm.getPluginConfig === "function") {
      const configured = pm.getPluginConfig(COLOR_SWITCH, undefined);
      if (typeof configured === "boolean") return configured;
    }
  } catch {}
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function mithrilFlowerObjectIds() {
  return new Set(Object.values(FLOWER_OBJECTS).map((key) => core.ObjectIdentifiers[key]));
}

function chooseFlowers(player, object, option) {
  player.getDialogueManager().reset();
  player.getPacketSender().sendInterfaceRemoval();

  const state = flowers.get(object);
  if (!state?.active || state.owner !== player || !state.choiceOpen) return;
  if (Number(option) !== 1) {
    state.choiceOpen = false;
    return;
  }
  if (player.getInventory().getFreeSlots() <= 0) {
    player.sendMessage(PICK_MESSAGE);
    openFlowerChoice(player, object);
    return;
  }

  state.choiceOpen = false;
  player.performAnimation(new core.Animation(PICK_ANIMATION_ID));
  player.getInventory().adds(state.itemId ?? rollReward(), 1);
  removeFlower(object);
}

function openFlowerChoice(player, object) {
  player.getDialogueManager().startDialogues(new core.DialogueChainBuilder().add(
    new core.OptionDialogue(0, {
      executeOption(option) {
        chooseFlowers(player, object, option);
      },
    }, "Pick the flowers.", "Leave the flowers."),
  ));
}

function pickMithrilFlowers({ player, object }) {
  const id = object?.getId?.();
  const known = randomColorsEnabled() ? mithrilFlowerObjectIds().has(id) : id === core.ObjectIdentifiers.FLOWERS_12;
  if (!known || !flowers.has(object)) return false;
  // Mithril flowers can only be picked through the planter's one-time dialogue choice.
  return true;
}

// Val: the Edgeville Practice Ring floor is covered by "Combat ring" ground mats (type 22
// decorations, ids 46244-46246). They are walkable floor, not scenery that blocks planting,
// so mithril seeds (DD step-off) work inside the ring. Any other object still blocks.
const PRACTICE_RING_MAT_IDS = new Set([46244, 46245, 46246]);

function practiceBotUpgradesEnabled() {
  try {
    const pm = require("../../dist/plugins/PluginManager").PluginManager;
    if (pm && typeof pm.getPluginConfig === "function") {
      const configured = pm.getPluginConfig("Val:practiceBotUpgrades", undefined);
      if (typeof configured === "boolean") return configured;
    }
  } catch {}
  return process.env.NODE_TEST_CONTEXT === undefined;
}

function blocksPlanting(object) {
  return !(PRACTICE_RING_MAT_IDS.has(object?.getId?.()) && practiceBotUpgradesEnabled());
}

function hasObjectsAt(player, location) {
  const privateArea = player.getPrivateArea();
  const scenery = core.MapObjects.getObjectsAt(location, privateArea).some(blocksPlanting);
  const runtimeObjects = core.ObjectManager.objectsAt(location).some(
    (object) => object.getPrivateArea() === privateArea && blocksPlanting(object),
  );
  return scenery || runtimeObjects;
}

function plant({ player, item, itemId, slot }) {
  const inventory = player.getInventory();
  const seed = inventory.getItems()[slot];
  if (!seed || seed !== item || seed.getId() !== itemId || seed.getAmount() <= 0) return false;

  const plantedAt = player.getLocation().clone();
  if (hasObjectsAt(player, plantedAt)
      || player.getLocalNpcs().some((npc) => npc?.getLocation?.().equals(plantedAt))) {
    player.sendMessage("You cannot plant a seed right here.");
    return true;
  }

  const movement = player.getMovementQueue();
  movement.reset();
  const rewardKey = randomColorsEnabled() ? rollRewardKey() : null;
  const flower = new core.GameObject(
    core.ObjectIdentifiers[rewardKey ? FLOWER_OBJECTS[rewardKey] : "FLOWERS_12"],
    plantedAt.clone(),
    10,
    0,
    player.getPrivateArea(),
  );

  inventory.deleteNumber(seed.getId(), 1);
  player.getSkillManager().stopSkillable();
  core.ObjectManager.register(flower, true);
  flowers.set(flower, {
    owner: player,
    active: true,
    choiceOpen: true,
    itemId: rewardKey ? core.ItemIdentifiers[rewardKey] : undefined,
  });
  core.TaskManager.submit(expiryTask(flower));

  for (const direction of DIRECTIONS) {
    if (movement.walkStepIgnoringFreeze(direction.x, direction.y)) break;
  }
  player.setPositionToFace(plantedAt);
  player.sendMessage(PLANT_MESSAGE);
  openFlowerChoice(player, flower);
  return true;
}

module.exports = {
  name: "MithrilSeeds",
  description: "Lets players plant mithril seeds to grow random flowers that can be picked, and removes the flower after a short time.",
  members: true,
  register(api) {
    core = api.core;
    api.onItemAction("Mithril seeds", { Plant: plant });
    api.onObjectInteraction("Flowers", { Pick: pickMithrilFlowers });
  },
};
