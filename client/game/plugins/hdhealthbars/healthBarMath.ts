/**
 * HD Health Bars: the pure maths behind the bars (draining, trailing damage, colours, labels),
 * kept apart from drawing so it can be tested without a renderer.
 */

/** A colour as [r, g, b, a], each 0..1. */
export type Rgba = [number, number, number, number];

/** A config colour: 0xRRGGBB (opaque) or 0xAARRGGBB, as a number or a #hex string. */
export function argbToRgba(value: unknown, fallback = 0xff000000): Rgba {
    let v: number = fallback >>> 0;
    if (typeof value === "number" && Number.isFinite(value)) v = value >>> 0;
    else if (typeof value === "string") {
        const hex = value.trim().replace(/^#/, "");
        const parsed = parseInt(hex, 16);
        if (/^[0-9a-f]+$/i.test(hex) && Number.isFinite(parsed)) v = (hex.length <= 6 ? (parsed | 0xff000000) : parsed) >>> 0;
    }
    const alpha = v > 0xffffff ? (v >>> 24) & 0xff : 0xff;
    return [((v >>> 16) & 0xff) / 255, ((v >>> 8) & 0xff) / 255, (v & 0xff) / 255, alpha / 255];
}

export const clamp01 = (v: number): number => (!Number.isFinite(v) ? 0 : v < 0 ? 0 : v > 1 ? 1 : v);

/** The health fraction (0..1) a bar update settles on: health2 in definition width units. */
export function healthFraction(health2: number, defWidth: number): number {
    const width = Math.max(1, defWidth | 0);
    return clamp01((health2 | 0) / width);
}

/**
 * One bar's displayed state. `shown` is the animated fill, `trail` the recent-damage segment
 * that lags behind it.
 */
export type BarAnimation = {
    shown: number;
    trail: number;
    /** Where the current drain started, and when (ms). */
    from: number;
    startedAt: number;
    target: number;
    /** The last update's identity, to notice a new server update. */
    lastCycle: number;
    lastHealth2: number;
    /** The trail's value when it last grew, and when (ms); it holds for the delay after that. */
    trailFrom: number;
    trailAt: number;
    seenAt: number;
};

export function createBarAnimation(ratio: number, now: number, cycle: number, health2: number): BarAnimation {
    return {
        shown: ratio,
        trail: ratio,
        from: ratio,
        startedAt: now,
        target: ratio,
        lastCycle: cycle,
        lastHealth2: health2,
        trailFrom: ratio,
        trailAt: now,
        seenAt: now,
    };
}

export type DrainSettings = {
    smooth: boolean;
    /** Time for the fill to travel the whole bar (ms); a smaller change takes proportionally less. */
    durationMs: number;
    trail: boolean;
    trailDelayMs: number;
    /** Time for the trail to travel the whole bar (ms) once its delay is over. */
    trailDurationMs: number;
};

/**
 * Advances a bar to `now`. `ratio` is the target fraction from the latest update; `cycle` and
 * `health2` identify that update. A new update restarts the drain from where the fill is now, and
 * a drop raises the trail to where the fill (or the trail) was.
 */
export function advanceBar(
    anim: BarAnimation,
    ratio: number,
    cycle: number,
    health2: number,
    now: number,
    settings: DrainSettings,
): void {
    anim.seenAt = now;
    const isNew = cycle !== anim.lastCycle || health2 !== anim.lastHealth2 || ratio !== anim.target;
    if (isNew) {
        const before = Math.max(anim.shown, anim.trail);
        anim.from = anim.shown;
        anim.startedAt = now;
        anim.target = ratio;
        anim.lastCycle = cycle;
        anim.lastHealth2 = health2;
        if (ratio < before) {
            anim.trailFrom = before;
            anim.trail = before;
            anim.trailAt = now;
        }
    }

    if (!settings.smooth || settings.durationMs <= 0) {
        anim.shown = anim.target;
    } else {
        // Constant speed: the whole bar in durationMs.
        const travelled = (Math.max(0, now - anim.startedAt) / settings.durationMs);
        const distance = anim.target - anim.from;
        anim.shown =
            Math.abs(distance) <= travelled
                ? anim.target
                : anim.from + Math.sign(distance) * travelled;
    }

    if (!settings.trail) {
        anim.trail = anim.shown;
        return;
    }
    if (anim.trail <= anim.shown) {
        anim.trail = anim.shown;
        anim.trailFrom = anim.shown;
        return;
    }
    const held = now - anim.trailAt;
    if (held <= settings.trailDelayMs) return;
    if (settings.trailDurationMs <= 0) {
        anim.trail = anim.shown;
        return;
    }
    const drop = (held - settings.trailDelayMs) / settings.trailDurationMs;
    anim.trail = Math.max(anim.shown, anim.trailFrom - drop);
}

/** Green at full, yellow at half, red at empty. */
export function shiftColor(ratio: number): Rgba {
    const r = clamp01(ratio);
    if (r >= 0.5) {
        const t = (r - 0.5) * 2;
        return [1 - t, 0.8, 0, 1];
    }
    return [1, 0.8 * r * 2, 0, 1];
}

export type LabelMode = "off" | "percent" | "ratio";

/**
 * The text over a bar: a percentage, or the bar's own value out of its definition width (the
 * server sends health as a share of that width, not the hitpoints themselves).
 */
export function barLabel(mode: LabelMode, ratio: number, health2: number, defWidth: number): string | undefined {
    if (mode === "percent") return `${Math.round(clamp01(ratio) * 100)}%`;
    if (mode === "ratio") return `${Math.max(0, health2 | 0)}/${Math.max(1, defWidth | 0)}`;
    return undefined;
}

/**
 * The stock bar's own visibility for an entry (HealthBarOverlay): hidden before its cycle and
 * once its display time runs out; fading at the end when the definition fades.
 */
export function stockVisibility(
    gameCycle: number,
    cycle: number,
    cycleOffset: number,
    displayDuration: number,
    fadeOutStartCycle: number,
): { visible: boolean; alpha: number } {
    const elapsed = (gameCycle | 0) - (cycle | 0);
    if (elapsed < 0) return { visible: false, alpha: 0 };
    const remaining = (displayDuration | 0) + (cycleOffset | 0) - elapsed;
    if (remaining <= 0) return { visible: false, alpha: 0 };
    let alpha256 = 255;
    if (!((cycleOffset | 0) > elapsed) && fadeOutStartCycle >= 0) {
        alpha256 = Math.trunc((remaining << 8) / (displayDuration - fadeOutStartCycle));
    }
    const alpha = alpha256 >= 0 && alpha256 < 255 ? alpha256 / 255 : 1;
    return { visible: true, alpha };
}

/** The actor a stock entry belongs to, from its group key: ((npc ? 1 : 0) << 24) | serverId. */
export function actorFromGroupKey(
    groupKey: number | undefined,
): { kind: "npc" | "player"; serverId: number } | undefined {
    if (typeof groupKey !== "number") return undefined;
    return { kind: ((groupKey >>> 24) & 1) === 1 ? "npc" : "player", serverId: groupKey & 0xffffff };
}
