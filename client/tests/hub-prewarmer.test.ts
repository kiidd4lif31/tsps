import assert from "node:assert/strict";
import {
    COMMON_HUB_SQUARES,
    HubPrewarmer,
    canPrewarmHubs,
    type HubPrewarmPolicy,
} from "../game/worker/HubPrewarmer";

const desktopHigh: HubPrewarmPolicy = {
    tier: "high",
    cachePrefetch: true,
    mapSquareCacheLimit: 256,
    facts: { handheld: false },
};

async function main(): Promise<void> {
    // Hub coordinates match Edgeville (3089,3502), GE (3164,3487), Boss Rush Hub (3327,4755).
    assert.deepEqual(
        COMMON_HUB_SQUARES.map((t) => [t.mapX, t.mapY]),
        [[48, 54], [49, 54], [51, 74]],
    );

    // PerformancePolicy guard checks.
    assert.equal(canPrewarmHubs(desktopHigh, false), true);
    assert.equal(canPrewarmHubs(desktopHigh, true), false, "noPrefetch disables hub prewarm");
    assert.equal(canPrewarmHubs({ ...desktopHigh, facts: { handheld: true } }), false, "handhelds skip hub prewarm");
    assert.equal(canPrewarmHubs({ ...desktopHigh, cachePrefetch: false }), false, "cachePrefetch=false skips hub prewarm");
    assert.equal(canPrewarmHubs({ ...desktopHigh, tier: "low" }), false, "low tier skips hub prewarm");
    assert.equal(canPrewarmHubs({ ...desktopHigh, mapSquareCacheLimit: 64 }), false, "small cache budget skips hub prewarm");

    // Prewarms missing hubs sequentially after settle delay and skips already-loaded squares.
    const warmed: string[] = [];
    const prewarmer = new HubPrewarmer({
        isAllowed: () => true,
        isBusy: () => false,
        hasSquare: (x, y) => x === 48 && y === 54, // Edgeville already on screen
        warmSquare: async (target) => {
            warmed.push(`${target.mapX},${target.mapY}`);
        },
        settleDelayMs: 10,
        betweenSquaresMs: 5,
    });
    prewarmer.notifyIdle();
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(warmed, ["49,54", "51,74"], "Edgeville skipped because already loaded; GE and Boss Rush Hub warmed");
    assert.equal(prewarmer.warmedCount, 3);

    // Cancelling aborts in-flight worker load immediately when player moves/teleports.
    let aborted = false;
    let startedSecond = false;
    let releaseFirst!: () => void;
    const cancellable = new HubPrewarmer({
        isAllowed: () => true,
        isBusy: () => false,
        hasSquare: () => false,
        warmSquare: async (target, signal) => {
            if (target.mapX === 48) {
                signal.addEventListener("abort", () => { aborted = true; releaseFirst(); }, { once: true });
                await new Promise<void>((r) => { releaseFirst = r; });
            } else {
                startedSecond = true;
            }
        },
        settleDelayMs: 5,
        betweenSquaresMs: 5,
    });
    cancellable.notifyIdle();
    await new Promise((r) => setTimeout(r, 20));
    cancellable.cancel();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(aborted, true, "cancel() aborts in-flight prewarm signal");
    assert.equal(startedSecond, false, "cancel() prevents subsequent squares from starting");
    assert.equal(cancellable.warmedCount, 0, "aborted square is not marked warmed");

    // Never starts while active streaming is busy.
    let calledWhileBusy = false;
    const busyPrewarmer = new HubPrewarmer({
        isAllowed: () => true,
        isBusy: () => true,
        hasSquare: () => false,
        warmSquare: async () => { calledWhileBusy = true; },
        settleDelayMs: 5,
        betweenSquaresMs: 5,
    });
    busyPrewarmer.notifyIdle();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(calledWhileBusy, false, "busy renderer blocks prewarm");

    console.log("hub-prewarmer ok");
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
