import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { CHATINPUT } from "@runelite/api/gameval/VarClientID";
import { ConfigManager } from "@runelite/client/config/ConfigManager";
import type { ConfigStorage } from "@runelite/client/config/ConfigStorage";
import { EventBus } from "@runelite/client/eventbus/EventBus";
import { Keybind } from "@runelite/client/config/Keybind";
import { InputManager } from "../game/InputManager";
import { CHAT_LINE_REDRAW_SCRIPT } from "../game/input/WasdCamera";
import { TabHotkeys, bindingTypes, type TabHotkeysClient } from "../game/plugins/tabhotkeys/TabHotkeys";
import { TAB_HOTKEYS, TabHotkeysConfig } from "../game/plugins/tabhotkeys/TabHotkeysConfig";
import { TabHotkeysPlugin } from "../game/plugins/tabhotkeys/TabHotkeysPlugin";

// Tab Hotkeys: any key opens a side-panel tab; F-keys and Esc by default; nothing while typing.

const CHATBOX = 162 << 16, CHAT_HIDE = CHATBOX | 56, CHAT_DISPLAY = CHATBOX | 57, CHAT_LINE = CHATBOX | 58;
const canvas = {} as HTMLElement;
const key = (code: string, name: string, keyCode: number, extra: object = {}) => ({
    code, key: name, keyCode, repeat: false, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: canvas,
    stopped: false,
    preventDefault() {},
    stopImmediatePropagation() { (this as any).stopped = true; },
    getModifierState: () => false, ...extra,
}) as unknown as KeyboardEvent;
const F = (n: number) => key(`F${n}`, `F${n}`, 111 + n);
const ESCAPE = key("Escape", "Escape", 27), ENTER = key("Enter", "Enter", 13), BACKSPACE = key("Backspace", "Backspace", 8);
const I = key("KeyI", "i", 73), Q = key("KeyQ", "q", 81), W = key("KeyW", "w", 87), ONE = key("Digit1", "1", 49);
const SPACE = key("Space", " ", 32);

class MemoryStorage implements ConfigStorage {
    readonly values = new Map<string, string>();
    getItem(name: string): string | null { return this.values.get(name) ?? null; }
    setItem(name: string, value: string): void { void this.values.set(name, value); }
    removeItem(name: string): void { void this.values.delete(name); }
    key(index: number): string | null { return [...this.values.keys()][index] ?? null; }
    get length(): number { return this.values.size; }
}

const storage = new MemoryStorage();
const configs = () => new ConfigManager(new EventBus(), storage);
let configManager = configs();

const varcs = new Map<number, number | string>();
// A new account's All Settings keybindings.
const DEFAULT_VARBITS: [number, number][] = [
    [4675, 1], [4676, 2], [4677, 3], [4678, 13], [4679, 4], [4680, 5], [4682, 6], [4683, 7], [6517, 9], [4684, 8],
    [4689, 0], [4686, 10], [4687, 11], [4688, 12],
];
const varbits = new Map<number, number>(DEFAULT_VARBITS);
const state = { prompt: false, loggedIn: true };
const line = { uid: CHAT_LINE, text: "" };
const chatbox: any = { uid: CHATBOX, onKey: [73] };
const parts = [{ uid: CHAT_HIDE, hidden: false }, { uid: CHAT_DISPLAY, hidden: false }];
const widgets = new Map<number, any>([line, chatbox, ...parts].map((widget) => [widget.uid, widget]));
const interfaceParents = new Map<number, { group: number }>();
const input = new InputManager();
input.element = canvas;
const tabs: number[] = [];

const client: any = {};
Object.assign(client, {
    inputManager: input,
    isLoggedIn: () => state.loggedIn,
    isWidgetTextInputActive: () => state.prompt,
    followPlayerCamera: true,
    varManager: {
        getVarcInt: (id: number) => varcs.get(id) ?? 0,
        getVarcString: (id: number) => varcs.get(id) ?? "",
        setVarcString: (id: number, value: string) => varcs.set(id, value),
        getVarbit: (id: number) => varbits.get(id) ?? 0,
    },
    widgetManager: {
        rootInterface: 161, interfaceParents,
        getWidgetByUid: (uid: number) => widgets.get(uid),
        findWidget: (group: number, child: number) => widgets.get((group << 16) | child),
        getGroup: () => undefined,
        isEffectivelyHidden: () => false, invalidateWidgetRender() {},
    },
    executeScriptListener: (_widget: unknown, listener: number[]) => {
        if (listener[0] !== CHAT_LINE_REDRAW_SCRIPT) return;
        line.text = `tester: ${varcs.get(CHATINPUT) ?? ""}*`;
        hotkeys.chatLineRedrawn();
    },
    switchToTab: (tab: number) => tabs.push(tab),
});
input.onRemappedHotkey = (event) => client.handleHotkeys(event);
let hotkeys = new TabHotkeys(client as TabHotkeysClient, configManager);

/** A key press as the page delivers it: the document's hotkeys first, then the game (unless stopped). */
function press(event: KeyboardEvent) {
    (event as any).stopped = false;
    const taken = !input.remapsBeforeHotkeys(event) && client.handleHotkeys(event);
    let events: any[] = [];
    if (!taken && !(event as any).stopped && event.target === canvas) {
        input.onKeyDown(event);
        events = input.keyEvents.splice(0);
    } else input.keyEvents.splice(0);
    hotkeys.keysProcessed();
    return { events: events.map((e) => [e.keyTyped, e.keyPressed, e.chatBlocked === true]), tabs: tabs.splice(0) };
}
const release = (event: KeyboardEvent) => void (input as any).onKeyUp(event);
const tap = (event: KeyboardEvent) => {
    const result = press(event);
    release(event);
    return result;
};
const typed = (charCode: number, code: string, blocked = false) => [[-1, charCode, blocked]];

const bind = (id: string, bind: Keybind | null) => {
    if (bind === null) configManager.unsetConfiguration("tabhotkeys", id);
    else configManager.setConfiguration("tabhotkeys", id, bind.toString());
};

async function main() {
    (globalThis as any).self ??= globalThis;
    require.extensions[".glsl"] = (module, file) => { module.exports = readFileSync(file, "utf8"); };
    for (const extension of [".css", ".png", ".jpg", ".webp"]) require.extensions[extension] = (module, file) => { module.exports = file; };
    const { OsrsClient } = await import("../game/OsrsClient");
    const { CORE_PLUGINS } = await import("@runelite/client/plugins/index");
    Object.setPrototypeOf(client, OsrsClient.prototype);
    client.switchTabFromHotkey = OsrsClient.prototype.switchTabFromHotkey;

    // On by default, in the plugin list.
    assert.equal(TabHotkeysPlugin.descriptor.enabledByDefault, true);
    assert.ok((CORE_PLUGINS as readonly unknown[]).includes(TabHotkeysPlugin), "registered");

    // Defaults: the F-keys and Esc as All Settings binds them; chat types as usual.
    const defaults = Object.fromEntries(TAB_HOTKEYS.map((t) => [t.id, (TabHotkeysConfig.items[t.id].default as Keybind).describe()]));
    assert.deepEqual(defaults, {
        combat: "F1", skills: "F2", quests: "F3", inventory: "Esc", equipment: "F4", prayer: "F5", magic: "F6",
        clan: "F7", account: "F9", friends: "F8", logout: "Not set", settings: "F10", emotes: "F11", music: "F12",
    });
    hotkeys.attach();
    assert.deepEqual(tap(F(1)).tabs, [0]);
    assert.deepEqual(tap(F(2)).tabs, [1]);
    assert.deepEqual(tap(F(8)).tabs, [9], "F8 friends");
    assert.deepEqual(tap(F(9)).tabs, [8], "F9 account");
    assert.deepEqual(tap(F(12)).tabs, [13]);
    assert.deepEqual(tap(ESCAPE).tabs, [3], "Esc opens the inventory");
    assert.deepEqual(tap(I), { events: typed(105, "KeyI"), tabs: [] }, "letters type into chat");
    assert.equal(hotkeys.chatToggleActive(), false, "no Press Enter to Chat while only F-keys and Esc are bound");
    line.text = "tester: *";
    hotkeys.chatLineRedrawn();
    assert.equal(line.text, "tester: *");

    // All Settings keybindings are followed until a tab is bound here.
    varbits.set(4675, 5);
    assert.deepEqual([tap(F(5)).tabs, tap(F(1)).tabs], [[0], []], "All Settings moved combat to F5");
    varbits.set(4675, 1);

    // Any key: a letter, a number, a symbol, Space, and a key with Ctrl.
    bind("inventory", new Keybind(73, 0));
    bind("prayer", new Keybind(49, 0));
    bind("magic", new Keybind(32, 0));
    bind("friends", new Keybind(81, 128));
    bind("logout", new Keybind(27, 0));
    bind("quests", Keybind.NOT_SET);
    assert.equal(hotkeys.chatToggleActive(), true, "a letter, number or Space is bound: Press Enter to Chat");
    hotkeys.keysProcessed();
    line.text = "tester: *";
    hotkeys.chatLineRedrawn();
    assert.equal(line.text, "tester: Press Enter to Chat...");

    assert.deepEqual(tap(I), { events: [], tabs: [3] }, "I opens the inventory and types nothing");
    assert.deepEqual(tap(ONE), { events: [], tabs: [5] }, "1 opens prayer");
    assert.deepEqual(tap(SPACE), { events: [], tabs: [6] }, "Space opens magic");
    assert.deepEqual(tap(key("KeyQ", "q", 81, { ctrlKey: true })).tabs, [9], "Ctrl+Q opens friends");
    assert.deepEqual(tap(Q).tabs, [], "Q alone doesn't");
    assert.deepEqual(tap(ESCAPE), { events: [[13, 0, true]], tabs: [10] }, "Esc opens logout, not the inventory");
    assert.deepEqual(tap(F(3)).tabs, [], "quests unbound");
    assert.deepEqual(tap(F(1)).tabs, [0], "F-keys not rebound keep working");
    assert.deepEqual(tap(W), { events: typed(119, "KeyW", true), tabs: [] }, "an unbound letter types nothing while locked");
    assert.deepEqual(tap(key("KeyI", "i", 73, { repeat: true })), { events: [], tabs: [] }, "holding I doesn't toggle again");

    // Enter opens the chat line; letters then type, hotkeys included; Enter sends and locks.
    assert.deepEqual(tap(ENTER).events, [], "the Enter that opens chat sends nothing");
    assert.equal(hotkeys.isTyping(), true);
    assert.deepEqual(tap(I), { events: typed(105, "KeyI"), tabs: [] }, "typing: I types");
    assert.deepEqual(tap(F(1)).tabs, [], "typing: F1 opens nothing");
    assert.deepEqual(tap(ENTER).events, [[84, 0, false]], "Enter reaches the chatbox, which sends");
    assert.equal(hotkeys.isTyping(), false);
    assert.deepEqual(tap(I).tabs, [3], "locked again: I is the inventory");

    // Escape leaves the message, clears it and opens no tab.
    tap(ENTER);
    varcs.set(CHATINPUT, "hello");
    assert.deepEqual(press(ESCAPE), { events: [], tabs: [] });
    assert.deepEqual(press({ ...ESCAPE, repeat: true } as any).events, [], "holding it closes nothing");
    release(ESCAPE);
    hotkeys.keysProcessed();
    assert.deepEqual([varcs.get(CHATINPUT), hotkeys.isTyping()], ["", false]);
    tap(ENTER);
    assert.equal(tap(BACKSPACE) && hotkeys.isTyping(), false, "Backspace on an empty line locks it");

    // Other text inputs keep their keys.
    state.prompt = true;
    assert.deepEqual(tap(I), { events: typed(105, "KeyI"), tabs: [] }, "an amount prompt");
    assert.deepEqual(tap(F(1)).tabs, [0], "F-keys still switch tabs at a prompt, as before");
    state.prompt = false;
    chatbox.onKey = null;
    assert.deepEqual(tap(I).tabs, [], "a chatbox prompt");
    chatbox.onKey = [73];
    state.loggedIn = false;
    assert.deepEqual(tap(I).tabs, [], "the login screen");
    assert.deepEqual(tap(F(1)).tabs, []);
    state.loggedIn = true;
    const field = { closest: (selector: string) => (selector.includes("input") ? {} : null) };
    assert.deepEqual(tap(key("KeyI", "i", 73, { target: field })).tabs, [], "a page text field");
    parts[0].hidden = true;
    assert.deepEqual(tap(ONE).tabs, [], "a dialogue's numbers");
    parts[0].hidden = false;

    // Persistence: the same storage read by a new config manager, as after a reload.
    assert.equal(storage.getItem("rl.config.tabhotkeys.inventory"), "73:0");
    configManager = configs();
    hotkeys.detach();
    hotkeys = new TabHotkeys(client as TabHotkeysClient, configManager);
    hotkeys.attach();
    assert.deepEqual(tap(I).tabs, [3], "I is still the inventory after a reload");
    assert.deepEqual(tap(F(3)).tabs, [], "quests still unbound");
    assert.equal(hotkeys.chatToggleActive(), true);

    // Resetting a tab (or the plugin's settings) follows All Settings again.
    bind("inventory", null);
    assert.deepEqual(tap(I).tabs, []);
    assert.deepEqual(tap(ESCAPE).tabs, [3], "inventory follows Esc again, and comes before logout on the shared key");
    bind("logout", null);
    assert.deepEqual(tap(ESCAPE).tabs, [3], "Esc is the inventory again");

    // Turned off: the F-key and Esc hotkeys are as before, and letters type.
    for (const t of TAB_HOTKEYS) bind(t.id, null);
    bind("inventory", new Keybind(73, 0));
    hotkeys.detach();
    assert.equal(input.tabHotkeys, undefined);
    assert.deepEqual(tap(F(1)).tabs, [0]);
    assert.deepEqual(tap(ESCAPE).tabs, [3]);
    assert.deepEqual(tap(I), { events: typed(105, "KeyI"), tabs: [] });

    assert.equal(bindingTypes(new Keybind(73, 0)), true);
    assert.equal(bindingTypes(new Keybind(73, 128)), false, "Ctrl+I types nothing");
    assert.equal(bindingTypes(new Keybind(112, 0)), false, "F1 types nothing");
    console.log("tab hotkeys ok");
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
