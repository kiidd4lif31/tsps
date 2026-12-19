// Val (MAR-139): which tiles the Herbiboar tile markers show, from the trail varbits.
// Footprint tiles per trail varbit come from the Fossil Island map (the trail multilocs 31303-31374).
import footprints from "./herbiboar-footprints.json";

export type Tile = [number, number];
export type Marker = { x: number; y: number; kind: "start" | "trail" | "next" | "tunnel" | "herbiboar" };

export const STARTS: Tile[] = [[3686, 3870], [3705, 3830], [3704, 3810], [3695, 3800], [3751, 3850]];
export const ENDS: Tile[] = [[3693, 3798], [3702, 3808], [3703, 3826], [3710, 3881], [3700, 3877], [3715, 3840], [3751, 3849], [3685, 3869], [3681, 3863]];
/** [varbit, a, b]: value 4 = the trail runs a -> b, value 3 = b -> a. */
export const EDGES: [number, [string, number, number], [string, number, number]][] = [
    [5742, ["A", 3670, 3889], ["B", 3728, 3893]], [5743, ["A", 3670, 3889], ["E", 3667, 3862]],
    [5738, ["start0", 3686, 3870], ["A", 3672, 3890]], [5741, ["C", 3699, 3875], ["B", 3728, 3893]],
    [5769, ["B", 3728, 3893], ["C", 3699, 3875]], [5770, ["B", 3728, 3893], ["D", 3710, 3877]],
    [5737, ["start0", 3686, 3870], ["C", 3697, 3875]], [5740, ["C", 3699, 3875], ["D", 3710, 3877]],
    [5746, ["D", 3708, 3876], ["H", 3713, 3850]], [5768, ["D", 3708, 3876], ["G", 3694, 3847]],
    [5771, ["E", 3668, 3865], ["F", 3681, 3860]], [5772, ["E", 3668, 3865], ["I", 3680, 3836]],
    [5744, ["F", 3681, 3860], ["I", 3680, 3836]], [5745, ["F", 3681, 3860], ["G", 3698, 3847]],
    [5739, ["start0", 3686, 3870], ["F", 3681, 3859]], [5775, ["G", 3694, 3847], ["start1", 3705, 3830]],
    [5776, ["H", 3715, 3851], ["J", 3713, 3840]], [5777, ["H", 3715, 3851], ["start4", 3751, 3850]],
    [5747, ["H", 3713, 3850], ["G", 3694, 3847]], [5773, ["I", 3680, 3838], ["K", 3706, 3811]],
    [5774, ["I", 3680, 3838], ["start3", 3695, 3800]], [5750, ["J", 3713, 3840], ["D", 3710, 3877]],
    [5748, ["K", 3706, 3811], ["start3", 3695, 3800]], [5749, ["K", 3706, 3811], ["J", 3713, 3840]],
];
/** The two inspectable objects of each labelled area; either advances the trail (server, Val:herbiboarRewards). */
export const GROUPS: Record<string, Tile[]> = {
    A: [[3670, 3889], [3672, 3890]], B: [[3728, 3893]], C: [[3697, 3875], [3699, 3875]], D: [[3708, 3876], [3710, 3877]],
    E: [[3668, 3865], [3667, 3862]], F: [[3681, 3860], [3681, 3859]], G: [[3694, 3847], [3698, 3847]], H: [[3713, 3850], [3715, 3851]],
    I: [[3680, 3838], [3680, 3836]], J: [[3713, 3840]], K: [[3706, 3811]],
};
/** When the trail's next object is a start object, the tunnel beside it can be attacked straight away. */
export const START_ENDS: Record<string, number> = { start0: 7, start1: 2, start3: 0, start4: 6 };
export const TRAIL_VARBITS = [...new Set(EDGES.map((e) => e[0]))];
export const END_VARBIT = 5766;
export const FOOTPRINTS = footprints as unknown as Record<string, Tile[]>;

export function onFossilIsland(x: number, y: number): boolean {
    return x >= 3584 && x <= 3840 && y >= 3712 && y <= 3968;
}

/**
 * Markers for the current trail state.
 * - no trail: the five starts
 * - trail leading to an object: its footprints, and that object (both objects of its area)
 * - trail leading to a start object beside a tunnel, or the end revealed: that tunnel
 * - stunned herbiboar: the tile it stands on
 */
export function herbiboarMarkers(varbit: (id: number) => number, herbiboar: Tile | null): Marker[] {
    const out: Marker[] = [];
    const add = (tiles: Tile[], kind: Marker["kind"]) => {
        for (const [x, y] of tiles) if (!out.some((m) => m.x === x && m.y === y)) out.push({ x, y, kind });
    };
    if (herbiboar) {
        add([herbiboar], "herbiboar");
        return out;
    }
    const end = varbit(END_VARBIT) | 0;
    if (end > 0 && end <= ENDS.length) {
        add([ENDS[end - 1]], "tunnel");
        return out;
    }
    let active: { target: [string, number, number]; varbit: number } | null = null;
    let anyTrail = false;
    for (const [vb, a, b] of EDGES) {
        const value = varbit(vb) | 0;
        if (value > 0) anyTrail = true;
        if (value >= 3 && !active) active = { target: value === 4 ? b : a, varbit: vb };
    }
    if (!active) {
        if (!anyTrail) add(STARTS, "start");
        return out;
    }
    add(FOOTPRINTS[String(active.varbit)] ?? [], "trail");
    const [node, x, y] = active.target;
    if (node in START_ENDS) {
        add([ENDS[START_ENDS[node]]], "tunnel");
    } else {
        add(GROUPS[node] ?? [[x, y]], "next");
    }
    return out;
}
