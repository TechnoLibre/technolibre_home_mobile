// Card contents <-> NDEF records. Pure: no DOM, no Capacitor.

import {
  MIME_ERPLIBRE_JSON,
  MIME_VCARD,
  decodeRecord,
  fromWire,
  mimeRecord,
  textRecord,
  uriRecord,
} from "../nfc/ndef";
import type { NdefRecord, WireRecord } from "../nfc/ndef";
import type { CardContent } from "./content";

/**
 * The NDEF record of a content: a vCard or an ERPLibre envelope as a MIME
 * record, a text as a text record, a URI as a URI record, an `ndef` content
 * as its record unchanged. A `wifi` content, which no writer composes,
 * throws.
 */
export function toNdef(c: CardContent): NdefRecord {
  switch (c.kind) {
    case "vcard":
      return mimeRecord(MIME_VCARD, c.text);
    case "text":
      return textRecord(c.text, c.lang);
    case "uri":
      return uriRecord(c.uri);
    case "json":
      return mimeRecord(MIME_ERPLIBRE_JSON, c.text);
    case "ndef":
      return fromWire(c.record);
    default:
      throw new Error(`no NDEF record for a ${c.kind} content`);
  }
}

/**
 * The content of a record read: a vCard, ERPLibre JSON, text or URI record
 * gives that kind with its decoded text; any other record (empty, AAR,
 * open-app marker, unknown) stays an `ndef` content holding `w` itself.
 */
export function contentOfRecord(w: WireRecord): CardContent {
  const decoded = decodeRecord(fromWire(w));
  switch (decoded.kind) {
    case "vcard":
      return { kind: "vcard", text: decoded.text };
    case "json":
      return { kind: "json", text: decoded.text };
    case "text":
      return { kind: "text", text: decoded.text, lang: decoded.lang };
    case "uri":
      return { kind: "uri", uri: decoded.uri };
    default:
      return { kind: "ndef", record: w };
  }
}
