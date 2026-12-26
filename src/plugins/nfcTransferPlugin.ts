import { Capacitor, registerPlugin, type PermissionState, type PluginListenerHandle } from "@capacitor/core";

/**
 * Bridge of NfcTransferPlugin.java (android/app/src/main/java/ca/erplibre/home/nfctransfer/).
 *
 * Sends one picture or one song to another ERPLibre phone held against
 * this one: the sender's phone answers as a card (HCE), the receiver's
 * reads it in reader mode. The protocol (segments, encryption, checks,
 * resume) runs natively; no byte of the file crosses the bridge, only
 * the URI to send and the events of the session.
 *
 * Every method but getStatus rejects "removed" in a build made with
 * -PnoNfcTransfer; getStatus answers `removed: true` there. The other
 * reject codes are the TransferFailure strings, read by failureOf.
 *
 * A file above the receiver's threshold that goes over NFC brings, on
 * each phone, a "link" event of link "nfc" whose reason is a WifiReason.
 *
 * Events: one listener event, "transfer", typed TransferEvent. They are
 * not retained but "shared": a screen that mounts or resumes calls
 * getState() for what it missed. "shared" tells that Android's share menu
 * gave a file to send (« ERPLibre — envoyer par NFC »); it is retained
 * until a listener exists, and the file is the one takePendingShare()
 * hands over, once.
 */

export type TransferRole = "send" | "receive";
export type TransferLink = "nfc" | "wifi";
export type TransferFamily = "image" | "audio";

/**
 * Every reject code and failed reason of the transfer, in one list for
 * failureOf. unknown_send: armSend names a file that is no longer prepared
 * (replaced, or deleted by a cancel); no_activity, no_settings, no_picker:
 * Android has no screen to open. invalid_arguments, a caller's bug, is not
 * listed and reads as "unknown".
 */
export const TRANSFER_FAILURES = [
    "removed", "nfc_unsupported", "nfc_off", "no_hce", "uri_not_allowed", "read_failed",
    "not_media", "too_large", "bad_offer", "sha_mismatch", "type_mismatch", "no_space", "save_failed",
    "storage_denied", "expired", "version", "busy", "not_erplibre", "link", "wifi_failed",
    "unknown_send", "no_activity", "no_settings", "no_picker",
] as const;
export type TransferFailure = (typeof TRANSFER_FAILURES)[number];

/**
 * Why a file above the receiver's threshold goes over NFC rather than Wi-Fi
 * Direct, a closed list (WifiReason.java): the receiver runs Android 9 or
 * earlier, has no Wi-Fi Direct, has its Wi-Fi off, its location services
 * off on Android 10 to 12, refused the permission, or the sender offered
 * no Wi-Fi Direct. The receiver sends it in its ACCEPT, so both phones
 * name the same reason.
 */
export const WIFI_REASONS = [
    "receiver_old", "no_wifi_direct", "wifi_off", "location_off", "permission", "sender_cannot",
] as const;
export type WifiReason = (typeof WIFI_REASONS)[number];

/** value when it is a WifiReason, else null. */
export function wifiReasonOf(value: unknown): WifiReason | null {
    return typeof value === "string" && (WIFI_REASONS as readonly string[]).includes(value) ? (value as WifiReason) : null;
}

export type WaitReason = "link_lost" | "not_sending" | "peer_deciding" | "peer_code" | "own_code" | "wifi_starting"
    | "other_sender" | "other_receiver" | "arm_expired" | "too_many_attempts";

export interface TransferStatus {
    /** The APK was built with -PnoNfcTransfer: every other method rejects "removed". */
    removed: boolean;
    nfc: "unsupported" | "off" | "on";
    /** The phone can emulate a card, which sending needs. */
    hce: boolean;
    /** Android routes the ERPLibre AID to this app's service (false: another app owns it, or the service is off). */
    hceRouted: boolean;
    /** This phone can use Wi-Fi Direct now (Android 10+, Wi-Fi on, location on for 10 to 12), the permission aside. */
    wifiDirect: boolean;
    /** Android 10 to 12 with the location services off: the one thing that keeps Wi-Fi Direct from this phone. */
    wifiLocationOff?: boolean;
    /** The phone's own name, announced when the settings give none. */
    deviceName: string;
}

export interface PreparedFile {
    sendId: string;
    /** The name announced to the receiver, cleaned. */
    name: string;
    /** The MIME type read from the file's bytes, not the provider's. */
    mime: string;
    kind: TransferFamily;
    size: number;
    /**
     * A photo above the threshold given to prepareSend whose long side is
     * above 2048 px (not a GIF, nor an animated WebP): reduceImage can
     * shrink it. Always false from reduceImage, and without a threshold.
     */
    reducible: boolean;
}

export interface TransferOffer {
    sessionId: string;
    name: string;
    mime: string;
    family: TransferFamily;
    size: number;
    /** The sender's announced device name, cleaned; may be "". */
    peerName: string;
    /** The 4-digit code shown on both phones. */
    code: string;
    /** Above this phone's maximum: only a refusal is possible. */
    tooLarge: boolean;
    wifiOffered: boolean;
    suggestedLink: TransferLink;
    /** Why a file above this phone's threshold is suggested over NFC, the permission not asked yet; null otherwise. */
    wifiReason: WifiReason | null;
}

export type TransferEvent =
    | { type: "connected"; role: TransferRole; sessionId: string; peerName: string; code: string; resumed: boolean }
    | ({ type: "offer"; role: "receive" } & TransferOffer)
    | { type: "waiting"; role: TransferRole; reason: WaitReason }
    | { type: "progress"; role: TransferRole; done: number; total: number; link: TransferLink }
    | { type: "link"; role: TransferRole; link: TransferLink; fallback: boolean; reason?: WifiReason }
    | { type: "done"; role: TransferRole; name: string; mime: string; uri: string | null }
    | { type: "failed"; role: TransferRole; reason: TransferFailure }
    // takeover, send role: a new receiver's handshake took the live session over; no user cancelled it.
    | { type: "cancelled"; role: TransferRole; byPeer: boolean; takeover?: boolean }
    | { type: "refused"; role: "send" }
    | { type: "shared"; uri: string };

/**
 * One role as getState() reads it: the type of its last event as `state`
 * ("armed" or "waiting" before the first), the reason of the last waiting
 * or failed, the last progress, the peer and code of the last connected,
 * the WifiReason of the last link event that carried one, and for the
 * receiver the last offer and whether the user accepted it. The receive
 * role is null unless its session is live.
 */
export interface TransferRoleState {
    sessionId: string | null;
    state: string;
    reason: string | null;
    done: number;
    total: number;
    peerName: string | null;
    code: string | null;
    wifiReason?: WifiReason | null;
    offer?: (TransferOffer & { type: "offer"; role: "receive" }) | null;
    /** Receive role: the user accepted the offer of this live session. */
    accepted?: boolean;
}

/**
 * Where the file to send comes from: the file picker, an album's track, a
 * note's photo, or Android's share menu. With "share", prepareSend refuses
 * a URI of the app's own providers again.
 */
export type SendOrigin = "picker" | "media" | "note" | "share";

export interface NfcTransferPluginApi {
    getStatus(): Promise<TransferStatus>;
    openNfcSettings(): Promise<void>;
    /**
     * Copies the file once into the app's private work folder; threshold is
     * the sender's NFC threshold in bytes, which `reducible` is measured
     * against; origin "share" makes a URI of the app's own providers
     * uri_not_allowed. Rejects uri_not_allowed, read_failed, not_media,
     * too_large, no_space. A newer call or cancelSend cuts a copy still
     * running, which then rejects read_failed.
     */
    prepareSend(o: { uri: string; threshold?: number; origin?: SendOrigin }): Promise<PreparedFile>;
    /**
     * Shrinks the prepared photo sendId to 2048 px on its long side (JPEG, or
     * WebP for a WebP; its EXIF, location included, dropped) into a new copy
     * that replaces it. Rejects unknown_send when sendId is no longer the
     * file prepared, no_space, read_failed; the original stays prepared on
     * read_failed and no_space.
     */
    reduceImage(o: { sendId: string }): Promise<PreparedFile>;
    /**
     * Offers the prepared file to the next phone that touches this one, while
     * the app is in front; wifiDirect offers Wi-Fi Direct too, which the
     * plugin keeps only when this phone can use it and the permission is
     * granted. Rejects no_hce, unknown_send.
     */
    armSend(o: { sendId: string; verifyDevice: boolean; deviceName: string; wifiDirect: boolean }): Promise<void>;
    /** The answer to the code shown for sessionId; another session's id changes nothing. same false cancels it, the copy kept. */
    confirmCode(o: { sessionId: string; same: boolean }): Promise<void>;
    /** Ends the sending and deletes the copy: once the receiver is told, or at once when no sender holds it. */
    cancelSend(): Promise<void>;
    restartSend(): Promise<void>;
    /** Reader mode on while the app is in front; rejects nfc_unsupported, nfc_off, storage_denied (Android 7 to 9). */
    startReceive(o: { maxBytes: number; thresholdBytes: number; deviceName: string; verifyDevice: boolean }): Promise<void>;
    stopReceive(): Promise<void>;
    /**
     * codeSame confirms the session's code first; with the device check on,
     * an acceptance needs it. link "wifi" without the Wi-Fi Direct permission
     * goes out as "nfc".
     */
    decide(o: { sessionId: string; accept: boolean; link: TransferLink; codeSame?: boolean }): Promise<void>;
    cancelReceive(o: { sessionId: string }): Promise<void>;
    replaceReceive(o: { sessionId: string }): Promise<void>;
    pickFile(): Promise<{ uri?: string; cancelled?: boolean }>;
    /**
     * Whether Wi-Fi Direct may be used: nearby devices from Android 13, the
     * precise location from Android 10 to 12 (approximate alone is
     * "denied"), always "denied" below Android 10. Nothing is asked.
     */
    wifiPermission(): Promise<{ state: PermissionState }>;
    /** Asks the permission of wifiPermission unless granted; the dialog pauses the app. */
    requestWifiPermission(): Promise<{ state: PermissionState }>;
    getState(): Promise<{ send: TransferRoleState | null; receive: TransferRoleState | null }>;
    /** The content: URI of the last file shared from another app, or null; taken once. */
    takePendingShare(): Promise<{ uri: string | null }>;
    addListener(e: "transfer", cb: (ev: TransferEvent) => void): Promise<PluginListenerHandle>;
}

export const NfcTransferPlugin = registerPlugin<NfcTransferPluginApi>("NfcTransferPlugin");

/** The transfer exists only in the Android app. */
export function nfcTransferAvailable(): boolean {
    return Capacitor.getPlatform() === "android";
}

/** The reject code of a failed call when it is a TransferFailure, else "unknown". */
export function failureOf(e: unknown): TransferFailure | "unknown" {
    const code = (e as { code?: unknown } | null)?.code;
    return typeof code === "string" && (TRANSFER_FAILURES as readonly string[]).includes(code)
        ? (code as TransferFailure)
        : "unknown";
}
