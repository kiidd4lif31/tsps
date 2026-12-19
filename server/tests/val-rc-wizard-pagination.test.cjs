// Run after a build: node --test tests/val-rc-wizard-pagination.test.cjs
// Val: the Edgeville altar Wizard's menu pages through every Runecrafting altar. Chatbox option menus draw at most
// five options, so these tests only ever click options 1-5, the ones a player can actually see and click.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const Val = require("../plugins/areas/ValRcEssenceAndAltarWizard.plugin.js");

const SWITCH = Val._test.SWITCH;
const MAX_VISIBLE = 5;
const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
let core;
let index = 7000;

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  PM.emitServerStartup({});
  core.RegionManager.init();
  switches.set(SWITCH, true);
  Val._test.spawnWizard();
});
after(() => { switches.delete(SWITCH); PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

function player() {
  const p = new Player(null, new core.Location(3089, 3502, 0));
  p.setIndex(index++);
  p.setUsername("valrcpage" + Math.floor(Math.random() * 1e6));
  p.setRegistered(true);
  p.setNeedsPlacement(false);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true, write() {} });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(String(text));
  return p;
}

const wizard = () => Array.from(core.World.getNpcs()).find((n) => Val._test.isOurWizard(n));

function talk(p) {
  const npc = wizard();
  assert.ok(npc, "wizard spawned");
  assert.equal(Val._test.talkToWizard({ player: p, npc, npcId: npc.getId(), clickType: 1, handled: false }), true);
}

function menu(p) {
  const m = p.getDialogueManager().getCurrent();
  assert.ok(m instanceof core.OptionDialogue, "an option menu is open: " + p.messages.join(" | "));
  assert.ok(m.getOptions().length <= MAX_VISIBLE, "menu has " + m.getOptions().length + " options, only 5 are drawn: " + m.getOptions().join(" / "));
  return m;
}

/** Click a visible option by its label, the way the client resumes the chatbox option. */
function click(p, label) {
  const m = menu(p);
  const i = m.getOptions().slice(0, MAX_VISIBLE).indexOf(label);
  assert.ok(i >= 0, '"' + label + '" is visible in: ' + m.getOptions().join(" / "));
  assert.equal(p.getDialogueManager().handleResume(core.OptionDialogue.OPTIONS_WIDGET_ID, i + 1), true, "click " + label);
  for (let t = 0; t < 8; t++) core.TaskManager.process();
}

const altarsOn = (p) => menu(p).getOptions().filter((l) => Val._test.ALTARS.some((a) => a.label === l));
const pageOf = (p) => { const m = /\((\d+)\/(\d+)\)/.exec(menu(p).getTitle()); return [Number(m[1]), Number(m[2])]; };

test("every menu page shows at most five options, with Next page and Previous page visible", () => {
  const p = player();
  talk(p);
  const pages = pageOf(p)[1];
  const seen = [];
  for (let k = 0; k < pages; k++) {
    const m = menu(p);
    assert.deepEqual(pageOf(p), [k + 1, pages]);
    assert.match(m.getOptions()[0], /^Last teleport/);
    assert.ok(m.getOptions().includes("Next page"), "Next page visible on page " + (k + 1));
    assert.ok(m.getOptions().includes("Previous page"), "Previous page visible on page " + (k + 1));
    seen.push(...altarsOn(p));
    click(p, "Next page");
  }
  assert.deepEqual(pageOf(p), [1, pages], "Next page on the last page wraps to the first");
  assert.deepEqual(seen, Val._test.ALTARS.map((a) => a.label), "every altar is listed once, in order");
});

test("Previous page walks back through every page and wraps from the first to the last", () => {
  const p = player();
  talk(p);
  const pages = pageOf(p)[1];
  click(p, "Previous page");
  assert.deepEqual(pageOf(p), [pages, pages], "Previous page on page 1 wraps to the last page");
  for (let k = pages - 1; k >= 1; k--) {
    click(p, "Previous page");
    assert.deepEqual(pageOf(p), [k, pages]);
  }
  // Forward then back returns to the same page.
  click(p, "Next page");
  click(p, "Next page");
  click(p, "Previous page");
  assert.deepEqual(pageOf(p), [2, pages]);
});

test("altars on pages 1, 2, 3 and the last page teleport beside the altar, reached only by clicking Next page", () => {
  const altars = Val._test.ALTARS;
  const size = Val._test.PAGE_SIZE;
  const pages = Math.ceil(altars.length / size);
  for (const page of [0, 1, 2, pages - 1]) {
    for (let j = 0; j < size && page * size + j < altars.length; j++) {
      const altar = altars[page * size + j];
      const p = player();
      talk(p);
      for (let k = 0; k < page; k++) click(p, "Next page");
      assert.equal(pageOf(p)[0], page + 1);
      assert.ok(altarsOn(p).includes(altar.label), altar.label + " on page " + (page + 1));
      click(p, altar.label);
      const loc = p.getLocation();
      assert.deepEqual([loc.getX(), loc.getY(), loc.getZ()], altar.tile, altar.label + " landing: " + p.messages.join(" | "));
      assert.equal(p.getAttribute(Val._test.LAST_ATTRIBUTE), altar.key, "last teleport remembered");
    }
  }
});

test("Last teleport still works from a later page reached with Next page", () => {
  const p = player();
  const nature = Val._test.ALTARS.find((a) => a.key === "nature");
  talk(p);
  const pages = pageOf(p)[1];
  for (let k = 0; k < pages; k++) click(p, "Next page");
  click(p, "Previous page");
  // Reach Nature by paging forward from page 1.
  talk(p);
  while (!altarsOn(p).includes("Nature altar")) click(p, "Next page");
  click(p, "Nature altar");
  for (let t = 0; t < 20; t++) core.TaskManager.process();
  p.moveTo(new core.Location(3089, 3502, 0));
  p.needsPlacement = false;
  for (let t = 0; t < 3; t++) core.TaskManager.process();
  p.getDialogueManager().reset();
  talk(p);
  click(p, "Next page");
  click(p, "Last teleport (Nature altar)");
  assert.deepEqual([p.getLocation().getX(), p.getLocation().getY()], nature.tile.slice(0, 2), p.messages.join(" | "));
});
