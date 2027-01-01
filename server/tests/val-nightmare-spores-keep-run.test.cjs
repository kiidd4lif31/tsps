"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
const { Player } = require("../dist/game/entity/impl/player/Player");

let core, PM, original;
let serial = 0;
let enabled = true;

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === "Val:nightmareSporesKeepRun") return enabled;
    if (key === "Val:nightmareImpactTiming") return true;
    if (key === "Val:nightmareFightFixes") return true;
    if (key === "Val:phosaniShield200") return true;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

async function setup(t, phosani) {
  const s = await scenario(t, {
    at: phosani ? [3808, 9779, 1] : [3808, 9756, 1],
    name: "KeepRun" + (++serial),
    skills: { hitpoints: 99 },
  });
  const p = s.player;
  p.setPlayerBot(false);
  p.setAttribute(Player.INFINITE_HEALTH_ATTRIBUTE, true);
  for (const k of [Common.SHURA_INTRO_ATTRIBUTE, Common.PHOSANI_INTRO_ATTRIBUTE, Common.SKIP_WARNING_ATTRIBUTE, Common.PHOSANI_SKIP_WARNING_ATTRIBUTE]) p.setAttribute(k, true);
  t.after(() => {
    const d = Dream.dreamOf(p);
    if (d) { d.removePlayer(p); p.setArea(null); if (!d.ended) d.end(); }
    p.setPlayerBot(true);
  });
  if (phosani) Dream.drinkFromPool(p);
  else {
    const npc = core.NPC.create(9460, new core.Location(3806, 9757, 1));
    PM.emitNpcInteraction({ player: p, npc, npcId: 9460, npcIndex: npc.getIndex(), clickType: 1, handled: false });
  }
  await s.ticks(6);
  const d = Dream.dreamOf(p);
  assert.ok(d);
  const f = d.fight;
  f.events = [];
  f.awaken(false);
  for (let i = 0; i < 10; i++) { f.nextAttackTick = Infinity; await s.ticks(1); }
  Specials.interrupt(f);
  f.boss.moveTo(d.tile(Common.data.arena.centre));
  f.boss.getMovementQueue().setBlockMovement(true).reset();
  return { s, p, d, f };
}


const Spores = require("../plugins/bosses/nightmare/Spores.Nightmare");
const { ClientConnection } = require("../dist/net/NetworkBuilder");

for (const phosani of [false, true]) {
  const name = phosani ? "Phosani" : "Nightmare";

  async function start(t, on, running = true) {
    const x = await setup(t, phosani);
    enabled = on;
    const { f, p, d, s } = x;
    const runConfigs = [];
    const messages = [];
    const yawns = [];
    const sender = p.getPacketSender();
    const sendConfig = sender.sendConfig;
    t.mock.method(sender, "sendConfig", function (id, value, ...rest) {
      if (id === 173) runConfigs.push(value);
      return sendConfig.call(this, id, value, ...rest);
    });
    const sendMessage = p.sendMessage;
    t.mock.method(p, "sendMessage", function (message, ...rest) {
      messages.push(message);
      return sendMessage.call(this, message, ...rest);
    });
    const forceChat = p.forceChat;
    t.mock.method(p, "forceChat", function (message, ...rest) {
      if (message === Common.data.spores.yawn) yawns.push(f.tick);
      return forceChat.call(this, message, ...rest);
    });
    p.setRunEnergy(100);
    p.setRunning(running);
    const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
    const connection = new ClientConnection(channel);
    connection.player = p;
    const toggle = async (value) => {
      await connection.dispatch([{ type: "varp_transmit", varpId: 173, value: value ? 1 : 0 }]);
      connection.processTurnPackets();
    };
    const tick = async () => {
      f.nextAttackTick = Infinity;
      await s.ticks(1);
    };

    const arena = Common.data.arena;
    p.moveTo(d.tile([arena.minX, arena.minY]));
    await tick();
    Spores.start(f);
    for (let i = 0; i < 6; i++) await tick();
    assert.ok(f.spores?.armed);
    assert.equal(f.drowsy.has(p), false);

    // Spores infect through the tile occupied on the previous check.
    f.spores.previousTiles.set(p, f.spores.locs[0].__sporeTile);
    Spores.processPlayer(f, p);
    Spores.clear(f);
    await tick();
    assert.ok(f.drowsy.has(p), "spore infected the player");
    return { ...x, runConfigs, messages, yawns, toggle, tick };
  }

  test(name + ": running player infected by spores keeps running and other drowsy effects", async (t) => {
    const x = await start(t, true);
    const { f, p, d } = x;
    assert.equal(p.isRunningReturn(), true);
    assert.equal(x.messages.includes(Common.data.spores.infected), true);

    p.moveTo(d.tile([3867, 9944, Common.data.arena.plane]));
    await x.tick();
    const before = d.arenaTile(p.getLocation());
    p.getMovementQueue().addSteps(p.getLocation().transform(4, 0));
    await x.tick();
    const after = d.arenaTile(p.getLocation());
    assert.equal(Math.max(Math.abs(after[0] - before[0]), Math.abs(after[1] - before[1])), 2, "player runs two tiles in one tick");
    p.getMovementQueue().reset();

    const skills = p.getSkillManager();
    const prayer = core.Skill.PRAYER;
    skills.setCurrentLevel(prayer, 85, true);
    x.yawns.length = 0;
    Specials.makeDrowsy(f, p);
    assert.ok(x.messages.includes(Common.data.spores.reinfected));
    await x.tick();
    await x.tick();
    assert.equal(x.yawns.length, 1);
    const drained = skills.getCurrentLevel(prayer);
    if (phosani) {
      const { base, per } = Common.data.spores.phosaniPrayerDrain;
      assert.equal(drained, 85 - (base + Math.floor(85 / per)));
    } else {
      assert.equal(drained, 85);
    }

    const combat = p.getCombat();
    const originalDelay = combat.getAttackDelay();
    const extra = phosani ? 2 : 1;
    assert.equal(Specials.drowsyDelay(f, p), extra);
    PM.emitPlayerDealtDamage({ player: p, target: f.boss, hit: {} });
    assert.equal(combat.getAttackDelay(), originalDelay + extra);

    const until = f.drowsy.get(p).until;
    while (f.tick <= until) {
      await x.tick();
      assert.equal(p.isRunningReturn(), true);
    }
    assert.equal(f.drowsy.has(p), false);
    assert.equal(Specials.drowsyDelay(f, p), 0);
    assert.ok(x.messages.includes(Common.data.spores.worn));
    assert.equal(x.messages.includes(Common.data.spores.tooDrowsy), false);
    assert.equal(x.runConfigs.includes(0), false);
  });

  test(name + ": drowsy player can toggle run on and off", async (t) => {
    const x = await start(t, true, false);
    const { f, p } = x;
    assert.equal(p.isRunningReturn(), false, "a walking player is not forced to run");
    assert.deepEqual(x.runConfigs, []);

    await x.toggle(true);
    for (let i = 0; i < 3; i++) {
      await x.tick();
      assert.equal(p.isRunningReturn(), true);
    }
    await x.toggle(false);
    await x.tick();
    assert.equal(p.isRunningReturn(), false);
    await x.toggle(true);
    await x.tick();
    assert.equal(p.isRunningReturn(), true);
    assert.equal(f.drowsy.has(p), true);

    // Still running on the tick the infection wears off.
    f.drowsy.get(p).until = f.tick + 1;
    await x.tick();
    await x.tick();
    assert.equal(f.drowsy.has(p), false);
    assert.equal(p.isRunningReturn(), true);
    assert.equal(x.messages.includes(Common.data.spores.tooDrowsy), false);
  });

  test(name + ": disabled switch retains original drowsy running restriction", async (t) => {
    const x = await start(t, false);
    const { f, p } = x;
    assert.equal(p.isRunningReturn(), false);
    assert.ok(x.runConfigs.includes(0));
    await x.toggle(true);
    await x.tick();
    assert.equal(p.isRunningReturn(), false);
    assert.ok(x.messages.includes(Common.data.spores.tooDrowsy));
    assert.equal(f.drowsy.has(p), true);
  });
}

test("ValNightmareSporesKeepRun: default and explicit switch values", () => {
  const plugin = require("../plugins/bosses/ValNightmareSporesKeepRun.plugin.js");
  const context = process.env.NODE_TEST_CONTEXT;
  const argv = process.argv;
  let value;
  plugin.register({ getPluginConfig: () => value, onCustomEvent() {} });
  try {
    assert.equal(plugin.SWITCH, "Val:nightmareSporesKeepRun");
    assert.equal(plugin.isEnabled(), false);
    delete process.env.NODE_TEST_CONTEXT;
    process.argv = argv.filter((arg) => arg !== "--test");
    assert.equal(plugin.isEnabled(), true);
    value = false;
    assert.equal(plugin.isEnabled(), false);
    value = true;
    assert.equal(plugin.isEnabled(), true);
  } finally {
    process.argv = argv;
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
  const cfg = plugin.config[plugin.SWITCH];
  assert.ok(cfg.label);
  assert.equal(Number("default" in cfg) + Number("defaultText" in cfg), 1);
});
