/**
 * Zulrah helper: rotation tracking and phase prediction, the way the RuneLite Zulrah helper does it.
 *
 * The fight always opens in the middle in green form. The rotation is told apart by phase 2
 * (middle red: rotation 1 or 2; east green: rotation 3; east blue: rotation 4) and, for rotations
 * 1 and 2, by phase 4 (south green: 1; west green: 2). Every rotation ends in the middle in green
 * form, which counts as phase 1 of the next rotation; the next rotation is then random.
 *
 * Phases follow server/plugins/bosses/zulrah/Rotations.Zulrah.js and the Wiki's rotation overview.
 * Standing spots and prayers follow the RuneLite Plugin Hub "Zulrah rotations"/"Zulrah helper"
 * guides (standard ranged/magic strategy).
 */

export type Place = "middle" | "south" | "west" | "east";
export type Form = "green" | "red" | "blue";
export type Observation = { at: Place; form: Form };

export type Phase = Observation & {
    jad?: "ranged" | "magic";
    prayer: string;
    stand: string;
};

export const ZULRAH_IDS: Record<number, Form> = { 2042: "green", 2043: "red", 2044: "blue" };

/** Zulrah's south-west tiles (Shared.Zulrah.js POSITION). */
export const PLACES: Record<Place, { x: number; y: number }> = {
    middle: { x: 2266, y: 3073 },
    south: { x: 2266, y: 3062 },
    west: { x: 2256, y: 3071 },
    east: { x: 2276, y: 3071 },
};

const START = "Start tile (east arm)";
const START_MELEE = "Melee safe spot, off the start tile";
const EAST_PILLAR = "East pillar";
const WEST_PILLAR = "West pillar";
const TOP = "Top of the shrine";
const MISSILES = "Protect from Missiles";
const MAGIC = "Protect from Magic";
const NONE = "None (move from the tail)";
const SNAKES = "None (snakelings only)";

const p = (at: Place, form: Form, stand: string, prayer: string, jad?: "ranged" | "magic"): Phase =>
    ({ at, form, stand, prayer, ...(jad ? { jad } : {}) });

export const OPENING = p("middle", "green", START, MISSILES);
const CLOSING = p("middle", "green", START, MISSILES);
const CRIMSON_P2 = p("middle", "red", START_MELEE, NONE);
const CRIMSON_P3 = p("middle", "blue", START, MAGIC);

/** Phases 2..end of each rotation, then the closing phase. */
const ROTATIONS: Phase[][] = [
    [ // 1, Crimson A
        CRIMSON_P2, CRIMSON_P3,
        p("south", "green", WEST_PILLAR, MISSILES),
        p("middle", "red", WEST_PILLAR, NONE),
        p("west", "blue", TOP, MAGIC),
        p("south", "green", EAST_PILLAR, SNAKES),
        p("south", "blue", EAST_PILLAR, MAGIC),
        p("west", "green", WEST_PILLAR, "Missiles first, then alternate", "ranged"),
        p("middle", "red", START_MELEE, NONE),
        CLOSING,
    ],
    [ // 2, Crimson B
        CRIMSON_P2, CRIMSON_P3,
        p("west", "green", WEST_PILLAR, SNAKES),
        p("south", "blue", WEST_PILLAR, MAGIC),
        p("middle", "red", WEST_PILLAR, NONE),
        p("east", "green", TOP, MISSILES),
        p("south", "blue", WEST_PILLAR, MAGIC),
        p("west", "green", WEST_PILLAR, "Missiles first, then alternate", "ranged"),
        p("middle", "red", START_MELEE, NONE),
        CLOSING,
    ],
    [ // 3, Serp
        p("east", "green", START, MISSILES),
        p("middle", "red", EAST_PILLAR, NONE),
        p("west", "blue", TOP, MAGIC),
        p("south", "green", TOP, MISSILES),
        p("east", "blue", TOP, MAGIC),
        p("middle", "green", WEST_PILLAR, SNAKES),
        p("west", "green", WEST_PILLAR, MISSILES),
        p("middle", "blue", EAST_PILLAR, MAGIC),
        p("east", "green", EAST_PILLAR, "Magic first, then alternate", "magic"),
        p("middle", "blue", EAST_PILLAR, SNAKES),
        CLOSING,
    ],
    [ // 4, Tanz
        p("east", "blue", START, MAGIC),
        p("south", "green", WEST_PILLAR, MISSILES),
        p("west", "blue", TOP, MAGIC),
        p("middle", "red", EAST_PILLAR, NONE),
        p("east", "green", EAST_PILLAR, MISSILES),
        p("south", "green", WEST_PILLAR, "East pillar, run to west pillar"),
        p("west", "blue", WEST_PILLAR, MAGIC),
        p("middle", "green", EAST_PILLAR, MISSILES),
        p("middle", "blue", EAST_PILLAR, MAGIC),
        p("east", "green", EAST_PILLAR, "Magic first, then alternate", "magic"),
        p("middle", "blue", EAST_PILLAR, SNAKES),
        CLOSING,
    ],
];

const same = (a: Observation, b: Observation) => a.at === b.at && a.form === b.form;

const ROTATION_NAMES = ["1 (Crimson A)", "2 (Crimson B)", "3 (Serp)", "4 (Tanz)"];

export function formLabel(phase: Phase): string {
    if (phase.jad) return `Jad phase (${phase.at}, starts with ${phase.jad})`;
    const name = phase.form === "green" ? "Green (ranged)" : phase.form === "red" ? "Red (melee)" : "Blue (magic)";
    return `${name}, ${phase.at}`;
}

function unique<T>(values: T[]): T[] {
    return [...new Set(values)];
}

export type Advice = {
    rotation: string;
    current: string;
    next: string;
    prayer: string;
    stand: string;
};

/** Follows one fight from the phases seen so far. */
export class ZulrahTracker {
    /** Candidate [rotation, phase index] pairs; phase index -1 is the opening. */
    private candidates: [number, number][] = [];
    private last: Observation | null = null;
    private seen = 0;

    reset(): void {
        this.candidates = [];
        this.last = null;
        this.seen = 0;
    }

    get active(): boolean {
        return this.last !== null;
    }

    /** Records Zulrah where it is now. Repeats of the same place and form are ignored. */
    observe(obs: Observation): void {
        if (this.last && same(this.last, obs)) return;
        this.last = { at: obs.at, form: obs.form };

        if (this.seen === 0) {
            this.seen = 1;
            if (same(obs, OPENING)) {
                this.candidates = [[0, -1], [1, -1], [2, -1], [3, -1]];
            } else {
                // Joined mid-fight: any phase that looks like this one.
                this.candidates = [];
                ROTATIONS.forEach((phases, r) => phases.forEach((phase, i) => {
                    if (same(phase, obs)) this.candidates.push([r, i]);
                }));
            }
            return;
        }
        this.seen++;

        const next: [number, number][] = [];
        for (const [r, i] of this.candidates) {
            if (i === -1) {
                if (same(ROTATIONS[r][0], obs)) next.push([r, 0]);
                continue;
            }
            const phases = ROTATIONS[r];
            if (i === phases.length - 1) {
                // The closing phase is phase 1 of the next rotation, which may be any of the four.
                ROTATIONS.forEach((other, n) => {
                    if (same(other[0], obs)) next.push([n, 0]);
                });
                continue;
            }
            if (same(phases[i + 1], obs)) next.push([r, i + 1]);
        }
        if (next.length === 0) {
            // Lost track (a missed phase): start again from this phase.
            this.seen = 0;
            this.last = null;
            this.observe(obs);
            return;
        }
        this.candidates = unique(next.map(([r, i]) => `${r}:${i}`)).map((key) => key.split(":").map(Number) as [number, number]);
    }

    private currentPhases(): Phase[] {
        return unique(this.candidates.map(([r, i]) => (i === -1 ? OPENING : ROTATIONS[r][i])));
    }

    private nextPhases(): Phase[] {
        const out: Phase[] = [];
        for (const [r, i] of this.candidates) {
            const phases = ROTATIONS[r];
            if (i === -1) {
                out.push(...ROTATIONS.map((other) => other[0]));
            } else if (i === phases.length - 1) {
                out.push(...ROTATIONS.map((other) => other[0]));
            } else {
                out.push(phases[i + 1]);
            }
        }
        return unique(out);
    }

    advice(): Advice | null {
        if (!this.last) return null;
        const current = this.currentPhases();
        const next = this.nextPhases();
        const rotations = unique(this.candidates.map(([r]) => r)).sort();
        const closing = this.candidates.every(([r, i]) => i === ROTATIONS[r].length - 1);
        const join = (values: string[]) => unique(values).join(" or ");
        return {
            rotation: closing ? "End of rotation" : rotations.length === 4 && this.candidates.every(([, i]) => i === -1)
                ? "Unknown yet"
                : rotations.map((r) => ROTATION_NAMES[r]).join(" or "),
            current: join(current.map(formLabel)),
            next: join(next.map(formLabel)),
            prayer: join(current.map((phase) => phase.prayer)),
            stand: join(current.map((phase) => phase.stand)),
        };
    }
}

/**
 * Zulrah's place from its tile. `reference` is where it first rose (the middle); the offsets
 * between places are fixed, so this works in world or scene coordinates alike.
 * Null while it is between places.
 */
export function placeOf(x: number, y: number, reference: { x: number; y: number }): Place | null {
    const dx = x - reference.x;
    const dy = y - reference.y;
    for (const place of Object.keys(PLACES) as Place[]) {
        const px = PLACES[place].x - PLACES.middle.x;
        const py = PLACES[place].y - PLACES.middle.y;
        if (Math.abs(dx - px) <= 1 && Math.abs(dy - py) <= 1) return place;
    }
    return null;
}
