// Geographic point writer: one URI record, an OpenStreetMap or Google Maps
// link that any phone's browser or map app opens, or a `geo:` URI that only
// an app reading NFC records shows. The draft records where the point came
// from; the editor fills lat/lon from that source. Pure.

import { formatLatLon, geoUri, googleMapsLink, inRange, osmLink, parseGeoUri, readMapLink } from "../../nfc/geo";
import type { GeoFormat } from "../../nfc/geo";
import { decodeRecord, fromWire, uriRecord } from "../../nfc/ndef";
import type { WireRecord } from "../../nfc/ndef";
import type { Translate, WriterLogic, WriterPart } from "../writer";

export type GeoSource = "current" | "note" | "manual" | "map";
export type { GeoFormat };

/** Every format in display order. */
export const GEO_FORMATS: GeoFormat[] = ["osm", "google", "geo"];

/** Every source in display order; the editor offers only the available ones. */
export const GEO_SOURCES: { id: GeoSource; available: boolean }[] = [
  { id: "current", available: true },
  { id: "note", available: true },
  { id: "manual", available: true },
  { id: "map", available: false },
];

/**
 * `accuracy` is the fix radius in metres, set only for a GPS fix. Only the
 * `geo` format writes `label`; the title shows it in every format.
 */
export interface GeoDraft {
  source: GeoSource;
  format: GeoFormat;
  lat: number | null;
  lon: number | null;
  label: string;
  labelOn: boolean;
  accuracy: number | null;
}

/** The label as the `geo` format writes it: trimmed, empty when switched off. */
function chosenLabel(draft: GeoDraft): string {
  return draft.labelOn ? draft.label.trim() : "";
}

/** The URI of the point in the draft's format; lat/lon must be in range. */
function pointUri(draft: GeoDraft, lat: number, lon: number): string {
  if (draft.format === "osm") return osmLink(lat, lon);
  if (draft.format === "google") return googleMapsLink(lat, lon);
  return geoUri({ lat, lon, label: chosenLabel(draft) });
}

function pointDetail(draft: GeoDraft, t: Translate): string {
  if (draft.lat === null || draft.lon === null) return "";
  const coords = formatLatLon(draft.lat, draft.lon);
  if (draft.accuracy === null) return coords;
  return `${coords} · ${t("nfc.geo.accuracy", { m: Math.round(draft.accuracy) })}`;
}

export const geoWriter: WriterLogic<GeoDraft> = {
  id: "geo",
  labelKey: "nfc.writer.geo.label",
  hintKey: "nfc.writer.geo.hint",
  icon: "M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  tint: "#fcebee",
  ink: "#b4233c",
  order: 60,
  available: () => true,
  newDraft: () => ({
    source: "current",
    format: "osm",
    lat: null,
    lon: null,
    label: "",
    labelOn: true,
    accuracy: null,
  }),
  compose(draft) {
    if (draft.lat === null || draft.lon === null) return { ok: false, error: "missing_point" };
    if (!inRange(draft.lat, draft.lon)) return { ok: false, error: "out_of_range" };
    return { ok: true, records: [uriRecord(pointUri(draft, draft.lat, draft.lon))] };
  },
  // The point is always on. Once the label has text, it is a toggleable
  // part with `geo`, and a disabled one with a web link, which carries none.
  parts(draft, t) {
    const parts: WriterPart[] = [
      { key: "point", label: t("nfc.part.point"), detail: pointDetail(draft, t), on: true, fixed: true },
    ];
    const label = draft.label.trim();
    if (label && draft.format === "geo") {
      parts.push({ key: "label", label: t("nfc.part.label"), detail: label, on: draft.labelOn });
    } else if (label) {
      parts.push({ key: "label", label: t("nfc.part.label"), on: false, disabledReason: t("nfc.geo.label_geo_only") });
    }
    return parts;
  },
  setPart(draft, key, on) {
    if (key === "label") draft.labelOn = on;
  },
  title(draft) {
    const label = chosenLabel(draft);
    if (label) return label;
    return draft.lat === null || draft.lon === null ? "" : formatLatLon(draft.lat, draft.lon);
  },
  // The app alias filters the `geo:` scheme and no http(s) scheme, which
  // would claim every web link, so only `geo` hands the card to ERPLibre.
  offersOpenApp: (draft) => draft.format === "geo",
  // Android's NfcDispatcher starts no ACTION_VIEW for an NDEF URI: a `geo:`
  // record goes only to an app with an NDEF_DISCOVERED filter on `geo`. A
  // web link goes to the browser, or to the map app that claims it.
  reach: (draft) => (draft.format === "geo" ? "nfc_app" : "anywhere"),
  // A `geo:` URI, or a link exactly as this writer writes it (readMapLink);
  // any other map link is left to the link writer.
  recognize(record: WireRecord) {
    const decoded = decodeRecord(fromWire(record));
    if (decoded.kind !== "uri") return null;
    const point = parseGeoUri(decoded.uri);
    const base = { source: "manual" as const, labelOn: true, accuracy: null };
    if (point) return { ...base, format: "geo", lat: point.lat, lon: point.lon, label: point.label ?? "" };
    const link = readMapLink(decoded.uri);
    if (!link) return null;
    return { ...base, format: link.format, lat: link.lat, lon: link.lon, label: "" };
  },
};
