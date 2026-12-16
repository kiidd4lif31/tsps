// Settings side panel (116): the client adds a fourth tab, "Animation Smoothing", beside
// Controls, Audio and Display, with the plugin's on/off switch and its sub-options.
import assert from "node:assert/strict";

import {
    QUALITY_CHOICES,
    SettingsSideTab,
    TAB_WIDTH,
    type SmoothingSettings,
} from "../game/plugins/animationsmoothing/SettingsSideTab";
import { runWidgetJsOp } from "../widgets/custom/dynamicWidgets";

const side = (child: number) => (116 << 16) | child;

function fakeWidgets() {
    const all: any[] = [];
    const make = (child: number, fields: object = {}) => {
        const w: any = { uid: side(child), groupId: 116, fileId: child, type: 0, hidden: false, isHidden: false, children: null, rawX: 0, rawWidth: 0, xPositionMode: 0, ...fields };
        all.push(w);
        return w;
    };
    const header = make(1);
    make(2, { type: 4, text: "Controls Settings" });
    make(3);
    const panels = [make(4), make(9, { hidden: true, isHidden: true }), make(10, { hidden: true, isHidden: true })];
    const tabs = [
        make(58, { rawX: 2, rawWidth: 60, xPositionMode: 0, actions: ["Controls"] }),
        make(66, { rawX: 0, rawWidth: 60, xPositionMode: 1, actions: ["Audio"] }),
        make(67, { rawX: 2, rawWidth: 60, xPositionMode: 2, actions: ["Display"] }),
    ];
    const pieceIds = [[59, 60, 61, 62, 63, 64, 65], [69, 70, 71, 72, 73, 74, 75], [76, 77, 78, 79, 80, 81, 82]];
    const pieces = pieceIds.map((ids, t) => ids.map((id) => {
        const p = make(id, { type: 5, rawWidth: 20, spriteId: 2283 });
        p.parentUid = tabs[t].uid;
        return p;
    }));
    for (const t of tabs) t.parentUid = header.uid;
    const underline = make(68);
    const byUid = new Map(all.map((w) => [w.uid, w]));
    let nextUid = 0x7fff0000;
    const manager: any = {
        widgets: all,
        hiddenPanel: false,
        isEffectivelyHidden: () => manager.hiddenPanel,
        getWidgetByUid: (uid: number) => byUid.get(uid),
        getStaticChildrenByParentUid: (uid: number) => all.filter((w) => w.parentUid === uid && w.fileId !== -1),
        allocateDynamicUid: () => nextUid++,
        registerWidget: (w: any) => byUid.set(w.uid, w),
        unregisterWidgetTree: (w: any) => byUid.delete(w.uid),
        invalidateWidget() {}, invalidateWidgetRender() {}, invalidateDynamicChildrenCache() {},
    };
    return { manager, header, panels, tabs, pieces, underline, byUid };
}

function settings() {
    const state = { enabled: false, players: true, npcs: true, graphics: true, objects: true, quality: 4 };
    const api: SmoothingSettings & { state: typeof state } = {
        state,
        isEnabled: () => state.enabled,
        setEnabled: (v) => { state.enabled = v; },
        get: (k) => state[k],
        set: (k, v) => { state[k] = v; },
        quality: () => state.quality,
        setQuality: (v) => { state.quality = v; },
    };
    return api;
}

const dynamicChildren = (w: any): any[] => ((w.children ?? []) as any[]).filter(Boolean);

{
    const f = fakeWidgets();
    const s = settings();
    const vars = new Map<number, number>([[9683, 0], [4609, 0]]);
    const tab = new SettingsSideTab(
        { widgetManager: f.manager, varManager: { getVarbit: (id) => vars.get(id) ?? 0 } },
        s,
    );
    tab.sync();
    const added = dynamicChildren(f.header);
    assert.equal(added.length, 1, "one tab button is added to the header");
    const button = added[0];
    assert.equal(button.actions[0], "Animation Smoothing");
    assert.equal(TAB_WIDTH, 45);
    assert.deepEqual(f.tabs.map((t) => [t.rawX, t.rawWidth, t.xPositionMode]), [[2, 45, 0], [49, 45, 0], [96, 45, 0]]);
    assert.deepEqual([button.rawX, button.rawWidth], [143, 45], "the new tab is the fourth");
    assert.equal(dynamicChildren(button).length, 7, "the tab copies the Display tab's six pieces and icon");
    assert.equal(f.pieces[2][3].rawWidth, 5, "middle pieces narrow with the tab");

    // Open our tab.
    assert.equal(runWidgetJsOp({ widget: button, opIndex: 0 }), true);
    tab.sync();
    assert.equal(tab.isOpen(), true);
    assert.ok(f.panels.every((p) => p.hidden), "the cache's panels are hidden");
    const content = f.manager.getWidgetByUid(side(3));
    const panel = dynamicChildren(content)[0];
    assert.ok(panel && !panel.hidden, "our panel is shown");
    assert.equal(f.manager.getWidgetByUid(side(2)).text, "Animation Smoothing");
    assert.equal(f.pieces[0][1].spriteId, 2285, "the cache's selected tab looks unselected");
    assert.equal(dynamicChildren(button)[1].spriteId, 2283, "our tab looks selected");

    const rows = dynamicChildren(panel);
    assert.equal(rows.length, 6, "master, four sub-options and scenery quality");
    runWidgetJsOp({ widget: rows[0], opIndex: 0 });
    assert.equal(s.state.enabled, true, "the master toggle switches smoothing on");
    runWidgetJsOp({ widget: rows[2], opIndex: 0 });
    assert.equal(s.state.npcs, false, "a sub-option toggles");
    runWidgetJsOp({ widget: rows[5], opIndex: 0 });
    assert.equal(s.state.quality, QUALITY_CHOICES[1].value, "quality cycles Balanced -> High");
    tab.sync();
    assert.equal(dynamicChildren(rows[5])[1].text, "High");

    // A cache tab click: script 3917 shows that tab's panel.
    f.panels[2].hidden = f.panels[2].isHidden = false;
    f.manager.getWidgetByUid(side(2)).text = "Display Settings";
    tab.sync();
    assert.equal(tab.isOpen(), false, "clicking a cache tab closes ours");
    assert.equal(panel.hidden, true);

    // Closing the settings panel puts the cache tabs back.
    f.manager.hiddenPanel = true;
    tab.sync();
    assert.deepEqual(f.tabs.map((t) => [t.rawX, t.rawWidth, t.xPositionMode]), [[2, 60, 0], [0, 60, 1], [2, 60, 2]]);
    assert.equal(dynamicChildren(f.header).length, 0, "our tab is removed with the panel");
    assert.equal(f.pieces[2][3].rawWidth, 20);
}

console.log("animation smoothing settings tab tests passed");
