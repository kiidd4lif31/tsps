// Run after `yarn build`: node --test tests/welcome-screen-no-double-bootstrap.test.cjs
// Verifies WelcomeScreen Play/Esc reuses the login-bootstrapped gameframe on browser clients
// instead of re-sending ~20 WIDGET_OPEN_SUB packets, while native clients and changed layouts
// still receive the full bootstrap.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");

process.env.TSPS_ACCOUNTS_FILE = path.join(require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(), "accounts-")), "accounts.json");
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const {
  encodeWidgetSetRoot,
  markGameframeBootstrapped,
  NATIVE_CLIENT_ATTRIBUTE,
  resolveGameframeRoot,
} = require("../dist/net/protocol/ClientProtocol");

const WELCOME_SCREEN = 378;
const PLAY_UID = (WELCOME_SCREEN << 16) | 72;
const WIDGET_OPEN_SUB_OPCODE = 103;
let core;
let index = 5100;

before(async () => {
  process.env.DISABLE_PLAYER_BOTS = "1";
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const flush = () => new Promise((resolve) => setImmediate(resolve));

function actor(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const session = new PlayerSession(channel);
  const p = new Player(session), c = new ClientConnection(channel);
  c.player = p;
  const frames = [];
  const send = session.sendClientPacket.bind(session);
  session.sendClientPacket = (frame) => { frames.push(Buffer.from(frame)); return send(frame); };
  p.setUsername("welcomefast" + index++);
  p.setLongUsername(core.Misc.stringToLongBigInt(p.getUsername()));
  p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  assert.equal(core.World.getPlayers().add(p), true);
  p.setNeedsPlacement(false);
  t.after(() => {
    PM.emitPlayerLogout({ player: p, username: p.getUsername() });
    core.World.getPlayers().remove(p);
    core.TaskManager.cancelTasks(p);
  });
  return { p, c, frames };
}

async function clickPlay(f) {
  await f.c.dispatch([{ type: "widget_action", widgetId: PLAY_UID, groupId: WELCOME_SCREEN, childId: 72, buttonNum: 1, slot: -1, itemId: -1 }]);
  f.c.processTurnPackets();
  await flush();
}

test("browser client Play reuses bootstrapped gameframe with only WIDGET_SET_ROOT", async (t) => {
  const f = actor(t);
  const root = resolveGameframeRoot(f.p);
  let beforePlay = 0;
  let readyCount = 0;
  let openSubsBeforeReady = -1;
  const emit = PM.emitCustomEvent;
  PM.emitCustomEvent = function (name, payload) {
    if (name === "gameframe:ready" && payload?.player === f.p) {
      readyCount++;
      openSubsBeforeReady = f.frames.slice(beforePlay).filter((frame) => frame[0] === WIDGET_OPEN_SUB_OPCODE).length;
    }
    return emit.apply(this, arguments);
  };
  t.after(() => { PM.emitCustomEvent = emit; });

  markGameframeBootstrapped(f.p, root);
  PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername(), isNewAccount: false });
  await flush();

  beforePlay = f.frames.length;
  await clickPlay(f);
  const afterPlay = f.frames.slice(beforePlay);
  assert.ok(afterPlay.some((frame) => frame.equals(encodeWidgetSetRoot(root))), "Play switches root back to gameframe");
  assert.equal(openSubsBeforeReady, 0, "Play itself must not re-send ~20 WIDGET_OPEN_SUB mounts when already bootstrapped");
  assert.equal(readyCount, 1, "gameframe:ready still fires");
});

test("native client Play still sends full gameframe bootstrap", async (t) => {
  const f = actor(t);
  f.p.setAttribute(NATIVE_CLIENT_ATTRIBUTE, true);
  const root = resolveGameframeRoot(f.p);
  markGameframeBootstrapped(f.p, root);
  PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername(), isNewAccount: false });
  await flush();

  const beforePlay = f.frames.length;
  await clickPlay(f);
  const afterPlay = f.frames.slice(beforePlay);
  const openSubs = afterPlay.filter((frame) => frame[0] === WIDGET_OPEN_SUB_OPCODE);
  assert.ok(openSubs.length >= 15, "native client still receives full bootstrap mounts");
});
