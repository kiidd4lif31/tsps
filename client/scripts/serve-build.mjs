#!/usr/bin/env node
/**
 * Zero-dependency static server for the production client build (client/build).
 *
 *   node scripts/serve-build.mjs                 serve client/build
 *   node scripts/serve-build.mjs --precompress   write .gz/.br next to text assets (run after build)
 *
 * Env: PORT (3000), HOST (0.0.0.0, use 127.0.0.1 for local-only),
 *      CACHE_DIR (optional: serve /caches/* from this directory; defaults to server/caches
 *      when the build has no caches/ folder).
 *
 * Mirrors vercel.json: cross-origin isolation headers (COEP only for Chromium-family browsers,
 * not the iOS wrappers) and an SPA fallback to index.html.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "build");
const COMPRESSIBLE = new Set([".js", ".css", ".html", ".json", ".svg", ".wasm", ".txt"]);

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".wasm": "application/wasm",
    ".txt": "text/plain; charset=utf-8",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
};

if (!fs.existsSync(root)) {
    console.error(`[serve-build] ${root} does not exist. Run the client build first.`);
    process.exit(1);
}

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "caches") walk(full, out); // game cache is already compressed
        } else {
            out.push(full);
        }
    }
    return out;
}

if (process.argv.includes("--precompress")) {
    let count = 0;
    for (const file of walk(root)) {
        if (!COMPRESSIBLE.has(path.extname(file).toLowerCase())) continue;
        const data = fs.readFileSync(file);
        if (data.length < 1024) continue;
        fs.writeFileSync(file + ".gz", zlib.gzipSync(data, { level: 9 }));
        fs.writeFileSync(
            file + ".br",
            zlib.brotliCompressSync(data, {
                params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
            })
        );
        count++;
    }
    console.log(`[serve-build] precompressed ${count} files`);
    process.exit(0);
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
// /caches/ is served from CACHE_DIR if set, else from build/caches if the build contains it,
// else from the server's cache folder (server/caches, filled by server/scripts/ensure-cache.ts).
const SERVER_CACHES = path.resolve(root, "..", "..", "server", "caches");
const CACHE_DIR = process.env.CACHE_DIR
    ? path.resolve(process.env.CACHE_DIR)
    : !fs.existsSync(path.join(root, "caches")) && fs.existsSync(SERVER_CACHES)
      ? SERVER_CACHES
      : null;

function isolationHeaders(userAgent) {
    const headers = {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Resource-Policy": "same-origin",
        Vary: "User-Agent, Accept-Encoding",
    };
    if (/(Chrome|Chromium|Edg|OPR)\//.test(userAgent) && !/(CriOS|FxiOS|EdgiOS)/.test(userAgent)) {
        headers["Cross-Origin-Embedder-Policy"] = "require-corp";
    }
    return headers;
}

function statOrNull(file) {
    try {
        return fs.statSync(file);
    } catch {
        return null;
    }
}

/** Maps a URL path to a file inside the served roots, or null if it escapes them. */
function resolveFile(urlPath) {
    let rel;
    try {
        rel = decodeURIComponent(urlPath);
    } catch {
        return null;
    }
    if (rel.includes("\0")) return null;
    if (rel.split("/").some((segment) => segment.startsWith("."))) return null; // no dotfiles (locks etc.)
    let base = root;
    if (CACHE_DIR && rel.startsWith("/caches/")) {
        base = CACHE_DIR;
        rel = rel.slice("/caches".length);
    }
    const file = path.normalize(path.join(base, rel));
    if (file !== base && !file.startsWith(base + path.sep)) return null;
    return file;
}

function cacheControl(urlPath) {
    if (urlPath.startsWith("/static/")) return "public, max-age=31536000, immutable";
    if (urlPath.startsWith("/caches/")) return "public, max-age=86400";
    return "no-cache"; // index.html and friends: always revalidate (cheap 304 via ETag)
}

function respond(req, res, status, headers, body) {
    res.writeHead(status, headers);
    res.end(req.method === "HEAD" ? undefined : body);
}

function acceptedEncodings(header) {
    const weights = new Map();
    for (const entry of header.split(",")) {
        const match = /^[ \t]*(br|gzip|x-gzip|\*)[ \t]*(?:;[ \t]*q[ \t]*=[ \t]*(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)[ \t]*)?$/i.exec(entry);
        if (match) {
            const coding = match[1].toLowerCase();
            weights.set(coding === "x-gzip" ? "gzip" : coding, match[2] === undefined ? 1 : Number(match[2]));
        }
    }
    return [["br", ".br"], ["gzip", ".gz"]]
        .map(([encoding, suffix]) => ({
            encoding,
            suffix,
            quality: weights.get(encoding) ?? weights.get("*") ?? 0,
        }))
        .filter(({ quality }) => quality > 0)
        // Stable sorting keeps the existing Brotli preference when weights tie.
        .sort((a, b) => b.quality - a.quality);
}

function sendFile(req, res, urlPath, file, stat) {
    const ext = path.extname(file).toLowerCase();
    const headers = {
        ...isolationHeaders(req.headers["user-agent"] || ""),
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Accept-Ranges": "bytes",
        "Cache-Control": cacheControl(urlPath),
        ETag: `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
    };

    if (req.headers["if-none-match"] === headers.ETag) {
        return respond(req, res, 304, headers);
    }

    let target = file;
    let size = stat.size;
    const range = req.headers.range;

    if (!range && COMPRESSIBLE.has(ext)) {
        for (const { encoding, suffix } of acceptedEncodings(req.headers["accept-encoding"] || "")) {
            const compressed = statOrNull(file + suffix);
            if (compressed) {
                target = file + suffix;
                size = compressed.size;
                headers["Content-Encoding"] = encoding;
                break;
            }
        }
    }

    let start = 0;
    let end = size - 1;
    let status = 200;
    if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match && (match[1] || match[2])) {
            if (match[1]) {
                start = Number(match[1]);
                if (match[2]) end = Math.min(Number(match[2]), size - 1);
            } else {
                start = Math.max(0, size - Number(match[2])); // suffix range
            }
            if (start > end || start >= size) {
                headers["Content-Range"] = `bytes */${size}`;
                return respond(req, res, 416, headers);
            }
            status = 206;
            headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
        }
    }

    headers["Content-Length"] = end - start + 1;
    res.writeHead(status, headers);
    if (req.method === "HEAD") return res.end();
    const stream = fs.createReadStream(target, { start, end });
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
}

// ---- Hiscores (/hiscores/ and /api/hiscores) ----
/** Skills in the order the server stores them (Skill.VALUES: save order, index = position). */
const SKILLS = [
    { key: "attack", name: "Attack", index: 0 },
    { key: "defence", name: "Defence", index: 1 },
    { key: "strength", name: "Strength", index: 2 },
    { key: "hitpoints", name: "Hitpoints", index: 3 },
    { key: "ranged", name: "Ranged", index: 4 },
    { key: "prayer", name: "Prayer", index: 5 },
    { key: "magic", name: "Magic", index: 6 },
    { key: "cooking", name: "Cooking", index: 7 },
    { key: "woodcutting", name: "Woodcutting", index: 8 },
    { key: "fletching", name: "Fletching", index: 9 },
    { key: "fishing", name: "Fishing", index: 10 },
    { key: "firemaking", name: "Firemaking", index: 11 },
    { key: "crafting", name: "Crafting", index: 12 },
    { key: "smithing", name: "Smithing", index: 13 },
    { key: "mining", name: "Mining", index: 14 },
    { key: "herblore", name: "Herblore", index: 15 },
    { key: "agility", name: "Agility", index: 16 },
    { key: "thieving", name: "Thieving", index: 17 },
    { key: "slayer", name: "Slayer", index: 18 },
    { key: "farming", name: "Farming", index: 19 },
    { key: "runecraft", name: "Runecraft", index: 20 },
    { key: "hunter", name: "Hunter", index: 22 },
    { key: "construction", name: "Construction", index: 21 },
    { key: "sailing", name: "Sailing", index: 23 },
];

const SKILL_COUNT = 24;
/** Admin (2), Owner (3), Developer (4). Moderator (1) stays ranked, as OSRS ranks its player mods. */
const STAFF_RANK_FROM = 2;
/** tutorial-island:progress is the OSRS tutorial varp: 1..680 on the island, 1000 when done (0 = not started). */
const TUTORIAL_COMPLETED = 1000;
const TUTORIAL_ATTRIBUTE = "tutorial-island:progress";
const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 100;

const MODE_LABELS = {
    ironman: "Ironman",
    ultimate: "Ultimate Ironman",
    hardcore: "Hardcore Ironman",
    group: "Group Ironman",
    "group-hardcore": "Hardcore Group Ironman",
    "group-unranked": "Unranked Group Ironman",
};
/** Game modes the mode= filter accepts, from plugins/modes/data/ironman.json ("none" = a normal account). */
const MODES = [
    { key: "all", name: "All" },
    { key: "normal", name: "Normal" },
    { key: "ironman", name: "Ironman" },
    { key: "hardcore", name: "Hardcore Ironman" },
    { key: "ultimate", name: "Ultimate Ironman" },
    { key: "group", name: "Group Ironman" },
    { key: "group-hardcore", name: "Hardcore Group Ironman" },
    { key: "group-unranked", name: "Unranked Group Ironman" },
];
const MODE_ALIASES = {
    "": "all",
    standard: "normal",
    none: "normal",
    hcim: "hardcore",
    hardcoreironman: "hardcore",
    uim: "ultimate",
    ultimateironman: "ultimate",
    gim: "group",
    groupironman: "group",
    hcgim: "group-hardcore",
};

/** Returns the canonical mode key, "all" when absent, or undefined when unknown. */
function findMode(value) {
    const raw = String(value ?? "").trim().toLowerCase();
    const compact = raw.replace(/[\s_-]+/g, "");
    if (MODE_ALIASES[compact] !== undefined) return MODE_ALIASES[compact];
    const dashed = raw.replace(/[\s_]+/g, "-");
    return MODES.some((mode) => mode.key === dashed) ? dashed : undefined;
}

function xpForLevel(level) {
    let points = 0;
    for (let l = 1; l < level; l++) points += Math.floor(l + 300 * Math.pow(2, l / 7));
    return Math.floor(points / 4);
}
const XP_TABLE = Array.from({ length: 127 }, (_, i) => (i <= 1 ? 0 : xpForLevel(i)));

/** The level an XP amount gives (1-126), used when a save has no maxLevel entry. */
function levelForXp(xp, skillIndex) {
    let level = skillIndex === 3 ? 10 : 1;
    while (level < 126 && XP_TABLE[level + 1] <= xp) level++;
    return level;
}

function numberOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function displayName(username, save) {
    const raw = typeof save.displayName === "string" && save.displayName.trim() ? save.displayName : username;
    return raw.replace(/_/g, " ").trim();
}

/**
 * Turns one save row into a public hiscores entry, or null when the account isn't ranked:
 * another profile's character (league:, hardcore:, ...), an unmade character, staff, or an
 * account still on Tutorial Island.
 */
function entryFromSave(username, save, { showStaff = false } = {}) {
    if (typeof username !== "string" || !username || username.includes(":")) return null;
    if (!save || typeof save !== "object" || save.unmade === true) return null;
    const rankId = numberOr(save.rankId, 0);
    if (!showStaff && rankId >= STAFF_RANK_FROM) return null;
    const attributes = save.attributes && typeof save.attributes === "object" ? save.attributes : {};
    const tutorial = attributes[TUTORIAL_ATTRIBUTE];
    if (tutorial !== undefined && tutorial !== null) {
        const progress = Number(tutorial);
        if (Number.isFinite(progress) && progress >= 1 && progress < TUTORIAL_COMPLETED) return null;
    }
    const skills = save.skills && typeof save.skills === "object" ? save.skills : {};
    const xpArr = Array.isArray(skills.experience) ? skills.experience : [];
    const maxArr = Array.isArray(skills.maxLevel) ? skills.maxLevel : [];
    const xp = [];
    const levels = [];
    for (let i = 0; i < SKILL_COUNT; i++) {
        const x = Math.max(0, Math.floor(numberOr(xpArr[i], 0)));
        const lvl = Math.max(1, Math.min(126, Math.floor(numberOr(maxArr[i], levelForXp(x, i)))));
        xp.push(x);
        levels.push(lvl);
    }
    const modeKey = typeof attributes["ironman:mode"] === "string" ? attributes["ironman:mode"] : "none";
    return {
        name: displayName(username, save),
        key: username.toLowerCase(),
        mode: MODE_LABELS[modeKey] ?? null,
        modeKey: MODE_LABELS[modeKey] ? modeKey : "normal",
        levels,
        xp,
        totalLevel: levels.reduce((a, b) => a + b, 0),
        totalXp: xp.reduce((a, b) => a + b, 0),
    };
}

/** Reads every ranked account from the saves database (read-only). */
function readEntries(dbPath, options = {}) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
        db.exec("PRAGMA busy_timeout = 3000;");
        const rows = db.prepare("SELECT username, save_json, updated_at FROM player_saves").all();
        const entries = [];
        let latest = null;
        for (const row of rows) {
            if (typeof row.updated_at === "string" && (latest === null || row.updated_at > latest)) latest = row.updated_at;
            let save;
            try {
                save = JSON.parse(row.save_json);
            } catch {
                continue;
            }
            const entry = entryFromSave(row.username, save, options);
            if (entry) entries.push(entry);
        }
        return { entries, latestSave: latest };
    } finally {
        db.close();
    }
}

function byName(a, b) {
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** Overall: highest total level, then highest total XP (OSRS order). */
function sortOverall(entries) {
    return [...entries].sort((a, b) => b.totalLevel - a.totalLevel || b.totalXp - a.totalXp || byName(a, b));
}

/** One skill: highest XP, then name. */
function sortSkill(entries, index) {
    return [...entries].sort((a, b) => b.xp[index] - a.xp[index] || b.levels[index] - a.levels[index] || byName(a, b));
}

function findSkill(value) {
    const key = String(value ?? "overall").trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (!key || key === "overall" || key === "total") return null;
    const alias = key === "runecrafting" ? "runecraft" : key;
    return SKILLS.find((skill) => skill.key === alias) ?? undefined;
}

function clampInt(value, fallback, min, max) {
    const n = Number.parseInt(value ?? "", 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

function normaliseSearch(value) {
    return String(value ?? "").replace(/_/g, " ").trim().toLowerCase().slice(0, 32);
}

function createHiscores({ dbPath, cacheMs = 30_000, showStaff = false, now = () => Date.now() }) {
    let cache = null;
    let cachedAt = 0;

    function load() {
        const t = now();
        if (cache && t - cachedAt < cacheMs) return cache;
        if (!fs.existsSync(dbPath)) {
            cache = { entries: [], latestSave: null, missing: true };
        } else {
            cache = { ...readEntries(dbPath, { showStaff }), missing: false };
        }
        cachedAt = t;
        return cache;
    }

    /** Builds the JSON body for a query (URLSearchParams). Returns { status, body }. */
    function query(params) {
        const skill = findSkill(params.get("skill"));
        if (skill === undefined) {
            return { status: 400, body: { error: "Unknown skill", skills: ["overall", ...SKILLS.map((s) => s.key)] } };
        }
        const limit = clampInt(params.get("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
        const offset = clampInt(params.get("offset"), 0, 0, 1_000_000);
        const search = normaliseSearch(params.get("name"));
        const mode = findMode(params.get("mode"));
        if (mode === undefined) {
            return { status: 400, body: { error: "Unknown mode", modes: MODES.map((m) => m.key) } };
        }
        let data;
        try {
            data = load();
        } catch (error) {
            console.error("[hiscores] could not read player saves:", error?.message ?? error);
            return { status: 503, body: { error: "Hiscores are unavailable right now" } };
        }
        // Ranks are within the chosen mode, as on the OSRS Ironman hiscores.
        const pool = mode === "all" ? data.entries : data.entries.filter((entry) => entry.modeKey === mode);
        const ranked = skill ? sortSkill(pool, skill.index) : sortOverall(pool);
        const rows = ranked.map((entry, i) => ({
            rank: i + 1,
            name: entry.name,
            mode: entry.mode,
            modeKey: entry.modeKey,
            level: skill ? entry.levels[skill.index] : entry.totalLevel,
            xp: skill ? entry.xp[skill.index] : entry.totalXp,
        }));
        let selected = rows;
        let found = undefined;
        if (search) {
            const hit = rows.find((row) => row.name.toLowerCase() === search);
            found = hit ?? null;
            selected = hit ? [hit] : [];
        }
        return {
            status: 200,
            body: {
                skill: skill ? skill.key : "overall",
                skillName: skill ? skill.name : "Overall",
                mode,
                modeName: MODES.find((m) => m.key === mode).name,
                modes: MODES,
                total: rows.length,
                offset: search ? 0 : offset,
                limit,
                entries: search ? selected : rows.slice(offset, offset + limit),
                ...(search ? { search, found: found !== null } : {}),
                skills: [{ key: "overall", name: "Overall" }, ...SKILLS.map(({ key, name }) => ({ key, name }))],
                staffHidden: !showStaff,
                latestSave: data.latestSave,
                generatedAt: new Date(cachedAt).toISOString(),
            },
        };
    }

    return { query, invalidate: () => (cache = null) };
}

const PAGE_FILES = {
    "": ["index.html", "text/html; charset=utf-8"],
    "/": ["index.html", "text/html; charset=utf-8"],
    "/index.html": ["index.html", "text/html; charset=utf-8"],
    "/hiscores.css": ["hiscores.css", "text/css; charset=utf-8"],
    "/hiscores.js": ["hiscores.js", "text/javascript; charset=utf-8"],
};

/**
 * Handles /hiscores* and /api/hiscores for serve-build. Returns true when it answered.
 * pageDir is where the page's files live (client/build/hiscores, or client/public/hiscores).
 */
function createHiscoresHandler({ pageDir, dbPath, cacheMs, showStaff }) {
    const hiscores = createHiscores({ dbPath, cacheMs, showStaff });
    return function handle(req, res, url) {
        let pathname;
        try {
            pathname = decodeURIComponent(url.pathname);
        } catch {
            return false;
        }
        // The client build lives under /play (homepage), so accept that prefix too.
        if (pathname.startsWith("/play/hiscores") || pathname === "/play/api/hiscores") pathname = pathname.slice("/play".length);

        if (pathname === "/api/hiscores") {
            if (req.method !== "GET" && req.method !== "HEAD") {
                res.writeHead(405, { Allow: "GET, HEAD" });
                res.end();
                return true;
            }
            const { status, body } = hiscores.query(url.searchParams);
            const json = JSON.stringify(body);
            res.writeHead(status, {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-cache",
                "X-Content-Type-Options": "nosniff",
                "Content-Length": Buffer.byteLength(json),
            });
            res.end(req.method === "HEAD" ? undefined : json);
            return true;
        }

        if (pathname === "/hiscores" || pathname.startsWith("/hiscores/")) {
            if (req.method !== "GET" && req.method !== "HEAD") {
                res.writeHead(405, { Allow: "GET, HEAD" });
                res.end();
                return true;
            }
            if (pathname === "/hiscores") {
                res.writeHead(301, { Location: "/hiscores/" + url.search });
                res.end();
                return true;
            }
            const file = PAGE_FILES[pathname.slice("/hiscores".length)];
            const full = file ? path.join(pageDir, file[0]) : null;
            if (!full || !fs.existsSync(full)) {
                res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
                res.end(req.method === "HEAD" ? undefined : "Not found");
                return true;
            }
            const data = fs.readFileSync(full);
            res.writeHead(200, {
                "Content-Type": file[1],
                "Cache-Control": "no-cache",
                "X-Content-Type-Options": "nosniff",
                "Content-Length": data.length,
            });
            res.end(req.method === "HEAD" ? undefined : data);
            return true;
        }
        return false;
    };
}

// Hiscores: the page comes from the build, or from public/ before a rebuild copied it there.
const HISCORES_BUILD_DIR = path.join(root, "hiscores");
const HISCORES_PAGE_DIR = fs.existsSync(path.join(HISCORES_BUILD_DIR, "index.html"))
    ? HISCORES_BUILD_DIR
    : path.resolve(root, "..", "public", "hiscores");
const handleHiscores = createHiscoresHandler({
    pageDir: HISCORES_PAGE_DIR,
    dbPath: process.env.HISCORES_DB
        ? path.resolve(process.env.HISCORES_DB)
        : path.resolve(root, "..", "..", "server", "data", "saves", "players.sqlite"),
    cacheMs: Number(process.env.HISCORES_CACHE_MS) > 0 ? Number(process.env.HISCORES_CACHE_MS) : 30_000,
    showStaff: process.env.HISCORES_SHOW_STAFF === "1",
});

const server = http.createServer((req, res) => {
    const hiscoresUrl = new URL(req.url || "/", "http://localhost");
    if (handleHiscores(req, res, hiscoresUrl)) return;
    if (req.method !== "GET" && req.method !== "HEAD") {
        return respond(req, res, 405, { Allow: "GET, HEAD" });
    }
    const urlPath = new URL(req.url || "/", "http://localhost").pathname;
    const notFound = () =>
        respond(req, res, 404, {
            ...isolationHeaders(req.headers["user-agent"] || ""),
            "Content-Type": "text/plain; charset=utf-8",
        }, "Not found");

    let file = resolveFile(urlPath);
    if (!file) return notFound();

    let stat = statOrNull(file);
    if (stat?.isDirectory()) {
        file = path.join(file, "index.html");
        stat = statOrNull(file);
    }
    if (stat?.isFile()) return sendFile(req, res, urlPath, file, stat);

    // Missing assets and cache files must 404 (so the client sees a real error);
    // anything else is a client-side route and gets the SPA shell.
    if (urlPath.startsWith("/caches/") || path.extname(urlPath)) return notFound();
    const index = path.join(root, "index.html");
    const indexStat = statOrNull(index);
    if (!indexStat) return notFound();
    return sendFile(req, res, "/index.html", index, indexStat);
});

server.keepAliveTimeout = 30_000;
server.listen(PORT, HOST, () => {
    console.log(`[serve-build] serving ${root} on http://${HOST}:${PORT}`);
    if (CACHE_DIR) console.log(`[serve-build] /caches/ -> ${CACHE_DIR}`);
});
