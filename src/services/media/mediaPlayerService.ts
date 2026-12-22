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
 * Nothing here starts playback except playAlbum and toggle, each called by
 * a person's tap: start() and refresh() read the state and play nothing.
 */

import { t } from "../../i18n";
import type {
    AlbumRef,
    MediaPlayerPluginApi,
    NowPlaying,
    PlayAlbumRequest,
    PlayerState,
    PlayerStringsMap,
    RepeatMode,
    TrackSkipped,
    VolumeLevel,
} from "../../plugins/mediaPlayerPlugin";
import type { MediaAlbum, MediaLibraryStore, MediaRoot } from "./mediaLibraryStore";

/** How often a screen re-reads positionAt while a file plays. */
export const POSITION_TICK_MS = 500;

/** live: a queue playing or about to; empty: nothing playing (no service, stopped, ended). */
export type PlayerPhase = "empty" | "live";

/**
 * What the screens show. positionMs was read at at (Unix ms); positionAt
 * moves it on while playing. skipped is the last file the service could
 * not play, kept until another album starts.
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

function emptySnapshot(at: number, skipped: TrackSkipped | null): PlayerSnapshot {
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
    };
}

export class MediaPlayerService {
    private current: PlayerSnapshot;
    private readonly subscribers = new Set<(s: PlayerSnapshot) => void>();
    private listening = false;

    constructor(
        private readonly plugin: MediaPlayerPluginApi,
        private readonly store: MediaLibraryStore,
        now: () => number = () => Date.now(),
    ) {
        this.current = emptySnapshot(now(), null);
    }

    /** Listens to the plugin's events once, then reads the state. Plays nothing. */
    async start(): Promise<void> {
        if (!this.listening) {
            this.listening = true;
            await this.plugin.addListener("state", (s) => this.apply(s));
            await this.plugin.addListener("trackSkipped", (s) => this.skip(s));
        }
        await this.refresh();
    }

    /** Reads the state again, as on a return to the app; adds no listener, plays nothing. */
    async refresh(): Promise<void> {
        this.apply(await this.plugin.state());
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
        this.publish({ ...this.current, skipped: null });
        try {
            await this.plugin.playAlbum(request);
        } catch (e) {
            return { kind: "failed", code: codeOf(e) };
        }
        return { kind: "playing" };
    }

    /** Pauses a playing player, plays a paused one. */
    async toggle(): Promise<void> {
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

    /** A state from the plugin: live when active, else empty; the skipped file stays. */
    private apply(s: PlayerState): void {
        if (!s.active) {
            this.publish(emptySnapshot(s.at, this.current.skipped));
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
        });
    }

    private skip(s: TrackSkipped): void {
        this.publish({ ...this.current, skipped: s });
    }

    private publish(s: PlayerSnapshot): void {
        this.current = s;
        for (const fn of [...this.subscribers]) fn(s);
    }
}
