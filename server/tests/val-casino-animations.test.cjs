"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();
const { Location } = require("../dist/game/model/Location");

const SERVER_ROOT = path.resolve(__dirname, "..");
const Gamba = require(path.join(SERVER_ROOT, "plugins/world/ValGambaArena.plugin.js"));
const DiceAndFlowerEngine = require(path.join(SERVER_ROOT, "plugins/world/gamba/DiceAndFlowerEngine.js"));
const PokerEngine = require(path.join(SERVER_ROOT, "plugins/world/gamba/PokerEngine.js"));
const Currency = require(path.join(SERVER_ROOT, "plugins/world/gamba/CasinoCurrency.js"));

function makeFakePlayer(name, coins = 100_000_000, seeds = 50) {
    const items = new Map();
    if (coins > 0) items.set(Currency.COINS, coins);
    if (seeds > 0) items.set(DiceAndFlowerEngine.MITHRIL_SEEDS_ID, seeds);
    const attrs = new Map();
    const messages = [];
    const anims = [];
    const loc = new Location(3366, 3262, 0);

    const inv = {
        getAmount: (id) => items.get(id) || 0,
        getFreeSlots: () => 20,
        adds: (id, amt) => {
            items.set(id, (items.get(id) || 0) + amt);
        },
        delete: (id, amt) => {
            const cur = items.get(id) || 0;
            assert.ok(cur >= amt, `Underflow deleting ${amt} of item ${id} (had ${cur})`);
            const next = cur - amt;
            if (next === 0) items.delete(id);
            else items.set(id, next);
        },
    };
    const bank = {
        getAmount: () => 0,
        contains: () => false,
        getFreeSlots: () => 100,
        adds: () => {},
    };

    return {
        getUsername: () => name,
        getName: () => name,
        getInventory: () => inv,
        getBank: () => bank,
        getBanks: () => [bank],
        getAttribute: (k) => attrs.get(k),
        setAttribute: (k, v) => attrs.set(k, v),
        getLocation: () => loc,
        sendMessage: (m) => messages.push(String(m)),
        performAnimation: (anim) => anims.push(typeof anim === "object" && anim ? anim.id : anim),
        isOnline: () => true,
        anims,
        messages,
        _items: items,
    };
}

function makeFakeWorld() {
    const spawned = [];
    const despawned = [];
    return {
        spawned,
        despawned,
        spawnTemporaryObject(id, x, y, z, type, rot) {
            const obj = { id, x, y, z, type, rot };
            spawned.push(obj);
            return obj;
        },
        despawnTemporaryObject(obj) {
            despawned.push(obj);
        },
    };
}

test("FLOWER_LANES: 4 non-overlapping lanes inside CHALLENGE_ZONE, clear of entrance & Wheel (3367, 3265)", () => {
    const lanes = DiceAndFlowerEngine.FLOWER_LANES;
    assert.equal(lanes.length, 4);
    const zone = Gamba._test.CHALLENGE_ZONE;
    const seen = new Set();

    for (const lane of lanes) {
        for (let i = 0; i < 5; i++) {
            const ax = lane.rowA.x + i * lane.dx;
            const ay = lane.rowA.y + i * lane.dy;
            const bx = lane.rowB.x + i * lane.dx;
            const by = lane.rowB.y + i * lane.dy;
            for (const [x, y] of [[ax, ay], [bx, by]]) {
                assert.ok(x >= zone.minX && x <= zone.maxX && y >= zone.minY && y <= zone.maxY,
                    `lane ${lane.id} tile (${x},${y}) outside CHALLENGE_ZONE`);
                assert.ok(!(x === 3367 && y === 3265), `lane ${lane.id} overlaps Wheel of Fortune`);
                assert.ok(!(x >= 3366 && x <= 3368), `lane ${lane.id} tile (${x},${y}) blocks central walkway/entrance`);
                assert.ok(x >= 3362 && x <= 3372, `lane ${lane.id} tile (${x},${y}) is on an inner wing wall or outside the courtyard`);
                assert.ok(y >= 3266 && y <= 3270, `lane ${lane.id} tile (${x},${y}) is not in the courtyard south of the entrance wall`);
                const key = `${x},${y}`;
                assert.ok(!seen.has(key), `duplicate lane tile ${key}`);
                seen.add(key);
            }
        }
    }
    assert.equal(seen.size, 40);
});

test("capFlowerRounds: keeps <= 4 rounds intact and caps > 4 keeping first 3 ties + final round", () => {
    const short = [
        { round: 1, tie: true },
        { round: 2, tie: false },
    ];
    const rShort = DiceAndFlowerEngine.capFlowerRounds(short);
    assert.equal(rShort.truncated, false);
    assert.equal(rShort.rounds.length, 2);

    const many = [
        { round: 1, tie: true },
        { round: 2, tie: true },
        { round: 3, tie: true },
        { round: 4, tie: true },
        { round: 5, tie: true },
        { round: 6, tie: false },
    ];
    const rMany = DiceAndFlowerEngine.capFlowerRounds(many);
    assert.equal(rMany.truncated, true);
    assert.equal(rMany.rounds.length, DiceAndFlowerEngine.MAX_CLIENT_FLOWER_ROUNDS);
    assert.deepEqual(rMany.rounds.map((r) => r.round), [1, 2, 3, 6]);
});

test("House Flower Poker: settles immediately, plays anim 827, assigns dedicated lanes, handles all-4-busy", () => {
    const world = makeFakeWorld();
    DiceAndFlowerEngine.resetAllDiceAndFlowers(world);

    for (let i = 0; i < 4; i++) {
        const p = makeFakePlayer(`fpPlayer${i}`, 50_000_000, 30);
        const out = DiceAndFlowerEngine.playHouseFlowerPoker(p, 1_000_000, { core: world });
        assert.equal(out.ok, true, `unexpected error: ${out.error}`);
        const res = out.result;
        assert.equal(res.laneBusy, false);
        assert.ok(res.lane && res.lane.id === i + 1, `expected lane ${i + 1}, got ${res.lane?.id}`);
        assert.equal(res.plantAnimationId, 827);
        assert.ok(p.anims.includes(827), "should trigger planting animation 827");
        assert.ok(Array.isArray(res.rounds) && res.rounds.length >= 1 && res.rounds.length <= 4);
        const coinsAfter = p.getInventory().getAmount(Currency.COINS);
        assert.ok(coinsAfter === 51_000_000 || coinsAfter === 49_000_000, `unexpected settled balance ${coinsAfter}`);
    }

    assert.equal(DiceAndFlowerEngine.getOccupiedLaneCount(), 4);

    // 5th concurrent game while all 4 lanes are actively mid-reveal: settles cleanly with laneBusy: true
    const p5 = makeFakePlayer("fpPlayer5", 50_000_000, 30);
    const out5 = DiceAndFlowerEngine.playHouseFlowerPoker(p5, 1_000_000, { core: world });
    assert.equal(out5.ok, true);
    const res5 = out5.result;
    assert.equal(res5.lane, null);
    assert.equal(res5.laneBusy, true);
    assert.ok(p5.anims.includes(827));
    const coinsAfter5 = p5.getInventory().getAmount(Currency.COINS);
    assert.ok(coinsAfter5 === 51_000_000 || coinsAfter5 === 49_000_000);

    DiceAndFlowerEngine.resetAllDiceAndFlowers(world);
    assert.equal(DiceAndFlowerEngine.getOccupiedLaneCount(), 0);
});

test("PvP Flower Poker challenge: assigns lane, plays anim 827, returns capped rounds, releases escrow immediately", () => {
    const world = makeFakeWorld();
    DiceAndFlowerEngine.resetAllDiceAndFlowers(world);

    const p1 = makeFakePlayer("pvpA", 50_000_000, 30);
    const p2 = makeFakePlayer("pvpB", 50_000_000, 30);
    const created = DiceAndFlowerEngine.createChallenge(p1, p2, { game: "flower_poker", bet: 2_000_000 });
    assert.equal(created.error, undefined, `unexpected error: ${created.error}`);

    const accepted = DiceAndFlowerEngine.acceptChallenge(p2, created.challenge.id, { core: world });
    assert.equal(accepted.error, undefined, `unexpected error: ${accepted.error}`);
    const result = accepted.challenge.result;
    assert.ok(result.lane && result.lane.id === 1);
    assert.equal(result.laneBusy, false);
    assert.equal(result.plantAnimationId, 827);
    assert.ok(Array.isArray(result.rounds) && result.rounds.length >= 1 && result.rounds.length <= 4);
    assert.ok(p1.anims.includes(827) && p2.anims.includes(827));

    const totalCoins = p1.getInventory().getAmount(Currency.COINS) + p2.getInventory().getAmount(Currency.COINS);
    assert.equal(totalCoins, 100_000_000);

    DiceAndFlowerEngine.resetAllDiceAndFlowers(world);
});

test("PokerEngine Hold'em: exposes winningCards & lastPotWon at showdown, never leaks on fold", () => {
    PokerEngine.resetAllPoker();
    const p1 = makeFakePlayer("heAlice", 50_000_000, 0);
    const p2 = makeFakePlayer("heBob", 50_000_000, 0);
    assert.equal(PokerEngine.holdemJoin(p1, 5_000_000).error, undefined);
    assert.equal(PokerEngine.holdemJoin(p2, 5_000_000).error, undefined);

    // Hand 1: fold -> no winningCards leaked
    assert.equal(PokerEngine.holdemStartHand().error, undefined);
    const pre = PokerEngine.serializeHoldemFor(p1);
    const activeSeat1 = pre.seats.find((s) => s.active); assert.ok(activeSeat1); const actor = activeSeat1.name === "heAlice" ? p1 : p2;
    assert.equal(PokerEngine.holdemAction(actor, "fold").error, undefined);
    const afterFold = PokerEngine.serializeHoldemFor(p1);
    assert.equal(afterFold.phase, "showdown");
    assert.ok(afterFold.lastPotWon > 0);
    assert.equal(afterFold.winners.length, 1);
    assert.deepEqual(afterFold.winners[0].winningCards, []);

    // Hand 2: all-in showdown -> 5 winningCards exposed
    assert.equal(PokerEngine.holdemStartHand().error, undefined);
    let state = PokerEngine.serializeHoldemFor(p1);
    while (state.phase !== "showdown") {
        const activeSeat = state.seats.find((s) => s.active); if (!activeSeat) break;
        const cur = activeSeat.name === "heAlice" ? p1 : p2;
        PokerEngine.holdemAction(cur, "allin");
        state = PokerEngine.serializeHoldemFor(p1);
    }
    assert.equal(state.phase, "showdown");
    assert.ok(state.lastPotWon > 0);
    assert.ok(state.winners.length >= 1);
    assert.equal(state.winners[0].winningCards.length, 5);

    PokerEngine.holdemLeave(p1);
    PokerEngine.holdemLeave(p2);
    PokerEngine.resetAllPoker();
});

test("PokerEngine Three Card Poker: winningCards & winningSide hidden during decision, exposed after settle", () => {
    PokerEngine.resetAllPoker();
    const p = makeFakePlayer("tcpTester", 50_000_000, 0);
    const deal = PokerEngine.tcpDeal(p, 1_000_000, 0);
    assert.equal(deal.error, undefined);
    assert.equal(deal.state.phase, "decision");
    assert.equal(deal.state.winningSide, null);
    assert.deepEqual(deal.state.winningCards, []);
    assert.ok(deal.state.dealerHand.every((c) => c.rank === "?" && c.suit === "?"));

    const settled = PokerEngine.tcpPlay(p);
    assert.equal(settled.error, undefined);
    assert.equal(settled.state.phase, "settled");
    assert.ok(settled.state.dealerHand.every((c) => c.rank !== "?"));
    assert.ok(["player", "dealer", "push"].includes(settled.state.winningSide));
    if (settled.state.winningSide !== "push") {
        assert.equal(settled.state.winningCards.length, 3);
    }
    PokerEngine.resetAllPoker();
});

test("Client casinoAnimations.ts: official 37-pocket European wheel order & 3-4s spin duration", () => {
    const tsPath = path.join(SERVER_ROOT, "../client/components/EdgevilleCasino/casinoAnimations.ts");
    const src = fs.readFileSync(tsPath, "utf8");
    assert.ok(src.includes("0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,"));
    assert.ok(src.includes("5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26"));
    const m = /ROULETTE_SPIN_DURATION_MS\s*=\s*(\d+)/.exec(src);
    assert.ok(m, "ROULETTE_SPIN_DURATION_MS missing");
    const dur = Number(m[1]);
    assert.ok(dur >= 3000 && dur <= 4000, `spin duration ${dur}ms outside 3000..4000ms`);
});
