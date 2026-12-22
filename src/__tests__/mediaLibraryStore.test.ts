import { describe, it, expect, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addMediaLibraryTables } from "../services/migrations/addMediaLibraryTables";
import {
    MediaAlbum,
    MediaLibraryStore,
    MediaPosition,
    MediaRoot,
    MediaTrack,
} from "../services/media/mediaLibraryStore";

// ── Helpers ──────────────────────────────────────────────────────────────────

async function freshDb(): Promise<DatabaseService> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addMediaLibraryTables(db);
    return db;
}

const root = (over: Partial<MediaRoot> = {}): MediaRoot => ({
    id: "r1",
    kind: "saf",
    uri: "content://com.example.docs/tree/a",
    name: "Music",
    writable: true,
    addedAt: "2026-01-01T00:00:00.000Z",
    scannedAt: null,
    scanError: null,
    ...over,
});

const album = (over: Partial<MediaAlbum> = {}): MediaAlbum => ({
    id: "aaaaaaaaaaaaaaaaaaaaaaaa",
    rootId: "r1",
    relPath: "Example Artist/Disc 2",
    name: "Disc 2",
    trackCount: 2,
    audioCount: 2,
    videoCount: 0,
    durationMs: 120_000,
    artist: "Example Artist",
    coverUri: null,
    signature: "sig-1",
    searchText: "disc 2 example artist",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
});

const track = (over: Partial<MediaTrack> = {}): MediaTrack => ({
    albumId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    fileName: "1 a.flac",
    rootId: "r1",
    uri: "content://com.example.docs/tree/a/document/1",
    kind: "audio",
    mime: "audio/flac",
    size: 1_000,
    lastModified: 1_700_000_000_000,
    durationMs: 60_000,
    title: "A",
    artist: "Example Artist",
    album: "Disc 2",
    tags: "done",
    ...over,
});

const position = (over: Partial<MediaPosition> = {}): MediaPosition => ({
    albumId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    rootId: "r1",
    fileName: "2 b.flac",
    positionMs: 61_000,
    updatedAt: "2026-01-03T00:00:00.000Z",
    ...over,
});

const columnsOf = async (db: DatabaseService, table: string): Promise<string[]> =>
    (await db.getTableColumns(table)).map((c) => c.name);

// ── Tests ────────────────────────────────────────────────────────────────────

describe("MediaLibraryStore", () => {
    it("creates the four tables with their columns", async () => {
        const db = await freshDb();
        expect(await columnsOf(db, "media_roots")).toEqual(
            ["id", "kind", "uri", "name", "writable", "added_at", "scanned_at", "scan_error"]);
        expect(await columnsOf(db, "media_albums")).toEqual(
            ["id", "root_id", "rel_path", "name", "track_count", "audio_count", "video_count", "duration_ms",
                "artist", "cover_uri", "signature", "search_text", "updated_at"]);
        expect(await columnsOf(db, "media_tracks")).toEqual(
            ["album_id", "file_name", "root_id", "uri", "kind", "mime", "size", "last_modified", "duration_ms",
                "title", "artist", "album", "tags"]);
        expect(await columnsOf(db, "media_positions")).toEqual(
            ["album_id", "root_id", "file_name", "position_ms", "updated_at"]);
    });

    it("a root round-trips with its booleans and nulls", async () => {
        const store = new MediaLibraryStore(await freshDb());
        const r = root({ writable: true, scannedAt: null, scanError: null });
        await store.putRoot(r);
        expect(await store.getRoot("r1")).toEqual(r);
        expect(await store.findRootByUri(r.uri)).toEqual(r);
        expect(await store.listRoots()).toEqual([r]);
        await store.putRoot(root({ id: "r0", uri: "content://com.example.docs/tree/b", writable: false }));
        expect((await store.getRoot("r0"))?.writable).toBe(false);
        await store.setRootScan("r1", "2026-01-02T00:00:00.000Z", "denied");
        const scanned = await store.getRoot("r1");
        expect(scanned?.scannedAt).toBe("2026-01-02T00:00:00.000Z");
        expect(scanned?.scanError).toBe("denied");
        expect(await store.getRoot("missing")).toBeNull();
        expect(await store.findRootByUri("content://com.example.docs/tree/none")).toBeNull();
    });

    it("listRoots sorts by addedAt, then id", async () => {
        const store = new MediaLibraryStore(await freshDb());
        await store.putRoot(root({ id: "r2", addedAt: "2026-01-02T00:00:00.000Z" }));
        await store.putRoot(root({ id: "r1", addedAt: "2026-01-02T00:00:00.000Z" }));
        await store.putRoot(root({ id: "r3", addedAt: "2026-01-01T00:00:00.000Z" }));
        expect((await store.listRoots()).map((r) => r.id)).toEqual(["r3", "r1", "r2"]);
    });

    it("safRootUris lists the SAF roots only", async () => {
        const store = new MediaLibraryStore(await freshDb());
        await store.putRoot(root({ id: "r1", kind: "saf", uri: "content://com.example.docs/tree/a" }));
        await store.putRoot(root({ id: "phone", kind: "mediastore", uri: "mediastore:external" }));
        expect(await store.safRootUris()).toEqual(["content://com.example.docs/tree/a"]);
    });

    it("safRootUris rejects when the table is missing", async () => {
        SecureStoragePlugin._store.clear();
        const db = new DatabaseService();
        await db.initialize();
        const store = new MediaLibraryStore(db);
        await expect(store.safRootUris()).rejects.toThrow(/media_roots/);
    });

    it("replaceRootIndex replaces that root's rows only, in one transaction", async () => {
        const db = await freshDb();
        const store = new MediaLibraryStore(db);
        const a1 = album({ id: "a1".padEnd(24, "0"), rootId: "r1" });
        const a2 = album({ id: "a2".padEnd(24, "0"), rootId: "r2" });
        const t1 = track({ albumId: a1.id, rootId: "r1" });
        const t2 = track({ albumId: a2.id, rootId: "r2" });
        await store.replaceRootIndex("r1", [a1], [t1]);
        await store.replaceRootIndex("r2", [a2], [t2]);

        const a1b = album({ id: "a1b".padEnd(24, "0"), rootId: "r1", name: "Disc 3", relPath: "Disc 3" });
        const t1b = track({ albumId: a1b.id, rootId: "r1", fileName: "3 c.flac" });
        const set = vi.spyOn(db, "rawRunSet");
        await store.replaceRootIndex("r1", [a1b], [t1b]);
        expect(set).toHaveBeenCalledTimes(1);
        const statements = set.mock.calls[0][0].map((s) => s.statement);
        expect(statements[0].startsWith("DELETE FROM media_tracks WHERE root_id = ?")).toBe(true);
        expect(statements[1].startsWith("DELETE FROM media_albums WHERE root_id = ?")).toBe(true);
        expect(await store.rootAlbums("r1")).toEqual([a1b]);
        expect(await store.rootTracks("r1")).toEqual([t1b]);
        expect(await store.getAlbum(a1.id)).toBeNull();
        expect(await store.getAlbum(a1b.id)).toEqual(a1b);
        expect(await store.rootAlbums("r2")).toEqual([a2]);
        expect(await store.rootTracks("r2")).toEqual([t2]);
    });

    it("putTracks and putAlbums replace rows by key", async () => {
        const store = new MediaLibraryStore(await freshDb());
        const a = album();
        await store.replaceRootIndex("r1", [a], [track()]);
        await store.putTracks([track({ durationMs: 5, tags: "failed", title: null })]);
        await store.putAlbums([album({ durationMs: 7, coverUri: "file:///covers/a.jpg" })]);
        expect(await store.listTracks(a.id)).toEqual([track({ durationMs: 5, tags: "failed", title: null })]);
        expect(await store.getAlbum(a.id)).toEqual(album({ durationMs: 7, coverUri: "file:///covers/a.jpg" }));
    });

    it("listTracks sorts in file order", async () => {
        const store = new MediaLibraryStore(await freshDb());
        const names = ["10 a.flac", "2 b.flac", "Intro.mp3"];
        await store.replaceRootIndex("r1", [album()], names.map((fileName) => track({ fileName })));
        expect((await store.listTracks(album().id)).map((t) => t.fileName))
            .toEqual(["2 b.flac", "10 a.flac", "Intro.mp3"]);
    });

    it("listAlbums sorts by name, then path", async () => {
        const store = new MediaLibraryStore(await freshDb());
        await store.replaceRootIndex("r1", [
            album({ id: "a".repeat(24), name: "Disc 10", relPath: "Disc 10" }),
            album({ id: "b".repeat(24), name: "Disc 2", relPath: "B/Disc 2" }),
            album({ id: "c".repeat(24), name: "Disc 2", relPath: "A/Disc 2" }),
        ], []);
        expect((await store.listAlbums()).map((a) => a.relPath)).toEqual(["A/Disc 2", "B/Disc 2", "Disc 10"]);
    });

    it("a position is set, replaced, kept by a rescan and cleared", async () => {
        const store = new MediaLibraryStore(await freshDb());
        const p = position();
        await store.setPosition(p);
        expect(await store.getPosition(p.albumId)).toEqual(p);
        await store.setPosition(position({ positionMs: 5_000 }));
        expect(await store.getPosition(p.albumId)).toEqual(position({ positionMs: 5_000 }));
        await store.replaceRootIndex("r1", [], []);
        expect(await store.getPosition(p.albumId)).toEqual(position({ positionMs: 5_000 }));
        await store.clearPosition(p.albumId);
        expect(await store.getPosition(p.albumId)).toBeNull();
    });

    it("deleteRoot removes the root, its albums, tracks and positions, nothing of another root", async () => {
        const store = new MediaLibraryStore(await freshDb());
        const r1Album = album({ id: "1".repeat(24), rootId: "r1" });
        const r2Album = album({ id: "2".repeat(24), rootId: "r2" });
        const r2Track = track({ albumId: r2Album.id, rootId: "r2" });
        const r2Position = position({ albumId: r2Album.id, rootId: "r2" });
        await store.putRoot(root({ id: "r1" }));
        await store.putRoot(root({ id: "r2", uri: "content://com.example.docs/tree/b" }));
        await store.replaceRootIndex("r1", [r1Album], [track({ albumId: r1Album.id, rootId: "r1" })]);
        await store.replaceRootIndex("r2", [r2Album], [r2Track]);
        await store.setPosition(position({ albumId: r1Album.id, rootId: "r1" }));
        await store.setPosition(r2Position);

        await store.deleteRoot("r1");
        expect(await store.getRoot("r1")).toBeNull();
        expect(await store.rootAlbums("r1")).toEqual([]);
        expect(await store.rootTracks("r1")).toEqual([]);
        expect(await store.getPosition(r1Album.id)).toBeNull();
        expect(await store.getRoot("r2")).not.toBeNull();
        expect(await store.rootAlbums("r2")).toEqual([r2Album]);
        expect(await store.rootTracks("r2")).toEqual([r2Track]);
        expect(await store.getPosition(r2Album.id)).toEqual(r2Position);
    });
});
