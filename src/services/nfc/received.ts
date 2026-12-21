import type { WireRecord } from "./ndef";
import type { NfcSettings } from "./nfcSettings";

/** Route of the "card received" screen. */
export const RECEIVED_ROUTE = "/nfc/received";

// Records of the last card that opened the app, until the received screen
// takes them; while that screen is open, its watcher gets them instead.
let pending: WireRecord[] | null = null;
let watcher: ((records: WireRecord[]) => void) | null = null;

/**
 * Hands a received card's records to the open received screen, or keeps
 * them for the next one to mount; a newer card replaces an untaken one.
 */
export function setPendingReceived(records: WireRecord[]): void {
    if (watcher) watcher(records);
    else pending = records;
}

/** The kept records, or null; the call clears them. */
export function takePendingReceived(): WireRecord[] | null {
    const records = pending;
    pending = null;
    return records;
}

/**
 * Sends every later setPendingReceived() to `listener` instead of keeping
 * it, until the returned function is called. One watcher at a time: the
 * received screen, which the router mounts once.
 */
export function watchReceived(listener: (records: WireRecord[]) => void): () => void {
    watcher = listener;
    return () => {
        if (watcher === listener) watcher = null;
    };
}

/** True only when the NFC tool is on and the message holds records. */
export function shouldShowReceived(
    settings: NfcSettings,
    records: WireRecord[] | null,
): boolean {
    return settings.tool && !!records && records.length > 0;
}

/**
 * True for a path the received screen may replace without being asked:
 * "/", where the app starts and a card that launched it lands, the NFC
 * settings and the /nfc/ screens. The NFC tool (/options/nfc) is not one
 * of them: it reads cards in reader mode, so a launch intent reaching it
 * comes from another app, and leaving it would drop the write draft. Any
 * other screen may hold input the user is typing. A card there only shows
 * the notice.
 */
export function opensReceivedFrom(path: string): boolean {
    return path === "/" || path === "/options/nfc_settings" || path.startsWith("/nfc/");
}

export interface ReceiveDeps {
    settings: NfcSettings;
    navigate(url: string): void;
    /**
     * Path of the screen shown; in the app, launchPathOf(window.location.pathname):
     * "/" on the start page the app opened on, before any input or navigation.
     */
    currentPath(): string;
    /** Shows the notice that offers to open RECEIVED_ROUTE, without leaving the screen. */
    notify(): void;
}

/**
 * Handles the records of a card that opened the app: when
 * shouldShowReceived() holds, they are kept for the received screen, and
 * the app routes to it from a path opensReceivedFrom() accepts, or shows
 * the notice from any other. Resolves whether the card is kept.
 *
 * The records come from outside the app, and not always from a card: any
 * app can start the exported activity with a crafted intent that passes
 * the plugin's Tag check. They are therefore only displayed, under a
 * banner that calls them unverified, nothing in them chooses the route,
 * and nothing is stored here: the received screen adds them to the
 * history only when the user taps its Save button.
 */
export async function receiveLaunchTag(
    records: WireRecord[] | null,
    deps: ReceiveDeps,
): Promise<boolean> {
    if (!records || !shouldShowReceived(deps.settings, records)) return false;
    setPendingReceived(records);
    if (opensReceivedFrom(deps.currentPath())) deps.navigate(RECEIVED_ROUTE);
    else deps.notify();
    return true;
}
