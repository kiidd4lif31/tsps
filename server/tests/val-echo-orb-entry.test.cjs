"use strict";
// Real world, plugins, inventory, item-action packets and dialogue prompts.
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario } = require("./helpers/scenario.cjs");

const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { MultiChatboxPrompt: Prompt } = require("../dist/game/model/menu/MultiChatboxPrompt");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { ItemActionPacketListener } = require("../dist/net/packet/impl/ItemActionPacketListener");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const Sessions = require("../plugins/modes/echobosses/Sessions.EchoBosses");
const ValEcho = require("../plugins/world/ValEchoBosses.plugin");
const ORB = ValEcho.UNIVERSAL_ECHO_ORB_ID;

const BOSSES = {
  "king-black-dragon": "Echo King Black Dragon",
  "cerberus": "Echo Cerberus",
  "kalphite-queen": "Echo Kalphite Queen",
  "thermonuclear-smoke-devil": "Echo Thermonuclear Smoke Devil",
  "grotesque-guardians": "Echo Grotesque Guardians",
  "dagannoth-kings": "Echo Dagannoth Kings",
  "amoxliatl": "Echo Amoxliatl",
  "hespori": "Echo Hespori",
  "corrupted-hunllef": "Echo Corrupted Hunllef",
};

const originalConfig = PM.getPluginConfig;
let choice = true;
let serial = 0;
before(() => {
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:echoBosses") return true;
    if (key === "Val:echoOrbChoice") return choice;
    return originalConfig.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = originalConfig; });

async function make(t, { at = [3089, 3502, 0], orbs = 1, slayer = 99, quests = true } = {}) {
  const s = await scenario(t, {
    at, name: "EchoOrb" + (++serial), skills: { slayer },
    ...(quests ? { quests: { all: "complete" } } : {}),
  });
  const p = s.player;
  p.setPlayerBot(false);
  t.after(() => p.setPlayerBot(true));
  p.setAttribute("grotesque-guardians:roof-unlocked", true);
  p.setAttribute("gauntlet:spoken-to-bryn", true);
  if (orbs) p.getInventory().adds(ORB, orbs);
  s.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (message) => { s.messages.push(String(message)); return send(message); };
  return s;
}

function pick(p, label) {
  const pending = Prompt.getPending(p);
  assert.ok(pending, "a choice prompt should be open");
  const index = pending.options.indexOf(label);
  assert.ok(index >= 0, label + " should be offered; got " + JSON.stringify(pending));
  assert.equal(Prompt.handleInterfaceActionClick({ player: p, buttonId: Prompt.OPTIONS_WIDGET_ID, slot: index + 1, action: 1 }), true);
}

function rightClick(p) {
  const slot = p.getInventory().getItems().findIndex((item) => item?.getId() === ORB);
  const action = ItemActionPacketListener.resolveInventoryWidgetAction(ORB, 6);
  assert.deepEqual(action, { optionIndex: 4, option: "Choose fight" });
  return ItemActionPacketListener.handleAction(p, Inventory.INTERFACE_ID, ORB, slot, action.optionIndex, action.option);
}

function choose(p, boss) {
  assert.equal(rightClick(p), true);
  for (let page = 0; page < 3; page++) {
    const pending = Prompt.getPending(p);
    assert.ok(pending);
    if (pending.options.includes(BOSSES[boss])) {
      pick(p, BOSSES[boss]);
      return;
    }
    pick(p, "More Echo fights...");
  }
  assert.fail("boss not found: " + boss);
}

async function waitForFight(s, boss) {
  for (let i = 0; i < 60; i++) {
    const session = Sessions.sessions.get(s.player);
    if (session && session.actors.size > 0 && s.player.getPrivateArea()) break;
    await s.ticks(1);
    // The Gauntlet saves the player's stored equipment before moving them.
    if (boss === "corrupted-hunllef") await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const p = s.player;
  const session = Sessions.sessions.get(p);
  const detail = JSON.stringify({ boss, messages: s.messages, location: String(p.getLocation()) });
  assert.ok(session, detail);
  assert.equal(session.boss, boss, detail);
  assert.ok(p.getPrivateArea(), "player entered a private Echo instance: " + detail);
  assert.equal(p.getInventory().getAmount(ORB), 0, "exactly one orb consumed");
}

test("Echo orb offers a right-click choice and preserves Drop, Use and the default switch rules", async (t) => {
  const s = await make(t);
  assert.deepEqual(CacheDefinitions.getItem(ORB).inventoryActions, [null, null, null, "Choose fight", "Drop"]);
  const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
  const decl = ValEcho.config["Val:echoOrbChoice"];
  assert.ok(decl.label);
  assert.equal(Number("default" in decl) + Number("defaultText" in decl), 1);
  assert.deepEqual(validateDeclaration("Val:echoOrbChoice", decl), []);

  const enabled = ValEcho._test.isChoiceEnabled;
  assert.equal(enabled({ getPluginConfig: (k) => k === "Val:echoBosses" ? true : undefined }), false);
  assert.equal(enabled({ getPluginConfig: () => true }), true);
  assert.equal(enabled({ getPluginConfig: (k) => k === "Val:echoBosses" }), false);

  const seen = [];
  rightClick(s.player);
  for (let page = 0; page < 3; page++) {
    const pending = Prompt.getPending(s.player);
    assert.ok(pending);
    assert.ok(pending.options.length <= 5);
    seen.push(...pending.options.filter((o) => Object.values(BOSSES).includes(o)));
    if (page < 2) pick(s.player, "More Echo fights...");
  }
  assert.deepEqual(seen.sort(), Object.values(BOSSES).sort());
  pick(s.player, "Back to first page.");
  assert.ok(Prompt.getPending(s.player).options.includes(BOSSES["king-black-dragon"]));
  pick(s.player, "Cancel");
  assert.equal(s.player.getInventory().getAmount(ORB), 1);
  assert.equal(Sessions.sessions.has(s.player), false);

  choice = false;
  try {
    rightClick(s.player);
    assert.equal(Prompt.getPending(s.player), null);
    assert.equal(s.player.getInventory().getAmount(ORB), 1);
  } finally { choice = true; }
});

for (const boss of Object.keys(BOSSES)) {
  test("Confirming the entrance prompt starts " + boss + " with the player's only Echo orb", { timeout: 60000 }, async (t) => {
    const at = boss === "cerberus" ? [1309, 1269, 0]
      : boss === "king-black-dragon" ? [2271, 4680, 0] : [3089, 3502, 0];
    const location = boss === "king-black-dragon" ? [3067, 10253, 0] : at;
    const s = await make(t, { at: location });
    let normal = false;
    const entry = { player: s.player, boss, enter: () => { normal = true; }, handled: false };
    PM.emitCustomEvent("echo-boss:entry", entry);
    assert.equal(entry.handled, true);
    pick(s.player, "Yes, use 1 Echo orb.");
    await waitForFight(s, boss);
    assert.equal(normal, false);
  });

  test("Right-clicking the Echo orb starts " + boss + " directly", { timeout: 60000 }, async (t) => {
    const s = await make(t);
    choose(s.player, boss);
    await waitForFight(s, boss);
  });
}

test("Entrance prompt preserves declining, and unavailable fights keep the orb", async (t) => {
  const s = await make(t, { quests: false, slayer: 1 });
  let normal = 0;
  PM.emitCustomEvent("echo-boss:entry", { player: s.player, boss: "kalphite-queen", enter: () => { normal++; }, handled: false });
  pick(s.player, "No, fight normal boss.");
  assert.equal(normal, 1);
  assert.equal(s.player.getInventory().getAmount(ORB), 1);

  choose(s.player, "cerberus");
  assert.equal(Sessions.sessions.has(s.player), false);
  assert.equal(s.player.getInventory().getAmount(ORB), 1);
  assert.ok(s.messages.some((m) => m.includes("Slayer")));

  rightClick(s.player);
  s.player.getInventory().delete(ORB, 1);
  pick(s.player, BOSSES["king-black-dragon"]);
  assert.equal(Sessions.sessions.has(s.player), false);
  assert.equal(s.player.getPrivateArea() ?? null, null);
});
