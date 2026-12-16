import assert from "node:assert/strict";

import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { inject } from "@runelite/client/plugins/PluginInjector";
import { StatusBarsConfig, StatusBarsPlugin } from "../game/plugins/statusbars/StatusBarsPlugin";

// Status Bars can be moved: Alt-drag moves them, the offset is saved in the plugin's config,
// Alt + right-click on them or the "Reset position" setting puts them back beside the inventory.
const noop = () => {};
const canvas: any = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), width: 800, height: 600, clientWidth: 800, clientHeight: 600 };
(globalThis as any).window ??= { addEventListener: noop, removeEventListener: noop, devicePixelRatio: 1 };

const ANCHOR = (548 << 16) | 80;
const anchor = { _absX: 550, _absY: 200, _absWidth: 190, _absHeight: 260, width: 190, height: 260 };
const filters: any[] = [];
const client: any = {
    widgetManager: {
        rootInterface: 548,
        getWidgetByUid: (uid: number) => (uid === ANCHOR ? anchor : undefined),
        isEffectivelyHidden: () => false,
    },
    varManager: { getVarp: () => 0, getVarbit: () => 0 },
    cs2Vm: { context: { getStatLevel: () => 50, getStatBase: () => 99, getRunEnergy: () => 10000 } },
    inputManager: {
        element: canvas,
        addInputFilter: (f: any) => { filters.push(f); return () => { filters.splice(filters.indexOf(f), 1); }; },
    },
};

const config = inject(ConfigManager);
const rects: any[] = [];
const context: any = {
    renderer: { drawRect: (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h }), drawTexture: noop },
    fontLoader: () => undefined,
    sprite: () => undefined,
};

const mouse = (x: number, y: number, extra: object = {}) =>
    ({ clientX: x, clientY: y, button: 0, altKey: false, ...extra }) as any;

async function main() {
    const plugin = new StatusBarsPlugin(client);
    await plugin.start();
    assert.equal(filters.length, 1, "listens for input while started");
    const before = plugin.widgetOverlay.draw(context);
    assert.equal(before.length, 2, "two bars beside the inventory");
    assert.deepEqual(plugin.offset(), [0, 0]);

    // Without Alt, a press on the bars is left to the game.
    assert.equal(plugin.onInput("mousePressed", mouse(before[0].x + 2, before[0].y + 2)), false);

    // Alt-drag the left bar 40 right and 30 down.
    assert.equal(plugin.onInput("mousePressed", mouse(before[0].x + 2, before[0].y + 2, { altKey: true })), true, "Alt-press on a bar starts the drag");
    (plugin as any).onDragMove(mouse(before[0].x + 42, before[0].y + 32, { altKey: true }));
    assert.deepEqual(plugin.offset(), [40, 30], "follows the mouse while dragging");
    (plugin as any).onDragEnd(mouse(before[0].x + 42, before[0].y + 32));
    assert.equal(config.getConfiguration("statusbars", "offsetX"), "40", "saved in the plugin config");
    assert.equal(config.getConfiguration("statusbars", "offsetY"), "30");

    const moved = plugin.widgetOverlay.draw(context);
    assert.equal(moved[0].x, before[0].x + 40);
    assert.equal(moved[0].y, before[0].y + 30);
    assert.equal(moved[1].x, before[1].x + 40, "both bars move together");

    // A new plugin (a reload) reads the saved offset.
    const reloaded = new StatusBarsPlugin(client);
    assert.deepEqual(reloaded.offset(), [40, 30], "position kept across reloads");

    // Alt + right-click on the moved bars resets them.
    assert.equal(plugin.onInput("mousePressed", mouse(moved[1].x + 2, moved[1].y + 2, { altKey: true, button: 2 })), true);
    assert.deepEqual(plugin.offset(), [0, 0]);
    const back = plugin.widgetOverlay.draw(context);
    assert.equal(back[0].x, before[0].x);
    assert.equal(back[0].y, before[0].y);

    // The "Reset position" setting resets too, then unticks itself.
    config.setConfigValue(StatusBarsConfig, "offsetX", 15);
    config.setConfigValue(StatusBarsConfig, "offsetY", -10);
    assert.deepEqual(plugin.offset(), [15, -10]);
    config.setConfigValue(StatusBarsConfig, "resetPosition", true);
    plugin.onConfigChanged({ getGroup: () => "statusbars", getKey: () => "resetPosition" } as any);
    assert.deepEqual(plugin.offset(), [0, 0], "Reset position puts them back");
    assert.equal(config.getConfig(StatusBarsConfig).resetPosition(), false, "and unticks itself");

    await plugin.stop();
    assert.equal(filters.length, 0, "stops listening");
    console.log("status-bars-drag: ok");
}

main().catch((error) => { console.error(error); process.exit(1); });
