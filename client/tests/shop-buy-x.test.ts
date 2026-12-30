import assert from "node:assert/strict";
import { Inventory } from "../rs/inventory/Inventory";
import { createCacheVm } from "../scripts/cache/cs2-sweep";
import { deriveMenuEntriesForWidget } from "../widgets/menu/utils";
import {
    decodeClientPacket,
} from "../../server/src/main/typescript/elvarg/net/protocol/ClientProtocol";
import { flushPackets, setPacketSocket } from "../network/packet";
import { sendWidgetAction } from "../network/serverConnection/outgoing/widgets";
import { buildWidgetActionPayload } from "../game/widgets/widgetActionPayload";
import { state } from "../network/serverConnection/state";

const { vm, scripts } = createCacheVm();
const widgets = vm.context.widgetManager;
widgets.getGroup(300);
const parent = widgets.getWidgetByUid((300 << 16) | 16);

const sent: Uint8Array[] = [];
(globalThis as any).WebSocket = { OPEN: 1 };
(state as any).socket = { readyState: 1, send: (packet: Uint8Array) => sent.push(packet) };
setPacketSocket((state as any).socket);

for (const inventoryId of [516, 894]) {
    for (const buyFifty of [0, 1]) {
        for (let mode = 0; mode <= 4; mode++) {
            const stock = new Inventory(300);
            stock.setSlot(0, 554, 100);
            stock.setSlot(1, 4151, 5);
            vm.context.inventories = new Map([[inventoryId, stock]]);
            vm.context.varManager.setVarbit(6348, mode);
            vm.run(scripts.load(1074), [inventoryId, -1, 0, buyFifty], ["Shop"]);
            vm.invokeEventHandler(parent, "onInvTransmit");

            for (const index of [1, 2]) {
                const child = parent.children[index];
                widgets.setWidgetFlagsByKey((300 << 16) | 16, index, 1662);
                const menu = deriveMenuEntriesForWidget(child, false, (w: any) => widgets.getWidgetFlags(w));
                const labels = menu.map((entry) => entry.option);
                const fixed = ["Buy 1", "Buy 5", "Buy 10", ...(buyFifty ? ["Buy 50"] : [])];
                const expected = mode === 0
                    ? ["Value", ...fixed, "Buy X", "Examine", "Cancel"]
                    : [["Buy 1", "Buy 5", "Buy 10", "Buy 50"][mode - 1], ...fixed, "Value", "Buy X", "Examine", "Cancel"];
                assert.deepEqual(labels, expected, `inventory ${inventoryId}, mode ${mode}`);

                const buyX = menu.find((entry) => entry.option === "Buy X")!;
                assert.equal(buyX.opIndex, 9);
                assert.match(buyX.target ?? "", index === 1 ? /Fire rune/ : /Abyssal whip/);

                const payload = buildWidgetActionPayload(widgets, {
                    widget: child, option: buyX.option, target: buyX.target,
                    opIndex: buyX.opIndex, slot: index, itemId: child.itemId,
                } as any)!;
                sent.length = 0;
                sendWidgetAction(payload);
                flushPackets();
                assert.equal(sent.length, 1);
                const decoded: any = decodeClientPacket(Buffer.from(sent[0]));
                assert.equal(decoded.type, "widget_action");
                assert.equal(decoded.groupId, 300);
                assert.equal(decoded.childId, 16);
                assert.equal(decoded.buttonNum, 9);
                assert.equal(decoded.slot, index);
                assert.equal(decoded.itemId, child.itemId);
            }

            const empty = parent.children[3];
            assert.ok(!deriveMenuEntriesForWidget(empty, false, () => 1662).some((e) => e.option === "Buy X"),
                "empty slots have no Buy X");
        }
    }
}

const other = {
    uid: (301 << 16) | 1, parentUid: 301 << 16, fileId: -1, childIndex: 0,
    itemId: 554, actions: ["Value", "Sell 1"],
};
assert.ok(!deriveMenuEntriesForWidget(other as any, false, () => 1662).some((e) => e.option === "Buy X"),
    "the sell side is unchanged");

console.log("shop Buy X client tests passed");
