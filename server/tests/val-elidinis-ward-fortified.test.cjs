"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { PluginManager } = require("../dist/plugins/PluginManager");
const plugin = require("../plugins/world/ValElidinisWardFortified.plugin");

const origGetPluginConfig = PluginManager.getPluginConfig;
afterEach(() => { PluginManager.getPluginConfig = origGetPluginConfig; });

describe("Val:elidinisWardFortified", () => {
  it("defaults to off under node --test and honors explicit boolean config", () => {
    PluginManager.getPluginConfig = () => undefined;
    assert.equal(plugin._test.isEnabled(), false);

    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    assert.equal(plugin._test.isEnabled(), true);
  });

  it("applies SHIELD slot and OSRS bonuses to 27251 and 27253, stocks shop 41, and fortifies 25985 + 12827 -> 27251", () => {
    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    const defs = new Map([
      [27251, { equipmentType: { getSlot: () => -1 }, bonuses: new Array(14).fill(0), getEquipmentType() { return this.equipmentType; }, getBonuses() { return this.bonuses; } }],
      [27253, { equipmentType: { getSlot: () => -1 }, bonuses: new Array(14).fill(0), getEquipmentType() { return this.equipmentType; }, getBonuses() { return this.bonuses; } }],
    ]);
    const shop41 = { originalAmounts: new Map(), stock: new Map(), itemPrices: new Map(), order: [] };
    const SHIELD = { getSlot: () => 5 };
    plugin.register({
      core: {
        ItemDefinition: { forId: (id) => defs.get(id) },
        EquipmentType: { SHIELD },
        ShopManager: { shopsById: new Map([[41, shop41]]), refresh: () => {} },
      },
      onServerStartup: (fn) => fn(),
      onCustomEvent: () => {},
      onItemOnItem: () => {},
    });

    assert.equal(defs.get(27251).equipmentType, SHIELD);
    assert.deepEqual(defs.get(27251).bonuses, plugin._test.FORTIFIED_BONUSES);
    assert.equal(defs.get(27253).equipmentType, SHIELD);
    assert.deepEqual(defs.get(27253).bonuses, plugin._test.FORTIFIED_BONUSES);
    assert.equal(shop41.itemPrices.get(27251), 25_000_000);

    const bag = new Map([[25985, 1], [12827, 1]]);
    const messages = [];
    const ok = plugin._test.fortifyWard({
      player: {
        getInventory: () => ({
          contains: (id) => (bag.get(id) ?? 0) > 0,
          deletes: (id, n) => bag.set(id, (bag.get(id) ?? 0) - n),
          adds: (id, n) => bag.set(id, (bag.get(id) ?? 0) + n),
          refreshItems: () => {},
        }),
        sendMessage: (m) => messages.push(m),
      },
    });
    assert.equal(ok, true);
    assert.equal(bag.get(25985), 0);
    assert.equal(bag.get(12827), 0);
    assert.equal(bag.get(27251), 1);
    assert.match(messages[0], /fortify Elidinis' ward/i);
  });
});
