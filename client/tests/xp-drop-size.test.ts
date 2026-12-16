import assert from "node:assert/strict";

import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { inject } from "@runelite/client/plugins/PluginInjector";
import { CustomXpDropsConfig } from "../game/plugins/customxpdrops/CustomXpDropsConfig";
import { dropSize } from "../game/plugins/customxpdrops/XpDropOverlay";
import { Pen } from "../game/plugins/customxpdrops/drawing";

// Customizable XP Drops: "XP drop size" scales the drop text and skill icons, 100% by default.
const item = CustomXpDropsConfig.items.xpDropSize;
assert.equal(item.name, "XP drop size");
assert.equal(item.default, 100);
assert.deepEqual(item.range, { min: 50, max: 300 });
assert.equal(item.units, "%");

assert.equal(dropSize(100), 1);
assert.equal(dropSize(200), 2);
assert.equal(dropSize(50), 0.5);
assert.equal(dropSize(10), 0.5, "clamped to 50%");
assert.equal(dropSize(1000), 3, "clamped to 300%");
assert.equal(dropSize(undefined), 1);
assert.equal(dropSize("x"), 1);

const context: any = { renderer: {}, fontLoader: () => undefined, sprite: () => ({ tex: {}, w: 25, h: 25 }) };
const normal = new Pen(context, "REGULAR" as any, 1);
const big = new Pen(context, "REGULAR" as any, 1, 2);
assert.equal(big.height, normal.height * 2, "text height scales");
assert.equal(big.ascent, normal.ascent * 2);
assert.equal(big.width("1234"), normal.width("1234") * 2, "text width scales");

const config = inject(ConfigManager);
assert.equal(config.getConfig(CustomXpDropsConfig).xpDropSize(), 100, "normal size on a fresh profile");

// Drawn: the box grows with the text, and the skill icons are drawn bigger.
async function drawn() {
    const { GameState } = await import("@runelite/api/GameState");
    const { StatChanged } = await import("@runelite/api/events");
    const { CustomXpDropsPlugin } = await import("../game/plugins/customxpdrops/CustomXpDropsPlugin");
    const { SkillId } = await import("../rs/skill/skills");
    const widget = () => ({ hidden: false, isHidden: false });
    const widgets = new Map<number, any>([[(122 << 16) | 4, widget()], [(122 << 16) | 9, widget()]]);
    let interacting = -1;
    const osrsClient: any = {
        gameState: GameState.LOGGED_IN, controlledPlayerServerId: 1, hitpointsXpRate: 1,
        widgetManager: { getWidgetByUid: (uid: number) => widgets.get(uid), invalidateWidgetRender: () => {}, invalidateWidget: () => {} },
        npcEcs: { getEcsIdForServer: () => undefined },
        playerEcs: { getIndexForServerId: () => 0, getInteractionIndex: () => interacting, getX: () => 0, getY: () => 0, getLevel: () => 0 },
        cs2Vm: { context: { getStatXp: () => 0 } },
    };
    const rl: any = { getVarbitValue: (id: number) => (id === 4702 ? 1 : 0), getVarpValue: () => 1, getEnum: () => null };
    const plugin = new CustomXpDropsPlugin(osrsClient, rl);
    await plugin.start();
    const stat = (skill: SkillId, xp: number) => plugin.onStatChanged(new StatChanged(skill, xp, 50, 50));
    stat(SkillId.Strength, 1000);
    plugin.onClientTick();
    stat(SkillId.Strength, 1100);
    plugin.onClientTick();
    assert.equal(plugin.state.inFlight.length, 1, "one drop in flight");
    const icons: number[][] = [];
    let placed: any;
    const ctx: any = {
        renderer: { drawTexture: (_s: any, _x: number, _y: number, w: number, h: number) => icons.push([w, h]), drawRect: () => {} },
        fontLoader: () => undefined,
        sprite: () => ({ tex: {}, w: 25, h: 25 }),
        place: (_o: any, w: number, h: number) => ((placed = { w, h }), { x: 0, y: 0, scaleX: 1, scaleY: 1 }),
    };
    plugin.dropOverlay.draw(ctx);
    const normal = { ...placed, icon: icons[0] };
    assert.ok(normal.icon, "an icon is drawn");
    config.setConfigValue(CustomXpDropsConfig, "xpDropSize", 200);
    icons.length = 0;
    plugin.dropOverlay.draw(ctx);
    assert.equal(placed.h, normal.h + (normal.h - 88), "200%: the line in the box is twice as tall");
    assert.deepEqual(icons[0], [normal.icon[0] * 2, normal.icon[1] * 2], "200%: the icon is twice as big");
    config.setConfigValue(CustomXpDropsConfig, "xpDropSize", 100);
}
drawn().then(() => console.log("xp-drop-size: ok")).catch((error) => { console.error(error); process.exit(1); });
