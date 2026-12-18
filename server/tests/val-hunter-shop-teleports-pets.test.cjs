// Run: node --test tests/val-hunter-shop-teleports-pets.test.cjs
// Val (MAR-125): Hunter supplies in the Edgeville Skilling Supplies shop (44), Hunter spot teleports on the
// ::teleports Skilling tab (opened by the Edgeville Spiritual Fairy Tree), and the 2x skilling pet chance for a
// full skilling outfit from the Skilling Reward Shop.
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { Item } = require("../dist/game/model/Item");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { RegionManager } = require("../dist/game/collision/RegionManager");
const { Location } = require("../dist/game/model/Location");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");

const Plugin = require("../plugins/world/ValSkillingRewardShop.plugin.js");
const V = Plugin._test;
const SWITCH = "Val:skillingRewardShop";
const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));

const realGetPluginConfig = PM.getPluginConfig;
const switches = new Map();
const setSwitch = (value) => { if (value === undefined) switches.delete(SWITCH); else switches.set(SWITCH, value); };
let core;
before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (switches.has(key)) return switches.get(key);
    return realGetPluginConfig.call(this, key, fallback);
  };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  core = PM.getCoreApi();
  Document.apply(core, path.join(__dirname, ".."));
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PM.emitServerStartup({});
  RegionManager.init();
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

let index = 9500;
function player() {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(index++);
  p.setUsername("valmar125" + index);
  p.setRegistered(true);
  p.setLocation(new Location(3089, 3502, 0));
  p.needsPlacement = false;
  const connection = new ClientConnection(channel);
  connection.player = p;
  p.messages = [];
  const send = p.sendMessage.bind(p);
  p.sendMessage = (text) => { p.messages.push(String(text)); return send(text); };
  p.getInventory().resetItems();
  return p;
}
function equipPieces(p, outfit, count) {
  const eq = p.getEquipment();
  for (const [id] of outfit.pieces.slice(0, count)) {
    const slot = core.ItemDefinition.forId(id).getEquipmentSlot?.() ?? core.ItemDefinition.forId(id).getEquipmentType?.()?.getSlot?.();
    assert.ok(Number.isInteger(slot) && slot >= 0, "slot for " + id);
    eq.setItem(slot, new Item(id, 1));
  }
}

// ------------------------------------------------------------------ shop 44 Hunter supplies
const HUNTER_SUPPLIES = {
  traps: [10006, 10008, 10031, 10025],
  netsAndJars: [10010, 11259, 10012, 11260],
  trackingAndPitfalls: [10150, 21126, 10092, 10029, 29305],
  netTraps: [954, 303, 34631],
  baitAndScent: [10142, 10143, 10144, 10145, 9994, 9996, 29166, 31712],
  birdhouses: [1511, 8792, 21512, 1755, 2347],
  deadfallsAndPitfalls: [946, 1511],
  sandworms: [952, 1925],
  driftNets: [21652],
  aerialFishing: [2162, 11334],
};

test("shop 44 stocks every Hunter supply needed to start and level Hunter, grouped together", () => {
  const shop = read("custom-shops.json").find((s) => s.id === 44);
  const ids = shop.originalStock.map((r) => r.id);
  for (const [group, wanted] of Object.entries(HUNTER_SUPPLIES)) {
    for (const id of wanted) assert.ok(ids.includes(id), group + " is missing " + id + " " + CacheDefinitions.getItem(id)?.name);
  }
  const added = [10006, 10008, 10031, 10025, 10010, 11259, 10012, 11260, 10150, 21126, 10092, 10029, 29305, 954, 34631,
    10142, 10143, 10144, 10145, 9994, 9996, 29166, 31712, 1511, 8792, 21512, 21652, 2162, 11334];
  const start = ids.indexOf(1775) + 1;
  assert.deepEqual(ids.slice(start), added, "Hunter supplies grouped at the end of shop 44");
  assert.equal(new Set(ids).size, ids.length, "no duplicates");
  assert.ok(ids.length <= 200, "shop 44 stays within shop slot limits: " + ids.length);
  for (const row of shop.originalStock) {
    assert.equal(row.amount, 2_000_000_000, "unlimited " + row.id);
    assert.ok(row.price >= 1, "priced " + row.id);
    assert.ok(CacheDefinitions.getItem(row.id)?.name, "cache item " + row.id);
  }
});

// ------------------------------------------------------------------ Hunter teleports
const HUNTER_CREATURES = /crimson swift|golden warbler|copper longtail|cerulean twitch|tropical wagtail|ruby harvest|sapphire glacialis|snowy knight|black warlock|chinchompa|salamander|swamp lizard|kebbit|larupia|graahk|kyatt|antelope|pyre fox|jerboa|moth|ferret|matthias|herbiboar/i;
const NEW_HUNTER = {
  "hunter-north-falador": [2986, 3403, 0],
  "hunter-east-al-kharid": [3320, 3296, 0],
  "hunter-musa-point": [2856, 3146, 0],
  "hunter-piscatoris-chinchompas": [2313, 3543, 0],
  "hunter-piscatoris-kebbits": [2370, 3586, 0],
  "hunter-rellekka": [2705, 3778, 0],
  "hunter-canifis-swamp-lizards": [3535, 3448, 0],
  "hunter-uzer-orange-salamanders": [3400, 3136, 0],
  "hunter-red-salamanders": [2447, 3224, 0],
  "hunter-kharazi-graahk": [2766, 3006, 0],
  "hunter-varlamore-sunlight-moths": [1560, 3000, 0],
  "hunter-auburnvale-jerboas": [1510, 3045, 0],
  "hunter-sunlight-antelopes": [1736, 3005, 0],
};

test("the Spiritual Fairy Tree's ::teleports Skilling tab lists the Hunter spots, each on a walkable tile beside live Hunter spawns", () => {
  const data = require("../plugins/interface/data/teleports.json");
  const byKey = new Map(data.destinations.map((d) => [d.key, d]));
  for (const key of ["hunter-guild", "black-chinchompas", "carnivorous-chinchompas", "skilling-falconry-piscatoris"]) assert.ok(byKey.has(key), "existing " + key);
  const npcs = read("npc-spawns.json").concat(read("npc-spawns-custom.json"));
  for (const [key, tile] of Object.entries(NEW_HUNTER)) {
    const d = byKey.get(key);
    assert.ok(d, key);
    assert.deepEqual(d.tile, tile, key + " tile");
    assert.equal(d.tab, "skilling");
    assert.equal(d.group, "Hunter");
    assert.ok((CacheDefinitions.getObjId(d.icon) ?? -1) >= 0, key + " icon " + d.icon);
    const [x, y, z] = tile;
    RegionManager.loadMapFiles(x, y);
    const L = new Location(x, y, z);
    assert.equal(RegionManager.blocked(L, null), false, key + " walkable");
    assert.equal(RegionManager.isWater(L), false, key + " not water");
    assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => RegionManager.canMove(x, y, x + dx, y + dy, z, 1, 1, null)), key + " can walk off");
    assert.ok(npcs.some((s) => HUNTER_CREATURES.test(s.name ?? "") && (s.level ?? 0) === z && Math.max(Math.abs(s.x - x), Math.abs(s.y - y)) <= 14), key + " beside Hunter spawns");
  }
  assert.equal(new Set(data.destinations.map((d) => d.key)).size, data.destinations.length, "unique keys");
});

// ------------------------------------------------------------------ full-outfit 2x pet boost
const PET_CASES = [
  ["spiritAngler", "FISHING", "fishing:success"],
  ["prospector", "MINING", "mining:success"],
  ["lumberjack", "WOODCUTTING", "woodcutting:success"],
  ["farmer", "FARMING", "farming:success"],
  ["rogue", "THIEVING", "thieving:success"],
  ["eye", "RUNECRAFTING", "runecrafting:success"],
  ["hunter", "HUNTER", "hunter:success"],
];

test("pet boost listeners run before Pets.plugin.js on every skilling pet roll event", () => {
  for (const name of V.PET_ROLL_EVENTS) {
    const hooks = PM.customEventHooks.get(name) ?? [];
    const ours = hooks.findIndex((h) => h.handler === V.boostPetRoll);
    if (hooks.length === 0) continue;
    assert.ok(ours >= 0, name + " has the boost listener");
    if (["fishing:success", "hunter:success", "mining:success", "pets:skilling-roll"].includes(name)) assert.equal(ours, 0, name + " boost first");
  }
});

test("full outfit halves the pet roll denominator (2x chance); partial outfit and switch off leave it unchanged", () => {
  try {
    for (const [key, skillName, eventName] of PET_CASES) {
      const outfit = V.OUTFITS.find((o) => o.key === key);
      const skill = core.Skill[skillName];
      setSwitch(true);
      let p = player();
      equipPieces(p, outfit, outfit.pieces.length);
      let ev = { player: p, skill, petBase: 100000 };
      PM.emitCustomEvent(eventName, ev);
      const level = p.getSkillManager().getMaxLevel(skill);
      assert.ok(Math.abs(ev.petChance - (100000 - level * 25) / 2) < 1e-6, key + " full set petChance " + ev.petChance);
      ev = { player: p, skill, petChance: 6500 };
      PM.emitCustomEvent(eventName, ev);
      assert.equal(ev.petChance, 3250, key + " full set halves petChance");
      p = player();
      equipPieces(p, outfit, outfit.pieces.length - 1);
      ev = { player: p, skill, petBase: 100000 };
      PM.emitCustomEvent(eventName, ev);
      assert.equal(ev.petChance, undefined, key + " partial outfit no boost");
      setSwitch(undefined);
      p = player();
      equipPieces(p, outfit, outfit.pieces.length);
      ev = { player: p, skill, petBase: 100000 };
      PM.emitCustomEvent(eventName, ev);
      assert.equal(ev.petChance, undefined, key + " switch off no boost");
    }
  } finally { setSwitch(undefined); }
});

test("full Prospector really doubles Mining pet awards through Pets.plugin.js; partial and switch off do not", () => {
  const realRandom = Math.random;
  try {
    const prospector = V.OUTFITS.find((o) => o.key === "prospector");
    const sweep = (pieces, enabled) => {
      setSwitch(enabled ? true : undefined);
      const p = player();
      equipPieces(p, prospector, pieces);
      let hits = 0;
      const N = 100000;
      for (let i = 0; i < N; i++) {
        const v = (i + 0.5) / N;
        Math.random = () => v;
        const msgs = p.messages.length;
        PM.emitCustomEvent("mining:success", { player: p, skill: core.Skill.MINING, petChance: 1000 });
        if (p.messages.length > msgs) hits++;
      }
      return hits;
    };
    const base = sweep(0, true);
    const partial = sweep(3, true);
    const full = sweep(4, true);
    const off = sweep(4, false);
    console.log("pet hits base/partial/full/off", base, partial, full, off);
    assert.ok(base > 0, "base hits " + base);
    assert.ok(Math.abs(full / base - 2) < 0.05, "full set doubles: " + full + " vs " + base);
    assert.equal(partial, base, "partial outfit same as base");
    assert.equal(off, base, "switch off same as base");
  } finally { Math.random = realRandom; setSwitch(undefined); }
});

test("Wintertodt phoenix: full Pyromancer outfit doubles the phoenix chance, partial and switch off do not", () => {
  const Rewards = require("../plugins/minigames/wintertodt/Rewards.Wintertodt");
  assert.ok(Rewards.__valPhoenixBoost, "phoenix wrapper installed at startup");
  const pyro = V.OUTFITS.find((o) => o.key === "pyromancer");
  const phoenixes = (pieces, enabled) => {
    setSwitch(enabled ? true : undefined);
    const p = player();
    equipPieces(p, pyro, pieces);
    let hits = 0;
    const N = 250000;
    for (let i = 0; i < N; i++) {
      const v = (i + 0.5) / N;
      let used = false;
      const rnd = () => { if (!used) { used = true; return v; } return 0.9999; };
      if (Rewards.roll(p, rnd)?.pet) hits++;
    }
    return hits;
  };
  try {
    const base = phoenixes(0, true);
    assert.equal(base, 100, "1/2500 of 250000");
    assert.equal(phoenixes(4, true), 200, "full Pyromancer 1/1250");
    assert.equal(phoenixes(3, true), 100, "partial Pyromancer unchanged");
    assert.equal(phoenixes(4, false), 100, "switch off unchanged");
  } finally { setSwitch(undefined); }
});

test("Guild hunter outfit is sold in shop 49 and its bonus text mentions the full-set pet boost", () => {
  setSwitch(true);
  try {
    V.registerShop();
    const shop = ShopManager.shopsById.get(49);
    for (const id of [29263, 29265, 29267, 29269]) assert.ok(shop.order.includes(id), "shop 49 sells " + id);
    const hunter = V.OUTFITS.find((o) => o.key === "hunter");
    const p = player();
    equipPieces(p, hunter, 4);
    V.showStatus(p);
    assert.ok(p.messages.some((m) => /Guild hunter outfit: 4\/4 worn.*2x skilling pet chance/.test(m)), p.messages.join(" | "));
    assert.ok(p.messages.some((m) => /Full outfit .*2x chance at that skill's skilling pet/.test(m)), p.messages.join(" | "));
  } finally { setSwitch(undefined); }
});
