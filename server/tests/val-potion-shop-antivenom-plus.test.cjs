"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { PluginManager } = require("../dist/plugins/PluginManager");
const plugin = require("../plugins/npcs/ValPotionShopAntiVenomPlus.plugin");

const origGetPluginConfig = PluginManager.getPluginConfig;

afterEach(() => {
  PluginManager.getPluginConfig = origGetPluginConfig;
});

function makeShop(order = [5952, 10925, 2452]) {
  return {
    originalAmounts: new Map(order.map((id) => [id, 2_000_000_000])),
    stock: new Map(order.map((id) => [id, 2_000_000_000])),
    itemPrices: new Map(order.map((id) => [id, 1000])),
    order: [...order],
  };
}

describe("Val:potionShopAntiVenomPlus", () => {
  it("defaults to off under node --test and honors explicit boolean config", () => {
    PluginManager.getPluginConfig = () => undefined;
    assert.equal(plugin._test.isEnabled(), false);

    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    assert.equal(plugin._test.isEnabled(), true);

    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? false : undefined);
    assert.equal(plugin._test.isEnabled(), false);
  });

  it("adds Anti-venom+(4) and Extended anti-venom+(4) right after Sanfew serum(4) in shop 43", () => {
    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    const shop43 = makeShop([5952, 10925, 2452]);
    let refreshed = null;
    plugin.register({
      core: {
        ShopManager: {
          shopsById: new Map([[43, shop43]]),
          refresh: (id) => { refreshed = id; },
        },
      },
      onCustomEvent() {},
    });

    plugin._test.onShopOpened({ shopId: 43 });

    assert.equal(refreshed, 43);
    assert.deepEqual(shop43.order, [5952, 10925, 12913, 29824, 2452]);
    assert.equal(shop43.itemPrices.get(12913), 14_000);
    assert.equal(shop43.itemPrices.get(29824), 16_500);
    assert.equal(shop43.stock.get(12913), 2_000_000_000);
    assert.equal(shop43.stock.get(29824), 2_000_000_000);

    // Idempotent on second open
    refreshed = null;
    plugin._test.onShopOpened({ shopId: 43 });
    assert.equal(refreshed, null);
  });

  it("does nothing when switch is off", () => {
    PluginManager.getPluginConfig = () => false;
    const shop43 = makeShop([5952, 10925, 2452]);
    plugin.register({
      core: {
        ShopManager: {
          shopsById: new Map([[43, shop43]]),
          refresh: () => {},
        },
      },
      onCustomEvent() {},
    });
    assert.equal(plugin._test.addStock(), false);
    assert.deepEqual(shop43.order, [5952, 10925, 2452]);
  });
});
