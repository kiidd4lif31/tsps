
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const directory = require("./helpers/isolated-plugin-runtime.cjs")("edge-bots-names");
process.env.TSPS_DISPLAY_NAMES_FILE = path.join(directory, "display-names.json");
process.env.TSPS_ACCOUNTS_FILE = path.join(directory, "accounts.json");
const ROOT = path.resolve(__dirname, "..");
const req = (f) => require(path.join(ROOT, f));

test("Non-persistent bots skip display names, other save profiles and pending logins; practice bots stay in the ring", async () => {
  delete process.env.DISABLE_PLAYER_BOTS;
  req("dist/Server").Server.installProductionPathResolver();
  const { CachePipeline } = req("dist/game/cache/CachePipeline");
  const { PluginManager: PM } = req("dist/plugins/PluginManager");
  const { RegionManager } = req("dist/game/collision/RegionManager");
  PM.pluginConfigCache = {
    "Bots:allowedActivities": ["developer"],
    "Val:edgevillePracticeRing": true,
  };
  const savedConsole = { log: console.log, info: console.info, warn: console.warn };
  console.log = console.info = console.warn = () => {};
  let restore = () => {};
  try {
    await CachePipeline.initialize(ROOT);
    PM.loadFromDirectory(path.join(ROOT, "plugins"));
    RegionManager.init();
    RegionManager.loadMapFiles(3090, 3520);
    PM.emitServerStartup({});
    const core = PM.getCoreApi();
    const { World, DisplayNames, GameConstants } = core;
    const Host = req("plugins/bots/Host.Bots");
    const { ClientConnection } = req("dist/net/NetworkBuilder");
    const persistence = GameConstants.PLAYER_PERSISTENCE;
    const originalExists = persistence.exists;
    ClientConnection.pendingNames.add("purekaleb");
    persistence.exists = function (name, profile) {
      if (String(name).toLowerCase() === "ddsdanny" && profile === core.LEAGUE_PROFILE) return true;
      return originalExists.call(this, name, profile);
    };
    restore = () => {
      persistence.exists = originalExists;
      ClientConnection.pendingNames.delete("purekaleb");
    };
    DisplayNames.set("SomeHuman", "GmaulTimmy", Date.now(), 60000);

    const deploy = (names, at = { x: 3090, y: 3532, z: 0 }) => Host.deploy({
      script: "pvp_fighter", count: 1, at, names,
      params: { profile: "standard", hotspot: "edge_mid", chatter: "off" },
    });
    const spawned = deploy(["GmaulTimmy", "PureKaleb", "DdsDanny", "RangeRory"]);
    assert.deepEqual(spawned, ["RangeRory"]);
    World.process();
    World.process();
    const bot = Host.entryOf("RangeRory");
    assert.equal(bot.player.isPlayerBot(), true);
    assert.equal(bot.player.getAttribute("bot-skip-persistence"), true);
    assert.equal(persistence.exists("RangeRory"), false);

    const p = deploy(["PracticeTest"]);
    World.process();
    World.process();
    const practice = Host.entryOf(p[0]);
    const handle = req("plugins/player-sdk/Server.PlayerSdk").BotServer.handleOf(practice.player);
    practice.player.moveTo(new core.Location(3079, 3490, 0));
    for (let i = 0; i < 3; i++) World.process();
    practice.player.setLocation(new core.Location(3079, 3490, 0));
    practice.state.pvp.retreat = null;
    practice.state.roaming.roamBounds = { id: "edgeville_practice_ring", minX: 3077, maxX: 3081, minY: 3489, maxY: 3496, z: 0 };
    const { asTurn, playerServer } = req("plugins/player-sdk/Server.PlayerSdk");
    const result = asTurn(playerServer(practice.player), () => Host.host.pvp.controller.queueReturnToWildernessIfNeeded(handle, practice.state, Date.now()));
    assert.equal(result, false);
    practice.state.roaming.roamBounds = null;
    const normal = asTurn(playerServer(practice.player), () => Host.host.pvp.controller.queueReturnToWildernessIfNeeded(handle, practice.state, Date.now()));
    assert.equal(normal, true, "a normal PK bot south of the ditch still returns to the Wilderness");
  } finally {
    restore();
    Object.assign(console, savedConsole);
  }
});
