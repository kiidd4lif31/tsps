/**
 * Windows-friendly graceful shutdown (Val: no rollbacks on restart).
 *
 * Windows cannot deliver SIGINT/SIGTERM to a detached server, and Stop-Process -Force kills it without
 * saving. This plugin watches for the file server/shutdown.flag. When the file appears it deletes it and
 * calls Server.shutdown("shutdown.flag"), which saves every online player, flushes persistence to disk and
 * then exits, exactly like SIGINT/SIGTERM. Set SHUTDOWN_FLAG_FILE to use another path.
 */
const fs = require("node:fs");
const path = require("node:path");

const POLL_MS = 1000;
let timer = null;
let triggered = false;

function flagPath() {
  return process.env.SHUTDOWN_FLAG_FILE || path.resolve(process.cwd(), "shutdown.flag");
}

function check(Server, file = flagPath()) {
  if (triggered) return false;
  if (!fs.existsSync(file)) return false;
  triggered = true;
  try {
    fs.unlinkSync(file);
  } catch (err) {
    console.error("[shutdown] could not remove " + file, err);
  }
  console.info("[shutdown] " + file + " found; saving all players and shutting down.");
  Server.shutdown("shutdown.flag");
  return true;
}

module.exports = {
  name: "ShutdownFlag",
  description: "Shuts the server down gracefully (save every online player, flush, exit) when server/shutdown.flag appears.",
  _test: { check, flagPath, reset: () => { triggered = false; } },
  register(api) {
    const { Server } = api.core;
    api.onServerStartup(() => {
      // A flag left over from an earlier stop must not shut the fresh server down.
      const file = flagPath();
      try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch {}
      timer = setInterval(() => {
        try { check(Server, file); } catch (err) { console.error("[shutdown] flag check failed", err); }
      }, POLL_MS);
      timer.unref?.();
    });
    api.onServerShutdown(() => {
      if (timer) clearInterval(timer);
      timer = null;
    });
  },
};
