const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { PluginManager } = require("../dist/plugins/PluginManager");
const plugin = require("../plugins/world/ValZulrahHp.plugin");
const Access = require("../plugins/bosses/zulrah/Access.Zulrah");

const origGetPluginConfig = PluginManager.getPluginConfig;
afterEach(() => { PluginManager.getPluginConfig = origGetPluginConfig; });

describe("Val:zulrahHp350", () => {
  it("defaults to off under node --test and sets Zulrah 2042/2043/2044 max hitpoints to 350 when enabled", () => {
    PluginManager.getPluginConfig = () => undefined;
    assert.equal(plugin._test.isEnabled(), false);

    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    const hp = new Map([[2042, 500], [2043, 500], [2044, 500]]);
    plugin.register({
      core: {
        NpcDefinition: {
          forId: (id) => ({ setMaxHitpoints: (v) => hp.set(id, v) }),
        },
      },
      onServerStartup: (fn) => fn(),
    });
    assert.equal(hp.get(2042), 350);
    assert.equal(hp.get(2043), 350);
    assert.equal(hp.get(2044), 350);
  });

  it("allows boarding Zulrah without Regicide or High Priestess dialogue when enabled", () => {
    PluginManager.getPluginConfig = (k) => (k === plugin._test.SWITCH ? true : undefined);
    const dummyPlayer = { getAttribute: () => 0, getLocation: () => ({ getX: () => 0, getY: () => 0 }) };
    assert.equal(Access.refuseBoarding(dummyPlayer), false);
  });
});
