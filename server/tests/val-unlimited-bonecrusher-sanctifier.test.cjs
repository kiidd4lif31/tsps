const assert = require('node:assert/strict');
const { before, test } = require('node:test');
const { Server } = require('../dist/Server');
Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');
const { Player } = require('../dist/game/entity/impl/player/Player');
const { Item } = require('../dist/game/model/Item');
const { ItemOnGroundManager } = require('../dist/game/entity/impl/grounditem/ItemOnGroundManager');
const { ItemIdentifiers: I } = require('../dist/util/ItemIdentifiers');

const events = new Map();
const actions = {};
const itemOnItem = new Map();
const api = new Proxy({
  core: PluginManager.getCoreApi(),
  persistAttribute() {},
  onItemAction(name, handlers) { actions[name] = { ...(actions[name] ?? {}), ...handlers }; },
  onItemOnItem(a, b, handler) { itemOnItem.set(`${a}|${b}`, handler); },
  onCustomEvent(name, handler) { events.set(name, [...(events.get(name) ?? []), handler]); },
  emitCustomEvent(name, event) { for (const handler of events.get(name) ?? []) handler(event); },
}, { get: (target, key) => target[key] ?? (() => {}) });

let Val;
const SWITCH = 'Val:unlimitedBoneCrusherAndAshSanctifier';

before(async () => {
  await CachePipeline.initialize(process.cwd());
  require('../plugins/skills/Prayer.plugin').register(api);
  Val = require('../plugins/items/ValUnlimitedBoneCrusherAndAshSanctifier.plugin');
  require('../plugins/items/Bonecrusher.plugin').register(api);
  require('../plugins/items/AshSanctifier.plugin').register(api);
});

/** Makes the world config answer `value` for the switch (undefined = unset). */
function configure(t, value) {
  const real = PluginManager.getPluginConfig.bind(PluginManager);
  t.mock.method(PluginManager, 'getPluginConfig', (key, fallback) => (key === SWITCH ? value : real(key, fallback)));
}

function player(t, { bone = 0, ash = 0 } = {}) {
  const p = new Player(null);
  const sender = new Proxy({}, { get: () => () => sender });
  t.mock.method(p, 'getPacketSender', () => sender);
  p.messages = [];
  t.mock.method(p, 'sendMessage', (text) => p.messages.push(text));
  p.setAttribute('bonecrusher:charges', bone);
  p.setAttribute('ash-sanctifier:charges', ash);
  return p;
}
const boneCharges = (p) => Number(p.getAttribute('bonecrusher:charges')) || 0;
const ashCharges = (p) => Number(p.getAttribute('ash-sanctifier:charges')) || 0;
const demon = (name, isDemon = true) => ({ getCurrentDefinition: () => ({ getName: () => name, hasAttribute: (a) => isDemon && a === 'demon' }) });
function kill(p, npc, items) {
  const drops = items.map(([itemId, amount]) => ({ itemId, amount, noted: false }));
  api.emitCustomEvent('npc-drops:generated', { player: p, npc, npcId: 1, drops });
  return drops;
}

test('the switch is declared validly, unset in world.json, off under node --test, on live, and an explicit boolean wins', (t) => {
  assert.equal(Val.SWITCH, SWITCH);
  const decl = Val.config[SWITCH];
  assert.equal(decl.type, 'boolean');
  assert.ok(typeof decl.label === 'string' && decl.label.trim());
  assert.ok(typeof decl.help === 'string' && decl.help.trim());
  assert.equal(('default' in decl) !== ('defaultText' in decl), true, 'exactly one of default or defaultText');
  const world = require('../data/definitions/world.json');
  assert.equal(Object.prototype.hasOwnProperty.call(world.pluginConfig ?? {}, SWITCH), false, 'unset in world.json');

  assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined);
  configure(t, undefined);
  assert.equal(Val.unlimited(), false, 'off under node --test when unset');

  const saved = process.env.NODE_TEST_CONTEXT;
  try {
    delete process.env.NODE_TEST_CONTEXT;
    assert.equal(Val.unlimited(), true, 'on live when unset');
    configure(t, false);
    assert.equal(Val.unlimited(), false, 'explicit false wins on live');
  } finally {
    process.env.NODE_TEST_CONTEXT = saved;
  }
  configure(t, true);
  assert.equal(Val.unlimited(), true, 'explicit true wins under node --test');
});

test('with the switch off, an uncharged bonecrusher and ash sanctifier still do nothing', (t) => {
  configure(t, undefined);
  const p = player(t);
  p.getInventory().add(new Item(I.BONECRUSHER, 1));
  p.getInventory().add(new Item(I.ASH_SANCTIFIER, 1));
  assert.equal(kill(p, demon('Lesser demon'), [[I.BONES, 1], [I.VILE_ASHES, 1]]).length, 2);
});

test('an uncharged active bonecrusher crushes bones and loses no charges when the switch is on', (t) => {
  configure(t, true);
  const p = player(t);
  p.getInventory().add(new Item(I.BONECRUSHER, 1));
  const left = kill(p, demon('Hill giant', false), [[I.BIG_BONES, 2], [I.COINS, 10]]);
  assert.deepEqual(left.map(d => d.itemId), [I.COINS], 'both big bones are crushed');
  assert.equal(boneCharges(p), 0, 'no charges stored or spent');

  const q = player(t, { bone: 3 });
  q.getInventory().add(new Item(I.BONECRUSHER_NECKLACE, 1));
  assert.equal(kill(q, demon('Hill giant', false), [[I.BONES, 5]]).length, 0, 'the necklace crushes past its stored charges');
  assert.equal(boneCharges(q), 3, 'stored charges stay as they are');

  actions.Bonecrusher.Check({ player: p });
  assert.match(p.messages.at(-1), /unlimited charges/);
  assert.match(p.messages.at(-1), /active/);
});

test('an uncharged active ash sanctifier scatters demon ashes and loses no charges when the switch is on', (t) => {
  configure(t, true);
  const p = player(t);
  p.getInventory().add(new Item(I.ASH_SANCTIFIER, 1));
  const left = kill(p, demon('Lesser demon'), [[I.VILE_ASHES, 3], [I.COINS, 10]]);
  assert.deepEqual(left.map(d => d.itemId), [I.COINS], 'the ashes are scattered');
  assert.equal(ashCharges(p), 0);
  assert.equal(kill(p, demon('Goblin', false), [[I.VILE_ASHES, 1]]).length, 1, 'non-demons are left alone');
  assert.equal(kill(p, demon('Skotizo'), [[I.INFERNAL_ASHES, 1]]).length, 1, 'Skotizo is left alone');

  actions['Ash sanctifier'].Check({ player: p });
  assert.match(p.messages.at(-1), /unlimited charges/);
  assert.match(p.messages.at(-1), /active/);
});

test('deactivated bonecrusher and ash sanctifier still do nothing when unlimited', (t) => {
  configure(t, true);
  const p = player(t);
  p.getInventory().add(new Item(I.BONECRUSHER, 1));
  p.getInventory().add(new Item(I.ASH_SANCTIFIER, 1));
  actions.Bonecrusher.Activity({ player: p });
  actions['Ash sanctifier'].Activity({ player: p });
  assert.equal(kill(p, demon('Lesser demon'), [[I.BONES, 1], [I.VILE_ASHES, 1]]).length, 2);
  actions.Bonecrusher.Check({ player: p });
  assert.match(p.messages.at(-1), /unlimited charges/);
  assert.match(p.messages.at(-1), /deactivated/);
  actions['Ash sanctifier'].Check({ player: p });
  assert.match(p.messages.at(-1), /unlimited charges/);
  assert.match(p.messages.at(-1), /deactivated/);
  actions.Bonecrusher.Activity({ player: p });
  actions['Ash sanctifier'].Activity({ player: p });
  assert.equal(kill(p, demon('Lesser demon'), [[I.BONES, 1], [I.VILE_ASHES, 1]]).length, 0, 'turning them back on works again');
});

test('charging does not consume ectotokens or death runes when unlimited, and uncharge/destroy refund only stored charges', (t) => {
  configure(t, true);
  const p = player(t);
  p.getInventory().add(new Item(I.BONECRUSHER, 1));
  p.getInventory().add(new Item(I.ASH_SANCTIFIER, 1));
  p.getInventory().add(new Item(I.ECTO_TOKEN, 4));
  p.getInventory().add(new Item(I.DEATH_RUNE, 6));
  itemOnItem.get('Ecto-token|Bonecrusher')({ player: p });
  itemOnItem.get('Death rune|Ash sanctifier')({ player: p });
  assert.equal(p.getEnteredAmountAction?.() ?? null, null, 'no amount prompt for death runes');
  assert.equal(p.getInventory().getAmount(I.ECTO_TOKEN), 4);
  assert.equal(p.getInventory().getAmount(I.DEATH_RUNE), 6);
  assert.equal(boneCharges(p), 0);
  assert.equal(ashCharges(p), 0);

  actions.Bonecrusher.Uncharge({ player: p });
  actions['Ash sanctifier'].Uncharge({ player: p });
  assert.equal(p.getInventory().getAmount(I.ECTO_TOKEN), 4, 'uncharge gives no ectotokens');
  assert.equal(p.getInventory().getAmount(I.DEATH_RUNE), 6, 'uncharge gives no death runes');

  const drops = [];
  t.mock.method(ItemOnGroundManager, 'registers', (owner, item) => drops.push(item));
  api.emitCustomEvent('destroy-item:destroyed', { player: p, itemId: I.BONECRUSHER, amount: 1 });
  api.emitCustomEvent('destroy-item:destroyed', { player: p, itemId: I.ASH_SANCTIFIER, amount: 1 });
  assert.equal(drops.length, 0, 'destroy gives no refund for unlimited charges');

  const q = player(t, { bone: 50 });
  actions.Bonecrusher.Uncharge({ player: q });
  assert.equal(q.getInventory().getAmount(I.ECTO_TOKEN), 2, 'really stored charges are still returned');
});
