"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { PluginManager } = require("../dist/plugins/PluginManager");
const plugin = require("../plugins/npcs/ValVannakaRingOfSuffering.plugin");

const origGetPluginConfig = PluginManager.getPluginConfig;

afterEach(() => {
  PluginManager.getPluginConfig = origGetPluginConfig;
});

function makeItem(id, meta = {}) {
  const store = new Map(Object.entries(meta));
  return {
    getId: () => id,
    getMetaValue: (k) => store.get(k),
    setMetaValue: (k, v) => {
      if (v === undefined) store.delete(k);
      else store.set(k, v);
    },
  };
}

describe("Val:vannakaRingOfSuffering", () => {
  it("defaults to off under node --test and honors explicit boolean config", () => {
    PluginManager.getPluginConfig = () => undefined;
    assert.equal(plugin._test.isEnabled(), false);

    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    assert.equal(plugin._test.isEnabled(), true);

    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? false : undefined);
    assert.equal(plugin._test.isEnabled(), false);
  });

  it("stocks Ring of suffering (ri) in shop 40 at 16m gp", () => {
    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    const shop40 = {
      originalAmounts: new Map([[19553, 2_000_000_000]]),
      stock: new Map([[19553, 2_000_000_000]]),
      itemPrices: new Map([[19553, 16_000_000]]),
      order: [19553],
    };
    let refreshed = null;
    plugin.register({
      core: {
        ShopManager: {
          shopsById: new Map([[40, shop40]]),
          refresh: (id) => { refreshed = id; },
        },
      },
      onCustomEvent() {},
    });

    plugin._test.onShopOpened({ shopId: 40 });
    assert.equal(refreshed, 40);
    assert.equal(shop40.itemPrices.get(20657), 16_000_000);
    assert.equal(shop40.stock.get(20657), 2_000_000_000);
    assert.ok(shop40.order.includes(20657));
  });

  it("pre-charges newly bought Ring of suffering (ri) to 100,000 without overwriting existing partially charged rings", () => {
    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    const existing = makeItem(20657, { "ring-of-suffering:charges": 1234 });
    const bought = makeItem(20657);
    const messages = [];
    let refreshed = 0;
    const player = {
      getInventory: () => ({
        getItems: () => [existing, bought],
        refreshItems: () => { refreshed += 1; },
      }),
      sendMessage: (m) => messages.push(m),
    };

    const count = plugin._test.chargePurchasedRings({ player, shopId: 40, itemId: 20657, amount: 1 });
    assert.equal(count, 1);
    assert.equal(existing.getMetaValue("ring-of-suffering:charges"), 1234);
    assert.equal(bought.getMetaValue("ring-of-suffering:charges"), 100_000);
    assert.equal(refreshed, 1);
    assert.match(messages[0], /100,000 recoil charges/);
  });
});
