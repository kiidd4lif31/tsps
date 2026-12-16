import type { HealthBarEntry } from "../../../ui/devoverlay/Overlay";

/** Draws a textured quad; `u1`/`v1` clip it (1 = whole texture). Coordinates are as the stock bar's. */
export type HealthBarQuad = {
    x: number;
    y: number;
    w: number;
    h: number;
    texture: unknown;
    u1?: number;
    v1?: number;
    r?: number;
    g?: number;
    b?: number;
    a?: number;
};

/** What a health bar renderer (WebGL overlay or WebGPU layer) lends the plugin for one entry. */
export type HealthBarDrawContext = {
    entry: HealthBarEntry;
    gameCycle: number;
    /** UI/render scale the stock bar is drawn at. */
    visualScale: number;
    /** The actor's stack offset before this bar (stock starts at -2). */
    stack: number;
    /** The bar definition's timing and width. */
    defWidth: number;
    displayDuration: number;
    fadeOutStartCycle: number;
    /** The server id of the player being controlled. */
    localPlayerId: number;
    whiteTexture(): unknown;
    textTexture(text: string): { texture: unknown; w: number; h: number } | undefined;
    quad(q: HealthBarQuad): void;
};

export interface HealthBarRenderer {
    /** Draws the plugin's bar for this entry; true when it drew, so the stock bar is skipped. */
    drawHealthBar(context: HealthBarDrawContext): { drawn: boolean; stack: number };
}

let active: HealthBarRenderer | undefined;

/** Called by the HD Health Bars plugin while it runs. */
export function setHealthBarRenderer(renderer: HealthBarRenderer | undefined): void {
    active = renderer;
}

/**
 * The guard in the stock health bar drawing: undefined (nothing changes) unless the plugin is on.
 */
export function activeHealthBarRenderer(): HealthBarRenderer | undefined {
    return active;
}
