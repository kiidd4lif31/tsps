"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { core } = require("./helpers/sdk-core.cjs");

const WildernessPvm = require("../plugins/bots/bot-scripts/WildernessPvmScript.plugin");
const PVM_PLAN = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "plugins", "bots", "plans", "val-wilderness-pvm.json"), "utf8")
);

function makePkerScanSdk({
  myLoc = { x: 1758, y: 11540, z: 0 },
  inWilderness = true,
  wildernessLevel = 21,
  inMulti = false,
  attacker = null,
  others = [],
} = {}) {
  const self = { id: "self", index: 1, name: "ArtioPvmer1" };
  const byHandle = new Map(others.map((o) => [o.handle, o]));
  return {
    self: () => self,
    index: (h) => (h === self ? self.index : byHandle.get(h)?.index ?? -1),
    name: (h) => (h === self ? self.name : byHandle.get(h)?.name ?? ""),
    isPlayer: (h) => (h === self ? true : byHandle.has(h) ? (byHandle.get(h).isPlayer ?? true) : false),
    online: (h) => (h === self ? true : byHandle.get(h)?.online ?? true),
    dying: (h) => (h === self ? false : byHandle.get(h)?.dying ?? false),
    healthRatio: (h) => (h === self ? 1 : byHandle.get(h)?.healthRatio ?? 1),
    location: (h) => (h === self ? myLoc : byHandle.get(h)?.loc ?? null),
    inWilderness: () => inWilderness,
    wildernessLevel: () => wildernessLevel,
    inMulti: () => inMulti,
    attacker: () => attacker,
    inLevelRange: (h) => byHandle.get(h)?.inLevelRange ?? true,
    target: (h) => byHandle.get(h)?.target ?? null,
    interacting: (h) => byHandle.get(h)?.interacting ?? null,
    combatFollowing: (h) => byHandle.get(h)?.combatFollowing ?? null,
    castingSpell: (h) => byHandle.get(h)?.castingSpell ?? null,
    nearbyPlayers: () => others.map((o) => o.handle),
    getNearbyPlayers: () =>
      others.map((o) => ({
        index: o.index,
        name: o.name,
        username: o.name,
        x: o.loc.x,
        y: o.loc.y,
        z: o.loc.z ?? 0,
        skull: o.skull ?? -1,
        interactingIndex: o.interactingIndex ?? -1,
      })),
  };
}

test("Fix 1: spots approaching PKers before being hit without panicking at harmless passersby or PvM bots", () => {
  const selfLocLair = { x: 1758, y: 11540, z: 0 }; // inside Artio lair
  const selfLocOpen = { x: 3120, y: 3680, z: 0 }; // open Wilderness

  // 1a. Skulled player in combat range entering boss lair -> spotted before hitting us
  const pker = { tag: "pker" };
  let sdk = makePkerScanSdk({
    myLoc: selfLocLair,
    others: [{ handle: pker, index: 2, name: "OdaPKer", loc: { x: 1758, y: 11531, z: 0 }, skull: 0 }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, {}), pker);

  // 1b. Unskulled player targeting/interacting with us -> spotted immediately
  const unskulledAggro = { tag: "aggro" };
  sdk = makePkerScanSdk({
    myLoc: selfLocOpen,
    others: [{ handle: unskulledAggro, index: 3, name: "SneakyTB", loc: { x: 3120, y: 3672, z: 0 }, skull: -1, interactingIndex: 1 }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, {}), unskulledAggro);

  // 1c. Unskulled harmless PvM bot / passerby in the same lair -> ignored
  const otherPvmer = { tag: "pvmer" };
  const bossNpc = { tag: "artio" };
  sdk = makePkerScanSdk({
    myLoc: selfLocLair,
    others: [{ handle: otherPvmer, index: 4, name: "CallistoPvmer1", loc: { x: 1756, y: 11538, z: 0 }, skull: -1, target: bossNpc }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, {}), null);

  // 1d. Skulled player out of combat level range -> ignored
  const highLvlPker = { tag: "highlvl" };
  sdk = makePkerScanSdk({
    myLoc: selfLocLair,
    others: [{ handle: highLvlPker, index: 5, name: "MaxedMain", loc: { x: 1758, y: 11535, z: 0 }, skull: 0, inLevelRange: false }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, {}), null);

  // 1e. Skulled player in open Wildy at dist 10 walking away -> ignored; closing in -> spotted
  const passer = { tag: "passer" };
  const state = {};
  sdk = makePkerScanSdk({
    myLoc: selfLocOpen,
    others: [{ handle: passer, index: 6, name: "Roamer", loc: { x: 3120, y: 3690, z: 0 }, skull: 0 }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, state), null, "first sight at dist 10 does not panic");
  // Walking further away (dist 11) -> still ignored
  sdk = makePkerScanSdk({
    myLoc: selfLocOpen,
    others: [{ handle: passer, index: 6, name: "Roamer", loc: { x: 3120, y: 3691, z: 0 }, skull: 0 }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, state), null, "walking away at dist 11 does not panic");
  // Now closing in (dist 9 < 11) -> spotted!
  sdk = makePkerScanSdk({
    myLoc: selfLocOpen,
    others: [{ handle: passer, index: 6, name: "Roamer", loc: { x: 3120, y: 3689, z: 0 }, skull: 0 }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, state), passer, "closing in skulled player is spotted");

  // 1f. Safe zone (Edgeville / Grand Tree) -> never panics even at skulled player 1 tile away
  sdk = makePkerScanSdk({
    myLoc: WildernessPvm.GRAND_TREE_LANDING,
    inWilderness: false,
    wildernessLevel: 0,
    others: [{ handle: pker, index: 2, name: "OdaPKer", loc: { x: 2466, y: 3495, z: 0 }, skull: 0 }],
  });
  assert.equal(WildernessPvm.findHostilePker(sdk, {}), null);
});

test("Fix 2a: reachAndOpenBank routes from Grand Tree seed pod landing to Grand Tree z=1 bank", async () => {
  const calls = [];
  let loc = { ...WildernessPvm.GRAND_TREE_LANDING };
  const sdk = {
    self: () => "me",
    location: () => loc,
    inWilderness: () => false,
    wildernessLevel: () => 0,
    isBankOpen: () => false,
    bankBooths: () => [{ id: 10355, x: 2450, y: 3481, z: 1 }],
  };
  const actions = {
    openBank: async () => {
      calls.push(["openBank", loc.x, loc.y, loc.z]);
      return loc.z === 1 && loc.x === 2450 ? { success: true } : { success: false, message: "No bank nearby" };
    },
    walkTo: async (x, y, tol, opts) => {
      calls.push(["walkTo", x, y, opts?.z]);
      loc = { x, y, z: opts?.z ?? 0 };
      return { success: true };
    },
  };
  const ok = await WildernessPvm.reachAndOpenBank({ sdk, actions, log() {} });
  assert.equal(ok, true);
  assert.deepEqual(calls, [
    ["openBank", 2465, 3495, 0],
    ["walkTo", 2450, 3481, 1],
    ["openBank", 2450, 3481, 1],
  ]);
});

test("Fix 2b: reachAndOpenBank uses explicit Grand Tree fallback and Glory->Edgeville fallback when needed", async () => {
  const calls = [];
  let loc = { ...WildernessPvm.GRAND_TREE_LANDING };
  let gloryInInv = { slot: 2, id: 1712, name: "Amulet of glory(4)", options: ["Wear", "Rub"] };
  const sdk = {
    self: () => "me",
    location: () => loc,
    inWilderness: () => false,
    wildernessLevel: () => 0,
    isBankOpen: () => false,
    bankBooths: () => [],
    findInventoryItem: (re) => (gloryInInv && re.test(gloryInInv.name) ? gloryInInv : null),
    sendUseItem: (slot, opt) => {
      calls.push(["useItem", slot, opt]);
      if (opt === "Rub") loc = { x: 3087, y: 3496, z: 0 };
    },
    waitForTicks: async () => {},
  };
  const actions = {
    openBank: async () => {
      calls.push(["openBank", loc.x, loc.y, loc.z]);
      return loc.x === 3094 && loc.y === 3494 && loc.z === 0
        ? { success: true }
        : { success: false, message: "No bank nearby" };
    },
    walkTo: async (x, y, tol, opts) => {
      calls.push(["walkTo", x, y, opts?.z]);
      if (x === 2450 && opts?.z === 1) return { success: false, message: "blocked" };
      loc = { x, y, z: opts?.z ?? 0 };
      return { success: true };
    },
    navigateDialog: async () => ({ success: true }),
    findEquippedItem: () => null,
  };
  const ok = await WildernessPvm.reachAndOpenBank({ sdk, actions, log() {} });
  assert.equal(ok, true);
  assert.ok(calls.some((c) => c[0] === "walkTo" && c[1] === 2450 && c[3] === 1), "tried Grand Tree bank tile first");
  assert.ok(calls.some((c) => c[0] === "useItem" && c[2] === "Rub"), "fell back to rubbing Glory to Edgeville");
  assert.ok(calls.some((c) => c[0] === "openBank" && c[1] === 3094 && c[2] === 3494), "opened Edgeville bank");
});

test("Fix 2c (real map + Travel): Grand Tree seed pod landing routes to usable z=1 bank booths and back down", async () => {
  const { CachePipeline } = require("../dist/game/cache/CachePipeline");
  await CachePipeline.initialize(path.join(__dirname, ".."));
  core.RegionManager.init();
  core.RegionManager.loadMapFiles(2465, 3495, false);
  core.RegionManager.loadMapFiles(3094, 3494, false);

  const { isUsableBankBooth } = require("../plugins/player-sdk/BankBooths.PlayerSdk");
  const Travel = require("../plugins/player-sdk/Travel.PlayerSdk");
  const travel = Travel.createTravel(core);

  const boothAt = (x, y, z) =>
    (core.MapObjects.mapObjects.get(core.MapObjects.getHash(x, y, z)) || []).some((o) => isUsableBankBooth(o.getId()));
  assert.equal(boothAt(2450, 3481, 1), true, "Grand Tree z=1 bank booth exists and is usable");
  assert.equal(boothAt(3096, 3493, 0), true, "Edgeville z=0 bank booth exists and is usable");

  const makePlayer = (x, y, z) => ({
    getLocation: () => new core.Location(x, y, z),
    getPrivateArea: () => null,
    getSkillManager: () => ({ getCurrentLevel: () => 99, getMaxLevel: () => 99 }),
    getInventory: () => ({ contains: () => false, getAmount: () => 0, getItems: () => [] }),
    getEquipment: () => ({ contains: () => false, getItems: () => [] }),
    getSize: () => 1,
    getPacketSender: () => ({ getVarbit: () => 0, getVarp: () => 0 }),
  });

  const p0 = makePlayer(2465, 3495, 0);
  const up = travel.plan(p0, WildernessPvm.GRAND_TREE_BANK_TILE, { exact: false, failed: new Set(), ignoreRequirements: false });
  assert.ok(Array.isArray(up?.legs) && up.legs.length >= 2, "Travel plans a route from seed pod landing to Grand Tree z=1 bank");
  const upTransport = up.legs.find((l) => l.kind === "transport");
  assert.ok(upTransport, "route includes ladder climb-up transport");
  const upClick = travel.resolveClick(p0, upTransport.transport);
  assert.equal(upClick?.kind, "object");
  assert.equal(upClick?.option, "Climb-up");

  const p1 = makePlayer(2465, 3495, 1);
  const down = travel.plan(p1, WildernessPvm.GRAND_TREE_LANDING, { exact: false, failed: new Set(), ignoreRequirements: false });
  const downTransport = down?.legs?.find((l) => l.kind === "transport");
  assert.ok(downTransport, "route back down includes ladder climb-down transport");
  const downClick = travel.resolveClick(p1, downTransport.transport);
  assert.equal(downClick?.kind, "object");
  assert.equal(downClick?.option, "Climb-down");
});

test("Fix 3: plan banks hold Royal seed pods and restockAtBank withdraws a replacement pod first", async () => {
  for (const row of PVM_PLAN.rows) {
    const podEntry = (row.setup?.bank ?? []).find((e) => (typeof e === "string" ? e : e?.item) === "Royal seed pod");
    assert.ok(podEntry, row.prefix + " bank must hold Royal seed pod");
    assert.ok((podEntry.amount ?? 1) >= 1, row.prefix + " bank must have at least 1 Royal seed pod");
  }

  assert.equal(WildernessPvm.shouldRestock({ foodCount: 10, minFood: 4, prayerCount: 3, minPrayer: 1 }), false);
  assert.equal(
    WildernessPvm.shouldRestock({ foodCount: 10, minFood: 4, prayerCount: 3, minPrayer: 1, hasSeedPod: false, requireSeedPod: true }),
    true
  );

  const withdrawn = [];
  const inv = { pod: 0, restore: 1, brew: 1, shark: 2 };
  const sdk = {
    self: () => "me",
    location: () => ({ ...WildernessPvm.EDGEVILLE_SAFE_TILE }),
    inWilderness: () => false,
    wildernessLevel: () => 0,
    isBankOpen: () => true,
    countInventoryItems: (re) => {
      if (re.test("Royal seed pod")) return inv.pod;
      if (re.test("Super restore(4)")) return inv.restore;
      if (re.test("Saradomin brew(4)")) return inv.brew;
      if (re.test("Shark")) return inv.shark;
      return 0;
    },
    findBankItem: (re) => (re.test("Royal seed pod") ? { id: 19564, name: "Royal seed pod", amount: 10 } : null),
  };
  const actions = {
    openBank: async () => ({ success: true }),
    closeBank: async () => ({ success: true }),
    withdrawItem: async (re, amount) => {
      withdrawn.push([String(re), amount]);
      if (re.test("Royal seed pod")) inv.pod += amount;
      else if (re.test("Super restore(4)")) inv.restore += amount;
      else if (re.test("Saradomin brew(4)")) inv.brew += amount;
      else if (re.test("Shark")) inv.shark += amount;
      return { success: true };
    },
  };
  const ok = await WildernessPvm.restockAtBank({ sdk, actions, log() {} }, { food: "shark", foodAmount: 14 });
  assert.equal(ok, true);
  assert.equal(inv.pod, 1, "withdrew replacement Royal seed pod");
  assert.match(withdrawn[0][0], /royal seed pod/i, "seed pod withdrawn before food so food cannot crowd it out");
  assert.equal(withdrawn[0][1], 1);
});

test("Fix 4: fightBossOnce counts only real boss kills (never missing boss, out_of_reach, or PKer interrupt)", async () => {
  const lair = WildernessPvm.LAIR_CATALOG.artio;
  const makeFightCtx = ({ npcsPerTick, attackResults, groundItems = [] }) => {
    let tickIdx = 0;
    let attackIdx = 0;
    const pickups = [];
    const state = { wildyBossKills: 0 };
    const sdk = {
      self: () => "me",
      location: () => ({ x: 1758, y: 11545, z: 0 }),
      inWilderness: () => true,
      wildernessLevel: () => 21,
      attacker: () => null,
      nearbyPlayers: () => [],
      level: () => 92,
      maxLevel: () => 92,
      inventoryFull: () => false,
      findInventoryItem: () => null,
      getNearbyNpcs: () => npcsPerTick[Math.min(tickIdx, npcsPerTick.length - 1)],
      getNearbyNpc: (idx) => (npcsPerTick[Math.min(tickIdx, npcsPerTick.length - 1)] || []).find((n) => n.index === idx) ?? null,
      getGroundItems: () => groundItems,
      waitForTicks: async () => { tickIdx += 1; },
    };
    const actions = {
      attack: async () => attackResults[Math.min(attackIdx++, attackResults.length - 1)],
      pickupItem: async (item) => { pickups.push(item); return { success: true }; },
    };
    return { ctx: { sdk, actions, params: { food: "shark" }, state, log() {} }, state, pickups };
  };

  // 4a. Boss never spawned -> 0 kills, 0 pickups
  const missing = makeFightCtx({
    npcsPerTick: [[]],
    attackResults: [{ success: false, reason: "npc_not_found" }],
  });
  await WildernessPvm.fightBossOnce(missing.ctx, lair);
  assert.equal(missing.state.wildyBossKills, 0, "missing boss must not count as a kill");
  assert.equal(missing.pickups.length, 0, "missing boss must not call pickupItem");

  // 4b. Boss out_of_reach while alive, then engaged, then dies -> exactly 1 kill
  const bossAlive = { index: 42, name: "Artio", hitpoints: 200 };
  const bossDead = { index: 42, name: "Artio", hitpoints: 0 };
  const realKill = makeFightCtx({
    npcsPerTick: [[bossAlive], [bossAlive], [bossDead], []],
    attackResults: [
      { success: false, reason: "out_of_reach" },
      { success: true, target: bossAlive },
    ],
    groundItems: [{ id: 11920, name: "Dragon pickaxe", amount: 1, x: 1759, y: 11545, z: 0 }],
  });
  const res = await WildernessPvm.fightBossOnce(realKill.ctx, lair);
  assert.equal(res.outcome, "killed");
  assert.equal(realKill.state.wildyBossKills, 1, "real boss death counts exactly 1 kill");
  assert.equal(realKill.pickups.length, 1);
  assert.equal(realKill.pickups[0].name, "Dragon pickaxe");

  // 4c. Boss phase transition (0 HP then alive again after death-anim wait) -> 0 premature kills
  const bossPhase2 = { index: 43, name: "Artio", hitpoints: 255 };
  const phase = makeFightCtx({
    npcsPerTick: [[bossAlive], [bossDead], [bossPhase2]],
    attackResults: [{ success: true, target: bossAlive }],
  });
  await WildernessPvm.fightBossOnce(phase.ctx, lair);
  assert.equal(phase.state.wildyBossKills, 0, "phase transition with alive boss must not count as a kill");
});

test("Fix 5: lootVisibleDrops picks only visible matching ground items, skips junk, and respects full inventory", async () => {
  const pickups = [];
  const baseSdk = (ground, { full = false, hasCoins = false } = {}) => ({
    self: () => "me",
    location: () => ({ x: 1758, y: 11545, z: 0 }),
    inWilderness: () => true,
    wildernessLevel: () => 21,
    attacker: () => null,
    nearbyPlayers: () => [],
    inventoryFull: () => full,
    findInventoryItem: (re) => (hasCoins && re.test("Coins") ? { slot: 0, name: "Coins" } : null),
    getGroundItems: () => ground,
  });
  const actions = {
    pickupItem: async (item) => { pickups.push(item); return { success: true }; },
  };

  // 5a. Empty ground -> 0 pickupItem calls
  const n0 = await WildernessPvm.lootVisibleDrops({ sdk: baseSdk([]), actions, state: {} });
  assert.equal(n0, 0);
  assert.equal(pickups.length, 0);

  // 5b. Ground has Bones (junk), Coins (far), Dragon pickaxe (near) -> picks Dragon pickaxe then Coins, skips Bones
  const ground = [
    { id: 526, name: "Bones", amount: 1, x: 1758, y: 11545, z: 0 },
    { id: 995, name: "Coins", amount: 25000, x: 1762, y: 11545, z: 0 },
    { id: 11920, name: "Dragon pickaxe", amount: 1, x: 1759, y: 11545, z: 0 },
  ];
  const n1 = await WildernessPvm.lootVisibleDrops({ sdk: baseSdk(ground), actions, state: {} });
  assert.equal(n1, 2);
  assert.deepEqual(pickups.map((p) => p.name), ["Dragon pickaxe", "Coins"]);

  // 5c. Full inventory with Coins stack -> picks Coins, skips unstacked Dragon pickaxe
  pickups.length = 0;
  const n2 = await WildernessPvm.lootVisibleDrops({
    sdk: baseSdk([ground[1], ground[2]], { full: true, hasCoins: true }),
    actions,
    state: {},
  });
  assert.equal(n2, 1);
  assert.deepEqual(pickups.map((p) => p.name), ["Coins"]);
});
