/**
 * Where an actor is drawn between two client cycles.
 *
 * The native client moves actors every frame, by the time the frame took; only the facing and
 * the animation choice run on the 20 ms cycle. Here movement runs on the cycle, so a frame is
 * drawn part of the way from the position at the end of the previous cycle to the current one.
 * The path is the same; it is shown at most one cycle late.
 *
 * `fraction` is how far the frame is into the current cycle (0 to 1). Outside a frame it is 1,
 * so game logic always reads the cycle position.
 */

/** The fastest step is 16 units a cycle (running). A larger jump is a teleport: not glided. */
export const MAX_GLIDE_UNITS = 64;

/** Largest per-cycle yaw turn (OSRS 0..2047 units) that glides; larger jumps are snaps. */
export const MAX_GLIDE_YAW = 256;

/** Shortest-arc signed delta in OSRS yaw units (-1024..1023), mod 2048. */
export function shortestYawDelta(from: number, to: number): number {
    let delta = ((to | 0) - (from | 0)) & 2047;
    if (delta >= 1024) delta -= 2048;
    return delta;
}

/** Drawn yaw between `from` and `to` along the shortest arc (0..2047). */
export function glideYaw(from: number, to: number, fraction: number): number {
    const target = (to | 0) & 2047;
    if (fraction >= 1) return target;
    const delta = shortestYawDelta(from, target);
    if (delta === 0 || delta > MAX_GLIDE_YAW || delta < -MAX_GLIDE_YAW) return target;
    const f = Math.max(0, fraction);
    return ((from | 0) + Math.trunc(delta * f)) & 2047;
}

/** What to add to the current coordinate to get the drawn one. */
export function glideOffset(from: number, to: number, fraction: number): number {
    if (fraction >= 1) return 0;
    const back = from - to;
    if (back === 0 || back > MAX_GLIDE_UNITS || back < -MAX_GLIDE_UNITS) return 0;
    return Math.trunc(back * (1 - Math.max(0, fraction)));
}

/** The part of a fractional client cycle count that the frame is into the cycle. */
export function clientCycleFraction(cycle: number): number {
    const fraction = cycle - Math.floor(cycle);
    return fraction >= 0 && fraction < 1 ? fraction : 1;
}
