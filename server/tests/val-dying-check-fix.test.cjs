"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Fix = require("../plugins/world/ValDyingCheckFix.plugin");
const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");

let core, PM, original;
let serial = 0;
let setting;

function load(rel, names) {
  const filename = path.resolve(__dirname, "..", "plugins", rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(fs.readFileSync(filename, "utf8") + "\nmodule.exports.__internal = { " + names.join(", ") + " };\n", filename);
  return { plugin: m.exports, ...m.exports.__internal };
}
let B, S, C, R, Q;

before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === Fix.SWITCH) return setting;
    if (typeof key === "string" && ["Val:bossRush", "Val:bossRushSignatures", "Val:slayerAutoAttack", "Val:teammateRevive"].includes(key)) return true;
    if ([Q?.plugin._test.SWITCH, C?.plugin.SWITCH, R?.plugin.SWITCH].includes(key) && key) return true;
    return original.call(this, key, fallback);
  };
  B = load("world/ValBossRush.plugin.js", ["canPlayerEnterArena", "startRun", "destroyRunInstance", "activeRunsByUser", "applySignatureDamage", "isBossAliveForSignature", "createBossCombatMethod", "handleSafeDeath", "exitPlayerFromRun"]);
  S = load("skills/ValSlayerAutoAttack.plugin.js", []);
  C = load("world/ValBossContracts.plugin.js", ["scheduleHazard"]);
  R = load("world/ValTeammateRevive.plugin.js", []);
  Q = load("world/ValBossRaidQuickReenter.plugin.js", []);
  B.plugin._test.attach({ core });
  S.plugin._test.attach({ core });
  C.plugin._test.attach({ core });
  R.plugin._test.attach({ core });
});
after(() => { PM.getPluginConfig = original; });

async function player(t, at = [3222, 3218, 0]) {
  const s = await scenario(t, { at, name: "Dying" + (++serial), skills: { hitpoints: 99 } });
  // The engine sets this boolean when a player dies and again when they respawn.
  s.player.isDying = false;
  s.player.dyingTestMessages = [];
  t.mock.method(s.player, "sendMessage", (m) => { s.player.dyingTestMessages.push(String(m)); });
  return s;
}

test("dying check switch is declared and defaults off under tests", () => {
  setting = undefined;
  assert.deepEqual(validateDeclaration(Fix.SWITCH, Fix.config[Fix.SWITCH]), []);
  assert.equal(Fix.isEnabled(), false);
  setting = true;
  assert.equal(Fix.isEnabled(), true);
  setting = false;
  assert.equal(Fix.isEnabled(), false);
});

test("real players and NPCs use the engine dying-state getters", async (t) => {
  const { player: p } = await player(t);
  const n = core.NPC.create(415, p.getLocation().clone());
  assert.equal(typeof p.isDying, "boolean");
  assert.notEqual(typeof n.isDying, "function");
  setting = false;
  assert.throws(() => B.canPlayerEnterArena(p), /isDying is not a function/);
  setting = true;
  assert.equal(Fix.dying(p), false);
  assert.equal(Fix.dying(n), false);
  p.isDying = true;
  n.setDying(true);
  t.after(() => { p.isDying = false; });
  assert.equal(Fix.dying(p), true);
  assert.equal(Fix.dying(n), true);
});

test("Boss Rush starts a real run, rejects dying players and advances after a boss kill", async (t) => {
  setting = true;
  const s = await player(t, [3327, 4755, 0]);
  const p = s.player;
  p.setPlayerBot(false);
  t.after(() => {
    const run = B.plugin.activeRunOf(p);
    if (run) B.destroyRunInstance(run);
    B.activeRunsByUser.clear();
    p.isDying = false;
    p.setPlayerBot(true);
  });
  p.isDying = true;
  const refused = B.startRun(p);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /cannot enter Boss Rush while dying/);
  p.isDying = false;
  B.plugin._test.setHooks({ spawnNpc: ({ id, x, y, z }) => core.NPC.create(id, new core.Location(x, y, z)) });
  t.after(() => B.plugin._test.setHooks({ spawnNpc: null }));
  const started = B.startRun(p);
  assert.equal(started.ok, true, started.reason);
  const run = B.plugin.activeRunOf(p);
  assert.ok(run);
  assert.ok(run.bossNpc);
  assert.equal(B.isBossAliveForSignature(run, run.bossNpc), true);
  B.plugin._test.onBossKilled(run, run.bossNpc);
  assert.equal(run.wavesCleared, 1);
});

for (const kind of ["prayer_check", "area"]) {
  test("Boss Rush " + kind + " signature attacks land and are cancelled for dying entities", async (t) => {
    setting = true;
    const { player: p } = await player(t);
    const n = core.NPC.create(415, p.getLocation().clone());
    n.setDying(false);
    const boss = B.plugin.WAVE_ROSTER.find((b) => (B.plugin.BOSS_SIGNATURE_ATTACKS[b.id] || []).some((sig) => (sig.kind === "prayer_check") === (kind === "prayer_check")));
    assert.ok(boss);
    const sigIndex = B.plugin.BOSS_SIGNATURE_ATTACKS[boss.id].findIndex((sig) => (sig.kind === "prayer_check") === (kind === "prayer_check"));
    const list = B.plugin.BOSS_SIGNATURE_ATTACKS[boss.id];
    const pending = [];
    const damage = [];
    t.mock.method(p.getCombat().getHitQueue(), "addPendingDamage", (hits) => damage.push(...hits));
    B.plugin._test.setRng(() => (sigIndex + 0.01) / list.length);
    B.plugin._test.setHooks({ scheduleTask: (_ticks, fn) => pending.push(fn) });
    
    const run = { id: 999, ended: false, phase: "fighting", bossNpc: n, players: [p], downedUsers: new Map() };
    t.after(() => {
      p.isDying = false;
      B.plugin._test.setRng(null);
      B.plugin._test.setHooks({ scheduleTask: null });
    });

    // Put the player on a marked tile after the warning so area attacks also deal damage.
    let result = B.plugin.triggerSignatureAttack(run, n, boss, p);
    assert.ok(result);
    if (result.markedTiles?.length) {
      const tile = result.markedTiles[0];
      t.mock.method(p, "getLocation", () => new core.Location(tile.getX(), tile.getY(), tile.getZ()));
    }
    pending.splice(0).forEach((fn) => fn());
    assert.equal(result.resolved, true);
    assert.equal(damage.length, 1);

    result = B.plugin.triggerSignatureAttack(run, n, boss, p);
    n.setDying(true);
    pending.splice(0).forEach((fn) => fn());
    assert.equal(result.cancelled, true);
    assert.equal(damage.length, 1);
    n.setDying(false);

    result = B.plugin.triggerSignatureAttack(run, n, boss, p);
    p.isDying = true;
    pending.splice(0).forEach((fn) => fn());
    assert.equal(damage.length, 1);
    assert.equal(B.applySignatureDamage(p, 10, n), 0);
    assert.equal(B.plugin.triggerSignatureAttack(run, n, boss, p), null);
  });
}

test("Slayer auto-attack selects a real living NPC and skips dying players and monsters", async (t) => {
  setting = true;
  const { player: p } = await player(t);
  p.setPlayerBot(false);
  t.mock.method(p, "isPlayerBot", () => false);
  t.after(() => { p.isDying = false; p.setPlayerBot(true); S.plugin._test.resetState(); });
  const at = (dx) => { const l = p.getLocation(); return new core.Location(l.getX() + dx, l.getY(), l.getZ()); };
  const killed = core.NPC.create(415, at(0));
  const near = core.NPC.create(415, at(1));
  const far = core.NPC.create(415, at(3));
  for (const n of [killed, near, far]) { t.mock.method(n, "isRegistered", () => true); n.setDying(false); }
  S.plugin._test.setHooks({
    getSlayerTask: () => ({ remaining: 5 }),
    countsForTask: () => true,
    getWorldNpcs: () => [killed, near, far],
  });
  S.plugin.setToggle(p, true);
  const attacked = [];
  t.mock.method(p.getCombat(), "attack", (n) => attacked.push(n));
  setting = false;
  assert.throws(() => S.plugin._test.onNpcDeath({ killer: p, npc: killed }), /isDying is not a function/);
  setting = true;
  S.plugin._test.onNpcDeath({ killer: p, npc: killed });
  assert.deepEqual(attacked, [near]);
  near.setDying(true);
  S.plugin._test.onNpcDeath({ killer: p, npc: killed });
  assert.deepEqual(attacked, [near, far]);
  p.isDying = true;
  S.plugin._test.onNpcDeath({ killer: p, npc: killed });
  assert.deepEqual(attacked, [near, far]);
});

test("group Boss Rush marks a player down and teammate revive respects dying casters", async (t) => {
  setting = true;
  const a = await player(t, [3327, 4755, 0]);
  const b = await player(t, [3327, 4755, 0]);
  const p = a.player, mate = b.player;
  const run = {
    id: 1234, ended: false, phase: "fighting", players: [p, mate], downedUsers: new Map(),
    reviveUsedThisWave: false, potsByUser: new Map(), currentWave: 1, wavesCleared: 0,
    startedPartySize: 2, activeUpgrades: [], leader: p,
  };
  B.activeRunsByUser.set(p.getUsername().toLowerCase(), run);
  B.activeRunsByUser.set(mate.getUsername().toLowerCase(), run);
  t.after(() => {
    B.activeRunsByUser.clear();
    p.isDying = false;
    mate.isDying = false;
  });
  const registeredBossRush = require("../plugins/world/ValBossRush.plugin");
  t.mock.method(registeredBossRush, "activeRunOf", () => run);
  const revived = t.mock.method(registeredBossRush, "reviveDownedBossRushPlayer", () => {});
  assert.equal(B.handleSafeDeath(p), true);
  assert.equal(run.downedUsers.size, 1);
  const pending = [];
  if (R.plugin._test.setHooks) R.plugin._test.setHooks({ scheduleTask: (_n, fn) => pending.push(fn) });
  t.after(() => { R.plugin._test.setHooks?.({ scheduleTask: null }); });
  const revive = R.plugin.startRevive(mate);
  assert.equal(pending.length, 1, revive && revive.reason);
  mate.isDying = true;
  assert.deepEqual(R.plugin.startRevive(mate), { ok: false, reason: "caster-dead" });
  pending.splice(0).forEach((fn) => fn());
  assert.equal(run.reviveUsedThisWave, false, "dying caster cannot finish revive");
  mate.isDying = false;
  R.plugin.startRevive(mate);
  pending.splice(0).forEach((fn) => fn());
  assert.equal(revived.mock.callCount(), 1);
});

test("group Boss Rush combat method can start an attack with real players", async (t) => {
  setting = true;
  const a = await player(t), b = await player(t);
  const p = a.player, mate = b.player;
  const boss = B.plugin.WAVE_ROSTER[0];
  const n = core.NPC.create(415, p.getLocation().clone());
  n.__valBossRush = { runId: 4321, attackCount: 0 };
  const run = { id: 4321, ended: false, phase: "fighting", players: [p, mate], downedUsers: new Map(), bossNpc: n };
  B.activeRunsByUser.set(p.getUsername().toLowerCase(), run);
  t.after(() => B.activeRunsByUser.clear());
  const Method = B.createBossCombatMethod(boss);
  const method = new Method();
  assert.doesNotThrow(() => method.start(n, p));
  assert.ok(method.currentAttack);
});

test("contract hazards damage living real players and ignore dying ones", async (t) => {
  setting = true;
  const { player: p } = await player(t);
  const pending = [];
  const hits = [];
  C.plugin._test.setHooks({ scheduleTask: (_n, fn) => pending.push(fn) });
  t.mock.method(p.getCombat().getHitQueue(), "addPendingDamage", (hit) => hits.push(hit));
  t.after(() => { p.isDying = false; C.plugin._test.resetState(); });
  C.scheduleHazard(p, p.getLocation(), 18);
  pending.splice(0).forEach((fn) => fn());
  assert.equal(hits.length, 1);
  C.scheduleHazard(p, p.getLocation(), 18);
  p.isDying = true;
  pending.splice(0).forEach((fn) => fn());
  assert.equal(hits.length, 1);
});

test("quick re-enter sends living real players back and refuses dying players", async (t) => {
  setting = true;
  const { player: p } = await player(t);
  t.after(() => { p.isDying = false; });
  p.setAttribute(Q.plugin._test.LAST_ATTRIBUTE, { key: "nightmare", name: "Nightmare", x: 3808, y: 9756, z: 1 });
  const c = PM.getCoreApi();
  const teleports = [];
  t.mock.method(c.TeleportHandler, "checkReqs", () => true);
  t.mock.method(c.TeleportHandler, "teleport", (_p, target) => teleports.push(target));
  Q.plugin._test.setApi({ core: c });
  Q.plugin._test.reenterCommand({ player: p, parts: ["reenter"] });
  assert.equal(teleports.length, 1, p.dyingTestMessages.join(" | "));
  p.isDying = true;
  Q.plugin._test.reenterCommand({ player: p, parts: ["reenter"] });
  assert.equal(teleports.length, 1);
  assert.ok(p.dyingTestMessages.some((m) => m.includes("You can't do that right now.")));
});

test("no Val plugin still calls the isDying field as a function", () => {
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (/^Val.*\.plugin\.js$/.test(e.name) && e.name !== "ValDyingCheckFix.plugin.js") {
        assert.doesNotMatch(fs.readFileSync(f, "utf8"), /\.isDying\s*(\?\.\s*)?\(/, f);
      }
    }
  };
  walk(path.resolve(__dirname, "../plugins"));
});
