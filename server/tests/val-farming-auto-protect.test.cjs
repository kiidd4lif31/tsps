// Val: farming planting with automatic farmer protection.
// Run after build: node --test tests/val-farming-auto-protect.test.cjs
const assert = require('node:assert/strict');
const { before, test } = require('node:test');
require('../dist/Server').Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');
const { Player } = require('../dist/game/entity/impl/player/Player');
const Val = require('../plugins/skills/farming/ValFarmingAutoProtect.plugin.js');
const COINS = 995;
const HOUR = 3600 * 1000;
let core, Data, Patches, Model, hooks, enabled = false;
const planted = [];

before(async () => {
    await CachePipeline.initialize(require('node:path').resolve(__dirname, '..'));
    core = PluginManager.getCoreApi();
    require('../plugins/skills/farming/Core.Farming').init({ core });
    Data = require('../plugins/skills/farming/Data.Farming');
    Patches = require('../plugins/skills/farming/Patches.Farming');
    Model = require('../plugins/skills/farming/Model.Farming');
    Data.initializeFarmingData();
    hooks = {};
    Patches.attach(new Proxy({}, { get: (_, name) => (...args) => {
        if (['onObjectInteraction', 'onItemOnObject'].includes(name)) hooks[name] = args[0];
    } }));
    // The plugin is off under node --test; the tests switch it on through the same config lookup.
    const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
    PluginManager.getPluginConfig = (key, fallback) => key === Val._test.SWITCH && enabled ? true : readConfig(key, fallback);
    Val.register({ core, onCustomEvent() {} });
    const list = PluginManager.customEventHooks.get('farming:planted') ?? [];
    list.push({ pluginName: 'ValFarmingAutoProtect', handler: event => { planted.push(event.crop); Val._test.onPlanted(event); } });
    PluginManager.customEventHooks.set('farming:planted', list);
});

const ticks = n => { for (let i = 0; i < n; i++) Patches.tick(); };
const patchOf = type => Data.CACHE.patches.find(p => p.type === type && p.x === 3058) ?? Data.CACHE.patches.find(p => p.type === type);
const coins = f => f.player.getInventory().getAmount(COINS);

function fixture(t, patch, items) {
    const player = new Player(null), said = [];
    const sender = new Proxy({}, { get: (_, name) => name === 'sendTypedMessage' ? (_t, text) => { said.push(text); return sender; } : () => sender });
    player.getPacketSender = () => sender; player.sendMessage = text => said.push(text);
    player.performAnimation = () => {}; player.busy = () => false; player.getClickDelay().elapsedTime = () => true;
    const skills = player.getSkillManager();
    skills.setMaxLevel(core.Skill.FARMING, 99, false).setCurrentLevel(core.Skill.FARMING, 99, false);
    t.mock.method(core.MapObjects, 'get', () => null);
    player.moveTo(new core.Location(patch.x, patch.y, patch.z));
    for (const [name, count = 1] of items) player.getInventory().add(new core.Item(name === 'Coins' ? COINS : Data.itemId(name), count), false);
    Patches.stateFor(player, patch).weeds = 0;
    const use = name => hooks.onItemOnObject({ player, object: { getId: () => patch.id }, location: { x: patch.x, y: patch.y, z: patch.z },
        clickType: 1, itemId: Data.itemId(name), itemSlot: player.getInventory().getSlotForItemId(Data.itemId(name)) });
    return { player, said, use, state: () => Patches.stateFor(player, patch) };
}

const CASES = [
    ['ALLOTMENT', 'Potato seed', 3, 'POTATO', 12],
    ['ALLOTMENT', 'Snape grass seed', 3, 'SNAPE_GRASS', 2385],
    ['HERB', 'Guam seed', 1, 'GUAM', 250],
    ['HERB', 'Torstol seed', 1, 'TORSTOL', 2500],
    ['FLOWER', 'Marigold seed', 1, 'MARIGOLD', 100],
    ['FLOWER', 'White lily seed', 1, 'WHITE_LILY', 500],
    ['BUSH', 'Redberry seed', 1, 'REDBERRIES', 3584],
    ['TREE', 'Oak sapling', 1, 'OAK', 410],
    ['TREE', 'Magic sapling', 1, 'MAGIC', 25350],
    ['FRUIT_TREE', 'Apple sapling', 1, 'APPLE', 576],
    ['FRUIT_TREE', 'Palm sapling', 1, 'PALM', 23940],
];

function plantCase(t, [type, seed, n], coinCount, on = true) {
    enabled = on;
    const f = fixture(t, patchOf(type), [['Seed dibber'], ['Spade'], [seed, n], ...(coinCount ? [['Coins', coinCount]] : [])]);
    planted.length = 0;
    f.use(seed);
    ticks(5);
    enabled = false;
    return f;
}

test('the switch is off under node --test and on live when unset', () => {
    assert.equal(Val._test.isEnabled(), false);
});

for (const c of CASES) {
    const [type, seed, , crop, cost] = c;
    test(type + ': ' + seed + ' plants, pays ' + cost + ' coins and is protected', t => {
        const f = plantCase(t, c, 100000);
        assert.deepEqual(planted, [crop], f.said.join(' | '));
        assert.equal(f.state().crop, crop, f.said.join(' | '));
        assert.equal(f.state().protected, true, f.said.join(' | '));
        assert.equal(coins(f), 100000 - cost);
        assert.ok(f.said.some(s => s.includes('automatically protects your crop')), f.said.join(' | '));
    });

    test(type + ': ' + seed + ' with too few coins plants unprotected and says how many coins were needed', t => {
        const f = plantCase(t, c, cost - 1);
        assert.equal(f.state().crop, crop, f.said.join(' | '));
        assert.equal(f.state().protected, false);
        assert.equal(coins(f), cost - 1, 'no coins taken');
        assert.ok(f.said.some(s => s.includes('You need ' + cost.toLocaleString('en-US') + ' coins') && s.includes('unprotected')), f.said.join(' | '));
    });

    test(type + ': a protected ' + crop + ' never becomes diseased or dies through its growth', t => {
        const f = plantCase(t, c, 100000);
        assert.equal(f.state().protected, true);
        t.mock.method(Math, 'random', () => 0); // every disease roll succeeds
        for (let h = 1; h <= 24 * 14; h++) {
            Patches.advanceFarm(f.player, Date.now() + h * HOUR);
            assert.ok(!['diseased', 'dead'].includes(f.state().status), 'hour ' + h + ': ' + f.state().status);
        }
        assert.equal(f.state().status, 'grown');
    });

    test(type + ': an unprotected ' + crop + ' does get diseased and die with the same rolls', t => {
        const f = plantCase(t, c, 0);
        assert.equal(f.state().crop, crop);
        assert.equal(f.state().protected, false);
        t.mock.method(Math, 'random', () => 0);
        const seen = new Set();
        for (let h = 1; h <= 24 * 14; h++) { Patches.advanceFarm(f.player, Date.now() + h * HOUR); seen.add(f.state().status); }
        // Disease lasts one growth cycle, which an hourly sample can step over, so death is the check.
        assert.ok(seen.has('dead'), [...seen].join(','));
    });
}

test('with the switch off, planting takes no coins and leaves the crop unprotected', t => {
    const f = plantCase(t, CASES[0], 100000, false);
    assert.equal(f.state().crop, 'POTATO');
    assert.equal(f.state().protected, false);
    assert.equal(coins(f), 100000);
});

test('every crop with a gardener payment is priced at its payment items\' guide value, and herbs and flowers have tier costs', () => {
    for (const crop of Data.CROPS.values()) {
        const cost = Val._test.protectionCost(crop);
        if (['POISON_IVY', 'HESPORI', 'CRYSTAL_TREE'].includes(crop.key) || ['ANIMA', 'GRAPES'].includes(crop.type)) { assert.equal(cost, 0, crop.key); continue; }
        if (crop.payment.length) {
            assert.equal(cost, crop.payment.reduce((s, [id, n]) => s + Val._test.PAYMENT_ITEM_VALUE[id] * n, 0), crop.key);
            assert.ok(cost > 0, crop.key);
        } else assert.ok(Val._test.NO_PAYMENT_COSTS[crop.key] > 0, crop.key + ' has a tier cost');
    }
});

// Val: 15x farming growth speed on the live server (Val:farmingGrowthMultiplier).
test('growth speed: 15x live when unset, untouched (1x) under node --test, explicit config respected', async () => {
    const V = Val._test;
    const world = require('../data/definitions/world.json').pluginConfig ?? {};
    assert.equal(V.GROWTH_SWITCH in world, false, 'unset in world.json');
    assert.equal(V.LIVE_GROWTH_MULTIPLIER, 15);
    const readConfig = PluginManager.getPluginConfig;
    const overrides = new Map();
    PluginManager.getPluginConfig = (key, fallback) => overrides.has(key) ? overrides.get(key) : readConfig(key, fallback);
    const ctx = process.env.NODE_TEST_CONTEXT;
    const herb = Data.CROPS.get('GUAM');
    const herbMinutes = herb.minutes * (herb.stages - 1);
    try {
        Model.setGrowthMultiplier(1);
        assert.equal(V.wantedGrowthMultiplier(), null, 'node --test: untouched');
        assert.equal(V.applyGrowthMultiplier(), null);
        assert.equal(Model.worldGrowthDuration(herbMinutes), herbMinutes * Model.MINUTE, '1x under node --test');

        delete process.env.NODE_TEST_CONTEXT; // as on the live server
        assert.equal(V.wantedGrowthMultiplier(), 15);
        assert.equal(V.applyGrowthMultiplier(), 15);
        assert.equal(Model.worldGrowthDuration(herbMinutes), herbMinutes * Model.MINUTE / 15, 'herbs grow 15x faster');
        assert.ok(Math.abs(Model.worldGrowthDuration(80) / Model.MINUTE - 80 / 15) < 1e-9, '80 min -> ~5.3 min');

        overrides.set('Farming:growthMultiplier', 3);
        assert.equal(V.wantedGrowthMultiplier(), null, 'explicit Farming:growthMultiplier wins');
        overrides.delete('Farming:growthMultiplier');

        overrides.set(V.GROWTH_SWITCH, 5);
        assert.equal(V.wantedGrowthMultiplier(), 5, 'explicit Val rate live');
        process.env.NODE_TEST_CONTEXT = ctx;
        assert.equal(V.wantedGrowthMultiplier(), 5, 'explicit Val rate under node --test');
        overrides.set(V.GROWTH_SWITCH, 0);
        assert.equal(V.wantedGrowthMultiplier(), null, 'invalid explicit rate ignored');
    } finally {
        process.env.NODE_TEST_CONTEXT = ctx;
        PluginManager.getPluginConfig = readConfig;
        Model.setGrowthMultiplier(1);
    }
});

test('growth speed: after server startup the live 15x is applied (Farming read its own setting first)', async () => {
    const V = Val._test;
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../plugins/skills/farming/ValFarmingAutoProtect.plugin.js'), 'utf8');
    assert.match(src, /onServerStartup\?\.\(onStartupGrowth\)/);
    assert.match(src, /function onStartupGrowth\(\) \{\s*setImmediate\(applyGrowthMultiplier\);/);
    const ctx = process.env.NODE_TEST_CONTEXT;
    try {
        delete process.env.NODE_TEST_CONTEXT;
        Model.setGrowthMultiplier(1);
        PluginManager.emitServerStartup({});
        assert.equal(Model.worldGrowthDuration(15), 15 * Model.MINUTE, 'Farming startup leaves 1x when unset');
        V.applyGrowthMultiplier(); // what the deferred startup step does
        assert.equal(Model.worldGrowthDuration(15), Model.MINUTE, '15 growth minutes take 1 minute at 15x');
    } finally {
        process.env.NODE_TEST_CONTEXT = ctx;
        Model.setGrowthMultiplier(1);
    }
});


test('bank fallback: pulls protection coins from bank when inventory is short', (t) => {
    enabled = true;
    const patch = patchOf('TREE');
    const f = fixture(t, patch, []);
    const bank = new core.Bank(f.player);
    f.player.setBank(0, bank);
    bank.add(new core.Item(COINS, 500_000), false);
    const crop = Data.CROPS.get('MAGIC');
    const cost = Val._test.protectionCost(crop);
    assert.ok(cost > 0);
    const state = f.state();
    state.crop = crop.key;
    state.protected = false;
    assert.equal(Val._test.onPlanted({ player: f.player, patch, crop: crop.key }), true);
    assert.equal(state.protected, true);
    assert.equal(bank.getAmount(COINS), 500_000 - cost);
    assert.ok(f.said.some((m) => /from your bank/i.test(m)), 'mentions bank payment: ' + f.said.join(' | '));
    enabled = false;
});

// Val (Dec 30): inventory and bank coins combine for automatic protection.
test('combined coins: inventory coins are taken first and the remainder from the bank', () => {
    enabled = true;
    try {
        const patch = patchOf('HERB');
        const f = fixture({ mock: { method() {} } }, patch, [['Coins', 100]]);
        const bank = new core.Bank(f.player);
        f.player.setBank(0, bank);
        bank.add(new core.Item(COINS, 100), false);
        const crop = Data.CROPS.get('GUAM');
        const cost = Val._test.protectionCost(crop);
        assert.equal(cost, 250);
        const state = f.state();
        state.crop = crop.key;
        state.protected = false;
        // 100 + 100 < 250: still unprotected, nothing taken, message talks about the combined coins.
        assert.equal(Val._test.onPlanted({ player: f.player, patch, crop: crop.key }), false);
        assert.equal(state.protected, false);
        assert.equal(coins(f), 100);
        assert.equal(bank.getAmount(COINS), 100);
        assert.ok(f.said.some((m) => m.includes('inventory and bank combined')), f.said.join(' | '));

        bank.add(new core.Item(COINS, 100), false); // bank now 200; 100 + 200 >= 250
        assert.equal(Val._test.onPlanted({ player: f.player, patch, crop: crop.key }), true);
        assert.equal(state.protected, true);
        assert.equal(coins(f), 0, 'inventory coins used first');
        assert.equal(bank.getAmount(COINS), 200 - (cost - 100), 'remainder from the bank');
        assert.ok(f.said.some((m) => m.includes('100 from your inventory and 150 from your bank')), f.said.join(' | '));
    } finally {
        enabled = false;
    }
});

test('combined coins: when the bank alone covers the fee, inventory coins are still used first', () => {
    enabled = true;
    try {
        const patch = patchOf('HERB');
        const f = fixture({ mock: { method() {} } }, patch, [['Coins', 100]]);
        const bank = new core.Bank(f.player);
        f.player.setBank(0, bank);
        bank.add(new core.Item(COINS, 1000), false);
        const crop = Data.CROPS.get('GUAM');
        const cost = Val._test.protectionCost(crop);
        const state = f.state();
        state.crop = crop.key;
        state.protected = false;
        assert.equal(Val._test.onPlanted({ player: f.player, patch, crop: crop.key }), true);
        assert.equal(coins(f), 0);
        assert.equal(bank.getAmount(COINS), 1000 - (cost - 100));
    } finally {
        enabled = false;
    }
});
