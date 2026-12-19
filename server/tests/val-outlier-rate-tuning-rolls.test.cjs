// Run after the TS build: node --test tests/val-outlier-rate-tuning-rolls.test.cjs
// Val: outlier rate tuning checked through the real rollers with small deterministic roll checks
// (a fixed Math.random just inside / outside the tuned threshold), without booting every plugin.
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");

const NpcDrops = require("../plugins/npcs/NpcDrops.plugin");
const State = require("../plugins/npcs/ForgottenFourRewards.plugin");
const Tuning = require("../plugins/world/ValOutlierRateTuning.plugin");

const SWITCH = "Val:outlierRateTuning";
const OFF = { [SWITCH]: false, "NpcDrops:bossRareMultiplier": 1.5 };
const ON = { [SWITCH]: true, "NpcDrops:bossRareMultiplier": 1.5 };
let overrides = {};

const handlers = new Map();
function onCustomEvent(name, handler) {
  if (!handlers.has(name)) handlers.set(name, []);
  handlers.get(name).push(handler);
}
function emitCustomEvent(name, payload) {
  for (const handler of handlers.get(name) ?? []) handler(payload);
  PluginManager.emitCustomEvent(name, payload);
}
const api = {
  core: { CacheDefinitions },
  getPluginConfig: (key, fallback) => (key in overrides ? overrides[key] : fallback),
  getItemOnGroundManager() {},
  persistAttribute() {},
  onCustomEvent,
  emitCustomEvent,
  onNpcDeath() {},
  registerCommand() {},
  log() {},
};

const realGetPluginConfig = PluginManager.getPluginConfig.bind(PluginManager);
PluginManager.getPluginConfig = (key, fallback) => (key in overrides ? overrides[key] : realGetPluginConfig(key, fallback));

before(() => {
  CachePipeline.initialize(path.resolve(__dirname, ".."));
  State.register(api);
  NpcDrops.register(api);
  Tuning.register({ ...api, onServerStartup() {} });
  NpcDrops._test.loadDrops();
});

function withConfig(values, fn) {
  overrides = values;
  try { return fn(); } finally { overrides = {}; }
}

function player() {
  const p = new Player(null);
  p.setUsername("ortd");
  const sender = new Proxy({}, { get: () => () => sender });
  p.getPacketSender = () => sender;
  return p;
}

function npcIdByName(name, skip = new Set()) {
  for (const [id] of NpcDrops._test.tablesByNpc) {
    if (!skip.has(Number(id)) && CacheDefinitions.getNpc(Number(id))?.name === name) return Number(id);
  }
  throw new Error(name);
}

let draw = () => 0;
/** Whether one real rollTable kill of npcId, with Math.random draws from `roll` (number or (callIndex) => value), drops one of `ids`. */
function dropsAt(npcId, ids, roll, cfg) {
  return withConfig(cfg, () => {
    const table = NpcDrops._test.tablesByNpc.get(npcId)[0];
    const p = player();
    const npc = { getId: () => npcId };
    const real = Math.random;
    let calls = 0;
    Math.random = () => (typeof roll === "function" ? roll(calls++) : roll);
    try {
      const drops = NpcDrops.__internals.rollTable(table, p, npc, undefined, CacheDefinitions.getNpc(npcId)?.name);
      return drops.some((d) => ids.includes(d.itemId ?? d.id));
    } finally {
      Math.random = real;
    }
  });
}

/** The drop hits at a roll just inside 1/oneIn and misses just outside, for the given switch state. */
function expectOneIn(npcId, ids, oneIn, cfg, label) {
  assert.equal(dropsAt(npcId, ids, 0.995 / oneIn, cfg), true, `${label}: hits at 0.999/${oneIn}`);
  assert.equal(dropsAt(npcId, ids, 1.005 / oneIn, cfg), false, `${label}: misses at 1.001/${oneIn}`);
}


/** Bisects the largest first-draw value at which one real rollTable kill drops one of `ids`; returns 1/that. */
function measuredOneIn(npcId, ids, shape, cfg) {
  const roll = (x) => (typeof shape === "function" ? shape(x) : shape === 0 ? x : x);
  let lo = 1e-9, hi = 0.5;
  if (!dropsAt(npcId, ids, roll(lo), cfg)) return Infinity;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (dropsAt(npcId, ids, roll(mid), cfg)) lo = mid; else hi = mid;
  }
  return 1 / lo;
}
function threshold(npcId, ids, shape, oneIn, cfg, label) {
  const got = measuredOneIn(npcId, ids, shape, cfg);
  assert.ok(Math.abs(got - oneIn) <= oneIn * 0.005, `${label}: measured 1/${got.toFixed(2)}, expected 1/${oneIn.toFixed(2)}`);
}

/** Duke stage 1/90: virtus rows x1.44 -> stage x (21 + 3 x 1.44) / 24; likewise Leviathan, Vardorvis; Whisperer unchanged. */
function stageRatio(npc) {
  const m = { "Duke Sucellus": 1440 / 1000, "The Leviathan": 1536 / 1000, "The Whisperer": 1, Vardorvis: 2176 / 1300 }[npc];
  return (21 + 3 * m) / 24;
}

test("GWD / Corp Dark core pets 1/2,000 and Dagannoth Kings pets 1/2,500 live when on (1/3,333 off)", () => {
  for (const [npc, pet] of [["General Graardor", 12650], ["Kree'arra", 12649], ["Commander Zilyana", 12651],
    ["K'ril Tsutsaroth", 12652], ["Corporeal Beast", 12816]]) {
    const id = npcIdByName(npc);
    expectOneIn(id, [pet], 5000 / 1.5, OFF, `${npc} off`);
    expectOneIn(id, [pet], 2000, ON, `${npc} on`);
  }
  for (const [npc, pet] of [["Dagannoth Rex", 12645], ["Dagannoth Prime", 12644], ["Dagannoth Supreme", 12643]]) {
    const id = npcIdByName(npc);
    expectOneIn(id, [pet], 5000 / 1.5, OFF, `${npc} off`);
    expectOneIn(id, [pet], 2500, ON, `${npc} on`);
  }
});

test("Corp sigils: Elysian ~1/1,500, Spectral & Arcane ~1/600 live when on", () => {
  // Sigil table access is 1.5/585 live; forcing the pick to one sigil shows the access threshold scaled by the boost.
  // (The per-sigil marginal rates, 1/1,500 and 1/600, are checked exactly in val-outlier-rate-tuning.test.cjs.)
  const access = 585 / 1.5;
  // One shared access roll: boosted by the weight-average of the sigil boosts (3 x 1.5167 + 3 x 1.5167 + 1.82) / 7.
  const SIGIL_ACCESS_BOOST_ON = (6 * (910 / 600) + 2730 / 1500) / 7;
  const ely = (x) => (i) => (i === 1 ? 0.99 : x); // pick draw 0.99 -> Elysian
  threshold(319, [12819], ely, access, OFF, "elysian access off");
  threshold(319, [12819], ely, access / SIGIL_ACCESS_BOOST_ON, ON, "elysian access on");
  threshold(319, [12823], 0, access, OFF, "spectral access off"); // pick draw 0 -> Spectral
  threshold(319, [12823], 0, access / SIGIL_ACCESS_BOOST_ON, ON, "spectral access on");
});

test("Nightmare orbs ~1/450 each and Phosani's ~1/700 each live when on", () => {
  const orbs = [24517, 24511, 24514];
  const nm = npcIdByName("The Nightmare");
  const ph = npcIdByName("Phosani's Nightmare");
  // Each orb is its own separate roll, so with one constant draw all three hit together.
  expectOneIn(nm, orbs, 640, OFF, "nightmare off");
  expectOneIn(nm, orbs, 450, ON, "nightmare on");
  expectOneIn(ph, orbs, 1600 / 1.5, OFF, "phosani off");
  expectOneIn(ph, orbs, 700, ON, "phosani on");
});

test("Zulrah mutagens ~1/2,500 per kill each, and visages ~1/2,000 live when on", () => {
  const muts = [13200, 13201];
  const zulrah = npcIdByName("Zulrah");
  // Zulrah rolls its table twice: per-roll threshold = 1 - sqrt(1 - 1/kill).
  // One constant draw: a mutagen hits on a roll when draw < per-roll chance; 1/2,500 per kill over two rolls
  // is 1/4,999.5 per roll.
  const perRoll = (kill) => 1 / (1 - Math.sqrt(1 - 1 / kill));
  expectOneIn(zulrah, muts, 13107 / 1.5, OFF, "mutagens off");
  expectOneIn(zulrah, muts, perRoll(2500), ON, "mutagens on");
  const vorkath = npcIdByName("Vorkath");
  for (const v of [11286, 22006]) {
    expectOneIn(vorkath, [v], 5000 / 1.5, OFF, `vorkath ${v} off`);
    expectOneIn(vorkath, [v], 2000, ON, `vorkath ${v} on`);
  }
  expectOneIn(npcIdByName("King Black Dragon"), [11286], 5000 / 1.5, OFF, "kbd off");
  expectOneIn(npcIdByName("King Black Dragon"), [11286], 2000, ON, "kbd on");
  const wild = new Set([7861, 7862, 7863]);
  for (const npc of ["Iron dragon", "Black dragon", "Skeletal Wyvern", "Adamant dragon", "Rune dragon", "Lava dragon"]) {
    const id = npcIdByName(npc, wild);
    expectOneIn(id, [11286], 2000, ON, `${npc} on`);
  }
  expectOneIn(npcIdByName("Iron dragon"), [11286], 10000, OFF, "iron dragon off");
  expectOneIn(7861, [11286], 5000, OFF, "wilderness black dragon off");
  expectOneIn(7861, [11286], 2000, ON, "wilderness black dragon on");
});

test("Scurry and Moxi 1/2,000, Smolcano stays 1/1,500 live when on", () => {
  expectOneIn(npcIdByName("Scurrius"), [28801], 3000, OFF, "scurry off");
  expectOneIn(npcIdByName("Scurrius"), [28801], 2000, ON, "scurry on");
  expectOneIn(npcIdByName("Amoxliatl"), [30154], 3000, OFF, "moxi off");
  expectOneIn(npcIdByName("Amoxliatl"), [30154], 2000, ON, "moxi on");
  expectOneIn(npcIdByName("Zalcano"), [23760], 1500, OFF, "smolcano off");
  expectOneIn(npcIdByName("Zalcano"), [23760], 1500, ON, "smolcano on");
});

test("DT2 Virtus pieces through the ordered reward chain: ~1/1,000 (Vardorvis ~1/1,300) live when on", () => {
  const virtus = [26241, 26243, 26245];
  for (const [npc, off, on] of [["Duke Sucellus", 1440, 1000], ["The Leviathan", 1536, 1000],
    ["The Whisperer", 1024, 1024], ["Vardorvis", 2176, 1300]]) {
    const id = npcIdByName(npc);
    // Row pick 0.99 lands on a Virtus piece, so the observed threshold is the unique stage's chance.
    const pick = (x) => (i) => (i === 0 ? x : 0.99);
    const stageOff = off / 24;
    threshold(id, virtus, pick, stageOff, OFF, `${npc} stage off`);
    threshold(id, virtus, pick, stageOff / stageRatio(npc), ON, `${npc} stage on`);
  }
});
