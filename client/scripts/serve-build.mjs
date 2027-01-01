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
    // Unhashed image names (kirk-scape-login-bg.webp, water textures): reuse for a week, then revalidate.
    if (urlPath.startsWith("/images/")) return "public, max-age=604800";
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
// Staff accounts (Moderator, Admin, Owner, Developer) are ranked like everyone else, in their own game mode.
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

/**
 * Boss kill counts come from the Combat Achievements count saved per player
 * (attributes["combat-achievements:kills"], keyed by the boss-page name; older saves keyed it by number,
 * read through the keys of the cache they were written on). Raids are counted by completions there.
 * Copied from server/plugins/achievements/combatachievements/data/bosses.json and legacy-monster-keys.json,
 * because this script also runs from a copied client folder. "Other" is left out: it is not a boss.
 */
const BOSS_KC_ATTRIBUTE = "combat-achievements:kills";
const BOSSES = [
    { key: "aberrant-spectres", stored: "Aberrant Spectres", name: "Aberrant Spectres" },
    { key: "abyssal-sire", stored: "Abyssal Sire", name: "Abyssal Sire" },
    { key: "alchemical-hydra", stored: "Alchemical Hydra", name: "Alchemical Hydra" },
    { key: "amoxliatl", stored: "Amoxliatl", name: "Amoxliatl" },
    { key: "araxxor", stored: "Araxxor", name: "Araxxor" },
    { key: "barrows", stored: "Barrows", name: "Barrows" },
    { key: "basilisk-knights", stored: "Basilisk Knights", name: "Basilisk Knights" },
    { key: "black-dragons", stored: "Black Dragons", name: "Black Dragons" },
    { key: "bloodvelds", stored: "Bloodvelds", name: "Bloodvelds" },
    { key: "brutal-black-dragons", stored: "Brutal Black Dragons", name: "Brutal Black Dragons" },
    { key: "brutus", stored: "Brutus", name: "Brutus" },
    { key: "bryophyta", stored: "Bryophyta", name: "Bryophyta" },
    { key: "callisto", stored: "Callisto", name: "Callisto" },
    { key: "cerberus", stored: "Cerberus", name: "Cerberus" },
    { key: "chambers-of-xeric", stored: "Chambers of Xeric", name: "Chambers of Xeric" },
    { key: "chaos-elemental", stored: "Chaos Elemental", name: "Chaos Elemental" },
    { key: "chaos-fanatic", stored: "Chaos Fanatic", name: "Chaos Fanatic" },
    { key: "cm-chambers-of-xeric", stored: "CM: Chambers of Xeric", name: "CM: Chambers of Xeric" },
    { key: "commander-zilyana", stored: "Commander Zilyana", name: "Commander Zilyana" },
    { key: "corporeal-beast", stored: "Corporeal Beast", name: "Corporeal Beast" },
    { key: "corrupted-hunllef", stored: "Corrupted Hunllef", name: "Corrupted Hunllef" },
    { key: "crazy-archaeologist", stored: "Crazy Archaeologist", name: "Crazy Archaeologist" },
    { key: "crystalline-hunllef", stored: "Crystalline Hunllef", name: "Crystalline Hunllef" },
    { key: "dk-prime", stored: "DK: Prime", name: "Dagannoth Prime" },
    { key: "dk-rex", stored: "DK: Rex", name: "Dagannoth Rex" },
    { key: "dk-supreme", stored: "DK: Supreme", name: "Dagannoth Supreme" },
    { key: "demonic-gorillas", stored: "Demonic Gorillas", name: "Demonic Gorillas" },
    { key: "deranged-archaeologist", stored: "Deranged Archaeologist", name: "Deranged Archaeologist" },
    { key: "doom-of-mokhaiotl", stored: "Doom of Mokhaiotl", name: "Doom of Mokhaiotl" },
    { key: "duke-sucellus", stored: "Duke Sucellus", name: "Duke Sucellus" },
    { key: "em-theatre-of-blood", stored: "EM: Theatre of Blood", name: "EM: Theatre of Blood" },
    { key: "em-tombs-of-amascut", stored: "EM: Tombs of Amascut", name: "EM: Tombs of Amascut" },
    { key: "fire-giants", stored: "Fire Giants", name: "Fire Giants" },
    { key: "fortis-colosseum", stored: "Fortis Colosseum", name: "Fortis Colosseum" },
    { key: "fragment-of-seren", stored: "Fragment of Seren", name: "Fragment of Seren" },
    { key: "galvek", stored: "Galvek", name: "Galvek" },
    { key: "gargoyles", stored: "Gargoyles", name: "Gargoyles" },
    { key: "general-graardor", stored: "General Graardor", name: "General Graardor" },
    { key: "giant-mole", stored: "Giant Mole", name: "Giant Mole" },
    { key: "giants", stored: "Giants", name: "Giants" },
    { key: "glough", stored: "Glough", name: "Glough" },
    { key: "greater-demons", stored: "Greater Demons", name: "Greater Demons" },
    { key: "grotesque-guardians", stored: "Grotesque Guardians", name: "Grotesque Guardians" },
    { key: "hellhounds", stored: "Hellhounds", name: "Hellhounds" },
    { key: "hespori", stored: "Hespori", name: "Hespori" },
    { key: "hm-theatre-of-blood", stored: "HM: Theatre of Blood", name: "HM: Theatre of Blood" },
    { key: "k-ril-tsutsaroth", stored: "K'ril Tsutsaroth", name: "K'ril Tsutsaroth" },
    { key: "kalphite-queen", stored: "Kalphite Queen", name: "Kalphite Queen" },
    { key: "king-black-dragon", stored: "King Black Dragon", name: "King Black Dragon" },
    { key: "kraken", stored: "Kraken", name: "Kraken" },
    { key: "kree-arra", stored: "Kree'arra", name: "Kree'arra" },
    { key: "kurasks", stored: "Kurasks", name: "Kurasks" },
    { key: "lizardman-shamans", stored: "Lizardman Shamans", name: "Lizardman Shamans" },
    { key: "maggot-king", stored: "Maggot King", name: "Maggot King" },
    { key: "moons-of-peril", stored: "Moons of Peril", name: "Moons of Peril" },
    { key: "nex", stored: "Nex", name: "Nex" },
    { key: "obor", stored: "Obor", name: "Obor" },
    { key: "phantom-muspah", stored: "Phantom Muspah", name: "Phantom Muspah" },
    { key: "phosani-s-nightmare", stored: "Phosani's Nightmare", name: "Phosani's Nightmare" },
    { key: "royal-titans", stored: "Royal Titans", name: "Royal Titans" },
    { key: "sarachnis", stored: "Sarachnis", name: "Sarachnis" },
    { key: "scorpia", stored: "Scorpia", name: "Scorpia" },
    { key: "scurrius", stored: "Scurrius", name: "Scurrius" },
    { key: "shellbane-gryphon", stored: "Shellbane Gryphon", name: "Shellbane Gryphon" },
    { key: "skeletal-wyverns", stored: "Skeletal Wyverns", name: "Skeletal Wyverns" },
    { key: "skotizo", stored: "Skotizo", name: "Skotizo" },
    { key: "tempoross", stored: "Tempoross", name: "Tempoross" },
    { key: "fractured-archive-the", stored: "Fractured Archive, The", name: "The Fractured Archive" },
    { key: "hueycoatl-the", stored: "Hueycoatl, The", name: "The Hueycoatl" },
    { key: "leviathan-the", stored: "Leviathan, The", name: "The Leviathan" },
    { key: "mad-angel-the", stored: "Mad Angel, The", name: "The Mad Angel" },
    { key: "mimic-the", stored: "Mimic, The", name: "The Mimic" },
    { key: "nightmare-the", stored: "Nightmare, The", name: "The Nightmare" },
    { key: "whisperer-the", stored: "Whisperer, The", name: "The Whisperer" },
    { key: "theatre-of-blood", stored: "Theatre of Blood", name: "Theatre of Blood" },
    { key: "thermonuclear-smoke-devil", stored: "Thermonuclear Smoke Devil", name: "Thermonuclear Smoke Devil" },
    { key: "tombs-of-amascut", stored: "Tombs of Amascut", name: "Tombs of Amascut" },
    { key: "tormented-demons", stored: "Tormented Demons", name: "Tormented Demons" },
    { key: "tzhaar-ket-rak", stored: "TzHaar-Ket-Rak", name: "TzHaar-Ket-Rak" },
    { key: "tzkal-zuk", stored: "TzKal-Zuk", name: "TzKal-Zuk" },
    { key: "tztok-jad", stored: "TzTok-Jad", name: "TzTok-Jad" },
    { key: "vardorvis", stored: "Vardorvis", name: "Vardorvis" },
    { key: "venenatis", stored: "Venenatis", name: "Venenatis" },
    { key: "vet-ion", stored: "Vet'ion", name: "Vet'ion" },
    { key: "vorkath", stored: "Vorkath", name: "Vorkath" },
    { key: "wintertodt", stored: "Wintertodt", name: "Wintertodt" },
    { key: "wyrms", stored: "Wyrms", name: "Wyrms" },
    { key: "xm-tombs-of-amascut", stored: "XM: Tombs of Amascut", name: "XM: Tombs of Amascut" },
    { key: "yama", stored: "Yama", name: "Yama" },
    { key: "zalcano", stored: "Zalcano", name: "Zalcano" },
    { key: "zulrah", stored: "Zulrah", name: "Zulrah" },
];
const LEGACY_BOSS_KEYS = { "1": "Abyssal Sire", "2": "Alchemical Hydra", "3": "Amoxliatl", "4": "Araxxor", "5": "Barrows", "6": "Brutus", "7": "Bryophyta", "8": "Callisto", "9": "Cerberus", "10": "Chaos Elemental", "11": "Chaos Fanatic", "12": "Crazy Archaeologist", "13": "Chambers of Xeric", "14": "CM: Chambers of Xeric", "15": "Corporeal Beast", "16": "Commander Zilyana", "17": "Crystalline Hunllef", "18": "Corrupted Hunllef", "19": "DK: Prime", "20": "DK: Rex", "21": "DK: Supreme", "22": "Deranged Archaeologist", "23": "Doom of Mokhaiotl", "24": "Duke Sucellus", "25": "Fortis Colosseum", "26": "General Graardor", "27": "Giant Mole", "28": "Grotesque Guardians", "29": "Hespori", "30": "Hueycoatl, The", "31": "Kalphite Queen", "32": "King Black Dragon", "33": "Kraken", "34": "Kree'arra", "35": "K'ril Tsutsaroth", "36": "Leviathan, The", "37": "Mad Angel, The", "38": "Maggot King", "39": "Mimic, The", "40": "Moons of Peril", "41": "Nex", "42": "Nightmare, The", "43": "Phosani's Nightmare", "44": "Obor", "45": "Phantom Muspah", "46": "Royal Titans", "47": "Scurrius", "48": "Sarachnis", "49": "Scorpia", "50": "Shellbane Gryphon", "51": "Skotizo", "52": "Tempoross", "53": "EM: Theatre of Blood", "54": "Theatre of Blood", "55": "HM: Theatre of Blood", "56": "Thermonuclear Smoke Devil", "57": "EM: Tombs of Amascut", "58": "Tombs of Amascut", "59": "XM: Tombs of Amascut", "60": "TzHaar-Ket-Rak", "61": "TzKal-Zuk", "62": "TzTok-Jad", "63": "Vardorvis", "64": "Venenatis", "65": "Vet'ion", "66": "Vorkath", "67": "Whisperer, The", "68": "Wintertodt", "69": "Yama", "70": "Zalcano", "71": "Zulrah", "72": "Fragment of Seren", "73": "Glough", "74": "Galvek", "75": "Other", "76": "Greater Demons", "77": "Lizardman Shamans", "78": "Wyrms", "79": "Black Dragons", "80": "Fire Giants", "81": "Hellhounds", "82": "Bloodvelds", "83": "Aberrant Spectres", "84": "Demonic Gorillas", "85": "Basilisk Knights", "86": "Gargoyles", "87": "Skeletal Wyverns", "88": "Kurasks", "89": "Brutal Black Dragons", "90": "Giants", "91": "Tormented Demons" };
const BOSS_BY_STORED = new Map(BOSSES.map((boss) => [boss.stored, boss]));

/** { bossKey: kc } for one save, keeping only known bosses with a count above 0. */
function bossKillsFromSave(save) {
    const attributes = save.attributes && typeof save.attributes === "object" ? save.attributes : {};
    const raw = attributes[BOSS_KC_ATTRIBUTE];
    const kills = {};
    if (!raw || typeof raw !== "object") return kills;
    for (const [key, value] of Object.entries(raw)) {
        const stored = /^\d+$/.test(key) ? LEGACY_BOSS_KEYS[key] : key;
        const boss = stored ? BOSS_BY_STORED.get(stored) : undefined;
        if (!boss) continue;
        const kc = Math.floor(numberOr(value, 0));
        if (kc > 0) kills[boss.key] = Math.max(kills[boss.key] ?? 0, kc);
    }
    return kills;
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
 * another profile's character (league:, hardcore:, ...), an unmade character, or an
 * account still on Tutorial Island.
 */
function prestigeFromSave(save) {
    const raw = save?.attributes?.["val:skillPrestige"];
    if (!raw || typeof raw !== "object") {
        return { totalStars: 0, fiveStarCount: 0, totalLifetimeXp: 0, lastPrestigeAt: 0 };
    }
    let totalStars = 0;
    let fiveStarCount = 0;
    if (raw.stars && typeof raw.stars === "object") {
        for (const v of Object.values(raw.stars)) {
            const n = Math.max(0, Math.min(5, Math.floor(Number(v) || 0)));
            if (n > 0) {
                totalStars += n;
                if (n >= 5) fiveStarCount++;
            }
        }
    }
    let totalLifetimeXp = 0;
    if (raw.lifetimeXp && typeof raw.lifetimeXp === "object") {
        for (const v of Object.values(raw.lifetimeXp)) {
            const n = Math.max(0, Math.floor(Number(v) || 0));
            if (n > 0) totalLifetimeXp += n;
        }
    }
    const lastPrestigeAt = Number.isFinite(Number(raw.lastPrestigeAt)) ? Math.floor(Number(raw.lastPrestigeAt)) : 0;
    return { totalStars, fiveStarCount, totalLifetimeXp, lastPrestigeAt };
}


const CLOG_RANK_THRESHOLDS = [
    [1000, "Dragon"],
    [500, "Rune"],
    [250, "Adamant"],
    [100, "Mithril"],
    [50, "Steel"],
    [25, "Iron"],
    [10, "Bronze"],
];

function clogRankNameForCount(uniqueCount) {
    const n = Math.max(0, Math.floor(Number(uniqueCount) || 0));
    for (const [threshold, name] of CLOG_RANK_THRESHOLDS) {
        if (n >= threshold) return name;
    }
    return "Unranked";
}

function collectionLogFromSave(save) {
    const raw = save?.attributes?.["clog.items"];
    if (!raw || typeof raw !== "object") {
        return { uniqueCount: 0, totalCount: 0, rankName: "Unranked" };
    }
    let uniqueCount = 0;
    let totalCount = 0;
    for (const v of Object.values(raw)) {
        const n = Math.floor(Number(v) || 0);
        if (n > 0) {
            uniqueCount++;
            totalCount += n;
        }
    }
    return { uniqueCount, totalCount, rankName: clogRankNameForCount(uniqueCount) };
}

function bossRushFromSave(save) {
    const raw = save?.attributes?.["val:bossRush"];
    if (!raw || typeof raw !== "object") {
        return {
            bestWave: 0, bestWaveTimeMs: 0, totalRuns: 0, totalWavesCleared: 0, bestCashoutGp: 0, totalCashedOutGp: 0,
            duoBestWave: 0, duoBestWaveTimeMs: 0, duoBestPartner: "", duoTotalRuns: 0, duoWavesCleared: 0, duoBestCashoutGp: 0,
            hardBestWave: 0, hardBestWaveTimeMs: 0, hardTotalRuns: 0, hardWavesCleared: 0, hardBestCashoutGp: 0,
            hardDuoBestWave: 0, hardDuoBestWaveTimeMs: 0, hardDuoBestPartner: "", hardDuoTotalRuns: 0, hardDuoWavesCleared: 0, hardDuoBestCashoutGp: 0,
        };
    }
    return {
        bestWave: Math.max(0, Math.floor(Number(raw.bestWave) || 0)),
        bestWaveTimeMs: Math.max(0, Math.floor(Number(raw.bestWaveTimeMs) || 0)),
        totalRuns: Math.max(0, Math.floor(Number(raw.totalRuns) || 0)),
        totalWavesCleared: Math.max(0, Math.floor(Number(raw.totalWavesCleared) || 0)),
        bestCashoutGp: Math.max(0, Math.floor(Number(raw.bestCashoutGp) || 0)),
        totalCashedOutGp: Math.max(0, Math.floor(Number(raw.totalCashedOutGp) || 0)),
        duoBestWave: Math.max(0, Math.floor(Number(raw.duoBestWave) || 0)),
        duoBestWaveTimeMs: Math.max(0, Math.floor(Number(raw.duoBestWaveTimeMs) || 0)),
        duoBestPartner: typeof raw.duoBestPartner === "string" ? raw.duoBestPartner.slice(0, 32) : "",
        duoTotalRuns: Math.max(0, Math.floor(Number(raw.duoTotalRuns) || 0)),
        duoWavesCleared: Math.max(0, Math.floor(Number(raw.duoWavesCleared) || 0)),
        duoBestCashoutGp: Math.max(0, Math.floor(Number(raw.duoBestCashoutGp) || 0)),
        hardBestWave: Math.max(0, Math.floor(Number(raw.hardBestWave) || 0)),
        hardBestWaveTimeMs: Math.max(0, Math.floor(Number(raw.hardBestWaveTimeMs) || 0)),
        hardTotalRuns: Math.max(0, Math.floor(Number(raw.hardTotalRuns) || 0)),
        hardWavesCleared: Math.max(0, Math.floor(Number(raw.hardWavesCleared) || 0)),
        hardBestCashoutGp: Math.max(0, Math.floor(Number(raw.hardBestCashoutGp) || 0)),
        hardDuoBestWave: Math.max(0, Math.floor(Number(raw.hardDuoBestWave) || 0)),
        hardDuoBestWaveTimeMs: Math.max(0, Math.floor(Number(raw.hardDuoBestWaveTimeMs) || 0)),
        hardDuoBestPartner: typeof raw.hardDuoBestPartner === "string" ? raw.hardDuoBestPartner.slice(0, 32) : "",
        hardDuoTotalRuns: Math.max(0, Math.floor(Number(raw.hardDuoTotalRuns) || 0)),
        hardDuoWavesCleared: Math.max(0, Math.floor(Number(raw.hardDuoWavesCleared) || 0)),
        hardDuoBestCashoutGp: Math.max(0, Math.floor(Number(raw.hardDuoBestCashoutGp) || 0)),
    };
}

function entryFromSave(username, save) {
    if (typeof username !== "string" || !username || username.includes(":")) return null;
    if (!save || typeof save !== "object" || save.unmade === true) return null;
    const attributes = save.attributes && typeof save.attributes === "object" ? save.attributes : {};
    if (attributes["bots:pool"] !== undefined) return null; // saved bot accounts never appear on the hiscores (Val)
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
        bossKills: bossKillsFromSave(save),
        prestige: prestigeFromSave(save),
        collectionLog: collectionLogFromSave(save),
        bossRush: bossRushFromSave(save),
    };
}

/** Reads every ranked account from the saves database (read-only). */
function readEntries(dbPath) {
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
            const entry = entryFromSave(row.username, save);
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

function createHiscores({ dbPath, cacheMs = 30_000, now = () => Date.now() }) {
    let cache = null;
    let cachedAt = 0;

    function load() {
        const t = now();
        if (cache && t - cachedAt < cacheMs) return cache;
        if (!fs.existsSync(dbPath)) {
            cache = { entries: [], latestSave: null, missing: true };
        } else {
            cache = { ...readEntries(dbPath), missing: false };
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
                staffHidden: false,
                latestSave: data.latestSave,
                generatedAt: new Date(cachedAt).toISOString(),
            },
        };
    }

    /** Builds the JSON body for a boss KC query (URLSearchParams). Returns { status, body }. */
    function bossQuery(params) {
        const bossParam = String(params.get("boss") ?? "").trim().toLowerCase();
        const boss = bossParam
            ? BOSSES.find((b) => b.key === bossParam || b.stored.toLowerCase() === bossParam)
            : BOSSES[0];
        if (!boss) {
            return { status: 400, body: { error: "Unknown boss", bosses: BOSSES.map(({ key, name }) => ({ key, name })) } };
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
        // Same pool as the skills: ranked accounts in the chosen mode, staff included.
        const pool = mode === "all" ? data.entries : data.entries.filter((entry) => entry.modeKey === mode);
        const kcOf = (entry, key) => entry.bossKills[key] ?? 0;
        // Highest KC first, ties by name; players with no kills of this boss are not listed.
        const rankedFor = (key) =>
            pool
                .filter((entry) => kcOf(entry, key) > 0)
                .sort((a, b) => kcOf(b, key) - kcOf(a, key) || byName(a, b))
                .map((entry, i) => ({ entry, rank: i + 1, kc: kcOf(entry, key) }));
        const ranked = rankedFor(boss.key);
        const row = (r) => ({
            rank: r.rank,
            name: r.entry.name,
            mode: r.entry.mode,
            modeKey: r.entry.modeKey,
            kc: r.kc,
        });
        let player = undefined;
        let entries;
        if (search) {
            // Player lookup: every boss they have a KC for, with their rank on each (within the mode).
            const hit = pool.find((entry) => entry.name.toLowerCase() === search);
            if (hit) {
                const kills = BOSSES.filter((b) => kcOf(hit, b.key) > 0).map((b) => {
                    const r = rankedFor(b.key).find((x) => x.entry === hit);
                    return { key: b.key, name: b.name, kc: r.kc, rank: r.rank };
                });
                player = { name: hit.name, mode: hit.mode, modeKey: hit.modeKey, kills };
                const own = ranked.find((x) => x.entry === hit);
                entries = own ? [row(own)] : [];
            } else {
                player = null;
                entries = [];
            }
        } else {
            entries = ranked.slice(offset, offset + limit).map(row);
        }
        return {
            status: 200,
            body: {
                boss: boss.key,
                bossName: boss.name,
                mode,
                modeName: MODES.find((m) => m.key === mode).name,
                modes: MODES,
                total: ranked.length,
                offset: search ? 0 : offset,
                limit,
                entries,
                ...(search ? { search, player, found: player !== null } : {}),
                bosses: BOSSES.map(({ key, name }) => ({ key, name })),
                staffHidden: false,
                latestSave: data.latestSave,
                generatedAt: new Date(cachedAt).toISOString(),
            },
        };
    }

    /**
     * Personal hiscores (?player=): every skill's rank, level and XP, plus boss kill counts with ranks,
     * within the chosen mode. Same pool as the rankings (staff included, Tutorial Island excluded).
     */
    function playerQuery(params) {
        const search = normaliseSearch(params.get("player"));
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
        const pool = mode === "all" ? data.entries : data.entries.filter((entry) => entry.modeKey === mode);
        const hit = search ? pool.find((entry) => entry.name.toLowerCase() === search || entry.key === search.replace(/ /g, "_")) : undefined;
        let player = null;
        if (hit) {
            const overall = sortOverall(pool);
            const skills = [
                { key: "overall", name: "Overall", rank: overall.indexOf(hit) + 1, level: hit.totalLevel, xp: hit.totalXp },
                ...SKILLS.map((skill) => ({
                    key: skill.key,
                    name: skill.name,
                    rank: sortSkill(pool, skill.index).indexOf(hit) + 1,
                    level: hit.levels[skill.index],
                    xp: hit.xp[skill.index],
                })),
            ];
            const kcOf = (entry, key) => entry.bossKills[key] ?? 0;
            const bosses = BOSSES.map((b) => {
                const kc = kcOf(hit, b.key);
                if (kc <= 0) return { key: b.key, name: b.name, kc: 0, rank: null };
                const ranked = pool
                    .filter((entry) => kcOf(entry, b.key) > 0)
                    .sort((a, b2) => kcOf(b2, b.key) - kcOf(a, b.key) || byName(a, b2));
                return { key: b.key, name: b.name, kc, rank: ranked.indexOf(hit) + 1 };
            });
            player = { name: hit.name, mode: hit.mode, modeKey: hit.modeKey, skills, bosses };
        }
        return {
            status: 200,
            body: {
                personal: true,
                search,
                found: player !== null,
                player,
                mode,
                modeName: MODES.find((m) => m.key === mode).name,
                modes: MODES,
                skills: [{ key: "overall", name: "Overall" }, ...SKILLS.map(({ key, name }) => ({ key, name }))],
                bosses: BOSSES.map(({ key, name }) => ({ key, name })),
                staffHidden: false,
                latestSave: data.latestSave,
                generatedAt: new Date(cachedAt).toISOString(),
            },
        };
    }

    /** Builds the JSON body for the Skill Prestige leaderboard (/api/hiscores/prestige). */
    function prestigeQuery(params) {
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
        const pool = mode === "all" ? data.entries : data.entries.filter((entry) => entry.modeKey === mode);
        const ranked = pool
            .filter((entry) => (entry.prestige?.totalStars ?? 0) > 0)
            .sort((a, b) =>
                (b.prestige.totalStars - a.prestige.totalStars) ||
                (b.prestige.fiveStarCount - a.prestige.fiveStarCount) ||
                (b.prestige.totalLifetimeXp - a.prestige.totalLifetimeXp) ||
                ((a.prestige.lastPrestigeAt || Number.MAX_SAFE_INTEGER) - (b.prestige.lastPrestigeAt || Number.MAX_SAFE_INTEGER)) ||
                byName(a, b)
            );
        const rows = ranked.map((entry, i) => ({
            rank: i + 1,
            name: entry.name,
            mode: entry.mode,
            modeKey: entry.modeKey,
            totalStars: entry.prestige.totalStars,
            fiveStarCount: entry.prestige.fiveStarCount,
            lifetimeXp: entry.prestige.totalLifetimeXp,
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
                view: "prestige",
                mode,
                modeName: MODES.find((m) => m.key === mode).name,
                modes: MODES,
                total: rows.length,
                offset: search ? 0 : offset,
                limit,
                entries: search ? selected : rows.slice(offset, offset + limit),
                ...(search ? { search, found: found !== null } : {}),
                staffHidden: false,
                latestSave: data.latestSave,
                generatedAt: new Date(cachedAt).toISOString(),
            },
        };
    }


    /** Builds the JSON body for the Collection Log leaderboard (/api/hiscores/collection-log). */
    function collectionLogQuery(params) {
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
        const pool = mode === "all" ? data.entries : data.entries.filter((entry) => entry.modeKey === mode);
        const ranked = pool
            .filter((entry) => (entry.collectionLog?.uniqueCount ?? 0) > 0)
            .sort((a, b) =>
                (b.collectionLog.uniqueCount - a.collectionLog.uniqueCount) ||
                (b.collectionLog.totalCount - a.collectionLog.totalCount) ||
                (b.totalLevel - a.totalLevel) ||
                byName(a, b)
            );
        const rows = ranked.map((entry, i) => ({
            rank: i + 1,
            name: entry.name,
            mode: entry.mode,
            modeKey: entry.modeKey,
            uniqueCount: entry.collectionLog.uniqueCount,
            totalCount: entry.collectionLog.totalCount,
            rankName: entry.collectionLog.rankName,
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
                view: "collection-log",
                mode,
                modeName: MODES.find((m) => m.key === mode).name,
                modes: MODES,
                total: rows.length,
                offset: search ? 0 : offset,
                limit,
                entries: search ? selected : rows.slice(offset, offset + limit),
                ...(search ? { search, found: found !== null } : {}),
                staffHidden: false,
                latestSave: data.latestSave,
                generatedAt: new Date(cachedAt).toISOString(),
            },
        };
    }

    // Boss Rush leaderboard types -> the val:bossRush fields each one ranks by.
    const BOSS_RUSH_TYPES = {
        solo: { wave: "bestWave", time: "bestWaveTimeMs", runs: "totalRuns", cleared: "totalWavesCleared", cashout: "bestCashoutGp", duo: false },
        duo: { wave: "duoBestWave", time: "duoBestWaveTimeMs", runs: "duoTotalRuns", cleared: "duoWavesCleared", cashout: "duoBestCashoutGp", partner: "duoBestPartner", duo: true },
        hard: { wave: "hardBestWave", time: "hardBestWaveTimeMs", runs: "hardTotalRuns", cleared: "hardWavesCleared", cashout: "hardBestCashoutGp", duo: false },
        "hard-duo": { wave: "hardDuoBestWave", time: "hardDuoBestWaveTimeMs", runs: "hardDuoTotalRuns", cleared: "hardDuoWavesCleared", cashout: "hardDuoBestCashoutGp", partner: "hardDuoBestPartner", duo: true },
    };

    /** Builds the JSON body for the Boss Rush leaderboard (/api/hiscores/boss-rush?type=solo|duo|hard|hard-duo). */
    function bossRushQuery(params) {
        const limit = clampInt(params.get("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
        const offset = clampInt(params.get("offset"), 0, 0, 1_000_000);
        const search = normaliseSearch(params.get("name"));
        const rawType = String(params.get("type") ?? "solo").trim().toLowerCase();
        const fields = Object.prototype.hasOwnProperty.call(BOSS_RUSH_TYPES, rawType) ? BOSS_RUSH_TYPES[rawType] : null;
        if (!fields) {
            return { status: 400, body: { error: "Unknown Boss Rush type", types: Object.keys(BOSS_RUSH_TYPES) } };
        }
        const isDuo = fields.duo;
        const waveOf = (e) => e.bossRush?.[fields.wave] ?? 0;
        const timeOf = (e) => e.bossRush?.[fields.time] ?? 0;
        const clearedOf = (e) => e.bossRush?.[fields.cleared] ?? 0;
        const cashOf = (e) => e.bossRush?.[fields.cashout] ?? 0;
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
        const pool = mode === "all" ? data.entries : data.entries.filter((entry) => entry.modeKey === mode);
        const ranked = pool
            .filter((entry) => waveOf(entry) > 0)
            .sort((a, b) => {
                const wa = waveOf(a);
                const wb = waveOf(b);
                if (wb !== wa) return wb - wa;
                const taRaw = timeOf(a);
                const tbRaw = timeOf(b);
                const ta = taRaw > 0 ? taRaw : Number.MAX_SAFE_INTEGER;
                const tb = tbRaw > 0 ? tbRaw : Number.MAX_SAFE_INTEGER;
                if (ta !== tb) return ta - tb;
                const ca = clearedOf(a);
                const cb = clearedOf(b);
                if (cb !== ca) return cb - ca;
                const ga = cashOf(a);
                const gb = cashOf(b);
                if (gb !== ga) return gb - ga;
                return byName(a, b);
            });
        const rows = ranked.map((entry, i) => ({
            rank: i + 1,
            name: entry.name,
            mode: entry.mode,
            modeKey: entry.modeKey,
            bestWave: waveOf(entry),
            bestWaveTimeMs: timeOf(entry),
            ...(isDuo ? { partner: entry.bossRush[fields.partner] ?? "" } : {}),
            totalRuns: entry.bossRush[fields.runs] ?? 0,
            totalWavesCleared: clearedOf(entry),
            bestCashoutGp: cashOf(entry),
            totalCashedOutGp: entry.bossRush.totalCashedOutGp,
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
                view: "boss-rush",
                type: rawType,
                mode,
                modeName: MODES.find((m) => m.key === mode).name,
                modes: MODES,
                total: rows.length,
                offset: search ? 0 : offset,
                limit,
                entries: search ? selected : rows.slice(offset, offset + limit),
                ...(search ? { search, found: found !== null } : {}),
                staffHidden: false,
                latestSave: data.latestSave,
                generatedAt: new Date(cachedAt).toISOString(),
            },
        };
    }

    return { query, bossQuery, prestigeQuery, collectionLogQuery, bossRushQuery, playerQuery, invalidate: () => (cache = null) };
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
// ---- Monthly Seasons (read-only view of server/data/saves/val-monthly-seasons.json) ----
const SEASON_MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
];
const SEASON_1_KEY = "2027-01";

function etSeasonKey(date) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value || "2027";
    const month = parts.find((p) => p.type === "month")?.value || "01";
    return year + "-" + month;
}

/** UTC instant of ET midnight on the 1st of the given month (month may be 13 = January next year). */
function seasonMonthStartEt(year, month) {
    if (month > 12) { year += 1; month -= 12; }
    for (const hour of [4, 5]) {
        const candidate = new Date(Date.UTC(year, month - 1, 1, hour));
        const etHour = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(candidate);
        if (Number(etHour) === 0) return candidate;
    }
    return new Date(Date.UTC(year, month - 1, 1, 5));
}

function seasonMonthName(key) {
    const m = Number(String(key).split("-")[1]) - 1;
    return SEASON_MONTHS[m] || String(key);
}

function seasonNumberOf(key) {
    const [year, month] = String(key).split("-").map(Number);
    return (year - 2027) * 12 + month;
}

function seasonTitle(key) {
    const year = String(key).split("-")[0];
    return "Season " + seasonNumberOf(key) + " - " + seasonMonthName(key) + " " + year;
}

function seasonTimeLeft(ms) {
    const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    if (days > 0) return days + "d " + hours + "h " + minutes + "m";
    if (hours > 0) return hours + "h " + minutes + "m";
    return minutes + "m";
}

function seasonCount(v) {
    return Math.max(0, Math.floor(Number(v) || 0));
}

function seasonName(v, fallback) {
    const n = typeof v === "string" && v.trim() ? v.trim() : String(fallback ?? "");
    return n.replace(/[<>]/g, "").slice(0, 32);
}

/** Usernames of saved bot accounts (bots:pool), lower-cased. Empty when the saves DB can't be read. */
function readBotNames(dbPath) {
    const bots = new Set();
    if (!dbPath || !fs.existsSync(dbPath)) return bots;
    let db;
    try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        db.exec("PRAGMA busy_timeout = 3000;");
        for (const row of db.prepare("SELECT username, save_json FROM player_saves").all()) {
            try {
                const save = JSON.parse(row.save_json);
                if (save?.attributes?.["bots:pool"] !== undefined) bots.add(String(row.username).toLowerCase());
            } catch {
                // unreadable save: ignore
            }
        }
    } catch {
        // saves DB unavailable: show the season file as saved
    } finally {
        try { db?.close(); } catch { /* ignore */ }
    }
    return bots;
}

function createSeasonsHiscores({ seasonsPath, dbPath, now = () => new Date() }) {
    function readStore() {
        try {
            if (!seasonsPath || !fs.existsSync(seasonsPath)) return { store: null, missing: true };
            const parsed = JSON.parse(fs.readFileSync(seasonsPath, "utf8"));
            if (!parsed || typeof parsed !== "object") return { store: null, missing: false, unreadable: true };
            return { store: parsed, missing: false };
        } catch {
            return { store: null, missing: false, unreadable: true };
        }
    }

    function query(params) {
        const limit = clampInt(params.get("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
        const offset = clampInt(params.get("offset"), 0, 0, 1_000_000);
        const search = normaliseSearch(params.get("name"));
        const date = now();
        const currentKey = etSeasonKey(date);
        const preSeason = currentKey < SEASON_1_KEY;
        const liveKey = preSeason ? SEASON_1_KEY : currentKey;
        const { store, missing, unreadable } = readStore();
        const seasons = store?.seasons && typeof store.seasons === "object" ? store.seasons : {};
        const requested = String(params.get("season") ?? "").trim();
        const key = /^\d{4}-\d{2}$/.test(requested) && seasons[requested] ? requested : liveKey;
        const season = seasons[key] && typeof seasons[key] === "object" ? seasons[key] : { players: {} };
        const players = season.players && typeof season.players === "object" ? season.players : {};
        const bots = readBotNames(dbPath);

        const ranked = Object.entries(players)
            .filter(([k]) => !bots.has(String(k).toLowerCase()))
            .map(([k, row]) => {
                const r = row && typeof row === "object" ? row : {};
                return {
                    key: String(k).toLowerCase(),
                    name: seasonName(r.name, k),
                    points: seasonCount(r.points),
                    bossKills: seasonCount(r.bossKills),
                    clog: seasonCount(r.clog),
                    prestiges: seasonCount(r.prestiges),
                    bossRush: seasonCount(r.bossRush),
                    clues: seasonCount(r.clues),
                };
            })
            .filter((r) => r.points > 0)
            .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
            .map((r, i) => ({ rank: i + 1, ...r }));

        let selected = ranked.slice(offset, offset + limit);
        let found;
        if (search) {
            const hit = ranked.find((r) => r.name.toLowerCase() === search || r.key === search) ?? null;
            found = hit !== null;
            selected = hit ? [hit] : [];
        }

        const [year, month] = liveKey.split("-").map(Number);
        const end = seasonMonthStartEt(year, month + 1);
        const start = seasonMonthStartEt(2027, 1);
        const remainingMs = preSeason ? Math.max(0, start.getTime() - date.getTime()) : Math.max(0, end.getTime() - date.getTime());

        const pastChampions = Object.keys(seasons)
            .filter((k) => /^\d{4}-\d{2}$/.test(k) && seasons[k] && seasons[k].finalized === true)
            .sort((a, b) => b.localeCompare(a))
            .map((k) => {
                const sn = seasons[k];
                const winners = Array.isArray(sn.winners) ? sn.winners : [];
                const champ = winners.find((w) => w && Number(w.rank) === 1) ?? null;
                const clue = sn.topClueHunter && typeof sn.topClueHunter === "object" ? sn.topClueHunter : null;
                return {
                    season: k,
                    seasonName: seasonTitle(k),
                    monthName: seasonMonthName(k),
                    champion: champ ? { name: seasonName(champ.name, ""), points: seasonCount(champ.points), title: "Champion of " + seasonMonthName(k) } : null,
                    winners: winners.filter((w) => w && typeof w === "object").map((w) => ({ rank: seasonCount(w.rank), name: seasonName(w.name, ""), points: seasonCount(w.points) })),
                    topClueHunter: clue ? { name: seasonName(clue.name, ""), clues: seasonCount(clue.clues), title: "Master Sleuth (" + seasonMonthName(k) + ")" } : null,
                };
            });

        return {
            status: 200,
            body: {
                view: "seasons",
                modes: MODES,
                season: key,
                seasonName: seasonTitle(key),
                monthName: seasonMonthName(key),
                current: key === liveKey,
                preSeason,
                finalized: season.finalized === true,
                endsAt: end.toISOString(),
                timeLeftMs: remainingMs,
                timeLeft: seasonTimeLeft(remainingMs),
                total: ranked.length,
                offset: search ? 0 : offset,
                limit,
                entries: selected,
                ...(search ? { search, found } : {}),
                pastChampions,
                available: !missing && !unreadable,
                generatedAt: date.toISOString(),
            },
        };
    }
    return { query };
}

function createHiscoresHandler({ pageDir, dbPath, cacheMs, seasonsPath }) {
    const hiscores = createHiscores({ dbPath, cacheMs });
    const seasons = createSeasonsHiscores({ seasonsPath: seasonsPath ?? path.join(path.dirname(dbPath), "val-monthly-seasons.json"), dbPath });
    return function handle(req, res, url) {
        let pathname;
        try {
            pathname = decodeURIComponent(url.pathname);
        } catch {
            return false;
        }
        // The client build lives under /play (homepage), so accept that prefix too.
        if (pathname.startsWith("/play/hiscores") || pathname === "/play/api/hiscores" || pathname === "/play/api/hiscores/bosses" || pathname === "/play/api/hiscores/prestige" || pathname === "/play/api/hiscores/collection-log" || pathname === "/play/api/hiscores/boss-rush" || pathname === "/play/api/hiscores/seasons") pathname = pathname.slice("/play".length);

        if (pathname === "/api/hiscores" || pathname === "/api/hiscores/bosses" || pathname === "/api/hiscores/prestige" || pathname === "/api/hiscores/collection-log" || pathname === "/api/hiscores/boss-rush" || pathname === "/api/hiscores/seasons") {
            const bossesApi = pathname === "/api/hiscores/bosses";
            const prestigeApi = pathname === "/api/hiscores/prestige";
            const clogApi = pathname === "/api/hiscores/collection-log";
            const bossRushApi = pathname === "/api/hiscores/boss-rush";
            const seasonsApi = pathname === "/api/hiscores/seasons";
            if (req.method !== "GET" && req.method !== "HEAD") {
                res.writeHead(405, { Allow: "GET, HEAD" });
                res.end();
                return true;
            }
            const personal = !bossesApi && !prestigeApi && !clogApi && !bossRushApi && !seasonsApi && url.searchParams.has("player");
            const { status, body } = personal
                ? hiscores.playerQuery(url.searchParams)
                : seasonsApi
                    ? seasons.query(url.searchParams)
                    : bossRushApi
                        ? hiscores.bossRushQuery(url.searchParams)
                    : clogApi
                        ? hiscores.collectionLogQuery(url.searchParams)
                        : prestigeApi
                            ? hiscores.prestigeQuery(url.searchParams)
                            : bossesApi ? hiscores.bossQuery(url.searchParams) : hiscores.query(url.searchParams);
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
    seasonsPath: process.env.HISCORES_SEASONS ? path.resolve(process.env.HISCORES_SEASONS) : undefined,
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
