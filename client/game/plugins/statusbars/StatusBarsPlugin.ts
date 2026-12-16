import type { ConfigChanged } from "@runelite/api/events";
import { DISEASE, POISON, SA_ENERGY } from "@runelite/api/gameval/VarPlayerID";
import { PRAYER_ALLACTIVE, STAMINA_ACTIVE } from "@runelite/api/gameval/VarbitID";
import { ConfigGroup, ConfigItem } from "@runelite/client/config/ConfigItem";
import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import { VARP_GAMEFRAME_317 } from "../../../common/ui/gameframeLayout";
import { FONT_PLAIN_11 } from "../../../ui/fonts";
import { drawTextGL } from "../../../widgets/components/TextRenderer";
import { getMousePos } from "../../InputManager";
import type { OsrsClient } from "../../OsrsClient";
import type { ClientPlugin, WidgetOverlay, WidgetOverlayDrawContext } from "../ClientPluginManager";

/** Port of RuneLite's Status Bars: HP/prayer/etc. bars beside the inventory. */

type Rgba = [number, number, number, number];
const rgba = (r: number, g: number, b: number, a = 255): Rgba => [r / 255, g / 255, b / 255, a / 255];

const BACKGROUND = rgba(0, 0, 0, 150);
const HEALTH_COLOR = rgba(225, 35, 0, 125);
const POISONED_COLOR = rgba(0, 145, 0, 150);
const VENOMED_COLOR = rgba(0, 65, 0, 150);
const DISEASE_COLOR = rgba(255, 193, 75, 181);
const PRAYER_COLOR = rgba(50, 200, 200, 175);
const ACTIVE_PRAYER_COLOR = rgba(57, 255, 186, 225);
const ENERGY_COLOR = rgba(199, 174, 0, 220);
const RUN_STAMINA_COLOR = rgba(160, 124, 72, 255);
const SPECIAL_ATTACK_COLOR = rgba(3, 153, 0, 195);

// SpriteID.OrbIcon
const HITPOINTS_ICON = 1067;
const PRAYER_ICON = 1068;
const WALK_ICON = 1069;
const SPECIAL_ICON = 1610;

const SKILL_HITPOINTS = 3;
const SKILL_PRAYER = 5;

const BAR_WIDTH = 20;
const HEIGHT = 252;
const RESIZED_BOTTOM_HEIGHT = 272;
const SKILL_ICON_HEIGHT = 35;
const COUNTER_ICON_HEIGHT = 18;

// RuneLite's Viewport enum: the widget each layout's bars hang off.
const SIDE_PANELS_FIXED = (548 << 16) | 80; // Toplevel.SIDE_PANELS
const SIDE_CONTAINER_RESIZABLE = (161 << 16) | 73; // ToplevelOsrsStretch.SIDE_CONTAINER
const SIDE_BACKGROUND_MODERN = (164 << 16) | 70; // ToplevelPreEoc.SIDE_BACKGROUND

const BAR_MODES = {
    Disabled: "disabled",
    Hitpoints: "hitpoints",
    Prayer: "prayer",
    "Run energy": "run",
    "Special attack": "special",
} as const;
type BarMode = (typeof BAR_MODES)[keyof typeof BAR_MODES];

export const StatusBarsConfig = ConfigGroup("statusbars", {
    enableCounter: ConfigItem({
        name: "Show counters",
        description: "Shows current value of the status on the bar.",
        position: 1,
        default: true,
    }),
    enableSkillIcon: ConfigItem({
        name: "Show icons",
        description: "Adds skill icons at the top of the bars.",
        position: 2,
        default: true,
    }),
    leftBarMode: ConfigItem({
        name: "Left bar",
        description: "Configures the left status bar.",
        position: 3,
        enum: BAR_MODES,
        default: "hitpoints" as BarMode,
    }),
    rightBarMode: ConfigItem({
        name: "Right bar",
        description: "Configures the right status bar.",
        position: 4,
        enum: BAR_MODES,
        default: "prayer" as BarMode,
    }),
    resetPosition: ConfigItem({
        name: "Reset position",
        description: "Puts the bars back beside the inventory. Hold Alt and drag the bars to move them; Alt + right-click on them resets them too.",
        position: 5,
        default: false,
    }),
    // Where the bars were dragged to, as an offset from their place beside the inventory, in
    // layout units. Saved here so it survives a reload.
    offsetX: ConfigItem({ name: "", description: "", hidden: true, default: 0 }),
    offsetY: ConfigItem({ name: "", description: "", hidden: true, default: 0 }),
});

type Bar = { current: number; max: number; color: Rgba; icon: number };
type Rect = { x: number; y: number; w: number; h: number };

export class StatusBarsPlugin extends Plugin implements ClientPlugin {
    static descriptor: PluginDescriptor = {
        name: "Status Bars",
        description: "Draws status bars next to the inventory showing current HP & prayer and more.",
        tags: ["hitpoints", "hp", "prayer", "overlay", "combat"],
        configKey: "statusbarsplugin",
        // On by default for everyone on TSPS (Val, Dec 2026); a saved choice is kept.
        enabledByDefault: true,
    };

    static config = StatusBarsConfig;

    private readonly config = inject(ConfigManager).getConfig(StatusBarsConfig);
    private readonly osrsClient: OsrsClient;
    private readonly configManager = inject(ConfigManager);

    /** The bars' device rects from the last draw, for hit-testing Alt drags. */
    private drawnRects: Rect[] = [];
    private drawnScale: [number, number] = [1, 1];
    private removeInputFilter?: () => void;
    private drag?: { startX: number; startY: number; offsetX: number; offsetY: number; dx: number; dy: number };
    private altOutline = false;

    readonly widgetOverlay: WidgetOverlay = {
        drawAtAnchor: true,
        signature: () => {
            const layout = this.layout();
            if (!layout) return "";
            const { anchor, bars } = layout;
            const [ox, oy] = this.offset();
            return [
                anchor._absX, anchor._absY, anchor._absWidth, anchor._absHeight, ox, oy, this.altOutline,
                this.config.enableCounter(), this.config.enableSkillIcon(),
                ...bars.flatMap((b) => (b ? [b.current, b.max, b.color, b.icon] : [-1])),
            ].join(",");
        },
        draw: (context) => this.draw(context),
    };

    constructor(osrsClient?: OsrsClient) {
        super();
        this.osrsClient = osrsClient ?? inject<OsrsClient>(CLIENT_TOKEN);
    }

    protected async startUp(): Promise<void> {
        const input = this.osrsClient?.inputManager;
        if (input?.addInputFilter) this.removeInputFilter = input.addInputFilter(this.onInput);
        if (typeof window !== "undefined") {
            window.addEventListener("mousemove", this.onDragMove);
            window.addEventListener("mouseup", this.onDragEnd);
        }
    }

    protected async shutDown(): Promise<void> {
        this.removeInputFilter?.();
        this.removeInputFilter = undefined;
        if (typeof window !== "undefined") {
            window.removeEventListener("mousemove", this.onDragMove);
            window.removeEventListener("mouseup", this.onDragEnd);
        }
        this.drag = undefined;
        this.altOutline = false;
        this.drawnRects = [];
    }

    onConfigChanged(event: ConfigChanged): void {
        if (event.getGroup() !== StatusBarsConfig.group || event.getKey() !== "resetPosition") return;
        if (this.config.resetPosition() !== true) return;
        this.resetPosition();
        this.configManager.setConfigValue(StatusBarsConfig, "resetPosition", false);
    }

    /** The saved offset in layout units, or the one being dragged to. */
    offset(): [number, number] {
        if (this.drag) return [this.drag.offsetX + this.drag.dx, this.drag.offsetY + this.drag.dy];
        return [Number(this.config.offsetX()) || 0, Number(this.config.offsetY()) || 0];
    }

    resetPosition(): void {
        this.drag = undefined;
        this.configManager.setConfigValue(StatusBarsConfig, "offsetX", 0);
        this.configManager.setConfigValue(StatusBarsConfig, "offsetY", 0);
    }

    private mouse(event: MouseEvent): [number, number] | undefined {
        const element = this.osrsClient?.inputManager?.element;
        return element ? (getMousePos(element, event) as unknown as [number, number]) : undefined;
    }

    private hits(x: number, y: number): boolean {
        return this.drawnRects.some((r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
    }

    /** Alt-drag moves the bars, Alt + right-click on them resets them, as RuneLite's movable overlays. */
    readonly onInput = (type: string, event: MouseEvent | KeyboardEvent): boolean => {
        if (type === "keyPressed" || type === "keyReleased") {
            if ((event as KeyboardEvent).key === "Alt") this.altOutline = type === "keyPressed" && this.isStarted();
            return false;
        }
        if (type !== "mousePressed" || !this.isStarted()) return false;
        const mouse = event as MouseEvent;
        if (!mouse.altKey) return false;
        const at = this.mouse(mouse);
        if (!at || !this.hits(at[0], at[1])) return false;
        if (mouse.button === 2) {
            this.resetPosition();
            return true;
        }
        if (mouse.button !== 0) return false;
        const [offsetX, offsetY] = this.offset();
        this.drag = { startX: at[0], startY: at[1], offsetX, offsetY, dx: 0, dy: 0 };
        return true;
    };

    private readonly onDragMove = (event: MouseEvent): void => {
        const drag = this.drag;
        if (!drag) return;
        const at = this.mouse(event);
        if (!at) return;
        const [sx, sy] = this.drawnScale;
        drag.dx = (at[0] - drag.startX) / (sx || 1);
        drag.dy = (at[1] - drag.startY) / (sy || 1);
    };

    private readonly onDragEnd = (event: MouseEvent): void => {
        const drag = this.drag;
        if (!drag) return;
        this.onDragMove(event);
        this.drag = undefined;
        this.configManager.setConfigValue(StatusBarsConfig, "offsetX", Math.round(drag.offsetX + drag.dx));
        this.configManager.setConfigValue(StatusBarsConfig, "offsetY", Math.round(drag.offsetY + drag.dy));
    };

    /** The side panel to anchor to and the two bars, or nothing where they have no place (317 fixed). */
    private layout() {
        const client = this.osrsClient;
        const manager = client.widgetManager;
        if (!this.isStarted() || !manager) return undefined;
        const root = manager.rootInterface;
        const uid =
            root === 548 ? SIDE_PANELS_FIXED
            : root === 161 ? SIDE_CONTAINER_RESIZABLE
            : root === 164 ? SIDE_BACKGROUND_MODERN
            : -1;
        // The 317 frames reuse roots 548/161 under this varp; only resizable keeps the bars.
        if (uid < 0) return undefined;
        if (root === 548 && client.varManager?.getVarp(VARP_GAMEFRAME_317) === 1) return undefined;
        const anchor: any = manager.getWidgetByUid(uid);
        if (!anchor || manager.isEffectivelyHidden(uid) || !(anchor._absWidth > 0)) return undefined;
        return {
            anchor,
            modern: root === 164,
            bars: [this.bar(this.config.leftBarMode()), this.bar(this.config.rightBarMode())],
        };
    }

    private bar(mode: BarMode): Bar | undefined {
        const client = this.osrsClient;
        const vars = client.varManager;
        const cs2 = client.cs2Vm?.context;
        if (!vars || !cs2) return undefined;
        switch (mode) {
            case "hitpoints": {
                const poison = vars.getVarp(POISON);
                const color =
                    poison >= 1_000_000 ? VENOMED_COLOR
                    : poison > 0 ? POISONED_COLOR
                    : vars.getVarp(DISEASE) > 0 ? DISEASE_COLOR
                    : HEALTH_COLOR;
                return {
                    current: cs2.getStatLevel?.(SKILL_HITPOINTS) ?? 1,
                    max: cs2.getStatBase?.(SKILL_HITPOINTS) ?? 1,
                    color,
                    icon: HITPOINTS_ICON,
                };
            }
            case "prayer":
                return {
                    current: cs2.getStatLevel?.(SKILL_PRAYER) ?? 1,
                    max: cs2.getStatBase?.(SKILL_PRAYER) ?? 1,
                    color: vars.getVarbit(PRAYER_ALLACTIVE) !== 0 ? ACTIVE_PRAYER_COLOR : PRAYER_COLOR,
                    icon: PRAYER_ICON,
                };
            case "run":
                return {
                    current: Math.floor((cs2.getRunEnergy?.() ?? 0) / 100),
                    max: 100,
                    color: vars.getVarbit(STAMINA_ACTIVE) !== 0 ? RUN_STAMINA_COLOR : ENERGY_COLOR,
                    icon: WALK_ICON,
                };
            case "special":
                return {
                    current: Math.floor(vars.getVarp(SA_ENERGY) / 10),
                    max: 100,
                    color: SPECIAL_ATTACK_COLOR,
                    icon: SPECIAL_ICON,
                };
            default:
                return undefined;
        }
    }

    private draw(context: WidgetOverlayDrawContext): Rect[] {
        const layout = this.layout();
        if (!layout) return [];
        const { anchor, modern, bars } = layout;
        // Device pixels per layout unit, from the anchor's drawn size.
        const sx = anchor._absWidth / Math.max(1, anchor.width);
        const sy = anchor._absHeight / Math.max(1, anchor.height);
        const x = anchor._absX;
        const y = anchor._absY;
        // RuneLite's Viewport offsets: modern puts both bars left of the panel.
        const height = modern ? RESIZED_BOTTOM_HEIGHT : HEIGHT;
        const lefts = modern
            ? [x - 51 * sx, x - 25 * sx]
            : [x - BAR_WIDTH * sx, x + anchor._absWidth];
        const top = modern ? y : y + 4 * sy;
        const rects: Rect[] = [];
        const [ox, oy] = this.offset();
        this.drawnScale = [sx, sy];
        bars.forEach((bar, i) => {
            if (!bar) return;
            const rect = { x: lefts[i] + ox * sx, y: top + oy * sy, w: BAR_WIDTH * sx, h: height * sy };
            this.drawBar(context, bar, rect, sx, sy);
            rects.push(rect);
            if (this.altOutline || this.drag) {
                // RuneLite's yellow outline on movable overlays while Alt is held.
                const glr = context.renderer;
                const c: Rgba = this.drag ? [1, 1, 0, 200 / 255] : [1, 1, 0, 100 / 255];
                glr.drawRect(rect.x, rect.y, rect.w, sy, c);
                glr.drawRect(rect.x, rect.y + rect.h - sy, rect.w, sy, c);
                glr.drawRect(rect.x, rect.y, sx, rect.h, c);
                glr.drawRect(rect.x + rect.w - sx, rect.y, sx, rect.h, c);
            }
        });
        this.drawnRects = rects;
        return rects;
    }

    private drawBar(context: WidgetOverlayDrawContext, bar: Bar, r: Rect, sx: number, sy: number): void {
        const glr = context.renderer;
        // BarRenderer: outline + fill in the same translucent black, then the level fill.
        glr.drawRect(r.x, r.y, r.w, r.h, BACKGROUND);
        glr.drawRect(r.x, r.y, r.w, sy, BACKGROUND);
        glr.drawRect(r.x, r.y + r.h - sy, r.w, sy, BACKGROUND);
        glr.drawRect(r.x, r.y + sy, sx, r.h - 2 * sy, BACKGROUND);
        glr.drawRect(r.x + r.w - sx, r.y + sy, sx, r.h - 2 * sy, BACKGROUND);
        const ratio = bar.max > 0 ? bar.current / bar.max : 0;
        const filled = ratio >= 1 ? r.h : Math.round(ratio * (r.h / sy)) * sy;
        if (filled > 2 * sy) {
            glr.drawRect(r.x + sx, r.y + sy + r.h - filled, r.w - 2 * sx, filled - 2 * sy, bar.color);
        }

        const showIcon = this.config.enableSkillIcon();
        if (showIcon) {
            const icon = context.sprite(bar.icon);
            if (icon) {
                const w = icon.w * sx;
                glr.drawTexture(icon, Math.round(r.x + (r.w - w) / 2), r.y + 4 * sy, w, icon.h * sy);
            }
        }
        if (this.config.enableCounter()) {
            const baseline = showIcon ? SKILL_ICON_HEIGHT : COUNTER_ICON_HEIGHT;
            drawTextGL(
                glr, context.fontLoader, String(bar.current),
                r.x, r.y, r.w, baseline * sy,
                FONT_PLAIN_11, 0xffffff, 1, 2, true, 1, undefined, sx, sy,
            );
        }
    }
}
