import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { inject } from "@runelite/client/plugins/PluginInjector";
import { HdHealthBarsConfig, HealthLabel } from "../game/plugins/hdhealthbars/HdHealthBarsConfig";
import { HdHealthBarsPlugin } from "../game/plugins/hdhealthbars/HdHealthBarsPlugin";
import {
    activeHealthBarRenderer,
    type HealthBarDrawContext,
    type HealthBarQuad,
} from "../game/plugins/hdhealthbars/HealthBarRenderHook";
import {
    actorFromGroupKey,
    advanceBar,
    argbToRgba,
    barLabel,
    createBarAnimation,
    healthFraction,
    shiftColor,
    stockVisibility,
    type DrainSettings,
} from "../game/plugins/hdhealthbars/healthBarMath";
import { readFileSync as read } from "node:fs";

const near = (a: number, b: number, msg: string, eps = 1e-9) =>
    assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

const drain: DrainSettings = {
    smooth: true, durationMs: 400, trail: true, trailDelayMs: 500, trailDurationMs: 600,
};

// --- Defaults ---------------------------------------------------------------------------------
assert.equal(HdHealthBarsPlugin.descriptor.enabledByDefault, false, "off by default");
assert.equal(HdHealthBarsPlugin.descriptor.name, "HD Health Bars");
assert.match(readFileSync(join(__dirname, "../runelite/client/plugins/index.ts"), "utf8"), /^    HdHealthBarsPlugin,$/m, "listed in the plugin list");
const defaults = Object.fromEntries(
    Object.entries(HdHealthBarsConfig.items).map(([k, v]: [string, any]) => [k, v.default]),
);
assert.deepEqual(defaults, {
    replaceStock: true,
    width: 40,
    thickness: 6,
    borderThickness: 1,
    fullColor: 0xff00c000,
    emptyColor: 0xff400000,
    borderColor: 0xff000000,
    colorShift: true,
    smoothDrain: true,
    drainDuration: 350,
    damageTrail: true,
    trailColor: 0xffffe080,
    trailDelay: 500,
    trailDuration: 600,
    label: HealthLabel.OFF,
    showSelf: true,
    showOtherPlayers: true,
    showNpcs: true,
});

// --- Fractions, labels, colours, actors -------------------------------------------------------
near(healthFraction(15, 30), 0.5, "half");
near(healthFraction(40, 30), 1, "clamped");
near(healthFraction(0, 30), 0, "empty");
assert.equal(barLabel("off", 0.5, 15, 30), undefined);
assert.equal(barLabel("percent", 0.456, 14, 30), "46%");
assert.equal(barLabel("ratio", 0.5, 15, 30), "15/30");
assert.deepEqual(argbToRgba(0xff00c000), [0, 192 / 255, 0, 1]);
assert.deepEqual(argbToRgba(0x80000000), [0, 0, 0, 128 / 255], "alpha kept");
assert.deepEqual(argbToRgba("#ff0000"), [1, 0, 0, 1]);
assert.deepEqual(shiftColor(1), [0, 0.8, 0, 1], "green at full");
assert.deepEqual(shiftColor(0.5), [1, 0.8, 0, 1], "yellow at half");
assert.deepEqual(shiftColor(0), [1, 0, 0, 1], "red at empty");
assert.deepEqual(actorFromGroupKey((1 << 24) | 77), { kind: "npc", serverId: 77 });
assert.deepEqual(actorFromGroupKey(5), { kind: "player", serverId: 5 });
assert.equal(actorFromGroupKey(undefined), undefined);

// --- Stock visibility: same rules as HealthBarOverlay ----------------------------------------
assert.deepEqual(stockVisibility(90, 100, 0, 70, -1), { visible: false, alpha: 0 }, "before its cycle");
assert.deepEqual(stockVisibility(150, 100, 0, 70, -1), { visible: true, alpha: 1 });
assert.deepEqual(stockVisibility(170, 100, 0, 70, -1), { visible: false, alpha: 0 }, "expired");
assert.deepEqual(stockVisibility(140, 100, 20, 70, -1), { visible: true, alpha: 1 }, "cycleOffset extends it");
near(stockVisibility(160, 100, 0, 70, 50).alpha, Math.trunc((10 << 8) / 20) / 255, "fade");

// --- Draining ---------------------------------------------------------------------------------
{
    // A bar first seen at 80% shows 80% straight away.
    const a = createBarAnimation(0.8, 0, 100, 24);
    advanceBar(a, 0.8, 100, 24, 0, drain);
    near(a.shown, 0.8, "initial");

    // Hit down to 30% at t=1000: the fill drains at full-bar speed, half a bar in 200ms.
    advanceBar(a, 0.3, 130, 9, 1000, drain);
    near(a.shown, 0.8, "starts where it was");
    near(a.trail, 0.8, "trail holds the old value");
    advanceBar(a, 0.3, 130, 9, 1100, drain);
    near(a.shown, 0.55, "halfway through the drain (a half-bar drop takes half the duration)");
    advanceBar(a, 0.3, 130, 9, 1200, drain);
    near(a.shown, 0.3, "drain done after 0.5 bar * 400ms");
    near(a.trail, 0.8, "trail still held");
    near(a.trail, 0.8, "trail held through its 500ms delay");
    advanceBar(a, 0.3, 130, 9, 1500, drain);
    near(a.trail, 0.8, "delay ends at 500ms");
    advanceBar(a, 0.3, 130, 9, 1800, drain);
    near(a.trail, 0.3, "trail caught up after 300ms (0.5 bar * 600ms)");

    // Healing animates upward, and the trail never lags above on a heal... it follows the fill.
    advanceBar(a, 0.9, 160, 27, 2000, drain);
    advanceBar(a, 0.9, 160, 27, 2120, drain);
    near(a.shown, 0.6, "healing part way");
    near(a.trail, 0.6, "no trail on a heal");
    advanceBar(a, 0.9, 160, 27, 3000, drain);
    near(a.shown, 0.9, "healed");

    // A second hit mid-drain restarts from the current fill and lifts the trail to the higher value.
    advanceBar(a, 0.6, 190, 18, 4000, drain);
    advanceBar(a, 0.6, 190, 18, 4040, drain);
    near(a.shown, 0.8, "mid-drain");
    advanceBar(a, 0.2, 220, 6, 4040, drain);
    near(a.trail, 0.9, "trail from the pre-hit trail/fill max");
    advanceBar(a, 0.2, 220, 6, 4080, drain);
    near(a.shown, 0.7, "continues from where it was");
}
{
    const off: DrainSettings = { ...drain, smooth: false, trail: false };
    const a = createBarAnimation(1, 0, 1, 30);
    advanceBar(a, 0.25, 2, 8, 10, off);
    near(a.shown, 0.25, "no smoothing: jumps");
    near(a.trail, 0.25, "no trail");
}

// --- The plugin in the stock draw path --------------------------------------------------------
async function main(): Promise<void> {
    const config = inject(ConfigManager);
    const set = (key: string, value: unknown) => config.setConfigValue(HdHealthBarsConfig, key as any, value);

    assert.equal(activeHealthBarRenderer(), undefined, "nothing hooked before the plugin starts");
    const plugin = new HdHealthBarsPlugin();
    let clock = 0;
    plugin.now = () => clock;
    await plugin.start();
    assert.equal(activeHealthBarRenderer(), plugin, "hooked while running");

    const quads: HealthBarQuad[] = [];
    const ctx = (over: Partial<HealthBarDrawContext> = {}, entry: Partial<HealthBarDrawContext["entry"]> = {}): HealthBarDrawContext => ({
        entry: { worldX: 0, worldZ: 0, plane: 0, health: 30, health2: 30, cycle: 100, cycleOffset: 0, defId: 0,
            groupKey: (1 << 24) | 9, ...entry } as any,
        gameCycle: 120,
        visualScale: 1,
        stack: -2,
        defWidth: 30,
        displayDuration: 70,
        fadeOutStartCycle: -1,
        localPlayerId: 1,
        whiteTexture: () => "white",
        textTexture: (t) => ({ texture: `text:${t}`, w: 10, h: 8 }),
        quad: (q) => quads.push(q),
        ...over,
    });

    // Full NPC bar: border, empty background, fill; takes the stock slot.
    let r = plugin.drawHealthBar(ctx());
    assert.equal(r.drawn, true, "replaces the stock bar");
    assert.equal(r.stack, -2 + 6 + 2 + 2, "stack advanced past the HD bar");
    assert.equal(quads.length, 3, "border, background, fill");
    assert.equal(quads[2].w, 40, "full fill is the configured width");
    assert.equal(quads[1].h, 6, "configured thickness");

    // Damage: fill drains, trail shows between fill and old value.
    quads.length = 0;
    clock = 1000;
    plugin.drawHealthBar(ctx({}, { health2: 15, cycle: 110 }));
    quads.length = 0;
    clock = 1100;
    plugin.drawHealthBar(ctx({}, { health2: 15, cycle: 110 }));
    const fill = quads[quads.length - 1];
    const trail = quads[quads.length - 2];
    assert.ok(fill.w < 40 && fill.w > 20, `fill draining: ${fill.w}`);
    assert.equal(trail.w + fill.w, 40, "trail reaches the old value");

    // Label.
    set("label", HealthLabel.PERCENT);
    quads.length = 0;
    plugin.drawHealthBar(ctx({}, { health2: 15, cycle: 110 }));
    assert.ok(quads.some((q) => q.texture === "text:50%"), "percent label");
    set("label", HealthLabel.OFF);

    // Actor filters: excluded actors keep the stock bar.
    set("showNpcs", false);
    assert.equal(plugin.drawHealthBar(ctx()).drawn, false, "NPCs off: stock bar stays");
    set("showNpcs", true);
    set("showSelf", false);
    assert.equal(plugin.drawHealthBar(ctx({}, { groupKey: 1 })).drawn, false, "self off");
    assert.equal(plugin.drawHealthBar(ctx({}, { groupKey: 2 })).drawn, true, "other players still on");
    set("showSelf", true);
    set("showOtherPlayers", false);
    assert.equal(plugin.drawHealthBar(ctx({}, { groupKey: 2 })).drawn, false, "other players off");
    assert.equal(plugin.drawHealthBar(ctx({}, { groupKey: 1 })).drawn, true, "self still on");
    set("showOtherPlayers", true);

    // Expired entry: not drawn, stock path skips it too.
    assert.equal(plugin.drawHealthBar(ctx({ gameCycle: 500 })).drawn, false, "expired");

    // Replace off: draws above the stock bar and leaves the stock bar to draw.
    set("replaceStock", false);
    quads.length = 0;
    assert.equal(plugin.drawHealthBar(ctx()).drawn, false, "stock bar kept");
    assert.ok(quads.length > 0, "HD bar still drawn above it");
    set("replaceStock", true);

    await plugin.stop();
    assert.equal(activeHealthBarRenderer(), undefined, "unhooked when stopped: stock rendering as before");

    // Stock rendering is guarded: both renderers only consult the hook, and draw stock otherwise.
    for (const file of ["ui/devoverlay/HealthBarOverlay.ts", "render/webgpu/overlays/HealthBarLayer.ts"]) {
        const src = readFileSync(join(__dirname, "..", file), "utf8");
        assert.match(src, /const pluginBars = activeHealthBarRenderer\(\);\s*if \(pluginBars\) \{/, `${file}: guarded hook`);
        assert.match(src, /if \(result\.drawn\) \{/, `${file}: stock skipped only when the plugin drew`);
    }
    console.log("hd-health-bars-plugin: ok");
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
