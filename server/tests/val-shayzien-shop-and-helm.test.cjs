// Run after a build: node --test tests/val-shayzien-shop-and-helm.test.cjs
// Val (MAR-197): the Edgeville Untradeables Shop (45) sells the five Shayzien tier 5 pieces (13377-13381) for
// 1,000 coins each, unlimited, with no 20 Defence requirement, and any Slayer helmet counts as a Shayzien helm (5)
// against the Chambers of Xeric Lizardman shamans' acid blob. Switch "Val:shayzienShopAndHelm": off under
// node --test unless set.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { Skill } = require("../dist/game/model/Skill");
const { EquipPacketListener } = require("../dist/net/packet/impl/EquipPacketListener");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const Val = require("../plugins/npcs/ValShayzienShopAndHelm.plugin.js");
const Shamans = require("../plugins/minigames/cox/Shamans.ChambersOfXeric");

const COINS = 995, UNLIMITED = 2_000_000_000, SHOP = 45, PRICE = 1_000;
const PIECES = [13377, 13378, 13379, 13380, 13381];
const [GLOVES, BOOTS, HELM, GREAVES, BODY] = PIECES;
const NAMES = ["Shayzien gloves (5)", "Shayzien boots (5)", "Shayzien helm (5)", "Shayzien greaves (5)", "Shayzien body (5)"];
const DEFENCE = 1;
// 13381's item-gameplay.json row is named "Shayzien platebody (5)" but the cache says "Shayzien body (5)", so the
// loader skips that row and the body has no requirement array at runtime (already wearable at 1 Defence).
const reqs = (id) => ItemDefinition.forId(id).getRequirements() ?? [];

const realGetPluginConfig = PM.getPluginConfig;
let switchValue;
let buybackOn = false;
const setSwitch = (value) => { switchValue = value; };
const warnings = [];

before(async () => {
  PM.getPluginConfig = function (key, fallback) {
    if (key === Val._test.SWITCH) return switchValue === undefined ? fallback : switchValue;
    // Live Val servers run the Edgeville buyback; turn it on to check the live sell-back price.
    if (key === "Val:shopExpansionsAndBuyback" && buybackOn) return true;
    return realGetPluginConfig.call(this, key, fallback);
  };
  const realWarn = console.warn, realError = console.error;
  console.warn = (...a) => { warnings.push(a.map(String).join(" ")); realWarn.apply(console, a); };
  console.error = (...a) => { warnings.push(a.map(String).join(" ")); realError.apply(console, a); };
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  await PM.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  console.warn = realWarn;
  console.error = realError;
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  PM.emitServerStartup({});
});
after(() => { PM.getPluginConfig = realGetPluginConfig; PM.emitServerShutdown({}); });

function player(coins = 0, defence = DEFENCE, allSkills = defence) {
  const p = new Player(null);
  p.setUsername("valshay" + Math.floor(Math.random() * 1e6));
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  p.getSession = () => ({ sendClientPacket: () => true });
  p.messages = [];
  p.sendMessage = (text) => p.messages.push(text);
  for (const skill of [Skill.ATTACK, Skill.DEFENCE, Skill.STRENGTH, Skill.HITPOINTS, Skill.RANGED, Skill.MAGIC, Skill.PRAYER]) {
    p.getSkillManager().setMaxLevel(skill, skill === Skill.HITPOINTS ? Math.max(10, allSkills) : allSkills, true);
  }
  p.getSkillManager().setMaxLevel(Skill.DEFENCE, defence, true);
  if (allSkills > 1 && Skill.values) for (const skill of Skill.values()) p.getSkillManager().setMaxLevel(skill, allSkills, true);
  if (coins > 0) p.getInventory().add(new Item(COINS, coins), false);
  return p;
}

function buy(p, id) {
  assert.equal(ShopManager.open(p, SHOP, true), true);
  const slot = ShopManager.getOpenShop(p).stock.findIndex((entry) => entry.itemId === id);
  assert.ok(slot >= 0, id + " on display");
  ShopManager.handleWidgetAction(p, { groupId: ShopManager.MAIN_INTERFACE_ID, childId: 16, buttonNum: 0, option: "Buy 1", slot: slot + 1, itemId: id });
}

function sell(p, shopId, id) {
  assert.equal(ShopManager.open(p, shopId, true), true);
  const slot = p.getInventory().getItems().findIndex((item) => item && item.getId() === id);
  ShopManager.handleWidgetAction(p, { groupId: ShopManager.SIDE_INTERFACE_ID, childId: 0, buttonNum: 0, option: "Sell 1", slot, itemId: id });
}

function equip(p, id) {
  const slot = p.getInventory().getSlotForItemId(id);
  assert.ok(slot >= 0, id + " in inventory");
  EquipPacketListener.equip(p, id, slot, Inventory.INTERFACE_ID);
}

function wear(ids) {
  const p = player(0, 99, 99); // the Twisted helmet needs 60 Slayer
  for (const id of ids) p.getInventory().add(new Item(id, 1), false);
  for (const id of ids) equip(p, id);
  return p;
}

function idByName(name) {
  for (let id = 0; id < 40000; id++) {
    try { if (ItemDefinition.forId(id)?.getName?.() === name) return id; } catch { /* no such item */ }
  }
  throw new Error("no item named " + name);
}

test("the cache names the five canonical Shayzien tier 5 pieces 13377-13381", () => {
  PIECES.forEach((id, i) => assert.equal(ItemDefinition.forId(id).getName(), NAMES[i]));
  // 18454-18458: cache duplicates; the canonical ids are the ones the server uses.
  for (const id of [18454, 18455, 18456, 18457, 18458]) console.log(id, ItemDefinition.forId(id).getName());
});

test("switch: off under node --test when unset, unset in world.json, explicit boolean wins, on live when unset", () => {
  setSwitch(undefined);
  assert.equal(Val._test.isEnabled(), false);
  const world = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "definitions", "world.json"), "utf8"));
  assert.equal(world.pluginConfig?.[Val._test.SWITCH], undefined);
  assert.equal(world.plugins?.[Val._test.SWITCH], undefined);
  setSwitch(true);
  assert.equal(Val._test.isEnabled(), true);
  setSwitch(false);
  assert.equal(Val._test.isEnabled(), false);
  setSwitch(undefined);
  const ctx = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(Val._test.isEnabled(), true, "on for the live server"); } finally { process.env.NODE_TEST_CONTEXT = ctx; }
  const decl = Val.config[Val._test.SWITCH];
  assert.equal(typeof decl.label, "string");
  assert.ok(decl.label.length > 0);
  assert.equal(("default" in decl) !== ("defaultText" in decl), true, "exactly one of default / defaultText");
});

test("with the switch off, shop 45 is unchanged and the 20 Defence requirement stays", () => {
  setSwitch(undefined);
  Val._test.apply();
  const s = ShopManager.shopsById.get(SHOP);
  assert.equal(s.definition.getName(), "Edgeville Untradeables Shop");
  for (const id of PIECES) {
    assert.equal(s.originalAmounts.has(id), false, id + " not stocked");
    if (id !== BODY) assert.equal(reqs(id)[DEFENCE], 20, id + " still needs 20 Defence");
  }
  const p = player();
  p.getInventory().add(new Item(HELM, 1), false);
  equip(p, HELM);
  assert.equal(p.getEquipment().getItems().some((i) => i?.getId?.() === HELM), false, "1 Defence can't wear it");
  assert.ok(p.messages.some((m) => /Defence level of at least 20/.test(m)), p.messages.join(" | "));
});

test("with the switch on, shop 45 stocks all five pieces unlimited at 1,000 coins, and a 1 Defence player buys and wears all five", () => {
  setSwitch(true);
  Val._test.apply();
  const s = ShopManager.shopsById.get(SHOP);
  for (const id of PIECES) {
    assert.equal(s.originalAmounts.get(id), UNLIMITED, id + " unlimited");
    assert.equal(s.stock.get(id), UNLIMITED, id + " stock");
    assert.equal(s.itemPrices.get(id), PRICE, id + " price");
    assert.equal(s.order.filter((x) => x === id).length, 1, id + " listed once");
    assert.equal(reqs(id).some((n) => n > 0), false, id + " has no requirement");
  }
  Val._test.apply();
  for (const id of PIECES) assert.equal(s.order.filter((x) => x === id).length, 1, "adding again doesn't duplicate");

  const p = player(PIECES.length * PRICE);
  for (const id of PIECES) buy(p, id);
  for (const id of PIECES) assert.equal(p.getInventory().getAmount(id), 1, "bought " + id + ": " + p.messages.join(" | "));
  assert.equal(p.getInventory().getAmount(COINS), 0, "charged 1,000 each");
  assert.equal(p.getSkillManager().getMaxLevel(Skill.DEFENCE), 1);
  for (const id of PIECES) equip(p, id);
  const worn = p.getEquipment().getItems().map((i) => i?.getId?.());
  for (const id of PIECES) assert.ok(worn.includes(id), "wearing " + id + ": " + p.messages.join(" | "));
  assert.equal(p.messages.some((m) => /level of at least/.test(m)), false, p.messages.join(" | "));

  // Turning the switch off puts the 20 Defence requirement back.
  setSwitch(false);
  Val._test.syncRequirements();
  for (const id of PIECES) if (id !== BODY) assert.equal(reqs(id)[DEFENCE], 20, id + " restored");
  setSwitch(true);
  Val._test.syncRequirements();
});

test("no flip loop: selling a piece back to shop 45, a general store or shops 40-46 pays at most 999 coins", () => {
  setSwitch(true);
  Val._test.apply();
  const generalStores = [...ShopManager.shopsById.values()]
    .filter((s) => /general store/i.test(s.definition?.getName?.() ?? ""))
    .map((s) => s.definition.getId());
  const shops = [...new Set([SHOP, ...generalStores, 40, 41, 42, 43, 44, 45, 46])].filter((id) => ShopManager.shopsById.has(id));
  assert.ok(generalStores.length > 0, "found a general store");
  const report = [];
  for (const shopId of shops) {
    for (const id of PIECES) {
      const p = player();
      p.getInventory().add(new Item(id, 1), false);
      sell(p, shopId, id);
      const paid = p.getInventory().getAmount(COINS);
      const kept = p.getInventory().getAmount(id);
      report.push(`shop ${shopId} item ${id}: paid ${paid}, kept ${kept}`);
      assert.ok(paid <= PRICE - 1, `shop ${shopId} paid ${paid} for ${id}`);
      if (paid === 0) assert.equal(kept, 1, "refused sale keeps the item");
    }
  }
  console.log(report.join("\n"));

  // With the live Edgeville buyback on, the pieces are bought back, but never for more than 999.
  buybackOn = true;
  try {
    const live = [];
    for (const shopId of shops) {
      for (const id of PIECES) {
        const p = player();
        p.getInventory().add(new Item(id, 1), false);
        sell(p, shopId, id);
        const paid = p.getInventory().getAmount(COINS);
        live.push("live shop " + shopId + " item " + id + ": paid " + paid);
        assert.ok(paid <= PRICE - 1, "live buyback: shop " + shopId + " paid " + paid + " for " + id);
      }
    }
    console.log(live.join("\n"));
  } finally {
    buybackOn = false;
  }
});

test("CoX shamans: switch off, a Slayer helmet doesn't count; switch on, every Slayer helmet variant counts as the Shayzien helm (5)", () => {
  const variants = ["Slayer helmet", "Slayer helmet (i)", "Black slayer helmet", "Black slayer helmet (i)",
    "Twisted slayer helmet", "Twisted slayer helmet (i)"];
  const ids = variants.map(idByName);
  // Soul Wars / Emir's Arena imbued forms, if the cache has them.
  for (const name of ["Slayer helmet (i)"]) void name;
  const extra = [];
  for (let id = 0; id < 40000; id++) {
    let n = "";
    try { n = String(ItemDefinition.forId(id)?.getName?.() ?? ""); } catch { n = ""; }
    if (/slayer helmet/i.test(n) && !ids.includes(id) && ItemDefinition.forId(id).getEquipmentType?.()?.getSlot?.() === 0) extra.push(id);
  }
  const all = [...ids, ...extra];
  const rest = [GLOVES, BOOTS, GREAVES, BODY];

  setSwitch(undefined);
  for (const helm of all) {
    assert.ok(Math.abs(Shamans.blobShare(wear([helm, ...rest])) - 0.2) < 1e-9, "switch off: Slayer helmet " + helm + " is not a Shayzien piece");
  }
  assert.equal(Shamans.blobShare(wear([HELM, ...rest])), 0, "full Shayzien (5) unchanged");

  setSwitch(true);
  for (const helm of all) {
    const name = ItemDefinition.forId(helm).getName();
    assert.ok(Math.abs(Shamans.blobShare(wear([helm])) - 0.8) < 1e-9, name + " alone counts as 1 piece");
    assert.equal(Shamans.blobShare(wear([helm, ...rest])), 0, name + " + the other four pieces = full protection");
    assert.ok(Math.abs(Shamans.blobShare(wear([helm, GLOVES])) - 0.6) < 1e-9, name + " + gloves = 2 pieces");
  }
  // Black masks are not Slayer helmets.
  assert.ok(Math.abs(Shamans.blobShare(wear([idByName("Black mask"), ...rest])) - 0.2) < 1e-9, "a black mask doesn't count");
  // Full Shayzien (5) still gives 0, and nothing worn still gives 1.
  assert.equal(Shamans.blobShare(wear(PIECES)), 0);
  assert.equal(Shamans.blobShare(player()), 1);
  console.log("Slayer helmet ids checked: " + all.map((id) => id + " " + ItemDefinition.forId(id).getName()).join(", "));
});

test("CoX shamans: a Slayer helmet and the Shayzien helm (5) never count the head slot twice", () => {
  setSwitch(true);
  // Can't happen in game (both go on the head); build the equipment list by hand.
  const slayer = idByName("Slayer helmet");
  const fake = (ids) => ({ getEquipment: () => ({ getItems: () => ids.map((id) => (id ? new Item(id, 1) : null)) }) });
  const share = Shamans.blobShare(fake([slayer, GLOVES, BOOTS, 0, GREAVES, BODY, HELM]));
  assert.equal(share, 0, "head counted once: " + share);
  assert.ok(Math.abs(Shamans.blobShare(fake([slayer, 0, 0, 0, 0, 0, HELM])) - 0.8) < 1e-9, "two head pieces elsewhere still one head");
});

test("zero PluginManager warnings for the touched and added plugins", () => {
  const bad = warnings.filter((w) => /ValShayzienShopAndHelm|Shamans|shayzienShopAndHelm/i.test(w) && /\[plugins\]/.test(w));
  assert.deepEqual(bad, []);
  console.log("plugin warnings seen (pre-existing): " + warnings.filter((w) => /\[plugins\]/.test(w)).join(" | "));
});
