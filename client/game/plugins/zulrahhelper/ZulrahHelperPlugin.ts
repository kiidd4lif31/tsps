import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import type { OsrsClient } from "../../OsrsClient";
import type { WidgetOverlay } from "../ClientPluginManager";
import { AssistantPanelOverlay } from "../skillassistants/AssistantPanelOverlay";
import { ZULRAH_IDS, ZulrahTracker, placeOf, type Form } from "./ZulrahRotations";

/** Ticks Zulrah may be out of sight (diving) before the fight counts as over. */
const GONE_TICKS = 20;

/**
 * A small text box while fighting Zulrah: the rotation, current form, next form, prayer and
 * where to stand. Client-only: it reads Zulrah's NPC id (2042 green, 2043 red, 2044 blue) and
 * position. Turn it on or off under Plugins, "Zulrah Helper" (on by default).
 */
export class ZulrahHelperPlugin extends Plugin {
    static descriptor: PluginDescriptor = {
        name: "Zulrah Helper",
        description: "While fighting Zulrah, show the rotation, current and next form, prayer and where to stand.",
        tags: ["zulrah", "boss", "overlay", "prayer"],
        enabledByDefault: true,
        configKey: "zulrahhelperplugin",
    };

    private readonly client: OsrsClient;
    private readonly tracker = new ZulrahTracker();
    private reference: { x: number; y: number } | null = null;
    private gone = 0;
    readonly widgetOverlay: WidgetOverlay;

    constructor(client?: OsrsClient) {
        super();
        this.client = client ?? inject<OsrsClient>(CLIENT_TOKEN);
        this.widgetOverlay = new AssistantPanelOverlay("ZulrahHelperOverlay", "TOP_LEFT", "Zulrah helper", () => this.rows());
    }

    protected async startUp(): Promise<void> {
        this.clear();
    }

    protected async shutDown(): Promise<void> {
        this.clear();
    }

    private clear(): void {
        this.tracker.reset();
        this.reference = null;
        this.gone = 0;
    }

    /** Zulrah's form and tile (its centre, in world sub-tiles), if it is loaded. */
    private findZulrah(): { form: Form; x: number; y: number } | null {
        const npcs = this.client?.npcEcs;
        if (!npcs) return null;
        for (const ecsId of npcs.getAllActiveIds()) {
            if (!npcs.isLinked(ecsId)) continue;
            const form = ZULRAH_IDS[npcs.getNpcTypeId(ecsId) | 0];
            if (!form) continue;
            return { form, x: npcs.getWorldX(ecsId) >> 7, y: npcs.getWorldY(ecsId) >> 7 };
        }
        return null;
    }

    onGameTick(): void {
        if (!this.isStarted()) return;
        const zulrah = this.findZulrah();
        if (!zulrah) {
            if (this.tracker.active && ++this.gone > GONE_TICKS) this.clear();
            return;
        }
        this.gone = 0;
        if (!this.reference) {
            // Only start a fight from its opening: green in the middle. Mid-fight starts anchor
            // on the first sighting only if it is the opening, otherwise wait for the next fight.
            if (zulrah.form !== "green") return;
            this.reference = { x: zulrah.x, y: zulrah.y };
        }
        const at = placeOf(zulrah.x, zulrah.y, this.reference);
        if (!at) return; // diving or moving between places
        if (!this.tracker.active && at !== "middle") {
            this.reference = null;
            return;
        }
        this.tracker.observe({ at, form: zulrah.form });
    }

    rows(): string[] {
        if (!this.isStarted()) return [];
        const advice = this.tracker.advice();
        if (!advice) return [];
        return [
            `Rotation: ${advice.rotation}`,
            `Now: ${advice.current}`,
            `Next: ${advice.next}`,
            `Prayer: ${advice.prayer}`,
            `Stand: ${advice.stand}`,
        ];
    }
}
