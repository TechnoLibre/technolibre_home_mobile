import { beforeEach, describe, expect, it, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addNfcTransferHistoryTable } from "../services/migrations/addNfcTransferHistoryTable";
import { TransferHistoryStore } from "../services/nfcTransfer/transferHistory";
import { TransferJournal, startTransferJournal, transferJournal } from "../services/nfcTransfer/transferJournal";
import type { TransferEvent, TransferOffer } from "../plugins/nfcTransferPlugin";

const OFFER: TransferOffer = {
    sessionId: "aa11", name: "Photo Exemple.jpg", mime: "image/jpeg", family: "image", size: 120_000,
    peerName: "Téléphone Exemple", code: "0427", tooLarge: false, wifiOffered: false, suggestedLink: "nfc",
    wifiReason: null,
};
const FILE = { name: "Chanson Exemple.mp3", mime: "audio/mpeg", size: 3_145_728 };
const offer = (o: Partial<TransferOffer> = {}): TransferEvent => ({ type: "offer", role: "receive", ...OFFER, ...o });
const connected = (sessionId: string): TransferEvent => ({
    type: "connected", role: "send", sessionId, peerName: "Téléphone Exemple", code: "0427", resumed: false,
});

describe("transfer journal", () => {
    let db: DatabaseService;
    let store: TransferHistoryStore;
    let journal: TransferJournal;

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        db = new DatabaseService();
        await db.initialize();
        await addNfcTransferHistoryTable(db);
        store = new TransferHistoryStore(db);
        journal = new TransferJournal();
        journal.use(db);
    });

    const feed = async (...events: TransferEvent[]) => {
        for (const ev of events) await journal.handle(ev);
    };

    it("writes a received file once, with its offer's size, its link and its saved URI", async () => {
        await feed(
            offer(),
            { type: "progress", role: "receive", done: 4_000, total: OFFER.size, link: "wifi" },
            { type: "done", role: "receive", name: "Photo Exemple (1).jpg", mime: "image/jpeg",
                uri: "content://media/external/images/media/12" },
            { type: "done", role: "receive", name: "Photo Exemple (1).jpg", mime: "image/jpeg",
                uri: "content://media/external/images/media/12" },
            { type: "failed", role: "receive", reason: "expired" },
        );
        const rows = await store.list();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            direction: "received", name: "Photo Exemple (1).jpg", mime: "image/jpeg", size: OFFER.size, link: "wifi",
            outcome: "done", reason: null, uri: "content://media/external/images/media/12",
        });
    });

    it("writes each receive end, the link starting over with each session", async () => {
        await feed(
            offer({ sessionId: "s1" }),
            { type: "link", role: "receive", link: "wifi", fallback: false },
            { type: "failed", role: "receive", reason: "wifi_failed" },
            { type: "failed", role: "receive", reason: "expired" },
            offer({ sessionId: "s2" }),
            { type: "cancelled", role: "receive", byPeer: false },
            offer({ sessionId: "s3" }),
        );
        await journal.refused("s2");
        await journal.refused("s3");
        await journal.refused("s3");
        const rows = await store.list();
        expect(rows.map((r) => [r.outcome, r.reason, r.link]).sort()).toEqual(
            [["failed", "expired", "wifi"], ["cancelled", null, "nfc"], ["refused", null, "nfc"]].sort());
    });

    it("writes no receive end before an offer, but a file saved", async () => {
        await feed(
            { type: "failed", role: "receive", reason: "not_erplibre" },
            { type: "cancelled", role: "receive", byPeer: true },
        );
        expect(await store.list()).toEqual([]);
        await feed({ type: "done", role: "receive", name: "Chanson.mp3", mime: "audio/mpeg", uri: null });
        expect((await store.list()).map((r) => [r.outcome, r.name, r.uri])).toEqual([["done", "Chanson.mp3", null]]);
    });

    it("writes each send end of the file armed, never a takeover", async () => {
        journal.armed(FILE);
        await feed(
            connected("aa11"),
            { type: "progress", role: "send", done: 4_000, total: FILE.size, link: "wifi" },
            { type: "cancelled", role: "send", byPeer: false, takeover: true },
            connected("bb22"),
            { type: "refused", role: "send" },
            { type: "cancelled", role: "send", byPeer: false },
        );
        journal.armed(FILE);
        await feed(connected("cc33"), { type: "cancelled", role: "send", byPeer: false, takeover: false });
        journal.armed(FILE);
        await feed(connected("dd44"), { type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        const rows = await store.list();
        expect(rows.map((r) => [r.outcome, r.reason, r.link]).sort()).toEqual(
            [["refused", null, "nfc"], ["cancelled", null, "nfc"], ["done", null, "nfc"]].sort());
        expect(rows.every((r) => r.direction === "sent" && r.name === FILE.name && r.size === FILE.size)).toBe(true);
    });

    it("writes no send end without a connected session or an armed file", async () => {
        await feed(connected("aa11"), { type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        journal.armed(FILE);
        await feed({ type: "failed", role: "send", reason: "link" });
        expect(await store.list()).toEqual([]);
    });

    it("keeps a live send session through an arming that only lets new phones in again", async () => {
        journal.armed(FILE);
        await feed(connected("aa11"), { type: "progress", role: "send", done: 4_000, total: FILE.size, link: "wifi" });
        journal.armed(FILE);
        await feed({ type: "cancelled", role: "send", byPeer: true });
        expect((await store.list()).map((r) => [r.outcome, r.reason, r.link])).toEqual([["cancelled", "peer", "wifi"]]);
    });

    it("tells its listeners after each row, and writes nothing without a database", async () => {
        const seen = vi.fn();
        const stop = journal.onRecorded(seen);
        journal.onRecorded(() => { throw new Error("listener"); });
        await feed(offer(), { type: "cancelled", role: "receive", byPeer: true });
        expect(seen).toHaveBeenCalledTimes(1);
        stop();
        await feed(offer({ sessionId: "s2" }), { type: "cancelled", role: "receive", byPeer: true });
        expect(seen).toHaveBeenCalledTimes(1);
        expect(await store.list()).toHaveLength(2);
        const bare = new TransferJournal();
        await bare.handle(offer({ sessionId: "s3" }));
        await bare.handle({ type: "cancelled", role: "receive", byPeer: true });
        expect(await store.list()).toHaveLength(2);
    });

    it("listens to the plugin's transfer events from the app's start", async () => {
        let cb: ((ev: TransferEvent) => void) | null = null;
        const addListener = vi.fn(async (_e: "transfer", fn: (ev: TransferEvent) => void) => {
            cb = fn;
            return { remove: async () => undefined };
        });
        transferJournal.reset();
        await startTransferJournal(db, { addListener });
        expect(addListener).toHaveBeenCalledWith("transfer", expect.any(Function));
        const written = new Promise<void>((resolve) => transferJournal.onRecorded(resolve));
        cb!(offer());
        cb!({ type: "shared", uri: "content://example/1" });
        cb!({ type: "cancelled", role: "receive", byPeer: true });
        await written;
        expect((await store.list()).map((r) => r.outcome)).toEqual(["cancelled"]);
        transferJournal.use(undefined);
        transferJournal.reset();
    });
});
