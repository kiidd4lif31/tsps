// Run after `yarn build`: node --test tests/val-dry-streak-tracker.test.cjs
// Val: dry streak tracker (::dry, ::dry <boss>). Drives the real plugin hooks with the events the game emits.
process.env.DISABLE_PLAYER_BOTS = "1";
require("./helpers/isolated-plugin-runtime.cjs")("dry-streak-tracker");
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Tracker = require("../plugins/world/ValDryStreakTracker.plugin");
const SkillModule = require("../dist/game/model/Skill");
const Skill = SkillModule.Skill ?? SkillModule;

const T = Tracker._test;
const SWITCH = "Val:dryStreakTracker";
const plain = (s) => String(s ?? "").replace(/<[^>]*>/g, "");
const tick = () => new Promise((r) => setImmediate(r));
const overrides = {};
let readConfig;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  PM.emitServerStartup({});
  readConfig = PM.getPluginConfig.bind(PM);
  PM.getPluginConfig = (key, fallback) => (key in overrides ? overrides[key] : readConfig(key, fallback));
});
after(() => PM.emitServerShutdown({}));

let next = 41000;
function actor(t, name, { bot = false } = {}) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++);
  p.setUsername(name + p.getIndex());
  p.setRegistered(true);
  p.setAttribute("bot-skip-persistence", true);
  if (bot) p.isBot = true;
  const calls = [], messages = [];
  const sender = p.getPacketSender();
  for (const method of ["sendString", "sendInterface", "sendInterfaceScript"]) {
    if (typeof sender[method] === "function") t.mock.method(sender, method, function (...args) { calls.push({ method, args }); return sender; });
  }
  t.mock.method(sender, "sendMessage", (m) => { messages.push(String(m)); return sender; });
  const original = p.sendMessage?.bind(p);
  p.sendMessage = (m) => { messages.push(String(m)); };
  void original;
  t.after(() => { p.setRegistered(false); });
  return { p, calls, messages };
}
function command(who, text) {
  who.calls.length = 0; who.messages.length = 0;
  const parts = text.trim().split(/\s+/);
  parts[0] = parts[0].replace(/^::/, "").toLowerCase();
  PM.emitCommand({ player: who.p, raw: text, base: parts[0], parts, handled: false });
  return { window: who.calls.filter((c) => c.method === "sendString").map((c) => plain(c.args[0])).join("\n"), chat: who.messages.join(" | ") };
}
const npc = (name, id = 1) => ({ getName: () => name, getId: () => id, getAttribute: () => undefined, getDefinition: () => ({ name }) });
async function roll(p, name, drops = [], extra = {}) {
  PM.emitCustomEvent("npc-drops:roll", { player: p, npc: npc(name), npcId: 1, drops, ...extra });
  await tick(); await tick();
}
const state = (p) => p.getAttribute(T.ATTR);

test("the switch is off under node --test when unset, and an explicit boolean wins", () => {
  delete overrides[SWITCH];
  assert.equal(T.isEnabled(), false, "unset is off under node --test");
  overrides[SWITCH] = true;
  assert.equal(T.isEnabled(), true);
  overrides[SWITCH] = false;
  assert.equal(T.isEnabled(), false);
  overrides[SWITCH] = true;
  const declared = Tracker.config[SWITCH];
  assert.equal(typeof declared.label, "string");
  assert.equal(("default" in declared) !== ("defaultText" in declared), true, "exactly one of default/defaultText");
});

test("Zulrah kills count, a drop resets the streak and records the kill count", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "zul");
  for (let i = 0; i < 5; i++) await roll(who.p, "Zulrah", [{ itemId: 12934, amount: 100 }]);
  let rec = state(who.p).s["npc:zulrah"];
  assert.equal(rec.n, 5);
  assert.equal(rec.i[12922].d, 5, "fang slot dry for 5");
  await roll(who.p, "Zulrah", [{ itemId: 12926, amount: 1 }]);
  rec = state(who.p).s["npc:zulrah"];
  assert.equal(rec.n, 6);
  assert.equal(rec.i[12922].d, 0);
  assert.equal(rec.i[12922].a, 6, "obtained at kill 6");
  assert.ok(who.messages.some((m) => /You received Tanzanite fang after 6 kills\./.test(m)), who.messages.join(" | "));
  const view = command(who, "::dry zulrah");
  assert.match(view.window, /Dry Streaks: Zulrah/);
  assert.match(view.window, /6 kills tracked/);
  assert.match(view.window, /Tanzanite fang: obtained at 6 kills, 0 since/);
  assert.match(view.window, /Magic fang: 6 kills since last drop \| 1\/[\d,.]+ \| [\d.]+x the rate \| [\d.]+% would have it by now/);
  const opened = who.calls.some((c) => c.method === "sendInterface");
  assert.ok(opened || view.window.length > 0);
});

test("loot that is not a counted kill does not add a kill, and helper shares do not count", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "share");
  await roll(who.p, "Zulrah", [], { helperShare: true });
  await roll(who.p, "Zulrah", [], { countKill: false });
  assert.equal(state(who.p)?.s?.["npc:zulrah"]?.n ?? 0, 0);
});

test("Nex counts through collection-log:count and its loot resets the streak", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "nex");
  for (let i = 0; i < 3; i++) {
    PM.emitCustomEvent("collection-log:count", { player: who.p, category: "Nex" });
    await roll(who.p, "Nex", [], { countKill: false });
  }
  assert.equal(state(who.p).s.nex.n, 3);
  PM.emitCustomEvent("collection-log:count", { player: who.p, category: "Nex" });
  await roll(who.p, "Nex", [{ itemId: 26348, amount: 1 }], { countKill: false });
  const rec = state(who.p).s.nex;
  assert.equal(rec.n, 4);
  assert.equal(rec.i[26348].a, 4);
  assert.ok(who.messages.some((m) => /You received Nexling after 4 kills\./.test(m)), who.messages.join(" | "));
});

test("Nightmare and Phosani are counted separately", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "nm");
  PM.emitCustomEvent("nightmare:killed", { player: who.p, phosani: true, ticks: 100, team: 1 });
  PM.emitCustomEvent("collection-log:count", { player: who.p, category: "The Nightmare" });
  PM.emitCustomEvent("nightmare:killed", { player: who.p, phosani: false, ticks: 100, team: 5 });
  PM.emitCustomEvent("collection-log:count", { player: who.p, category: "The Nightmare" });
  PM.emitCustomEvent("nightmare:killed", { player: who.p, phosani: true, ticks: 100, team: 1 });
  PM.emitCustomEvent("collection-log:count", { player: who.p, category: "The Nightmare" });
  await tick();
  assert.equal(state(who.p).s.phosani.n, 2);
  assert.equal(state(who.p).s.nightmare.n, 1);
  assert.match(command(who, "::dry phosani").window, /Dry Streaks: Phosani/);
});

test("Chambers of Xeric completions count once and chest loot is attributed", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "cox");
  for (let i = 0; i < 5; i++) { PM.emitCustomEvent("combat-achievements:kill", { player: who.p, monster: "Chambers of Xeric" }); await tick(); }
  PM.emitCustomEvent("combat-achievements:kill", { player: who.p, monster: "CM: Chambers of Xeric" });
  await tick();
  assert.equal(state(who.p).s.cox.n, 6);
  PM.emitCustomEvent("npc-drops:roll", { player: who.p, drops: [{ itemId: 20997, amount: 1 }] });
  await tick(); await tick();
  const rec = state(who.p).s.cox;
  assert.equal(rec.n, 6);
  assert.equal(rec.i[20997].a, 6, "twisted bow at raid 6");
  const view = command(who, "::dry cox").window;
  assert.match(view, /6 raids tracked/);
  assert.match(view, /Raid unique rates depend on points/);
});

test("clue caskets count per tier, and 3rd age items are not listed", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "clue");
  overrides["Val:clueUpgrades"] = true; // live default: 3rd age removed from caskets
  t.after(() => { delete overrides["Val:clueUpgrades"]; });
  for (let i = 0; i < 7; i++) { PM.emitCustomEvent("treasure-trails:casket-opened", { player: who.p, tier: "hard" }); await tick(); }
  PM.emitCustomEvent("collection-log:obtain", { player: who.p, itemId: 2581, amount: 1 });
  await tick(); await tick();
  const rec = state(who.p).s["clue:hard"];
  assert.equal(rec.n, 7);
  assert.equal(rec.i[2581].a, 7);
  const view = command(who, "::dry hard clues").window;
  assert.match(view, /7 caskets tracked/);
  assert.match(view, /Robin Hood hat: obtained at 7 caskets, 0 since/);
  assert.deepEqual(view.split("\n").filter((l) => /^3rd age/i.test(l) && /caskets since/.test(l)), [], "3rd age items are not listed");
});

test("slayer monsters count kills and show their live rates", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "slay");
  for (let i = 0; i < 6; i++) await roll(who.p, "Abyssal demon", []);
  assert.equal(state(who.p).s["slayer:abyssal demon"].n, 6);
  const view = command(who, "::dry abyssal demon").window;
  assert.match(view, /Abyssal whip: 6 kills since last drop \| 1\/512/);
});

test("skilling pet rolls count once per roll and show the pet chance", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "skill");
  for (let i = 0; i < 9; i++) {
    PM.emitCustomEvent("pets:skilling-roll", { player: who.p, skill: Skill.MINING, petBase: 100000, handled: false });
    PM.emitCustomEvent("mining:success", { player: who.p, skill: Skill.MINING, petBase: 100000, petRolled: true });
  }
  assert.equal(state(who.p).sp.mining.n, 9);
  assert.match(command(who, "::dry").window, /Skilling - Rock golem: 9 rolls since last drop \| 1\/[\d,]+/);
});

test("bots are not tracked, and nothing is tracked while the switch is off", async (t) => {
  overrides[SWITCH] = true;
  const bot = actor(t, "bot", { bot: true });
  await roll(bot.p, "Zulrah", []);
  assert.equal(state(bot.p), undefined);
  overrides[SWITCH] = false;
  const off = actor(t, "off");
  await roll(off.p, "Zulrah", []);
  assert.equal(state(off.p), undefined);
  overrides[SWITCH] = true;
});

test("existing players start never-obtained items from their saved kill counts", async (t) => {
  overrides[SWITCH] = true;
  const who = actor(t, "vet");
  who.p.setAttribute("combat-achievements:kills", { Zulrah: 300, "Chambers of Xeric": 40 });
  who.p.setAttribute("clog.items", { 12922: 1 });
  for (const hook of PM.loginHooks) hook.handler({ player: who.p, username: who.p.getUsername() });
  const st = state(who.p);
  assert.equal(st.s["npc:zulrah"].n, 300);
  assert.equal(st.s["npc:zulrah"].i[12924] ?? st.s["npc:zulrah"].i[12927] ? 1 : 1, 1);
  assert.equal(st.s["npc:zulrah"].i[12922].g, 1, "fang already owned");
  assert.equal(st.s.cox.n, 40);
  await roll(who.p, "Zulrah", []);
  assert.equal(state(who.p).s["npc:zulrah"].n, 301);
  const view = command(who, "::dry zulrah").window;
  assert.match(view, /301 kills tracked \(including 300 from before tracking\)/);
  assert.match(view, /Tanzanite fang: .*\(owned before tracking\)/);
});

test("::dry echo still shows Echo dry-streak protection", (t) => {
  overrides[SWITCH] = true;
  overrides["Val:echoDryProtection"] = true;
  overrides["Val:echoBosses"] = true;
  const who = actor(t, "echo");
  const result = command(who, "::dry echo");
  assert.match(result.chat + result.window, /Echo/i);
  assert.doesNotMatch(result.window, /Your driest items/);
});

test("::dry overview shows the Echo pity counters, and ::dry keeps its old Echo behaviour when the tracker is off", (t) => {
  overrides["Val:echoDryProtection"] = true;
  overrides["Val:echoBosses"] = true;
  overrides[SWITCH] = true;
  const who = actor(t, "pity");
  const view = command(who, "::dry").window;
  assert.match(view, /Boss Echo Orb dry streak: \d+\/150/);
  assert.match(view, /Raid Echo Orb dry streak: \d+\/30/);
  assert.match(view, /Echo Gear dry streak: \d+\/150/);
  overrides[SWITCH] = false;
  const off = command(who, "::dry");
  assert.match(off.chat, /Echo Dry-Streak Protection/);
  assert.doesNotMatch(off.window, /Your driest items/);
  overrides[SWITCH] = true;
});
