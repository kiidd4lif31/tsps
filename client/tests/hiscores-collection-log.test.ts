import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Collection Log hiscores: /api/hiscores/collection-log served by scripts/serve-build.mjs.

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeSave(opts: {
    name: string;
    mode?: string;
    clogItems?: Record<string, number>;
    totalLevelEach?: number;
}) {
    const levels = Array(24).fill(opts.totalLevelEach ?? 50);
    const attributes: Record<string, unknown> = { "tutorial-island:progress": 1000 };
    if (opts.mode) attributes["ironman:mode"] = opts.mode;
    if (opts.clogItems) attributes["clog.items"] = opts.clogItems;
    return JSON.stringify({
        displayName: opts.name,
        attributes,
        skills: { level: levels, maxLevel: levels, experience: levels.map((l) => l * 1000) },
    });
}

function makeClogItems(count: number, qty = 1): Record<string, number> {
    const obj: Record<string, number> = {};
    for (let i = 0; i < count; i++) obj[String(1000 + i)] = qty;
    return obj;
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
            const res = await fetch(base + "/api/hiscores/collection-log");
            if (res.ok) return { base, stop: () => proc.kill("SIGTERM") };
        } catch {
            // starting
        }
        await new Promise((r) => setTimeout(r, 80));
    }
    proc.kill("SIGTERM");
    throw new Error("serve-build.mjs did not start in time");
}

test("/api/hiscores/collection-log sorts by uniques DESC with rankName, filters mode, searches, and serves Collection Log tab", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-hiscores-clog-"));
    const buildDir = path.join(tmpDir, "build");
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, "index.html"), "<html></html>");
    const dbPath = path.join(tmpDir, "players.sqlite");

    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-23T05:30:00.000Z";
    insert.run("empty", makeSave({ name: "Empty" }), at);
    db.close();

    const run = await startServer(buildDir, dbPath);
    try {
        const emptyRes = await fetch(run.base + "/api/hiscores/collection-log");
        assert.equal(emptyRes.status, 200);
        const emptyBody = await emptyRes.json();
        assert.equal(emptyBody.view, "collection-log");
        assert.deepEqual(emptyBody.entries, []);

        const db2 = new DatabaseSync(dbPath);
        const ins2 = db2.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
        ins2.run("alice", makeSave({ name: "Alice", clogItems: makeClogItems(260, 2) }), at);
        ins2.run("bob", makeSave({ name: "Bob", mode: "ironman", clogItems: makeClogItems(500, 1) }), at);
        ins2.run("charlie", makeSave({ name: "Charlie", clogItems: makeClogItems(1000, 1) }), at);
        ins2.run("dave", makeSave({ name: "Dave", clogItems: makeClogItems(12, 3) }), at);
        db2.close();

        await new Promise((r) => setTimeout(r, 15));
        const ranked = await (await fetch(run.base + "/api/hiscores/collection-log")).json();
        assert.deepEqual(ranked.entries.map((e: any) => [e.name, e.rankName, e.uniqueCount]), [
            ["Charlie", "Dragon", 1000],
            ["Bob", "Rune", 500],
            ["Alice", "Adamant", 260],
            ["Dave", "Bronze", 12],
        ]);

        // /play prefix & mode filter
        const playRes = await fetch(run.base + "/play/api/hiscores/collection-log?mode=ironman");
        assert.equal(playRes.status, 200);
        const iron = await playRes.json();
        assert.deepEqual(iron.entries.map((e: any) => e.name), ["Bob"]);

        // Search by name
        const search = await (await fetch(run.base + "/api/hiscores/collection-log?name=alice")).json();
        assert.equal(search.found, true);
        assert.equal(search.entries[0].rank, 3);
        assert.equal(search.entries[0].rankName, "Adamant");

        // /hiscores/ source page includes the Collection Log tab & API endpoint alongside Prestige
        const publicHtml = fs.readFileSync(path.join(clientDir, "public", "hiscores", "index.html"), "utf8");
        const publicJs = fs.readFileSync(path.join(clientDir, "public", "hiscores", "hiscores.js"), "utf8");
        assert.match(publicHtml, /data-view="collection-log"/);
        assert.match(publicHtml, /data-view="prestige"/);
        assert.match(publicJs, /\/api\/hiscores\/collection-log/);
    } finally {
        run.stop();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
