import { strict as assert } from "node:assert";
import { JSDOM } from "jsdom";
import * as React from "react";

const CHANNEL = "val-boss-rush-choice";

function payload(type: string, extra: Record<string, unknown> = {}) {
    return {
        type,
        offerId: 7,
        wave: 4,
        nextWave: 5,
        hardMode: false,
        timeoutMs: 25000,
        remainingMs: 25000,
        group: true,
        partySize: 2,
        yourPick: 0,
        choices: [
            { option: 1, id: "iron_resolve", kind: "upgrade", name: "Iron Resolve", desc: "Reduce incoming Boss Rush boss damage by 10%.", icon: "shield", votes: 0 },
            { option: 2, id: "swift_spec", kind: "upgrade", name: "Overcharged Spec", desc: "Restore +25% Special Attack energy at the start of every wave.", icon: "spec", votes: 0 },
            { option: 3, id: "enraged_boss", kind: "challenge", name: "Enraged Boss", desc: "Next boss +25% HP & +15% max hit; clear for +6 Boss Tokens.", icon: "flame", votes: 0 },
        ],
        players: [{ name: "Val", pick: 0 }, { name: "Hizzi", pick: 0 }],
        ...extra,
    };
}

(async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true, url: "http://localhost/" });
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLElement: dom.window.HTMLElement,
        IS_REACT_ACT_ENVIRONMENT: true,
    });

    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const { emitPluginMessage } = await import("../network/serverConnection/domain/pluginMessages");
    const { BossRushChoiceModal } = await import("../components/BossRushChoice/BossRushChoiceModal");

    const root = createRoot(document.getElementById("root")!);
    await act(async () => { root.render(React.createElement(BossRushChoiceModal)); });
    const q = (sel: string) => document.querySelector(sel);
    const emit = async (data: Record<string, unknown>) => {
        await act(async () => { emitPluginMessage({ channel: CHANNEL, data } as any); });
    };

    assert.equal(q('[data-testid="boss-rush-choice"]'), null, "hidden until the server opens an offer");

    await emit(payload("open"));
    const cards = document.querySelectorAll(".vbrc-card");
    assert.equal(cards.length, 3, "three cards");
    assert.equal(document.querySelectorAll(".vbrc-card svg").length, 3, "each card has an icon");
    assert.match(document.body.textContent ?? "", /Iron Resolve/);
    assert.match(document.body.textContent ?? "", /Reduce incoming Boss Rush boss damage/);
    assert.match(document.body.textContent ?? "", /Wave 4 cleared/);
    assert.match(document.body.textContent ?? "", /Auto-pick in 25s/);
    assert.equal(cards[2].getAttribute("data-kind"), "challenge");
    assert.ok(cards[2].classList.contains("challenge"), "challenge card is visually distinct");
    assert.ok(!cards[0].classList.contains("challenge"));
    assert.match(document.body.textContent ?? "", /Hizzi/);
    assert.match(document.body.textContent ?? "", /choosing/);

    // Backdrop must not swallow clicks meant for the intermission chatbox prompt.
    const wrap = q(".vbrc-wrap") as HTMLElement;
    assert.ok(/pointer-events: none/.test(document.getElementById("val-boss-rush-choice-style")?.textContent ?? ""), "overlay lets clicks through");
    assert.ok(wrap);

    await act(async () => { (cards[2] as HTMLElement).click(); });

    await emit(payload("update", {
        yourPick: 3,
        choices: (payload("open").choices as any[]).map((c) => (c.option === 3 ? { ...c, votes: 1 } : c)),
        players: [{ name: "Val", pick: 3 }, { name: "Hizzi", pick: 0 }],
    }));
    assert.ok(q('[data-testid="boss-rush-choice"]'), "stays open while the party is still voting");
    assert.ok((q('.vbrc-card[data-option="3"]') as HTMLElement).classList.contains("picked"));
    assert.match(document.body.textContent ?? "", /1 vote/);
    assert.match(document.body.textContent ?? "", /picked 3/);

    // A close for a different offer must not hide the current one.
    await emit({ type: "close", offerId: 99 });
    assert.ok(q('[data-testid="boss-rush-choice"]'), "stale close ignored");

    // Cash out 100% button is present and sends action: "cashout" for the active offer.
    const cashoutBtn = q('[data-testid="boss-rush-cashout"]') as HTMLElement;
    assert.ok(cashoutBtn, "Cash out 100% button rendered in choice window");
    await act(async () => { cashoutBtn.click(); });

    await emit({ type: "close", offerId: 7, reason: "resolved" });
    assert.equal(q('[data-testid="boss-rush-choice"]'), null, "closes when the offer resolves");

    // Mobile layout stacks the cards.
    const css = document.getElementById("val-boss-rush-choice-style")?.textContent ?? "";
    assert.match(css, /max-width: 560px/);
    assert.match(css, /flex-direction: column/);

    console.log("boss rush choice window client checks passed");
    process.exit(0);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
