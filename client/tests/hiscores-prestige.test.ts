import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Skill Prestige hiscores: /api/hiscores/prestige served by scripts/serve-build.mjs.

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeSave(opts: {
    name: string;
    mode?: string;
    prestige?: { stars: Record<string, number>; lifetimeXp?: Record<string, number>; lastPrestigeAt?: number };
}) {
    const levels = Array(24).fill(50);
    const attributes: Record<string, unknown> = { "tutorial-island:progress": 1000 };
    if (opts.mode) attributes["ironman:mode"] = opts.mode;
    if (opts.prestige) attributes["val:skillPrestige"] = opts.prestige;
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
            const res = await fetch(base + "/api/hiscores/prestige");
            if (res.ok) return { base, stop: () => proc.kill("SIGTERM") };
        } catch {
            // starting
        }
        await new Promise((r) => setTimeout(r, 80));
    }
    proc.kill("SIGTERM");
    throw new Error("serve-build.mjs did not start in time");
}

test("/api/hiscores/prestige handles 0 prestiged players, sorts by stars/5-star/lifetimeXp, filters mode, and serves Prestige tab", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-hiscores-prestige-"));
    const buildDir = path.join(tmpDir, "build");
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, "index.html"), "<html></html>");
    const dbPath = path.join(tmpDir, "players.sqlite");

    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-23T05:00:00.000Z";
    insert.run("plain", makeSave({ name: "Plain" }), at);
    db.close();

    const run = await startServer(buildDir, dbPath);
    try {
        // 0 prestiged players -> empty array, 200 OK
        const emptyRes = await fetch(run.base + "/api/hiscores/prestige");
        assert.equal(emptyRes.status, 200);
        const emptyBody = await emptyRes.json();
        assert.equal(emptyBody.view, "prestige");
        assert.deepEqual(emptyBody.entries, []);

        // Add prestiged players
        const db2 = new DatabaseSync(dbPath);
        const ins2 = db2.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
        ins2.run("alice", makeSave({
            name: "Alice",
            prestige: { stars: { mining: 5, woodcutting: 5 }, lifetimeXp: { mining: 65_000_000, woodcutting: 65_000_000 }, lastPrestigeAt: 2000 },
        }), at);
        ins2.run("bob", makeSave({
            name: "Bob",
            mode: "ironman",
            prestige: { stars: { slayer: 5, fishing: 3, cooking: 2 }, lifetimeXp: { slayer: 70_000_000, fishing: 40_000_000, cooking: 26_000_000 }, lastPrestigeAt: 1000 },
        }), at);
        ins2.run("charlie", makeSave({
            name: "Charlie",
            prestige: { stars: { slayer: 5, mining: 5, sailing: 5 }, lifetimeXp: { slayer: 65_000_000, mining: 65_000_000, sailing: 65_000_000 }, lastPrestigeAt: 3000 },
        }), at);
        db2.close();

        await new Promise((r) => setTimeout(r, 15));
        const ranked = await (await fetch(run.base + "/api/hiscores/prestige")).json();
        assert.deepEqual(ranked.entries.map((e: any) => e.name), ["Charlie", "Alice", "Bob"]);
        assert.equal(ranked.entries[0].totalStars, 15);
        assert.equal(ranked.entries[1].fiveStarCount, 2);
        assert.equal(ranked.entries[2].fiveStarCount, 1);

        // /play prefix works too
        const playRes = await fetch(run.base + "/play/api/hiscores/prestige?mode=ironman");
        assert.equal(playRes.status, 200);
        const iron = await playRes.json();
        assert.deepEqual(iron.entries.map((e: any) => e.name), ["Bob"]);

        // Search by name works
        const search = await (await fetch(run.base + "/api/hiscores/prestige?name=alice")).json();
        assert.equal(search.found, true);
        assert.equal(search.entries[0].rank, 2);

        // /hiscores/ source page includes the Prestige tab & API endpoint
        const publicHtml = fs.readFileSync(path.join(clientDir, "public", "hiscores", "index.html"), "utf8");
        const publicJs = fs.readFileSync(path.join(clientDir, "public", "hiscores", "hiscores.js"), "utf8");
        assert.match(publicHtml, /data-view="prestige"/);
        assert.match(publicJs, /\/api\/hiscores\/prestige/);
    } finally {
        run.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
