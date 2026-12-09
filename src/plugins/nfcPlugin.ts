import { registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

import type { WireRecord } from "../services/nfc/ndef";
import type { SharedContactEvent } from "../services/nfc/sharedContact";
import type { PhonePick, VCardFieldKey } from "../services/nfc/vcard";

export type NfcChip =
    | "NTAG213"
    | "NTAG215"
    | "NTAG216"
    | "MIFARE Ultralight"
    | "MIFARE Classic"
    | "ISO 15693"
    | "unknown";

/** Android READ_CONTACTS state, as Capacitor reports a permission alias. */
export type ContactsPermission = "granted" | "denied" | "prompt" | "prompt-with-rationale";

/** A card read while nothing is armed. */
export interface NfcWireTag {
    /** "04:A2:…", upper-case hex bytes joined by ":". */
    uid: string;
    /** Simple class names of the tag's techs, e.g. "NfcA", "Ndef". */
    techs: string[];
    chip: NfcChip;
    /** The card exposes Ndef; maxSize and the flags below are 0/false otherwise. */
    ndef: boolean;
    /** Ndef.getMaxSize(): bytes available to the raw NDEF message, TLV header excluded. */
    maxSize: number;
    usedSize: number;
    writable: boolean;
    canMakeReadOnly: boolean;
    /** Not NDEF yet but formattable: a write formats it with its message. */
    ndefFormatable: boolean;
    records: WireRecord[];
}

export type NfcAction = "write" | "erase" | "lock";

/** Phases of an armed write or erase, in order: connected to the card,
 *  writing (or formatting) it, re-reading it to compare. */
export type NfcWritePhase = "detected" | "writing" | "verifying";

export type NfcFailure =
    | "too_large"
    | "read_only"
    | "not_ndef"
    | "io"
    | "lost"
    | "verify_failed"
    | "wrong_card"
    | "cannot_lock";

/** Why a card touched while nothing is armed could not be read. */
export type NfcReadFailure = "lost" | "io" | "format";

interface NfcPluginApi {
    /** supported: the phone has an NFC adapter; enabled: it is switched on. */
    getStatus(): Promise<{ supported: boolean; enabled: boolean }>;
    /** Opens the system NFC settings screen, or the wireless settings
     *  where it is missing; rejects "no_settings" when neither exists. */
    openSettings(): Promise<void>;
    /** Turns reader mode on while the app is in front; rejects
     *  "nfc_unsupported" without an adapter. */
    startSession(): Promise<void>;
    /** Turns reader mode off and disarms. */
    stopSession(): Promise<void>;
    /** The next card is written with these records, re-read and compared,
     *  then the plugin disarms. Rejects "missing:records" or "bad_record". */
    armWrite(o: { records: WireRecord[] }): Promise<void>;
    /** The next card is written with one empty record, then the plugin disarms. */
    armErase(): Promise<void>;
    /** The next card is made read-only only if its UID is expectedUid,
     *  else "wrong_card"; then the plugin disarms. */
    armLock(o: { expectedUid: string }): Promise<void>;
    /** Drops the armed action; the next card is read. */
    disarm(): Promise<void>;
    /** System picker of a contact's phone number: the chosen row's
     *  display name and number. The picker grants read access to that one
     *  row, so no contacts permission is needed. Rejects "no_picker",
     *  "contact_not_found" or "contact_unreadable: <reason>". */
    pickContact(): Promise<{ cancelled: boolean } & PhonePick>;
    /** System picker of a whole contact, with READ_CONTACTS granted: its
     *  vCard export, read up to 64 KiB (`truncated` when bytes were left).
     *  Rejects "no_permission", "no_picker", "contact_not_found" or
     *  "contact_unreadable: <reason>". */
    pickFullContact(): Promise<{ cancelled: boolean; vcard?: string; truncated?: boolean }>;
    /** READ_CONTACTS state; "denied" is a refusal for good (the system
     *  asks no more), "prompt-with-rationale" a refusal it may ask again. */
    checkPermissions(): Promise<{ contacts: ContactsPermission }>;
    /** Asks for READ_CONTACTS when the system still may, then resolves its state. */
    requestPermissions(o: { permissions: "contacts"[] }): Promise<{ contacts: ContactsPermission }>;
    /** Opens this app's page of the system settings; rejects "no_settings". */
    openAppSettings(): Promise<void>;
    /** Records of the NDEF message that launched the app, or null; the
     *  call clears them. */
    getLaunchTag(): Promise<{ records: WireRecord[] | null }>;
    /** Opens a geo: URI in the phone's default map app, without a
     *  chooser. Rejects "bad_uri" for anything but the form geoUri writes,
     *  geo:<lat>,<lon>?q=<lat>,<lon> and an optional encoded label, of at
     *  most 2048 chars; "no_map_app" when no app handles it. */
    openGeo(o: { uri: string }): Promise<void>;
    /** Opens the Contacts app's editor for a new contact, prefilled from
     *  the vCard view's fields by key (fn, org, title, tel, cell, email,
     *  url, street, city, region, zip, country); nothing is saved until the
     *  user saves it there. Rejects "missing:fields", "no_activity", or
     *  "no_contacts_app" when no app takes the intent. */
    addToContacts(o: { fields: Partial<Record<VCardFieldKey, string>> }): Promise<void>;
    /** Enables or disables the activity-alias that receives text, vCard
     *  and geo: cards; written only when its state differs. A disable
     *  waits while the app's task was started through the alias, since it
     *  would close that task. Rejects "missing:enabled" or "no_alias". */
    setCardAlias(o: { enabled: boolean }): Promise<void>;

    /** A card read while nothing is armed. */
    addListener(
        eventName: "tag",
        listener: (tag: NfcWireTag) => void
    ): Promise<PluginListenerHandle>;
    /** A card touched while nothing is armed could not be read: it left
     *  the field (lost), its NDEF message is malformed (format), or io.
     *  Nothing half-read is emitted as a tag. */
    addListener(
        eventName: "readError",
        listener: (ev: { reason: NfcReadFailure; uid: string | null }) => void
    ): Promise<PluginListenerHandle>;
    /** An armed write or erase reached a phase on this card. maxSize is
     *  Ndef.getMaxSize() once connected through Ndef, 0 on a card being
     *  formatted; "verifying" is skipped on a formatted card. */
    addListener(
        eventName: "writeProgress",
        listener: (ev: {
            action: NfcAction;
            phase: NfcWritePhase;
            uid: string | null;
            chip: NfcChip;
            maxSize: number;
        }) => void
    ): Promise<PluginListenerHandle>;
    /** The armed action succeeded on this card. verified, for a write or
     *  an erase: true when the card was re-read and matched, false when it
     *  was formatted and could not be re-read; absent for a lock. */
    addListener(
        eventName: "written",
        listener: (ev: {
            action: NfcAction;
            uid: string;
            verified?: boolean;
        }) => void
    ): Promise<PluginListenerHandle>;
    /** The armed action failed; the plugin is disarmed. */
    addListener(
        eventName: "writeError",
        listener: (ev: {
            action: NfcAction;
            reason: NfcFailure;
            uid: string | null;
        }) => void
    ): Promise<PluginListenerHandle>;
    /** The NDEF message that launched or re-entered the app; retained
     *  until the first listener is added. Emitted once per card touch: a
     *  relaunch from Recents or an activity rebuilt from saved state
     *  emits nothing. */
    addListener(
        eventName: "launchTag",
        listener: (ev: { records: WireRecord[] }) => void
    ): Promise<PluginListenerHandle>;
    /** A vCard shared to the app (ACTION_SEND text/x-vcard or text/vcard):
     *  its text read up to 64 KiB, or an error ("refused", "empty",
     *  "unreadable"). Retained until the first listener is added, and
     *  emitted once per share like launchTag. */
    addListener(
        eventName: "sharedContact",
        listener: (ev: SharedContactEvent) => void
    ): Promise<PluginListenerHandle>;
}

export const NfcPlugin = registerPlugin<NfcPluginApi>("NfcPlugin");
