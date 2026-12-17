// Run after a build: node --test tests/val-music-unlocked.test.cjs
// Val (MAR-75): "Music:unlockAll" - every music track is unlocked for every player, new or existing, on login, so
// any track can be played from the Music tab without visiting its region. The switch is unset in world.json: Val's
// live server (not under node --test, all plugins loaded including ValMusicUnlocked) has it on, checked below in a
// child process outside the test runner. Under node --test with the switch unset the OSRS unlocks stay.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const Progress = require("../plugins/world/Progress.Music");
const MusicPlugin = require("../plugins/world/Music.plugin");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); core.ObjectDefinition.init(); core.RegionManager.init();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

const readConfig = PM.getPluginConfig.bind(PM);
function withSwitch(t, value) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === "Music:unlockAll" ? value : readConfig(key, fallback));
}

let next = 9750;
function player(t, tracks) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const session = new PlayerSession(channel);
  const p = new Player(session);
  session.setPlayer(p);
  p.setIndex(next++); p.setUsername("valmusic" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0)); p.setNeedsPlacement(false);
  if (tracks !== undefined) p.setAttribute(Progress.UNLOCKED_TRACKS_ATTRIBUTE, tracks);
  core.World.getPlayers().add(p);
  t.after(() => { core.World.getPlayers().remove(p); core.TaskManager.cancelTasks(p); p.setRegistered(false); });
  const connection = new ClientConnection(channel);
  connection.player = p;
  const configs = new Map();
  const sender = p.getPacketSender();
  const sendConfig = sender.sendConfig.bind(sender);
  sender.sendConfig = (id, value) => { configs.set(id, value); return sendConfig(id, value); };
  const messages = [];
  const sendMessage = p.sendMessage.bind(p);
  p.sendMessage = (m) => { messages.push(String(m)); return sendMessage(m); };
  return { p, session, connection, configs, messages };
}

/** The Music tab's visible rows (music_list_setup order) and the track of each. */
function rows() {
  const list = core.CacheDefinitions.getDbTableRows(44).filter((row) => row.int(9, 0) === 0);
  const tracks = core.Music.tracks();
  return { list, trackOf: (row) => tracks.find((track) => track.rowId === row.id) };
}

async function click(f, slot) {
  await f.connection.dispatch([{ type: "widget_action", widgetId: (239 << 16) | 11, groupId: 239, childId: 11, buttonNum: 1, opId: 1, slot, itemId: -1 }]);
  f.connection.processTurnPackets();
}

/** The canonical slot id of a track. */
function canonical(trackId) {
  const { slotByTrackId, canonicalTrackBySlot } = MusicPlugin._test.getCatalog();
  return canonicalTrackBySlot[slotByTrackId[trackId].key];
}

test("Val's live server unlocks every track with the switch unset; base tests keep the OSRS unlocks", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig["Music:unlockAll"], undefined, "unset in world.json");
  assert.equal(MusicPlugin._test.valMusicUnlocked(), false, "under node --test the OSRS unlocks stay");
  const script = [
    'delete process.env.NODE_TEST_CONTEXT;',
    'const path = require("node:path");',
    'require(' + JSON.stringify(path.resolve(__dirname, "../dist/Server")) + ').Server.installProductionPathResolver();',
    'const PM = require(' + JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager")) + ').PluginManager;',
    '(async () => {',
    '  await require(' + JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline")) + ').CachePipeline.initialize(' + JSON.stringify(path.resolve(__dirname, "..")) + ');',
    '  PM.loadFromDirectory(' + JSON.stringify(path.resolve(__dirname, "../plugins")) + ');',
    '  console.log("LIVE_MUSIC=" + require(' + JSON.stringify(path.resolve(__dirname, "../plugins/world/Music.plugin")) + ')._test.valMusicUnlocked());',
    '  process.exit(0);',
    '})();',
  ].join("\n");
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", script], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_MUSIC=true/, out.stdout + out.stderr);
});

for (const [label, tracks] of [["a brand-new player", undefined], ["an existing player with 0 unlocked tracks", []]]) {
  test("switch on: " + label + " has every track unlocked on login and can play a locked boss track from the Music tab", async (t) => {
    withSwitch(t, true);
    const f = player(t, tracks);
    PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername() });
    const saved = [...(f.p.getAttribute(Progress.UNLOCKED_TRACKS_ATTRIBUTE) ?? [])];
    const { allTrackIds, slotByTrackId } = MusicPlugin._test.getCatalog();
    const expected = Progress.varpsFor(allTrackIds, slotByTrackId);
    assert.ok(Object.values(expected).some((v) => v !== 0), "the catalogue has unlock bits");
    for (const [id, value] of Object.entries(expected)) {
      assert.equal(f.configs.get(Number(id)), value, "unlock varp " + id + " sent fully set");
    }

    // A boss track far from Lumbridge spawn: the TzHaar Fight Cave's "TzHaar!".
    const { list, trackOf } = rows();
    const row = list.find((r) => r.string(1) === "TzHaar!");
    assert.ok(row, "found the TzHaar! row");
    const track = trackOf(row);
    assert.equal(Progress.isUnlocked(f.p, canonical(track.id)), false, "TzHaar! is not saved as unlocked");
    await click(f, list.indexOf(row));
    assert.ok(!f.messages.includes("You have not unlocked this track yet."), "no locked refusal: " + f.messages.join(" | "));
    assert.equal(f.session.getCurrentMusicTrack(), track.id, "the boss track plays");
    // Playing it records the usual OSRS unlock (audio:play-song); nothing else is written to the saved list.
    const after = [...(f.p.getAttribute(Progress.UNLOCKED_TRACKS_ATTRIBUTE) ?? [])];
    assert.ok(after.every((id) => saved.includes(id) || id === canonical(track.id)), "login did not write every track into the save");
  });
}

test("switch off (explicit false) and unset under node --test: a locked track is still refused", async (t) => {
  for (const value of [false, undefined]) {
    withSwitch(t, value);
    const f = player(t, []);
    PM.emitPlayerLogin({ player: f.p, username: f.p.getUsername() });
    const { list, trackOf } = rows();
    const row = list.find((r) => r.string(1) === "TzHaar!");
    assert.ok(row);
    await click(f, list.indexOf(row));
    assert.ok(f.messages.includes("You have not unlocked this track yet."), "refused with switch " + value + ": " + f.messages.join(" | "));
    assert.notEqual(f.session.getCurrentMusicTrack(), trackOf(row).id);
    t.mock.restoreAll();
  }
});
