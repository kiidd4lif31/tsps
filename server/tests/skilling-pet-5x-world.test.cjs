// Run after a build: node --test tests/skilling-pet-5x-world.test.cjs
// Val: skilling pets 5x more common (world.json "Pets:skillingPetMultiplier": 5), keeping OSRS level scaling.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const world = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/definitions/world.json"), "utf8"));

test("this world makes skilling pets 5x likelier", () => {
  assert.equal(world.pluginConfig["Pets:skillingPetMultiplier"], 5);
});

test("the Pets plugin reads that setting and divides the 1-in-N chance by it", () => {
  const source = fs.readFileSync(path.join(__dirname, "../plugins/npcs/Pets.plugin.js"), "utf8");
  assert.match(source, /getPluginConfig\?\.\(SKILLING_PET_MULTIPLIER_CONFIG, 1\)/);
  assert.match(source, /chance = Math\.max\(1, chance \/ skillingPetMultiplier\(\)\)/);
});
