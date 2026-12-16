// Run after yarn build: node --test tests/val-stall-coins.test.cjs
// Val's world: every thieveable stall pays coins instead of item loot, averaging the
// ThievingStalls:coinAmounts table (defaults by the stall's level) with a +/-15% spread.
const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const { Server } = require('../dist/Server');
Server.installProductionPathResolver();
const { PluginManager } = require('../dist/plugins/PluginManager');
const Thieving = require('../plugins/skills/Thieving.plugin');
const { handleStealFromStall: steal, coinKey, DEFAULT_COIN_AMOUNTS } = Thieving._test;
const core = PluginManager.getCoreApi();
const O = core.ObjectIdentifiers;
const I = core.ItemIdentifiers;
const fs = require('node:fs');
const path = require('node:path');

const config = {};
const locNames = new Map([
    [O.SHOP_COUNTER_4, 'tzhaar_shopcounter_ore'], [O.SHOP_COUNTER_5, 'tzhaar_shopcounter_gem'],
    [O.ORE_STALL_2, 'port_roberts_market_stall_ore'], [O.CANNONBALL_STALL, 'port_roberts_market_stall_cball'],
]);
let tasks = [];
const api = {
    core: {
        ...core,
        CacheDefinitions: { getLocNames: () => locNames, getVarbitId: () => undefined, getSeqId: () => 832 },
        World: { getProcessCycle: () => 100, getNpcsNear: () => [] },
        RegionManager: { canProjectileAttackBounds: () => false },
        TaskManager: { submit: (task) => { task.setRunning(true); tasks.push(task); } },
        ObjectManager: { register() {}, deregister() {} },
    },
    getPluginConfig: (key, fallback) => (key in config ? config[key] : fallback),
    onCustomEvent() {}, onNpcInteraction() {}, onItemAction() {}, log() {}, persistAttribute() {},
    onNpcsInteraction() {}, onPlayerLogin() {}, onServerStartup() {}, onNpcDialogueVariant() {},
    onNpcDialogueCondition() {}, onItemOnNpc() {}, onPlayerLogout() {}, onObjectInteraction() {},
    onBeforeObjectInteraction() {}, emitCustomEvent() {},
};
Thieving.register(api);
beforeEach(() => { tasks = []; for (const key of Object.keys(config)) delete config[key]; });

function advance() { for (const task of [...tasks]) if (task.isRunning()) task.tick(); }
function player() {
    const items = [], xp = [], messages = [], attributes = new Map();
    return {
        items, xp, messages,
        getAttribute: (key) => attributes.get(key), setAttribute: (key, value) => attributes.set(key, value),
        getPacketSender: () => ({ sendVarbit() {}, sendSound() {}, sendTypedMessage: (_type, message) => messages.push(message) }),
        getSkillManager: () => ({ getCurrentLevel: () => 99, addExperiences: (_skill, amount) => xp.push(amount) }),
        getClickDelay: () => ({ elapsedTime: () => true, reset() {} }),
        getInventory: () => ({ isFull: () => false, getAddableAmount: (item) => item.getAmount(), full() {}, addItem: (item) => items.push(item) }),
        getLocation: () => new core.Location(3200, 3200), getPrivateArea: () => null,
        setPositionToFace() {}, performAnimation() {}, sendMessage: (message) => messages.push(message),
    };
}
function theft(name, id) {
    const who = player();
    steal({ player: who, object: new core.GameObject(id, new core.Location(3200, 3201), 10, 2, null), definition: { getName: () => name } });
    advance();
    return who;
}
function withRandom(value, run) {
    const random = Math.random;
    Math.random = () => value;
    try { return run(); } finally { Math.random = random; }
}

const EXACT = new Set(['bakery', 'fruit', 'fur', 'silver', 'gem']);
const STALL_CASES = [
    ["Baker's stall", O.BAKERS_STALL, 'bakery', 16], ['Bakery stall', O.BAKERY_STALL_2, 'bakery', 16],
    ['Tea stall', O.TEA_STALL, 'tea', 16], ['Silk stall', O.SILK_STALL, 'silk', 24],
    ['Market stall', O.MARKET_STALL_14, 'wine', 27], ['Fruit Stall', O.FRUIT_STALL_3, 'fruit', 28.5],
    ['Seed Stall', O.SEED_STALL, 'seed', 10], ['Fur stall', O.FUR_STALL, 'fur', 45],
    ['Fish stall', O.FISH_STALL, 'fish', 42], ['Veg stall', O.VEG_STALL, 'veg', 10],
    ['Silver stall', O.SILVER_STALL_3, 'silver', 205], ['Spice stall', O.SPICE_STALL_3, 'spice', 92],
    ['Gem stall', O.GEM_STALL_3, 'gem', 408], ['Crossbow stall', O.CROSSBOW_STALL, 'crossbow', 52],
    ['Crafting stall', O.CRAFTING_STALL_2, 'crafting', 20], ['Food Stall', O.FOOD_STALL, 'food', 16],
    ['General Stall', O.GENERAL_STALL, 'general', 25], ['Magic Stall', O.MAGIC_STALL, 'magic', 90],
    ['Scimitar Stall', O.SCIMITAR_STALL, 'scimitar', 210], ['Shop Counter', O.SHOP_COUNTER_5, 'gem', 408],
    ['Shop Counter', O.SHOP_COUNTER_4, 'ore', 350], ['Ore stall', O.ORE_STALL_2, 'ore', 191],
    ['Cannonball stall', O.CANNONBALL_STALL, 'cannonball', 223],
];

test('the default averages follow the stall levels Val agreed (bakery, fruit, fur, silver, gem at his five tiers)', () => {
    assert.equal(DEFAULT_COIN_AMOUNTS.bakery, 5000);
    assert.equal(DEFAULT_COIN_AMOUNTS.tea, 3000);
    assert.equal(DEFAULT_COIN_AMOUNTS.silk, 3000);
    assert.equal(DEFAULT_COIN_AMOUNTS.fruit, 12500);
    assert.equal(DEFAULT_COIN_AMOUNTS.fur, 20000);
    assert.equal(DEFAULT_COIN_AMOUNTS.silver, 27500);
    assert.equal(DEFAULT_COIN_AMOUNTS.spice, 12000);
    assert.equal(DEFAULT_COIN_AMOUNTS.gem, 35000);
    const world = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'definitions', 'world.json'), 'utf8'));
    assert.equal(world.pluginConfig['ThievingStalls:coins'], true);
    assert.deepEqual(world.pluginConfig['ThievingStalls:coinAmounts'], { ...DEFAULT_COIN_AMOUNTS });
});

test('every stall pays only coins, within 15% of its average, and keeps its XP', () => {
    for (const [name, id, key, xp] of STALL_CASES) {
        assert.equal(coinKey(new core.GameObject(id, new core.Location(3200, 3201), 10, 2, null), name), key, name);
        const average = DEFAULT_COIN_AMOUNTS[key];
        if (EXACT.has(key)) {
            for (const roll of [0, 0.5, 0.999]) {
                const who = withRandom(roll, () => theft(name, id));
                assert.deepEqual(who.items.map((item) => [item.getId(), item.getAmount()]), [[I.COINS, average]], name + ': exact ' + average + ' at roll ' + roll);
                assert.deepEqual(who.xp, [xp], name + ': XP unchanged');
            }
            continue;
        }
        for (const [roll, factor] of [[0, 0.85], [0.5, 1]]) {
            const who = withRandom(roll, () => theft(name, id));
            assert.equal(who.items.length, 1, name + ' roll ' + roll + ' ' + JSON.stringify(who.messages));
            assert.equal(who.items[0].getAmount(), Math.round(average * factor), name + ': roll ' + roll);
            assert.equal(who.items[0].getId(), I.COINS, name + ': coins');
            const amount = who.items[0].getAmount();
            assert.ok(amount >= Math.floor(average * 0.85) && amount <= Math.ceil(average * 1.15), name + ': ' + amount + ' near ' + average);
            if (roll === 0.5) assert.equal(amount, average, name + ': the middle roll pays the average');
            assert.deepEqual(who.xp, [xp], name + ': XP unchanged');
        }
        // Over many steals the average is close to the table's.
        let total = 0;
        const n = 400;
        let got = 0;
        for (let i = 0; i < n; i++) { const items = theft(name, id).items; if (!items.length) continue; total += items[0].getAmount(); got++; } // Ape Atoll misses give nothing
        assert.ok(got > n * 0.5, name);
        assert.ok(Math.abs(total / got - average) < average * 0.04, name + ': mean ' + (total / n) + ' vs ' + average);
    }
});

test('the amounts can be edited, and the switch brings back the item loot', () => {
    config['ThievingStalls:coinAmounts'] = { ...DEFAULT_COIN_AMOUNTS, bakery: 4000 };
    const edited = withRandom(0.5, () => theft("Baker's stall", O.BAKERS_STALL));
    assert.deepEqual(edited.items.map((item) => [item.getId(), item.getAmount()]), [[I.COINS, 4000]]);
    delete config['ThievingStalls:coinAmounts'];
    config['ThievingStalls:coins'] = false;
    const off = withRandom(0, () => theft('Silk stall', O.SILK_STALL));
    assert.deepEqual(off.items.map((item) => item.getId()), [I.SILK]);
});
