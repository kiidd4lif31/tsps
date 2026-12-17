import "./browser-self";
import assert from "node:assert/strict";

import { computeRoofPlaneLimit } from "../game/roof/RoofVisibility";
import { createDrawBackend } from "../render/DrawBackend";
import { newDrawRange, type DrawRange } from "../render/DrawRange";
import { SceneryDrawBundle } from "../render/webgpu/SceneryDrawBundle";

// 1. Underground dungeons (worldY >= 6400, e.g. Chasm of Fire 5789 at y=10048..10111)
//    cull planes above playerPlane even when tiles lack TILE_FLAG_UNDER_ROOF, while
//    outdoor areas (y < 6400) keep upper planes visible.
{
    const noRoofMap = { mapX: 22, mapY: 157, getTileRenderFlag: () => 0 };
    const maps: any = { getMap: () => noRoofMap, getMapForWorldTile: () => noRoofMap };

    assert.equal(
        computeRoofPlaneLimit(maps, 3, {
            playerRawPlane: 0,
            roofsHidden: false,
            cameraPitch: 200,
            cameraTile: { x: 1435, y: 10075 },
            playerTile: { x: 1435, y: 10078 },
            targetTile: { x: 1435, y: 10078 },
        }),
        0,
        "Chasm of Fire p0 should cull upper dungeon floors",
    );

    assert.equal(
        computeRoofPlaneLimit(maps, 3, {
            playerRawPlane: 1,
            roofsHidden: false,
            cameraPitch: 200,
            cameraTile: { x: 1435, y: 10075 },
            playerTile: { x: 1435, y: 10078 },
            targetTile: { x: 1435, y: 10078 },
        }),
        1,
        "Chasm of Fire p1 should cull p2 while keeping p0 chasm visible",
    );

    assert.equal(
        computeRoofPlaneLimit(maps, 3, {
            playerRawPlane: 0,
            roofsHidden: false,
            cameraPitch: 200,
            cameraTile: { x: 3090, y: 3490 },
            playerTile: { x: 3090, y: 3494 },
            targetTile: { x: 3090, y: 3494 },
        }),
        3,
        "Overworld open sky must still render all planes",
    );
}

// 2. MultiDrawBackend merges contiguous batchKey terrain ranges and skips redundant
//    drawIdRemapTexture uploads when the remap indices are unchanged.
{
    let textureUploads = 0;
    const mockTexture = {
        data: () => { textureUploads++; },
        resize: () => {},
        delete: () => {},
    };
    const mockApp: any = {
        createTexture2D: () => mockTexture,
    };
    const backend = createDrawBackend(true);
    backend.init(mockApp, {} as any);
    assert.equal(textureUploads, 1, "init uploads initial remap texture once");

    const r0 = newDrawRange(0, 6, 1); r0.batchKey = 42;
    const r1 = newDrawRange(24, 12, 1); r1.batchKey = 42; // contiguous: 0 + 6*4 = 24
    const r2 = newDrawRange(100, 9, 1); r2.batchKey = 42; // non-contiguous gap
    const r3 = newDrawRange(136, 3, 1); // no batchKey
    const ranges: DrawRange[] = [r0, r1, r2, r3];

    let lastNumDraws = -1;
    let lastCounts: number[] = [];
    const mockDrawCall: any = {
        offsets: new Int32Array(4),
        numElements: new Int32Array(4),
        numInstances: new Int32Array(4),
        numDraws: 4,
        uniform() { return this; },
        texture() { return this; },
        draw() {
            lastNumDraws = this.numDraws;
            lastCounts = Array.from(this.numElements.subarray(0, this.numDraws));
        },
    };

    backend.draw(mockDrawCall, ranges, [0, 1, 2, 3]);
    assert.equal(lastNumDraws, 3, "contiguous batchKey ranges r0+r1 merge into one multi-draw entry");
    assert.deepEqual(lastCounts, [18, 9, 3], "merged element count is 6 + 12 = 18");
    assert.equal(textureUploads, 2, "changed remap uploads once");

    backend.draw(mockDrawCall, ranges, [0, 1, 2, 3]);
    assert.equal(textureUploads, 2, "identical remap skips redundant GPU texture upload");
}

// 3. WebGPU SceneryDrawBundle backs off after repeated low-reuse invalidations so
//    continuously animated blocks (e.g. Chasm of Fire lava) stop churning GPURenderBundles,
//    while static blocks still bundle immediately on their 2nd identical frame.
{
    const bundle = new SceneryDrawBundle();
    let bundlesCreated = 0;
    let bundlesExecuted = 0;
    const device: any = {
        createRenderBundleEncoder: () => ({
            finish: () => { bundlesCreated++; return {}; },
        }),
    };
    const pass: any = {
        executeBundles: () => { bundlesExecuted++; },
    };
    const pipeline: any = {};
    const bindings: any[] = [{}];
    const desc: any = { colorFormats: [], depthStencilFormat: "depth24plus", sampleCount: 1 };

    // Animated block changing every 2 frames for 40 frames (20 animation ticks)
    for (let frame = 0; frame < 40; frame++) {
        bundle.commands.length = 0;
        const animOffset = (frame >> 1) * 12;
        bundle.commands.push(0, 12, 1, animOffset, 256, 6, 1, 40);
        bundle.draw(device, pass, pipeline, bindings, desc, () => {});
    }
    assert.ok(bundlesCreated <= 2, `animated block must stop churning bundles (got ${bundlesCreated})`);

    // Static block: bundles on frame 2 (first repeat)
    let staticBuilds = 0;
    const staticDevice: any = {
        createRenderBundleEncoder: () => ({
            finish: () => { staticBuilds++; return {}; },
        }),
    };
    const staticBundle = new SceneryDrawBundle();
    for (let frame = 0; frame < 3; frame++) {
        staticBundle.commands.length = 0;
        staticBundle.commands.push(0, 12, 1, 0, 256, 6, 1, 40);
        staticBundle.draw(staticDevice, pass, pipeline, bindings, desc, () => {});
    }
    assert.equal(staticBuilds, 1, "static block bundles on its first repeat");
}

console.log("dungeon FPS optimizations ok");
