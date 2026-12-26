/**
 * The « Reçus » source of the media library: the songs the NFC transfer
 * saved under Music/ERPLibre/Reçus/. Its root, of kind "received", is
 * stored the first time a song arrives, then rescanned alone at each song
 * (MediaLibraryService.rescanRoot); its scan reads only that folder of
 * Android's media index, rows the app wrote itself, so it needs no « All
 * phone media » permission from Android 10. The roots page lists and
 * removes it like any other root; removing it deletes none of the files,
 * and the next song received stores it again.
 *
 * While the phone source is on with its audio permission granted, its own
 * scan already lists that folder as an album: no « Reçus » root is stored
 * then, and the phone root is the one rescanned. A « Reçus » root stored
 * before stays until the person removes it.
 *
 * Below Android 10 the media scanner indexes the saved file after the
 * save has answered, so a first scan can miss the song. The rescan is
 * tried again, RECEIVED_RESCAN_TRIES times at most, RECEIVED_RESCAN_DELAY_MS
 * apart, while the root holds no track of the saved name and its scan did
 * not fail.
 */

import { MediaLibrary, type MediaAccessStates } from "../../plugins/mediaLibraryPlugin";
import { PHONE_ROOT_ID } from "../media/mediaIds";
import type { MediaLibraryService } from "../media/mediaLibraryService";

/** Id of the « Reçus » root. */
export const RECEIVED_ROOT_ID = "received";
/** The uri stored for the « Reçus » root, which has no tree. */
export const RECEIVED_ROOT_URI = "mediastore:received";
/** How many more scans look for a song the first scan did not list. */
export const RECEIVED_RESCAN_TRIES = 3;
/** The wait (ms) before each of those scans. */
export const RECEIVED_RESCAN_DELAY_MS = 2_000;

/** What ensureReceivedRoot reads besides the library; each has a default for the app. */
export interface ReceivedRootDeps {
    now?: () => Date;
    /** The media access states, MediaLibrary.mediaAccess by default. */
    mediaAccess?: () => Promise<MediaAccessStates>;
    /** Resolves after ms, setTimeout by default. */
    sleep?: (ms: number) => Promise<void>;
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[nfc-transfer] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

function sleepMs(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Whether the phone source is stored and reads audio now; false when the access cannot be read. */
async function phoneListsSongs(
    service: MediaLibraryService,
    mediaAccess: () => Promise<MediaAccessStates>,
): Promise<boolean> {
    if (!(await service.store.getRoot(PHONE_ROOT_ID))) return false;
    try {
        return (await mediaAccess()).audio === "granted";
    } catch (e) {
        warn("media access", e);
        return false;
    }
}

/**
 * Rescans rootId alone until it holds a track named fileName, its scan
 * fails, or RECEIVED_RESCAN_TRIES more scans have run.
 */
async function rescanUntilListed(
    service: MediaLibraryService,
    rootId: string,
    fileName: string,
    sleep: (ms: number) => Promise<void>,
): Promise<void> {
    for (let attempt = 0; ; attempt++) {
        const summary = await service.rescanRoot(rootId);
        if (summary.failed.some((f) => f.rootId === rootId)) return;
        if ((await service.store.rootTracks(rootId)).some((t) => t.fileName === fileName)) return;
        if (attempt >= RECEIVED_RESCAN_TRIES) return;
        await sleep(RECEIVED_RESCAN_DELAY_MS);
    }
}

/**
 * Makes the song saved as fileName show in the library: stores the
 * « Reçus » root under name (its addedAt and scannedAt kept when it
 * exists, its error cleared), or picks the phone root when that one lists
 * the songs, then rescans that root in the background. Never rejects: a
 * store failure, or a rescan that rejects, is logged, and the receive
 * screen goes on.
 */
export async function ensureReceivedRoot(
    service: MediaLibraryService,
    name: string,
    fileName: string,
    deps: ReceivedRootDeps = {},
): Promise<void> {
    const now = deps.now ?? (() => new Date());
    let target: string;
    try {
        const existing = await service.store.getRoot(RECEIVED_ROOT_ID);
        if (!existing && (await phoneListsSongs(service, deps.mediaAccess ?? (() => MediaLibrary.mediaAccess())))) {
            target = PHONE_ROOT_ID;
        } else {
            await service.store.putRoot({
                id: RECEIVED_ROOT_ID,
                kind: "received",
                uri: RECEIVED_ROOT_URI,
                name,
                writable: false,
                addedAt: existing?.addedAt ?? now().toISOString(),
                scannedAt: existing?.scannedAt ?? null,
                scanError: null,
            });
            target = RECEIVED_ROOT_ID;
        }
    } catch (e) {
        warn("received root", e);
        return;
    }
    rescanUntilListed(service, target, fileName, deps.sleep ?? sleepMs)
        .catch((e: unknown) => warn("received rescan", e));
}
