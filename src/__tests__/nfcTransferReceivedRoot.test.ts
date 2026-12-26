import { describe, it, expect, vi } from "vitest";
import type { PluginListenerHandle } from "@capacitor/core";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addMediaLibraryTables } from "../services/migrations/addMediaLibraryTables";
import { MediaLibraryStore } from "../services/media/mediaLibraryStore";
import { albumIdOf } from "../services/media/mediaIds";
import { MediaLibraryService, type ScanSummary } from "../services/media/mediaLibraryService";
import type { MediaLibraryPluginApi, ScanProgress, ScanResult, ScanSource } from "../plugins/mediaLibraryPlugin";
import { PHONE_ROOT_ID } from "../services/media/mediaIds";
import type { MediaRoot } from "../services/media/mediaLibraryStore";
import {
    RECEIVED_RESCAN_DELAY_MS,
    RECEIVED_RESCAN_TRIES,
    RECEIVED_ROOT_ID,
    RECEIVED_ROOT_URI,
    ensureReceivedRoot,
    type ReceivedRootDeps,
} from "../services/nfcTransfer/receivedRoot";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const SONG_URI = "content://media/external/audio/media/41";
const SONG = "Chanson Exemple.mp3";
const FOLDER_URI = "content://com.android.externalstorage.documents/tree/primary%3AMusique";

/** What the native scan of the « Reçus » source answers: one folder, one song tagged by the media index. */
const receivedScan = (): ScanResult => ({
    folders: [{
        relPath: "Music/ERPLibre/Reçus",
        name: "Reçus",
        files: [{
            name: SONG,
            uri: SONG_URI,
            kind: "audio",
            mime: "audio/mpeg",
            size: 3_145_728,
            lastModified: 1,
            tags: { durationMs: 1000, title: "Chanson Exemple", artist: null, album: null },
        }],
        coverUri: null,
        coverModified: null,
    }],
    skipped: 0,
    kinds: { audio: true, video: false },
});

/** The scan of a source whose media index has not listed the song yet. */
const emptyScan = (): ScanResult => ({ folders: [], skipped: 0, kinds: { audio: true, video: false } });

/** A chosen folder holding one album of its own. */
const folderScan = (): ScanResult => ({
    folders: [{
        relPath: "Album",
        name: "Album",
        files: [{
            name: "01.mp3", uri: `${FOLDER_URI}/document/primary%3AMusique%2FAlbum%2F01.mp3`, kind: "audio",
            mime: "audio/mpeg", size: 1, lastModified: 1, tags: null,
        }],
        coverUri: null,
        coverModified: null,
    }],
    skipped: 0,
});

function root(id: string, kind: MediaRoot["kind"], uri: string): MediaRoot {
    return { id, kind, uri, name: id, writable: false, addedAt: new Date(T0).toISOString(), scannedAt: null, scanError: null };
}

function fakePlugin() {
    const api = {
        pickRoot: vi.fn(async () => ({ root: null })),
        releaseRoot: vi.fn(async () => undefined),
        mediaAccess: vi.fn(async () => ({ audio: "prompt" as const, video: "prompt" as const })),
        requestMediaAccess: vi.fn(async () => ({ audio: "denied" as const, video: "denied" as const })),
        scan: vi.fn(async (o: ScanSource): Promise<ScanResult> => (o.source === "saf" ? folderScan() : receivedScan())),
        cancelScan: vi.fn(async () => undefined),
        readTags: vi.fn(async (o: { uris: string[] }) => ({
            tags: o.uris.map((uri) => ({ uri, ok: false, durationMs: null, title: null, artist: null, album: null })),
        })),
        makeCover: vi.fn(async () => ({ uri: null })),
        deleteCovers: vi.fn(async () => ({ deleted: 0 })),
        addListener: vi.fn(async (_e: "scanProgress", _fn: (p: ScanProgress) => void): Promise<PluginListenerHandle> =>
            ({ remove: async () => undefined })),
    };
    const plugin: MediaLibraryPluginApi = api;
    return { api, plugin };
}

async function setup() {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addMediaLibraryTables(db);
    const store = new MediaLibraryStore(db);
    const fake = fakePlugin();
    const clock = { ms: T0 };
    const service = new MediaLibraryService(store, fake.plugin, () => new Date(clock.ms));
    const rescan = vi.spyOn(service, "rescanRoot");
    const sleep = vi.fn(async (_ms: number) => undefined);
    const deps: ReceivedRootDeps = {
        now: () => new Date(clock.ms),
        mediaAccess: async () => ({ audio: "granted", video: "granted" }),
        sleep,
    };
    /** The run the n-th rescanRoot call started, awaited. */
    const runOf = async (n: number): Promise<ScanSummary> => {
        await vi.waitFor(() => expect(rescan).toHaveBeenCalledTimes(n));
        return await (rescan.mock.results[n - 1].value as Promise<ScanSummary>);
    };
    /** The scans asked, by source. */
    const sources = () => fake.api.scan.mock.calls.map((c) => c[0].source);
    return { store, fake, clock, service, rescan, sleep, deps, runOf, sources };
}

describe("ensureReceivedRoot", () => {
    it("stores the « Reçus » source once with kind received, then rescans it", async () => {
        const { store, fake, clock, service, deps, runOf } = await setup();
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        expect(await store.getRoot(RECEIVED_ROOT_ID)).toEqual({
            id: RECEIVED_ROOT_ID,
            kind: "received",
            uri: RECEIVED_ROOT_URI,
            name: "Reçus",
            writable: false,
            addedAt: new Date(T0).toISOString(),
            scannedAt: null,
            scanError: null,
        });
        expect((await runOf(1)).failed).toEqual([]);
        expect(fake.api.scan).toHaveBeenCalledTimes(1);
        const source = fake.api.scan.mock.calls[0][0];
        expect(source).toEqual({ scanId: expect.any(String), source: "received" });
        const album = await albumIdOf(RECEIVED_ROOT_ID, "Music/ERPLibre/Reçus");
        expect((await store.listTracks(album)).map((t) => [t.fileName, t.uri, t.tags]))
            .toEqual([[SONG, SONG_URI, "done"]]);
        expect((await store.getRoot(RECEIVED_ROOT_ID))?.scanError).toBeNull();
    });

    it("keeps addedAt on a later song, clears a former error and rescans again", async () => {
        const { store, clock, service, deps, runOf } = await setup();
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        await runOf(1);
        await store.setRootScan(RECEIVED_ROOT_ID, new Date(T0).toISOString(), "denied");
        clock.ms = T0 + 3_600_000;
        await ensureReceivedRoot(service, "Received", SONG, deps);
        await runOf(2);
        const r = await store.getRoot(RECEIVED_ROOT_ID);
        expect(r?.addedAt).toBe(new Date(T0).toISOString());
        expect(r?.name).toBe("Received");
        expect(r?.scanError).toBeNull();
        expect((await store.listRoots()).map((x) => x.id)).toEqual([RECEIVED_ROOT_ID]);
    });

    it("logs a store failure and never throws it to the receive screen", async () => {
        const { store, service, rescan, deps } = await setup();
        vi.spyOn(store, "putRoot").mockRejectedValue(new Error("disk full"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await expect(ensureReceivedRoot(service, "Reçus", SONG, deps)).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalled();
        expect(warn.mock.calls.flat().join(" ")).not.toContain("disk full");
        expect(rescan).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it("logs a rescan that rejects without failing the call", async () => {
        const { service, rescan, deps } = await setup();
        rescan.mockRejectedValue(new Error("boom"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await expect(ensureReceivedRoot(service, "Reçus", SONG, deps)).resolves.toBeUndefined();
        await vi.waitFor(() => expect(warn).toHaveBeenCalled());
        warn.mockRestore();
    });
});

describe("rescan of the root a song went to", () => {
    it("scans the « Reçus » root alone, not the other roots", async () => {
        const { store, service, deps, runOf, sources } = await setup();
        await store.putRoot(root("folder", "saf", FOLDER_URI));
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        const summary = await runOf(1);
        expect(summary.roots).toBe(1);
        expect(sources()).toEqual(["received"]);
    });

    it("scans again once the media index lists a song saved before it", async () => {
        const { store, fake, service, sleep, deps, sources } = await setup();
        // Below Android 10 the media scanner adds the row after `done`: the first scan misses the song.
        fake.api.scan.mockResolvedValueOnce(emptyScan());
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        await vi.waitFor(async () => expect((await store.rootTracks(RECEIVED_ROOT_ID)).map((t) => t.fileName)).toEqual([SONG]));
        expect(sources()).toEqual(["received", "received"]);
        expect(sleep.mock.calls).toEqual([[RECEIVED_RESCAN_DELAY_MS]]);
    });

    it("stops after RECEIVED_RESCAN_TRIES more scans when the song never shows", async () => {
        const { fake, service, sleep, deps, sources } = await setup();
        fake.api.scan.mockImplementation(async () => emptyScan());
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        await vi.waitFor(() => expect(sleep).toHaveBeenCalledTimes(RECEIVED_RESCAN_TRIES));
        await vi.waitFor(() => expect(sources()).toHaveLength(RECEIVED_RESCAN_TRIES + 1));
        await new Promise((r) => setTimeout(r, 20));
        expect(sources()).toHaveLength(RECEIVED_RESCAN_TRIES + 1);
    });

    it("does not scan again a root whose scan failed", async () => {
        const { fake, service, sleep, deps, runOf, sources } = await setup();
        fake.api.scan.mockRejectedValueOnce({ code: "denied" });
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        expect((await runOf(1)).failed).toEqual([{ rootId: RECEIVED_ROOT_ID, error: "denied" }]);
        await new Promise((r) => setTimeout(r, 20));
        expect(sources()).toEqual(["received"]);
        expect(sleep).not.toHaveBeenCalled();
    });
});

describe("the phone source beside the « Reçus » root", () => {
    it("stores no « Reçus » root while the phone source reads audio, and rescans the phone root", async () => {
        const { store, service, deps, rescan, sources } = await setup();
        await store.putRoot(root(PHONE_ROOT_ID, "mediastore", "mediastore:external"));
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        expect(await store.getRoot(RECEIVED_ROOT_ID)).toBeNull();
        await vi.waitFor(() => expect(rescan).toHaveBeenCalledWith(PHONE_ROOT_ID));
        await vi.waitFor(async () => expect((await store.rootTracks(PHONE_ROOT_ID)).map((t) => t.fileName)).toEqual([SONG]));
        expect(sources()).toEqual(["mediastore"]);
    });

    it("stores the « Reçus » root when the phone source cannot read audio", async () => {
        const { store, service, deps, rescan } = await setup();
        await store.putRoot(root(PHONE_ROOT_ID, "mediastore", "mediastore:external"));
        await ensureReceivedRoot(service, "Reçus", SONG, {
            ...deps,
            mediaAccess: async () => ({ audio: "denied", video: "granted" }),
        });
        expect((await store.getRoot(RECEIVED_ROOT_ID))?.kind).toBe("received");
        await vi.waitFor(() => expect(rescan).toHaveBeenCalledWith(RECEIVED_ROOT_ID));
    });

    it("stores the « Reçus » root when the media access cannot be read", async () => {
        const { store, service, deps } = await setup();
        await store.putRoot(root(PHONE_ROOT_ID, "mediastore", "mediastore:external"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await ensureReceivedRoot(service, "Reçus", SONG, {
            ...deps,
            mediaAccess: async () => { throw new Error("not implemented"); },
        });
        expect((await store.getRoot(RECEIVED_ROOT_ID))?.kind).toBe("received");
        warn.mockRestore();
    });

    it("keeps using a « Reçus » root stored before the phone source", async () => {
        const { store, service, deps, rescan } = await setup();
        await store.putRoot(root(RECEIVED_ROOT_ID, "received", RECEIVED_ROOT_URI));
        await store.putRoot(root(PHONE_ROOT_ID, "mediastore", "mediastore:external"));
        await ensureReceivedRoot(service, "Reçus", SONG, deps);
        await vi.waitFor(() => expect(rescan).toHaveBeenCalledWith(RECEIVED_ROOT_ID));
    });
});

describe("MediaLibraryService.rescanRoot", () => {
    it("scans nothing for a root that is not stored", async () => {
        const { fake, service } = await setup();
        expect((await service.rescanRoot("missing")).roots).toBe(0);
        expect(fake.api.scan).not.toHaveBeenCalled();
    });

    it("queues the root behind a run under way, in a follow-up of that root only", async () => {
        const { store, service, sources } = await setup();
        await store.putRoot(root("folder", "saf", FOLDER_URI));
        await store.putRoot(root(RECEIVED_ROOT_ID, "received", RECEIVED_ROOT_URI));
        const all = service.rescanAll();
        const one = service.rescanRoot(RECEIVED_ROOT_ID);
        expect(service.rescanRoot(RECEIVED_ROOT_ID)).toBe(one);
        expect((await all).roots).toBe(2);
        expect((await one).roots).toBe(1);
        expect(sources().slice(2)).toEqual(["received"]);
    });

    it("widens the follow-up to every root when rescanAll joins it", async () => {
        const { store, service } = await setup();
        await store.putRoot(root("folder", "saf", FOLDER_URI));
        await store.putRoot(root(RECEIVED_ROOT_ID, "received", RECEIVED_ROOT_URI));
        const first = service.rescanAll();
        const one = service.rescanRoot(RECEIVED_ROOT_ID);
        expect(service.rescanAll()).toBe(one);
        await first;
        expect((await one).roots).toBe(2);
    });

    it("lets rescanIfStale scan the stale roots that a run of one root leaves out", async () => {
        const { store, service, sources } = await setup();
        await store.putRoot(root("folder", "saf", FOLDER_URI));
        await store.putRoot(root(RECEIVED_ROOT_ID, "received", RECEIVED_ROOT_URI));
        const one = service.rescanRoot(RECEIVED_ROOT_ID);
        const stale = await service.rescanIfStale();
        await one;
        expect(stale?.roots).toBe(2);
        expect(sources()).toEqual(["received", "saf", "received"]);
    });
});

describe("indexing of a received root", () => {
    it("scans a stored received root by source received, with no uri", async () => {
        const { store, fake, service } = await setup();
        await store.putRoot({
            id: RECEIVED_ROOT_ID, kind: "received", uri: RECEIVED_ROOT_URI, name: "Reçus", writable: false,
            addedAt: new Date(T0).toISOString(), scannedAt: null, scanError: null,
        });
        await service.rescanAll();
        expect(fake.api.scan.mock.calls.map((c) => c[0])).toEqual([{ scanId: expect.any(String), source: "received" }]);
    });

    it("keeps the songs and marks the root denied when the scan is refused", async () => {
        const { store, fake, service } = await setup();
        await store.putRoot({
            id: RECEIVED_ROOT_ID, kind: "received", uri: RECEIVED_ROOT_URI, name: "Reçus", writable: false,
            addedAt: new Date(T0).toISOString(), scannedAt: null, scanError: null,
        });
        await service.rescanAll();
        fake.api.scan.mockRejectedValueOnce({ code: "denied" });
        const summary = await service.rescanAll();
        expect(summary.failed).toEqual([{ rootId: RECEIVED_ROOT_ID, error: "denied" }]);
        expect((await store.rootTracks(RECEIVED_ROOT_ID)).map((t) => t.fileName)).toEqual([SONG]);
    });
});
