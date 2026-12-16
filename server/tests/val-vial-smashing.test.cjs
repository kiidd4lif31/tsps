// Run after `yarn build`: node --test tests/val-vial-smashing.test.cjs
// Val's world: vial smashing (auto_smash_vials, varbit 5668) is on for every player by default, with no Barcrawl
// needed; the All Settings row (380) and the barbarian guard's Toggle-vials turn it off and on, and a player's
// choice is kept. The Barbarian Outpost gate opens without the crawl.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test, before, after } = require('node:test');
const { Server } = require('../dist/Server');
Server.installProductionPathResolver();
const { Player } = require('../dist/game/entity/impl/player/Player');
const { PlayerSession } = require('../dist/net/PlayerSession');
const { PluginManager } = require('../dist/plugins/PluginManager');
const { TaskManager } = require('../dist/game/task/TaskManager');
const { ItemIdentifiers: I } = require('../dist/util/ItemIdentifiers');
const { Item } = require('../dist/game/model/Item');
const { Location } = require('../dist/game/model/Location');

const AUTO_SMASH = 'alfred-grimhands-barcrawl:auto-smash';
const CHOSEN = 'alfred-grimhands-barcrawl:auto-smash-chosen';

before(async () => {
  await require('../dist/game/cache/CachePipeline').CachePipeline.initialize(process.cwd());
  PluginManager.loadFromDirectory(path.resolve(__dirname, '../plugins'));
});
after(() => PluginManager.emitServerShutdown({}));

let index = 1900;
function player(t, saved = {}) {
  const transport = { kind: 'test', remoteAddress: '127.0.0.1', isOpen: () => true,
    send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(transport));
  p.setUsername(`vialsmash${index}`);
  p.setIndex(index++);
  p.setRegistered(true);
  p.setLocation(new Location(2544, 3570, 0));
  t.mock.method(p, 'sendMessage', () => {});
  t.mock.method(p, 'performAnimation', () => {});
  for (const [key, value] of Object.entries(saved)) p.setAttribute(key, value);
  PluginManager.emitPlayerLogin({ player: p, username: p.getUsername() });
  t.after(() => { p.setRegistered(false); TaskManager.cancelTasks(p); });
  return p;
}

/** Drinks a one-dose potion from slot 0 and returns what is left in the slot (-1 when empty). */
function drinkLastDose(p) {
  p.getInventory().setItem(0, new Item(I.SUPER_ATTACK_1_, 1));
  const item = p.getInventory().getItems()[0];
  assert.equal(PluginManager.emitItemAction({ player: p, item, itemId: I.SUPER_ATTACK_1_, slot: 0, clickType: 1, handled: false }), true);
  const left = p.getInventory().getItems()[0];
  return left && left.getAmount() > 0 ? left.getId() : -1;
}

function clickRow(p) {
  const request = { player: p, settingId: 380, handled: false };
  PluginManager.emitCustomEvent('settings:setting-clicked', request);
  return request.handled;
}

test('a fresh player smashes vials by default, without the Barcrawl', (t) => {
  const p = player(t);
  assert.equal(p.getAttribute(AUTO_SMASH), true);
  assert.equal(p.getPacketSender().getVarbit(5668), 1);
  assert.equal(drinkLastDose(p), -1, 'the last dose leaves no vial');
});

test('turning it off in All Settings returns vials, and the choice is kept at the next login', (t) => {
  const p = player(t);
  assert.equal(clickRow(p), true);
  assert.equal(p.getPacketSender().getVarbit(5668), 0);
  assert.equal(drinkLastDose(p), I.VIAL, 'the last dose leaves its vial');
  const again = player(t, { [AUTO_SMASH]: p.getAttribute(AUTO_SMASH), [CHOSEN]: p.getAttribute(CHOSEN) });
  assert.equal(again.getPacketSender().getVarbit(5668), 0, 'still off after a relog');
  assert.equal(drinkLastDose(again), I.VIAL);
  assert.equal(clickRow(again), true);
  const on = player(t, { [AUTO_SMASH]: again.getAttribute(AUTO_SMASH), [CHOSEN]: again.getAttribute(CHOSEN) });
  assert.equal(drinkLastDose(on), -1, 'turned back on, it smashes again after a relog');
});

test("the guard's Toggle-vials still switches it", (t) => {
  const p = player(t);
  PluginManager.emitCustomEvent('npc-dialogue:action', { player: p, action: 'barcrawl:auto-smash-off', stepId: 'barcrawl:auto-smash-off', handled: false });
  assert.equal(p.getPacketSender().getVarbit(5668), 0);
  assert.equal(drinkLastDose(p), I.VIAL);
});

test('the Barbarian Outpost gate lets a player in without the Barcrawl', (t) => {
  const p = player(t);
  const request = { player: p, objectId: 2115, location: new Location(2545, 3570, 0), handled: false };
  PluginManager.emitCustomEvent('door:toggle', request);
  assert.equal(request.handled, false, 'the crawl no longer blocks the gate');
});
