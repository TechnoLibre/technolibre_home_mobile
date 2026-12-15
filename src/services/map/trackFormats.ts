/**
 * The other texts a recorded GPS track is shared as, besides GPX: a KML 2.2
 * document, a GeoJSON file (RFC 7946), its start and end coordinates with
 * an OpenStreetMap link, and a plain-text summary. Pure: no storage, no
 * plugin; the labels come from t().
 *
 * A « piece » is a run of points of equal `segment`, in `seq` order: a
 * pause starts a new one, and no line is drawn across two pieces.
 */

import { t } from "../../i18n";
import type { TrackDetail } from "./trackDetail";
import { formatSpeed } from "./trackDetail";
import { formatDuration, formatKm } from "./trackFormat";
import { xmlEscape } from "./trackGpx";
import { computeStats } from "./trackStats";
import type { TrackPoint } from "./trackStats";

/** The namespace of every KML this app writes. */
export const KML_NAMESPACE = "http://www.opengis.net/kml/2.2";

/** Decimals of a shared coordinate: 5 decimals of a degree is about a metre. */
const COORD_DECIMALS = 5;
/** Zoom of the OpenStreetMap link: a street around the point. */
const OSM_ZOOM = 17;

const isoTime = (t: number): string => new Date(t).toISOString();

function bySeq(points: TrackPoint[]): TrackPoint[] {
    return [...points].sort((p, q) => p.seq - q.seq);
}

/** The points in `seq` order, cut into runs of equal `segment`. */
function pieces(points: TrackPoint[]): TrackPoint[][] {
    const runs: TrackPoint[][] = [];
    let current: TrackPoint[] | null = null;
    for (const p of bySeq(points)) {
        if (current === null || current[0].segment !== p.segment) {
            current = [];
            runs.push(current);
        }
        current.push(p);
    }
    return runs;
}

/** A KML tuple `lon,lat[,alt]`, the altitude only when known. */
function kmlTuple(p: TrackPoint): string {
    const tuple = `${String(p.lon)},${String(p.lat)}`;
    return p.alt !== null ? `${tuple},${String(p.alt)}` : tuple;
}

/**
 * The KML 2.2 document of a track named `name`: two-space indent, `\n`
 * line ends, one trailing `\n`. One Placemark holds a `<TimeSpan>` from the
 * first to the last point (left out without a point) and always one
 * `<MultiGeometry>`: a `<LineString>` per piece of two points or more, a
 * `<Point>` per piece of one point.
 */
export function trackKml(name: string, points: TrackPoint[]): string {
    const title = xmlEscape(name);
    const runs = pieces(points);
    const lines: string[] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<kml xmlns="${KML_NAMESPACE}">`,
        "  <Document>",
        `    <name>${title}</name>`,
        "    <Placemark>",
        `      <name>${title}</name>`,
    ];
    if (runs.length > 0) {
        const first = runs[0][0];
        const lastRun = runs[runs.length - 1];
        const last = lastRun[lastRun.length - 1];
        lines.push(`      <TimeSpan><begin>${isoTime(first.t)}</begin><end>${isoTime(last.t)}</end></TimeSpan>`);
    }
    lines.push("      <MultiGeometry>");
    for (const run of runs) {
        const coordinates = run.map(kmlTuple).join(" ");
        lines.push(run.length >= 2
            ? `        <LineString><coordinates>${coordinates}</coordinates></LineString>`
            : `        <Point><coordinates>${coordinates}</coordinates></Point>`);
    }
    lines.push("      </MultiGeometry>", "    </Placemark>", "  </Document>", "</kml>", "");
    return lines.join("\n");
}

/** A GeoJSON position `[lon, lat]`, plus the altitude when known. */
function position(p: TrackPoint): number[] {
    return p.alt !== null ? [p.lon, p.lat, p.alt] : [p.lon, p.lat];
}

/**
 * The geometry of a track: the pieces of two points or more as one
 * LineString, or a MultiLineString when there are several; without such a
 * piece, the first point as a Point; without a point, null.
 */
function geoJsonGeometry(points: TrackPoint[]): object | null {
    const runs = pieces(points);
    const lines = runs.filter((run) => run.length >= 2).map((run) => run.map(position));
    if (lines.length === 1) return { type: "LineString", coordinates: lines[0] };
    if (lines.length > 1) return { type: "MultiLineString", coordinates: lines };
    if (runs.length > 0) return { type: "Point", coordinates: position(runs[0][0]) };
    return null;
}

/**
 * The GeoJSON file (RFC 7946) of a track named `name`: a FeatureCollection
 * of one Feature whose properties are the name, the ISO times of the first
 * and last point (null without a point) and the distance in whole metres
 * as computeStats measures it. Indented by two spaces, one trailing `\n`.
 */
export function trackGeoJsonFile(name: string, points: TrackPoint[]): string {
    const stats = computeStats(points);
    const collection = {
        type: "FeatureCollection",
        features: [{
            type: "Feature",
            properties: {
                name,
                startedAt: stats.startedAt !== null ? isoTime(stats.startedAt) : null,
                endedAt: stats.endedAt !== null ? isoTime(stats.endedAt) : null,
                distanceM: Math.round(stats.distanceM),
            },
            geometry: geoJsonGeometry(points),
        }],
    };
    return JSON.stringify(collection, null, 2) + "\n";
}

/** The OpenStreetMap link of a coordinate, marker and view at zoom 17, 5 decimals. */
export function osmLink(lat: number, lon: number): string {
    const la = lat.toFixed(COORD_DECIMALS);
    const lo = lon.toFixed(COORD_DECIMALS);
    return `https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=${OSM_ZOOM}/${la}/${lo}`;
}

/** One coordinate line: the label `key` filled with the 5-decimal lat, lon and its link. */
function coordinateLine(key: string, p: TrackPoint): string {
    return t(key, {
        lat: p.lat.toFixed(COORD_DECIMALS),
        lon: p.lon.toFixed(COORD_DECIMALS),
        link: osmLink(p.lat, p.lon),
    });
}

/**
 * The start and end of a track, the first and last point by `seq`, one
 * line each joined by `\n`; null without a point. A one-point track gives
 * the same point twice.
 */
export function trackCoordinatesText(points: TrackPoint[]): string | null {
    if (points.length === 0) return null;
    const sorted = bySeq(points);
    return [
        coordinateLine("track.coords.start", sorted[0]),
        coordinateLine("track.coords.end", sorted[sorted.length - 1]),
    ].join("\n");
}

/**
 * The summary of a track shared as text, one line each: its name, the date
 * `dateText` as given, the distance, the elapsed and moving times, the
 * average speed and the elevation. The speed line is left out when the
 * speed is unknown, the elevation line when the gain or the loss is.
 */
export function trackShareText(name: string, dateText: string, detail: TrackDetail): string {
    const lines = [
        name,
        dateText,
        t("track.summary.distance", { km: formatKm(detail.distanceM) }),
        t("track.summary.duration", {
            elapsed: formatDuration(detail.elapsedS),
            moving: formatDuration(detail.movingS),
        }),
    ];
    if (detail.avgSpeedMps !== null) {
        lines.push(t("track.summary.speed", { speed: formatSpeed(detail.avgSpeedMps) }));
    }
    if (detail.gainM !== null && detail.lossM !== null) {
        lines.push(t("track.summary.elevation", { gain: detail.gainM, loss: detail.lossM }));
    }
    return lines.join("\n");
}
