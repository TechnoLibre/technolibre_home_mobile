/**
 * Turns one native scan of a root (MediaLibraryPlugin.scan) into the rows
 * of the index, against what the index already holds for that root.
 *
 * planIndex keeps what a rescan need not redo: a file whose size and
 * modification time are those of the stored track keeps its tags (unless
 * they are still pending), and an album whose signature is the stored one
 * keeps its cover and its updatedAt. What is left to do comes back as
 * needTags (tracks to hand to readTags) and needCover (albums to hand to
 * makeCover). `unchanged` says the plan equals the stored rows field for
 * field with nothing left to do, so the caller writes no row at all.
 *
 * Album ids come from mediaIds.ts (root + relative path), so an album keeps
 * its id, and its resume position, across rescans.
 */

import type { MediaKind, ScannedFile, ScannedFolder } from "../../plugins/mediaLibraryPlugin";
import { foldText } from "../../utils/foldText";
import { albumIdOf, sha256Hex } from "./mediaIds";
import type { MediaAlbum, MediaRoot, MediaTrack } from "./mediaLibraryStore";
import { fileOrder, naturalCompare, sortedBy } from "./naturalOrder";

/** How many tracks, in file order, makeCover may look into for an embedded picture. */
const COVER_TRACKS = 3;

export interface CoverJob {
    album: MediaAlbum;
    /** Document URI of the folder's cover image, null when it has none. */
    coverUri: string | null;
    /** The album's first tracks in file order, for an embedded picture. */
    trackUris: string[];
}

export interface IndexPlan {
    albums: MediaAlbum[];
    tracks: MediaTrack[];
    needTags: MediaTrack[];
    needCover: CoverJob[];
    unchanged: boolean;
}

const trackKey = (albumId: string, fileName: string): string => albumId + "\n" + fileName;

/** True when every own field of a has the same value in b. */
function sameFields<T extends object>(a: T, b: T): boolean {
    return (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k]);
}

/**
 * The track a scanned file becomes. Tags brought by the scan are done at
 * once; otherwise the stored track's tags are kept when its size and
 * modification time are unchanged and its tags are not pending; anything
 * else waits for readTags.
 */
function trackOf(albumId: string, root: MediaRoot, f: ScannedFile, prev: MediaTrack | undefined): MediaTrack {
    const base = {
        albumId,
        fileName: f.name,
        rootId: root.id,
        uri: f.uri,
        kind: f.kind,
        mime: f.mime ?? null,
        size: f.size ?? null,
        lastModified: f.lastModified ?? null,
    };
    if (f.tags) {
        return { ...base, durationMs: f.tags.durationMs, title: f.tags.title, artist: f.tags.artist, album: f.tags.album, tags: "done" };
    }
    if (prev && prev.tags !== "pending" && prev.size === base.size && prev.lastModified === base.lastModified) {
        return { ...base, durationMs: prev.durationMs, title: prev.title, artist: prev.artist, album: prev.album, tags: prev.tags };
    }
    return { ...base, durationMs: null, title: null, artist: null, album: null, tags: "pending" };
}

/**
 * The album recomputed from its tracks: counts per kind, the sum of the
 * durations known, the artist most tracks carry (a tie goes to the first
 * in natural order), the folded search text, and updatedAt set to now.
 */
export function albumTotals(album: MediaAlbum, tracks: MediaTrack[], rootName: string, now: string): MediaAlbum {
    let audioCount = 0;
    let videoCount = 0;
    let durationMs = 0;
    const artists = new Map<string, number>();
    const albumTags = new Set<string>();
    for (const t of tracks) {
        if (t.kind === "video") videoCount++;
        else audioCount++;
        if (t.durationMs !== null) durationMs += t.durationMs;
        if (t.artist) artists.set(t.artist, (artists.get(t.artist) ?? 0) + 1);
        if (t.album) albumTags.add(t.album);
    }
    let artist: string | null = null;
    let best = 0;
    for (const [name, count] of artists) {
        if (count > best || (count === best && artist !== null && naturalCompare(name, artist) < 0)) {
            artist = name;
            best = count;
        }
    }
    const words = new Set([album.name, album.relPath, rootName, ...artists.keys(), ...albumTags]);
    return {
        ...album,
        trackCount: tracks.length,
        audioCount,
        videoCount,
        durationMs,
        artist,
        searchText: foldText([...words].filter((w) => w !== "").join(" ")),
        updatedAt: now,
    };
}

/**
 * What a rescan compares to tell a changed folder: the SHA-256 of its
 * files in file order as `name:size:lastModified`, one per line, then
 * `|coverUri:coverModified`. The order the scan lists the files in does
 * not move it; a file added, removed, resized or touched, or another
 * cover image, does.
 */
export async function albumSignature(folder: ScannedFolder): Promise<string> {
    const lines = sortedBy(folder.files, (f) => f.name, fileOrder)
        .map((f) => `${f.name}:${f.size}:${f.lastModified}`);
    return sha256Hex(lines.join("\n") + "|" + folder.coverUri + ":" + folder.coverModified);
}

/**
 * The scanned folders with the stored tracks of every kind the scan did
 * not read put back in, so planIndex keeps them instead of dropping them.
 * A kept track joins the scanned folder of its album's relPath, or a
 * folder of its own (no cover image) when the scan has none; a name the
 * scanned folder already holds wins over the kept one. A track whose
 * tags are done carries them, so planIndex marks it done again; any other
 * keeps its stored tags by planIndex's own size and time rule. Answers
 * the folders in natural order of relPath and how many tracks were kept.
 */
export function withUnreadKinds(
    folders: ScannedFolder[],
    read: Record<MediaKind, boolean>,
    previous: { albums: MediaAlbum[]; tracks: MediaTrack[] },
): { folders: ScannedFolder[]; kept: number } {
    const unread = previous.tracks.filter((t) => !read[t.kind]);
    if (unread.length === 0) return { folders, kept: 0 };
    const albums = new Map(previous.albums.map((a) => [a.id, a]));
    const byPath = new Map(folders.map((f) => [f.relPath, { ...f, files: [...f.files] }]));
    let kept = 0;
    for (const t of unread) {
        const album = albums.get(t.albumId);
        if (!album) continue;
        let target = byPath.get(album.relPath);
        if (!target) {
            target = { relPath: album.relPath, name: album.name, files: [], coverUri: null, coverModified: null };
            byPath.set(album.relPath, target);
        }
        if (target.files.some((f) => f.name === t.fileName)) continue;
        target.files.push({
            name: t.fileName,
            uri: t.uri,
            kind: t.kind,
            mime: t.mime,
            size: t.size,
            lastModified: t.lastModified,
            tags: t.tags === "done" ? { durationMs: t.durationMs, title: t.title, artist: t.artist, album: t.album } : null,
        });
        kept++;
    }
    return { folders: sortedBy([...byPath.values()], (f) => f.relPath, naturalCompare), kept };
}

/** True when every space-separated word of the folded term is in the album's search text; an empty term matches all. */
export function albumMatches(album: MediaAlbum, term: string): boolean {
    return foldText(term).split(" ").filter((w) => w !== "")
        .every((w) => album.searchText.includes(w));
}

/**
 * Plans the index of root from its scanned folders. The album of the
 * root's own folder (relPath "") is named after the root, the others
 * after their folder. A new or changed album starts with the stored cover
 * (null when new) and is listed in needCover; an album whose signature is
 * unchanged keeps its cover and updatedAt.
 */
export async function planIndex(
    root: MediaRoot,
    folders: ScannedFolder[],
    previous: { albums: MediaAlbum[]; tracks: MediaTrack[] },
    now: string,
): Promise<IndexPlan> {
    const prevAlbums = new Map(previous.albums.map((a) => [a.id, a]));
    const prevTracks = new Map(previous.tracks.map((t) => [trackKey(t.albumId, t.fileName), t]));
    const albums: MediaAlbum[] = [];
    const tracks: MediaTrack[] = [];
    const needTags: MediaTrack[] = [];
    const needCover: CoverJob[] = [];

    for (const folder of folders) {
        const id = await albumIdOf(root.id, folder.relPath);
        const files = sortedBy(folder.files, (f) => f.name, fileOrder);
        const albumTracks = files.map((f) => trackOf(id, root, f, prevTracks.get(trackKey(id, f.name))));
        const signature = await albumSignature(folder);
        const prev = prevAlbums.get(id);
        const same = prev !== undefined && prev.signature === signature;
        const album = albumTotals({
            id,
            rootId: root.id,
            relPath: folder.relPath,
            name: folder.relPath === "" ? root.name : folder.name,
            trackCount: 0,
            audioCount: 0,
            videoCount: 0,
            durationMs: 0,
            artist: null,
            coverUri: prev?.coverUri ?? null,
            signature,
            searchText: "",
            updatedAt: now,
        }, albumTracks, root.name, same ? prev.updatedAt : now);
        albums.push(album);
        tracks.push(...albumTracks);
        needTags.push(...albumTracks.filter((t) => t.tags === "pending"));
        if (!same) {
            needCover.push({ album, coverUri: folder.coverUri, trackUris: albumTracks.slice(0, COVER_TRACKS).map((t) => t.uri) });
        }
    }

    const unchanged = needTags.length === 0
        && needCover.length === 0
        && albums.length === previous.albums.length
        && tracks.length === previous.tracks.length
        && albums.every((a) => {
            const p = prevAlbums.get(a.id);
            return p !== undefined && sameFields(a, p);
        })
        && tracks.every((t) => {
            const p = prevTracks.get(trackKey(t.albumId, t.fileName));
            return p !== undefined && sameFields(t, p);
        });

    return { albums, tracks, needTags, needCover, unchanged };
}
