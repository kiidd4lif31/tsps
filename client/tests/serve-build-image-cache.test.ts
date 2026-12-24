import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// serve-build.mjs caching: /images/* (unhashed names) may be reused for a week, while index.html,
// the service worker and other unhashed files still revalidate on every load.
test("static server caches /images/* for a week and keeps index.html and the service worker no-cache", { timeout: 60_000 }, async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "serve-build-image-cache-"));
    const client = path.join(temporary, "client");
    const build = path.join(client, "build");
    fs.mkdirSync(path.join(client, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(build, "images"), { recursive: true });
    fs.mkdirSync(path.join(build, "static", "js"), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, "../scripts/serve-build.mjs"), path.join(client, "scripts", "serve-build.mjs"));
    fs.writeFileSync(path.join(build, "index.html"), "<!doctype html><title>fixture</title>");
    fs.writeFileSync(path.join(build, "service-worker.js"), "// fixture worker\n");
    fs.writeFileSync(path.join(build, "images", "kirk-scape-login-bg.webp"), Buffer.alloc(2048, 7));
    fs.writeFileSync(path.join(build, "logo.png"), Buffer.alloc(2048, 3));
    fs.writeFileSync(path.join(build, "static", "js", "main.fixture.js"), "console.log(1);\n".repeat(100));

    const port: number = await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", () => {
            const address = probe.address();
            const p = typeof address === "object" && address ? address.port : 0;
            probe.close(() => resolve(p));
        });
    });
    const child = spawn(process.execPath, [path.join(client, "scripts", "serve-build.mjs")], {
        cwd: client,
        env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
        stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    try {
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("server did not start")), 15_000);
            child.stdout.on("data", (chunk: Buffer) => {
                if (chunk.toString("utf8").includes("[serve-build] serving")) {
                    clearTimeout(timer);
                    resolve();
                }
            });
            child.once("exit", () => reject(new Error("server exited")));
        });
        const header = async (p: string) => {
            const resp = await fetch(`http://127.0.0.1:${port}${p}`);
            assert.equal(resp.status, 200, p);
            await resp.arrayBuffer();
            return resp.headers.get("cache-control");
        };
        assert.equal(await header("/images/kirk-scape-login-bg.webp"), "public, max-age=604800");
        assert.equal(await header("/index.html"), "no-cache");
        assert.equal(await header("/"), "no-cache");
        assert.equal(await header("/service-worker.js"), "no-cache");
        assert.equal(await header("/logo.png"), "no-cache");
        assert.equal(await header("/static/js/main.fixture.js"), "public, max-age=31536000, immutable");
    } finally {
        child.kill("SIGTERM");
        await closed;
        fs.rmSync(temporary, { recursive: true, force: true });
    }
});
