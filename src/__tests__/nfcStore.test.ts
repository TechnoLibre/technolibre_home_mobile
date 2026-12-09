import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DatabaseService } from "../services/databaseService";
import { NfcStore, NFC_HISTORY_LIMIT } from "../services/nfc/nfcStore";
import type { WireRecord } from "../services/nfc/ndef";

const recs = (text: string): WireRecord[] => [
    { tnf: 1, type: "VA==", id: "", payload: btoa(text) },
];

describe("NfcStore", () => {
    let db: DatabaseService;
    let store: NfcStore;

    beforeEach(async () => {
        db = new DatabaseService();
        await db.initialize();
        await db.createNfcTables();
        store = new NfcStore(db);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("saves, lists by name, updates and deletes templates", async () => {
        const zeta = await store.saveTemplate("Zeta", recs("z"));
        const alpha = await store.saveTemplate("Alpha", recs("a"));
        expect((await store.listTemplates()).map((t) => t.name)).toEqual([
            "Alpha",
            "Zeta",
        ]);

        const renamed = await store.saveTemplate("Alpha2", recs("a2"), alpha.id);
        expect(renamed.id).toBe(alpha.id);
        expect(renamed.createdAt).toBe(alpha.createdAt);
        const all = await store.listTemplates();
        expect(all).toHaveLength(2);
        expect(all[0].name).toBe("Alpha2");
        expect(all[0].records).toEqual(recs("a2"));

        await store.deleteTemplate(zeta.id);
        const left = await store.listTemplates();
        expect(left).toHaveLength(1);
        expect(left[0].id).toBe(alpha.id);
    });

    it("keeps only the newest 500 reads", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
        const ids: string[] = [];
        for (let i = 0; i < NFC_HISTORY_LIMIT + 2; i++) {
            vi.setSystemTime(new Date(Date.UTC(2030, 0, 1, 0, 0, i)));
            const r = await store.addRead({
                uid: "04:AA:00:" + i,
                chip: "NTAG215",
                records: recs("r" + i),
            });
            ids.push(r.id);
        }
        const reads = await store.listReads();
        expect(reads).toHaveLength(NFC_HISTORY_LIMIT);
        expect(reads[0].id).toBe(ids[501]);
        expect(reads[0].records).toEqual(recs("r501"));
        const kept = new Set(reads.map((r) => r.id));
        expect(kept.has(ids[0])).toBe(false);
        expect(kept.has(ids[1])).toBe(false);
        expect(kept.has(ids[2])).toBe(true);
    });

    it("deletes one read", async () => {
        const a = await store.addRead({ uid: "u1", chip: "c", records: [] });
        await store.addRead({ uid: "u2", chip: "c", records: [] });
        await store.deleteRead(a.id);
        expect((await store.listReads()).map((r) => r.uid)).toEqual(["u2"]);
    });

    it("clears the history", async () => {
        await store.addRead({ uid: "u1", chip: "c", records: recs("x") });
        await store.clearReads();
        expect(await store.listReads()).toEqual([]);
    });
});
