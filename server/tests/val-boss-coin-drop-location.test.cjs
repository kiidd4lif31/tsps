"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { Location } = require("../dist/game/model/Location");
const BossCoins = require("../plugins/bosses/BossCoinDrops.plugin");
const Shrine = require("../plugins/bosses/zulrah/Shrine.Zulrah");

test("BossCoinDrops respects npc-drops:location so Zulrah coins spawn under the player", () => {
  const placed = [];
  const listeners = new Map();
  let cycle = 777;
  const api = {
    core: { World: { getProcessCycle: () => cycle } },
    getPluginConfig: (_k, def) => def,
    emitCustomEvent: (name, payload) => {
      if (name === "npc-drops:place") placed.push(payload);
      for (const fn of listeners.get(name) ?? []) fn(payload);
    },
    onCustomEvent: (name, fn) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
    onCombatHitResolved: () => {},
    onNpcBeforeDeath: () => {},
    onNpcDeath: () => {},
  };

  BossCoins.register(api);
  api.onCustomEvent("npc-drops:location", Shrine.lootUnderPlayer);

  const playerTile = new Location(2268, 3074, 0);
  const swampTile = new Location(2268, 3064, 0);
  const killer = {
    isPlayer: () => true,
    isRegistered: () => true,
    getLocation: () => playerTile,
  };
  const zulrah = {
    isNpc: () => true,
    getId: () => 2042,
    getLocation: () => swampTile,
    getMaxHitpoints: () => 350,
    getCombat: () => ({ getRecentDamagerEntries: () => [{ player: killer, damage: 350 }] }),
    __zulrahFight: { player: killer },
  };

  BossCoins._test.beforeDeath({ npc: zulrah, preventDeath: false });
  BossCoins._test.npcDied({ killer, npc: zulrah, npcId: 2042, damagers: [killer], location: swampTile });

  assert.equal(placed.length, 1);
  assert.equal(placed[0].drops[0].itemId, 995);
  assert.equal(placed[0].location.getX(), playerTile.getX());
  assert.equal(placed[0].location.getY(), playerTile.getY());
});
