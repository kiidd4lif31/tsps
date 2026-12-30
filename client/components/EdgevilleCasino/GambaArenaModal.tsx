import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { subscribePluginMessages } from "../../network/serverConnection/domain/pluginMessages";
import { send } from "../../network/serverConnection/connection/send";
import {
    AnimSpeed,
    CARD_ANIM_MS,
    CARD_DEAL_STEP_MS,
    CardSlotAnim,
    FLOWER_REPLANT_MS,
    FLOWER_STEP_MS,
    animSpeedLabel,
    buildWinCardSet,
    cardToken,
    computeCardAnimations,
    DICE_ROLL_DURATION_MS,
    ensureCasinoAnimationStyles,
    isBigWin,
    loadCasinoMuted,
    nextAnimSpeed,
    playCasinoSound,
    saveCasinoMuted,
} from "./casinoAnimations";
import { CasinoHistoryPayload, CasinoInfoDrawer, CasinoProfile } from "./CasinoInfoDrawer";

const CHANNEL = "val-gamba";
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

type GambaGame =
    | "holdem"
    | "holdem_solo"
    | "threecard"
    | "dice"
    | "flower_poker"
    | "challenge_setup"
    | "challenge_pending"
    | "challenge_result"
    | "challenge_board"
    | "cashier"
    | "spectate"
    | null;

interface Card {
    rank: string;
    suit: string;
}

interface BalanceState {
    coins: number;
    platinum: number;
    totalGp: number;
    pendingGp?: number;
}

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

function sendGamba(data: Record<string, unknown>): void {
    send({
        type: "plugin_message",
        payload: { channel: CHANNEL, data },
    });
}

function suitInfo(suit: string): { symbol: string; isRed: boolean } {
    switch (suit) {
        case "H": return { symbol: "♥", isRed: true };
        case "D": return { symbol: "♦", isRed: true };
        case "S": return { symbol: "♠", isRed: false };
        case "C": return { symbol: "♣", isRed: false };
        default: return { symbol: "?", isRed: false };
    }
}

function cardMotion(anim?: CardSlotAnim, animMs = 280, highlight = false): React.CSSProperties {
    if (!anim || anim.kind === "none" || animMs <= 0) {
        return highlight ? { animation: "valWinCardGlow 1.5s ease-in-out infinite" } : {};
    }
    const name = anim.kind === "flip" ? "valCardFlip" : "valCardDeal";
    return {
        animation: `${name} ${animMs}ms cubic-bezier(0.2, 0.85, 0.25, 1) ${anim.delayMs}ms both${highlight ? ", valWinCardGlow 1.5s ease-in-out infinite" : ""}`,
    };
}

function CardView({
    card,
    small = false,
    anim,
    animMs = 280,
    highlight = false,
}: {
    card: Card;
    small?: boolean;
    anim?: CardSlotAnim;
    animMs?: number;
    highlight?: boolean;
}) {
    const hidden = card.rank === "?";
    const { symbol, isRed } = suitInfo(card.suit);
    const w = small ? 38 : 58;
    const h = small ? 54 : 84;
    const motion = cardMotion(anim, animMs, highlight);
    if (hidden) {
        return (
            <div style={{
                width: w, height: h, borderRadius: 6,
                background: "linear-gradient(135deg, #5c1919 0%, #2e0a0a 100%)",
                border: "2px solid #d4af37",
                display: "flex", alignItems: "center", justifyContent: "center",
                color: "#d4af37", fontSize: small ? 16 : 22, fontWeight: 700,
                ...motion,
            }}>✦</div>
        );
    }
    return (
        <div style={{
            width: w, height: h, borderRadius: 6,
            background: "linear-gradient(180deg, #fffdf7 0%, #f1e8d6 100%)",
            border: highlight ? "2px solid #ffd966" : "2px solid #c9b58a",
            boxShadow: highlight ? "0 0 12px rgba(255,217,102,0.85)" : "none",
            display: "flex", flexDirection: "column", justifyContent: "space-between",
            padding: small ? "2px 4px" : "4px 6px",
            color: isRed ? "#c62828" : "#1c1c1c", fontWeight: 700,
            fontSize: small ? 11 : 14,
            ...motion,
        }}>
            <div>{card.rank}{symbol}</div>
            <div style={{ textAlign: "center", fontSize: small ? 15 : 22 }}>{symbol}</div>
            <div style={{ textAlign: "right" }}>{card.rank}{symbol}</div>
        </div>
    );
}

interface FlowerRoundData {
    round?: number;
    playerHand?: { name?: string; flowers?: any[] };
    houseHand?: { name?: string; flowers?: any[] };
    challengerHand?: { name?: string; flowers?: any[] };
    targetHand?: { name?: string; flowers?: any[] };
    tie?: boolean;
}

function FlowerRevealPanel({
    rounds,
    labelA,
    labelB,
    lane,
    laneBusy,
    roundsTruncated,
    finalMessage,
    animSpeed,
    revealKey,
}: {
    rounds: FlowerRoundData[];
    labelA: string;
    labelB: string;
    lane?: { id: number; label: string } | null;
    laneBusy?: boolean;
    roundsTruncated?: boolean;
    finalMessage: string;
    animSpeed: AnimSpeed;
    revealKey: string;
}) {
    const totalRounds = rounds.length;
    const [roundIdx, setRoundIdx] = useState<number>(totalRounds > 0 ? totalRounds - 1 : 0);
    const [shownA, setShownA] = useState<number>(5);
    const [shownB, setShownB] = useState<number>(5);
    const [replanting, setReplanting] = useState<boolean>(false);
    const [done, setDone] = useState<boolean>(true);
    const timersRef = useRef<number[]>([]);

    const clearTimers = useCallback(() => {
        for (const id of timersRef.current) window.clearTimeout(id);
        timersRef.current = [];
    }, []);

    const skipReveal = useCallback(() => {
        clearTimers();
        setRoundIdx(Math.max(0, totalRounds - 1));
        setShownA(5);
        setShownB(5);
        setReplanting(false);
        setDone(true);
    }, [clearTimers, totalRounds]);

    useEffect(() => {
        clearTimers();
        if (totalRounds === 0) return;
        const stepMs = FLOWER_STEP_MS[animSpeed];
        const replantMs = FLOWER_REPLANT_MS[animSpeed];
        if (stepMs <= 0) {
            setRoundIdx(totalRounds - 1);
            setShownA(5);
            setShownB(5);
            setReplanting(false);
            setDone(true);
            return;
        }
        setRoundIdx(0);
        setShownA(0);
        setShownB(0);
        setReplanting(false);
        setDone(false);

        let cursorMs = 0;
        for (let r = 0; r < totalRounds; r++) {
            const roundRef = r;
            if (r > 0) {
                timersRef.current.push(window.setTimeout(() => {
                    setRoundIdx(roundRef);
                    setShownA(0);
                    setShownB(0);
                    setReplanting(false);
                }, cursorMs));
            }
            for (let f = 0; f < 5; f++) {
                const count = f + 1;
                cursorMs += stepMs;
                timersRef.current.push(window.setTimeout(() => {
                    setRoundIdx(roundRef);
                    setShownA(count);
                }, cursorMs));
                cursorMs += Math.round(stepMs * 0.6);
                timersRef.current.push(window.setTimeout(() => {
                    setRoundIdx(roundRef);
                    setShownB(count);
                }, cursorMs));
            }
            if (r < totalRounds - 1) {
                cursorMs += 200;
                timersRef.current.push(window.setTimeout(() => setReplanting(true), cursorMs));
                cursorMs += replantMs;
            }
        }
        cursorMs += 180;
        timersRef.current.push(window.setTimeout(() => {
            setReplanting(false);
            setDone(true);
        }, cursorMs));

        return clearTimers;
    }, [revealKey, totalRounds, animSpeed, clearTimers]);

    if (totalRounds === 0) return null;
    const cur = rounds[Math.min(roundIdx, totalRounds - 1)];
    const handA = cur.playerHand || cur.challengerHand;
    const handB = cur.houseHand || cur.targetHand;
    const flowersA = (handA?.flowers || []).slice(0, shownA);
    const flowersB = (handB?.flowers || []).slice(0, shownB);

    const renderFlowerChip = (f: any, i: number) => {
        const special = f.id === "BLACK_FLOWERS" || f.id === "WHITE_FLOWERS";
        const lightBg = f.id === "WHITE_FLOWERS" || f.id === "YELLOW_FLOWERS";
        return (
            <span
                key={`${roundIdx}-${i}-${f.id}`}
                style={{
                    padding: "5px 10px",
                    borderRadius: 6,
                    background: f.color || "#444",
                    color: lightBg ? "#111" : "#fff",
                    border: special ? "2px solid #ffd966" : "1px solid rgba(255,255,255,0.2)",
                    boxShadow: special ? "0 0 10px rgba(255,217,102,0.75)" : "none",
                    fontWeight: 700,
                    fontSize: 12,
                    animation: animSpeed !== "instant" ? "valFlowerBloom 260ms ease-out both" : "none",
                }}
            >
                {special ? "★ " : ""}{f.label}
            </span>
        );
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: 12 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    {lane ? (
                        <span style={{ padding: "2px 8px", borderRadius: 999, background: "rgba(0,0,0,0.4)", border: "1px solid #8a6d3b", color: "#ffd966" }}>
                            ✿ Courtyard Lane {lane.id} ({lane.label})
                        </span>
                    ) : laneBusy ? (
                        <span style={{ padding: "2px 8px", borderRadius: 999, background: "rgba(180,120,20,0.3)", border: "1px solid #d4af37", color: "#ffe082" }}>
                            All 4 courtyard lanes busy — showing in modal
                        </span>
                    ) : null}
                    {totalRounds > 1 ? (
                        <span style={{ color: "#cbb790" }}>
                            Round {Math.min(roundIdx + 1, totalRounds)} / {totalRounds}{roundsTruncated ? " (earlier ties trimmed)" : ""}
                        </span>
                    ) : null}
                </div>
                {!done ? (
                    <button
                        type="button"
                        onClick={skipReveal}
                        style={{
                            padding: "4px 10px", borderRadius: 6,
                            border: "1px solid #ffd966", background: "#4e3914",
                            color: "#fff3c4", fontSize: 12, fontWeight: 700, cursor: "pointer",
                        }}
                    >
                        Skip Reveal ⏭
                    </button>
                ) : null}
            </div>

            {replanting ? (
                <div style={{
                    padding: "6px 10px", borderRadius: 6, textAlign: "center",
                    background: "rgba(212, 175, 55, 0.25)", border: "1px solid #ffd966",
                    color: "#fff3c4", fontWeight: 700, fontSize: 13,
                }}>
                    Tie! Replanting flowers…
                </div>
            ) : null}

            <div>
                <div style={{ fontSize: 12, color: "#90caf9", marginBottom: 4 }}>
                    {labelA}: <b>{shownA >= 5 ? (handA?.name || "") : `Planting ${shownA}/5…`}</b>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", minHeight: 28 }}>
                    {flowersA.map(renderFlowerChip)}
                </div>
            </div>
            <div>
                <div style={{ fontSize: 12, color: "#ffd966", marginBottom: 4 }}>
                    {labelB}: <b>{shownB >= 5 ? (handB?.name || "") : `Planting ${shownB}/5…`}</b>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", minHeight: 28 }}>
                    {flowersB.map(renderFlowerChip)}
                </div>
            </div>
            <div style={{ color: "#ffd966", fontWeight: 700, fontSize: 13 }}>
                {done ? finalMessage : replanting ? "Tie round — replanting next 5 seeds…" : "Planting Mithril seeds…"}
            </div>
        </div>
    );
}

function btnStyle(enabled: boolean, top: string, bot: string, border: string): React.CSSProperties {
    return {
        padding: "8px 14px",
        borderRadius: 7,
        border: `1px solid ${enabled ? border : "#443a2b"}`,
        background: enabled ? `linear-gradient(180deg, ${top} 0%, ${bot} 100%)` : "#2a241c",
        color: enabled ? "#fff8e7" : "#7c705c",
        fontWeight: 700,
        fontSize: 13,
        cursor: enabled ? "pointer" : "not-allowed",
    };
}

export function GambaArenaModal() {
    const [game, setGame] = useState<GambaGame>(null);
    const [balance, setBalance] = useState<BalanceState>({ coins: 0, platinum: 0, totalGp: 0 });
    const [error, setError] = useState<string | null>(null);
    const [betAmount, setBetAmount] = useState<number>(1_000_000);
    const [betText, setBetText] = useState<string>("1m");
    const [pairPlusText, setPairPlusText] = useState<string>("0");
    const [raiseText, setRaiseText] = useState<string>("2m");

    const [holdemState, setHoldemState] = useState<any>(null);
    const [soloBotCount, setSoloBotCount] = useState<number>(2);
    const [tcpState, setTcpState] = useState<any>(null);
    const [diceState, setDiceState] = useState<any>(null);
    const [fpState, setFpState] = useState<any>(null);
    const [fpSeeds, setFpSeeds] = useState<number>(0);

    const [challengeTarget, setChallengeTarget] = useState<string>("");
    const [challengeGame, setChallengeGame] = useState<"dice" | "flower_poker">("dice");
    const [challengeData, setChallengeData] = useState<any>(null);
    const [challengeRole, setChallengeRole] = useState<"challenger" | "target">("challenger");

    const [animSpeed, setAnimSpeed] = useState<AnimSpeed>("normal");
    const animSpeedRef = useRef<AnimSpeed>("normal");
    useEffect(() => {
        animSpeedRef.current = animSpeed;
    }, [animSpeed]);
    useEffect(() => {
        ensureCasinoAnimationStyles();
    }, []);

    // Resync-safe card animation maps for Hold'em and Three Card Poker
    const holdemSeenRef = useRef<Map<string, string>>(new Map());
    const holdemSeqRef = useRef<number>(0);
    const holdemHandNumRef = useRef<number>(-1);
    const [holdemAnims, setHoldemAnims] = useState<Map<string, CardSlotAnim>>(new Map());
    const [potPulseKey, setPotPulseKey] = useState<number>(0);
    const prevPotRef = useRef<number>(0);

    const tcpSeenRef = useRef<Map<string, string>>(new Map());
    const tcpSeqRef = useRef<number>(0);
    const tcpPhaseRef = useRef<string>("");
    const [tcpAnims, setTcpAnims] = useState<Map<string, CardSlotAnim>>(new Map());

    const [fpRevealSeq, setFpRevealSeq] = useState<number>(0);

    // Mute, profile, history drawer, notice & big-win celebration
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
            sendGamba({ action: "set_mute", muted: next });
            return next;
        });
    }, []);

    // Hold'em visible turn timer (red for last 5s)
    const [nowMs, setNowMs] = useState<number>(Date.now());
    const holdemTurnRecvAt = useRef<number>(Date.now());
    useEffect(() => {
        if (game !== "holdem" && game !== "spectate") return;
        const id = window.setInterval(() => setNowMs(Date.now()), 250);
        return () => window.clearInterval(id);
    }, [game]);

    // Animated Dice rolls (~1s with sound + Skip) for House & PvP Dice
    const [diceRolling, setDiceRolling] = useState<boolean>(false);
    const [diceDisplayNum, setDiceDisplayNum] = useState<number | null>(null);
    const [pvpDiceDisplay, setPvpDiceDisplay] = useState<{ a: number; b: number; rolling: boolean } | null>(null);
    const diceTimerRef = useRef<number | null>(null);
    const pendingDiceRef = useRef<any>(null);

    const clearDiceTimer = useCallback(() => {
        if (diceTimerRef.current !== null) {
            window.clearInterval(diceTimerRef.current);
            diceTimerRef.current = null;
        }
        pendingDiceRef.current = null;
    }, []);

    const skipDiceRoll = useCallback(() => {
        const pending = pendingDiceRef.current;
        clearDiceTimer();
        if (pending?.kind === "house") {
            setDiceDisplayNum(pending.state.lastRoll?.roll ?? null);
            setDiceState(pending.state);
        } else if (pending?.kind === "pvp") {
            setPvpDiceDisplay({ a: pending.rollA, b: pending.rollB, rolling: false });
        }
        setDiceRolling(false);
    }, [clearDiceTimer]);

    // Open Challenge Board, Better Cashier & Spectate state
    const [boardListings, setBoardListings] = useState<any[]>([]);
    const [boardInZone, setBoardInZone] = useState<boolean>(true);
    const [boardGame, setBoardGame] = useState<"dice" | "flower_poker">("dice");
    const [cashierSeeds, setCashierSeeds] = useState<number>(0);
    const [cashierCoinsToPlatText, setCashierCoinsToPlatText] = useState<string>("1000");
    const [cashierPlatToCoinsText, setCashierPlatToCoinsText] = useState<string>("1000");
    const [cashierSeedQtyText, setCashierSeedQtyText] = useState<string>("25");
    const [spectateFeed, setSpectateFeed] = useState<any[]>([]);

    const close = useCallback(() => {
        setGame(null);
        setError(null);
        sendGamba({ action: "close" });
    }, []);

    useEffect(() => {
        const unsub = subscribePluginMessages((msg) => {
            if (msg.channel !== CHANNEL) return;
            const d = msg.data as Record<string, any>;
            if (!d || typeof d !== "object") return;

            if (d.type === "close") {
                setGame(null);
                setError(typeof d.error === "string" ? d.error : null);
                return;
            }
            if (d.type === "challenge_cancelled") {
                setError(typeof d.reason === "string" ? d.reason : "Challenge cancelled.");
                setGame(null);
                setChallengeData(null);
                return;
            }
            if (d.balance && typeof d.balance === "object") {
                setBalance({
                    coins: Number(d.balance.coins) || 0,
                    platinum: Number(d.balance.platinum) || 0,
                    totalGp: Number(d.balance.totalGp) || 0,
                    pendingGp: Number(d.balance.pendingGp) || 0,
                });
            }
            if (d.profile && typeof d.profile === "object") {
                setProfile(d.profile as CasinoProfile);
            }
            if (d.type === "history" && d.history) {
                setHistoryData(d.history as CasinoHistoryPayload);
            }
            if (typeof d.notice === "string" && d.notice.length > 0) setNotice(d.notice);
            else if (d.type === "state" || d.type === "open") setNotice(null);
            if (typeof d.error === "string" && d.error.length > 0) setError(d.error);
            else setError(null);

            if (d.game === "holdem" || d.game === "holdem_solo") {
                setGame(d.game);
                if (d.state) {
                    const hs = d.state;
                    const handNum = Number(hs.handNumber || 0);
                    const nextCards: Array<{ key: string; token: string }> = [];
                    (hs.community || []).forEach((c: Card, i: number) => {
                        nextCards.push({ key: `c-${i}`, token: cardToken(c) });
                    });
                    (hs.seats || []).forEach((s: any) => {
                        if (!s.occupied) return;
                        (s.holeCards || []).forEach((c: Card, ci: number) => {
                            nextCards.push({ key: `s-${s.index}-${ci}`, token: cardToken(c) });
                        });
                    });
                    const resetSeen = handNum !== holdemHandNumRef.current || nextCards.length === 0;
                    holdemHandNumRef.current = handNum;
                    const diff = computeCardAnimations(
                        resetSeen ? new Map<string, string>() : holdemSeenRef.current,
                        nextCards,
                        CARD_DEAL_STEP_MS[animSpeedRef.current],
                        holdemSeqRef.current,
                    );
                    holdemSeenRef.current = diff.nextSeen;
                    holdemSeqRef.current = diff.nextSeq;
                    setHoldemAnims(diff.anims);

                    const nextPot = Number(hs.pot || 0);
                    if (nextPot > prevPotRef.current) setPotPulseKey((k) => k + 1);
                    prevPotRef.current = nextPot;

                    let anyNew = false;
                    diff.anims.forEach((a) => { if (a.kind !== "none") anyNew = true; });
                    if (anyNew) playCasinoSound("card", mutedRef.current);
                    holdemTurnRecvAt.current = Date.now();
                    setNowMs(Date.now());
                    if (hs.phase === "showdown" && Array.isArray(hs.winners) && hs.winners.length > 0) {
                        const myWin = hs.winners.find((w: any) => hs.seats?.[w.seat]?.isYou);
                        if (myWin && myWin.amount > 0) {
                            if (isBigWin(myWin.amount, 0)) {
                                playCasinoSound("bigWin", mutedRef.current);
                                setBigWinText(`🎉 BIG WIN! +${fmtGp(myWin.amount)} GP${myWin.handName ? ` (${myWin.handName})` : ""}!`);
                            } else {
                                playCasinoSound("win", mutedRef.current);
                                setBigWinText(null);
                            }
                        }
                    } else if (hs.phase === "preflop") {
                        setBigWinText(null);
                    }
                    setHoldemState(hs);
                }
            } else if (d.game === "threecard") {
                setGame("threecard");
                if (d.state) {
                    const ts = d.state;
                    const nextCards: Array<{ key: string; token: string }> = [];
                    (ts.dealerHand || []).forEach((c: Card, i: number) => {
                        nextCards.push({ key: `d-${i}`, token: cardToken(c) });
                    });
                    (ts.playerHand || []).forEach((c: Card, i: number) => {
                        nextCards.push({ key: `p-${i}`, token: cardToken(c) });
                    });
                    const isNewDeal = ts.phase === "decision" && tcpPhaseRef.current !== "decision";
                    tcpPhaseRef.current = String(ts.phase || "");
                    const diff = computeCardAnimations(
                        isNewDeal || nextCards.length === 0 ? new Map<string, string>() : tcpSeenRef.current,
                        nextCards,
                        CARD_DEAL_STEP_MS[animSpeedRef.current],
                        tcpSeqRef.current,
                    );
                    tcpSeenRef.current = diff.nextSeen;
                    tcpSeqRef.current = diff.nextSeq;
                    setTcpAnims(diff.anims);
                    let anyNew = false;
                    diff.anims.forEach((a) => { if (a.kind !== "none") anyNew = true; });
                    if (anyNew) playCasinoSound("card", mutedRef.current);
                    if (ts.phase === "settled") {
                        const wager = (Number(ts.ante) || 0) + (Number(ts.pairPlus) || 0) + (Number(ts.playBet) || 0);
                        const payout = Number(ts.payout) || 0;
                        if (payout > wager) {
                            const net = payout - wager;
                            if (isBigWin(net, wager)) {
                                playCasinoSound("bigWin", mutedRef.current);
                                setBigWinText(`🎉 BIG WIN! +${fmtGp(net)} GP in Three Card Poker!`);
                            } else {
                                playCasinoSound("win", mutedRef.current);
                                setBigWinText(null);
                            }
                        } else {
                            setBigWinText(null);
                        }
                    } else if (ts.phase === "decision") {
                        setBigWinText(null);
                    }
                    setTcpState(ts);
                }
            } else if (d.game === "dice") {
                setGame("dice");
                if (d.state) {
                    const nextDice = d.state;
                    if (d.type === "state" && nextDice.lastRoll) {
                        clearDiceTimer();
                        const dur = DICE_ROLL_DURATION_MS[animSpeedRef.current];
                        playCasinoSound("dice", mutedRef.current);
                        if (dur <= 0) {
                            setDiceDisplayNum(nextDice.lastRoll.roll);
                            setDiceState(nextDice);
                            setDiceRolling(false);
                        } else {
                            pendingDiceRef.current = { kind: "house", state: nextDice };
                            setDiceRolling(true);
                            const start = performance.now();
                            diceTimerRef.current = window.setInterval(() => {
                                const elapsed = performance.now() - start;
                                if (elapsed >= dur) {
                                    clearDiceTimer();
                                    setDiceDisplayNum(nextDice.lastRoll.roll);
                                    setDiceState(nextDice);
                                    setDiceRolling(false);
                                    if (nextDice.lastRoll.win) {
                                        const net = nextDice.lastRoll.payout - nextDice.lastRoll.bet;
                                        if (isBigWin(net, nextDice.lastRoll.bet)) {
                                            playCasinoSound("bigWin", mutedRef.current);
                                            setBigWinText(`🎉 BIG WIN! +${fmtGp(net)} GP (Roll ${nextDice.lastRoll.roll})!`);
                                        } else {
                                            playCasinoSound("win", mutedRef.current);
                                            setBigWinText(null);
                                        }
                                    } else {
                                        setBigWinText(null);
                                    }
                                } else {
                                    setDiceDisplayNum(Math.floor(Math.random() * 100) + 1);
                                }
                            }, 60);
                        }
                    } else {
                        setDiceState(nextDice);
                        if (nextDice.lastRoll) setDiceDisplayNum(nextDice.lastRoll.roll);
                    }
                }
            } else if (d.game === "flower_poker") {
                setGame("flower_poker");
                if (typeof d.seeds === "number") setFpSeeds(d.seeds);
                if (d.state) {
                    if (d.state.lastRound) setFpRevealSeq((n) => n + 1);
                    setFpState(d.state);
                }
            } else if (d.game === "challenge_setup") {
                setGame("challenge_setup");
                setChallengeTarget(String(d.targetName || ""));
            } else if (d.game === "challenge_pending") {
                setGame("challenge_pending");
                setChallengeData(d.challenge || null);
                setChallengeRole(d.role === "target" ? "target" : "challenger");
            } else if (d.game === "challenge_result") {
                setGame("challenge_result");
                const ch = d.challenge || null;
                setChallengeData(ch);
                if (ch?.game === "dice" && ch.result) {
                    clearDiceTimer();
                    const dur = DICE_ROLL_DURATION_MS[animSpeedRef.current];
                    playCasinoSound("dice", mutedRef.current);
                    if (dur <= 0) {
                        setPvpDiceDisplay({ a: ch.result.rollA, b: ch.result.rollB, rolling: false });
                        setDiceRolling(false);
                    } else {
                        pendingDiceRef.current = { kind: "pvp", rollA: ch.result.rollA, rollB: ch.result.rollB };
                        setDiceRolling(true);
                        const start = performance.now();
                        diceTimerRef.current = window.setInterval(() => {
                            if (performance.now() - start >= dur) {
                                clearDiceTimer();
                                setPvpDiceDisplay({ a: ch.result.rollA, b: ch.result.rollB, rolling: false });
                                setDiceRolling(false);
                                playCasinoSound("win", mutedRef.current);
                            } else {
                                setPvpDiceDisplay({
                                    a: Math.floor(Math.random() * 100) + 1,
                                    b: Math.floor(Math.random() * 100) + 1,
                                    rolling: true,
                                });
                            }
                        }, 60);
                    }
                }
            } else if (d.game === "challenge_board") {
                setGame("challenge_board");
                if (Array.isArray(d.listings)) setBoardListings(d.listings);
                if (typeof d.inZone === "boolean") setBoardInZone(d.inZone);
            } else if (d.game === "cashier") {
                setGame("cashier");
                if (typeof d.seeds === "number") setCashierSeeds(d.seeds);
            } else if (d.game === "spectate") {
                setGame("spectate");
                if (Array.isArray(d.feed)) setSpectateFeed(d.feed);
                if (d.holdem) {
                    holdemTurnRecvAt.current = Date.now();
                    setNowMs(Date.now());
                    setHoldemState(d.holdem);
                }
            }
        });
        return unsub;
    }, []);

    const holdemWinSet = useMemo(() => {
        if (!holdemState?.winners || !Array.isArray(holdemState.winners)) return new Set<string>();
        const cards: Card[] = [];
        for (const w of holdemState.winners) {
            if (Array.isArray(w.winningCards)) cards.push(...w.winningCards);
        }
        return buildWinCardSet(cards);
    }, [holdemState]);

    const holdemWinnerSeats = useMemo(() => {
        const set = new Set<number>();
        if (Array.isArray(holdemState?.winners)) {
            for (const w of holdemState.winners) {
                if (typeof w.seat === "number") set.add(w.seat);
            }
        }
        return set;
    }, [holdemState]);

    const tcpWinSet = useMemo(() => {
        if (tcpState?.phase !== "settled" || !Array.isArray(tcpState?.winningCards)) return new Set<string>();
        return buildWinCardSet(tcpState.winningCards);
    }, [tcpState]);

    if (!game) return null;

    const applyPreset = (val: number) => {
        setBetAmount(val);
        setBetText(fmtGp(val).toLowerCase());
    };

    const titleMap: Record<string, string> = {
        holdem: "♠ Emir's Arena — Texas Hold'em PvP ♥",
        holdem_solo: "🤖 Emir's Arena — Hold'em vs Computer ♠",
        threecard: "♦ Emir's Arena — Three Card Poker ♣",
        dice: "🎲 Emir's Arena — House Dice (55x2)",
        flower_poker: "✿ Emir's Arena — Flower Poker",
        challenge_setup: `⚔ Challenge ${challengeTarget}`,
        challenge_pending: "⚔ PvP Casino Challenge",
        challenge_result: "⚔ Challenge Result",
        challenge_board: "📋 Emir's Arena — Open Challenge Board",
        cashier: "🪙 Emir's Arena — Casino Cashier",
        spectate: "👁 Emir's Arena — Live Spectate",
    };

    const holdemTurnLeftSec = holdemState && typeof holdemState.turnMsLeft === "number" && holdemState.turnMsLeft > 0
        ? Math.max(0, Math.ceil((holdemState.turnMsLeft - (nowMs - holdemTurnRecvAt.current)) / 1000))
        : 0;
    const holdemTimerUrgent = holdemTurnLeftSec > 0 && holdemTurnLeftSec <= 5;

    const betSelector = (label = "Bet / Buy-In") => (
        <div style={{ marginTop: 12 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 12, color: "#cbb790" }}>{label}:</span>
                <input
                    value={betText}
                    onChange={(e) => {
                        setBetText(e.target.value);
                        const parsed = parseBetInput(e.target.value);
                        if (parsed !== null) setBetAmount(parsed);
                    }}
                    style={{
                        width: 110, padding: "5px 8px", borderRadius: 6,
                        border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700,
                    }}
                />
                {BET_PRESETS.map((p) => (
                    <button
                        key={p.label}
                        type="button"
                        onClick={() => applyPreset(p.value)}
                        style={{
                            padding: "4px 8px", borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: "pointer",
                            border: betAmount === p.value ? "1px solid #ffd966" : "1px solid #594526",
                            background: betAmount === p.value ? "#5c4318" : "#251c12",
                            color: "#f4e6c8",
                        }}
                    >
                        {p.label}
                    </button>
                ))}
            </div>
        </div>
    );

    return (
        <div
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            style={{
                position: "fixed", inset: 0, zIndex: 2510,
                background: "rgba(8, 6, 4, 0.75)", backdropFilter: "blur(3px)",
                display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
                fontFamily: "'OSRS Bold', 'Segoe UI', system-ui, sans-serif",
            }}
        >
            <div style={{
                width: "100%", maxWidth: 840, maxHeight: "92vh", overflowY: "auto",
                background: "linear-gradient(180deg, #2b2117 0%, #1b140d 100%)",
                border: "3px solid #8a6d3b", borderRadius: 12,
                boxShadow: "0 20px 60px rgba(0,0,0,0.85)", color: "#f4e6c8",
            }}>
                {/* Header */}
                <div style={{
                    display: "flex", justifyContent: "space-between", alignItems: "center",
                    padding: "12px 18px", borderBottom: "2px solid #594526",
                    background: "linear-gradient(180deg, #3a2b1c 0%, #261c12 100%)",
                }}>
                    <div>
                        <div style={{ fontSize: 19, color: "#ffd966", fontWeight: 700 }}>{titleMap[game] || "Emir's Arena Casino"}</div>
                        <div style={{ fontSize: 11, color: "#cbb790" }}>500K GP min · 1B GP max · Server-side crypto RNG · Platinum token & bank overflow safe</div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <button
                            type="button"
                            onClick={() => setAnimSpeed((s) => nextAnimSpeed(s))}
                            title="Cycle animation speed (Normal / Fast / Instant)"
                            style={{
                                padding: "5px 9px", borderRadius: 6,
                                border: "1px solid #8a6d3b", background: "#251c12",
                                color: "#ffd966", fontSize: 11, fontWeight: 700, cursor: "pointer",
                            }}
                        >
                            {animSpeedLabel(animSpeed)}
                        </button>
                        <button
                            type="button"
                            onClick={toggleMute}
                            title={muted ? "Unmute casino sounds" : "Mute casino sounds"}
                            style={{
                                padding: "5px 9px", borderRadius: 6,
                                border: "1px solid #8a6d3b", background: muted ? "#4a1c1c" : "#251c12",
                                color: "#ffd966", fontSize: 12, fontWeight: 700, cursor: "pointer",
                            }}
                        >
                            {muted ? "🔇" : "🔊"}
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowInfo((v) => !v)}
                            style={{
                                padding: "5px 9px", borderRadius: 6,
                                border: `1px solid ${showInfo ? "#ffd966" : "#8a6d3b"}`,
                                background: showInfo ? "#4e3914" : "#251c12",
                                color: "#ffd966", fontSize: 11, fontWeight: 700, cursor: "pointer",
                            }}
                        >
                            Stats & Limits
                        </button>
                        <div style={{ textAlign: "right", fontSize: 12 }}>
                            <div style={{ color: "#ffd966", fontWeight: 700 }}>Balance: {fmtGp(balance.totalGp)} GP</div>
                            <div style={{ fontSize: 11, color: "#b7a685" }}>Coins: {fmtGp(balance.coins)} · Plat: {balance.platinum.toLocaleString("en-US")}</div>
                        </div>
                        <button type="button" onClick={close} style={{
                            width: 30, height: 30, borderRadius: 6, border: "1px solid #8a6d3b",
                            background: "#4a1c1c", color: "#ffd966", fontSize: 17, fontWeight: 700, cursor: "pointer",
                        }}>×</button>
                    </div>
                </div>

                {showInfo ? (
                    <CasinoInfoDrawer
                        profile={profile}
                        history={historyData}
                        onRequestHistory={(scope) => sendGamba({ action: "stats_history", scope })}
                        onSetLossLimit={(limitGp) => sendGamba({ action: "set_loss_limit", limitGp })}
                        onSetPause={(minutes) => sendGamba({ action: "set_pause", minutes })}
                        onClose={() => setShowInfo(false)}
                    />
                ) : null}

                {bigWinText ? (
                    <div style={{
                        margin: "10px 18px 0", padding: "10px 14px", borderRadius: 8, textAlign: "center",
                        background: "linear-gradient(90deg, rgba(184,134,11,0.45) 0%, rgba(46,125,50,0.55) 50%, rgba(184,134,11,0.45) 100%)",
                        border: "2px solid #ffd966", color: "#fff8e1", fontWeight: 800, fontSize: 16,
                        animation: animSpeed !== "instant" ? "valBigWinBanner 450ms ease-out" : "none",
                    }}>
                        {bigWinText}
                    </div>
                ) : null}

                {notice ? (
                    <div style={{ margin: "10px 18px 0", padding: "7px 12px", borderRadius: 6, background: "rgba(46,125,50,0.28)", border: "1px solid #66bb6a", color: "#d7ffd9", fontSize: 12 }}>
                        {notice}
                    </div>
                ) : null}

                {error ? (
                    <div style={{
                        margin: "12px 18px 0", padding: "8px 12px", borderRadius: 6,
                        background: "rgba(180,35,35,0.25)", border: "1px solid #d34a4a", color: "#ffb4b4", fontSize: 13,
                    }}>{error}</div>
                ) : null}

                <div style={{ padding: 18 }}>
                    {(game === "holdem" || game === "holdem_solo" || game === "threecard") ? (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12, alignItems: "center" }}>
                            <button type="button" onClick={() => sendGamba({ action: "he_open" })} style={btnStyle(true, game === "holdem" ? "#b8860b" : "#3a3126", game === "holdem" ? "#8b6508" : "#241d16", game === "holdem" ? "#ffd966" : "#6b5a42")}>
                                👥 PvP Hold'em
                            </button>
                            <button type="button" onClick={() => sendGamba({ action: "hes_open" })} style={btnStyle(true, game === "holdem_solo" ? "#2e7d32" : "#3a3126", game === "holdem_solo" ? "#1b5e20" : "#241d16", game === "holdem_solo" ? "#81c784" : "#6b5a42")}>
                                🤖 Play vs Computer
                            </button>
                            <button type="button" onClick={() => sendGamba({ action: "tcp_open" })} style={btnStyle(true, game === "threecard" ? "#1976d2" : "#3a3126", game === "threecard" ? "#0d47a1" : "#241d16", game === "threecard" ? "#64b5f6" : "#6b5a42")}>
                                🃏 Three Card Poker (Solo)
                            </button>
                            {game === "holdem_solo" && holdemState?.dailyWinCapGp ? (
                                <span style={{ marginLeft: "auto", fontSize: 11, color: "#cbb790" }}>
                                    Daily Solo Profit: <b style={{ color: "#ffd966" }}>{fmtGp(holdemState.dailyProfitGp || 0)}</b> / {fmtGp(holdemState.dailyWinCapGp)}
                                </span>
                            ) : null}
                        </div>
                    ) : null}
                    {/* HOLD'EM PVP & SOLO VS COMPUTER */}
                    {(game === "holdem" || game === "holdem_solo") && holdemState ? (
                        <div>
                            <div style={{
                                background: "radial-gradient(ellipse at center, #145a32 0%, #0b3b20 100%)",
                                border: "2px solid #8a6d3b", borderRadius: 10, padding: 14,
                            }}>
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, marginBottom: 10 }}>
                                    <span>Blinds: <b>{fmtGp(holdemState.smallBlind)} / {fmtGp(holdemState.bigBlind)}</b></span>
                                    <span
                                        key={`pot-${potPulseKey}`}
                                        style={{
                                            padding: "3px 12px", borderRadius: 999,
                                            background: "linear-gradient(180deg, #6e4e18 0%, #3d2a0c 100%)",
                                            border: "1px solid #ffd966", color: "#fff3c4", fontWeight: 700,
                                            animation: animSpeed !== "instant" && potPulseKey > 0 ? "valPotPulse 340ms ease-out" : "none",
                                        }}
                                    >
                                        🪙 Pot: {fmtGp(holdemState.pot)} GP
                                    </span>
                                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                                        <span>Phase: <b>{String(holdemState.phase || "").toUpperCase()}</b></span>
                                        {holdemTurnLeftSec > 0 ? (
                                            <span style={{
                                                padding: "2px 8px", borderRadius: 999, fontWeight: 800, fontSize: 12,
                                                background: holdemTimerUrgent ? "rgba(211,47,47,0.85)" : "rgba(0,0,0,0.45)",
                                                border: `1px solid ${holdemTimerUrgent ? "#ff8a80" : "#ffd966"}`,
                                                color: holdemTimerUrgent ? "#fff" : "#ffd966",
                                                animation: holdemTimerUrgent ? "valTimerUrgent 700ms ease-in-out infinite" : "none",
                                            }}>
                                                ⏱ {holdemTurnLeftSec}s
                                            </span>
                                        ) : null}
                                    </span>
                                </div>
                                {holdemState.phase === "showdown" && Array.isArray(holdemState.winners) && holdemState.winners.length > 0 ? (
                                    <div
                                        key={`win-${holdemState.handNumber}`}
                                        style={{
                                            marginBottom: 10, padding: "6px 12px", borderRadius: 8, textAlign: "center",
                                            background: "rgba(46, 125, 50, 0.45)", border: "1px solid #7CFC8A",
                                            color: "#e8ffea", fontWeight: 700, fontSize: 13,
                                            animation: animSpeed !== "instant" ? "valPotToWinner 420ms ease-out" : "none",
                                        }}
                                    >
                                        🏆 Pot → {holdemState.winners.map((w: any) => `${w.name} (+${fmtGp(w.amount)} GP${w.handName ? ` · ${w.handName}` : ""})`).join(" & ")}
                                    </div>
                                ) : null}
                                <div style={{ display: "flex", justifyContent: "center", gap: 8, minHeight: 88, alignItems: "center", marginBottom: 12 }}>
                                    {(holdemState.community || []).length === 0
                                        ? <span style={{ color: "#a5c4a8", fontSize: 13 }}>Community cards will appear here</span>
                                        : holdemState.community.map((c: Card, i: number) => {
                                            const k = `c-${i}`;
                                            const anim = holdemAnims.get(k);
                                            return (
                                                <CardView
                                                    key={`${k}-${anim?.seq ?? 0}`}
                                                    card={c}
                                                    anim={anim}
                                                    animMs={CARD_ANIM_MS[animSpeed]}
                                                    highlight={holdemWinSet.has(cardToken(c))}
                                                />
                                            );
                                        })}
                                </div>
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                                    {(holdemState.seats || []).map((s: any) => {
                                        const isWinner = holdemState.phase === "showdown" && holdemWinnerSeats.has(s.index);
                                        return (
                                            <div key={s.index} style={{
                                                padding: 8, borderRadius: 8,
                                                border: isWinner ? "2px solid #7CFC8A" : s.active ? "2px solid #ffd966" : s.isYou ? "2px solid #64b5f6" : "1px solid #594526",
                                                boxShadow: isWinner ? "0 0 12px rgba(124,252,138,0.55)" : "none",
                                                background: isWinner ? "rgba(30, 85, 45, 0.45)" : s.occupied ? "rgba(0,0,0,0.35)" : "rgba(0,0,0,0.18)",
                                                minHeight: 92,
                                            }}>
                                                {!s.occupied ? (
                                                    <div style={{ textAlign: "center", color: "#8a7a5a", fontSize: 12, paddingTop: 18 }}>
                                                        Seat {s.index + 1} (Empty)
                                                    </div>
                                                ) : (
                                                    <>
                                                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                                                            <b style={{ color: isWinner ? "#7CFC8A" : s.isYou ? "#90caf9" : "#ffd966" }}>
                                                                {isWinner ? "🏆 " : ""}{s.name}{s.isDealer ? " [D]" : ""}{s.isSb ? " [SB]" : ""}{s.isBb ? " [BB]" : ""}
                                                            </b>
                                                            <span>{fmtGp(s.stack)}</span>
                                                        </div>
                                                        <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
                                                            {(s.holeCards || []).map((c: Card, ci: number) => {
                                                                const k = `s-${s.index}-${ci}`;
                                                                const anim = holdemAnims.get(k);
                                                                return (
                                                                    <CardView
                                                                        key={`${k}-${anim?.seq ?? 0}`}
                                                                        card={c}
                                                                        small
                                                                        anim={anim}
                                                                        animMs={CARD_ANIM_MS[animSpeed]}
                                                                        highlight={isWinner && holdemWinSet.has(cardToken(c))}
                                                                    />
                                                                );
                                                            })}
                                                        </div>
                                                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 11, color: s.folded ? "#e57373" : "#cbb790", marginTop: 4 }}>
                                                            <span>{s.lastAction || (s.folded ? "Folded" : "")}</span>
                                                            {s.streetBet > 0 ? (
                                                                <span
                                                                    key={`sb-${s.index}-${s.streetBet}`}
                                                                    style={{
                                                                        padding: "1px 6px", borderRadius: 999,
                                                                        background: "rgba(184,134,11,0.45)", border: "1px solid #ffd966",
                                                                        color: "#fff3c4", fontWeight: 700,
                                                                        animation: animSpeed !== "instant" ? "valChipToPot 280ms ease-out" : "none",
                                                                    }}
                                                                >
                                                                    🪙 {fmtGp(s.streetBet)}
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                                <div style={{ marginTop: 10, fontSize: 13, color: "#ffd966", textAlign: "center" }}>{holdemState.message}</div>
                            </div>

                            {!holdemState.you?.seated && game === "holdem_solo" ? (
                                <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
                                    <span style={{ fontSize: 12, color: "#cbb790" }}>Computer Opponents:</span>
                                    {[1, 2, 3].map((n) => (
                                        <button
                                            key={n}
                                            type="button"
                                            onClick={() => setSoloBotCount(n)}
                                            style={btnStyle(true, soloBotCount === n ? "#2e7d32" : "#3a3126", soloBotCount === n ? "#1b5e20" : "#241d16", soloBotCount === n ? "#81c784" : "#6b5a42")}
                                        >
                                            {n === 1 ? "1 Bot (Heads-Up)" : n === 2 ? "2 Bots (3-Max)" : "3 Bots (4-Max)"}
                                        </button>
                                    ))}
                                </div>
                            ) : null}

                            {!holdemState.you?.seated ? betSelector("Buy-In Stack") : null}

                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
                                {!holdemState.you?.seated ? (
                                    <button
                                        type="button"
                                        disabled={!holdemState.you?.canJoin}
                                        onClick={() => sendGamba(game === "holdem_solo" ? { action: "hes_join", buyIn: betAmount, botCount: soloBotCount } : { action: "he_join", buyIn: betAmount })}
                                        style={btnStyle(!!holdemState.you?.canJoin, "#b8860b", "#8b6508", "#d4af37")}
                                    >
                                        {game === "holdem_solo" ? `Sit vs ${soloBotCount} Bot${soloBotCount > 1 ? "s" : ""} (${fmtGp(betAmount)})` : `Sit & Buy In (${fmtGp(betAmount)})`}
                                    </button>
                                ) : (
                                    <>
                                        {holdemState.you?.canDeal ? (
                                            <button type="button" onClick={() => sendGamba({ action: game === "holdem_solo" ? "hes_deal" : "he_deal" })} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>Deal Hand</button>
                                        ) : null}
                                        {holdemState.you?.myTurn ? (
                                            <>
                                                <button type="button" onClick={() => sendGamba({ action: game === "holdem_solo" ? "hes_fold" : "he_fold" })} style={btnStyle(true, "#c62828", "#8e0000", "#e57373")}>Fold</button>
                                                {holdemState.you.canCheck ? (
                                                    <button type="button" onClick={() => sendGamba({ action: game === "holdem_solo" ? "hes_check" : "he_check" })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>Check</button>
                                                ) : (
                                                    <button type="button" onClick={() => sendGamba({ action: game === "holdem_solo" ? "hes_call" : "he_call" })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>Call ({fmtGp(holdemState.you.toCall)})</button>
                                                )}
                                                <input value={raiseText} onChange={(e) => setRaiseText(e.target.value)} onBlur={() => {
                                                        const v = parseBetInput(raiseText);
                                                        if (v !== null) setRaiseText(fmtGp(Math.min(MAX_BET, Math.max(MIN_BET, v))).toLowerCase());
                                                    }} title="Raise-to amount: 500K – 1B GP (short-stack all-in under 500K: use All-In)" style={{ width: 90, padding: "6px 8px", borderRadius: 6, border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700 }} />
                                                <button type="button" disabled={!holdemState.you.canRaise} onClick={() => {
                                                    const val = parseBetInput(raiseText);
                                                    if (val) sendGamba({ action: game === "holdem_solo" ? "hes_raise" : "he_raise", amount: val });
                                                }} style={btnStyle(!!holdemState.you.canRaise, "#1976d2", "#0d47a1", "#64b5f6")}>Raise To</button>
                                                <button type="button" onClick={() => sendGamba({ action: game === "holdem_solo" ? "hes_allin" : "he_allin" })} style={btnStyle(true, "#8e24aa", "#4a148c", "#ce93d8")}>All-In</button>
                                            </>
                                        ) : null}
                                        <button type="button" onClick={() => sendGamba({ action: game === "holdem_solo" ? "hes_leave" : "he_leave" })} style={btnStyle(true, "#4e4436", "#2e2820", "#8a6d3b")}>Cash Out & Leave</button>
                                    </>
                                )}
                            </div>
                        </div>
                    ) : null}

                    {/* THREE CARD POKER */}
                    {game === "threecard" && tcpState ? (
                        <div>
                            <div style={{
                                background: "radial-gradient(ellipse at center, #145a32 0%, #0b3b20 100%)",
                                border: "2px solid #8a6d3b", borderRadius: 10, padding: 16,
                            }}>
                                <div style={{ fontSize: 12, color: "#cbb790", marginBottom: 8 }}>
                                    Dealer qualifies with Queen-high+ · Ante Bonus: Straight 1:1, Trips 4:1, Straight Flush 5:1 · Pair Plus: Pair 1:1, Flush 3:1, Straight 6:1, Trips 30:1, SF 40:1
                                </div>
                                <div style={{ display: "flex", justifyContent: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                                    {tcpState.ante > 0 ? (
                                        <span style={{ padding: "2px 9px", borderRadius: 999, background: "rgba(184,134,11,0.45)", border: "1px solid #ffd966", color: "#fff3c4", fontSize: 11, fontWeight: 700, animation: animSpeed !== "instant" ? "valChipToPot 280ms ease-out" : "none" }}>
                                            🪙 Ante: {fmtGp(tcpState.ante)}
                                        </span>
                                    ) : null}
                                    {tcpState.pairPlus > 0 ? (
                                        <span style={{ padding: "2px 9px", borderRadius: 999, background: "rgba(142,36,170,0.45)", border: "1px solid #ce93d8", color: "#f3e5f5", fontSize: 11, fontWeight: 700, animation: animSpeed !== "instant" ? "valChipToPot 280ms ease-out" : "none" }}>
                                            🪙 Pair Plus: {fmtGp(tcpState.pairPlus)}
                                        </span>
                                    ) : null}
                                    {tcpState.playBet > 0 ? (
                                        <span style={{ padding: "2px 9px", borderRadius: 999, background: "rgba(46,125,50,0.45)", border: "1px solid #7CFC8A", color: "#e8ffea", fontSize: 11, fontWeight: 700, animation: animSpeed !== "instant" ? "valChipToPot 280ms ease-out" : "none" }}>
                                            🪙 Play: {fmtGp(tcpState.playBet)}
                                        </span>
                                    ) : null}
                                    {tcpState.phase === "settled" && tcpState.payout > 0 ? (
                                        <span style={{ padding: "2px 9px", borderRadius: 999, background: "rgba(46,125,50,0.65)", border: "1px solid #7CFC8A", color: "#e8ffea", fontSize: 11, fontWeight: 700, animation: animSpeed !== "instant" ? "valPotToWinner 380ms ease-out" : "none" }}>
                                            🏆 Payout: +{fmtGp(tcpState.payout)} GP
                                        </span>
                                    ) : null}
                                </div>
                                <div style={{ display: "flex", justifyContent: "space-around", flexWrap: "wrap", gap: 16, margin: "12px 0" }}>
                                    <div>
                                        <div style={{ fontSize: 13, color: tcpState.winningSide === "dealer" ? "#ff8a80" : "#ffd966", marginBottom: 6 }}>
                                            Dealer {tcpState.dealerEval ? `(${tcpState.dealerEval.name})` : ""}
                                        </div>
                                        <div style={{ display: "flex", gap: 6 }}>
                                            {(tcpState.dealerHand || []).map((c: Card, i: number) => {
                                                const k = `d-${i}`;
                                                const anim = tcpAnims.get(k);
                                                return (
                                                    <CardView
                                                        key={`${k}-${anim?.seq ?? 0}`}
                                                        card={c}
                                                        anim={anim}
                                                        animMs={CARD_ANIM_MS[animSpeed]}
                                                        highlight={tcpState.winningSide === "dealer" && tcpWinSet.has(cardToken(c))}
                                                    />
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 13, color: tcpState.winningSide === "player" ? "#7CFC8A" : "#90caf9", marginBottom: 6 }}>
                                            Your Hand {tcpState.playerEval ? `(${tcpState.playerEval.name})` : ""}
                                        </div>
                                        <div style={{ display: "flex", gap: 6 }}>
                                            {(tcpState.playerHand || []).map((c: Card, i: number) => {
                                                const k = `p-${i}`;
                                                const anim = tcpAnims.get(k);
                                                return (
                                                    <CardView
                                                        key={`${k}-${anim?.seq ?? 0}`}
                                                        card={c}
                                                        anim={anim}
                                                        animMs={CARD_ANIM_MS[animSpeed]}
                                                        highlight={tcpState.winningSide === "player" && tcpWinSet.has(cardToken(c))}
                                                    />
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                                <div style={{ textAlign: "center", color: "#ffd966", fontWeight: 700, fontSize: 13 }}>{tcpState.message}</div>
                            </div>

                            {tcpState.phase !== "decision" ? (
                                <>
                                    {betSelector("Ante Bet")}
                                    <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8 }}>
                                        <span style={{ fontSize: 12, color: "#cbb790" }}>Optional Pair Plus (0 or 500K–1B):</span>
                                        <input value={pairPlusText} onChange={(e) => setPairPlusText(e.target.value)} style={{ width: 100, padding: "4px 8px", borderRadius: 6, border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700 }} />
                                    </div>
                                    <div style={{ marginTop: 12 }}>
                                        <button type="button" onClick={() => {
                                            const pp = pairPlusText.trim() === "0" || pairPlusText.trim() === "" ? 0 : (parseBetInput(pairPlusText) || 0);
                                            sendGamba({ action: "tcp_deal", ante: betAmount, pairPlus: pp });
                                        }} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>Deal Three Card Poker</button>
                                    </div>
                                </>
                            ) : (
                                <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
                                    <button type="button" onClick={() => sendGamba({ action: "tcp_play" })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>Play (+{fmtGp(tcpState.ante)} GP)</button>
                                    <button type="button" onClick={() => sendGamba({ action: "tcp_fold" })} style={btnStyle(true, "#c62828", "#8e0000", "#e57373")}>Fold</button>
                                </div>
                            )}
                        </div>
                    ) : null}

                    {/* HOUSE DICE 55x2 */}
                    {game === "dice" && diceState ? (
                        <div>
                            <div style={{
                                background: "radial-gradient(ellipse at center, #1f3a5c 0%, #101e30 100%)",
                                border: "2px solid #8a6d3b", borderRadius: 10, padding: 18, textAlign: "center",
                            }}>
                                <div
                                    key={diceRolling ? "rolling" : `rolled-${diceDisplayNum}`}
                                    style={{
                                        fontSize: 52, fontWeight: 900,
                                        color: diceRolling ? "#ffd966" : diceState.lastRoll ? (diceState.lastRoll.win ? "#66bb6a" : "#ef5350") : "#ffd966",
                                        animation: diceRolling ? "valDiceRoll 300ms ease-in-out infinite" : "none",
                                    }}
                                >
                                    {diceDisplayNum !== null ? diceDisplayNum : (diceState.lastRoll ? diceState.lastRoll.roll : "55+")}
                                </div>
                                <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 10, marginTop: 6 }}>
                                    <span style={{ fontSize: 14, color: "#ffd966" }}>
                                        {diceRolling ? "Rolling 1–100…" : diceState.message}
                                    </span>
                                    {diceRolling ? (
                                        <button type="button" onClick={skipDiceRoll} style={{ padding: "3px 9px", borderRadius: 6, border: "1px solid #ffd966", background: "#4e3914", color: "#fff3c4", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                                            Skip ⏭
                                        </button>
                                    ) : null}
                                </div>
                                {(diceState.history || []).length > 0 ? (
                                    <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap", marginTop: 12 }}>
                                        {diceState.history.slice(0, 10).map((h: any, i: number) => (
                                            <span key={i} style={{
                                                padding: "3px 7px", borderRadius: 5, fontSize: 12, fontWeight: 700,
                                                background: h.win ? "rgba(46,125,50,0.4)" : "rgba(198,40,40,0.35)",
                                                border: `1px solid ${h.win ? "#66bb6a" : "#ef5350"}`,
                                            }}>{h.roll}</span>
                                        ))}
                                    </div>
                                ) : null}
                            </div>
                            {betSelector("Dice Wager")}
                            <div style={{ marginTop: 12 }}>
                                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                                    <button type="button" disabled={diceRolling} onClick={() => sendGamba({ action: "dice_roll", bet: betAmount })} style={btnStyle(!diceRolling, "#b8860b", "#8b6508", "#d4af37")}>
                                        {diceRolling ? "Rolling…" : `Roll 55x2 (${fmtGp(betAmount)} GP)`}
                                    </button>
                                    <button type="button" onClick={() => sendGamba({ action: "fp_open" })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>
                                        ✿ Flower Poker (vs House)
                                    </button>
                                    <button type="button" onClick={() => sendGamba({ action: "board_open" })} style={btnStyle(true, "#1976d2", "#0d47a1", "#64b5f6")}>
                                        Open Challenge Board
                                    </button>
                                    <button type="button" onClick={() => sendGamba({ action: "spectate_open" })} style={btnStyle(true, "#4e4436", "#2e2820", "#8a6d3b")}>
                                        Live Spectate
                                    </button>
                                </div>
                            </div>
                        </div>
                    ) : null}

                    {/* FLOWER POKER VS HOUSE */}
                    {game === "flower_poker" && fpState ? (
                        <div>
                            <div style={{
                                background: "radial-gradient(ellipse at center, #1b4d2e 0%, #0d2b18 100%)",
                                border: "2px solid #8a6d3b", borderRadius: 10, padding: 16,
                            }}>
                                <div style={{ fontSize: 12, color: "#cbb790", marginBottom: 10 }}>
                                    Mithril Seeds in inventory: <b style={{ color: fpSeeds < 5 ? "#ff8a80" : "#ffd966" }}>{fpSeeds}</b> (5 required per round · Buy from Casino Cashier in Center Hall)
                                </div>
                                {fpState.lastRound ? (
                                    <FlowerRevealPanel
                                        rounds={Array.isArray(fpState.lastRound.rounds) && fpState.lastRound.rounds.length > 0 ? fpState.lastRound.rounds : [fpState.lastRound]}
                                        labelA="Your Flowers"
                                        labelB="House Flowers"
                                        lane={fpState.lastRound.lane}
                                        laneBusy={fpState.lastRound.laneBusy}
                                        roundsTruncated={fpState.lastRound.roundsTruncated}
                                        finalMessage={fpState.message}
                                        animSpeed={animSpeed}
                                        revealKey={`house-${fpRevealSeq}`}
                                    />
                                ) : (
                                    <div style={{ color: "#ffd966", fontWeight: 700, fontSize: 13 }}>{fpState.message}</div>
                                )}
                            </div>
                            {betSelector("Flower Poker Wager")}
                            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
                                <button type="button" onClick={() => sendGamba({ action: "fp_play", bet: betAmount })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>
                                    Plant 5 Flowers ({fmtGp(betAmount)} GP)
                                </button>
                                <button type="button" onClick={() => sendGamba({ action: "cashier_open" })} style={btnStyle(true, fpSeeds < 5 ? "#b8860b" : "#4e4436", fpSeeds < 5 ? "#8b6508" : "#2e2820", fpSeeds < 5 ? "#ffd966" : "#8a6d3b")}>
                                    🪙 Buy Mithril Seeds (Cashier)
                                </button>
                                <button type="button" onClick={() => sendGamba({ action: "dice_open" })} style={btnStyle(true, "#4e4436", "#2e2820", "#8a6d3b")}>
                                    🎲 House Dice (55x2)
                                </button>
                            </div>
                        </div>
                    ) : null}

                    {/* PVP CHALLENGE SETUP */}
                    {game === "challenge_setup" ? (
                        <div>
                            <div style={{ fontSize: 14, marginBottom: 10 }}>
                                Choose a game and wager to challenge <b style={{ color: "#ffd966" }}>{challengeTarget}</b> inside the Casino Challenge Zone:
                            </div>
                            <div style={{ display: "flex", gap: 10, marginBottom: 10 }}>
                                <button type="button" onClick={() => setChallengeGame("dice")} style={btnStyle(true, challengeGame === "dice" ? "#b8860b" : "#3a3022", challengeGame === "dice" ? "#8b6508" : "#241d14", "#ffd966")}>PvP Dice (High Roll)</button>
                                <button type="button" onClick={() => setChallengeGame("flower_poker")} style={btnStyle(true, challengeGame === "flower_poker" ? "#2e7d32" : "#3a3022", challengeGame === "flower_poker" ? "#1b5e20" : "#241d14", "#66bb6a")}>PvP Flower Poker</button>
                            </div>
                            {betSelector("PvP Stake (each player)")}
                            <div style={{ marginTop: 14, display: "flex", gap: 10 }}>
                                <button type="button" onClick={() => sendGamba({ action: "challenge_create", targetName: challengeTarget, game: challengeGame, bet: betAmount })} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>Send Challenge</button>
                                <button type="button" onClick={close} style={btnStyle(true, "#4e4436", "#2e2820", "#8a6d3b")}>Cancel</button>
                            </div>
                        </div>
                    ) : null}

                    {/* PVP CHALLENGE PENDING */}
                    {game === "challenge_pending" && challengeData ? (
                        <div>
                            <div style={{ fontSize: 15, marginBottom: 10 }}>
                                <b style={{ color: "#ffd966" }}>{challengeData.challengerName}</b> vs <b style={{ color: "#90caf9" }}>{challengeData.targetName}</b>
                            </div>
                            <div style={{ fontSize: 13, color: "#cbb790", marginBottom: 14 }}>
                                Game: <b>{challengeData.game === "dice" ? "PvP Dice (1–100)" : "PvP Flower Poker"}</b> · Stake: <b>{fmtGp(challengeData.bet)} GP each</b> (Pot: {fmtGp(challengeData.bet * 2)} GP, server escrowed)
                            </div>
                            <div style={{ display: "flex", gap: 10 }}>
                                {challengeRole === "target" ? (
                                    <button type="button" onClick={() => sendGamba({ action: "challenge_accept", challengeId: challengeData.id })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>Accept & Escrow Bet</button>
                                ) : (
                                    <span style={{ color: "#ffd966", fontSize: 13 }}>Waiting for {challengeData.targetName} to accept…</span>
                                )}
                                <button type="button" onClick={() => sendGamba({ action: "challenge_decline", challengeId: challengeData.id })} style={btnStyle(true, "#c62828", "#8e0000", "#e57373")}>Decline / Cancel</button>
                            </div>
                        </div>
                    ) : null}

                    {/* PVP CHALLENGE RESULT */}
                    {game === "challenge_result" && challengeData?.result ? (
                        <div style={{ padding: 12 }}>
                            <div style={{ fontSize: 20, color: "#ffd966", fontWeight: 700, marginBottom: 8, textAlign: "center" }}>
                                🏆 Winner: {challengeData.result.winnerName}
                            </div>
                            {challengeData.game === "flower_poker" && Array.isArray(challengeData.result.rounds) && challengeData.result.rounds.length > 0 ? (
                                <div style={{
                                    background: "radial-gradient(ellipse at center, #1b4d2e 0%, #0d2b18 100%)",
                                    border: "2px solid #8a6d3b", borderRadius: 10, padding: 14, marginBottom: 12,
                                }}>
                                    <FlowerRevealPanel
                                        rounds={challengeData.result.rounds}
                                        labelA={challengeData.challengerName || "Challenger"}
                                        labelB={challengeData.targetName || "Opponent"}
                                        lane={challengeData.result.lane}
                                        laneBusy={challengeData.result.laneBusy}
                                        roundsTruncated={challengeData.result.roundsTruncated}
                                        finalMessage={challengeData.result.message}
                                        animSpeed={animSpeed}
                                        revealKey={`pvp-${challengeData.id}`}
                                    />
                                </div>
                            ) : challengeData.game === "dice" && pvpDiceDisplay ? (
                                <div style={{ textAlign: "center", padding: 14, borderRadius: 8, background: "rgba(16,30,48,0.65)", border: "1px solid #8a6d3b", marginBottom: 12 }}>
                                    <div style={{ display: "flex", justifyContent: "space-around", alignItems: "center", gap: 16 }}>
                                        <div>
                                            <div style={{ fontSize: 12, color: "#90caf9" }}>{challengeData.challengerName}</div>
                                            <div style={{ fontSize: 40, fontWeight: 900, color: "#ffd966", animation: pvpDiceDisplay.rolling ? "valDiceRoll 300ms ease-in-out infinite" : "none" }}>{pvpDiceDisplay.a}</div>
                                        </div>
                                        <div style={{ fontSize: 18, color: "#cbb790", fontWeight: 800 }}>VS</div>
                                        <div>
                                            <div style={{ fontSize: 12, color: "#ffd966" }}>{challengeData.targetName}</div>
                                            <div style={{ fontSize: 40, fontWeight: 900, color: "#ffd966", animation: pvpDiceDisplay.rolling ? "valDiceRoll 300ms ease-in-out infinite" : "none" }}>{pvpDiceDisplay.b}</div>
                                        </div>
                                    </div>
                                    <div style={{ marginTop: 8, fontSize: 14, color: "#fff8e1" }}>
                                        {pvpDiceDisplay.rolling ? "Rolling PvP Dice…" : challengeData.result.message}
                                    </div>
                                    {pvpDiceDisplay.rolling ? (
                                        <button type="button" onClick={skipDiceRoll} style={{ marginTop: 8, padding: "4px 10px", borderRadius: 6, border: "1px solid #ffd966", background: "#4e3914", color: "#fff3c4", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                                            Skip ⏭
                                        </button>
                                    ) : null}
                                </div>
                            ) : (
                                <div style={{ fontSize: 14, marginBottom: 14, textAlign: "center" }}>{challengeData.result.message}</div>
                            )}
                            <div style={{ textAlign: "center" }}>
                                <button type="button" onClick={close} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>Close</button>
                            </div>
                        </div>
                    ) : null}

                    {/* OPEN CHALLENGE BOARD */}
                    {game === "challenge_board" ? (
                        <div>
                            <div style={{ padding: 12, borderRadius: 8, background: "rgba(0,0,0,0.32)", border: "1px solid #594526", marginBottom: 12 }}>
                                <div style={{ fontSize: 13, color: "#ffd966", fontWeight: 700, marginBottom: 6 }}>
                                    Post an Open PvP Challenge (0% Fee · Server-Escrowed)
                                </div>
                                {!boardInZone ? (
                                    <div style={{ fontSize: 12, color: "#ff8a80", marginBottom: 6 }}>
                                        Step into the front courtyard Challenge Zone to post or accept open challenges.
                                    </div>
                                ) : null}
                                <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                                    <button type="button" onClick={() => setBoardGame("dice")} style={btnStyle(true, boardGame === "dice" ? "#b8860b" : "#3a3022", boardGame === "dice" ? "#8b6508" : "#241d14", "#ffd966")}>PvP Dice (1–100)</button>
                                    <button type="button" onClick={() => setBoardGame("flower_poker")} style={btnStyle(true, boardGame === "flower_poker" ? "#2e7d32" : "#3a3022", boardGame === "flower_poker" ? "#1b5e20" : "#241d14", "#66bb6a")}>PvP Flower Poker (5 Seeds)</button>
                                </div>
                                {betSelector("Stake (each player)")}
                                <div style={{ marginTop: 10 }}>
                                    <button type="button" disabled={!boardInZone} onClick={() => sendGamba({ action: "board_post", game: boardGame, bet: betAmount })} style={btnStyle(boardInZone, "#2e7d32", "#1b5e20", "#4caf50")}>
                                        Post {boardGame === "dice" ? "Dice" : "Flower Poker"} Challenge ({fmtGp(betAmount)} GP)
                                    </button>
                                </div>
                            </div>

                            <div style={{ fontSize: 13, color: "#ffd966", fontWeight: 700, marginBottom: 6 }}>
                                Active Open Challenges ({boardListings.length})
                            </div>
                            {boardListings.length === 0 ? (
                                <div style={{ fontSize: 12, color: "#9c8c6c", padding: 10 }}>No open challenges right now. Post one above!</div>
                            ) : (
                                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                    {boardListings.map((item) => (
                                        <div key={item.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", borderRadius: 7, background: "rgba(0,0,0,0.35)", border: "1px solid #594526", flexWrap: "wrap", gap: 8 }}>
                                            <div>
                                                <b style={{ color: "#ffd966" }}>{item.posterName}</b> · {item.game === "dice" ? "🎲 PvP Dice" : "✿ PvP Flower Poker"} · Stake: <b>{fmtGp(item.bet)} GP</b> (Pot: {fmtGp(item.bet * 2)} GP)
                                            </div>
                                            <div style={{ display: "flex", gap: 6 }}>
                                                <button type="button" disabled={!boardInZone} onClick={() => sendGamba({ action: "board_accept", listingId: item.id })} style={btnStyle(boardInZone, "#2e7d32", "#1b5e20", "#4caf50")}>Accept</button>
                                                <button type="button" onClick={() => sendGamba({ action: "board_cancel", listingId: item.id })} style={btnStyle(true, "#c62828", "#8e0000", "#e57373")}>Cancel Mine</button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ) : null}

                    {/* BETTER CASINO CASHIER */}
                    {game === "cashier" ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
                                <div style={{ padding: 12, borderRadius: 8, background: "rgba(0,0,0,0.32)", border: "1px solid #594526" }}>
                                    <div style={{ color: "#ffd966", fontWeight: 700, marginBottom: 6 }}>Coins → Platinum Tokens (1,000 GP = 1 Token)</div>
                                    <div style={{ fontSize: 11, color: "#cbb790", marginBottom: 6 }}>Available Coins: <b>{fmtGp(balance.coins)} GP</b></div>
                                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                        <input value={cashierCoinsToPlatText} onChange={(e) => setCashierCoinsToPlatText(e.target.value)} placeholder="Tokens" style={{ flex: 1, padding: "6px 8px", borderRadius: 6, border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700 }} />
                                        <button type="button" onClick={() => sendGamba({ action: "cashier_coins_to_plat", tokens: Math.floor(Number(cashierCoinsToPlatText) || 0) })} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>Convert</button>
                                    </div>
                                </div>

                                <div style={{ padding: 12, borderRadius: 8, background: "rgba(0,0,0,0.32)", border: "1px solid #594526" }}>
                                    <div style={{ color: "#ffd966", fontWeight: 700, marginBottom: 6 }}>Platinum Tokens → Coins (1 Token = 1,000 GP)</div>
                                    <div style={{ fontSize: 11, color: "#cbb790", marginBottom: 6 }}>Available Tokens: <b>{balance.platinum.toLocaleString("en-US")}</b></div>
                                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                        <input value={cashierPlatToCoinsText} onChange={(e) => setCashierPlatToCoinsText(e.target.value)} placeholder="Tokens" style={{ flex: 1, padding: "6px 8px", borderRadius: 6, border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700 }} />
                                        <button type="button" onClick={() => sendGamba({ action: "cashier_plat_to_coins", tokens: Math.floor(Number(cashierPlatToCoinsText) || 0) })} style={btnStyle(true, "#1976d2", "#0d47a1", "#64b5f6")}>Convert</button>
                                    </div>
                                </div>

                                <div style={{ padding: 12, borderRadius: 8, background: "rgba(0,0,0,0.32)", border: "1px solid #594526" }}>
                                    <div style={{ color: "#ffd966", fontWeight: 700, marginBottom: 6 }}>Buy Mithril Seeds (1,000 GP each)</div>
                                    <div style={{ fontSize: 11, color: "#cbb790", marginBottom: 6 }}>In Inventory: <b>{cashierSeeds.toLocaleString("en-US")}</b> (max 10,000/purchase)</div>
                                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                        <input value={cashierSeedQtyText} onChange={(e) => setCashierSeedQtyText(e.target.value)} placeholder="Qty" style={{ flex: 1, padding: "6px 8px", borderRadius: 6, border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700 }} />
                                        <button type="button" onClick={() => sendGamba({ action: "cashier_buy_seeds", qty: Math.floor(Number(cashierSeedQtyText) || 0) })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>Buy Seeds</button>
                                    </div>
                                </div>

                                <div style={{ padding: 12, borderRadius: 8, background: "rgba(0,0,0,0.32)", border: "1px solid #594526" }}>
                                    <div style={{ color: "#ffd966", fontWeight: 700, marginBottom: 6 }}>Collect Pending GP</div>
                                    <div style={{ fontSize: 12, color: (balance.pendingGp || 0) > 0 ? "#7CFC8A" : "#9c8c6c", marginBottom: 8 }}>
                                        Pending Payouts: <b>{fmtGp(balance.pendingGp || 0)} GP</b>
                                    </div>
                                    <button type="button" disabled={!(balance.pendingGp && balance.pendingGp > 0)} onClick={() => sendGamba({ action: "cashier_claim_pending" })} style={btnStyle(Boolean(balance.pendingGp && balance.pendingGp > 0), "#2e7d32", "#1b5e20", "#4caf50")}>
                                        Collect Pending GP
                                    </button>
                                </div>
                            </div>
                        </div>
                    ) : null}

                    {/* LIVE SPECTATE FEED (Dice, Flower Poker & Hold'em — never reveals hidden cards) */}
                    {game === "spectate" ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                            {holdemState ? (
                                <div style={{ padding: 12, borderRadius: 8, background: "radial-gradient(ellipse at center, #145a32 0%, #0b3b20 100%)", border: "1px solid #8a6d3b" }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 8 }}>
                                        <b style={{ color: "#ffd966" }}>Live Hold&apos;em Table (Spectating)</b>
                                        <span>Pot: <b>{fmtGp(holdemState.pot)} GP</b> · Phase: <b>{String(holdemState.phase || "").toUpperCase()}</b></span>
                                    </div>
                                    <div style={{ display: "flex", gap: 6, justifyContent: "center", minHeight: 58, alignItems: "center" }}>
                                        {(holdemState.community || []).length === 0
                                            ? <span style={{ color: "#a5c4a8", fontSize: 12 }}>Waiting for flop…</span>
                                            : holdemState.community.map((c: Card, i: number) => <CardView key={i} card={c} small />)}
                                    </div>
                                    <div style={{ textAlign: "center", fontSize: 12, color: "#ffd966", marginTop: 6 }}>{holdemState.message}</div>
                                </div>
                            ) : null}
                            <div>
                                <div style={{ fontSize: 13, color: "#ffd966", fontWeight: 700, marginBottom: 6 }}>Live Arena Results (Dice, Flower Poker & Poker)</div>
                                {spectateFeed.length === 0 ? (
                                    <div style={{ fontSize: 12, color: "#9c8c6c" }}>Waiting for arena results…</div>
                                ) : (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 220, overflowY: "auto" }}>
                                        {spectateFeed.map((ev, i) => (
                                            <div key={i} style={{ padding: "6px 10px", borderRadius: 6, background: "rgba(0,0,0,0.32)", border: "1px solid rgba(255,217,102,0.18)", fontSize: 12 }}>
                                                <span style={{ color: "#b7a685" }}>[{new Date(ev.ts).toLocaleTimeString()}]</span>{" "}
                                                <b style={{ color: "#ffd966" }}>{ev.game}:</b> {ev.summary}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
