import { Opcodes } from "./Opcodes";
import type { Script } from "./Script";

const SLAYER_BLOCK_SLOT_DRAW = 426;
const QUEST_POINTS_VARP = 101;
const LUMBRIDGE_ELITE_VARBIT = 4538;
// Unused varps that carry what the Slayer Rewards block slots should read instead of the real
// quest points and the Lumbridge & Draynor elite diary. The server (ValSlayerBlockSlots) sends
// 1000 / 1 while "Slayer:unlockAllBlockSlots" is on, and mirrors the real values otherwise.
export const VARP_SLAYER_BLOCK_SLOT_QUEST_POINTS = 6245;
export const VARP_SLAYER_BLOCK_SLOT_DIARY = 6246;

/**
 * Script 426 draws one Slayer Rewards block slot. An empty slot reads varp 101 (quest points)
 * against 50-300, and slot 7 reads varbit 4538 (Lumbridge & Draynor elite diary). Point those two
 * reads at the server's proxy varps; with the proxies mirroring the real values the slot looks
 * exactly as before. Only the operands change, so no branch moves.
 */
export function applySlayerBlockSlotsUnlock(script: Script): void {
    if (script.id !== SLAYER_BLOCK_SLOT_DRAW) return;
    for (let i = 0; i < script.instructions.length; i++) {
        if (script.instructions[i] === Opcodes.GET_VARP && script.intOperands[i] === QUEST_POINTS_VARP) {
            script.intOperands[i] = VARP_SLAYER_BLOCK_SLOT_QUEST_POINTS;
        } else if (script.instructions[i] === Opcodes.GET_VARBIT && script.intOperands[i] === LUMBRIDGE_ELITE_VARBIT) {
            script.instructions[i] = Opcodes.GET_VARP;
            script.intOperands[i] = VARP_SLAYER_BLOCK_SLOT_DIARY;
        }
    }
}
