"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario, boot } = require("./helpers/scenario.cjs");
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");
const Fight = require("../plugins/bosses/nightmare/Fight.Nightmare");
const Specials = require("../plugins/bosses/nightmare/Specials.Nightmare");
const Val = require("../plugins/bosses/ValNightmareFightFixes.plugin");

let core, PM, original;
let setting = true;
let serial = 0;
before(async () => {
  core = await boot();
  ({ PluginManager: PM } = require("../dist/plugins/PluginManager"));
  original = PM.getPluginConfig;
  PM.getPluginConfig = function (key, fallback) {
    if (key === Val.SWITCH) return setting;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

function setup(t, value = true) {
  setting = value;
  const created = [];
  const scenes = [];
  const open = Fight.open;
  t.mock.method(Fight, "open", function (d) { created.push(d); return open(d); });
  t.after(() => {
    for (const d of created) {
      for (const p of [...d.players]) {
        d.removePlayer(p);
        if (p.getArea() === d.area) p.setArea(null);
      }
      if (!d.ended) d.end();
    }
    for (const s of scenes) {
      for (const k of [Common.INSIDE_ATTRIBUTE]) s.player.setAttribute(k, null);
      s.player.setPlayerBot(true);
    }
  });
  const player = async () => {
    const s = await scenario(t, { at: [3808, 9756, 1], name: "NmFix" + (++serial), skills: { hitpoints: 99 } });
    const p = s.player;
    scenes.push(s);
    p.setPlayerBot(false);
    for (const k of [Common.SHURA_INTRO_ATTRIBUTE, Common.PHOSANI_INTRO_ATTRIBUTE, Common.SKIP_WARNING_ATTRIBUTE, Common.PHOSANI_SKIP_WARNING_ATTRIBUTE]) p.setAttribute(k, true);
    p.auditDamage = [];
    p.getCombat().getHitQueue().addPendingDamage = function (ds) { p.auditDamage.push(...ds.map((x) => x.getDamage())); };
    p.getCombat().getHitQueue().addPendingHit = function () {};
    return s;
  };
  return { created, player };
}

function disturb(p) {
  const npc = core.NPC.create(9460, new core.Location(3806, 9757, 1));
  PM.emitNpcInteraction({ player: p, npc, npcId: 9460, npcIndex: npc.getIndex(), clickType: 1, handled: false });
}

async function awaken(s) {
  const d = Dream.dreamOf(s.player);
  assert.ok(d);
  d.fight.events = [];
  d.fight.awaken(false);
  await s.ticks(9);
  d.fight.nextAttackTick = Infinity;
  return d;
}

test("switch is declared and defaults off under tests", () => {
  const decl = Val.config[Val.SWITCH];
  const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
  assert.deepEqual(validateDeclaration(Val.SWITCH, decl), []);
  assert.equal(Number("default" in decl) + Number("defaultText" in decl), 1);
  setting = undefined;
  assert.equal(Common.fixes(), false);
  setting = false;
  assert.equal(Common.fixes(), false);
  setting = true;
  assert.equal(Common.fixes(), true);
});

test("switch off preserves refusal during the first player's entry", async (t) => {
  const { player } = setup(t, false);
  const a = await player(), b = await player();
  disturb(a.player);
  disturb(b.player);
  await a.ticks(6);
  assert.ok(Dream.dreamOf(a.player));
  assert.equal(Dream.dreamOf(b.player), null);
});

test("a group can enter together and leave one at a time", async (t) => {
  const { player } = setup(t);
  const a = await player(), b = await player();
  disturb(a.player);
  disturb(b.player);
  await a.ticks(6);
  const d = Dream.dreamOf(a.player);
  assert.ok(d);
  assert.equal(Dream.dreamOf(b.player), d);
  await awaken(a);
  assert.equal(d.fight.teamSize, 2);
  const c = await player();
  disturb(c.player);
  await a.ticks(4);
  assert.equal(Dream.dreamOf(c.player), null, "cannot join after the Nightmare wakes");

  Dream.leave(a.player);
  await a.ticks(4);
  assert.equal(d.ended, false);
  assert.equal(Dream.dreamOf(b.player), d);
  Dream.leave(b.player);
  await a.ticks(4);
  assert.equal(d.ended, true);
  assert.equal(!!b.player.getPrivateArea(), false);
});

test("repeated entry clicks during the transition create only one Phosani dream", async (t) => {
  const { player, created } = setup(t);
  const a = await player();
  Dream.drinkFromPool(a.player);
  Dream.drinkFromPool(a.player);
  disturb(a.player);
  assert.equal(created.length, 1);
  await a.ticks(6);
  assert.equal(Dream.dreamOf(a.player), created[0]);
  assert.equal(created[0].phosani, true);
});

for (const phosani of [false, true]) {
  test((phosani ? "Phosani" : "Nightmare") + ": disconnecting during entry destroys the empty dream", async (t) => {
    const { player, created } = setup(t);
    const a = await player();
    if (phosani) Dream.drinkFromPool(a.player); else disturb(a.player);
    a.player.setRegistered(false);
    try {
      await a.ticks(6);
      assert.equal(created.length, 1);
      assert.equal(created[0].ended, true);
      assert.equal(created[0].area.isDestroyed(), true);
    } finally {
      a.player.setRegistered(true);
    }
  });
}

test("the last player leaving keeps the dream for a teammate still entering", async (t) => {
  const { player, created } = setup(t);
  const a = await player(), b = await player();
  disturb(a.player);
  await a.ticks(5);
  const d = Dream.dreamOf(a.player);
  assert.ok(d);
  disturb(b.player);
  d.area.leave(a.player, false);
  a.player.moveTo(new core.Location(3808, 9756, 1));
  assert.equal(d.ended, false);
  await a.ticks(6);
  assert.equal(created.length, 1);
  assert.equal(Dream.dreamOf(b.player), d);

  Dream.leave(b.player);
  await b.ticks(4);
  assert.equal(d.ended, true);
});

for (const phosani of [false, true]) {
  test((phosani ? "Phosani" : "Nightmare") + ": delayed specials do not start after the boss dies", async (t) => {
    const { player } = setup(t);
    const a = await player();
    if (phosani) Dream.drinkFromPool(a.player); else disturb(a.player);
    await a.ticks(6);
    const d = await awaken(a);
    const f = d.fight;
    require("../plugins/bosses/nightmare/Husks.Nightmare").start(f, a.player);
    require("../plugins/bosses/nightmare/Parasites.Nightmare").start(f, a.player);
    Specials.curse(f);
    f.dying();
    await a.ticks(7);
    assert.equal(f.stage, "dead");
    assert.equal(f.frozen.size, 0);
    assert.equal(f.minions.size, 0);
    assert.equal(f.parasites.size, 0);
    assert.equal(f.curse.size, 0);
  });
}

test("flower damage only reaches a player who is still in the dream", async (t) => {
  const { player } = setup(t);
  const a = await player(), b = await player();
  disturb(a.player);
  disturb(b.player);
  await a.ticks(6);
  const d = await awaken(a);
  const f = d.fight;
  const Flowers = require("../plugins/bosses/nightmare/Flowers.Nightmare");
  Flowers.start(f, a.player);
  for (let i = 0; i < 40 && !f.flowers?.active; i++) {
    f.nextAttackTick = Infinity;
    await a.ticks(1);
  }
  assert.ok(f.flowers?.active);
  const [cx, cy] = Common.data.flowers.cross;
  const bad = ["ne", "nw", "se", "sw"].find((q) => q !== f.flowers.safe);
  const tile = () => d.tile([cx + (bad[1] === "e" ? 1 : -1), cy + (bad[0] === "n" ? 1 : -1), 3]);
  await a.ticks(2);
  f.events = [];
  a.player.setLocation(tile());
  b.player.setLocation(tile());
  Flowers.processPlayer(f, a.player);
  Flowers.processPlayer(f, b.player);
  a.player.setLocation(new core.Location(...d.exitTile()));
  d.area.leave(a.player, false);
  a.player.auditDamage.length = 0;
  b.player.auditDamage.length = 0;
  f.process();
  assert.equal(Dream.dreamOf(a.player), null);
  assert.deepEqual(a.player.auditDamage, []);
  assert.ok(b.player.auditDamage.length > 0);
});

for (const [phosani, enabled] of [[false, false], [false, true], [true, true]]) {
  test((phosani ? "Phosani" : "Nightmare") + ": bonus coins and separate kill counts, fixes " + (enabled ? "on" : "off"), async (t) => {
    const { player } = setup(t, enabled);
    const Scoreboard = require("../plugins/bosses/nightmare/Scoreboard.Nightmare");
    const fs = require("fs"), os = require("os"), path = require("path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nm-score-"));
    const oldFile = path.resolve("data/saves/nightmare-scoreboard.json");
    Scoreboard._useFile(path.join(dir, "scoreboard.json"));
    t.after(() => {
      Scoreboard._useFile(oldFile);
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const a = await player(), b = phosani ? null : await player();
    if (phosani) Dream.drinkFromPool(a.player);
    else { disturb(a.player); }
    if (b) {
      // Disabling the fight fixes only for the first case: let the second player join afterwards.
      await a.ticks(6);
      disturb(b.player);
    }
    await a.ticks(6);
    const d = await awaken(a);
    const f = d.fight;
    const Loot = require("../plugins/bosses/nightmare/Loot.Nightmare");
    Loot.credit(f, a.player, "shield", 100);
    Loot.credit(f, a.player, "totems", 100);
    if (b) {
      assert.equal(Dream.dreamOf(b.player), d);
      Loot.credit(f, b.player, "shield", 100);
    }
    const coins = (pl) => core.World.getItems()
      .filter((item) => item.getPrivateArea() === d.area && item.getItem?.()?.getId() === 995)
      .reduce((sum, item) => sum + item.getItem().getAmount(), 0);
    f.dying();
    f.events = [];
    f.won();
    const expected = phosani ? 650000 : enabled ? 390000 : 0;
    assert.equal(coins(), expected);
    assert.equal(a.player.getAttribute(Common.KILLS_ATTRIBUTE) ?? 0, phosani ? 0 : 1);
    assert.equal(a.player.getAttribute(Common.PHOSANI_KILLS_ATTRIBUTE) ?? 0, phosani ? 1 : 0);
    assert.equal(f.contribution.size, 0);
  });
}
