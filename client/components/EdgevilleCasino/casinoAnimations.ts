export type AnimSpeed = "normal" | "fast" | "instant";

export const CARD_DEAL_STEP_MS: Record<AnimSpeed, number> = {
    normal: 130,
    fast: 45,
    instant: 0,
};

export const CARD_ANIM_MS: Record<AnimSpeed, number> = {
    normal: 280,
    fast: 110,
    instant: 0,
};

export const FLOWER_STEP_MS: Record<AnimSpeed, number> = {
    normal: 420,
    fast: 150,
    instant: 0,
};

export const FLOWER_REPLANT_MS: Record<AnimSpeed, number> = {
    normal: 800,
    fast: 300,
    instant: 0,
};

export const ROULETTE_SPIN_DURATION_MS = 3500;
export const ROULETTE_OUTER_RADIUS = 96;
export const ROULETTE_POCKET_RADIUS = 68;

export const EUROPEAN_WHEEL_ORDER: readonly number[] = [
    0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,
    5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

export function nextAnimSpeed(cur: AnimSpeed): AnimSpeed {
    if (cur === "normal") return "fast";
    if (cur === "fast") return "instant";
    return "normal";
}

export function animSpeedLabel(cur: AnimSpeed): string {
    if (cur === "normal") return "Speed: Normal";
    if (cur === "fast") return "Speed: Fast";
    return "Speed: Instant";
}

export function cardToken(card: { rank: string; suit: string }): string {
    return `${card.rank}:${card.suit}`;
}

export function buildWinCardSet(cards?: Array<{ rank: string; suit: string }> | null): Set<string> {
    const out = new Set<string>();
    if (!Array.isArray(cards)) return out;
    for (const c of cards) {
        if (c && c.rank && c.rank !== "?" && c.suit && c.suit !== "?") {
            out.add(cardToken(c));
        }
    }
    return out;
}

export type CardAnimKind = "none" | "deal" | "flip";

export interface CardSlotAnim {
    kind: CardAnimKind;
    delayMs: number;
    seq: number;
}

/**
 * Pure, resync-safe card animation diff.
 * - Unseen slot -> "deal" with staggered delay.
 * - Previously "?:?" now face-up -> "flip" (hole card reveal).
 * - Already seen with identical token -> "none" (never replays on state resyncs).
 */
export function computeCardAnimations(
    prevSeen: Map<string, string>,
    nextCards: Array<{ key: string; token: string }>,
    stepMs: number,
    seqStart: number,
): { anims: Map<string, CardSlotAnim>; nextSeen: Map<string, string>; nextSeq: number } {
    const anims = new Map<string, CardSlotAnim>();
    const nextSeen = new Map<string, string>();
    let seq = seqStart;
    let newDealIdx = 0;

    for (const item of nextCards) {
        const prev = prevSeen.get(item.key);
        nextSeen.set(item.key, item.token);

        if (stepMs <= 0) {
            anims.set(item.key, { kind: "none", delayMs: 0, seq: 0 });
            continue;
        }

        if (prev === undefined) {
            anims.set(item.key, { kind: "deal", delayMs: newDealIdx * stepMs, seq: ++seq });
            newDealIdx++;
        } else if (prev === "?:?" && item.token !== "?:?") {
            anims.set(item.key, { kind: "flip", delayMs: 0, seq: ++seq });
        } else {
            anims.set(item.key, { kind: "none", delayMs: 0, seq: 0 });
        }
    }

    return { anims, nextSeen, nextSeq: seq };
}

export function computeRoulettePocketAngle(num: number): number {
    const idx = EUROPEAN_WHEEL_ORDER.indexOf(num);
    if (idx < 0) return 0;
    return (idx * 360) / EUROPEAN_WHEEL_ORDER.length;
}

export function computeRouletteSpinTargets(
    currentWheelDeg: number,
    targetNum: number,
): { startWheelDeg: number; endWheelDeg: number; startBallDeg: number; endBallDeg: number } {
    const pocketAngle = computeRoulettePocketAngle(targetNum);
    // Wheel spins clockwise ~3.2..3.8 turns
    const wheelExtra = 3 * 360 + ((targetNum * 37) % 180) + 90;
    const endWheelDeg = currentWheelDeg + wheelExtra;
    // Winning pocket's final world angle (0 deg = 12 o'clock, clockwise)
    const finalWorldPocket = (((endWheelDeg + pocketAngle) % 360) + 360) % 360;
    // Ball orbits counter-clockwise ~5 full turns and lands on finalWorldPocket
    const startBallDeg = finalWorldPocket + 5 * 360;
    const endBallDeg = finalWorldPocket;
    return { startWheelDeg: currentWheelDeg, endWheelDeg, startBallDeg, endBallDeg };
}

function easeOutCubic(p: number): number {
    const inv = 1 - p;
    return 1 - inv * inv * inv;
}

function easeOutQuart(p: number): number {
    const inv = 1 - p;
    return 1 - inv * inv * inv * inv;
}

export function computeRouletteSpinFrame(
    rawProgress: number,
    startWheelDeg: number,
    endWheelDeg: number,
    startBallDeg: number,
    endBallDeg: number,
): { wheelDeg: number; ballDeg: number; ballRadius: number } {
    const p = Math.max(0, Math.min(1, rawProgress));
    const wheelDeg = startWheelDeg + (endWheelDeg - startWheelDeg) * easeOutCubic(p);
    const ballDeg = startBallDeg + (endBallDeg - startBallDeg) * easeOutQuart(p);

    let ballRadius = ROULETTE_OUTER_RADIUS;
    if (p >= 0.62 && p < 0.88) {
        const dropP = (p - 0.62) / 0.26;
        ballRadius = ROULETTE_OUTER_RADIUS - (ROULETTE_OUTER_RADIUS - ROULETTE_POCKET_RADIUS) * easeOutCubic(dropP);
    } else if (p >= 0.88 && p < 0.97) {
        // Gentle single pocket bounce
        const bounceP = (p - 0.88) / 0.09;
        ballRadius = ROULETTE_POCKET_RADIUS + Math.sin(bounceP * Math.PI) * 5.5;
    } else if (p >= 0.97) {
        ballRadius = ROULETTE_POCKET_RADIUS;
    }

    return { wheelDeg, ballDeg, ballRadius };
}

let stylesInjected = false;

export function ensureCasinoAnimationStyles(): void {
    if (stylesInjected || typeof document === "undefined") return;
    if (document.getElementById("val-casino-anim-styles")) {
        stylesInjected = true;
        return;
    }
    const style = document.createElement("style");
    style.id = "val-casino-anim-styles";
    style.textContent = `
@keyframes valCardDeal {
    0% { opacity: 0; transform: translateY(-22px) scale(0.88); }
    100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes valCardFlip {
    0% { transform: perspective(400px) rotateY(90deg) scale(0.95); opacity: 0.55; }
    100% { transform: perspective(400px) rotateY(0deg) scale(1); opacity: 1; }
}
@keyframes valChipToPot {
    0% { opacity: 0.35; transform: translateY(10px) scale(0.82); }
    65% { opacity: 1; transform: translateY(-3px) scale(1.08); }
    100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes valPotPulse {
    0% { transform: scale(1); box-shadow: 0 0 0 rgba(255, 217, 102, 0); }
    45% { transform: scale(1.08); box-shadow: 0 0 14px rgba(255, 217, 102, 0.7); }
    100% { transform: scale(1); box-shadow: 0 0 0 rgba(255, 217, 102, 0); }
}
@keyframes valPotToWinner {
    0% { opacity: 0; transform: translateY(-14px) scale(0.9); }
    100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes valWinCardGlow {
    0%, 100% { box-shadow: 0 0 8px rgba(255, 217, 102, 0.75), 0 0 16px rgba(255, 217, 102, 0.35); }
    50% { box-shadow: 0 0 14px rgba(255, 232, 130, 0.98), 0 0 24px rgba(255, 217, 102, 0.55); }
}
@keyframes valDiceRoll {
  0% { transform: scale(0.92) rotate(-7deg); }
  25% { transform: scale(1.08) rotate(6deg); }
  50% { transform: scale(0.96) rotate(-5deg); }
  75% { transform: scale(1.06) rotate(4deg); }
  100% { transform: scale(1) rotate(0deg); }
}
@keyframes valBigWinBanner {
  0% { opacity: 0; transform: scale(0.8) translateY(8px); }
  50% { opacity: 1; transform: scale(1.05) translateY(-2px); }
  100% { opacity: 1; transform: scale(1) translateY(0); }
}
@keyframes valTimerUrgent {
  0%, 100% { box-shadow: 0 0 0 rgba(255, 82, 82, 0.35); }
  50% { box-shadow: 0 0 12px rgba(255, 82, 82, 0.95); }
}
@keyframes valFlowerBloom {
    0% { opacity: 0; transform: scale(0.65) translateY(8px); }
    70% { opacity: 1; transform: scale(1.08) translateY(-2px); }
    100% { opacity: 1; transform: scale(1) translateY(0); }
}
`;
    document.head.appendChild(style);
    stylesInjected = true;
}

export const DICE_ROLL_DURATION_MS: Record<AnimSpeed, number> = {
    normal: 1000,
    fast: 450,
    instant: 0,
};

export const BIG_WIN_GP_THRESHOLD = 25_000_000;

export function isBigWin(netProfitGp: number, wagerGp = 0): boolean {
    if (netProfitGp <= 0) return false;
    return netProfitGp >= BIG_WIN_GP_THRESHOLD || (wagerGp > 0 && netProfitGp + wagerGp >= wagerGp * 5);
}

const MUTE_STORAGE_KEY = "val-casino-muted";

export function loadCasinoMuted(): boolean {
    try {
        return typeof window !== "undefined" && window.localStorage?.getItem(MUTE_STORAGE_KEY) === "1";
    } catch {
        return false;
    }
}

export function saveCasinoMuted(muted: boolean): void {
    try {
        if (typeof window !== "undefined") {
            window.localStorage?.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
        }
    } catch {
        // ignore storage restrictions
    }
}

export type CasinoSoundKind = "card" | "chip" | "dice" | "wheelTick" | "win" | "bigWin";

let sharedAudioCtx: AudioContext | null = null;
function getAudioCtx(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedAudioCtx) {
        try {
            sharedAudioCtx = new Ctor();
        } catch {
            return null;
        }
    }
    if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
        sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
}

export function playCasinoSound(kind: CasinoSoundKind, muted: boolean): void {
    if (muted) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
        const now = ctx.currentTime;
        const tone = (freq: number, start: number, dur: number, type: OscillatorType, gainVal: number) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freq, start);
            g.gain.setValueAtTime(0.0001, start);
            g.gain.exponentialRampToValueAtTime(gainVal, start + 0.01);
            g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
            osc.connect(g);
            g.connect(ctx.destination);
            osc.start(start);
            osc.stop(start + dur + 0.02);
        };

        if (kind === "card") {
            tone(480, now, 0.05, "triangle", 0.06);
        } else if (kind === "chip") {
            tone(1420, now, 0.055, "sine", 0.06);
            tone(1860, now + 0.03, 0.05, "sine", 0.045);
        } else if (kind === "wheelTick") {
            tone(880, now, 0.03, "square", 0.035);
        } else if (kind === "dice") {
            tone(320, now, 0.06, "triangle", 0.08);
            tone(460, now + 0.07, 0.06, "triangle", 0.07);
            tone(390, now + 0.14, 0.07, "triangle", 0.07);
            tone(520, now + 0.22, 0.08, "triangle", 0.06);
        } else if (kind === "win") {
            tone(523.25, now, 0.12, "triangle", 0.09);
            tone(659.25, now + 0.1, 0.12, "triangle", 0.09);
            tone(783.99, now + 0.2, 0.18, "triangle", 0.1);
        } else if (kind === "bigWin") {
            tone(523.25, now, 0.14, "triangle", 0.11);
            tone(659.25, now + 0.11, 0.14, "triangle", 0.11);
            tone(783.99, now + 0.22, 0.16, "triangle", 0.11);
            tone(1046.5, now + 0.34, 0.34, "sine", 0.13);
        }
    } catch {
        // never block UI on audio errors
    }
}
