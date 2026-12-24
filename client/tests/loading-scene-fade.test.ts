import "./browser-self";
import assert from "node:assert/strict";
import { test } from "node:test";

import { GameState } from "../game/login";
import { LoadingMessageOverlay } from "../ui/devoverlay/LoadingMessageOverlay";

function recordingContext(calls: string[]): any {
    return new Proxy({}, {
        get: (_target, key) => key === "measureText"
            ? () => ({ width: 100 })
            : key === "canvas" ? { width: 765, height: 503 } : (..._args: unknown[]) => calls.push(String(key)),
        set: () => true,
    });
}

(globalThis as any).document ??= {
    createElement: () => ({ width: 0, height: 0, getContext: () => recordingContext([]) }),
};

const at = (time: number): any => ({ time, delta: 16, resolution: { width: 765, height: 503 }, state: {}, helpers: {} });

test("triggerSceneFade draws a short fade that completes after durationMs", () => {
    const machine: any = { getState: () => GameState.LOGGED_IN, subscribe: () => () => {} };
    const overlay = new LoadingMessageOverlay(machine);
    assert.equal(overlay.isVisible(), false);

    overlay.triggerSceneFade(180);
    assert.equal(overlay.isVisible(), true);

    overlay.update(at(1000));
    assert.equal(overlay.isVisible(), true);
    const midCalls: string[] = [];
    overlay.update(at(1090));
    overlay.drawTo2D(recordingContext(midCalls));
    assert.ok(midCalls.includes("fillRect"), "fade draws translucent cover mid-transition");

    overlay.update(at(1200));
    assert.equal(overlay.isVisible(), false, "fade finishes cleanly after 180ms");
});
