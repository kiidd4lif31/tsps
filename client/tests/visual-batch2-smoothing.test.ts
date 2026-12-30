import assert from "node:assert/strict";
import { test } from "node:test";

import { Curve } from "../rs/model/skeletal/Curve";
import {
    interpolationKey,
    nextSkeletalFrame,
    sequenceInterpolation,
    skeletalSampleFrame,
} from "../rs/model/seq/FrameInterpolation";
import { glideYaw, shortestYawDelta } from "../game/ecs/RenderGlide";
import { PlayerEcs } from "../game/ecs/PlayerEcs";
import { NpcEcs } from "../game/ecs/NpcEcs";

test("Curve.getValue returns exact integer ticks and linearly interpolates fractional ticks", () => {
    const curve = new Curve(0);
    curve.startTick = 2;
    curve.endTick = 5;
    curve.minValue = -1;
    curve.maxValue = 99;
    curve.values = new Float32Array([10, 20, 40, 80]);

    assert.equal(curve.getValue(1), -1);
    assert.equal(curve.getValue(6), 99);
    assert.equal(curve.getValue(2), 10);
    assert.equal(curve.getValue(3), 20);
    assert.equal(curve.getValue(5), 80);
    assert.equal(curve.getValue(2.5), 15);
    assert.equal(curve.getValue(3.25), 25);
    assert.equal(curve.getValue(4.5), 60);
});

test("skeletal sequenceInterpolation samples fractional frames when smoothing is on and keeps distinct cache keys", () => {
    const skeletalSeq: any = {
        isSkeletalSeq: () => true,
        getSkeletalDuration: () => 10,
        frameStep: -1,
        looping: false,
        maxLoops: 1,
    };

    const blendHalf = sequenceInterpolation(skeletalSeq, 3, 0, {} as any, "action", 0, 0.5);
    assert.deepEqual(blendHalf, { next: 4, alpha: 0.5 });
    assert.equal(skeletalSampleFrame(3, 10, blendHalf), 3.5);
    assert.equal(skeletalSampleFrame(3, 10, undefined), 3, "smoothing off stays integer");

    // Outside a frame (renderFraction = 1), alpha is 0 so game logic / exact cycle reads integer pose.
    const outside = sequenceInterpolation(skeletalSeq, 3, 0, {} as any, "action", 0, 1);
    assert.deepEqual(outside, { next: 4, alpha: 0 });
    assert.equal(skeletalSampleFrame(3, 10, outside), 3);

    // Distinct cache keys prevent fractional poses from colliding with integer keys.
    assert.notEqual(interpolationKey({ base: blendHalf }), interpolationKey(undefined));
    assert.notEqual(interpolationKey({ base: blendHalf }), interpolationKey({ base: outside }));

    // Terminal action frame has no next frame; movement loops back to 0 without interpolating backwards across the curve.
    assert.equal(nextSkeletalFrame(skeletalSeq, 9, 10, "action", 0), undefined);
    const loopMove = sequenceInterpolation(skeletalSeq, 9, 0, {} as any, "movement", 0, 0.5);
    assert.equal(loopMove?.next, 0);
    assert.equal(skeletalSampleFrame(9, 10, loopMove), 9, "wraparound does not interpolate backwards");
});

test("shortestYawDelta and glideYaw interpolate shortest arc across 0/2048 wrap and skip large snaps", () => {
    assert.equal(shortestYawDelta(2032, 16), 32);
    assert.equal(shortestYawDelta(16, 2032), -32);
    assert.equal(glideYaw(2032, 16, 0), 2032);
    assert.equal(glideYaw(2032, 16, 0.5), 0);
    assert.equal(glideYaw(2032, 16, 1), 16);
    // 180-degree snap (> MAX_GLIDE_YAW) does not glide
    assert.equal(glideYaw(0, 1024, 0.5), 1024);
});

test("PlayerEcs glides yaw between cycle ends and resets on setRotationImmediate", () => {
    const ecs = new PlayerEcs();
    const idx = ecs.allocatePlayer(1);
    const e = ecs as any;
    e.x[idx] = e.prevX[idx] = e.srvNextX[idx] = e.srvLastX[idx] = 10 * 128 + 64;
    e.y[idx] = e.prevY[idx] = e.srvNextY[idx] = e.srvLastY[idx] = 10 * 128 + 64;
    e.srvT[idx] = 1;
    ecs.setRotationImmediate(idx, 100);
    e.targetRot[idx] = 164;

    // First cycle turns by turnStep (32) toward 164 -> 132
    ecs.updateClient(1);
    const afterFirst = ecs.getRotation(idx);
    assert.ok(afterFirst > 100 && afterFirst <= 164, `expected turn toward 164, got ${afterFirst}`);

    // Mid-frame renderFraction interpolates between cycleEndRot (100) and current rotation
    ecs.setRenderFraction(0.5);
    const mid = ecs.getRotation(idx);
    assert.ok(mid > 100 && mid < afterFirst, `expected mid-frame yaw between 100 and ${afterFirst}, got ${mid}`);
    ecs.setRenderFraction(1);
    assert.equal(ecs.getRotation(idx), afterFirst, "outside a frame returns exact cycle yaw");

    // Immediate snap clears glide history
    ecs.setRotationImmediate(idx, 500);
    ecs.setRenderFraction(0.25);
    assert.equal(ecs.getRotation(idx), 500, "setRotationImmediate must not glide from old yaw");
    ecs.setRenderFraction(1);
});

test("NpcEcs glides yaw between cycle ends and resets on setRotationImmediate", () => {
    const ecs = new NpcEcs();
    const id = ecs.createNpc(50, 53, 1, 1, 320, 320, 0, 2032, 2, 2, 64, false);
    ecs.setServerMapping(id, 4);

    // Cycle turns NPC across 0/2048 wrap from 2032 to 32 (+48 -> midpoint 2032+24 = 8)
    ecs.setRotation(id, 32);
    ecs.updateClient(1);
    assert.equal(ecs.getRotation(id), 32);

    ecs.setRenderFraction(0.5);
    assert.equal(ecs.getRotation(id), 8, "mid-frame NPC yaw crosses 0/2048 smoothly");
    ecs.setRenderFraction(1);
    assert.equal(ecs.getRotation(id), 32);

    ecs.setRotationImmediate(id, 1200);
    ecs.setRenderFraction(0.5);
    assert.equal(ecs.getRotation(id), 1200, "setRotationImmediate must snap without gliding");
    ecs.setRenderFraction(1);
});
