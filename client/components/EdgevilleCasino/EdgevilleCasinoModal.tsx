import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { subscribePluginMessages } from "../../network/serverConnection/domain/pluginMessages";
import { send } from "../../network/serverConnection/connection/send";

const CHANNEL = "val-casino";
const MIN_BET = 500_000;
const MAX_BET = 1_000_000_000;

const BET_PRESETS: Array<{ label: string; value: number }> = [
    { label: "500K", value: 500_000 },
    { label: "1M", value: 1_000_000 },
    { label: "5M", value: 5_000_000 },
    { label: "10M", value: 10_000_000 },
    { label: "50M", value: 50_000_000 },
    { label: "100M", value: 100_000_000 },
    { label: "500M", value: 500_000_000 },
    { label: "1B", value: 1_000_000_000 },
];

const RED_SET = new Set([
    1, 3, 5, 7, 9, 12, 14, 16, 18,
    19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

// Official European single-zero wheel order
const EUROPEAN_WHEEL = [
    0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,
    5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

interface CasinoCard {
    rank: string;
    suit: string;
}

interface HandScore {
    total: number;
    soft: boolean;
    isBlackjack: boolean;
}

interface BalanceState {
    coins: number;
    platinum: number;
    totalGp: number;
}

interface BlackjackState {
    phase: "idle" | "player_turn" | "settled";
    bet: number;
    doubled?: boolean;
    playerHand: CasinoCard[];
    dealerHand: CasinoCard[];
    playerScore: HandScore;
    dealerScore: HandScore;
    canDouble: boolean;
    outcome: "blackjack" | "win" | "push" | "lose" | "bust" | null;
    payout: number;
    platinumPaid: number;
    message: string;
}

interface RouletteSpin {
    result: number;
    color: "green" | "red" | "black";
    bet: number;
    betType: string;
    betNumber: number | null;
    betLabel: string;
    won: boolean;
    multiplier: number;
    payout: number;
    platinumPaid: number;
    message: string;
    history: Array<{ number: number; color: "green" | "red" | "black" }>;
}

interface RouletteState {
    lastSpin: RouletteSpin | null;
    history: Array<{ number: number; color: "green" | "red" | "black" }>;
    message: string;
}

type RouletteBetType =
    | "red" | "black" | "even" | "odd" | "low" | "high"
    | "dozen1" | "dozen2" | "dozen3" | "green" | "straight";

function fmtGp(n: number): string {
    const v = Math.floor(Number(n) || 0);
    if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(v % 1_000_000_000 === 0 ? 0 : 2)}B`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 2)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(v % 1_000 === 0 ? 0 : 1)}K`;
    return v.toLocaleString("en-US");
}

function parseBetInput(raw: string): number | null {
    const s = raw.trim().toLowerCase().replace(/[,_\s]/g, "");
    const m = /^(\d+(?:\.\d+)?)([kmb]?)$/.exec(s);
    if (!m) return null;
    const mult = m[2] === "b" ? 1e9 : m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1;
    const val = Math.floor(Number(m[1]) * mult + 1e-6);
    if (!Number.isSafeInteger(val) || val <= 0) return null;
    return Math.min(MAX_BET, Math.max(MIN_BET, val));
}

function sendCasinoAction(data: Record<string, unknown>): void {
    send({
        type: "plugin_message",
        payload: { channel: CHANNEL, data },
    });
}

function suitSymbol(suit: string): { symbol: string; isRed: boolean } {
    switch (suit) {
        case "H": return { symbol: "♥", isRed: true };
        case "D": return { symbol: "♦", isRed: true };
        case "S": return { symbol: "♠", isRed: false };
        case "C": return { symbol: "♣", isRed: false };
        default:  return { symbol: "?", isRed: false };
    }
}

function numberColor(n: number): "green" | "red" | "black" {
    if (n === 0) return "green";
    return RED_SET.has(n) ? "red" : "black";
}

function PlayingCard({ card }: { card: CasinoCard }) {
    const hidden = card.rank === "?";
    const { symbol, isRed } = suitSymbol(card.suit);

    if (hidden) {
        return (
            <div
                style={{
                    width: 68,
                    height: 98,
                    borderRadius: 8,
                    background: "linear-gradient(135deg, #5c1919 0%, #2e0a0a 100%)",
                    border: "2px solid #d4af37",
                    boxShadow: "0 4px 12px rgba(0,0,0,0.55)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#d4af37",
                    fontSize: 28,
                    fontWeight: 700,
                    userSelect: "none",
                }}
            >
                ✦
            </div>
        );
    }

    return (
        <div
            style={{
                width: 68,
                height: 98,
                borderRadius: 8,
                background: "linear-gradient(180deg, #fffdf7 0%, #f1e8d6 100%)",
                border: "2px solid #c9b58a",
                boxShadow: "0 4px 12px rgba(0,0,0,0.5)",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                padding: "5px 7px",
                color: isRed ? "#c62828" : "#1c1c1c",
                fontWeight: 700,
                userSelect: "none",
            }}
        >
            <div style={{ fontSize: 15, lineHeight: 1 }}>
                {card.rank}
                <span style={{ marginLeft: 2 }}>{symbol}</span>
            </div>
            <div style={{ fontSize: 28, textAlign: "center", lineHeight: 1 }}>{symbol}</div>
            <div style={{ fontSize: 15, lineHeight: 1, textAlign: "right" }}>
                {card.rank}
                <span style={{ marginLeft: 2 }}>{symbol}</span>
            </div>
        </div>
    );
}

export function EdgevilleCasinoModal() {
    const [game, setGame] = useState<"blackjack" | "roulette" | null>(null);
    const [balance, setBalance] = useState<BalanceState>({ coins: 0, platinum: 0, totalGp: 0 });
    const [bjState, setBjState] = useState<BlackjackState | null>(null);
    const [rlState, setRlState] = useState<RouletteState | null>(null);
    const [error, setError] = useState<string | null>(null);

    const [betAmount, setBetAmount] = useState<number>(MIN_BET);
    const [betText, setBetText] = useState<string>("500k");

    // Roulette controls
    const [rlBetType, setRlBetType] = useState<RouletteBetType>("red");
    const [rlStraightNumber, setRlStraightNumber] = useState<number>(17);
    const [isSpinning, setIsSpinning] = useState<boolean>(false);
    const [displayNumber, setDisplayNumber] = useState<number | null>(null);
    const spinTimerRef = useRef<number | null>(null);

    const clearSpinTimer = useCallback(() => {
        if (spinTimerRef.current !== null) {
            window.clearInterval(spinTimerRef.current);
            spinTimerRef.current = null;
        }
    }, []);

    const closeCasino = useCallback(() => {
        clearSpinTimer();
        setIsSpinning(false);
        setGame(null);
        setError(null);
        sendCasinoAction({ action: "close" });
    }, [clearSpinTimer]);

    useEffect(() => {
        const unsub = subscribePluginMessages((msg) => {
            if (msg.channel !== CHANNEL) return;
            const d = msg.data as Record<string, any>;
            if (!d || typeof d !== "object") return;

            if (d.type === "close") {
                clearSpinTimer();
                setIsSpinning(false);
                setGame(null);
                setError(typeof d.error === "string" ? d.error : null);
                return;
            }

            if (d.balance && typeof d.balance === "object") {
                setBalance({
                    coins: Number(d.balance.coins) || 0,
                    platinum: Number(d.balance.platinum) || 0,
                    totalGp: Number(d.balance.totalGp) || 0,
                });
            }

            if (typeof d.error === "string" && d.error.length > 0) {
                setError(d.error);
            } else {
                setError(null);
            }

            if (d.game === "blackjack") {
                setGame("blackjack");
                if (d.state) setBjState(d.state as BlackjackState);
            } else if (d.game === "roulette") {
                setGame("roulette");
                if (d.state) {
                    const nextRl = d.state as RouletteState;
                    if (d.type === "state" && nextRl.lastSpin) {
                        const target = nextRl.lastSpin.result;
                        clearSpinTimer();
                        setIsSpinning(true);
                        let ticks = 0;
                        const maxTicks = 12;
                        spinTimerRef.current = window.setInterval(() => {
                            ticks++;
                            if (ticks >= maxTicks) {
                                clearSpinTimer();
                                setDisplayNumber(target);
                                setRlState(nextRl);
                                setIsSpinning(false);
                            } else {
                                const idx = Math.floor(Math.random() * EUROPEAN_WHEEL.length);
                                setDisplayNumber(EUROPEAN_WHEEL[idx]);
                            }
                        }, 55);
                    } else {
                        setRlState(nextRl);
                        if (nextRl.lastSpin) setDisplayNumber(nextRl.lastSpin.result);
                    }
                }
            }
        });
        return () => {
            unsub();
            clearSpinTimer();
        };
    }, [clearSpinTimer]);

    useEffect(() => {
        if (!game) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.stopPropagation();
                closeCasino();
            }
        };
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [game, closeCasino]);

    const applyBet = useCallback((value: number) => {
        const clamped = Math.min(MAX_BET, Math.max(MIN_BET, Math.floor(value)));
        setBetAmount(clamped);
        setBetText(fmtGp(clamped));
    }, []);

    const handleBetTextChange = useCallback((val: string) => {
        setBetText(val);
        const parsed = parseBetInput(val);
        if (parsed !== null) setBetAmount(parsed);
    }, []);

    const rlBetLabel = useMemo(() => {
        switch (rlBetType) {
            case "red": return "Red (1:1)";
            case "black": return "Black (1:1)";
            case "even": return "Even (1:1)";
            case "odd": return "Odd (1:1)";
            case "low": return "1–18 (1:1)";
            case "high": return "19–36 (1:1)";
            case "dozen1": return "1st 12 (2:1)";
            case "dozen2": return "2nd 12 (2:1)";
            case "dozen3": return "3rd 12 (2:1)";
            case "green": return "Green 0 (35:1)";
            case "straight": return `Straight #${rlStraightNumber} (35:1)`;
        }
    }, [rlBetType, rlStraightNumber]);

    if (!game) return null;

    const bjBusy = bjState?.phase === "player_turn";

    return (
        <div
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            style={{
                position: "fixed",
                inset: 0,
                zIndex: 2500,
                background: "rgba(8, 6, 4, 0.72)",
                backdropFilter: "blur(3px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 16,
                fontFamily: "'OSRS Bold', 'Segoe UI', system-ui, sans-serif",
            }}
        >
            <div
                style={{
                    width: "100%",
                    maxWidth: game === "roulette" ? 760 : 660,
                    maxHeight: "92vh",
                    overflowY: "auto",
                    background: "linear-gradient(180deg, #2b2117 0%, #1b140d 100%)",
                    border: "3px solid #8a6d3b",
                    borderRadius: 12,
                    boxShadow: "0 20px 60px rgba(0,0,0,0.85), inset 0 0 0 1px rgba(255,215,100,0.18)",
                    color: "#f4e6c8",
                }}
            >
                {/* Header */}
                <div
                    style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "12px 18px",
                        borderBottom: "2px solid #594526",
                        background: "linear-gradient(180deg, #3a2b1c 0%, #261c12 100%)",
                    }}
                >
                    <div>
                        <div style={{ fontSize: 20, color: "#ffd966", letterSpacing: 0.5 }}>
                            {game === "blackjack" ? "♠ Edgeville Casino — Blackjack ♥" : "◎ Edgeville Casino — European Roulette"}
                        </div>
                        <div style={{ fontSize: 12, color: "#cbb790", marginTop: 2 }}>
                            Min Bet: 500K GP · Max Bet: 1B GP · Large wins paid in Platinum tokens
                        </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                        <div style={{ textAlign: "right", fontSize: 13 }}>
                            <div style={{ color: "#ffd966", fontWeight: 700 }}>
                                Balance: {fmtGp(balance.totalGp)} GP
                            </div>
                            <div style={{ fontSize: 11, color: "#b7a685" }}>
                                Coins: {fmtGp(balance.coins)} · Plat: {balance.platinum.toLocaleString("en-US")}
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={closeCasino}
                            aria-label="Close Casino"
                            style={{
                                width: 32,
                                height: 32,
                                borderRadius: 6,
                                border: "1px solid #8a6d3b",
                                background: "#4a1c1c",
                                color: "#ffd966",
                                fontSize: 18,
                                fontWeight: 700,
                                cursor: "pointer",
                            }}
                        >
                            ×
                        </button>
                    </div>
                </div>

                {/* Error banner */}
                {error ? (
                    <div
                        style={{
                            margin: "12px 18px 0",
                            padding: "8px 12px",
                            borderRadius: 6,
                            background: "rgba(180, 35, 35, 0.25)",
                            border: "1px solid #d34a4a",
                            color: "#ffb4b4",
                            fontSize: 13,
                        }}
                    >
                        {error}
                    </div>
                ) : null}

                {/* Body */}
                <div style={{ padding: 18 }}>
                    {game === "blackjack" && bjState ? (
                        <div>
                            {/* Green felt table */}
                            <div
                                style={{
                                    background: "radial-gradient(ellipse at center, #145a32 0%, #0b3b20 100%)",
                                    border: "2px solid #8a6d3b",
                                    borderRadius: 10,
                                    padding: 16,
                                    boxShadow: "inset 0 0 28px rgba(0,0,0,0.65)",
                                }}
                            >
                                {/* Dealer Hand */}
                                <div style={{ marginBottom: 16 }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                                        <span style={{ fontSize: 14, color: "#ffd966", textTransform: "uppercase", letterSpacing: 1 }}>
                                            Dealer
                                        </span>
                                        <span
                                            style={{
                                                padding: "2px 10px",
                                                borderRadius: 999,
                                                background: "rgba(0,0,0,0.45)",
                                                border: "1px solid rgba(255,217,102,0.4)",
                                                fontSize: 13,
                                                color: "#fff",
                                            }}
                                        >
                                            {bjState.dealerHand.length > 0
                                                ? `Total: ${bjState.dealerScore.total}${bjState.phase === "player_turn" ? " + ?" : ""}`
                                                : "Waiting"}
                                        </span>
                                    </div>
                                    <div style={{ display: "flex", gap: 10, minHeight: 98, alignItems: "center", flexWrap: "wrap" }}>
                                        {bjState.dealerHand.length > 0 ? (
                                            bjState.dealerHand.map((c, idx) => <PlayingCard key={`d-${idx}`} card={c} />)
                                        ) : (
                                            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 13 }}>
                                                Dealer stands on all 17s · Blackjack pays 3:2
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Status Banner */}
                                <div
                                    style={{
                                        margin: "12px 0",
                                        padding: "10px 14px",
                                        borderRadius: 8,
                                        textAlign: "center",
                                        fontSize: 15,
                                        fontWeight: 700,
                                        background:
                                            bjState.outcome === "blackjack" || bjState.outcome === "win"
                                                ? "rgba(34, 139, 34, 0.45)"
                                                : bjState.outcome === "push"
                                                  ? "rgba(212, 175, 55, 0.35)"
                                                  : bjState.outcome === "lose" || bjState.outcome === "bust"
                                                    ? "rgba(180, 35, 35, 0.45)"
                                                    : "rgba(0, 0, 0, 0.35)",
                                        border: "1px solid rgba(255, 217, 102, 0.35)",
                                        color: "#fff8e1",
                                    }}
                                >
                                    {bjState.message}
                                </div>

                                {/* Player Hand */}
                                <div>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                                        <span style={{ fontSize: 14, color: "#ffd966", textTransform: "uppercase", letterSpacing: 1 }}>
                                            Your Hand {bjState.bet > 0 ? `(Bet: ${fmtGp(bjState.bet)} GP)` : ""}
                                        </span>
                                        <span
                                            style={{
                                                padding: "2px 10px",
                                                borderRadius: 999,
                                                background: "rgba(0,0,0,0.45)",
                                                border: "1px solid rgba(255,217,102,0.4)",
                                                fontSize: 13,
                                                color: "#fff",
                                            }}
                                        >
                                            {bjState.playerHand.length > 0
                                                ? `Total: ${bjState.playerScore.total}${bjState.playerScore.soft ? " (Soft)" : ""}`
                                                : "Ready"}
                                        </span>
                                    </div>
                                    <div style={{ display: "flex", gap: 10, minHeight: 98, alignItems: "center", flexWrap: "wrap" }}>
                                        {bjState.playerHand.length > 0 ? (
                                            bjState.playerHand.map((c, idx) => <PlayingCard key={`p-${idx}`} card={c} />)
                                        ) : (
                                            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 13 }}>
                                                Select your wager below and press Deal
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Blackjack Action Controls */}
                            <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
                                <button
                                    type="button"
                                    disabled={bjBusy}
                                    onClick={() => sendCasinoAction({ action: "bj_deal", bet: betAmount })}
                                    style={{
                                        flex: 1,
                                        minWidth: 110,
                                        padding: "11px 16px",
                                        borderRadius: 8,
                                        border: "1px solid #d4af37",
                                        background: bjBusy ? "#3b352c" : "linear-gradient(180deg, #b8860b 0%, #8b6508 100%)",
                                        color: bjBusy ? "#888" : "#fff",
                                        fontWeight: 700,
                                        fontSize: 15,
                                        cursor: bjBusy ? "not-allowed" : "pointer",
                                    }}
                                >
                                    Deal ({fmtGp(betAmount)})
                                </button>
                                <button
                                    type="button"
                                    disabled={!bjBusy}
                                    onClick={() => sendCasinoAction({ action: "bj_hit" })}
                                    style={{
                                        flex: 1,
                                        minWidth: 90,
                                        padding: "11px 16px",
                                        borderRadius: 8,
                                        border: "1px solid #4caf50",
                                        background: !bjBusy ? "#2c332c" : "linear-gradient(180deg, #2e7d32 0%, #1b5e20 100%)",
                                        color: !bjBusy ? "#777" : "#fff",
                                        fontWeight: 700,
                                        fontSize: 15,
                                        cursor: !bjBusy ? "not-allowed" : "pointer",
                                    }}
                                >
                                    Hit
                                </button>
                                <button
                                    type="button"
                                    disabled={!bjBusy}
                                    onClick={() => sendCasinoAction({ action: "bj_stand" })}
                                    style={{
                                        flex: 1,
                                        minWidth: 90,
                                        padding: "11px 16px",
                                        borderRadius: 8,
                                        border: "1px solid #e57373",
                                        background: !bjBusy ? "#382c2c" : "linear-gradient(180deg, #c62828 0%, #8e0000 100%)",
                                        color: !bjBusy ? "#777" : "#fff",
                                        fontWeight: 700,
                                        fontSize: 15,
                                        cursor: !bjBusy ? "not-allowed" : "pointer",
                                    }}
                                >
                                    Stand
                                </button>
                                <button
                                    type="button"
                                    disabled={!bjBusy || !bjState.canDouble}
                                    onClick={() => sendCasinoAction({ action: "bj_double" })}
                                    style={{
                                        flex: 1,
                                        minWidth: 120,
                                        padding: "11px 16px",
                                        borderRadius: 8,
                                        border: "1px solid #64b5f6",
                                        background: !bjBusy || !bjState.canDouble ? "#2b3238" : "linear-gradient(180deg, #1976d2 0%, #0d47a1 100%)",
                                        color: !bjBusy || !bjState.canDouble ? "#777" : "#fff",
                                        fontWeight: 700,
                                        fontSize: 15,
                                        cursor: !bjBusy || !bjState.canDouble ? "not-allowed" : "pointer",
                                    }}
                                >
                                    Double Down
                                </button>
                            </div>
                        </div>
                    ) : null}

                    {game === "roulette" && rlState ? (
                        <div>
                            {/* Wheel Readout + Recent History */}
                            <div
                                style={{
                                    background: "radial-gradient(ellipse at center, #145a32 0%, #0b3b20 100%)",
                                    border: "2px solid #8a6d3b",
                                    borderRadius: 10,
                                    padding: 14,
                                    boxShadow: "inset 0 0 28px rgba(0,0,0,0.65)",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                                        <div
                                            style={{
                                                width: 72,
                                                height: 72,
                                                borderRadius: "50%",
                                                border: "4px solid #d4af37",
                                                background:
                                                    displayNumber === null
                                                        ? "#1c1c1c"
                                                        : numberColor(displayNumber) === "green"
                                                          ? "#1b8a3c"
                                                          : numberColor(displayNumber) === "red"
                                                            ? "#b71c1c"
                                                            : "#151515",
                                                display: "flex",
                                                alignItems: "center",
                                                justifyContent: "center",
                                                fontSize: 28,
                                                fontWeight: 800,
                                                color: "#fff",
                                                boxShadow: isSpinning ? "0 0 20px #ffd966" : "0 4px 12px rgba(0,0,0,0.6)",
                                            }}
                                        >
                                            {displayNumber === null ? "◎" : displayNumber}
                                        </div>
                                        <div>
                                            <div style={{ fontSize: 15, fontWeight: 700, color: "#ffd966" }}>
                                                {isSpinning ? "Spinning European Wheel..." : `Selected Bet: ${rlBetLabel}`}
                                            </div>
                                            <div style={{ fontSize: 13, color: "#f4e6c8", marginTop: 4 }}>
                                                {isSpinning ? "Good luck!" : rlState.message}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Recent spins */}
                                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", maxWidth: 260, justifyContent: "flex-end" }}>
                                        {rlState.history.slice(0, 10).map((h, i) => (
                                            <span
                                                key={`h-${i}`}
                                                style={{
                                                    width: 26,
                                                    height: 26,
                                                    borderRadius: "50%",
                                                    background: h.color === "green" ? "#1b8a3c" : h.color === "red" ? "#b71c1c" : "#1a1a1a",
                                                    border: i === 0 ? "2px solid #ffd966" : "1px solid rgba(255,255,255,0.25)",
                                                    display: "inline-flex",
                                                    alignItems: "center",
                                                    justifyContent: "center",
                                                    fontSize: 11,
                                                    fontWeight: 700,
                                                    color: "#fff",
                                                }}
                                            >
                                                {h.number}
                                            </span>
                                        ))}
                                    </div>
                                </div>

                                {/* Outside Bets */}
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6, marginTop: 14 }}>
                                    {(
                                        [
                                            { id: "red", label: "Red 1:1", bg: "#9c1f1f" },
                                            { id: "black", label: "Black 1:1", bg: "#1c1c1c" },
                                            { id: "even", label: "Even 1:1", bg: "#264653" },
                                            { id: "odd", label: "Odd 1:1", bg: "#264653" },
                                            { id: "green", label: "Green 0 · 35:1", bg: "#1b7a37" },
                                            { id: "low", label: "1–18 · 1:1", bg: "#2a3d45" },
                                            { id: "high", label: "19–36 · 1:1", bg: "#2a3d45" },
                                            { id: "dozen1", label: "1st 12 · 2:1", bg: "#3b3a28" },
                                            { id: "dozen2", label: "2nd 12 · 2:1", bg: "#3b3a28" },
                                            { id: "dozen3", label: "3rd 12 · 2:1", bg: "#3b3a28" },
                                        ] as Array<{ id: RouletteBetType; label: string; bg: string }>
                                    ).map((opt) => {
                                        const active = rlBetType === opt.id;
                                        return (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                disabled={isSpinning}
                                                onClick={() => setRlBetType(opt.id)}
                                                style={{
                                                    padding: "8px 6px",
                                                    borderRadius: 6,
                                                    background: opt.bg,
                                                    border: active ? "2px solid #ffd966" : "1px solid rgba(255,255,255,0.2)",
                                                    color: "#fff",
                                                    fontSize: 12,
                                                    fontWeight: 700,
                                                    cursor: isSpinning ? "not-allowed" : "pointer",
                                                    boxShadow: active ? "0 0 10px rgba(255,217,102,0.5)" : "none",
                                                }}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>

                                {/* Straight-Up 0-36 Board */}
                                <div style={{ marginTop: 12 }}>
                                    <div style={{ fontSize: 11, color: "#cbb790", marginBottom: 6 }}>
                                        Straight-Up Number (35:1) — click any number 0–36:
                                    </div>
                                    <div style={{ display: "grid", gridTemplateColumns: "repeat(13, minmax(0, 1fr))", gap: 4 }}>
                                        {Array.from({ length: 37 }, (_, n) => {
                                            const col = numberColor(n);
                                            const active = rlBetType === "straight" && rlStraightNumber === n;
                                            return (
                                                <button
                                                    key={n}
                                                    type="button"
                                                    disabled={isSpinning}
                                                    onClick={() => {
                                                        setRlBetType("straight");
                                                        setRlStraightNumber(n);
                                                    }}
                                                    style={{
                                                        padding: "5px 0",
                                                        borderRadius: 4,
                                                        background: col === "green" ? "#1b8a3c" : col === "red" ? "#a61c1c" : "#181818",
                                                        border: active ? "2px solid #ffd966" : "1px solid rgba(255,255,255,0.18)",
                                                        color: "#fff",
                                                        fontSize: 12,
                                                        fontWeight: 700,
                                                        cursor: isSpinning ? "not-allowed" : "pointer",
                                                    }}
                                                >
                                                    {n}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            {/* Spin Button */}
                            <div style={{ marginTop: 12 }}>
                                <button
                                    type="button"
                                    disabled={isSpinning}
                                    onClick={() =>
                                        sendCasinoAction({
                                            action: "rl_spin",
                                            bet: betAmount,
                                            betType: rlBetType,
                                            ...(rlBetType === "straight" ? { number: rlStraightNumber } : {}),
                                        })
                                    }
                                    style={{
                                        width: "100%",
                                        padding: "12px 16px",
                                        borderRadius: 8,
                                        border: "1px solid #d4af37",
                                        background: isSpinning ? "#3b352c" : "linear-gradient(180deg, #b8860b 0%, #8b6508 100%)",
                                        color: isSpinning ? "#888" : "#fff",
                                        fontWeight: 700,
                                        fontSize: 16,
                                        cursor: isSpinning ? "not-allowed" : "pointer",
                                    }}
                                >
                                    {isSpinning ? "Spinning..." : `Spin Wheel — ${fmtGp(betAmount)} GP on ${rlBetLabel}`}
                                </button>
                            </div>
                        </div>
                    ) : null}

                    {/* Shared Bet Controls (500K - 1B) */}
                    <div
                        style={{
                            marginTop: 16,
                            padding: 12,
                            borderRadius: 8,
                            background: "rgba(0, 0, 0, 0.3)",
                            border: "1px solid #594526",
                        }}
                    >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                            <span style={{ fontSize: 13, color: "#ffd966", fontWeight: 700 }}>
                                Wager Amount (500K – 1B GP):
                            </span>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <input
                                    type="text"
                                    value={betText}
                                    disabled={bjBusy || isSpinning}
                                    onChange={(e) => handleBetTextChange(e.target.value)}
                                    onBlur={() => applyBet(betAmount)}
                                    placeholder="e.g. 500k, 10m, 1b"
                                    style={{
                                        width: 130,
                                        padding: "5px 8px",
                                        borderRadius: 5,
                                        border: "1px solid #8a6d3b",
                                        background: "#14100b",
                                        color: "#ffd966",
                                        fontWeight: 700,
                                        fontSize: 13,
                                    }}
                                />
                                <button
                                    type="button"
                                    disabled={bjBusy || isSpinning}
                                    onClick={() => applyBet(Math.floor(betAmount / 2))}
                                    style={{
                                        padding: "5px 9px",
                                        borderRadius: 5,
                                        border: "1px solid #8a6d3b",
                                        background: "#2e2418",
                                        color: "#f4e6c8",
                                        fontWeight: 700,
                                        fontSize: 12,
                                        cursor: bjBusy || isSpinning ? "not-allowed" : "pointer",
                                    }}
                                >
                                    ½×
                                </button>
                                <button
                                    type="button"
                                    disabled={bjBusy || isSpinning}
                                    onClick={() => applyBet(betAmount * 2)}
                                    style={{
                                        padding: "5px 9px",
                                        borderRadius: 5,
                                        border: "1px solid #8a6d3b",
                                        background: "#2e2418",
                                        color: "#f4e6c8",
                                        fontWeight: 700,
                                        fontSize: 12,
                                        cursor: bjBusy || isSpinning ? "not-allowed" : "pointer",
                                    }}
                                >
                                    2×
                                </button>
                            </div>
                        </div>

                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {BET_PRESETS.map((p) => {
                                const selected = betAmount === p.value;
                                return (
                                    <button
                                        key={p.label}
                                        type="button"
                                        disabled={bjBusy || isSpinning}
                                        onClick={() => applyBet(p.value)}
                                        style={{
                                            flex: "1 1 62px",
                                            padding: "6px 8px",
                                            borderRadius: 5,
                                            border: selected ? "1px solid #ffd966" : "1px solid #594526",
                                            background: selected ? "#6b4f1d" : "#241c13",
                                            color: selected ? "#fff" : "#cbb790",
                                            fontWeight: 700,
                                            fontSize: 12,
                                            cursor: bjBusy || isSpinning ? "not-allowed" : "pointer",
                                        }}
                                    >
                                        {p.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
