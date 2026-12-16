import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Boss KC hiscores: /api/hiscores/bosses served by scripts/serve-build.mjs.

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "SECRET-HASH-should-never-leak";

function save(opts: {
    name: string;
    rankId?: number;
    levels?: number[];
    xp?: number[];
    tutorial?: number;
    mode?: string;
    unmade?: boolean;
}) {
    const levels = opts.levels ?? Array(24).fill(1);
    const attributes: Record<string, unknown> = { "login:tokens": ["private-token"] };
    if (opts.tutorial !== undefined) attributes["tutorial-island:progress"] = opts.tutorial;
    if (opts.mode) attributes["ironman:mode"] = opts.mode;
    return JSON.stringify({
        displayName: opts.name,
        passwordHashWithSalt: SECRET,
        cachedDiscordAccessToken: "discord-secret",
        rankId: opts.rankId ?? 0,
        attributes,
        skills: { level: levels, maxLevel: levels, experience: opts.xp ?? levels.map((l) => l * 100) },
        ...(opts.unmade ? { unmade: true } : {}),
    });
}

function makeDb(file: string) {
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-16T05:00:00.000Z";
    const lv = (base: number) => {
        const a = Array(24).fill(base);
        a[3] = Math.max(10, base);
        return a;
    };
    const xpOf = (levels: number[], over: Record<number, number> = {}) => {
        const a = levels.map((l) => l * 1000);
        for (const [i, v] of Object.entries(over)) a[Number(i)] = v;
        return a;
    };
    const rows: [string, string][] = [
        ["alice", save({ name: "alice", levels: lv(50), xp: xpOf(lv(50)), tutorial: 1000 })],
        ["bob", save({ name: "bob", levels: lv(70), xp: xpOf(lv(70), { 0: 5_000_000 }), tutorial: 1000, mode: "ironman" })],
        ["carol", save({ name: "carol", levels: lv(70), xp: xpOf(lv(70), { 0: 9_000_000 }) })],
        ["mod_mike", save({ name: "mod mike", rankId: 1, levels: lv(30), tutorial: 1000 })],
        ["admin_amy", save({ name: "admin amy", rankId: 2, levels: lv(99), tutorial: 1000 })],
        ["owner_ollie", save({ name: "owner ollie", rankId: 3, levels: lv(99), tutorial: 1000 })],
        ["dev_dan", save({ name: "dev dan", rankId: 4, levels: lv(99), tutorial: 1000 })],
        ["newbie", save({ name: "newbie", levels: lv(1), tutorial: 2 })],
        ["unmade_one", save({ name: "unmade one", levels: lv(99), unmade: true })],
        ["league:leaguer", save({ name: "leaguer", levels: lv(99), tutorial: 1000 })],
    ];
    for (const [username, json] of rows) insert.run(username, json, at);
    db.close();
}

function fakeClient(tmp: string) {
    const dir = path.join(tmp, "client");
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(dir, "build"), { recursive: true });
    fs.mkdirSync(path.join(dir, "public"), { recursive: true });
    for (const file of ["serve-build.mjs"]) {
        fs.copyFileSync(path.join(clientDir, "scripts", file), path.join(dir, "scripts", file));
    }
    fs.cpSync(path.join(clientDir, "public", "hiscores"), path.join(dir, "public", "hiscores"), { recursive: true });
    fs.writeFileSync(path.join(dir, "build", "index.html"), "<!doctype html><title>game</title>");
    return dir;
}

async function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once("error", reject);
        srv.listen(0, "127.0.0.1", () => {
            const port = (srv.address() as net.AddressInfo).port;
            srv.close(() => resolve(port));
        });
    });
}

async function startServer(cwd: string, dbPath: string, extraEnv: Record<string, string> = {}) {
    const port = await freePort();
    const child: ChildProcess = spawn(process.execPath, [path.join(cwd, "scripts", "serve-build.mjs")], {
        cwd,
        env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), HISCORES_DB: dbPath, ...extraEnv },
        stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("serve-build did not start: " + output)), 10_000);
        const onData = (chunk: Buffer) => {
            output += chunk.toString();
            if (output.includes("[serve-build] serving")) {
                clearTimeout(timer);
                resolve();
            }
        };
        child.stdout!.on("data", onData);
        child.stderr!.on("data", onData);
        child.once("exit", (code) => {
            clearTimeout(timer);
            reject(new Error("serve-build exited with " + code + ": " + output));
        });
    });
    return { child, base: "http://127.0.0.1:" + port };
}


function withKills(json: string, kills: Record<string, number> | undefined) {
    const save = JSON.parse(json);
    if (kills) save.attributes["combat-achievements:kills"] = kills;
    return JSON.stringify(save);
}

function makeBossDb(file: string) {
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-16T05:00:00.000Z";
    const base = (name: string, extra: Parameters<typeof save>[0] = { name }) => save({ levels: Array(24).fill(50), tutorial: 1000, ...extra, name });
    const rows: [string, string][] = [
        ["alice", withKills(base("alice"), { Zulrah: 100, "King Black Dragon": 5 })],
        // Ties alice on Zulrah; name breaks the tie.
        ["bob", withKills(base("bob", { name: "bob", mode: "ironman" }), { Zulrah: 100, Vorkath: 40 })],
        ["carol", withKills(base("carol"), { Zulrah: 250 })],
        ["mod_mike", withKills(base("mod mike", { name: "mod mike", rankId: 1 }), { Zulrah: 300 })],
        ["zero_zed", withKills(base("zero zed"), { Zulrah: 0, Vorkath: 3 })],
        ["nokc_ned", withKills(base("nokc ned"), undefined)],
        // Older save keyed by the legacy monster number: 71 = Zulrah, 13 = Chambers of Xeric.
        ["legacy_lou", withKills(base("legacy lou"), { "71": 10, "13": 2 } as unknown as Record<string, number>)],
        ["newbie", withKills(base("newbie", { name: "newbie", tutorial: 2 }), { Zulrah: 999 })],
        ["league:leaguer", withKills(base("leaguer"), { Zulrah: 999 })],
    ];
    for (const [username, json] of rows) insert.run(username, json, at);
    db.close();
}

test("boss KC hiscores rank by KC, break ties by name, hide zero KC, and respect the mode filter", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hiscores-bosses-test-"));
    const dir = fakeClient(tmp);
    const dbPath = path.join(tmp, "players.sqlite");
    makeBossDb(dbPath);
    const run = await startServer(dir, dbPath);
    try {
        const get = async (p: string) => {
            const res = await fetch(run.base + p);
            return { status: res.status, text: await res.text() };
        };
        const names = (body: any) => body.entries.map((e: any) => [e.rank, e.name, e.kc]);

        const zulrah = JSON.parse((await get("/api/hiscores/bosses?boss=zulrah")).text);
        assert.equal(zulrah.boss, "zulrah");
        assert.equal(zulrah.bossName, "Zulrah");
        // Staff ranked like everyone else; tutorial and other-profile saves excluded; zero KC hidden.
        assert.deepEqual(names(zulrah), [
            [1, "mod mike", 300],
            [2, "carol", 250],
            [3, "alice", 100],
            [4, "bob", 100],
            [5, "legacy lou", 10],
        ]);
        assert.equal(zulrah.total, 5);
        assert.ok(zulrah.bosses.some((b: any) => b.key === "chambers-of-xeric"));
        assert.ok(!zulrah.bosses.some((b: any) => b.key === "other"));
        assert.ok(!JSON.stringify(zulrah).includes(SECRET));

        // Mode filter: ranks within the mode, as for skills.
        const iron = JSON.parse((await get("/api/hiscores/bosses?boss=zulrah&mode=ironman")).text);
        assert.deepEqual(names(iron), [[1, "bob", 100]]);
        const normal = JSON.parse((await get("/api/hiscores/bosses?boss=zulrah&mode=normal")).text);
        assert.deepEqual(names(normal).map((r: any[]) => r[1]), ["mod mike", "carol", "alice", "legacy lou"]);

        // Paging.
        const page = JSON.parse((await get("/api/hiscores/bosses?boss=zulrah&limit=2&offset=2")).text);
        assert.deepEqual(names(page), [[3, "alice", 100], [4, "bob", 100]]);

        // Vorkath: zero_zed has 3; players without a Vorkath KC are hidden.
        const vork = JSON.parse((await get("/api/hiscores/bosses?boss=vorkath")).text);
        assert.deepEqual(names(vork), [[1, "bob", 40], [2, "zero zed", 3]]);

        // Raids, from a legacy numeric key; /play prefix works too.
        const cox = JSON.parse((await get("/play/api/hiscores/bosses?boss=chambers-of-xeric")).text);
        assert.deepEqual(names(cox), [[1, "legacy lou", 2]]);

        // No boss: the first boss in the list.
        const first = JSON.parse((await get("/api/hiscores/bosses")).text);
        assert.equal(first.boss, first.bosses[0].key);

        // Player lookup: every boss they have a KC for, with ranks.
        const lookup = JSON.parse((await get("/api/hiscores/bosses?boss=zulrah&name=Bob")).text);
        assert.equal(lookup.found, true);
        assert.deepEqual(lookup.player.kills, [
            { key: "vorkath", name: "Vorkath", kc: 40, rank: 1 },
            { key: "zulrah", name: "Zulrah", kc: 100, rank: 4 },
        ]);
        const missing = JSON.parse((await get("/api/hiscores/bosses?name=nobody")).text);
        assert.equal(missing.found, false);
        assert.equal(missing.player, null);

        assert.equal((await get("/api/hiscores/bosses?boss=not-a-boss")).status, 400);
        assert.equal((await get("/api/hiscores/bosses?mode=nope")).status, 400);

        // The page has the Bosses section.
        assert.match((await get("/hiscores/")).text, /data-view="bosses"/);
        // Skills hiscores unchanged.
        const skills = JSON.parse((await get("/api/hiscores?skill=overall")).text);
        assert.equal(skills.skill, "overall");
        assert.ok(skills.entries.some((e: any) => e.name === "nokc ned"));
    } finally {
        run.child.kill();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
