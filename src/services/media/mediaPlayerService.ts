/**
 * The app's side of the media player: starts an album from the library's
 * index and holds the snapshot the player screens read.
 *
 * The native service is master of what plays and where it stands; this
 * service only mirrors its state events into a snapshot and forwards the
 * person's commands. The JS index (MediaLibraryStore) stays master of
 * albums and tracks: playAlbum names the album by root and relative path,
 * with the index's tags and the texts the notification shows, and the
 * native side lists the folder again in the same order.
 *
 * With nothing active, the snapshot shows the last queue the service kept
 * (phase "restored": paused, read from the phone's storage), else nothing.
 * The native side is the only writer of resume positions; start(),
 * refresh() and each positionSaved event mirror the newer ones into the
 * index (positionSync).
 *
 * Nothing here starts playback except playAlbum and toggle, each called by
 * a person's tap: start() and refresh() read the state and play nothing.
 */

import { t } from "../../i18n";
import type {
    AlbumRef,
    LastSession,
    MediaPlayerPluginApi,
    NowPlaying,
    PlayAlbumRequest,
    PlayerState,
    PlayerStringsMap,
    RepeatMode,
    SavedPosition,
    TrackSkipped,
    VolumeLevel,
} from "../../plugins/mediaPlayerPlugin";
import type { MediaAlbum, MediaLibraryStore, MediaRoot } from "./mediaLibraryStore";
import { mirrorPositions } from "./positionSync";

/** How often a screen re-reads positionAt while a file plays. */
export const POSITION_TICK_MS = 500;

/**
 * live: a queue playing or about to; restored: nothing active, the last
 * queue the service kept shown paused (its queue lives only in the
 * phone's storage, so index and count are 0); empty: neither.
 */
export type PlayerPhase = "empty" | "restored" | "live";

/**
 * What the screens show. positionMs was read at at (Unix ms); positionAt
 * moves it on while playing. skipped is the last file the service could
 * not play, kept until another album starts. lastError is the code of the
 * last failed resume of a restored queue, null once something plays.
 */
export interface PlayerSnapshot {
    phase: PlayerPhase;
    playing: boolean;
    buffering: boolean;
    album: AlbumRef | null;
    index: number;
    count: number;
    item: NowPlaying | null;
    positionMs: number;
    at: number;
    shuffle: boolean;
    repeat: RepeatMode;
    skipped: TrackSkipped | null;
    lastError: string | null;
}

export type PlayOutcome = { kind: "playing" } | { kind: "failed"; code: string };

const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = { off: "all", all: "one", one: "off" };

/** The position of s at nowMs: moved on by the time since s.at while playing, capped at the duration. */
export function positionAt(s: PlayerSnapshot, nowMs: number): number {
    if (!s.playing) return s.positionMs;
    const moved = s.positionMs + Math.max(0, nowMs - s.at);
    return Math.min(moved, s.item?.durationMs ?? Infinity);
}

/** The repeat mode after m: off, then all, then one, then off again. */
export function nextRepeat(m: RepeatMode): RepeatMode {
    return REPEAT_CYCLE[m];
}

/** The texts the native service shows without the WebView, in the app's language. */
export function playerStrings(): PlayerStringsMap {
    return {
        channel: t("media.native.channel"),
        stop: t("media.native.stop"),
        resume_failed: t("media.native.resume_failed"),
    };
}

/** The album as the native service names it: by root and relative path. */
export function albumRefOf(album: MediaAlbum, root: MediaRoot): AlbumRef {
    return {
        albumId: album.id,
        albumName: album.name,
        rootId: root.id,
        rootKind: root.kind,
        rootUri: root.uri,
        relPath: album.relPath,
    };
}

/** The string `code` of a plugin rejection, "failed" when it carries none. */
export function codeOf(e: unknown): string {
    if (typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" && e.code !== "") {
        return e.code;
    }
    return "failed";
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[media] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

/** A snapshot with nothing in the player, read at at. */
export function emptySnapshot(at: number, skipped: TrackSkipped | null = null): PlayerSnapshot {
    return {
        phase: "empty",
        playing: false,
        buffering: false,
        album: null,
        index: 0,
        count: 0,
        item: null,
        positionMs: 0,
        at,
        shuffle: false,
        repeat: "off",
        skipped,
        lastError: null,
    };
}

/**
 * The last session shown paused: its album, file, title and position,
 * its modes. The kind and length of the file are not kept natively, so
 * the item reads as audio of unknown length.
 */
function restoredSnapshot(
    session: LastSession,
    at: number,
    skipped: TrackSkipped | null,
    lastError: string | null,
): PlayerSnapshot {
    return {
        phase: "restored",
        playing: false,
        buffering: false,
        album: session.album,
        index: 0,
        count: 0,
        item: { fileName: session.fileName, title: session.title, artist: null, kind: "audio", durationMs: null },
        positionMs: session.positionMs,
        at,
        shuffle: session.shuffle,
        repeat: session.repeat,
        skipped,
        lastError,
    };
}

export class MediaPlayerService {
    private current: PlayerSnapshot;
    private readonly subscribers = new Set<(s: PlayerSnapshot) => void>();
    private listening = false;
    /**
     * Counts the state changes; a lastSession read publishes only when no
     * state, forgetRoot or dismiss came while it waited.
     */
    private generation = 0;
    /** The mirror under way; the next one waits for it, so an older write never lands after a newer one. */
    private mirroring: Promise<void> = Promise.resolve();

    constructor(
        private readonly plugin: MediaPlayerPluginApi,
        private readonly store: MediaLibraryStore,
        private readonly now: () => number = () => Date.now(),
    ) {
        this.current = emptySnapshot(now());
    }

    /** Listens to the plugin's events once, then reads the state. Plays nothing. */
    async start(): Promise<void> {
        if (!this.listening) {
            this.listening = true;
            await this.plugin.addListener("state", (s) => {
                void this.apply(s);
            });
            await this.plugin.addListener("trackSkipped", (s) => this.skip(s));
            await this.plugin.addListener("positionSaved", (p) => {
                void this.mirror([p]);
            });
        }
        await this.refresh();
    }

    /**
     * Reads the state again, as on a return to the app, then mirrors the
     * positions the service saved meanwhile; adds no listener, plays nothing.
     */
    async refresh(): Promise<void> {
        await this.apply(await this.plugin.state());
        let saved: SavedPosition[];
        try {
            saved = (await this.plugin.positions()).positions;
        } catch (e) {
            warn("read positions", e);
            return;
        }
        await this.mirror(saved);
    }

    snapshot(): PlayerSnapshot {
        return this.current;
    }

    /** Calls fn at each change of the snapshot until the returned function is called. */
    subscribe(fn: (s: PlayerSnapshot) => void): () => void {
        this.subscribers.add(fn);
        return () => {
            this.subscribers.delete(fn);
        };
    }

    /**
     * Plays the album albumId: from startFile at 0 when given, else from
     * the start with fromStart, else from the stored position (the start
     * when there is none). An album or root no longer in the index fails
     * not_found without calling the plugin; a native refusal fails with
     * its code.
     */
    async playAlbum(albumId: string, opts: { fromStart?: boolean; startFile?: string } = {}): Promise<PlayOutcome> {
        const album = await this.store.getAlbum(albumId);
        const root = album ? await this.store.getRoot(album.rootId) : null;
        if (!album || !root) return { kind: "failed", code: "not_found" };
        let startFile: string | null = null;
        let positionMs = 0;
        if (opts.startFile) {
            startFile = opts.startFile;
        } else if (!opts.fromStart) {
            const position = await this.store.getPosition(albumId);
            if (position) {
                startFile = position.fileName;
                positionMs = Math.max(0, Math.round(position.positionMs));
            }
        }
        const tags: PlayAlbumRequest["tags"] = {};
        for (const track of await this.store.listTracks(albumId)) {
            tags[track.fileName] = { title: track.title, artist: track.artist };
        }
        const request: PlayAlbumRequest = {
            album: albumRefOf(album, root),
            startFile,
            positionMs,
            tags,
            strings: playerStrings(),
        };
        this.publish({ ...this.current, skipped: null, lastError: null });
        try {
            await this.plugin.playAlbum(request);
        } catch (e) {
            return { kind: "failed", code: codeOf(e) };
        }
        return { kind: "playing" };
    }

    /**
     * Pauses a playing player, plays a paused one; a restored queue is
     * resumed from its file and position (resumeLast), and a refusal is
     * kept in lastError rather than thrown.
     */
    async toggle(): Promise<void> {
        if (this.current.phase === "restored") {
            this.publish({ ...this.current, lastError: null });
            try {
                await this.plugin.resumeLast({ strings: playerStrings() });
            } catch (e) {
                if (this.current.phase === "restored") this.publish({ ...this.current, lastError: codeOf(e) });
            }
            return;
        }
        if (this.current.playing) await this.plugin.pause();
        else await this.plugin.play();
    }

    async next(): Promise<void> {
        await this.plugin.next();
    }

    async previous(): Promise<void> {
        await this.plugin.previous();
    }

    async seekTo(positionMs: number): Promise<void> {
        await this.plugin.seekTo({ positionMs: Math.max(0, Math.round(positionMs)) });
    }

    async setShuffle(on: boolean): Promise<void> {
        await this.plugin.setShuffle({ on });
    }

    /** Sends the repeat mode after the current one (nextRepeat). */
    async cycleRepeat(): Promise<void> {
        await this.plugin.setRepeat({ mode: nextRepeat(this.current.repeat) });
    }

    async stop(): Promise<void> {
        await this.plugin.stop();
    }

    /** One step of the music stream's volume; resolves the new level. */
    async volume(direction: "up" | "down"): Promise<VolumeLevel> {
        return this.plugin.adjustVolume({ direction });
    }

    /**
     * Stops the album of a removed root and forgets the root's positions
     * and last queue natively; the bar empties when its album was of that
     * root, even when the plugin rejects (the root is gone from the index).
     */
    async forgetRoot(rootId: string): Promise<void> {
        try {
            await this.plugin.forgetRoot({ rootId });
        } finally {
            if (this.current.album?.rootId === rootId) {
                this.generation++;
                this.publish(emptySnapshot(this.now(), null));
            }
        }
    }

    /** Stops and clears the queue and forgets the last queue, then empties the bar. */
    async dismiss(): Promise<void> {
        await this.plugin.dismiss();
        this.generation++;
        this.publish(emptySnapshot(this.now(), null));
    }

    /**
     * A state from the plugin: live when active; else the last session,
     * read from the phone's storage, shown paused, or empty without one
     * (or when it cannot be read). A read overtaken by a later change
     * publishes nothing. The skipped file stays; lastError stays on a
     * restored queue and goes when it empties or plays.
     */
    private async apply(s: PlayerState): Promise<void> {
        const generation = ++this.generation;
        if (!s.active) {
            let session: LastSession | null = null;
            try {
                session = (await this.plugin.lastSession()).session;
            } catch (e) {
                warn("read last session", e);
            }
            if (generation !== this.generation) return;
            const { skipped, lastError } = this.current;
            this.publish(session ? restoredSnapshot(session, s.at, skipped, lastError) : emptySnapshot(s.at, skipped));
            return;
        }
        this.publish({
            phase: "live",
            playing: s.playing,
            buffering: s.buffering,
            album: s.album,
            index: s.index,
            count: s.count,
            item: s.item,
            positionMs: s.positionMs,
            at: s.at,
            shuffle: s.shuffle,
            repeat: s.repeat,
            skipped: this.current.skipped,
            lastError: null,
        });
    }

    /**
     * Mirrors native positions into the index after the mirror under way;
     * a failure is logged, and the next refresh reads them again.
     */
    private mirror(native: SavedPosition[]): Promise<void> {
        this.mirroring = this.mirroring.then(async () => {
            try {
                await mirrorPositions(native, this.store);
            } catch (e) {
                warn("mirror positions", e);
            }
        });
        return this.mirroring;
    }

    private skip(s: TrackSkipped): void {
        this.publish({ ...this.current, skipped: s });
    }

    private publish(s: PlayerSnapshot): void {
        this.current = s;
        for (const fn of [...this.subscribers]) fn(s);
    }
}
