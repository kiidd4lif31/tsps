// Run after `yarn build`: node --test tests/shutdown-flag.test.cjs
// server/shutdown.flag triggers the graceful shutdown (save every online player, flush, exit), for Windows restarts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const ShutdownFlag = require("../plugins/world/ShutdownFlag.plugin");

test("the shutdown flag calls Server.shutdown once and is removed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shutdown-flag-"));
  const file = path.join(dir, "shutdown.flag");
  const calls = [];
  const Server = { shutdown: (reason) => calls.push(reason) };
  ShutdownFlag._test.reset();
  assert.equal(ShutdownFlag._test.check(Server, file), false, "no flag, no shutdown");
  fs.writeFileSync(file, "");
  assert.equal(ShutdownFlag._test.check(Server, file), true);
  assert.deepEqual(calls, ["shutdown.flag"]);
  assert.equal(fs.existsSync(file), false, "flag removed");
  fs.writeFileSync(file, "");
  ShutdownFlag._test.check(Server, file);
  assert.equal(calls.length, 1, "only once");
  fs.rmSync(dir, { recursive: true, force: true });
});
