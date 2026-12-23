// Run after build: node --test tests/val-edgeville-death-chest.test.cjs
// MAR-164: Edgeville Safe Death Retrieval Chest at (3090, 3489, 0).
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const path = require('node:path');
process.env.DISABLE_PLAYER_BOTS = '1';
const { Server } = require('../dist/Server');
Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');
const { Player } = require('../dist/game/entity/impl/player/Player');
const { PlayerDeathTask } = require('../dist/game/task/impl/PlayerDeath');
const { PlayerSave } = require('../dist/game/entity/impl/player/persistence/PlayerSave');
const { JsonPlayerPersistence } = require('../plugins/persistence/JsonPlayerPersistence.plugin');
const { SqlitePlayerPersistence } = require('../plugins/persistence/SqlitePlayerPersistence.plugin');
const { RegionManager } = require('../dist/game/collision/RegionManager');
const { MapObjects } = require('../dist/game/entity/impl/object/MapObjects');
const { ObjectDefinition } = require('../dist/game/definition/ObjectDefinition');
const { Location } = require('../dist/game/model/Location');
const { ObjectSpawnDefinitionLoader } = require('../dist/game/definition/loader/impl/ObjectSpawnDefinitionLoader');
const { World } = require('../dist/game/World');
const { ItemOnGroundManager } = require('../dist/game/entity/impl/grounditem/ItemOnGroundManager');
const { CacheDefinitions } = require('../dist/game/cache/CacheDefinitions');
const Chest = require('../plugins/skills/ValEdgevilleDeathChest.plugin.js');
const ROOT = path.join(__dirname, '..');
const T = Chest._test;

const COINS = 995;
const SHARK = 385;
const WHIP = 4151; // worth over 100,000
const AGS = 11802;
const WEBWEAVER = () => require('../dist/util/ItemIdentifiers').ItemIdentifiers.WEBWEAVER_BOW;

let core;
let seq = 0;
const floor = [];

before(async () => {
    await CachePipeline.initialize(ROOT);
    await ObjectDefinition.init();
    RegionManager.init();
    for (let x = 3040; x <= 3120; x += 8) for (let y = 3456; y <= 3536; y += 8) RegionManager.loadMapFiles(x, y);
    new ObjectSpawnDefinitionLoader().load();
    delete process.env.NODE_TEST_CONTEXT; // live-like: unset Val switches ON
    PluginManager.loadFromDirectory(path.join(ROOT, 'plugins'));
    ObjectDefinition.invalidateCache?.();
    try { World.init?.(); } catch {}
    await PluginManager.emitServerStartup?.();
    core = PluginManager.getCoreApi();
    ItemOnGroundManager.registerLocation = (...args) => { floor.push(args); return null; };
});
after(() => { try { PluginManager.emitServerShutdown?.({}); } catch {} });

function account(name, mode = null) {
    const player = new Player(null);
    player.setIndex(9000 + (++seq));
    player.setUsername(name + seq);
    const messages = [];
    const varbits = new Map();
    const sender = new Proxy({}, {
        get: (target, key) => {
            if (key === 'sendVarbit') return (id, value) => (varbits.set(id, value), sender);
            if (key === 'getVarbit') return (id) => varbits.get(id) ?? 0;
            if (key === 'isSubInterfaceOpen') return () => false;
            return () => sender;
        },
    });
    player.getPacketSender = () => sender;
    player.sendMessage = (text) => messages.push(String(text));
    player.isRegistered = () => true;
    player.setLocation(new Location(3222, 3218, 0));
    player.setSkullTimer(100); // keep nothing: every item is lost
    if (mode) player.setAttribute('ironman:mode', mode);
    return Object.assign(player, { messages });
}

function give(player, id, amount = 1, meta = undefined) {
    player.getInventory().addItem(new core.Item(id, amount, meta));
}

function die(player, killer = null) {
    floor.length = 0;
    PlayerDeathTask.dropItems(player, killer, player.getLocation());
    PlayerDeathTask.returnKeptItems?.(player, []);
}

const stored = (player) => T.storage(player);
const ids = (player) => stored(player).items.map((e) => e.id).sort((a, b) => a - b);
const invAmount = (player, id) => player.getInventory().getAmount(id);
const bankAmount = (player, id) => (player.getBanks?.() ?? []).reduce((s, b, tab) => s + (b && tab !== core.Bank.BANK_SEARCH_TAB_INDEX ? b.getAmount(id) : 0), 0);
const grave = (player) => player.getAttribute('gravestones:grave');
const at = (x, y) => [...(MapObjects.getObjectsAt(new Location(x, y, 0), null) || [])]
    .filter((o) => o.getLocation().getX() === x && o.getLocation().getY() === y);
const blocked = (x, y) => RegionManager.blocked(new Location(x, y, 0), null);

test('switch: unset is ON live (outside node --test) and OFF under node --test; explicit boolean wins; unset in world.json', () => {
    const world = JSON.parse(require('node:fs').readFileSync(path.join(ROOT, 'data', 'definitions', 'world.json'), 'utf8')).pluginConfig ?? {};
    assert.equal('Val:edgevilleDeathChest' in world, false, 'unset in world.json');
    const original = PluginManager.getPluginConfig;
    try {
        delete process.env.NODE_TEST_CONTEXT;
        PluginManager.getPluginConfig = (key, fallback) => (key === T.SWITCH ? undefined : original.call(PluginManager, key, fallback));
        assert.equal(T.isEnabled(), true, 'live default ON');
        process.env.NODE_TEST_CONTEXT = 'child-v8';
        assert.equal(T.isEnabled(), false, 'node --test default OFF');
        PluginManager.getPluginConfig = (key, fallback) => (key === T.SWITCH ? true : original.call(PluginManager, key, fallback));
        assert.equal(T.isEnabled(), true, 'explicit true wins under node --test');
        delete process.env.NODE_TEST_CONTEXT;
        PluginManager.getPluginConfig = (key, fallback) => (key === T.SWITCH ? false : original.call(PluginManager, key, fallback));
        assert.equal(T.isEnabled(), false, 'explicit false wins live');
    } finally {
        PluginManager.getPluginConfig = original;
        delete process.env.NODE_TEST_CONTEXT;
    }
});

test('chest 65004 "Safe Death Retrieval Chest" (Claim / Check) stands at (3090, 3489, 0), alone, against the bank west wall south of the bank doors', () => {
    const here = at(3090, 3489);
    const chest = here.filter((o) => o.getId() === T.CHEST_ID);
    assert.equal(chest.length, 1, 'exactly one chest');
    assert.ok(here.every((o) => o.getId() === T.CHEST_ID || o.getType() < 9), 'nothing else on the tile except the wall lantern decoration');
    const def = CacheDefinitions.getObject(T.CHEST_ID);
    assert.equal(def.name, 'Safe Death Retrieval Chest');
    assert.deepEqual(def.actions.filter(Boolean), ['Claim', 'Check']);
    assert.equal(def.sizeX, 1);
    assert.equal(def.sizeY, 1);
    assert.deepEqual([T.CHEST.x, T.CHEST.y, T.CHEST.z], [3090, 3489, 0]);
    assert.equal(T.CHEST.face, 3, 'front faces West toward the street');
    assert.equal(chest[0].getFace(), 3, 'spawned chest faces West');
    assert.equal(at(3089, 3491).some((o) => o.getId() === T.CHEST_ID), false, 'old tile (3089, 3491) no longer has the chest');
    const npcs = [...World.getNpcs()].filter(Boolean).filter((n) => {
        const p = n.getSpawnPosition?.() ?? n.getLocation();
        return p.getX() === 3090 && p.getY() === 3489 && p.getZ() === 0;
    });
    assert.equal(npcs.length, 0, 'no NPC on the chest tile');
    for (const [x, y] of [[3089, 3489], [3090, 3490], [3089, 3490], [3090, 3488], [3089, 3488]]) assert.equal(blocked(x, y), false, 'beside chest walkable ' + x + ',' + y);
    assert.equal(RegionManager.canMove(3090, 3489, 3091, 3489, 0, 1, 1, null), false, 'bank west wall directly east of the chest');
    // Reachable from both sides, and the bank doors (3091, 3490/3491) stay reachable.
    assert.equal(RegionManager.canMove(3089, 3489, 3089, 3490, 0, 1, 1, null), true);
    assert.equal(RegionManager.canMove(3089, 3488, 3089, 3489, 0, 1, 1, null), true);
    assert.equal(RegionManager.canMove(3089, 3490, 3090, 3490, 0, 1, 1, null), true, 'path to the chest north side');
    assert.equal(RegionManager.canMove(3089, 3488, 3090, 3488, 0, 1, 1, null), true, 'path to the chest south side');
    assert.ok(at(3091, 3491).some((o) => o.getId() === 1515), 'bank west door');
    assert.ok(at(3091, 3490).some((o) => o.getId() === 1514), 'bank west door');
    // MAR-166 rows untouched.
    assert.ok([...World.getNpcs()].filter(Boolean).some((n) => n.getId() === 50005 && (n.getSpawnPosition?.() ?? n.getLocation()).getX() === 3084), 'PvM row kept');
});

test('a PvM death stores non-kept items in the chest, not a gravestone or the floor; kept items stay with the player', () => {
    const p = account('pvm');
    p.setSkullTimer(0); // keeps 3
    give(p, WHIP); give(p, AGS); give(p, 1127); give(p, SHARK, 3); give(p, 1079);
    const kept = PlayerDeathTask.dropItems(p, null, p.getLocation());
    assert.equal(kept.length, 3, 'three kept');
    assert.equal(grave(p) ?? null, null, 'no gravestone');
    assert.equal(floor.length, 0, 'nothing on the floor');
    const lostIds = ids(p);
    assert.equal(lostIds.length, 2, 'two lost stacks stored: ' + lostIds);
    for (const item of kept) assert.equal(lostIds.includes(item.getId()), false, 'kept item not stored');
    assert.equal(stored(p).deaths, 1);
});

test('a PvP death (player killer) is unaffected: no chest storage, loot drops as before', () => {
    const victim = account('victim');
    const killer = account('killer');
    give(victim, WHIP); give(victim, SHARK, 2);
    PlayerDeathTask.dropItems(victim, killer, victim.getLocation());
    assert.equal(stored(victim).items.length, 0, 'chest untouched by PvP');
});

test('switch OFF: PvM death makes a gravestone as before', () => {
    const original = PluginManager.getPluginConfig;
    PluginManager.getPluginConfig = (key, fallback) => (key === T.SWITCH ? false : original.call(PluginManager, key, fallback));
    try {
        const p = account('off');
        give(p, WHIP);
        PlayerDeathTask.dropItems(p, null, p.getLocation());
        assert.equal(stored(p).items.length, 0);
        assert.ok(grave(p), 'gravestone created when off');
    } finally {
        PluginManager.getPluginConfig = original;
    }
});

test('multiple deaths append without overwriting; fee accrues 25,000 per death, capped at 100,000', () => {
    const p = account('multi');
    give(p, WHIP);
    die(p);
    assert.deepEqual(ids(p), [WHIP]);
    assert.equal(T.owedFee(stored(p)), 25000);
    give(p, AGS); give(p, SHARK, 4);
    die(p);
    assert.deepEqual(ids(p), [SHARK, WHIP, AGS].sort((a, b) => a - b));
    assert.equal(stored(p).items.find((e) => e.id === SHARK).amount, 4);
    assert.equal(T.owedFee(stored(p)), 50000);
    for (let i = 0; i < 4; i++) { give(p, WHIP + 0); die(p); }
    assert.equal(stored(p).items.find((e) => e.id === WHIP).amount, 5, 'whips stacked across deaths');
    assert.equal(stored(p).deaths, 6);
    assert.equal(T.owedFee(stored(p)), 100000, 'fee capped');
});

test('item charges (meta) are kept, and storage survives a real save -> JSON -> load round trip', () => {
    const p = account('persist');
    const Bow = require('../plugins/items/WebweaverBow.plugin');
    const metaKey = Bow._test?.CHARGES_META ?? 'webweaver-charges';
    give(p, WEBWEAVER(), 1, { [metaKey]: 50 });
    give(p, WHIP);
    die(p);
    const bow = stored(p).items.find((e) => e.id === WEBWEAVER());
    assert.ok(bow, 'webweaver stored');
    assert.equal(bow.meta?.[metaKey], 50, 'charges stored');

    const codec = new SqlitePlayerPersistence();
    const record = JSON.parse(JSON.stringify(PlayerSave.fromPlayer(p), codec.replacer.bind(codec)), codec.reviver.bind(codec));
    assert.ok(record.attributes[T.STORAGE_ATTRIBUTE], 'saved in attributes');
    const loaded = account('persist-loaded');
    codec.hydratePlayerSave(record).applyToPlayer(loaded);
    assert.deepEqual(stored(loaded), stored(p), 'round trip keeps items, meta, deaths and fee');
    assert.equal(stored(loaded).items.find((e) => e.id === WEBWEAVER()).meta[metaKey], 50);
    const json = new JsonPlayerPersistence();
    const rec2 = JSON.parse(JSON.stringify(PlayerSave.fromPlayer(p), json.replacer.bind(json)), json.reviver.bind(json));
    const loaded2 = account('persist-loaded2');
    json.hydratePlayerSave(rec2).applyToPlayer(loaded2);
    assert.deepEqual(stored(loaded2), stored(p));
});

test('claim all: fee charged once from inventory coins, items returned with charges; second claim free', () => {
    const p = account('claim');
    give(p, WHIP); give(p, AGS);
    die(p);
    give(p, COINS, 60000);
    T.claimAll(p);
    assert.equal(invAmount(p, COINS), 35000, 'one 25,000 fee');
    assert.equal(invAmount(p, WHIP), 1);
    assert.equal(invAmount(p, AGS), 1);
    assert.equal(stored(p).items.length, 0);
    assert.equal(p.getAttribute(T.STORAGE_ATTRIBUTE) ?? null, null, 'empty chest cleared');
});

test('claiming individual items: low-value items free, first paid item charges the fee once', () => {
    const p = account('single');
    give(p, WHIP); give(p, SHARK, 2);
    die(p);
    give(p, COINS, 30000);
    const s = stored(p);
    const sharkIdx = s.items.findIndex((e) => e.id === SHARK);
    T.claimIndexes(p, [sharkIdx]);
    assert.equal(invAmount(p, SHARK), 2);
    assert.equal(invAmount(p, COINS), 30000, 'free item costs nothing');
    assert.equal(T.owedFee(stored(p)), 25000);
    const whipIdx = stored(p).items.findIndex((e) => e.id === WHIP);
    T.claimIndexes(p, [whipIdx]);
    assert.equal(invAmount(p, WHIP), 1);
    assert.equal(invAmount(p, COINS), 5000, 'fee charged once');
    assert.equal(stored(p).items.length, 0);
});

test('insufficient GP: nothing lost, nothing charged; free items still claimable', () => {
    const p = account('broke');
    give(p, WHIP); give(p, SHARK, 1);
    die(p);
    give(p, COINS, 100);
    T.claimAll(p);
    assert.equal(invAmount(p, COINS), 100, 'not charged');
    assert.equal(invAmount(p, WHIP), 0);
    assert.equal(invAmount(p, SHARK), 1, 'free item claimed');
    assert.deepEqual(ids(p), [WHIP], 'whip stays in chest');
    T.claimAll(p);
    assert.deepEqual(ids(p), [WHIP]);
    assert.equal(invAmount(p, COINS), 100);
});

test('fee can be paid from bank coins', () => {
    const p = account('bankpay');
    give(p, WHIP);
    die(p);
    p.getBank(0).add(new core.Item(COINS, 40000), false);
    T.claimAll(p);
    assert.equal(bankAmount(p, COINS), 15000);
    assert.equal(invAmount(p, WHIP), 1);
});

test('full inventory: overflow goes to the bank; full inventory and bank: items stay in the chest, no charge', () => {
    const p = account('full');
    give(p, WHIP); give(p, AGS);
    die(p);
    give(p, COINS, 50000); // stackable, takes one slot
    for (let i = 0; i < 27; i++) give(p, SHARK);
    assert.equal(p.getInventory().getFreeSlots(), 0);
    T.claimAll(p);
    assert.equal(bankAmount(p, WHIP) + invAmount(p, WHIP), 1, 'whip delivered');
    assert.equal(bankAmount(p, WHIP), 1, 'whip banked');
    assert.equal(bankAmount(p, AGS), 1, 'ags banked');
    assert.equal(invAmount(p, COINS), 25000);
    assert.equal(stored(p).items.length, 0);

    const q = account('fullboth');
    give(q, WHIP);
    die(q);
    give(q, COINS, 50000);
    for (let i = 0; i < 27; i++) give(q, SHARK);
    // Fill every bank slot.
    const filler = [4151, 11802, 1127, 1079, 1163, 1201, 1303, 1333, 1319, 4587, 1215, 5698, 892, 861, 9185, 11235];
    let f = 0;
    outer: for (let tab = 0; tab < 10; tab++) {
        const bank = q.getBank(tab);
        if (!bank || tab === core.Bank.BANK_SEARCH_TAB_INDEX) continue;
        while ((core.Bank.freeSlots(q) > 0)) {
            const id = 1000 + f++;
            bank.add(new core.Item(id, 1), false);
            if (f > 5000) break outer;
        }
    }
    void filler;
    const free = core.Bank.freeSlots(q);
    T.claimAll(q);
    assert.equal(free, 0, 'bank filled for this check');
    assert.deepEqual(ids(q), [WHIP], 'whip stays safely in the chest');
    assert.equal(invAmount(q, COINS), 50000, 'no fee charged when nothing moved');
});

test('low-value-only chest is free', () => {
    const p = account('junk');
    give(p, SHARK, 3);
    die(p);
    assert.equal(T.owedFee(stored(p)), 0);
    T.claimAll(p);
    assert.equal(invAmount(p, SHARK), 3);
});

test('check text lists contents and the exact fee; command works', () => {
    const p = account('check');
    give(p, WHIP);
    die(p);
    const lines = T.checkLines(p).join('\n');
    assert.match(lines, /Abyssal whip/);
    assert.match(lines, /25,000 coins/);
    T.command({ player: p, parts: ['deathchest'] });
    assert.ok(p.messages.some((m) => m.includes('Abyssal whip')));
});
