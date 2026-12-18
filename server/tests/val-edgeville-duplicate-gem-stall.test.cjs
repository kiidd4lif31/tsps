// Run after build: node --test tests/val-edgeville-duplicate-gem-stall.test.cjs
// Val (MAR-94): a second Edgeville gem stall (11731) at (3099, 3484, 0), directly south of the existing
// gem stall at (3099, 3486, 0). Switch "Val:edgevilleDuplicateGemStall": off under node --test, on when set true.
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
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
const Val = require('../plugins/world/ValEdgevilleDuplicateGemStall.plugin.js');
const { handleStealFromStall: steal, depleted } = Thieving._test;
const core = PluginManager.getCoreApi();
const I = core.ItemIdentifiers;

const DEFINITIONS = path.join(__dirname, '..', 'data', 'definitions');
const world = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, 'world.json'), 'utf8')).pluginConfig;
const GEM = 11731;
const ORIGINAL = [3099, 3486];
const DUPLICATE = [3099, 3484];
const footprint = ([x, y]) => [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];

const config = { ...world };
const readConfig = PluginManager.getPluginConfig.bind(PluginManager);
let tasks = [];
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

function player(level = 99) {
    const items = [], xp = [], attributes = new Map();
    return {
        items, xp,
        getAttribute: (key) => attributes.get(key), setAttribute: (key, value) => attributes.set(key, value),
        getPacketSender: () => ({ sendVarbit() {}, sendSound() {}, sendTypedMessage() {} }),
        getSkillManager: () => ({ getCurrentLevel: () => level, addExperiences: (_skill, amount) => xp.push(amount) }),
        getClickDelay: () => ({ elapsedTime: () => true, reset() {} }),
        getInventory: () => ({ isFull: () => false, getAddableAmount: (item) => item.getAmount(), full() {}, addItem: (item) => items.push(item) }),
        getLocation: () => new Location(3101, 3485), getPrivateArea: () => null,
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
const gemsAt = ([x, y]) => (MapObjects.getObjectsAt(new Location(x, y, 0), null) || []).filter((o) => o.getId() === GEM);

before(async () => {
    await CachePipeline.initialize(path.join(__dirname, '..'));
    RegionManager.init();
    ObjectDefinition.totalObjects = core.CacheDefinitions.getCounts().objects;
    for (let x = 3096; x <= 3104; x += 8) for (let y = 3480; y <= 3504; y += 8) RegionManager.loadMapFiles(x, y);
    new ObjectSpawnDefinitionLoader().load();
});

test('the switch is unset in world.json and off under node --test unless set explicitly', (t) => {
    assert.equal(Val._test.SWITCH in world, false, 'switch unset in world.json');
    assert.equal(Val._test.isEnabled(), false, 'off under node --test');
    t.mock.method(PluginManager, 'getPluginConfig', (key, fallback) => (key === Val._test.SWITCH ? true : readConfig(key, fallback)));
    assert.equal(Val._test.isEnabled(), true, 'explicit true wins');
});

test('with the switch off nothing is spawned; with it on both gem stalls exist side by side without overlapping', (t) => {
    assert.deepEqual(gemsAt(DUPLICATE), [], 'no duplicate while the switch is off');
    assert.equal(Val._test.spawnDuplicate(core), false);
    assert.deepEqual(gemsAt(DUPLICATE), [], 'still no duplicate');

    // The duplicate's 2x2 footprint is open ground before it is placed.
    for (const [x, y] of footprint(DUPLICATE)) assert.ok(!RegionManager.blocked(new Location(x, y, 0), null), 'open before spawn ' + x + ',' + y);

    t.mock.method(PluginManager, 'getPluginConfig', (key, fallback) => (key === Val._test.SWITCH ? true : readConfig(key, fallback)));
    assert.equal(Val._test.spawnDuplicate(core), true);
    Val._test.spawnDuplicate(core); // a second startup call does not stack another copy

    const original = gemsAt(ORIGINAL);
    const duplicate = gemsAt(DUPLICATE);
    assert.equal(original.length, 1, 'original gem stall at 3099,3486');
    assert.equal(duplicate.length, 1, 'exactly one duplicate gem stall at 3099,3484');
    for (const stall of [original[0], duplicate[0]]) {
        assert.equal(stall.getType(), 10, 'same type');
        assert.equal(stall.getFace(), 1, 'same face');
        assert.ok((ObjectDefinition.forId(stall.getId()).getActions() || []).includes('Steal-from'), 'stealable');
    }
    assert.deepEqual([duplicate[0].getLocation().getX(), duplicate[0].getLocation().getY()], DUPLICATE);

    // Footprints: original covers y 3486-3487, duplicate y 3484-3485, x 3099-3100; they touch but do not overlap.
    const a = new Set(footprint(ORIGINAL).map(String));
    assert.ok(footprint(DUPLICATE).every((tile) => !a.has(String(tile))), 'footprints do not overlap');
    assert.ok(DUPLICATE[1] + 1 === ORIGINAL[1] - 1, 'directly adjacent (south)');
    for (const [x, y] of [...footprint(ORIGINAL), ...footprint(DUPLICATE)]) assert.ok(RegionManager.blocked(new Location(x, y, 0), null), 'stall blocks ' + x + ',' + y);

    // Reachable: the east walkway (x 3101) stays open past both stalls, and the south and west sides are open.
    for (let y = 3483; y <= 3488; y++) assert.ok(!RegionManager.blocked(new Location(3101, y, 0), null), 'east walkway 3101,' + y);
    for (const x of [3099, 3100]) assert.ok(!RegionManager.blocked(new Location(x, 3483, 0), null), 'south side ' + x + ',3483');
    for (const y of [3484, 3485]) assert.ok(!RegionManager.blocked(new Location(3098, y, 0), null), 'west side 3098,' + y);

    // No NPC spawns on either footprint.
    for (const file of ['npc-spawns.json', 'npc-spawns-custom.json']) {
        const raw = JSON.parse(fs.readFileSync(path.join(DEFINITIONS, file), 'utf8'));
        const list = Array.isArray(raw) ? raw : raw.spawns || [];
        const tiles = new Set([...footprint(ORIGINAL), ...footprint(DUPLICATE)].map(String));
        for (const npc of list) {
            const p = npc.position || npc;
            assert.ok(!tiles.has(String([p.x, p.y])), file + ' NPC ' + npc.id + ' on a gem stall tile');
        }
    }
});

test('thieving works on the new gem stall: same 35,000 coins, 408 XP, level 75 and 3-tick restock as the original', () => {
    const duplicate = gemsAt(DUPLICATE)[0];
    assert.ok(duplicate, 'duplicate spawned by the previous test');
    assert.equal(world['ThievingStalls:respawnTicks'], 3);
    for (const stall of [gemsAt(ORIGINAL)[0], duplicate]) {
        for (const roll of [0, 0.5, 0.999]) {
            tasks = [];
            const random = Math.random; Math.random = () => roll;
            let who;
            try { who = theft(stall, 99); } finally { Math.random = random; }
            assert.deepEqual(who.items.map((item) => [item.getId(), item.getAmount()]), [[I.COINS, 35000]], 'coins roll ' + roll);
            assert.deepEqual(who.xp, [408], 'XP');
            assert.ok(depleted.has(stall), 'depleted');
            assert.equal(tasks.at(-1).getDelay(), 3, 'respawn ticks');
            advance(2);
            assert.ok(depleted.has(stall), 'still empty after 2 ticks');
            advance(1);
            assert.ok(!depleted.has(stall), 'restocked after 3 ticks');
        }
        tasks = [];
        assert.equal(theft(stall, 74).items.length, 0, 'level 75 gate');
    }
    // Depleting one stall leaves the other full.
    tasks = [];
    theft(duplicate, 99);
    assert.ok(depleted.has(duplicate));
    assert.ok(!depleted.has(gemsAt(ORIGINAL)[0]), 'original unaffected');
    advance(3);
});
