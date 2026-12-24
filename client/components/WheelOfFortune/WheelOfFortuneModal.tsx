import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { subscribePluginMessages } from "../../network/serverConnection/domain/pluginMessages";
import { send } from "../../network/serverConnection/connection/send";
import { ItemIconRenderer } from "../../ui/item/ItemIconRenderer";
import type { OsrsClient } from "../../game/OsrsClient";

const CHANNEL = "val-wheel-of-fortune";
const SPIN_DURATION_MS = 4000;

type TierKey = "common" | "uncommon" | "rare" | "mega_rare";

interface WheelPrize {
    id: string;
    tier: TierKey;
    itemId: number;
    unnotedId: number;
    amount: number;
    name: string;
    shortName: string;
    noted: boolean;
    isCoins: boolean;
}

interface TierMeta {
    key: TierKey;
    label: string;
    percent: number;
    color: string;
}

interface WheelBalance {
    inventory: number;
    bank: number;
    total: number;
}

interface WheelSpinResult {
    tier: TierKey;
    winningIndex: number;
    prize: WheelPrize;
    lineup: WheelPrize[];
    nextLineup: WheelPrize[];
    delivery: {
        delivered: boolean;
        destination: "inventory" | "bank" | "pending";
        platinumTokens: number;
    };
    message: string;
}

interface WheelStatePayload {
    type: string;
    timezone?: string;
    day?: string;
    minTotalLevel: number;
    totalLevel: number;
    eligible: boolean;
    freeSpins: number;
    paidSpins: number;
    spinsAvailable: number;
    paidBoughtToday: number;
    paidRemainingToday: number;
    maxPaidPerDay: number;
    paidSpinCost: number;
    totalSpins: number;
    pendingCount: number;
    balance: WheelBalance;
    odds: TierMeta[];
    lineup: WheelPrize[];
    spin?: WheelSpinResult;
    message?: string;
    error?: string;
}

const TIER_STYLES: Record<
    TierKey,
    {
        label: string;
        wedgeFill: string;
        wedgeFillAlt: string;
        textColor: string;
        border: string;
        glow: string;
        badgeBg: string;
    }
> = {
    common: {
        label: "Common",
        wedgeFill: "#e8eaed",
        wedgeFillAlt: "#d5d8de",
        textColor: "#1f242c",
        border: "#e5e7eb",
        glow: "0 0 18px rgba(243, 244, 246, 0.95)",
        badgeBg: "#4b5563",
    },
    uncommon: {
        label: "Uncommon",
        wedgeFill: "#c88242",
        wedgeFillAlt: "#b57135",
        textColor: "#1c1006",
        border: "#cd7f32",
        glow: "0 0 20px rgba(205, 127, 50, 0.95)",
        badgeBg: "#9a5b20",
    },
    rare: {
        label: "Rare",
        wedgeFill: "#f2c138",
        wedgeFillAlt: "#e0ad26",
        textColor: "#241900",
        border: "#f5c542",
        glow: "0 0 22px rgba(245, 197, 66, 0.98)",
        badgeBg: "#b8860b",
    },
    mega_rare: {
        label: "Mega-Rare",
        wedgeFill: "#d62828",
        wedgeFillAlt: "#b91c1c",
        textColor: "#fff8f0",
        border: "#ef4444",
        glow: "0 0 26px rgba(239, 68, 68, 1)",
        badgeBg: "#991b1b",
    },
};

function fmtGp(n: number): string {
    const v = Math.floor(Number(n) || 0);
    if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(v % 1_000_000_000 === 0 ? 0 : 2)}B`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(v % 1_000 === 0 ? 0 : 1)}K`;
    return v.toLocaleString("en-US");
}

function sendWheelAction(data: Record<string, unknown>): void {
    send({
        type: "plugin_message",
        payload: { channel: CHANNEL, data },
    });
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
    const rad = (angleDeg * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function wedgePath(cx: number, cy: number, rInner: number, rOuter: number, startDeg: number, endDeg: number): string {
    const p1 = polarToCartesian(cx, cy, rOuter, startDeg);
    const p2 = polarToCartesian(cx, cy, rOuter, endDeg);
    const p3 = polarToCartesian(cx, cy, rInner, endDeg);
    const p4 = polarToCartesian(cx, cy, rInner, startDeg);
    return [
        `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
        `A ${rOuter} ${rOuter} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
        `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
        `A ${rInner} ${rInner} 0 0 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
        "Z",
    ].join(" ");
}

function Rivet({ style }: { style?: React.CSSProperties }) {
    return (
        <span
            style={{
                position: "absolute",
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: "radial-gradient(circle at 35% 35%, #9ca3af 0%, #4b5563 55%, #1f2937 100%)",
                boxShadow: "inset 0 1px 1px rgba(255,255,255,0.45), 0 1px 2px rgba(0,0,0,0.8)",
                pointerEvents: "none",
                ...style,
            }}
        />
    );
}

function Lantern({ side }: { side: "left" | "right" }) {
    return (
        <div
            style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                margin: side === "left" ? "0 10px 0 0" : "0 0 0 10px",
                flexShrink: 0,
            }}
        >
            <div
                style={{
                    width: 14,
                    height: 6,
                    borderRadius: "4px 4px 0 0",
                    background: "#3b2716",
                    border: "1px solid #785534",
                }}
            />
            <div
                style={{
                    width: 18,
                    height: 24,
                    borderRadius: 4,
                    background: "radial-gradient(circle at 50% 45%, #fff7b2 0%, #f59e0b 55%, #92400e 100%)",
                    border: "2px solid #4a3019",
                    boxShadow: "0 0 16px rgba(251, 191, 36, 0.85), inset 0 0 6px rgba(255,255,255,0.7)",
                }}
            />
            <div
                style={{
                    width: 14,
                    height: 5,
                    borderRadius: "0 0 4px 4px",
                    background: "#3b2716",
                    border: "1px solid #785534",
                }}
            />
        </div>
    );
}

export function WheelOfFortuneModal({ client }: { client?: OsrsClient | null }) {
    const [open, setOpen] = useState(false);
    const [state, setState] = useState<WheelStatePayload | null>(null);
    const [displayLineup, setDisplayLineup] = useState<WheelPrize[]>([]);
    const [rotation, setRotation] = useState(0);
    const [isSpinning, setIsSpinningState] = useState(false);
    const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
    const [winBanner, setWinBanner] = useState<{ text: string; tier: TierKey } | null>(null);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const spinTimerRef = useRef<number | null>(null);
    const rotationRef = useRef<number>(0);
    const iconCacheRef = useRef<Map<string, string>>(new Map());
    // Mirrors read inside the plugin-message subscription, which is installed once for the
    // component's lifetime (re-subscribing on state changes used to cancel the spin-finish timer).
    const isSpinningRef = useRef(false);
    const displayLineupLenRef = useRef(0);
    const iconRendererRef = useRef<ItemIconRenderer | null>(null);

    const getItemIconUrl = useCallback(
        (itemId: number, amount: number): string | null => {
            const cacheKey = `${itemId}:${amount}`;
            const cached = iconCacheRef.current.get(cacheKey);
            if (cached) return cached;
            try {
                if (!iconRendererRef.current && client?.objTypeLoader && client?.modelLoader && client?.textureLoader) {
                    iconRendererRef.current = new ItemIconRenderer(
                        client.objTypeLoader,
                        client.modelLoader,
                        client.textureLoader,
                        client.cacheSystem,
                    );
                }
                const renderer = iconRendererRef.current;
                if (!renderer) return null;
                const canvas = renderer.renderToCanvas(itemId, amount, {
                    outline: 1,
                    shadow: 0x333333,
                    quantityMode: amount > 1 ? 1 : 0,
                });
                if (!canvas) return null;
                const url = canvas.toDataURL("image/png");
                iconCacheRef.current.set(cacheKey, url);
                return url;
            } catch {
                return null;
            }
        },
        [client],
    );

    const setIsSpinning = useCallback((value: boolean) => {
        isSpinningRef.current = value;
        setIsSpinningState(value);
    }, []);

    const clearSpinTimer = useCallback(() => {
        if (spinTimerRef.current !== null) {
            window.clearTimeout(spinTimerRef.current);
            spinTimerRef.current = null;
        }
    }, []);

    const closeModal = useCallback(() => {
        clearSpinTimer();
        setIsSpinning(false);
        setOpen(false);
        setError(null);
        sendWheelAction({ action: "close" });
    }, [clearSpinTimer, setIsSpinning]);

    useEffect(() => {
        const unsub = subscribePluginMessages((msg) => {
            if (msg.channel !== CHANNEL) return;
            const d = msg.data as unknown as WheelStatePayload;
            if (!d || typeof d !== "object") return;

            if (d.type === "close") {
                clearSpinTimer();
                setIsSpinning(false);
                setOpen(false);
                return;
            }

            setState(d);
            setOpen(true);

            if (typeof d.error === "string" && d.error.length > 0) {
                setError(d.error);
            } else {
                setError(null);
            }

            if (d.type === "spin_result" && d.spin) {
                const spin = d.spin;
                clearSpinTimer();
                displayLineupLenRef.current = spin.lineup.length;
                setDisplayLineup(spin.lineup);
                setHighlightedIndex(null);
                setWinBanner(null);
                setStatusMessage(null);
                setIsSpinning(true);

                // Compute clockwise rotation so wedge winningIndex lands directly under the 12-o'clock pointer
                const targetMod = (360 - ((spin.winningIndex * 30) % 360)) % 360;
                const currentMod = ((rotationRef.current % 360) + 360) % 360;
                const delta = (targetMod - currentMod + 360) % 360;
                const nextRot = rotationRef.current + 5 * 360 + delta;
                rotationRef.current = nextRot;
                // Trigger CSS transition on next frame
                window.requestAnimationFrame(() => {
                    setRotation(nextRot);
                });

                spinTimerRef.current = window.setTimeout(() => {
                    spinTimerRef.current = null;
                    setIsSpinning(false);
                    setHighlightedIndex(spin.winningIndex);
                    setWinBanner({ text: spin.message, tier: spin.tier });
                    sendWheelAction({ action: "ack_spin" });
                }, SPIN_DURATION_MS + 80);
                return;
            }

            if (typeof d.message === "string" && d.message.length > 0) {
                setStatusMessage(d.message);
            }

            if (d.type === "open" && Array.isArray(d.lineup) && d.lineup.length === 12) {
                displayLineupLenRef.current = d.lineup.length;
                setDisplayLineup(d.lineup);
                setHighlightedIndex(null);
                setWinBanner(null);
            } else if (!isSpinningRef.current && displayLineupLenRef.current === 0 && Array.isArray(d.lineup)) {
                displayLineupLenRef.current = d.lineup.length;
                setDisplayLineup(d.lineup);
            }
        });

        return () => {
            unsub();
        };
        // Installed once: depending on isSpinning / displayLineup.length re-ran this effect right after
        // a spin_result set isSpinning(true), and the old cleanup cleared the spin-finish timer, leaving
        // the wheel stuck on "Spinning..." until the modal was closed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [clearSpinTimer]);

    useEffect(() => {
        displayLineupLenRef.current = displayLineup.length;
    }, [displayLineup.length]);

    // Clear any pending spin-finish timer only when the modal component unmounts.
    useEffect(() => () => clearSpinTimer(), [clearSpinTimer]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !isSpinning) {
                closeModal();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [open, isSpinning, closeModal]);

    const iconUrls = useMemo(() => {
        return displayLineup.map((p) => getItemIconUrl(p.unnotedId || p.itemId, p.amount));
    }, [displayLineup, getItemIconUrl]);

    if (!open || !state) return null;

    const canSpin = !isSpinning && state.eligible && state.spinsAvailable > 0;
    const canBuy = !isSpinning && state.eligible && state.paidRemainingToday > 0 && state.balance.total >= state.paidSpinCost;

    const handleSpin = () => {
        if (!canSpin) return;
        setError(null);
        setStatusMessage(null);
        sendWheelAction({ action: "spin" });
    };

    const handleBuy = () => {
        if (isSpinning || !state.eligible || state.paidRemainingToday <= 0) return;
        setError(null);
        setStatusMessage(null);
        sendWheelAction({ action: "buy", count: 1 });
    };

    const handleClaim = () => {
        if (isSpinning) return;
        sendWheelAction({ action: "claim" });
    };

    const marqueeBulbs = Array.from({ length: 13 }, (_, idx) => idx);

    return (
        <div
            style={{
                position: "fixed",
                inset: 0,
                zIndex: 9999,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(7, 5, 3, 0.78)",
                backdropFilter: "blur(3px)",
                fontFamily: "'Trebuchet MS', 'Segoe UI', system-ui, sans-serif",
                userSelect: "none",
            }}
        >
            {/* Outer dark-wood & riveted-iron frame */}
            <div
                style={{
                    position: "relative",
                    width: "min(960px, 96vw)",
                    maxHeight: "94vh",
                    overflowY: "auto",
                    borderRadius: 16,
                    padding: "16px 20px 18px",
                    background:
                        "linear-gradient(180deg, #3b2414 0%, #26160b 38%, #1d1108 100%)",
                    border: "4px solid #5c3a1e",
                    boxShadow:
                        "0 24px 60px rgba(0,0,0,0.85), inset 0 0 0 2px #140b04, inset 0 2px 12px rgba(255,200,120,0.12)",
                    color: "#f5e6cc",
                }}
            >
                {/* Corner iron rivets */}
                <Rivet style={{ top: 8, left: 8 }} />
                <Rivet style={{ top: 8, right: 8 }} />
                <Rivet style={{ bottom: 8, left: 8 }} />
                <Rivet style={{ bottom: 8, right: 8 }} />

                {/* Close button */}
                <button
                    type="button"
                    onClick={closeModal}
                    title="Close Wheel of Fortune"
                    style={{
                        position: "absolute",
                        top: 12,
                        right: 14,
                        width: 32,
                        height: 32,
                        borderRadius: 8,
                        border: "2px solid #7c522d",
                        background: "linear-gradient(180deg, #522019 0%, #2e0f0b 100%)",
                        color: "#fde6c4",
                        fontSize: 18,
                        fontWeight: 800,
                        lineHeight: 1,
                        cursor: "pointer",
                        boxShadow: "0 2px 6px rgba(0,0,0,0.6)",
                        zIndex: 4,
                    }}
                >
                    ×
                </button>

                {/* TOP HEADER: Arched marquee sign + Odds/Requirements riveted info panel */}
                <div
                    style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 14,
                        marginBottom: 14,
                        paddingRight: 36,
                    }}
                >
                    {/* Arched warm-wood marquee with lanterns & glowing bulbs */}
                    <div style={{ display: "flex", alignItems: "center", flex: "1 1 360px", justifyContent: "center" }}>
                        <Lantern side="left" />
                        <div
                            style={{
                                position: "relative",
                                padding: "10px 28px 12px",
                                borderRadius: "42px 42px 14px 14px",
                                background:
                                    "linear-gradient(180deg, #7c4a1f 0%, #593112 52%, #3d1f09 100%)",
                                border: "3px solid #b57c3b",
                                boxShadow:
                                    "0 6px 18px rgba(0,0,0,0.65), inset 0 2px 8px rgba(255,224,150,0.28)",
                                textAlign: "center",
                                minWidth: 270,
                            }}
                        >
                            {/* Top bulb row */}
                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    gap: 6,
                                    marginBottom: 4,
                                    padding: "0 6px",
                                }}
                            >
                                {marqueeBulbs.map((b) => (
                                    <span
                                        key={b}
                                        style={{
                                            width: 6,
                                            height: 6,
                                            borderRadius: "50%",
                                            background: b % 2 === 0 ? "#fef08a" : "#fbbf24",
                                            boxShadow: "0 0 8px rgba(254, 240, 138, 0.95)",
                                        }}
                                    />
                                ))}
                            </div>
                            <div
                                style={{
                                    fontSize: 24,
                                    fontWeight: 900,
                                    letterSpacing: 1.2,
                                    textTransform: "uppercase",
                                    color: "#fde68a",
                                    textShadow:
                                        "0 2px 0 #3b1c06, 0 0 14px rgba(251, 191, 36, 0.55)",
                                    lineHeight: 1.1,
                                }}
                            >
                                Wheel of Fortune
                            </div>
                        </div>
                        <Lantern side="right" />
                    </div>

                    {/* Top-right dark riveted info panel: Odds & Requirements */}
                    <div
                        style={{
                            position: "relative",
                            flex: "1 1 310px",
                            padding: "10px 14px",
                            borderRadius: 10,
                            background: "linear-gradient(180deg, #27272a 0%, #18181b 100%)",
                            border: "2px solid #52525b",
                            boxShadow: "inset 0 1px 6px rgba(0,0,0,0.7), 0 4px 12px rgba(0,0,0,0.5)",
                            fontSize: 12,
                        }}
                    >
                        <Rivet style={{ top: 4, left: 4, width: 6, height: 6 }} />
                        <Rivet style={{ top: 4, right: 4, width: 6, height: 6 }} />
                        <Rivet style={{ bottom: 4, left: 4, width: 6, height: 6 }} />
                        <Rivet style={{ bottom: 4, right: 4, width: 6, height: 6 }} />
                        <div
                            style={{
                                display: "flex",
                                flexWrap: "wrap",
                                gap: "6px 10px",
                                alignItems: "center",
                                justifyContent: "center",
                                fontWeight: 700,
                                marginBottom: 5,
                            }}
                        >
                            <span style={{ color: "#e5e7eb" }}>● Common 65%</span>
                            <span style={{ color: "#d9914b" }}>● Uncommon 28.2%</span>
                            <span style={{ color: "#f5c542" }}>● Rare 6%</span>
                            <span style={{ color: "#ef4444" }}>● Mega-Rare 0.8%</span>
                        </div>
                        <div
                            style={{
                                textAlign: "center",
                                color: state.eligible ? "#d4d4d8" : "#fca5a5",
                                fontSize: 11.5,
                            }}
                        >
                            1,200+ total level · 1 free + 7 paid @ 10M/day ({state.timezone || "America/New_York"})
                        </div>
                    </div>
                </div>

                {/* MAIN MIDDLE ROW: Spinning Wheel on A-frame stand (Left) + Riveted Control Box (Right) */}
                <div
                    style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-around",
                        gap: 20,
                        marginBottom: 14,
                    }}
                >
                    {/* LEFT: Wheel on Wooden A-Frame Stand */}
                    <div
                        style={{
                            position: "relative",
                            width: 340,
                            height: 356,
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "flex-start",
                            flexShrink: 0,
                        }}
                    >
                        {/* Wooden A-Frame legs behind wheel */}
                        <svg
                            width="340"
                            height="356"
                            viewBox="0 0 340 356"
                            style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
                        >
                            {/* Left wooden leg */}
                            <polygon points="150,185 168,185 78,350 52,350" fill="#4a2a12" stroke="#241307" strokeWidth="3" />
                            {/* Right wooden leg */}
                            <polygon points="172,185 190,185 288,350 262,350" fill="#4a2a12" stroke="#241307" strokeWidth="3" />
                            {/* Crossbar */}
                            <rect x="66" y="318" width="208" height="16" rx="4" fill="#5c3518" stroke="#241307" strokeWidth="3" />
                            {/* Base feet */}
                            <rect x="40" y="342" width="54" height="11" rx="3" fill="#3a200d" stroke="#1c0e04" strokeWidth="2" />
                            <rect x="246" y="342" width="54" height="11" rx="3" fill="#3a200d" stroke="#1c0e04" strokeWidth="2" />
                        </svg>

                        {/* Top Orange/Red Triangular Pointer */}
                        <div
                            style={{
                                position: "relative",
                                zIndex: 5,
                                marginBottom: -14,
                                filter: "drop-shadow(0 3px 5px rgba(0,0,0,0.85))",
                            }}
                        >
                            <svg width="36" height="32" viewBox="0 0 36 32">
                                <polygon
                                    points="18,30 4,4 32,4"
                                    fill="url(#wofPointerGrad)"
                                    stroke="#3b1206"
                                    strokeWidth="2.5"
                                    strokeLinejoin="round"
                                />
                                <defs>
                                    <linearGradient id="wofPointerGrad" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor="#fb923c" />
                                        <stop offset="55%" stopColor="#ea580c" />
                                        <stop offset="100%" stopColor="#dc2626" />
                                    </linearGradient>
                                </defs>
                            </svg>
                        </div>

                        {/* Spinning Wheel SVG */}
                        <div
                            style={{
                                position: "relative",
                                width: 312,
                                height: 312,
                                borderRadius: "50%",
                                boxShadow:
                                    "0 12px 30px rgba(0,0,0,0.8), 0 0 0 6px #3b2310, 0 0 0 10px #7a4c24",
                                background: "#1b1008",
                                zIndex: 2,
                            }}
                        >
                            <div
                                style={{
                                    width: "100%",
                                    height: "100%",
                                    transform: `rotate(${rotation}deg)`,
                                    transition: isSpinning
                                        ? `transform ${SPIN_DURATION_MS}ms cubic-bezier(0.12, 0.85, 0.15, 1)`
                                        : "none",
                                    willChange: "transform",
                                }}
                            >
                                <svg width="312" height="312" viewBox="0 0 312 312">
                                    {displayLineup.map((prize, idx) => {
                                        const startDeg = idx * 30 - 90 - 15;
                                        const endDeg = idx * 30 - 90 + 15;
                                        const midDeg = idx * 30 - 90;
                                        const style = TIER_STYLES[prize.tier] || TIER_STYLES.common;
                                        const fill = idx % 2 === 0 ? style.wedgeFill : style.wedgeFillAlt;
                                        const isWin = !isSpinning && highlightedIndex === idx;
                                        const iconPos = polarToCartesian(156, 156, 114, midDeg);
                                        const textPos = polarToCartesian(156, 156, 76, midDeg);
                                        const iconUrl = iconUrls[idx];

                                        return (
                                            <g key={`${prize.id}-${idx}`}>
                                                <path
                                                    d={wedgePath(156, 156, 34, 152, startDeg, endDeg)}
                                                    fill={fill}
                                                    stroke={isWin ? "#ffffff" : "#2b190b"}
                                                    strokeWidth={isWin ? 3.5 : 2}
                                                />
                                                {iconUrl ? (
                                                    <image
                                                        href={iconUrl}
                                                        x={iconPos.x - 16}
                                                        y={iconPos.y - 14}
                                                        width={32}
                                                        height={28}
                                                        transform={`rotate(${idx * 30}, ${iconPos.x}, ${iconPos.y})`}
                                                    />
                                                ) : null}
                                                <text
                                                    x={textPos.x}
                                                    y={textPos.y}
                                                    fill={style.textColor}
                                                    fontSize="8.5"
                                                    fontWeight="800"
                                                    textAnchor="middle"
                                                    dominantBaseline="middle"
                                                    transform={`rotate(${idx * 30}, ${textPos.x}, ${textPos.y})`}
                                                >
                                                    {prize.shortName}
                                                </text>
                                            </g>
                                        );
                                    })}

                                    {/* Outer rim pegs */}
                                    {Array.from({ length: 12 }, (_, idx) => {
                                        const pegPos = polarToCartesian(156, 156, 148, idx * 30 - 90 - 15);
                                        return (
                                            <circle
                                                key={idx}
                                                cx={pegPos.x}
                                                cy={pegPos.y}
                                                r="3.5"
                                                fill="#fde68a"
                                                stroke="#451a03"
                                                strokeWidth="1.5"
                                            />
                                        );
                                    })}
                                </svg>
                            </div>

                            {/* Riveted dark-brown center hub (stationary) */}
                            <div
                                style={{
                                    position: "absolute",
                                    top: "50%",
                                    left: "50%",
                                    width: 68,
                                    height: 68,
                                    transform: "translate(-50%, -50%)",
                                    borderRadius: "50%",
                                    background:
                                        "radial-gradient(circle at 35% 30%, #6b4226 0%, #3b2211 65%, #1f1108 100%)",
                                    border: "4px solid #a16e3a",
                                    boxShadow: "0 4px 12px rgba(0,0,0,0.85), inset 0 2px 4px rgba(255,220,170,0.25)",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    pointerEvents: "none",
                                }}
                            >
                                <div
                                    style={{
                                        width: 24,
                                        height: 24,
                                        borderRadius: "50%",
                                        background: "radial-gradient(circle at 35% 35%, #f59e0b 0%, #b45309 70%, #451a03 100%)",
                                        border: "2px solid #fde68a",
                                    }}
                                />
                            </div>
                        </div>
                    </div>

                    {/* RIGHT: Riveted Metal/Wood Control Box */}
                    <div
                        style={{
                            position: "relative",
                            width: "min(340px, 100%)",
                            padding: "18px 20px 20px",
                            borderRadius: 14,
                            background:
                                "linear-gradient(180deg, #35302c 0%, #24201d 55%, #1a1715 100%)",
                            border: "3px solid #6b533b",
                            boxShadow:
                                "0 12px 28px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,230,190,0.16)",
                            display: "flex",
                            flexDirection: "column",
                            gap: 12,
                        }}
                    >
                        <Rivet style={{ top: 7, left: 7 }} />
                        <Rivet style={{ top: 7, right: 7 }} />
                        <Rivet style={{ bottom: 7, left: 7 }} />
                        <Rivet style={{ bottom: 7, right: 7 }} />

                        {/* Remaining Spins dark readout */}
                        <div
                            style={{
                                padding: "12px 14px",
                                borderRadius: 10,
                                background: "linear-gradient(180deg, #111113 0%, #1c1917 100%)",
                                border: "2px solid #44403c",
                                boxShadow: "inset 0 2px 8px rgba(0,0,0,0.85)",
                                textAlign: "center",
                            }}
                        >
                            <div
                                style={{
                                    fontSize: 12,
                                    fontWeight: 700,
                                    textTransform: "uppercase",
                                    letterSpacing: 1,
                                    color: "#d6c5ae",
                                    marginBottom: 4,
                                }}
                            >
                                Remaining Spins
                            </div>
                            <div
                                style={{
                                    fontSize: 38,
                                    fontWeight: 900,
                                    color: state.spinsAvailable > 0 ? "#fde047" : "#a8a29e",
                                    lineHeight: 1,
                                    textShadow: "0 2px 10px rgba(250, 204, 21, 0.35)",
                                }}
                            >
                                {state.spinsAvailable}
                            </div>
                            <div style={{ fontSize: 11.5, color: "#a8a29e", marginTop: 6 }}>
                                {state.freeSpins} Free · {state.paidSpins} Paid · GP: {fmtGp(state.balance.total)}
                            </div>
                        </div>

                        {/* Total Level Requirement Warning if under 1,200 */}
                        {!state.eligible ? (
                            <div
                                style={{
                                    padding: "8px 10px",
                                    borderRadius: 8,
                                    background: "rgba(153, 27, 27, 0.45)",
                                    border: "1px solid #ef4444",
                                    color: "#fecaca",
                                    fontSize: 12,
                                    textAlign: "center",
                                    fontWeight: 600,
                                }}
                            >
                                Requires {state.minTotalLevel.toLocaleString("en-US")}+ total level to spin or buy spins
                                (yours: {state.totalLevel.toLocaleString("en-US")}).
                            </div>
                        ) : null}

                        {/* Blue Rectangular Button: Add Spins */}
                        <button
                            type="button"
                            onClick={handleBuy}
                            disabled={isSpinning || !state.eligible || state.paidRemainingToday <= 0}
                            style={{
                                width: "100%",
                                padding: "12px 14px",
                                borderRadius: 8,
                                border: "2px solid #60a5fa",
                                background:
                                    canBuy
                                        ? "linear-gradient(180deg, #2563eb 0%, #1d4ed8 55%, #1e3a8a 100%)"
                                        : "linear-gradient(180deg, #334155 0%, #1e293b 100%)",
                                color: canBuy ? "#eff6ff" : "#94a3b8",
                                fontSize: 15,
                                fontWeight: 800,
                                letterSpacing: 0.4,
                                cursor: canBuy ? "pointer" : "not-allowed",
                                boxShadow: canBuy
                                    ? "0 4px 12px rgba(37, 99, 235, 0.45), inset 0 1px 0 rgba(255,255,255,0.28)"
                                    : "none",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                            }}
                        >
                            <span>Add Spins</span>
                            <span style={{ fontSize: 12, fontWeight: 700, opacity: 0.92 }}>
                                10M GP · {state.paidRemainingToday} left
                            </span>
                        </button>

                        {/* Large Rounded Green Primary Button: Spin Now */}
                        <button
                            type="button"
                            onClick={handleSpin}
                            disabled={!canSpin}
                            style={{
                                width: "100%",
                                padding: "16px 18px",
                                borderRadius: 14,
                                border: canSpin ? "3px solid #86efac" : "3px solid #44403c",
                                background: canSpin
                                    ? "linear-gradient(180deg, #22c55e 0%, #16a34a 55%, #15803d 100%)"
                                    : "linear-gradient(180deg, #3f3f46 0%, #27272a 100%)",
                                color: canSpin ? "#ffffff" : "#a1a1aa",
                                fontSize: 22,
                                fontWeight: 900,
                                letterSpacing: 1,
                                textTransform: "uppercase",
                                cursor: canSpin ? "pointer" : "not-allowed",
                                boxShadow: canSpin
                                    ? "0 8px 20px rgba(22, 163, 74, 0.55), inset 0 2px 0 rgba(255,255,255,0.35)"
                                    : "none",
                                textShadow: canSpin ? "0 2px 3px rgba(0,0,0,0.45)" : "none",
                            }}
                        >
                            {isSpinning ? "Spinning..." : "Spin Now"}
                        </button>

                        {/* Pending Rewards Claim Button (only if inventory+bank were both full) */}
                        {state.pendingCount > 0 ? (
                            <button
                                type="button"
                                onClick={handleClaim}
                                disabled={isSpinning}
                                style={{
                                    width: "100%",
                                    padding: "8px 12px",
                                    borderRadius: 8,
                                    border: "1px solid #f59e0b",
                                    background: "linear-gradient(180deg, #b45309 0%, #78350f 100%)",
                                    color: "#fef3c7",
                                    fontSize: 12.5,
                                    fontWeight: 800,
                                    cursor: "pointer",
                                }}
                            >
                                Claim Pending Rewards ({state.pendingCount})
                            </button>
                        ) : null}

                        {/* Win / Status / Error Feedback */}
                        {winBanner ? (
                            <div
                                style={{
                                    padding: "10px 12px",
                                    borderRadius: 9,
                                    background: "rgba(18, 14, 10, 0.92)",
                                    border: `2px solid ${TIER_STYLES[winBanner.tier].border}`,
                                    boxShadow: TIER_STYLES[winBanner.tier].glow,
                                    color: "#fef9c3",
                                    fontSize: 13,
                                    fontWeight: 800,
                                    textAlign: "center",
                                }}
                            >
                                <span
                                    style={{
                                        display: "inline-block",
                                        padding: "2px 7px",
                                        borderRadius: 4,
                                        background: TIER_STYLES[winBanner.tier].badgeBg,
                                        color: "#ffffff",
                                        fontSize: 10.5,
                                        textTransform: "uppercase",
                                        marginRight: 6,
                                    }}
                                >
                                    {TIER_STYLES[winBanner.tier].label}
                                </span>
                                {winBanner.text}
                            </div>
                        ) : statusMessage ? (
                            <div
                                style={{
                                    padding: "8px 10px",
                                    borderRadius: 8,
                                    background: "rgba(22, 101, 52, 0.35)",
                                    border: "1px solid #4ade80",
                                    color: "#dcfce7",
                                    fontSize: 12,
                                    textAlign: "center",
                                    fontWeight: 600,
                                }}
                            >
                                {statusMessage}
                            </div>
                        ) : null}

                        {error ? (
                            <div
                                style={{
                                    padding: "8px 10px",
                                    borderRadius: 8,
                                    background: "rgba(153, 27, 27, 0.45)",
                                    border: "1px solid #f87171",
                                    color: "#fee2e2",
                                    fontSize: 12,
                                    textAlign: "center",
                                    fontWeight: 600,
                                }}
                            >
                                {error}
                            </div>
                        ) : null}
                    </div>
                </div>

                {/* BOTTOM PRIZE ROW: Wooden shelf holding 12 framed prize slots */}
                <div
                    style={{
                        position: "relative",
                        padding: "12px 12px 10px",
                        borderRadius: 12,
                        background: "linear-gradient(180deg, #4b2d16 0%, #311c0c 55%, #231307 100%)",
                        border: "2px solid #784b24",
                        boxShadow: "inset 0 2px 10px rgba(0,0,0,0.65), 0 4px 12px rgba(0,0,0,0.5)",
                    }}
                >
                    <div
                        style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
                            gap: 8,
                        }}
                    >
                        {displayLineup.map((prize, idx) => {
                            const style = TIER_STYLES[prize.tier] || TIER_STYLES.common;
                            const isWinner = !isSpinning && highlightedIndex === idx;
                            const iconUrl = iconUrls[idx];

                            return (
                                <div
                                    key={`shelf-${prize.id}-${idx}`}
                                    title={`${prize.name} (${style.label})`}
                                    style={{
                                        position: "relative",
                                        padding: "7px 5px 6px",
                                        borderRadius: 8,
                                        background: isWinner
                                            ? "linear-gradient(180deg, #3f2f16 0%, #24190a 100%)"
                                            : "linear-gradient(180deg, #1f1915 0%, #14100d 100%)",
                                        border: `2px solid ${style.border}`,
                                        boxShadow: isWinner
                                            ? `${style.glow}, inset 0 0 12px rgba(255,255,255,0.22)`
                                            : "inset 0 2px 6px rgba(0,0,0,0.7)",
                                        transform: isWinner ? "scale(1.06)" : "scale(1)",
                                        transition: "transform 220ms ease, box-shadow 220ms ease",
                                        display: "flex",
                                        flexDirection: "column",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        minHeight: 66,
                                        zIndex: isWinner ? 3 : 1,
                                    }}
                                >
                                    <div
                                        style={{
                                            height: 32,
                                            display: "flex",
                                            alignItems: "center",
                                            justifyContent: "center",
                                        }}
                                    >
                                        {iconUrl ? (
                                            <img
                                                src={iconUrl}
                                                alt={prize.name}
                                                style={{
                                                    width: 36,
                                                    height: 32,
                                                    imageRendering: "pixelated",
                                                }}
                                            />
                                        ) : (
                                            <span
                                                style={{
                                                    fontSize: 11,
                                                    fontWeight: 900,
                                                    padding: "2px 6px",
                                                    borderRadius: 4,
                                                    background: style.badgeBg,
                                                    color: "#fff",
                                                }}
                                            >
                                                {prize.isCoins ? "GP" : "ITEM"}
                                            </span>
                                        )}
                                    </div>
                                    <div
                                        style={{
                                            fontSize: 10.5,
                                            fontWeight: 700,
                                            color: isWinner ? "#fef08a" : "#f5e6cc",
                                            textAlign: "center",
                                            lineHeight: 1.15,
                                            overflow: "hidden",
                                            textOverflow: "ellipsis",
                                            whiteSpace: "nowrap",
                                            width: "100%",
                                            marginTop: 3,
                                        }}
                                    >
                                        {prize.shortName}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
}
