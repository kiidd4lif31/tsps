import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { subscribePluginMessages } from "../../network/serverConnection/domain/pluginMessages";
import { send } from "../../network/serverConnection/connection/send";
import {
    AnimSpeed,
    CARD_ANIM_MS,
    CARD_DEAL_STEP_MS,
    CardSlotAnim,
    ROULETTE_POCKET_RADIUS,
    ROULETTE_SPIN_DURATION_MS,
    animSpeedLabel,
    cardToken,
    computeCardAnimations,
    computeRouletteSpinFrame,
    computeRouletteSpinTargets,
    ensureCasinoAnimationStyles,
    isBigWin,
    loadCasinoMuted,
    nextAnimSpeed,
    playCasinoSound,
    saveCasinoMuted,
} from "./casinoAnimations";
import { CasinoHistoryPayload, CasinoInfoDrawer, CasinoProfile } from "./CasinoInfoDrawer";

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

function cardAnimStyle(anim?: CardSlotAnim, animMs = 280, highlight = false): React.CSSProperties {
    if (!anim || anim.kind === "none" || animMs <= 0) {
        return highlight ? { animation: "valWinCardGlow 1.5s ease-in-out infinite" } : {};
    }
    const name = anim.kind === "flip" ? "valCardFlip" : "valCardDeal";
    return {
        animation: `${name} ${animMs}ms cubic-bezier(0.2, 0.85, 0.25, 1) ${anim.delayMs}ms both${highlight ? ", valWinCardGlow 1.5s ease-in-out infinite" : ""}`,
    };
}

function PlayingCard({ card, anim, animMs = 280, highlight = false }: { card: CasinoCard; anim?: CardSlotAnim; animMs?: number; highlight?: boolean }) {
    const hidden = card.rank === "?";
    const { symbol, isRed } = suitSymbol(card.suit);
    const motionStyle = cardAnimStyle(anim, animMs, highlight);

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
                    ...motionStyle,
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
                border: highlight ? "2px solid #ffd966" : "2px solid #c9b58a",
                boxShadow: highlight ? "0 0 12px rgba(255,217,102,0.85)" : "0 4px 12px rgba(0,0,0,0.5)",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                padding: "5px 7px",
                color: isRed ? "#c62828" : "#1c1c1c",
                fontWeight: 700,
                userSelect: "none",
                ...motionStyle,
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

type TablePhase = "betting" | "playing" | "settled";

interface SplitHandState {
    index: number;
    cards: CasinoCard[];
    score: HandScore;
    bet: number;
    doubled: boolean;
    done: boolean;
    active: boolean;
    outcome: string | null;
    payout: number;
    platinumPaid: number;
}

interface TableSeat {
    index: number;
    occupied: boolean;
    name?: string;
    isYou?: boolean;
    bet?: number;
    ready?: boolean;
    inRound?: boolean;
    hand?: CasinoCard[];
    split?: boolean;
    activeHandIndex?: number;
    hands?: SplitHandState[] | null;
    score?: HandScore;
    doubled?: boolean;
    done?: boolean;
    active?: boolean;
    outcome?: "blackjack" | "win" | "push" | "lose" | "bust" | null;
    payout?: number;
    message?: string;
}

interface TableYou {
    canSplit?: boolean;
    seated: boolean;
    seat: number;
    role: "player" | "spectator";
    ready: boolean;
    bet: number;
    myTurn: boolean;
    canJoin: boolean;
    canLeave: boolean;
    canBet: boolean;
    canDeal: boolean;
    canAct: boolean;
    canDouble: boolean;
}

interface BlackjackTableState {
    multiplayer: true;
    phase: TablePhase;
    round: number;
    seats: TableSeat[];
    seatedCount: number;
    maxSeats: number;
    spectatorCount: number;
    spectators: string[];
    dealerHand: CasinoCard[];
    dealerScore: HandScore;
    activeSeat: number;
    turnEndsAt: number;
    turnMsLeft: number;
    turnTimeoutMs: number;
    message: string;
    results: Array<{ seat: number; name: string; bet: number; outcome: string | null; payout: number }>;
    you: TableYou;
}

interface RouletteBetResult {
    betType: string;
    number: number | null;
    amount: number;
    label: string;
    won: boolean;
    multiplier: number;
    returned: number;
}

interface PlacedBet {
    betType: RouletteBetType;
    number: number | null;
    amount: number;
}

function spotKey(betType: RouletteBetType, n: number | null): string {
    return betType === "straight" ? `straight:${n}` : betType;
}

function spotLabel(betType: RouletteBetType, n: number | null): string {
    switch (betType) {
        case "red": return "Red";
        case "black": return "Black";
        case "even": return "Even";
        case "odd": return "Odd";
        case "low": return "1–18";
        case "high": return "19–36";
        case "dozen1": return "1st 12";
        case "dozen2": return "2nd 12";
        case "dozen3": return "3rd 12";
        case "green": return "Green 0";
        case "straight": return `#${n}`;
    }
}

function MiniCard({ card, anim, animMs = 280, highlight = false }: { card: CasinoCard; anim?: CardSlotAnim; animMs?: number; highlight?: boolean }) {
    const hidden = card.rank === "?";
    const { symbol, isRed } = suitSymbol(card.suit);
    const motionStyle = cardAnimStyle(anim, animMs, highlight);
    return (
        <div
            style={{
                width: 36,
                height: 50,
                borderRadius: 5,
                background: hidden ? "linear-gradient(135deg, #5c1919 0%, #2e0a0a 100%)" : "linear-gradient(180deg, #fffdf7 0%, #f1e8d6 100%)",
                border: highlight ? "2px solid #ffd966" : hidden ? "1px solid #d4af37" : "1px solid #c9b58a",
                boxShadow: highlight ? "0 0 10px rgba(255,217,102,0.85)" : "none",
                color: hidden ? "#d4af37" : isRed ? "#c62828" : "#1c1c1c",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 700,
                fontSize: 13,
                userSelect: "none",
                ...motionStyle,
            }}
        >
            {hidden ? "✦" : `${card.rank}${symbol}`}
        </div>
    );
}

function EuropeanRouletteWheel({
    wheelDeg,
    ballDeg,
    ballRadius,
    displayNumber,
    isSpinning,
    onSkip,
}: {
    wheelDeg: number;
    ballDeg: number;
    ballRadius: number;
    displayNumber: number | null;
    isSpinning: boolean;
    onSkip: () => void;
}) {
    const cx = 110;
    const cy = 110;
    const outerR = 98;
    const pocketOuterR = 88;
    const pocketInnerR = 54;
    const sliceDeg = 360 / EUROPEAN_WHEEL.length;

    const polar = (r: number, deg: number) => {
        const rad = ((deg - 90) * Math.PI) / 180;
        return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
    };

    const ballPos = polar(ballRadius, ballDeg);

    return (
        <div
            onClick={() => { if (isSpinning) onSkip(); }}
            title={isSpinning ? "Click to skip spin" : "European Single-Zero Roulette Wheel"}
            style={{ position: "relative", width: 220, height: 220, flex: "0 0 auto", cursor: isSpinning ? "pointer" : "default" }}
        >
            <svg width={220} height={220} viewBox="0 0 220 220" style={{ display: "block" }}>
                {/* Mahogany outer bowl */}
                <circle cx={cx} cy={cy} r={108} fill="#3b2314" stroke="#d4af37" strokeWidth={3} />
                <circle cx={cx} cy={cy} r={outerR} fill="#21140b" stroke="#8a6d3b" strokeWidth={1.5} />

                {/* Brass ball deflectors */}
                {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
                    const p = polar(93, a);
                    return <circle key={a} cx={p.x} cy={p.y} r={2.2} fill="#e6c36a" />;
                })}

                {/* Spinning 37-pocket European wheel */}
                <g transform={`rotate(${wheelDeg} ${cx} ${cy})`}>
                    {EUROPEAN_WHEEL.map((num, i) => {
                        const startA = i * sliceDeg - sliceDeg / 2;
                        const endA = startA + sliceDeg;
                        const p1 = polar(pocketOuterR, startA);
                        const p2 = polar(pocketOuterR, endA);
                        const p3 = polar(pocketInnerR, endA);
                        const p4 = polar(pocketInnerR, startA);
                        const col = numberColor(num);
                        const fill = col === "green" ? "#1b8a3c" : col === "red" ? "#b71c1c" : "#161616";
                        const midA = i * sliceDeg;
                        const labelPos = polar(76, midA);
                        const isWinner = !isSpinning && displayNumber === num;
                        const pathD = `M ${p1.x} ${p1.y} A ${pocketOuterR} ${pocketOuterR} 0 0 1 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${pocketInnerR} ${pocketInnerR} 0 0 0 ${p4.x} ${p4.y} Z`;
                        return (
                            <g key={num}>
                                <path
                                    d={pathD}
                                    fill={fill}
                                    stroke={isWinner ? "#ffd966" : "#c9a64b"}
                                    strokeWidth={isWinner ? 2 : 0.7}
                                />
                                <text
                                    x={labelPos.x}
                                    y={labelPos.y}
                                    fill="#fff8e1"
                                    fontSize="6.8"
                                    fontWeight="700"
                                    textAnchor="middle"
                                    dominantBaseline="central"
                                    transform={`rotate(${midA} ${labelPos.x} ${labelPos.y})`}
                                >
                                    {num}
                                </text>
                            </g>
                        );
                    })}
                    {/* Inner brass cone & turret */}
                    <circle cx={cx} cy={cy} r={pocketInnerR} fill="#2b1b0e" stroke="#d4af37" strokeWidth={2} />
                    <circle cx={cx} cy={cy} r={30} fill="#462d17" stroke="#c9a64b" strokeWidth={1.5} />
                    {[0, 90, 180, 270].map((a) => {
                        const p = polar(26, a);
                        return <line key={a} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="#e6c36a" strokeWidth={2.5} strokeLinecap="round" />;
                    })}
                    <circle cx={cx} cy={cy} r={18} fill={displayNumber === null ? "#1c1c1c" : numberColor(displayNumber) === "green" ? "#1b8a3c" : numberColor(displayNumber) === "red" ? "#b71c1c" : "#151515"} stroke="#ffd966" strokeWidth={2} />
                </g>

                {/* Ivory roulette ball */}
                {displayNumber !== null || isSpinning ? (
                    <circle
                        cx={ballPos.x}
                        cy={ballPos.y}
                        r={4.6}
                        fill="#fffdf5"
                        stroke="#7a6d55"
                        strokeWidth={1}
                    />
                ) : null}

                {/* Center readout */}
                <text
                    x={cx}
                    y={cy}
                    fill="#fff"
                    fontSize="14"
                    fontWeight="800"
                    textAnchor="middle"
                    dominantBaseline="central"
                >
                    {isSpinning ? "…" : displayNumber === null ? "—" : displayNumber}
                </text>
            </svg>
        </div>
    );
}

function outcomeColor(outcome: string | null | undefined): string {
    if (outcome === "blackjack" || outcome === "win") return "#7CFC8A";
    if (outcome === "push") return "#ffd966";
    if (outcome === "lose" || outcome === "bust") return "#ff8a80";
    return "#f4e6c8";
}

const btnBase: React.CSSProperties = {
    padding: "10px 14px",
    borderRadius: 8,
    fontWeight: 700,
    fontSize: 14,
    color: "#fff",
};

function actionBtn(enabled: boolean, from: string, to: string, border: string): React.CSSProperties {
    return {
        ...btnBase,
        flex: 1,
        minWidth: 110,
        border: `1px solid ${border}`,
        background: enabled ? `linear-gradient(180deg, ${from} 0%, ${to} 100%)` : "#332e27",
        color: enabled ? "#fff" : "#777",
        cursor: enabled ? "pointer" : "not-allowed",
    };
}

export function EdgevilleCasinoModal() {
    const [game, setGame] = useState<"blackjack" | "roulette" | null>(null);
    const [balance, setBalance] = useState<BalanceState>({ coins: 0, platinum: 0, totalGp: 0 });
    const [table, setTable] = useState<BlackjackTableState | null>(null);
    const [rlState, setRlState] = useState<RouletteState | null>(null);
    const [error, setError] = useState<string | null>(null);

    const [betAmount, setBetAmount] = useState<number>(MIN_BET);
    const [betText, setBetText] = useState<string>("500k");

    // Animation speed, mute, profile, history drawer & big-win banner
    const [animSpeed, setAnimSpeed] = useState<AnimSpeed>("normal");
    const [muted, setMuted] = useState<boolean>(() => loadCasinoMuted());
    const mutedRef = useRef<boolean>(muted);
    useEffect(() => { mutedRef.current = muted; }, [muted]);
    const [profile, setProfile] = useState<CasinoProfile | null>(null);
    const [historyData, setHistoryData] = useState<CasinoHistoryPayload | null>(null);
    const [showInfo, setShowInfo] = useState<boolean>(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [bigWinText, setBigWinText] = useState<string | null>(null);

    const toggleMute = useCallback(() => {
        setMuted((prev) => {
            const next = !prev;
            saveCasinoMuted(next);
            sendCasinoAction({ action: "set_mute", muted: next });
            return next;
        });
    }, []);
    const animSpeedRef = useRef<AnimSpeed>("normal");
    useEffect(() => {
        animSpeedRef.current = animSpeed;
    }, [animSpeed]);
    useEffect(() => {
        ensureCasinoAnimationStyles();
    }, []);

    // Multi-bet Roulette + real SVG wheel/ball spin
    const [rlBets, setRlBets] = useState<Record<string, PlacedBet>>({});
    const [lastRlBets, setLastRlBets] = useState<Record<string, PlacedBet> | null>(null);
    const [isSpinning, setIsSpinning] = useState<boolean>(false);
    const [displayNumber, setDisplayNumber] = useState<number | null>(null);
    const [wheelDeg, setWheelDeg] = useState<number>(0);
    const [ballDeg, setBallDeg] = useState<number>(0);
    const [ballRadius, setBallRadius] = useState<number>(ROULETTE_POCKET_RADIUS);
    const wheelDegRef = useRef<number>(0);
    const spinRafRef = useRef<number | null>(null);
    const pendingSpinRef = useRef<{ nextRl: RouletteState; endWheelDeg: number; endBallDeg: number } | null>(null);

    // Blackjack resync-safe card animation tracking
    const bjSeenRef = useRef<Map<string, string>>(new Map());
    const bjSeqRef = useRef<number>(0);
    const [bjCardAnims, setBjCardAnims] = useState<Map<string, CardSlotAnim>>(new Map());

    // Turn countdown
    const [now, setNow] = useState<number>(Date.now());
    const turnReceivedAt = useRef<number>(Date.now());

    const clearSpinTimer = useCallback(() => {
        if (spinRafRef.current !== null) {
            window.cancelAnimationFrame(spinRafRef.current);
            spinRafRef.current = null;
        }
        pendingSpinRef.current = null;
    }, []);

    const skipRouletteSpin = useCallback(() => {
        const pending = pendingSpinRef.current;
        clearSpinTimer();
        if (pending) {
            wheelDegRef.current = pending.endWheelDeg;
            setWheelDeg(pending.endWheelDeg);
            setBallDeg(pending.endBallDeg);
            setBallRadius(ROULETTE_POCKET_RADIUS);
            if (pending.nextRl.lastSpin) setDisplayNumber(pending.nextRl.lastSpin.result);
            setRlState(pending.nextRl);
        }
        setIsSpinning(false);
    }, [clearSpinTimer]);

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

            if (d.profile && typeof d.profile === "object") {
                setProfile(d.profile as CasinoProfile);
            }
            if (d.type === "history" && d.history) {
                setHistoryData(d.history as CasinoHistoryPayload);
            }
            if (typeof d.notice === "string" && d.notice.length > 0) {
                setNotice(d.notice);
            } else if (d.type === "state") {
                setNotice(null);
            }
            if (typeof d.error === "string" && d.error.length > 0) {
                setError(d.error);
            } else {
                setError(null);
            }

            if (d.game === "blackjack") {
                setGame("blackjack");
                if (d.state && d.state.multiplayer) {
                    const nextTbl = d.state as BlackjackTableState;
                    turnReceivedAt.current = Date.now();
                    setNow(Date.now());

                    const nextCards: Array<{ key: string; token: string }> = [];
                    (nextTbl.dealerHand || []).forEach((c, idx) => {
                        nextCards.push({ key: `d-${idx}`, token: cardToken(c) });
                    });
                    (nextTbl.seats || []).forEach((s) => {
                        if (!s.occupied) return;
                        if (s.split && Array.isArray(s.hands)) {
                            s.hands.forEach((sh) => {
                                (sh.cards || []).forEach((c, ci) => {
                                    nextCards.push({ key: `s-${s.index}-h${sh.index}-${ci}`, token: cardToken(c) });
                                });
                            });
                        } else {
                            (s.hand || []).forEach((c, ci) => {
                                nextCards.push({ key: `s-${s.index}-h0-${ci}`, token: cardToken(c) });
                            });
                        }
                    });
                    const prevSeen = nextCards.length === 0 ? new Map<string, string>() : bjSeenRef.current;
                    const diff = computeCardAnimations(prevSeen, nextCards, CARD_DEAL_STEP_MS[animSpeedRef.current], bjSeqRef.current);
                    bjSeenRef.current = diff.nextSeen;
                    bjSeqRef.current = diff.nextSeq;
                    setBjCardAnims(diff.anims);
                    let anyNewCard = false;
                    diff.anims.forEach((a) => { if (a.kind !== "none") anyNewCard = true; });
                    if (anyNewCard) playCasinoSound("card", mutedRef.current);

                    const mySettled = nextTbl.phase === "settled" ? nextTbl.seats.find((s) => s.isYou) : null;
                    if (mySettled && mySettled.payout && mySettled.payout > (mySettled.bet || 0)) {
                        const net = mySettled.payout - (mySettled.bet || 0);
                        if (isBigWin(net, mySettled.bet || 0)) {
                            playCasinoSound("bigWin", mutedRef.current);
                            setBigWinText(`🎉 BIG WIN! +${fmtGp(net)} GP${mySettled.outcome === "blackjack" ? " (BLACKJACK!)" : ""}`);
                        } else {
                            playCasinoSound("win", mutedRef.current);
                            setBigWinText(null);
                        }
                    } else if (nextTbl.phase === "playing") {
                        setBigWinText(null);
                    }

                    setTable(nextTbl);
                }
            } else if (d.game === "roulette") {
                setGame("roulette");
                if (d.state) {
                    const nextRl = d.state as RouletteState;
                    if (d.type === "state" && nextRl.lastSpin) {
                        const target = nextRl.lastSpin.result;
                        clearSpinTimer();
                        const { startWheelDeg, endWheelDeg, startBallDeg, endBallDeg } = computeRouletteSpinTargets(wheelDegRef.current, target);
                        const durationMs = animSpeedRef.current === "instant" ? 0 : animSpeedRef.current === "fast" ? 1600 : ROULETTE_SPIN_DURATION_MS;
                        if (durationMs <= 0) {
                            wheelDegRef.current = endWheelDeg;
                            setWheelDeg(endWheelDeg);
                            setBallDeg(endBallDeg);
                            setBallRadius(ROULETTE_POCKET_RADIUS);
                            setDisplayNumber(target);
                            setRlState(nextRl);
                            setIsSpinning(false);
                        } else {
                            pendingSpinRef.current = { nextRl, endWheelDeg, endBallDeg };
                            setIsSpinning(true);
                            const startTime = performance.now();
                            const step = (nowTs: number) => {
                                const p = Math.min(1, (nowTs - startTime) / durationMs);
                                const frame = computeRouletteSpinFrame(p, startWheelDeg, endWheelDeg, startBallDeg, endBallDeg);
                                wheelDegRef.current = frame.wheelDeg;
                                setWheelDeg(frame.wheelDeg);
                                setBallDeg(frame.ballDeg);
                                setBallRadius(frame.ballRadius);
                                if (p >= 1) {
                                    clearSpinTimer();
                                    setDisplayNumber(target);
                                    setRlState(nextRl);
                                    setIsSpinning(false);
                                    const sp = nextRl.lastSpin;
                                    if (sp && sp.payout > (sp.bet || 0)) {
                                        const wager = sp.bet || 0;
                                        const net = sp.payout - wager;
                                        if (isBigWin(net, wager)) {
                                            playCasinoSound("bigWin", mutedRef.current);
                                            setBigWinText(`🎉 BIG WIN! +${fmtGp(net)} GP on #${sp.result}!`);
                                        } else {
                                            playCasinoSound("win", mutedRef.current);
                                            setBigWinText(null);
                                        }
                                    } else {
                                        setBigWinText(null);
                                    }
                                } else {
                                    spinRafRef.current = window.requestAnimationFrame(step);
                                }
                            };
                            spinRafRef.current = window.requestAnimationFrame(step);
                        }
                    } else {
                        setRlState(nextRl);
                        if (nextRl.lastSpin) {
                            setDisplayNumber(nextRl.lastSpin.result);
                            const { endWheelDeg, endBallDeg } = computeRouletteSpinTargets(wheelDegRef.current, nextRl.lastSpin.result);
                            wheelDegRef.current = endWheelDeg;
                            setWheelDeg(endWheelDeg);
                            setBallDeg(endBallDeg);
                            setBallRadius(ROULETTE_POCKET_RADIUS);
                        }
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

    useEffect(() => {
        if (game !== "blackjack" || !table || table.phase !== "playing" || !table.turnEndsAt) return;
        const id = window.setInterval(() => setNow(Date.now()), 500);
        return () => window.clearInterval(id);
    }, [game, table]);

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

    // ----- Roulette multi-bet helpers -----
    const addChip = useCallback((betType: RouletteBetType, n: number | null) => {
        if (isSpinning) return;
        const key = spotKey(betType, n);
        setRlBets((prev) => {
            const cur = prev[key]?.amount ?? 0;
            return { ...prev, [key]: { betType, number: betType === "straight" ? n : null, amount: cur + betAmount } };
        });
    }, [betAmount, isSpinning]);

    const removeSpot = useCallback((betType: RouletteBetType, n: number | null) => {
        if (isSpinning) return;
        const key = spotKey(betType, n);
        setRlBets((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
        });
    }, [isSpinning]);

    const rlBetList = useMemo(() => Object.values(rlBets), [rlBets]);
    const rlTotal = useMemo(() => rlBetList.reduce((s, b) => s + b.amount, 0), [rlBetList]);
    const rlTotalOk = rlTotal >= MIN_BET && rlTotal <= MAX_BET;

    const spinRoulette = useCallback(() => {
        if (isSpinning || rlBetList.length === 0) return;
        setLastRlBets(rlBets);
        sendCasinoAction({
            action: "rl_spin",
            bets: rlBetList.map((b) => ({ betType: b.betType, number: b.number, amount: b.amount })),
        });
    }, [isSpinning, rlBetList, rlBets]);

    const rebet = useCallback(() => {
        if (isSpinning || !lastRlBets) return;
        setRlBets({ ...lastRlBets });
    }, [isSpinning, lastRlBets]);

    if (!game) return null;

    const you = table?.you;
    const seatedCount = table?.seatedCount ?? 0;
    const solo = seatedCount <= 1;
    const playing = table?.phase === "playing";
    const turnLeftSec = table && table.turnEndsAt
        ? Math.max(0, Math.ceil((table.turnMsLeft - (now - turnReceivedAt.current)) / 1000))
        : 0;
    const mySeat = you && you.seated && table ? table.seats[you.seat] : null;
    const lastSpin = rlState?.lastSpin ?? null;
    const lastResults = new Map<string, RouletteBetResult>();
    if (lastSpin && Array.isArray((lastSpin as any).bets) && !isSpinning) {
        for (const b of (lastSpin as any).bets as RouletteBetResult[]) lastResults.set(spotKey(b.betType as RouletteBetType, b.number), b);
    }

    const chipBadge = (betType: RouletteBetType, n: number | null) => {
        const amt = rlBets[spotKey(betType, n)]?.amount;
        if (!amt) return null;
        return (
            <span
                style={{
                    position: "absolute",
                    top: -7,
                    right: -4,
                    padding: "1px 5px",
                    borderRadius: 999,
                    background: "radial-gradient(circle at 30% 30%, #fff3b0 0%, #d4af37 60%, #8a6d3b 100%)",
                    border: "1px solid #5a4416",
                    color: "#2a1d05",
                    fontSize: 10,
                    fontWeight: 800,
                    boxShadow: "0 2px 4px rgba(0,0,0,0.6)",
                    pointerEvents: "none",
                    whiteSpace: "nowrap",
                }}
            >
                {fmtGp(amt)}
            </span>
        );
    };

    const spotBorder = (betType: RouletteBetType, n: number | null, fallback: string) => {
        const key = spotKey(betType, n);
        if (rlBets[key]) return "2px solid #ffd966";
        const res = lastResults.get(key);
        if (res) return res.won ? "2px solid #7CFC8A" : "2px solid #b04a4a";
        return fallback;
    };

    const outsideBtn = (betType: RouletteBetType, label: string, bg: string) => (
        <button
            key={betType}
            type="button"
            disabled={isSpinning}
            onClick={() => addChip(betType, null)}
            onContextMenu={(e) => {
                e.preventDefault();
                removeSpot(betType, null);
            }}
            title="Click to add chip · Right-click to remove"
            style={{
                position: "relative",
                flex: "1 1 70px",
                padding: "8px 4px",
                borderRadius: 5,
                background: bg,
                border: spotBorder(betType, null, "1px solid rgba(255,255,255,0.18)"),
                color: "#fff",
                fontSize: 12,
                fontWeight: 700,
                cursor: isSpinning ? "not-allowed" : "pointer",
            }}
        >
            {label}
            {chipBadge(betType, null)}
        </button>
    );

    const renderSeat = (seat: TableSeat) => {
        if (!seat.occupied) {
            const canSit = !!you && !you.seated;
            return (
                <button
                    key={seat.index}
                    type="button"
                    disabled={!canSit}
                    onClick={() => canSit && sendCasinoAction({ action: "bj_join", seat: seat.index })}
                    style={{
                        flex: "1 1 0",
                        minWidth: 130,
                        minHeight: 150,
                        borderRadius: 10,
                        border: "2px dashed #8a6d3b",
                        background: "rgba(0,0,0,0.25)",
                        color: canSit ? "#ffd966" : "#8a7a5a",
                        fontWeight: 700,
                        fontSize: 13,
                        cursor: canSit ? "pointer" : "default",
                    }}
                >
                    Seat {seat.index + 1}
                    <div style={{ fontSize: 11, marginTop: 4 }}>{canSit ? "Click to sit" : "Empty"}</div>
                </button>
            );
        }
        const hand = seat.hand ?? [];
        return (
            <div
                key={seat.index}
                style={{
                    flex: "1 1 0",
                    minWidth: 130,
                    minHeight: 150,
                    borderRadius: 10,
                    padding: 8,
                    border: seat.active ? "2px solid #ffd966" : seat.isYou ? "2px solid #64b5f6" : "1px solid #594526",
                    boxShadow: seat.active ? "0 0 14px rgba(255,217,102,0.55)" : "none",
                    background: seat.isYou ? "rgba(20, 50, 80, 0.45)" : "rgba(0,0,0,0.3)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                }}
            >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 4, fontSize: 12 }}>
                    <span style={{ fontWeight: 700, color: seat.isYou ? "#90caf9" : "#ffd966", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {seat.name}{seat.isYou ? " (You)" : ""}
                    </span>
                    <span style={{ color: "#b7a685" }}>#{seat.index + 1}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12, color: "#f4e6c8" }}>
                    {seat.bet ? (
                        <span
                            key={`chip-${seat.index}-${seat.bet}-${seat.doubled ? 1 : 0}`}
                            style={{
                                display: "inline-flex", alignItems: "center", gap: 4,
                                padding: "2px 8px", borderRadius: 999,
                                background: "linear-gradient(180deg, #6e4e18 0%, #3d2a0c 100%)",
                                border: "1px solid #ffd966", color: "#fff3c4", fontWeight: 700, fontSize: 11,
                                animation: animSpeed !== "instant" ? "valChipToPot 280ms ease-out" : "none",
                            }}
                        >
                            🪙 {fmtGp(seat.bet)}{seat.doubled ? " (2x)" : ""}
                        </span>
                    ) : (
                        <span>Bet: —</span>
                    )}
                    {seat.payout && seat.payout > 0 && (seat.outcome === "win" || seat.outcome === "blackjack") ? (
                        <span
                            style={{
                                padding: "2px 7px", borderRadius: 999,
                                background: "rgba(46, 125, 50, 0.55)", border: "1px solid #7CFC8A",
                                color: "#d7ffd9", fontWeight: 700, fontSize: 11,
                                animation: animSpeed !== "instant" ? "valPotToWinner 340ms ease-out" : "none",
                            }}
                        >
                            +{fmtGp(seat.payout)} GP
                        </span>
                    ) : null}
                </div>
                {seat.split && Array.isArray(seat.hands) ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {seat.hands.map((sh) => {
                            const handWon = sh.outcome === "win" || sh.outcome === "blackjack";
                            return (
                                <div
                                    key={sh.index}
                                    style={{
                                        padding: 5,
                                        borderRadius: 6,
                                        border: handWon ? "1px solid #7CFC8A" : sh.active ? "1px solid #ffd966" : "1px solid rgba(255,255,255,0.12)",
                                        background: handWon ? "rgba(46,125,50,0.22)" : sh.active ? "rgba(255,217,102,0.12)" : "rgba(0,0,0,0.22)",
                                    }}
                                >
                                    <div style={{ fontSize: 11, color: handWon ? "#7CFC8A" : sh.active ? "#ffd966" : "#cbb790", marginBottom: 3 }}>
                                        Hand {sh.index + 1} · 🪙 {fmtGp(sh.bet)}{sh.doubled ? " (2x)" : ""} · Total: {sh.score.total}
                                        {sh.outcome ? ` · ${sh.outcome.toUpperCase()}` : ""}
                                    </div>
                                    <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
                                        {sh.cards.map((c, ci) => {
                                            const k = `s-${seat.index}-h${sh.index}-${ci}`;
                                            const anim = bjCardAnims.get(k);
                                            return <MiniCard key={`${k}-${anim?.seq ?? 0}`} card={c} anim={anim} animMs={CARD_ANIM_MS[animSpeed]} highlight={handWon} />;
                                        })}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <>
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", minHeight: 50 }}>
                            {hand.map((c, i) => {
                                const k = `s-${seat.index}-h0-${i}`;
                                const anim = bjCardAnims.get(k);
                                const seatWon = seat.outcome === "win" || seat.outcome === "blackjack";
                                return <MiniCard key={`${k}-${anim?.seq ?? 0}`} card={c} anim={anim} animMs={CARD_ANIM_MS[animSpeed]} highlight={seatWon} />;
                            })}
                        </div>
                        <div style={{ fontSize: 12 }}>
                            {hand.length > 0 && seat.score ? `Total: ${seat.score.total}${seat.score.soft ? " (soft)" : ""}${seat.score.isBlackjack ? " · BJ" : ""}` : ""}
                        </div>
                    </>
                )}
                <div style={{ fontSize: 12, fontWeight: 700, color: outcomeColor(seat.outcome) }}>
                    {seat.active
                        ? `▶ ${seat.isYou ? "Your turn" : "Acting"}${turnLeftSec > 0 ? ` · ${turnLeftSec}s` : ""}`
                        : seat.outcome
                          ? `${seat.outcome.toUpperCase()}${seat.payout ? ` · +${fmtGp(seat.payout)}` : ""}`
                          : table?.phase !== "playing" && seat.ready
                            ? "✔ Ready"
                            : seat.inRound === false && table?.phase === "playing"
                              ? "Sitting out"
                              : ""}
                </div>
            </div>
        );
    };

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
                    maxWidth: game === "roulette" ? 760 : 820,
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
                            {game === "blackjack"
                                ? "Min Bet: 500K GP · Max Bet: 1B GP · 4 seats · Spectators welcome · Dealer stands on all 17s · BJ pays 3:2"
                                : "Total wager: 500K – 1B GP per spin · Multiple bets allowed · Large wins paid in Platinum tokens"}
                        </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <button
                            type="button"
                            onClick={() => setAnimSpeed((s) => nextAnimSpeed(s))}
                            title="Cycle animation speed (Normal / Fast / Instant)"
                            style={{
                                padding: "5px 9px",
                                borderRadius: 6,
                                border: "1px solid #8a6d3b",
                                background: "#251c12",
                                color: "#ffd966",
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: "pointer",
                            }}
                        >
                            {animSpeedLabel(animSpeed)}
                        </button>
                        <button
                            type="button"
                            onClick={toggleMute}
                            title={muted ? "Unmute casino sounds" : "Mute casino sounds"}
                            style={{
                                padding: "5px 9px",
                                borderRadius: 6,
                                border: "1px solid #8a6d3b",
                                background: muted ? "#4a1c1c" : "#251c12",
                                color: "#ffd966",
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: "pointer",
                            }}
                        >
                            {muted ? "🔇" : "🔊"}
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowInfo((v) => !v)}
                            style={{
                                padding: "5px 9px",
                                borderRadius: 6,
                                border: `1px solid ${showInfo ? "#ffd966" : "#8a6d3b"}`,
                                background: showInfo ? "#4e3914" : "#251c12",
                                color: "#ffd966",
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: "pointer",
                            }}
                        >
                            Stats & Limits
                        </button>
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
                {showInfo ? (
                    <CasinoInfoDrawer
                        profile={profile}
                        history={historyData}
                        onRequestHistory={(scope) => sendCasinoAction({ action: "stats_history", scope })}
                        onSetLossLimit={(limitGp) => sendCasinoAction({ action: "set_loss_limit", limitGp })}
                        onSetPause={(minutes) => sendCasinoAction({ action: "set_pause", minutes })}
                        onClose={() => setShowInfo(false)}
                    />
                ) : null}

                {bigWinText ? (
                    <div
                        style={{
                            margin: "10px 18px 0",
                            padding: "10px 14px",
                            borderRadius: 8,
                            textAlign: "center",
                            background: "linear-gradient(90deg, rgba(184,134,11,0.45) 0%, rgba(46,125,50,0.55) 50%, rgba(184,134,11,0.45) 100%)",
                            border: "2px solid #ffd966",
                            color: "#fff8e1",
                            fontWeight: 800,
                            fontSize: 16,
                            animation: animSpeed !== "instant" ? "valBigWinBanner 450ms ease-out" : "none",
                        }}
                    >
                        {bigWinText}
                    </div>
                ) : null}

                {notice ? (
                    <div style={{ margin: "10px 18px 0", padding: "7px 12px", borderRadius: 6, background: "rgba(46,125,50,0.28)", border: "1px solid #66bb6a", color: "#d7ffd9", fontSize: 12 }}>
                        {notice}
                    </div>
                ) : null}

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
                    {game === "blackjack" && table && you ? (
                        <div>
                            <div
                                style={{
                                    background: "radial-gradient(ellipse at center, #145a32 0%, #0b3b20 100%)",
                                    border: "2px solid #8a6d3b",
                                    borderRadius: 10,
                                    padding: 16,
                                    boxShadow: "inset 0 0 28px rgba(0,0,0,0.65)",
                                }}
                            >
                                {/* Status line */}
                                <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, fontSize: 12, color: "#cbb790", marginBottom: 10 }}>
                                    <span>
                                        {you.seated ? `You are seated (Seat ${you.seat + 1})` : "You are spectating"} · {seatedCount}/{table.maxSeats} seats · {table.spectatorCount} spectator{table.spectatorCount === 1 ? "" : "s"}
                                    </span>
                                    <span>
                                        {table.phase === "playing" ? "Hand in progress" : table.phase === "settled" ? "Hand over" : "Betting open"}
                                        {playing && table.activeSeat >= 0 && turnLeftSec > 0 ? ` · Turn timer: ${turnLeftSec}s` : ""}
                                    </span>
                                </div>

                                {/* Dealer */}
                                <div style={{ marginBottom: 12 }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                                        <span style={{ fontSize: 14, color: "#ffd966", textTransform: "uppercase", letterSpacing: 1 }}>Dealer</span>
                                        <span style={{ padding: "2px 10px", borderRadius: 999, background: "rgba(0,0,0,0.45)", border: "1px solid rgba(255,217,102,0.4)", fontSize: 13, color: "#fff" }}>
                                            {table.dealerHand.length > 0 ? `Total: ${table.dealerScore.total}${playing ? " + ?" : ""}` : "Waiting"}
                                        </span>
                                    </div>
                                    <div style={{ display: "flex", gap: 10, minHeight: 98, alignItems: "center", flexWrap: "wrap", justifyContent: "center" }}>
                                        {table.dealerHand.length > 0 ? (
                                            table.dealerHand.map((c, idx) => {
                                                const k = `d-${idx}`;
                                                const anim = bjCardAnims.get(k);
                                                return <PlayingCard key={`${k}-${anim?.seq ?? 0}`} card={c} anim={anim} animMs={CARD_ANIM_MS[animSpeed]} />;
                                            })
                                        ) : (
                                            <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 13 }}>
                                                Dealer stands on all 17s · Blackjack pays 3:2
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Message */}
                                <div
                                    style={{
                                        margin: "12px 0",
                                        padding: "10px 14px",
                                        borderRadius: 8,
                                        textAlign: "center",
                                        fontSize: 15,
                                        fontWeight: 700,
                                        background: mySeat?.outcome ? (mySeat.outcome === "win" || mySeat.outcome === "blackjack" ? "rgba(34, 139, 34, 0.45)" : mySeat.outcome === "push" ? "rgba(212, 175, 55, 0.35)" : "rgba(180, 35, 35, 0.45)") : "rgba(0, 0, 0, 0.35)",
                                        border: "1px solid rgba(255, 217, 102, 0.35)",
                                        color: "#fff8e1",
                                    }}
                                >
                                    {table.message}
                                    {mySeat?.message && table.phase === "settled" ? <div style={{ fontSize: 13, marginTop: 4, color: outcomeColor(mySeat.outcome) }}>{mySeat.message}</div> : null}
                                </div>

                                {/* Seats */}
                                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                    {table.seats.map((s) => renderSeat(s))}
                                </div>
                            </div>

                            {/* Blackjack controls */}
                            <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
                                {!you.seated ? (
                                    <button
                                        type="button"
                                        disabled={!you.canJoin}
                                        onClick={() => sendCasinoAction({ action: "bj_join" })}
                                        style={actionBtn(you.canJoin, "#b8860b", "#8b6508", "#d4af37")}
                                    >
                                        {you.canJoin ? "Join Table" : "Table Full — Spectating"}
                                    </button>
                                ) : (
                                    <>
                                        {playing && you.myTurn ? (
                                            <>
                                                <button type="button" onClick={() => sendCasinoAction({ action: "bj_hit" })} style={actionBtn(true, "#2e7d32", "#1b5e20", "#4caf50")}>Hit</button>
                                                <button type="button" onClick={() => sendCasinoAction({ action: "bj_stand" })} style={actionBtn(true, "#c62828", "#8e0000", "#e57373")}>Stand</button>
                                                <button type="button" disabled={!you.canDouble} onClick={() => you.canDouble && sendCasinoAction({ action: "bj_double" })} style={actionBtn(you.canDouble, "#1976d2", "#0d47a1", "#64b5f6")}>Double Down</button>
                                                <button type="button" disabled={!you.canSplit} onClick={() => you.canSplit && sendCasinoAction({ action: "bj_split" })} style={actionBtn(!!you.canSplit, "#8e24aa", "#4a148c", "#ce93d8")}>Split</button>
                                            </>
                                        ) : solo ? (
                                            <button
                                                type="button"
                                                disabled={playing}
                                                onClick={() => sendCasinoAction({ action: "bj_deal", bet: betAmount })}
                                                style={actionBtn(!playing, "#b8860b", "#8b6508", "#d4af37")}
                                            >
                                                Deal ({fmtGp(betAmount)})
                                            </button>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    disabled={!you.canBet}
                                                    onClick={() => sendCasinoAction({ action: "bj_bet", bet: betAmount })}
                                                    style={actionBtn(you.canBet, "#b8860b", "#8b6508", "#d4af37")}
                                                >
                                                    {you.ready ? `Bet Placed (${fmtGp(you.bet)})` : `Place Bet (${fmtGp(betAmount)})`}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={!you.canDeal}
                                                    onClick={() => sendCasinoAction({ action: "bj_deal_now" })}
                                                    style={actionBtn(you.canDeal, "#6a1b9a", "#4a148c", "#ce93d8")}
                                                >
                                                    Deal Now
                                                </button>
                                            </>
                                        )}
                                        <button
                                            type="button"
                                            disabled={!you.canLeave}
                                            onClick={() => sendCasinoAction({ action: "bj_leave" })}
                                            style={{ ...actionBtn(you.canLeave, "#4e4436", "#2e2820", "#8a6d3b"), flex: "0 1 auto" }}
                                        >
                                            Leave Seat (Spectate)
                                        </button>
                                    </>
                                )}
                            </div>
                            {you.seated && !solo && !playing ? (
                                <div style={{ marginTop: 6, fontSize: 12, color: "#cbb790" }}>
                                    The hand deals automatically once every seated player has placed a bet, or when a player who placed a bet clicks Deal Now (players without a bet sit out).
                                </div>
                            ) : null}
                            {playing && you.seated && !you.myTurn ? (
                                <div style={{ marginTop: 6, fontSize: 12, color: "#cbb790" }}>
                                    {table.activeSeat >= 0 ? `Waiting for ${table.seats[table.activeSeat]?.name ?? "another player"}…` : ""} Each turn has {Math.round(table.turnTimeoutMs / 1000)}s before auto-stand.
                                </div>
                            ) : null}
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
                                <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
                                    <EuropeanRouletteWheel
                                        wheelDeg={wheelDeg}
                                        ballDeg={ballDeg}
                                        ballRadius={ballRadius}
                                        displayNumber={displayNumber}
                                        isSpinning={isSpinning}
                                        onSkip={skipRouletteSpin}
                                    />
                                    <div style={{ flex: 1, minWidth: 220 }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minHeight: 26 }}>
                                            <div style={{ fontSize: 14, fontWeight: 700, color: "#fff8e1" }}>
                                                {isSpinning ? "Wheel spinning…" : lastSpin ? lastSpin.message : rlState.message}
                                            </div>
                                            {isSpinning ? (
                                                <button
                                                    type="button"
                                                    onClick={skipRouletteSpin}
                                                    style={{
                                                        padding: "4px 10px",
                                                        borderRadius: 6,
                                                        border: "1px solid #ffd966",
                                                        background: "#4e3914",
                                                        color: "#fff3c4",
                                                        fontSize: 12,
                                                        fontWeight: 700,
                                                        cursor: "pointer",
                                                    }}
                                                >
                                                    Skip Spin ⏭
                                                </button>
                                            ) : null}
                                        </div>
                                        {lastSpin && !isSpinning && Array.isArray((lastSpin as any).bets) ? (
                                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                                                {((lastSpin as any).bets as RouletteBetResult[]).map((b, i) => (
                                                    <span key={i} style={{ fontSize: 11, padding: "2px 7px", borderRadius: 999, border: `1px solid ${b.won ? "#7CFC8A" : "#b04a4a"}`, color: b.won ? "#7CFC8A" : "#ffb4b4" }}>
                                                        {b.label}: {fmtGp(b.amount)} {b.won ? `→ ${fmtGp(b.returned)}` : "✗"}
                                                    </span>
                                                ))}
                                            </div>
                                        ) : null}
                                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 8 }}>
                                            {(rlState.history ?? []).map((h, i) => (
                                                <span
                                                    key={i}
                                                    style={{
                                                        minWidth: 22,
                                                        textAlign: "center",
                                                        padding: "2px 4px",
                                                        borderRadius: 4,
                                                        fontSize: 11,
                                                        fontWeight: 700,
                                                        color: "#fff",
                                                        background: h.color === "green" ? "#1b8a3c" : h.color === "red" ? "#a61c1c" : "#181818",
                                                        border: "1px solid rgba(255,255,255,0.18)",
                                                    }}
                                                >
                                                    {h.number}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Betting layout */}
                            <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: "rgba(0,0,0,0.3)", border: "1px solid #594526" }}>
                                <div style={{ fontSize: 12, color: "#cbb790", marginBottom: 10 }}>
                                    Pick a chip below, then click any number or outside bet to place it. Click again to stack more chips; right-click a spot to remove it.
                                </div>
                                <div style={{ display: "flex", gap: 4 }}>
                                    <button
                                        type="button"
                                        disabled={isSpinning}
                                        onClick={() => addChip("straight", 0)}
                                        onContextMenu={(e) => { e.preventDefault(); removeSpot("straight", 0); }}
                                        style={{
                                            position: "relative",
                                            width: 44,
                                            borderRadius: 4,
                                            background: "#1b8a3c",
                                            border: spotBorder("straight", 0, "1px solid rgba(255,255,255,0.18)"),
                                            color: "#fff",
                                            fontWeight: 700,
                                            cursor: isSpinning ? "not-allowed" : "pointer",
                                        }}
                                    >
                                        0{chipBadge("straight", 0)}
                                    </button>
                                    <div style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(12, 1fr)", gap: 4 }}>
                                        {[3, 2, 1].map((row) =>
                                            Array.from({ length: 12 }, (_, col) => col * 3 + row).map((n) => {
                                                const col = numberColor(n);
                                                return (
                                                    <button
                                                        key={n}
                                                        type="button"
                                                        disabled={isSpinning}
                                                        onClick={() => addChip("straight", n)}
                                                        onContextMenu={(e) => { e.preventDefault(); removeSpot("straight", n); }}
                                                        style={{
                                                            position: "relative",
                                                            padding: "8px 0",
                                                            borderRadius: 4,
                                                            background: col === "red" ? "#a61c1c" : "#181818",
                                                            border: spotBorder("straight", n, "1px solid rgba(255,255,255,0.18)"),
                                                            color: "#fff",
                                                            fontSize: 12,
                                                            fontWeight: 700,
                                                            cursor: isSpinning ? "not-allowed" : "pointer",
                                                        }}
                                                    >
                                                        {n}
                                                        {chipBadge("straight", n)}
                                                    </button>
                                                );
                                            }),
                                        )}
                                    </div>
                                </div>
                                <div style={{ display: "flex", gap: 4, marginTop: 10, marginLeft: 48 }}>
                                    {outsideBtn("dozen1", "1st 12", "#2a3b2a")}
                                    {outsideBtn("dozen2", "2nd 12", "#2a3b2a")}
                                    {outsideBtn("dozen3", "3rd 12", "#2a3b2a")}
                                </div>
                                <div style={{ display: "flex", gap: 4, marginTop: 10, marginLeft: 48 }}>
                                    {outsideBtn("low", "1–18", "#2a3b2a")}
                                    {outsideBtn("even", "Even", "#2a3b2a")}
                                    {outsideBtn("red", "Red", "#a61c1c")}
                                    {outsideBtn("black", "Black", "#181818")}
                                    {outsideBtn("odd", "Odd", "#2a3b2a")}
                                    {outsideBtn("high", "19–36", "#2a3b2a")}
                                    {outsideBtn("green", "Green 0", "#1b8a3c")}
                                </div>
                            </div>

                            {/* Placed bets summary */}
                            <div style={{ marginTop: 10, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flex: 1 }}>
                                    {rlBetList.length === 0 ? (
                                        <span style={{ fontSize: 12, color: "#b7a685" }}>No bets placed.</span>
                                    ) : (
                                        rlBetList.map((b) => (
                                            <span key={spotKey(b.betType, b.number)} style={{ fontSize: 12, padding: "3px 8px", borderRadius: 999, background: "#3a2d17", border: "1px solid #d4af37", color: "#ffd966" }}>
                                                {spotLabel(b.betType, b.number)}: {fmtGp(b.amount)}
                                            </span>
                                        ))
                                    )}
                                </div>
                                <div style={{ fontSize: 14, fontWeight: 700, color: rlTotal > 0 && !rlTotalOk ? "#ff8a80" : "#ffd966" }}>
                                    Total Wager: {fmtGp(rlTotal)} GP
                                    {rlTotal > 0 && rlTotal < MIN_BET ? " (min 500K)" : ""}
                                    {rlTotal > MAX_BET ? " (max 1B)" : ""}
                                </div>
                            </div>

                            {/* Spin / Clear / Rebet */}
                            <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap" }}>
                                <button
                                    type="button"
                                    disabled={isSpinning || rlBetList.length === 0 || !rlTotalOk}
                                    onClick={spinRoulette}
                                    style={{ ...actionBtn(!isSpinning && rlBetList.length > 0 && rlTotalOk, "#b8860b", "#8b6508", "#d4af37"), flex: 3, fontSize: 16, padding: "12px 16px" }}
                                >
                                    {isSpinning ? "Spinning..." : `Spin Wheel — ${fmtGp(rlTotal)} GP on ${rlBetList.length} bet${rlBetList.length === 1 ? "" : "s"}`}
                                </button>
                                <button
                                    type="button"
                                    disabled={isSpinning || rlBetList.length === 0}
                                    onClick={() => setRlBets({})}
                                    style={actionBtn(!isSpinning && rlBetList.length > 0, "#c62828", "#8e0000", "#e57373")}
                                >
                                    Clear Bets
                                </button>
                                <button
                                    type="button"
                                    disabled={isSpinning || !lastRlBets}
                                    onClick={rebet}
                                    style={actionBtn(!isSpinning && !!lastRlBets, "#1976d2", "#0d47a1", "#64b5f6")}
                                >
                                    Rebet
                                </button>
                            </div>
                        </div>
                    ) : null}

                    {/* Shared chip / wager controls (500K - 1B) */}
                    {!(game === "blackjack" && playing) ? (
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
                                    {game === "roulette" ? "Chip Value (500K – 1B GP):" : "Wager Amount (500K – 1B GP):"}
                                </span>
                                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    <input
                                        type="text"
                                        value={betText}
                                        disabled={isSpinning}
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
                                    <button type="button" disabled={isSpinning} onClick={() => applyBet(Math.floor(betAmount / 2))} style={{ padding: "5px 9px", borderRadius: 5, border: "1px solid #8a6d3b", background: "#2e2418", color: "#f4e6c8", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>½×</button>
                                    <button type="button" disabled={isSpinning} onClick={() => applyBet(betAmount * 2)} style={{ padding: "5px 9px", borderRadius: 5, border: "1px solid #8a6d3b", background: "#2e2418", color: "#f4e6c8", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>2×</button>
                                </div>
                            </div>
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                {BET_PRESETS.map((p) => {
                                    const selected = betAmount === p.value;
                                    return (
                                        <button
                                            key={p.label}
                                            type="button"
                                            disabled={isSpinning}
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
                                                cursor: isSpinning ? "not-allowed" : "pointer",
                                            }}
                                        >
                                            {p.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
