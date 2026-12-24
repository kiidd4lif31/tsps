import assert from "node:assert/strict";
import {
    isCacheable,
    isCacheableWithRuntimeLocs,
    locOverrideCacheTag, locSpawnCacheTag, runtimeLocCacheTag,
} from "../game/worker/MapSquareCache";

// Square 50,50 covers tiles 3200..3263; its source scene with the six-tile border is 3194..3269.
const input: any = {
    persistentCache: true, mapX: 50, mapY: 50, maxLevel: 3, loadNpcs: true,
    smoothTerrain: true, minimizeDrawCalls: false, loadedTextureIds: new Set([1]),
};
const overrides = (...entries: Array<[string, any]>) => new Map(entries);

// Plain squares keep the old rules and the plain key.
assert.ok(isCacheableWithRuntimeLocs(input));
assert.equal(runtimeLocCacheTag(input), "");
assert.equal(runtimeLocCacheTag({ ...input, locOverrides: overrides(["1000,1000,0,1", { newId: 2 }]) }), "",
    "loc changes outside the source scene do not change the key");

// Loc overrides touching the square: not plain-cacheable, but storable under a key naming them.
const hub = { ...input, locOverrides: overrides(["3210,3210,0,100", { newId: -1 }]) };
assert.ok(!isCacheable(hub));
assert.ok(isCacheableWithRuntimeLocs(hub));
assert.match(runtimeLocCacheTag(hub), /^\|ovr:/);
assert.equal(runtimeLocCacheTag(hub), runtimeLocCacheTag({ ...hub, locOverrides: overrides(["3210,3210,0,100", { newId: -1 }]) }));
assert.notEqual(runtimeLocCacheTag(hub), runtimeLocCacheTag({ ...input, locOverrides: overrides(["3210,3210,0,100", { newId: 5 }]) }),
    "a different replacement is a different build");
assert.notEqual(runtimeLocCacheTag(hub), runtimeLocCacheTag({ ...input, locOverrides: overrides(["3210,3210,0,100", { newId: -1, newRotation: 1 }]) }),
    "a different rotation is a different build");
assert.notEqual(runtimeLocCacheTag(hub), runtimeLocCacheTag({ ...input, locOverrides: overrides(["3211,3210,0,100", { newId: -1 }]) }),
    "a different tile is a different build");

// Order of overrides and unrelated far-away overrides do not change the key.
const a: [string, any] = ["3210,3210,0,100", { newId: -1 }];
const b: [string, any] = ["3269,3194,3,7", { newId: 9, moveToX: 3220, moveToY: 3220 }];
const far: [string, any] = ["1000,1000,0,1", { newId: 3 }];
assert.equal(runtimeLocCacheTag({ ...input, locOverrides: overrides(a, b) }),
    runtimeLocCacheTag({ ...input, locOverrides: overrides(far, b, a) }));
assert.notEqual(runtimeLocCacheTag({ ...input, locOverrides: overrides(a, b) }), runtimeLocCacheTag({ ...input, locOverrides: overrides(a) }));

// Locs the server added in the square (Edgeville's casino tables, the Zul-Andra pier, ...).
const casino = { id: 65002, x: 3210, y: 3212, level: 0, shape: 10, rotation: 0 };
const roulette = { id: 65003, x: 3212, y: 3212, level: 0, shape: 10, rotation: 0 };
const added = { ...input, extraLocs: [casino] };
assert.ok(!isCacheable(added));
assert.ok(isCacheableWithRuntimeLocs(added), "squares with added locs are stored, keyed by them");
assert.match(runtimeLocCacheTag(added), /^\|add:/);
assert.equal(runtimeLocCacheTag({ ...input, extraLocs: [casino, roulette] }),
    runtimeLocCacheTag({ ...input, extraLocs: [roulette, casino] }), "arrival order does not matter");
assert.notEqual(runtimeLocCacheTag(added), runtimeLocCacheTag({ ...input, extraLocs: [roulette] }));
assert.notEqual(runtimeLocCacheTag(added), runtimeLocCacheTag({ ...input, extraLocs: [{ ...casino, rotation: 1 }] }));
assert.notEqual(runtimeLocCacheTag(added), runtimeLocCacheTag({ ...input, extraLocs: [casino, roulette] }));
assert.notEqual(runtimeLocCacheTag({ ...hub, extraLocs: [casino] }), runtimeLocCacheTag(hub));
assert.equal(runtimeLocCacheTag({ ...hub, extraLocs: [] }), locOverrideCacheTag(hub));

// Everything else that made a square uncacheable still does.
for (const extra of [
    { persistentCache: false }, { doorOnly: true }, { locOnly: true }, { minimapOnly: true },
    { instance: {} }, { overrideRenderPos: { x: 0, y: 0 } }, { extraNpcs: [{}] },
    { terrainOverrides: new Map([["3210,3210,0", {}]]) },
    { mapRegionReplacements: new Map([[(50 << 8) | 50, {}]]) },
]) {
    assert.ok(!isCacheableWithRuntimeLocs({ ...added, ...hub, ...extra }), JSON.stringify(Object.keys(extra)));
}
// Empty-ground locSpawns (Edgeville / Boss Rush Hub custom objects) are cached too, keyed by them.
const spawns = (...entries: Array<[string, { id: number; type: number; rotation: number }]>) => new Map(entries);
const portal: [string, { id: number; type: number; rotation: number }] = ["3210,3210,0,extra", { id: 4525, type: 10, rotation: 0 }];
const chest: [string, { id: number; type: number; rotation: number }] = ["3214,3210,0", { id: 30001, type: 10, rotation: 2 }];
const farSpawn: [string, { id: number; type: number; rotation: number }] = ["3000,3000,0", { id: 4525, type: 10, rotation: 0 }];
const spawned = { ...input, locSpawns: spawns(portal) };
assert.ok(!isCacheable(spawned), "squares with affecting locSpawns are not plain-cacheable");
assert.ok(isCacheableWithRuntimeLocs(spawned), "squares with affecting locSpawns are runtime-cacheable");
assert.ok(isCacheable({ ...input, locSpawns: spawns(farSpawn) }), "distant locSpawns leave the square plain-cacheable");
assert.equal(locSpawnCacheTag({ ...input, locSpawns: spawns(farSpawn) }), "");
assert.match(locSpawnCacheTag(spawned), /^\|spn:/);
assert.equal(runtimeLocCacheTag(spawned), locSpawnCacheTag(spawned));
assert.equal(
    locSpawnCacheTag({ ...input, locSpawns: spawns(portal, chest) }),
    locSpawnCacheTag({ ...input, locSpawns: spawns(chest, portal) }),
    "locSpawn insertion order does not matter",
);
assert.notEqual(locSpawnCacheTag(spawned), locSpawnCacheTag({ ...input, locSpawns: spawns(["3210,3210,0,extra", { id: 4525, type: 10, rotation: 1 }]) }));
assert.notEqual(locSpawnCacheTag(spawned), locSpawnCacheTag({ ...input, locSpawns: spawns(portal, chest) }));
console.log("map-square-runtime-locs-cache ok");
