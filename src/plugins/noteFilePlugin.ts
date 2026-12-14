import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

/** What the system picker offers: videos, images, or any file. */
export type PickKind = "video" | "image" | "any";

/**
 * A file chosen in the system picker. uri is its content:// URI; persisted
 * is false when the provider refused a persistable permission, the URI then
 * readable only until the app stops. size and lastModified are null when
 * the provider does not give them.
 */
export interface PickedFile {
    uri: string;
    name: string;
    mimeType: string;
    size: number | null;
    lastModified: number | null;
    persisted: boolean;
}

/**
 * What probe() reads of a stored path. exists: false → not found;
 * exists: true and readable: false → access removed (SecurityException).
 * persisted is given for a content:// URI only. The media fields come from
 * a full probe (not light) of a video, audio or image, when the file has
 * them: rotation in clockwise degrees, capturedAt in ISO 8601 (UTC with
 * « Z » for a video; local time, with its offset when Exif gives one, for
 * an image). GPS position is never read.
 */
export interface FileInfo {
    exists: boolean;
    readable: boolean;
    name?: string;
    mimeType?: string;
    size?: number;
    lastModified?: number;
    persisted?: boolean;
    durationMs?: number;
    width?: number;
    height?: number;
    rotation?: number;
    bitrate?: number;
    capturedAt?: string;
}

/** Bytes copied so far by the copy id, over the source's size (-1 when unknown). */
export interface NoteFileCopyProgress {
    id: string;
    done: number;
    total: number;
}

/**
 * A path is a content:// URI, a file:// URL, a WebView URL holding
 * « /_capacitor_file_ », an absolute path, or a path relative to the app's
 * files folder. out and to are relative to the external files folder
 * (Directory.External), and natively refused when they leave it.
 */
export interface NoteFilePluginApi {
    /** Opens the system picker; file is null when it is closed without a choice. */
    pick(options: { kind: PickKind }): Promise<{ file: PickedFile | null }>;
    /** Never rejects for an absent file; light skips the media metadata. */
    probe(options: { path: string; light?: boolean }): Promise<FileInfo>;
    /** Writes a JPEG of a video's first frame or an image, long edge at most maxEdge, to out; uri is null when none can be made. */
    thumbnail(options: { path: string; out: string; maxEdge: number }): Promise<{ uri: string | null }>;
    /**
     * Copies path to to, streamed natively through a part file renamed once
     * complete. uri is the file:// URL of the external files folder joined
     * with to. Rejects with code NOTE_FILE_CANCELLED after cancel(); no file
     * is left after any failure.
     */
    copyIn(options: { id: string; path: string; to: string }): Promise<{ uri: string; bytes: number }>;
    /** Stops the copy id at its next buffer; an id that is not running is no error. */
    cancel(options: { id: string }): Promise<void>;
    /** Bytes available in the external files folder. */
    freeSpace(): Promise<{ bytes: number }>;
    /** Gives back the persistable read permission of a content:// URI; one already released is no error. */
    release(options: { uri: string }): Promise<void>;
    /** content:// URIs whose persistable read permission the app holds (getPersistedUriPermissions). */
    persisted(): Promise<{ uris: string[] }>;
    /** Hands the file to Android's « open with » chooser; mimeType defaults to the provider's or the extension's. */
    open(options: { path: string; mimeType?: string }): Promise<void>;
    /** At most one event every 250 ms per copy. */
    addListener(event: "copyProgress", fn: (ev: NoteFileCopyProgress) => void): Promise<PluginListenerHandle>;
}

/** Linked files of a note (NoteFilePlugin.java). */
export const NoteFile = registerPlugin<NoteFilePluginApi>("NoteFile");

/** Code of a copyIn rejection caused by cancel(). */
export const NOTE_FILE_CANCELLED = "CANCELLED";

/** Whether the native plugin exists here: Android only. */
export function noteFileAvailable(): boolean {
    return Capacitor.getPlatform() === "android";
}
