// Run after `yarn build`: node --test tests/zulrah-unlimited-drops.test.cjs
// Val: Zulrah drops a charged Toxic blowpipe (12926) instead of the tanzanite fang and a charged Serpentine helm
// (12931) instead of the serpentine visage, same rates. Every Toxic blowpipe and Serpentine helm is unlimited:
// the pipe always fires dragon darts and never spends darts or scales; the helm never loses scales.
process.env.DISABLE_PLAYER_BOTS = "1";
require('./helpers/isolated-plugin-runtime.cjs')('zulrah-unlimited');
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const ToxicBlowpipe = require("../plugins/items/ToxicBlowpipe.plugin");
const SerpentineHelm = require("../plugins/items/SerpentineHelm.plugin");
const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");

let core, I;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  I = core.ItemIdentifiers;
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

let next = 9870;
function actor(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++);
  p.setUsername("zulrahdrop" + p.getIndex());
  p.setRegistered(true);
  p.setAttribute("bot-skip-persistence", true);
  p.setLocation(new core.Location(3222, 3218, 0));
  const messages = [];
  t.mock.method(p.getPacketSender(), "sendMessage", (m) => { messages.push(m); return p.getPacketSender(); });
  t.after(() => { p.setRegistered(false); core.TaskManager.cancelTasks(p); });
  return { p, messages };
}

test("Zulrah's table gives the Toxic blowpipe and Serpentine helm at the fang and visage rates", () => {
  NpcDrops._test.loadDrops();
  const tables = [2042, 2043, 2044].flatMap((id) => NpcDrops._test.tablesByNpc.get(id) ?? []);
  assert.ok(tables.length > 0, "Zulrah table loaded");
  const entries = tables.flatMap((tb) => tb.entries ?? []);
  const ids = entries.map((e) => e.item_id);
  assert.ok(!ids.includes(12922), "no tanzanite fang");
  assert.ok(!ids.includes(12927), "no serpentine visage");
  const pipe = entries.find((e) => e.item_id === 12926);
  const helm = entries.find((e) => e.item_id === 12931);
  assert.ok(pipe && helm);
  for (const e of [pipe, helm]) {
    assert.equal(e.separate_roll, true);
    assert.equal(e.out_of, 1024);
  }
});

test("an empty Toxic blowpipe becomes charged, reads as unlimited dragon darts and scales, and spends nothing", (t) => {
  const { p, messages } = actor(t);
  const item = new core.Item(12924, 1);
  p.getInventory().setItem(0, item);
  PM.emitPlayerProcess({ player: p });
  const held = p.getInventory().getItems()[0];
  assert.equal(held.getId(), 12926, "empty pipe turned into the charged pipe");
  const { BlowpipeState, checkBlowpipe, spendArmedShot } = ToxicBlowpipe._test;
  assert.deepEqual({ ...BlowpipeState.read(held) }, { scales: 16383, dartId: 11230, dartAmount: 16383 });
  checkBlowpipe({ player: p, item: held });
  assert.match(messages.join("\n"), /Dragon dart x Unlimited.*Scales: .*Unlimited/);
  p.getEquipment().setItem(core.Equipment.WEAPON_SLOT, held);
  p.getInventory().setItem(0, null);
  for (let i = 0; i < 50; i++) {
    BlowpipeState.consumeDart(held);
    BlowpipeState.consumeScale(held);
  }
  BlowpipeState.clear(held);
  assert.equal(held.getId(), 12926);
  const state = BlowpipeState.read(held);
  assert.equal(state.dartId, 11230);
  assert.equal(state.dartAmount, 16383);
  assert.equal(state.scales, 16383);
  assert.equal(BlowpipeState.ammo(held)?.getItemId?.() ?? 11230, 11230);
  void spendArmedShot;

  // Fire real shots with no darts or scales ever loaded: the pipe's own combat method.
  const weapon = p.getEquipment().get(core.Equipment.WEAPON_SLOT);
  weapon.setMetaValue("toxic-blowpipe", undefined);
  core.WeaponInterfaceManager.assign(p);
  p.getCombat().setRangedWeapon(core.RangedWeapon.getFor(p));
  p.getCombat().setAmmunition(core.Ammunition.getFor(p));
  assert.equal(p.getCombat().getRangedWeapon(), core.RangedWeapon.TOXIC_BLOWPIPE, "wielded as a toxic blowpipe");
  let resolver = null;
  const realRegister = PM.constructor;
  void realRegister;
  const method = ToxicBlowpipe._test.combatMethod(false);
  void resolver;
  const target = core.NPC.create(core.NpcIdentifiers.MAN, new core.Location(3224, 3218, 0));
  const projectiles = [];
  t.mock.method(core.Projectile, "createProjectile", (...args) => { projectiles.push(args[2]); return { sendProjectile() {} }; });
  for (let i = 0; i < 20; i++) {
    assert.equal(method.canAttack(p, target), true, "can attack with nothing loaded");
    method.start(p, target);
    method.hits(p, target);
  }
  t.mock.restoreAll();
  assert.ok(projectiles.length >= 20, "shots fired: " + projectiles.length);
  const dragonProjectile = core.Ammunition.getForItem(11230).getProjectileId();
  assert.ok(projectiles.every((id) => id === dragonProjectile), "dragon dart projectile " + JSON.stringify(projectiles));
  assert.equal(weapon.getId(), 12926);
  assert.deepEqual({ ...BlowpipeState.read(weapon) }, { scales: 16383, dartId: 11230, dartAmount: 16383 });
});

test("an uncharged Serpentine helm becomes charged and keeps its scales through combat upkeep", (t) => {
  const { p, messages } = actor(t);
  p.getInventory().setItem(0, new core.Item(12929, 1));
  PM.emitPlayerProcess({ player: p });
  const held = p.getInventory().getItems()[0];
  assert.equal(held.getId(), 12931, "uncharged helm turned into the charged helm");
  p.getEquipment().setItem(core.Equipment.HEAD_SLOT, held);
  p.getInventory().setItem(0, null);
  assert.equal(SerpentineHelm._test.charges(held), 11000);
  const worn = SerpentineHelm._test.wornHelm(p);
  assert.equal(worn, held);
  for (let i = 0; i < 2000; i++) SerpentineHelm._test.processUpkeep(p);
  assert.equal(held.getId(), 12931);
  assert.equal(SerpentineHelm._test.charges(held), 11000);
  void messages;
});
