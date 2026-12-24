import { getCustomDefinitionKey } from "../../custom/definitions/CustomDefinitionStore";
import type { CacheInfo } from "../../rs/cache/CacheInfo";
import type { SdMapData } from "../../render/loader/SdMapData";
import type { SdMapLoaderInput } from "../../render/loader/SdMapLoaderInput";
import type { VarManager } from "../../rs/config/vartype/VarManager";
import { Scene } from "../../rs/scene/Scene";
import { BaseTypeLoader } from "../../rs/config/TypeLoader";
import type { SceneChunkCache } from "../../render/loader/SceneChunkCache";

/**
 * Bump when SdMapData or the geometry the loader emits changes, so old entries stop matching.
 * 6: loc id 0 is built (Dwarf Cannon's remains multiloc); format 5 squares left it out.
 * 7: rev 242 multilocs (loc opcodes 97/98) are built. Until #4007/#4135 the browser decoded them
 *    with a stale ByteBuffer.js and drew none, and the squares stored then kept serving that
 *    (Edgeville's poll booth and loot chest, issue #4240).
 * 25: 117 HD texture slots, projected UVs, face routing, wind and terrain gap metadata.
 * 29: shared 117 HD ground metadata and repaired shoreline geometry.
 * 30: the height map carries each tile's surface kind, which actors are grounded by.
 * 32: foreground squares seed reusable loc chunks, with offsets past any animation geometry.
 */
export const CACHE_FORMAT = 32;
// Desktop HD scenes can cover 64 squares before walking into the next scene.
// Retain several scene windows rather than evicting the previous login's squares.
// The Performance preset overrides this through setMapSquareCacheLimit (handhelds cap at 64).
export let MAX_SQUARES = 256;
export let MAX_INSTANCES = 32;

export function setMapSquareCacheLimit(limit: number): void {
    MAX_SQUARES = Math.max(1, Math.min(256, limit | 0));
    MAX_INSTANCES = Math.max(4, Math.min(32, Math.floor(MAX_SQUARES / 4)));
}

const DB_NAME = "map-square-cache";

/** [0 = varbit, 1 = varp, id, value] read while building; a hit needs the same values now. */
export type VarRead = [number, number, number];

/**
 * Cache base builds with no runtime changes in their source scene. Global changes elsewhere
 * cannot affect them; changes in the full border can affect lighting, collision and metadata.
 */
export function isCacheable(input: SdMapLoaderInput): boolean {
    return isCacheableIgnoring(input, false);
}

function sceneBounds(input: SdMapLoaderInput) {
    // Instance scenes cover 13x13 chunks (104 tiles) with no border;
    // normal squares build a 64-tile core with six source tiles on every side.
    const isInstance = !!input.instance;
    const minX = isInstance ? (input.instance!.regionX - 6) * 8 : input.mapX * Scene.MAP_SQUARE_SIZE - 6;
    const minY = isInstance ? (input.instance!.regionY - 6) * 8 : input.mapY * Scene.MAP_SQUARE_SIZE - 6;
    const maxX = minX + (isInstance ? 13 * 8 : Scene.MAP_SQUARE_SIZE + 12);
    const maxY = minY + (isInstance ? 13 * 8 : Scene.MAP_SQUARE_SIZE + 12);
    const affectsPoint = (x: number, y: number) =>
        !Number.isInteger(x) || !Number.isInteger(y) ||
        (x >= minX && x < maxX && y >= minY && y < maxY);
    const affectsKey = (key: string) => {
        const [x, y, level] = key.split(",").map(Number);
        return !Number.isInteger(level) || level < 0 || level >= Scene.MAX_LEVELS || affectsPoint(x, y);
    };
    return { minX, minY, maxX, maxY, affectsPoint, affectsKey };
}

function isCacheableIgnoring(input: SdMapLoaderInput, ignoreRuntimeChanges: boolean): boolean {
    if (!(
        input.persistentCache === true &&
        Number.isInteger(input.mapX) && Number.isInteger(input.mapY) &&
        !input.doorOnly &&
        !input.locOnly &&
        !input.minimapOnly &&
        !input.instance &&
        !input.overrideRenderPos &&
        (ignoreRuntimeChanges || !input.extraLocs?.length) &&
        !input.extraNpcs?.length
    )) return false;

    const { minX, minY, maxX, maxY, affectsPoint, affectsKey } = sceneBounds(input);
    if (!ignoreRuntimeChanges) {
        for (const [key, override] of input.locOverrides ?? []) {
            if (affectsKey(key)) return false;
            if (override.moveToX !== undefined || override.moveToY !== undefined) {
                if (override.moveToX === undefined || override.moveToY === undefined ||
                    affectsPoint(override.moveToX, override.moveToY)) return false;
            }
        }
        for (const key of input.locSpawns?.keys() ?? []) if (affectsKey(key)) return false;
    }
    for (const key of input.terrainOverrides?.keys() ?? []) if (affectsKey(key)) return false;
    for (const regionId of input.mapRegionReplacements?.keys() ?? []) {
        if (!Number.isInteger(regionId) || regionId < 0 || regionId > 0xffff) return false;
        const x = (regionId >> 8) * Scene.MAP_SQUARE_SIZE;
        const y = (regionId & 0xff) * Scene.MAP_SQUARE_SIZE;
        if (x < maxX && x + Scene.MAP_SQUARE_SIZE > minX &&
            y < maxY && y + Scene.MAP_SQUARE_SIZE > minY) return false;
    }
    return true;
}

/**
 * A build is storable only if its final pass hit no missing groups (those render as gaps), and
 * while no config type has failed to decode in this worker: a failed type stays cached
 * half-decoded (BaseTypeLoader), so its locs, NPCs or items are missing from the geometry, and a
 * stored square would keep them missing after the decoder is fixed.
 */
export function shouldStore(complete: boolean, data: unknown): boolean {
    return complete && !!data && BaseTypeLoader.decodeFailures.size === 0;
}

export function fnv(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    }
    return (h >>> 0).toString(36);
}

/** "<cache identity>|<hash of every input that changes the output>". */
export function cacheKey(info: CacheInfo, input: SdMapLoaderInput, npcsHash: string, definitionArchiveKey = ""): string {
    const prefix = `${info.game}/${info.environment}/${info.name}/${info.revision}/${info.timestamp}/${info.size}/v${CACHE_FORMAT}`;
    const fields = [
        input.mapX,
        input.mapY,
        input.maxLevel,
        input.loadNpcs,
        input.smoothTerrain,
        input.minimizeDrawCalls,
        ...(input.hdMaterials ? ["hdMaterials"] : []),
        // The opt-in geometry has its own cache entry. Stock and far geometry keep their keys.
        ...(input.roofCutawayGeometry && !input.farOnly ? ["roofCutawayGeometry:v1"] : []),
        ...(input.farOnly ? ["farOnly:v2"] : []),
        input.loadNpcs ? npcsHash : "",
        ...(getCustomDefinitionKey() ? [`customDefinitions:${getCustomDefinitionKey()}`] : []),
        ...(definitionArchiveKey ? [`definitionArchives:${definitionArchiveKey}`] : []),
        // Only when on, so squares cached before this option keep their keys.
        ...(input.smoothLocAnimations ? [`smoothLocAnimations:${input.smoothLocAnimationSteps ?? 4}`] : []),
    ];
    return `${prefix}|${fnv(JSON.stringify(fields))}-${input.mapX},${input.mapY}`;
}

export function cachePrefix(key: string): string {
    return key.slice(0, key.indexOf("|") + 1);
}

/**
 * Like {@link isCacheable}, but runtime loc changes are allowed: loc overrides that touch the
 * square's source scene, and locs the server added in the square (extraLocs). The square can
 * still be stored under a key that names those changes ({@link runtimeLocCacheTag}). Val's server
 * changes and adds many locs at runtime (Edgeville's hub and casino, Varrock, the Zul-Andra
 * pier, ...), and every square they touch was rebuilt from scratch on each teleport back,
 * seconds of "Loading - please wait." even on a repeat visit.
 */
export function isCacheableWithRuntimeLocs(input: SdMapLoaderInput): boolean {
    return isCacheableIgnoring(input, true);
}

type LocOverride = NonNullable<SdMapLoaderInput["locOverrides"]> extends Map<string, infer V> ? V : never;

/** The loc overrides that can change this square's build, as sorted [key, override] pairs. */
function affectingLocOverrides(input: SdMapLoaderInput): Array<[string, LocOverride]> {
    const { affectsPoint, affectsKey } = sceneBounds(input);
    const out: Array<[string, LocOverride]> = [];
    for (const [key, override] of input.locOverrides ?? []) {
        let affects = affectsKey(key);
        if (!affects && (override.moveToX !== undefined || override.moveToY !== undefined)) {
            affects = override.moveToX === undefined || override.moveToY === undefined ||
                affectsPoint(override.moveToX, override.moveToY);
        }
        if (affects) out.push([key, override]);
    }
    out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return out;
}

/**
 * Key suffix for a square stored with its loc overrides: "" when no override touches it (the
 * plain key, unchanged), otherwise a hash of every touching override and all of its fields.
 */
export function locOverrideCacheTag(input: SdMapLoaderInput): string {
    const affecting = affectingLocOverrides(input);
    if (affecting.length === 0) return "";
    const fields = affecting.map(([key, o]) => [
        key, o.newId, o.newRotation, o.moveToX, o.moveToY, o.seqId, o.seqRandomStart, o.matchType, o.matchRotation,
    ]);
    return "|ovr:" + fnv(JSON.stringify(fields)) + ":" + affecting.length;
}


/**
 * Key suffix for a square stored with runtime loc changes: "" when none touch it (the plain key,
 * unchanged), otherwise {@link locOverrideCacheTag} plus a hash of the locs added in the square
 * (extraLocs, sorted, so the order they arrived in does not matter).
 */
type LocSpawn = NonNullable<SdMapLoaderInput["locSpawns"]> extends Map<string, infer V> ? V : never;

function affectingLocSpawns(input: SdMapLoaderInput): Array<[string, LocSpawn]> {
    const { affectsKey } = sceneBounds(input);
    const out: Array<[string, LocSpawn]> = [];
    for (const [key, spawn] of input.locSpawns ?? []) {
        if (affectsKey(key)) out.push([key, spawn]);
    }
    out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return out;
}

export function locSpawnCacheTag(input: SdMapLoaderInput): string {
    const affecting = affectingLocSpawns(input);
    if (affecting.length === 0) return "";
    const fields = affecting.map(([key, s]) => [key, s.id, s.type, s.rotation]);
    return "|spn:" + fnv(JSON.stringify(fields)) + ":" + affecting.length;
}

export function runtimeLocCacheTag(input: SdMapLoaderInput): string {
    let tag = locOverrideCacheTag(input) + locSpawnCacheTag(input);
    const extra = input.extraLocs ?? [];
    if (extra.length > 0) {
        const { affectsPoint } = sceneBounds(input);
        const fields = extra
            .filter((l) => affectsPoint(l.x, l.y))
            .map((l) => [l.id, l.x, l.y, l.level, l.shape, l.rotation])
            .sort((a, b) => {
                for (let i = 0; i < a.length; i++) {
                    const x = a[i] ?? 0, y = b[i] ?? 0;
                    if (x !== y) return x < y ? -1 : 1;
                }
                return 0;
            });
        if (fields.length > 0) {
            tag += "|add:" + fnv(JSON.stringify(fields)) + ":" + fields.length;
        }
    }
    return tag;
}

/**
 * Templated boss/raid instances (Boss Rush, CoX, Nex, GWD chambers) can be stored in a dedicated
 * bounded IndexedDB store keyed by their full 13x13x4 template palette, slot coordinates, and
 * runtime loc changes. Partial door/loc updates always bypass the cache.
 */
export function isCacheableInstance(input: SdMapLoaderInput): boolean {
    const inst = input.instance;
    if (!(
        input.persistentCache === true &&
        !!inst &&
        Array.isArray(inst.templateChunks) &&
        Number.isInteger(inst.regionX) &&
        Number.isInteger(inst.regionY) &&
        Number.isInteger(input.mapX) &&
        Number.isInteger(input.mapY) &&
        !input.doorOnly &&
        !input.locOnly &&
        !input.minimapOnly &&
        !input.farOnly &&
        !input.overrideRenderPos &&
        !input.extraNpcs?.length
    )) return false;
    const { minX, minY, maxX, maxY, affectsKey } = sceneBounds(input);
    for (const key of input.terrainOverrides?.keys() ?? []) if (affectsKey(key)) return false;
    for (const regionId of input.mapRegionReplacements?.keys() ?? []) {
        if (!Number.isInteger(regionId) || regionId < 0 || regionId > 0xffff) return false;
        const x = (regionId >> 8) * Scene.MAP_SQUARE_SIZE;
        const y = (regionId & 0xff) * Scene.MAP_SQUARE_SIZE;
        if (x < maxX && x + Scene.MAP_SQUARE_SIZE > minX &&
            y < maxY && y + Scene.MAP_SQUARE_SIZE > minY) return false;
    }
    return true;
}

export function instanceCacheKey(info: CacheInfo, input: SdMapLoaderInput, definitionArchiveKey = ""): string {
    const inst = input.instance!;
    const prefix = `${info.game}/${info.environment}/${info.name}/${info.revision}/${info.timestamp}/${info.size}/v${CACHE_FORMAT}`;
    const fields = [
        "inst:v1",
        inst.regionX,
        inst.regionY,
        inst.templateChunks,
        input.maxLevel,
        input.loadNpcs,
        input.smoothTerrain,
        input.minimizeDrawCalls,
        ...(input.hdMaterials ? ["hdMaterials"] : []),
        ...(input.roofCutawayGeometry ? ["roofCutawayGeometry:v1"] : []),
        ...(getCustomDefinitionKey() ? [`customDefinitions:${getCustomDefinitionKey()}`] : []),
        ...(definitionArchiveKey ? [`definitionArchives:${definitionArchiveKey}`] : []),
        ...(input.smoothLocAnimations ? [`smoothLocAnimations:${input.smoothLocAnimationSteps ?? 4}`] : []),
    ];
    return `${prefix}|inst-${fnv(JSON.stringify(fields))}-${inst.regionX},${inst.regionY}${runtimeLocCacheTag(input)}`;
}

// Var reads made by any build in this worker; extra reads from a concurrent load only cost hits.
const recorders = new Set<Map<string, VarRead>>();
const tracked = new WeakSet<VarManager>();

export function trackVarReads(vm: VarManager): void {
    if (tracked.has(vm)) return;
    tracked.add(vm);
    const bit = vm.getVarbit.bind(vm);
    const varp = vm.getVarp.bind(vm);
    vm.getVarbit = (id: number) => {
        const v = bit(id);
        for (const r of recorders) r.set(`0,${id}`, [0, id, v]);
        return v;
    };
    vm.getVarp = (id: number) => {
        const v = varp(id);
        for (const r of recorders) r.set(`1,${id}`, [1, id, v]);
        return v;
    };
}

export async function recordVarReads<T>(
    run: () => Promise<T>,
): Promise<{ result: T; reads: VarRead[] }> {
    const rec = new Map<string, VarRead>();
    recorders.add(rec);
    try {
        const result = await run();
        return { result, reads: [...rec.values()] };
    } finally {
        recorders.delete(rec);
    }
}

export function varReadsMatch(vm: VarManager, reads: VarRead[]): boolean {
    return reads.every(([kind, id, value]) => (kind === 0 ? vm.getVarbit(id) : vm.getVarp(id)) === value);
}

type Entry = { data: SdMapData; reads: VarRead[]; chunks?: ReturnType<SceneChunkCache["geometryView"]> };

function req<T>(r: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

function done(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
    });
}

let dbPromise: Promise<IDBDatabase | undefined> | undefined;
const purged = new Set<string>();

function hasStore(db: IDBDatabase, name: string): boolean {
    return !!db.objectStoreNames?.contains?.(name);
}

function openDb(): Promise<IDBDatabase | undefined> {
    dbPromise ??= new Promise((resolve) => {
        try {
            const open = indexedDB.open(DB_NAME, 2);
            open.onupgradeneeded = () => {
                const db = open.result;
                if (!hasStore(db, "data")) db.createObjectStore("data");
                if (!hasStore(db, "meta")) db.createObjectStore("meta").createIndex("lastUsed", "lastUsed");
                if (db.objectStoreNames && !hasStore(db, "instanceData")) db.createObjectStore("instanceData");
                if (db.objectStoreNames && !hasStore(db, "instanceMeta")) db.createObjectStore("instanceMeta").createIndex("lastUsed", "lastUsed");
            };
            open.onsuccess = () => resolve(open.result);
            open.onerror = open.onblocked = () => resolve(undefined);
        } catch {
            resolve(undefined);
        }
    });
    return dbPromise;
}

export function compactSquareGeometry(data: SdMapData): boolean {
    let changed = false;
    for (const key of ["vertices", "doorVertices", "npcVertices"] as const) {
        const bytes = data[key];
        if (bytes && bytes.buffer.byteLength !== bytes.byteLength) {
            data[key] = bytes.slice();
            changed = true;
        }
    }
    const loc = data.loc;
    if (loc && loc.vertices.buffer.byteLength !== loc.vertices.byteLength) {
        loc.vertices = loc.vertices.slice();
        changed = true;
    }
    return changed;
}

async function readFromStores(dataStore: string, metaStore: string, key: string): Promise<Entry | undefined> {
    try {
        const db = await openDb();
        if (!db) return undefined;
        if (dataStore !== "data" && !hasStore(db, dataStore)) return undefined;
        const tx = db.transaction([dataStore, metaStore], "readwrite");
        const entry = (await req(tx.objectStore(dataStore).get(key))) as Entry | undefined;
        if (entry) {
            if (compactSquareGeometry(entry.data)) {
                try { tx.objectStore(dataStore).put(entry, key); } catch {}
            }
            tx.objectStore(metaStore).put({ lastUsed: Date.now() }, key);
        }
        return entry;
    } catch {
        return undefined;
    }
}

/** Every failure resolves to "no cache": map loading must never depend on storage. */
export async function readSquare(key: string): Promise<Entry | undefined> {
    return readFromStores("data", "meta", key);
}

export async function readInstance(key: string): Promise<Entry | undefined> {
    return readFromStores("instanceData", "instanceMeta", key);
}

async function writeToStores(dataStore: string, metaStore: string, maxEntries: number, key: string, entry: Entry): Promise<void> {
    try {
        const db = await openDb();
        if (!db) return;
        if (dataStore !== "data" && !hasStore(db, dataStore)) return;
        const tx = db.transaction([dataStore, metaStore], "readwrite");
        const data = tx.objectStore(dataStore);
        const meta = tx.objectStore(metaStore);
        data.put(entry, key); // clones now, before the caller transfers the buffers away
        meta.put({ lastUsed: Date.now() }, key);

        const prefix = cachePrefix(key);
        const purgeKey = `${dataStore}:${prefix}`;
        const drop = (k: IDBValidKey) => {
            data.delete(k);
            meta.delete(k);
        };
        if (!purged.has(purgeKey)) {
            // Entries of another cache revision can never match again.
            purged.add(purgeKey);
            const all = (await req(meta.getAllKeys())) as string[];
            for (const k of all) if (!k.startsWith(prefix)) drop(k);
        }
        const count = await req(meta.count());
        if (count > maxEntries) {
            let excess = count - maxEntries;
            const cursor = meta.index("lastUsed").openKeyCursor();
            await new Promise<void>((resolve, reject) => {
                cursor.onerror = () => reject(cursor.error);
                cursor.onsuccess = () => {
                    const c = cursor.result;
                    if (!c || excess <= 0) return resolve();
                    if (c.primaryKey !== key) {
                        drop(c.primaryKey);
                        excess--;
                    }
                    c.continue();
                };
            });
        }
        await done(tx);
    } catch {
        // quota or storage disabled: keep going without a cache
    }
}

export async function writeSquare(key: string, entry: Entry): Promise<void> {
    return writeToStores("data", "meta", MAX_SQUARES, key, entry);
}

export async function writeInstance(key: string, entry: Entry): Promise<void> {
    return writeToStores("instanceData", "instanceMeta", MAX_INSTANCES, key, entry);
}
