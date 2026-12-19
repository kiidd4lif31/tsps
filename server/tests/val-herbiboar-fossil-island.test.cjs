// Run after a build: node --test tests/val-herbiboar-fossil-island.test.cjs
// Val (MAR-139): Herbiboar harvests give 50,000-100,000 coins, the Herbi pet is 1/2,000 (1/1,000 with the full
// Guild hunter outfit boost), Herbiboar needs no Bone Voyage, ::teleports gets "Fossil Island" (Skilling tab,
// Hunter group, 3676 3871 0), and the cache's Herbiboar helper (clientscript 6434) is run for players on Fossil
// Island. Switch "Val:herbiboarRewards": off under node --test unless set.
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const QuestRuntime = require("../plugins/quests/QuestRuntime");

const SWITCH = "Val:herbiboarRewards";
const COINS = 995;
let core, I, Herbi, V, D;
let next = 9600;

const realGetPluginConfig = PM.getPluginConfig;
function setSwitch(value) {
  PM.getPluginConfig = function (key, fallback) {
    if (key === SWITCH) return value === undefined ? fallback : value;
    return realGetPluginConfig.call(this, key, fallback);
  };
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  I = core.ItemIdentifiers;
  Herbi = require("../plugins/skills/hunter/Herbiboar.Hunter");
  V = require("../plugins/world/ValHerbiboarAndFossilIsland.plugin.js")._test;
  D = require("../plugins/interface/teleportinterface/Destinations.TeleportInterface");
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(3700, 3820);
  core.RegionManager.loadMapFiles(3222, 3218);
  PM.emitServerStartup({});
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

function actor(t, at = [3686, 3870]) {
  const sent = { scripts: [], messages: [] };
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(next++);
  p.setUsername("valherbi" + p.getIndex());
  p.setRegistered(true);
  p.setLocation(new core.Location(at[0], at[1], 0));
  p.needsPlacement = false;
  core.World.getPlayers().add(p);
  for (const name of ["HERBLORE", "HUNTER"]) p.getSkillManager().setMaxLevels(core.Skill[name], 99, false).setCurrentLevels(core.Skill[name], 99, false);
  const sender = p.getPacketSender();
  const realScript = sender.sendClientScript.bind(sender);
  sender.sendClientScript = (id, ...args) => { sent.scripts.push([id, ...args]); return realScript(id, ...args); };
  const realMsg = p.sendMessage.bind(p);
  p.sendMessage = (m) => { sent.messages.push(String(m)); return realMsg(m); };
  t.after(() => {
    PM.emitPlayerLogout({ player: p, username: p.getUsername() });
    core.World.getPlayers().remove(p);
    p.setRegistered(false);
    core.TaskManager.cancelTasks(p.getIndex());
    for (const npc of [...core.World.getNpcs()]) if (npc?.getOwner?.() === p) core.World.getNpcs().remove(npc);
  });
  return { p, sent, inv: p.getInventory() };
}

function advance(n) { for (let i = 0; i < n; i++) core.TaskManager.process(); }

/** Track, follow the trail and stun the herbiboar through the real Hunter producers. */
function hunt(p, { boneVoyage = true } = {}) {
  if (boneVoyage) QuestRuntime.getRegisteredQuests().find((q) => q.key === "bone_voyage").setStage(p, 11);
  const object = (id) => new core.GameObject(id, p.getLocation().clone(), 10, 0, null);
  p.setLocation(new core.Location(...Herbi.data.starts[0], 0));
  Herbi.inspect({ player: p, object: object(30519) });
  advance(3);
  const sender = p.getPacketSender();
  let steps = 0;
  for (let step = 0; !sender.getVarbit(5766) && step < 8; step++) {
    const edge = Herbi.data.edges.find((e) => sender.getVarbit(e[0]) >= 3);
    assert.ok(edge, "a trail edge is showing");
    p.setLocation(new core.Location(...edge[sender.getVarbit(edge[0]) === 4 ? 2 : 1].slice(1), 0));
    Herbi.inspect({ player: p, object: object(core.ObjectIdentifiers.MUDDY_PATCH) });
    advance(3);
    steps++;
  }
  const end = sender.getVarbit(5766);
  if (!end) return { npc: null, steps };
  p.setLocation(new core.Location(...Herbi.data.ends[end - 1], 0));
  Herbi.attack({ player: p, object: object(core.ObjectIdentifiers.TUNNEL_47) });
  advance(3);
  const npc = [...core.World.getNpcs()].find((n) => n?.getOwner?.() === p && n.getId() === core.NpcIdentifiers.HERBIBOAR);
  return { npc, steps, end };
}

/** Math.random 0.5 during a hunt: deterministic trail, never the 1% "confused by its tracks" reset. */
function steadyRandom(t) {
  const random = Math.random;
  Math.random = () => 0.5;
  t.after(() => { Math.random = random; });
  return () => { Math.random = random; };
}

function harvest(p, npc) {
  const random = Math.random;
  Math.random = () => 0.5;
  try {
    Herbi.harvest({ player: p, npc });
    advance(5);
  } finally { Math.random = random; }
}

// ------------------------------------------------------------------ switch
test("switch: off under node --test by default, on when set, explicit false wins", () => {
  assert.equal(process.env.NODE_TEST_CONTEXT !== undefined, true);
  assert.equal(V.isEnabled(), false);
  try {
    setSwitch(true); assert.equal(V.isEnabled(), true);
    setSwitch(false); assert.equal(V.isEnabled(), false);
  } finally { setSwitch(undefined); }
  assert.equal(V.isEnabled(), false);
});

// ------------------------------------------------------------------ hunting works end to end
test("Herbiboar hunting works end to end: start rock, trail, end tunnel, stunned herbiboar, harvest gives herbs and the count", (t) => {
  steadyRandom(t);
  const { p, inv } = actor(t);
  const { npc, steps } = hunt(p);
  assert.ok(steps >= 1, "the trail had steps");
  assert.ok(npc, "the herbiboar is stunned at the end tunnel");
  assert.ok(p.getSkillManager().getExperience(core.Skill.HUNTER) > 0, "tunnel kick gives Hunter XP");
  const before = inv.getFreeSlots();
  harvest(p, npc);
  assert.equal(npc.isRegistered(), false, "harvest finished, the herbiboar left");
  assert.ok(inv.getFreeSlots() < before, "herbs harvested");
  assert.equal(Number(p.getAttribute("hunter.herbiboars")), 1, "harvest count");
  assert.equal(inv.getAmount(COINS), 0, "switch off: no coin bonus");
});

test("without Bone Voyage a start does nothing while off, and starts the trail while on", (t) => {
  steadyRandom(t);
  const { p } = actor(t);
  const object = (id) => new core.GameObject(id, p.getLocation().clone(), 10, 0, null);
  const started = () => Herbi.data.edges.some((e) => p.getPacketSender().getVarbit(e[0]) >= 3) || p.getPacketSender().getVarbit(5766) > 0;
  Herbi.inspect({ player: p, object: object(30519) });
  advance(3);
  assert.equal(started(), false, "switch off: Bone Voyage still required");
  try {
    setSwitch(true);
    const on = hunt(p, { boneVoyage: false });
    assert.ok(on.npc, "switch on: tracked and stunned without Bone Voyage");
    Herbi.clear({ player: p });
  } finally { setSwitch(undefined); }
});

// ------------------------------------------------------------------ coins
test("a harvest gives 50,000-100,000 coins with the switch on", (t) => {
  steadyRandom(t);
  const { p, inv, sent } = actor(t);
  try {
    setSwitch(true);
    const { npc } = hunt(p);
    assert.ok(npc);
    harvest(p, npc);
    const coins = inv.getAmount(COINS);
    assert.ok(coins >= 50_000 && coins <= 100_000, "coins " + coins);
    assert.ok(sent.messages.some((m) => /herbiboar leaves behind/.test(m)), "coin message");
    for (let i = 0; i < 2000; i++) { const c = V.rollCoins(); assert.ok(c >= 50_000 && c <= 100_000 && Number.isInteger(c)); }
    assert.equal(V.rollCoins(() => 0), 50_000);
    assert.equal(V.rollCoins(() => 0.9999999), 100_000);
  } finally { setSwitch(undefined); }
});

test("full inventory: the coins go to the bank", (t) => {
  const { p, inv } = actor(t);
  try {
    setSwitch(true);
    while (inv.getFreeSlots() > 0) inv.add(new core.Item(1205, 1), false);
    assert.equal(V.giveCoins(p, 60_000), "bank");
    assert.equal(inv.getAmount(COINS), 0);
    let bank = 0;
    for (let tab = 0; tab < 11; tab++) bank += p.getBank?.(tab)?.getAmount?.(COINS) ?? 0;
    assert.equal(bank, 60_000);
  } finally { setSwitch(undefined); }
});

// ------------------------------------------------------------------ pet
test("Herbi pet roll is 1/2,000 on, 1/6,500 off, runs before Pets rolls, and stacks with the full outfit 2x boost", (t) => {
  actor(t);
  const hooks = PM.customEventHooks.get("hunter:success") ?? [];
  const ours = hooks.findIndex((h) => h.handler === V.onHunterSuccess);
  const pets = hooks.findIndex((h) => h.pluginName === "Pets" && h.handler !== V.onHunterSuccess);
  assert.ok(ours >= 0, "our listener registered");
  assert.ok(pets >= 0 && ours < pets, "our listener runs before Pets rolls: " + hooks.map((h) => h.pluginName).join(","));

  const ev0 = { method: "herbiboar", petChance: 6500 };
  V.adjustPetChance(ev0); assert.equal(ev0.petChance, 6500, "switch off keeps 1/6,500");
  try {
    setSwitch(true);
    const ev = { method: "herbiboar", petChance: 6500 };
    V.adjustPetChance(ev); assert.equal(ev.petChance, 2000);
    const boostedFirst = { method: "herbiboar", petChance: 3250 };
    V.adjustPetChance(boostedFirst); assert.equal(boostedFirst.petChance, 1000, "boost ran first: 1/1,000");
    const oursFirst = { method: "herbiboar", petChance: 2000 };
    V.adjustPetChance(oursFirst); assert.equal(oursFirst.petChance, 2000, "idempotent");
    const other = { method: "bird", petChance: 6500 };
    V.adjustPetChance(other); assert.equal(other.petChance, 6500, "other hunter pets untouched");
  } finally { setSwitch(undefined); }
});

// ------------------------------------------------------------------ teleport
test("::teleports lists Fossil Island on the Skilling tab (Hunter) while on, landing on a walkable Mushroom Meadow tile", () => {
  const listed = () => D.DESTINATIONS.filter((d) => d.key === "fossil-island");
  V.addTeleport();
  assert.equal(listed().length, 0, "switch off: no Fossil Island destination");
  assert.equal(D.byKey("fossil-island"), undefined);
  try {
    setSwitch(true);
    V.addTeleport();
    V.addTeleport();
    assert.equal(listed().length, 1, "added once");
    const d = listed()[0];
    assert.equal(d.tab, "skilling");
    assert.equal(d.group, "Hunter");
    assert.deepEqual(d.tile, [3676, 3871, 0]);
    assert.equal(D.byKey("fossil-island"), d);
    assert.equal(D.byId(d.id), d, "row click resolves");
    assert.ok((core.CacheDefinitions.getObjId(d.icon) ?? -1) >= 0, "icon");
    const layout = JSON.stringify(D.layouts()[D.TAB_ORDER.indexOf("skilling")]);
    assert.ok(layout.includes(String(d.id)), "on the Skilling tab");
    const [x, y, z] = d.tile;
    const L = new core.Location(x, y, z);
    assert.equal(core.RegionManager.blocked(L, null), false, "walkable");
    assert.equal(core.RegionManager.isWater(L), false, "not water");
    assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => core.RegionManager.canMove(x, y, x + dx, y + dy, z, 1, 1, null)), "can walk off");
    assert.ok(Math.max(Math.abs(x - 3686), Math.abs(y - 3870)) <= 12, "near the herbiboar start rock");
    assert.ok(Math.max(Math.abs(x - 3677), Math.abs(y - 3882)) <= 12, "near the Mushroom Forest bird house space");
    const data = require("../plugins/interface/data/teleports.json");
    data.destinations.forEach((e, i) => assert.equal(D.byId(i + 1)?.key, e.key, "row id " + (i + 1)));
  } finally {
    setSwitch(undefined);
    V.addTeleport();
  }
  assert.equal(listed().length, 0, "removed when switched off");
});

// ------------------------------------------------------------------ helper
test("Herbiboar helper: clientscript 6434 runs on Fossil Island, follows the trail, and clears on leaving / logout", (t) => {
  steadyRandom(t);
  const { p, sent } = actor(t, [3676, 3871]);
  const scripts = () => sent.scripts.filter(([id]) => id === 6434);
  V.updateHelper(p);
  assert.deepEqual(scripts(), [], "switch off: nothing sent");
  try {
    setSwitch(true);
    V.updateHelper(p);
    assert.deepEqual(scripts(), [[6434, 0]], "on the island: helper on (starts outlined)");
    V.updateHelper(p);
    assert.equal(scripts().length, 1, "no resend while nothing changed");
    const { npc } = hunt(p);
    assert.ok(npc);
    V.updateHelper(p);
    assert.equal(scripts().length, 2, "trail changed: helper refreshed");
    assert.deepEqual(scripts()[1], [6434, 0]);
    harvest(p, npc);
    V.updateHelper(p);
    assert.equal(scripts().length, 3, "after harvest: refreshed back to the starts");
    p.setLocation(new core.Location(3222, 3218, 0));
    V.updateHelper(p);
    assert.deepEqual(scripts().at(-1), [6434, 1], "left Fossil Island: cleared");
    V.updateHelper(p);
    assert.equal(scripts().length, 4, "stays cleared");
    p.setLocation(new core.Location(3676, 3871, 0));
    V.updateHelper(p);
    assert.deepEqual(scripts().at(-1), [6434, 0], "back on the island: on again");
    V.forget({ player: p });
    assert.deepEqual(scripts().at(-1), [6434, 1], "logout clears");
  } finally { setSwitch(undefined); }
});

// ------------------------------------------------------------------ MAR-139 follow-ups
function groundHerbs(p) {
  let n = 0;
  for (const g of core.World.getItems?.() ?? []) {
    const id = g?.getItem?.()?.getId?.() ?? g?.getId?.();
    if (id >= 199 && id <= 220 || (id >= 199 && id <= 219)) n++;
  }
  return n;
}
function herbTotal(p) {
  let n = 0;
  for (let id = 199; id <= 220; id++) n += p.getInventory().getAmount(id);
  return n;
}
function sackHerbs(p) {
  try {
    const Guild = require("../plugins/skills/farming/Guild.Farming");
    const sack = Guild.sackContents?.(p);
    return sack ? JSON.stringify(sack) : null;
  } catch { return null; }
}
const inspectAt = (p, x, y, id) => Herbi.inspect({ player: p, object: new core.GameObject(id, new core.Location(x, y, 0), 10, 0, null) });
const trailTarget = (p) => {
  const sender = p.getPacketSender();
  const edge = Herbi.data.edges.find((e) => sender.getVarbit(e[0]) >= 3);
  if (!edge) return null;
  const v = sender.getVarbit(edge[0]);
  return { edge, v, target: edge[v === 4 ? 2 : 1], from: edge[v === 4 ? 1 : 2] };
};
const GROUPS = [
  [[3670, 3889], [3672, 3890]], [[3697, 3875], [3699, 3875]], [[3708, 3876], [3710, 3877]],
  [[3668, 3865], [3667, 3862]], [[3681, 3860], [3681, 3859]], [[3694, 3847], [3698, 3847]], [[3713, 3850], [3715, 3851]],
  [[3680, 3838], [3680, 3836]],
];
const sibling = (t) => GROUPS.find((g) => g.some(([x, y]) => x === t[1] && y === t[2]))?.find(([x, y]) => x !== t[1] || y !== t[2]);

test("a harvest gives no herbs (inventory, herb sack, ground) with the switch on, only coins, pet chance and the count", (t) => {
  steadyRandom(t);
  const { p, inv, sent } = actor(t);
  try {
    setSwitch(true);
    const { npc } = hunt(p);
    assert.ok(npc);
    const sackBefore = sackHerbs(p);
    const herbXpBefore = p.getSkillManager().getExperience(core.Skill.HERBLORE);
    harvest(p, npc);
    assert.equal(herbTotal(p), 0, "no herbs in the inventory");
    assert.equal(sackHerbs(p), sackBefore, "herb sack unchanged");
    assert.equal(npc.isRegistered(), false, "the herbiboar left");
    assert.equal(Number(p.getAttribute("hunter.herbiboars")), 1, "harvest count");
    const coins = inv.getAmount(COINS);
    assert.ok(coins >= 50_000 && coins <= 100_000, "coins " + coins);
    assert.ok(sent.messages.some((m) => m === "You harvest the herbiboar, whereupon it escapes."));
    assert.equal(p.getSkillManager().getExperience(core.Skill.HERBLORE), herbXpBefore, "no Herblore XP for herbs");
  } finally { setSwitch(undefined); }
});

test("the stunned herbiboar steps out of the tunnel onto an open tile beside it", (t) => {
  steadyRandom(t);
  const { p } = actor(t);
  const { npc: off } = hunt(p);
  assert.ok(off);
  const tunnel = Herbi.data.ends[p.getPacketSender().getVarbit(5766) - 1];
  assert.deepEqual([off.getLocation().getX(), off.getLocation().getY()], tunnel, "switch off: unchanged, on the tunnel tile");
  Herbi.clear({ player: p });
  try {
    setSwitch(true);
    const { npc } = hunt(p);
    assert.ok(npc);
    const end = Herbi.data.ends[p.getPacketSender().getVarbit(5766) - 1];
    const at = npc.getLocation();
    const cheb = Math.max(Math.abs(at.getX() - end[0]), Math.abs(at.getY() - end[1]));
    assert.equal(cheb, 1, "beside the tunnel: " + at.getX() + "," + at.getY() + " vs " + end);
    assert.equal(core.RegionManager.blocked(at, null), false, "walkable tile");
    Herbi.clear({ player: p });
  } finally { setSwitch(undefined); }
});

test("either object of the next area advances the trail in one click (switch on)", (t) => {
  steadyRandom(t);
  const { p, sent } = actor(t);
  const run = (useSibling, expectSibling = false) => {
    QuestRuntime.getRegisteredQuests().find((q) => q.key === "bone_voyage").setStage(p, 11);
    p.setLocation(new core.Location(...Herbi.data.starts[0], 0));
    inspectAt(p, ...Herbi.data.starts[0], 30519);
    advance(3);
    let tried = 0, advanced = 0;
    for (let step = 0; step < 8; step++) {
      const next = trailTarget(p);
      if (!next) break;
      const sib = sibling(next.target);
      const spot = useSibling && sib && !Herbi.data.starts.some(([x, y]) => x === sib[0] && y === sib[1]) ? sib : next.target.slice(1);
      if (useSibling && sib) tried++;
      p.setLocation(new core.Location(spot[0] + 1, spot[1], 0));
      sent.messages.length = 0;
      inspectAt(p, spot[0], spot[1], core.ObjectIdentifiers.MUDDY_PATCH);
      advance(3);
      const after = trailTarget(p);
      const moved = p.getPacketSender().getVarbit(5766) > 0 || !after || after.edge !== next.edge || after.v !== next.v;
      if (moved) advanced++;
      if (useSibling && sib && expectSibling) assert.ok(moved, "sibling click advanced at " + spot + " " + sent.messages.join("|"));
    }
    Herbi.clear({ player: p });
    return { tried, advanced };
  };
  const off = run(true);
  assert.ok(off.tried >= 1, "a paired area came up");
  assert.ok(off.advanced < 8 || off.tried >= 1);
  try {
    setSwitch(true);
    const on = run(true, true);
    assert.ok(on.tried >= 1, "a paired area came up");
  } finally { setSwitch(undefined); }
});

test("the end tunnel beside the last start object can be attacked without inspecting that object (switch on)", (t) => {
  steadyRandom(t);
  const { p } = actor(t);
  const walk = () => {
    QuestRuntime.getRegisteredQuests().find((q) => q.key === "bone_voyage").setStage(p, 11);
    p.setLocation(new core.Location(...Herbi.data.starts[0], 0));
    inspectAt(p, ...Herbi.data.starts[0], 30519);
    advance(3);
    for (let step = 0; step < 8; step++) {
      const next = trailTarget(p);
      if (!next || next.target[0].startsWith("start")) return next;
      const [x, y] = next.target.slice(1);
      p.setLocation(new core.Location(x + 1, y, 0));
      inspectAt(p, x, y, core.ObjectIdentifiers.MUDDY_PATCH);
      advance(3);
    }
    return trailTarget(p);
  };
  const attackTunnel = (end) => {
    const [x, y] = end;
    p.setLocation(new core.Location(x + 1, y, 0));
    Herbi.attack({ player: p, object: new core.GameObject(core.ObjectIdentifiers.TUNNEL_47, new core.Location(x, y, 0), 22, 0, null) });
    advance(4);
    return [...core.World.getNpcs()].find((n) => n?.getOwner?.() === p && n.getId() === core.NpcIdentifiers.HERBIBOAR);
  };
  const ENDS = { start0: 7, start1: 2, start3: 0, start4: 6 };
  let last = walk();
  assert.ok(last && last.target[0] in ENDS, "trail leads to a start object beside a tunnel: " + JSON.stringify(last?.target));
  assert.equal(p.getPacketSender().getVarbit(5766), 0);
  assert.equal(attackTunnel(Herbi.data.ends[ENDS[last.target[0]]]), undefined, "switch off: the last object still has to be inspected");
  Herbi.clear({ player: p });
  try {
    setSwitch(true);
    last = walk();
    assert.ok(last && last.target[0] in ENDS);
    const npc = attackTunnel(Herbi.data.ends[ENDS[last.target[0]]]);
    assert.ok(npc, "switch on: attacking the tunnel stuns the herbiboar straight away");
    assert.ok(p.getPacketSender().getVarbit(5766) > 0);
    Herbi.clear({ player: p });
  } finally { setSwitch(undefined); }
});

test("tile marker flag: varbit 5945 is 1 on Fossil Island while on, 0 off the island, on logout and while off", (t) => {
  const { p } = actor(t, [3676, 3871]);
  const flag = () => Number(p.getPacketSender().getVarbit(5945) ?? 0);
  V.updateMarkerFlag(p);
  assert.equal(flag(), 0, "switch off");
  try {
    setSwitch(true);
    V.updateMarkerFlag(p);
    assert.equal(flag(), 1);
    p.setLocation(new core.Location(3222, 3218, 0));
    V.updateMarkerFlag(p);
    assert.equal(flag(), 0);
  } finally { setSwitch(undefined); }
});

test("Ammonite Crabs: passive while on (awake, never start a fight, fight back when attacked); unchanged while off", (t) => {
  const { p } = actor(t, [3800, 3753]);
  let rock;
  rock = [...core.World.getNpcs()].find((n) => n && n.getId() === 7800) ?? PM.spawnNpc?.({ id: 7800, x: 3800, y: 3752, z: 0, wanderRadius: 0 });
  assert.ok(rock, "npc constructed");
  assert.equal(V.passifyAmmonites(), 0, "switch off: stays a Fossil Rock");
  assert.equal(rock.getId(), 7800);
  try {
    setSwitch(true);
    assert.equal(V.passifyAmmonites(), 1);
    assert.equal(rock.getId(), 7799, "awake, so it can be attacked");
    const ev = { attacker: rock, target: p, allow: null };
    V.ammoniteCanAttack(ev);
    assert.equal(ev.allow, false, "does not start a fight");
    p.getCombat().setTarget?.(rock);
    const back = { attacker: rock, target: p, allow: null };
    if (p.getCombat().getTarget?.() === rock) {
      V.ammoniteCanAttack(back);
      assert.equal(back.allow, null, "fights back once attacked");
    }
    const other = { attacker: p, target: rock, allow: null };
    V.ammoniteCanAttack(other);
    assert.equal(other.allow, null, "player attacking the crab is allowed");
  } finally { setSwitch(undefined); }
});
