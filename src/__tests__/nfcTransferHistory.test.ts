import { beforeEach, describe, expect, it, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { GalleryService } from "../services/galleryService";
import { APP_MIGRATIONS } from "../services/migrations";
import { addNfcTransferHistoryTable } from "../services/migrations/addNfcTransferHistoryTable";
import { addReceivedToGallery, type GalleryDeps } from "../services/nfcTransfer/receivedToGallery";
import {
    HISTORY_NAME_MAX,
    TRANSFER_HISTORY_MAX,
    TransferHistoryStore,
    historyName,
    recordTransfer,
    type NewTransferHistoryEntry,
    type TransferHistoryEntry,
} from "../services/nfcTransfer/transferHistory";
import type { Note, NoteEntry, NoteEntryPhotoParams } from "../models/note";

/** seconds after 2026-01-01 UTC. */
const at = (s: number) => new Date(Date.UTC(2026, 0, 1) + s * 1000);

const PHOTO: NewTransferHistoryEntry = {
    direction: "received", name: "Photo Exemple.jpg", mime: "image/jpeg", size: 120_000, link: "nfc",
    outcome: "done", reason: null, uri: "content://media/external_primary/images/media/41",
};

async function freshDb(withTable = true): Promise<DatabaseService> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    if (withTable) await addNfcTransferHistoryTable(db);
    return db;
}

describe("nfc_transfer_history", () => {
    let db: DatabaseService;
    let store: TransferHistoryStore;

    beforeEach(async () => {
        db = await freshDb();
        store = new TransferHistoryStore(db);
    });

    it("reads back every field it wrote, newest first", async () => {
        const a = await store.add(PHOTO, at(1));
        const b = await store.add({ ...PHOTO, direction: "sent", name: "Chanson.mp3", mime: "audio/mpeg", link: "wifi",
            outcome: "failed", reason: "link", uri: null }, at(2));
        const rows = await store.list();
        expect(rows.map((r) => r.id)).toEqual([b!.id, a!.id]);
        expect(rows[1]).toEqual({ ...PHOTO, id: a!.id, at: at(1).toISOString(), galleryNoteId: null });
        expect(rows[0]).toMatchObject({ direction: "sent", link: "wifi", outcome: "failed", reason: "link", uri: null });
    });

    it("keeps the 200 newest rows, never the one just written dropped", async () => {
        expect(TRANSFER_HISTORY_MAX).toBe(200);
        const ids: string[] = [];
        for (let i = 0; i <= TRANSFER_HISTORY_MAX; i++) ids.push((await store.add(PHOTO, at(i)))!.id);
        const rows = await store.list();
        expect(rows).toHaveLength(TRANSFER_HISTORY_MAX);
        expect(rows.map((r) => r.id)).not.toContain(ids[0]);
        expect(rows[0].id).toBe(ids[TRANSFER_HISTORY_MAX]);
        // A row written with an older clock is still kept at its write.
        const late = await store.add(PHOTO, at(-10));
        expect((await store.list()).map((r) => r.id)).toContain(late!.id);
        expect(await store.list()).toHaveLength(TRANSFER_HISTORY_MAX);
    });

    it("deletes one row, then every row, and records a gallery note", async () => {
        const a = (await store.add(PHOTO, at(1)))!;
        const b = (await store.add(PHOTO, at(2)))!;
        await store.setGalleryNote(a.id, "note-1");
        expect((await store.list()).find((r) => r.id === a.id)!.galleryNoteId).toBe("note-1");
        await store.remove(b.id);
        expect((await store.list()).map((r) => r.id)).toEqual([a.id]);
        await store.clear();
        expect(await store.list()).toEqual([]);
    });

    it("cleans and bounds the name", () => {
        expect(historyName("  Photo\u0000\nExemple\t.jpg  ")).toBe("Photo Exemple .jpg");
        expect(historyName("\u0007\u0008")).toBe("?");
        expect([...historyName("é".repeat(300))]).toHaveLength(HISTORY_NAME_MAX);
    });

    it("writes and reads nothing before the migration", async () => {
        const bare = new TransferHistoryStore(await freshDb(false));
        expect(await bare.add(PHOTO)).toBeNull();
        expect(await bare.list()).toEqual([]);
        await bare.clear();
        await recordTransfer(undefined, PHOTO);
    });

    it("leaves out a row whose direction or outcome is unknown", async () => {
        await db.rawRun(
            "INSERT INTO nfc_transfer_history (id, at, direction, name, mime, size, link, outcome, reason, uri, gallery_note_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ["x", at(1).toISOString(), "elsewhere", "n", "image/png", 1, "nfc", "done", null, null, null],
        );
        expect(await store.list()).toEqual([]);
    });
});

describe("2026122502 NFC transfer history", () => {
    it("is the last migration, above every other, and runs twice without loss", async () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        expect(versions[versions.length - 1]).toBe(2026122502);
        expect(versions.indexOf(2026122502)).toBeGreaterThan(versions.indexOf(2026122203));
        expect(new Set(versions).size).toBe(versions.length);
        expect([...versions].sort((a, b) => a - b)).toEqual(versions);
        const migration = APP_MIGRATIONS.find((m) => m.version === 2026122502)!;
        expect(migration.description).toBe("Transfert NFC : historique des fichiers reçus et envoyés");
        expect(migration.run).toBe(addNfcTransferHistoryTable);
        const db = await freshDb(false);
        await migration.run(db);
        const row = await new TransferHistoryStore(db).add(PHOTO);
        await migration.run(db);
        expect((await new TransferHistoryStore(db).list()).map((r) => r.id)).toEqual([row!.id]);
        const cols = (await db.rawQuery("PRAGMA table_info(nfc_transfer_history)")).map((c: { name: string }) => c.name);
        expect(cols).toEqual(["id", "at", "direction", "name", "mime", "size", "link", "outcome", "reason", "uri", "gallery_note_id"]);
    });
});

describe("Ajouter à la galerie ERPLibre", () => {
    let ids: number;
    let added: Note[];
    let deps: GalleryDeps;
    let copyIn: ReturnType<typeof vi.fn<GalleryDeps["copyIn"]>>;
    let setGalleryNote: ReturnType<typeof vi.fn<GalleryDeps["history"]["setGalleryNote"]>>;
    let reloaded: ReturnType<typeof vi.fn<() => void>>;
    const ROW: TransferHistoryEntry = { ...PHOTO, id: "h1", at: at(1).toISOString(), galleryNoteId: null };

    beforeEach(() => {
        ids = 0;
        added = [];
        copyIn = vi.fn<GalleryDeps["copyIn"]>(async (o) => ({ uri: "file:///storage/app/files/" + o.to, bytes: 120_000 }));
        setGalleryNote = vi.fn<GalleryDeps["history"]["setGalleryNote"]>(async () => undefined);
        reloaded = vi.fn<() => void>();
        deps = {
            newId: () => `id-${++ids}`,
            newNote: (id) => ({ id, title: "", done: false, archived: false, pinned: false, tags: [], entries: [] }),
            newPhotoEntry: (): NoteEntry => ({ id: `id-${++ids}`, type: "photo", params: { path: "", source: "gallery" } }),
            copyIn,
            addNote: async (note) => { added.push(note); },
            reloaded,
            title: (name) => `Reçu par NFC — ${name}`,
            history: { setGalleryNote },
            now: () => at(5),
        };
    });

    it("makes a note holding a copy of the picture, as a picked one is stored", async () => {
        const noteId = await addReceivedToGallery(ROW, deps);
        expect(added).toHaveLength(1);
        const note = added[0];
        expect(note.id).toBe(noteId);
        expect(note.title).toBe("Reçu par NFC — Photo Exemple.jpg");
        expect(note.date).toBe(at(5).toISOString());
        expect(copyIn).toHaveBeenCalledWith({ id: "nfc-gallery-h1", path: ROW.uri, to: `notes/${noteId}/id-2-Photo Exemple.jpg` });
        expect(note.entries).toHaveLength(1);
        expect(note.entries[0].type).toBe("photo");
        const params = note.entries[0].params as NoteEntryPhotoParams;
        expect(params).toMatchObject({
            path: `file:///storage/app/files/notes/${noteId}/id-2-Photo Exemple.jpg`, linked: false, source: "gallery",
            originalUri: ROW.uri, name: "Photo Exemple.jpg", mimeType: "image/jpeg", copiedAt: at(5).toISOString(),
        });
        expect(setGalleryNote).toHaveBeenCalledWith("h1", noteId);
        expect(reloaded).toHaveBeenCalledTimes(1);
    });

    it("shows in the ERPLibre gallery", async () => {
        const db = await freshDb();
        await addReceivedToGallery(ROW, { ...deps, addNote: (note) => db.addNote(note) });
        const images = await new GalleryService(db).getAllImages();
        expect(images).toHaveLength(1);
        expect(images[0].noteTitle).toBe("Reçu par NFC — Photo Exemple.jpg");
        expect(images[0].path).toMatch(/^file:\/\/\/storage\/app\/files\/notes\//);
    });

    it("refuses a song, a file sent or failed, and stores nothing when the copy fails", async () => {
        for (const row of [
            { ...ROW, mime: "audio/mpeg" }, { ...ROW, direction: "sent" as const }, { ...ROW, outcome: "failed" as const },
            { ...ROW, uri: null },
        ]) {
            await expect(addReceivedToGallery(row, deps)).rejects.toThrow();
        }
        copyIn.mockRejectedValueOnce(new Error("gone"));
        await expect(addReceivedToGallery(ROW, deps)).rejects.toThrow("gone");
        expect(added).toEqual([]);
        expect(setGalleryNote).not.toHaveBeenCalled();
        expect(reloaded).not.toHaveBeenCalled();
    });
});
