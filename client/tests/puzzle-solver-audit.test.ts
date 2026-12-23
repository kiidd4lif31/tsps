import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { GameState } from "../runelite/api/GameState";
import * as InventoryID from "../runelite/api/gameval/InventoryID";
import * as ItemID from "../runelite/api/gameval/ItemID";
import { TRAIL_LIGHTS } from "../runelite/api/gameval/VarPlayerID";
import { Color } from "../runelite/awt/Color";
import { RecordingGraphics2D } from "../runelite/awt/Graphics2D";
import { ConfigManager } from "../runelite/client/config/ConfigManager";
import { CLIENT_TOKEN, PluginInjector } from "../runelite/client/plugins/PluginInjector";
import { WorldMapPointManager } from "../runelite/client/ui/overlay/worldmap/WorldMapPointManager";
import { ClientImpl } from "../runelite/impl/ClientImpl";
import { Inventory } from "../rs/inventory/Inventory";
import { createScriptEvent } from "../rs/cs2/Cs2Vm";
import { createCacheVm } from "../scripts/cache/cs2-sweep";
import { NpcEcs } from "../game/ecs/NpcEcs";
import { ClueScrollPlugin } from "../game/plugins/cluescrolls/ClueScrollPlugin";
import { LIGHT_PUZZLE_BUTTONS, LIGHT_PUZZLE_LIGHTS, LIGHT_PUZZLE_STEEL_BORDER, TRAIL_SLIDEPUZZLE_PIECES } from "../game/plugins/puzzlesolver/PuzzleSolverInterfaces";
import { getItemIds, PuzzleSolverOverlay, type PuzzleSolverOverlayHost } from "../game/plugins/puzzlesolver/PuzzleSolverOverlay";
import { PuzzleSolverPlugin } from "../game/plugins/puzzlesolver/PuzzleSolverPlugin";
import { computeSteps, InlineSolveBackend } from "../game/plugins/puzzlesolver/solver/PuzzleSolveBackend";
import { COMBINATIONS } from "../game/plugins/puzzlesolver/lightbox/Lightbox";

assert.equal(PuzzleSolverPlugin.descriptor.enabledByDefault, true, "Puzzle Solver enabled by default");
assert.equal(ClueScrollPlugin.descriptor.enabledByDefault, true, "Clue Scroll helper enabled by default");

// All 7 Treasure Trails puzzle box piece base IDs (Hard: 1,2,3; Master: 4,5,6,9)
const PUZZLE_BASES = [
    { name: "Hard Castle (1)", base: 2749 },
    { name: "Hard Tree (2)", base: 3619 },
    { name: "Hard Troll (3)", base: 3643 },
    { name: "Master Zulrah (4)", base: 20283 },
    { name: "Master Cerberus (5)", base: 20307 },
    { name: "Master Gnome Child (6)", base: 20331 },
    { name: "Master ToB (9)", base: 23418 },
];

for (const { name, base } of PUZZLE_BASES) {
    const solvedInv = new Inventory(25);
    for (let i = 0; i < 24; i++) solvedInv.setSlot(i, base + i, 1);
    solvedInv.setSlot(24, -1, 0);
    const solvedItems = solvedInv.getSlots().map((s) => ({ getId: () => s.itemId, getQuantity: () => s.quantity })) as any[];
    const solvedIds = getItemIds(solvedItems, true);
    assert.ok(solvedIds, `${name}: valid solved board`);
    const solvedPath = computeSteps(solvedIds, false);
    assert.equal(solvedPath?.length, 1, `${name}: solved board needs 0 moves`);

    // 1 slide from solved: blank at 23, piece 23 at 24
    const oneAway = solvedIds.slice();
    oneAway[23] = -1;
    oneAway[24] = 23;
    const onePath = computeSteps(oneAway, false);
    assert.equal(onePath?.length, 2, `${name}: 1-move board solves in 1 move`);
    assert.equal(onePath![1][24], -1, `${name}: final blank at 24`);
}

if (!existsSync(resolve(__dirname, "../../server/caches/caches.json")) || process.env.RL_TEST_NO_CACHE) {
    console.log("puzzle-solver-audit: no server/caches, cache-backed checks skipped");
    process.exit(0);
}

const { vm } = createCacheVm();
const manager = vm.context.widgetManager;
const vars = vm.context.varManager;
manager.onLoadListener = (_id: number, widget: any) => vm.runScriptEvent(createScriptEvent({ args: widget.onLoad, widget }), 200_000);
manager.onLoadInvoker = (widget: any) => vm.invokeEventHandler(widget, "onLoad");
vm.context.inventories ??= new Map();

const osrsClient: any = {
    widgetManager: manager,
    varManager: vars,
    cs2Vm: vm,
    gameState: 30,
    serverSentInventoryIds: new Set<number>(),
    inventory: new Inventory(28),
    equipment: new Inventory(14),
    npcEcs: new NpcEcs(8),
    npcTypeLoader: { load: () => undefined },
    objTypeLoader: { load: (id: number) => ({ id, name: id === ItemID.TRAIL_CLUE_EASY_VAGUE004 ? "Clue scroll (easy)" : "" }) },
    inputManager: { mouseX: 0, mouseY: 0 },
    addGameMessage: () => {},
};

// 1. Light box primary left-click (handleWidgetAction) teaches the solver!
{
    const configManager = new ConfigManager(undefined);
    const plugin = new PluginInjector(configManager)
        .provide(CLIENT_TOKEN, osrsClient)
        .runWith(() => new PuzzleSolverPlugin({ client: osrsClient, configManager, solveBackend: new InlineSolveBackend() }));
    void plugin.start();

    const MASKS = [0x0000123, 0x0450880, 0x1004410, 0x0a00009, 0x0120c00, 0x1800042, 0x0042100, 0x0308004];
    let unlit = MASKS[1] ^ MASKS[4];
    const setLights = (value: number) => {
        vars.setVarp(TRAIL_LIGHTS, value);
        vm.invokeEventHandler(manager.getWidgetByUid(LIGHT_PUZZLE_LIGHTS), "onVarTransmit");
    };
    manager.getGroup(322);
    manager.triggerOnLoad(manager.getWidgetByUid(322 << 16));
    setLights(unlit);
    plugin.onGameTick();

    const leftClickSwitch = (index: number) => {
        const consumed = plugin.handleWidgetAction({
            widget: { uid: LIGHT_PUZZLE_BUTTONS[index] },
            option: "Toggle",
            source: "primary",
        } as any);
        assert.equal(consumed, false, "handleWidgetAction never consumes the click");
        unlit ^= MASKS[index];
        setLights(unlit);
        plugin.onGameTick();
    };
    for (let i = 0; i < 8; i++) leftClickSwitch(i);
    const title = manager.getDynamicChildrenByParent(LIGHT_PUZZLE_STEEL_BORDER)[1]?.text;
    assert.match(String(title), /^Light box - Solution: [A-H]+$/, `left-clicking switches solves light box, got: ${title}`);
    const sol = String(title).replace("Light box - Solution: ", "");
    for (const ch of sol) leftClickSwitch(COMBINATIONS.indexOf(ch as any));
    assert.equal(unlit, 0, "following left-click solution lights every bulb");
    assert.equal(manager.getDynamicChildrenByParent(LIGHT_PUZZLE_STEEL_BORDER)[1]?.text, "Light box - Solution: solved!");
}

// 2. ClueScrollPlugin left-click Read (handleWidgetAction) identifies the clue!
{
    const configManager = new ConfigManager(undefined);
    const csPlugin = new ClueScrollPlugin({
        client: osrsClient,
        configManager,
        chatboxPanelManager: {} as any,
        tagManager: undefined,
        worldMapPointManager: new WorldMapPointManager(),
    });
    void csPlugin.start();
    const consumed = csPlugin.handleWidgetAction({
        widget: { uid: (149 << 16) | 0, itemId: ItemID.TRAIL_CLUE_EASY_VAGUE004 },
        option: "Read",
        itemId: ItemID.TRAIL_CLUE_EASY_VAGUE004,
        source: "primary",
    } as any);
    assert.equal(consumed, false, "ClueScrollPlugin never consumes Read click");
    assert.ok(csPlugin.getClue() !== null, "left-click Read identifies clue immediately");
}

// 3. PuzzleSolverOverlay signature invalidates when wait duration expires on an off-path board
{
    const pieces = new Inventory(25);
    vm.context.inventories.set(InventoryID.TRAIL_PUZZLEINV, pieces);
    osrsClient.serverSentInventoryIds.add(InventoryID.TRAIL_PUZZLEINV);
    const BASE = 3643;
    const setBoard = (values: number[]) => values.forEach((v, s) => pieces.setSlot(s, v < 0 ? -1 : BASE + v, v < 0 ? 0 : 1));
    const board1 = [0,1,2,3,4, 5,6,7,8,9, 10,11,12,13,14, 15,16,17,18,19, 20,21,22,-1,23];
    const board2 = [0,1,2,3,4, 5,6,7,8,9, 10,11,12,13,14, 15,16,17,-1,19, 20,21,22,18,23];
    setBoard(board1);

    manager.getGroup(306);
    const piecesWidget = manager.getWidgetByUid(TRAIL_SLIDEPUZZLE_PIECES);
    piecesWidget._absX = 100; piecesWidget._absY = 120; piecesWidget._absWidth = 250; piecesWidget._absHeight = 250;

    let solves = 0;
    const client = new ClientImpl(osrsClient);
    const host: PuzzleSolverOverlayHost = {
        getClient: () => client,
        displaySolution: () => true,
        displayRemainingMoves: () => true,
        drawDots: () => true,
        movesToShow: () => 4,
        dotColor: () => Color.YELLOW,
        dotEndColor: () => Color.RED,
        getSolveBackend: () => ({ solve: () => { solves++; return () => {}; }, dispose() {} }),
        getArrow: () => null,
    };
    const overlay = new PuzzleSolverOverlay(host);
    (overlay as any).render(new RecordingGraphics2D({ stringWidth: (t: string) => t.length * 6, getHeight: () => 16 }), true);
    assert.equal(solves, 1);
    setBoard(board2);
    const sigBefore = overlay.signature();
    // Simulate wait duration expiring (>1500ms)
    (overlay as any).solver.startedAt = Date.now() - 2000;
    const sigAfter = overlay.signature();
    assert.notEqual(sigAfter, sigBefore, "signature changes when wait duration expires so live pass re-solves");
}

console.log("puzzle-solver-audit: ok");
