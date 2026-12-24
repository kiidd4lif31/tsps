import type { PerformancePolicy } from "../performance/PerformancePolicy";

export interface HubSquareTarget {
    readonly name: string;
    readonly mapX: number;
    readonly mapY: number;
}

/**
 * Common hub map squares to opportunistically warm into IndexedDB (map-square-cache) while idle:
 * - Edgeville (3089, 3502, 0) -> (48, 54)
 * - Grand Exchange (3164, 3487, 0) -> (49, 54)
 * - Boss Rush Hub (3327, 4755, 0) -> (51, 74)
 */
export const COMMON_HUB_SQUARES: readonly HubSquareTarget[] = [
    { name: "Edgeville", mapX: 3089 >> 6, mapY: 3502 >> 6 },
    { name: "Grand Exchange", mapX: 3164 >> 6, mapY: 3487 >> 6 },
    { name: "Boss Rush Hub", mapX: 3327 >> 6, mapY: 4755 >> 6 },
];

export type HubPrewarmPolicy = Pick<
    PerformancePolicy,
    "tier" | "cachePrefetch" | "mapSquareCacheLimit"
> & {
    facts: Pick<PerformancePolicy["facts"], "handheld">;
};

/**
 * Only prewarm on desktop medium/high presets with background prefetch enabled and a full cache
 * budget so we never compete with handheld/low-memory devices or data-saver flags.
 */
export function canPrewarmHubs(policy: HubPrewarmPolicy, prefetchDisabled = false): boolean {
    if (prefetchDisabled) return false;
    if (policy.facts.handheld) return false;
    if (!policy.cachePrefetch) return false;
    if (policy.tier === "low") return false;
    if (policy.mapSquareCacheLimit < 128) return false;
    return true;
}

export interface HubPrewarmerOptions {
    isAllowed: () => boolean;
    isBusy: () => boolean;
    hasSquare: (mapX: number, mapY: number) => boolean;
    warmSquare: (target: HubSquareTarget, signal: AbortSignal) => Promise<void>;
    targets?: readonly HubSquareTarget[];
    settleDelayMs?: number;
    betweenSquaresMs?: number;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
    if (ms <= 0 || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

export class HubPrewarmer {
    private readonly targets: readonly HubSquareTarget[];
    private readonly settleDelayMs: number;
    private readonly betweenSquaresMs: number;
    private readonly warmed = new Set<string>();
    private settleTimer: ReturnType<typeof setTimeout> | undefined;
    private activeController: AbortController | undefined;
    private running = false;

    constructor(private readonly options: HubPrewarmerOptions) {
        this.targets = options.targets ?? COMMON_HUB_SQUARES;
        this.settleDelayMs = options.settleDelayMs ?? 2500;
        this.betweenSquaresMs = options.betweenSquaresMs ?? 300;
    }

    private key(target: HubSquareTarget): string {
        return `${target.mapX},${target.mapY}`;
    }

    private hasRemainingTargets(): boolean {
        return this.targets.some((t) => !this.warmed.has(this.key(t)));
    }

    notifyIdle(): void {
        if (this.running || this.settleTimer !== undefined) return;
        if (!this.hasRemainingTargets()) return;
        if (!this.options.isAllowed() || this.options.isBusy()) return;
        this.settleTimer = setTimeout(() => {
            this.settleTimer = undefined;
            void this.run();
        }, this.settleDelayMs);
    }

    cancel(): void {
        if (this.settleTimer !== undefined) {
            clearTimeout(this.settleTimer);
            this.settleTimer = undefined;
        }
        if (this.activeController) {
            this.activeController.abort();
            this.activeController = undefined;
        }
        this.running = false;
    }

    reset(): void {
        this.cancel();
        this.warmed.clear();
    }

    get warmedCount(): number {
        return this.warmed.size;
    }

    private async run(): Promise<void> {
        if (this.running) return;
        if (!this.options.isAllowed() || this.options.isBusy()) return;
        const controller = new AbortController();
        this.activeController = controller;
        this.running = true;
        try {
            for (const target of this.targets) {
                if (controller.signal.aborted || !this.options.isAllowed() || this.options.isBusy()) {
                    return;
                }
                const k = this.key(target);
                if (this.warmed.has(k)) continue;
                if (this.options.hasSquare(target.mapX, target.mapY)) {
                    this.warmed.add(k);
                    continue;
                }
                try {
                    await this.options.warmSquare(target, controller.signal);
                    if (!controller.signal.aborted) {
                        this.warmed.add(k);
                    }
                } catch {
                    // Best-effort opportunistic prewarm: ignore aborts or transient worker errors.
                    if (controller.signal.aborted) return;
                }
                if (controller.signal.aborted) return;
                await sleepAbortable(this.betweenSquaresMs, controller.signal);
            }
        } finally {
            if (this.activeController === controller) {
                this.activeController = undefined;
                this.running = false;
            }
        }
    }
}
