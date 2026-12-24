/**
 * The file a screen asks the NFC send screen to send, handed over across
 * one navigation: the album page, a note's photo or Android's share menu
 * puts a request, then navigates to /nfc_transfer/send, which takes it on
 * mount. One request at a time, kept in memory only; a request is taken
 * once, so coming back to the send screen later starts from the picker.
 */

export interface SendRequest {
    /** What NfcTransferPlugin.prepareSend reads: a content:// or file:// URI, or an absolute path. */
    uri: string;
    origin: "picker" | "media" | "note" | "share";
}

let pending: SendRequest | null = null;

/** Replaces any request not taken yet. */
export function putSendRequest(r: SendRequest): void {
    pending = { uri: r.uri, origin: r.origin };
}

/** The pending request, removed; null when there is none. */
export function takeSendRequest(): SendRequest | null {
    const r = pending;
    pending = null;
    return r;
}

/** A web view URL or path of a native file: the file's path, still URL-encoded, is the capture. */
const WEB_FILE = /^(?:https?:\/\/[^/]+)?\/_capacitor_file_(\/.+)$/;

/**
 * The URI the native side can open for `path`: a web view URL or path of
 * a native file (…/_capacitor_file_/…) becomes the file:// URI of that
 * file, its encoding kept, which Android's Uri decodes; a file: or
 * content: URI and an absolute path stay as they are. A relative path (a
 * file of the app named by its folder, which only Filesystem resolves),
 * another web URL or an empty string answer null: nothing to send.
 */
export function nativeUri(path: string): string | null {
    const web = path.match(WEB_FILE);
    if (web) return "file://" + web[1];
    if (/^(file|content):/.test(path)) return path;
    if (path.startsWith("/")) return path;
    return null;
}
