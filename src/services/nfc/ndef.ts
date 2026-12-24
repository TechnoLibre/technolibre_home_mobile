// NDEF record codec and message size, pure (no Capacitor, no DOM).
// WireRecord is the plugin's format: type, id and payload as base64.

import { MEDIA_TAG_TYPE } from "../media/mediaTag";

export { MEDIA_TAG_TYPE };

export const TNF = {
  EMPTY: 0,
  WELL_KNOWN: 1,
  MIME: 2,
  ABSOLUTE_URI: 3,
  EXTERNAL: 4,
  UNKNOWN: 5,
} as const;

export const MIME_VCARD = "text/vcard";
export const MIME_ERPLIBRE_JSON = "application/vnd.erplibre+json";
/** Package an older card's Android Application Record names for this app. */
export const AAR_PACKAGE = "ca.erplibre.home";
/** NFC Forum external type of the open-app marker; AndroidManifest.xml
 *  filters vnd.android.nfc://ext/ followed by this exact, lowercase name. */
export const OPEN_APP_TYPE = "erplibre.ca:open";
/** The marker's one payload byte. */
export const OPEN_APP_VERSION = 1;

const AAR_TYPE = "android.com:pkg";

export interface WireRecord {
  tnf: number;
  type: string;
  id: string;
  payload: string;
}

export interface NdefRecord {
  tnf: number;
  type: Uint8Array;
  id: Uint8Array;
  payload: Uint8Array;
}

export type DecodedRecord =
  | { kind: "text"; text: string; lang: string }
  | { kind: "vcard"; text: string }
  | { kind: "json"; text: string }
  | { kind: "aar"; pkg: string }
  | { kind: "open_app" }
  // A media tag record: `text` is its payload decoded as the Java reader
  // decodes it (mediaText), which parseMediaTag has not checked yet.
  | { kind: "media"; text: string }
  | { kind: "uri"; uri: string }
  | { kind: "empty" }
  | { kind: "other"; tnf: number; type: string; hex: string; text: string | null };

// NFC Forum URI RTD abbreviation table, indexed by the identifier code.
const URI_PREFIXES = [
  "",
  "http://www.",
  "https://www.",
  "http://",
  "https://",
  "tel:",
  "mailto:",
  "ftp://anonymous:anonymous@",
  "ftp://ftp.",
  "ftps://",
  "sftp://",
  "smb://",
  "nfs://",
  "ftp://",
  "dav://",
  "news:",
  "telnet://",
  "imap:",
  "rtsp://",
  "urn:",
  "pop:",
  "sip:",
  "sips:",
  "tftp:",
  "btspp://",
  "btl2cap://",
  "btgoep://",
  "tcpobex://",
  "irdaobex://",
  "file://",
  "urn:epc:id:",
  "urn:epc:tag:",
  "urn:epc:pat:",
  "urn:epc:raw:",
  "urn:epc:",
  "urn:nfc:",
];

const encoder = new TextEncoder();

function utf8(s: string): Uint8Array {
  return encoder.encode(s);
}

function bytesToBase64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toWire(r: NdefRecord): WireRecord {
  return {
    tnf: r.tnf,
    type: bytesToBase64(r.type),
    id: bytesToBase64(r.id),
    payload: bytesToBase64(r.payload),
  };
}

export function fromWire(w: WireRecord): NdefRecord {
  return {
    tnf: w.tnf,
    type: base64ToBytes(w.type),
    id: base64ToBytes(w.id),
    payload: base64ToBytes(w.payload),
  };
}

// RTD Text: status byte = UTF-8 flag clear (bit 7) | language length, then the
// language code, then the UTF-8 text.
export function textRecord(text: string, lang: string): NdefRecord {
  const l = utf8(lang);
  const t = utf8(text);
  const payload = new Uint8Array(1 + l.length + t.length);
  payload[0] = l.length;
  payload.set(l, 1);
  payload.set(t, 1 + l.length);
  return { tnf: TNF.WELL_KNOWN, type: utf8("T"), id: new Uint8Array(), payload };
}

export function mimeRecord(mime: string, text: string): NdefRecord {
  return { tnf: TNF.MIME, type: utf8(mime), id: new Uint8Array(), payload: utf8(text) };
}

// RTD URI: the longest matching prefix becomes a one-byte code (0 = none).
export function uriRecord(uri: string): NdefRecord {
  let code = 0;
  for (let i = 1; i < URI_PREFIXES.length; i++) {
    const p = URI_PREFIXES[i];
    if (uri.startsWith(p) && p.length > URI_PREFIXES[code].length) code = i;
  }
  const rest = utf8(uri.slice(URI_PREFIXES[code].length));
  const payload = new Uint8Array(1 + rest.length);
  payload[0] = code;
  payload.set(rest, 1);
  return { tnf: TNF.WELL_KNOWN, type: utf8("U"), id: new Uint8Array(), payload };
}

// Android Application Record: external type android.com:pkg, package name
// payload. The app writes none: on a phone without the package, Android
// opens the Play Store page of that name. Built here for the AAR an older
// card carries, which decodeRecord reads.
export function aarRecord(pkg: string = AAR_PACKAGE): NdefRecord {
  return { tnf: TNF.EXTERNAL, type: utf8(AAR_TYPE), id: new Uint8Array(), payload: utf8(pkg) };
}

// Open-app marker: external type OPEN_APP_TYPE, payload OPEN_APP_VERSION.
// Written first on the card, it is the record Android dispatches on: the
// app's NDEF_DISCOVERED filter takes the whole message, and a phone without
// the app finds no activity for it and opens none.
export function openAppRecord(): NdefRecord {
  return { tnf: TNF.EXTERNAL, type: utf8(OPEN_APP_TYPE), id: new Uint8Array(), payload: new Uint8Array([OPEN_APP_VERSION]) };
}

// Media tag: external type MEDIA_TAG_TYPE, the tag's text as UTF-8 payload.
// First on the card, it is the record Android dispatches on; the text is not
// checked here (parseMediaTag).
export function mediaTagRecord(text: string): NdefRecord {
  return { tnf: TNF.EXTERNAL, type: utf8(MEDIA_TAG_TYPE), id: new Uint8Array(), payload: utf8(text) };
}

// Strict UTF-8 decode; null when the bytes are not valid UTF-8 or hold U+FFFD.
function strictText(b: Uint8Array): string | null {
  try {
    const s = new TextDecoder("utf-8", { fatal: true }).decode(b);
    return s.includes("�") ? null : s;
  } catch {
    return null;
  }
}

// A media tag's payload decoded as Java's UTF-8 CharsetDecoder with REPORT
// does: null for malformed bytes, a leading BOM kept as U+FEFF and a literal
// U+FFFD kept, so parseMediaTag refuses or accepts the same text as the
// native reader.
function mediaText(b: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);
  } catch {
    return null;
  }
}

function lossyText(b: Uint8Array): string {
  return new TextDecoder("utf-8").decode(b);
}

function sameBytes(a: Uint8Array, s: string): boolean {
  const b = utf8(s);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function hex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");
}

/** True for the open-app marker, or for an older card's AAR naming this app. */
export function opensApp(d: DecodedRecord): boolean {
  return d.kind === "open_app" || (d.kind === "aar" && d.pkg === AAR_PACKAGE);
}

export function decodeRecord(r: NdefRecord): DecodedRecord {
  if (r.tnf === TNF.EMPTY) return { kind: "empty" };
  if (r.tnf === TNF.WELL_KNOWN && sameBytes(r.type, "T") && r.payload.length >= 1) {
    const langLen = r.payload[0] & 0x3f;
    const utf16 = (r.payload[0] & 0x80) !== 0;
    const lang = lossyText(r.payload.slice(1, 1 + langLen));
    const body = r.payload.slice(1 + langLen);
    const text = new TextDecoder(utf16 ? "utf-16be" : "utf-8").decode(body);
    return { kind: "text", text, lang };
  }
  if (r.tnf === TNF.WELL_KNOWN && sameBytes(r.type, "U") && r.payload.length >= 1) {
    const prefix = URI_PREFIXES[r.payload[0]] ?? "";
    return { kind: "uri", uri: prefix + lossyText(r.payload.slice(1)) };
  }
  if (r.tnf === TNF.MIME) {
    if (sameBytes(r.type, MIME_ERPLIBRE_JSON)) return { kind: "json", text: lossyText(r.payload) };
    if (sameBytes(r.type, MIME_VCARD) || sameBytes(r.type, "text/x-vcard")) {
      return { kind: "vcard", text: lossyText(r.payload) };
    }
  }
  if (r.tnf === TNF.EXTERNAL && sameBytes(r.type, AAR_TYPE)) {
    return { kind: "aar", pkg: lossyText(r.payload) };
  }
  // Any payload: a later version of the marker still opens the app.
  if (r.tnf === TNF.EXTERNAL && sameBytes(r.type, OPEN_APP_TYPE)) return { kind: "open_app" };
  // Decoded as the Java reader decodes it: malformed UTF-8 stays `other`.
  if (r.tnf === TNF.EXTERNAL && sameBytes(r.type, MEDIA_TAG_TYPE)) {
    const text = mediaText(r.payload);
    if (text !== null) return { kind: "media", text };
  }
  return {
    kind: "other",
    tnf: r.tnf,
    type: lossyText(r.type),
    hex: hex(r.payload),
    text: strictText(r.payload),
  };
}

// Bytes of the encoded NDEF message: header byte, type length, payload length
// (1 byte below 256, else 4), ID length only when an id is present.
export function messageSize(records: NdefRecord[]): number {
  if (records.length === 0) return 3;
  let total = 0;
  for (const r of records) {
    total += 2 + (r.payload.length < 256 ? 1 : 4);
    if (r.id.length > 0) total += 1 + r.id.length;
    total += r.type.length + r.payload.length;
  }
  return total;
}

// maxSize is Android's Ndef.getMaxSize(), which already excludes the TLV.
export function fitCheck(
  records: NdefRecord[],
  maxSize: number,
): { size: number; maxSize: number; fits: boolean } {
  const size = messageSize(records);
  return { size, maxSize, fits: size <= maxSize };
}
