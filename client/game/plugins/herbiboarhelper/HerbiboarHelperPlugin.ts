import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import type { OsrsClient } from "../../OsrsClient";
import type { WidgetOverlay, WidgetOverlayDrawContext } from "../ClientPluginManager";
import { argbToRgba } from "../npcindicators/NpcIndicatorsConfig";
import { herbiboarMarkers, onFossilIsland, type Marker, type Tile } from "./HerbiboarTrail";

/** Server flag: varbit 5945 is 1 while Val:herbiboarRewards is on and the player is on Fossil Island. */
const MARKERS_VARBIT = 5945;
const HERBIBOAR_IDS = new Set([7785]);
const COLORS: Record<Marker["kind"], number> = {
    start: 0xff00ffff,
    trail: 0xffffffff,
    next: 0xff00ffff,
    tunnel: 0xff00ff00,
    herbiboar: 0xff00ff00,
};
const FILL: [number, number, number, number] = [0, 0, 0, 50 / 255];

type Point = [number, number];
type Shape = { points: Point[]; stroke: [number, number, number, number] };

/**
 * Val: "use tile markers to mark the footsteps and highlight the next object you must search all the way to end".
 * RuneLite-style ground tile markers for Herbiboar on Fossil Island: the five starts while idle, the footprints of
 * the current trail plus the object to inspect next, the end tunnel once the trail leads to it, and the stunned
 * herbiboar where it stands. Reads the trail varbits each frame, so it refreshes as the trail changes.
 */
export class HerbiboarHelperPlugin extends Plugin {
    static descriptor: PluginDescriptor = {
        name: "Herbiboar Tile Markers",
        description: "On Fossil Island, mark the herbiboar starts, the footprints, the next object to inspect, the end tunnel and the stunned herbiboar with tile markers.",
        tags: ["herbiboar", "hunter", "fossil island", "tiles", "markers"],
        enabledByDefault: true,
        configKey: "herbiboarhelperplugin",
    };

    private readonly client: OsrsClient;
    readonly widgetOverlay: WidgetOverlay;

    constructor(client?: OsrsClient) {
        super();
        this.client = client ?? inject<OsrsClient>(CLIENT_TOKEN);
        this.widgetOverlay = new HerbiboarMarkerOverlay(this);
    }

    protected async startUp(): Promise<void> {}
    protected async shutDown(): Promise<void> {}

    getClient(): OsrsClient {
        return this.client;
    }

    private playerIndex(): number | undefined {
        const client: any = this.client;
        return client.playerEcs?.getIndexForServerId?.(client.controlledPlayerServerId);
    }

    playerTile(): { x: number; y: number; plane: number } | undefined {
        const index = this.playerIndex();
        const players: any = (this.client as any)?.playerEcs;
        if (index === undefined || !players) return undefined;
        return { x: players.getX(index) >> 7, y: players.getY(index) >> 7, plane: players.getLevel(index) | 0 };
    }

    private varbit(id: number): number {
        try {
            return Number((this.client as any)?.varManager?.getVarbit?.(id) ?? 0) || 0;
        } catch {
            return 0;
        }
    }

    private stunnedHerbiboar(): Tile | null {
        const npcs: any = (this.client as any)?.npcEcs;
        if (!npcs) return null;
        for (const ecsId of npcs.getAllActiveIds()) {
            if (!npcs.isLinked(ecsId) || !HERBIBOAR_IDS.has(npcs.getNpcTypeId(ecsId) | 0)) continue;
            const x = npcs.getWorldX(ecsId) >> 7, y = npcs.getWorldY(ecsId) >> 7;
            if (onFossilIsland(x, y)) return [x, y];
        }
        return null;
    }

    markers(): { markers: Marker[]; plane: number } | null {
        if (!this.isStarted()) return null;
        const player = this.playerTile();
        if (!player || player.plane !== 0 || !onFossilIsland(player.x, player.y)) return null;
        if (this.varbit(MARKERS_VARBIT) !== 1) return null;
        return { markers: herbiboarMarkers((id) => this.varbit(id), this.stunnedHerbiboar()), plane: player.plane };
    }
}

class HerbiboarMarkerOverlay implements WidgetOverlay {
    readonly drawBelowWidgets = true;
    private shapes: Shape[] = [];
    private signatureText = "";

    constructor(private readonly plugin: HerbiboarHelperPlugin) {}

    signature(): string {
        this.build();
        return this.signatureText;
    }

    draw(context: WidgetOverlayDrawContext): { x: number; y: number; w: number; h: number }[] {
        const glr = context.renderer as any;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const shape of this.shapes) {
            glr.drawPolyline?.(shape.points, 2, shape.stroke, true);
            glr.drawPolygon?.(shape.points, FILL);
            for (const [x, y] of shape.points) {
                minX = Math.min(minX, x - 2); minY = Math.min(minY, y - 2);
                maxX = Math.max(maxX, x + 2); maxY = Math.max(maxY, y + 2);
            }
        }
        return Number.isFinite(minX) ? [{ x: minX, y: minY, w: maxX - minX, h: maxY - minY }] : [];
    }

    private build(): void {
        this.shapes = [];
        this.signatureText = "";
        const state = this.plugin.markers();
        const scene: any = this.plugin.getClient().sceneGeometry;
        if (!state || !scene || state.markers.length === 0) return;
        const player = this.plugin.playerTile();
        if (!player) return;
        const parts: unknown[] = [];
        for (const marker of state.markers) {
            const { x, y } = marker;
            if (Math.max(Math.abs(x - player.x), Math.abs(y - player.y)) >= 32) continue;
            const plane = state.plane;
            const poly: Point[] = [];
            for (const [cx, cy] of [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]] as Point[]) {
                const p = scene.worldToScreen(cx, scene.tileHeight(cx, cy, plane, x + 0.5, y + 0.5), cy);
                if (!p) break;
                poly.push([p[0], p[1]]);
            }
            parts.push([x, y, marker.kind, poly.map(([px, py]) => [Math.round(px), Math.round(py)])]);
            if (poly.length === 4) this.shapes.push({ points: poly, stroke: argbToRgba(COLORS[marker.kind]) });
        }
        this.signatureText = parts.length ? JSON.stringify(parts) : "";
    }
}
