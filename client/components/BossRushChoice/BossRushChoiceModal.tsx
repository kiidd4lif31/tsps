import React, { useCallback, useEffect, useRef, useState } from "react";

import { subscribePluginMessages } from "../../network/serverConnection/domain/pluginMessages";
import { send } from "../../network/serverConnection/connection/send";

/**
 * Colosseum-style Boss Rush choice window.
 * Server: server/plugins/world/ValBossRush.plugin.js, plugin_message channel "val-boss-rush-choice".
 * Shows the three between-wave choices (2 upgrades + 1 challenge) as cards with icon, name and
 * description, a countdown for the 25s auto-pick, the wave, and group votes.
 */

export const BOSS_RUSH_CHOICE_CHANNEL = "val-boss-rush-choice";

export interface BossRushChoiceCard {
    option: number;
    id: string;
    kind: "upgrade" | "challenge";
    name: string;
    desc: string;
    icon: string;
    tokenReward?: number;
    votes?: number;
}

export interface BossRushChoicePayload {
    type: "open" | "update" | "close";
    offerId: number;
    wave?: number;
    nextWave?: number;
    hardMode?: boolean;
    timeoutMs?: number;
    remainingMs?: number;
    group?: boolean;
    partySize?: number;
    potText?: string;
    yourPick?: number;
    choices?: BossRushChoiceCard[];
    players?: Array<{ name: string; pick: number }>;
    reason?: string;
}

function sendChoiceAction(data: Record<string, unknown>): void {
    send({
        type: "plugin_message",
        payload: { channel: BOSS_RUSH_CHOICE_CHANNEL, data },
    });
}

const ICON_PATHS: Record<string, React.ReactNode> = {
    blood: (
        <path d="M16 3 C16 3 6 15 6 21 a10 10 0 0 0 20 0 C26 15 16 3 16 3 Z M12 21 a4 4 0 0 0 4 4" />
    ),
    boots: (
        <path d="M9 4 h7 v13 l7 4 v5 H6 v-6 l3 -3 Z M9 9 h7 M9 13 h7" />
    ),
    sword: (
        <path d="M25 4 L13 18 M22 4 h4 v4 M10 16 l6 6 M12 20 l-5 5 M8 22 l2 2" />
    ),
    shield: (
        <path d="M16 3 L27 7 v8 c0 7 -5 12 -11 14 C10 27 5 22 5 15 V7 Z M16 8 v16 M10 14 h12" />
    ),
    spec: (
        <path d="M18 3 L7 18 h8 l-2 11 12 -16 h-8 Z" />
    ),
    flame: (
        <path d="M16 3 c1 6 8 8 8 16 a8 8 0 0 1 -16 0 c0 -4 2 -6 4 -8 c0 3 1 4 3 5 c-1 -5 0 -9 1 -13 Z" />
    ),
    skull: (
        <path d="M16 4 a10 10 0 0 0 -10 10 c0 4 2 6 4 7 v5 h12 v-5 c2 -1 4 -3 4 -7 A10 10 0 0 0 16 4 Z M12 14 a2 2 0 1 0 0.1 0 M20 14 a2 2 0 1 0 0.1 0 M16 18 l-1.5 3 h3 Z" />
    ),
};

export function ChoiceIcon({ icon, challenge }: { icon: string; challenge: boolean }) {
    const stroke = challenge ? "#ff7a59" : "#ffd966";
    return (
        <svg
            viewBox="0 0 32 32"
            width="40"
            height="40"
            aria-hidden="true"
            style={{ display: "block" }}
        >
            <circle cx="16" cy="16" r="15" fill={challenge ? "#3a1410" : "#2a2114"} stroke={challenge ? "#a33a22" : "#8a6d3b"} strokeWidth="1.5" />
            <g fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                {ICON_PATHS[icon] ?? ICON_PATHS.sword}
            </g>
        </svg>
    );
}

const STYLE_ID = "val-boss-rush-choice-style";
const CSS = `
.vbrc-wrap {
  position: fixed; left: 0; right: 0; top: 0; bottom: 150px;
  z-index: 2505; pointer-events: none;
  display: flex; align-items: center; justify-content: center;
  padding: max(8px, env(safe-area-inset-top)) 8px 8px;
  font-family: "OSRS Bold", "Trebuchet MS", Verdana, Arial, sans-serif;
}
.vbrc-panel {
  pointer-events: auto;
  width: min(560px, 100%);
  max-height: 100%;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  background: linear-gradient(180deg, #4a3b28 0%, #3a2d1e 100%);
  border: 3px solid #1b140c;
  outline: 1px solid #6b5636;
  box-shadow: 0 10px 40px rgba(0,0,0,0.8), inset 0 0 0 1px #7a6442;
  color: #ff981f;
  box-sizing: border-box;
}
.vbrc-head {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  padding: 8px 12px 6px; border-bottom: 2px solid #2a2014;
  background: linear-gradient(180deg, #55432d 0%, #463722 100%);
}
.vbrc-title { color: #ff981f; font-size: 18px; text-shadow: 1px 1px 0 #000; }
.vbrc-wave { color: #ffff00; font-size: 14px; text-shadow: 1px 1px 0 #000; white-space: nowrap; }
.vbrc-sub { padding: 5px 12px 0; color: #e8dcc0; font-size: 13px; text-shadow: 1px 1px 0 #000; }
.vbrc-cards { display: flex; gap: 8px; padding: 8px 10px; }
.vbrc-cards > .vbrc-card { flex-shrink: 0; }
.vbrc-card {
  flex: 1 1 0; min-width: 0;
  display: flex; flex-direction: column; align-items: center; text-align: center;
  gap: 5px; padding: 8px 6px 9px;
  background: #3b2f20; border: 2px solid #1f170e; outline: 1px solid #6b5636;
  color: #e8dcc0; cursor: pointer; font: inherit;
  touch-action: manipulation; -webkit-tap-highlight-color: transparent;
  min-height: 150px;
}
.vbrc-card:hover, .vbrc-card:focus-visible { background: #4a3b28; outline-color: #c8a86a; }
.vbrc-card.challenge { background: #3a1f18; outline-color: #8e3a24; }
.vbrc-card.challenge:hover, .vbrc-card.challenge:focus-visible { background: #4a281e; outline-color: #d8603c; }
.vbrc-card.picked { border-color: #00ff00; outline-color: #00ff00; }
.vbrc-kind { font-size: 11px; letter-spacing: 0.5px; color: #9fe0a0; text-shadow: 1px 1px 0 #000; }
.vbrc-card.challenge .vbrc-kind { color: #ff6a4a; }
.vbrc-name { color: #ff981f; font-size: 15px; line-height: 1.15; text-shadow: 1px 1px 0 #000; }
.vbrc-card.challenge .vbrc-name { color: #ffb199; }
.vbrc-desc { font-size: 12.5px; line-height: 1.25; color: #e8dcc0; text-shadow: 1px 1px 0 #000; }
.vbrc-votes { margin-top: auto; font-size: 12px; color: #ffff00; text-shadow: 1px 1px 0 #000; }
.vbrc-foot { padding: 2px 12px 9px; display: flex; flex-direction: column; gap: 4px; }
.vbrc-timer-row { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #e8dcc0; text-shadow: 1px 1px 0 #000; }
.vbrc-bar { flex: 1; height: 8px; background: #1f170e; border: 1px solid #6b5636; }
.vbrc-bar > span { display: block; height: 100%; background: linear-gradient(180deg, #4fd14f, #1f8a1f); transition: width 0.25s linear; }
.vbrc-bar.low > span { background: linear-gradient(180deg, #ff5a3c, #a3200c); }
.vbrc-group { font-size: 12.5px; color: #e8dcc0; text-shadow: 1px 1px 0 #000; }
.vbrc-group b { color: #ffff00; font-weight: normal; }
.vbrc-hint { font-size: 11.5px; color: #b8a888; text-shadow: 1px 1px 0 #000; }
.vbrc-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.vbrc-cashout {
  background: #4b3818; border: 2px solid #1f170e; outline: 1px solid #9a7b3c;
  color: #ffe08a; font: inherit; font-size: 12.5px; padding: 4px 10px;
  cursor: pointer; text-shadow: 1px 1px 0 #000; white-space: nowrap;
}
.vbrc-cashout:hover, .vbrc-cashout:focus-visible { background: #5e471e; outline-color: #ffd966; }
@media (max-width: 560px), (max-height: 420px) {
  .vbrc-wrap { bottom: 110px; }
  .vbrc-cards { flex-direction: column; gap: 6px; }
  .vbrc-card { display: grid; grid-template-columns: auto 1fr auto; text-align: left; align-items: center; min-height: 56px; padding: 6px 8px; gap: 8px; }
  .vbrc-card .vbrc-text { align-items: flex-start !important; gap: 2px; flex: 1; min-width: 0; }
  .vbrc-votes { margin-top: 0; white-space: nowrap; }
  .vbrc-title { font-size: 16px; }
}
`;

function ensureStyle(): void {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = CSS;
    document.head.appendChild(el);
}

export function BossRushChoiceModal() {
    const [offer, setOffer] = useState<BossRushChoicePayload | null>(null);
    const [deadline, setDeadline] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    const offerRef = useRef<BossRushChoicePayload | null>(null);
    offerRef.current = offer;

    useEffect(() => {
        ensureStyle();
        const unsub = subscribePluginMessages((msg) => {
            if (msg.channel !== BOSS_RUSH_CHOICE_CHANNEL) return;
            const d = msg.data as unknown as BossRushChoicePayload;
            if (!d || typeof d !== "object") return;
            if (d.type === "close") {
                const current = offerRef.current;
                if (!current || !d.offerId || current.offerId === d.offerId) setOffer(null);
                return;
            }
            if ((d.type !== "open" && d.type !== "update") || !Array.isArray(d.choices) || d.choices.length === 0) return;
            if (d.type === "open") {
                const remaining = Math.max(0, Number(d.remainingMs ?? d.timeoutMs ?? 25000));
                setDeadline(Date.now() + remaining);
                setNow(Date.now());
                sendChoiceAction({ action: "ack", offerId: d.offerId });
            }
            setOffer(d);
        });
        return unsub;
    }, []);

    useEffect(() => {
        if (!offer) return;
        const id = window.setInterval(() => setNow(Date.now()), 250);
        return () => window.clearInterval(id);
    }, [offer]);

    const pick = useCallback((option: number) => {
        const current = offerRef.current;
        if (!current) return;
        sendChoiceAction({ action: "pick", offerId: current.offerId, option });
    }, []);

    const cashout = useCallback(() => {
        const current = offerRef.current;
        if (!current) return;
        sendChoiceAction({ action: "cashout", offerId: current.offerId });
    }, []);

    if (!offer || !offer.choices) return null;

    const timeoutMs = Math.max(1, Number(offer.timeoutMs ?? 25000));
    const remainingMs = Math.max(0, deadline - now);
    const seconds = Math.ceil(remainingMs / 1000);
    const fraction = Math.max(0, Math.min(1, remainingMs / timeoutMs));
    const group = Boolean(offer.group);
    const yourPick = Number(offer.yourPick ?? 0);

    return (
        <div className="vbrc-wrap" data-testid="boss-rush-choice">
            <div className="vbrc-panel" role="dialog" aria-label="Boss Rush: choose an upgrade or challenge">
                <div className="vbrc-head">
                    <span className="vbrc-title">Choose an Upgrade or Challenge</span>
                    <span className="vbrc-wave">
                        Wave {offer.wave ?? "?"} cleared{offer.hardMode ? " (Hard)" : ""}
                    </span>
                </div>
                <div className="vbrc-sub">
                    Your choice applies from Wave {offer.nextWave ?? "?"}. Challenges make the next boss harder for bonus Boss Tokens.
                </div>
                <div className="vbrc-cards">
                    {offer.choices.map((c) => {
                        const challenge = c.kind === "challenge";
                        const picked = yourPick === c.option;
                        return (
                            <div
                                key={c.option}
                                role="button"
                                tabIndex={0}
                                className={"vbrc-card" + (challenge ? " challenge" : "") + (picked ? " picked" : "")}
                                data-option={c.option}
                                data-kind={c.kind}
                                aria-pressed={picked}
                                onClick={() => pick(c.option)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        pick(c.option);
                                    }
                                }}
                            >
                                <ChoiceIcon icon={c.icon} challenge={challenge} />
                                <span className="vbrc-text" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, minWidth: 0 }}>
                                    <span className="vbrc-kind">{challenge ? "CHALLENGE" : "UPGRADE"} · {c.option}</span>
                                    <span className="vbrc-name" style={{ display: "block" }}>{c.name}</span>
                                    <span className="vbrc-desc" style={{ display: "block" }}>{c.desc}</span>
                                </span>
                                {group ? (
                                    <span className="vbrc-votes">{c.votes ?? 0} vote{(c.votes ?? 0) === 1 ? "" : "s"}</span>
                                ) : null}
                            </div>
                        );
                    })}
                </div>
                <div className="vbrc-foot">
                    <div className="vbrc-timer-row">
                        <span>Auto-pick in {seconds}s</span>
                        <span className={"vbrc-bar" + (seconds <= 5 ? " low" : "")}>
                            <span style={{ width: (fraction * 100).toFixed(1) + "%" }} />
                        </span>
                    </div>
                    {group && offer.players ? (
                        <div className="vbrc-group">
                            Party:{" "}
                            {offer.players.map((p, i) => (
                                <span key={p.name + i}>
                                    {i > 0 ? ", " : ""}
                                    {p.name} <b>{p.pick > 0 ? "picked " + p.pick : "choosing..."}</b>
                                </span>
                            ))}
                            {yourPick > 0 ? " — waiting for your party." : ""}
                        </div>
                    ) : null}
                    <div className="vbrc-actions">
                        <div className="vbrc-hint">
                            {group
                                ? "Tap a card, or use ::bossrush pick 1|2|3. Leading option wins on timeout."
                                : "Tap a card to immediately start Wave " + (offer.nextWave ?? "?") + ", or Cash out 100%."}
                        </div>
                        <button
                            type="button"
                            className="vbrc-cashout"
                            data-testid="boss-rush-cashout"
                            onClick={cashout}
                        >
                            Cash out 100%{offer.potText ? " (" + offer.potText + ")" : ""}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
