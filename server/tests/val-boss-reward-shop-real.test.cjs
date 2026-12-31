"use strict";
// Real-engine regression tests for ValBossRewardShop:
// - Real ShopManager.registerItemCurrency + ShopManager.registerShop + ShopDefinition
// - Real ShopManager.open, ShopManager.buy (charges Boss tokens 50052, rejects GP-only player)
// - Real ShopManager.sell refused on Shop 51 (buysNothing + shop:can-sell ev.sellable=false)
//   and Boss Reward Shop stock refused at COINS general stores (no GP flip)
// - Real Clerk NPC 50054 ("Boss Token Clerk") defined & spawned at (3084, 3489, 0) beside Unique Grinder
// - Real ItemContainer (Inventory) add/delete for earning Boss tokens and opening Cosmetic Kit Box (50053)
const assert = require("node:assert/strict");
const { test, before, afterEach } = require("node:test");
const { CachePipeline } = require("../dist/game/cache/CachePipeline");

const BossShop = require("../plugins/world/ValBossRewardShop.plugin");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { Item } = require("../dist/game/model/Item");
const { Inventory } = require("../dist/game/model/container/impl/Inventory");
const { Location } = require("../dist/game/model/Location");
const { RegionManager } = require("../dist/game/collision/RegionManager");

const origGetPluginConfig = PluginManager.getPluginConfig;

function makeRealInventoryPlayer(name) {
  const messages = [];
  const packets = [];
  const attrs = {};
  let status = 0;
  let interfaceId = -1;
  const player = {
    username: name,
    messages,
    packets,
    isPlayer: () => true,
    isPlayerBot: () => false,
    isRegistered: () => true,
    getUsername: () => name,
    getAttribute: (k) => attrs[k],
    setAttribute: (k, v) => { attrs[k] = v; },
    sendMessage: (m) => messages.push(String(m)),
    getBank: () => null,
    setInterfaceId: (v) => { interfaceId = v; },
    getInterfaceId: () => interfaceId,
    setStatus: (v) => { status = v; },
    getStatus: () => status,
    getGameMode: () => ({ isIronman: () => false }),
    getEquipment: () => ({ containsNumber: () => false, getAmount: () => 0 }),
    getPacketSender: () => {
      const ps = new Proxy({
        sendShopOpen: (id, ...rest) => { packets.push({ type: "shop", id, rest }); return ps; },
      }, { get: (t, k) => (k in t ? t[k] : () => ps) });
      return ps;
    },
    getSession: () => ({ sendClientPacket: () => true }),
  };
  const inv = new Inventory(player);
  player.getInventory = () => inv;
  return { player, inv };
}

before(async () => {
  if (!CachePipeline.isInitialized?.()) await CachePipeline.initialize();
  const customItems = require("../data/definitions/custom-items.json");
  CacheDefinitions.registerCustomItems(customItems);
  for (const row of customItems) {
    if (row.id === BossShop.BOSS_TOKEN_ID || row.id === BossShop.COSMETIC_KIT_BOX_ID) {
      ItemDefinition.registerCustom(row.id, row.baseItemId, row.itemDef || {});
    }
  }
});

afterEach(() => {
  PluginManager.getPluginConfig = origGetPluginConfig;
  ShopManager.removeShop(BossShop.SHOP_ID);
});

test("Boss Token Reward Shop registers in real ShopManager, charges Boss tokens (50052), refuses GP & buyback, and opens Cosmetic Kit Box (50053)", () => {
  PluginManager.getPluginConfig = (k) => (k === BossShop.SWITCH ? true : undefined);
  const customEvents = new Map();
  let itemActionHandler = null;
  const fakeApi = {
    getPluginConfig: (k, d) => (k === BossShop.SWITCH ? true : d),
    core: {
      ShopManager,
      ShopDefinition,
      ItemDefinition,
      NpcDefinition,
      CacheDefinitions,
      Item,
      Location,
      Direction: { EAST: 1 },
    },
    onServerStartup: () => {},
    onCustomEvent: (name, fn) => {
      if (!customEvents.has(name)) customEvents.set(name, []);
      customEvents.get(name).push(fn);
    },
    onNpcInteraction: () => {},
    onNpcClick: () => {},
    onItemAction: (fn) => { itemActionHandler = fn; },
    registerCommand: () => {},
  };

  BossShop.register(fakeApi);
  assert.equal(BossShop._test.ensureShopRegistered(), true, "Shop 51 registered in real ShopManager");
  assert.equal(ShopManager.hasShop(BossShop.SHOP_ID), true, "ShopManager.hasShop(51) is true");

  // 1. Open shop & reject buyer with only GP (no Boss tokens)
  const { player, inv } = makeRealInventoryPlayer("Val");
  inv.adds(995, 500_000_000); // 500M GP, 0 Boss tokens
  assert.equal(BossShop._test.openBossShopForPlayer(player), true);
  // Volcanic whip mix (12771, slot 0) costs 75 Boss tokens — buying with only GP must fail!
  ShopManager.handleItemContainerAction(player, {
    containerId: ShopManager.ITEMS_INTERFACE_ID, slot: 0, itemId: 12771, kind: "buy", amount: 1,
  });
  assert.equal(inv.getAmount(12771), 0, "cannot buy with GP");
  assert.equal(inv.getAmount(995), 500_000_000, "GP untouched");

  // 2. Award Boss tokens via real Inventory (proves no "item.getId is not a function" TypeError!)
  const earned = BossShop.awardTokens(player, "raid_echo_wb", "Test Raid", () => 0.99);
  assert.equal(earned, 15);
  assert.equal(inv.getAmount(BossShop.BOSS_TOKEN_ID), 15);

  // Give enough tokens to buy Volcanic whip mix (75) + Cosmetic ornament kit mystery box (135) = 210
  inv.adds(BossShop.BOSS_TOKEN_ID, 200);
  assert.equal(inv.getAmount(BossShop.BOSS_TOKEN_ID), 215);

  ShopManager.handleItemContainerAction(player, {
    containerId: ShopManager.ITEMS_INTERFACE_ID, slot: 0, itemId: 12771, kind: "buy", amount: 1,
  });
  assert.equal(inv.getAmount(12771), 1, "bought Volcanic whip mix");
  assert.equal(inv.getAmount(BossShop.BOSS_TOKEN_ID), 140, "charged exactly 75 Boss tokens");

  // 3. Refuses selling back to Shop 51 (buysNothing + shop:can-sell ev.sellable = false)
  const whipSlot = inv.getSlot(12771);
  ShopManager.handleItemContainerAction(player, {
    containerId: ShopManager.INVENTORY_INTERFACE_ID, slot: whipSlot, itemId: 12771, kind: "sell", amount: 1,
  });
  assert.equal(inv.getAmount(12771), 1, "Shop 51 refused buyback");
  assert.equal(inv.getAmount(BossShop.BOSS_TOKEN_ID), 140, "no tokens refunded");

  // 4. shop:can-sell sets ev.sellable = false for Shop 51 AND for COINS shops on Boss Reward Shop stock
  const evShop51 = { shopId: BossShop.SHOP_ID, currency: BossShop.CURRENCY, itemId: 12771, sellable: true };
  BossShop._test.handleShopCanSell(evShop51);
  assert.equal(evShop51.sellable, false, "Shop 51 sets ev.sellable=false");

  const evCoinShop = { shopId: 0, currency: "COINS", itemId: 12771, sellable: true };
  BossShop._test.handleShopCanSell(evCoinShop);
  assert.equal(evCoinShop.sellable, false, "COINS shop refuses Boss Reward Shop stock (no GP flip)");

  // 5. Buy & open Cosmetic Ornament Kit Mystery Box (50053, last slot) via real onItemAction hook
  const boxSlot = BossShop.SHOP_STOCK.findIndex((s) => s.id === BossShop.COSMETIC_KIT_BOX_ID);
  ShopManager.handleItemContainerAction(player, {
    containerId: ShopManager.ITEMS_INTERFACE_ID, slot: boxSlot, itemId: BossShop.COSMETIC_KIT_BOX_ID, kind: "buy", amount: 1,
  });
  assert.equal(inv.getAmount(BossShop.COSMETIC_KIT_BOX_ID), 1);
  assert.equal(inv.getAmount(BossShop.BOSS_TOKEN_ID), 5, "charged exactly 135 Boss tokens");

  assert.equal(typeof itemActionHandler, "function", "registered real onItemAction handler");
  const openEv = { player, itemId: BossShop.COSMETIC_KIT_BOX_ID, clickType: 1, option: "Open", handled: false };
  itemActionHandler(openEv);
  assert.equal(openEv.handled, true, "onItemAction handled opening box 50053");
  assert.equal(inv.getAmount(BossShop.COSMETIC_KIT_BOX_ID), 0, "box consumed from real Inventory");
  assert.ok(player.messages.some((m) => m.includes("You open the Cosmetic ornament kit mystery box")), "reward delivered");
});

test("Boss Token Clerk (NPC 50054) registers custom definition and stands on an open tile beside Unique Grinder (3084, 3489, 0)", () => {
  PluginManager.getPluginConfig = (k) => (k === BossShop.SWITCH ? true : undefined);
  BossShop._test.setApi({
    getPluginConfig: (k, d) => (k === BossShop.SWITCH ? true : d),
    core: { CacheDefinitions, NpcDefinition },
  });
  assert.equal(BossShop._test.registerClerkDefinition(), true);
  const def = NpcDefinition.forId(BossShop.SHOP_NPC_ID);
  assert.equal(def.getName(), "Boss Token Clerk");
  assert.equal(BossShop.SHOP_NPC_POS.x, 3084);
  assert.equal(BossShop.SHOP_NPC_POS.y, 3489);
  assert.equal(RegionManager.blocked(new Location(3084, 3489, 0), null), false, "clerk tile is open");
  assert.equal(RegionManager.blocked(new Location(3085, 3489, 0), null), false, "approach tile in front of clerk is open");
});
