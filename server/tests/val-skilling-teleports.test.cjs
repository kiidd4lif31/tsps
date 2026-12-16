// Val's server: every Skilling-tab spot from the home hub lands on an open tile beside what it is for.
// Run after yarn build: node --test tests/val-skilling-teleports.test.cjs
process.env.DISABLE_PLAYER_BOTS = '1';
const assert = require('node:assert/strict');
const path = require('node:path');
const { before, test } = require('node:test');
require('../dist/Server').Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');
let core, Data;
before(async () => {
    await CachePipeline.initialize(path.resolve(__dirname, '..'));
    core = PluginManager.getCoreApi();
    core.RegionManager.init();
    require('../plugins/skills/farming/Core.Farming').init({ core });
    Data = require('../plugins/skills/farming/Data.Farming');
    Data.initializeFarmingData();
});
const R = 14;
// What has to be within R tiles: an object name, an NPC name or a Farming patch type.
const NEEDS = {
    'skilling-draynor-willows': { object: /^Willow tree$/ },
    'skilling-seers-village-maples': { object: /^Maple tree$/ },
    'skilling-seers-village-yews': { object: /^Yew tree$/ },
    'skilling-varrock-east-mine': { object: /^(Copper|Tin|Iron) rocks$/ },
    'skilling-varrock-west-mine': { object: /^(Clay|Silver|Tin|Iron) rocks$/ },
    'skilling-al-kharid-mine': { object: /^(Mithril|Adamantite|Coal) rocks$/ },
    'skilling-varrock-west-anvils': { object: /^Anvil$/ },
    'skilling-draynor-village-fishing': { npc: /^Fishing spot$/ },
    'skilling-barbarian-village-fishing': { npc: /Fishing spot$/ },
    'skilling-catherby-fishing': { npc: /^Fishing spot$/ },
    'skilling-piscatoris-fishing': { npc: /^Fishing spot$/ },
    'skilling-hosidius-kitchen': { object: /^Clay oven$/ },
    'skilling-ardougne-market': { object: /stall$/i },
    'skilling-hosidius-fruit-stalls': { object: /^Fruit Stall$/ },
    'skilling-draynor-market': { npc: /^Master Farmer$/ },
    'skilling-falconry-piscatoris': { npc: /^Matthias$/ },
    'skilling-catherby-patches': { patch: 'HERB' },
    'skilling-falador-patches': { patch: 'HERB' },
    'skilling-ardougne-patches': { patch: 'HERB' },
    'skilling-hosidius-patches': { patch: 'HERB' },
    'skilling-morytania-patches': { patch: 'HERB' },
    'skilling-tithe-farm': { npc: /^Farmer Gricoller$/ },
    'skilling-ourania-altar': { object: /^Ladder$/ },
    'skilling-air-altar': { objectId: 34813 },
};
test('the 24 hub skilling teleports land on open tiles next to their resource', () => {
    const spots = require('../plugins/interface/data/teleports.json').destinations.filter(d => d.key.startsWith('skilling-'));
    const npcs = require('../data/definitions/npc-spawns.json').concat(require('../data/definitions/npc-spawns-custom.json'));
    assert.equal(spots.length, 24);
    for (const d of spots) {
        const need = NEEDS[d.key];
        assert.ok(need, d.key + ' has an expectation');
        const [x, y, z] = d.tile;
        core.RegionManager.loadMapFiles(x, y);
        assert.equal(core.RegionManager.blocked(new core.Location(x, y, z), null), false, d.key + ' lands on a walkable tile');
        assert.equal(core.RegionManager.isWater(new core.Location(x, y, z)), false, d.key + ' is not water');
        assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => core.RegionManager.canMove(x, y, x + dx, y + dy, z, 1, 1, null)), d.key + ' can walk off the tile');
        let found = false;
        if (need.npc) found = npcs.some(s => need.npc.test(s.name) && Math.abs(s.x - x) <= R && Math.abs(s.y - y) <= R && (s.level ?? 0) === z);
        else if (need.patch) found = Data.CACHE.patches.some(p => p.type === need.patch && p.z === z && Math.abs(p.x - x) <= R && Math.abs(p.y - y) <= R);
        else for (let dx = -R; dx <= R && !found; dx++) for (let dy = -R; dy <= R && !found; dy++) {
            for (const o of core.MapObjects.getObjectsAt(new core.Location(x + dx, y + dy, z), null) ?? []) {
                if (need.objectId ? o.getId() === need.objectId : need.object.test(core.ObjectDefinition.forId(o.getId())?.getName?.() ?? '')) found = true;
            }
        }
        assert.ok(found, d.key + ' is within ' + R + ' tiles of its resource');
    }
});
