import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Boss Rush hiscores (Solo & Duo): /api/hiscores/boss-rush served by scripts/serve-build.mjs.

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeSave(opts: {
    name: string;
    mode?: string;
    bossRush?: {
        bestWave?: number;
        bestWaveTimeMs?: number;
        totalRuns?: number;
        totalWavesCleared?: number;
        bestCashoutGp?: number;
        totalCashedOutGp?: number;
        duoBestWave?: number;
        duoBestWaveTimeMs?: number;
        duoBestPartner?: string;
        duoTotalRuns?: number;
        duoWavesCleared?: number;
        duoBestCashoutGp?: number;
    };
}) {
    const levels = Array(24).fill(50);
    const attributes: Record<string, unknown> = { "tutorial-island:progress": 1000 };
    if (opts.mode) attributes["ironman:mode"] = opts.mode;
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

async function startServer(buildDir: string, dbPath: string) {
    const port = await freePort();
    const proc: ChildProcess = spawn(process.execPath, [path.join(clientDir, "scripts", "serve-build.mjs")], {
        cwd: clientDir,
        env: {
            ...process.env,
            PORT: String(port),
            HOST: "127.0.0.1",
            BUILD_DIR: buildDir,
            HISCORES_DB: dbPath,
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

test("/api/hiscores/boss-rush supports Solo & Duo leaderboards, mode filter, name search, and /hiscores/ tab", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-hiscores-boss-rush-"));
    const buildDir = path.join(tmpDir, "build");
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, "index.html"), "<html></html>");
    const dbPath = path.join(tmpDir, "players.sqlite");

    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-23T08:00:00.000Z";
    insert.run("plain", makeSave({ name: "Plain" }), at);
    db.close();

    const run = await startServer(buildDir, dbPath);
    try {
        // 0 runs -> empty array, 200 OK
        const emptyRes = await fetch(run.base + "/api/hiscores/boss-rush");
        assert.equal(emptyRes.status, 200);
        const emptyBody = await emptyRes.json();
        assert.equal(emptyBody.view, "boss-rush");
        assert.equal(emptyBody.type, "solo");
        assert.deepEqual(emptyBody.entries, []);

        // Invalid type -> 400
        assert.equal((await fetch(run.base + "/api/hiscores/boss-rush?type=trio")).status, 400);

        // Add players with Solo & Duo records
        const db2 = new DatabaseSync(dbPath);
        const ins2 = db2.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
        ins2.run("slow10", makeSave({
            name: "Slow10",
            bossRush: { bestWave: 10, bestWaveTimeMs: 420_000, duoBestWave: 8, duoBestWaveTimeMs: 310_000, duoBestPartner: "Buddy" },
        }), at);
        ins2.run("fast10", makeSave({
            name: "Fast10",
            mode: "ironman",
            bossRush: { bestWave: 10, bestWaveTimeMs: 300_000, duoBestWave: 14, duoBestWaveTimeMs: 500_000, duoBestPartner: "Ace" },
        }), at);
        ins2.run("champ15", makeSave({
            name: "Champ15",
            bossRush: { bestWave: 15, bestWaveTimeMs: 700_000, duoBestWave: 14, duoBestWaveTimeMs: 450_000, duoBestPartner: "Val" },
        }), at);
        db2.close();

        await new Promise((r) => setTimeout(r, 15));
        const solo = await (await fetch(run.base + "/api/hiscores/boss-rush?type=solo")).json();
        assert.deepEqual(solo.entries.map((e: any) => e.name), ["Champ15", "Fast10", "Slow10"]);

        const duo = await (await fetch(run.base + "/api/hiscores/boss-rush?type=duo")).json();
        assert.equal(duo.type, "duo");
        assert.deepEqual(duo.entries.map((e: any) => e.name), ["Champ15", "Fast10", "Slow10"]);
        assert.equal(duo.entries[0].partner, "Val");
        assert.equal(duo.entries[1].partner, "Ace");

        // /play prefix & mode filter work
        const ironDuo = await (await fetch(run.base + "/play/api/hiscores/boss-rush?type=duo&mode=ironman")).json();
        assert.deepEqual(ironDuo.entries.map((e: any) => e.name), ["Fast10"]);

        // Search by name works
        const search = await (await fetch(run.base + "/api/hiscores/boss-rush?type=duo&name=fast10")).json();
        assert.equal(search.found, true);
        assert.equal(search.entries[0].rank, 2);

        // /hiscores/ source page includes Boss Rush tab + Solo/Duo selector
        const publicHtml = fs.readFileSync(path.join(clientDir, "public", "hiscores", "index.html"), "utf8");
        const publicJs = fs.readFileSync(path.join(clientDir, "public", "hiscores", "hiscores.js"), "utf8");
        assert.match(publicHtml, /data-view="boss-rush"/);
        assert.match(publicJs, /\/api\/hiscores\/boss-rush/);
        assert.match(publicJs, /Duo Boss Rush/);
    } finally {
        run.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
