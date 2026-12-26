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
 * holds a grant for and the documents of that tree, or an item of Android's
 * media index of a kind whose permission is granted. Any other URI, the
 * app's own files included, is refused with code "uri_not_allowed".
 *
 * The « All phone media » source reads Android's media index instead of a
 * tree: scan({ scanId, source: "mediastore" }) answers every folder of the
 * phone holding audio or video, each file with its tags. Its permissions
 * are per kind: from Android 13 audio and video files are two permissions
 * and two dialogs, either can be refused alone; below, one storage
 * permission covers both, so both states are always equal there.
 * mediaAccess() reads the states, requestMediaAccess() asks and reads
 * them again.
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

/**
 * A media file of a scanned folder. size in bytes, lastModified in Unix
 * ms; tags null while still to be read (a folder tree), given at once by
 * the media index.
 */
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

/**
 * skipped counts what the walk left out: subfolders unreadable or deeper
 * than 24, names a folder lists twice. kinds says which kinds of file the
 * media index was read for (the kinds granted); a tree's scan reads both
 * and answers no kinds.
 */
export interface ScanResult {
    folders: ScannedFolder[];
    skipped: number;
    kinds?: Record<MediaKind, boolean>;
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

/** A permission's state as Capacitor reports it. */
export type MediaAccessState = "granted" | "denied" | "prompt" | "prompt-with-rationale";

/** The state of the permission that reads each kind of file on this Android version. */
export interface MediaAccessStates {
    audio: MediaAccessState;
    video: MediaAccessState;
}

/**
 * A refused kind, from its states before and after the request: blocked
 * when Android no longer asks, denied when the next request asks again.
 * Capacitor reports "denied" also after a first dialog dismissed, so a
 * "denied" after a request made from "prompt" still asks again.
 */
export function kindRefusal(before: MediaAccessState, after: MediaAccessState): "denied" | "blocked" {
    return after === "denied" && before !== "prompt" ? "blocked" : "denied";
}

/** A refusal of both kinds: blocked when both are, else denied (one can still be asked). */
export function accessRefusal(before: MediaAccessStates, after: MediaAccessStates): "denied" | "blocked" {
    return kindRefusal(before.audio, after.audio) === "blocked" && kindRefusal(before.video, after.video) === "blocked"
        ? "blocked"
        : "denied";
}

/** Whether either kind is granted: the phone source then reads that kind. */
export function anyGranted(s: MediaAccessStates): boolean {
    return s.audio === "granted" || s.video === "granted";
}

/**
 * What scan() reads: a folder tree, Android's media index, or the songs
 * received by NFC ("received": the audio rows under Music/ERPLibre/Reçus/,
 * with no media permission from Android 10, the storage grant below).
 */
export type ScanSource =
    | { scanId: string; source: "saf"; uri: string }
    | { scanId: string; source: "mediastore" }
    | { scanId: string; source: "received" };

export interface MediaLibraryPluginApi {
    pickRoot(): Promise<{ root: PickedRoot | null }>;
    releaseRoot(o: { uri: string }): Promise<void>;
    /** The states of the permissions that read audio and video files. Asks nothing. */
    mediaAccess(): Promise<MediaAccessStates>;
    /** Asks the permissions of both kinds in one request (two dialogs from Android 13), then answers their states. */
    requestMediaAccess(): Promise<MediaAccessStates>;
    /**
     * Walks the tree uri ("saf"), or reads the media index ("mediastore",
     * the kinds granted only, every file with its tags, the kinds read in
     * kinds; "received", the received songs only, kinds audio). One scan
     * runs at a time. Rejects with code "denied" (grant withdrawn, neither
     * kind granted, or "received" below Android 10 without the storage
     * grant), "gone" (tree moved or deleted, volume unplugged), also
     * when the root is lost during the walk, "cancelled" (cancelScan),
     * "busy" (another scan runs), "invalid_arguments" (no scanId, no uri
     * for "saf", another source), "uri_not_allowed" (a "saf" uri that is
     * not a tree the app holds a grant for), "failed" for anything else, a
     * listing still loading included.
     */
    scan(o: ScanSource): Promise<ScanResult>;
    /** The scan scanId rejects "cancelled" before its next folder, or its next row of the media index; an unknown scanId is no error. */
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
