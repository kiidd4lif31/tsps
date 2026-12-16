import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Hiscores: /api/hiscores and /hiscores/ served by scripts/serve-build.mjs.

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

test("hiscores endpoint ranks players, including staff, and leaks no private save fields", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hiscores-test-"));
    const dir = fakeClient(tmp);
    const dbPath = path.join(tmp, "players.sqlite");
    makeDb(dbPath);
    const dbBefore = fs.readFileSync(dbPath);

    const run = await startServer(dir, dbPath);
    try {
        const get = async (p: string) => {
            const res = await fetch(run.base + p);
            return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() };
        };

        // Overall: total level, then total XP. carol and bob tie on level; carol has more XP.
        const overall = await get("/api/hiscores?skill=overall");
        assert.equal(overall.status, 200);
        assert.match(overall.type, /application\/json/);
        const body = JSON.parse(overall.text);
        assert.deepEqual(
            body.entries.map((e: any) => [e.rank, e.name]),
            [
                [1, "admin amy"],
                [2, "dev dan"],
                [3, "owner ollie"],
                [4, "carol"],
                [5, "bob"],
                [6, "alice"],
                [7, "mod mike"],
            ],
        );
        assert.equal(body.entries.find((e: any) => e.name === "bob").mode, "Ironman");
        assert.equal(body.entries[0].level, 99 * 24);
        assert.equal(body.staffHidden, false);
        assert.equal(body.skills.length, 25);

        // One skill: ordered by that skill's XP.
        const attack = JSON.parse((await get("/api/hiscores?skill=attack")).text);
        assert.deepEqual(attack.entries.map((e: any) => e.name), [
            "carol",
            "bob",
            "alice",
            "admin amy",
            "dev dan",
            "owner ollie",
            "mod mike",
        ]);
        assert.equal(attack.entries[0].xp, 9_000_000);
        assert.equal(attack.entries[0].level, 70);
        const hunter = JSON.parse((await get("/api/hiscores?skill=hunter")).text);
        assert.equal(hunter.entries[0].level, 70);

        // Staff (Admin/Owner/Developer) are ranked and can be looked up by name.
        for (const staff of ["admin amy", "owner ollie", "dev dan"]) {
            assert.ok(overall.text.includes('"' + staff + '"'), staff + " must be ranked");
            const lookup = JSON.parse((await get("/api/hiscores?name=" + encodeURIComponent(staff))).text);
            assert.equal(lookup.found, true, staff + " must be found by name");
        }

        // Accounts on Tutorial Island, unmade and other-profile saves are out.
        for (const hidden of ["newbie", "unmade one", "leaguer"]) {
            assert.ok(!overall.text.includes('"' + hidden + '"'), hidden + " must not be ranked");
            const lookup = JSON.parse((await get("/api/hiscores?name=" + encodeURIComponent(hidden))).text);
            assert.equal(lookup.found, false, hidden + " must not be found by name");
        }

        // Nothing private leaves the endpoint.
        for (const p of ["/api/hiscores", "/api/hiscores?skill=sailing", "/api/hiscores?name=alice"]) {
            const text = (await get(p)).text;
            for (const secret of [SECRET, "discord-secret", "private-token", "passwordHash", "attributes", "rankId"]) {
                assert.ok(!text.includes(secret), p + " leaked " + secret);
            }
        }
        const alice = JSON.parse((await get("/api/hiscores?name=Alice")).text);
        assert.equal(alice.found, true);
        assert.deepEqual(Object.keys(alice.entries[0]).sort(), ["level", "mode", "modeKey", "name", "rank", "xp"]);

        // Limit and bad input.
        const limited = JSON.parse((await get("/api/hiscores?limit=2&offset=1")).text);
        assert.deepEqual(limited.entries.map((e: any) => e.name), ["dev dan", "owner ollie"]);
        assert.equal((await get("/api/hiscores?skill=nosuchskill")).status, 400);

        // The page itself, with and without the trailing slash, and under /play.
        const redirect = await fetch(run.base + "/hiscores", { redirect: "manual" });
        assert.equal(redirect.status, 301);
        assert.equal(redirect.headers.get("location"), "/hiscores/");
        for (const p of ["/hiscores/", "/hiscores/index.html", "/play/hiscores/"]) {
            const page = await get(p);
            assert.equal(page.status, 200, p);
            assert.match(page.type, /text\/html/);
            assert.match(page.text, /hiscores\.js/);
        }
        assert.match((await get("/hiscores/hiscores.js")).type, /javascript/);
        assert.match((await get("/hiscores/hiscores.css")).type, /css/);
        assert.equal((await get("/hiscores/nope.txt")).status, 404);
        // The game still loads at the root.
        assert.match((await get("/")).text, /game/);
    } finally {
        run.child.kill("SIGTERM");
    }

    // The old opt-in variable no longer changes anything: staff stay ranked.
    const staffRun = await startServer(dir, dbPath, { HISCORES_SHOW_STAFF: "1" });
    try {
        const body = JSON.parse(await (await fetch(staffRun.base + "/api/hiscores")).text());
        assert.ok(body.entries.some((e: any) => e.name === "admin amy"));
        assert.equal(body.staffHidden, false);
    } finally {
        staffRun.child.kill("SIGTERM");
    }

    // Reading never changes the saves database.
    assert.deepEqual(fs.readFileSync(dbPath), dbBefore);
    fs.rmSync(tmp, { recursive: true, force: true });
});

test("hiscores endpoint returns an empty list when there is no saves database yet", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hiscores-nodb-"));
    const dir = fakeClient(tmp);
    const missing = path.join(tmp, "missing.sqlite");
    const run = await startServer(dir, missing);
    try {
        const res = await fetch(run.base + "/api/hiscores");
        assert.equal(res.status, 200);
        assert.deepEqual(((await res.json()) as any).entries, []);
        assert.equal(fs.existsSync(missing), false, "must not create the database");
    } finally {
        run.child.kill("SIGTERM");
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

function makeModeDb(file: string) {
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE player_saves (username TEXT PRIMARY KEY, save_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)");
    const at = "2026-12-16T05:00:00.000Z";
    const lv = (base: number) => {
        const a = Array(24).fill(base);
        a[3] = Math.max(10, base);
        return a;
    };
    const rows: [string, string][] = [
        ["nora", save({ name: "nora", levels: lv(80), tutorial: 1000 })],
        ["ned", save({ name: "ned", levels: lv(40), tutorial: 1000 })],
        ["ivy", save({ name: "ivy", levels: lv(60), tutorial: 1000, mode: "ironman" })],
        ["ian", save({ name: "ian", levels: lv(30), tutorial: 1000, mode: "ironman" })],
        ["hank", save({ name: "hank", levels: lv(55), tutorial: 1000, mode: "hardcore" })],
        ["uma", save({ name: "uma", levels: lv(45), tutorial: 1000, mode: "ultimate" })],
        ["gus", save({ name: "gus", levels: lv(35), tutorial: 1000, mode: "group" })],
        ["iron_admin", save({ name: "iron admin", rankId: 2, levels: lv(99), tutorial: 1000, mode: "ironman" })],
        ["hc_owner", save({ name: "hc owner", rankId: 3, levels: lv(99), tutorial: 1000, mode: "hardcore" })],
        ["uim_newbie", save({ name: "uim newbie", levels: lv(1), tutorial: 30, mode: "ultimate" })],
        ["league:league_iron", save({ name: "league iron", levels: lv(99), tutorial: 1000, mode: "ironman" })],
    ];
    for (const [username, json] of rows) insert.run(username, json, at);
    db.close();
}

test("hiscores mode filter ranks within each game mode, staff included, and keeps the tutorial exclusion", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hiscores-modes-"));
    const dir = fakeClient(tmp);
    const dbPath = path.join(tmp, "players.sqlite");
    makeModeDb(dbPath);
    const run = await startServer(dir, dbPath);
    try {
        const json = async (p: string) => {
            const res = await fetch(run.base + p);
            return { status: res.status, body: (await res.json()) as any };
        };
        const names = (body: any) => body.entries.map((e: any) => e.name);

        const all = await json("/api/hiscores");
        assert.equal(all.body.mode, "all");
        assert.deepEqual(names(all.body), ["hc owner", "iron admin", "nora", "ivy", "hank", "uma", "ned", "gus", "ian"]);
        assert.deepEqual(all.body.entries.map((e: any) => e.modeKey), [
            "hardcore",
            "ironman",
            "normal",
            "ironman",
            "hardcore",
            "ultimate",
            "normal",
            "group",
            "ironman",
        ]);
        assert.deepEqual(
            all.body.modes.map((m: any) => m.key),
            ["all", "normal", "ironman", "hardcore", "ultimate", "group", "group-hardcore", "group-unranked"],
        );

        const expect: Record<string, [string, string[]]> = {
            normal: ["Normal", ["nora", "ned"]],
            ironman: ["Ironman", ["iron admin", "ivy", "ian"]],
            hardcore: ["Hardcore Ironman", ["hc owner", "hank"]],
            ultimate: ["Ultimate Ironman", ["uma"]],
            group: ["Group Ironman", ["gus"]],
            "group-hardcore": ["Hardcore Group Ironman", []],
            "group-unranked": ["Unranked Group Ironman", []],
        };
        for (const [mode, [modeName, expected]] of Object.entries(expect)) {
            const res = await json("/api/hiscores?mode=" + mode);
            assert.equal(res.status, 200, mode);
            assert.equal(res.body.mode, mode);
            assert.equal(res.body.modeName, modeName);
            assert.deepEqual(names(res.body), expected, mode);
            // Ranks restart at 1 inside the mode.
            assert.deepEqual(res.body.entries.map((e: any) => e.rank), expected.map((_, i) => i + 1), mode);
        }

        // Aliases and a per-skill board inside a mode.
        assert.equal((await json("/api/hiscores?mode=UIM")).body.mode, "ultimate");
        assert.equal((await json("/api/hiscores?mode=hcim")).body.mode, "hardcore");
        const ironAttack = await json("/api/hiscores?mode=ironman&skill=attack");
        assert.deepEqual(names(ironAttack.body), ["iron admin", "ivy", "ian"]);
        assert.equal(ironAttack.body.entries[0].level, 99);
        assert.equal(ironAttack.body.entries[1].level, 60);

        // Staff are ranked in their real game mode.
        assert.equal((await json("/api/hiscores?mode=ironman&name=iron%20admin")).body.found, true);
        assert.equal((await json("/api/hiscores?mode=normal&name=iron%20admin")).body.found, false);
        assert.equal((await json("/api/hiscores?mode=hardcore&name=hc%20owner")).body.found, true);

        // Tutorial Island and other-profile saves stay out of every mode.
        for (const mode of ["all", "ironman", "hardcore", "ultimate"]) {
            const text = JSON.stringify((await json("/api/hiscores?mode=" + mode + "&limit=500")).body);
            for (const hidden of ["uim newbie", "league iron"]) {
                assert.ok(!text.includes('"' + hidden + '"'), hidden + " must not be ranked in " + mode);
            }
            for (const secret of [SECRET, "discord-secret", "private-token", "passwordHash"]) {
                assert.ok(!text.includes(secret), mode + " leaked " + secret);
            }
        }
        const lookup = await json("/api/hiscores?mode=normal&name=ivy");
        assert.equal(lookup.body.found, false, "an Ironman is not found in the Normal mode");
        assert.equal((await json("/api/hiscores?mode=ironman&name=ivy")).body.found, true);

        assert.equal((await json("/api/hiscores?mode=deadman")).status, 400);

        // The page carries the mode tabs.
        const page = await (await fetch(run.base + "/hiscores/")).text();
        assert.match(page, /id="mode-tabs"/);
    } finally {
        run.child.kill("SIGTERM");
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("hiscores rank a staff account normally alongside players in every mode tab", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hiscores-staff-"));
    const dir = fakeClient(tmp);
    const dbPath = path.join(tmp, "players.sqlite");
    makeModeDb(dbPath);
    const run = await startServer(dir, dbPath);
    try {
        const json = async (p: string) => (await (await fetch(run.base + p)).json()) as any;
        // An owner-ranked Ironman is first on the overall board and on the Ironman tab, by total level.
        const all = await json("/api/hiscores?skill=overall");
        assert.equal(all.staffHidden, false);
        assert.deepEqual(all.entries[0] && [all.entries[0].rank, all.entries[0].name, all.entries[0].modeKey], [1, "hc owner", "hardcore"]);
        const iron = await json("/api/hiscores?mode=ironman&name=iron%20admin");
        assert.equal(iron.found, true);
        assert.equal(iron.entries[0].rank, 1);
        const owner = await json("/api/hiscores?mode=all&name=hc%20owner");
        assert.equal(owner.found, true);
        assert.equal(owner.entries[0].rank, 1);
        // Staff entries expose the same public fields as everyone else, and no rank id.
        assert.deepEqual(Object.keys(owner.entries[0]).sort(), ["level", "mode", "modeKey", "name", "rank", "xp"]);
    } finally {
        run.child.kill("SIGTERM");
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("personal hiscores (?player=) list every skill's rank, level and XP and boss kills, with the mode and tutorial rules", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hiscores-personal-"));
    const dir = fakeClient(tmp);
    const dbPath = path.join(tmp, "players.sqlite");
    makeDb(dbPath);
    const run = await startServer(dir, dbPath);
    try {
        const json = async (p: string) => (await (await fetch(run.base + p)).json()) as any;
        const alice = await json("/api/hiscores?player=alice");
        assert.equal(alice.found, true);
        assert.equal(alice.player.name, "alice");
        assert.equal(alice.player.skills.length, 25, "overall plus 24 skills");
        assert.equal(alice.player.skills[0].key, "overall");
        assert.equal(alice.player.skills.at(-1).key, "sailing");
        for (const row of alice.player.skills) {
            for (const field of ["rank", "level", "xp"]) assert.equal(typeof row[field], "number", `${row.key} ${field}`);
        }
        // Alice (level 50) is behind bob and carol (70) and the level 99 staff, ahead of mod mike (30).
        const overall = await json("/api/hiscores?skill=overall");
        const aliceRow = overall.entries.find((e: any) => e.name === "alice");
        assert.equal(alice.player.skills[0].rank, aliceRow.rank);
        assert.equal(alice.player.skills[0].level, aliceRow.level);
        // Each skill's rank matches that skill's own ranking board.
        for (const key of ["attack", "sailing"]) {
            const board = await json("/api/hiscores?skill=" + key + "&limit=500");
            const row = board.entries.find((e: any) => e.name === "alice");
            const mine = alice.player.skills.find((s: any) => s.key === key);
            assert.deepEqual([mine.rank, mine.level, mine.xp], [row.rank, row.level, row.xp], key);
        }
        assert.ok(Array.isArray(alice.player.bosses) && alice.player.bosses.length > 0);
        // Mode filter ranks within the mode.
        const bobIron = await json("/api/hiscores?player=bob&mode=ironman");
        assert.equal(bobIron.found, true);
        assert.equal(bobIron.player.skills[0].rank, 1);
        // Tutorial Island and unknown players are not found.
        assert.equal((await json("/api/hiscores?player=newbie")).found, false);
        assert.equal((await json("/api/hiscores?player=nobody")).player, null);
        // The page files carry the personal view.
        const js = await (await fetch(run.base + "/hiscores/hiscores.js")).text();
        assert.match(js, /renderPersonal/);
        const html = await (await fetch(run.base + "/hiscores/")).text();
        assert.match(html, /personal-bosses/);
    } finally {
        run.child.kill("SIGTERM");
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
