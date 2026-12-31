"use strict";
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { scenario } = require("./helpers/scenario.cjs");

const PM = require("../dist/plugins/PluginManager").PluginManager;
const { RegionManager: R } = require("../dist/game/collision/RegionManager");
const { MapObjects } = require("../dist/game/entity/impl/object/MapObjects");
const { CacheDefinitions: C } = require("../dist/game/cache/CacheDefinitions");
const { NPC } = require("../dist/game/entity/impl/npc/NPC");
const { Location } = require("../dist/game/model/Location");
const { ObjectDefinition } = require("../dist/game/definition/ObjectDefinition");
const UI = require("../plugins/interface/TeleportInterface.plugin")._test;
const Val = require("../plugins/bosses/ValNightmareTeleportToEntrance.plugin");
const Reenter = require("../plugins/world/ValBossRaidQuickReenter.plugin")._test;
const Common = require("../plugins/bosses/nightmare/Common.Nightmare");
const Dream = require("../plugins/bosses/nightmare/Dream.Nightmare");

const OLD = [3726, 3357, 0];
const NEW = {
  nightmare: [3808, 9756, 1],
  "phosanis-nightmare": [3808, 9779, 1],
};
const original = PM.getPluginConfig;
let setting = true;
let serial = 0;
before(() => {
  PM.getPluginConfig = function (key, fallback) {
    if (key === Val.SWITCH) return setting;
    if (key === Reenter.SWITCH) return true;
    return original.call(this, key, fallback);
  };
});
after(() => { PM.getPluginConfig = original; });

const pos = (p) => [p.getLocation().getX(), p.getLocation().getY(), p.getLocation().getZ()];
const xyz = (l) => ({ x: l.getX(), y: l.getY(), z: l.getZ() });

async function make(t) {
  const s = await scenario(t, { at: [3089, 3502, 0], name: "NmTeleport" + (++serial) });
  t.after(() => {
    const d = Dream.dreamOf(s.player);
    if (d) {
      d.removePlayer(s.player);
      if (d.players.size === 0 && !d.ended) d.end();
    }
  });
  return s;
}

async function waitAt(s, tile) {
  for (let i = 0; i < 15; i++) {
    await s.ticks(1);
    if (pos(s.player).join() === tile.join()) return;
  }
  assert.deepEqual(pos(s.player), tile);
}

function command(p, base) {
  return PM.emitCommand({ player: p, raw: base, base, parts: [base], handled: false });
}

function sleepingNightmare() {
  const raw = require("../data/definitions/npc-spawns.json");
  const list = Array.isArray(raw) ? raw : raw.spawns;
  const spawns = list.filter((n) => n.id === Common.data.npcs.entry);
  assert.equal(spawns.length, 1);
  const n = spawns[0];
  // Build the actual NPC from the server's spawn data.
  return new NPC(n.id, new Location(n.x, n.y, n.level));
}

function poolDefinition(player, pool) {
  // Scenario players skip login, which enables the pool for every player.
  player.getPacketSender().sendVarbit(C.getObject(pool.getId()).transformVarbit, 1);
  return ObjectDefinition.forPlayer(pool.getId(), player);
}

function teleport(s, key) {
  UI.teleport(s.player, UI.Destinations.byKey(key));
}

test("Val:nightmareTeleportToEntrance declares a valid switch and defaults off under tests", async (t) => {
  const s = await make(t);
  const p = s.player;
  const decl = Val.config[Val.SWITCH];
  assert.ok(decl.label);
  assert.equal(Number("default" in decl) + Number("defaultText" in decl), 1);
  const { validateDeclaration } = require("../dist/game/definition/WorldSettingDeclarations");
  assert.deepEqual(validateDeclaration(Val.SWITCH, decl), []);

  const other = UI.Destinations.byKey("zulrah");
  const otherTile = UI.tileOf(p, other);
  for (const key of Object.keys(NEW)) {
    const entry = UI.Destinations.byKey(key);
    assert.deepEqual(entry.tile, OLD);
    for (const value of [undefined, false]) {
      setting = value;
      assert.deepEqual(UI.tileOf(p, entry), OLD);
    }
    setting = true;
    assert.deepEqual(UI.tileOf(p, entry), NEW[key]);
  }
  setting = false;
  assert.deepEqual(UI.tileOf(p, other), otherTile);
  setting = true;
  assert.deepEqual(UI.tileOf(p, other), otherTile);

  const sent = [];
  const sender = p.getPacketSender();
  const send = sender.sendString.bind(sender);
  t.mock.method(sender, "sendString", (...args) => { sent.push(JSON.stringify(args)); return send(...args); });
  command(p, "teleports");
  assert.ok(sent.some((x) => x.includes("right in front of the sleeping Nightmare")));
  assert.ok(sent.some((x) => x.includes("right in front of the Pool of Nightmares")));
  setting = false;
  sent.length = 0;
  command(p, "teleports");
  assert.ok(sent.some((x) => x.includes("Slepe, by the manor basement trapdoor")));
  setting = true;
});

test("both landing tiles are walkable and directly south of the actual entrances", async (t) => {
  const s = await make(t);
  const p = s.player;
  teleport(s, "nightmare");
  await waitAt(s, NEW.nightmare);
  for (const x of [3776]) for (const y of [9728]) R.loadMapFiles(x, y);

  const npc = sleepingNightmare();
  assert.equal(npc.getDefinition().getName(), "The Nightmare");
  assert.deepEqual(pos(npc), [3806, 9757, 1]);
  const n = NEW.nightmare;
  assert.equal(n[1], pos(npc)[1] - 1);
  assert.ok(n[0] >= pos(npc)[0] && n[0] < pos(npc)[0] + npc.getSize());

  const poolLocation = new Location(3808, 9780, 1);
  const pool = MapObjects.get(29710, poolLocation, null);
  assert.ok(pool, "Pool of Nightmares is in the sanctuary");
  assert.equal(poolDefinition(p, pool).getName(), "Pool of Nightmares");
  assert.deepEqual(NEW["phosanis-nightmare"], [3808, 9780 - 1, 1]);
  assert.ok(poolDefinition(p, pool).getInteractions().includes("Drink-from"));

  for (const [tile, anchor] of [[NEW.nightmare, [3808, 9752, 1]], [NEW["phosanis-nightmare"], [3806, 9779, 1]]]) {
    assert.equal(!!R.blocked(new Location(...tile), null), false);
    assert.ok(tile[0] < 3840 || tile[0] >= 3904, "outside the map square copied into the dream");
    assert.ok(R.canMove(tile[0], tile[1], tile[0], tile[1] - 1, 1, 1, 1, null));
    // Walk south or west one tile at a time through the connected sanctuary floor.
    let [x, y] = tile;
    while (x !== anchor[0] || y !== anchor[1]) {
      const nx = x + Math.sign(anchor[0] - x);
      const ny = x === anchor[0] ? y + Math.sign(anchor[1] - y) : y;
      assert.ok(R.canMove(x, y, nx, ny, 1, 1, 1, null), `step from ${x},${y} to ${nx},${ny}`);
      x = nx; y = ny;
    }
  }
  assert.ok(C.getNpc(Common.data.npcs.entry));
});

for (const key of Object.keys(NEW)) {
  test(key + ": teleport stays outside, preserves introduction and enters the correct dream normally", async (t) => {
    setting = true;
    const s = await make(t);
    const p = s.player;
    // Use a regular player so the world processes area changes as it does for Val.
    p.setPlayerBot(false);
    t.after(() => p.setPlayerBot(true));
    teleport(s, key);
    await waitAt(s, NEW[key]);
    await s.ticks(2);
    assert.deepEqual(pos(p), NEW[key]);
    assert.equal(p.getPrivateArea() ?? null, null);
    assert.equal(Dream.dreamOf(p), null);

    const phosani = key === "phosanis-nightmare";
    const chains = [];
    const dm = p.getDialogueManager();
    const start = dm.startDialogues.bind(dm);
    t.mock.method(dm, "startDialogues", (chain) => { chains.push(chain); return start(chain); });

    const enter = () => {
      if (!phosani) {
        const npc = sleepingNightmare();
        assert.ok(npc);
        return PM.emitNpcInteraction({ player: p, npc, npcId: npc.getId(), npcIndex: npc.getIndex(), clickType: 1, location: xyz(npc.getLocation()), handled: false });
      }
      const loc = new Location(3808, 9780, 1);
      const object = MapObjects.get(29710, loc, null);
      const definition = poolDefinition(p, object);
      return PM.emitObjectInteraction({ player: p, object, definition, objectId: object.getId(), clickType: definition.getInteractions().indexOf("Drink-from") + 1, location: xyz(loc), handled: false });
    };

    const warnings = () => chains.flatMap((c) => [...(c.getDialogues?.()?.values() ?? [])].map((d) => String(d.getText?.() ?? d.text ?? "")));
    const warning = phosani ? Common.data.entry.phosaniWarning : Common.data.entry.warning;
    enter();
    assert.ok(!warnings().includes(warning), "first interaction still requires the introduction");
    assert.equal(Dream.dreamOf(p), null);

    chains.length = 0;
    // Phosani's introduction completes only at the end of Sister Senga's dialogue.
    if (phosani) p.setAttribute(Common.PHOSANI_INTRO_ATTRIBUTE, true);
    enter();
    if (!phosani) {
      assert.ok(warnings().includes(warning), "Danger warning still shown");
    } else {
      assert.ok(warnings().includes(warning), "Phosani danger warning still shown: " + JSON.stringify(warnings()));
    }
    assert.equal(Dream.dreamOf(p), null);

    p.setAttribute(phosani ? Common.PHOSANI_SKIP_WARNING_ATTRIBUTE : Common.SKIP_WARNING_ATTRIBUTE, true);
    dm.reset?.();
    enter();
    for (let i = 0; i < 8 && !p.getPrivateArea(); i++) await s.ticks(1);
    const dream = Dream.dreamOf(p);
    assert.ok(dream, "entered the dream");
    assert.equal(dream.phosani, phosani);
    assert.ok(p.getPrivateArea());

    Dream.leave(p);
    await waitAt(s, NEW[key]);
    assert.equal(p.getPrivateArea() ?? null, null);
  });
}

test("::reenter and ::refight use new landings for previously saved destinations", async (t) => {
  const s = await make(t);
  const p = s.player;
  for (const [key, cmd] of [["nightmare", "reenter"], ["phosanis-nightmare", "refight"]]) {
    p.setAttribute(Reenter.LAST_ATTRIBUTE, { key, name: key, x: OLD[0], y: OLD[1], z: OLD[2] });
    for (const value of [true, false]) {
      setting = value;
      p.moveTo(new Location(3089, 3502, 0));
      await waitAt(s, [3089, 3502, 0]);
      await s.ticks(8);
      p.setAttribute(Reenter.LAST_ATTRIBUTE, { key, name: key, x: OLD[0], y: OLD[1], z: OLD[2] });
      command(p, cmd);
      await waitAt(s, value ? NEW[key] : OLD);
      await s.ticks(8);
    }
    setting = true;
    const [x, y, z] = NEW[key];
    assert.equal(Reenter.destinationNear({ x, y, z }).key, key);
    const [ox, oy, oz] = OLD;
    assert.ok(Reenter.destinationNear({ x: ox, y: oy, z: oz }));
  }
});

test("developer ::nightmare command follows the switch", async (t) => {
  const s = await make(t);
  const p = s.player;
  const commands = new Map();
  require("../plugins/bosses/nightmare/Commands.Nightmare")({
    core: s.core,
    registerCommand: (name, handler) => commands.set(name, handler),
  });
  for (const value of [true, false]) {
    setting = value;
    commands.get("nightmare")({ player: p });
    await waitAt(s, value ? NEW.nightmare : [3808, 9752, 1]);
  }
  setting = true;
});
