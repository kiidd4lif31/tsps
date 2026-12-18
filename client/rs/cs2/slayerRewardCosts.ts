import { Opcodes } from "./Opcodes";
import type { Script } from "./Script";

const SLAYER_BLOCK_COST = 823;
const SLAYER_CANCEL_COST = 9741;

/**
 * Val: Boosted Superior Slayer & Task QoL ("Val:slayerQol", on for Val's live server).
 *
 * The Slayer Rewards confirmations ("Cost: N points") read the block cost from script 823 and the
 * cancel cost from script 9741, which return the OSRS costs per master. The server charges half the
 * block cost (100 -> 50) and 10 instead of 30 to cancel, so the constants these scripts return are
 * changed to the same numbers. Mortimer's 100-point cancel (script 9741, master 10) is unchanged.
 * Only the operands change, so no branch moves.
 */
export function applySlayerRewardCosts(script: Script): void {
    if (script.id === SLAYER_BLOCK_COST) {
        for (let i = 0; i < script.instructions.length; i++) {
            if (script.instructions[i] !== Opcodes.ICONST) continue;
            const cost = script.intOperands[i];
            // 40..120 are the masters' block costs; 1129 is the slayer_master varp read.
            if (cost >= 40 && cost <= 120) script.intOperands[i] = Math.max(1, Math.round(cost / 2));
        }
    } else if (script.id === SLAYER_CANCEL_COST) {
        for (let i = 0; i < script.instructions.length; i++) {
            if (script.instructions[i] === Opcodes.ICONST && script.intOperands[i] === 30) script.intOperands[i] = 10;
        }
    }
}
