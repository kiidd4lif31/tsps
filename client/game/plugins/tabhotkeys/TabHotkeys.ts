import { BANKPIN_KEYPAD, REPORTABUSE, WORLDMAP } from "@runelite/api/gameval/InterfaceID";
import { CHATINPUT, DISPLAYNAME_INPUT_LISTENING, WORLDMAP_SEARCHING } from "@runelite/api/gameval/VarClientID";
import type { ConfigManager } from "@runelite/client/config/ConfigManager";
import { Keybind, VK_UNDEFINED } from "@runelite/client/config/Keybind";
import type { KeyRemapper } from "../../InputManager";
import { EnterToTypeChat } from "../../chat/EnterToTypeChat";
import { isPlainF11 } from "../../settings/fullscreenExit";
import {
    CHAT_LINE_PARTS, drawLockedChatLine, hasKeyListener, redrawChatLine, type WasdCameraClient,
} from "../../input/WasdCamera";
import { TAB_HOTKEYS, TabHotkeysConfig, type TabHotkey } from "./TabHotkeysConfig";

/** chatbox:universe, whose key listener (script 73) types into the chat line. */
const CHATBOX_UNIVERSE_UID = 162 << 16;
const CHATBOX_GROUP = 162;
/** The name-change screen (displayname_menu). */
const DISPLAYNAME_GROUP = 980;
/** The construction build menu, which sends every key to chat. */
const BUILD_MENU_GROUP = 458;
/** All Settings and the Collection Log, and the varbits both set while their search has the keys (script 1701). */
const SEARCHABLE_GROUPS = [134, 621];
const SEARCHING_VARBITS = [16073, 16074];
/** Java modifier masks: Ctrl, Cmd, Alt. */
const NON_SHIFT_MODIFIERS = 128 | 256 | 512;

const isEnter = (event: KeyboardEvent): boolean => event.code === "Enter" || event.code === "NumpadEnter";

/** Enter, "/" or ":". By character, so they work on every keyboard layout (AltGr is Ctrl+Alt). */
function opensChat(event: KeyboardEvent): boolean {
    if (isEnter(event)) return !event.ctrlKey && !event.altKey && !event.metaKey;
    return (event.key === "/" || event.key === ":") && event.ctrlKey === event.altKey && !event.metaKey;
}

/** A page field outside the game (a sidebar search, a form) has the keys. */
export function isPageTextInput(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    if (!element || typeof element.closest !== "function") return false;
    return element.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])") !== null;
}

/**
 * Whether a key types into chat when it isn't a hotkey: a letter, digit, symbol, numpad key or
 * Space, without Ctrl, Alt or Cmd. A tab bound to such a key needs "Press Enter to Chat".
 */
export function bindingTypes(bind: Keybind): boolean {
    if (bind.keyCode === VK_UNDEFINED || (bind.modifiers & NON_SHIFT_MODIFIERS) !== 0) return false;
    const code = bind.keyCode;
    return code === 32 || (code >= 48 && code <= 90) || (code >= 96 && code <= 111) || (code >= 186 && code <= 222);
}

export type TabHotkeysClient = WasdCameraClient & {
    /** Switches the side panel as the F-key hotkeys do: closes it again if it is already open. */
    switchTabFromHotkey(tab: number, escape: boolean): void;
};

/** The side-panel hotkeys, with any key bindable to each tab, and "Press Enter to Chat" when needed. */
export class TabHotkeys implements KeyRemapper {
    private readonly chat = new EnterToTypeChat({
        onChange: () => {
            this.redrawPending = true;
        },
        clearDraft: () => {
            this.clearDraftPending = true;
        },
    });
    private clearDraftPending = false;
    private redrawPending = false;
    private lineLocked = false;
    /** Escape presses that left the chat line: their repeats close nothing either. */
    private readonly escapeLeft = new Set<string>();

    constructor(
        private readonly client: TabHotkeysClient,
        private readonly configs: ConfigManager,
        /** Something else takes the keys now (First Person, a RuneLite chatbox input). */
        private readonly keysTakenElsewhere: () => boolean = () => false,
    ) {}

    attach(): void {
        this.chat.lock();
        this.redrawPending = true;
        this.client.inputManager.tabHotkeys = this;
    }

    detach(): void {
        if (this.client.inputManager.tabHotkeys !== this) return;
        this.client.inputManager.tabHotkeys = undefined;
        this.escapeLeft.clear();
        this.chat.lock();
        redrawChatLine(this.client);
    }

    // === Bindings ===

    /** The All Settings key of a tab as a browser key code: 0 unbound, 1-12 F1-F12, 13 Esc. */
    private allSettingsKeyCode(hotkey: TabHotkey): number {
        const value = this.client.varManager?.getVarbit(hotkey.varbit) ?? 0;
        if (value >= 1 && value <= 12) return 111 + value;
        return value === 13 ? 27 : 0;
    }

    /**
     * The key that opens a tab: the one bound here, or until the player binds it here, its All
     * Settings keybinding. A followed key matches whatever modifiers are held, as F-keys always have.
     */
    bindingFor(hotkey: TabHotkey): { bind: Keybind; followed: boolean } {
        const raw = this.configs.getConfiguration(TabHotkeysConfig.group, hotkey.id);
        if (raw !== undefined) return { bind: Keybind.parse(raw, Keybind.NOT_SET), followed: false };
        const code = this.allSettingsKeyCode(hotkey);
        return { bind: code === 0 ? Keybind.NOT_SET : new Keybind(code, 0), followed: true };
    }

    /** The tab a press opens, or undefined. The first tab in side-panel order wins a shared key. */
    tabFor(event: KeyboardEvent): number | undefined {
        const pressed = Keybind.fromEvent(event);
        for (const hotkey of TAB_HOTKEYS) {
            const { bind, followed } = this.bindingFor(hotkey);
            if (bind.equals(Keybind.NOT_SET)) continue;
            const matches = followed
                ? bind.keyCode !== VK_UNDEFINED && pressed.keyCode === bind.keyCode
                : bind.matches(event);
            if (matches) return hotkey.tab;
        }
        return undefined;
    }

    private pressEnterToChat(): boolean {
        const raw = this.configs.getConfiguration(TabHotkeysConfig.group, "pressEnterToChat");
        return raw === undefined ? TabHotkeysConfig.items.pressEnterToChat.default : raw === "true";
    }

    /** "Press Enter to Chat" applies: turned on, and a tab is bound to a key that types. */
    chatToggleActive(): boolean {
        return this.pressEnterToChat() && TAB_HOTKEYS.some((hotkey) => bindingTypes(this.bindingFor(hotkey).bind));
    }

    // === Hotkeys (OsrsClient.handleSidePanelHotkey) ===

    /** A side-panel hotkey press, in place of the F-key and Esc hotkeys. True when the key goes no further. */
    handleHotkey(event: KeyboardEvent): boolean {
        if (!this.client.isLoggedIn() || isPageTextInput(event.target)) return false;
        // Escape held after it left the chat line closes nothing and opens no tab.
        if (event.repeat && this.escapeLeft.has(event.code)) return false;
        const toggle = this.chatToggleActive();
        const locked = toggle && this.chatboxFocused();
        // Typing a message, here or in WASD Camera's or Key Remapping's "Press Enter to Chat":
        // every key types, hotkeys included.
        if (locked && this.chat.isTyping()) return false;
        if (this.otherChatToggleTyping()) return false;
        const tab = this.tabFor(event);
        if (tab === undefined) return false;
        // A key that types, while a prompt, a search or the bank PIN has the keys, types there.
        if (bindingTypes(Keybind.fromEvent(event)) && !locked && this.gameTextInputActive()) return false;
        const escape = event.code === "Escape" || event.key === "Escape";
        if (!event.repeat) this.client.switchTabFromHotkey(tab, escape);
        // Plain F11 stays the browser's fullscreen key.
        if (!isPlainF11(event)) event.preventDefault();
        // Esc goes on to the game, as the Esc hotkey always has.
        if (escape) return false;
        event.stopImmediatePropagation();
        return true;
    }

    /** WASD Camera or Key Remapping holds the chat line open for typing. */
    private otherChatToggleTyping(): boolean {
        const input = this.client.inputManager;
        const other = input.keyRemapping ?? input.keyRemapper;
        return other !== undefined && other.isTyping?.() === true;
    }

    /** A prompt (an amount, a name, a search) or another interface listening for keys has typed keys. */
    private gameTextInputActive(): boolean {
        const client = this.client;
        if (client.isWidgetTextInputActive()) return true;
        const widgets = client.widgetManager;
        if (!widgets) return false;
        if (!hasKeyListener(widgets.getWidgetByUid(CHATBOX_UNIVERSE_UID))) return true;
        const vars = client.varManager;
        if (vars.getVarcInt(WORLDMAP_SEARCHING) === 1 && this.isOpen(WORLDMAP)) return true;
        if (vars.getVarcInt(DISPLAYNAME_INPUT_LISTENING) === 1 && this.isOpen(DISPLAYNAME_GROUP)) return true;
        if (this.isOpen(REPORTABUSE) || widgets.rootInterface === BUILD_MENU_GROUP || this.isOpen(BUILD_MENU_GROUP)) return true;
        if (SEARCHING_VARBITS.every((id) => vars.getVarbit(id) === 1) && SEARCHABLE_GROUPS.some((id) => this.isOpen(id))) return true;
        if (this.isOpen(BANKPIN_KEYPAD)) return true;
        // A dialogue hides the chat line's own parts, as script 73 checks, and takes number keys.
        if (CHAT_LINE_PARTS.some((uid) => {
            const part = widgets.getWidgetByUid(uid);
            return !part || part.hidden === true || part.isHidden === true;
        })) return true;
        return this.otherInterfaceTakesKeys();
    }

    // === Press Enter to Chat (InputManager remapper) ===

    remapKeyDown(event: KeyboardEvent): KeyboardEvent | null | undefined {
        if (!event.repeat) this.escapeLeft.delete(event.code);
        else if (this.escapeLeft.has(event.code)) return null;
        if (!this.chatToggleActive() || !this.chatboxFocused()) return undefined;
        if (this.chat.isTyping()) {
            if (event.code === "Escape") {
                if (!event.repeat) {
                    this.clearDraftPending = true;
                    this.chat.lock();
                }
                this.escapeLeft.add(event.code);
                return null;
            }
            if (!event.repeat && (isEnter(event) ||
                (event.code === "Backspace" && !this.client.varManager.getVarcString(CHATINPUT)))) {
                this.chat.lock();
            }
            return undefined;
        }
        if (!event.repeat && opensChat(event)) {
            this.chat.keyDown(event);
            // The Enter that opens the line sends nothing; "/" and ":" are typed into it.
            if (isEnter(event)) return null;
        }
        return undefined;
    }

    remapKeyUp(event: KeyboardEvent): undefined {
        this.escapeLeft.delete(event.code);
        return undefined;
    }

    isChatInputBlocked(): boolean {
        return this.chatToggleActive() && !this.chat.isTyping() && this.chatboxFocused();
    }

    keysProcessed(): void {
        if (this.clearDraftPending) {
            this.clearDraftPending = false;
            this.client.varManager.setVarcString(CHATINPUT, "");
            this.redrawPending = true;
        }
        const locked = this.isChatInputBlocked();
        if (!this.redrawPending && locked === this.lineLocked) return;
        this.lineLocked = locked;
        this.redrawPending = false;
        redrawChatLine(this.client);
    }

    chatLineRedrawn(): void {
        if (this.isChatInputBlocked()) drawLockedChatLine(this.client.widgetManager);
    }

    isTyping(): boolean {
        return this.chat.isTyping();
    }

    /**
     * Nothing but the chatbox takes typed keys, as RuneLite's chatboxFocused (see Key Remapping):
     * not a prompt, a search, the bank PIN, a dialogue or another plugin's chatbox input.
     */
    chatboxFocused(): boolean {
        const client = this.client;
        const widgets = client.widgetManager;
        if (!widgets || !client.isLoggedIn() || !client.followPlayerCamera) return false;
        if (client.isWidgetTextInputActive() || this.keysTakenElsewhere()) return false;
        if (!hasKeyListener(widgets.getWidgetByUid(CHATBOX_UNIVERSE_UID))) return false;
        const vars = client.varManager;
        if (vars.getVarcInt(WORLDMAP_SEARCHING) === 1 && this.isOpen(WORLDMAP)) return false;
        if (vars.getVarcInt(DISPLAYNAME_INPUT_LISTENING) === 1 && this.isOpen(DISPLAYNAME_GROUP)) return false;
        if (this.isOpen(REPORTABUSE) || widgets.rootInterface === BUILD_MENU_GROUP || this.isOpen(BUILD_MENU_GROUP)) return false;
        if (SEARCHING_VARBITS.every((id) => vars.getVarbit(id) === 1) && SEARCHABLE_GROUPS.some((id) => this.isOpen(id))) return false;
        if (this.isOpen(BANKPIN_KEYPAD) || CHAT_LINE_PARTS.some((uid) => {
            const part = widgets.getWidgetByUid(uid);
            return !part || part.hidden === true || part.isHidden === true;
        })) return false;
        return !this.otherInterfaceTakesKeys();
    }

    /** Another open interface listens for keys, such as a bank search. */
    private otherInterfaceTakesKeys(): boolean {
        const widgets = this.client.widgetManager;
        if (!widgets) return false;
        for (const parent of widgets.interfaceParents.values()) {
            const group = parent.group | 0;
            if (group === CHATBOX_GROUP || group === widgets.rootInterface) continue;
            for (const widget of (widgets.getGroup(group)?.widgetsByUid.values() ?? []) as Iterable<any>) {
                if (hasKeyListener(widget) && !widgets.isEffectivelyHidden(widget.uid)) return true;
                for (const child of (widget.children ?? []) as any[]) {
                    if (hasKeyListener(child) && !widgets.isEffectivelyHidden(child.uid)) return true;
                }
            }
        }
        return false;
    }

    private isOpen(group: number): boolean {
        for (const parent of this.client.widgetManager.interfaceParents.values()) if ((parent.group | 0) === group) return true;
        return false;
    }
}
