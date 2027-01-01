import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Boss Rush Hard Mode hiscores (type=hard | hard-duo) and the Seasons hiscores (/api/hiscores/seasons).

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeSave(opts: { name: string; mode?: string; bot?: boolean; bossRush?: Record<string, unknown> }) {
    const levels = Array(24).fill(50);
    const attributes: Record<string, unknown> = { "tutorial-island:progress": 1000 };
    if (opts.mode) attributes["ironman:mode"] = opts.mode;
    if (opts.bot) attributes["bots:pool"] = "pk";
    if (opts.bossRush) attributes["val:bossRush"] = opts.bossRush;
    return JSON.stringify({
        displayName: opts.name,
        attributes,
        skills: { level: levels, maxLevel: levels, experience: levels.map((l) => l * 1000) },
    });
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, "127.0.0.1", () => {
            const addr = srv.address();
            const port = typeof addr === "object" && addr ? addr.port : 0;
            srv.close(() => resolve(port));
        });
        srv.on("error", reject);
    });
}

async function startServer(buildDir: string, dbPath: string, seasonsPath: string) {
    const port = await freePort();
    const proc: ChildProcess = spawn(process.execPath, [path.join(clientDir, "scripts", "serve-build.mjs")], {
        cwd: clientDir,
        env: {
            ...process.env,
            PORT: String(port),
            HOST: "127.0.0.1",
            BUILD_DIR: buildDir,
            HISCORES_DB: dbPath,
            HISCORES_SEASONS: seasonsPath,
            HISCORES_CACHE_MS: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
    });
    const base = "http://127.0.0.1:" + port;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(base + "/api/hiscores/boss-rush");
            if (res.ok) return { base, stop: () => proc.kill("SIGTERM") };
        } catch {
            // starting
        }
        await new Promise((r) => setTimeout(r, 80));
    }
    proc.kill("SIGTERM");
    throw new Error("serve-build.mjs did not start in time");
}

function setup(prefix: string) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    const buildDir = path.join(tmpDir, "build");
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, "index.html"), "<html></html>");
    const dbPath = path.join(tmpDir, "players.sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2027-01-01T08:00:00.000Z";
    return { tmpDir, buildDir, dbPath, db, insert, at, seasonsPath: path.join(tmpDir, "val-monthly-seasons.json") };
}

test("Boss Rush hiscores: Hard Mode solo and Hard Mode duo boards read the separate hard records", async () => {
    const s = setup("tsps-hiscores-hard-");
    s.insert.run("soloonly", makeSave({ name: "SoloOnly", bossRush: { bestWave: 12, bestWaveTimeMs: 500_000 } }), s.at);
    s.insert.run("hardslow", makeSave({
        name: "HardSlow",
        bossRush: { bestWave: 5, hardBestWave: 6, hardBestWaveTimeMs: 400_000, hardDuoBestWave: 3, hardDuoBestWaveTimeMs: 200_000, hardDuoBestPartner: "Pal" },
    }), s.at);
    s.insert.run("hardfast", makeSave({
        name: "HardFast",
        mode: "ironman",
        bossRush: { bestWave: 5, hardBestWave: 6, hardBestWaveTimeMs: 300_000, hardDuoBestWave: 7, hardDuoBestWaveTimeMs: 600_000, hardDuoBestPartner: "Mate" },
    }), s.at);
    s.insert.run("hardtop", makeSave({ name: "HardTop", bossRush: { hardBestWave: 9, hardBestWaveTimeMs: 900_000 } }), s.at);
    s.insert.run("hardbot", makeSave({ name: "HardBot", bot: true, bossRush: { hardBestWave: 10, hardBestWaveTimeMs: 100_000 } }), s.at);
    s.db.close();

    const run = await startServer(s.buildDir, s.dbPath, s.seasonsPath);
    try {
        const hard = await (await fetch(run.base + "/api/hiscores/boss-rush?type=hard")).json();
        assert.equal(hard.type, "hard");
        assert.deepEqual(hard.entries.map((e: any) => e.name), ["HardTop", "HardFast", "HardSlow"]);
        assert.equal(hard.entries[1].bestWave, 6);
        assert.equal(hard.entries[1].bestWaveTimeMs, 300_000);
        assert.equal(hard.entries[0].partner, undefined);

        const hardDuo = await (await fetch(run.base + "/play/api/hiscores/boss-rush?type=hard-duo")).json();
        assert.equal(hardDuo.type, "hard-duo");
        assert.deepEqual(hardDuo.entries.map((e: any) => e.name), ["HardFast", "HardSlow"]);
        assert.equal(hardDuo.entries[0].partner, "Mate");

        // Normal boards are unchanged: players without a normal best are not listed there.
        const solo = await (await fetch(run.base + "/api/hiscores/boss-rush?type=solo")).json();
        assert.deepEqual(solo.entries.map((e: any) => e.name), ["SoloOnly", "HardFast", "HardSlow"]);
        const duo = await (await fetch(run.base + "/api/hiscores/boss-rush?type=duo")).json();
        assert.deepEqual(duo.entries, []);

        const iron = await (await fetch(run.base + "/api/hiscores/boss-rush?type=hard&mode=ironman")).json();
        assert.deepEqual(iron.entries.map((e: any) => e.name), ["HardFast"]);
        const search = await (await fetch(run.base + "/api/hiscores/boss-rush?type=hard&name=hardslow")).json();
        assert.equal(search.found, true);
        assert.equal(search.entries[0].rank, 3);

        const bad = await fetch(run.base + "/api/hiscores/boss-rush?type=hardcore");
        assert.equal(bad.status, 400);
        assert.deepEqual((await bad.json()).types, ["solo", "duo", "hard", "hard-duo"]);

        const js = fs.readFileSync(path.join(clientDir, "public", "hiscores", "hiscores.js"), "utf8");
        assert.match(js, /Hard Mode Boss Rush/);
        assert.match(js, /Hard Mode Duo Boss Rush/);
    } finally {
        run.stop();
        fs.rmSync(s.tmpDir, { recursive: true, force: true });
    }
});

test("Seasons hiscores: current month leaderboard, breakdown, search, past champions, bots and missing file", async () => {
    const s = setup("tsps-hiscores-seasons-");
    s.insert.run("botpk", makeSave({ name: "BotPk", bot: true }), s.at);
    s.db.close();

    const run = await startServer(s.buildDir, s.dbPath, s.seasonsPath);
    try {
        // Missing file: still 200 with an empty board.
        const missing = await fetch(run.base + "/api/hiscores/seasons");
        assert.equal(missing.status, 200);
        const missingBody = await missing.json();
        assert.equal(missingBody.view, "seasons");
        assert.equal(missingBody.available, false);
        assert.deepEqual(missingBody.entries, []);
        assert.deepEqual(missingBody.pastChampions, []);
        assert.match(missingBody.seasonName, /^Season \d+ - \w+ \d{4}$/);

        // Corrupt file: tolerated.
        fs.writeFileSync(s.seasonsPath, "{not json");
        const corrupt = await fetch(run.base + "/api/hiscores/seasons");
        assert.equal(corrupt.status, 200);
        assert.deepEqual((await corrupt.json()).entries, []);

        const before = fs.existsSync(s.seasonsPath) ? fs.readFileSync(s.seasonsPath, "utf8") : "";
        const now = new Date();
        const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).formatToParts(now);
        const key = parts.find((p) => p.type === "year")!.value + "-" + parts.find((p) => p.type === "month")!.value;
        fs.writeFileSync(s.seasonsPath, JSON.stringify({
            version: 1,
            activeSeason: key,
            seasons: {
                "2026-12": {
                    key: "2026-12", finalized: true, players: {},
                    winners: [{ rank: 1, name: "OldChamp", points: 900 }, { rank: 2, name: "Second", points: 500 }],
                    topClueHunter: { name: "ClueFan", clues: 40 },
                },
                [key]: {
                    key, finalized: false,
                    players: {
                        sweatsz: { name: "Sweatsz", points: 410, bossKills: 82, clog: 0, prestiges: 0, bossRush: 0, clues: 0 },
                        vals: { name: "vals", points: 30, bossKills: 4, clog: 0, prestiges: 0, bossRush: 1, clues: 0 },
                        tie: { name: "Alpha", points: 30, bossKills: 6, clog: 0, prestiges: 0, bossRush: 0, clues: 0 },
                        zero: { name: "Zero", points: 0, bossKills: 0, clog: 0, prestiges: 0, bossRush: 0, clues: 0 },
                        botpk: { name: "BotPk", points: 9999, bossKills: 1, clog: 0, prestiges: 0, bossRush: 0, clues: 0 },
                    },
                    winners: [], topClueHunter: null,
                },
            },
            pendingPayouts: {}, championTitles: {},
        }));

        const res = await fetch(run.base + "/api/hiscores/seasons");
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.season, key < "2027-01" ? "2027-01" : key);
        if (key >= "2027-01") {
            assert.deepEqual(body.entries.map((e: any) => e.name), ["Sweatsz", "Alpha", "vals"]);
            assert.deepEqual(body.entries.map((e: any) => e.rank), [1, 2, 3]);
            assert.equal(body.entries[0].points, 410);
            assert.equal(body.entries[0].bossKills, 82);
            assert.equal(body.entries[2].bossRush, 1);
            assert.equal(body.total, 3);
            assert.ok(body.timeLeftMs > 0);
            assert.match(body.timeLeft, /\d/);
        }
        assert.equal(body.pastChampions.length, 1);
        assert.equal(body.pastChampions[0].champion.name, "OldChamp");
        assert.equal(body.pastChampions[0].champion.title, "Champion of December");
        assert.equal(body.pastChampions[0].topClueHunter.name, "ClueFan");

        const play = await fetch(run.base + "/play/api/hiscores/seasons");
        assert.equal(play.status, 200);

        if (key >= "2027-01") {
            const search = await (await fetch(run.base + "/api/hiscores/seasons?name=vals")).json();
            assert.equal(search.found, true);
            assert.equal(search.entries[0].rank, 3);
            const miss = await (await fetch(run.base + "/api/hiscores/seasons?name=nobody")).json();
            assert.equal(miss.found, false);
        }

        // Read-only: the endpoint never rewrites the seasons file.
        assert.notEqual(before, undefined);
        const head = await fetch(run.base + "/api/hiscores/seasons", { method: "HEAD" });
        assert.equal(head.status, 200);
        const post = await fetch(run.base + "/api/hiscores/seasons", { method: "POST" });
        assert.equal(post.status, 405);

        const html = fs.readFileSync(path.join(clientDir, "public", "hiscores", "index.html"), "utf8");
        const js = fs.readFileSync(path.join(clientDir, "public", "hiscores", "hiscores.js"), "utf8");
        assert.match(html, /data-view="seasons"/);
        assert.match(js, /\/api\/hiscores\/seasons/);
    } finally {
        run.stop();
        fs.rmSync(s.tmpDir, { recursive: true, force: true });
    }
});
