// Contents handed from one screen to the write wizard of a medium: a history
// row re-emitted on the NFC or the QR screen. Pure: a module-level map.

import { decodeRecord, fromWire } from "../nfc/ndef";
import type { WireRecord } from "../nfc/ndef";
import type { NfcRead } from "../nfc/nfcStore";
import type { Medium } from "./content";
import { MASK } from "./secrets";
import { hasEmptyWifiPassword } from "./wifi";
import { itemsFromRecords } from "./writerRegistry";

/** One content handed over: a writer id and its draft. */
export interface HandoffItem {
  writerId: string;
  draft: unknown;
}

/**
 * Contents for the wizard of a medium: its items (writer and draft), and
 * whether they come from a row whose secrets were masked, so the wizard
 * blocks emitting until they are retyped. `show`, set only on contents not
 * masked, asks the QR screen to draw `text` as it is, without the wizard:
 * `label` names it and `records` are what its template button saves.
 */
export interface CardHandoff {
  items: HandoffItem[];
  masked: boolean;
  show?: { text: string; label: string; records: WireRecord[] };
}

const pending = new Map<Medium, CardHandoff>();

/** Keeps `h` for the next screen of `target` to take; a newer one replaces one not taken. */
export function putHandoff(target: Medium, h: CardHandoff): void {
  pending.set(target, h);
}

/** The handoff kept for `target`, or null; the call clears it. */
export function takeHandoff(target: Medium): CardHandoff | null {
  const h = pending.get(target) ?? null;
  pending.delete(target);
  return h;
}

/**
 * True while a content handed from a masked row still lacks a secret: its
 * draft holds MASK anywhere, or it is a Wi-Fi network that is not open with
 * an empty password (maskWifi empties `P` rather than writing MASK). The
 * test reads the content, not its edits, so switching a part, a mode or a
 * note part leaves an item whose MASK is still there blocked.
 */
export function stillMasked(item: { writerId: string; draft: any; masked?: boolean }): boolean {
  if (!item.masked) return false;
  if (JSON.stringify(item.draft).includes(MASK)) return true;
  return item.writerId === "wifi" && item.draft.security !== "open" && item.draft.password === "";
}

/**
 * The decoded text of a textual record (text, vCard, JSON, media tag, URI),
 * null for any other.
 */
function textOf(record: WireRecord): string | null {
  const decoded = decodeRecord(fromWire(record));
  if (decoded.kind === "text" || decoded.kind === "vcard" || decoded.kind === "json" || decoded.kind === "media") {
    return decoded.text;
  }
  if (decoded.kind === "uri") return decoded.uri;
  return null;
}

/**
 * The items one record of a row gives. In a masked row, a Wi-Fi record with
 * no `T` and an emptied `P` is a network secured by its password, which
 * parseWifi reads as open once the password is gone: its item is WPA, so the
 * wizard asks for the password instead of emitting an open network.
 */
function itemsOfRecord(record: WireRecord, masked: boolean): HandoffItem[] {
  const items = itemsFromRecords([record]).items;
  if (!masked) return items;
  const text = textOf(record);
  return items.map((item) => {
    const draft = item.draft as { security?: string };
    if (item.writerId !== "wifi" || draft.security !== "open" || text === null) return item;
    return hasEmptyWifiPassword(text, true) ? { ...item, draft: { ...draft, security: "wpa" } } : item;
  });
}

/**
 * The contents of some records: the items they give (itemsFromRecords,
 * which needs the writers registered), records no writer recognizes left
 * out, and the `masked` flag. Masked, a Wi-Fi secured without `T` comes back
 * WPA (itemsOfRecord).
 */
export function handoffFromRecords(records: WireRecord[], masked: boolean): CardHandoff {
  if (!masked) return { items: itemsFromRecords(records).items, masked: false };
  return { items: records.flatMap((record) => itemsOfRecord(record, true)), masked: true };
}

/** The contents of a history row (handoffFromRecords on its records and `masked` flag). */
export function handoffFromRead(read: NfcRead): CardHandoff {
  return handoffFromRecords(read.records, read.masked);
}

/** A record that bears masking: its text holds MASK, or it is a `WIFI:` text with an emptied `P`. */
function bearsMask(record: WireRecord): boolean {
  const text = textOf(record);
  return text !== null && (text.includes(MASK) || hasEmptyWifiPassword(text));
}

/**
 * True for a masked row whose secret no editor can ask for: none of its
 * items is still masked (an enterprise Wi-Fi read as a text, a `T:nopass`
 * network that carried a password, a row whose masked record no writer
 * recognizes), or one of its records bearing the mask gives no item still
 * masked, so it would be dropped or emitted as it is. Such a row is not
 * re-emitted at all.
 */
export function notRetypable(read: Pick<NfcRead, "records" | "masked">): boolean {
  if (!read.masked) return false;
  let anyStillMasked = false;
  for (const record of read.records) {
    const still = itemsOfRecord(record, true).some((item) => stillMasked({ ...item, masked: true }));
    if (still) anyStillMasked = true;
    else if (bearsMask(record)) return true;
  }
  return !anyStillMasked;
}
