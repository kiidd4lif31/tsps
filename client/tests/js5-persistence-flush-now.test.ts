import assert from "node:assert/strict";
import { test } from "node:test";

import { Js5Persistence } from "../rs/cache/js5/Js5Persistence";
import { Sector } from "../rs/cache/store/Sector";
import { SparseDat2 } from "../rs/cache/store/SparseDat2";

// In-memory CacheStorage shared by the persistence under test.
const entries = new Map<string, { body: ArrayBuffer; headers: [string, string][] }>();
const cache = {
    async match(request: string) {
        const entry = entries.get(request);
        return entry && new Response(entry.body.slice(0), { headers: entry.headers });
    },
    async matchAll(request: string) {
        return [...entries].filter(([url]) => url.split("?")[0] === request)
            .map(([, entry]) => new Response(entry.body.slice(0), { headers: entry.headers }));
    },
    async put(request: string, response: Response) {
        entries.set(request, { body: await response.arrayBuffer(), headers: [...response.headers] });
    },
    async delete(request: string) {
        return entries.delete(request);
    },
};
(globalThis as any).caches = { open: async () => cache };

test("flushNow stores queued ranges immediately instead of after the 1.5 s write-behind delay", async () => {
    const bytes = 64 * Sector.SIZE;
    const dat2 = new SparseDat2(bytes, false);
    const data = new Uint8Array(8 * Sector.SIZE).map((_, i) => (i * 31) & 0xff);
    dat2.write(4 * Sector.SIZE, data);
    const persistence = new Js5Persistence("flush-now-cache", "/caches/flush-now/main_file_cache.dat2", dat2);

    persistence.queue(4 * Sector.SIZE, data.byteLength);
    // Nothing is written yet: the delayed flush has not run.
    assert.equal([...entries.keys()].filter((k) => k.includes("/range/?")).length, 0);

    await persistence.flushNow();
    const stored = [...entries.keys()].filter((k) => k.includes("/range/?"));
    assert.equal(stored.length, 1, "queued range stored by flushNow");

    const reader = new Js5Persistence("flush-now-cache", "/caches/flush-now/main_file_cache.dat2", new SparseDat2(bytes, false));
    const back = await reader.read(4 * Sector.SIZE, data.byteLength);
    assert.ok(back, "stored range readable");
    assert.deepEqual(Array.from(back!), Array.from(data));

    // A second flushNow with nothing queued is harmless.
    await persistence.flushNow();
    assert.equal([...entries.keys()].filter((k) => k.includes("/range/?")).length, 1);
});
