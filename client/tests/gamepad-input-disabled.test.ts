import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Plugged-in controllers are ignored: the client never tracks gamepad connect/disconnect,
// getGamepad() reports no controller, and the renderer's controller handling therefore does nothing.

const noop = () => {};
const windowListeners = new Map<string, Set<(event: any) => void>>();
const canvasListeners = new Map<string, (event: any) => void>();
const canvas: any = {
    style: {},
    addEventListener: (name: string, callback: (event: any) => void) => canvasListeners.set(name, callback),
    removeEventListener: noop,
    contains: (node: unknown) => node === canvas,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
    clientWidth: 640, clientHeight: 480, width: 640, height: 480,
};
(globalThis as any).window ??= {
    addEventListener: (name: string, callback: (event: any) => void) => {
        if (!windowListeners.has(name)) windowListeners.set(name, new Set());
        windowListeners.get(name)!.add(callback);
    },
    removeEventListener: (name: string, callback: (event: any) => void) => windowListeners.get(name)?.delete(callback),
    devicePixelRatio: 1,
};
(globalThis as any).document ??= { addEventListener: noop, removeEventListener: noop };

let polls = 0;
const pad = {
    index: 0, id: "Test Pad", connected: true, mapping: "standard",
    axes: [1, -1, 1, -1],
    buttons: Array.from({ length: 17 }, () => ({ pressed: true, touched: true, value: 1 })),
};
Object.defineProperty(globalThis, "navigator", {
    value: { getGamepads: () => { polls++; return [pad]; }, userAgent: "node", maxTouchPoints: 0 },
    configurable: true,
});

async function main() {
    const { InputManager, GAMEPAD_INPUT_ENABLED } = await import("../game/InputManager");
    assert.equal(GAMEPAD_INPUT_ENABLED, false, "gamepad input is switched off");

    const input = new InputManager();
    input.init(canvas);
    assert.equal(windowListeners.get("gamepadconnected")?.size ?? 0, 0, "no gamepadconnected listener");
    assert.equal(windowListeners.get("gamepaddisconnected")?.size ?? 0, 0, "no gamepaddisconnected listener");

    // Even if a controller index were recorded, the connected controller is never reported.
    assert.equal(input.getGamepad(), null, "no controller before connecting");
    input.gamepadIndex = 0;
    assert.equal(input.getGamepad(), null, "a connected controller is ignored");
    assert.equal(polls, 0, "navigator.getGamepads() is never polled");

    // The renderer still reads the controller through getGamepad(), so it gets nothing to act on.
    const renderer = readFileSync(new URL("../game/GameRenderer.ts", import.meta.url), "utf8");
    const start = renderer.indexOf("handleControllerInput(deltaTime: number) {");
    assert.ok(start >= 0, "GameRenderer has controller handling");
    const body = renderer.slice(start, renderer.indexOf(String.fromCharCode(10) + "    }", start));
    assert.ok(body.includes("inputManager.getGamepad()"), "controller handling goes through InputManager.getGamepad()");

    input.cleanUp();
    console.log("ok");
}
main().catch((error) => { console.error(error); process.exit(1); });
