// Run after `yarn build`: node --test tests/hiscores-command.test.cjs
// Val: ::hiscores is open to every player and asks the client to open /hiscores/ (url_open packet).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Hiscores = require("../plugins/commands/HiscoresCommand.plugin");

test("::hiscores is registered for every player and sends url_open /hiscores/", () => {
  const registered = [];
  let rightsNone = Symbol("none");
  Hiscores.register({
    core: { PlayerRights: { NONE: rightsNone } },
    registerCommand: (name, handler, rights) => registered.push({ name, handler, rights }),
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].name, "hiscores");
  assert.equal(registered[0].rights, rightsNone, "anyone can use it");
  const opened = [];
  const messages = [];
  const player = { getPacketSender: () => ({ sendUrlOpen: (u) => opened.push(u) }), sendMessage: (m) => messages.push(m) };
  assert.equal(registered[0].handler({ player }), true);
  assert.deepEqual(opened, ["/hiscores/"]);
  assert.match(messages[0], /hiscores/);
});
