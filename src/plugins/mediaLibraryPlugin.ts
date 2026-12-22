import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * Bridge of MediaLibraryPlugin.java (android/app/src/main/java/ca/erplibre/home/media/).
 *
 * pickRoot() opens Android's folder picker, local folders only, and keeps
 * the folder chosen by a persistable grant: read and write, or read only
 * when the provider refuses write (writable: false). It answers
 * { root: null } when the picker is closed, and rejects with code
 * "no_picker" when no picker exists, "not_persisted" when no read grant
 * can be kept. uri is the tree URI exactly as the grant holds it.
 * releaseRoot({ uri }) gives the grant back; one not held is no error.
 *
 * scan() walks a root's tree once natively and answers the folders that
 * hold audio or video (any depth up to 24, hidden names left out), folders
 * in natural order of relPath and files in file order (the order of
 * naturalOrder.ts). Tags and covers are read afterwards, by readTags() and
 * makeCover(), for the files and albums that need them.
 *
 * The plugin opens only what the person granted: the tree of a root it
 * holds a grant for and the documents of that tree. Any other URI, the
 * app's own files included, is refused with code "uri_not_allowed".
 */
export interface PickedRoot {
    uri: string;
    name: string;
    writable: boolean;
}

export type MediaKind = "audio" | "video";

/** Tags of a media file; null for a value the file does not carry. durationMs in ms. */
export interface ScannedTags {
    durationMs: number | null;
    title: string | null;
    artist: string | null;
    album: string | null;
}

/** A media file of a scanned folder. size in bytes, lastModified in Unix ms; tags null while still to be read. */
export interface ScannedFile {
    name: string;
    uri: string;
    kind: MediaKind;
    mime: string | null;
    size: number | null;
    lastModified: number | null;
    tags: ScannedTags | null;
}

/**
 * A folder holding media. relPath is the display names from the root
 * joined by "/", "" for the root itself; coverUri is the document URI of
 * its best-ranked cover image (cover, then folder, then front), if any.
 */
export interface ScannedFolder {
    relPath: string;
    name: string;
    files: ScannedFile[];
    coverUri: string | null;
    coverModified: number | null;
}

/** skipped counts what the walk left out: subfolders unreadable or deeper than 24, names a folder lists twice. */
export interface ScanResult {
    folders: ScannedFolder[];
    skipped: number;
}

/** Folders listed and files seen so far by the scan scanId. */
export interface ScanProgress {
    scanId: string;
    folders: number;
    files: number;
}

/**
 * Tags of uri; ok false, every tag null, when the file cannot be read, with
 * error "uri_not_allowed" when the plugin refuses to open it.
 */
export interface TrackTags extends ScannedTags {
    uri: string;
    ok: boolean;
    error?: "uri_not_allowed";
}

export interface MediaLibraryPluginApi {
    pickRoot(): Promise<{ root: PickedRoot | null }>;
    releaseRoot(o: { uri: string }): Promise<void>;
    /**
     * Walks the tree uri. One scan runs at a time. Rejects with code
     * "denied" (grant withdrawn), "gone" (tree moved or deleted, volume
     * unplugged), also when the root is lost during the walk,
     * "cancelled" (cancelScan), "busy" (another scan runs),
     * "invalid_arguments" (no scanId or uri, or a source other than "saf"),
     * "uri_not_allowed" (uri is not a tree the app holds a grant for),
     * "failed" for anything else, a listing still loading included.
     */
    scan(o: { scanId: string; source: "saf"; uri: string }): Promise<ScanResult>;
    /** The scan scanId rejects "cancelled" before its next folder; an unknown scanId is no error. */
    cancelScan(o: { scanId: string }): Promise<void>;
    /** Reads the tags of each uri: one answer per uri, in order. */
    readTags(o: { uris: string[] }): Promise<{ tags: TrackTags[] }>;
    /**
     * Writes the cover of albumId, from coverUri or else from the picture
     * embedded in one of the first 3 trackUris, as a JPEG of long edge 512
     * px under media_covers/, and answers its file:// URL, or null when no
     * picture decodes (a former cover of that album is then deleted). A
     * source that cannot be read, or a failed write, keeps the former cover
     * and answers it (null when there is none). The URL is the same at each
     * rewrite: a display that must show a new cover adds a version of its
     * own, such as "?v=" and the album's updatedAt. Rejects with code
     * "invalid_id" for an id that is not 24 lower-case hex,
     * "uri_not_allowed" when coverUri or one of trackUris is refused, with the
     * message "no storage" when the app has no external files folder,
     * "failed" once the native plugin is stopped.
     */
    makeCover(o: { albumId: string; coverUri: string | null; trackUris: string[] }): Promise<{ uri: string | null }>;
    /** Deletes the cover file of every album id not in keep; answers how many went. */
    deleteCovers(o: { keep: string[] }): Promise<{ deleted: number }>;
    /** At most every 250 ms during a scan. */
    addListener(event: "scanProgress", fn: (p: ScanProgress) => void): Promise<PluginListenerHandle>;
}

export const MediaLibrary = registerPlugin<MediaLibraryPluginApi>("MediaLibrary");

/** Whether the native plugin exists: Android only. */
export function mediaLibraryAvailable(): boolean {
    return Capacitor.getPlatform() === "android";
}
