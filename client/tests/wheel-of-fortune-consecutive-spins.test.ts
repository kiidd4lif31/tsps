import { strict as assert } from "node:assert";
import { JSDOM } from "jsdom";
import * as React from "react";

// MAR-184: after a spin lands, Spin Now must become usable again without closing (X) the wheel,
// so players can spin back-to-back. The finish timer used to be cancelled as soon as the spin started.
const CHANNEL = "val-wheel-of-fortune";

function lineup(seed: number) {
    const tiers = ["common", "common", "common", "common", "common", "uncommon", "uncommon", "uncommon", "uncommon", "rare", "rare", "mega_rare"];
    return tiers.map((tier, i) => ({
        id: "p" + seed + "_" + i,
        tier,
        itemId: 995,
        unnotedId: 995,
        amount: 1_000_000,
        name: "Prize " + seed + "-" + i,
        shortName: "P" + seed + "-" + i,
        noted: false,
        isCoins: true,
    }));
}

function baseState(spinsAvailable: number) {
    return {
        channel: CHANNEL,
        timezone: "America/New_York",
        day: "2026-12-23",
        minTotalLevel: 1200,
        totalLevel: 1971,
        eligible: true,
        freeSpins: 0,
        paidSpins: spinsAvailable,
        spinsAvailable,
        paidBoughtToday: 3,
        paidRemainingToday: 4,
        maxPaidPerDay: 7,
        paidSpinCost: 10_000_000,
        totalSpins: 1,
        pendingCount: 0,
        balance: { inventory: 23_724_038, bank: 0, total: 23_724_038 },
        odds: [],
    };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true });
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLElement: dom.window.HTMLElement,
        IS_REACT_ACT_ENVIRONMENT: true,
    });
    if (typeof (globalThis as any).requestAnimationFrame !== "function") {
        (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
    }

    const { createRoot } = await import("react-dom/client");
    const { WheelOfFortuneModal } = await import("../components/WheelOfFortune/WheelOfFortuneModal");
    const { emitPluginMessage } = await import("../network/serverConnection/domain/pluginMessages");

    const root = createRoot(document.getElementById("root")!);
    await React.act(async () => root.render(React.createElement(WheelOfFortuneModal, { client: null })));

    const buttons = () => Array.from(document.querySelectorAll("button"));
    const spinButton = () => buttons().find((b) => /spin now|spinning/i.test(b.textContent ?? ""));
    const buyButton = () => buttons().find((b) => /add spins/i.test(b.textContent ?? ""));
    const wheelTransform = () => {
        const el = Array.from(document.querySelectorAll<HTMLElement>("div")).find((d) =>
            /rotate\(/.test(d.style.transform ?? ""),
        );
        return el?.style.transform ?? "";
    };
    const emit = async (data: Record<string, unknown>) => {
        await React.act(async () => {
            emitPluginMessage({ channel: CHANNEL, data } as any);
        });
    };

    await emit({ ...baseState(3), type: "open", lineup: lineup(0) });
    assert.ok(spinButton(), "wheel opened");
    assert.equal(spinButton()!.disabled, false, "Spin Now enabled before first spin");

    let previousRotation = 0;
    for (let spinNo = 1; spinNo <= 3; spinNo++) {
        const winningIndex = (spinNo * 5) % 12;
        await emit({
            ...baseState(3),
            type: "spin_result",
            lineup: lineup(spinNo),
            spin: {
                tier: "common",
                winningIndex,
                prize: lineup(spinNo)[winningIndex],
                lineup: lineup(spinNo),
                nextLineup: lineup(spinNo + 1),
                delivery: { delivered: true, destination: "inventory", platinumTokens: 0 },
                message: "Won prize " + spinNo + "!",
            },
        });
        assert.match(spinButton()!.textContent ?? "", /Spinning/, "spin " + spinNo + ": shows Spinning while animating");
        assert.equal(spinButton()!.disabled, true, "spin " + spinNo + ": Spin Now disabled while animating");
        assert.equal(buyButton()!.disabled, true, "spin " + spinNo + ": Add Spins disabled while animating");

        await sleep(4300);
        await React.act(async () => {});

        assert.match(spinButton()!.textContent ?? "", /Spin Now/, "spin " + spinNo + ": back to Spin Now after landing without closing");
        assert.equal(spinButton()!.disabled, false, "spin " + spinNo + ": Spin Now usable again for the next consecutive spin");
        assert.equal(buyButton()!.disabled, false, "spin " + spinNo + ": Add Spins usable again after landing");
        assert.ok((document.body.textContent ?? "").includes("Won prize " + spinNo + "!"), "spin " + spinNo + ": win banner shown");

        const match = /rotate\(([-\d.]+)deg\)/.exec(wheelTransform());
        assert.ok(match, "spin " + spinNo + ": wheel has a rotation");
        const rot = Number(match![1]);
        assert.ok(rot >= previousRotation + 5 * 360, "spin " + spinNo + ": wheel rotated forward at least 5 turns (" + previousRotation + " -> " + rot + ")");
        const landedMod = ((rot % 360) + 360) % 360;
        const expectedMod = (360 - ((winningIndex * 30) % 360)) % 360;
        assert.ok(Math.abs(landedMod - expectedMod) < 0.001, "spin " + spinNo + ": landed on winning wedge " + winningIndex);
        previousRotation = rot;
    }

    await React.act(async () => root.unmount());
    console.log("Wheel of Fortune consecutive spins passed");
    process.exit(0);
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
