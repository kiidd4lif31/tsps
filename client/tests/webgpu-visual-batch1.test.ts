import "./browser-self";
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import Denque from "denque";

import { getMapSquareId } from "../rs/map/MapFileIndex";
import { LoginSceneHold } from "../render/render/loginSceneHold";

require.extensions[".glsl"] = (module, file) => { module.exports = fs.readFileSync(file, "utf8"); };
for (const ext of [".png", ".jpg", ".webp"]) require.extensions[ext] = (module, file) => { module.exports = file; };
const { WebGPURenderer } = require("../render/webgpu/WebGPURenderer");
const { WebGPUMapSquare } = require("../render/webgpu/WebGPUMapSquare");
const { downsampleRgba2x } = require("../render/webgpu/WorldResources");

test("downsampleRgba2x box-filters 2x2 RGBA texels with rounding", () => {
    const src = new Uint8Array([
        0, 4, 8, 255,   4, 8, 12, 255,
        8, 12, 16, 255, 12, 16, 20, 255,
    ]);
    const dst = downsampleRgba2x(src, 2);
    assert.equal(dst.length, 4);
    assert.deepEqual([...dst], [6, 10, 14, 255]);
});

test("applyReadyMaps clears loadingMapIds when dropping a stale locVersion map build", (t) => {
    t.mock.method(WebGPUMapSquare, "cancelPreparedLoad", () => {});
    const mapId = getMapSquareId(50, 50);
    const loadingMapIds = new Set<number>([mapId]);
    const renderer: any = {
        world: {},
        loginSceneHold: new LoginSceneHold(),
        osrsClient: { gameState: 30 },
        mapManager: {
            mapSquares: new Map(),
            loadingMapIds,
            isMapInTargetGrid: () => true,
        },
        locUpdates: { isCurrent: () => false },
        mapsToLoad: new Denque([{ mapData: { mapX: 50, mapY: 50 }, locVersion: 1 }]),
    };
    WebGPURenderer.prototype["applyReadyMaps"].call(renderer, 1);
    assert.equal(renderer.mapsToLoad.length, 0);
    assert.equal(loadingMapIds.has(mapId), false, "stale locVersion drop must clear loadingMapIds");
});

test("clearSessionCaches resets loginSceneHold", (t) => {
    t.mock.method(WebGPUMapSquare, "cancelPreparedLoads", () => {});
    const hold = new LoginSceneHold();
    assert.equal(hold.shouldHold(1000, false, false), false);
    assert.equal(hold.shouldHold(1010, true, false), false, "hold stays finished until reset");

    const renderer: any = {
        loginSceneHold: hold,
        setSkybox() {},
        mapLoadEpoch: 0,
        cancelObsoleteSceneBuilds() {},
        device: {},
        locUpdates: { dispose() {} },
        locOverrides: new Map(),
        addedLocs: new Map(),
        locSpawns: new Map(),
        terrainOverrides: new Map(),
        mapRegionReplacements: new Map(),
        mapsToLoad: new Denque(),
        worldEntityOverlays: new Map(),
        worldEntities: new Map(),
    };
    WebGPURenderer.prototype.clearSessionCaches.call(renderer);
    assert.equal(hold.shouldHold(2000, true, false), true, "clearSessionCaches must reset loginSceneHold for next login");
});
