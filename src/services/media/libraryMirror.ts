/**
 * The native copy of the library's roots and albums, which a media tag
 * read with the app closed searches for its album: the index lives in the
 * SQLCipher base opened from JS, out of the native player's reach.
 *
 * mirrorPayload builds what the plugin's mirrorLibrary stores: the roots'
 * id, kind, URI and name, the albums' id, root, folder path and name (no
 * file, no cover), and the player's texts. LibraryMirrorSync sends it,
 * read fresh from the index at each write; a burst of schedule() calls
 * gives at most one write in flight and one more after it, which reads
 * the index once the first ends and so carries every change of the burst.
 */

import type {
    MediaPlayerPluginApi,
    MirrorAlbum,
    MirrorRoot,
    PlayerStringsMap,
} from "../../plugins/mediaPlayerPlugin";
import type { MediaAlbum, MediaLibraryStore, MediaRoot } from "./mediaLibraryStore";

/** The most albums the native mirror takes (LibraryMirror.MAX_ALBUMS). */
export const MAX_MIRRORED_ALBUMS = 20_000;

export interface MirrorPayload {
    roots: MirrorRoot[];
    albums: MirrorAlbum[];
    strings: PlayerStringsMap;
}

/**
 * The mirror of roots and albums: every root, and the albums whose root is
 * among them, in their order, the first MAX_MIRRORED_ALBUMS only. Pure.
 */
export function mirrorPayload(roots: MediaRoot[], albums: MediaAlbum[], strings: PlayerStringsMap): MirrorPayload {
    const listed = new Set(roots.map((r) => r.id));
    return {
        roots: roots.map((r) => ({ id: r.id, kind: r.kind, uri: r.uri, name: r.name })),
        albums: albums
            .filter((a) => listed.has(a.rootId))
            .slice(0, MAX_MIRRORED_ALBUMS)
            .map((a) => ({ id: a.id, rootId: a.rootId, relPath: a.relPath, name: a.name })),
        strings,
    };
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[media] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

export class LibraryMirrorSync {
    /** The write under way; null when none. */
    private running: Promise<void> | null = null;
    /** The write queued behind it, shared by every schedule() meanwhile; null when none. */
    private queued: Promise<void> | null = null;

    constructor(
        private readonly store: Pick<MediaLibraryStore, "listRoots" | "listAlbums">,
        private readonly plugin: Pick<MediaPlayerPluginApi, "mirrorLibrary">,
        private readonly strings: () => PlayerStringsMap,
    ) {}

    /**
     * Writes the mirror now, or once the write under way ends; resolves
     * when that write ends and never rejects: a failure is logged, and the
     * next change of the index writes again.
     */
    schedule(): Promise<void> {
        if (this.queued) return this.queued;
        if (!this.running) return this.begin();
        this.queued = this.running.then(() => {
            this.queued = null;
            return this.begin();
        });
        return this.queued;
    }

    private begin(): Promise<void> {
        const run = this.write().finally(() => {
            if (this.running === run) this.running = null;
        });
        this.running = run;
        return run;
    }

    private async write(): Promise<void> {
        try {
            const roots = await this.store.listRoots();
            const albums = await this.store.listAlbums();
            await this.plugin.mirrorLibrary(mirrorPayload(roots, albums, this.strings()));
        } catch (e) {
            warn("mirror library", e);
        }
    }
}
