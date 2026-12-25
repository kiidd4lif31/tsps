// Run after `yarn build`: node --test tests/purging-staff-special.test.cjs
//
// The purging staff's Scatter Ashes special:
// - Against a non-demon: refused with the recorded line, disarmed, no energy spent.
// - Against a demon: plays Demonbane animation (8977) + tier start/end graphic, rolls scaled Demonbane
//   magic damage (stronger with Mark of Darkness), and refunds 25% special energy on a kill.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { BotPlayerSession } = require("../dist/net/BotPlayerSession");
const { WeaponInterfaceManager } = require("../dist/game/content/combat/WeaponInterfaceManager");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  // The Wiki's monster attributes (demon, undead, ...) come with the NPC definitions.
  new (require("../dist/game/definition/loader/impl/NpcDefinitionLoader").NpcDefinitionLoader)().load();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function armed(t, magicLevel = 99) {
  const p = new Player(new BotPlayerSession());
  p.setUsername("purging");
  const messages = [];
  const anims = [];
  const gfxs = [];
  t.mock.method(p, "sendMessage", (m) => messages.push(m));
  t.mock.method(p, "performAnimation", (a) => anims.push(a?.getId?.()));
  t.mock.method(p, "performGraphic", (g) => gfxs.push(g?.getId?.()));
  p.getSkillManager().setCurrentLevel(core.Skill.MAGIC, magicLevel, true);
  p.getSkillManager().setMaxLevel(core.Skill.MAGIC, magicLevel, true);
  p.getEquipment().setItem(Equipment.WEAPON_SLOT, new core.Item(core.ItemIdentifiers.PURGING_STAFF, 1));
  WeaponInterfaceManager.assign(p);
  p.setSpecialPercentage(100);
  p.setSpecialActivated(true);
  assert.ok(p.getCombatSpecial(), "the staff has its special");
  return { p, messages, anims, gfxs, method: p.getCombatSpecial().getCombatMethod() };
}
const npc = (id) => new core.NPC(id, new core.Location(3222, 3218, 0));

test("against a non-demon: refused with the recorded line, the special disarmed, no energy spent", (t) => {
  const f = armed(t);
  assert.equal(f.method.canAttack(f.p, npc(core.NpcIdentifiers.MAN)), false);
  assert.deepEqual(f.messages, ["You can't use this special attack against non-demon enemies."]);
  assert.equal(f.p.isSpecialActivated(), false);
  assert.equal(f.p.getSpecialPercentage(), 100);
});

test("against a demon the special is allowed, drains 25%, plays Demonbane anim 8977 & Dark Demonbane graphic 1869", (t) => {
  const f = armed(t, 99);
  const demon = npc(core.NpcIdentifiers.LESSER_DEMON);
  assert.equal(f.method.canAttack(f.p, demon), true);
  f.method.start(f.p, demon);
  assert.equal(f.p.getSpecialPercentage(), 75);
  assert.deepEqual(f.anims, [8977]);
  assert.deepEqual(f.gfxs, [1869]);
});

test("Scatter Ashes refunds 25% special energy when the hit kills the demon, and does not refund if it survives", (t) => {
  const f = armed(t, 99);
  const demon = npc(core.NpcIdentifiers.LESSER_DEMON);
  const targetGfxs = [];
  t.mock.method(demon, "performGraphic", (g) => targetGfxs.push(g?.getId?.()));

  f.method.start(f.p, demon);
  assert.equal(f.p.getSpecialPercentage(), 75);

  // Surviving target -> no refund, impact graphic 1870 shown on accurate hit
  demon.setHitpoints(50);
  f.method.handleAfterHitEffects({
    getAttacker: () => f.p,
    getTarget: () => demon,
    isAccurate: () => true,
  });
  assert.equal(f.p.getSpecialPercentage(), 75, "no refund when target survives");
  assert.deepEqual(targetGfxs, [1870]);

  // Killed target -> full 25% refund (75 -> 100) + feedback message
  demon.setHitpoints(0);
  f.method.handleAfterHitEffects({
    getAttacker: () => f.p,
    getTarget: () => demon,
    isAccurate: () => true,
  });
  assert.equal(f.p.getSpecialPercentage(), 100, "full 25% energy refunded on kill");
  assert.ok(f.messages.some((m) => /restores your special attack energy/i.test(m)));
});

test("Scatter Ashes selects Inferior/Superior/Dark Demonbane tier by Magic level and scales higher with Mark of Darkness", (t) => {
  const fLow = armed(t, 50);
  const demon = npc(core.NpcIdentifiers.LESSER_DEMON);
  fLow.method.start(fLow.p, demon);
  assert.deepEqual(fLow.gfxs, [1865], "level 50 uses Inferior Demonbane start graphic 1865");

  const fMid = armed(t, 70);
  fMid.method.start(fMid.p, demon);
  assert.deepEqual(fMid.gfxs, [1867], "level 70 uses Superior Demonbane start graphic 1867");

  const fHigh = armed(t, 99);
  fHigh.p.setAttribute("arceuus:mark-until", core.World.getProcessCycle() + 100);
  let maxSeen = 0;
  for (let i = 0; i < 60; i++) {
    const [hit] = fHigh.method.hits(fHigh.p, demon);
    if (hit.getTotalDamage() > maxSeen) maxSeen = hit.getTotalDamage();
  }
  assert.ok(maxSeen > 30, `expected Mark of Darkness demonbane scaling above base 30, saw max ${maxSeen}`);
});
