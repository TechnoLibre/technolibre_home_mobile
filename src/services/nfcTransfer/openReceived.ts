/**
 * « Ouvrir » of a file the NFC transfer saved: a picture opens in the
 * phone's own viewer, a song plays in ERPLibre's player.
 *
 * A picture goes to Android's « open with » chooser (NoteFile.open) by its
 * MediaStore content URI, which the chooser hands over with a read grant.
 * A song is looked for in the media library: first a track whose
 * MediaStore row is the saved one (the same id under audio/media, whatever
 * the volume name of either URI), in the « Reçus » root then in the phone
 * root, then a track of the « Reçus » root with the saved name. Found, its
 * album plays from that track and the player opens; not found (the
 * library has not listed it yet, or the screen has no player), the song
 * goes to Android's chooser like a picture.
 */

import type { MediaLibraryStore, MediaTrack } from "../media/mediaLibraryStore";
import { PHONE_ROOT_ID } from "../media/mediaIds";
import type { PlayOutcome } from "../media/mediaPlayerService";
import { RECEIVED_ROOT_ID } from "./receivedRoot";

/** A saved file: its MediaStore content URI, its type and the name it was saved under. */
export interface ReceivedFile {
    uri: string;
    mime: string;
    name: string;
}

/** What openReceived uses; store and play are absent where the screen has no media library. */
export interface OpenReceivedDeps {
    /** NoteFile.open: Android's chooser, with a read grant on a content URI. */
    open(o: { path: string; mimeType?: string }): Promise<void>;
    store?: Pick<MediaLibraryStore, "rootTracks">;
    play?(albumId: string, startFile: string): Promise<PlayOutcome>;
    /** Shows the player screen. */
    showPlayer?(): void;
}

/** viewer: handed to Android's chooser; player: playing in the app's player. */
export type OpenedIn = "viewer" | "player";

/** The MediaStore row id of an audio content URI (content://media/<volume>/audio/media/<id>), else null. */
export function audioRowId(uri: string): string | null {
    const m = /^content:\/\/media\/[^/]+\/audio\/media\/(\d+)$/.exec(uri);
    return m ? m[1] : null;
}

/** The library track of a saved song, or null; a store that cannot be read finds none. */
export async function findReceivedTrack(
    store: Pick<MediaLibraryStore, "rootTracks">,
    file: ReceivedFile,
): Promise<MediaTrack | null> {
    const id = audioRowId(file.uri);
    let received: MediaTrack[] = [];
    try {
        received = await store.rootTracks(RECEIVED_ROOT_ID);
        if (id !== null) {
            const byRow = received.find((t) => audioRowId(t.uri) === id)
                ?? (await store.rootTracks(PHONE_ROOT_ID)).find((t) => audioRowId(t.uri) === id);
            if (byRow) return byRow;
        }
    } catch (e) {
        console.warn("[nfc-transfer] received track lookup failed:", e instanceof Error ? e.name : typeof e);
    }
    return received.find((t) => t.fileName === file.name) ?? null;
}

/**
 * Opens file as the module comment says and answers where it went.
 * Rejects only when Android's chooser does (no app can open it).
 */
export async function openReceived(file: ReceivedFile, deps: OpenReceivedDeps): Promise<OpenedIn> {
    if (file.mime.startsWith("audio/") && deps.store && deps.play) {
        const track = await findReceivedTrack(deps.store, file);
        if (track) {
            const outcome = await deps.play(track.albumId, track.fileName);
            if (outcome.kind === "playing") {
                deps.showPlayer?.();
                return "player";
            }
        }
    }
    await deps.open({ path: file.uri, mimeType: file.mime });
    return "viewer";
}
