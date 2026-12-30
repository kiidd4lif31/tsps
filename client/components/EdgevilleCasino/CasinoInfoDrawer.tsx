import React, { useState } from "react";

export interface CasinoOddsRow {
    game: string;
    payouts: string;
    houseEdge: string;
}

export interface CasinoProfile {
    session: { rounds: number; wagered: number; returned: number; net: number };
    limits: {
        dailyLossLimitGp: number;
        dailyNetLossGp: number;
        pauseUntilMs: number;
        pauseMinutesLeft: number;
    };
    muted: boolean;
    isAdmin: boolean;
    odds: CasinoOddsRow[];
}

export interface CasinoHistoryPayload {
    scope: "self" | "admin";
    today?: string;
    dailyToday?: Record<string, { rounds: number; gpIn: number; gpOut: number; netHouse: number }>;
    rounds: Array<{
        ts: number;
        player: string;
        game: string;
        wager: number;
        payout: number;
        net: number;
        summary: string;
    }>;
}

function fmtGp(n: number): string {
    const sign = n < 0 ? "-" : "";
    const v = Math.floor(Math.abs(Number(n) || 0));
    if (v >= 1_000_000_000) return `${sign}${(v / 1_000_000_000).toFixed(v % 1_000_000_000 === 0 ? 0 : 2)}B`;
    if (v >= 1_000_000) return `${sign}${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 2)}M`;
    if (v >= 1_000) return `${sign}${(v / 1_000).toFixed(v % 1_000 === 0 ? 0 : 1)}K`;
    return `${sign}${v.toLocaleString("en-US")}`;
}

function parseGp(raw: string): number | null {
    const s = raw.trim().toLowerCase().replace(/[,_\s]/g, "");
    if (s === "0" || s === "off" || s === "") return 0;
    const m = /^(\d+(?:\.\d+)?)([kmb]?)$/.exec(s);
    if (!m) return null;
    const mult = m[2] === "b" ? 1e9 : m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1;
    const val = Math.floor(Number(m[1]) * mult + 1e-6);
    if (!Number.isSafeInteger(val) || val < 0) return null;
    return val;
}

export function CasinoInfoDrawer({
    profile,
    history,
    onRequestHistory,
    onSetLossLimit,
    onSetPause,
    onClose,
}: {
    profile: CasinoProfile | null;
    history: CasinoHistoryPayload | null;
    onRequestHistory: (scope: "self" | "admin") => void;
    onSetLossLimit: (limitGp: number) => void;
    onSetPause: (minutes: number) => void;
    onClose: () => void;
}) {
    const [tab, setTab] = useState<"session" | "odds" | "history" | "admin">("session");
    const [limitText, setLimitText] = useState<string>(
        profile?.limits?.dailyLossLimitGp ? fmtGp(profile.limits.dailyLossLimitGp).toLowerCase() : "0",
    );

    const openTab = (next: "session" | "odds" | "history" | "admin") => {
        setTab(next);
        if (next === "history") onRequestHistory("self");
        if (next === "admin" && profile?.isAdmin) onRequestHistory("admin");
    };

    const sess = profile?.session || { rounds: 0, wagered: 0, returned: 0, net: 0 };
    const lim = profile?.limits || { dailyLossLimitGp: 0, dailyNetLossGp: 0, pauseUntilMs: 0, pauseMinutesLeft: 0 };

    const tabBtn = (active: boolean): React.CSSProperties => ({
        padding: "5px 10px",
        borderRadius: 6,
        border: `1px solid ${active ? "#ffd966" : "#594526"}`,
        background: active ? "#4e3914" : "#221a12",
        color: active ? "#fff3c4" : "#cbb790",
        fontSize: 12,
        fontWeight: 700,
        cursor: "pointer",
    });

    return (
        <div
            style={{
                margin: "10px 18px 0",
                padding: 12,
                borderRadius: 8,
                background: "rgba(18, 14, 9, 0.92)",
                border: "1px solid #8a6d3b",
                color: "#f4e6c8",
                fontSize: 12,
            }}
        >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button type="button" onClick={() => openTab("session")} style={tabBtn(tab === "session")}>Session & Limits</button>
                    <button type="button" onClick={() => openTab("odds")} style={tabBtn(tab === "odds")}>Odds & House Edge</button>
                    <button type="button" onClick={() => openTab("history")} style={tabBtn(tab === "history")}>My History</button>
                    {profile?.isAdmin ? (
                        <button type="button" onClick={() => openTab("admin")} style={tabBtn(tab === "admin")}>Admin Log & Daily GP</button>
                    ) : null}
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    style={{ padding: "3px 8px", borderRadius: 5, border: "1px solid #6b532c", background: "#2e2418", color: "#ffd966", cursor: "pointer", fontSize: 11, fontWeight: 700 }}
                >
                    Hide
                </button>
            </div>

            {tab === "session" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", padding: "8px 10px", borderRadius: 6, background: "rgba(0,0,0,0.35)" }}>
                        <span>Rounds: <b>{sess.rounds}</b></span>
                        <span>Wagered: <b>{fmtGp(sess.wagered)} GP</b></span>
                        <span>Returned: <b>{fmtGp(sess.returned)} GP</b></span>
                        <span>
                            Session Net:{" "}
                            <b style={{ color: sess.net >= 0 ? "#7CFC8A" : "#ff8a80" }}>
                                {sess.net >= 0 ? "+" : ""}{fmtGp(sess.net)} GP
                            </b>
                        </span>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                        <span style={{ color: "#cbb790" }}>
                            Daily Loss Limit (today&apos;s net loss: <b>{fmtGp(lim.dailyNetLossGp)} GP</b>):
                        </span>
                        <input
                            value={limitText}
                            onChange={(e) => setLimitText(e.target.value)}
                            placeholder="0 = off, e.g. 50m"
                            style={{ width: 110, padding: "4px 7px", borderRadius: 5, border: "1px solid #8a6d3b", background: "#140f0a", color: "#ffd966", fontWeight: 700 }}
                        />
                        <button
                            type="button"
                            onClick={() => {
                                const v = parseGp(limitText);
                                if (v !== null) onSetLossLimit(v);
                            }}
                            style={tabBtn(true)}
                        >
                            Save Limit
                        </button>
                        <button type="button" onClick={() => { setLimitText("0"); onSetLossLimit(0); }} style={tabBtn(false)}>
                            Turn Off
                        </button>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                        <span style={{ color: "#cbb790" }}>
                            Self-Pause {lim.pauseMinutesLeft > 0 ? <b style={{ color: "#ff8a80" }}>(Active: {lim.pauseMinutesLeft}m left)</b> : "(Inactive)"}:
                        </span>
                        {[
                            { label: "15m", mins: 15 },
                            { label: "1h", mins: 60 },
                            { label: "24h", mins: 1440 },
                        ].map((p) => (
                            <button key={p.mins} type="button" onClick={() => onSetPause(p.mins)} style={tabBtn(false)}>
                                Pause {p.label}
                            </button>
                        ))}
                    </div>
                </div>
            ) : null}

            {tab === "odds" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {(profile?.odds || []).map((row) => (
                        <div key={row.game} style={{ padding: "6px 8px", borderRadius: 6, background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,217,102,0.15)" }}>
                            <div style={{ color: "#ffd966", fontWeight: 700 }}>{row.game} — <span style={{ color: "#7CFC8A" }}>{row.houseEdge}</span></div>
                            <div style={{ color: "#d8c8a8", fontSize: 11, marginTop: 2 }}>{row.payouts}</div>
                        </div>
                    ))}
                </div>
            ) : null}

            {tab === "history" ? (
                <div style={{ maxHeight: 190, overflowY: "auto" }}>
                    {!history || history.scope !== "self" || history.rounds.length === 0 ? (
                        <div style={{ color: "#9c8c6c" }}>No saved rounds yet.</div>
                    ) : (
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                            <thead>
                                <tr style={{ color: "#ffd966", borderBottom: "1px solid #594526", textAlign: "left" }}>
                                    <th style={{ padding: "3px 4px" }}>Time</th>
                                    <th style={{ padding: "3px 4px" }}>Game</th>
                                    <th style={{ padding: "3px 4px" }}>Wager</th>
                                    <th style={{ padding: "3px 4px" }}>Net</th>
                                    <th style={{ padding: "3px 4px" }}>Result</th>
                                </tr>
                            </thead>
                            <tbody>
                                {history.rounds.map((r, idx) => (
                                    <tr key={idx} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                                        <td style={{ padding: "3px 4px", color: "#b7a685" }}>{new Date(r.ts).toLocaleTimeString()}</td>
                                        <td style={{ padding: "3px 4px" }}>{r.game}</td>
                                        <td style={{ padding: "3px 4px" }}>{fmtGp(r.wager)}</td>
                                        <td style={{ padding: "3px 4px", fontWeight: 700, color: r.net >= 0 ? "#7CFC8A" : "#ff8a80" }}>
                                            {r.net >= 0 ? "+" : ""}{fmtGp(r.net)}
                                        </td>
                                        <td style={{ padding: "3px 4px", color: "#d8c8a8" }}>{r.summary}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            ) : null}

            {tab === "admin" && profile?.isAdmin ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ color: "#ffd966", fontWeight: 700 }}>
                        Daily Per-Game GP In / Out ({history?.today || "Today"}) — 0% PvP Fee
                    </div>
                    {history?.dailyToday && Object.keys(history.dailyToday).length > 0 ? (
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                            <thead>
                                <tr style={{ color: "#ffd966", borderBottom: "1px solid #594526", textAlign: "left" }}>
                                    <th style={{ padding: "3px 4px" }}>Game</th>
                                    <th style={{ padding: "3px 4px" }}>Rounds</th>
                                    <th style={{ padding: "3px 4px" }}>GP In</th>
                                    <th style={{ padding: "3px 4px" }}>GP Out</th>
                                    <th style={{ padding: "3px 4px" }}>House Net</th>
                                </tr>
                            </thead>
                            <tbody>
                                {Object.entries(history.dailyToday).map(([g, d]) => (
                                    <tr key={g} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                                        <td style={{ padding: "3px 4px" }}>{g}</td>
                                        <td style={{ padding: "3px 4px" }}>{d.rounds}</td>
                                        <td style={{ padding: "3px 4px" }}>{fmtGp(d.gpIn)}</td>
                                        <td style={{ padding: "3px 4px" }}>{fmtGp(d.gpOut)}</td>
                                        <td style={{ padding: "3px 4px", fontWeight: 700, color: d.netHouse >= 0 ? "#7CFC8A" : "#ff8a80" }}>
                                            {d.netHouse >= 0 ? "+" : ""}{fmtGp(d.netHouse)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <div style={{ color: "#9c8c6c" }}>No rounds recorded today yet.</div>
                    )}
                    <div style={{ maxHeight: 140, overflowY: "auto" }}>
                        {(history?.rounds || []).slice(0, 30).map((r, i) => (
                            <div key={i} style={{ fontSize: 11, color: "#d8c8a8", borderBottom: "1px solid rgba(255,255,255,0.05)", padding: "2px 0" }}>
                                [{new Date(r.ts).toLocaleTimeString()}] <b>{r.player}</b> · {r.game} · Wager {fmtGp(r.wager)} · Net{" "}
                                <span style={{ color: r.net >= 0 ? "#7CFC8A" : "#ff8a80" }}>{r.net >= 0 ? "+" : ""}{fmtGp(r.net)}</span> · {r.summary}
                            </div>
                        ))}
                    </div>
                </div>
            ) : null}
        </div>
    );
}
