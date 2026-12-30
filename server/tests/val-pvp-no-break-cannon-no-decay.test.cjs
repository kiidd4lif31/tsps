// Run after build: node --test tests/val-pvp-no-break-cannon-no-decay.test.cjs
// Val (Dec 30): PKing never breaks or degrades an item (Val:neverDegradeGear), broken items are repaired free on
// login and by Perdu, and the dwarf multicannon never breaks or decays (Val:cannonNeverDecays).
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, after } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ItemOnGroundManager } = require("../dist/game/entity/impl/grounditem/ItemOnGroundManager");
const { Location } = require("../dist/game/model/Location");

const Val = require("../plugins/world/ValNeverDegradeGear.plugin");
const CannonQol = require("../plugins/items/ValCannonQol.plugin");
const Death = require("../plugins/items/brokenitems/Death.BrokenItems");
const Perdu = require("../plugins/items/brokenitems/Perdu.BrokenItems");
const Decay = require("../plugins/items/dwarfcannon/Decay.DwarfCannon");
const Data = require("../plugins/items/dwarfcannon/Data.DwarfCannon");

const realGet = PM.getPluginConfig;
const switches = new Map();
let core, I;
before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGet.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi(); I = core.ItemIdentifiers;
  PM.emitServerStartup({});
});
after(() => { switches.clear(); PM.emitServerShutdown({}); });

let next = 9810;
function player(loc) {
  const ch = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(ch));
  p.setIndex(next++); p.setUsername("pvpnb" + p.getIndex()); p.setRegistered(true);
  p.setAttribute("bot-skip-persistence", true);
  p.setLocation(loc);
  return p;
}
const WILD_10 = () => new Location(3090, 3600, 0);
const WILD_30 = () => new Location(3090, 3760, 0);

function deathEvent(victim, killer, item, kept = false) {
  const drops = [];
  const register = ItemOnGroundManager.registerLocation;
  ItemOnGroundManager.registerLocation = (owner, dropped) => drops.push([dropped.getId(), dropped.getAmount()]);
  const event = { player: victim, killer, item, kept, location: victim.getLocation(), shouldDropItems: true, handled: false, extraDrops: [] };
  try { PM.emitPlayerDeathItemDrop(event); } finally { ItemOnGroundManager.registerLocation = register; }
  return { event, drops };
}

test("switches: declared, off under node --test when unset", () => {
  assert.equal(Val.isEnabled(), false);
  assert.equal(CannonQol.neverDecays(), false);
  switches.set("Val:neverDegradeGear", true);
  assert.equal(Val.keepsPvpItems(), true);
  switches.set("Val:cannonNeverDecays", true);
  assert.equal(CannonQol.neverDecays(), true);
  switches.clear();
});

for (const on of [false, true]) {
  test("PvP death, switch " + (on ? "on: Elite void and other breakables stay intact, no repair coins" : "off: OSRS breaks them"), () => {
    if (on) switches.set("Val:neverDegradeGear", true); else switches.clear();
    const killer = player(WILD_10());
    for (const id of [I.ELITE_VOID_TOP, I.ELITE_VOID_ROBE, I.VOID_KNIGHT_TOP, I.FIRE_CAPE, I.DRAGON_DEFENDER]) {
      const victim = player(WILD_10());
      const item = new core.Item(id, 1);
      const { event, drops } = deathEvent(victim, killer, item);
      if (on) {
        assert.equal(item.getId(), id);
        assert.equal(event.handled, false);
        assert.deepEqual(drops, []);
      } else {
        assert.notEqual(item.getId(), id, "OSRS breaks " + id);
      }
    }
    // Deep Wilderness: unlocked void is lost when off, kept intact when on.
    const victim = player(WILD_30());
    const top = new core.Item(I.ELITE_VOID_TOP, 1);
    const { event } = deathEvent(victim, killer, top);
    if (on) { assert.equal(top.getId(), I.ELITE_VOID_TOP); assert.equal(event.handled, false); }
    else assert.equal(event.handled, true, "lost above level 20");
    const locked = new core.Item(I.ELITE_VOID_TOP_L_, 1);
    deathEvent(player(WILD_30()), killer, locked);
    assert.equal(locked.getId(), on ? I.ELITE_VOID_TOP_L_ : I.ELITE_VOID_TOP_L_MANGLED_);
    switches.clear();
  });
}

test("death cost preview reports no repair cost while on", () => {
  const q = () => ({ item: new core.Item(I.ELITE_VOID_TOP, 1), wildernessLevel: 10, cost: null });
  switches.set("Val:neverDegradeGear", true);
  let query = q(); PM.emitCustomEvent("broken-items:death-cost", query);
  assert.equal(query.cost, null, "on: no repair cost");
  switches.clear();
  query = q(); PM.emitCustomEvent("broken-items:death-cost", query);
  assert.equal(query.cost, 250000, "off: Perdu repair cost");
});

test("login repairs broken and mangled items in inventory, equipment and bank for free (on only)", () => {
  const p = player(new Location(3090, 3490, 0));
  p.getInventory().setItem(0, new core.Item(I.ELITE_VOID_TOP_BROKEN_, 1));
  p.getInventory().setItem(1, new core.Item(I.VOID_KNIGHT_TOP_L_MANGLED_, 1));
  p.getInventory().setItem(2, new core.Item(I.FIRE_CAPE_BROKEN_, 1));
  const bank = p.getBank(0);
  bank.setItem(0, new core.Item(I.ELITE_VOID_ROBE_BROKEN_, 1));
  switches.clear();
  assert.equal(Val.repairBrokenOnLogin({ player: p }), 0, "off: nothing changes");
  assert.equal(p.getInventory().getItems()[0].getId(), I.ELITE_VOID_TOP_BROKEN_);
  switches.set("Val:neverDegradeGear", true);
  assert.equal(Val.repairBrokenOnLogin({ player: p }), 4);
  assert.equal(p.getInventory().getItems()[0].getId(), I.ELITE_VOID_TOP);
  assert.equal(p.getInventory().getItems()[1].getId(), I.VOID_KNIGHT_TOP_L_);
  assert.equal(p.getInventory().getItems()[2].getId(), I.FIRE_CAPE);
  assert.equal(bank.getItems()[0].getId(), I.ELITE_VOID_ROBE);
  assert.equal(Val.repairBrokenOnLogin({ player: p }), 0, "idempotent");
  switches.clear();
  p.setRegistered(false);
});

test("cannon: never breaks or decays while Val:cannonNeverDecays is on; a broken one is restored", () => {
  const Cannon = require("../plugins/items/dwarfcannon/Common.DwarfCannon");
  const realSetLoc = Cannon.setLoc;
  Cannon.setLoc = () => {};
  const mk = () => ({ kind: Object.keys(Cannon.KINDS)[0], stage: 4, age: 0, broken: false, gone: false, firing: false, steel: 0, granite: 0, object: null, player: null });
  switches.set("Val:cannonNeverDecays", false);
  const c = mk();
  for (let i = 0; i < Data.BREAK_TICKS; i++) Decay.tick(c);
  assert.equal(c.broken, true, "off: breaks at 25 minutes");
  switches.set("Val:cannonNeverDecays", true);
  Decay.tick(c);
  assert.equal(c.broken, false, "on: an already broken cannon is restored");
  for (let i = 0; i < Data.LOSE_TICKS + 10; i++) Decay.tick(c);
  assert.equal(c.broken, false);
  assert.equal(c.gone, false);
  assert.equal(c.age, 0);
  Cannon.setLoc = realSetLoc;
  switches.clear();
});
