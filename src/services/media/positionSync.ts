/**
 * Mirrors the positions the native player saved into the library's index
 * (media_positions), so the album page reads where each album resumes.
 *
 * The native service is the only writer of positions: it saves them while
 * it plays, with the app open or closed. The index keeps a copy, and a
 * native entry replaces the stored row only when it is newer. updatedAt is
 * an ISO time in UTC with milliseconds on both sides (Date.toISOString()
 * and the service's IsoTime), so string order is time order. A native
 * entry whose fileName is null marks an album played to its end: it
 * clears the stored row, so the album starts over.
 */

import type { SavedPosition } from "../../plugins/mediaPlayerPlugin";
import type { MediaLibraryStore, MediaPosition } from "./mediaLibraryStore";

/** The rows to write (set) and the albums whose row to delete (clear). */
export interface PositionWrites {
    set: MediaPosition[];
    clear: string[];
}

/**
 * What the native entries change in the stored rows (by album id): an
 * entry newer than its row, or without a row, is set, or cleared when it
 * is a tombstone (only where a row exists); an older or equal one changes
 * nothing.
 */
export function positionWrites(native: SavedPosition[], stored: ReadonlyMap<string, MediaPosition>): PositionWrites {
    const writes: PositionWrites = { set: [], clear: [] };
    for (const p of native) {
        const row = stored.get(p.albumId);
        if (row && !(p.updatedAt > row.updatedAt)) continue;
        if (p.fileName === null) {
            if (row) writes.clear.push(p.albumId);
            continue;
        }
        writes.set.push({
            albumId: p.albumId,
            rootId: p.rootId,
            fileName: p.fileName,
            positionMs: p.positionMs,
            updatedAt: p.updatedAt,
        });
    }
    return writes;
}

/** Reads the stored row of each native entry's album, applies positionWrites, and returns what it wrote. */
export async function mirrorPositions(native: SavedPosition[], store: MediaLibraryStore): Promise<PositionWrites> {
    const stored = new Map<string, MediaPosition>();
    for (const p of native) {
        if (stored.has(p.albumId)) continue;
        const row = await store.getPosition(p.albumId);
        if (row) stored.set(p.albumId, row);
    }
    const writes = positionWrites(native, stored);
    for (const p of writes.set) await store.setPosition(p);
    for (const albumId of writes.clear) await store.clearPosition(albumId);
    return writes;
}
