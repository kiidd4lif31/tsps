"use strict";
const assert = require("node:assert/strict");
const { test, afterEach } = require("node:test");

const Kbd = require("../plugins/bosses/KingBlackDragon.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
const { PluginManager } = require("../dist/plugins/PluginManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

afterEach(() => {
  PluginManager.getPluginConfig = origGetPluginConfig;
  Kbd._test.setEchoHooks({ scheduleTask: null, rng: () => Math.random() });
});

function makeLoc(x, y, z = 0) {
  return { x, y, z, getX() { return this.x; }, getY() { return this.y; }, getZ() { return this.z; } };
}

function makePlayer(name, loc = makeLoc(2270, 4695, 0)) {
  let pos = loc;
  let dmgTaken = 0;
  let prayersDeactivated = false;
  const msgs = [];
  return {
    username: name,
    messages: msgs,
    getDmgTaken: () => dmgTaken,
    prayersOff: () => prayersDeactivated,
    isDying: () => false,
    getHitpoints: () => 99,
    getLocation: () => pos,
    moveTo: (l) => { pos = l; },
    decrementHealth: (d) => { dmgTaken += d; },
    deactivatePrayers: () => { prayersDeactivated = true; },
    getPacketSender: () => ({ sendGraphic() {}, sendSoundEffect() {} }),
    performGraphic: () => {},
    sendMessage: (m) => msgs.push(String(m)),
  };
}

test("Val:echoKbd config declaration passes with zero warnings and switch defaults OFF under node --test", () => {
  const decl = Kbd.config[Kbd.ECHO_KBD_SWITCH];
  assert.ok(decl);
  assert.deepEqual(validateDeclaration(Kbd.ECHO_KBD_SWITCH, decl), []);

  PluginManager.getPluginConfig = () => undefined;
  assert.equal(Kbd.isEchoKbdEnabled(), false);

  PluginManager.getPluginConfig = (k) => (k === Kbd.ECHO_KBD_SWITCH ? true : undefined);
  assert.equal(Kbd.isEchoKbdEnabled(), true);
});

test("Echo KBD has all 4 dodgeable ground breaths + prayer-disabling pink breath", () => {
  PluginManager.getPluginConfig = (k) => (k === Kbd.ECHO_KBD_SWITCH ? true : undefined);
  const ids = Kbd.ECHO_SPECIAL_BREATHS.map((b) => b.id);
  assert.deepEqual(ids, ["explosive", "shocking", "icy", "toxic", "pink"]);

  const pStay = makePlayer("Stay", makeLoc(2270, 4695, 0));
  const pDodge = makePlayer("Dodge", makeLoc(2274, 4695, 0));
  const session = { player: pStay, players: [pStay, pDodge], ended: false };
  const npc = { performAnimation() {} };
  const scheduled = [];
  Kbd._test.setEchoHooks({ scheduleTask: (_t, fn) => scheduled.push(fn), rng: () => 0.5 });

  // Explosive ground breath: pDodge moves off marked tile, pStay gets hit
  const explosive = Kbd.ECHO_SPECIAL_BREATHS[0];
  const res = Kbd._test.triggerEchoKbdSpecial(session, npc, pStay, explosive);
  assert.equal(res.kind, "tile_aoe");
  pDodge.moveTo(makeLoc(2285, 4710, 0));
  scheduled[0]();
  assert.ok(pStay.getDmgTaken() > 0, "standing on explosive breath takes damage");
  assert.equal(pDodge.getDmgTaken(), 0, "dodging explosive breath takes 0 damage");

  // Pink prayer-disabling breath disables prayers and deals damage
  const pink = Kbd.ECHO_SPECIAL_BREATHS[4];
  Kbd._test.triggerEchoKbdSpecial(session, npc, pDodge, pink);
  assert.equal(pDodge.prayersOff(), true, "pink breath disables prayers");
  assert.ok(pDodge.getDmgTaken() > 0);
});

test("Echo KBD 50% HP phase grants invulnerability shield, spawns 4 Echo black dragons, and shatters shield when all 4 die", () => {
  PluginManager.getPluginConfig = (k) => (k === Kbd.ECHO_KBD_SWITCH ? true : undefined);
  const p = makePlayer("Val");
  const spawnedAdds = [];
  Kbd._test.setApi({
    core: { NpcIdentifiers: { BLACK_DRAGON: 252 } },
    spawnNpc: (opts) => {
      const add = { ...opts, setMaxHitpoints() {}, setHitpoints() {}, getCombat: () => ({ attack() {}, reset() {} }) };
      spawnedAdds.push(add);
      return add;
    },
  });

  const session = { player: p, players: [p], ended: false, area: { add() {}, remove() {} } };
  const bossNpc = { __kbdEchoSession: session, getHitpoints: () => 310, getMaxHitpoints: () => 600 };

  // Hit pushing Echo KBD <= 50% triggers shield & spawns 4 Echo black dragons
  let hitDmg = 20;
  Kbd._test.onEchoKbdHitModify({ player: p, target: bossNpc, hit: { getTotalDamage: () => hitDmg, setTotalDamage: (d) => { hitDmg = d; } } });
  assert.equal(session.halfHpTriggered, true);
  assert.equal(session.shieldActive, true);
  assert.equal(spawnedAdds.length, 4, "4 Echo black dragons summoned");
  assert.equal(session.addsRemaining, 4);

  // While shielded, incoming damage on Echo KBD is reduced to 0
  hitDmg = 45;
  Kbd._test.onEchoKbdHitModify({ player: p, target: bossNpc, hit: { getTotalDamage: () => hitDmg, setTotalDamage: (d) => { hitDmg = d; } } });
  assert.equal(hitDmg, 0, "Echo KBD is invulnerable while shield is active");

  // Kill all 4 adds -> shield shatters
  for (let i = 0; i < 3; i++) {
    Kbd._test.echoDeath({ npc: spawnedAdds[i] });
    assert.equal(session.shieldActive, true);
  }
  Kbd._test.echoDeath({ npc: spawnedAdds[3] });
  assert.equal(session.shieldActive, false, "shield shatters when all 4 adds die");
});
