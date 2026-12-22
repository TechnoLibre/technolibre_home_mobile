import { describe, it, expect } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addMediaLibraryTables } from "../services/migrations/addMediaLibraryTables";
import { MediaLibraryStore, type MediaPosition } from "../services/media/mediaLibraryStore";
import { mirrorPositions, positionWrites } from "../services/media/positionSync";
import type { SavedPosition } from "../plugins/mediaPlayerPlugin";

const A = "0123456789abcdef01234567";
const B = "89abcdef0123456789abcdef";
const ROOT = "saf-4a60582223b3b711";
const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-01T00:00:01.000Z";

const stored = (albumId: string, over: Partial<MediaPosition> = {}): MediaPosition => ({
    albumId,
    rootId: ROOT,
    fileName: "2 b.flac",
    positionMs: 5000,
    updatedAt: T0,
    ...over,
});

const saved = (albumId: string, over: Partial<SavedPosition> = {}): SavedPosition => ({
    albumId,
    rootId: ROOT,
    fileName: "10 a.flac",
    positionMs: 61_000,
    updatedAt: T1,
    ...over,
});

const mapOf = (...rows: MediaPosition[]): ReadonlyMap<string, MediaPosition> =>
    new Map(rows.map((r) => [r.albumId, r]));

async function freshStore(): Promise<MediaLibraryStore> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addMediaLibraryTables(db);
    return new MediaLibraryStore(db);
}

describe("positionWrites", () => {
    it("a native position newer than the stored one wins", () => {
        expect(positionWrites([saved(A)], mapOf(stored(A)))).toEqual({
            set: [{ albumId: A, rootId: ROOT, fileName: "10 a.flac", positionMs: 61_000, updatedAt: T1 }],
            clear: [],
        });
        expect(positionWrites([saved(A)], mapOf())).toEqual({
            set: [{ albumId: A, rootId: ROOT, fileName: "10 a.flac", positionMs: 61_000, updatedAt: T1 }],
            clear: [],
        });
    });

    it("an older or equal native position changes nothing", () => {
        const none = { set: [], clear: [] };
        expect(positionWrites([saved(A, { updatedAt: T0 })], mapOf(stored(A)))).toEqual(none);
        expect(positionWrites([saved(A, { updatedAt: "2025-12-31T23:59:59.999Z" })], mapOf(stored(A)))).toEqual(none);
        expect(positionWrites([saved(A, { fileName: null, updatedAt: T0 })], mapOf(stored(A)))).toEqual(none);
    });

    it("a tombstone clears the stored position", () => {
        expect(positionWrites([saved(A, { fileName: null, positionMs: 0 })], mapOf(stored(A)))).toEqual({
            set: [],
            clear: [A],
        });
        expect(positionWrites([saved(A, { fileName: null, positionMs: 0 })], mapOf())).toEqual({ set: [], clear: [] });
    });
});

describe("mirrorPositions", () => {
    it("mirrorPositions writes through the store", async () => {
        const store = await freshStore();
        await store.setPosition(stored(A));
        await store.setPosition(stored(B));
        const writes = await mirrorPositions(
            [saved(A), saved(B, { fileName: null, positionMs: 0 })],
            store,
        );
        expect(writes).toEqual({ set: [saved(A)], clear: [B] });
        expect(await store.getPosition(A)).toEqual(saved(A));
        expect(await store.getPosition(B)).toBeNull();
    });
});
