import React, { useCallback, useEffect, useState } from "react";

import { subscribePluginMessages } from "../../network/serverConnection/domain/pluginMessages";
import { send } from "../../network/serverConnection/connection/send";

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
    | "threecard"
    | "dice"
    | "flower_poker"
    | "challenge_setup"
    | "challenge_pending"
    | "challenge_result"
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

function CardView({ card, small = false }: { card: Card; small?: boolean }) {
    const hidden = card.rank === "?";
    const { symbol, isRed } = suitInfo(card.suit);
    const w = small ? 38 : 58;
    const h = small ? 54 : 84;
    if (hidden) {
        return (
            <div style={{
                width: w, height: h, borderRadius: 6,
                background: "linear-gradient(135deg, #5c1919 0%, #2e0a0a 100%)",
                border: "2px solid #d4af37",
                display: "flex", alignItems: "center", justifyContent: "center",
                color: "#d4af37", fontSize: small ? 16 : 22, fontWeight: 700,
            }}>✦</div>
        );
    }
    return (
        <div style={{
            width: w, height: h, borderRadius: 6,
            background: "linear-gradient(180deg, #fffdf7 0%, #f1e8d6 100%)",
            border: "2px solid #c9b58a",
            display: "flex", flexDirection: "column", justifyContent: "space-between",
            padding: small ? "2px 4px" : "4px 6px",
            color: isRed ? "#c62828" : "#1c1c1c", fontWeight: 700,
            fontSize: small ? 11 : 14,
        }}>
            <div>{card.rank}{symbol}</div>
            <div style={{ textAlign: "center", fontSize: small ? 15 : 22 }}>{symbol}</div>
            <div style={{ textAlign: "right" }}>{card.rank}{symbol}</div>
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
    const [tcpState, setTcpState] = useState<any>(null);
    const [diceState, setDiceState] = useState<any>(null);
    const [fpState, setFpState] = useState<any>(null);
    const [fpSeeds, setFpSeeds] = useState<number>(0);

    const [challengeTarget, setChallengeTarget] = useState<string>("");
    const [challengeGame, setChallengeGame] = useState<"dice" | "flower_poker">("dice");
    const [challengeData, setChallengeData] = useState<any>(null);
    const [challengeRole, setChallengeRole] = useState<"challenger" | "target">("challenger");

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
            if (typeof d.error === "string" && d.error.length > 0) setError(d.error);
            else setError(null);

            if (d.game === "holdem") {
                setGame("holdem");
                if (d.state) setHoldemState(d.state);
            } else if (d.game === "threecard") {
                setGame("threecard");
                if (d.state) setTcpState(d.state);
            } else if (d.game === "dice") {
                setGame("dice");
                if (d.state) setDiceState(d.state);
            } else if (d.game === "flower_poker") {
                setGame("flower_poker");
                if (typeof d.seeds === "number") setFpSeeds(d.seeds);
                if (d.state) setFpState(d.state);
            } else if (d.game === "challenge_setup") {
                setGame("challenge_setup");
                setChallengeTarget(String(d.targetName || ""));
            } else if (d.game === "challenge_pending") {
                setGame("challenge_pending");
                setChallengeData(d.challenge || null);
                setChallengeRole(d.role === "target" ? "target" : "challenger");
            } else if (d.game === "challenge_result") {
                setGame("challenge_result");
                setChallengeData(d.challenge || null);
            }
        });
        return unsub;
    }, []);

    if (!game) return null;

    const applyPreset = (val: number) => {
        setBetAmount(val);
        setBetText(fmtGp(val).toLowerCase());
    };

    const titleMap: Record<string, string> = {
        holdem: "♠ Emir's Arena — Texas Hold'em PvP ♥",
        threecard: "♦ Emir's Arena — Three Card Poker ♣",
        dice: "🎲 Emir's Arena — House Dice (55x2)",
        flower_poker: "✿ Emir's Arena — Flower Poker",
        challenge_setup: `⚔ Challenge ${challengeTarget}`,
        challenge_pending: "⚔ PvP Casino Challenge",
        challenge_result: "⚔ Challenge Result",
    };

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
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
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

                {error ? (
                    <div style={{
                        margin: "12px 18px 0", padding: "8px 12px", borderRadius: 6,
                        background: "rgba(180,35,35,0.25)", border: "1px solid #d34a4a", color: "#ffb4b4", fontSize: 13,
                    }}>{error}</div>
                ) : null}

                <div style={{ padding: 18 }}>
                    {/* HOLD'EM PVP */}
                    {game === "holdem" && holdemState ? (
                        <div>
                            <div style={{
                                background: "radial-gradient(ellipse at center, #145a32 0%, #0b3b20 100%)",
                                border: "2px solid #8a6d3b", borderRadius: 10, padding: 14,
                            }}>
                                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 10 }}>
                                    <span>Blinds: <b>{fmtGp(holdemState.smallBlind)} / {fmtGp(holdemState.bigBlind)}</b></span>
                                    <span style={{ color: "#ffd966", fontWeight: 700 }}>Pot: {fmtGp(holdemState.pot)} GP</span>
                                    <span>Phase: <b>{String(holdemState.phase || "").toUpperCase()}</b></span>
                                </div>
                                <div style={{ display: "flex", justifyContent: "center", gap: 8, minHeight: 88, alignItems: "center", marginBottom: 12 }}>
                                    {(holdemState.community || []).length === 0
                                        ? <span style={{ color: "#a5c4a8", fontSize: 13 }}>Community cards will appear here</span>
                                        : holdemState.community.map((c: Card, i: number) => <CardView key={i} card={c} />)}
                                </div>
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                                    {(holdemState.seats || []).map((s: any) => (
                                        <div key={s.index} style={{
                                            padding: 8, borderRadius: 8,
                                            border: s.active ? "2px solid #ffd966" : s.isYou ? "2px solid #64b5f6" : "1px solid #594526",
                                            background: s.occupied ? "rgba(0,0,0,0.35)" : "rgba(0,0,0,0.18)",
                                            minHeight: 92,
                                        }}>
                                            {!s.occupied ? (
                                                <div style={{ textAlign: "center", color: "#8a7a5a", fontSize: 12, paddingTop: 18 }}>
                                                    Seat {s.index + 1} (Empty)
                                                </div>
                                            ) : (
                                                <>
                                                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                                                        <b style={{ color: s.isYou ? "#90caf9" : "#ffd966" }}>
                                                            {s.name}{s.isDealer ? " [D]" : ""}{s.isSb ? " [SB]" : ""}{s.isBb ? " [BB]" : ""}
                                                        </b>
                                                        <span>{fmtGp(s.stack)}</span>
                                                    </div>
                                                    <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
                                                        {(s.holeCards || []).map((c: Card, ci: number) => <CardView key={ci} card={c} small />)}
                                                    </div>
                                                    <div style={{ fontSize: 11, color: s.folded ? "#e57373" : "#cbb790", marginTop: 4 }}>
                                                        {s.lastAction || (s.folded ? "Folded" : "")} {s.streetBet > 0 ? `· Bet ${fmtGp(s.streetBet)}` : ""}
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    ))}
                                </div>
                                <div style={{ marginTop: 10, fontSize: 13, color: "#ffd966", textAlign: "center" }}>{holdemState.message}</div>
                            </div>

                            {!holdemState.you?.seated ? betSelector("Buy-In Stack") : null}

                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
                                {!holdemState.you?.seated ? (
                                    <button type="button" disabled={!holdemState.you?.canJoin} onClick={() => sendGamba({ action: "he_join", buyIn: betAmount })} style={btnStyle(!!holdemState.you?.canJoin, "#b8860b", "#8b6508", "#d4af37")}>
                                        Sit & Buy In ({fmtGp(betAmount)})
                                    </button>
                                ) : (
                                    <>
                                        {holdemState.you?.canDeal ? (
                                            <button type="button" onClick={() => sendGamba({ action: "he_deal" })} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>Deal Hand</button>
                                        ) : null}
                                        {holdemState.you?.myTurn ? (
                                            <>
                                                <button type="button" onClick={() => sendGamba({ action: "he_fold" })} style={btnStyle(true, "#c62828", "#8e0000", "#e57373")}>Fold</button>
                                                {holdemState.you.canCheck ? (
                                                    <button type="button" onClick={() => sendGamba({ action: "he_check" })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>Check</button>
                                                ) : (
                                                    <button type="button" onClick={() => sendGamba({ action: "he_call" })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>Call ({fmtGp(holdemState.you.toCall)})</button>
                                                )}
                                                <input value={raiseText} onChange={(e) => setRaiseText(e.target.value)} onBlur={() => {
                                                        const v = parseBetInput(raiseText);
                                                        if (v !== null) setRaiseText(fmtGp(Math.min(MAX_BET, Math.max(MIN_BET, v))).toLowerCase());
                                                    }} title="Raise-to amount: 500K – 1B GP (short-stack all-in under 500K: use All-In)" style={{ width: 90, padding: "6px 8px", borderRadius: 6, border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700 }} />
                                                <button type="button" disabled={!holdemState.you.canRaise} onClick={() => {
                                                    const val = parseBetInput(raiseText);
                                                    if (val) sendGamba({ action: "he_raise", amount: val });
                                                }} style={btnStyle(!!holdemState.you.canRaise, "#1976d2", "#0d47a1", "#64b5f6")}>Raise To</button>
                                                <button type="button" onClick={() => sendGamba({ action: "he_allin" })} style={btnStyle(true, "#8e24aa", "#4a148c", "#ce93d8")}>All-In</button>
                                            </>
                                        ) : null}
                                        <button type="button" onClick={() => sendGamba({ action: "he_leave" })} style={btnStyle(true, "#4e4436", "#2e2820", "#8a6d3b")}>Cash Out & Leave</button>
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
                                <div style={{ display: "flex", justifyContent: "space-around", flexWrap: "wrap", gap: 16, margin: "12px 0" }}>
                                    <div>
                                        <div style={{ fontSize: 13, color: "#ffd966", marginBottom: 6 }}>Dealer {tcpState.dealerEval ? `(${tcpState.dealerEval.name})` : ""}</div>
                                        <div style={{ display: "flex", gap: 6 }}>
                                            {(tcpState.dealerHand || []).map((c: Card, i: number) => <CardView key={i} card={c} />)}
                                        </div>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 13, color: "#90caf9", marginBottom: 6 }}>Your Hand {tcpState.playerEval ? `(${tcpState.playerEval.name})` : ""}</div>
                                        <div style={{ display: "flex", gap: 6 }}>
                                            {(tcpState.playerHand || []).map((c: Card, i: number) => <CardView key={i} card={c} />)}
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
                                <div style={{ fontSize: 48, fontWeight: 900, color: diceState.lastRoll ? (diceState.lastRoll.win ? "#66bb6a" : "#ef5350") : "#ffd966" }}>
                                    {diceState.lastRoll ? diceState.lastRoll.roll : "55+"}
                                </div>
                                <div style={{ fontSize: 14, marginTop: 6, color: "#ffd966" }}>{diceState.message}</div>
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
                                <button type="button" onClick={() => sendGamba({ action: "dice_roll", bet: betAmount })} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>
                                    Roll 55x2 ({fmtGp(betAmount)} GP)
                                </button>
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
                                    Mithril Seeds in inventory: <b style={{ color: "#ffd966" }}>{fpSeeds}</b> (5 required per round · Buy from Casino Cashier in West Wing)
                                </div>
                                {fpState.lastRound ? (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 10 }}>
                                        <div>
                                            <div style={{ fontSize: 12, color: "#90caf9", marginBottom: 4 }}>Your Flowers: <b>{fpState.lastRound.playerHand?.name}</b></div>
                                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                                {(fpState.lastRound.playerHand?.flowers || []).map((f: any, i: number) => (
                                                    <span key={i} style={{ padding: "5px 10px", borderRadius: 6, background: f.color || "#444", color: f.id === "WHITE_FLOWERS" || f.id === "YELLOW_FLOWERS" ? "#111" : "#fff", fontWeight: 700, fontSize: 12 }}>{f.label}</span>
                                                ))}
                                            </div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: 12, color: "#ffd966", marginBottom: 4 }}>House Flowers: <b>{fpState.lastRound.houseHand?.name}</b></div>
                                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                                {(fpState.lastRound.houseHand?.flowers || []).map((f: any, i: number) => (
                                                    <span key={i} style={{ padding: "5px 10px", borderRadius: 6, background: f.color || "#444", color: f.id === "WHITE_FLOWERS" || f.id === "YELLOW_FLOWERS" ? "#111" : "#fff", fontWeight: 700, fontSize: 12 }}>{f.label}</span>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                ) : null}
                                <div style={{ color: "#ffd966", fontWeight: 700, fontSize: 13 }}>{fpState.message}</div>
                            </div>
                            {betSelector("Flower Poker Wager")}
                            <div style={{ marginTop: 12 }}>
                                <button type="button" onClick={() => sendGamba({ action: "fp_play", bet: betAmount })} style={btnStyle(true, "#2e7d32", "#1b5e20", "#4caf50")}>
                                    Plant 5 Flowers ({fmtGp(betAmount)} GP)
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
                        <div style={{ textAlign: "center", padding: 12 }}>
                            <div style={{ fontSize: 20, color: "#ffd966", fontWeight: 700, marginBottom: 8 }}>
                                Winner: {challengeData.result.winnerName}
                            </div>
                            <div style={{ fontSize: 14, marginBottom: 14 }}>{challengeData.result.message}</div>
                            <button type="button" onClick={close} style={btnStyle(true, "#b8860b", "#8b6508", "#d4af37")}>Close</button>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
