// Run after building the server: node --test tests/val-shop-sell-x.test.cjs
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before, beforeEach, after } = require("node:test");
process.env.DISABLE_PLAYER_BOTS = "1";
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { Item } = require("../dist/game/model/Item");
const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
const { ShopDefinition } = require("../dist/game/definition/ShopDefinition");
const { ShopDefinitionLoader } = require("../dist/game/definition/loader/impl/ShopDefinitionLoader");
const { ShopManager } = require("../dist/game/model/container/shop/ShopManager");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { ClientConnection } = require("../dist/net/NetworkBuilder");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { decodeClientPacket } = require("../dist/net/protocol/ClientProtocol");
const { ClientPacketId: NativeClientPacket } = require("../dist/net/protocol/NativeClientPackets");
const Plugin = require("../plugins/world/ValShopSellX.plugin");

const SWITCH = "Val:shopSellX";
const COINS = 995, MANTA = 391, MANTA_NOTE = 392, WHIP = 4151, MAX = 2147483647;
const VAL = {
  [SWITCH]: true,
  "Val:shopExpansionsAndBuyback": true,
  "Val:endgameArmourBuyback": true,
  "Val:endgameInquisitor": true,
};
let config = {};
let realConfig;
let nextShop = 910000;
let users = 0;
let nextIndex = 12000;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  require("../plugins/items/ItemDefinitionLoader.plugin").register({ log() {}, onPlayerLogin() {}, registerContentEndpoint() {} });
  await PluginManager.loadFromDirectory(path.resolve(__dirname, "..", "plugins"));
  assert.equal(new ShopDefinitionLoader().load(), true);
  ShopManager.initialize();
  realConfig = PluginManager.getPluginConfig.bind(PluginManager);
  PluginManager.getPluginConfig = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(config, key) ? config[key] : realConfig(key, fallback);
});
beforeEach(() => { config = { [SWITCH]: true }; });
after(() => { if (realConfig) PluginManager.getPluginConfig = realConfig; });

function player(items = []) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true,
    send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.setIndex(nextIndex++);
  p.setUsername("sellx" + ++users);
  p.setRegistered(true);
  p.prompts = [];
  p.messages = [];
  p.flags = [];
  const sender = p.getPacketSender();
  const enter = sender.sendEnterAmountPrompt.bind(sender);
  sender.sendEnterAmountPrompt = (text) => { p.prompts.push(text); return enter(text); };
  const flags = sender.sendInterfaceFlagsRange.bind(sender);
  sender.sendInterfaceFlagsRange = (...args) => { p.flags.push(args); return flags(...args); };
  p.sendMessage = (message) => { p.messages.push(message); };
  for (const [id, amount] of items) p.getInventory().add(new Item(id, amount), false);
  p.connection = new ClientConnection(channel);
  p.connection.player = p;
  return p;
}

function makeShop(rows = [[MANTA, 10, 100]], policy = {}, currency = "COINS") {
  const id = nextShop++;
  ShopManager.registerShop(new ShopDefinition(id, "Sell X test shop " + id, currency,
    rows.map(([item, price, amount]) => ({ id: item, amount, restockTicks: null, price })),
    100, 100, 100, "test", policy));
  const shop = ShopManager.shopsById.get(id);
  for (const [item, price, amount] of rows) {
    shop.stock.set(item, amount);
    shop.originalAmounts.set(item, amount);
  }
  ShopManager.lowestUnlimitedPrices = null;
  return id;
}
const shopOf = (id) => ShopManager.shopsById.get(id);
const held = (p, id) => p.getInventory().getAmount(id);
const slotOf = (p, id) => p.getInventory().getItems().findIndex((i) => i && i.getId() === id);
function open(p, id) {
  assert.equal(ShopManager.open(p, id, true), true);
  assert.ok(ShopManager.getOpenShop(p));
}
async function send(p, packet) {
  await p.connection.dispatch([packet]);
  p.connection.processTurnPackets();
}
async function click(p, id, op = 6, slot = slotOf(p, id)) {
  const name = "IF_BUTTON" + op;
  assert.equal(typeof NativeClientPacket[name], "number");
  const frame = Buffer.alloc(9);
  frame[0] = NativeClientPacket[name];
  frame.writeUInt32BE(301 << 16, 1);
  frame.writeUInt16BE(slot, 5);
  frame.writeUInt16BE(id & 0xffff, 7);
  const packet = decodeClientPacket(frame);
  await send(p, packet);
}
async function answer(p, amount) {
  if (Number.isInteger(amount) && amount >= -2147483648 && amount <= MAX) {
    const frame = Buffer.alloc(5);
    frame[0] = 192;
    frame.writeInt32BE(amount, 1);
    await send(p, decodeClientPacket(frame));
  } else {
    // Values the 32-bit wire packet cannot carry still must be refused by the action itself.
    await send(p, { type: "dialogue_amount", amount });
  }
}
async function sellX(p, id, amount) {
  const n = p.prompts.length;
  await click(p, id);
  assert.equal(p.prompts.length, n + 1, "Sell X prompts; messages: " + p.messages.join(" | "));
  assert.equal(p.prompts.at(-1), "How many would you like to sell?");
  await answer(p, amount);
}
const sideFlags = (p) => p.flags.filter((f) => f[0] === (301 << 16)).at(-1)?.[3];

test("Sell X switch defaults and declaration", async () => {
  const decl = PluginManager.getConfigDeclarations().get(SWITCH)?.decl;
  assert.ok(decl);
  assert.equal(decl.type, "boolean");
  assert.ok(decl.label);
  assert.equal(Number("default" in decl) + Number("defaultText" in decl), 1);
  const id = makeShop();
  const p = player([[MANTA_NOTE, 20]]);
  for (const value of [undefined, false]) {
    config = value === undefined ? {} : { [SWITCH]: false };
    open(p, id);
    assert.equal(sideFlags(p), 1086);
    await click(p, MANTA_NOTE);
    assert.deepEqual(p.prompts, []);
    assert.equal(held(p, MANTA_NOTE), 20);
  }
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    config = { [SWITCH]: undefined };
    assert.equal(Plugin.isEnabled(), true);
    open(p, id);
    assert.equal(sideFlags(p), 1150);
    config = { [SWITCH]: false };
    assert.equal(Plugin.isEnabled(), false);
  } finally {
    if (saved === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = saved;
  }
  config = { [SWITCH]: true };
  open(p, id);
  assert.equal(sideFlags(p), 1150);
});

test("native Sell X sells the entered number of noted and unstackable items", async () => {
  const id = makeShop([[MANTA, 10, 100], [WHIP, 100, 100]]);
  const p = player([[MANTA, 1], [MANTA_NOTE, 300], [WHIP, 1], [WHIP, 1], [WHIP, 1]]);
  open(p, id);
  const unit = ShopManager.sellPrice(shopOf(id), ItemDefinition.forId(MANTA), p);
  await sellX(p, MANTA_NOTE, 123);
  assert.equal(held(p, MANTA_NOTE), 177);
  assert.equal(held(p, MANTA), 1, "notes sell separately from unnoted items");
  assert.equal(held(p, COINS), 123 * unit);
  assert.equal(shopOf(id).stock.get(MANTA), 223);

  const whip = ShopManager.sellPrice(shopOf(id), ItemDefinition.forId(WHIP), p);
  await sellX(p, WHIP, 2);
  assert.equal(held(p, WHIP), 1);
  assert.equal(held(p, COINS), 123 * unit + 2 * whip);

  await sellX(p, MANTA_NOTE, MAX);
  assert.equal(held(p, MANTA_NOTE), 0, "clamped to what the player has");
  assert.equal(held(p, COINS), 300 * unit + 2 * whip);

  await click(p, WHIP, 2);
  assert.equal(held(p, WHIP), 0, "fixed Sell 1 still works");
});

test("zero, negative and invalid amounts sell nothing", async () => {
  const id = makeShop();
  const p = player([[MANTA_NOTE, 20]]);
  open(p, id);
  for (const amount of [0, -1, -500, 1.5, NaN, Infinity, -Infinity, null, "10", {}, undefined]) {
    await click(p, MANTA_NOTE);
    const action = p.getEnteredAmountAction();
    assert.ok(action);
    // Non-positive numeric values are ignored by some protocol paths; exercise the action directly too.
    action.execute(amount);
    p.setEnteredAmountAction(null);
    assert.equal(held(p, MANTA_NOTE), 20, String(amount));
    assert.equal(held(p, COINS), 0, String(amount));
  }
  for (const amount of [0, -3]) {
    await sellX(p, MANTA_NOTE, amount);
    assert.equal(held(p, MANTA_NOTE), 20);
    assert.equal(held(p, COINS), 0);
  }
  await click(p, MANTA_NOTE);
  p.getEnteredAmountAction().cancel();
  p.setEnteredAmountAction(null);
  assert.equal(held(p, MANTA_NOTE), 20);
});

test("the sale is revalidated after the prompt", async () => {
  const a = makeShop(), b = makeShop();
  const cases = [
    ["closed", (p) => { ShopManager.close(p); p.setInterfaceId(-1); }],
    ["interface gone", (p) => { p.setInterfaceId(-1); }],
    ["reopened", (p) => { ShopManager.close(p); open(p, a); }],
    ["different shop", (p) => open(p, b)],
    ["item removed", (p) => p.getInventory().deleteAtSlot(0, 20, false)],
    ["item replaced", (p) => { p.getInventory().deleteAtSlot(0, 20, false); p.getInventory().add(new Item(MANTA_NOTE, 20), false); }],
    ["disabled", () => { config = { [SWITCH]: false }; }],
    ["died", (p) => { p.isDying = true; }],
  ];
  for (const [name, change] of cases) {
    config = { [SWITCH]: true };
    const p = player([[MANTA_NOTE, 20]]);
    open(p, a);
    await click(p, MANTA_NOTE);
    change(p);
    const before = held(p, MANTA_NOTE);
    await answer(p, 5);
    assert.equal(held(p, COINS), 0, name);
    assert.equal(held(p, MANTA_NOTE), before, name);
  }

  config = { [SWITCH]: true };
  const p = player([[MANTA_NOTE, 20]]);
  open(p, a);
  await click(p, MANTA_NOTE);
  ShopManager.refresh(a);
  p.getInventory().deleteAtSlot(0, 17, false);
  await answer(p, 10);
  assert.equal(held(p, MANTA_NOTE), 0, "a refresh keeps the prompt; the remaining quantity clamps");
  assert.equal(held(p, COINS), 3 * ShopManager.sellPrice(shopOf(a), ItemDefinition.forId(MANTA), p));

  const q = player([[MANTA_NOTE, 20]]);
  open(q, a);
  await click(q, WHIP, 6, 0);
  assert.deepEqual(q.prompts, [], "a stale click naming another item is ignored");
  await click(q, MANTA_NOTE);
  const action = q.getEnteredAmountAction();
  await answer(q, 2);
  action.execute(2);
  assert.equal(held(q, MANTA_NOTE), 18, "one prompt sells once");
});

test("price decay matches the fixed sell options, including large stacks", async () => {
  const policy = { generalStore: true, sellsAt: 1000, buysAt: 800, changePer: 1 };
  const a = makeShop([[MANTA, 0, 100]], policy);
  const b = makeShop([[MANTA, 0, 100]], policy);
  const p = player([[MANTA_NOTE, 20000]]);
  const q = player([[MANTA_NOTE, 20000]]);
  open(p, a); open(q, b);

  await sellX(p, MANTA_NOTE, 10);
  await click(q, MANTA_NOTE, 4);
  assert.equal(held(p, COINS), held(q, COINS));
  assert.equal(held(p, MANTA_NOTE), held(q, MANTA_NOTE));

  const unit = ShopManager.sellPrice(shopOf(a), ItemDefinition.forId(MANTA), p);
  let expected = 0;
  const n = 12000;
  // Calculate the reference directly from the public pricing path, reusing identical Wiki prices.
  let lastRaw, lastPrice;
  for (let i = 0; i < n; i++) {
    const raw = ShopManager.ratedSellPrice(shopOf(a), ItemDefinition.forId(MANTA), i);
    if (i === 0 || raw !== lastRaw) {
      lastPrice = ShopManager.sellPrice(shopOf(a), ItemDefinition.forId(MANTA), p, i);
      lastRaw = raw;
    }
    expected += lastPrice;
  }
  await sellX(p, MANTA_NOTE, n);
  assert.equal(held(p, MANTA_NOTE), 20000 - 10 - n);
  assert.equal(held(p, COINS), held(q, COINS) + expected);
  assert.ok(expected < unit * n || unit === ShopManager.ratedSellPrice(shopOf(a), ItemDefinition.forId(MANTA), n));

  // A huge stack whose price has bottomed out is added in runs, not one unit at a time.
  const hugeShop = makeShop([[MANTA, 0, 10000000]], { generalStore: true, sellsAt: 1000, buysAt: 800, changePer: 10 });
  const original = PluginManager.emitCustomEvent;
  PluginManager.emitCustomEvent = function (name, event) {
    const result = original.apply(this, arguments);
    if (name === "shop:sell-price-final" && event.shopId === hugeShop) event.price = 0;
    return result;
  };
  try {
    const h = player([[MANTA_NOTE, 2000000000]]);
    open(h, hugeShop);
    const t = performance.now();
    await sellX(h, MANTA_NOTE, 2000000000);
    assert.equal(held(h, MANTA_NOTE), 0);
    assert.ok(performance.now() - t < 3000, "large sale completes quickly");
    assert.equal(shopOf(hugeShop).stock.get(MANTA), 2010000000);
  } finally {
    PluginManager.emitCustomEvent = original;
  }
});

test("large fixed-price sales sell the whole requested stack", async () => {
  const id = makeShop([[MANTA, 0, 100]], { generalStore: true, sellsAt: 1000, buysAt: 800, changePer: 100 });
  const p = player([[MANTA_NOTE, 100000]]);
  open(p, id);
  shopOf(id).stock.set(MANTA, 10000000);
  const unit = ShopManager.sellPrice(shopOf(id), ItemDefinition.forId(MANTA), p);
  assert.ok(unit > 0);
  await sellX(p, MANTA_NOTE, 100000);
  assert.equal(held(p, MANTA_NOTE), 0);
  assert.equal(held(p, COINS), 100000 * unit);
});

test("cash, inventory space and full-shop limits refuse the sale without taking items", async () => {
  const id = makeShop([[MANTA, 1000, 100]]);
  const p = player([[MANTA_NOTE, 100], [COINS, MAX - 100]]);
  open(p, id);
  await sellX(p, MANTA_NOTE, 10);
  assert.equal(held(p, MANTA_NOTE), 100);
  assert.equal(held(p, COINS), MAX - 100);

  const huge = player([[MANTA_NOTE, MAX]]);
  open(huge, id);
  await sellX(huge, MANTA_NOTE, MAX);
  assert.equal(held(huge, MANTA_NOTE), MAX);
  assert.equal(held(huge, COINS), 0);

  const full = player([[MANTA_NOTE, 10]]);
  while (full.getInventory().getFreeSlots() > 0) full.getInventory().add(new Item(WHIP, 1), false);
  open(full, id);
  await sellX(full, MANTA_NOTE, 5);
  assert.equal(held(full, MANTA_NOTE), 10, "partial stack sale frees no slot for coins");
  await sellX(full, MANTA_NOTE, 10);
  assert.equal(held(full, MANTA_NOTE), 0, "selling the whole stack frees a slot");
  assert.ok(held(full, COINS) > 0);

  const general = makeShop([], { generalStore: true });
  const shop = shopOf(general);
  for (let i = 0; i < 1000; i++) shop.order.push(2000 + i);
  const g = player([[MANTA_NOTE, 10]]);
  open(g, general);
  await sellX(g, MANTA_NOTE, 3);
  assert.equal(held(g, MANTA_NOTE), 10);
  assert.ok(g.messages.includes("The shop is currently full."));

  let points = MAX - 1;
  ShopManager.registerCurrency("SELLX_POINTS", {
    name: "Sell X points", amount: () => points, add: (_p, n) => { points += n; }, remove: (_p, n) => { points -= n; },
  });
  const pointShop = makeShop([[MANTA, 1000, 100]], { buysAt: 1000 }, "SELLX_POINTS");
  const r = player([[MANTA_NOTE, 10]]);
  open(r, pointShop);
  await sellX(r, MANTA_NOTE, 2);
  assert.equal(held(r, MANTA_NOTE), 10);
  assert.equal(points, MAX - 1);
});

test("Endgame Armour Shop and other Val shops keep their buyback rules", async () => {
  config = { ...VAL };
  require("../plugins/world/ValShopExpansionsAndBuyback.plugin")._test.apply();
  const items = [[24419, 135000000], [24422, 30000000], [21018, 150000000]];
  for (const [id, price] of items) {
    ShopManager.open(player(), 48, true);
    const p = player([[id, 1], [id, 1], [id, 1]]);
    open(p, 48);
    const q = player([[id, 1], [id, 1], [id, 1]]);
    open(q, 48);
    assert.equal(sideFlags(p), 1150, "Endgame Armour Shop offers Sell X");
    await sellX(p, id, 2);
    await click(q, id, 2);
    assert.equal(held(p, id), 1, ItemDefinition.forId(id).getName());
    assert.equal(held(p, COINS), 2 * held(q, COINS));
    assert.equal(held(q, COINS), price);
  }

  const refused = player([[MANTA, 1]]);
  open(refused, 48);
  await click(refused, MANTA);
  assert.deepEqual(refused.prompts, []);
  assert.equal(held(refused, MANTA), 1);

  for (const id of [40, 41, 42, 44, 1102]) {
    const p = player([[MANTA_NOTE, 30]]);
    const q = player([[MANTA_NOTE, 30]]);
    open(p, id); open(q, id);
    await sellX(p, MANTA_NOTE, 5);
    await click(q, MANTA_NOTE, 3);
    assert.equal(held(p, MANTA_NOTE), 25, "shop " + id);
    assert.equal(held(p, COINS), held(q, COINS), "shop " + id);
  }

  const none = makeShop([[MANTA, 10, 100]], { buysNothing: true });
  const n = player([[MANTA_NOTE, 3]]);
  open(n, none);
  assert.equal(sideFlags(n), 1086);
  await click(n, MANTA_NOTE, 6, 0);
  // The hidden option is not shown; a forged packet still cannot sell to this shop.
  if (n.getEnteredAmountAction()) await answer(n, 1);
  assert.equal(held(n, MANTA_NOTE), 3);
});

test("every registered shop that buys an item offers Sell X and sells through it", async (t) => {
  config = { ...VAL };
  require("../plugins/world/ValShopExpansionsAndBuyback.plugin")._test.apply();
  let sold = 0, hidden = 0;
  const ids = [...ShopManager.shopsById.keys()].filter((id) => id < 910000);
  const p = player();
  const clear = () => {
    const inv = p.getInventory();
    inv.getItems().forEach((item, slot) => {
      if (item && item.getId() >= 0 && item.getAmount() > 0) inv.deleteAtSlot(slot, item.getAmount(), false);
    });
  };
  for (const id of ids) {
    clear();
    p.setEnteredAmountAction(null);
    if (!ShopManager.open(p, id, true) || !ShopManager.getOpenShop(p)) continue;
    const shop = shopOf(id);
    let chosen = -1;
    for (const itemId of [...shop.originalAmounts.keys(), MANTA]) {
      const def = ItemDefinition.forId(itemId);
      if (!def) continue;
      const note = def.getNoteId();
      const sellId = note > 0 ? note : def.isStackable() ? itemId : -1;
      if (sellId <= 0) continue;
      if (!ShopManager.canSell(shop, new Item(sellId, 2), p) || !ShopManager.buysItem(shop, itemId)) continue;
      const price = ShopManager.sellPrice(shop, def, p);
      if (price <= 0 || price * 2 > MAX) continue;
      chosen = sellId;
      break;
    }
    if (chosen < 0) {
      if (sideFlags(p) === 1086) hidden++;
      ShopManager.close(p);
      continue;
    }
    assert.equal(sideFlags(p), 1150, "shop " + id + " " + shop.definition.getName());
    p.getInventory().add(new Item(chosen, 2), false);
    await sellX(p, chosen, 1);
    const afterX = held(p, chosen);
    clear();
    p.getInventory().add(new Item(chosen, 2), false);
    await click(p, chosen, 2);
    assert.equal(afterX, held(p, chosen), "shop " + id + " " + shop.definition.getName() + ": " + p.messages.slice(-2).join(" | "));
    sold++;
    ShopManager.close(p);
  }
  t.diagnostic("Sell X sold in " + sold + " shops; hidden in " + hidden + " shops without a suitable item");
  assert.ok(sold > 300, "sold in " + sold + " shops");
});
