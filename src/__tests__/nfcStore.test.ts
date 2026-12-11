import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DatabaseService } from "../services/databaseService";
import { NfcStore, NFC_HISTORY_LIMIT } from "../services/nfc/nfcStore";
import { MIME_ERPLIBRE_JSON, decodeRecord, fromWire, mimeRecord, textRecord, toWire } from "../services/nfc/ndef";
import type { WireRecord } from "../services/nfc/ndef";
import { noteEnvelopeRecord } from "../services/nfc/noteCard";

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
        await db.addCardMediumColumns();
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

    it("addRead masks for every medium and origin", async () => {
        const wifi = [toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:x1;;", ""))];
        const cases = [
            { medium: undefined, origin: undefined, want: ["nfc", "read"] },
            { medium: "qr" as const, origin: "read" as const, want: ["qr", "read"] },
            { medium: "qr" as const, origin: "made" as const, want: ["qr", "made"] },
        ];
        for (const { medium, origin, want } of cases) {
            await store.clearReads();
            const added = await store.addRead({ uid: "", chip: "qr", records: wifi, medium, origin });
            const [stored] = await store.listReads();
            for (const read of [added, stored]) {
                expect([read.medium, read.origin, read.masked]).toEqual([...want, true]);
                expect(decodeRecord(fromWire(read.records[0]))).toEqual({
                    kind: "text",
                    text: "WIFI:T:WPA;S:Atelier-Exemple;P:;;",
                    lang: "",
                });
            }
        }
        await store.clearReads();
        const plain = await store.addRead({ uid: "u", chip: "c", records: recs("x") });
        expect([plain.medium, plain.origin, plain.masked]).toEqual(["nfc", "read", false]);
        expect((await store.listReads())[0].masked).toBe(false);
    });

    it("addRead masks a Wi-Fi password held by a note envelope read from a card", async () => {
        const wifi = "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse-invente;H:false;;";
        const records = [toWire(noteEnvelopeRecord({ title: wifi, entries: [{ type: "text", text: wifi }] }))];
        const added = await store.addRead({ uid: "u1", chip: "NTAG215", records });
        const [stored] = await store.listReads();
        for (const read of [added, stored]) {
            expect([read.medium, read.origin, read.masked]).toEqual(["nfc", "read", true]);
            const decoded = decodeRecord(fromWire(read.records[0]));
            expect(decoded.kind).toBe("json");
            const text = (decoded as { text: string }).text;
            expect(text).not.toContain("motdepasse-invente");
            expect(text).toContain("P:•••");
        }
        const rows = (await db.rawQuery("SELECT records_json, masked FROM nfc_reads")) as {
            records_json: string;
            masked: number;
        }[];
        expect(rows.map((r) => r.masked)).toEqual([1]);
        const payloads = (JSON.parse(rows[0].records_json) as WireRecord[]).map((w) => w.payload);
        const storedTexts = payloads.map((p) => new TextDecoder().decode(Uint8Array.from(atob(p), (c) => c.charCodeAt(0))));
        expect(storedTexts.join("\n")).not.toContain("motdepasse-invente");
    });

    it("addRead stores a read nested about 4200 levels deep", async () => {
        const deep = `{"type":"x","version":1,"data":${"[".repeat(4200)}${"]".repeat(4200)}}`;
        const records = [toWire(mimeRecord(MIME_ERPLIBRE_JSON, deep)), toWire(textRecord("Salle 12", "fr"))];
        await expect(store.addRead({ uid: "u", chip: "NTAG215", records })).resolves.toBeTruthy();
        const reads = await store.listReads();
        expect(reads).toHaveLength(1);
        expect(reads[0].records).toEqual(records);
        expect(reads[0].masked).toBe(false);
    });

    it("listReads filters by medium and shares one limit of 500", async () => {
        vi.useFakeTimers();
        const ids: string[] = [];
        for (let i = 0; i < NFC_HISTORY_LIMIT + 1; i++) {
            vi.setSystemTime(new Date(Date.UTC(2030, 0, 1, 0, 0, i)));
            const medium = i >= NFC_HISTORY_LIMIT - 1 ? "qr" : "nfc";
            ids.push((await store.addRead({ uid: "u" + i, chip: "c", records: [], medium })).id);
        }
        const all = await store.listReads();
        expect(all).toHaveLength(NFC_HISTORY_LIMIT);
        expect(all.map((r) => r.id)).not.toContain(ids[0]);
        expect(all[0].id).toBe(ids[NFC_HISTORY_LIMIT]);
        const qr = await store.listReads("qr");
        expect(qr.map((r) => r.id)).toEqual([ids[NFC_HISTORY_LIMIT], ids[NFC_HISTORY_LIMIT - 1]]);
        expect(qr.every((r) => r.medium === "qr")).toBe(true);
        expect(await store.listReads("nfc")).toHaveLength(NFC_HISTORY_LIMIT - 2);
    });

    it("an updated template keeps its medium", async () => {
        const made = await store.saveTemplate("Wi-Fi", recs("w"), undefined, "qr");
        expect(made.medium).toBe("qr");
        const updated = await store.saveTemplate("Wi-Fi 2", recs("w2"), made.id, "nfc");
        expect(updated.medium).toBe("qr");
        const [listed] = await store.listTemplates();
        expect([listed.name, listed.medium]).toEqual(["Wi-Fi 2", "qr"]);
        const plain = await store.saveTemplate("Plain", recs("p"));
        expect(plain.medium).toBe("nfc");
    });

    it("saves a template as given, its secrets kept", async () => {
        const wifi = [toWire(textRecord("WIFI:T:WPA;S:Atelier-Exemple;P:x1;;", ""))];
        await store.saveTemplate("Wi-Fi", wifi);
        expect((await store.listTemplates())[0].records).toEqual(wifi);
    });
});
