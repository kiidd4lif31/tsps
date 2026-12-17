// Run after a build: node --test tests/val-mage-shop-iban-tomes.test.cjs
// Val (MAR-70): the Edgeville Magic Shop (41) sells Iban's staff (u) (12658) instead of Iban's staff (1409) at the
// old price (42,500), and the Tomes of Fire (20714), Water (25574) and Earth (30064) at 2,000,000 each, all
// unlimited and fully charged. Iban's staff and the tomes never use charges ("Magic:unlimitedIbanAndTomes").
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { Equipment } = require("../dist/game/model/container/impl/Equipment");
const Staff = require("../plugins/items/IbansStaff.plugin");
const Tomes = require("../plugins/items/elementaltomes/Common.ElementalTomes");
const Val = require("../plugins/items/ValUnlimitedStavesAndTomes.plugin");

const SHOP = 41, COINS = 995, UNLIMITED = 2_000_000_000;
const IBAN = 1409, IBAN_U = 12658;
const TOMES = [
  { id: 20714, empty: 20716, element: "fire", spell: "FIRE_WAVE" },
  { id: 25574, empty: 25576, element: "water", spell: "WATER_WAVE" },
  { id: 30064, empty: 30066, element: "earth", spell: "EARTH_WAVE" },
];

const readConfig = PM.getPluginConfig.bind(PM);
function switchOn(t, value = true) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === Val._test.SWITCH ? value : readConfig(key, fallback));
}

let core;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
  core = PM.getCoreApi();
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});
after(() => PM.emitServerShutdown({}));

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername("mage" + Math.floor(Math.random() * 1e6));
  p.setRegistered(true);
  const prompts = [];
  const sender = new Proxy({}, {
    get: (_t, key) => key === "sendEnterAmountPrompt" ? (text) => { prompts.push(text); return sender; } : () => sender,
  });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.prompts = prompts;
  p.sendMessage = () => {};
  p.getSkillManager().setMaxLevel(core.Skill.MAGIC, 99);
  p.getSkillManager().setCurrentLevel(core.Skill.MAGIC, 99, false);
  if (coins) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}
const shop = () => ShopManager.shopsById.get(SHOP);
const stockOf = (id) => shop().stock.get(id) ?? 0;
const display = (p) => ShopManager.getOpenShop(p).stock;
const name = (id) => ItemDefinition.forId(id).getName();

function buyX(p, itemId, amount) {
  const slot = display(p).findIndex((entry) => entry.itemId === itemId);
  assert.ok(slot >= 0, itemId + " is on display in shop 41");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 6, option: "Buy X", slot: slot + 1, itemId,
  });
  assert.equal(p.prompts.at(-1), "How many would you like to buy?");
  p.getEnteredAmountAction().execute(amount);
}

function bought(t, itemId, price) {
  switchOn(t);
  const p = player(50_000_000);
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const before = p.getInventory().getAmount(COINS);
  buyX(p, itemId, 1);
  assert.equal(before - p.getInventory().getAmount(COINS), price, name(itemId) + " costs " + price);
  const item = p.getInventory().getItems().find((i) => i && i.getId() === itemId);
  assert.ok(item, "bought " + name(itemId));
  return { p, item };
}

test("the cache names: 12658 is Iban's staff (u); the tomes' charged forms are 20714, 25574 and 30064", () => {
  assert.equal(name(IBAN_U), "Iban's staff (u)");
  assert.equal(name(20714), "Tome of Fire");
  assert.equal(name(25574), "Tome of Water");
  assert.equal(name(30064), "Tome of Earth");
});

test("shop 41 stocks Iban's staff (u) (not Iban's staff) at 42,500 and the three tomes at 2,000,000, all unlimited", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const s = data.find((entry) => entry.id === SHOP);
  assert.equal(s.name, "Edgeville Magic Shop");
  assert.ok(!s.originalStock.some((r) => r.id === IBAN), "regular Iban's staff is gone");
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const shown = new Map(display(p).map((entry) => [entry.itemId, entry]));
  assert.ok(!shown.has(IBAN), "regular Iban's staff not on display");
  const iban = shown.get(IBAN_U);
  assert.ok(iban, "Iban's staff (u) on display");
  assert.equal(iban.price, 42_500);
  assert.ok(stockOf(IBAN_U) >= UNLIMITED, "Iban's staff (u) unlimited");
  for (const { id } of TOMES) {
    const row = shown.get(id);
    assert.ok(row, name(id) + " on display");
    assert.equal(row.price, 2_000_000, name(id) + " price");
    assert.ok(stockOf(id) >= UNLIMITED, name(id) + " unlimited");
    assert.ok(!shown.has(id + 2), name(id) + " empty form not sold");
  }
  // The tridents are still there.
  assert.equal(shown.get(11907)?.price, 5_000_000);
  assert.equal(shown.get(12899)?.price, 10_000_000);
});

test("buying Iban's staff (u) gives a fully charged staff", (t) => {
  const { item } = bought(t, IBAN_U, 42_500);
  assert.equal(Staff._test.chargesOf(item), 2500);
});

for (const tome of TOMES) {
  test("buying " + name(tome.id) + " gives a fully charged tome (20,000 charges)", (t) => {
    const { item } = bought(t, tome.id, 2_000_000);
    assert.equal(item.getId(), tome.id);
    assert.equal(Tomes.read(item).charges, Tomes.MAX_CHARGES);
  });
}

function caster(t) {
  let cycle = 10;
  t.mock.method(core.World, "getProcessCycle", () => cycle);
  t.mock.method(Date, "now", () => cycle * 600);
  t.mock.method(core.Sounds, "sendSound", () => {});
  const p = player();
  const target = new core.NPC(1, new core.Location(3200, 3200));
  t.mock.method(p.getCombat(), "getTarget", () => target);
  return { p, next() { cycle++; } };
}

function cast(p, spellName) {
  const spell = core.CombatSpells[spellName];
  p.getCombat().setCastSpell(spell);
  for (const item of spell.itemsRequired(p) ?? []) p.getInventory().add(new Item(item.getId(), item.getAmount() * 3));
  return spell.canCast(p, true);
}

for (const staffId of [IBAN_U, IBAN]) {
  test("Iban Blast with " + name(staffId) + " (" + staffId + ") uses no charges, even from the last charge", (t) => {
    switchOn(t);
    const f = caster(t);
    const staff = new Item(staffId, 1);
    staff.setMetaValue(Staff._test.CHARGES_META_KEY, 1);
    f.p.getEquipment().setItem(Equipment.WEAPON_SLOT, staff);
    for (let i = 0; i < 5; i++) {
      assert.equal(cast(f.p, "IBAN_BLAST"), true, "cast " + i);
      f.next();
    }
    const worn = f.p.getEquipment().getItems()[Equipment.WEAPON_SLOT];
    assert.equal(worn.getId(), staffId);
    assert.equal(Staff._test.chargesOf(worn), 1, "charges unchanged");
    // An empty staff still casts.
    worn.setMetaValue(Staff._test.CHARGES_META_KEY, 0);
    assert.equal(cast(f.p, "IBAN_BLAST"), true, "empty staff casts");
  });
}

for (const tome of TOMES) {
  test(name(tome.id) + " uses no charges and never reverts to empty, even from the last charge", (t) => {
    switchOn(t);
    const f = caster(t);
    const book = new Item(tome.empty, 1);
    const definition = Tomes.getDefinition(tome.empty);
    Tomes.set(book, definition, 1, definition.pageId);
    f.p.getEquipment().getItems()[Equipment.SHIELD_SLOT] = book;
    for (let i = 0; i < 5; i++) {
      assert.equal(cast(f.p, tome.spell), true, "cast " + i);
      f.next();
    }
    const worn = f.p.getEquipment().getItems()[Equipment.SHIELD_SLOT];
    assert.equal(worn.getId(), tome.id, "still the charged tome");
    assert.equal(Tomes.read(worn).charges, 1, "charges unchanged");
    // The tome still supplies its elemental rune.
    f.p.getInventory().resetItems();
    const spell = core.CombatSpells[tome.spell];
    const needed = (spell.itemsRequired(f.p) ?? []).map((i) => i.getId());
    for (const id of needed) if (id !== definition.rune) f.p.getInventory().add(new Item(id, 10));
    assert.equal(spell.canCast(f.p, false), true, "casts without the elemental rune in the inventory");
  });
}

test("switch off (the base unit tests' default): Iban's staff and tomes use charges as in OSRS", (t) => {
  switchOn(t, false);
  assert.equal(Val._test.unlimited(), false);
  const f = caster(t);
  const staff = new Item(IBAN_U, 1);
  f.p.getEquipment().setItem(Equipment.WEAPON_SLOT, staff);
  assert.equal(cast(f.p, "IBAN_BLAST"), true);
  assert.equal(Staff._test.chargesOf(staff), 2499);
});

test("Val's live server has unlimited Iban and tome charges with the switch unset", () => {
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[Val._test.SWITCH], undefined, "unset in world.json");
  assert.equal(Val._test.unlimited(), false, "under node --test the OSRS charges stay");
  const script = [
    'delete process.env.NODE_TEST_CONTEXT;',
    'const path = require("node:path");',
    'require(' + JSON.stringify(path.resolve(__dirname, "../dist/Server")) + ').Server.installProductionPathResolver();',
    'const PM = require(' + JSON.stringify(path.resolve(__dirname, "../dist/plugins/PluginManager")) + ').PluginManager;',
    '(async () => {',
    '  await require(' + JSON.stringify(path.resolve(__dirname, "../dist/game/cache/CachePipeline")) + ').CachePipeline.initialize(' + JSON.stringify(path.resolve(__dirname, "..")) + ');',
    '  PM.loadFromDirectory(' + JSON.stringify(path.resolve(__dirname, "../plugins")) + ');',
    '  console.log("LIVE_UNLIMITED=" + require(' + JSON.stringify(path.resolve(__dirname, "../plugins/items/ValUnlimitedStavesAndTomes.plugin.js")) + ')._test.unlimited());',
    '  process.exit(0);',
    '})();',
  ].join("\n");
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", script], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_UNLIMITED=true/, out.stdout + out.stderr);
});
