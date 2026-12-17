// Run after a build: node --test tests/val-spellbooks-unlocked.test.cjs
// Val: "Spellbooks:unlockAll" - a brand-new player with no quests done can switch to Ancient
// Magicks, Lunar and Arceuus at the POH Altar of the Occult and the individual altars, and can cast spells from
// those books (Dream Mentor's Lunar spells, A Kingdom Divided's Arceuus spells, Ancient combat spells) with the
// Magic level and runes. The switch is unset in world.json: Val's live server (not under node --test, all plugins
// loaded including ValSpellbooksUnlocked) has it on, checked below in a child process outside the test runner.
// An explicit false keeps the OSRS quest gates, as the base tests see them (occult-altar-switch,
// spellbook-switch-quest-locks, dream-mentor-lunar-spells and arceuus-akd-lock tests).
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
const { MultiChatboxPrompt } = require("../dist/game/model/menu/MultiChatboxPrompt");
const { LunarSpells } = require("../dist/game/content/combat/magic/LunarSpells");
const { ArceuusSpells } = require("../dist/game/content/combat/magic/ArceuusSpells");
const { CombatSpells } = require("../dist/game/content/combat/magic/CombatSpells");

let core, Altars;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); core.ObjectDefinition.init();
  Altars = require("../plugins/objects/Altars.plugin")._test;
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));
const { PluginManager: PM2 } = require("../dist/plugins/PluginManager");
const readConfig = PM2.getPluginConfig.bind(PM2);
/** Behaves as Val's live server: Spellbooks:unlockAll on. */
function liveServer(t) {
  t.mock.method(PM2, "getPluginConfig", (key, fallback) => key === "Spellbooks:unlockAll" ? true : readConfig(key, fallback));
}

const QUEST_REFUSAL = /need to (complete|have completed)|speak to Tyss|Desert Treasure|Lunar Diplomacy|Kingdom Divided|Dream Mentor/i;
let next = 9700;
/** A brand-new player: no quests done, never spoken to Tyss, Magic 99 and a pile of every rune. */
function newbie(t, magic = 99) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++); p.setUsername("valnew" + p.getIndex()); p.setRegistered(true); p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0)); p.needsPlacement = false;
  t.after(() => { core.TaskManager.cancelTasks(p); p.setRegistered(false); });
  p.setSpellbook(core.MagicSpellbook.NORMAL);
  p.getSkillManager().setMaxLevels(core.Skill.MAGIC, magic, false).setCurrentLevel(core.Skill.MAGIC, magic, false);
  // The Lunar spellbook keeps its level 40 Defence requirement (not a quest).
  p.getSkillManager().setMaxLevels(core.Skill.DEFENCE, 99, false).setCurrentLevel(core.Skill.DEFENCE, 99, false);
  const quests = require("../plugins/quests/QuestRuntime").getRegisteredQuests();
  for (const key of ["desert_treasure_i", "lunar_diplomacy", "dream_mentor", "a_kingdom_divided"]) {
    const q = quests.find((quest) => quest.key === key); assert.ok(q, key);
    q.setStage(p, 0);
  }
  p.setAttribute("tyss:arceuus-spellbook-unlocked", false);
  for (const id of [554, 555, 556, 557, 558, 559, 560, 561, 562, 563, 564, 565, 566, 9075]) p.getInventory().add(new core.Item(id, 100), false);
  const messages = [];
  const sender = p.getPacketSender();
  t.mock.method(sender, "sendMessage", (m) => { messages.push(String(m)); return sender; });
  t.mock.method(sender, "sendTypedMessage", (type, m) => { messages.push(String(m)); return sender; });
  return { p, messages, questRefusals: () => messages.filter((m) => QUEST_REFUSAL.test(m)) };
}

test("Val's live server has the spellbooks unlocked with the switch unset; base tests keep the OSRS gates", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig["Spellbooks:unlockAll"], undefined, "unset in world.json, so base tests keep the OSRS gates");
  assert.equal(core.SpellbookLocks.spellbooksUnlocked(), false, "under node --test the OSRS gates stay");
  // The live server is a plain node process: run the same check outside the test runner.
  const script = `
    delete process.env.NODE_TEST_CONTEXT;
    const path = require("node:path");
    require(${JSON.stringify(path.resolve(__dirname, "../dist/Server"))}).Server.installProductionPathResolver();
    const PM = require(${JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager"))}).PluginManager;
    (async () => {
      await require(${JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline"))}).CachePipeline.initialize(${JSON.stringify(path.resolve(__dirname, ".."))});
      PM.loadFromDirectory(${JSON.stringify(path.resolve(__dirname, "../plugins"))});
      const Locks = require(${JSON.stringify(path.resolve(__dirname, "../dist/game/content/combat/magic/SpellbookLocks"))});
      console.log("LIVE_UNLOCKED=" + Locks.spellbooksUnlocked());
      process.exit(0);
    })();
  `;
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", script], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_UNLOCKED=true/, out.stdout + out.stderr);
});

test("a new player with no quests switches to Ancient, Lunar and Arceuus at the Altar of the Occult", (t) => {
  liveServer(t);
  for (const [name, book] of [["ancientSpellbook", core.MagicSpellbook.ANCIENT], ["lunarSpellbook", core.MagicSpellbook.LUNAR], ["arceuusSpellbook", core.MagicSpellbook.ARCEUUS]]) {
    const f = newbie(t);
    Altars[name]({ player: f.p });
    assert.equal(f.p.getSpellbook(), book, name + ": " + f.messages.join(" | "));
    assert.deepEqual(f.questRefusals(), []);
    Altars.standardSpellbook({ player: f.p });
    assert.equal(f.p.getSpellbook(), core.MagicSpellbook.NORMAL, "and back to Standard");
  }
});

test("the Altar of the Occult's Venerate menu switches a new player to every book", (t) => {
  liveServer(t);
  for (const [index, book] of [[0, core.MagicSpellbook.ANCIENT], [1, core.MagicSpellbook.LUNAR], [2, core.MagicSpellbook.ARCEUUS]]) {
    const f = newbie(t);
    Altars.venerateOccultAltar({ player: f.p });
    assert.deepEqual(MultiChatboxPrompt.getPending(f.p)?.options, ["Ancient", "Lunar", "Arceuus"]);
    MultiChatboxPrompt.selectOption(f.p, index);
    assert.equal(f.p.getSpellbook(), book, f.messages.join(" | "));
    assert.deepEqual(f.questRefusals(), []);
  }
});

test("the individual altars switch a new player: Ancient, Jaldraocht pyramid, Lunar and the POH Dark altar", (t) => {
  liveServer(t);
  const darkAltar = (PM.objectHooksByName.get("Dark Altar") ?? []).find((h) => h.pluginName === "Altars");
  assert.ok(darkAltar, "Altars handles the Dark Altar");
  const cases = [
    ["Ancient altar", (p) => Altars.ancientAltar({ player: p }), core.MagicSpellbook.ANCIENT],
    ["Jaldraocht pyramid altar", (p) => Altars.handleJaldraochtAltar(p), core.MagicSpellbook.ANCIENT],
    ["Lunar altar", (p) => Altars.lunarAltar({ player: p }), core.MagicSpellbook.LUNAR],
    ["POH Dark altar", (p) => { const o = new core.GameObject(29149, p.getLocation(), 10, 0); return PM.emitObjectInteraction({ player: p, object: o, location: o.getLocation(), objectId: 29149, clickType: 1, option: "Venerate",
      object: new core.GameObject(29149, p.getLocation(), 10, 0), handled: false }); }, core.MagicSpellbook.ARCEUUS],
  ];
  for (const [name, use, book] of cases) {
    const f = newbie(t);
    use(f.p);
    assert.equal(f.p.getSpellbook(), book, name + ": " + f.messages.join(" | "));
    assert.deepEqual(f.questRefusals(), [], name);
  }
});

test("a new player casts Dream Mentor's Lunar spells (Hunter kit, Stat spy) without Dream Mentor", (t) => {
  liveServer(t);
  for (const name of ["hunter kit", "stat spy"]) {
    const f = newbie(t);
    f.p.setSpellbook(core.MagicSpellbook.LUNAR);
    const astrals = () => f.p.getInventory().getAmount(9075);
    LunarSpells.handleSelf(f.p, name, 1);
    assert.deepEqual(f.questRefusals(), [], name + ": " + f.messages.join(" | "));
    if (name === "hunter kit") assert.ok(astrals() < 100, name + " cast and spent astral runes");
    else assert.ok(!f.messages.some((m) => /need|cannot|can't/i.test(m)), name + ": " + f.messages.join(" | "));
  }
});

test("a new player casts A Kingdom Divided's Arceuus spells (Ward of Arceuus) without the quest", (t) => {
  liveServer(t);
  const f = newbie(t);
  f.p.setSpellbook(core.MagicSpellbook.ARCEUUS);
  ArceuusSpells.handleSpell(f.p, "Ward of Arceuus");
  assert.deepEqual(f.questRefusals(), [], f.messages.join(" | "));
  assert.equal(ArceuusSpells.hasWard(f.p), true, "Ward of Arceuus cast");
  const spell = core.CacheDefinitions.getSpellByName("Ward of Arceuus");
  assert.ok(spell);
  const g = newbie(t);
  g.p.setSpellbook(core.MagicSpellbook.ARCEUUS);
  assert.notEqual(PM.emitSpellDisabled(g.p, core.MagicSpellbook.ARCEUUS, spell.itemId, null), true, "not disabled");
});

test("a new player can cast Ancient Magicks (Ice Barrage) without Desert Treasure I; Magic level still applies", (t) => {
  liveServer(t);
  const f = newbie(t);
  Altars.ancientSpellbook({ player: f.p });
  assert.equal(f.p.getSpellbook(), core.MagicSpellbook.ANCIENT);
  assert.equal(CombatSpells.ICE_BARRAGE.canCast(f.p, false), true, f.messages.join(" | "));
  assert.deepEqual(f.questRefusals(), []);
  const low = newbie(t, 1);
  low.p.setSpellbook(core.MagicSpellbook.ANCIENT);
  assert.equal(CombatSpells.ICE_BARRAGE.canCast(low.p, false), false, "Magic level 1 cannot cast Ice Barrage");
});

test("with the switch off, the OSRS quest gates still apply", (t) => {
  const readConfig = PM.getPluginConfig.bind(PM);
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === "Spellbooks:unlockAll" ? false : readConfig(key, fallback));
  const f = newbie(t);
  Altars.ancientSpellbook({ player: f.p });
  assert.equal(f.p.getSpellbook(), core.MagicSpellbook.NORMAL);
  assert.ok(f.messages.some((m) => m.includes("You need to complete Desert Treasure I")), f.messages.join(" | "));
  const g = newbie(t);
  Altars.arceuusSpellbook({ player: g.p });
  assert.equal(g.p.getSpellbook(), core.MagicSpellbook.NORMAL);
});
