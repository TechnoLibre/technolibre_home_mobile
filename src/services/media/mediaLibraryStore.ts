/**
 * The media library's index in SQLite (tables made by migration
 * 2026122203, DatabaseService.createMediaLibraryTables).
 *
 * - `media_roots`: one row per source, a folder tree chosen in Android's
 *   picker (`saf`, its tree URI as the persisted grant stores it), the
 *   phone's whole MediaStore (`mediastore`) or the songs received by NFC
 *   (`received`, the MediaStore rows under Music/ERPLibre/Reçus/); when it
 *   was last scanned and how that scan failed (`denied`, `gone`,
 *   `failed`), null when it did not.
 * - `media_albums`: one row per folder holding audio or video, with its
 *   counts, total duration, cover, the signature a rescan compares and the
 *   folded text the search reads.
 * - `media_tracks`: the files of an album, keyed by album and file name,
 *   with their tags once read (`tags` pending, done or failed).
 * - `media_positions`: where each album was left. A rescan
 *   (replaceRootIndex) never touches it, so the position outlives any
 *   number of rescans; only deleteRoot and clearPosition remove a row.
 *
 * Every SELECT reads whole rows and the order is applied here with
 * naturalOrder.ts, so the order the screens show is the one the native
 * queue rebuilds. Timestamps are ISO-8601 strings, sizes in bytes,
 * modification times in Unix ms, durations and positions in ms.
 */

import { DatabaseService } from "../databaseService";
import { fileOrder, naturalCompare, sortedBy } from "./naturalOrder";

export type MediaRootKind = "saf" | "mediastore" | "received";
export type MediaScanError = "denied" | "gone" | "failed";
export type MediaKind = "audio" | "video";
export type TagState = "pending" | "done" | "failed";

export interface MediaRoot {
    id: string;
    kind: MediaRootKind;
    uri: string;
    name: string;
    writable: boolean;
    addedAt: string;
    scannedAt: string | null;
    scanError: MediaScanError | null;
}

export interface MediaTrack {
    albumId: string;
    fileName: string;
    rootId: string;
    uri: string;
    kind: MediaKind;
    mime: string | null;
    size: number | null;
    lastModified: number | null;
    durationMs: number | null;
    title: string | null;
    artist: string | null;
    album: string | null;
    tags: TagState;
}

export interface MediaAlbum {
    id: string;
    rootId: string;
    relPath: string;
    name: string;
    trackCount: number;
    audioCount: number;
    videoCount: number;
    durationMs: number;
    artist: string | null;
    coverUri: string | null;
    signature: string;
    searchText: string;
    updatedAt: string;
}

export interface MediaPosition {
    albumId: string;
    rootId: string;
    fileName: string;
    positionMs: number;
    updatedAt: string;
}

interface RootRow {
    id: string;
    kind: MediaRootKind;
    uri: string;
    name: string;
    writable: number;
    added_at: string;
    scanned_at: string | null;
    scan_error: MediaScanError | null;
}

interface AlbumRow {
    id: string;
    root_id: string;
    rel_path: string;
    name: string;
    track_count: number;
    audio_count: number;
    video_count: number;
    duration_ms: number | null;
    artist: string | null;
    cover_uri: string | null;
    signature: string;
    search_text: string;
    updated_at: string;
}

interface TrackRow {
    album_id: string;
    file_name: string;
    root_id: string;
    uri: string;
    kind: MediaKind;
    mime: string | null;
    size: number | null;
    last_modified: number | null;
    duration_ms: number | null;
    title: string | null;
    artist: string | null;
    album: string | null;
    tags: TagState | null;
}

interface PositionRow {
    album_id: string;
    root_id: string;
    file_name: string;
    position_ms: number;
    updated_at: string;
}

interface Statement {
    statement: string;
    values: (string | number | null)[];
}

const rowToRoot = (r: RootRow): MediaRoot => ({
    id: r.id,
    kind: r.kind,
    uri: r.uri,
    name: r.name,
    writable: Number(r.writable) === 1,
    addedAt: r.added_at,
    scannedAt: r.scanned_at ?? null,
    scanError: r.scan_error ?? null,
});

const rowToAlbum = (r: AlbumRow): MediaAlbum => ({
    id: r.id,
    rootId: r.root_id,
    relPath: r.rel_path,
    name: r.name,
    trackCount: r.track_count,
    audioCount: r.audio_count,
    videoCount: r.video_count,
    durationMs: r.duration_ms ?? 0,
    artist: r.artist ?? null,
    coverUri: r.cover_uri ?? null,
    signature: r.signature,
    searchText: r.search_text,
    updatedAt: r.updated_at,
});

const rowToTrack = (r: TrackRow): MediaTrack => ({
    albumId: r.album_id,
    fileName: r.file_name,
    rootId: r.root_id,
    uri: r.uri,
    kind: r.kind,
    mime: r.mime ?? null,
    size: r.size ?? null,
    lastModified: r.last_modified ?? null,
    durationMs: r.duration_ms ?? null,
    title: r.title ?? null,
    artist: r.artist ?? null,
    album: r.album ?? null,
    tags: r.tags ?? "pending",
});

const rowToPosition = (r: PositionRow): MediaPosition => ({
    albumId: r.album_id,
    rootId: r.root_id,
    fileName: r.file_name,
    positionMs: r.position_ms,
    updatedAt: r.updated_at,
});

const insertAlbum = (a: MediaAlbum): Statement => ({
    statement: "INSERT OR REPLACE INTO media_albums (id, root_id, rel_path, name, track_count, audio_count, video_count, duration_ms, artist, cover_uri, signature, search_text, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    values: [a.id, a.rootId, a.relPath, a.name, a.trackCount, a.audioCount, a.videoCount, a.durationMs,
        a.artist, a.coverUri, a.signature, a.searchText, a.updatedAt],
});

const insertTrack = (t: MediaTrack): Statement => ({
    statement: "INSERT OR REPLACE INTO media_tracks (album_id, file_name, root_id, uri, kind, mime, size, last_modified, duration_ms, title, artist, album, tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    values: [t.albumId, t.fileName, t.rootId, t.uri, t.kind, t.mime, t.size, t.lastModified, t.durationMs,
        t.title, t.artist, t.album, t.tags],
});

/** Compares two strings by their UTF-16 code units. */
const codeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Albums by name, then relative path (both natural order), then root id. */
const albumOrder = (a: MediaAlbum, b: MediaAlbum): number =>
    naturalCompare(a.name, b.name) || naturalCompare(a.relPath, b.relPath) || codeUnits(a.rootId, b.rootId);

export class MediaLibraryStore {
    constructor(private db: DatabaseService) {}

    // Roots

    /** Every root, oldest added first, then by id. */
    async listRoots(): Promise<MediaRoot[]> {
        const rows: RootRow[] = await this.db.rawQuery("SELECT * FROM media_roots");
        return rows.map(rowToRoot)
            .sort((a, b) => codeUnits(a.addedAt, b.addedAt) || codeUnits(a.id, b.id));
    }

    async getRoot(id: string): Promise<MediaRoot | null> {
        const rows: RootRow[] = await this.db.rawQuery("SELECT * FROM media_roots WHERE id = ?", [id]);
        return rows.length ? rowToRoot(rows[0]) : null;
    }

    /** The root stored with exactly this URI, null when none is. */
    async findRootByUri(uri: string): Promise<MediaRoot | null> {
        const rows: RootRow[] = await this.db.rawQuery("SELECT * FROM media_roots WHERE uri = ?", [uri]);
        return rows.length ? rowToRoot(rows[0]) : null;
    }

    /** Writes the root, replacing the row of the same id. */
    async putRoot(root: MediaRoot): Promise<void> {
        await this.db.rawRun(
            "INSERT OR REPLACE INTO media_roots (id, kind, uri, name, writable, added_at, scanned_at, scan_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [root.id, root.kind, root.uri, root.name, root.writable ? 1 : 0, root.addedAt, root.scannedAt, root.scanError],
        );
    }

    /** Records when the root was last scanned and how that scan failed (null: it did not). */
    async setRootScan(id: string, scannedAt: string, error: MediaScanError | null): Promise<void> {
        await this.db.rawRun(
            "UPDATE media_roots SET scanned_at = ?, scan_error = ? WHERE id = ?",
            [scannedAt, error, id],
        );
    }

    /** Removes the root with its positions, tracks and albums, in one transaction. */
    async deleteRoot(id: string): Promise<void> {
        await this.db.rawRunSet([
            { statement: "DELETE FROM media_positions WHERE root_id = ?", values: [id] },
            { statement: "DELETE FROM media_tracks WHERE root_id = ?", values: [id] },
            { statement: "DELETE FROM media_albums WHERE root_id = ?", values: [id] },
            { statement: "DELETE FROM media_roots WHERE id = ?", values: [id] },
        ]);
    }

    /**
     * The tree URIs of the SAF roots, for the boot's release of unused
     * grants. Rejects when `media_roots` has no column (the table does not
     * exist): a SELECT on a missing table can answer an empty list, which
     * would read as "no root" and let every library grant be released.
     */
    async safRootUris(): Promise<string[]> {
        const columns = await this.db.getTableColumns("media_roots");
        if (columns.length === 0) throw new Error("media_roots is missing");
        const rows: RootRow[] = await this.db.rawQuery("SELECT * FROM media_roots WHERE kind = ?", ["saf"]);
        return rows.map((r) => r.uri);
    }

    // Albums and tracks

    /** Every album, by name, then relative path, then root id. */
    async listAlbums(): Promise<MediaAlbum[]> {
        const rows: AlbumRow[] = await this.db.rawQuery("SELECT * FROM media_albums");
        return rows.map(rowToAlbum).sort(albumOrder);
    }

    /** The albums of one root, in listAlbums' order. */
    async rootAlbums(rootId: string): Promise<MediaAlbum[]> {
        const rows: AlbumRow[] = await this.db.rawQuery("SELECT * FROM media_albums WHERE root_id = ?", [rootId]);
        return rows.map(rowToAlbum).sort(albumOrder);
    }

    async getAlbum(id: string): Promise<MediaAlbum | null> {
        const rows: AlbumRow[] = await this.db.rawQuery("SELECT * FROM media_albums WHERE id = ?", [id]);
        return rows.length ? rowToAlbum(rows[0]) : null;
    }

    /** The tracks of an album in file order: the order it is shown and played in. */
    async listTracks(albumId: string): Promise<MediaTrack[]> {
        const rows: TrackRow[] = await this.db.rawQuery("SELECT * FROM media_tracks WHERE album_id = ?", [albumId]);
        return sortedBy(rows.map(rowToTrack), (t) => t.fileName, fileOrder);
    }

    /** The tracks of one root, grouped by album id, each album's in file order. */
    async rootTracks(rootId: string): Promise<MediaTrack[]> {
        const rows: TrackRow[] = await this.db.rawQuery("SELECT * FROM media_tracks WHERE root_id = ?", [rootId]);
        return rows.map(rowToTrack)
            .sort((a, b) => codeUnits(a.albumId, b.albumId) || fileOrder(a.fileName, b.fileName));
    }

    /**
     * Replaces the albums and tracks of one root with the given ones, in a
     * single transaction: the root's index is either the old one or the new
     * one, never half of each. Other roots and every position are kept.
     */
    async replaceRootIndex(rootId: string, albums: MediaAlbum[], tracks: MediaTrack[]): Promise<void> {
        await this.db.rawRunSet([
            { statement: "DELETE FROM media_tracks WHERE root_id = ?", values: [rootId] },
            { statement: "DELETE FROM media_albums WHERE root_id = ?", values: [rootId] },
            ...albums.map(insertAlbum),
            ...tracks.map(insertTrack),
        ]);
    }

    /** Writes the tracks, each replacing the row of the same album and file name, in one transaction. */
    async putTracks(tracks: MediaTrack[]): Promise<void> {
        await this.db.rawRunSet(tracks.map(insertTrack));
    }

    /** Writes the albums, each replacing the row of the same id, in one transaction. */
    async putAlbums(albums: MediaAlbum[]): Promise<void> {
        await this.db.rawRunSet(albums.map(insertAlbum));
    }

    // Resume positions

    async getPosition(albumId: string): Promise<MediaPosition | null> {
        const rows: PositionRow[] = await this.db.rawQuery("SELECT * FROM media_positions WHERE album_id = ?", [albumId]);
        return rows.length ? rowToPosition(rows[0]) : null;
    }

    /** Writes the album's position, replacing the one stored. */
    async setPosition(p: MediaPosition): Promise<void> {
        await this.db.rawRun(
            "INSERT OR REPLACE INTO media_positions (album_id, root_id, file_name, position_ms, updated_at) VALUES (?, ?, ?, ?, ?)",
            [p.albumId, p.rootId, p.fileName, p.positionMs, p.updatedAt],
        );
    }

    async clearPosition(albumId: string): Promise<void> {
        await this.db.rawRun("DELETE FROM media_positions WHERE album_id = ?", [albumId]);
    }
}
