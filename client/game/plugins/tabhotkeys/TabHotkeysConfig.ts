import { ConfigGroup, ConfigItem, ConfigSection } from "@runelite/client/config/ConfigItem";
import { Keybind } from "@runelite/client/config/Keybind";

/**
 * One side-panel tab. `key` is its All Settings keybinding varbit (OSRS key codes: 0 unbound,
 * 1-12 F1-F12, 13 Esc), which a tab follows until the player binds it here.
 */
export interface TabHotkey {
    readonly id: string;
    readonly name: string;
    readonly tab: number;
    readonly varbit: number;
    /** The browser key code of the key a new account's All Settings binds (0: unbound). */
    readonly defaultKeyCode: number;
}

const F = (n: number) => 111 + n;
const ESC = 27;

/** The tabs, in side-panel order; names as the side panel's tooltips. */
export const TAB_HOTKEYS: readonly TabHotkey[] = [
    { id: "combat", name: "Combat Options", tab: 0, varbit: 4675, defaultKeyCode: F(1) },
    { id: "skills", name: "Skills", tab: 1, varbit: 4676, defaultKeyCode: F(2) },
    { id: "quests", name: "Quest List", tab: 2, varbit: 4677, defaultKeyCode: F(3) },
    { id: "inventory", name: "Inventory", tab: 3, varbit: 4678, defaultKeyCode: ESC },
    { id: "equipment", name: "Worn Equipment", tab: 4, varbit: 4679, defaultKeyCode: F(4) },
    { id: "prayer", name: "Prayer", tab: 5, varbit: 4680, defaultKeyCode: F(5) },
    { id: "magic", name: "Magic", tab: 6, varbit: 4682, defaultKeyCode: F(6) },
    { id: "clan", name: "Clan Chat", tab: 7, varbit: 4683, defaultKeyCode: F(7) },
    { id: "account", name: "Account Management", tab: 8, varbit: 6517, defaultKeyCode: F(9) },
    { id: "friends", name: "Friends List", tab: 9, varbit: 4684, defaultKeyCode: F(8) },
    { id: "logout", name: "Logout", tab: 10, varbit: 4689, defaultKeyCode: 0 },
    { id: "settings", name: "Settings", tab: 11, varbit: 4686, defaultKeyCode: F(10) },
    { id: "emotes", name: "Emotes", tab: 12, varbit: 4687, defaultKeyCode: F(11) },
    { id: "music", name: "Music Player", tab: 13, varbit: 4688, defaultKeyCode: F(12) },
];

export type TabHotkeyValue = Keybind;

const tabItem = (hotkey: TabHotkey, position: number) =>
    ConfigItem<TabHotkeyValue>({
        name: hotkey.name,
        description: `The key that opens the ${hotkey.name} tab. Click, then press any key (with Ctrl, Alt or Shift if you like); ` +
            "Backspace or Delete unbinds it; clicking away cancels. Until you change it here, it follows All Settings > Controls.",
        position,
        section: "tabs",
        keybind: true,
        bindEscape: true,
        // Shown until the player binds the tab here; until then it follows All Settings > Controls.
        default: hotkey.defaultKeyCode === 0 ? Keybind.NOT_SET : new Keybind(hotkey.defaultKeyCode, 0),
    });

export const TabHotkeysConfig = ConfigGroup("tabhotkeys", {
    ...Object.fromEntries(TAB_HOTKEYS.map((hotkey, index) => [hotkey.id, tabItem(hotkey, index)])),
    pressEnterToChat: ConfigItem({
        name: "Press Enter to Chat",
        description: "While a tab is bound to a key that types (a letter, number, symbol or Space), lock the chat line like " +
            "RuneLite's Key Remapping: Enter opens it, and Enter (send) or Escape (leave) locks it again.",
        position: 20,
        default: true,
    }),
} as Record<string, ReturnType<typeof tabItem>> & {
    pressEnterToChat: ReturnType<typeof ConfigItem<boolean>>;
}, {
    sections: {
        tabs: ConfigSection({ name: "Tab hotkeys", position: 0 }),
    },
});
