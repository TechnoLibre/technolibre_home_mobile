// A contact shared to the app (ACTION_SEND of a vCard) on its way to the
// write wizard. Pure apart from the module-level pending share.

import { presentKeys } from "./composer";
import { vCardFromOutside } from "./vcard";
import type { VCardFields } from "./vcard";

/** Route of the NFC tool, whose write wizard takes the share. */
export const SHARE_ROUTE = "/options/nfc";

/** Why a share gives no contact; the message key is nfc.share.error.<error>. */
export type ShareError = "refused" | "empty" | "unreadable" | "not_vcard";

const PLUGIN_ERRORS: ShareError[] = ["refused", "empty", "unreadable"];

export type SharedContact =
    | { ok: true; fields: VCardFields; contacts: number; truncated: boolean }
    | { ok: false; error: ShareError };

/** The plugin's sharedContact event: the vCard text read, or an error code. */
export interface SharedContactEvent {
    vcard?: string | null;
    truncated?: boolean;
    error?: string;
}

/**
 * The contact of a sharedContact event. The text comes from whichever app
 * sent the share: vCardFromOutside parses its first contact only, one
 * line and a bounded length per field, and the result is only ever shown
 * through escaped text and stored on a tap of the user. An error code the
 * plugin does not document is `unreadable`; a share whose first contact
 * holds no field at all is `empty`.
 */
export function sharedContactFrom(ev: SharedContactEvent): SharedContact {
    if (ev.error) {
        const error = PLUGIN_ERRORS.find((e) => e === ev.error) ?? "unreadable";
        return { ok: false, error };
    }
    if (typeof ev.vcard !== "string" || ev.vcard.trim() === "") return { ok: false, error: "empty" };
    const read = vCardFromOutside(ev.vcard);
    if (!read) return { ok: false, error: "not_vcard" };
    if (!read.fields.fn && presentKeys(read.fields).length === 0) return { ok: false, error: "empty" };
    return { ok: true, fields: read.fields, contacts: read.contacts, truncated: ev.truncated === true };
}

// The last share until the NFC tool takes it; while the tool is open, its
// watcher gets each share instead.
let pending: SharedContact | null = null;
let watcher: ((share: SharedContact) => void) | null = null;

/** Hands a share to the open NFC tool, or keeps it for the next one to mount; a newer share replaces an untaken one. */
export function setPendingShare(share: SharedContact): void {
    if (watcher) watcher(share);
    else pending = share;
}

/** The kept share, or null; the call clears it. */
export function takePendingShare(): SharedContact | null {
    const share = pending;
    pending = null;
    return share;
}

/** Sends every later setPendingShare() to `listener` until the returned function is called. One watcher at a time. */
export function watchShare(listener: (share: SharedContact) => void): () => void {
    watcher = listener;
    return () => {
        if (watcher === listener) watcher = null;
    };
}

/**
 * Handles a sharedContact event: the share, or its error, is kept for the
 * NFC tool and the app routes there, whatever the tool settings: the user
 * picked this app in the share sheet, and the tool screen says how to turn
 * the tool or NFC on. Returns the share.
 */
export function receiveSharedContact(
    ev: SharedContactEvent,
    deps: { navigate(url: string): void },
): SharedContact {
    const share = sharedContactFrom(ev);
    setPendingShare(share);
    deps.navigate(SHARE_ROUTE);
    return share;
}
