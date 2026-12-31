"use strict";
// Run after build: node --test tests/val-boss-rush-choice-window.test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");

const BossRush = require("../plugins/world/ValBossRush.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const CHANNEL = "val-boss-rush-choice";

class FakeContainer {
  constructor() { this.slots = []; }
  getFreeSlots() { return 28 - this.slots.length; }
  getAmount() { return 0; }
  containsNumber() { return false; }
  add() {}
  addItem() {}
  refreshItems() {}
}

function makeFakePlayer(name, { reachable = true } = {}) {
  const attrs = {};
  let location = { x: BossRush && 3327, y: 4755, z: 0, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
  const messages = [];
  const packets = [];
  const player = {
    username: name,
    messages,
    packets,
    isPlayer: () => true,
    isRegistered: () => true,
    getUsername: () => name,
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    getAllAttributes: () => ({ ...attrs }),
    getInventory: () => new FakeContainer(),
    getEquipment: () => new FakeContainer(),
    getBank: () => new FakeContainer(),
    sendMessage: (m) => messages.push(String(m)),
    moveTo: (loc) => { location = loc; },
    setLocation: (loc) => { location = loc; },
    getLocation: () => location,
    isDying: () => false,
    isDyingReturn: () => false,
    isDyingFunction: () => false,
    getHitpoints: () => 99,
    setPoisonDamage: () => {},
    setVenomDamage: () => {},
    setSkullTimer: () => {},
    setRunEnergy: () => {},
    setSpecialPercentage: () => {},
    resetAttributes: () => {},
    setUntargetable: () => {},
    getWildernessLevel: () => 0,
    getPrivateArea: () => null,
    getCombat: () => ({ inCombat: () => false, reset: () => {} }),
    getMovementQueue: () => ({ setBlockMovement: () => {} }),
    getSkillManager: () => ({ getMaxLevel: () => 99, getCurrentLevel: () => 99, setCurrentLevel: () => {} }),
    getPacketSender: () => ({ sendPlayerOption: () => {}, sendVarbit: () => {}, sendInterface: () => {}, sendString: () => {} }),
  };
  if (reachable) player._onBossRushChoicePacket = (payload) => packets.push(payload);
  return player;
}

function makeFakeApi(onlinePlayers) {
  const customEvents = new Map();
  const prompts = [];
  return {
    prompts,
    core: {
      Skill: { HITPOINTS: "HP", PRAYER: "PRAYER" },
      PlayerRights: { NONE: 0, ADMINISTRATOR: 3 },
      Location: class { constructor(x, y, z = 0) { this.x = x; this.y = y; this.z = z; } getX() { return this.x; } getY() { return this.y; } getZ() { return this.z; } clone() { return new this.constructor(this.x, this.y, this.z); } },
      World: {
        getPlayers: () => onlinePlayers,
        getPlayerByName: (n) => onlinePlayers.find((p) => p.username.toLowerCase() === String(n).toLowerCase()) ?? null,
        getRemoveNPCQueue: () => [],
      },
      ItemDefinition: { forId: () => ({ isStackable: () => true }) },
    },
    persistAttribute: () => {},
    registerCommand: () => {},
    registerNpcCombatMethodProvider: () => {},
    onCustomEvent: (name, fn) => {
      if (!customEvents.has(name)) customEvents.set(name, []);
      customEvents.get(name).push(fn);
    },
    emit: (name, payload) => { for (const fn of customEvents.get(name) ?? []) fn(payload); },
    sendMultiChatboxPrompt: (player, title, ...rest) => { prompts.push({ player, title, rest }); return true; },
  };
}

function areaFactory() {
  let seq = 0;
  return (run) => {
    const id = ++seq;
    const baseX = 8192 + id * 224;
    return {
      id, run,
      isDestroyed: () => false,
      playerSpawnTile: () => ({ getX: () => baseX + 36, getY: () => 1608, getZ: () => 0 }),
      bossSpawnTile: () => ({ getX: () => baseX + 36, getY: () => 1620, getZ: () => 0 }),
      ropeTile: () => ({ getX: () => baseX + 37, getY: () => 1609, getZ: () => 0 }),
      add: () => {}, remove: () => {}, destroy: () => {},
    };
  };
}

function npcSpawner(spawned) {
  return ({ id, bossInfo }) => {
    let hp = bossInfo.scaledHp;
    const npc = {
      id,
      getId: () => id,
      setMaxHitpoints: () => {}, getMaxHitpoints: () => hp,
      setHitpoints: (v) => { hp = v; }, getHitpoints: () => hp,
      setFlag: () => {}, hasFlag: () => false, setArea: () => {}, getTarget: () => null,
      getCombat: () => ({ attack: () => {}, reset: () => {} }),
    };
    spawned.push(npc);
    return npc;
  };
}

function setup(players) {
  const fakeApi = makeFakeApi(players);
  const spawned = [];
  BossRush._test.attach(fakeApi);
  BossRush._test.setRng(() => 0);
  BossRush._test.setHooks({ spawnObject: () => {}, createArea: areaFactory(), spawnNpc: npcSpawner(spawned) });
  return { fakeApi, spawned };
}

function enableWindow() {
  PluginManager.getPluginConfig = (k) =>
    (k === BossRush.SWITCH || k === BossRush.MODIFIER_SWITCH || k === BossRush.CHOICE_WINDOW_SWITCH ? true : undefined);
}

function clearToWave2Offer(players, spawned) {
  const [leader] = players;
  for (const p of players.slice(1)) {
    BossRush.inviteToParty(leader, p);
    BossRush.acceptInvite(p);
  }
  const { run } = BossRush.startRun(leader, { hardMode: false });
  BossRush._test.onBossKilled(run, spawned[0]);
  for (const p of players) BossRush.continueNextWave(p);
  BossRush._test.onBossKilled(run, spawned[1]);
  return run;
}

const modifierPrompts = (api, player) =>
  api.prompts.filter((pr) => pr.player === player && /Pick a Boss Rush Upgrade/.test(pr.title));
const ofType = (player, type) => player.packets.filter((p) => p.type === type);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const origGetPluginConfig = PluginManager.getPluginConfig;
beforeEach(() => {
  BossRush._test.resetState();
  BossRush._test.setDbPath(path.join(os.tmpdir(), "nonexistent-boss-rush-db-" + Date.now() + ".sqlite"));
});
afterEach(() => {
  BossRush._test.resetState();
  PluginManager.getPluginConfig = origGetPluginConfig;
});

test("choice window switch: valid declaration, OFF under node --test when unset, explicit boolean wins", () => {
  const decl = BossRush.config[BossRush.CHOICE_WINDOW_SWITCH];
  assert.ok(decl, "config declaration exists");
  assert.deepEqual(validateDeclaration(BossRush.CHOICE_WINDOW_SWITCH, decl), []);
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH || k === BossRush.MODIFIER_SWITCH ? true : undefined);
  assert.equal(BossRush.isChoiceWindowEnabled(), false, "OFF under node --test when unset");
  PluginManager.getPluginConfig = (k) => (k === BossRush.SWITCH || k === BossRush.MODIFIER_SWITCH || k === BossRush.CHOICE_WINDOW_SWITCH ? true : undefined);
  assert.equal(BossRush.isChoiceWindowEnabled(), true, "explicit true wins");
  PluginManager.getPluginConfig = (k) => (k === BossRush.CHOICE_WINDOW_SWITCH ? false : true);
  assert.equal(BossRush.isChoiceWindowEnabled(), false, "explicit false wins");
  assert.equal(BossRush.CHOICE_WINDOW_CHANNEL, CHANNEL);
});

test("solo: window opens instead of the modifier chatbox prompt, client pick is validated and closes the window", () => {
  enableWindow();
  const p = makeFakePlayer("SoloWin");
  const { fakeApi, spawned } = setup([p]);
  const run = clearToWave2Offer([p], spawned);
  assert.ok(run.modifierOffer, "offer opened after wave 2");
  const opens = ofType(p, "open");
  assert.equal(opens.length, 1, "one window open sent");
  const open = opens[0];
  assert.equal(open.choices.length, 3);
  assert.equal(open.choices[2].kind, "challenge");
  assert.ok(open.choices.every((c) => c.name && c.desc && c.icon), "cards carry name, description, icon");
  assert.ok(!/\[CHALLENGE\]/.test(open.choices[2].name), "challenge tag stripped from card name");
  assert.equal(open.wave, 2);
  assert.equal(open.nextWave, 3);
  assert.equal(open.timeoutMs, BossRush.MODIFIER_TIMEOUT_MS);
  assert.ok(open.remainingMs > 0 && open.remainingMs <= BossRush.MODIFIER_TIMEOUT_MS);
  assert.equal(open.group, false);
  assert.equal(modifierPrompts(fakeApi, p).length, 0, "no modifier chatbox prompt when the window opens");
  assert.ok(fakeApi.prompts.some((pr) => pr.player === p && /Wave 2 Cleared/.test(pr.title)), "intermission prompt still shown");
  const offerId = open.offerId;
  BossRush._test.onChoiceWindowMessage({ player: p, channel: CHANNEL, data: { action: "ack", offerId } });

  // Invalid picks are rejected and do not resolve the offer.
  for (const bad of [0, 4, 1.5, "abc", null]) {
    BossRush._test.onChoiceWindowMessage({ player: p, channel: CHANNEL, data: { action: "pick", offerId, option: bad } });
  }
  assert.ok(run.modifierOffer && !run.modifierOffer.resolved, "invalid options ignored");
  // Stale offer id is rejected.
  BossRush._test.onChoiceWindowMessage({ player: p, channel: CHANNEL, data: { action: "pick", offerId: offerId + 999, option: 1 } });
  assert.ok(run.modifierOffer && !run.modifierOffer.resolved, "stale offer id ignored");
  // A player outside the run cannot pick.
  const outsider = makeFakePlayer("Outsider");
  BossRush._test.onChoiceWindowMessage({ player: outsider, channel: CHANNEL, data: { action: "pick", offerId, option: 1 } });
  assert.ok(run.modifierOffer && !run.modifierOffer.resolved, "outsider pick ignored");

  const chosenId = run.modifierOffer.choices[1].id;
  BossRush._test.onChoiceWindowMessage({ player: p, channel: CHANNEL, data: { action: "pick", offerId, option: 2 } });
  assert.equal(run.modifierOffer === null, true, "valid pick resolves solo offer");
  assert.equal(BossRush.hasUpgrade(run, chosenId), true);
  assert.equal(ofType(p, "close").at(-1)?.reason, "resolved", "window closed after pick");
});

test("::bossrush pick still works while the window is open and closes it", () => {
  enableWindow();
  const p = makeFakePlayer("CmdPick");
  const { spawned } = setup([p]);
  const run = clearToWave2Offer([p], spawned);
  assert.equal(ofType(p, "open").length, 1);
  BossRush._test.handleCommand({ player: p, parts: ["bossrush", "pick", "1"] });
  assert.equal(run.modifierOffer === null, true);
  assert.equal(ofType(p, "close").length, 1);
});

test("group: votes and who picked are broadcast, window closes for everyone when resolved", () => {
  enableWindow();
  const p1 = makeFakePlayer("GrpA");
  const p2 = makeFakePlayer("GrpB");
  const { spawned } = setup([p1, p2]);
  const run = clearToWave2Offer([p1, p2], spawned);
  const open = ofType(p1, "open")[0];
  assert.ok(open && ofType(p2, "open").length === 1);
  assert.equal(open.group, true);
  assert.equal(open.partySize, 2);

  BossRush.pickModifier(p1, 3);
  const upd = ofType(p2, "update").at(-1);
  assert.ok(upd, "partner gets vote update");
  assert.equal(upd.choices[2].votes, 1);
  assert.deepEqual(upd.players.map((x) => x.pick).sort(), [0, 3]);
  assert.equal(ofType(p1, "update").at(-1).yourPick, 3);
  assert.equal(ofType(p1, "close").length, 0, "stays open while waiting for partner");

  BossRush.pickModifier(p2, 3);
  assert.equal(run.modifierOffer === null, true);
  assert.equal(ofType(p1, "close").length, 1);
  assert.equal(ofType(p2, "close").length, 1);
});

test("timeout resolves the offer and closes the window", async () => {
  enableWindow();
  const p = makeFakePlayer("TimeoutWin");
  const { spawned } = setup([p]);
  const run = clearToWave2Offer([p], spawned);
  assert.ok(run.modifierOffer);
  run.modifierOffer.expiresAt = Date.now();
  BossRush.resolveModifierOffer(run, { timedOut: true });
  assert.equal(run.modifierOffer === null, true);
  assert.equal(ofType(p, "close").at(-1).reason, "resolved");
});

test("leaving closes the leaver's window and updates the partner", () => {
  enableWindow();
  const p1 = makeFakePlayer("LeaveA");
  const p2 = makeFakePlayer("LeaveB");
  const { spawned } = setup([p1, p2]);
  const run = clearToWave2Offer([p1, p2], spawned);
  assert.ok(run.modifierOffer);
  BossRush._test.handleCommand({ player: p2, parts: ["bossrush", "leave"] });
  // Leaving mid-intermission may prompt; force exit if still in run.
  if (run.players.includes(p2)) {
    BossRush._test.handleCommand({ player: p2, parts: ["bossrush", "leave"] });
  }
  assert.equal(run.players.includes(p2), false, "p2 left the run");
  assert.equal(ofType(p2, "close").length >= 1, true, "leaver window closed");
  assert.ok(ofType(p1, "update").length >= 1 || ofType(p1, "close").length >= 1, "partner window updated or closed");
});

test("falls back to the chatbox prompt when the window cannot be sent", () => {
  enableWindow();
  const p = makeFakePlayer("NoClient", { reachable: false });
  const { fakeApi, spawned } = setup([p]);
  clearToWave2Offer([p], spawned);
  assert.equal(modifierPrompts(fakeApi, p).length, 1, "chat prompt shown as fallback");
});

test("falls back to the chatbox prompt when the client never confirms the window", async () => {
  enableWindow();
  const p = makeFakePlayer("OldClient");
  const { fakeApi, spawned } = setup([p]);
  const run = clearToWave2Offer([p], spawned);
  assert.equal(ofType(p, "open").length, 1);
  assert.equal(modifierPrompts(fakeApi, p).length, 0);
  await sleep(2800);
  assert.ok(run.modifierOffer, "offer still open");
  assert.equal(modifierPrompts(fakeApi, p).length, 1, "chat prompt after missing ack");
});

test("window switch off keeps the original chatbox prompt", () => {
  PluginManager.getPluginConfig = (k) => {
    if (k === BossRush.SWITCH || k === BossRush.MODIFIER_SWITCH) return true;
    if (k === BossRush.CHOICE_WINDOW_SWITCH) return false;
    return undefined;
  };
  const p = makeFakePlayer("SwitchOff");
  const { fakeApi, spawned } = setup([p]);
  clearToWave2Offer([p], spawned);
  assert.equal(p.packets.length, 0);
  assert.equal(modifierPrompts(fakeApi, p).length, 1);
});
