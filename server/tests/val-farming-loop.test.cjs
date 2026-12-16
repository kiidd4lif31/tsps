// Val's server: the main Farming loop end to end at a real patch (plant, grow, harvest/check, XP and level-ups).
// Run after yarn build: node --test tests/val-farming-loop.test.cjs
const assert = require('node:assert/strict');
const { before, test } = require('node:test');
require('../dist/Server').Server.installProductionPathResolver();
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');
const { Player } = require('../dist/game/entity/impl/player/Player');
let core, Data, Patches, hooks;
before(async () => {
    await CachePipeline.initialize(require('node:path').resolve(__dirname, '..'));
    core = PluginManager.getCoreApi();
    require('../plugins/skills/farming/Core.Farming').init({ core });
    Data = require('../plugins/skills/farming/Data.Farming');
    Patches = require('../plugins/skills/farming/Patches.Farming');
    Data.initializeFarmingData();
    hooks = {};
    Patches.attach(new Proxy({}, { get: (_, name) => (...args) => {
        if (['onObjectInteraction', 'onItemOnObject'].includes(name)) hooks[name] = args[0];
    } }));
});
const ticks = (n) => { for (let i = 0; i < n; i++) Patches.tick(); };
const HOUR = 3600 * 1000;
function fixture(t, patch, level, items) {
    const player = new Player(null), said = [];
    const sender = new Proxy({}, { get: (_, name) => name === 'sendTypedMessage' ? (_t, text) => { said.push(text); return sender; } : () => sender });
    player.getPacketSender = () => sender; player.sendMessage = text => said.push(text);
    player.performAnimation = () => {}; player.busy = () => false; player.getClickDelay().elapsedTime = () => true;
    const skills = player.getSkillManager();
    skills.setMaxLevel(core.Skill.FARMING, level, false).setCurrentLevel(core.Skill.FARMING, level, false);
    skills.setExperience(core.Skill.FARMING, core.SkillManager.getExperienceForLevel(level), false);
    t.mock.method(core.MapObjects, 'get', () => null);
    player.moveTo(new core.Location(patch.x, patch.y, patch.z));
    for (const [name, count = 1] of items) player.getInventory().add(new core.Item(Data.itemId(name), count), false);
    const state = Patches.stateFor(player, patch);
    const event = extra => ({ player, object: { getId: () => patch.id }, location: { x: patch.x, y: patch.y, z: patch.z }, clickType: 1, ...extra });
    const use = name => hooks.onItemOnObject(event({ itemId: Data.itemId(name), itemSlot: player.getInventory().getSlotForItemId(Data.itemId(name)) }));
    const click = option => {
        t.mock.method(core.ObjectDefinition, 'forPlayer', () => ({ getInteractions: () => [option], getName: () => 'Patch' }));
        hooks.onObjectInteraction(event());
    };
    // Disease never rolls here; Date.now jumps forward to grow the crop.
    const grow = hours => { t.mock.method(Math, 'random', () => 0.999); Patches.advanceFarm(player, Date.now() + hours * HOUR); };
    const xp = () => skills.getExperience(core.Skill.FARMING);
    return { player, state: () => Patches.stateFor(player, patch), said, use, click, grow, xp, skills, weeds: state.weeds };
}
const patchOf = type => Data.CACHE.patches.find(p => p.type === type && p.x === 3058) ?? Data.CACHE.patches.find(p => p.type === type);
const count = (f, name) => f.player.getInventory().getAmount(Data.itemId(name)) + f.player.getInventory().getAmount(Data.itemId(name) + 1);

test('weeds are raked off a fresh patch for Farming XP', t => {
    const f = fixture(t, patchOf('ALLOTMENT'), 1, [['Rake']]);
    assert.ok(f.weeds > 0, 'a fresh patch starts weedy');
    const before = f.xp();
    f.click('Rake');
    ticks(40);
    assert.equal(f.state().weeds, 0);
    assert.ok(count(f, 'Weeds') > 0);
    assert.ok(f.xp() > before, 'raking gives XP');
});

for (const [type, level, seed, n, produce, option] of [
    ['ALLOTMENT', 1, 'Potato seed', 3, 'Potato', 'Harvest'],
    ['HERB', 9, 'Guam seed', 1, 'Grimy guam leaf', 'Pick'],
    ['ALLOTMENT', 61, 'Snape grass seed', 3, 'Snape grass', 'Harvest'],
    ['HERB', 32, 'Ranarr seed', 1, 'Grimy ranarr weed', 'Pick'],
]) test(type + ': ' + seed + ' planted at ' + level + ' grows and is picked for produce and XP', t => {
    const patch = patchOf(type);
    const f = fixture(t, patch, level, [['Seed dibber'], ['Spade'], [seed, n]]);
    f.state().weeds = 0;
    const crop = Data.SEEDS.get(Data.itemId(seed));
    f.use(seed); ticks(3);
    assert.equal(f.state().crop, crop.key, f.said.join(' | '));
    f.grow(24);
    assert.equal(f.state().status, 'grown');
    const before = f.xp();
    f.click(option);
    ticks(200);
    assert.ok(count(f, produce) >= 3, produce + ' picked: ' + count(f, produce) + ' ' + f.said.join(' | ') + JSON.stringify(f.state()));
    assert.equal(f.state().crop, undefined, 'the patch empties once the lives run out');
    assert.ok(f.xp() - before >= crop.harvest * 3, 'harvest XP');
});

for (const [type, level, sapling, check, option, produce] of [
    ['TREE', 15, 'Oak sapling', 'OAK', null, null],
    ['TREE', 60, 'Yew sapling', 'YEW', null, null],
    ['FRUIT_TREE', 27, 'Apple sapling', 'APPLE', 'Pick-apple', 'Cooking apple'],
    ['FRUIT_TREE', 81, 'Palm sapling', 'PALM', 'Pick-coconut', 'Coconut'],
]) test(type + ': ' + sapling + ' grows, is health-checked for the big XP drop' + (option ? ' and picked' : ''), t => {
    const f = fixture(t, patchOf(type), level, [['Spade'], [sapling]]);
    f.state().weeds = 0;
    f.use(sapling); ticks(3);
    assert.equal(f.state().crop, check, f.said.join(' | '));
    assert.ok(count(f, 'Plant pot') >= 1, 'the pot comes back');
    f.grow(24 * 7);
    assert.equal(f.state().status, 'grown');
    const crop = Data.CROPS.get(check), before = f.xp();
    f.click('Check-health');
    assert.equal(f.state().checked, true);
    assert.ok(f.xp() - before >= crop.check, 'health-check XP ' + (f.xp() - before) + ' vs ' + crop.check);
    if (option) {
        f.click(option); ticks(60);
        assert.ok(count(f, produce) >= 1, produce + ' picked');
    }
});

test('Farming levels 1 to 99 from crops alone', t => {
    const f = fixture(t, patchOf('HERB'), 1, []);
    for (let i = 0; i < 40000 && f.skills.getMaxLevel(core.Skill.FARMING) < 99; i++) Patches.award(f.player, 1000, null);
    assert.equal(f.skills.getMaxLevel(core.Skill.FARMING), 99);
});
