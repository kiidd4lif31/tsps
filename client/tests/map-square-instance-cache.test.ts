import assert from "node:assert/strict";
import {
    instanceCacheKey,
    isCacheable,
    isCacheableInstance,
    isCacheableWithRuntimeLocs,
    readInstance,
    readSquare,
    writeInstance,
    writeSquare,
} from "../game/worker/MapSquareCache";

function makeTemplate(fill: number): number[][][] {
    return Array.from({ length: 4 }, (_, plane) =>
        Array.from({ length: 13 }, (_, x) =>
            Array.from({ length: 13 }, (_, y) => (plane === 0 && x === 6 && y === 6 ? fill : -1)),
        ),
    );
}

const info: any = { game: "oldschool", environment: "live", name: "c1", revision: 230, timestamp: "t", size: 5 };
const baseInstance: any = {
    persistentCache: true,
    mapX: 50,
    mapY: 50,
    maxLevel: 3,
    loadNpcs: false,
    smoothTerrain: true,
    minimizeDrawCalls: false,
    loadedTextureIds: new Set(),
    instance: {
        templateChunks: makeTemplate(123456),
        regionX: 400,
        regionY: 400,
    },
};

// In-memory IndexedDB with both normal and instance stores.
const stores: Record<string, Map<string, any>> = {
    data: new Map(),
    meta: new Map(),
    instanceData: new Map(),
    instanceMeta: new Map(),
};
const createdStores = new Set<string>();
const req = (fn: () => unknown): any => {
    const r: any = {};
    queueMicrotask(() => {
        r.result = fn();
        r.onsuccess?.();
    });
    return r;
};
const makeStore = (map: Map<string, any>) => ({
    get: (key: string) => req(() => map.get(key)),
    put: (value: any, key: string) => req(() => map.set(key, value)),
    delete: (key: string) => map.delete(key),
    getAllKeys: () => req(() => [...map.keys()]),
    count: () => req(() => map.size),
    createIndex: () => {},
    index: () => ({ openKeyCursor: () => req(() => null) }),
});
const db = {
    objectStoreNames: { contains: (name: string) => createdStores.has(name) },
    createObjectStore: (name: string) => {
        createdStores.add(name);
        return makeStore(stores[name]);
    },
    transaction: () => ({
        objectStore: (name: string) => makeStore(stores[name]),
        set oncomplete(cb: () => void) { setTimeout(cb, 0); },
    }),
};
(globalThis as any).indexedDB = {
    open: () => {
        const open: any = { result: db };
        queueMicrotask(() => {
            open.onupgradeneeded?.();
            open.onsuccess?.();
        });
        return open;
    },
};

async function main(): Promise<void> {
    // Normal cacheability rejects instances; instance cacheability accepts full persistent builds.
    assert.ok(!isCacheable(baseInstance));
    assert.ok(!isCacheableWithRuntimeLocs(baseInstance));
    assert.ok(isCacheableInstance(baseInstance));

    // Partial door/loc updates, minimapOnly, overrideRenderPos, terrainOverrides, and non-persistent builds bypass cache.
    for (const extra of [
        { persistentCache: false },
        { doorOnly: true },
        { locOnly: true },
        { minimapOnly: true },
        { farOnly: true },
        { overrideRenderPos: { x: 100, y: 100 } },
        { extraNpcs: [{ id: 1, x: 3160, y: 3160, level: 0 }] },
        { terrainOverrides: new Map([["3160,3160,0", { underlay: 1 }]]) },
    ]) {
        assert.ok(!isCacheableInstance({ ...baseInstance, ...extra }), JSON.stringify(Object.keys(extra)));
    }

    // Template palette change produces a different cache key (miss).
    const keyA = instanceCacheKey(info, baseInstance);
    const keyB = instanceCacheKey(info, {
        ...baseInstance,
        instance: { ...baseInstance.instance, templateChunks: makeTemplate(654321) },
    });
    assert.notEqual(keyA, keyB, "different template chunks must miss cache");

    // Region slot change produces a different cache key (miss).
    const keySlot = instanceCacheKey(info, {
        ...baseInstance,
        instance: { ...baseInstance.instance, regionX: 416 },
    });
    assert.notEqual(keyA, keySlot, "different instance slot coordinates must miss cache");

    // Runtime loc overrides / spawns / extraLocs inside the 104x104 instance bounds ([3152..3256)) invalidate key.
    const keyOverride = instanceCacheKey(info, {
        ...baseInstance,
        locOverrides: new Map([["3160,3160,0,100", { newId: 101 }]]),
    });
    const keySpawn = instanceCacheKey(info, {
        ...baseInstance,
        locSpawns: new Map([["3162,3162,0", { id: 4525, type: 10, rotation: 0 }]]),
    });
    const keyExtra = instanceCacheKey(info, {
        ...baseInstance,
        extraLocs: [{ id: 4525, x: 3164, y: 3164, level: 0, shape: 10, rotation: 0 }],
    });
    assert.notEqual(keyA, keyOverride, "loc override inside instance invalidates key");
    assert.notEqual(keyA, keySpawn, "loc spawn inside instance invalidates key");
    assert.notEqual(keyA, keyExtra, "extraLoc inside instance invalidates key");

    // Distant runtime locs outside [3152..3256) do not invalidate the instance key.
    const keyDistant = instanceCacheKey(info, {
        ...baseInstance,
        locOverrides: new Map([["1000,1000,0,100", { newId: 101 }]]),
        locSpawns: new Map([["1000,1000,0", { id: 4525, type: 10, rotation: 0 }]]),
        extraLocs: [{ id: 4525, x: 1000, y: 1000, level: 0, shape: 10, rotation: 0 }],
    });
    assert.equal(keyA, keyDistant, "distant runtime locs outside instance bounds do not bust instance cache");

    // Round-trip read/write uses dedicated instance stores and never touches normal square stores.
    const squareKey = "oldschool/live/c1/230/t/5/v32|sq-50,50";
    await writeSquare(squareKey, { data: { square: true } as any, reads: [] });
    await writeInstance(keyA, { data: { bossRoom: "nex" } as any, reads: [[0, 123, 1]] });

    assert.equal(await readInstance(keyB), undefined, "unseen template misses");
    assert.deepEqual((await readInstance(keyA))?.data, { bossRoom: "nex" }, "cached instance hits");
    assert.deepEqual((await readSquare(squareKey))?.data, { square: true }, "normal square store stays isolated");
    assert.equal(stores.data.has(keyA), false, "instance entries are not stored in normal square store");
    assert.equal(stores.instanceData.has(squareKey), false, "normal squares are not stored in instance store");
    console.log("map-square-instance-cache ok");
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
