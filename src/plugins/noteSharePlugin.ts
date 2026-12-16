import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

/** A file to put in the zip: path is absolute (no file://) or a content:// URI, name its path inside the zip. */
export interface ZipEntry {
    path: string;
    name: string;
}

/** A text written to the zip as UTF-8 under name. */
export interface ZipText {
    name: string;
    text: string;
}

/** Bytes written so far by the zip id, over the total of its texts and files. */
export interface NoteShareProgress {
    id: string;
    done: number;
    total: number;
}

export interface NoteSharePluginApi {
    /**
     * Writes texts then files to a zip in cache/share, files streamed from
     * their place. out is absolute and starts with the cache/share path:
     * what follows is the wanted name, cleaned natively (NoteZip.safeFileName),
     * so the answer's path is the file actually written. Rejects with code
     * NOTE_SHARE_CANCELLED after cancel(); on any failure the partial zip is
     * deleted.
     */
    zip(options: { id: string; out: string; files: ZipEntry[]; texts: ZipText[] }): Promise<{ path: string; bytes: number }>;
    /**
     * Opens Android's print dialog (print, or save as PDF) for a complete
     * HTML document, rendered by an off-screen WebView that may read file://
     * pictures. title names the print job, cleaned natively. Resolves once
     * the print dialog is launched.
     */
    print(options: { html: string; title: string }): Promise<void>;
    /**
     * Opens a file of cache/share in the app the user picks, through
     * Android's ACTION_VIEW with mimeType and a read grant on its
     * FileProvider URI. path is absolute and names a file directly inside
     * the cache/share folder (NoteZip.inShareDir); any other path is
     * rejected. Rejects with code NOTE_SHARE_NO_APP when no app takes the
     * file; resolves once the chosen app is started.
     */
    viewFile(options: { path: string; mimeType: string }): Promise<void>;
    /** Stops the zip id at its next buffer; an id that is not running is no error. */
    cancel(options: { id: string }): Promise<void>;
    /** At most one event every 250 ms per zip. */
    addListener(event: "noteShareProgress", fn: (ev: NoteShareProgress) => void): Promise<PluginListenerHandle>;
}

/** Native zip, print and view of shared files (NoteSharePlugin.java). */
export const NoteShare = registerPlugin<NoteSharePluginApi>("NoteShare");

/** Code of a zip rejection caused by cancel(). */
export const NOTE_SHARE_CANCELLED = "CANCELLED";

/** Code of a viewFile rejection: no app on the phone takes that file type. */
export const NOTE_SHARE_NO_APP = "no_app";
