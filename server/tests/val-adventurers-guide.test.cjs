"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Guide = require("../plugins/commands/ValAdventurersGuide.plugin");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");

function makePlayer() {
  const messages = [];
  const subInterfaces = [];
  const strings = [];
  let lastDialogue = null;
  let syntaxAction = null;
  let promptTitle = null;

  return {
    messages,
    subInterfaces,
    strings,
    getLastDialogue: () => lastDialogue,
    getSyntaxAction: () => syntaxAction,
    getPromptTitle: () => promptTitle,
    isPlayer: () => true,
    sendMessage: (m) => messages.push(m),
    setEnteredSyntaxAction: (a) => { syntaxAction = a; },
    getDialogueManager: () => ({
      startDialogues: (chain) => { lastDialogue = chain; },
    }),
    getPacketSender: () => ({
      sendInterfaceRemoval() {},
      sendConfig() {},
      sendSubInterface(overlay, group) { subInterfaces.push({ overlay, group }); },
      sendInterfaceFlagsRange() {},
      sendInterfaceScript() {},
      sendInterfaceDisplayState() {},
      sendString(text, id) { strings.push({ text, id }); },
      sendEnterInputPrompt(title) { promptTitle = title; },
      closeSubInterface() {},
    }),
  };
}

function makeApi() {
  return {
    core: {
      DialogueChainBuilder: class {
        constructor() { this.steps = []; }
        add(s) { this.steps.push(s); return this; }
      },
      OptionDialogue: class {
        constructor(_id, handler, ...options) { this.handler = handler; this.options = options; }
        setTitle(t) { this.title = t; return this; }
      },
    },
  };
}

function withGuideEnabled(fn) {
  const orig = PluginManager.getPluginConfig;
  PluginManager.getPluginConfig = (k, def) => (k === Guide.SWITCH ? true : orig.call(PluginManager, k, def));
  try {
    return fn();
  } finally {
    PluginManager.getPluginConfig = orig;
  }
}

test("ValAdventurersGuide config declaration passes PluginManager validation with zero warnings", () => {
  const decl = Guide.config[Guide.SWITCH];
  assert.ok(decl, "config declaration exists");
  const problems = validateDeclaration(Guide.SWITCH, decl);
  assert.deepEqual(problems, []);
});

test("ValAdventurersGuide switch defaults OFF under node --test and does not interfere", () => {
  assert.equal(Guide.isEnabled(), false);
  const player = makePlayer();
  assert.equal(Guide.command({ player, parts: ["guide"] }), false);
  assert.equal(Guide.onGuideBookRead({ player }), false);
});

test("Guide contains all 5 categories and excludes unmerged Dec 30/Jan 6 features and owner-only commands", () => {
  assert.equal(Guide.CATEGORIES.length, 5);
  const allText = JSON.stringify(Guide.CATEGORIES).toLowerCase();
  assert.ok(!allText.includes("givespins"), "must not list owner-only ::givespins");
  assert.ok(!allText.includes("echo boss"), "must not claim unmerged Echo bosses are live");
  assert.ok(!allText.includes("monthly season"), "must not claim unmerged Monthly Seasons are live");
  assert.ok(allText.includes("openall"), "must include Open All");
  assert.ok(allText.includes("11.9m"), "must include Toxic staff uncharged buyback");
});

test("Category browsing via ::guide opens interactive menu and renders selected category in journal", () => {
  withGuideEnabled(() => {
    Guide._test.init(makeApi());
    const player = makePlayer();

    assert.equal(Guide.command({ player, parts: ["guide"] }), true);
    const dlg = player.getLastDialogue();
    assert.ok(dlg && dlg.steps.length === 1);
    assert.equal(dlg.steps[0].title, "Kirk Scape Adventurer's Guide");

    // Pick option 2: What's New (Dec 22-25)
    dlg.steps[0].handler.executeOption(2);
    assert.equal(player.subInterfaces.length, 1);
    assert.equal(player.subInterfaces[0].group, 119);
    assert.ok(player.strings.some((s) => s.text.includes("What's New (Dec 22-25)")));

    // Direct category shortcut: ::guide shops
    const p2 = makePlayer();
    assert.equal(Guide.command({ player: p2, parts: ["guide", "shops"] }), true);
    assert.equal(p2.subInterfaces.length, 1);
    assert.ok(p2.strings.some((s) => s.text.includes("Money Makers & Shops")));
  });
});

test("Keyword search (::guide <term>) is case-insensitive, supports multi-word search, and handles no-match cleanly", () => {
  withGuideEnabled(() => {
    Guide._test.init(makeApi());

    // Case-insensitive search
    const p1 = makePlayer();
    assert.equal(Guide.command({ player: p1, parts: ["guide", "TOXIC", "STAFF"] }), true);
    assert.equal(p1.subInterfaces.length, 1);
    assert.ok(p1.strings.some((s) => s.text.includes("11.9m")));

    // Interactive search prompt via menu option 1
    const p2 = makePlayer();
    Guide.openMainMenu(p2);
    p2.getLastDialogue().steps[0].handler.executeOption(1);
    assert.ok(p2.getPromptTitle().includes("keyword"));
    p2.getSyntaxAction().execute("barrows slime");
    assert.equal(p2.subInterfaces.length, 1);
    assert.ok(p2.strings.some((s) => s.text.includes("Barrows Pets")));

    // No-match handling
    const p3 = makePlayer();
    assert.equal(Guide.command({ player: p3, parts: ["guide", "xyzzy-nonexistent-term"] }), true);
    assert.equal(p3.subInterfaces.length, 1);
    assert.ok(p3.strings.some((s) => s.text.includes("No guide entries matched")));
    assert.ok(p3.messages.some((m) => m.includes("No matches for")));
  });
});

test("Reading the Guide book item opens the interactive guide menu when switch is ON", () => {
  withGuideEnabled(() => {
    Guide._test.init(makeApi());
    const player = makePlayer();
    assert.equal(Guide.onGuideBookRead({ player }), true);
    assert.ok(player.getLastDialogue());
  });
});
