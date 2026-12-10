// Geographic point codec for the NFC card tool: writes and reads RFC 5870
// `geo:` URIs, writes OpenStreetMap and Google Maps links and reads them
// back, and extracts a point from pasted map links or bare coordinate
// pairs. Pure: no DOM, no Capacitor.

export interface GeoPoint {
  lat: number;
  lon: number;
  label?: string;
}

// Decimals written for a coordinate (about 0.1 m).
export const GEO_DECIMALS = 6;

export type GeoInputError = "unrecognised" | "short_link" | "out_of_range";

export type GeoInputResult = { ok: true; point: GeoPoint } | { ok: false; error: GeoInputError };

const NUM = "-?\\d+(?:\\.\\d+)?";
const GEO_RE = new RegExp(`^geo:(${NUM}),(${NUM})(?:,${NUM})?(?:;[^?]*)?(?:\\?(.*))?$`, "i");
const Q_PAIR_RE = new RegExp(`^(${NUM})\\s*,\\s*(${NUM})(?:\\((.*)\\))?$`, "s");
const PAIR_DOT_RE = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/;
const PAIR_COMMA_RE = /^(-?\d+(?:,\d+)?)(?:\s*;\s*|,\s+|\s+)(-?\d+(?:,\d+)?)$/;
const PLAIN_RE = new RegExp(`^${NUM}$`);

export function inRange(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

// toFixed keeps the sign of a value that rounds to zero: "-0.000000" becomes
// "0.000000".
export function formatCoord(n: number): string {
  const s = n.toFixed(GEO_DECIMALS);
  return /^-0\.0+$/.test(s) ? s.slice(1) : s;
}

export function formatLatLon(lat: number, lon: number): string {
  return `${formatCoord(lat)}, ${formatCoord(lon)}`;
}

// The label is percent-encoded and its parentheses too, since the label is
// itself wrapped in parentheses inside `q`.
export function geoUri(p: GeoPoint): string {
  if (!inRange(p.lat, p.lon)) throw new RangeError("geo point out of range");
  const pair = formatLatLon(p.lat, p.lon).replace(" ", "");
  const label = p.label
    ? `(${encodeURIComponent(p.label).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})`
    : "";
  return `geo:${pair}?q=${pair}${label}`;
}

/** Longest `geo:` URI the plugin's openGeo accepts, in chars (NfcGeo.MAX_LENGTH). */
export const GEO_URI_MAX = 2048;

/**
 * The URI openGeo is given for `p`: geoUri(p), or geoUri of the
 * coordinates alone when the encoded label makes it longer than
 * GEO_URI_MAX, as a label of a few hundred non-ASCII chars does (each one
 * up to 12 chars once percent-encoded). `labelSent` is true when the URI
 * carries the label.
 */
export function sendableGeoUri(p: GeoPoint): { uri: string; labelSent: boolean } {
  const full = geoUri(p);
  if (!p.label) return { uri: full, labelSent: false };
  if (full.length <= GEO_URI_MAX) return { uri: full, labelSent: true };
  return { uri: geoUri({ lat: p.lat, lon: p.lon }), labelSent: false };
}

/** How a point is written: a `geo:` URI, or a web link to OpenStreetMap or Google Maps. */
export type GeoFormat = "geo" | "osm" | "google";

/** The OpenStreetMap page centred on the point at zoom 17, with a marker on it. */
export function osmLink(lat: number, lon: number): string {
  if (!inRange(lat, lon)) throw new RangeError("geo point out of range");
  const a = formatCoord(lat);
  const o = formatCoord(lon);
  return `https://www.openstreetmap.org/?mlat=${a}&mlon=${o}#map=17/${a}/${o}`;
}

/** The Google Maps search for the point, in the form of the Maps URLs API. */
export function googleMapsLink(lat: number, lon: number): string {
  if (!inRange(lat, lon)) throw new RangeError("geo point out of range");
  return `https://www.google.com/maps/search/?api=1&query=${formatCoord(lat)},${formatCoord(lon)}`;
}

function decodeLabel(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function withLabel(lat: number, lon: number, label: string | undefined): GeoPoint {
  return label ? { lat, lon, label } : { lat, lon };
}

// Coordinates of a `geo:` URI before any range check; null when the text is
// not a geo URI or only an address can place it.
function readGeo(uri: string): GeoPoint | null {
  const m = GEO_RE.exec(uri.trim());
  if (!m) return null;
  const query = m[3];
  const q = query?.split("&").find((part) => part.startsWith("q="));
  if (q !== undefined) {
    const pair = Q_PAIR_RE.exec(q.slice(2));
    if (pair) return withLabel(Number(pair[1]), Number(pair[2]), pair[3] ? decodeLabel(pair[3]) : undefined);
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    return lat === 0 && lon === 0 ? null : { lat, lon };
  }
  return { lat: Number(m[1]), lon: Number(m[2]) };
}

export function parseGeoUri(uri: string): GeoPoint | null {
  const p = readGeo(uri);
  return p && inRange(p.lat, p.lon) ? p : null;
}

// Accepts a comma as the decimal separator ("45,5017").
export function parseCoordinate(text: string): number | null {
  const t = text.trim();
  const s = t.split(",").length === 2 ? t.replace(",", ".") : t;
  return PLAIN_RE.test(s) ? Number(s) : null;
}

function pointResult(p: GeoPoint | null): GeoInputResult | null {
  if (!p) return null;
  return inRange(p.lat, p.lon) ? { ok: true, point: p } : { ok: false, error: "out_of_range" };
}

function pairFrom(lat: string | undefined, lon: string | undefined): [number, number] | null {
  if (lat === undefined || lon === undefined) return null;
  const a = parseCoordinate(lat);
  const b = parseCoordinate(lon);
  return a === null || b === null ? null : [a, b];
}

function parseGoogle(url: URL): GeoPoint | null {
  const pin = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(url.href);
  const at = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(url.pathname);
  let coords: [number, number] | null = pin ? pairFrom(pin[1], pin[2]) : null;
  if (!coords && at) coords = pairFrom(at[1], at[2]);
  if (!coords) {
    for (const key of ["q", "query", "ll", "center", "destination"]) {
      const m = new RegExp(`^(${NUM})\\s*,\\s*(${NUM})$`).exec(url.searchParams.get(key) ?? "");
      if (m) {
        coords = pairFrom(m[1], m[2]);
        break;
      }
    }
  }
  if (!coords) return null;
  const place = /\/place\/([^/]+)/.exec(url.pathname);
  const label = place ? decodeLabel(place[1].replace(/\+/g, " ")) : undefined;
  return withLabel(coords[0], coords[1], label);
}

function parseOsm(url: URL): GeoPoint | null {
  const coords = pairFrom(url.searchParams.get("mlat") ?? undefined, url.searchParams.get("mlon") ?? undefined);
  if (coords) return { lat: coords[0], lon: coords[1] };
  const m = new RegExp(`map=\\d+/(${NUM})/(${NUM})`).exec(url.hash);
  const hashed = m ? pairFrom(m[1], m[2]) : null;
  return hashed ? { lat: hashed[0], lon: hashed[1] } : null;
}

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function parseLink(text: string): GeoInputResult | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (
    host === "maps.app.goo.gl" ||
    (host === "goo.gl" && url.pathname.startsWith("/maps")) ||
    (hostIs(host, "osm.org") && url.pathname.startsWith("/go/"))
  ) {
    return { ok: false, error: "short_link" };
  }
  const google = /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host);
  if (google && (host.startsWith("maps.google.") || url.pathname.startsWith("/maps"))) {
    return pointResult(parseGoogle(url));
  }
  if (hostIs(host, "openstreetmap.org") || hostIs(host, "osm.org")) return pointResult(parseOsm(url));
  return null;
}

/**
 * The format and point of a link written exactly as osmLink or
 * googleMapsLink writes it, else null: the link is read with parseLink,
 * then rewritten from its point and compared, so any other map URL (a
 * share link, another zoom, a place name) is not claimed.
 */
export function readMapLink(uri: string): { format: "osm" | "google"; lat: number; lon: number } | null {
  const read = parseLink(uri);
  if (!read?.ok) return null;
  const { lat, lon } = read.point;
  if (uri === osmLink(lat, lon)) return { format: "osm", lat, lon };
  if (uri === googleMapsLink(lat, lon)) return { format: "google", lat, lon };
  return null;
}

export function parseGeoInput(text: string): GeoInputResult {
  const t = text.trim();
  if (/^geo:/i.test(t)) return pointResult(readGeo(t)) ?? { ok: false, error: "unrecognised" };
  const link = parseLink(t);
  if (link) return link;
  const m = PAIR_DOT_RE.exec(t) ?? PAIR_COMMA_RE.exec(t);
  const coords = m ? pairFrom(m[1], m[2]) : null;
  if (coords) return pointResult({ lat: coords[0], lon: coords[1] }) as GeoInputResult;
  return { ok: false, error: "unrecognised" };
}
