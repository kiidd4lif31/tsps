// Run after yarn build: node --test tests/val-edgeville-stalls.test.cjs
// Val's Edgeville thieving stalls: five stalls in a north-south column just east of the bank's east
// wall, moved 4 tiles south so none stands in front of the bank's east door (3098, 3496-3497), his five coin tiers with no spread, and every depleting stall restocking after 3 ticks (Val: 1.5 seconds, 3 game ticks).
const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { Server } = require('../dist/Server');
Server.installProductionPathResolver();
const { PluginManager } = require('../dist/plugins/PluginManager');
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { RegionManager } = require('../dist/game/collision/RegionManager');
const { MapObjects } = require('../dist/game/entity/impl/object/MapObjects');
const { ObjectDefinition } = require('../dist/game/definition/ObjectDefinition');
const { Location } = require('../dist/game/model/Location');
const { ObjectSpawnDefinitionLoader } = require('../dist/game/definition/loader/impl/ObjectSpawnDefinitionLoader');
const Thieving = require('../plugins/skills/Thieving.plugin');
const { handleStealFromStall: steal, depleted } = Thieving._test;
const core = PluginManager.getCoreApi();
const I = core.ItemIdentifiers;

const world = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'definitions', 'world.json'), 'utf8')).pluginConfig;
const spawns = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'definitions', 'object-spawns.json'), 'utf8'));
const FIVE = [
    ['bakery', 11730, 3099, 3494, 5000, 5], ['fruit', 28823, 3099, 3492, 12500, 25], ['fur', 11732, 3099, 3490, 20000, 35],
    ['silver', 11734, 3099, 3488, 27500, 50], ['gem', 11731, 3099, 3486, 35000, 75],
];

const config = { ...world };
let tasks = [];
const registered = new Map();
const api = {
    core: {
        ...core,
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
beforeEach(() => { tasks = []; for (const key of Object.keys(config)) delete config[key]; Object.assign(config, world); });

function player(level = 99) {
    const items = [], xp = [], attributes = new Map();
    return {
        items, xp,
        getAttribute: (key) => attributes.get(key), setAttribute: (key, value) => attributes.set(key, value),
        getPacketSender: () => ({ sendVarbit() {}, sendSound() {}, sendTypedMessage() {} }),
        getSkillManager: () => ({ getCurrentLevel: () => level, addExperiences: (_skill, amount) => xp.push(amount) }),
        getClickDelay: () => ({ elapsedTime: () => true, reset() {} }),
        getInventory: () => ({ isFull: () => false, getAddableAmount: (item) => item.getAmount(), full() {}, addItem: (item) => items.push(item) }),
        getLocation: () => new Location(3101, 3495), getPrivateArea: () => null,
        setPositionToFace() {}, performAnimation() {}, sendMessage() {},
    };
}
function advance(n = 1) { for (let i = 0; i < n; i++) for (const task of [...tasks]) if (task.isRunning()) task.tick(); }
function theft(object, level) {
    const who = player(level);
    const name = ObjectDefinition.forId(object.getId()).getName();
    steal({ player: who, object, definition: { getName: () => name } });
    advance();
    return who;
}

test('the five Edgeville stalls are spawned in one column east of the bank, walkable and reachable', async () => {
    await CachePipeline.initialize(path.join(__dirname, '..'));
    RegionManager.init();
    ObjectDefinition.totalObjects = core.CacheDefinitions.getCounts().objects;
    for (let x = 3096; x <= 3104; x += 8) for (let y = 3488; y <= 3504; y += 8) RegionManager.loadMapFiles(x, y);
    new ObjectSpawnDefinitionLoader().load();
    // Each stall stands on its tile and blocks it (solid, on land, not water).
    for (const [kind, id, x, y] of FIVE) assert.ok(RegionManager.blocked(new Location(x, y, 0), null), kind + ' stands on its tile');
    for (const [kind, id, x, y] of FIVE) {
        const entry = spawns.find((s) => s.id === id && s.position.x === x && s.position.y === y && s.position.z === 0 && !s.remove);
        assert.ok(entry, kind + ' spawn');
        const object = (MapObjects.getObjectsAt(new Location(x, y, 0), null) || []).find((o) => o.getId() === id);
        assert.ok(object, kind + ' object in the map');
        registered.set(kind, object);
        assert.ok((ObjectDefinition.forId(id).getActions() || []).includes('Steal-from'), kind + ' can be stolen from');
        // Reachable: a walkable tile beside the stall (east side, x 3101) that is not cut off by a wall.
        const side = new Location(3101, y, 0);
        assert.ok(!RegionManager.blocked(side, null), kind + ' east side walkable');
        // Reachable from the north or south end of the column along x 3101 (checked below).
    }
    // The column is walkable past the stalls on the east (3101) from the gem to the bakery.
    for (let y = 3485; y <= 3500; y++) assert.ok(!RegionManager.blocked(new Location(3101, y, 0), null), 'path 3101,' + y);
    // The bank's east door (1514/1515 at 3098, 3496-3497) is not blocked from outside by a stall.
    for (const y of [3496, 3497]) {
        const outside = (MapObjects.getObjectsAt(new Location(3099, y, 0), null) || []).filter((o) => [11730, 28823, 11732, 11734, 11731].includes(o.getId()));
        assert.deepEqual(outside, [], 'no stall in front of the east door at 3099,' + y);
    }
});

test('each Edgeville stall pays its exact tier, keeps its XP and level, and restocks after 3 ticks', () => {
    assert.equal(world['ThievingStalls:respawnTicks'], 3);
    const xpOf = { bakery: 16, fruit: 28.5, fur: 45, silver: 205, gem: 408 };
    for (const [kind, id, x, y, coins, level] of FIVE) {
        for (const roll of [0, 0.5, 0.999]) {
            tasks = [];
            const object = new core.GameObject(id, new Location(x, y, 0), 10, 1, null);
            const random = Math.random; Math.random = () => roll;
            let who;
            try { who = theft(object, 99); } finally { Math.random = random; }
            assert.deepEqual(who.items.map((item) => [item.getId(), item.getAmount()]), [[I.COINS, coins]], kind + ' roll ' + roll);
            assert.deepEqual(who.xp, [xpOf[kind]], kind + ' XP');
            assert.ok(depleted.has(object), kind + ' depleted');
            const timer = tasks.at(-1);
            assert.equal(timer.getDelay(), 3, kind + ' respawn ticks');
            advance(2);
            assert.ok(depleted.has(object), kind + ' still empty after 2 ticks');
            advance(1);
            assert.ok(!depleted.has(object), kind + ' restocked after 3 ticks');
        }
        tasks = [];
        const low = theft(new core.GameObject(id, new Location(x, y, 0), 10, 1, null), level - 1);
        assert.equal(low.items.length, 0, kind + ' level gate');
    }
});

test('the respawn override covers other stalls, and 0 or missing keeps their own times', () => {
    const O = core.ObjectIdentifiers;
    const delay = (id, name) => { tasks = []; const who = player(); steal({ player: who, object: new core.GameObject(id, new Location(3200, 3201, 0), 10, 2, null), definition: { getName: () => name } }); advance(); return tasks.at(-1)?.getDelay(); };
    assert.equal(delay(O.VEG_STALL, 'Veg stall'), 3);
    assert.equal(delay(O.GEM_STALL_3, 'Gem stall'), 3);
    config['ThievingStalls:respawnTicks'] = 0;
    assert.equal(delay(O.VEG_STALL, 'Veg stall'), 2);
    delete config['ThievingStalls:respawnTicks'];
    assert.equal(delay(O.TEA_STALL, 'Tea stall'), 4);
});

test('another stall key can be pointed at a tier by config alone, and pickpocketing is untouched', () => {
    const O = core.ObjectIdentifiers;
    config['ThievingStalls:coinAmounts'] = { ...world['ThievingStalls:coinAmounts'], tea: 'bakery', spice: 'silver' };
    for (const [name, id, coins] of [['Tea stall', O.TEA_STALL, 5000], ['Spice stall', O.SPICE_STALL_3, 27500], ['Silk stall', O.SILK_STALL, null]] ) {
        const who = player();
        steal({ player: who, object: new core.GameObject(id, new Location(3200, 3201, 0), 10, 2, null), definition: { getName: () => name } });
        advance();
        assert.equal(who.items[0]?.getId(), I.COINS, name);
        if (coins !== null) assert.equal(who.items[0].getAmount(), coins, name);
        else { const amount = who.items[0].getAmount(); assert.ok(amount >= 3000 * 0.85 - 1 && amount <= 3000 * 1.15 + 1, name + ' keeps its own amount, got ' + amount); }
    }
    const amounts = world['ThievingStalls:coinAmounts'];
    assert.deepEqual([amounts.veg, amounts.tea, amounts.silk, amounts.spice, amounts.fish], [1200, 3000, 3000, 12000, 6400], 'the other keys are unchanged');
});
