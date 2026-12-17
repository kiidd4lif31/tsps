// Run after a build: node --test tests/val-drop-announcements.test.cjs
// Val: global drop announcements only for big drops (world.json DropAnnouncements:bigDropsOnly true):
// a stack worth 1m+ or a genuine unique. Cheap rare drops (adamant helms, rune items, rare-drop-table
// junk) are not announced. Pets keep their own announcement. With the switch off the original
// rarity behaviour is unchanged (drop-announcements-value, home-hub and pet-announcements tests).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
require("../dist/Server").Server.installProductionPathResolver();
require("../dist/game/cache/CachePipeline").CachePipeline.initialize();
const Announcements = require("../plugins/world/DropAnnouncements.plugin");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");

const config = { "DropAnnouncements:enabled": true, "DropAnnouncements:rarity": 128, "DropAnnouncements:minValue": 1000000, "DropAnnouncements:bigDropsOnly": true };
const sent = [];
const reader = { sendMessage: (m) => sent.push(m) };
const handlers = new Map();
Announcements.register({
  getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
  core: { ItemDefinition, CacheDefinitions, CacheDefinitions, World: { getPlayers: () => [reader] }, CacheDefinitions },
  onCustomEvent(name, handler) { handlers.set(name, [...(handlers.get(name) ?? []), handler]); },
});
const emit = (name, event) => { sent.length = 0; for (const h of handlers.get(name) ?? []) h(event); return [...sent]; };

const ADAMANT_FULL_HELM = 1161, RUNE_KITESHIELD = 1201, DRAGON_MED_HELM = 1149, BONES = 526, COINS = 995;
const DRAGON_WARHAMMER = 13576, TWISTED_BOW = 20997;
const DRACONIC_VISAGE = 11286, JAR_OF_SWAMP = 12936, AHRIMS_HOOD = 4708, KARILS_COIF = 4732, ETERNAL_CRYSTAL = 13227;
const SERPENTINE_VISAGE = 12927, BANDOS_BOOTS = 11836, ZULRAH_SCALES = 12934;
const SNAKELING = 12921;

const player = { getUsername: () => "Val" };
const lines = (drops, table) => Announcements._test.dropLines({ player, npcId: 6766, drops, table });
const rare = (itemId, oneIn) => ({ entries: [{ item_id: itemId, rarity: 1 / oneIn }] });

test("world.json turns big-drops-only on", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig["DropAnnouncements:bigDropsOnly"], true);
  assert.equal(world.pluginConfig["DropAnnouncements:minValue"], 1000000);
});

test("an adamant full helm is not announced, even at 1/128 or rarer", () => {
  assert.deepEqual(lines([{ itemId: ADAMANT_FULL_HELM, amount: 1 }], rare(ADAMANT_FULL_HELM, 128)), []);
  assert.deepEqual(lines([{ itemId: ADAMANT_FULL_HELM, amount: 1 }], rare(ADAMANT_FULL_HELM, 512)), []);
});

test("other cheap rare junk (rune items, rare-drop-table dragon med helm, bones) is not announced", () => {
  for (const id of [RUNE_KITESHIELD, DRAGON_MED_HELM, BONES]) {
    assert.ok(Announcements._test.unitValue(id) < 1000000, id + " is cheap");
    assert.deepEqual(lines([{ itemId: id, amount: 1 }], rare(id, 1000)), [], "item " + id);
  }
  assert.deepEqual(lines([{ itemId: COINS, amount: 5000000 }]), []);
  assert.deepEqual(lines([{ itemId: ZULRAH_SCALES, amount: 300 }], rare(ZULRAH_SCALES, 1)), []);
});

test("a drop worth more than 1,000,000 coins is announced with its value", () => {
  assert.ok(Announcements._test.unitValue(DRAGON_WARHAMMER) > 1000000);
  const out = lines([{ itemId: DRAGON_WARHAMMER, amount: 1 }]);
  assert.equal(out.length, 1);
  assert.match(out[0], /\[News\] Val received a drop: Dragon warhammer \(/);
  const bow = lines([{ itemId: TWISTED_BOW, amount: 1 }], rare(TWISTED_BOW, 1000));
  assert.equal(bow.length, 1);
});

test("a stack counts as a whole towards 1m", () => {
  const unit = Announcements._test.unitValue(RUNE_KITESHIELD);
  const amount = Math.ceil(1000000 / unit);
  assert.equal(lines([{ itemId: RUNE_KITESHIELD, amount }]).length, 1);
});

test("genuine uniques are announced even when worth under 1m", () => {
  for (const id of [DRACONIC_VISAGE, JAR_OF_SWAMP, AHRIMS_HOOD, KARILS_COIF, ETERNAL_CRYSTAL, SERPENTINE_VISAGE, BANDOS_BOOTS]) {
    assert.equal(Announcements._test.isUnique(id), true, "unique " + id);
    const out = lines([{ itemId: id, amount: 1 }], rare(id, 3000));
    assert.equal(out.length, 1, "announced " + id);
    assert.match(out[0], /\[News\] Val received a drop: /);
  }
  assert.ok(Announcements._test.unitValue(JAR_OF_SWAMP) < 1000000);
  assert.ok(Announcements._test.unitValue(AHRIMS_HOOD) < 1000000);
});

test("adamant and rune gear are not treated as uniques", () => {
  for (const id of [ADAMANT_FULL_HELM, RUNE_KITESHIELD, DRAGON_MED_HELM, ZULRAH_SCALES]) assert.equal(Announcements._test.isUnique(id), false, "item " + id);
});

test("a pet item in the drops is not announced as a unique (pets have their own announcement)", () => {
  assert.equal(Announcements._test.isUnique(SNAKELING), false);
  assert.deepEqual(lines([{ itemId: SNAKELING, amount: 1 }], rare(SNAKELING, 3000)), []);
});

test("pet announcements still go to everyone", () => {
  const out = emit("pets:obtained", { player, itemId: SNAKELING, petName: "SNAKELING" });
  assert.equal(out.length, 1);
  assert.match(out[0], /\[News\] Val has received a pet: Pet Snakeling!/);
});

test("Barrows chest pieces are announced, chest runes are not", () => {
  const out = emit("loot-tracker:add", { player, source: 61, category: 3, items: [[AHRIMS_HOOD, 1], [562, 20], [COINS, 3000]] });
  assert.equal(out.length, 1);
  assert.match(out[0], /Ahrim's hood/);
});

test("raid chest uniques are announced (Chambers of Xeric, Tombs of Amascut sarcophagus)", () => {
  assert.equal(emit("loot-tracker:add", { player, source: 70, category: 3, items: [[TWISTED_BOW, 1]] }).length, 1);
  assert.equal(emit("loot-tracker:add-loc", { player, locId: 44825, category: 3, items: [[27277, 1]] }).length, 1);
});

test("other loot tracker entries (agility laps) are ignored", () => {
  assert.deepEqual(emit("loot-tracker:add", { player, source: 22, category: 5, items: [[TWISTED_BOW, 1]] }), []);
});

test("with bigDropsOnly off, the old rare-drop line is kept", () => {
  config["DropAnnouncements:bigDropsOnly"] = false;
  const out = lines([{ itemId: ADAMANT_FULL_HELM, amount: 1 }], rare(ADAMANT_FULL_HELM, 128));
  assert.equal(out.length, 1);
  assert.match(out[0], /received a rare drop: Adamant full helm/);
  config["DropAnnouncements:bigDropsOnly"] = true;
});
