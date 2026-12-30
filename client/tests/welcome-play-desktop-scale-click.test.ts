import assert from "node:assert/strict";

import { createCacheVm } from "../scripts/cache/cs2-sweep";
import { createScriptEvent } from "../rs/cs2/Cs2Vm";
import { layoutWidgets } from "../widgets/layout/WidgetLayout";
import {
    collectWidgetsAtPointAcrossRoots,
    getRootRenderTransform,
    recordDrawnRootRenderTransform,
} from "../widgets/menu/utils";
import { processWidgetClickInput } from "../game/widgets/input/widgetClickInput";
import { createPrimaryWidgetActionResolver } from "../game/widgets/input/widgetPrimaryAction";
import { getPacketWriter } from "../network/packet/PacketWriter";
import { buildWidgetActionPayload } from "../game/widgets/widgetActionPayload";

// Post-login welcome screen (378): the red "CLICK HERE TO PLAY" button is 378:72. On desktop
// WebGPU the canvas is drawn at the interface/device scale, and input runs before the widget
// draw each frame. A welcome root the renderer has not drawn yet carries no render transform;
// hit-testing it at scale 1 missed the button on a scaled canvas, so the first click did nothing.

const PLAY = (378 << 16) | 72;

const { vm } = createCacheVm();
const manager: any = vm.context.widgetManager;
manager.onLoadListener = (_id: number, widget: any) =>
    vm.runScriptEvent(createScriptEvent({ args: widget.onLoad, widget }), 200000);
const getStaticChildren = (uid: number) => manager.getStaticChildrenByParentUid(uid) ?? [];
const getInterfaceParentRoots = (containerUid: number): any[] => {
    const group = manager.interfaceParents.get(containerUid)?.group;
    return typeof group === "number" ? manager.getAllGroupRoots(group) : [];
};

function openWelcome(layoutW: number, layoutH: number): any[] {
    manager.resize(layoutW, layoutH);
    manager.setRootInterface(161);
    manager.setRootInterface(378);
    const roots = manager.getAllGroupRoots(378);
    for (const root of roots) {
        layoutWidgets(root, layoutW, layoutH, getStaticChildren);
        // Fresh roots, as when the welcome screen opens: nothing drawn them yet.
        delete root.__widgetRenderScale;
        delete root.__widgetRenderScaleX;
        delete root.__widgetRenderScaleY;
        delete root.__widgetRenderOffsetX;
        delete root.__widgetRenderOffsetY;
    }
    return roots;
}

function playCentre(): [number, number] {
    const play = manager.getWidgetByUid(PLAY);
    let x = 0, y = 0, cur = play;
    while (cur) {
        x += cur.x | 0;
        y += cur.y | 0;
        if (cur.parentUid == null || cur.parentUid === -1) break;
        cur = manager.getWidgetByUid(cur.parentUid);
    }
    return [x + play.width / 2, y + play.height / 2];
}

function click(screenX: number, screenY: number) {
    const roots = manager.getInputRoots();
    const hits = collectWidgetsAtPointAcrossRoots(
        roots, screenX, screenY, new Map(), getStaticChildren, getInterfaceParentRoots,
    );
    const writer: any = getPacketWriter();
    const before = writer.packetBufferNodes?.length ?? 0;
    const deps: any = {
        getCustomInterfaces: () => ({ handleWidgetFocus: () => false, rowIdAt: () => undefined, handleWidgetOp: () => {} }),
        getCs2Vm: () => vm,
        getSpellSelection: () => ({ getWidgetTargetMask: () => 0, clearSelectedSpell: () => {} }),
        handleTradeWidgetAction: () => false,
        buildWidgetActionPayload: (event: any) => buildWidgetActionPayload(manager, event),
        resolveTransmitFlagWidget: (w: any) => w,
        executeScriptListener: (w: any, listener: any, ctx: any) => {
            vm.runScriptEvent(createScriptEvent({ args: listener, widget: w, ...ctx }), 200000);
        },
        getTransmitCycles: () => ({ cycleCntr: 0 }),
        handlePluginWidgetAction: () => false,
    };
    const widgetInteraction: any = {
        clickedWidget: null,
        clickedWidgetParent: null,
        clickedWidgetHandled: false,
        resolveClickedWidgetParent: () => null,
        handleTradeRequestChatClick: () => false,
        isWidgetDraggable: () => false,
    };
    const input: any = { leftClickX: screenX, leftClickY: screenY, clickMode3: 1 };
    const getWidgetFlags = (w: any) => manager.getWidgetFlags(w);
    const getPrimary = createPrimaryWidgetActionResolver({
        getWidgetManager: () => manager,
        getWidgetFlags,
        getSpellSelection: () => ({ getWidgetTargetMask: () => 0 }),
    } as any);
    processWidgetClickInput(deps, { cachedHoverHits: null } as any,
        { input, collectFromAllRoots: () => hits, getWidgetFlags } as any,
        manager, widgetInteraction, getPrimary, true);
    const chosen = widgetInteraction.clickedWidget;
    return {
        hitsPlay: hits.some((h: any) => h.uid === PLAY),
        chosen: chosen ? `${chosen.uid >>> 16}:${chosen.fileId}` : null,
        sent: (writer.packetBufferNodes?.length ?? 0) - before,
    };
}

// Desktop cases: 2x device pixels, 1.5x interface scaling, fixed-mode letterbox offset, and 1x.
const cases = [
    { layoutW: 765, layoutH: 503, scale: 2, offsetX: 0, offsetY: 0 },
    { layoutW: 1280, layoutH: 720, scale: 1.5, offsetX: 0, offsetY: 0 },
    { layoutW: 765, layoutH: 503, scale: 2, offsetX: 195, offsetY: 37 },
    { layoutW: 765, layoutH: 503, scale: 1, offsetX: 0, offsetY: 0 },
];

for (const c of cases) {
    const label = `scale ${c.scale} offset ${c.offsetX},${c.offsetY} layout ${c.layoutW}x${c.layoutH}`;

    // The gameframe drawn before the welcome screen records the base transform.
    recordDrawnRootRenderTransform({ scaleX: c.scale, scaleY: c.scale, offsetX: c.offsetX, offsetY: c.offsetY });
    const roots = openWelcome(c.layoutW, c.layoutH);
    assert.deepEqual(getRootRenderTransform(roots[0]),
        { scaleX: c.scale, scaleY: c.scale, offsetX: c.offsetX, offsetY: c.offsetY },
        `${label}: an undrawn welcome root uses the last drawn transform`);
    const [cx, cy] = playCentre();
    const undrawn = click(cx * c.scale + c.offsetX, cy * c.scale + c.offsetY);
    assert.equal(undrawn.hitsPlay, true, `${label}: click on 378:72 hits it before the root is drawn`);
    assert.equal(undrawn.chosen, "378:72", `${label}: the Play button takes the click`);
    assert.equal(undrawn.sent, 1, `${label}: one Play packet is queued`);

    // Once drawn, the root's own transform is used, even if a later draw recorded another.
    for (const root of roots) {
        root.__widgetRenderScale = c.scale;
        root.__widgetRenderScaleX = c.scale;
        root.__widgetRenderScaleY = c.scale;
        root.__widgetRenderOffsetX = c.offsetX;
        root.__widgetRenderOffsetY = c.offsetY;
    }
    recordDrawnRootRenderTransform({ scaleX: 3, scaleY: 3, offsetX: 0, offsetY: 0 });
    assert.equal(getRootRenderTransform(roots[0]).scaleX, c.scale, `${label}: a drawn root keeps its own transform`);
    const drawn = click(cx * c.scale + c.offsetX, cy * c.scale + c.offsetY);
    assert.equal(drawn.chosen, "378:72", `${label}: drawn root click chooses Play`);
    assert.equal(drawn.sent, 1, `${label}: drawn root click queues one Play packet`);
}

console.log("welcome-play-desktop-scale-click: ok");
