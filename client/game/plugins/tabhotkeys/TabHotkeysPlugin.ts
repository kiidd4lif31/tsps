import type { ConfigChanged } from "@runelite/api/events";
import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { ChatboxPanelManager } from "@runelite/client/game/chatbox/ChatboxPanelManager";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import { PluginManager } from "@runelite/client/plugins/PluginManager";
import { CHAT_LINE_REDRAW_SCRIPT } from "../../input/WasdCamera";
import type { OsrsClient } from "../../OsrsClient";
import type { ClientPlugin } from "../ClientPluginManager";
import { FirstPersonPlugin } from "../firstperson/FirstPersonPlugin";
import { TabHotkeys, type TabHotkeysClient } from "./TabHotkeys";
import { TAB_HOTKEYS, TabHotkeysConfig } from "./TabHotkeysConfig";

/**
 * Side-panel tab hotkeys on any key. On by default; until a tab is bound here it follows its All
 * Settings keybinding, so the F-keys and Esc work as before.
 */
export class TabHotkeysPlugin extends Plugin implements ClientPlugin {
    static descriptor: PluginDescriptor = {
        name: "Tab Hotkeys",
        description: "Bind any key, with Ctrl, Alt or Shift if you like, to open each side-panel tab. " +
            "Uses the F-key and Esc keybindings from All Settings until you change a tab here",
        tags: ["hotkeys", "keys", "keybind", "tabs", "remap", "f-keys"],
        enabledByDefault: true,
        configKey: "tabhotkeysplugin",
    };

    static config = TabHotkeysConfig;

    private readonly plugins = inject(PluginManager);
    private readonly configs = inject(ConfigManager);
    readonly hotkeys: TabHotkeys;

    constructor() {
        super();
        const chatbox = inject(ChatboxPanelManager);
        this.hotkeys = new TabHotkeys(
            inject<OsrsClient>(CLIENT_TOKEN) as unknown as TabHotkeysClient,
            this.configs,
            () => this.plugins.getPlugin(FirstPersonPlugin)?.isActive() === true || chatbox.getCurrentInput() !== undefined,
        );
    }

    protected override async startUp(): Promise<void> {
        this.hotkeys.attach();
    }

    protected override async shutDown(): Promise<void> {
        this.hotkeys.detach();
    }

    onConfigChanged(event: ConfigChanged): void {
        if (event.getGroup() === TabHotkeysConfig.group && this.isStarted()) this.hotkeys.keysProcessed();
    }

    onScriptFinished(scriptId: number): void {
        if (!this.isStarted()) return;
        if (scriptId === CHAT_LINE_REDRAW_SCRIPT) this.hotkeys.chatLineRedrawn();
    }

    /** Keeps the chat line's "Press Enter to Chat" in step with interfaces opening and closing. */
    afterFrame(): void {
        this.hotkeys.keysProcessed();
    }
}
