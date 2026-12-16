import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { inject } from "@runelite/client/plugins/PluginInjector";
import type { ClientPlugin } from "../ClientPluginManager";
import { HdHealthBarsConfig } from "./HdHealthBarsConfig";
import {
    type HealthBarDrawContext,
    type HealthBarRenderer,
    setHealthBarRenderer,
} from "./HealthBarRenderHook";
import {
    type BarAnimation,
    type DrainSettings,
    type LabelMode,
    type Rgba,
    actorFromGroupKey,
    advanceBar,
    argbToRgba,
    barLabel,
    createBarAnimation,
    healthFraction,
    shiftColor,
    stockVisibility,
} from "./healthBarMath";

/** Bars not drawn for this long are forgotten. */
const FORGET_AFTER_MS = 10_000;

const num = (v: unknown, fallback: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
};

/**
 * HD Health Bars: draws a configurable health bar over players and NPCs wherever the game's own
 * bar would show, in the stock bar's place in the actor's overhead stack. Off by default.
 */
export class HdHealthBarsPlugin extends Plugin implements ClientPlugin, HealthBarRenderer {
    static descriptor: PluginDescriptor = {
        name: "HD Health Bars",
        description: "Draws HD-style health bars over players and NPCs, with smooth draining and a damage trail.",
        tags: ["health", "hp", "bars", "hd", "combat", "overlay"],
        configKey: "hdhealthbarsplugin",
        enabledByDefault: false,
    };

    static config = HdHealthBarsConfig;

    private readonly configManager = inject(ConfigManager);
    readonly config = this.configManager.getConfig(HdHealthBarsConfig);
    private readonly bars = new Map<string, BarAnimation>();
    private lastSweep = 0;
    /** Overridable clock (ms). */
    now: () => number = () => performance.now();

    protected async startUp(): Promise<void> {
        this.bars.clear();
        setHealthBarRenderer(this);
    }

    protected async shutDown(): Promise<void> {
        setHealthBarRenderer(undefined);
        this.bars.clear();
    }

    private shows(kind: "npc" | "player", serverId: number, localPlayerId: number): boolean {
        if (kind === "npc") return this.config.showNpcs() !== false;
        if (localPlayerId > 0 && serverId === localPlayerId) return this.config.showSelf() !== false;
        return this.config.showOtherPlayers() !== false;
    }

    drawHealthBar(ctx: HealthBarDrawContext): { drawn: boolean; stack: number } {
        const none = { drawn: false, stack: ctx.stack };
        if (!this.isStarted()) return none;
        const entry = ctx.entry;
        const actor = actorFromGroupKey(entry.groupKey);
        if (!actor || !this.shows(actor.kind, actor.serverId, ctx.localPlayerId | 0)) return none;

        const vis = stockVisibility(
            ctx.gameCycle,
            entry.cycle,
            entry.cycleOffset,
            ctx.displayDuration,
            ctx.fadeOutStartCycle,
        );
        // Not showing yet or already gone: leave it to the stock path, which skips it the same way.
        if (!vis.visible) return none;

        const scale = ctx.visualScale > 0 && Number.isFinite(ctx.visualScale) ? ctx.visualScale : 1;
        const width = Math.max(1, num(this.config.width(), 40)) * scale;
        const thickness = Math.max(1, num(this.config.thickness(), 6)) * scale;
        const border = Math.max(0, num(this.config.borderThickness(), 1)) * scale;
        const replace = this.config.replaceStock() !== false;

        const ratio = healthFraction(entry.health2, ctx.defWidth);
        const key = `${entry.groupKey}|${entry.defId ?? 0}`;
        const now = this.now();
        let anim = this.bars.get(key);
        if (!anim) {
            anim = createBarAnimation(ratio, now, entry.cycle | 0, entry.health2 | 0);
            this.bars.set(key, anim);
        }
        const drain: DrainSettings = {
            smooth: this.config.smoothDrain() !== false,
            durationMs: Math.max(0, num(this.config.drainDuration(), 350)),
            trail: this.config.damageTrail() !== false,
            trailDelayMs: Math.max(0, num(this.config.trailDelay(), 500)),
            trailDurationMs: Math.max(0, num(this.config.trailDuration(), 600)),
        };
        advanceBar(anim, ratio, entry.cycle | 0, entry.health2 | 0, now, drain);
        this.sweep(now);

        const alpha = vis.alpha;
        const white = ctx.whiteTexture();
        const rect = (x: number, y: number, w: number, h: number, c: Rgba) => {
            if (w <= 0 || h <= 0) return;
            ctx.quad({ x, y, w, h, texture: white, r: c[0], g: c[1], b: c[2], a: c[3] * alpha });
        };

        // Same slot as the stock bar: its top is the stack offset plus the bar height. When the
        // stock bar stays (replace off), sit just above where it will draw, about 7px tall.
        let stack = ctx.stack + thickness + 2 * border + (replace ? 0 : 7 * scale);
        const top = -stack;
        const left = -width / 2;

        if (border > 0) {
            rect(left - border, top - border, width + 2 * border, thickness + 2 * border, argbToRgba(this.config.borderColor()));
        }
        rect(left, top, width, thickness, argbToRgba(this.config.emptyColor(), 0xff400000));
        const trailW = width * anim.trail;
        const fillW = width * anim.shown;
        if (drain.trail && trailW > fillW) {
            rect(left + fillW, top, trailW - fillW, thickness, argbToRgba(this.config.trailColor(), 0xffffe080));
        }
        const fill = this.config.colorShift() !== false ? shiftColor(anim.shown) : argbToRgba(this.config.fullColor(), 0xff00c000);
        rect(left, top, fillW, thickness, fill);

        const label = barLabel(this.config.label() as LabelMode, ratio, entry.health2, ctx.defWidth);
        if (label) {
            const text = ctx.textTexture(label);
            if (text) {
                const w = text.w * scale;
                const h = text.h * scale;
                ctx.quad({ x: -w / 2, y: top - border - h - scale, w, h, texture: text.texture, a: alpha });
            }
        }

        stack += 2 * scale;
        // Not replacing: the stock bar then draws in its own slot below and moves the stack itself.
        return { drawn: replace, stack };
    }

    private sweep(now: number): void {
        if (now - this.lastSweep < 5000) return;
        this.lastSweep = now;
        for (const [key, anim] of this.bars) {
            if (now - anim.seenAt > FORGET_AFTER_MS) this.bars.delete(key);
        }
    }
}
