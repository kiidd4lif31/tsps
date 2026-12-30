import { Opcodes } from "./Opcodes";
import type { Script } from "./Script";

const WILDERNESS_LEVEL_SCRIPT = 384;
/** Unnamed varp with no varbits; ValWildernessStart sends 1 when the offset is on. */
export const VARP_VAL_WILDERNESS_OFFSET = 6249;
export const VAL_WILDERNESS_OFFSET = 6;

/** Adds 6 to cache script 384's positive Wilderness level when the server enables it. */
export function applyWildernessLevelOffset(script: Script): void {
    if (script.id !== WILDERNESS_LEVEL_SCRIPT) return;
    const n = script.instructions.length;
    // Original ending: iload 0; return; iconst 0; return.
    const at = n - 3;
    if (n < 4 ||
        script.instructions[at - 1] !== Opcodes.ILOAD || script.intOperands[at - 1] !== 0 ||
        script.instructions[at] !== Opcodes.RETURN ||
        script.instructions[at + 1] !== Opcodes.ICONST || script.intOperands[at + 1] !== 0 ||
        script.instructions[at + 2] !== Opcodes.RETURN) return;

    // Instruction 156 returns both Wilderness levels and 0 outside the Wilderness.
    // Only a positive level is shifted.
    const extra = [
        Opcodes.ILOAD, Opcodes.ICONST, Opcodes.IF_ICMPLE,
        Opcodes.GET_VARP, Opcodes.ICONST, Opcodes.IF_ICMPEQ,
        Opcodes.ICONST, Opcodes.ADD,
    ];
    const extraOps = [0, 0, 5, VARP_VAL_WILDERNESS_OFFSET, 0, 2, VAL_WILDERNESS_OFFSET, 0];

    // Remap existing targets too. A branch into the positive return must run the adjustment.
    const map = (i: number) => i > at ? i + extra.length : i;
    const instructions: number[] = [];
    const operands: number[] = [];
    const strings: (string | null)[] = [];
    const longs: bigint[] = [];

    const isBranch = (op: number) =>
        op === Opcodes.JUMP || (op >= Opcodes.IF_ICMPNE && op <= Opcodes.IF_ICMPGT) ||
        op === Opcodes.IF_ICMPLE || op === Opcodes.IF_ICMPGE;

    const push = (op: number, operand: number, str: string | null = null, long: bigint = 0n) => {
        instructions.push(op);
        operands.push(operand);
        strings.push(str);
        longs.push(long);
    };

    for (let i = 0; i < n; i++) {
        if (i === at) extra.forEach((op, j) => push(op, extraOps[j]));
        const op = script.instructions[i];
        let operand = script.intOperands[i];
        // Inserting before 'at': a branch to 'at' should reach the inserted block.
        const targetOf = (target: number) => target === at ? at : map(target);
        const start = i >= at ? i + extra.length : i;
        if (isBranch(op)) operand = targetOf(i + 1 + operand) - (start + 1);
        else if (op === Opcodes.SWITCH) {
            const table = script.switches?.[operand];
            if (table) {
                const changed = new Map<number, number>();
                for (const [key, offset] of table) changed.set(key, targetOf(i + 1 + offset) - (start + 1));
                script.switches![operand] = changed;
            }
        }
        push(op, operand, script.stringOperands[i], script.longOperands[i]);
    }
    script.instructions = Int32Array.from(instructions);
    script.intOperands = Int32Array.from(operands);
    script.stringOperands = strings;
    script.longOperands = BigInt64Array.from(longs);
}
