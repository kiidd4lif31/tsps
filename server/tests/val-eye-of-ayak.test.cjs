// Run after a build: node --test tests/val-eye-of-ayak.test.cjs
// Val (MAR-68): the Edgeville Untradeables Shop (45) sells the charged Eye of Ayak (31113) at 75,000,000,
// unlimited stock, fully charged (50,000 charges), and never buys it back. The Eye of Ayak never uses charges
// and never reverts to Eye of Ayak (uncharged) (31115) ("Magic:unlimitedEyeOfAyak"). Login fills any Eye of
// Ayak already owned.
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
const { NPC } = require("../dist/game/entity/impl/npc/NPC");
const { Location } = require("../dist/game/model/Location");
const Eye = require("../plugins/items/EyeOfAyak.plugin");
const Val = require("../plugins/items/ValUnlimitedEyeOfAyak.plugin");

const SHOP = 45, COINS = 995, UNLIMITED = 2_000_000_000;
const EYE = 31113, EYE_U = 31115, EYE_U_NOTED = 31116;
const PRICE = 75_000_000, MAX_CHARGES = 50_000;
const KEY = "eye-of-ayak-charges";

const readConfig = PM.getPluginConfig.bind(PM);
function switchOn(t, value = true) {
  t.mock.method(PM, "getPluginConfig", (key, fallback) => key === Val._test.SWITCH ? value : readConfig(key, fallback));
}

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  PM.emitServerStartup({});
  assert.equal(new ShopDefinitionLoader().load(), true, "the server's shops");
  ShopManager.initialize();
});
after(() => PM.emitServerShutdown({}));

function player(coins = 0) {
  const p = new Player(null);
  p.setUsername("ayak" + Math.floor(Math.random() * 1e6));
  p.setRegistered(true);
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  for (const skill of [PM.getCoreApi().Skill.MAGIC]) {
    p.getSkillManager().setMaxLevel(skill, 99);
    p.getSkillManager().setCurrentLevel(skill, 99, false);
  }
  if (coins) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}
const shop = () => ShopManager.shopsById.get(SHOP);
const display = (p) => ShopManager.getOpenShop(p).stock;
const slotOf = (p, id) => p.getInventory().getItems().findIndex((item) => item?.getId() === id);
const chargesOf = (item) => Number(item?.getMetaValue?.(KEY) ?? 0);

function buy(p, id) {
  const slot = display(p).findIndex((entry) => entry.itemId === id);
  assert.ok(slot >= 0, id + " is on display in shop 45");
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: id,
  });
}

function sell(p, id) {
  ShopManager.handleWidgetAction(p, {
    groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot: slotOf(p, id), itemId: id,
  });
}

test("the cache: 31113 is the charged Eye of Ayak, 31115 the uncharged one, 31116 its note", () => {
  assert.equal(ItemDefinition.forId(EYE).getName(), "Eye of Ayak");
  assert.equal(ItemDefinition.forId(EYE_U).getName(), "Eye of Ayak (uncharged)");
  assert.equal(ItemDefinition.forId(EYE_U_NOTED).isNoted(), true);
});

test("shop 45 stocks the charged Eye of Ayak (31113) at 75,000,000, unlimited; not the uncharged form", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "custom-shops.json"), "utf8"));
  const s = data.find((entry) => entry.id === SHOP);
  assert.equal(s.name, "Edgeville Untradeables Shop");
  const row = s.originalStock.find((r) => r.id === EYE);
  assert.ok(row, "Eye of Ayak in shop 45 data");
  assert.equal(row.price, PRICE);
  assert.equal(row.amount, UNLIMITED);
  assert.ok(!s.originalStock.some((r) => r.id === EYE_U || r.id === EYE_U_NOTED), "uncharged form not sold");
  const p = player();
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const shown = new Map(display(p).map((entry) => [entry.itemId, entry]));
  assert.equal(shown.get(EYE)?.price, PRICE, "displayed price");
  assert.ok((shop().stock.get(EYE) ?? 0) >= UNLIMITED, "unlimited stock");
  // The earlier shop 45 additions are still there.
  assert.equal(shown.get(31097)?.price, 250_000_000, "Avernic treads (max)");
});

test("buying the Eye of Ayak from shop 45 costs 75m and gives it fully charged (50,000)", (t) => {
  switchOn(t);
  const p = player(100_000_000);
  assert.equal(ShopManager.open(p, SHOP, true), true);
  buy(p, EYE);
  assert.equal(100_000_000 - p.getInventory().getAmount(COINS), PRICE, p.messages.join(" | "));
  const item = p.getInventory().getItems().find((i) => i?.getId() === EYE);
  assert.ok(item, "bought the charged Eye of Ayak: " + p.messages.join(" | "));
  assert.equal(chargesOf(item), MAX_CHARGES);
  assert.ok((shop().stock.get(EYE) ?? 0) >= UNLIMITED - 1, "stock stays unlimited");
});

for (const [id, label] of [[EYE, "charged"], [EYE_U, "uncharged"], [EYE_U_NOTED, "noted uncharged"]]) {
  test("shop 45 does not buy back the " + label + " Eye of Ayak (" + id + ")", () => {
    const p = player();
    p.getInventory().add(new Item(id, 1), false);
    ShopManager.open(p, SHOP, true);
    const before = p.getInventory().getAmount(COINS);
    sell(p, id);
    assert.equal(p.getInventory().getAmount(id), 1, label + " stays");
    assert.equal(p.getInventory().getAmount(COINS), before, label + " pays nothing");
  });
}

function wielder(t, charges, id = EYE) {
  const p = player();
  const eye = new Item(id, 1);
  if (charges > 0) eye.setMetaValue(KEY, charges);
  p.getEquipment().setItem(Equipment.WEAPON_SLOT, eye);
  const target = new NPC(1, new Location(3200, 3200));
  return { p, target };
}

function eyeMethod(p) {
  for (const resolver of PM.getCombatMethodResolvers()) {
    if (typeof resolver?.resolve !== "function") continue;
    let method = null;
    try { method = resolver.resolve(p); } catch { continue; }
    if (method?.poweredStaff) return method;
  }
  return null;
}

test("attacking with the Eye of Ayak uses no charges, even from the last charge, and it never reverts to uncharged", (t) => {
  switchOn(t);
  const { p, target } = wielder(t, 1);
  for (let i = 0; i < 5; i++) {
    const method = eyeMethod(p);
    assert.ok(method, "Eye of Ayak combat method");
    assert.equal(method.canAttack(p, target), true, "cast " + i + ": " + p.messages.join(" | "));
    const worn = p.getEquipment().getItems()[Equipment.WEAPON_SLOT];
    assert.equal(worn.getId(), EYE, "still charged");
    assert.equal(chargesOf(worn), 1, "charges unchanged");
  }
});

test("switch off (the base unit tests' default): the Eye of Ayak uses a charge a cast as in OSRS", (t) => {
  switchOn(t, false);
  assert.equal(Val._test.unlimited(), false);
  const { p, target } = wielder(t, 3);
  const method = eyeMethod(p);
  assert.ok(method);
  assert.equal(method.canAttack(p, target), true);
  assert.equal(chargesOf(p.getEquipment().getItems()[Equipment.WEAPON_SLOT]), 2);
});

test("login fills an owned Eye of Ayak, charged or uncharged, in the inventory or worn", (t) => {
  switchOn(t);
  const p = player();
  const partial = new Item(EYE, 1);
  partial.setMetaValue(KEY, 12);
  p.getInventory().add(partial, false);
  p.getInventory().add(new Item(EYE_U, 1), false);
  const worn = new Item(EYE, 1);
  worn.setMetaValue(KEY, 5);
  p.getEquipment().setItem(Equipment.WEAPON_SLOT, worn);
  PM.emitPlayerLogin({ player: p, username: p.getUsername(), isNewAccount: false });
  const inv = p.getInventory().getItems().filter((i) => i && (i.getId() === EYE || i.getId() === EYE_U));
  assert.equal(inv.length, 2);
  for (const item of inv) {
    assert.equal(item.getId(), EYE, "charged form");
    assert.equal(chargesOf(item), MAX_CHARGES);
  }
  const w = p.getEquipment().getItems()[Equipment.WEAPON_SLOT];
  assert.equal(w.getId(), EYE);
  assert.equal(chargesOf(w), MAX_CHARGES);
});

test("Val's live server has unlimited Eye of Ayak charges with the switch unset", () => {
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
    '  console.log("LIVE_UNLIMITED=" + require(' + JSON.stringify(path.resolve(__dirname, "../plugins/items/ValUnlimitedEyeOfAyak.plugin.js")) + ')._test.unlimited());',
    '  process.exit(0);',
    '})();',
  ].join("\n");
  const env = { ...process.env, DISABLE_PLAYER_BOTS: "1" };
  delete env.NODE_TEST_CONTEXT;
  const out = require("node:child_process").spawnSync(process.execPath, ["-e", script], { cwd: path.resolve(__dirname, ".."), env, encoding: "utf8", timeout: 120000 });
  assert.match(out.stdout, /LIVE_UNLIMITED=true/, out.stdout + out.stderr);
});
