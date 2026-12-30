// Run after `yarn build`: node --test tests/val-welcome-screen.test.cjs
// MAR-148: Val's welcome screen. Switch Val:welcomeScreen (off under node --test unless set true).
// While on: the right panel and bottom scroll show Val's TSPS Patch Notes, the top banner rotates
// through verified OSRS banner sprites, and Play on interface 378 is answered as soon as it arrives.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const {
  encodeRunClientScript, encodeWidgetSetRoot, encodeWidgetSetText, encodeWidgetSetHidden,
} = require("../dist/net/protocol/ClientProtocol");

const WELCOME_SCREEN = 378;
const uid = (child) => ((WELCOME_SCREEN << 16) | child) >>> 0;
const PLAY = uid(72);
const SWITCH = "Val:welcomeScreen";
const plugin = require("../plugins/interface/ValWelcomeScreen.plugin.js");
const { BANNER_SPRITES, PATCH_NOTES, PATCH_NOTES_TITLE } = plugin.__test;

let core;
let index = 4800;
let configured;

before(async () => {
  process.env.DISABLE_PLAYER_BOTS = "1";
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.RegionManager.init();
  PM.emitServerStartup({});
});
after(() => { setSwitch(undefined); PM.emitServerShutdown({}); });

const flush = () => new Promise(resolve => setImmediate(resolve));

function setSwitch(value) {
  configured = value;
  const original = PM.getPluginConfig;
  if (!setSwitch.installed) {
    setSwitch.installed = true;
    PM.getPluginConfig = function (key, def) {
      if (key === SWITCH && configured !== undefined) return configured;
      if (key === SWITCH) return def;
      return original.call(PM, key, def);
    };
  }
}

function actor(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const session = new PlayerSession(channel);
  const p = new Player(session), c = new ClientConnection(channel);
  c.player = p;
  const frames = [];
  const send = session.sendClientPacket.bind(session);
  session.sendClientPacket = (frame) => { frames.push(Buffer.from(frame)); return send(frame); };
  p.setUsername("valwelcome" + index++);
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

async function login(f) {
  PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername(), isNewAccount: false });
  await flush();
}

const action = (id) => ({ type: "widget_action", widgetId: id, groupId: id >>> 16, childId: id & 0xffff, buttonNum: 1, slot: -1, itemId: -1 });

async function clickTurn(f, id) {
  await f.c.dispatch([action(id)]);
  f.c.processTurnPackets();
  await flush();
}

const has = (f, packet) => f.frames.some(frame => frame.equals(packet));
const rootsAfterWelcome = (f) => f.frames.filter(frame => frame.length === 3 && frame[0] === 102 && frame.readUInt16BE(1) !== WELCOME_SCREEN).length;

function bannerSprites(f) {
  const out = [];
  for (const s of BANNER_SPRITES) {
    if (has(f, encodeRunClientScript(1207, [781, s, "Visit rsps.app", 0, 0]))) out.push(s);
  }
  return out;
}

test("the switch is off under node --test, on live when unset, and an explicit boolean wins", () => {
  assert.ok(process.env.NODE_TEST_CONTEXT !== undefined, "PRE: running under node --test");
  setSwitch(undefined);
  assert.equal(plugin.__test.isEnabled(), false);
  setSwitch(true);
  assert.equal(plugin.__test.isEnabled(), true);
  setSwitch(false);
  assert.equal(plugin.__test.isEnabled(), false);
  setSwitch(undefined);
});

test("switch off: the welcome screen keeps tsps's message of the week and rsps.app banner", async t => {
  setSwitch(undefined);
  const f = actor(t);
  await login(f);
  assert.ok(has(f, encodeWidgetSetRoot(WELCOME_SCREEN)));
  assert.ok(has(f, encodeRunClientScript(1207, [781, 30000, "Visit rsps.app", 0, 0])));
  assert.equal(has(f, encodeWidgetSetText(uid(66), PATCH_NOTES_TITLE)), false);
});

test("patch notes fill the right panel and the bottom scroll cleanly", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = actor(t);
  await login(f);
  assert.ok(has(f, encodeWidgetSetText(uid(66), PATCH_NOTES_TITLE)), "right panel title");
  assert.ok(has(f, encodeWidgetSetHidden(uid(65), true)), "membership coins hidden");
  assert.ok(has(f, encodeWidgetSetText(uid(6), PATCH_NOTES)), "scroll notes");
  assert.match(PATCH_NOTES_TITLE, /Val's TSPS/);
  assert.match(PATCH_NOTES, /^<col=ff981f>Val's TSPS Patch Notes/);
  for (const text of [PATCH_NOTES, PATCH_NOTES_TITLE]) {
    const tags = text.match(/<col=[0-9a-f]*>/g) ?? [];
    assert.equal(tags.length, (text.match(/<\/col>/g) ?? []).length, "colour tags closed");
    assert.doesNotMatch(text.replace(/<\/?col(=[0-9a-f]+)?>|<br>/g, ""), /[<>]/, "no other tags");
  }
  // Right panel: 5 lines of at most 20 visible characters. Scroll: 4 lines of at most 62.
  const visible = (line) => line.replace(/<[^>]*>/g, "").length;
  const titleLines = PATCH_NOTES_TITLE.split("<br>");
  assert.ok(titleLines.length <= 5);
  for (const line of titleLines) assert.ok(visible(line) <= 20, line);
  const lines = PATCH_NOTES.split("<br>");
  assert.equal(lines.length, 4);
  for (const line of lines) assert.ok(visible(line) <= 62, line);
  for (const word of ["Edgeville", "Death Chest", "buyback", "lamps", "home teles", "Quests/diaries", "no-degrade", "faster bosses", "DT2", "ToA"]) {
    assert.ok(PATCH_NOTES.includes(word), word);
  }
});

test("the top banner rotates through verified OSRS banner sprites, never repeating back to back", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  plugin.__test.reset();
  const seen = [];
  for (let i = 0; i < BANNER_SPRITES.length + 2; i++) {
    const f = actor(t);
    await login(f);
    const sprites = bannerSprites(f);
    assert.equal(sprites.length, 1, "one rotated banner sprite");
    seen.push(sprites[0]);
  }
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1], "no back-to-back repeat");
  assert.deepEqual([...new Set(seen)].sort((a, b) => a - b), [...BANNER_SPRITES].sort((a, b) => a - b));
  assert.deepEqual(BANNER_SPRITES, [1104, 3583, 3584, 3585, 3586, 3587, 3588, 3589, 3590, 3591, 8804]);
});

test("every rotation sprite exists in the cache sprite index", () => {
  const { CacheIndexDat2 } = require("../dist/game/cache/codec/rs/cache/CacheIndex");
  const { IndexType } = require("../dist/game/cache/codec/rs/cache/IndexType");
  const sprites = CacheIndexDat2.fromStore(IndexType.DAT2.sprites, CachePipeline.getStore());
  for (const id of BANNER_SPRITES) {
    const archive = sprites.getArchive(id);
    assert.ok(archive && archive.getFile(0), `sprite ${id} exists`);
  }
});

test("switch on: one Play click is answered as it arrives, without waiting for the next turn", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = actor(t);
  await login(f);
  assert.ok(has(f, encodeWidgetSetRoot(WELCOME_SCREEN)));
  await f.c.dispatch([action(PLAY)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 1, "gameframe root sent before the turn");
  // A second click (the impatient double click) changes nothing more.
  await clickTurn(f, PLAY);
  assert.equal(rootsAfterWelcome(f), 1);
  const ready = f.frames.length;
  void ready;
});

test("switch on: an early Play click while the welcome screen loads is not dropped", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = actor(t);
  await login(f);
  await f.c.dispatch([action(PLAY)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 1);
});

test("switch off: Play still waits for the player's turn", async t => {
  setSwitch(undefined);
  const f = actor(t);
  await login(f);
  await f.c.dispatch([action(PLAY)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 0, "queued for the turn");
  f.c.processTurnPackets();
  await flush();
  assert.equal(rootsAfterWelcome(f), 1);
});

test("switch on: Esc on the welcome screen enters the game at once too", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const esc = core.CacheDefinitions.getComponentId("welcome_screen:esckey");
  const f = actor(t);
  await login(f);
  await f.c.dispatch([action(esc)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 1);
});

// Dec 30: a packet queued before Play (a stray click while the welcome screen loaded) used to
// push Play to the player's next turn, so the first click on "CLICK HERE TO PLAY" looked ignored.
test("switch on: Play is answered at once even when another packet is already queued", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = actor(t);
  await login(f);
  // 378:62 (Open Store) is a welcome widget that is not Play; it waits for the turn.
  await f.c.dispatch([action(uid(62))]);
  await flush();
  assert.equal(f.c.hasTurnInput(), true, "the earlier click is queued for the turn");
  await f.c.dispatch([action(PLAY)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 1, "Play leaves the welcome screen before the turn");
  assert.equal(f.c.hasTurnInput(), true, "the earlier click still waits for the turn");
  f.c.processTurnPackets();
  await flush();
  assert.equal(rootsAfterWelcome(f), 1, "the queued click does not reopen or repeat anything");
});

test("switch on: a second Play behind a queued packet is answered at once and changes nothing more", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const f = actor(t);
  await login(f);
  await f.c.dispatch([action(uid(62))]);
  await f.c.dispatch([action(PLAY)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 1);
  await f.c.dispatch([action(PLAY)]);
  await flush();
  f.c.processTurnPackets();
  await flush();
  assert.equal(rootsAfterWelcome(f), 1, "duplicate Play clicks send the gameframe once");
});

test("switch on: Esc behind a queued packet enters the game at once too", async t => {
  setSwitch(true);
  t.after(() => setSwitch(undefined));
  const esc = core.CacheDefinitions.getComponentId("welcome_screen:esckey");
  const f = actor(t);
  await login(f);
  await f.c.dispatch([action(uid(62))]);
  await f.c.dispatch([action(esc)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 1);
});

test("switch off: Play behind a queued packet still waits for the player's turn", async t => {
  setSwitch(undefined);
  const f = actor(t);
  await login(f);
  await f.c.dispatch([action(uid(62))]);
  await f.c.dispatch([action(PLAY)]);
  await flush();
  assert.equal(rootsAfterWelcome(f), 0, "queued for the turn");
  f.c.processTurnPackets();
  await flush();
  assert.equal(rootsAfterWelcome(f), 1);
});
