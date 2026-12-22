// The text of a QR code read -> a card content and the NDEF records the
// read views show. Pure: no DOM, no Capacitor.

import { parseMediaTag } from "../media/mediaTag";
import { parseEnvelope } from "../nfc/erplibreJson";
import { decodeRecord, fromWire, textRecord, toWire } from "../nfc/ndef";
import type { WireRecord } from "../nfc/ndef";
import type { CardContent } from "./content";
import { toNdef } from "./nfcEncode";
import { parseWifi } from "./wifi";

/** A scheme followed by no whitespace: the whole text is one URI. */
const URI_TEXT = /^[a-z][a-z0-9+.-]*:\S*$/i;

/**
 * The content of a QR text, the first match in this order: a connectable
 * Wi-Fi network, a vCard (spaces allowed before `BEGIN:VCARD`), a media
 * tag that parseMediaTag accepts, a valid ERPLibre envelope, any other
 * `WIFI:` text as text, a URI without whitespace, else a text with no
 * language. A JSON text that is neither a media tag nor an envelope is a
 * text.
 */
export function qrContent(text: string): CardContent {
  const wifi = parseWifi(text);
  if (wifi?.connectable) return { kind: "wifi", wifi: wifi.config };
  if (/^\s*BEGIN:VCARD/i.test(text)) return { kind: "vcard", text };
  if (parseMediaTag(text).ok) return { kind: "media", text };
  if (parseEnvelope(text).ok) return { kind: "json", text };
  if (/^WIFI:/i.test(text)) return { kind: "text", text, lang: "" };
  if (URI_TEXT.test(text)) return { kind: "uri", uri: text };
  return { kind: "text", text, lang: "" };
}

/**
 * The one record a QR text gives, whose text or URI is `text` byte for
 * byte: a Wi-Fi network is the scanned text itself as a text record, not
 * its config written again; any other content is its NDEF record.
 */
export function qrRecords(text: string): WireRecord[] {
  const content = qrContent(text);
  if (content.kind === "wifi") return [toWire(textRecord(text, ""))];
  return [toWire(toNdef(content))];
}

/**
 * The text a QR code carries for `records`: the text or URI of the first
 * vCard, JSON, text, media tag or URI record, null when there is none.
 * Made for the one record qrRecords gives: on a message of several records
 * it returns the first textual one only and drops the rest, so it does not
 * make the QR text of an NFC message.
 */
export function qrTextOf(records: WireRecord[]): string | null {
  for (const w of records) {
    const decoded = decodeRecord(fromWire(w));
    if (decoded.kind === "vcard" || decoded.kind === "json" || decoded.kind === "text" || decoded.kind === "media") {
      return decoded.text;
    }
    if (decoded.kind === "uri") return decoded.uri;
  }
  return null;
}
