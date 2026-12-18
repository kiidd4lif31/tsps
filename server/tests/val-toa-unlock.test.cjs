// Run after a build: node --test tests/val-toa-unlock.test.cjs
// Val: Tombs of Amascut without Beneath Cursed Sands (plugins/areas/ValToaUnlock.plugin.js, switch "Val:toaUnlocked").
// The Necropolis pyramid entry (44596 at 3357,2711) shows "Blocked Entry" until Beneath Cursed Sands is complete.
// Switch off (default under node --test): the blocked entry still answers as Beneath Cursed Sands does.
// Switch on: a player with no quests sees "Entry", walks down into the ToA lobby, makes a party at the Grouping
// Obelisk and enters the raid.
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const h = require("./quest-capture-harness.cjs");

const Val = require("../plugins/areas/ValToaUnlock.plugin.js");
const SWITCH = Val._test.SWITCH;
const ENTRANCE = 44596;
const OPEN_VARBIT = 13837;
const STAGE_ATTRIBUTE = "quest.beneath_cursed_sands.stage";
const TELEPORT_LANDING = [3357, 2713, 0];

const PM = h.PM;
const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };
let core, C, Parties, Shared, ObjectDefinition;

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  h.key = "beneath_cursed_sands";
  await h.setup([[3357, 2711], [3357, 2713], [3358, 9117]]);
  core = h.core;
  C = require("../plugins/quests/beneathcursedsands/Common.BeneathCursedSands");
  Parties = require("../plugins/minigames/toa/Parties.TombsOfAmascut");
  Shared = require("../plugins/minigames/toa/Shared.TombsOfAmascut");
  ObjectDefinition = core.ObjectDefinition;
});
after(() => { PM.getPluginConfig = realGetPluginConfig; h.teardown(); });

const settle = () => new Promise((resolve) => setImmediate(resolve));
const tile = (f) => { const l = f.player.getLocation(); return [l.getX(), l.getY(), l.getZ()]; };
const openVarbit = (f) => f.player.getPacketSender().getVarbit(OPEN_VARBIT);
const shownEntry = (f) => ObjectDefinition.forPlayer(ENTRANCE, f.player);

/** A player with no quests at all, standing where ::teleports "Tombs of Amascut" lands. */
async function freshPlayer(t, { stage = 0, at = TELEPORT_LANDING } = {}) {
  const f = h.actor(t, { stage, at, done: [] });
  PM.emitPlayerLogin({ player: f.player, username: f.player.getUsername() });
  await settle();
  h.tick(f);
  return f;
}

async function clickUntil(f, id, at, done, ticks = 20) {
  await h.dispatch(f, { type: "object_option", id, x: at[0], y: at[1], clickType: 1 });
  for (let i = 0; i < ticks && !done(); i++) h.tick(f);
}

test("the switch is off under node --test unless world.json sets it", () => {
  setSwitch(undefined);
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(Val._test.isEnabled(), false);
  setSwitch(true);
  assert.equal(Val._test.isEnabled(), true);
  setSwitch(false);
  assert.equal(Val._test.isEnabled(), false);
  setSwitch(undefined);
});

test("switch off: a 0-quest player still finds the Blocked Entry, and inspecting it plays Beneath Cursed Sands", async (t) => {
  setSwitch(undefined);
  const f = await freshPlayer(t);
  assert.equal(openVarbit(f), 0);
  assert.equal(shownEntry(f).getName(), "Blocked Entry");
  await h.clickObject(f, ENTRANCE, [3357, 2711]);
  for (let i = 0; i < 6; i++) h.tick(f);
  assert.deepEqual(tile(f), TELEPORT_LANDING, "not taken into the lobby");
  assert.ok(h.shown(f) || f.calls.some((c) => c.name === "sendInterface"), "the blocked-entry box/dialogue is shown");
  assert.equal(h.stage(f), 0);
});

test("switch on: a 0-quest player sees Entry, enters the lobby, makes a party and starts the raid", async (t) => {
  setSwitch(true);
  try {
    const f = await freshPlayer(t);
    assert.equal(h.stage(f), 0, "no Beneath Cursed Sands progress");
    assert.equal(openVarbit(f), 1, "the entry is shown open after login");
    const entry = shownEntry(f);
    assert.equal(entry.getName(), "Entry");
    assert.equal(entry.getInteractions()[0], "Enter");

    await clickUntil(f, ENTRANCE, [3357, 2711], () => Shared.inLobby(f.player.getLocation()));
    assert.equal(Shared.inLobby(f.player.getLocation()), true, "down in the ToA lobby: " + tile(f));
    assert.equal(h.stage(f), 0, "quest progress untouched");
    assert.equal(f.player.getAttribute(STAGE_ATTRIBUTE) ?? 0, 0);
    assert.equal(h.shown(f), null, "no quest dialogue");

    // Grouping Obelisk (46068): Inspect opens the party board (772); Make party.
    await h.dispatch(f, { type: "object_option", id: 46068, x: 3358, y: 9119, clickType: 1 });
    for (let i = 0; i < 5; i++) h.tick(f);
    await h.dispatch(f, { type: "widget_action", widgetId: (772 << 16) | 1, groupId: 772, childId: 1, slot: 1, buttonNum: 1, itemId: -1 });
    for (let i = 0; i < 3; i++) h.tick(f);
    const party = Parties.currentParty(f.player);
    assert.ok(party, "a raid party was made: " + JSON.stringify(f.messages.slice(-5)));
    assert.equal(party.isLeader(f.player), true);

    // The lobby's raid Entry (46089 at 3357,9112): the warning, then Yes.
    f.player.moveTo(new core.Location(3358, 9113, 0));
    await h.dispatch(f, { type: "object_option", id: 46089, x: 3357, y: 9112, clickType: 1 });
    for (let i = 0; i < 8 && !h.shown(f); i++) h.tick(f);
    const menu = h.shown(f);
    assert.ok(menu, "the entry asks or warns: " + JSON.stringify(f.messages.slice(-5)));
    if (menu.who === "menu") await h.choose(f, menu.text.split("|").find((o) => /^Yes/.test(o)));
    else { await h.continueLine(f); const m2 = h.shown(f); if (m2?.who === "menu") await h.choose(f, m2.text.split("|").find((o) => /^Yes/.test(o))); }
    for (let i = 0; i < 15 && Shared.inLobby(f.player.getLocation()); i++) h.tick(f);
    assert.equal(Shared.inTombs(f.player.getLocation()), true, "inside the raid: " + tile(f));
    assert.equal(h.stage(f), 0);
  } finally {
    setSwitch(undefined);
  }
});

test("switch on: a player part-way through Beneath Cursed Sands can enter too, and keeps their stage", async (t) => {
  setSwitch(true);
  try {
    const f = await freshPlayer(t, { stage: C.STAGE.NECROPOLIS });
    assert.equal(openVarbit(f), 1);
    await clickUntil(f, ENTRANCE, [3357, 2711], () => Shared.inLobby(f.player.getLocation()));
    assert.equal(Shared.inLobby(f.player.getLocation()), true, "down in the ToA lobby: " + tile(f));
    assert.equal(h.stage(f), C.STAGE.NECROPOLIS, "stage kept");
  } finally {
    setSwitch(undefined);
  }
});

test("switch on: a player who finished Beneath Cursed Sands still enters as before", async (t) => {
  setSwitch(true);
  try {
    const f = await freshPlayer(t, { stage: C.STAGE.COMPLETE });
    assert.equal(openVarbit(f), 1);
    await clickUntil(f, ENTRANCE, [3357, 2711], () => Shared.inLobby(f.player.getLocation()));
    assert.equal(Shared.inLobby(f.player.getLocation()), true, "down in the ToA lobby: " + tile(f));
  } finally {
    setSwitch(undefined);
  }
});
