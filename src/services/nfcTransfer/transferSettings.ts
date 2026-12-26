/**
 * Settings of the NFC file transfer, in localStorage under
 * `options.nfc.transfer.*`. getNfcSettings() reads only its own keys, so
 * these never change an NFC switch. The native side never reads them: the
 * screens pass the values to startReceive and armSend.
 *
 * - threshold: above this size (bytes), the receiver suggests Wi-Fi Direct;
 *   at or below it the file goes over NFC alone.
 * - maxReceive: the largest file the receiver accepts; a larger offer is
 *   shown with « Refuser » only.
 * - verifyDevice: both phones confirm the 4-digit code before any data.
 * - deviceName: the name announced to the other phone; "" means the phone's
 *   own name, which the native side reads.
 */

export const THRESHOLD_CHOICES: readonly number[] = [262_144, 524_288, 1_048_576, 2_097_152, 5_242_880];
export const MAX_RECEIVE_CHOICES: readonly number[] = [10, 25, 50, 100, 250, 500].map((n) => n * 1_048_576);
export const DEFAULT_THRESHOLD = 1_048_576;
export const DEFAULT_MAX_RECEIVE = 52_428_800;
/** The bound of a device name on the wire (TransferProtocol.MAX_DEVICE_BYTES). */
export const MAX_DEVICE_BYTES = 40;

export interface TransferSettings {
    threshold: number;
    maxReceive: number;
    verifyDevice: boolean;
    deviceName: string;
}

const PREFIX = "options.nfc.transfer.";

/** UTF-8 length of one code point. A lone surrogate counts 3, as U+FFFD it encodes to. */
function utf8Length(cp: number): number {
    if (cp < 0x80) return 1;
    if (cp < 0x800) return 2;
    if (cp < 0x10000) return 3;
    return 4;
}

/**
 * The longest prefix of `s` whose UTF-8 encoding fits in `max` bytes, cut
 * between code points: a surrogate pair is kept or dropped whole.
 */
export function cutUtf8(s: string, max: number): string {
    let bytes = 0;
    let out = "";
    for (const ch of s) {
        bytes += utf8Length(ch.codePointAt(0)!);
        if (bytes > max) break;
        out += ch;
    }
    return out;
}

/** A name as stored: spaces at both ends removed, then cut to MAX_DEVICE_BYTES. */
function cleanName(raw: string): string {
    return cutUtf8(raw.trim(), MAX_DEVICE_BYTES);
}

/** The stored number when it is one of `choices`, else `fallback`. */
function readChoice(key: string, choices: readonly number[], fallback: number): number {
    const stored = localStorage.getItem(PREFIX + key);
    if (stored === null) return fallback;
    const n = Number(stored);
    return choices.includes(n) ? n : fallback;
}

/** Every setting; a value never stored, or outside its list, reads as its default. */
export function getTransferSettings(): TransferSettings {
    return {
        threshold: readChoice("threshold", THRESHOLD_CHOICES, DEFAULT_THRESHOLD),
        maxReceive: readChoice("maxReceive", MAX_RECEIVE_CHOICES, DEFAULT_MAX_RECEIVE),
        verifyDevice: localStorage.getItem(PREFIX + "verifyDevice") === "true",
        deviceName: cleanName(localStorage.getItem(PREFIX + "deviceName") ?? ""),
    };
}

/**
 * Stores one setting. A threshold or maximum outside its list is not
 * stored, so the previous value stays; a device name is stored cleaned
 * (see cleanName).
 */
export function setTransferSetting<K extends keyof TransferSettings>(k: K, v: TransferSettings[K]): void {
    switch (k) {
        case "threshold":
            if (THRESHOLD_CHOICES.includes(v as number)) localStorage.setItem(PREFIX + k, String(v));
            return;
        case "maxReceive":
            if (MAX_RECEIVE_CHOICES.includes(v as number)) localStorage.setItem(PREFIX + k, String(v));
            return;
        case "verifyDevice":
            localStorage.setItem(PREFIX + k, v ? "true" : "false");
            return;
        case "deviceName":
            localStorage.setItem(PREFIX + k, cleanName(String(v)));
            return;
    }
}
