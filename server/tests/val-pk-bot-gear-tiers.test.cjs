'use strict';

// PK bot gear by skill: Easy (novice) budget, Medium (standard) mid, Hard (veteran) strong,
// Elite top-end, with a small overlap between neighbouring tiers.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

require('./helpers/sdk-core.cjs');
const { CachePipeline } = require('../dist/game/cache/CachePipeline');
const { PluginManager } = require('../dist/plugins/PluginManager');

const PVP = path.join(__dirname, '..', 'plugins', 'bots', 'bot-scripts', 'pvp');
const Kits = require(path.join(PVP, 'PvpKits.BotScripts'));
const Assignment = require(path.join(PVP, 'PvpAssignment.BotScripts'));
const TierLoadouts = require(path.join(PVP, 'PvpTierLoadouts.BotScripts'));
const Hotspots = require(path.join(PVP, 'WildernessHotspotRegistry.BotScripts'));
const { getPvpProfile } = require(path.join(PVP, 'PvpProfileRegistry.BotScripts'));

let ready = null;
function load() {
  ready ??= (async () => {
    await CachePipeline.initialize(path.join(__dirname, '..'));
    PluginManager.loadFromDirectory(path.join(__dirname, '..', 'plugins'));
    PluginManager.emitServerStartup({});
  })();
  return ready;
}

const TIERS = ['novice', 'standard', 'veteran', 'elite'];
const OWN = { novice: 1, standard: 2, veteran: 3, elite: 4 };

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function draws(options, n = 4000, seed = 7) {
  const rng = seeded(seed);
  const saved = Math.random;
  Math.random = rng;
  const counts = new Map();
  try {
    for (let i = 0; i < n; i += 1) {
      const kit = Assignment.drawKit(options);
      counts.set(kit?.id ?? null, (counts.get(kit?.id ?? null) ?? 0) + 1);
    }
  } finally {
    Math.random = saved;
  }
  return counts;
}

function tierShare(counts, tiers) {
  let hit = 0;
  let total = 0;
  for (const [id, n] of counts) {
    total += n;
    if (tiers.includes(Kits.getKit(id)?.gearTier)) hit += n;
  }
  return hit / total;
}

test('every members kit names a gear tier 1-4; free-to-play kits fit every tier', async () => {
  await load();
  for (const kit of Kits.listKits()) {
    if (Kits.kitIsF2p(kit)) {
      assert.equal(kit.gearTier, undefined, kit.id + ' f2p kit has no gear tier');
      for (const id of TIERS) assert.equal(Kits.gearTierWeight(kit, getPvpProfile(id)), 1);
    } else {
      assert.ok([1, 2, 3, 4].includes(kit.gearTier), kit.id + ' needs gearTier 1-4');
    }
  }
  for (const t of [1, 2, 3, 4]) {
    assert.ok(Kits.listKits().filter((kit) => kit.gearTier === t).length >= 8, 'gear tier ' + t + ' has variety');
  }
});

test('gear tier weights: own tier full, neighbour small, two tiers away never', async () => {
  await load();
  const kit = (gearTier) => ({ gearTier });
  assert.equal(Kits.gearTierWeight(kit(1), getPvpProfile('easy')), 1);
  assert.equal(Kits.gearTierWeight(kit(2), getPvpProfile('novice')), Kits.gearTierWeight(kit(2), getPvpProfile('novice')));
  assert.ok(Kits.gearTierWeight(kit(2), getPvpProfile('novice')) > 0 && Kits.gearTierWeight(kit(2), getPvpProfile('novice')) < 0.2);
  assert.equal(Kits.gearTierWeight(kit(3), getPvpProfile('novice')), 0);
  assert.equal(Kits.gearTierWeight(kit(1), getPvpProfile('elite')), 0);
  assert.equal(Kits.gearTierWeight(kit(2), getPvpProfile('elite')), 0);
  assert.equal(Kits.gearTierWeight(kit(4), getPvpProfile('hard')), Kits.gearTierWeight(kit(3), getPvpProfile('elite')));
  assert.equal(Kits.gearTierWeight(kit(4), getPvpProfile('elite')), 1);
});

test('roaming draws follow skill: budget for Easy, mid for Medium, strong for Hard, top-end for Elite', async () => {
  await load();
  const share = {};
  for (const id of TIERS) {
    const counts = draws({ hotspotId: null, profile: getPvpProfile(id) });
    share[id] = [1, 2, 3, 4].map((t) => tierShare(counts, [t]));
    assert.ok(counts.size >= 10, id + ' roaming keeps variety, got ' + counts.size);
  }
  assert.ok(share.novice[0] > 0.8, 'Easy mostly budget ' + share.novice);
  assert.equal(share.novice[2] + share.novice[3], 0, 'Easy never strong or top-end');
  assert.ok(share.standard[1] > 0.8, 'Medium mostly mid ' + share.standard);
  assert.ok(share.veteran[2] > 0.7, 'Hard mostly strong ' + share.veteran);
  assert.equal(share.veteran[0], 0, 'Hard never budget');
  assert.ok(share.elite[3] > 0.7, 'Elite mostly top-end ' + share.elite);
  assert.equal(share.elite[0] + share.elite[1], 0, 'Elite never budget or mid');
  // Slight overlap with a neighbour, both ways.
  assert.ok(share.novice[1] > 0 && share.standard[0] > 0 && share.standard[2] > 0);
  assert.ok(share.veteran[1] > 0 && share.veteran[3] > 0 && share.elite[2] > 0);
  // Average gear tier rises with skill.
  const avg = (s) => s.reduce((sum, v, i) => sum + v * (i + 1), 0);
  for (let i = 1; i < TIERS.length; i += 1) assert.ok(avg(share[TIERS[i]]) > avg(share[TIERS[i - 1]]));
});

test('every hotspot, band and style still draws a kit for every tier it allows', async () => {
  await load();
  const spots = [null, ...Hotspots.listWildernessHotspots().map((h) => h.id)];
  for (const hotspotId of spots) {
    for (const style of [null, 'melee', 'range', 'hybrid']) {
      for (const id of TIERS) {
        const counts = draws({ hotspotId, style, profile: getPvpProfile(id) }, 200);
        assert.ok(!counts.has(null), `${hotspotId} ${style} ${id} drew no kit`);
      }
    }
  }
});

test('minimumProfileIds floors still apply and pinned kits are kept whatever the tier', async () => {
  await load();
  for (const id of ['novice', 'standard']) {
    const counts = draws({ hotspotId: null, profile: getPvpProfile(id) }, 2000);
    for (const kitId of counts.keys()) {
      const allowed = Kits.getKit(kitId).minimumProfileIds;
      assert.ok(!Array.isArray(allowed) || allowed.length === 0 || allowed.includes(id), kitId + ' below its floor for ' + id);
    }
  }
  const pinned = Assignment.buildPvpMetadata({ profileId: 'elite', kitId: 'budget_scim' });
  assert.equal(pinned.kitId, 'budget_scim');
  const pinnedEasy = Assignment.buildPvpMetadata({ profileId: 'easy', kitId: 'elite_nh_ags' });
  assert.equal(pinnedEasy.kitId, 'elite_nh_ags');
  assert.equal(pinnedEasy.profileId, 'novice');
});

test('minigame tier loadouts (LMS, Bounty Hunter, Castle Wars) are not gear-tiered', async () => {
  await load();
  for (const tier of Object.keys(TierLoadouts.TIER_PROFILE_IDS)) {
    for (const style of [null, 'melee', 'range', 'hybrid']) {
      const kit = TierLoadouts.pickTierKit(tier, { index: 0, style });
      assert.ok(kit, tier + ' ' + style);
    }
  }
  // eligibleKits itself ignores gear tiers.
  const profile = getPvpProfile('elite');
  assert.ok(Kits.eligibleKits({ profile, f2p: false }).some((kit) => kit.gearTier === 1), 'Elite still eligible for budget kits outside the gear-tiered draw');
});

test('Wilderness PK plan: 48 bots, 7 roamers, tiers 14/15/10/9', () => {
  const plan = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'bots', 'plans', 'val-wilderness-pk.json'), 'utf8'));
  const total = plan.rows.reduce((sum, r) => sum + r.count, 0);
  const roamers = plan.rows.filter((r) => r.params.hotspot === 'roaming').reduce((sum, r) => sum + r.count, 0);
  const tiers = { novice: 0, standard: 0, veteran: 0, elite: 0 };
  for (const row of plan.rows) tiers[row.params.profile] += row.count;
  assert.equal(total, 48);
  assert.equal(roamers, 7);
  assert.deepEqual(tiers, { novice: 14, standard: 15, veteran: 10, elite: 9 });
  assert.match(plan.name, /\(48\)/);
});
