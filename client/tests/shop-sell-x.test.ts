import assert from "node:assert/strict";
import { Inventory } from "../rs/inventory/Inventory";
import { createCacheVm } from "../scripts/cache/cs2-sweep";
import { deriveMenuEntriesForWidget } from "../widgets/menu/utils";
import { decodeClientPacket } from "../../server/src/main/typescript/elvarg/net/protocol/ClientProtocol";
import { flushPackets, setPacketSocket } from "../network/packet";
import { sendWidgetAction } from "../network/serverConnection/outgoing/widgets";
import { buildWidgetActionPayload } from "../game/widgets/widgetActionPayload";
import { state } from "../network/serverConnection/state";

const { vm, scripts } = createCacheVm();
const widgets = vm.context.widgetManager;
widgets.getGroup(300);
widgets.getGroup(301);
const sideUid = 301 << 16;
const side = widgets.getWidgetByUid(sideUid);
const inv = new Inventory(28);
inv.setSlot(0, 392, 1200);
inv.setSlot(1, 24419, 1);
vm.context.inventories = new Map([[93, inv]]);

const sent: Uint8Array[] = [];
(globalThis as any).WebSocket = { OPEN: 1 };
(state as any).socket = { readyState: 1, send: (packet: Uint8Array) => sent.push(packet) };
setPacketSocket((state as any).socket);

const oldFlags = 1086;
const sellXFlags = 1086 | (1 << 6);
function setFlags(flags: number) {
    for (let i = 0; i < 28; i++) widgets.setWidgetFlagsByKey(sideUid, i, flags);
}
function menu(index: number) {
    return deriveMenuEntriesForWidget(side.children[index], false, (w: any) => widgets.getWidgetFlags(w));
}
function click(index: number, label: string) {
    const child = side.children[index];
    const entry = menu(index).find((e) => e.option === label)!;
    assert.ok(entry, label + " is offered");
    const payload = buildWidgetActionPayload(widgets, {
        widget: child, option: entry.option, target: entry.target,
        opIndex: entry.opIndex, slot: index, itemId: child.itemId,
    } as any)!;
    sent.length = 0;
    sendWidgetAction(payload);
    flushPackets();
    assert.equal(sent.length, 1);
    return decodeClientPacket(Buffer.from(sent[0])) as any;
}

vm.run(scripts.load(149), [sideUid, 93, 4, 7, 0, -1], ["Value", "Sell 1", "Sell 5", "Sell 10", "Sell 50"]);
const original = ["Value", "Sell 1", "Sell 5", "Sell 10", "Sell 50", "Examine", "Cancel"];
setFlags(oldFlags);
assert.deepEqual(menu(0).map((e) => e.option), original, "switch off keeps the old menu");

setFlags(sellXFlags);
assert.deepEqual(menu(0).map((e) => e.option), [...original.slice(0, 5), "Sell X", "Examine", "Cancel"]);
for (const index of [0, 1]) {
    const packet = click(index, "Sell X");
    assert.equal(packet.type, "widget_action");
    assert.equal(packet.groupId, 301);
    assert.equal(packet.childId, 0);
    assert.equal(packet.buttonNum, 6);
    assert.equal(packet.slot, index);
    assert.equal(packet.itemId, side.children[index].itemId);
}
for (const [label, op] of [["Value", 1], ["Sell 1", 2], ["Sell 5", 3], ["Sell 10", 4], ["Sell 50", 5]] as const) {
    assert.equal(click(0, label).buttonNum, op);
}
assert.ok(!menu(2).some((e) => e.option === "Sell X"), "empty slots have no Sell X");

inv.setSlot(0, 391, 3);
inv.setSlot(1, -1, 0);
vm.invokeEventHandler(side, "onInvTransmit");
assert.equal(click(0, "Sell X").itemId, 391, "Sell X remains after an inventory update");
assert.ok(!menu(1).some((e) => e.option === "Sell X"), "a removed item has no Sell X");

setFlags(oldFlags);
assert.deepEqual(menu(0).map((e) => e.option), original);

const other = {
    uid: (149 << 16), parentUid: 149 << 16, fileId: -1, childIndex: 0,
    itemId: 392, actions: ["Value", "Sell 1", "Sell 5"],
};
assert.ok(!deriveMenuEntriesForWidget(other as any, false, () => sellXFlags).some((e) => e.option === "Sell X"));

console.log("shop Sell X client tests passed");
