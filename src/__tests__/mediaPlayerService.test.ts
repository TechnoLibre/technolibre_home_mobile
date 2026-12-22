import { describe, it, expect, vi } from "vitest";
import type { PluginListenerHandle } from "@capacitor/core";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addMediaLibraryTables } from "../services/migrations/addMediaLibraryTables";
import { MediaAlbum, MediaLibraryStore, MediaRoot, MediaTrack } from "../services/media/mediaLibraryStore";
import { albumIdOf } from "../services/media/mediaIds";
import {
    MediaPlayerService,
    PlayerSnapshot,
    nextRepeat,
    positionAt,
} from "../services/media/mediaPlayerService";
import type {
    LastSession,
    MediaPlayerPluginApi,
    PlayAlbumRequest,
    PlayerState,
    PlayerStringsMap,
    SavedPosition,
    TrackSkipped,
    VolumeLevel,
} from "../plugins/mediaPlayerPlugin";
import { t } from "../i18n";

// ── Helpers ──────────────────────────────────────────────────────────────────

const NOW = 1_000_000;
const ROOT_ID = "saf-4a60582223b3b711";
const ROOT_URI = "content://com.android.externalstorage.documents/tree/primary%3AMusic";
const UPDATED = "2026-01-01T00:00:00.000Z";

async function freshDb(): Promise<DatabaseService> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await addMediaLibraryTables(db);
    return db;
}

const root = (): MediaRoot => ({
    id: ROOT_ID,
    kind: "saf",
    uri: ROOT_URI,
    name: "Music",
    writable: true,
    addedAt: UPDATED,
    scannedAt: UPDATED,
    scanError: null,
});

const track = (albumId: string, fileName: string, title: string | null, artist: string | null): MediaTrack => ({
    albumId,
    fileName,
    rootId: ROOT_ID,
    uri: "doc:" + fileName,
    kind: "audio",
    mime: "audio/flac",
    size: 10,
    lastModified: 1,
    durationMs: 1000,
    title,
    artist,
    album: null,
    tags: "done",
});

const album = (id: string): MediaAlbum => ({
    id,
    rootId: ROOT_ID,
    relPath: "Disc 2",
    name: "Disc 2",
    trackCount: 2,
    audioCount: 2,
    videoCount: 0,
    durationMs: 2000,
    artist: "Example Artist",
    coverUri: null,
    signature: "s",
    searchText: "disc 2",
    updatedAt: UPDATED,
});

const state = (over: Partial<PlayerState> = {}): PlayerState => ({
    active: false,
    playing: false,
    buffering: false,
    album: null,
    index: 0,
    count: 0,
    item: null,
    positionMs: 0,
    at: NOW,
    shuffle: false,
    repeat: "off",
    ...over,
});

const live = (over: Partial<PlayerState> = {}): PlayerState => state({
    active: true,
    playing: true,
    index: 1,
    count: 2,
    item: { fileName: "10 a.flac", title: "10 a", artist: null, kind: "audio", durationMs: 60_000 },
    positionMs: 5000,
    at: 999_000,
    ...over,
});

function fakePlayer() {
    const stateListeners: ((s: PlayerState) => void)[] = [];
    const skipListeners: ((s: TrackSkipped) => void)[] = [];
    const current = { state: state(), playError: null as unknown };
    const level: VolumeLevel = { level: 7, max: 15 };
    const api = {
        state: vi.fn(async (): Promise<PlayerState> => current.state),
        playAlbum: vi.fn(async (_o: PlayAlbumRequest): Promise<void> => {
            if (current.playError !== null) throw current.playError;
        }),
        play: vi.fn(async (): Promise<void> => undefined),
        pause: vi.fn(async (): Promise<void> => undefined),
        next: vi.fn(async (): Promise<void> => undefined),
        previous: vi.fn(async (): Promise<void> => undefined),
        seekTo: vi.fn(async (_o: { positionMs: number }): Promise<void> => undefined),
        setShuffle: vi.fn(async (_o: { on: boolean }): Promise<void> => undefined),
        setRepeat: vi.fn(async (_o: { mode: "off" | "all" | "one" }): Promise<void> => undefined),
        stop: vi.fn(async (): Promise<void> => undefined),
        volume: vi.fn(async (): Promise<VolumeLevel> => level),
        adjustVolume: vi.fn(async (_o: { direction: "up" | "down" }): Promise<VolumeLevel> => level),
        positions: vi.fn(async (): Promise<{ positions: SavedPosition[] }> => ({ positions: [] })),
        lastSession: vi.fn(async (): Promise<{ session: LastSession | null }> => ({ session: null })),
        resumeLast: vi.fn(async (_o: { strings: PlayerStringsMap }): Promise<void> => undefined),
        forgetRoot: vi.fn(async (_o: { rootId: string }): Promise<void> => undefined),
        dismiss: vi.fn(async (): Promise<void> => undefined),
        addListener: vi.fn(async (
            event: "state" | "trackSkipped" | "positionSaved",
            fn: ((s: PlayerState) => void) | ((s: TrackSkipped) => void) | ((p: SavedPosition) => void),
        ): Promise<PluginListenerHandle> => {
            if (event === "state") stateListeners.push(fn as (s: PlayerState) => void);
            else if (event === "trackSkipped") skipListeners.push(fn as (s: TrackSkipped) => void);
            return { remove: async () => undefined };
        }),
    };
    const plugin: MediaPlayerPluginApi = api;
    const emitState = (s: PlayerState) => stateListeners.forEach((fn) => fn(s));
    const emitSkipped = (s: TrackSkipped) => skipListeners.forEach((fn) => fn(s));
    return { api, plugin, current, level, emitState, emitSkipped };
}

async function setup() {
    const db = await freshDb();
    const store = new MediaLibraryStore(db);
    await store.putRoot(root());
    const id = await albumIdOf(ROOT_ID, "Disc 2");
    await store.replaceRootIndex(ROOT_ID, [album(id)], [
        track(id, "2 b.flac", "Deux", "Example Artist"),
        track(id, "10 a.flac", null, null),
    ]);
    const fake = fakePlayer();
    const service = new MediaPlayerService(fake.plugin, store, () => NOW);
    return { store, fake, service, id };
}

const sent = (fake: ReturnType<typeof fakePlayer>): PlayAlbumRequest => {
    const calls = fake.api.playAlbum.mock.calls;
    return calls[calls.length - 1][0];
};

const snapshotOf = (over: Partial<PlayerSnapshot>): PlayerSnapshot => ({
    phase: "live",
    playing: false,
    buffering: false,
    album: null,
    index: 0,
    count: 1,
    item: { fileName: "a.flac", title: "a", artist: null, kind: "audio", durationMs: 5500 },
    positionMs: 5000,
    at: 999_000,
    shuffle: false,
    repeat: "off",
    skipped: null,
    ...over,
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe("MediaPlayerService.playAlbum", () => {
    it("playAlbum sends the album, its tags and the mirrored strings", async () => {
        const { fake, service, id } = await setup();
        expect(await service.playAlbum(id)).toEqual({ kind: "playing" });
        expect(sent(fake)).toEqual({
            album: {
                albumId: id,
                albumName: "Disc 2",
                rootId: ROOT_ID,
                rootKind: "saf",
                rootUri: ROOT_URI,
                relPath: "Disc 2",
            },
            startFile: null,
            positionMs: 0,
            tags: {
                "2 b.flac": { title: "Deux", artist: "Example Artist" },
                "10 a.flac": { title: null, artist: null },
            },
            strings: { channel: t("media.native.channel"), stop: t("media.native.stop") },
        });
    });

    it("a track asked starts there; a stored position resumes; from the start ignores it", async () => {
        const { store, fake, service, id } = await setup();
        await store.setPosition({ albumId: id, rootId: ROOT_ID, fileName: "10 a.flac", positionMs: 61_000, updatedAt: UPDATED });
        await service.playAlbum(id);
        expect(sent(fake)).toMatchObject({ startFile: "10 a.flac", positionMs: 61_000 });
        await service.playAlbum(id, { fromStart: true });
        expect(sent(fake)).toMatchObject({ startFile: null, positionMs: 0 });
        await service.playAlbum(id, { startFile: "2 b.flac" });
        expect(sent(fake)).toMatchObject({ startFile: "2 b.flac", positionMs: 0 });
    });

    it("an unknown album or root fails without calling the plugin", async () => {
        const { store, fake, service, id } = await setup();
        expect(await service.playAlbum("0".repeat(24))).toEqual({ kind: "failed", code: "not_found" });
        await store.deleteRoot(ROOT_ID);
        expect(await service.playAlbum(id)).toEqual({ kind: "failed", code: "not_found" });
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
    });

    it("a native refusal is returned with its code", async () => {
        const { fake, service, id } = await setup();
        fake.current.playError = { code: "denied" };
        expect(await service.playAlbum(id)).toEqual({ kind: "failed", code: "denied" });
        fake.current.playError = new Error("x");
        expect(await service.playAlbum(id)).toEqual({ kind: "failed", code: "failed" });
    });
});

describe("MediaPlayerService snapshot", () => {
    it("the snapshot follows the state events", async () => {
        const { fake, service } = await setup();
        await service.start();
        const seen: PlayerSnapshot[] = [];
        const unsubscribe = service.subscribe((s) => seen.push(s));
        fake.emitState(live());
        expect(service.snapshot().phase).toBe("live");
        expect(service.snapshot().index).toBe(1);
        expect(service.snapshot().item?.fileName).toBe("10 a.flac");
        expect(service.snapshot().positionMs).toBe(5000);
        expect(service.snapshot().at).toBe(999_000);
        expect(seen).toHaveLength(1);
        fake.emitState(state({ active: false }));
        expect(service.snapshot().phase).toBe("empty");
        expect(seen).toHaveLength(2);
        unsubscribe();
        fake.emitState(live());
        expect(seen).toHaveLength(2);
    });

    it("start reads the state once and plays nothing", async () => {
        const { fake, service } = await setup();
        await service.start();
        expect(fake.api.state).toHaveBeenCalledTimes(1);
        expect(fake.api.play).not.toHaveBeenCalled();
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
    });

    it("refresh re-reads the state on resume and plays nothing", async () => {
        const { fake, service } = await setup();
        await service.start();
        expect(service.snapshot().phase).toBe("empty");
        const listeners = fake.api.addListener.mock.calls.length;
        fake.current.state = live();
        await service.refresh();
        expect(fake.api.state).toHaveBeenCalledTimes(2);
        expect(service.snapshot().phase).toBe("live");
        expect(fake.api.addListener).toHaveBeenCalledTimes(listeners);
        expect(fake.api.play).not.toHaveBeenCalled();
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
    });

    it("a stopped player empties the snapshot", async () => {
        const { fake, service } = await setup();
        await service.start();
        fake.emitState(live());
        expect(service.snapshot().phase).toBe("live");
        fake.emitState(state({ active: false, count: 2 }));
        expect(service.snapshot().phase).toBe("empty");
        expect(service.snapshot().playing).toBe(false);
    });

    it("a skipped track is kept in the snapshot", async () => {
        const { fake, service } = await setup();
        await service.start();
        fake.emitSkipped({ fileName: "10 a.flac", code: "denied" });
        expect(service.snapshot().skipped).toEqual({ fileName: "10 a.flac", code: "denied" });
        fake.emitState(live());
        expect(service.snapshot().skipped).toEqual({ fileName: "10 a.flac", code: "denied" });
    });
});

describe("positionAt", () => {
    it("positionAt extrapolates only while playing", () => {
        expect(positionAt(snapshotOf({ playing: true }), NOW)).toBe(5500);
        expect(positionAt(snapshotOf({ playing: true, item: null }), NOW)).toBe(6000);
        expect(positionAt(snapshotOf({ playing: false }), NOW)).toBe(5000);
    });
});

describe("MediaPlayerService commands", () => {
    it("toggle pauses a playing player and plays a paused one", async () => {
        const { fake, service } = await setup();
        await service.start();
        fake.emitState(live({ playing: true }));
        await service.toggle();
        expect(fake.api.pause).toHaveBeenCalledTimes(1);
        expect(fake.api.play).not.toHaveBeenCalled();
        fake.emitState(live({ playing: false }));
        await service.toggle();
        expect(fake.api.play).toHaveBeenCalledTimes(1);
    });

    it("nextRepeat cycles off, all, one", () => {
        expect(nextRepeat("off")).toBe("all");
        expect(nextRepeat("all")).toBe("one");
        expect(nextRepeat("one")).toBe("off");
    });

    it("cycleRepeat sends the next mode", async () => {
        const { fake, service } = await setup();
        await service.start();
        fake.emitState(live({ repeat: "off" }));
        await service.cycleRepeat();
        expect(fake.api.setRepeat).toHaveBeenCalledWith({ mode: "all" });
    });

    it("the other commands go to the plugin as they are", async () => {
        const { fake, service } = await setup();
        await service.next();
        await service.previous();
        await service.seekTo(1234.6);
        await service.setShuffle(true);
        await service.stop();
        expect(fake.api.next).toHaveBeenCalledTimes(1);
        expect(fake.api.previous).toHaveBeenCalledTimes(1);
        expect(fake.api.seekTo).toHaveBeenCalledWith({ positionMs: 1235 });
        expect(fake.api.setShuffle).toHaveBeenCalledWith({ on: true });
        expect(fake.api.stop).toHaveBeenCalledTimes(1);
    });

    it("volume forwards the direction", async () => {
        const { fake, service } = await setup();
        expect(await service.volume("up")).toEqual({ level: 7, max: 15 });
        expect(fake.api.adjustVolume).toHaveBeenCalledWith({ direction: "up" });
    });
});
