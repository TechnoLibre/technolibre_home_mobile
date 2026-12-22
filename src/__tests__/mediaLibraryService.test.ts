import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginListenerHandle } from "@capacitor/core";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addMediaLibraryTables } from "../services/migrations/addMediaLibraryTables";
import { MediaLibraryStore, MediaRoot } from "../services/media/mediaLibraryStore";
import { PHONE_ROOT_ID, albumIdOf } from "../services/media/mediaIds";
import {
    MEDIA_RESCAN_AFTER_MS,
    MediaLibraryService,
    ScanState,
    scanErrorOf,
} from "../services/media/mediaLibraryService";
import { accessRefusal, anyGranted, kindRefusal } from "../plugins/mediaLibraryPlugin";
import type {
    MediaAccessStates,
    MediaLibraryPluginApi,
    PickedRoot,
    ScanProgress,
    ScanResult,
    ScannedFile,
    ScannedFolder,
    ScanSource,
    TrackTags,
} from "../plugins/mediaLibraryPlugin";

// ── Helpers ──────────────────────────────────────────────────────────────────

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const URI_A = "content://com.example.docs/tree/primary%3AMusic%2FA";
const URI_B = "content://com.example.docs/tree/primary%3AMusic%2FB";

async function freshDb(): Promise<DatabaseService> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addMediaLibraryTables(db);
    return db;
}

interface Deferred<T> {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const file = (name: string, over: Partial<ScannedFile> = {}): ScannedFile => ({
    name,
    uri: "doc:" + name,
    kind: "audio",
    mime: "audio/flac",
    size: 10,
    lastModified: 1,
    tags: null,
    ...over,
});

const folder = (relPath: string, files: ScannedFile[], over: Partial<ScannedFolder> = {}): ScannedFolder => ({
    relPath,
    name: relPath === "" ? "" : relPath.slice(relPath.lastIndexOf("/") + 1),
    files,
    coverUri: null,
    coverModified: null,
    ...over,
});

/** A scan of R: "01 Intro.mp3" at the root, "10 a.flac" and "2 b.flac" in "Disc 2". */
const twoAlbums = (): ScanResult => ({
    folders: [folder("", [file("01 Intro.mp3")]), folder("Disc 2", [file("10 a.flac"), file("2 b.flac")])],
    skipped: 0,
});

const root = (over: Partial<MediaRoot> = {}): MediaRoot => ({
    id: "saf-000000000000000a",
    kind: "saf",
    uri: URI_A,
    name: "R",
    writable: true,
    addedAt: new Date(T0).toISOString(),
    scannedAt: null,
    scanError: null,
    ...over,
});

/** The key of fakePlugin's scans for the phone source, which has no tree URI. */
const PHONE_SCAN = "mediastore";

/** What a scan of a uri answers: a result or a rejection. The last step of a queue repeats. */
type ScanStep = { result: ScanResult } | { error: unknown };

function fakePlugin() {
    const scans = new Map<string, ScanStep[]>();
    const unreadable = new Set<string>();
    const keeps: string[][] = [];
    const listeners: ((p: ScanProgress) => void)[] = [];
    const api = {
        pickRoot: vi.fn(async (): Promise<{ root: PickedRoot | null }> => ({ root: null })),
        releaseRoot: vi.fn(async (o: { uri: string }): Promise<void> => {
            expect(o.uri).toBeTruthy();
        }),
        mediaAccess: vi.fn(async (): Promise<MediaAccessStates> => ({ audio: "prompt", video: "prompt" })),
        requestMediaAccess: vi.fn(async (): Promise<MediaAccessStates> => ({ audio: "denied", video: "denied" })),
        scan: vi.fn(async (o: ScanSource): Promise<ScanResult> => {
            const queue = scans.get(o.source === "saf" ? o.uri : PHONE_SCAN) ?? [];
            const step = queue.length > 1 ? queue.shift() : queue[0];
            if (!step) return { folders: [], skipped: 0 };
            if ("error" in step) throw step.error;
            return step.result;
        }),
        cancelScan: vi.fn(async (o: { scanId: string }): Promise<void> => {
            expect(o.scanId).toBeTruthy();
        }),
        readTags: vi.fn(async (o: { uris: string[] }): Promise<{ tags: TrackTags[] }> => ({
            tags: o.uris.map((uri) => unreadable.has(uri)
                ? { uri, ok: false, durationMs: null, title: null, artist: null, album: null }
                : { uri, ok: true, durationMs: 1000, title: "Title of " + uri, artist: "Example Artist", album: null }),
        })),
        makeCover: vi.fn(async (o: { albumId: string; coverUri: string | null; trackUris: string[] }): Promise<{ uri: string | null }> =>
            ({ uri: `file:///ext/media_covers/${o.albumId}.jpg` })),
        deleteCovers: vi.fn(async (o: { keep: string[] }): Promise<{ deleted: number }> => {
            keeps.push([...o.keep].sort());
            return { deleted: 0 };
        }),
        addListener: vi.fn(async (_event: "scanProgress", fn: (p: ScanProgress) => void): Promise<PluginListenerHandle> => {
            listeners.push(fn);
            return { remove: async () => undefined };
        }),
    };
    const plugin: MediaLibraryPluginApi = api;
    return { api, plugin, scans, unreadable, keeps, listeners };
}

async function setup(roots: MediaRoot[] = [root()]) {
    const db = await freshDb();
    const store = new MediaLibraryStore(db);
    for (const r of roots) await store.putRoot(r);
    const fake = fakePlugin();
    const clock = { ms: T0 };
    const service = new MediaLibraryService(store, fake.plugin, () => new Date(clock.ms));
    return { db, store, fake, clock, service };
}

/** Lets a run started in the background (addRoot) end: its last call is deleteCovers. */
async function runEnded(fake: ReturnType<typeof fakePlugin>, calls: number): Promise<void> {
    await vi.waitFor(() => expect(fake.api.deleteCovers).toHaveBeenCalledTimes(calls));
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("scanErrorOf", () => {
    it("keeps denied and gone, reads anything else as failed", () => {
        expect(scanErrorOf({ code: "denied" })).toBe("denied");
        expect(scanErrorOf({ code: "gone" })).toBe("gone");
        expect(scanErrorOf({ code: "uri_not_allowed" })).toBe("denied");
        expect(scanErrorOf({ code: "cancelled" })).toBe("failed");
        expect(scanErrorOf(new Error("boom"))).toBe("failed");
        expect(scanErrorOf(null)).toBe("failed");
    });
});

describe("MediaLibraryService", () => {
    it("indexes a root: one album per folder holding media, tracks in file order", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        const summary = await service.rescanAll();
        expect(summary).toEqual({ roots: 1, albums: 2, failed: [] });
        expect((await store.listAlbums()).map((a) => a.name)).toEqual(["Disc 2", "R"]);
        const disc2 = await albumIdOf(root().id, "Disc 2");
        expect((await store.listTracks(disc2)).map((t) => t.fileName)).toEqual(["2 b.flac", "10 a.flac"]);
        expect(fake.api.scan).toHaveBeenCalledWith(expect.objectContaining({ source: "saf", uri: URI_A }));
        const r = await store.getRoot(root().id);
        expect(r?.scannedAt).toBe(new Date(T0).toISOString());
        expect(r?.scanError).toBeNull();
    });

    it("reads the tags of new files once, in batches of 16, then keeps them", async () => {
        const { store, fake, service } = await setup();
        const files = Array.from({ length: 20 }, (_, i) => file(`${i + 1}.flac`));
        fake.scans.set(URI_A, [{ result: { folders: [folder("", files)], skipped: 0 } }]);
        await service.rescanAll();
        expect(fake.api.readTags.mock.calls.map((c) => c[0].uris.length)).toEqual([16, 4]);
        const id = await albumIdOf(root().id, "");
        const tracks = await store.listTracks(id);
        expect(tracks.every((t) => t.tags === "done")).toBe(true);
        expect(tracks[0].title).toBe("Title of doc:1.flac");
        expect((await store.getAlbum(id))?.artist).toBe("Example Artist");
        expect((await store.getAlbum(id))?.durationMs).toBe(20_000);

        await service.rescanAll();
        expect(fake.api.readTags).toHaveBeenCalledTimes(2);

        const touched = files.map((f, i) => (i === 4 ? { ...f, lastModified: 2 } : f));
        fake.scans.set(URI_A, [{ result: { folders: [folder("", touched)], skipped: 0 } }]);
        await service.rescanAll();
        expect(fake.api.readTags).toHaveBeenCalledTimes(3);
        expect(fake.api.readTags.mock.calls[2][0].uris).toEqual(["doc:5.flac"]);
    });

    it("a file whose tags cannot be read is failed, the others are read", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        fake.unreadable.add("doc:2 b.flac");
        await service.rescanAll();
        const tracks = await store.listTracks(await albumIdOf(root().id, "Disc 2"));
        expect(tracks.map((t) => t.tags)).toEqual(["failed", "done"]);
    });

    it("a rejected batch of tags leaves its files pending", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        fake.api.readTags.mockRejectedValueOnce(new Error("x"));
        await service.rescanAll();
        const tracks = await store.rootTracks(root().id);
        expect(tracks.every((t) => t.tags === "pending")).toBe(true);
    });

    it("a denied root keeps its albums and says denied", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }, { error: { code: "denied" } }]);
        await service.rescanAll();
        const albums = (await store.listAlbums()).map((a) => a.id);
        const tracks = await store.rootTracks(root().id);
        const summary = await service.rescanAll();
        expect((await store.listAlbums()).map((a) => a.id)).toEqual(albums);
        expect(await store.rootTracks(root().id)).toEqual(tracks);
        expect((await store.getRoot(root().id))?.scanError).toBe("denied");
        expect(summary.failed).toEqual([{ rootId: root().id, error: "denied" }]);
    });

    it("a gone root keeps its albums and says gone", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }, { error: { code: "gone" } }]);
        await service.rescanAll();
        const albums = await store.listAlbums();
        const summary = await service.rescanAll();
        expect(await store.listAlbums()).toEqual(albums);
        expect((await store.getRoot(root().id))?.scanError).toBe("gone");
        expect(summary.failed).toEqual([{ rootId: root().id, error: "gone" }]);
    });

    it("an unknown failure reads as failed", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ error: new Error("boom") }]);
        const summary = await service.rescanAll();
        expect((await store.getRoot(root().id))?.scanError).toBe("failed");
        expect(summary).toEqual({ roots: 1, albums: 0, failed: [{ rootId: root().id, error: "failed" }] });
    });

    it("deleteCovers keeps the covers of a failed root's albums", async () => {
        const rootB = root({ id: "saf-000000000000000b", uri: URI_B, name: "B", addedAt: new Date(T0 + 1).toISOString() });
        const { fake, service } = await setup([root(), rootB]);
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        fake.scans.set(URI_B, [{ result: { folders: [folder("Live", [file("1.mp3", { uri: "doc:b1" })])], skipped: 0 } }, { error: { code: "denied" } }]);
        await service.rescanAll();
        await service.rescanAll();
        const expected = [
            await albumIdOf(root().id, ""),
            await albumIdOf(root().id, "Disc 2"),
            await albumIdOf(rootB.id, "Live"),
        ].sort();
        expect(fake.keeps[fake.keeps.length - 1]).toEqual(expected);
    });

    it("calls during a run share one queued follow-up run", async () => {
        const { fake, service } = await setup();
        const first = deferred<ScanResult>();
        fake.api.scan.mockImplementationOnce(() => first.promise);
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        const running = service.rescanAll();
        const later = [service.rescanAll(), service.rescanAll(), service.rescanAll()];
        await vi.waitFor(() => expect(fake.api.scan).toHaveBeenCalledTimes(1));
        first.resolve(twoAlbums());
        const [a, b, c] = await Promise.all(later);
        await running;
        expect(fake.api.scan).toHaveBeenCalledTimes(2);
        expect(b).toBe(a);
        expect(c).toBe(a);
    });

    it("a root removed while its scan runs leaves no album", async () => {
        const { store, fake, service } = await setup();
        const scan = deferred<ScanResult>();
        fake.api.scan.mockImplementationOnce(() => scan.promise);
        const run = service.rescanAll();
        await vi.waitFor(() => expect(fake.api.scan).toHaveBeenCalledTimes(1));
        const scanId = fake.api.scan.mock.calls[0][0].scanId;
        await service.removeRoot(root().id);
        expect(fake.api.cancelScan).toHaveBeenCalledWith({ scanId });
        expect(fake.api.releaseRoot).toHaveBeenCalledWith({ uri: URI_A });
        scan.resolve(twoAlbums());
        const summary = await run;
        expect(summary.failed).toEqual([]);
        expect(await store.listAlbums()).toEqual([]);
        expect(await store.rootTracks(root().id)).toEqual([]);
        expect(await store.getRoot(root().id)).toBeNull();
        expect(fake.api.readTags).not.toHaveBeenCalled();
        expect(fake.api.makeCover).not.toHaveBeenCalled();
    });

    it.each(["tags", "covers"] as const)("a root removed while its %s are read leaves no album", async (phase) => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: {
            folders: [folder("Disc 2", [file("10 a.flac"), file("2 b.flac")], { coverUri: "doc:cover", coverModified: 5 })],
            skipped: 0,
        } }]);
        const gate = deferred<void>();
        if (phase === "tags") {
            fake.api.readTags.mockImplementationOnce(async (o) => {
                await gate.promise;
                return { tags: o.uris.map((uri) => ({ uri, ok: true, durationMs: 1, title: "t", artist: null, album: null })) };
            });
        } else {
            fake.api.makeCover.mockImplementationOnce(async (o) => {
                await gate.promise;
                return { uri: `file:///ext/media_covers/${o.albumId}.jpg` };
            });
        }
        const putTracks = vi.spyOn(store, "putTracks");
        const putAlbums = vi.spyOn(store, "putAlbums");
        const deleteRoot = vi.spyOn(store, "deleteRoot");
        const run = service.rescanAll();
        const waited = phase === "tags" ? fake.api.readTags : fake.api.makeCover;
        await vi.waitFor(() => expect(waited).toHaveBeenCalledTimes(1));
        await service.removeRoot(root().id);
        expect(deleteRoot).toHaveBeenCalledTimes(1);
        gate.resolve();
        await run;
        expect(await store.listAlbums()).toEqual([]);
        expect(await store.rootTracks(root().id)).toEqual([]);
        expect(await store.getRoot(root().id)).toBeNull();
        const deletedAt = deleteRoot.mock.invocationCallOrder[0];
        expect(putTracks.mock.invocationCallOrder.filter((o) => o > deletedAt)).toEqual([]);
        expect(putAlbums.mock.invocationCallOrder.filter((o) => o > deletedAt)).toEqual([]);
    });

    it("removeRoot deletes only once the write in flight has ended", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        const gate = deferred<void>();
        const replace = vi.spyOn(store, "replaceRootIndex").mockImplementationOnce(async (...args) => {
            await gate.promise;
            return MediaLibraryStore.prototype.replaceRootIndex.apply(store, args);
        });
        const deleteRoot = vi.spyOn(store, "deleteRoot");
        const run = service.rescanAll();
        await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
        const removal = service.removeRoot(root().id);
        await new Promise((r) => setTimeout(r, 10));
        expect(deleteRoot).not.toHaveBeenCalled();
        gate.resolve();
        await removal;
        await run;
        expect(deleteRoot).toHaveBeenCalledTimes(1);
        expect(await store.listAlbums()).toEqual([]);
        expect(await store.rootTracks(root().id)).toEqual([]);
        expect(fake.api.readTags).not.toHaveBeenCalled();
    });

    it("a removed root's scan writes nothing in the follow-up run either", async () => {
        const { store, fake, service } = await setup();
        const scan = deferred<ScanResult>();
        fake.api.scan.mockImplementationOnce(() => scan.promise);
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        const run = service.rescanAll();
        const followUp = service.rescanAll();
        await vi.waitFor(() => expect(fake.api.scan).toHaveBeenCalledTimes(1));
        const release = deferred<void>();
        fake.api.releaseRoot.mockImplementationOnce(() => release.promise);
        const tags = deferred<void>();
        fake.api.readTags.mockImplementationOnce(async (o) => {
            await tags.promise;
            return { tags: o.uris.map((uri) => ({ uri, ok: true, durationMs: 1, title: "t", artist: null, album: null })) };
        });
        const removal = service.removeRoot(root().id);
        scan.resolve(twoAlbums());
        await run;
        // The follow-up starts while the removal still waits on the grant,
        // so the root is still stored; then the delete lands, then the tags.
        await new Promise((r) => setTimeout(r, 10));
        expect(await store.getRoot(root().id)).not.toBeNull();
        release.resolve();
        await removal;
        tags.resolve();
        await followUp;
        expect(await store.listAlbums()).toEqual([]);
        expect(await store.rootTracks(root().id)).toEqual([]);
        expect(await store.listRoots()).toEqual([]);
    });

    it("an unchanged rescan writes nothing", async () => {
        const { db, store, fake, service, clock } = await setup();
        fake.scans.set(URI_A, [{ result: {
            folders: [folder("", [file("1.mp3")], { coverUri: "doc:cover", coverModified: 5 }), folder("Disc 2", [file("2 b.flac")])],
            skipped: 0,
        } }]);
        await service.rescanAll();
        const rawRunSet = vi.spyOn(db, "rawRunSet");
        const replace = vi.spyOn(store, "replaceRootIndex");
        clock.ms = T0 + 60_000;
        await service.rescanAll();
        expect(rawRunSet).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();
        expect((await store.getRoot(root().id))?.scannedAt).toBe(new Date(T0 + 60_000).toISOString());

        fake.scans.set(URI_A, [{ result: {
            folders: [folder("", [file("1.mp3", { lastModified: 2 })], { coverUri: "doc:cover", coverModified: 5 }), folder("Disc 2", [file("2 b.flac")])],
            skipped: 0,
        } }]);
        await service.rescanAll();
        expect(replace).toHaveBeenCalledTimes(1);
        expect(replace.mock.calls[0][0]).toBe(root().id);
    });

    it("a rescan keeps the album id, so its position survives", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        await service.rescanAll();
        const albumId = await albumIdOf(root().id, "Disc 2");
        const position = { albumId, rootId: root().id, fileName: "2 b.flac", positionMs: 61_000, updatedAt: "2026-01-03T00:00:00.000Z" };
        await store.setPosition(position);
        fake.scans.set(URI_A, [{ result: {
            folders: [folder("", [file("01 Intro.mp3")]), folder("Disc 2", [file("10 a.flac"), file("2 b.flac"), file("3 c.flac")])],
            skipped: 0,
        } }]);
        await service.rescanAll();
        expect((await store.listTracks(albumId)).map((t) => t.fileName)).toEqual(["2 b.flac", "3 c.flac", "10 a.flac"]);
        expect(await store.getPosition(albumId)).toEqual(position);
    });

    it("a removed root takes its albums, tracks and positions, and gives its grant back", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        await service.rescanAll();
        const albumId = await albumIdOf(root().id, "Disc 2");
        await store.setPosition({ albumId, rootId: root().id, fileName: "2 b.flac", positionMs: 1, updatedAt: "2026-01-03T00:00:00.000Z" });
        await service.removeRoot(root().id);
        expect(fake.api.releaseRoot).toHaveBeenCalledWith({ uri: URI_A });
        expect(await store.listRoots()).toEqual([]);
        expect(await store.listAlbums()).toEqual([]);
        expect(await store.rootTracks(root().id)).toEqual([]);
        expect(await store.getPosition(albumId)).toBeNull();
        expect(fake.keeps[fake.keeps.length - 1]).toEqual([]);
    });

    it("a refused grant release still removes the root", async () => {
        const { store, fake, service } = await setup();
        fake.api.releaseRoot.mockRejectedValueOnce(new Error("not held"));
        await service.removeRoot(root().id);
        expect(await store.listRoots()).toEqual([]);
    });

    it("a removed root is forgotten by the player", async () => {
        const { store, service } = await setup();
        const deleteRoot = vi.spyOn(store, "deleteRoot");
        const hook = vi.fn(async (_rootId: string): Promise<void> => {});
        service.onRootRemoved = hook;
        await service.removeRoot(root().id);
        expect(hook).toHaveBeenCalledTimes(1);
        expect(hook).toHaveBeenCalledWith(root().id);
        expect(hook.mock.invocationCallOrder[0]).toBeGreaterThan(deleteRoot.mock.invocationCallOrder[0]);
    });

    it("a player that fails to forget the root does not keep it", async () => {
        const { store, service } = await setup();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        service.onRootRemoved = vi.fn(async (): Promise<void> => {
            throw new Error("unavailable");
        });
        await expect(service.removeRoot(root().id)).resolves.toBeUndefined();
        expect(await store.listRoots()).toEqual([]);
    });

    it("rescanIfStale runs only past 5 minutes", async () => {
        const { store, fake, service, clock } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        await service.rescanAll();
        expect(fake.api.scan).toHaveBeenCalledTimes(1);
        clock.ms = T0 + MEDIA_RESCAN_AFTER_MS - 1;
        expect(await service.rescanIfStale()).toBeNull();
        expect(fake.api.scan).toHaveBeenCalledTimes(1);
        clock.ms = T0 + MEDIA_RESCAN_AFTER_MS + 1;
        expect(await service.rescanIfStale()).toEqual({ roots: 1, albums: 2, failed: [] });
        expect(fake.api.scan).toHaveBeenCalledTimes(2);

        expect(await service.rescanIfStale()).toBeNull();
        await store.putRoot(root({ id: "saf-000000000000000b", uri: URI_B, addedAt: new Date(T0 + 1).toISOString() }));
        expect(await service.rescanIfStale()).not.toBeNull();
        expect(fake.api.scan).toHaveBeenCalledTimes(4);
    });

    it("rescanIfStale answers null without a root", async () => {
        const { fake, service } = await setup([]);
        expect(await service.rescanIfStale()).toBeNull();
        expect(fake.api.scan).not.toHaveBeenCalled();
    });

    it("covers are made for a new or changed album only", async () => {
        const { store, fake, service } = await setup();
        const files = [file("4.flac"), file("10.flac"), file("2.flac"), file("1.flac")];
        fake.scans.set(URI_A, [{ result: {
            folders: [folder("", [file("01 Intro.mp3")]), folder("Disc 2", files, { coverUri: "doc:cover", coverModified: 5 })],
            skipped: 0,
        } }]);
        await service.rescanAll();
        const disc2 = await albumIdOf(root().id, "Disc 2");
        const top = await albumIdOf(root().id, "");
        expect(fake.api.makeCover).toHaveBeenCalledTimes(2);
        expect(fake.api.makeCover).toHaveBeenCalledWith({ albumId: disc2, coverUri: "doc:cover", trackUris: ["doc:1.flac", "doc:2.flac", "doc:4.flac"] });
        expect(fake.api.makeCover).toHaveBeenCalledWith({ albumId: top, coverUri: null, trackUris: ["doc:01 Intro.mp3"] });
        expect((await store.getAlbum(disc2))?.coverUri).toBe(`file:///ext/media_covers/${disc2}.jpg`);

        await service.rescanAll();
        expect(fake.api.makeCover).toHaveBeenCalledTimes(2);
    });

    it("a run that stops before a cover is made leaves that cover to the next run", async () => {
        const { store, fake, service, clock } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        const top = await albumIdOf(root().id, "");
        const disc2 = await albumIdOf(root().id, "Disc 2");
        // The first cover is made, the second never settles: the run is abandoned there.
        fake.api.makeCover
            .mockImplementationOnce(async (o) => ({ uri: `file:///ext/media_covers/${o.albumId}.jpg` }))
            .mockImplementationOnce(() => new Promise(() => undefined));
        void service.rescanAll();
        await vi.waitFor(() => expect(fake.api.makeCover).toHaveBeenCalledTimes(2));
        await vi.waitFor(async () => expect((await store.getAlbum(top))?.coverUri).toBe(`file:///ext/media_covers/${top}.jpg`));
        expect((await store.getAlbum(disc2))?.coverUri).toBeNull();

        clock.ms = T0 + 60_000;
        const next = new MediaLibraryService(store, fake.plugin, () => new Date(clock.ms));
        await next.rescanAll();
        expect(fake.api.makeCover).toHaveBeenCalledTimes(3);
        expect(fake.api.makeCover.mock.calls[2][0].albumId).toBe(disc2);
        expect((await store.getAlbum(disc2))?.coverUri).toBe(`file:///ext/media_covers/${disc2}.jpg`);

        const replace = vi.spyOn(store, "replaceRootIndex");
        await next.rescanAll();
        expect(fake.api.makeCover).toHaveBeenCalledTimes(3);
        expect(replace).not.toHaveBeenCalled();
    });

    it("a rejected store write fails its root and the run goes on with the next", async () => {
        const rootB = root({ id: "saf-000000000000000b", uri: URI_B, name: "B", addedAt: new Date(T0 + 1).toISOString() });
        const { store, fake, service } = await setup([root(), rootB]);
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        fake.scans.set(URI_B, [{ result: { folders: [folder("Live", [file("1.mp3", { uri: "doc:b1" })])], skipped: 0 } }]);
        vi.spyOn(store, "replaceRootIndex").mockRejectedValueOnce(new Error("disk full"));
        const summary = await service.rescanAll();
        expect(summary).toEqual({ roots: 2, albums: 1, failed: [{ rootId: root().id, error: "failed" }] });
        expect((await store.getRoot(root().id))?.scanError).toBe("failed");
        expect(await store.rootAlbums(root().id)).toEqual([]);
        expect((await store.rootAlbums(rootB.id)).map((a) => a.name)).toEqual(["Live"]);
        expect((await store.getRoot(rootB.id))?.scanError).toBeNull();
    });

    it("a root removed before its turn in the run is not scanned", async () => {
        const rootB = root({ id: "saf-000000000000000b", uri: URI_B, name: "B", addedAt: new Date(T0 + 1).toISOString() });
        const { store, fake, service } = await setup([root(), rootB]);
        const scan = deferred<ScanResult>();
        fake.api.scan.mockImplementationOnce(() => scan.promise);
        const run = service.rescanAll();
        await vi.waitFor(() => expect(fake.api.scan).toHaveBeenCalledTimes(1));
        expect(fake.api.scan.mock.calls[0][0]).toMatchObject({ source: "saf", uri: URI_A });
        await service.removeRoot(rootB.id);
        scan.resolve(twoAlbums());
        const summary = await run;
        expect(fake.api.scan).toHaveBeenCalledTimes(1);
        expect(summary.failed).toEqual([]);
        expect(await store.getRoot(rootB.id)).toBeNull();
        expect(await store.rootAlbums(root().id)).toHaveLength(2);
    });

    it("a rejected cover leaves the album without one", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        fake.api.makeCover.mockRejectedValue(new Error("no storage"));
        await service.rescanAll();
        expect((await store.listAlbums()).map((a) => a.coverUri)).toEqual([null, null]);
    });

    it("addRoot: a closed picker adds nothing; a folder already there is not added twice", async () => {
        const { store, fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        expect(await service.addRoot()).toEqual({ kind: "cancelled" });
        expect(await store.listRoots()).toHaveLength(1);
        expect(fake.api.scan).not.toHaveBeenCalled();

        fake.api.pickRoot.mockResolvedValueOnce({ root: { uri: URI_A, name: "R", writable: true } });
        const result = await service.addRoot();
        expect(result.kind).toBe("already");
        await runEnded(fake, 1);
        expect(await store.listRoots()).toHaveLength(1);
        expect(fake.api.scan).toHaveBeenCalledTimes(1);
    });

    it("addRoot on a root already there takes its grant again", async () => {
        const { store, fake, service } = await setup([root({ writable: false, scanError: "denied" })]);
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        fake.api.pickRoot.mockResolvedValueOnce({ root: { uri: URI_A, name: "R", writable: true } });
        const result = await service.addRoot();
        expect(result.kind).toBe("already");
        expect(result.kind === "already" && result.root.writable).toBe(true);
        expect((await store.getRoot(root().id))?.writable).toBe(true);
        await runEnded(fake, 1);
        const after = await store.getRoot(root().id);
        expect(after?.scanError).toBeNull();
        expect(after?.scannedAt).toBe(new Date(T0).toISOString());
    });

    it("addRoot: a picker that cannot keep the folder answers failed", async () => {
        const { store, fake, service } = await setup([]);
        fake.api.pickRoot.mockRejectedValueOnce({ code: "not_persisted" });
        expect(await service.addRoot()).toEqual({ kind: "failed", code: "not_persisted" });
        fake.api.pickRoot.mockRejectedValueOnce(new Error("x"));
        expect(await service.addRoot()).toEqual({ kind: "failed", code: "failed" });
        expect(await store.listRoots()).toEqual([]);
        expect(fake.api.scan).not.toHaveBeenCalled();
    });

    it("addRoot stores the new root with its id and grant and scans it", async () => {
        const { store, fake, service } = await setup([]);
        const uri = "content://com.android.externalstorage.documents/tree/primary%3AMusic";
        fake.api.pickRoot.mockResolvedValueOnce({ root: { uri, name: "Music", writable: true } });
        const result = await service.addRoot();
        expect(result.kind).toBe("added");
        await runEnded(fake, 1);
        const stored = await store.getRoot("saf-4a60582223b3b711");
        expect(stored).toMatchObject({ kind: "saf", uri, name: "Music", writable: true, addedAt: new Date(T0).toISOString() });
        expect(result.kind === "added" && result.root.id).toBe("saf-4a60582223b3b711");
        expect(fake.api.scan).toHaveBeenCalledWith(expect.objectContaining({ uri }));
    });

    it("the state follows the run: listing with the scan's progress, then idle", async () => {
        const { fake, service } = await setup();
        const scan = deferred<ScanResult>();
        fake.api.scan.mockImplementationOnce(() => scan.promise);
        const seen: ScanState[] = [];
        const unsubscribe = service.subscribe((s) => seen.push(s));
        expect(service.state().phase).toBe("idle");
        const run = service.rescanAll();
        await vi.waitFor(() => expect(fake.api.scan).toHaveBeenCalledTimes(1));
        expect(seen.some((s) => s.phase === "listing" && s.rootName === "R")).toBe(true);
        expect(fake.listeners).toHaveLength(1);
        const scanId = fake.api.scan.mock.calls[0][0].scanId;
        fake.listeners[0]({ scanId, folders: 3, files: 7 });
        expect(service.state()).toMatchObject({ phase: "listing", folders: 3, files: 7 });
        const count = seen.length;
        fake.listeners[0]({ scanId: "another", folders: 9, files: 9 });
        expect(service.state()).toMatchObject({ folders: 3, files: 7 });
        expect(seen).toHaveLength(count);
        scan.resolve(twoAlbums());
        await run;
        expect(service.state().phase).toBe("idle");
        expect(seen[seen.length - 1].phase).toBe("idle");
        expect(seen.some((s) => s.phase === "tags")).toBe(true);
        unsubscribe();
        const total = seen.length;
        await service.rescanAll();
        expect(seen).toHaveLength(total);
        expect(fake.api.addListener).toHaveBeenCalledTimes(1);
    });
});

describe("refusals of the media access", () => {
    it("kindRefusal is blocked only when Android had already been asked", () => {
        expect(kindRefusal("prompt", "denied")).toBe("denied");
        expect(kindRefusal("prompt-with-rationale", "denied")).toBe("blocked");
        expect(kindRefusal("denied", "denied")).toBe("blocked");
        expect(kindRefusal("prompt", "prompt")).toBe("denied");
    });

    it("accessRefusal is blocked when both kinds are, anyGranted when either is", () => {
        const pwr = "prompt-with-rationale";
        expect(accessRefusal({ audio: "prompt", video: "prompt" }, { audio: "denied", video: "denied" })).toBe("denied");
        expect(accessRefusal({ audio: pwr, video: pwr }, { audio: "denied", video: "denied" })).toBe("blocked");
        expect(accessRefusal({ audio: pwr, video: "prompt" }, { audio: "denied", video: "denied" })).toBe("denied");
        expect(anyGranted({ audio: "granted", video: "denied" })).toBe(true);
        expect(anyGranted({ audio: "denied", video: "granted" })).toBe(true);
        expect(anyGranted({ audio: "denied", video: "prompt" })).toBe(false);
    });
});

describe("the phone source", () => {
    /** A scan of the media index: "Download" with two tagged files. */
    const phoneScan = (): ScanResult => ({
        folders: [folder("Download", [
            file("2 b.mp3", { uri: "content://media/external/audio/media/2", tags: { durationMs: 3000, title: "B", artist: "Example Artist", album: null } }),
            file("10 a.mp3", { uri: "content://media/external/audio/media/1", tags: { durationMs: 2000, title: "A", artist: null, album: null } }),
        ])],
        skipped: 0,
    });

    it("the phone source asks access only when turned on, and a refusal adds nothing", async () => {
        const { store, fake, service } = await setup([]);
        fake.api.pickRoot.mockResolvedValueOnce({ root: { uri: URI_A, name: "R", writable: true } });
        await service.addRoot();
        await runEnded(fake, 1);
        await service.rescanAll();
        expect(fake.api.mediaAccess).not.toHaveBeenCalled();
        expect(fake.api.requestMediaAccess).not.toHaveBeenCalled();
        await service.removeRoot((await store.listRoots())[0].id);

        expect(await service.setPhoneSource(true, "Téléphone")).toBe("denied");
        expect(fake.api.requestMediaAccess).toHaveBeenCalledTimes(1);
        expect(await store.listRoots()).toEqual([]);

        const pwr = "prompt-with-rationale";
        fake.api.mediaAccess.mockResolvedValueOnce({ audio: pwr, video: pwr });
        expect(await service.setPhoneSource(true, "Téléphone")).toBe("blocked");
        fake.api.mediaAccess.mockResolvedValueOnce({ audio: pwr, video: "prompt" });
        expect(await service.setPhoneSource(true, "Téléphone")).toBe("denied");
        expect(await store.listRoots()).toEqual([]);
        const scansBefore = fake.api.scan.mock.calls.length;

        fake.api.mediaAccess.mockResolvedValueOnce({ audio: "granted", video: "granted" });
        fake.scans.set(PHONE_SCAN, [{ result: phoneScan() }]);
        expect(await service.setPhoneSource(true, "Téléphone")).toBe("on");
        expect(fake.api.requestMediaAccess).toHaveBeenCalledTimes(3);
        const phone = await store.getRoot(PHONE_ROOT_ID);
        expect(phone).toMatchObject({ kind: "mediastore", uri: "mediastore:external", name: "Téléphone", writable: false });
        await vi.waitFor(() => expect(fake.api.scan.mock.calls.length).toBe(scansBefore + 1));
        const call = fake.api.scan.mock.calls[scansBefore][0];
        expect(call).toEqual({ scanId: expect.any(String), source: "mediastore" });
    });

    it("audio allowed and video refused turns the source on", async () => {
        const { store, fake, service } = await setup([]);
        fake.scans.set(PHONE_SCAN, [{ result: phoneScan() }]);
        fake.api.requestMediaAccess.mockResolvedValueOnce({ audio: "granted", video: "denied" });
        expect(await service.setPhoneSource(true, "Téléphone")).toBe("on");
        expect((await store.getRoot(PHONE_ROOT_ID))?.kind).toBe("mediastore");
        await runEnded(fake, 1);
        expect(fake.api.scan).toHaveBeenCalledWith(expect.objectContaining({ source: "mediastore" }));
        expect((await store.listAlbums()).map((a) => a.name)).toEqual(["Download"]);
    });

    it("video allowed and audio refused turns the source on too", async () => {
        const { store, fake, service } = await setup([]);
        fake.api.requestMediaAccess.mockResolvedValueOnce({ audio: "denied", video: "granted" });
        expect(await service.setPhoneSource(true, "Téléphone")).toBe("on");
        expect(await store.getRoot(PHONE_ROOT_ID)).not.toBeNull();
        await runEnded(fake, 1);
        expect(fake.api.scan).toHaveBeenCalledWith(expect.objectContaining({ source: "mediastore" }));
    });

    it("turning the phone source off removes its albums and releases no grant", async () => {
        const { store, fake, service } = await setup([]);
        fake.scans.set(PHONE_SCAN, [{ result: phoneScan() }]);
        fake.api.mediaAccess.mockResolvedValueOnce({ audio: "granted", video: "granted" });
        await service.setPhoneSource(true, "Téléphone");
        await runEnded(fake, 1);
        expect(await store.listAlbums()).toHaveLength(1);
        expect(await service.setPhoneSource(false, "Téléphone")).toBe("off");
        expect(await store.getRoot(PHONE_ROOT_ID)).toBeNull();
        expect(await store.listAlbums()).toEqual([]);
        expect(fake.api.releaseRoot).not.toHaveBeenCalled();
        expect(fake.api.mediaAccess).toHaveBeenCalledTimes(1);
    });

    it("turning the phone source off makes the player forget it", async () => {
        const { fake, service } = await setup([]);
        fake.api.mediaAccess.mockResolvedValueOnce({ audio: "granted", video: "granted" });
        await service.setPhoneSource(true, "Téléphone");
        await runEnded(fake, 1);
        const hook = vi.fn(async (_rootId: string): Promise<void> => {});
        service.onRootRemoved = hook;
        await service.setPhoneSource(false, "Téléphone");
        expect(hook).toHaveBeenCalledWith(PHONE_ROOT_ID);
        expect(PHONE_ROOT_ID).toBe("phone");
    });

    it("a phone source whose access was withdrawn keeps its albums and says denied", async () => {
        const { store, fake, service } = await setup([]);
        fake.scans.set(PHONE_SCAN, [{ result: phoneScan() }, { error: { code: "denied" } }]);
        fake.api.mediaAccess.mockResolvedValueOnce({ audio: "granted", video: "granted" });
        await service.setPhoneSource(true, "Téléphone");
        await runEnded(fake, 1);
        const albums = await store.listAlbums();
        const summary = await service.rescanAll();
        expect(await store.listAlbums()).toEqual(albums);
        expect((await store.getRoot(PHONE_ROOT_ID))?.scanError).toBe("denied");
        expect(summary.failed).toEqual([{ rootId: PHONE_ROOT_ID, error: "denied" }]);
    });

    it("MediaStore tags arrive with the scan, so nothing is read again", async () => {
        const { store, fake, service } = await setup([]);
        fake.scans.set(PHONE_SCAN, [{ result: phoneScan() }]);
        fake.api.mediaAccess.mockResolvedValueOnce({ audio: "granted", video: "granted" });
        await service.setPhoneSource(true, "Téléphone");
        await runEnded(fake, 1);
        expect(fake.api.readTags).not.toHaveBeenCalled();
        const id = await albumIdOf(PHONE_ROOT_ID, "Download");
        const tracks = await store.listTracks(id);
        expect(tracks.map((t) => [t.fileName, t.title, t.tags])).toEqual([["2 b.mp3", "B", "done"], ["10 a.mp3", "A", "done"]]);
        expect((await store.getAlbum(id))?.durationMs).toBe(5000);
    });

    /** A scan of the media index read for kinds: "Movies" holds a video, "Mixed" one track of each kind. */
    const kindScan = (kinds: { audio: boolean; video: boolean }): ScanResult => {
        const audio = file("a.mp3", { uri: "content://media/external/audio/media/7", tags: { durationMs: 1000, title: "A", artist: null, album: null } });
        const video = (name: string, id: number) => file(name, {
            uri: `content://media/external/video/media/${id}`,
            kind: "video",
            mime: "video/mp4",
            tags: { durationMs: 4000, title: name, artist: null, album: null },
        });
        const folders: ScannedFolder[] = [];
        folders.push(folder("Mixed", [...(kinds.audio ? [audio] : []), ...(kinds.video ? [video("b.mp4", 8)] : [])]));
        if (kinds.video) folders.push(folder("Movies", [video("v.mp4", 9)]));
        return { folders: folders.filter((f) => f.files.length > 0), skipped: 0, kinds };
    };

    it("a withdrawn kind keeps its albums and tracks and says denied", async () => {
        const { store, fake, service } = await setup([]);
        fake.scans.set(PHONE_SCAN, [
            { result: kindScan({ audio: true, video: true }) },
            { result: kindScan({ audio: true, video: false }) },
            { result: kindScan({ audio: true, video: true }) },
        ]);
        fake.api.mediaAccess.mockResolvedValueOnce({ audio: "granted", video: "granted" });
        await service.setPhoneSource(true, "Téléphone");
        await runEnded(fake, 1);
        const albums = await store.listAlbums();
        const mixed = await albumIdOf(PHONE_ROOT_ID, "Mixed");
        const tracks = await store.listTracks(mixed);
        expect(albums.map((a) => a.name).sort()).toEqual(["Mixed", "Movies"]);
        expect(tracks.map((t) => t.kind)).toEqual(["audio", "video"]);

        const replace = vi.spyOn(store, "replaceRootIndex");
        const summary = await service.rescanAll();
        expect(replace).not.toHaveBeenCalled();
        expect(await store.listAlbums()).toEqual(albums);
        expect(await store.listTracks(mixed)).toEqual(tracks);
        expect((await store.getRoot(PHONE_ROOT_ID))?.scanError).toBe("denied");
        expect(summary.failed).toEqual([{ rootId: PHONE_ROOT_ID, error: "denied" }]);

        expect((await service.rescanAll()).failed).toEqual([]);
        expect((await store.getRoot(PHONE_ROOT_ID))?.scanError).toBeNull();
        expect(await store.listTracks(mixed)).toEqual(tracks);
    });

    it("a kind never read keeps nothing and is no error", async () => {
        const { store, fake, service } = await setup([]);
        fake.scans.set(PHONE_SCAN, [{ result: kindScan({ audio: true, video: false }) }]);
        fake.api.requestMediaAccess.mockResolvedValueOnce({ audio: "granted", video: "denied" });
        await service.setPhoneSource(true, "Téléphone");
        await runEnded(fake, 1);
        expect((await store.listAlbums()).map((a) => a.name)).toEqual(["Mixed"]);
        expect((await store.getRoot(PHONE_ROOT_ID))?.scanError).toBeNull();
    });

    it("turning it on again keeps the albums and clears the error", async () => {
        const { store, fake, service } = await setup([]);
        fake.scans.set(PHONE_SCAN, [{ result: phoneScan() }]);
        fake.api.mediaAccess.mockResolvedValue({ audio: "granted", video: "granted" });
        await service.setPhoneSource(true, "Téléphone");
        await runEnded(fake, 1);
        const first = await store.getRoot(PHONE_ROOT_ID);
        await store.setRootScan(PHONE_ROOT_ID, new Date(T0).toISOString(), "denied");
        await service.setPhoneSource(true, "Téléphone");
        const again = await store.getRoot(PHONE_ROOT_ID);
        expect(again?.addedAt).toBe(first?.addedAt);
        expect(again?.scanError).toBeNull();
        expect(await store.listAlbums()).toHaveLength(1);
        await runEnded(fake, 2);
    });
});

describe("MediaLibraryService.onIndexChanged", () => {
    it("onIndexChanged runs after a run and after a removal", async () => {
        const { fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        const changed = vi.fn(async (): Promise<void> => undefined);
        service.onIndexChanged = changed;
        await service.rescanAll();
        expect(changed).toHaveBeenCalledTimes(1);
        await service.removeRoot(root().id);
        expect(changed).toHaveBeenCalledTimes(2);
    });

    it("a rejected onIndexChanged is logged and the run and the removal still resolve", async () => {
        const { fake, service } = await setup();
        fake.scans.set(URI_A, [{ result: twoAlbums() }]);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        service.onIndexChanged = vi.fn(async (): Promise<void> => {
            throw new Error("content://com.example.docs/tree/secret");
        });
        await expect(service.rescanAll()).resolves.toMatchObject({ roots: 1 });
        await expect(service.removeRoot(root().id)).resolves.toBeUndefined();
        await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("[media] onIndexChanged failed:", "Error"));
        expect(warn.mock.calls.flat().join(" ")).not.toContain("content://");
        warn.mockRestore();
    });
});

describe("the library in the app", () => {
    it("app.ts hands every removed root to the player", () => {
        const here = dirname(fileURLToPath(import.meta.url));
        const app = readFileSync(resolve(here, "..", "js", "app.ts"), "utf8");
        expect(app).toContain("mediaLibrary.onRootRemoved = (id) => mediaPlayer.forgetRoot(id);");
    });

    it("app.ts mirrors the library natively after each change of the index", () => {
        const here = dirname(fileURLToPath(import.meta.url));
        const app = readFileSync(resolve(here, "..", "js", "app.ts"), "utf8");
        expect(app).toContain("mediaLibrary.onIndexChanged = () => mediaPlayer.mirrorLibrary();");
    });
});
