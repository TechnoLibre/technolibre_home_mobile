// Display model of a card and of its records, pure (no Capacitor, no DOM).
// The tool screen and the shared records view render these shapes as is.

import type { NfcWireTag } from "../../plugins/nfcPlugin";
import type { WifiConfig } from "../card/content";
import { parseMediaTag } from "../media/mediaTag";
import type { MediaTag } from "../media/mediaTag";
import { parseWifi } from "../card/wifi";
import { parseEnvelope } from "./erplibreJson";
import { geoUri, parseGeoUri, readMapLink, sendableGeoUri } from "./geo";
import { decodeRecord, fromWire } from "./ndef";
import type { DecodedRecord, WireRecord } from "./ndef";
import { parseVCard, VCARD_FIELD_ORDER } from "./vcard";
import type { VCardFieldKey } from "./vcard";

export interface TagSummary {
  /** "NTAG215 · 04:A2:…:80". */
  title: string;
  /** "212 / 504": bytes used over Ndef.getMaxSize(). */
  capacity: string;
  flags: { writable: boolean; lockable: boolean };
  records: DecodedRecord[];
}

export type RecordView =
  | { kind: "vcard"; fields: { key: VCardFieldKey; value: string }[] }
  | { kind: "json"; ok: true; type: string; version: number; data: string }
  | { kind: "json"; ok: false; text: string; error: "invalid_json" | "not_envelope" }
  // A record whose decoding or view threw, whatever its kind; `text` is
  // its decoded text, cut, or "" when it was not decoded.
  | { kind: "unreadable"; text: string }
  // `uri` is sendableGeoUri of lat, lon and label, the URI openGeo hands
  // to the map app: it carries what the view shows and nothing else, the
  // label only when `labelSent`.
  | { kind: "geo"; uri: string; lat: number; lon: number; label: string | null; labelSent: boolean }
  // A text that parseWifi reads; `text` is that text as read, `password`
  // its `P`, null when empty, and `connectable` false for an enterprise
  // network or an unknown `T`.
  | {
      kind: "wifi";
      text: string;
      ssid: string;
      security: WifiConfig["security"];
      hidden: boolean;
      password: string | null;
      connectable: boolean;
    }
  // A media tag record: the tag parseMediaTag reads from `text`, or `ok`
  // false when it refuses the text.
  | { kind: "media"; ok: true; tag: MediaTag; text: string }
  | { kind: "media"; ok: false; text: string }
  | Exclude<DecodedRecord, { kind: "vcard" } | { kind: "json" } | { kind: "media" }>;

/** Placeholder shown for a UID the plugin did not send. */
export const NO_UID = "—";

/**
 * A UID longer than 4 bytes keeps its first two bytes and its last one
 * ("04:A2:…:80"); a shorter one stays whole. An empty or missing UID, which
 * the plugin may omit, becomes NO_UID.
 */
export function shortUid(uid: string | undefined): string {
  if (!uid) return NO_UID;
  const bytes = uid.split(":");
  if (bytes.length <= 4) return uid;
  return `${bytes[0]}:${bytes[1]}:…:${bytes[bytes.length - 1]}`;
}

export function summarizeTag(tag: NfcWireTag): TagSummary {
  return {
    title: `${tag.chip} · ${shortUid(tag.uid)}`,
    capacity: `${tag.usedSize} / ${tag.maxSize}`,
    flags: { writable: tag.writable, lockable: tag.canMakeReadOnly },
    records: tag.records.map((w) => decodeRecord(fromWire(w))),
  };
}

/** Characters of a record's text kept in the view of a record that failed. */
export const FAILED_TEXT_MAX = 200;

/**
 * Decodes records for display: a vCard becomes its non-empty fields in
 * VCARD_FIELD_ORDER; ERPLibre JSON becomes its envelope with `data` indented
 * by two spaces, or the raw text with the reason it is not an envelope; a
 * URI that parseGeoUri reads becomes a geographic point (an unreadable
 * `geo:` stays a link), and so does a link in the exact form the geo
 * writer gives it (readMapLink); a point's `uri` is rebuilt by
 * sendableGeoUri from its lat, lon and label, so a card's other query text
 * and parameters are dropped, and so is a label too long to send; a text
 * that parseWifi reads becomes a Wi-Fi network; a media tag becomes the tag
 * parseMediaTag reads, or its text with `ok` false; every other kind is the
 * decoded record unchanged.
 *
 * Each record is decoded on its own: one that throws, from undecodable
 * base64 to a stack overflow, becomes an unreadable view of its first
 * FAILED_TEXT_MAX characters, or of no text when it was not decoded, and
 * the other records keep their views.
 */
export function recordViews(records: WireRecord[]): RecordView[] {
  return records.map((w): RecordView => {
    let text = "";
    try {
      const d = decodeRecord(fromWire(w));
      if ("text" in d && d.text) text = d.text;
      return recordView(d);
    } catch {
      const cut = text.length > FAILED_TEXT_MAX ? `${text.slice(0, FAILED_TEXT_MAX)}…` : text;
      return { kind: "unreadable", text: cut };
    }
  });
}

function recordView(d: DecodedRecord): RecordView {
  if (d.kind === "vcard") {
    const parsed = parseVCard(d.text);
    return {
      kind: "vcard",
      fields: VCARD_FIELD_ORDER.filter((key) => parsed[key]).map((key) => ({
        key,
        value: parsed[key] as string,
      })),
    };
  }
  if (d.kind === "json") {
    const res = parseEnvelope(d.text);
    if (!res.ok) return { kind: "json", ok: false, text: d.text, error: res.error };
    const { type, version, data } = res.envelope;
    return { kind: "json", ok: true, type, version, data: JSON.stringify(data, null, 2) };
  }
  if (d.kind === "media") {
    const res = parseMediaTag(d.text);
    return res.ok ? { kind: "media", ok: true, tag: res.tag, text: d.text } : { kind: "media", ok: false, text: d.text };
  }
  if (d.kind === "text") {
    const wifi = parseWifi(d.text);
    if (wifi) {
      const { ssid, security, hidden, password } = wifi.config;
      return {
        kind: "wifi",
        text: d.text,
        ssid,
        security,
        hidden,
        password: password || null,
        connectable: wifi.connectable,
      };
    }
  }
  if (d.kind === "uri") {
    const point = parseGeoUri(d.uri);
    if (point) {
      const { uri, labelSent } = sendableGeoUri(point);
      return { kind: "geo", uri, lat: point.lat, lon: point.lon, label: point.label ?? null, labelSent };
    }
    const link = readMapLink(d.uri);
    if (link) {
      return { kind: "geo", uri: geoUri(link), lat: link.lat, lon: link.lon, label: null, labelSent: false };
    }
  }
  return d;
}
