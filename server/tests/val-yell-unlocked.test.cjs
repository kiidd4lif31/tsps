"use strict";

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { PluginManager } = require("../dist/plugins/PluginManager");
const ValYellUnlocked = require("../plugins/world/ValYellUnlocked.plugin");
const PlayerCommands = require("../plugins/commands/PlayerCommands.plugin");

const origGetPluginConfig = PluginManager.getPluginConfig;

afterEach(() => {
  PluginManager.getPluginConfig = origGetPluginConfig;
});

  it("handles /y via both friends_chat and public_chat packets", () => {
    PluginManager.getPluginConfig = (k) => (k === "Val:yellUnlocked" ? true : undefined);
    const sender = makePlayer({ username: "Regular" });
    const other = makePlayer({ username: "Vals" });
    registerYellHandler([sender, other]);

    assert.equal(ValYellUnlocked.tryHandleSlashYell(sender, { type: "chat", messageType: "friends_chat", text: "y hello from slash" }), true);
    assert.equal(ValYellUnlocked.tryHandleSlashYell(sender, { type: "public_chat", text: "/y hello from public" }), true);
    assert.equal(ValYellUnlocked.tryHandleSlashYell(sender, { type: "chat", messageType: "friends_chat", text: "normal fc msg" }), false);

    assert.equal(other.messages.length, 2);
    assert.match(other.messages[0], /Regular: hello from slash/);
    assert.match(other.messages[1], /Regular: hello from public/);
  });

function makePlayer({ username = "Friend", staff = false, donator = false } = {}) {
  const messages = [];
  const attrs = new Map();
  return {
    messages,
    attrs,
    getUsername: () => username,
    getHostAddress: () => "127.0.0.1",
    isStaff: () => staff,
    isDonator: () => donator,
    getRights: () => ({ getYellTag: () => "" }),
    getDonatorRights: () => 0,
    getChatIcons: () => [],
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    sendMessage: (m) => messages.push(m),
  };
}

function registerYellHandler(players, { muted = false } = {}) {
  const commands = new Map();
  const api = {
    core: {
      PlayerRights: { NONE: 0, OWNER: 3 },
      Skill: {},
    },
    getWorld: () => ({ getPlayers: () => players }),
    getItemOnGroundManager: () => ({}),
    getCombatFactory: () => ({}),
    getPlayerPunishment: () => ({ muted: () => muted, IPMuted: () => false }),
    persistAttribute: () => {},
    onInterfaceActionButton: () => {},
    registerCommand(name, fn) {
      commands.set(name, fn);
    },
  };
  PlayerCommands.register(api);
  return commands.get("yell");
}

describe("Val:yellUnlocked", () => {
  it("defaults to off under node --test and honors explicit boolean config", () => {
    PluginManager.getPluginConfig = () => undefined;
    assert.equal(ValYellUnlocked.isEnabled(), false);

    PluginManager.getPluginConfig = (k) => (k === "Val:yellUnlocked" ? true : undefined);
    assert.equal(ValYellUnlocked.isEnabled(), true);

    PluginManager.getPluginConfig = (k) => (k === "Val:yellUnlocked" ? false : undefined);
    assert.equal(ValYellUnlocked.isEnabled(), false);
  });

  it("blocks regular players when switch is off", () => {
    PluginManager.getPluginConfig = () => false;
    const sender = makePlayer({ username: "Regular" });
    const other = makePlayer({ username: "Vals" });
    const yell = registerYellHandler([sender, other]);

    yell({ player: sender, raw: "yell hello world" });
    assert.equal(sender.messages[0], "You do not have permission to use this command.");
    assert.equal(other.messages.length, 0);
  });

  it("allows regular players to yell with zero cooldown when switch is on", () => {
    PluginManager.getPluginConfig = (k) => (k === "Val:yellUnlocked" ? true : undefined);
    const sender = makePlayer({ username: "Regular" });
    const other = makePlayer({ username: "Vals" });
    const yell = registerYellHandler([sender, other]);

    yell({ player: sender, raw: "yell hello everyone" });
    yell({ player: sender, raw: "yell second message" });

    assert.equal(other.messages.length, 2);
    assert.match(other.messages[0], /Regular: hello everyone/);
    assert.match(other.messages[1], /Regular: second message/);
    assert.equal(sender.attrs.size, 0);
  });

  it("still blocks muted players when switch is on", () => {
    PluginManager.getPluginConfig = (k) => (k === "Val:yellUnlocked" ? true : undefined);
    const sender = makePlayer({ username: "MutedGuy" });
    const other = makePlayer({ username: "Vals" });
    const yell = registerYellHandler([sender, other], { muted: true });

    yell({ player: sender, raw: "yell test" });
    assert.equal(sender.messages[0], "You are muted and cannot yell.");
    assert.equal(other.messages.length, 0);
  });
});
