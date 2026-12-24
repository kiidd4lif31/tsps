import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
    exitHtmlFullscreen,
    handleFullscreenEscape,
    isHtmlFullscreen,
    isPlainF11,
    startupFullscreenOption,
} from "../game/settings/fullscreenExit";

type FakeDocument = Document & { exitCalls: number };

function fakeDocument(fullscreen: boolean, exit?: () => Promise<void>): FakeDocument {
    const doc = {
        fullscreenElement: fullscreen ? ({} as Element) : null,
        exitCalls: 0,
        exitFullscreen: undefined as undefined | (() => Promise<void>),
    };
    doc.exitFullscreen = () => {
        doc.exitCalls++;
        if (exit) return exit();
        doc.fullscreenElement = null;
        return Promise.resolve();
    };
    return doc as unknown as FakeDocument;
}

type FakeKey = KeyboardEvent & { prevented: number; stopped: number; immediate: number };

function fakeKey(init: Record<string, unknown> & { key: string }): FakeKey {
    const event: any = {
        code: init.key,
        keyCode: init.key === "Escape" ? 27 : 0,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
        prevented: 0,
        stopped: 0,
        immediate: 0,
        ...init,
    };
    event.preventDefault = () => event.prevented++;
    event.stopPropagation = () => event.stopped++;
    event.stopImmediatePropagation = () => event.immediate++;
    return event as FakeKey;
}

// Startup: a saved "on" only holds while the page really is in fullscreen.
assert.equal(startupFullscreenOption(1, false), 0, "a reload comes back in a window, so a saved on starts off");
assert.equal(startupFullscreenOption(1, true), 1, "a page that really is fullscreen keeps the saved on");
assert.equal(startupFullscreenOption(0, false), 0);
assert.equal(startupFullscreenOption(0, true), 0, "fullscreen the browser entered (F11) is not the saved row");

// Escape while in fullscreen leaves it and stops there, without preventDefault.
{
    const doc = fakeDocument(true);
    const event = fakeKey({ key: "Escape" });
    assert.equal(handleFullscreenEscape(event, doc), true);
    assert.equal(doc.exitCalls, 1, "Escape leaves fullscreen");
    assert.equal(event.prevented, 0, "Escape is never cancelled, so the browser's own handling stays");
    assert.equal(event.immediate, 1, "the game's key handlers do not also act on this Escape");
    assert.equal(isHtmlFullscreen(doc), false);
}

// Escape recognised by code or keyCode alone.
{
    const doc = fakeDocument(true);
    assert.equal(handleFullscreenEscape(fakeKey({ key: "Esc", code: "Escape" }), doc), true);
    const doc2 = fakeDocument(true);
    assert.equal(handleFullscreenEscape(fakeKey({ key: "Unidentified", code: "", keyCode: 27 }), doc2), true);
}

// Escape outside fullscreen is left to the game.
{
    const doc = fakeDocument(false);
    const event = fakeKey({ key: "Escape" });
    assert.equal(handleFullscreenEscape(event, doc), false);
    assert.equal(doc.exitCalls, 0);
    assert.equal(event.immediate + event.stopped + event.prevented, 0, "Escape goes on to the side panel as before");
}

// Other keys in fullscreen are left alone.
{
    const doc = fakeDocument(true);
    const event = fakeKey({ key: "F11" });
    assert.equal(handleFullscreenEscape(event, doc), false);
    assert.equal(doc.exitCalls, 0, "F11 is the browser's key");
    assert.equal(event.immediate, 0);
}

// Exit is safe when not fullscreen, when exitFullscreen is missing, and when it rejects or throws.
{
    const doc = fakeDocument(false);
    exitHtmlFullscreen(doc);
    assert.equal(doc.exitCalls, 0, "nothing to leave");

    const missing = fakeDocument(true);
    delete (missing as any).exitFullscreen;
    exitHtmlFullscreen(missing);

    const rejected = fakeDocument(true, () => Promise.reject(new Error("denied")));
    exitHtmlFullscreen(rejected);
    assert.equal(rejected.exitCalls, 1);

    const throws = fakeDocument(true, () => {
        throw new Error("gone");
    });
    exitHtmlFullscreen(throws);
    exitHtmlFullscreen(undefined);
}
setTimeout(() => {}, 0);

// Plain F11 only.
const mods = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
assert.equal(isPlainF11({ key: "F11", ...mods }), true);
assert.equal(isPlainF11({ key: "F11", ...mods, ctrlKey: true }), false, "Ctrl+F11 is the sidebar shortcut");
assert.equal(isPlainF11({ key: "F11", ...mods, shiftKey: true }), false);
assert.equal(isPlainF11({ key: "F11", ...mods, altKey: true }), false);
assert.equal(isPlainF11({ key: "F11", ...mods, metaKey: true }), false);
assert.equal(isPlainF11({ key: "F10", ...mods }), false);
assert.equal(isPlainF11({ key: "Unidentified", code: "F11", ...mods }), true);

// Wiring.
const root = join(__dirname, "..");
const client = readFileSync(join(root, "game/OsrsClient.ts"), "utf8");
const bindStart = client.indexOf("private bindFullscreen()");
const bind = client.slice(bindStart, client.indexOf("private refreshAllSettingsRows()", bindStart));
assert.ok(bindStart > 0 && bind.length > 0, "bindFullscreen is still there");
assert.ok(!bind.includes("pointerdown"), "no click after a reload re-enters fullscreen");
assert.ok(bind.includes("saveFullscreen(0)"), "a stale saved on is cleared at startup");
assert.ok(bind.includes("handleFullscreenEscape"), "Escape leaves fullscreen before the game's key handlers");
assert.ok(bind.includes("refreshAllSettingsRows()"), "leaving fullscreen refreshes the All Settings rows");
assert.ok(!client.includes('addEventListener("pointerdown"'), "nothing re-enters fullscreen on a pointer press");
assert.ok(
    client.includes("[DEVICE_OPTION_FULLSCREEN, startupFullscreenOption(loadSavedFullscreen(), isHtmlFullscreen())]"),
    "the Full screen option starts off after a reload",
);

// The key handlers that cancel keys let plain F11 through to the browser.
const guarded: Array<[string, string]> = [
    ["game/InputManager.ts", "keyPressed"],
    ["game/InputManager.ts", "keyReleased"],
];
for (const [file] of guarded) {
    const source = readFileSync(join(root, file), "utf8");
    assert.ok(source.includes("if (!isPlainF11(event)) event.preventDefault();"), file + " lets plain F11 through");
}
{
    const source = readFileSync(join(root, "game/OsrsClient.ts"), "utf8");
    const hotkeys = source.slice(source.indexOf("private handleHotkeys("), source.indexOf("private escapeLeavesSidePanel"));
    const cancels = hotkeys.split("\n").filter((line) => line.includes("preventDefault"));
    assert.equal(cancels.length, 2);
    for (const line of cancels) assert.ok(line.includes("isPlainF11(event)"), "side-panel hotkeys let plain F11 through: " + line.trim());
}
{
    const source = readFileSync(join(root, "game/plugins/tabhotkeys/TabHotkeys.ts"), "utf8");
    const handler = source.slice(source.indexOf("handleHotkey(event"), source.indexOf("private otherChatToggleTyping"));
    const cancels = handler.split("\n").filter((line) => line.includes("preventDefault"));
    assert.equal(cancels.length, 1);
    assert.ok(cancels[0].includes("isPlainF11(event)"), "Tab Hotkeys lets plain F11 through");
}
{
    const source = readFileSync(join(root, "game/sidebar/sidebarShortcuts.ts"), "utf8");
    assert.ok(source.includes("if (!event.ctrlKey"), "the sidebar shortcut needs Ctrl, so plain F11 is not taken");
}

const button = readFileSync(join(root, "game/FullscreenExitButton.tsx"), "utf8");
assert.ok(button.includes('aria-label="Exit fullscreen"'));
assert.ok(button.includes("isHtmlFullscreen()"), "the button follows document.fullscreenElement");
assert.ok(button.includes("if (!fullscreen) return null"), "hidden outside fullscreen");
assert.ok(button.includes("exitHtmlFullscreen()"));
const container = readFileSync(join(root, "game/GameContainer.tsx"), "utf8");
assert.ok(container.includes("<FullscreenExitButton />"), "the game view shows the button");
const css = readFileSync(join(root, "game/GameContainer.css"), "utf8");
const ruleStart = css.indexOf(".fullscreen-exit-button {");
const rule = css.slice(ruleStart, css.indexOf("}", ruleStart));
assert.ok(rule.includes("left: 50%"), "top centre");
assert.ok(rule.includes("pointer-events: auto"));

console.log("fullscreen exit: ok");
