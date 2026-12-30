"use strict";

// Bot script loop performance caches (briefing comparison, per-tick player list snapshot): each must give exactly
// the answer the uncached code gave, and the snapshot must never outlive its tick or a change to the player list.

const assert = require("node:assert/strict");
const { test } = require("node:test");

require("../dist/Server").Server.installProductionPathResolver();
const { sameJson } = require("../plugins/bots/Briefing.Bots");
const { snapshotPlayers } = require("../plugins/player-sdk/PlayerSnapshot.PlayerSdk");
const { MobileList } = require("../dist/game/entity/impl/MobileList");

const stringifyEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

test("sameJson answers exactly as comparing JSON.stringify text", () => {
  const tile = { x: 3090, y: 3525, z: 0 };
  const cases = [
    [{ bots: ["a", "b"], owner: null, ownerOnline: null, ownerAt: null }, { bots: ["a", "b"], owner: null, ownerOnline: null, ownerAt: null }],
    [{ bots: ["a", "b"], owner: null }, { bots: ["a", "b"], owner: null, ownerOnline: null }],
    [{ bots: ["a", "b"] }, { bots: ["b", "a"] }],
    [{ a: 1, b: 2 }, { b: 2, a: 1 }],
    [{ a: 1, b: undefined }, { a: 1 }],
    [{ a: 1, b: undefined }, { b: undefined, a: 1 }],
    [{ a: () => 1 }, {}],
    [{ ownerAt: tile }, { ownerAt: { x: 3090, y: 3525, z: 0 } }],
    [{ ownerAt: tile }, { ownerAt: { z: 0, y: 3525, x: 3090 } }],
    [{ ownerAt: tile }, { ownerAt: null }],
    [{ n: NaN }, { n: null }],
    [{ n: Infinity }, { n: -Infinity }],
    [{ n: -0 }, { n: 0 }],
    [{ n: 1 }, { n: "1" }],
    [[1, undefined, 3], [1, null, 3]],
    [[1, 2], { 0: 1, 1: 2 }],
    [{ a: { b: { c: [1, { d: "x" }] } } }, { a: { b: { c: [1, { d: "x" }] } } }],
    [undefined, undefined],
    [undefined, {}],
    [null, undefined],
    [{}, null],
    ["x", "x"],
    [true, 1],
  ];
  for (const [a, b] of cases) assert.equal(sameJson(a, b), stringifyEqual(a, b), "case " + cases.indexOf(cases.find((c) => c[0] === a && c[1] === b)));
  const token = Object.freeze({});
  assert.equal(sameJson({ instance: token }, { instance: token }), true, "the same instance token");
  // Two empty tokens read the same to the old JSON.stringify comparison too.
  assert.equal(sameJson({ instance: token }, { instance: Object.freeze({}) }), stringifyEqual({ instance: token }, { instance: Object.freeze({}) }));

  // Random plain-JSON values, including undefined members and reordered keys.
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const value = (depth) => {
    const pick = rand();
    if (depth > 2 || pick < 0.4) return [null, "a", "b", 0, 1, 2, true, false, undefined, NaN][Math.floor(rand() * 10)];
    if (pick < 0.7) return Array.from({ length: Math.floor(rand() * 4) }, () => value(depth + 1));
    const out = {};
    const keys = ["bots", "owner", "ownerAt", "x", "y", "z", "instance"].sort(() => rand() - 0.5).slice(0, Math.floor(rand() * 5));
    for (const key of keys) out[key] = value(depth + 1);
    return out;
  };
  for (let i = 0; i < 3000; i++) {
    const a = value(0);
    const b = rand() < 0.5 ? JSON.parse(JSON.stringify(a) ?? "null") : value(0);
    assert.equal(sameJson(a, b), stringifyEqual(a, b), "random case " + i);
  }
});

function mobile(name) {
  return {
    name, registered: false, index: -1,
    isRegistered() { return this.registered; },
    setRegistered(value) { this.registered = value; },
    getIndex() { return this.index; },
    setIndex(value) { this.index = value; },
    onAdd() {}, onRemove() {},
  };
}

function world(capacity = 32) {
  const list = new MobileList(capacity);
  const w = { cycle: 10, list, walks: 0 };
  const proxy = new Proxy(list, { get(target, key) { if (key === "forEach") w.walks++; const v = target[key]; return typeof v === "function" ? v.bind(target) : v; } });
  w.World = { getPlayers: () => proxy, getProcessCycle: () => w.cycle };
  w.add = () => { const m = mobile("p" + list.sizeReturn()); list.add(m); return m; };
  return w;
}

const live = (list) => { const out = []; list.forEach((p) => out.push(p)); return out; };

test("the player snapshot lists the same players in the same order as walking the list", () => {
  const w = world();
  const a = w.add(); const b = w.add(); const c = w.add();
  assert.deepEqual(snapshotPlayers(w.World), live(w.list));
  assert.deepEqual(snapshotPlayers(w.World), [a, b, c]);
  const walks = w.walks;
  assert.deepEqual(snapshotPlayers(w.World), [a, b, c], "same tick: cached");
  assert.equal(w.walks, walks, "same tick: the list is not walked again");
});

test("the player snapshot is rebuilt on the next tick", () => {
  const w = world();
  w.add(); w.add();
  snapshotPlayers(w.World);
  live(w.list);
  const walks = w.walks;
  w.cycle += 1;
  const d = w.add();
  const got = snapshotPlayers(w.World);
  assert.ok(w.walks > walks, "next tick walks the list again");
  assert.deepEqual(got, live(w.list));
  assert.ok(got.includes(d));
});

test("the player snapshot sees additions and removals made within the same tick", () => {
  // The world's player list only gains or loses players in its queued add/remove phases, which run after the
  // tick's tasks; a change made within a tick still changes the list's size, which drops the snapshot.
  const w = world();
  const a = w.add(); const b = w.add(); const c = w.add();
  snapshotPlayers(w.World);
  const d = w.add();
  assert.deepEqual(snapshotPlayers(w.World), live(w.list));
  assert.deepEqual(snapshotPlayers(w.World), [a, b, c, d]);
  w.list.remove(b);
  assert.deepEqual(snapshotPlayers(w.World), live(w.list));
  assert.deepEqual(snapshotPlayers(w.World), [a, c, d]);
  w.list.remove(d); // the highest slot: the highest occupied slot drops too
  assert.deepEqual(snapshotPlayers(w.World), live(w.list));
  assert.deepEqual(snapshotPlayers(w.World), [a, c]);
});

test("without a world tick counter the snapshot walks the list every call", () => {
  const w = world();
  w.add();
  const World = { getPlayers: w.World.getPlayers };
  snapshotPlayers(World);
  live(w.list);
  const walks = w.walks;
  w.add();
  assert.deepEqual(snapshotPlayers(World), live(w.list));
  assert.ok(w.walks > walks);
});

test("a plain array player list (test doubles) is listed as before", () => {
  const players = [mobile("a"), null, mobile("b")];
  const World = { getPlayers: () => players, getProcessCycle: () => 1 };
  assert.deepEqual(snapshotPlayers(World), players);
  players.push(mobile("c"));
  assert.deepEqual(snapshotPlayers(World), players);
});
