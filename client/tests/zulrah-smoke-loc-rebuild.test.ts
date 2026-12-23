
import "./browser-self";
import { strict as assert } from "node:assert";

import { SdMapDataLoader } from "../render/loader/SdMapDataLoader";
import { SceneBuffer } from "../render/buffer/SceneBuffer";
import { CacheSystem } from "../rs/cache/CacheSystem";
import { getCacheLoaderFactory } from "../rs/cache/loader/CacheLoaderFactory";
import { LocModelLoader } from "../rs/config/loctype/LocModelLoader";
import { NpcModelLoader } from "../rs/config/npctype/NpcModelLoader";
import { PlayerModelLoader } from "../rs/config/player/PlayerModelLoader";
import { VarManager } from "../rs/config/vartype/VarManager";
import { SceneBuilder } from "../rs/scene/SceneBuilder";
import { loadCache, loadCacheInfos, loadCacheList } from "../scripts/cache/load-util";

/**
 * Zulrah's toxic smoke clouds (loc 11700) are runtime locs: each one appearing or fading makes the
 * client rebuild its map square's loc geometry. Animated locs were re-baked frame by frame on every
 * such rebuild, which took most of a second on the shrine's southern square (35, 47), so clouds
 * showed late and the client hitched through the smoke phase. Baked frames are now kept and reused;
 * a rebuild that reuses them must draw exactly what baking them again draws.
 */
const CLOUD = 11700;
const info = loadCacheList(loadCacheInfos()).latest;
const cache = loadCache(info);
const f = getCacheLoaderFactory(info, CacheSystem.fromFiles(info, cache.files));
const varManager = new VarManager(f.getVarBitTypeLoader());
const locModelLoader = new LocModelLoader(
    f.getLocTypeLoader(), f.getModelLoader(), f.getTextureLoader(),
    f.getSeqTypeLoader(), f.getSeqFrameLoader(), f.getSkeletalSeqLoader(),
);
const state: any = {
    cache, cacheLoaderFactory: f, varManager, npcInstances: [], locModelLoader,
    locTypeLoader: f.getLocTypeLoader(), objTypeLoader: f.getObjTypeLoader(), npcTypeLoader: f.getNpcTypeLoader(),
    idkTypeLoader: f.getIdkTypeLoader(), seqTypeLoader: f.getSeqTypeLoader(), basTypeLoader: f.getBasTypeLoader(),
    textureLoader: f.getTextureLoader(), seqFrameLoader: f.getSeqFrameLoader(), skeletalSeqLoader: f.getSkeletalSeqLoader(),
    npcModelLoader: new NpcModelLoader(f.getNpcTypeLoader(), f.getModelLoader(), f.getTextureLoader(),
        f.getSeqTypeLoader(), f.getSeqFrameLoader(), f.getSkeletalSeqLoader(), varManager),
    playerModelLoader: new PlayerModelLoader(f.getIdkTypeLoader(), f.getObjTypeLoader(), f.getModelLoader(), f.getTextureLoader()),
    sceneBuilder: new SceneBuilder(info, f.getMapFileLoader(), f.getUnderlayTypeLoader(), f.getOverlayTypeLoader(),
        f.getLocTypeLoader(), locModelLoader, cache.xteas),
    minimapImageRenderer: { renderMinimap: () => undefined, renderMinimapHd: () => undefined },
};

// Cloud centres in the shrine's southern square (35, 47).
const spots = [[2266, 3068], [2270, 3068], [2266, 3064], [2270, 3064]];
const clouds = (n: number) => spots.slice(0, n).map(([x, y]) => ({ id: CLOUD, x, y, level: 0, shape: 10, rotation: 0 }));

let bakedFrames = 0;
const addModelAnimFrame = SceneBuffer.prototype.addModelAnimFrame;
SceneBuffer.prototype.addModelAnimFrame = function (...args: any[]) {
    if (args[5] === "loc") bakedFrames++;
    return (addModelAnimFrame as any).apply(this, args);
};

async function rebuild(n: number, smooth = false) {
   
    bakedFrames = 0;
    const result: any = await new SdMapDataLoader().load(state, {
        mapX: 35, mapY: 47, maxLevel: 3, loadNpcs: false, smoothTerrain: true, minimizeDrawCalls: true,
        loadedTextureIds: new Set<number>(), locOnly: true, extraLocs: clouds(n), smoothLocAnimations: smooth,
    } as any);
    return { data: result.data, baked: bakedFrames };
}

const bytes = (v: any) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);

/** The vertex bytes each index range draws, so duplicated (unshared) vertices compare equal. */
function drawn(buf: any, idx: any, ranges: any, stride: number, out: string[]) {
    if (!ranges || typeof ranges !== "object") return;
    const list = Array.isArray(ranges) ? ranges : Object.values(ranges);
    for (const range of list as any[]) {
        if (Array.isArray(range) && typeof range[0] === "number") {
            let s = "";
            for (let i = range[0] / 4; i < range[0] / 4 + range[1]; i++) {
                s += bytes(buf).subarray(idx[i] * stride, idx[i] * stride + stride).toString("hex");
            }
            out.push(s + "|" + range[1] + "," + range[2]);
        } else drawn(buf, idx, range, stride, out);
    }
}

function picture(data: any) {
    const stride = data.vertexStride;
    const statics: string[] = [];
    for (const key of Object.keys(data)) {
        if (/DrawRanges/.test(key)) drawn(data.loc.vertices, data.loc.indices, data[key], stride, statics);
    }
    const animated = data.locsAnimated.map((loc: any) => {
        const frames: string[] = [];
        drawn(data.loc.vertices, data.loc.indices, loc.anim.frames, stride, frames);
        drawn(data.loc.vertices, data.loc.indices, loc.anim.framesAlpha, stride, frames);
        return JSON.stringify({ loc: { ...loc, anim: undefined }, frames, hdRoutes: loc.anim.hdRoutes, frameStarts: loc.anim.frameStarts });
    });
    return { statics, animated, clouds: data.locsAnimated.filter((l: any) => l.locId === CLOUD).length };
}

(async () => {
    // Warm-up fills the baked-frame cache, as the shrine's first load does.
    await rebuild(0);
    const cold = new Map<number, any>();
    // The first cloud bakes its own frames once; every rebuild after that reuses them.
    const one = await rebuild(1);
    const oneAgain = await rebuild(1);
    assert.equal(oneAgain.baked, 0, "a repeated loc-only rebuild re-bakes no animated loc frames");
    assert.deepEqual(picture(oneAgain.data), picture(one.data), "reused frames draw the same scene");

    for (const n of [2, 4, 3, 0]) {
        const first = await rebuild(n);
        const second = await rebuild(n);
        assert.equal(second.baked, 0, `${n} clouds: the next rebuild reuses every baked animated frame`);
        assert.deepEqual(picture(second.data), picture(first.data), `${n} clouds: reused frames draw the same scene`);
        cold.set(n, picture(first.data));
    }
    assert.equal(cold.get(2).clouds, 2, "both clouds are drawn");
    assert.equal(cold.get(4).clouds, 4, "all four clouds are drawn");
    assert.equal(cold.get(0).clouds, 0, "faded clouds are gone");
    assert.notDeepEqual(cold.get(4).animated.length, cold.get(0).animated.length, "clouds add animated locs");

    // Smoothed scenery animations bake blended steps; those are cached separately and reused too.
    const smoothA = await rebuild(2, true);
    const smoothB = await rebuild(2, true);
    assert.equal(smoothB.baked, 0, "smoothed frames are reused as well");
    assert.deepEqual(picture(smoothB.data), picture(smoothA.data), "reused smoothed frames draw the same scene");

    console.log("zulrah smoke loc rebuild tests passed");
    process.exit(0);
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
