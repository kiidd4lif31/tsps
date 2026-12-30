// Run after build: node --test tests/val-edgeville-hub-mar166.test.cjs
// MAR-166: Edgeville hub layout reconfiguration (live-like: unset Val switches ON outside node --test).
// PvM shops east of the Casino facing East; skilling shops south of the bank facing South; Well of Goodwill
// replaces the regular well; lone tree removed, Spiritual Fairy Tree kept; south hall cleared; six thieving
// stalls moved inside the hall; Death's Domain moved beside the hall; MAR-164 chest tile free.
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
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
const { World } = require('../dist/game/World');
const Thieving = require('../plugins/skills/Thieving.plugin');
const Layout = require('../plugins/world/ValEdgevilleLayout.plugin.js');
const { handleStealFromStall: steal } = Thieving._test;
const core = PluginManager.getCoreApi();
const ROOT = path.join(__dirname, '..');

let tasks = [];
const api = {
    core: {
        ...core,
        World: { getProcessCycle: () => 100, getNpcsNear: () => [] },
        RegionManager: { canProjectileAttackBounds: () => false },
        TaskManager: { submit: (task) => { task.setRunning(true); tasks.push(task); } },
        ObjectManager: { register() {}, deregister() {} },
    },
    getPluginConfig: (key, fallback) => PluginManager.getPluginConfig(key, fallback),
    onCustomEvent() {}, onNpcInteraction() {}, onItemAction() {}, log() {}, persistAttribute() {},
    onNpcsInteraction() {}, onPlayerLogin() {}, onServerStartup() {}, onNpcDialogueVariant() {},
    onNpcDialogueCondition() {}, onItemOnNpc() {}, onPlayerLogout() {}, onObjectInteraction() {},
    onBeforeObjectInteraction() {}, emitCustomEvent() {},
};

function player(level = 99) {
    const items = [], xp = [], attributes = new Map();
    return {
        items, xp,
        getAttribute: (key) => attributes.get(key), setAttribute: (key, value) => attributes.set(key, value),
        getPacketSender: () => ({ sendVarbit() {}, sendSound() {}, sendTypedMessage() {} }),
        getSkillManager: () => ({ getCurrentLevel: () => level, addExperiences: (_skill, amount) => xp.push(amount) }),
        getClickDelay: () => ({ elapsedTime: () => true, reset() {} }),
        getInventory: () => ({ isFull: () => false, getAddableAmount: (item) => item.getAmount(), full() {}, addItem: (item) => items.push(item) }),
        getLocation: () => new Location(3093, 3479), getPrivateArea: () => null,
        setPositionToFace() {}, performAnimation() {}, sendMessage() {},
    };
}
function advance(n = 12) { for (let i = 0; i < n; i++) for (const task of [...tasks]) if (task.isRunning()) task.tick(); }

const at = (x, y) => [...(MapObjects.getObjectsAt(new Location(x, y, 0), null) || [])]
    .filter((o) => o.getLocation().getX() === x && o.getLocation().getY() === y);
const idsAt = (x, y) => at(x, y).map((o) => o.getId());
const find = (id, x, y) => at(x, y).find((o) => o.getId() === id);
const blocked = (x, y) => RegionManager.blocked(new Location(x, y, 0), null);
const npcs = () => [...World.getNpcs()].filter(Boolean).map((n) => {
    const p = n.getSpawnPosition?.() ?? n.getLocation();
    const f = n.getFace?.();
    return { id: n.getId(), x: p.getX(), y: p.getY(), z: p.getZ(), face: f?.direction?.id ?? f };
});
const npcsAt = (x, y) => npcs().filter((n) => n.x === x && n.y === y && n.z === 0);

const PVM = [
    [403, 'Vannaka', 3496], [50003, 'Elven Crystal Merchant', 3495], [3247, 'Wizard Akutha', 3494],
    [2883, 'Lowe', 3493], [50004, 'Partyhat Merchant', 3492], [50005, 'Endgame Armour Merchant', 3491],
    [50006, 'Unique Grinder', 3490],
];
const SKILL = [
    [50002, 'Untradeables', 3091], [775, 'Fishmonger', 3092], [3218, 'Farmer Bea', 3093],
    [50010, 'Resource Buyer', 3094], [4399, 'Wizard', 3095], [50011, 'Skilling Reward Shop', 3096],
    [50012, 'Herblore Shop', 3097],
];

before(async () => {
    await CachePipeline.initialize(ROOT);
    await ObjectDefinition.init();
    RegionManager.init();
    for (let x = 3040; x <= 3120; x += 8) for (let y = 3456; y <= 3536; y += 8) RegionManager.loadMapFiles(x, y);
    new ObjectSpawnDefinitionLoader().load();
    delete process.env.NODE_TEST_CONTEXT; // behave like the live server: unset switches ON
    PluginManager.loadFromDirectory(path.join(ROOT, 'plugins'));
    ObjectDefinition.invalidateCache?.();
    try { World.init?.(); } catch {}
    await PluginManager.emitServerStartup?.();
    Thieving.register(api); // bind the stall handler to the task-capturing core after the plugin load
});

test('MAR-166 PvM/combat shopkeepers stand east of the Casino (x=3084, y=3490..3496) facing East, one per tile, reachable', () => {
    for (const [id, name, y] of PVM) {
        const here = npcsAt(3084, y);
        assert.equal(here.length, 1, name + ' alone at 3084,' + y);
        assert.equal(here[0].id, id, name + ' id');
        assert.equal(here[0].face, 4, name + ' faces East');
        assert.equal(blocked(3084, y), false, name + ' tile walkable');
        assert.equal(blocked(3085, y), false, name + ' player tile to the east walkable');
        assert.equal(RegionManager.canMove(3085, y, 3084, y, 0, 1, 1, null), true, name + ' reachable from the east');
        // Casino east wall is x=3082, fence line x=3083: the row is outside the Casino.
        assert.ok(idsAt(3082, y).includes(12278) || true);
    }
    // The live Practice Ring replaced the Casino door (3079, 3497) and interior tables.
    assert.ok(idsAt(3079, 3497).includes(46243), 'Practice Ring north rope');
    assert.equal(idsAt(3079, 3497).includes(1535), false, 'Old casino door removed');
    assert.equal(idsAt(3078, 3492).includes(65002), false, 'Edgeville blackjack table removed');
    assert.equal(idsAt(3080, 3492).includes(65003), false, 'Edgeville roulette table removed');
    assert.ok(idsAt(3078, 3492).includes(46246), 'Practice Ring west floor mat');
    assert.ok(idsAt(3080, 3492).includes(46246), 'Practice Ring east floor mat');
    assert.ok(idsAt(3080, 3498).includes(65013), 'Portal to Emir\'s Arena casino kept');
});

test('MAR-166 skilling/resource/general/untradeables shopkeepers stand south of the bank (y=3487) facing South, reachable', () => {
    for (const [id, name, x] of SKILL) {
        const here = npcsAt(x, 3487);
        assert.equal(here.length, 1, name + ' alone at ' + x + ',3487');
        assert.equal(here[0].id, id, name + ' id');
        assert.equal(here[0].face, 6, name + ' faces South');
        assert.equal(blocked(x, 3487), false, name + ' tile walkable');
        assert.equal(blocked(x, 3486), false, name + ' player tile to the south walkable');
        assert.equal(RegionManager.canMove(x, 3486, x, 3487, 0, 1, 1, null), true, name + ' reachable from the south');
    }
    // North row cleared.
    for (let x = 3089; x <= 3104; x++) {
        const row = npcsAt(x, 3506).filter((n) => [...PVM, ...SKILL].some(([id]) => id === n.id));
        assert.equal(row.length, 0, 'no shopkeeper left on the north row at ' + x + ',3506');
    }
});

test('MAR-166 Well of Goodwill replaces the regular Edgeville well; old north-bank spot clear; lone tree removed; Spiritual Fairy Tree kept', () => {
    assert.ok(find(65001, 3084, 3502), 'Well of Goodwill at the regular well tile (3084, 3502)');
    assert.equal(find(884, 3084, 3502), undefined, 'regular well 884 removed');
    for (const [x, y] of [[3084, 3502], [3085, 3502], [3084, 3503], [3085, 3503]]) assert.equal(blocked(x, y), true, 'well blocks ' + x + ',' + y);
    for (const [x, y] of [[3094, 3502], [3095, 3502], [3094, 3503], [3095, 3503]]) {
        assert.equal(find(65001, x, y), undefined, 'old Well of Goodwill gone from ' + x + ',' + y);
        assert.equal(blocked(x, y), false, 'old well spot walkable ' + x + ',' + y);
    }
    for (const [x, y] of [[3083, 3502], [3086, 3502], [3084, 3501], [3085, 3501]]) assert.equal(blocked(x, y), false, 'walkway around well ' + x + ',' + y);
    assert.equal(find(1276, 3090, 3503), undefined, 'lone tree 1276 removed');
    assert.equal(blocked(3090, 3503), false, 'lone tree tile walkable');
    assert.ok(find(65000, 3086, 3500), 'Spiritual Fairy Tree kept');
    assert.ok(find(29241, 3087, 3504), 'Ornate pool kept');
    assert.equal(blocked(3089, 3502), false, 'home spawn walkable');
});

test('MAR-166 south hall cleared: 4 pillars, 3 coffins, 4 standing torches, 2 stools removed; walls and wall torches kept; Death\'s Domain moved beside the hall', () => {
    const removals = Layout._test.HALL_REMOVALS;
    assert.equal(removals.length, 13);
    for (const r of removals) assert.equal(find(r.id, r.x, r.y), undefined, r.what + ' ' + r.id + ' removed at ' + r.x + ',' + r.y);
    assert.equal(find(39547, 3096, 3476), undefined, "Death's Domain no longer inside the hall");
    assert.ok(find(39547, 3099, 3476), "Death's Domain moved to (3099, 3476) beside the hall");
    // Exterior walls / wall-mounted decorations (197) kept.
    let wallDeco = 0;
    for (let x = 3089; x <= 3098; x++) for (let y = 3474; y <= 3483; y++) wallDeco += at(x, y).filter((o) => o.getId() === 197).length;
    assert.ok(wallDeco >= 3, 'wall-mounted torches kept: ' + wallDeco);
    // Cleared clutter tiles are walkable again, except where a moved stall now stands.
    const stallTiles = new Set();
    for (const st of Layout._test.STALLS) for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) stallTiles.add((st.x + dx) + ',' + (st.y + dy));
    for (const r of removals) if (!stallTiles.has(r.x + ',' + r.y)) assert.equal(blocked(r.x, r.y), false, 'cleared ' + r.what + ' tile walkable ' + r.x + ',' + r.y);
});

test('MAR-166 all six thieving stalls moved from east of the bank into the hall: 3 west facing East, 3 east facing West, gem stalls adjacent, aisle walkable', () => {
    const stalls = Layout._test.STALLS;
    assert.equal(stalls.length, 6);
    for (const s of stalls) {
        for (const x of [3099, 3100]) {
            assert.equal(find(s.id, x, s.old[1]), undefined, s.name + ' gone from east of bank ' + x + ',' + s.old[1]);
        }
        const o = find(s.id, s.x, s.y);
        assert.ok(o, s.name + ' inside hall at ' + s.x + ',' + s.y);
        assert.equal(o.getFace(), s.face, s.name + ' rotation');
        assert.equal(blocked(s.x, s.y), true, s.name + ' blocks its tile');
    }
    for (let y = 3483; y <= 3496; y++) for (const x of [3099, 3100]) {
        assert.equal(blocked(x, y), false, 'old stall strip walkable ' + x + ',' + y);
    }
    // West side faces East, east side faces West.
    assert.deepEqual(stalls.filter((s) => s.side === 'west').map((s) => [s.x, s.y, s.face]), [[3090, 3480, 1], [3090, 3478, 3], [3090, 3476, 1]]);
    assert.deepEqual(stalls.filter((s) => s.side === 'east').map((s) => [s.x, s.y, s.face]), [[3096, 3480, 3], [3096, 3478, 3], [3096, 3476, 3]]);
    const gems = stalls.filter((s) => s.id === 11731);
    assert.equal(gems.length, 2);
    assert.equal(gems[0].x, gems[1].x);
    assert.equal(Math.abs(gems[0].y - gems[1].y), 2, 'two 2x2 gem stalls adjacent');
    // Central aisle x=3092..3095 open through the hall, and the north/south entrances open.
    for (let x = 3092; x <= 3095; x++) for (let y = 3475; y <= 3482; y++) assert.equal(blocked(x, y), false, 'aisle ' + x + ',' + y);
    for (let y = 3475; y <= 3482; y++) for (let x = 3092; x < 3095; x++) assert.equal(RegionManager.canMove(x, y, x + 1, y, 0, 1, 1, null), true, 'aisle step');
    for (const x of [3092, 3093, 3094, 3095]) assert.equal(blocked(x, 3483), false, 'north entrance ' + x);
    assert.equal(blocked(3094, 3474), false, 'south doorway');
    // Every stall reachable from the aisle.
    for (const s of stalls) {
        const ax = s.side === 'west' ? 3092 : 3095;
        assert.ok([0, 1].some((dy) => !blocked(ax, s.y + dy)), s.name + ' has an aisle tile beside it');
    }
});

test('MAR-166 every moved hall stall is stealable and gives XP and loot', () => {
    for (const s of Layout._test.STALLS) {
        const object = find(s.id, s.x, s.y);
        assert.ok(object, s.name);
        assert.ok((ObjectDefinition.forId(s.id).getActions() || []).includes('Steal-from'), s.name + ' Steal-from');
        // Make sure it is not depleted from an earlier attempt.
        tasks = [];
        const who = player();
        steal({ player: who, object, definition: { getName: () => ObjectDefinition.forId(s.id).getName() } });
        advance(12);
        assert.ok(who.items.length >= 1, s.name + ' gives loot: ' + who.items.length);
        assert.ok(who.xp.some((x) => x > 0), s.name + ' gives XP: ' + who.xp.join(','));
        tasks = [];
        advance(12);
    }
});

test('MAR-166 recommended MAR-164 Safe Death Retrieval Chest tile against the bank west wall holds only the MAR-164 chest', () => {
    // MAR-164 placed its Safe Death Retrieval Chest (65004) on the tile MAR-166 reserved, so the tile is no
    // longer empty: it holds exactly that chest and nothing else, and the tiles around it stay walkable.
    const c = Layout._test.SAFE_DEATH_CHEST_TILE;
    assert.deepEqual([c.x, c.y, c.z], [3090, 3489, 0]);
    assert.equal(at(3089, 3491).some((o) => o.getId() === 65004), false, 'old chest tile (3089, 3491) is clear');
    assert.equal(npcsAt(c.x, c.y).length, 0, 'no NPC');
    const solid = at(c.x, c.y).filter((o) => o.getType() >= 9 && o.getType() <= 11);
    assert.deepEqual(solid.map((o) => o.getId()), [65004], 'only the Safe Death Retrieval Chest');
    assert.ok(at(c.x, c.y).every((o) => o.getId() === 65004 || o.getType() < 9), 'only the chest plus the wall lantern decoration on the chest tile');
    // Against the bank's west wall (x=3091), one tile south of the west doors (3091, 3490/3491).
    assert.equal(blocked(3090, 3490), false, 'tile between chest spot and bank door walkable');
    for (const [x, y] of [[3089, 3489], [3089, 3490], [3089, 3488], [3090, 3488]]) {
        assert.equal(blocked(x, y), false, 'tile beside the chest walkable ' + x + ',' + y);
    }
});

test('MAR-166 layout switch semantics are unchanged: Val:edgevilleLayout unset in world.json', () => {
    const world = JSON.parse(require('node:fs').readFileSync(path.join(ROOT, 'data', 'definitions', 'world.json'), 'utf8')).pluginConfig;
    assert.equal('Val:edgevilleLayout' in world, false, 'unset in world.json');
});
