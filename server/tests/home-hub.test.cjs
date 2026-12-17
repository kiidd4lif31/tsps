// Run after `yarn build`: node --test tests/home-hub.test.cjs
// The Edgeville home hub (docs/home-hub.md): its shops, spawns, training cash drops, rare drop
// announcements, double XP, the home Wizard and Wise Old Man, and the scaled Slayer master setting.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");

const DEFINITIONS = path.join(__dirname, "..", "data", "definitions");
const read = (file) => JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), "utf8"));
const world = read("world.json");
const shops = read("custom-shops.json");
const shop = (id) => shops.find((entry) => entry.id === id);

let core;
const config = {};
const custom = {};
const sent = [];
const players = [];

function stubApi() {
  return {
    core,
    getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
    onCustomEvent: (name, handler) => (custom[name] ??= []).push(handler),
    emitCustomEvent: (name, payload) => (custom[name] ?? []).forEach((handler) => handler(payload)),
  };
}

function fakePlayer(name = "val") {
  const messages = [];
  const attributes = new Map();
  return {
    messages,
    getUsername: () => name,
    sendMessage: (text) => messages.push(text),
    getAttribute: (key) => attributes.get(key),
    setAttribute: (key, value) => attributes.set(key, value),
  };
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PluginManager.getCoreApi();
  core.World.getPlayers = () => players;
});

test("players spawn, respawn and ::home at Edgeville", () => {
  assert.deepEqual(world.spawn, { x: 3089, y: 3502, z: 0 });
});

test("the four home shops: no bronze at Vannaka, ranger boots at 5m, nothing from raids or the mega rares", () => {
  const melee = shop(40), magic = shop(41), ranged = shop(42), supplies = shop(43);
  for (const entry of [melee, magic, ranged, supplies]) assert.ok(entry && entry.originalStock.length > 0);
  const bronze = new Set([1291, 1321, 1205, 1117, 1075, 1087, 1155, 1139, 1189, 1173, 1103, 4119]);
  assert.deepEqual(melee.originalStock.filter((row) => bronze.has(row.id)).map((row) => row.id), [], "bronze is out");
  assert.ok(melee.originalStock.some((row) => row.id === 1153), "iron stays (iron full helm)");
  assert.equal(ranged.originalStock.find((row) => row.id === 2577)?.price, 5000000, "ranger boots");
  const banned = [20997, 22325, 27275, 21003, 21006, 21018, 21021, 21024, 11802, 11804, 11806, 11808, 12926, 13652,
    11785, 26374, 22322, 21902, 13235, 13237, 13239, 21892, 6914, 11998, 12000, 4716, 4718, 4720, 4722];
  for (const entry of [melee, magic, ranged, supplies]) {
    // Val (MAR-77): Vannaka's Edgeville Melee Shop (40) now sells Dharok's set with the other Barrows pieces.
    const dharoks = entry.id === 40 ? [4716, 4718, 4720, 4722] : [];
    // Val (MAR-73): Lowe's Edgeville Ranged Shop (42) now sells the Armadyl crossbow at 30,000,000.
    const armadyl = entry.id === 42 ? [11785] : [];
    const found = entry.originalStock.filter((row) => banned.includes(row.id) && !dharoks.includes(row.id) && !armadyl.includes(row.id)).map((row) => row.id);
    assert.deepEqual(found, [], entry.name + " sells a boss or raid drop");
    // Val asked for these amulets in the home shops: fury and torture in melee (40), occult in magic (41),
    // anguish in ranged (42). Each may appear only in its own shop.
    const allowedAmulets = { 40: [6585, 19553], 41: [12002], 42: [19547] };
    const amulets = entry.originalStock.filter((row) => [6585, 19553, 12002, 19547].includes(row.id)).map((row) => row.id);
    assert.deepEqual(amulets.filter((id) => !(allowedAmulets[entry.id] ?? []).includes(id)), [], entry.name + " sells an amulet meant for another shop");
    for (const row of entry.originalStock) assert.ok(Number.isInteger(row.price) && row.price > 0, entry.name + ": " + row.id + " has a price");
  }
  assert.deepEqual([melee, magic, ranged, supplies].map((entry) => entry.npcInteractions[0].npcIds[0]), [403, 3247, 2883, 775]);
  assert.equal(world.plugins.CustomShops, false, "::shops (its PK and godsword shops) is off");
});

test("the Fishmonger's food shop (43) sells prayer potion(4), super restore(4), antipoison(4), superantipoison(4) and sanfew serum(4) (Val)", () => {
  const supplies = shop(43);
  assert.deepEqual(supplies.npcInteractions[0].npcIds, [775], "Fishmonger");
  const prayer = supplies.originalStock.filter((row) => row.id === 2434);
  const antipoison = supplies.originalStock.filter((row) => row.id === 2446);
  const restore = supplies.originalStock.filter((row) => row.id === 3024);
  const sanfew = supplies.originalStock.filter((row) => row.id === 10925);
  const superAnti = supplies.originalStock.filter((row) => row.id === 2448);
  assert.equal(prayer.length, 1, "prayer potion(4) once");
  assert.equal(antipoison.length, 1, "antipoison(4) once");
  assert.equal(restore.length, 1, "super restore(4) once");
  assert.equal(sanfew.length, 1, "sanfew serum(4) once");
  assert.equal(restore[0].price, 8710);
  assert.equal(sanfew[0].price, 15000);
  assert.equal(superAnti.length, 1, "superantipoison(4) once");
  assert.equal(superAnti[0].price, 952, "superantipoison(4) at its item value");
  const ids = supplies.originalStock.map((row) => row.id);
  assert.equal(ids.indexOf(2448), ids.indexOf(2446) + 1, "superantipoison right after antipoison");
  assert.equal(prayer[0].price, 9343);
  assert.equal(antipoison[0].price, 494, "antipoison(4) at its item value, like the prayer potion");
  for (const row of [...prayer, ...restore, ...antipoison, ...superAnti, ...sanfew]) assert.ok(row.amount >= 500, row.id + " stock");
});

test("the home's NPCs and objects stand where the plan puts them", () => {
  const spawns = read("npc-spawns-custom.json");
  const at = (name) => spawns.find((spawn) => spawn.name === name);
  assert.deepEqual([at("Vannaka").x, at("Vannaka").y], [3093, 3506]);
  assert.deepEqual([at("Wizard").x, at("Wizard").y], [3086, 3501]);
  assert.deepEqual([at("Mac").x, at("Mac").y], [3092, 3498]);
  assert.deepEqual([at("Wise Old Man").x, at("Wise Old Man").y], [3086, 3498]);
  const objects = read("object-spawns.json").map((object) => object.id);
  for (const id of [29241, 13197, 31858]) assert.ok(objects.includes(id), "object " + id);
});

test("the home pool and altars stand in their new places", () => {
  const objects = read("object-spawns.json");
  const placed = (id) => objects.filter((object) => object.id === id && !object.remove)
    .map((object) => [object.position.x, object.position.y, object.position.z, object.face]);
  // Pool and prayer altar outside, side by side against the general store's south wall, by the Wilderness sign.
  assert.deepEqual(placed(29241), [[3083, 3505, 0, 3]], "ornate pool against the general store's south wall");
  assert.deepEqual(placed(13197), [[3081, 3506, 0, 0]], "gilded altar against the general store's south wall");
  assert.deepEqual(placed(31858), [[3097, 3512, 0, 0]], "Altar of the Occult against the barn's north wall, opening south into the barn");
  // Val: the extra booth beside the bank's east door "shouldn't be here". The hub spawns no bank booth;
  // the bank keeps its original booths (3096 and 3098 at 3493, 3095 at 3491 and 3489).
  assert.deepEqual(placed(10355), [], "no extra bank booth spawned by the hub");
  const removed = objects.filter((object) => object.remove).map((object) => [object.id, object.position.x, object.position.y]);
  assert.deepEqual(removed, [[298, 3091, 3510], [362, 3091, 3513], [362, 3092, 3513], [1015, 3096, 3513],
    [1016, 3097, 3513], [356, 3098, 3513], [357, 3099, 3513],
    // Plants and a bush cleared for the thieving stall column east of the bank.
    [1391, 3099, 3493], [1123, 3099, 3491], [1393, 3099, 3490]]);
  const spawns = read("npc-spawns-custom.json");
  const akutha = spawns.find((spawn) => spawn.name === "Wizard Akutha");
  assert.deepEqual([akutha.x, akutha.y], [3095, 3506], "magic shopkeeper in the shop row");
  const lowe = spawns.find((spawn) => spawn.name === "Lowe");
  assert.deepEqual([lowe.x, lowe.y], [3097, 3506], "ranged shopkeeper in the shop row");
  // The shop row stands flush against the barn's south wall (one tile south of it, y 3506).
  for (const name of ["Vannaka", "Elven Crystal Merchant", "Wizard Akutha", "Untradeables", "Lowe", "Fishmonger", "Farmer Bea"]) {
    const npc = spawns.find((spawn) => spawn.name === name);
    assert.equal(npc.y, 3506, name + " flush against the barn's south wall");
    assert.equal(npc.wanderRadius, 0, name + " stays put");
  }
  // Thieving stalls east of the bank, same order, 4 tiles south so the fruit stall no longer blocks the east door.
  const stallY = (id) => objects.filter((o) => o.id === id && !o.remove).map((o) => [o.position.x, o.position.y]);
  assert.deepEqual([11730, 28823, 11732, 11734, 11731].map(stallY), [[[3099, 3494]], [[3099, 3492]], [[3099, 3490]], [[3099, 3488]], [[3099, 3486]]]);
  // Facings (Val: "make sure they are facing the right way"). Stall fronts face east, toward the walkway at x 3101;
  // the fruit stall's model is turned the other way, so it uses face 3 where the others use face 1.
  const stallFace = (id) => objects.filter((o) => o.id === id && !o.remove).map((o) => o.face);
  assert.deepEqual([11730, 28823, 11732, 11734, 11731].map(stallFace), [[1], [3], [1], [1], [1]], "stall counters face the east walkway");
  // The shop-row NPCs face south (direction 1), away from the barn's south wall; unset means the cache default, south.
  for (const name of ["Vannaka", "Elven Crystal Merchant", "Wizard Akutha", "Untradeables", "Lowe", "Fishmonger", "Farmer Bea"]) {
    const npc = spawns.find((spawn) => spawn.name === name);
    assert.ok(npc.direction === undefined || npc.direction === 1, name + " faces south");
  }
  // Val: shopkeepers shoulder to shoulder, one per tile, same order, centred on the old row (x 3093-3099).
  const row = ["Vannaka", "Elven Crystal Merchant", "Wizard Akutha", "Untradeables", "Lowe", "Fishmonger", "Farmer Bea"];
  assert.deepEqual(row.map((name) => { const n = spawns.find((spawn) => spawn.name === name); return [n.x, n.y]; }),
    row.map((_, i) => [3093 + i, 3506]), "shop row on consecutive tiles");
});

test("training cash drops: 45% for a coin stack sized by tier, 10k to 75k in 5k steps", () => {
  const Cash = require("../plugins/npcs/TrainingCashDrops.plugin");
  const data = require("../plugins/npcs/data/training-cash-drops.json");
  Cash._test.init(stubApi());
  assert.equal(Object.keys(data.tiers).length, 14);
  Object.entries(data.tiers).forEach(([tier, amount]) => assert.equal(amount, 5000 + 5000 * Number(tier)));
  assert.equal(Cash._test.amountFor("rock_crab"), 10000);
  assert.equal(Cash._test.amountFor("rune_dragon"), 75000);
  assert.equal(Cash._test.amountFor("zulrah"), 0, "bosses are not training monsters");
  assert.equal(Cash._test.chance(), 0.45);
  const lucky = { drops: [], table: { table_id: "rock_crab" } };
  Cash._test.addCash(lucky, () => 0.44);
  assert.deepEqual(lucky.drops, [{ itemId: core.ItemIdentifiers.COINS, amount: 10000, noted: false }]);
  const unlucky = { drops: [], table: { table_id: "rock_crab" } };
  Cash._test.addCash(unlucky, () => 0.45);
  assert.deepEqual(unlucky.drops, []);
  config["TrainingCashDrops:enabled"] = false;
  Cash._test.addCash(unlucky, () => 0);
  assert.deepEqual(unlucky.drops, [], "switched off");
  delete config["TrainingCashDrops:enabled"];
});

test("rare drops and pets are announced to everyone, and the switch turns it off", () => {
  const Announce = require("../plugins/world/DropAnnouncements.plugin");
  Announce._test.init(stubApi());
  const killer = fakePlayer("Val"), other = fakePlayer("friend");
  players.splice(0, players.length, killer, other);
  const table = { entries: [{ item_id: 4151, rarity: 1 / 512 }, { item_id: 995, rarity: 0.5 }] };
  const lines = Announce._test.dropLines({ player: killer, npcId: 415, drops: [{ itemId: 4151, amount: 1 }, { itemId: 995, amount: 300 }], table });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Val received a rare drop: Abyssal whip/);
  Announce._test.announcePet({ player: killer, itemId: 12921 });
  assert.match(other.messages.at(-1), /\[News\] Val has received a pet: Pet Snakeling!/);
  config["DropAnnouncements:enabled"] = false;
  const before = other.messages.length;
  Announce._test.announcePet({ player: killer, itemId: 12921 });
  assert.equal(other.messages.length, before);
  delete config["DropAnnouncements:enabled"];
});

test("::doublexp doubles XP for everyone but Realism accounts, and announces it", () => {
  const DoubleXp = require("../plugins/commands/DoubleXp.plugin");
  const api = stubApi();
  DoubleXp._test.init(api);
  const realism = fakePlayer("realist");
  realism.setAttribute("realism:enabled", true);
  api.onCustomEvent("realism:query", (query) => { query.realism = query.player.getAttribute("realism:enabled") === true; });
  const normal = fakePlayer("normal");
  players.splice(0, players.length, normal, realism);
  const gain = (player) => { const event = { player, multiplier: 1 }; DoubleXp._test.experience(event); return event.multiplier; };
  assert.equal(gain(normal), 1, "off by default");
  DoubleXp._test.toggle({ player: normal, parts: ["doublexp", "on"] });
  assert.match(normal.messages.at(-1), /Double XP has started/);
  assert.equal(gain(normal), 2);
  assert.equal(gain(realism), 1, "Realism stays at its own rate");
  DoubleXp._test.toggle({ player: normal, parts: ["doublexp", "off"] });
  assert.equal(gain(normal), 1);
});

test("the home Wizard opens ::teleports; a Wizard elsewhere keeps his talk", () => {
  const Common = require("../plugins/world/homehub/Common.HomeHub");
  const Teleporter = require("../plugins/world/homehub/Teleporter.HomeHub");
  const api = stubApi();
  Common.init(api);
  const opened = [];
  api.onCustomEvent("teleports:open", ({ player }) => opened.push(player));
  const spawn = core.WorldDefinition.WORLD_SPAWN;
  const npcAt = (x, y) => ({ getLocation: () => new core.Location(x, y, 0) });
  const player = fakePlayer();
  assert.equal(Teleporter._test.talk({ player, npc: npcAt(spawn.getX() - 3, spawn.getY() - 1) }), true);
  assert.deepEqual(opened, [player]);
  assert.equal(Teleporter._test.talk({ player, npc: npcAt(3109, 3162) }), false, "the Wizards' Tower keeps its wizards");
});

test("Slayer:levelScaledMasters is on for Vannaka and the hub Nieve in this world", () => {
  assert.deepEqual(world.pluginConfig["Slayer:levelScaledMasters"], ["Vannaka", "Nieve"]);
  const Masters = require("../plugins/skills/slayer/Masters.Slayer");
  assert.equal(typeof Masters.scaledMaster, "function");
});

test("starter kits: everyone's, and the Ironman one with 10,000 coins instead of 25,000", () => {
  const kit = world.pluginConfig["TutorialIsland:starterKit"];
  const ironman = world.pluginConfig["TutorialIsland:ironmanStarterKit"];
  assert.ok(kit.length <= 28 && ironman.length <= 28);
  assert.equal(kit.find((entry) => entry.id === 995).amount, 25000);
  assert.equal(ironman.find((entry) => entry.id === 995).amount, 10000);
  assert.deepEqual(kit.map((entry) => entry.id), ironman.map((entry) => entry.id));
});
