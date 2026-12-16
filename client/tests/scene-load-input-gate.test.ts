import assert from "node:assert/strict";

import { ClientState } from "../game/ClientState";
import { isSceneInputBlocked, isSceneMenuOpcode, setSceneLoadingProbe } from "../game/input/SceneLoadInputGate";
import { ClientPacket, getPacketWriter } from "../network/packet";
import { state } from "../network/serverConnection/state";
import { menuAction } from "../ui/menu/MenuAction";
import { MenuOpcode } from "../ui/menu/MenuState";

// A player's report (Dec 2026): after a teleport, the minimap and the world could be clicked while
// the screen was still loading, and the player walked off before it showed where they were. OSRS
// shows "Loading - please wait." and ignores game-world input until the map is built.

const sent: Uint8Array[] = [];
const socket: any = { readyState: WebSocket.OPEN, send: (bytes: Uint8Array) => sent.push(Uint8Array.from(bytes)) };
const writer = getPacketWriter();

function opcodesSentBy(act: () => void): number[] {
    sent.length = 0;
    act();
    writer.flush();
    return sent.map((bytes) => bytes[0]);
}

// The minimap's click-to-walk and a world click both choose "Walk here" (opcode 23).
const walkHere = () => menuAction(40, 50, MenuOpcode.WalkHere, 0, -1, "Walk here", "", 300, 200);
const deprioritizedWalk = () => menuAction(40, 50, MenuOpcode.WalkHere + 2000, 0, -1, "Walk here", "", 300, 200);
const closeWidget = () => menuAction(0, 0, MenuOpcode.WidgetClose, 0, -1, "Close", "", 300, 200);

const previous = { baseX: ClientState.baseX, baseY: ClientState.baseY };
const previousSocket = state.socket;
Object.assign(ClientState, { baseX: 3200, baseY: 3200 });
state.socket = socket;
writer.setSocket(socket);
let loading = false;
setSceneLoadingProbe(() => loading);
try {
    assert.equal(isSceneInputBlocked(), false);
    assert.deepEqual(opcodesSentBy(walkHere), [ClientPacket.MOVE_GAMECLICK], "a loaded scene walks");

    loading = true;
    assert.equal(isSceneInputBlocked(), true);
    assert.deepEqual(opcodesSentBy(walkHere), [], "no walk while the map loads");
    assert.deepEqual(opcodesSentBy(deprioritizedWalk), [], "nor a deprioritized Walk here");
    assert.deepEqual(opcodesSentBy(closeWidget), [ClientPacket.IF_CLOSE], "interfaces still answer while it loads");

    loading = false;
    assert.deepEqual(opcodesSentBy(walkHere), [ClientPacket.MOVE_GAMECLICK], "walking comes back once it is built");

    // A probe that throws never locks the player out.
    setSceneLoadingProbe(() => { throw new Error("renderer gone"); });
    assert.equal(isSceneInputBlocked(), false);

    for (const opcode of [MenuOpcode.WalkHere, MenuOpcode.GameObjectFirstOption, MenuOpcode.NpcFirstOption,
        MenuOpcode.PlayerFirstOption, MenuOpcode.GroundItemFirstOption, MenuOpcode.ItemUseOnGameObject,
        MenuOpcode.WidgetTargetOnNpc, MenuOpcode.GameObjectFifthOption]) {
        assert.ok(isSceneMenuOpcode(opcode), "world opcode " + opcode);
    }
    for (const opcode of [MenuOpcode.WidgetClose, MenuOpcode.WidgetType1, MenuOpcode.Custom]) {
        assert.ok(!isSceneMenuOpcode(opcode), "not a world opcode " + opcode);
    }
} finally {
    setSceneLoadingProbe(undefined);
    writer.clearBuffer();
    writer.setSocket(null);
    state.socket = previousSocket;
    Object.assign(ClientState, previous);
}

console.log("scene load input gate: ok");
