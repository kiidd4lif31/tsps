"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const Seasons = require("../plugins/world/ValMonthlySeasons.plugin");
const Hiscores = require("../plugins/commands/HiscoresCommand.plugin");
const Aliases = require("../plugins/commands/HiscoresAliases.plugin");
const Milestones = require("../plugins/achievements/ValCollectionLogMilestones.plugin");
const Prestige = require("../plugins/world/ValSkillPrestige.plugin");

const J = (child) => (119 << 16) | child;
const FLOATER = (161 << 16) | 18;
const plain = (s) => String(s ?? "").replace(/<[^>]*>/g, "");
const content = (player) => Seasons.buildSeasonWindow(player).lines.map(plain).join("\n");

let h;
let tmp;
test.beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "val-seasons-window-"));
  Seasons._test.setSavePath(path.join(tmp, "seasons.json"));
  Seasons._test.setClock(() => Date.parse("2027-01-15T17:00:00Z"));
  const commands = new Map();
  const events = new Map();
  const buttons = [];
  const switches = { [Seasons.SWITCH]: true, [Seasons.WINDOW_SWITCH]: true };
  const prompts = [];
  const players = [];
  const target = {
    core: { PlayerRights: { NONE: 0 } },
    getPluginConfig: (key, fallback) => Object.prototype.hasOwnProperty.call(switches, key) ? switches[key] : fallback,
    getWorld: () => ({ getPlayers: () => players }),
    registerCommand: (name, handler) => commands.set(name, handler),
    onCustomEvent: (name, fn) => {
      if (!events.has(name)) events.set(name, []);
      events.get(name).push(fn);
    },
    emitCustomEvent: (name, payload) => { for (const fn of events.get(name) || []) fn(payload); },
    onInterfaceActionButton: (ids, fn) => buttons.push({ ids: [].concat(ids), fn }),
    sendMultiChatboxPrompt: (player, title, ...pairs) => { prompts.push({ player, title, pairs }); return true; },
  };
  const api = new Proxy(target, { get: (obj, key) => key in obj ? obj[key] : () => {} });
  Seasons.register(api);
  Hiscores.register(api);
  Aliases.register(api);
  Milestones._test.setDbPath(path.join(tmp, "missing.sqlite"));
  h = { api, apiTarget: target, commands, switches, prompts, players, buttons };
});
test.afterEach(() => {
  Seasons._test.reset();
  Seasons._test.setApi(null);
  fs.rmSync(tmp, { recursive: true, force: true });
});

function player(name = "Val", { bot = false, interface: hasInterface = true } = {}) {
  const text = new Map();
  const cache = new Map();
  const messages = [], opened = [], urls = [], actions = new Map(), flags = new Map();
  let mount;
  const p = {
    isBot: bot, text, messages, opened, urls, actions, flags,
    getUsername: () => name,
    sendMessage: (m) => messages.push(String(m)),
    getFrameUpdater: () => ({
      interfaceTextMap: cache,
      clear: (id) => cache.delete(id),
    }),
  };
  const sender = {
    sendConfig() {},
    sendSubInterface(target, group) {
      opened.push({ target, group });
      mount = { targetUid: target, groupId: group };
      text.clear(); cache.clear();
      h.api.emitCustomEvent("interface:opened", { player: p, groupId: group, targetUid: target });
    },
    sendInterfaceFlagsRange(id, from, to, flag) { flags.set(id, flag); },
    sendInterfaceActions(id, list) { actions.set(id, list); },
    sendInterfaceScript() {},
    sendInterfaceDisplayState() {},
    sendString(value, id) {
      if (cache.has(id) && cache.get(id).currentState === value) return;
      cache.set(id, { currentState: value });
      text.set(id, value);
    },
    getSubInterfaceAt: (target) => target === FLOATER ? mount : undefined,
    closeSubInterface() { mount = undefined; h.api.emitCustomEvent("interface:closed", { player: p, interfaceId: 119 }); },
    sendUrlOpen(url) { urls.push(url); },
  };
  if (hasInterface) p.getPacketSender = () => sender;
  p.sender = sender;
  h.players.push(p);
  return p;
}

function addRow(name, points, extra = {}, key = "2027-01") {
  const s = Seasons._test.getStore();
  s.seasons[key] ??= { key, finalized: false, players: {}, winners: [], topClueHunter: null };
  s.seasons[key].players[name.toLowerCase()] = { name, points, bossKills: 0, clog: 0, prestiges: 0, bossRush: 0, clues: 0, ...extra };
}

function click(p, id) {
  const event = { player: p, buttonId: id, handled: false };
  for (const b of h.buttons) {
    if (event.handled || !b.ids.includes(id)) continue;
    if (b.fn(event) !== false) event.handled = true;
  }
  return event;
}

test("season window shows time left, viewer, top players, clue hunter, prizes and points", () => {
  const val = player("Val");
  for (let i = 1; i <= 25; i++) {
    addRow(i === 12 ? "Val" : "Player" + i, 1000 - i * 10, {
      bossKills: 30 - i, clog: i, prestiges: 1, bossRush: 2, clues: i === 15 ? 19 : 1,
    });
  }
  const bot = player("WildyBot", { bot: true });
  assert.equal(Seasons.addPoints(bot, "bossKills", 9999), false);
  addRow("WildyBot", 99999, { clues: 999 });

  const view = Seasons.buildSeasonWindow(val);
  const text = content(val);
  assert.equal(view.title, "Season 1 - January 2027");
  assert.match(text, /Time left: 16d 12h 0m/);
  assert.match(text, /Ends February 1, 2027 at 12:00 AM ET/);
  assert.match(text, /Your standing\n#12 of 25 - 880 points\n    Bosses: 18 \| CLog: 12 \| Clues: 1\n    Prestiges: 1 \| Boss Rush: 2/);
  assert.match(text, /#1 Player1 - 990 points/);
  assert.match(text, /#12 Val \(you\) - 880 points/);
  assert.match(text, /#20 Player20 - 800 points/);
  assert.doesNotMatch(text, /#21 Player21/);
  assert.match(text, /Showing the top 20 of 25 players/);
  assert.match(text, /Top Clue Hunter\nPlayer15 - 19 clues completed/);
  assert.doesNotMatch(text, /WildyBot/);
  for (const prize of Seasons.TOP3_PRIZES) assert.ok(text.includes((prize.coins / 1000000) + "M coins"));
  assert.match(text, /5 Boss Mystery Boxes/);
  assert.match(text, /3 Ornament Kit boxes/);
  assert.match(text, /Champion of January/);
  assert.match(text, /Master Sleuth \(January\)/);
  const p = Seasons.POINT_VALUES;
  assert.ok(text.includes("Boss kill (150+ HP monster): " + p.standardBossKill + " points"));
  assert.ok(text.includes("ToB, ToA or Echo boss: " + p.raidOrEchoKill + " points"));
  assert.ok(text.includes("New Collection Log item: " + p.newCollectionLogItem + " points"));
  assert.ok(text.includes("Skill prestige: " + p.skillPrestigeStar + " points"));
  assert.ok(text.includes("Boss Rush wave: " + p.bossRushWave + " points, +" + p.bossRushHardBonus));
  assert.ok(text.includes("Easy " + p.clueEasy + " | Medium " + p.clueMedium + " | Hard " + p.clueHard));
  assert.ok(text.includes("Elite " + p.clueElite + " | Master " + p.clueMaster));
  assert.doesNotMatch(text, /endgame/i);
  assert.match(content(bot), /Bots are not included in Monthly Seasons/);
  assert.ok(view.lines.length <= 210);
  for (const line of view.lines) assert.ok(plain(line).length <= 52, plain(line));
});

test("season and aliases open the scrollable journal, and reopening resends text", () => {
  const val = player("Val");
  for (const cmd of ["season", "seasons", "leaderboard"]) {
    val.opened.length = 0;
    assert.equal(h.commands.get(cmd)({ player: val }), true);
    assert.deepEqual(val.opened, [{ target: FLOATER, group: 119 }]);
    assert.equal(plain(val.text.get(J(5))), "Season 1 - January 2027");
    assert.match(plain(val.text.get(J(11))), /Time left:/);
    assert.equal(val.flags.get(J(8)), 2);
  }
  assert.deepEqual(val.messages, []);
  // Same open interface whose client-side journal was cleared still receives every line.
  const sender = val.sender;
  sender.sendInterfaceScript = (id) => { if (id === 5240) for (let i = 0; i < 210; i++) val.text.delete(J(11 + i)); };
  sender.sendSubInterface = () => {};
  h.commands.get("season")({ player: val });
  assert.match(plain(val.text.get(J(11))), /Time left:/);
  click(val, J(8));
  assert.equal(sender.getSubInterfaceAt(FLOATER), undefined);
});

test("seasons command colors every section and aligns the journal like the preview", () => {
  h.switches[Seasons.SCORING_SWITCH] = true;
  const val = player("Val");
  for (let i = 1; i <= 21; i++) {
    addRow(i === 2 ? "Val" : "Player" + i, 1000 - i, { bossKills: 3, clog: 2, clues: i === 1 ? 9 : 1 });
  }
  const scripts = [];
  val.sender.sendInterfaceScript = (id, args) => {
    scripts.push({ id, args });
    if (id === 5240) for (let i = 0; i < 210; i++) val.text.delete(J(11 + i));
  };
  h.commands.get("seasons")({ player: val });

  const colored = (text, color) => "<col=" + color + ">" + text + "</col>";
  const view = Seasons.buildSeasonWindow(val);
  assert.equal(val.text.get(J(5)), colored("Season 1 - January 2027", "800000"));
  const expectLine = (text, color) => {
    const i = view.lines.findIndex((line) => plain(line) === text);
    assert.ok(i >= 0, "missing line: " + text);
    assert.equal(view.lines[i], colored(text, color), text);
    assert.equal(val.text.get(J(11 + i)), colored(text, color), "sent: " + text);
  };

  expectLine("Time left: 16d 12h 0m", "000080");
  expectLine("Ends February 1, 2027 at 12:00 AM ET.", "000000");
  for (const header of ["Your standing", "Leaderboard", "Top Clue Hunter", "January prizes", "How to earn points"]) {
    expectLine(header, "000080");
    const i = view.lines.findIndex((line) => plain(line) === header);
    assert.equal(view.lines[i - 1], "", "blank line before " + header);
  }
  expectLine("#2 of 21 - 998 points", "006000");
  expectLine("#1 Player1 - 999 points", "000080");
  expectLine("#2 Val (you) - 998 points", "006000");
  expectLine("    Bosses: 3 | CLog: 2 | Clues: 9", "5a5a5a");
  expectLine("    Prestiges: 0 | Boss Rush: 0", "5a5a5a");
  expectLine("Showing the top 20 of 21 players.", "5a5a5a");
  expectLine("Player1 - 9 clues completed", "000080");
  expectLine("1st place: 100M coins", "000080");
  expectLine("    5 Boss Mystery Boxes", "000000");
  expectLine("Offline winners get prizes at their next login.", "5a5a5a");
  expectLine("Endgame boss kill: 15 points", "000000");
  expectLine("    Easy 10 | Medium 20 | Hard 35", "000000");
  expectLine("Leaderboard resets monthly. Bots are excluded.", "5a5a5a");

  const alignments = () => new Map(scripts.filter((s) => s.id === 600).map((s) => [s.args[3], s.args.slice(0, 3)]));
  let a = alignments();
  assert.deepEqual(a.get(J(5)), [1, 1, 0], "centered title");
  view.lines.forEach((_, i) => assert.deepEqual(a.get(J(11 + i)), [0, 0, 0], "left-aligned line " + i));
  assert.deepEqual(scripts.at(-1), { id: 2523, args: [0, view.lines.length] });
  assert.equal(val.flags.get(J(8)), 2, "close X enabled");

  // Another window reusing the shared journal gets the journal's native alignment back.
  scripts.length = 0;
  h.api.emitCustomEvent("interface:opened", { player: val, groupId: 119, targetUid: (161 << 16) | 18 });
  a = alignments();
  assert.deepEqual(a.get(J(5)), [0, 0, 0]);
  view.lines.forEach((_, i) => assert.deepEqual(a.get(J(11 + i)), [1, 0, 0]));
  scripts.length = 0;
  h.api.emitCustomEvent("interface:opened", { player: val, groupId: 119, targetUid: (161 << 16) | 18 });
  assert.deepEqual(scripts, []);

  // Reopening Seasons still applies its own layout, and turning the switch off sends no layout changes.
  h.commands.get("seasons")({ player: val });
  h.commands.get("seasons")({ player: val });
  assert.deepEqual(alignments().get(J(11)), [0, 0, 0]);
  h.switches[Seasons.WINDOW_SWITCH] = false;
  scripts.length = 0;
  val.messages.length = 0;
  h.commands.get("seasons")({ player: val });
  assert.deepEqual(scripts, []);
  assert.match(val.messages[0], /Monthly Season: January/);
});

test("window handles pre-season and a season with no points", () => {
  const val = player("Val");
  let text = content(val);
  assert.match(text, /You are not ranked yet - 0 points/);
  assert.match(text, /No points recorded yet this season/);
  assert.match(text, /No clues completed yet this season/);
  assert.match(text, /January prizes/);
  assert.match(text, /How to earn points/);

  Seasons._test.setClock(() => Date.parse("2027-01-01T04:00:00Z"));
  h.commands.get("season")({ player: val });
  text = content(val);
  assert.equal(Seasons.buildSeasonWindow(val).title, "Season 1 - January 2027");
  assert.match(text, /Season 1 has not started yet/i);
  assert.match(text, /Starts January 1, 2027 at 12:00 AM ET \(in 1h 0m\)/);
  assert.match(text, /No players are ranked before Season 1 begins/);
  assert.match(text, /How to earn points/);
  assert.equal(Seasons._test.getStore().seasons["2027-01"], undefined);

  Seasons._test.setClock(() => Date.parse("2027-01-01T05:00:00Z"));
  text = content(val);
  assert.doesNotMatch(text, /has not started/);
  assert.match(text, /No points recorded yet this season/);
});

test("countdown follows Eastern daylight saving and year rollover", () => {
  const val = player("Val");
  Seasons._test.setClock(() => Date.parse("2027-07-01T03:00:00Z"));
  assert.match(content(val), /Time left: 1h 0m/);
  Seasons._test.setClock(() => Date.parse("2027-11-01T03:30:00Z"));
  assert.match(content(val), /Time left: 30m/);
  addRow("Val", 5, { bossKills: 1 }, "2027-12");
  Seasons._test.setClock(() => Date.parse("2028-01-01T04:59:30Z"));
  assert.equal(Seasons.buildSeasonWindow(val).title, "Season 12 - December 2027");
  assert.match(content(val), /Time left: 1m/);
  assert.match(content(val), /Ends January 1, 2028 at 12:00 AM ET/);
  Seasons._test.setClock(() => Date.parse("2028-01-01T05:00:00Z"));
  h.commands.get("season")({ player: val });
  assert.equal(plain(val.text.get(J(5))), "Season 13 - January 2028");
  assert.match(content(val), /No points recorded yet this season/);
  assert.equal(Seasons._test.getStore().seasons["2027-12"].finalized, true);
});

test("switch off and unavailable interfaces keep the old chat output", () => {
  const val = player("Val");
  addRow("Val", 100, { bossKills: 4, clog: 2, clues: 3 });
  const expected = [
    "<col=ffd700>=== Monthly Season: January (2027-01) ===</col>",
    "#1 Val — 100 pts (Bosses: 4, CLog: 2, Clues: 3)",
  ];
  h.switches[Seasons.WINDOW_SWITCH] = false;
  for (const cmd of ["season", "seasons", "leaderboard"]) {
    val.messages.length = 0;
    h.commands.get(cmd)({ player: val });
    assert.deepEqual(val.messages, expected);
  }
  assert.equal(val.opened.length, 0);

  h.switches[Seasons.WINDOW_SWITCH] = true;
  const simple = player("Simple", { interface: false });
  h.commands.get("season")({ player: simple });
  assert.deepEqual(simple.messages, expected);

  delete h.switches[Seasons.WINDOW_SWITCH];
  assert.equal(Seasons.isWindowEnabled(), false, "unset is off under node --test");
  val.messages.length = 0;
  h.commands.get("season")({ player: val });
  assert.deepEqual(val.messages, expected);

  h.switches[Seasons.WINDOW_SWITCH] = true;
  h.switches[Seasons.SWITCH] = false;
  val.messages.length = 0;
  h.commands.get("season")({ player: val });
  assert.deepEqual(val.messages, ["Monthly Leaderboard Seasons are currently disabled."]);
});

test("switch declaration is valid and unset means on outside tests", () => {
  const entry = Seasons.config[Seasons.WINDOW_SWITCH];
  assert.equal(Seasons.WINDOW_SWITCH, "Val:seasonsWindow");
  assert.equal(entry.type, "boolean");
  assert.ok(entry.label);
  assert.equal(Number("default" in entry) + Number("defaultText" in entry), 1);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const modulePath = path.resolve(__dirname, "../plugins/world/ValMonthlySeasons.plugin.js");
  const script = "const s=require(process.argv[1]); const f=(v)=>s.isWindowEnabled({getPluginConfig:()=>v}); console.log(JSON.stringify([f(undefined),f(false),f(true)]));";
  const out = cp.execFileSync(process.execPath, ["-e", script, modulePath], { env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out.trim()), [true, false, true]);
});

test("hiscores commands offer the seasons window without changing existing web pages", () => {
  const val = player("Val");
  for (const cmd of ["hiscores", "highscores", "hs"]) {
    val.urls.length = 0;
    h.prompts.length = 0;
    h.commands.get(cmd)({ player: val, parts: [cmd] });
    assert.deepEqual(val.urls, ["/hiscores/"]);
    assert.equal(h.prompts.length, 1);
    assert.equal(h.prompts[0].pairs[0], "Open Monthly Seasons");
    h.prompts[0].pairs[1](val);
    assert.equal(plain(val.text.get(J(5))), "Season 1 - January 2027");
  }
  h.prompts.length = 0;
  val.urls.length = 0;
  h.commands.get("hiscores")({ player: val, parts: ["hiscores", "clog"] });
  assert.deepEqual(val.urls, ["/hiscores/#view=collection-log"]);
  assert.equal(h.prompts.length, 0);

  val.urls.length = 0;
  val.opened.length = 0;
  h.commands.get("highscores")({ player: val, parts: ["highscores", "season"] });
  assert.equal(val.opened.length, 1);
  assert.deepEqual(val.urls, []);

  h.switches[Seasons.WINDOW_SWITCH] = false;
  h.commands.get("hiscores")({ player: val, parts: ["hiscores"] });
  h.commands.get("hiscores")({ player: val, parts: ["hiscores", "season"] });
  assert.equal(h.prompts.length, 0);
  assert.deepEqual(val.urls, ["/hiscores/", "/hiscores/"]);
});

test("in-game highscores and prestige leaderboard have a clickable seasons entry", () => {
  h.apiTarget.schedule = undefined;
  Milestones.register(h.api);
  Prestige._test.attach(h.api);
  Prestige._test.setDbPath(path.join(tmp, "missing.sqlite"));
  Prestige._test.clearCache();
  Milestones._test.clearCache();

  const val = player("Val");
  for (const [mod, first, title] of [
    [Milestones, 12, "Collection Log Highscores"],
    [Prestige, 11, "Prestige Leaderboard"],
  ]) {
    mod.showLeaderboard(val);
    assert.equal(plain(val.text.get(J(5))), title);
    assert.match(plain(val.text.get(J(first))), /Click here to open Monthly Seasons/);
    assert.deepEqual(val.actions.get(J(first)), ["Open Monthly Seasons"]);
    assert.equal(val.flags.get(J(first)), 2);
    assert.equal(click(val, J(first)).handled, true);
    assert.equal(plain(val.text.get(J(5))), "Season 1 - January 2027");

    // Replacing the leaderboard with another journal invalidates the old link.
    mod.showLeaderboard(val);
    val.sender.sendSubInterface(FLOATER, 119);
    assert.equal(click(val, J(first)).handled, false);

    h.switches[Seasons.WINDOW_SWITCH] = false;
    mod.showLeaderboard(val);
    assert.ok(![...val.text.values()].some((line) => plain(line).includes("Click here to open Monthly Seasons")));
    h.switches[Seasons.WINDOW_SWITCH] = true;
  }
});
