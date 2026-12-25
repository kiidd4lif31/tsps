import "./browser-self";
import { strict as assert } from "node:assert";

import { loadFromPayload } from "../common/gamemode/GamemodeContentStore";
import {
    appendCustomDefinitions,
    getCustomDefinitionRevision,
    getCustomDefinitions,
    replaceCustomDefinitions,
} from "../custom/definitions/CustomDefinitionStore";
import { RenderDataWorkerPool } from "../game/worker/RenderDataWorkerPool";

const CHAOS_ELEMENTAL = {
    kind: "npc" as const,
    id: 50024,
    baseId: 2054,
    fields: { name: "World Boss: Chaos Elemental" },
};
const SARACHNIS = {
    kind: "npc" as const,
    id: 50032,
    baseId: 8713,
    fields: { name: "Boss Rush: Sarachnis" },
};
const ESCAPE_ROPE = {
    kind: "loc" as const,
    id: 65009,
    baseId: 3832,
    fields: { name: "Escape rope", actions: ["Cash-out", "Leave", null, null, null] },
};

async function testLoadNpcPoseResyncsAfterCustomDefinitionsAppend() {
    replaceCustomDefinitions([]);
    const delivered: Array<{ key: string; ids: number[] }> = [];
    const worker = {
        setCustomContent: async (payload: { datasets: Array<{ key: string; rows: any[] }> }) => {
            const defs = payload.datasets.find((d) => d.key === "customDefinitions");
            if (defs) {
                delivered.push({ key: defs.key, ids: defs.rows.map((r) => r.id) });
            }
        },
        loadNpcPose: async () => ({
            opaqueVertices: new Float32Array(3),
            opaqueIndices: new Uint32Array(3),
            alphaVertices: new Float32Array(0),
            alphaIndices: new Uint32Array(0),
            key: "pose",
        }),
    };
    const pool = new RenderDataWorkerPool({} as any, [{ init: Promise.resolve(worker) } as any], 1);

    // 1. Initial pose load before plugin customDefinitionsAppend packets arrive.
    await pool.loadNpcPose({
        context: "ctx",
        key: "k1",
        appearance: "a",
        request: [1, -1, 0, -1, 0, 0],
        textures: [],
    } as any);
    assert.deepEqual(delivered, [{ key: "customDefinitions", ids: [] }]);

    // 2. Hourly World Boss (50024) and Boss Rush (50032, 65009) append packets arrive.
    const revBefore = getCustomDefinitionRevision();
    loadFromPayload({
        gamemodeId: "server",
        datasets: [{ key: "customDefinitionsAppend", rows: [CHAOS_ELEMENTAL] }],
    });
    loadFromPayload({
        gamemodeId: "server",
        datasets: [{ key: "customDefinitionsAppend", rows: [SARACHNIS, ESCAPE_ROPE] }],
    });
    assert.ok(getCustomDefinitionRevision() > revBefore, "custom definition revision must advance on append");

    // 3. Subsequent pose load for Sarachnis (50032) must push the updated custom definitions to workers.
    await pool.loadNpcPose({
        context: "ctx",
        key: "k2",
        appearance: "a",
        request: [50032, 8320, 0, -1, 0, 0],
        textures: [],
    } as any);
    assert.equal(delivered.length, 2, "loadNpcPose must re-sync workers after customDefinitionsAppend");
    assert.deepEqual(delivered[1].ids, [50024, 50032, 65009]);

    // 4. Another pose load without further definition changes does not re-send redundantly.
    await pool.loadNpcPose({
        context: "ctx",
        key: "k3",
        appearance: "a",
        request: [50024, 3144, 0, -1, 0, 0],
        textures: [],
    } as any);
    assert.equal(delivered.length, 2);
}

async function testQueueLoadInstanceSyncsAppendedLocDefinitions() {
    replaceCustomDefinitions([]);
    const events: string[] = [];
    const worker = {
        setCustomContent: async (payload: { datasets: Array<{ key: string; rows: any[] }> }) => {
            const defs = payload.datasets.find((d) => d.key === "customDefinitions");
            if (defs) events.push("sync:" + defs.rows.map((r) => r.id).join(","));
        },
        load: async () => {
            events.push("load");
            return "scene";
        },
        cancelLoad: async () => {},
    };
    const fakePool = {
        queue: (fn: (w: any) => Promise<any>) => fn(worker),
    };
    const pool = new RenderDataWorkerPool(fakePool as any, [{ init: Promise.resolve(worker) } as any], 1);

    appendCustomDefinitions([ESCAPE_ROPE]);
    const result = await pool.queueLoad(
        { __type: "sdMapDataLoader" } as any,
        { instance: { templateChunks: [], regionX: 1028, regionY: 201 } } as any,
    );
    assert.equal(result, "scene");
    assert.deepEqual(events, ["sync:65009", "load"], "sdMapDataLoader build must sync customDefinitions before worker.load");
}

function testAppendCustomDefinitionsIsIdempotentAcrossFullSnapshotReplay() {
    replaceCustomDefinitions([CHAOS_ELEMENTAL, SARACHNIS, ESCAPE_ROPE]);

    // Replaying customDefinitionsAppend after a full customDefinitions snapshot (e.g. initCache/loadNpcPose
    // racing with inboundUi's forwarded append) must upsert cleanly instead of throwing.
    loadFromPayload({
        gamemodeId: "server",
        datasets: [{ key: "customDefinitionsAppend", rows: [SARACHNIS, ESCAPE_ROPE] }],
    });
    assert.deepEqual(
        getCustomDefinitions().map((r) => r.id),
        [50024, 50032, 65009],
    );

    // Duplicate IDs within a single append payload are still rejected.
    assert.throws(
        () => appendCustomDefinitions([SARACHNIS, SARACHNIS]),
        /Duplicate custom definition/,
    );
}

(async () => {
    await testLoadNpcPoseResyncsAfterCustomDefinitionsAppend();
    await testQueueLoadInstanceSyncsAppendedLocDefinitions();
    testAppendCustomDefinitionsIsIdempotentAcrossFullSnapshotReplay();
    replaceCustomDefinitions([]);
    console.log("custom-definitions-worker-sync.test.ts passed");
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
