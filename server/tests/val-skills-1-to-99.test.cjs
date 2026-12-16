// Val's server: every skill reaches 99, and combat pays its XP to the style's skills.
// Run after yarn build: node --test tests/val-skills-1-to-99.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Server } = require('../dist/Server');
Server.installProductionPathResolver();
const { PluginManager } = require('../dist/plugins/PluginManager');
const { Player } = require('../dist/game/entity/impl/player/Player');
const core = PluginManager.getCoreApi();
const { Skill } = core;
const NAMES = ['ATTACK', 'STRENGTH', 'DEFENCE', 'HITPOINTS', 'RANGED', 'PRAYER', 'MAGIC', 'COOKING', 'WOODCUTTING', 'FLETCHING',
    'FISHING', 'FIREMAKING', 'CRAFTING', 'SMITHING', 'MINING', 'HERBLORE', 'AGILITY', 'THIEVING', 'SLAYER', 'FARMING',
    'RUNECRAFTING', 'HUNTER', 'CONSTRUCTION', 'SAILING'];

test('all 24 skills exist, and 13,034,431 XP is level 99 in each', () => {
    assert.equal(core.SkillManager.getExperienceForLevel(99), 13034431);
    for (const name of NAMES) {
        const skill = Skill[name];
        assert.ok(skill, name + ' exists');
        const player = new Player(null), sender = new Proxy({}, { get: () => () => sender });
        player.getPacketSender = () => sender; player.sendMessage = () => {};
        const skills = player.getSkillManager();
        skills.setMaxLevel(skill, 1, false).setCurrentLevel(skill, 1, false).setExperience(skill, 0, false);
        let last = 1, levelUps = 0;
        // Plain (unmultiplied) XP in chunks, as actions pay it.
        for (let total = 0; total < 13034431; total += 25000) {
            skills.addExperience(skill, 25000, false);
            const level = skills.getMaxLevel(skill);
            assert.ok(level >= last, name + ' never loses levels');
            if (level > last) levelUps++;
            last = level;
        }
        assert.equal(skills.getMaxLevel(skill), 99, name);
        assert.ok(levelUps > 20, name + ' levels up along the way');
        skills.addExperience(skill, 200000000, false);
        assert.equal(skills.getMaxLevel(skill), 99, name + ' caps at 99');
        assert.ok(skills.getExperience(skill) <= 200000000, name + ' caps at 200m XP');
    }
});

function hitFor(skills, type, damage = 10) {
    return { getTotalDamage: () => damage, getSkills: () => skills.map(s => s.getIndex()), getCombatType: () => type, getTarget: () => ({ isNpc: () => false }), isAccurate: () => true, getCombatMethod: () => null };
}
function paid(t, hit) {
    const given = new Map();
    const player = { getCombat: () => ({ getCastSpell: () => ({}), getPreviousCast: () => null }), getSkillManager: () => ({ addExperience: (skill, xp) => given.set(skill, (given.get(skill) ?? 0) + xp) }) };
    t.mock.method(PluginManager, 'emitCustomEvent', () => {});
    core.CombatFactory.rewardExp(player, hit);
    return given;
}
for (const [label, skills, type] of [
    ['Attack (accurate)', [Skill.ATTACK], core.CombatType.MELEE],
    ['Strength (aggressive)', [Skill.STRENGTH], core.CombatType.MELEE],
    ['Defence (defensive)', [Skill.DEFENCE], core.CombatType.MELEE],
    ['Ranged', [Skill.RANGED], core.CombatType.RANGED],
]) test(label + ' earns 4 XP a damage and Hitpoints 1.33', t => {
    const given = paid(t, hitFor(skills, type));
    assert.ok(Math.abs((given.get(skills[0]) ?? 0) - 40) < 1e-6, label + ' ' + given.get(skills[0]));
    assert.ok(Math.abs((given.get(Skill.HITPOINTS) ?? 0) - 13.3) < 0.1, 'HP ' + given.get(Skill.HITPOINTS));
});
test('controlled melee splits XP between Attack, Strength and Defence', t => {
    const given = paid(t, hitFor([Skill.ATTACK, Skill.STRENGTH, Skill.DEFENCE], core.CombatType.MELEE));
    for (const s of [Skill.ATTACK, Skill.STRENGTH, Skill.DEFENCE]) assert.ok(Math.abs(given.get(s) - 13.3) < 0.1, String(given.get(s)));
});
test('long-range Ranged and defensive Magic split XP with Defence', t => {
    const ranged = paid(t, hitFor([Skill.RANGED, Skill.DEFENCE], core.CombatType.RANGED));
    assert.ok(Math.abs(ranged.get(Skill.RANGED) - 20) < 0.1 && Math.abs(ranged.get(Skill.DEFENCE) - 20) < 0.1, JSON.stringify([...ranged]));
});
test('Magic hits earn 2 XP a damage on top of the spell base XP, and Hitpoints 1.33', t => {
    const given = paid(t, hitFor([Skill.MAGIC], core.CombatType.MAGIC));
    assert.ok(Math.abs(given.get(Skill.MAGIC) - 20) < 1e-6, String(given.get(Skill.MAGIC)));
    assert.ok(Math.abs(given.get(Skill.HITPOINTS) - 13.3) < 0.1);
});
