import { createChild, revalidate, setAction, setHidden, WidgetType } from "../../../widgets/custom/dynamicWidgets";
import { markWidgetInteractionDirty } from "../../../widgets/WidgetInteraction";
import { addSpriteOverride } from "../../../widgets/gl/spriteOverrides";
import type { WidgetManager } from "../../../widgets/WidgetManager";
import type { WidgetNode } from "../../../widgets/WidgetNode";

/**
 * Settings side panel (116) > a fourth tab, "Animation Smoothing", after Controls, Audio and
 * Display. The cache's tabs are 60 wide with 3-pixel gaps; four tabs are 45 wide with 2-pixel
 * gaps, so the three existing ones are narrowed while the panel is open and put back when it
 * closes. The new tab copies the Display tab's chrome (its six tab pieces and icon slot) and
 * follows the cache's own tab scripts (2597 selected, 2598 unselected, 3913 hover), including the
 * transparent side panel style (varbit 4609).
 *
 * The cache keeps the chosen tab in varbit 9683 (0 Controls, 1 Audio, 2 Display) and its scripts
 * redraw the tabs whenever that changes. Our tab is a client-only choice: while it is open the
 * three cache panels are hidden and ours is shown, and a click on a cache tab (which its script
 * 3917 answers by showing that tab's panel) closes ours.
 */

const side = (child: number) => (116 << 16) | child;
const HEADER = side(1);
const TITLE = side(2);
const CONTENT = side(3);
const PANELS = [side(4), side(9), side(10)]; // Controls, Audio, Display
const UNDERLINE = side(68);
/** Each cache tab: its button, then overlay left/middle/right and opaque left/middle/right pieces. */
const CACHE_TABS = [
    { button: side(58), pieces: [59, 60, 61, 62, 63, 64, 65].map(side) },
    { button: side(66), pieces: [69, 70, 71, 72, 73, 74, 75].map(side) },
    { button: side(67), pieces: [76, 77, 78, 79, 80, 81, 82].map(side) },
];
const TAB_NAMES = ["Controls", "Audio", "Display"];

export const SIDE_TRANSPARENCY = 4609;
export const SETTINGS_SIDE_PANEL_TAB = 9683;
const CLICK_SOUND_SCRIPT = 3945;

export const TAB_LABEL = "Animation Smoothing";
const TITLE_TEXT = "Animation Smoothing";

const PANEL_WIDTH = 190;
const TAB_COUNT = 4;
const TAB_GAP = 2;
const TAB_MARGIN = 2;
export const TAB_WIDTH = (PANEL_WIDTH - 2 * TAB_MARGIN - (TAB_COUNT - 1) * TAB_GAP) / TAB_COUNT; // 45
const TAB_END = 20;

/** Sprite ids the cache doesn't have, for our tab icon and the toggle boxes. */
export const ICON_SPRITE = -211;

type ToggleKey = "players" | "npcs" | "graphics" | "objects";
export type SmoothingSettings = {
    isEnabled(): boolean;
    setEnabled(enabled: boolean): void;
    get(key: ToggleKey): boolean;
    set(key: ToggleKey, value: boolean): void;
    quality(): number;
    setQuality(value: number): void;
};

export type SettingsSideClient = {
    widgetManager?: WidgetManager;
    varManager: { getVarbit(id: number): number };
    executeScriptListener?(widget: unknown, listener: unknown[]): void;
};

export const QUALITY_CHOICES: ReadonlyArray<{ name: string; value: number }> = [
    { name: "Balanced", value: 4 },
    { name: "High", value: 8 },
    { name: "Maximum", value: 0 },
];

const ROWS: ReadonlyArray<{ key: ToggleKey | "master"; label: string }> = [
    { key: "master", label: "Animation smoothing" },
    { key: "players", label: "Players" },
    { key: "npcs", label: "NPCs" },
    { key: "graphics", label: "Graphics and projectiles" },
    { key: "objects", label: "Scenery" },
];
const ROW_HEIGHT = 26;
const ROW_GAP = 2;
const TOGGLE_OFF = 8383;
const TOGGLE_ON = 8384;

type Saved = { rawX: number; rawWidth: number; xPositionMode: number };
type TabChrome = { button: WidgetNode; pieces: WidgetNode[] };
type Row = { key: ToggleKey | "master" | "quality"; area: WidgetNode; label: WidgetNode; box?: WidgetNode; value?: WidgetNode };

const childrenOf = (widgets: WidgetManager, parent: WidgetNode): WidgetNode[] => [
    ...(widgets.getStaticChildrenByParentUid?.(parent.uid) ?? []),
    ...(((parent.children ?? []) as (WidgetNode | null)[]).filter(Boolean) as WidgetNode[]),
];
const isHidden = (w: WidgetNode) => !!(w.hidden || w.isHidden);

let iconRegistered = false;
/** A small "motion" icon: three frames of a figure stepping forward, in the tabs' tan. */
function registerIcon(): void {
    if (iconRegistered || typeof document === "undefined") return;
    iconRegistered = true;
    try {
        const canvas = document.createElement("canvas");
        canvas.width = 22;
        canvas.height = 22;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const figure = (dx: number, colour: string) => {
            ctx.fillStyle = colour;
            ctx.fillRect(4 + dx, 2, 3, 3); // head
            ctx.fillRect(3 + dx, 6, 5, 6); // body
            ctx.fillRect(1 + dx, 7, 2, 4); // back arm
            ctx.fillRect(8 + dx, 6, 2, 4); // front arm
            ctx.fillRect(3 + dx, 12, 2, 7); // back leg
            ctx.fillRect(6 + dx, 12, 3, 7); // front leg
        };
        figure(0, "#5a4a32");
        figure(5, "#8c7850");
        figure(10, "#d8c9a3");
        addSpriteOverride(ICON_SPRITE, canvas.toDataURL("image/png"));
    } catch {
        // No canvas: the tab still works, without its icon.
    }
}

export class SettingsSideTab {
    private header?: WidgetNode;
    private tab?: TabChrome;
    private panel?: WidgetNode;
    private rows: Row[] = [];
    private saved = new Map<WidgetNode, Saved>();
    private savedMiddles = new Map<WidgetNode, number>();
    private open = false;
    private hovered = false;
    private underline?: { left: WidgetNode; right: WidgetNode };
    private hiddenUnderline: WidgetNode[] = [];

    constructor(
        private readonly client: SettingsSideClient,
        private readonly settings: SmoothingSettings,
    ) {}

    isOpen(): boolean {
        return this.open;
    }

    /** Every frame: adds the tab while the settings panel is open, and keeps it in step. */
    sync(): void {
        const widgets = this.client.widgetManager;
        const header = widgets?.getWidgetByUid(HEADER);
        if (!widgets || !header || widgets.isEffectivelyHidden(HEADER)) {
            this.teardown();
            return;
        }
        if (this.header !== header || (this.tab && !childrenOf(widgets, header).includes(this.tab.button))) {
            // The panel was rebuilt from the cache.
            this.forget();
            this.header = header;
        }
        if (!this.tab) this.build(widgets, header);
        if (!this.tab) return;

        if (this.open) {
            // A cache tab was clicked: its script showed that tab's panel again.
            const shown = PANELS.some((uid) => {
                const panel = widgets.getWidgetByUid(uid);
                return panel && !isHidden(panel);
            });
            if (shown) this.open = false;
        }
        this.layoutCacheTabs(widgets);
        if (this.open) this.showOwn(widgets);
        else this.hideOwn(widgets);
        this.styleOwnTab(widgets);
        this.refreshRows();
    }

    remove(): void {
        this.teardown();
    }

    private build(widgets: WidgetManager, header: WidgetNode): void {
        const template = widgets.getWidgetByUid(CACHE_TABS[2].button);
        if (!template) return;
        registerIcon();
        const button = createChild(widgets, header, WidgetType.LAYER);
        Object.assign(button, {
            rawY: template.rawY, rawHeight: template.rawHeight, heightMode: template.heightMode,
            yPositionMode: template.yPositionMode, flags: template.flags ?? 2, hasListener: true,
        });
        const pieces: WidgetNode[] = [];
        for (const uid of CACHE_TABS[2].pieces) {
            const source = widgets.getWidgetByUid(uid);
            if (!source) return;
            const piece = createChild(widgets, button, WidgetType.GRAPHIC);
            for (const field of ["rawX", "rawY", "rawWidth", "rawHeight", "widthMode", "heightMode", "xPositionMode",
                "yPositionMode", "spriteId", "flippedH", "flippedV", "opacity", "transparency"]) {
                if ((source as any)[field] !== undefined) (piece as any)[field] = (source as any)[field];
            }
            pieces.push(piece);
        }
        const icon = pieces[6];
        if (icon) {
            icon.spriteId = ICON_SPRITE;
            Object.assign(icon, { rawWidth: 22, rawHeight: 22 });
        }
        setAction(button, 0, TAB_LABEL);
        (button as any).jsListeners = {
            onOp: () => this.select(widgets),
            onMouseOver: () => { this.hovered = true; },
            onMouseLeave: () => { this.hovered = false; },
        };
        markWidgetInteractionDirty(button);
        this.tab = { button, pieces };
        this.buildPanel(widgets);
    }

    private buildPanel(widgets: WidgetManager): void {
        const content = widgets.getWidgetByUid(CONTENT);
        const display = widgets.getWidgetByUid(PANELS[2]);
        if (!content || !display) return;
        const panel = createChild(widgets, content, WidgetType.LAYER);
        Object.assign(panel, {
            rawX: display.rawX, rawY: display.rawY, rawWidth: display.rawWidth, rawHeight: display.rawHeight,
            widthMode: display.widthMode, heightMode: display.heightMode,
            xPositionMode: display.xPositionMode, yPositionMode: display.yPositionMode,
        });
        this.panel = panel;
        this.rows = [];
        const addRow = (key: Row["key"], label: string, index: number, quality: boolean) => {
            const top = index * (ROW_HEIGHT + ROW_GAP);
            const area = createChild(widgets, panel, WidgetType.LAYER);
            Object.assign(area, {
                rawX: 0, rawY: top, rawWidth: 6, rawHeight: ROW_HEIGHT, widthMode: 1, heightMode: 0,
                xPositionMode: 1, yPositionMode: 0, flags: 2, hasListener: true,
            });
            const text = createChild(widgets, area, WidgetType.TEXT);
            Object.assign(text, {
                rawX: 2, rawY: 0, rawWidth: quality ? 70 : 22, rawHeight: ROW_HEIGHT, widthMode: 1, heightMode: 0,
                xPositionMode: 0, yPositionMode: 0, fontId: 495, textColor: 0xff981f, color: 0xff981f,
                textShadowed: true, textShadow: true, xTextAlignment: 0, yTextAlignment: 1, lineHeight: 0, text: label,
            });
            const row: Row = { key, area, label: text };
            if (quality) {
                const value = createChild(widgets, area, WidgetType.TEXT);
                Object.assign(value, {
                    rawX: 2, rawY: 0, rawWidth: 64, rawHeight: ROW_HEIGHT, widthMode: 0, heightMode: 0,
                    xPositionMode: 2, yPositionMode: 0, fontId: 495, textColor: 0xffffff, color: 0xffffff,
                    textShadowed: true, textShadow: true, xTextAlignment: 2, yTextAlignment: 1, lineHeight: 0, text: "",
                });
                row.value = value;
                setAction(area, 0, "Change");
            } else {
                const box = createChild(widgets, area, WidgetType.GRAPHIC);
                Object.assign(box, {
                    rawX: 2, rawY: 0, rawWidth: 17, rawHeight: 17, widthMode: 0, heightMode: 0,
                    xPositionMode: 2, yPositionMode: 1, spriteId: TOGGLE_OFF,
                });
                row.box = box;
                setAction(area, 0, "Toggle");
            }
            (area as any).jsListeners = { onOp: () => this.clickRow(row) };
            markWidgetInteractionDirty(area);
            for (const w of [area, text, row.box, row.value]) if (w) revalidate(widgets, w);
            this.rows.push(row);
        };
        ROWS.forEach((row, index) => addRow(row.key, row.label, index, false));
        addRow("quality", "Scenery quality", ROWS.length, true);
        revalidate(widgets, panel);
    }

    private select(widgets: WidgetManager): void {
        this.client.executeScriptListener?.(this.tab?.button, [CLICK_SOUND_SCRIPT]);
        if (this.open) return;
        this.open = true;
        this.showOwn(widgets);
    }

    private clickRow(row: Row): void {
        this.client.executeScriptListener?.(row.area, [CLICK_SOUND_SCRIPT]);
        const s = this.settings;
        if (row.key === "master") s.setEnabled(!s.isEnabled());
        else if (row.key === "quality") {
            const index = QUALITY_CHOICES.findIndex((choice) => choice.value === s.quality());
            s.setQuality(QUALITY_CHOICES[(index + 1) % QUALITY_CHOICES.length].value);
        } else s.set(row.key, !s.get(row.key));
        this.refreshRows();
    }

    private refreshRows(): void {
        const s = this.settings;
        for (const row of this.rows) {
            if (row.key === "quality") {
                if (row.value) row.value.text = QUALITY_CHOICES.find((c) => c.value === s.quality())?.name ?? "Balanced";
                continue;
            }
            const on = row.key === "master" ? s.isEnabled() : s.get(row.key);
            if (row.box) {
                const sprite = on ? TOGGLE_ON : TOGGLE_OFF;
                if (row.box.spriteId !== sprite) row.box.spriteId = sprite;
            }
            // Sub-options only matter while smoothing is on; grey them out while it is off.
            const dim = row.key !== "master" && !s.isEnabled();
            row.label.textColor = row.label.color = dim ? 0x807060 : 0xff981f;
        }
    }

    /** Narrows the three cache tabs and moves them left to make room for the fourth. */
    private layoutCacheTabs(widgets: WidgetManager): void {
        CACHE_TABS.forEach((tab, index) => {
            const button = widgets.getWidgetByUid(tab.button);
            if (!button) return;
            if (!this.saved.has(button)) {
                this.saved.set(button, { rawX: button.rawX ?? 0, rawWidth: button.rawWidth ?? 0, xPositionMode: button.xPositionMode ?? 0 });
            }
            const x = TAB_MARGIN + index * (TAB_WIDTH + TAB_GAP);
            if (button.rawX !== x || button.rawWidth !== TAB_WIDTH || button.xPositionMode !== 0) {
                Object.assign(button, { rawX: x, rawWidth: TAB_WIDTH, xPositionMode: 0 });
                revalidate(widgets, button);
            }
            for (const uid of [tab.pieces[2], tab.pieces[3]]) {
                const middle = widgets.getWidgetByUid(uid);
                if (!middle) continue;
                if (!this.savedMiddles.has(middle)) this.savedMiddles.set(middle, middle.rawWidth ?? 20);
                if (middle.rawWidth !== TAB_WIDTH - 2 * TAB_END) {
                    middle.rawWidth = TAB_WIDTH - 2 * TAB_END;
                    revalidate(widgets, middle);
                }
            }
        });
        const button = this.tab?.button;
        if (button) {
            const x = TAB_MARGIN + 3 * (TAB_WIDTH + TAB_GAP);
            if (button.rawX !== x || button.rawWidth !== TAB_WIDTH) {
                Object.assign(button, { rawX: x, rawWidth: TAB_WIDTH, xPositionMode: 0 });
                revalidate(widgets, button);
            }
            for (const middle of [this.tab!.pieces[2], this.tab!.pieces[3]]) {
                if (middle && middle.rawWidth !== TAB_WIDTH - 2 * TAB_END) {
                    middle.rawWidth = TAB_WIDTH - 2 * TAB_END;
                    revalidate(widgets, middle);
                }
            }
        }
    }

    private showOwn(widgets: WidgetManager): void {
        for (const uid of PANELS) {
            const panel = widgets.getWidgetByUid(uid);
            if (panel && !isHidden(panel)) setHidden(widgets, panel, true);
        }
        if (this.panel && isHidden(this.panel)) setHidden(widgets, this.panel, false);
        const title = widgets.getWidgetByUid(TITLE);
        if (title && title.text !== TITLE_TEXT) {
            title.text = TITLE_TEXT;
            revalidate(widgets, title);
        }
        // The cache's selected tab looks unselected while ours is open.
        const transparent = this.client.varManager.getVarbit(SIDE_TRANSPARENCY) !== 0;
        const selected = this.client.varManager.getVarbit(SETTINGS_SIDE_PANEL_TAB) | 0;
        const cacheTab = CACHE_TABS[selected] ?? CACHE_TABS[0];
        this.stylePieces(widgets, cacheTab.pieces.map((uid) => widgets.getWidgetByUid(uid)), "unselected", transparent);
        const button = widgets.getWidgetByUid(cacheTab.button);
        if (button && !(button.actions ?? [])[0]) {
            setAction(button, 0, TAB_NAMES[selected] ?? TAB_NAMES[0]);
        }
        this.drawUnderline(widgets, transparent);
    }

    private hideOwn(widgets: WidgetManager): void {
        if (this.panel && !isHidden(this.panel)) setHidden(widgets, this.panel, true);
        this.restoreUnderline(widgets);
    }

    private styleOwnTab(widgets: WidgetManager): void {
        if (!this.tab) return;
        const transparent = this.client.varManager.getVarbit(SIDE_TRANSPARENCY) !== 0;
        const state = this.open ? "selected" : this.hovered ? "hover" : "unselected";
        this.stylePieces(widgets, this.tab.pieces, state, transparent);
        setAction(this.tab.button, 0, this.open ? "" : TAB_LABEL);
    }

    /** Pieces in cache order: overlay left, left, overlay middle, middle, overlay right, right. */
    private stylePieces(
        widgets: WidgetManager,
        pieces: Array<WidgetNode | undefined>,
        state: "selected" | "hover" | "unselected",
        transparent: boolean,
    ): void {
        const [ol, l, om, m, or, r] = pieces;
        if (!l || !m || !r) return;
        const set = (w: WidgetNode | undefined, sprite: number) => {
            if (w && w.spriteId !== sprite) {
                w.spriteId = sprite;
                widgets.invalidateWidgetRender(w);
            }
        };
        const hide = (w: WidgetNode | undefined, hidden: boolean) => {
            if (w && isHidden(w) !== hidden) setHidden(widgets, w, hidden);
        };
        if (transparent) {
            if (state === "selected") {
                set(l, 6325); set(m, 6326); set(r, 6325);
                hide(ol, true); hide(om, true); hide(or, true);
            } else {
                set(l, 6327); set(m, 6328); set(r, 6327);
                const overlay = state === "hover" ? [6331, 6332, 6331] : [6329, 6330, 6329];
                set(ol, overlay[0]); set(om, overlay[1]); set(or, overlay[2]);
                for (const w of [ol, om, or]) {
                    hide(w, false);
                    if (w && w.transparency !== 200) w.transparency = 200;
                }
            }
        } else {
            const sprites = state === "selected" ? [2283, 2284] : state === "hover" ? [2287, 2288] : [2285, 2286];
            set(l, sprites[0]); set(m, sprites[1]); set(r, sprites[0]);
        }
    }

    /** The underline under the tab row breaks beneath the selected tab (script 2597). */
    private drawUnderline(widgets: WidgetManager, transparent: boolean): void {
        const line = widgets.getWidgetByUid(UNDERLINE);
        if (!line) return;
        if (!this.underline) {
            this.hiddenUnderline = childrenOf(widgets, line).filter((child) => !isHidden(child));
            for (const child of this.hiddenUnderline) setHidden(widgets, child, true);
            const colour = transparent ? 2630942 : 6117448;
            const make = () => {
                const part = createChild(widgets, line, 9);
                Object.assign(part, {
                    rawY: 0, rawHeight: 0, heightMode: 1, yPositionMode: 0, xPositionMode: 0,
                    color: colour, lineWidth: 1,
                });
                return part;
            };
            this.underline = { left: make(), right: make() };
        }
        const gapStart = TAB_MARGIN + 3 * (TAB_WIDTH + TAB_GAP) - 2;
        const gapEnd = gapStart + 2 + TAB_WIDTH + 2;
        Object.assign(this.underline.left, { rawX: 0, rawWidth: Math.max(0, gapStart), widthMode: 0 });
        Object.assign(this.underline.right, { rawX: gapEnd, rawWidth: Math.max(0, PANEL_WIDTH - gapEnd), widthMode: 0 });
        for (const child of childrenOf(widgets, line)) {
            if (child !== this.underline.left && child !== this.underline.right && !isHidden(child)) {
                setHidden(widgets, child, true);
                if (!this.hiddenUnderline.includes(child)) this.hiddenUnderline.push(child);
            }
        }
        revalidate(widgets, this.underline.left);
        revalidate(widgets, this.underline.right);
    }

    private restoreUnderline(widgets: WidgetManager): void {
        if (!this.underline) return;
        for (const part of [this.underline.left, this.underline.right]) {
            const parent = widgets.getWidgetByUid(UNDERLINE);
            const siblings = parent?.children as (WidgetNode | null)[] | null | undefined;
            const index = siblings?.indexOf(part) ?? -1;
            if (parent && siblings && index >= 0) {
                siblings.splice(index, 1);
                widgets.unregisterWidgetTree(part);
                widgets.invalidateDynamicChildrenCache(parent);
            }
        }
        for (const child of this.hiddenUnderline) setHidden(widgets, child, false);
        this.hiddenUnderline = [];
        this.underline = undefined;
    }

    private restoreCacheTabs(widgets: WidgetManager): void {
        for (const [button, saved] of this.saved) {
            Object.assign(button, saved);
            revalidate(widgets, button);
        }
        for (const [middle, width] of this.savedMiddles) {
            middle.rawWidth = width;
            revalidate(widgets, middle);
        }
        this.saved.clear();
        this.savedMiddles.clear();
    }

    private removeOwn(widgets: WidgetManager): void {
        const remove = (widget: WidgetNode | undefined) => {
            if (!widget) return;
            const parent = widgets.getWidgetByUid(widget.parentUid ?? -1);
            const siblings = parent?.children as (WidgetNode | null)[] | null | undefined;
            const index = siblings?.indexOf(widget) ?? -1;
            if (!parent || !siblings || index < 0) return;
            siblings.splice(index, 1);
            widgets.unregisterWidgetTree(widget);
            widgets.invalidateDynamicChildrenCache(parent);
            revalidate(widgets, parent);
        };
        this.restoreUnderline(widgets);
        remove(this.tab?.button);
        remove(this.panel);
        this.tab = undefined;
        this.panel = undefined;
        this.rows = [];
    }

    private forget(): void {
        this.tab = undefined;
        this.panel = undefined;
        this.rows = [];
        this.saved.clear();
        this.savedMiddles.clear();
        this.underline = undefined;
        this.hiddenUnderline = [];
        this.open = false;
    }

    private teardown(): void {
        const widgets = this.client.widgetManager;
        if (widgets && this.tab) {
            if (this.open) {
                // Leaving the panel on our tab: show the cache's tab again.
                const selected = this.client.varManager.getVarbit(SETTINGS_SIDE_PANEL_TAB) | 0;
                const panel = widgets.getWidgetByUid(PANELS[selected] ?? PANELS[0]);
                if (panel) setHidden(widgets, panel, false);
            }
            this.removeOwn(widgets);
            this.restoreCacheTabs(widgets);
        }
        this.header = undefined;
        this.open = false;
        this.hovered = false;
    }
}
