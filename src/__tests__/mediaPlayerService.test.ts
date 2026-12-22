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
    playerStrings,
    positionAt,
} from "../services/media/mediaPlayerService";
import type {
    AlbumRef,
    LastSession,
    MediaPlayerPluginApi,
    MirrorAlbum,
    MirrorRoot,
    PlayAlbumRequest,
    PlayerState,
    PlayerStringsMap,
    SavedPosition,
    TagActionDone,
    TagLockMode,
    TrackSkipped,
    VideoModeChange,
    VideoModeRequest,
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
    const savedListeners: ((p: SavedPosition) => void)[] = [];
    const videoListeners: ((e: VideoModeChange) => void)[] = [];
    const current = { state: state(), playError: null as unknown, tagError: null as unknown };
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
        setVideoMode: vi.fn(async (_o: VideoModeRequest): Promise<void> => undefined),
        mirrorLibrary: vi.fn(async (_o: { roots: MirrorRoot[]; albums: MirrorAlbum[]; strings: PlayerStringsMap }): Promise<void> => undefined),
        tagAction: vi.fn(async (_o: { text: string }): Promise<TagActionDone> => {
            if (current.tagError !== null) throw current.tagError;
            return { done: "session" };
        }),
        tagLock: vi.fn(async (): Promise<{ mode: TagLockMode }> => ({ mode: "play" })),
        setTagLock: vi.fn(async (_o: { mode: TagLockMode }): Promise<void> => undefined),
        addListener: vi.fn(async (
            event: "state" | "trackSkipped" | "positionSaved" | "videoMode",
            fn:
                | ((s: PlayerState) => void)
                | ((s: TrackSkipped) => void)
                | ((p: SavedPosition) => void)
                | ((e: VideoModeChange) => void),
        ): Promise<PluginListenerHandle> => {
            if (event === "state") stateListeners.push(fn as (s: PlayerState) => void);
            else if (event === "trackSkipped") skipListeners.push(fn as (s: TrackSkipped) => void);
            else if (event === "videoMode") videoListeners.push(fn as (e: VideoModeChange) => void);
            else savedListeners.push(fn as (p: SavedPosition) => void);
            return { remove: async () => undefined };
        }),
    };
    const plugin: MediaPlayerPluginApi = api;
    const emitState = (s: PlayerState) => stateListeners.forEach((fn) => fn(s));
    const emitSkipped = (s: TrackSkipped) => skipListeners.forEach((fn) => fn(s));
    const emitSaved = (p: SavedPosition) => savedListeners.forEach((fn) => fn(p));
    const emitVideoMode = (e: VideoModeChange) => videoListeners.forEach((fn) => fn(e));
    return { api, plugin, current, level, emitState, emitSkipped, emitSaved, emitVideoMode };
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

/** Lets the reads an event started (lastSession, the store) end. */
const settle = () => new Promise((r) => setTimeout(r, 0));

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
    lastError: null,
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
            strings: {
                channel: t("media.native.channel"),
                stop: t("media.native.stop"),
                resume_failed: t("media.native.resume_failed"),
                close_video: t("media.native.close_video"),
                video_window: t("media.native.video_window"),
                reduce_video: t("media.native.reduce_video"),
                enlarge_video: t("media.native.enlarge_video"),
                full_screen: t("media.player.full_screen"),
                move_left: t("media.native.move_left"),
                move_right: t("media.native.move_right"),
                tag_not_found: t("media.native.tag_not_found", { name: "{name}" }),
                tag_ambiguous: t("media.native.tag_ambiguous", { name: "{name}" }),
                tag_unreadable: t("media.native.tag_unreadable"),
                tag_denied: t("media.native.tag_denied"),
                tag_failed: t("media.native.tag_failed"),
                tag_nothing: t("media.native.tag_nothing"),
                tag_unlock_first: t("media.native.tag_unlock_first"),
            },
        });
    });

    it("playerStrings carries the tag texts with their {name} placeholder", () => {
        const s = playerStrings();
        expect(s.tag_not_found).toBe("Album introuvable : {name}");
        expect(s.tag_ambiguous).toBe("Plusieurs albums « {name} » : ouvrez l'appli pour choisir.");
        expect(s.tag_unreadable).toBe("Ce tag média n'est pas lisible.");
        expect(s.tag_denied).toBe("L'accès au dossier de l'album a été retiré : ouvrez l'appli.");
        expect(s.tag_failed).toBe("Le tag média n'a pas pu lancer la lecture.");
        expect(s.tag_nothing).toBe("Rien ne joue.");
        expect(s.tag_unlock_first).toBe("Déverrouillez le téléphone, puis touchez le tag à nouveau.");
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
        await settle();
        expect(service.snapshot().phase).toBe("empty");
        expect(seen).toHaveLength(2);
        unsubscribe();
        fake.emitState(live());
        expect(seen).toHaveLength(2);
    });

    it("start mirrors the library once and plays nothing", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        expect(fake.api.mirrorLibrary).toHaveBeenCalledTimes(1);
        expect(fake.api.mirrorLibrary.mock.calls[0][0]).toEqual({
            roots: [{ id: ROOT_ID, kind: "saf", uri: ROOT_URI, name: "Music" }],
            albums: [{ id, rootId: ROOT_ID, relPath: "Disc 2", name: "Disc 2" }],
            strings: playerStrings(),
        });
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
        expect(fake.api.play).not.toHaveBeenCalled();
        expect(fake.api.resumeLast).not.toHaveBeenCalled();
        await service.mirrorLibrary();
        expect(fake.api.mirrorLibrary).toHaveBeenCalledTimes(2);
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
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
        await settle();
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

    it("tagAction passes the text and maps a refusal to its code", async () => {
        const { fake, service } = await setup();
        const text = '{"t":"erplibre.media","v":1,"a":"toggle"}';
        expect(await service.tagAction(text)).toEqual({ kind: "playing" });
        expect(fake.api.tagAction).toHaveBeenCalledWith({ text });
        fake.current.tagError = { code: "nothing_playing" };
        expect(await service.tagAction(text)).toEqual({ kind: "failed", code: "nothing_playing" });
        fake.current.tagError = new Error("x");
        expect(await service.tagAction(text)).toEqual({ kind: "failed", code: "failed" });
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
        expect(fake.api.play).not.toHaveBeenCalled();
    });
});

describe("MediaPlayerService resume", () => {
    const session = (albumRef: AlbumRef): LastSession => ({
        album: albumRef,
        fileName: "10 a.flac",
        positionMs: 61_000,
        shuffle: false,
        repeat: "all",
        title: "Dix",
        single: false,
    });

    const refOf = (id: string, rootId = ROOT_ID): AlbumRef => ({
        albumId: id,
        albumName: "Disc 2",
        rootId,
        rootKind: "saf",
        rootUri: ROOT_URI,
        relPath: "Disc 2",
    });

    it("restoring the last queue at launch plays nothing", async () => {
        const { fake, service, id } = await setup();
        fake.api.lastSession.mockResolvedValue({ session: session(refOf(id)) });
        await service.start();
        const s = service.snapshot();
        expect(s.phase).toBe("restored");
        expect(s.item?.title).toBe("Dix");
        expect(s.item?.fileName).toBe("10 a.flac");
        expect(s.positionMs).toBe(61_000);
        expect(s.repeat).toBe("all");
        expect(s.album?.albumId).toBe(id);
        expect(s.playing).toBe(false);
        expect(fake.api.play).not.toHaveBeenCalled();
        expect(fake.api.resumeLast).not.toHaveBeenCalled();
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
    });

    it("start mirrors the positions saved while the app was closed", async () => {
        const { store, fake, service, id } = await setup();
        await store.setPosition({ albumId: id, rootId: ROOT_ID, fileName: "2 b.flac", positionMs: 5000, updatedAt: UPDATED });
        const newer: SavedPosition = {
            albumId: id,
            rootId: ROOT_ID,
            fileName: "10 a.flac",
            positionMs: 61_000,
            updatedAt: "2026-01-01T00:00:01.000Z",
        };
        fake.api.positions.mockResolvedValue({ positions: [newer] });
        await service.start();
        expect(await store.getPosition(id)).toEqual(newer);
    });

    it("a saved-position event is mirrored", async () => {
        const { store, fake, service, id } = await setup();
        await service.start();
        const saved: SavedPosition = {
            albumId: id,
            rootId: ROOT_ID,
            fileName: "2 b.flac",
            positionMs: 12_000,
            updatedAt: "2026-01-02T00:00:00.000Z",
        };
        fake.emitSaved(saved);
        await vi.waitFor(async () => expect(await store.getPosition(id)).toEqual(saved));
    });

    it("after Stop the bar shows the stopped queue paused", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(live({ album: refOf(id) }));
        expect(service.snapshot().phase).toBe("live");
        fake.api.lastSession.mockResolvedValue({ session: session(refOf(id)) });
        fake.emitState(state({ active: false, count: 2 }));
        await settle();
        expect(service.snapshot().phase).toBe("restored");
        expect(service.snapshot().playing).toBe(false);
        fake.emitState(live({ album: refOf(id) }));
        fake.api.lastSession.mockResolvedValue({ session: null });
        fake.emitState(state({ active: false }));
        await settle();
        expect(service.snapshot().phase).toBe("empty");
        expect(fake.api.play).not.toHaveBeenCalled();
    });

    it("a live state that arrives while the last session is read wins", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        let answer: (v: { session: LastSession | null }) => void = () => {};
        fake.api.lastSession.mockImplementationOnce(() => new Promise((r) => (answer = r)));
        fake.emitState(state({ active: false }));
        fake.emitState(live({ album: refOf(id) }));
        answer({ session: session(refOf(id)) });
        await settle();
        expect(service.snapshot().phase).toBe("live");
    });

    it("refresh reads the last session too", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        expect(service.snapshot().phase).toBe("empty");
        fake.api.lastSession.mockResolvedValue({ session: session(refOf(id)) });
        await service.refresh();
        expect(service.snapshot().phase).toBe("restored");
        expect(fake.api.positions).toHaveBeenCalledTimes(2);
        expect(fake.api.play).not.toHaveBeenCalled();
    });

    it("the strings carry the resume notice", () => {
        expect(playerStrings()).toMatchObject({
            channel: t("media.native.channel"),
            stop: t("media.native.stop"),
            resume_failed: t("media.native.resume_failed"),
        });
    });

    it("toggle on a restored queue resumes it with the strings", async () => {
        const { fake, service, id } = await setup();
        fake.api.lastSession.mockResolvedValue({ session: session(refOf(id)) });
        await service.start();
        await service.toggle();
        expect(fake.api.resumeLast).toHaveBeenCalledTimes(1);
        expect(fake.api.resumeLast).toHaveBeenCalledWith({ strings: playerStrings() });
        expect(fake.api.play).not.toHaveBeenCalled();
        expect(service.snapshot().lastError).toBeNull();
        fake.api.resumeLast.mockRejectedValueOnce({ code: "not_found" });
        await service.toggle();
        expect(service.snapshot().lastError).toBe("not_found");
        expect(service.snapshot().phase).toBe("restored");
        fake.emitState(live({ album: refOf(id) }));
        expect(service.snapshot().lastError).toBeNull();
    });

    it("a restored single session shows and resumes like any other", async () => {
        const { fake, service, id } = await setup();
        const alone: LastSession = { ...session(refOf(id)), single: true };
        fake.api.lastSession.mockResolvedValue({ session: alone });
        await service.start();
        const s = service.snapshot();
        expect(s.phase).toBe("restored");
        expect(s.item?.fileName).toBe("10 a.flac");
        expect(s.positionMs).toBe(61_000);
        expect(s.lastError).toBeNull();
        await service.toggle();
        expect(fake.api.resumeLast).toHaveBeenCalledTimes(1);
        expect(fake.api.playAlbum).not.toHaveBeenCalled();
    });

    it("dismiss empties the bar", async () => {
        const { fake, service, id } = await setup();
        fake.api.lastSession.mockResolvedValue({ session: session(refOf(id)) });
        await service.start();
        expect(service.snapshot().phase).toBe("restored");
        await service.dismiss();
        expect(fake.api.dismiss).toHaveBeenCalledTimes(1);
        expect(service.snapshot().phase).toBe("empty");
    });

    it("forgetting the playing root empties it, another root leaves it", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(live({ album: refOf(id, "r1") }));
        await service.forgetRoot("r2");
        expect(service.snapshot().phase).toBe("live");
        await service.forgetRoot("r1");
        expect(service.snapshot().phase).toBe("empty");
        expect(fake.api.forgetRoot).toHaveBeenCalledTimes(2);
        expect(fake.api.forgetRoot).toHaveBeenLastCalledWith({ rootId: "r1" });
    });
});

describe("MediaPlayerService position mirror", () => {
    it("a saved-position event during the start's mirror is written after it", async () => {
        const { store, fake, service, id } = await setup();
        const older: SavedPosition = { albumId: id, rootId: ROOT_ID, fileName: "2 b.flac", positionMs: 1000, updatedAt: "2026-01-02T00:00:00.000Z" };
        const newer: SavedPosition = { ...older, positionMs: 9000, updatedAt: "2026-01-02T00:00:09.000Z" };
        fake.api.positions.mockResolvedValueOnce({ positions: [older] });
        const read = store.getPosition.bind(store);
        let open: () => void = () => {};
        const gate = new Promise<void>((r) => (open = r));
        const getPosition = vi.spyOn(store, "getPosition").mockImplementationOnce(async (albumId) => {
            const row = await read(albumId);
            await gate;
            return row;
        });
        const started = service.start();
        await vi.waitFor(() => expect(getPosition).toHaveBeenCalledTimes(1));
        fake.emitSaved(newer);
        await settle();
        open();
        await started;
        await vi.waitFor(() => expect(getPosition).toHaveBeenCalledTimes(2));
        await settle();
        expect(await store.getPosition(id)).toEqual(newer);
    });

    it("a refused positions read leaves the snapshot and the index as they are", async () => {
        const { store, fake, service, id } = await setup();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        fake.api.positions.mockRejectedValueOnce(new Error("closed"));
        await expect(service.start()).resolves.toBeUndefined();
        expect(service.snapshot().phase).toBe("empty");
        expect(await store.getPosition(id)).toBeNull();
    });
});

describe("MediaPlayerService video placement", () => {
    const RECT = { x: 0, y: 56, width: 360, height: 202.5 };

    const refOf = (id: string): AlbumRef => ({
        albumId: id,
        albumName: "Disc 2",
        rootId: ROOT_ID,
        rootKind: "saf",
        rootUri: ROOT_URI,
        relPath: "Disc 2",
    });

    const video = (id: string, fileName = "v.mp4", index = 1): PlayerState => live({
        album: refOf(id),
        index,
        item: { fileName, title: fileName, artist: null, kind: "video", durationMs: 60_000 },
    });

    const modes = (fake: ReturnType<typeof fakePlayer>): VideoModeRequest[] =>
        fake.api.setVideoMode.mock.calls.map((call) => call[0]);

    it("a video item elsewhere asks the floating window once", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(video(id));
        fake.emitState(video(id));
        expect(modes(fake)).toEqual([{ mode: "floating" }]);
    });

    it("an audio item asks nothing", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(live({ album: refOf(id) }));
        fake.emitState(state({ active: false }));
        await settle();
        expect(fake.api.setVideoMode).not.toHaveBeenCalled();
    });

    it("the player screen asks inline with its rect, and floating again when left", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(video(id));
        service.enterPlayerScreen();
        service.showInline(RECT);
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "inline", rect: RECT });
        service.showInline({ ...RECT });
        expect(fake.api.setVideoMode).toHaveBeenCalledTimes(2);
        service.showInline({ ...RECT, y: 20 });
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "inline", rect: { ...RECT, y: 20 } });
        service.leaveInline();
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "floating" });
    });

    it("a video starting on the player screen waits for its box, never floating", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        service.enterPlayerScreen();
        fake.emitState(video(id));
        expect(fake.api.setVideoMode).not.toHaveBeenCalled();
        service.showInline(RECT);
        expect(modes(fake)).toEqual([{ mode: "inline", rect: RECT }]);
    });

    it("a native tap on the floating window is the only way to full screen besides the button", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(video(id));
        service.enterPlayerScreen();
        service.showInline(RECT);
        service.leaveInline();
        fake.emitState(video(id, "w.mp4", 0));
        fake.emitState(live({ album: refOf(id) }));
        fake.emitState(video(id));
        expect(modes(fake).some((m) => m.mode === "full")).toBe(false);
        const before = fake.api.setVideoMode.mock.calls.length;
        fake.emitVideoMode({ mode: "full", by: "tap" });
        fake.emitState(video(id));
        expect(fake.api.setVideoMode).toHaveBeenCalledTimes(before);
        fake.emitState(live({ album: refOf(id) }));
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "none" });
        fake.emitState(video(id, "w.mp4", 0));
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "floating" });
        await service.enterFull();
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "full" });
        const full = fake.api.setVideoMode.mock.calls.length;
        fake.emitVideoMode({ mode: "floating", by: "exit_full" });
        fake.emitState(video(id, "w.mp4", 0));
        expect(fake.api.setVideoMode).toHaveBeenCalledTimes(full);
    });

    it("full screen is asked only for a video", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(live({ album: refOf(id) }));
        await service.enterFull();
        expect(fake.api.setVideoMode).not.toHaveBeenCalled();
    });

    it("closing the window keeps that item as sound", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.emitState(video(id));
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "floating" });
        fake.emitVideoMode({ mode: "none", by: "close" });
        fake.emitState(video(id));
        expect(fake.api.setVideoMode).toHaveBeenCalledTimes(1);
        fake.emitState(video(id, "w.mp4", 2));
        expect(fake.api.setVideoMode).toHaveBeenLastCalledWith({ mode: "floating" });
        expect(fake.api.setVideoMode).toHaveBeenCalledTimes(2);
    });

    it("a closed PiP keeps that item as sound", async () => {
        const { fake, service, id } = await setup();
        await service.start();
        fake.current.state = video(id);
        fake.emitState(video(id));
        expect(modes(fake)).toEqual([{ mode: "floating" }]);
        fake.emitVideoMode({ mode: "none", by: "close" });
        await service.refresh();
        fake.emitState(video(id));
        expect(modes(fake)).toEqual([{ mode: "floating" }]);
        fake.emitState(video(id, "w.mp4", 2));
        expect(modes(fake)).toEqual([{ mode: "floating" }, { mode: "floating" }]);
    });

    it("a refused mode is asked again at the next change", async () => {
        const { fake, service, id } = await setup();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        await service.start();
        fake.api.setVideoMode.mockRejectedValueOnce({ code: "unavailable" });
        fake.emitState(video(id));
        await settle();
        fake.emitState(video(id));
        expect(modes(fake)).toEqual([{ mode: "floating" }, { mode: "floating" }]);
    });

    it("the strings carry the video window labels", async () => {
        const { fake, service, id } = await setup();
        await service.playAlbum(id);
        expect(sent(fake).strings).toMatchObject({
            close_video: t("media.native.close_video"),
            video_window: t("media.native.video_window"),
            reduce_video: t("media.native.reduce_video"),
            enlarge_video: t("media.native.enlarge_video"),
            full_screen: t("media.player.full_screen"),
            move_left: t("media.native.move_left"),
            move_right: t("media.native.move_right"),
        });
    });
});
